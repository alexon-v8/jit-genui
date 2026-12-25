/**
 * JIT-genUI runtime sandbox module.
 * Zero-dependency ES2022 module providing HTML/CSS/URL sanitization,
 * dynamic CSP nonce generation, and sandboxed iframe mounting with a
 * single runtime-owned postMessage bridge.
 */

export const DEFAULT_BLOCKED_TAGS = Object.freeze([
  'script',
  'iframe',
  'object',
  'embed',
  'base',
  'meta',
  'link',
  'applet',
]);

const URL_ATTRIBUTES = new Set([
  'href',
  'src',
  'action',
  'formaction',
  'xlink:href',
  'poster',
  'background',
  'data',
]);

const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i;
const SAFE_DATA_SVG_RE = /^data:image\/svg\+xml(;base64,|;charset=[^,]+,|,)/i;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

const activeIframeCleanups = new WeakMap();

/**
 * Escapes HTML special characters for safe interpolation in generated markup.
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Sanitizes a URL against an allowlist of safe schemes and relative paths.
 * @param {unknown} url
 * @param {{ allowHttp?: boolean, allowSvgDataUrl?: boolean }} [options]
 * @returns {string} Sanitized URL string, or '' if rejected.
 */
export function sanitizeUrl(url, options = {}) {
  if (typeof url !== 'string') return '';
  if (CONTROL_CHAR_RE.test(url)) return '';

  const trimmed = url.trim();
  if (!trimmed) return '';

  // Reject protocol-relative URLs (e.g. //evil.example)
  if (trimmed.startsWith('//')) return '';

  // Allow explicit relative paths and fragments
  if (
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('#')
  ) {
    return trimmed;
  }

  // Check for explicit scheme
  const schemeMatch = trimmed.match(SCHEME_RE);
  if (!schemeMatch) {
    // Plain relative path with no scheme before /, ?, or #
    const firstSep = trimmed.search(/[/?#]/);
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx === -1 || (firstSep !== -1 && colonIdx > firstSep)) {
      return trimmed;
    }
    return '';
  }

  const scheme = schemeMatch[0].toLowerCase();

  if (scheme === 'https:') return trimmed;
  if (scheme === 'mailto:') return trimmed;
  if (scheme === 'http:') {
    return options.allowHttp !== false ? trimmed : '';
  }

  if (scheme === 'data:') {
    if (SAFE_DATA_IMAGE_RE.test(trimmed)) return trimmed;
    if (options.allowSvgDataUrl === true && SAFE_DATA_SVG_RE.test(trimmed)) {
      return trimmed;
    }
    return '';
  }

  // Reject javascript:, vbscript:, file:, blob:, and all other schemes
  return '';
}

/**
 * Sanitizes CSS by stripping @import rules, external/unsafe url(...) vectors,
 * expression(...), -moz-binding, behavior:, and </style breakouts.
 * @param {unknown} css
 * @param {{ stripAllUrls?: boolean, allowSvgDataUrl?: boolean }} [options]
 * @returns {string}
 */
export function sanitizeCss(css, options = {}) {
  if (typeof css !== 'string') return '';
  let out = css;

  // Prevent breaking out of <style> element
  out = out.replace(/<\/\s*style/gi, '');

  // Strip @import rules (quoted or url(...) form)
  out = out.replace(/@import\b[^;]*(?:;|$)/gi, '');

  // Strip legacy script execution CSS features
  out = out.replace(/expression\s*\([^)]*\)/gi, 'none');
  out = out.replace(/-moz-binding\s*:[^;{}]*;?/gi, '');
  out = out.replace(/\bbehavior\s*:[^;{}]*;?/gi, '');

  // Strip external or unsafe url(...) references
  out = out.replace(/url\s*\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_match, _quote, rawUrl) => {
    if (options.stripAllUrls === true) return 'none';
    const trimmed = String(rawUrl ?? '').trim();
    if (trimmed.startsWith('#') && !CONTROL_CHAR_RE.test(trimmed)) {
      return `url("${trimmed}")`;
    }
    if (SAFE_DATA_IMAGE_RE.test(trimmed)) {
      return `url("${trimmed}")`;
    }
    if (options.allowSvgDataUrl === true && SAFE_DATA_SVG_RE.test(trimmed)) {
      return `url("${trimmed}")`;
    }
    return 'none';
  });

  return out.trim();
}

/**
 * Fallback regex-based HTML sanitizer for environments without DOMParser (e.g. Node.js).
 * @param {string} input
 * @param {Set<string>} blockedTags
 * @param {{ allowHttp?: boolean, allowSvgDataUrl?: boolean }} urlOpts
 * @param {Array<{ type: string, detail: string }>} stripped
 * @returns {string}
 */
function sanitizeHtmlFallback(input, blockedTags, urlOpts, stripped) {
  let out = input;

  // Remove paired blocked tags and their contents first
  for (const tag of blockedTags) {
    const pairedRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi');
    out = out.replace(pairedRe, () => {
      stripped.push({ type: 'blocked-tag', detail: tag });
      return '';
    });
    const singleRe = new RegExp(`<\\/?${tag}\\b[^>]*\\/?>`, 'gi');
    out = out.replace(singleRe, () => {
      stripped.push({ type: 'blocked-tag', detail: tag });
      return '';
    });
  }

  // Sanitize <style> tag contents
  out = out.replace(/<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi, (_match, attrs, content) => {
    const cleaned = sanitizeCss(content, { allowSvgDataUrl: urlOpts.allowSvgDataUrl });
    if (cleaned !== content.trim()) {
      stripped.push({ type: 'sanitized-css', detail: 'style-element' });
    }
    return `<style${attrs}>${cleaned}</style>`;
  });

  // Sanitize attributes on remaining opening tags
  out = out.replace(/<([a-zA-Z][a-zA-Z0-9:-]*)(\s[^>]*?)?(\/?)>/g, (_match, tagName, rawAttrs = '', selfClose = '') => {
    const tagLower = tagName.toLowerCase();
    if (blockedTags.has(tagLower)) {
      stripped.push({ type: 'blocked-tag', detail: tagLower });
      return '';
    }
    if (!rawAttrs) return `<${tagName}${selfClose}>`;

    const cleanAttrs = [];
    const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    let m;
    while ((m = attrRe.exec(rawAttrs)) !== null) {
      const attrName = m[1];
      const attrLower = attrName.toLowerCase();
      const rawVal = m[2] ?? m[3] ?? m[4];

      if (attrLower.startsWith('on')) {
        stripped.push({ type: 'event-handler', detail: `${tagLower}.${attrLower}` });
        continue;
      }

      if (attrLower === 'srcdoc') {
        stripped.push({ type: 'blocked-attribute', detail: `${tagLower}.srcdoc` });
        continue;
      }

      if (attrLower === 'style' && rawVal !== undefined) {
        const cleanedCss = sanitizeCss(rawVal, { allowSvgDataUrl: urlOpts.allowSvgDataUrl });
        if (cleanedCss !== rawVal.trim()) {
          stripped.push({ type: 'sanitized-style', detail: `${tagLower}.style` });
        }
        if (cleanedCss) {
          cleanAttrs.push(`style="${escapeHtml(cleanedCss)}"`);
        }
        continue;
      }

      if (URL_ATTRIBUTES.has(attrLower) && rawVal !== undefined) {
        const safeUrl = sanitizeUrl(rawVal, urlOpts);
        if (!safeUrl && rawVal.trim() !== '') {
          stripped.push({ type: 'unsafe-url', detail: `${tagLower}.${attrLower}` });
          continue;
        }
        cleanAttrs.push(`${attrName}="${escapeHtml(safeUrl)}"`);
        continue;
      }

      if (rawVal === undefined) {
        cleanAttrs.push(attrName);
      } else {
        cleanAttrs.push(`${attrName}="${escapeHtml(rawVal)}"`);
      }
    }

    const attrStr = cleanAttrs.length ? ' ' + cleanAttrs.join(' ') : '';
    return `<${tagName}${attrStr}${selfClose}>`;
  });

  return out;
}

/**
 * Parses and sanitizes HTML, stripping blocked tags, inline event handlers,
 * unsafe URL schemes, and dangerous CSS constructs.
 * @param {unknown} html
 * @param {{ blockedTags?: string[], allowHttp?: boolean, allowSvgDataUrl?: boolean }} [options]
 * @returns {{ html: string, stripped: Array<{ type: string, detail: string }> }}
 */
export function sanitizeHtml(html, options = {}) {
  const input = typeof html === 'string' ? html : String(html ?? '');
  const blockedTags = new Set(
    (options.blockedTags ?? DEFAULT_BLOCKED_TAGS).map((t) => String(t).toLowerCase())
  );
  const urlOpts = {
    allowHttp: options.allowHttp,
    allowSvgDataUrl: options.allowSvgDataUrl,
  };
  const stripped = [];

  if (typeof DOMParser === 'undefined') {
    return {
      html: sanitizeHtmlFallback(input, blockedTags, urlOpts, stripped),
      stripped,
    };
  }

  const doc = new DOMParser().parseFromString(input, 'text/html');
  const nodes = Array.from(doc.querySelectorAll('*'));

  for (const el of nodes) {
    if (!el.isConnected) continue;
    const tagLower = el.tagName.toLowerCase();

    if (blockedTags.has(tagLower)) {
      stripped.push({ type: 'blocked-tag', detail: tagLower });
      el.remove();
      continue;
    }

    if (tagLower === 'style') {
      const original = el.textContent ?? '';
      const cleaned = sanitizeCss(original, { allowSvgDataUrl: urlOpts.allowSvgDataUrl });
      if (cleaned !== original.trim()) {
        stripped.push({ type: 'sanitized-css', detail: 'style-element' });
      }
      el.textContent = cleaned;
    }

    const attrs = Array.from(el.attributes);
    for (const attr of attrs) {
      const attrLower = attr.name.toLowerCase();

      if (attrLower.startsWith('on')) {
        el.removeAttribute(attr.name);
        stripped.push({ type: 'event-handler', detail: `${tagLower}.${attrLower}` });
        continue;
      }

      if (attrLower === 'srcdoc') {
        el.removeAttribute(attr.name);
        stripped.push({ type: 'blocked-attribute', detail: `${tagLower}.srcdoc` });
        continue;
      }

      if (attrLower === 'style') {
        const cleaned = sanitizeCss(attr.value, { allowSvgDataUrl: urlOpts.allowSvgDataUrl });
        if (cleaned !== attr.value.trim()) {
          stripped.push({ type: 'sanitized-style', detail: `${tagLower}.style` });
        }
        if (cleaned) {
          el.setAttribute('style', cleaned);
        } else {
          el.removeAttribute(attr.name);
        }
        continue;
      }

      if (URL_ATTRIBUTES.has(attrLower)) {
        const safeUrl = sanitizeUrl(attr.value, urlOpts);
        if (!safeUrl && attr.value.trim() !== '') {
          el.removeAttribute(attr.name);
          stripped.push({ type: 'unsafe-url', detail: `${tagLower}.${attrLower}` });
        } else {
          el.setAttribute(attr.name, safeUrl);
        }
      }
    }
  }

  const headStyles = doc.head
    ? Array.from(doc.head.querySelectorAll('style'))
        .map((el) => {
          const content = el.textContent ?? '';
          return content ? `<style>${content}</style>` : '';
        })
        .filter(Boolean)
        .join('\n')
    : '';
  const bodyOut = doc.body ? doc.body.innerHTML : '';

  return {
    html: headStyles ? `${headStyles}\n${bodyOut}` : bodyOut,
    stripped,
  };
}

/**
 * Generates a cryptographically random 16-byte nonce as a lowercase hex string.
 * @returns {string}
 */
export function generateNonce() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Builds the strict Content-Security-Policy meta tag using the provided nonce.
 * @param {string} nonce
 * @param {Record<string, unknown>} [_options]
 * @returns {string}
 */
export function buildCspMeta(nonce, _options = {}) {
  const safeNonce = String(nonce ?? '').replace(/[^a-zA-Z0-9+/=_-]/g, '');
  return `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${safeNonce}'; style-src 'unsafe-inline'; img-src data: https:; font-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none';">`;
}

/**
 * Builds the allowlist Set of permitted tool names from a tools config object.
 * @param {Record<string, unknown> | Array<unknown>} tools
 * @returns {Set<string>}
 */
function buildToolAllowlist(tools) {
  const allowed = new Set();
  if (!tools) return allowed;

  const source = Array.isArray(tools)
    ? tools
    : tools.tools !== undefined
      ? tools.tools
      : tools;

  if (Array.isArray(source)) {
    for (const item of source) {
      if (typeof item === 'string' && item) {
        allowed.add(item);
      } else if (item && typeof item === 'object' && typeof item.name === 'string') {
        allowed.add(item.name);
      }
    }
  } else if (source && typeof source === 'object') {
    for (const key of Object.keys(source)) {
      if (key) allowed.add(key);
    }
  }

  return allowed;
}

/**
 * Serializes initial state safely for embedding inside an inline <script> tag.
 * @param {unknown} value
 * @returns {string}
 */
function safeInlineJson(value) {
  return JSON.stringify(value ?? {})
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

/**
 * Builds the single runtime-owned postMessage bridge script injected into the sandbox.
 * @param {Record<string, unknown>} initialState
 * @returns {string}
 */
function buildBridgeScript(initialState) {
  const serializedState = safeInlineJson(initialState);
  return `(function () {
  var currentState = ${serializedState};

  function safeAttrKey(key) {
    return String(key).replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase();
  }

  function parsePayload(raw) {
    if (raw == null || raw === '') return null;
    try {
      return JSON.parse(raw);
    } catch (_err) {
      return raw;
    }
  }

  function getButtonFilterValue(btn) {
    var attrFilter = btn.getAttribute('data-filter');
    if (attrFilter != null && attrFilter !== '') return attrFilter;
    var payload = parsePayload(btn.getAttribute('data-tool-payload'));
    if (typeof payload === 'string') return payload;
    if (payload && typeof payload === 'object') {
      if (payload.filter != null) return String(payload.filter);
      if (payload.tag != null) return String(payload.tag);
      if (payload.value != null) return String(payload.value);
    }
    return null;
  }

  function applyState(nextState) {
    if (nextState && typeof nextState === 'object') {
      var keys = Object.keys(nextState);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        currentState[k] = nextState[k];
      }
    }

    var root = document.documentElement;
    var stateKeys = Object.keys(currentState);
    for (var j = 0; j < stateKeys.length; j++) {
      var key = stateKeys[j];
      var val = currentState[key];
      if (typeof val === 'string' || typeof val === 'boolean' || typeof val === 'number') {
        root.setAttribute('data-state-' + safeAttrKey(key), String(val));
      }

      var bindNodes = document.querySelectorAll('[data-bind]');
      for (var b = 0; b < bindNodes.length; b++) {
        if (bindNodes[b].getAttribute('data-bind') === key) {
          bindNodes[b].textContent = val == null ? '' : String(val);
        }
      }

      var inputNodes = document.querySelectorAll('[data-bind-input]');
      for (var n = 0; n < inputNodes.length; n++) {
        var inputEl = inputNodes[n];
        if (inputEl.getAttribute('data-bind-input') === key && inputEl !== document.activeElement) {
          if (inputEl.type === 'checkbox') {
            inputEl.checked = Boolean(val);
          } else {
            inputEl.value = val == null ? '' : String(val);
          }
        }
      }
    }

    var rawFilter = currentState.activeFilter !== undefined
      ? currentState.activeFilter
      : currentState.filter;
    var activeFilter = rawFilter == null || rawFilter === '' ? 'all' : String(rawFilter).toLowerCase();

    var filterBtns = document.querySelectorAll('[data-tool="filter_projects"], [data-filter]');
    for (var f = 0; f < filterBtns.length; f++) {
      var btn = filterBtns[f];
      var btnFilter = getButtonFilterValue(btn);
      if (btnFilter == null) continue;
      var isActive = String(btnFilter).toLowerCase() === activeFilter;
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      if (btn.classList) {
        btn.classList.toggle('is-active', isActive);
      }
    }

    var cards = document.querySelectorAll('[data-project-tags]');
    for (var c = 0; c < cards.length; c++) {
      var card = cards[c];
      if (!activeFilter || activeFilter === 'all') {
        card.hidden = false;
        card.setAttribute('data-filtered-out', 'false');
        continue;
      }
      var tagAttr = card.getAttribute('data-project-tags') || '';
      var tags = tagAttr.toLowerCase().split(/[,\\s]+/).filter(Boolean);
      var matched = tags.indexOf(activeFilter) !== -1;
      card.hidden = !matched;
      card.setAttribute('data-filtered-out', matched ? 'false' : 'true');
    }
  }

  function observeSlots() {
    if (typeof IntersectionObserver !== 'function') return;
    var slots = document.querySelectorAll('[data-morph-slot]');
    var observer = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) {
          var slotName = entries[i].target.getAttribute('data-morph-slot');
          if (slotName) {
            window.parent.postMessage({ type: 'jit-chunk-visible', slot: slotName }, '*');
          }
        }
      }
    }, { rootMargin: '200px 0px' });
    for (var s = 0; s < slots.length; s++) {
      observer.observe(slots[s]);
    }
  }

  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    var slotEl = target.closest('[data-morph-slot]');
    if (slotEl) {
      var slotName = slotEl.getAttribute('data-morph-slot');
      if (slotName) {
        window.parent.postMessage({ type: 'jit-chunk-interact', slot: slotName }, '*');
      }
    }
    var anchor = target.closest('a[href^="#"]');
    if (anchor) {
      var href = anchor.getAttribute('href') || '';
      if (href.length > 1) {
        window.parent.postMessage({ type: 'jit-chunk-interact', slot: href.slice(1) }, '*');
      }
    }
    var el = target.closest('[data-tool]');
    if (!el) return;
    var tool = el.getAttribute('data-tool');
    if (!tool) return;
    var payload = parsePayload(el.getAttribute('data-tool-payload'));
    if (tool === 'select_project') {
      window.parent.postMessage({ type: 'jit-chunk-interact', slot: 'deep-dive' }, '*');
    }
    window.parent.postMessage({ type: 'jit-tool', tool: tool, payload: payload }, '*');
  });

  function handleBindInput(event) {
    var el = event.target;
    if (!el || typeof el.getAttribute !== 'function') return;
    var key = el.getAttribute('data-bind-input');
    if (!key) return;
    var value = el.type === 'checkbox' ? Boolean(el.checked) : el.value;
    window.parent.postMessage({ type: 'jit-bind-input', key: key, value: value }, '*');
  }

  document.addEventListener('input', handleBindInput);
  document.addEventListener('change', handleBindInput);

  window.addEventListener('message', function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'jit-state-update') {
      applyState(data.state);
      return;
    }
    if (data.type === 'jit-slot-update' && typeof data.slot === 'string' && typeof data.html === 'string') {
      var slots = document.querySelectorAll('[data-morph-slot]');
      for (var i = 0; i < slots.length; i++) {
        if (slots[i].getAttribute('data-morph-slot') === data.slot) {
          slots[i].innerHTML = data.html;
          slots[i].setAttribute('data-chunk-state', data.status || 'ready');
          if (data.minHeight) {
            slots[i].style.minHeight = data.minHeight;
          }
        }
      }
      applyState(currentState);
      return;
    }
    if (data.type === 'jit-css-update' && typeof data.css === 'string') {
      var styleEl = document.getElementById('jit-variant-style');
      if (styleEl) {
        styleEl.textContent = data.css;
      }
      if (typeof data.archetype === 'string') {
        document.documentElement.setAttribute('data-archetype', data.archetype);
        document.documentElement.setAttribute('data-variant', data.archetype);
      }
      return;
    }
    if (data.type === 'jit-freeform-update') {
      if (typeof data.css === 'string') {
        var freeformStyle = document.getElementById('jit-freeform-style');
        if (!freeformStyle) {
          freeformStyle = document.createElement('style');
          freeformStyle.id = 'jit-freeform-style';
          (document.head || document.documentElement).appendChild(freeformStyle);
        }
        freeformStyle.textContent = data.css;
      }
      if (typeof data.html === 'string') {
        var freeformRoot = document.getElementById('jit-freeform-root');
        if (!freeformRoot) {
          freeformRoot = document.createElement('div');
          freeformRoot.id = 'jit-freeform-root';
          var firstScript = document.body ? document.body.querySelector('script') : null;
          if (firstScript) {
            document.body.insertBefore(freeformRoot, firstScript);
          } else if (document.body) {
            document.body.appendChild(freeformRoot);
          }
        }
        freeformRoot.innerHTML = data.html;
        freeformRoot.setAttribute('data-streaming', data.isFinal ? 'false' : 'true');
      }
      applyState(currentState);
    }
  });

  function init() {
    applyState(currentState);
    observeSlots();
    window.parent.postMessage({ type: 'jit-ready' }, '*');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();`;
}

/**
 * Mounts sanitized HTML/CSS inside a sandboxed iframe with a dynamic CSP nonce
 * and a runtime-owned postMessage bridge.
 *
 * @param {HTMLIFrameElement} iframe
 * @param {string} bodyHtml
 * @param {{
 *   css?: string,
 *   title?: string,
 *   tools?: Record<string, unknown> | Array<unknown>,
 *   state?: Record<string, unknown>,
 *   nonce?: string,
 *   onToolAction?: (tool: string, payload: unknown) => void,
 *   onStateChange?: (key: string, value: unknown) => void,
 *   onReady?: () => void,
 *   onSecurityReport?: (stripped: Array<{ type: string, detail: string }>) => void,
 * }} [options]
 * @returns {{
 *   nonce: string,
 *   stripped: Array<{ type: string, detail: string }>,
 *   updateState: (nextState: Record<string, unknown>) => void,
 *   destroy: () => void,
 * }}
 */
export function mountSandboxed(iframe, bodyHtml, options = {}) {
  const {
    css = '',
    variantCss = '',
    archetype = 'editorial',
    title = 'JIT-genUI',
    tools = {},
    state = {},
    nonce: providedNonce,
    onToolAction,
    onStateChange,
    onReady,
    onChunkVisible,
    onChunkInteract,
    onSecurityReport,
  } = options;

  // Clean up any prior mount listener on the same iframe
  const priorCleanup = activeIframeCleanups.get(iframe);
  if (typeof priorCleanup === 'function') {
    priorCleanup();
  }

  iframe.setAttribute('sandbox', 'allow-scripts');

  const nonce = providedNonce || generateNonce();
  const htmlResult = sanitizeHtml(bodyHtml);
  const rawCss = typeof css === 'string' ? css : String(css ?? '');
  const safeCss = sanitizeCss(rawCss);
  const rawVariantCss = typeof variantCss === 'string' ? variantCss : String(variantCss ?? '');
  const safeVariantCss = sanitizeCss(rawVariantCss);
  const stripped = [...htmlResult.stripped];
  if (safeCss !== rawCss.trim()) {
    stripped.push({ type: 'sanitized-css', detail: 'tokens-css' });
  }
  if (safeVariantCss !== rawVariantCss.trim()) {
    stripped.push({ type: 'sanitized-css', detail: 'variant-css' });
  }

  if (typeof onSecurityReport === 'function') {
    onSecurityReport(stripped);
  }

  const allowedTools = buildToolAllowlist(tools);
  const bridgeScript = buildBridgeScript(state);

  const srcdoc = `<!DOCTYPE html>
<html lang="en" data-archetype="${escapeHtml(String(archetype || 'editorial'))}" data-variant="${escapeHtml(String(archetype || 'editorial'))}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  ${buildCspMeta(nonce)}
  <title>${escapeHtml(title)}</title>
  <style>${safeCss}</style>
  <style id="jit-variant-style">${safeVariantCss}</style>
</head>
<body>
${htmlResult.html}
<script nonce="${nonce}">${bridgeScript}</script>
</body>
</html>`;

  const handleMessage = (event) => {
    if (event.source !== iframe.contentWindow) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'jit-ready') {
      if (typeof onReady === 'function') onReady();
      return;
    }

    if (data.type === 'jit-chunk-visible') {
      if (typeof data.slot === 'string' && typeof onChunkVisible === 'function') {
        onChunkVisible(data.slot);
      }
      return;
    }

    if (data.type === 'jit-chunk-interact') {
      if (typeof data.slot === 'string' && typeof onChunkInteract === 'function') {
        onChunkInteract(data.slot);
      }
      return;
    }

    if (data.type === 'jit-tool') {
      const toolName = data.tool;
      if (typeof toolName === 'string' && allowedTools.has(toolName)) {
        if (typeof onToolAction === 'function') {
          onToolAction(toolName, data.payload);
        }
      }
      return;
    }

    if (data.type === 'jit-bind-input') {
      if (typeof data.key === 'string' && data.key) {
        if (typeof onStateChange === 'function') {
          onStateChange(data.key, data.value);
        }
      }
    }
  };

  let destroyed = false;
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    window.removeEventListener('message', handleMessage);
    if (activeIframeCleanups.get(iframe) === destroy) {
      activeIframeCleanups.delete(iframe);
    }
  };

  window.addEventListener('message', handleMessage);
  activeIframeCleanups.set(iframe, destroy);

  iframe.srcdoc = srcdoc;

  const updateState = (nextState) => {
    if (destroyed) return;
    iframe.contentWindow?.postMessage(
      { type: 'jit-state-update', state: nextState },
      '*'
    );
  };

  const updateSlot = (slotName, slotHtml, slotOpts = {}) => {
    if (destroyed || typeof slotName !== 'string') return;
    const sanitized = sanitizeHtml(slotHtml);
    if (sanitized.stripped.length > 0 && typeof onSecurityReport === 'function') {
      onSecurityReport(sanitized.stripped);
    }
    iframe.contentWindow?.postMessage(
      {
        type: 'jit-slot-update',
        slot: slotName,
        html: sanitized.html,
        status: slotOpts.status || 'ready',
        minHeight: slotOpts.minHeight || '',
      },
      '*'
    );
  };

  const updateCss = (nextCss, nextArchetype) => {
    if (destroyed) return;
    iframe.contentWindow?.postMessage(
      {
        type: 'jit-css-update',
        css: sanitizeCss(typeof nextCss === 'string' ? nextCss : ''),
        archetype: typeof nextArchetype === 'string' ? nextArchetype : undefined,
      },
      '*'
    );
  };

  const updateFreeform = (freeformHtml, freeformOpts = {}) => {
    if (destroyed) return;
    const sanitizedHtml = sanitizeHtml(typeof freeformHtml === 'string' ? freeformHtml : '');
    const rawFreeformCss = typeof freeformOpts.css === 'string' ? freeformOpts.css : '';
    const safeFreeformCss = sanitizeCss(rawFreeformCss);
    const report = [...sanitizedHtml.stripped];
    if (safeFreeformCss !== rawFreeformCss.trim()) {
      report.push({ type: 'sanitized-css', detail: 'freeform-css' });
    }
    if (report.length > 0 && typeof onSecurityReport === 'function') {
      onSecurityReport(report);
    }
    iframe.contentWindow?.postMessage(
      {
        type: 'jit-freeform-update',
        html: sanitizedHtml.html,
        css: safeFreeformCss,
        isFinal: Boolean(freeformOpts.isFinal),
      },
      '*'
    );
  };

  return {
    nonce,
    stripped,
    updateState,
    updateSlot,
    updateCss,
    updateFreeform,
    destroy,
  };
}
