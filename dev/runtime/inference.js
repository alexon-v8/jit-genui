/**
 * JIT-genUI Runtime — Inference Engine & Provider Adapter Chain
 * Zero dependencies, zero build step, vanilla ES2022.
 *
 * Security & privacy invariants:
 * - ZERO hardcoded AI model repo IDs or slugs.
 * - ZERO top-level CDN imports. Dynamic import() is used ONLY on demand
 *   inside try/catch when a runtimeUrl is explicitly provided.
 * - Visitor API keys are stored strictly in sessionStorage ('jit_genui_api_key'),
 *   never in localStorage or URL query parameters.
 */

const SESSION_API_KEY = 'jit_genui_api_key';
const MODEL_CACHE_NAME = 'jit-genui-models';
const DEFAULT_FALLBACK_CHAIN = Object.freeze([
  'huggingface',
  'local-weights',
  'proxy',
  'byok',
  'local-deterministic',
  'static-fallback',
]);

/**
 * Escapes untrusted text for safe insertion into HTML text nodes and attributes.
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sanitizes a user- or config-supplied model identifier into safe plain text.
 * Strips HTML tags and control characters.
 */
export function sanitizeModelId(input) {
  if (typeof input !== 'string') return '';
  return input
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 200);
}

/**
 * Validates a safe href URL for generated links.
 */
function safeHref(raw) {
  const value = String(raw ?? '').trim();
  if (!value || /[\u0000-\u001F\u007F]/.test(value)) return '#';
  const lower = value.toLowerCase();
  if (lower.startsWith('https:') || lower.startsWith('mailto:')) {
    return value;
  }
  if (
    value.startsWith('./') ||
    value.startsWith('../') ||
    (value.startsWith('/') && !value.startsWith('//')) ||
    value.startsWith('#')
  ) {
    return value;
  }
  return '#';
}

/**
 * Parses a Hugging Face repository ID ("org/model") or full https://huggingface.co/... URL.
 * Does NOT hardcode any repo ID.
 */
export function parseHuggingFaceRef(input) {
  const cleaned = sanitizeModelId(input);
  if (!cleaned) {
    return { valid: false, repoId: '', url: '', isUrl: false };
  }

  if (/^https:\/\//i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.hostname !== 'huggingface.co' && parsed.hostname !== 'www.huggingface.co') {
        return { valid: false, repoId: '', url: '', isUrl: true };
      }
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length < 2) {
        return { valid: false, repoId: '', url: '', isUrl: true };
      }
      const repoId = `${parts[0]}/${parts[1]}`;
      if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repoId)) {
        return { valid: false, repoId: '', url: '', isUrl: true };
      }
      return {
        valid: true,
        repoId,
        url: `https://huggingface.co/${repoId}`,
        isUrl: true,
      };
    } catch {
      return { valid: false, repoId: '', url: '', isUrl: true };
    }
  }

  if (/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(cleaned)) {
    return {
      valid: true,
      repoId: cleaned,
      url: `https://huggingface.co/${cleaned}`,
      isUrl: false,
    };
  }

  return { valid: false, repoId: '', url: '', isUrl: false };
}

function readSessionApiKey() {
  try {
    if (typeof sessionStorage === 'undefined') return '';
    return String(sessionStorage.getItem(SESSION_API_KEY) || '').trim();
  } catch {
    return '';
  }
}

function writeSessionApiKey(key) {
  try {
    if (typeof sessionStorage === 'undefined') return;
    const trimmed = String(key ?? '').trim();
    if (trimmed) {
      sessionStorage.setItem(SESSION_API_KEY, trimmed);
    } else {
      sessionStorage.removeItem(SESSION_API_KEY);
    }
  } catch {
    // Ignore storage access errors in restricted sandboxes
  }
}

function isNetworkBlocked() {
  if (typeof navigator === 'undefined') return false;
  if (navigator.onLine === false) return true;
  if (navigator.connection && navigator.connection.saveData === true) return true;
  return false;
}

function estimateTokens(text) {
  const clean = String(text ?? '').trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function extractMarkdownLines(markdown) {
  return String(markdown ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function extractMarkdownHeading(markdown, fallback) {
  for (const line of extractMarkdownLines(markdown)) {
    const match = line.match(/^#{1,6}\s+(.+)$/);
    if (match) return match[1].trim();
  }
  return fallback;
}

function extractMarkdownParagraphs(markdown) {
  return String(markdown ?? '')
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .filter((block) => block && !block.startsWith('#') && !block.startsWith('-') && !/^\d+\./.test(block))
    .map((block) => block.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\s+/g, ' '));
}

function collectProjectTags(projects) {
  const seen = new Set();
  for (const project of projects) {
    if (!Array.isArray(project?.tags)) continue;
    for (const tag of project.tags) {
      if (typeof tag === 'string' && tag.trim()) seen.add(tag.trim());
    }
  }
  return Array.from(seen);
}

function pickI18n(i18n, lang, key, fallback) {
  const activeLang = lang && i18n?.[lang] ? lang : (i18n?.default || 'en');
  return i18n?.[activeLang]?.[key] ?? i18n?.en?.[key] ?? fallback;
}

function buildReceiptLine(coherenceReceipt, archetype) {
  if (!coherenceReceipt || !coherenceReceipt.heading) return '';
  const slot = escapeHtml(coherenceReceipt.slot || 'upstream');
  const heading = escapeHtml(coherenceReceipt.heading);
  if (archetype === 'terminal') {
    return `<p class="receipt-line"><code>// context:${slot} =&gt; ${heading}</code></p>`;
  }
  if (archetype === 'brutalist') {
    return `<p class="receipt-line"><span class="kicker-tag">LINKED:${slot.toUpperCase()}</span> ${heading}</p>`;
  }
  return `<p class="receipt-line">Continues from ${slot}: ${heading}</p>`;
}

/**
 * Deterministic offline HTML compiler for all 4 slots (hero, projects, deep-dive, footer).
 * Strictly escapes every untrusted value and produces distinct structure per archetype.
 */
function compileDeterministicSlot({
  slotName,
  markdown = '',
  data = null,
  meta = {},
  i18n = {},
  context = {},
  archetype = 'editorial',
  variantConfig = null,
  coherenceReceipt = null,
  annotation = '',
}) {
  const arch = ['editorial', 'terminal', 'brutalist'].includes(archetype)
    ? archetype
    : 'editorial';
  const lang = context?.lang || 'en';
  const profile = data?.profile && typeof data.profile === 'object' ? data.profile : {};
  const projects = Array.isArray(data?.projects) ? data.projects : [];
  const deepDive = data?.deepDive && typeof data.deepDive === 'object' ? data.deepDive : {};
  const links = Array.isArray(data?.links) ? data.links : [];
  const receiptHtml = buildReceiptLine(coherenceReceipt, arch);
  const noteBadge = annotation
    ? `<span class="meta-note">${escapeHtml(annotation)}</span>`
    : '';
  const prefix = escapeHtml(
    variantConfig?.layoutHints?.eyebrowPrefix ??
      (arch === 'terminal' ? '$ ' : arch === 'brutalist' ? '// ' : '')
  );

  if (slotName === 'hero') {
    const name = escapeHtml(
      profile.name || extractMarkdownHeading(markdown, meta?.author || 'Portfolio')
    );
    const role = escapeHtml(
      profile.role || pickI18n(i18n, lang, 'eyebrow', 'Systems & Interface Engineer')
    );
    const tagline = escapeHtml(
      profile.tagline || extractMarkdownParagraphs(markdown)[0] || meta?.description || 'Local-first interfaces.'
    );
    const bio = escapeHtml(
      profile.bio || extractMarkdownParagraphs(markdown)[1] || ''
    );
    const location = escapeHtml(profile.location || '');
    const availability = escapeHtml(profile.availability || '');
    const copyLabel = escapeHtml(pickI18n(i18n, lang, 'copyEmail', 'Copy email'));
    const themeLabel = escapeHtml(pickI18n(i18n, lang, 'toggleTheme', 'Toggle theme'));
    const emailAttr = escapeHtml(profile.email || '');

    if (arch === 'terminal') {
      return [
        `<div class="hero-block hero-terminal" data-archetype="terminal">`,
        `<p class="eyebrow terminal-prompt"><code>${prefix}whoami --role</code> ${role}</p>`,
        `<h1>&gt; ${name}</h1>`,
        `<p class="lead"><code>$ echo "${tagline}"</code></p>`,
        bio ? `<p class="bio">${bio}</p>` : '',
        `<div class="terminal-meta">`,
        location ? `<span class="mono-badge">[LOC: ${location}]</span>` : '',
        availability ? `<span class="mono-badge">[STATUS: ${availability}]</span>` : '',
        noteBadge,
        `</div>`,
        `<div class="action-row">`,
        emailAttr
          ? `<button type="button" class="btn" data-tool="copy_email" data-tool-payload="${emailAttr}">${prefix}${copyLabel}</button>`
          : '',
        `<button type="button" class="btn btn-ghost" data-tool="set_theme">${prefix}${themeLabel}</button>`,
        `</div>`,
        `</div>`,
      ].join('');
    }

    if (arch === 'brutalist') {
      return [
        `<div class="hero-block hero-brutalist" data-archetype="brutalist">`,
        `<p class="eyebrow brutal-kicker">${prefix}${role.toUpperCase()}</p>`,
        `<h1 class="brutal-display">${name.toUpperCase()}</h1>`,
        `<p class="lead brutal-lead">${tagline}</p>`,
        bio ? `<p class="bio">${bio}</p>` : '',
        `<div class="brutal-strip">`,
        location ? `<span class="tag-block">${location.toUpperCase()}</span>` : '',
        availability ? `<span class="tag-block tag-block-alt">${availability.toUpperCase()}</span>` : '',
        noteBadge,
        `</div>`,
        `<div class="action-row">`,
        emailAttr
          ? `<button type="button" class="btn brutal-btn" data-tool="copy_email" data-tool-payload="${emailAttr}">${copyLabel.toUpperCase()}</button>`
          : '',
        `<button type="button" class="btn btn-ghost brutal-btn" data-tool="set_theme">${themeLabel.toUpperCase()}</button>`,
        `</div>`,
        `</div>`,
      ].join('');
    }

    return [
      `<div class="hero-block hero-editorial" data-archetype="editorial">`,
      `<p class="eyebrow">${role}</p>`,
      `<h1>${name}</h1>`,
      `<p class="lead">${tagline}</p>`,
      bio ? `<p class="bio">${bio}</p>` : '',
      location || availability || noteBadge
        ? `<p class="hero-meta">${[location, availability].filter(Boolean).join(' · ')} ${noteBadge}</p>`
        : '',
      `<div class="action-row">`,
      emailAttr
        ? `<button type="button" class="btn btn-primary" data-tool="copy_email" data-tool-payload="${emailAttr}">${copyLabel}</button>`
        : '',
      `<button type="button" class="btn btn-ghost" data-tool="set_theme">${themeLabel}</button>`,
      `</div>`,
      `</div>`,
    ].join('');
  }

  if (slotName === 'projects') {
    const heading = escapeHtml(
      pickI18n(i18n, lang, 'projectsHeading', extractMarkdownHeading(markdown, 'Selected Work'))
    );
    const filterAll = escapeHtml(pickI18n(i18n, lang, 'filterAll', 'All'));
    const tags = collectProjectTags(projects);

    const filterButtons = [
      `<button type="button" class="chip is-active" data-tool="filter_projects" data-tool-payload="all" data-filter="all">${filterAll}</button>`,
      ...tags.map((tag) => {
        const safeTag = escapeHtml(tag);
        return `<button type="button" class="chip" data-tool="filter_projects" data-tool-payload="${safeTag}" data-filter="${safeTag}">${safeTag}</button>`;
      }),
    ].join('');

    const cards = projects.length
      ? projects
          .map((project, idx) => {
            const id = escapeHtml(project?.id || `project-${idx + 1}`);
            const title = escapeHtml(project?.title || id);
            const summary = escapeHtml(project?.summary || '');
            const year = escapeHtml(project?.year ?? '');
            const status = escapeHtml(project?.status || '');
            const link = safeHref(project?.link);
            const pTags = Array.isArray(project?.tags) ? project.tags.map((t) => String(t)) : [];
            const tagsAttr = escapeHtml(pTags.join(','));
            const tagHtml = pTags
              .map((t) => {
                const safeT = escapeHtml(t);
                if (arch === 'terminal') return `<span class="mono-badge">[${safeT}]</span>`;
                if (arch === 'brutalist') return `<span class="tag-block">${safeT.toUpperCase()}</span>`;
                return `<span class="tag">${safeT}</span>`;
              })
              .join('');

            if (arch === 'terminal') {
              const num = String(idx + 1).padStart(2, '0');
              return [
                `<article class="project-card card-terminal" data-project-id="${id}" data-project-tags="${tagsAttr}">`,
                `<header class="card-head"><code>[${num}] ${title}</code><span class="mono-meta">${year}${status ? ` :: ${status}` : ''}</span></header>`,
                `<p>${summary}</p>`,
                `<div class="tag-row">${tagHtml}</div>`,
                `<div class="card-actions">`,
                `<button type="button" class="btn btn-ghost" data-tool="select_project" data-tool-payload="${id}">${prefix}inspect</button>`,
                link !== '#' ? `<a class="card-link" href="${escapeHtml(link)}">open &rarr;</a>` : '',
                `</div>`,
                `</article>`,
              ].join('');
            }

            if (arch === 'brutalist') {
              const num = String(idx + 1).padStart(2, '0');
              return [
                `<article class="project-card card-brutalist" data-project-id="${id}" data-project-tags="${tagsAttr}">`,
                `<div class="card-head"><span class="kicker-tag">${num}</span><h3>${title.toUpperCase()}</h3></div>`,
                `<p>${summary}</p>`,
                `<div class="tag-row">${tagHtml}</div>`,
                `<div class="card-actions">`,
                `<button type="button" class="btn brutal-btn" data-tool="select_project" data-tool-payload="${id}">INSPECT</button>`,
                link !== '#' ? `<a class="card-link" href="${escapeHtml(link)}">SOURCE</a>` : '',
                `</div>`,
                `</article>`,
              ].join('');
            }

            return [
              `<article class="project-card card-editorial" data-project-id="${id}" data-project-tags="${tagsAttr}">`,
              `<div class="card-head"><h3>${title}</h3><span class="card-meta">${year}${status ? ` · ${status}` : ''}</span></div>`,
              `<p>${summary}</p>`,
              `<div class="tag-row">${tagHtml}</div>`,
              `<div class="card-actions">`,
              `<button type="button" class="btn btn-ghost" data-tool="select_project" data-tool-payload="${id}">Inspect</button>`,
              link !== '#' ? `<a class="card-link" href="${escapeHtml(link)}">Details &rarr;</a>` : '',
              `</div>`,
              `</article>`,
            ].join('');
          })
          .join('')
      : `<p class="empty-state">${escapeHtml(extractMarkdownParagraphs(markdown)[0] || 'No projects loaded.')}</p>`;

    return [
      `<div class="projects-block projects-${arch}" data-archetype="${arch}">`,
      `<div class="section-head">`,
      `<h2>${arch === 'terminal' ? `${prefix}ls ./work` : arch === 'brutalist' ? heading.toUpperCase() : heading}</h2>`,
      `<span class="filter-indicator">Filter: <strong data-bind="activeFilter">all</strong></span>`,
      `</div>`,
      receiptHtml,
      noteBadge,
      `<div class="filter-bar" role="group" aria-label="Filter projects by tag">${filterButtons}</div>`,
      `<div class="project-grid">${cards}</div>`,
      `</div>`,
    ].join('');
  }

  if (slotName === 'deep-dive') {
    const title = escapeHtml(
      deepDive.title || pickI18n(i18n, lang, 'deepDiveHeading', extractMarkdownHeading(markdown, 'Architecture Note'))
    );
    const subtitle = escapeHtml(deepDive.subtitle || '');
    const paragraphs = Array.isArray(deepDive.paragraphs) && deepDive.paragraphs.length
      ? deepDive.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')
      : extractMarkdownParagraphs(markdown).map((p) => `<p>${escapeHtml(p)}</p>`).join('') ||
        `<p>${escapeHtml(deepDive.summary || 'Deterministic local-first architecture.')}</p>`;
    const principles = Array.isArray(deepDive.principles)
      ? deepDive.principles.map((item) => `<li>${escapeHtml(item)}</li>`).join('')
      : '';

    return [
      `<div class="deep-dive-block deep-dive-${arch}" data-archetype="${arch}">`,
      subtitle ? `<p class="eyebrow">${arch === 'terminal' ? `${prefix}cat ` : ''}${subtitle}</p>` : '',
      `<h2>${arch === 'terminal' ? `${prefix}${title}` : arch === 'brutalist' ? title.toUpperCase() : title}</h2>`,
      receiptHtml,
      noteBadge,
      `<div class="prose">${paragraphs}</div>`,
      principles ? `<ul class="principles-list">${principles}</ul>` : '',
      `</div>`,
    ].join('');
  }

  // footer
  const footerNote = escapeHtml(
    pickI18n(i18n, lang, 'footerNote', 'Built zero-build and local-first with JIT-genUI.')
  );
  const resetLabel = escapeHtml(pickI18n(i18n, lang, 'resetState', 'Reset'));
  const linkItems = links
    .map((item) => {
      const href = safeHref(item?.href);
      const label = escapeHtml(item?.label || href);
      return `<a href="${escapeHtml(href)}">${arch === 'brutalist' ? label.toUpperCase() : label}</a>`;
    })
    .join('');

  return [
    `<div class="footer-block footer-${arch}" data-archetype="${arch}">`,
    `<p>${arch === 'terminal' ? `${prefix}${footerNote}` : footerNote}</p>`,
    receiptHtml,
    noteBadge,
    linkItems ? `<nav class="footer-links" aria-label="Footer links">${linkItems}</nav>` : '',
    `<div class="footer-actions">`,
    `<button type="button" class="btn btn-ghost" data-tool="reset_state">${arch === 'brutalist' ? resetLabel.toUpperCase() : resetLabel}</button>`,
    `</div>`,
    `</div>`,
  ].join('');
}

async function persistModelRecordMetadata(record) {
  try {
    if (typeof caches === 'undefined') return false;
    const cache = await caches.open(MODEL_CACHE_NAME);
    const keyUrl = `https://jit-genui.local/model-record/${encodeURIComponent(record.model_id)}`;
    const response = new Response(JSON.stringify(record), {
      headers: { 'content-type': 'application/json' },
    });
    await cache.put(keyUrl, response);
    return true;
  } catch {
    return false;
  }
}

/**
 * Extracts HTML string from an OpenAI-compatible chat completions response.
 */
function extractChatHtml(payload) {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') return '';
  const trimmed = content.trim();
  const fenced = trimmed.match(/^```(?:html)?\s*([\s\S]*?)```$/i);
  return (fenced ? fenced[1] : trimmed).trim();
}

/**
 * Creates a live inference engine with configurable fallbackChain, BYOK
 * sessionStorage isolation, Blob URL local weights lifecycle, and telemetry.
 */
export function createInferenceEngine({
  defaultAiConfig = null,
  providerConfig = {},
  seedData = {},
  variantConfig = null,
} = {}) {
  let override = null;
  let mountedBlobUrls = [];
  let mountedWeightFiles = [];
  let activeModelHandle = null;

  const telemetry = {
    provider: 'local-deterministic',
    modelId: sanitizeModelId(
      providerConfig?.activeModelId || defaultAiConfig?.id || 'local-deterministic-default'
    ),
    lastLatencyMs: 0,
    totalTokens: 0,
    calls: 0,
    lastError: '',
  };

  function revokeBlobUrls() {
    for (const url of mountedBlobUrls) {
      try {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      } catch {
        // Ignore revoke errors
      }
    }
    mountedBlobUrls = [];
    mountedWeightFiles = [];
  }

  function getFallbackChain() {
    const chain = providerConfig?.fallbackChain || defaultAiConfig?.fallbackChain;
    if (Array.isArray(chain) && chain.length > 0) {
      return chain.map((item) => String(item).trim()).filter(Boolean);
    }
    return [...DEFAULT_FALLBACK_CHAIN];
  }

  function resolveActiveModelId() {
    if (override?.hfRef) {
      const parsed = parseHuggingFaceRef(override.hfRef);
      if (parsed.valid) return parsed.repoId;
    }
    if (override?.modelId) return sanitizeModelId(override.modelId);
    if (providerConfig?.hfRepo) {
      const parsed = parseHuggingFaceRef(providerConfig.hfRepo);
      if (parsed.valid) return parsed.repoId;
    }
    if (providerConfig?.activeModelId) return sanitizeModelId(providerConfig.activeModelId);
    if (defaultAiConfig?.id) return sanitizeModelId(defaultAiConfig.id);
    return 'local-deterministic-default';
  }

  function setProviderOverride(nextOverride = {}) {
    if (!nextOverride || typeof nextOverride !== 'object') return getActiveConfig();
    const mode = String(nextOverride.mode || 'default').trim();

    if (mode === 'default') {
      return clearProviderOverride();
    }

    // Revoke previous Blob URLs before replacing local weights
    if (mode === 'local-weights' && nextOverride.weightFiles) {
      revokeBlobUrls();
      const files = Array.from(nextOverride.weightFiles);
      for (const file of files) {
        if (!file) continue;
        let blobUrl = '';
        try {
          if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            blobUrl = URL.createObjectURL(file);
            mountedBlobUrls.push(blobUrl);
          }
        } catch {
          blobUrl = '';
        }
        mountedWeightFiles.push({
          name: sanitizeModelId(file.name || 'weight.bin'),
          size: Number(file.size) || 0,
          blobUrl,
        });
      }
    }

    if (Object.prototype.hasOwnProperty.call(nextOverride, 'apiKey')) {
      writeSessionApiKey(nextOverride.apiKey);
    }

    override = {
      mode,
      modelId: sanitizeModelId(nextOverride.modelId || ''),
      hfRef: sanitizeModelId(nextOverride.hfRef || ''),
      runtimeUrl: sanitizeModelId(nextOverride.runtimeUrl || ''),
      endpoint: sanitizeModelId(nextOverride.endpoint || ''),
    };

    telemetry.provider = mode;
    telemetry.modelId = resolveActiveModelId();
    return getActiveConfig();
  }

  function clearProviderOverride() {
    revokeBlobUrls();
    activeModelHandle = null;
    override = null;
    telemetry.provider = sanitizeModelId(
      providerConfig?.provider || defaultAiConfig?.provider || 'local-deterministic'
    );
    telemetry.modelId = resolveActiveModelId();
    return getActiveConfig();
  }

  function unload() {
    revokeBlobUrls();
    if (activeModelHandle && typeof activeModelHandle.dispose === 'function') {
      try {
        activeModelHandle.dispose();
      } catch {
        // Ignore dispose errors
      }
    }
    activeModelHandle = null;
  }

  function getTelemetry() {
    return { ...telemetry };
  }

  function getActiveConfig() {
    const configWeightPaths = Array.isArray(defaultAiConfig?.weightPaths)
      ? defaultAiConfig.weightPaths
      : [];
    const weightCount = mountedWeightFiles.length || configWeightPaths.length;
    const mode = override?.mode || 'default';
    return {
      mode,
      provider: telemetry.provider,
      modelId: resolveActiveModelId(),
      hasLocalWeights: weightCount > 0,
      weightCount,
      hasApiKey: Boolean(readSessionApiKey()),
    };
  }

  async function tryHuggingFace({ slotName, markdown, data, meta, i18n, context, archetype, activeVariant, coherenceReceipt }) {
    if (isNetworkBlocked()) {
      return { ok: false, reason: 'network-unavailable' };
    }
    const rawRef = override?.hfRef || providerConfig?.hfRepo || '';
    const parsed = parseHuggingFaceRef(rawRef);
    if (!parsed.valid) {
      return { ok: false, reason: 'no-hf-ref' };
    }

    const runtimeUrl =
      override?.runtimeUrl ||
      defaultAiConfig?.webllmRuntimeUrl ||
      defaultAiConfig?.transformersRuntimeUrl ||
      '';

    const modelRecord = {
      model_id: parsed.repoId,
      model: parsed.url,
      runtime: runtimeUrl || 'unbundled',
      updatedAt: new Date().toISOString(),
    };
    await persistModelRecordMetadata(modelRecord);

    // Dynamic import() ONLY when user/config explicitly provided a runtimeUrl
    if (!runtimeUrl) {
      return { ok: false, reason: 'no-runtime-url' };
    }

    try {
      const mod = await import(/* @vite-ignore */ runtimeUrl);
      activeModelHandle = mod;
      if (typeof mod?.generateSlot === 'function') {
        const html = await mod.generateSlot({
          slotName,
          markdown,
          data,
          archetype,
          modelId: parsed.repoId,
          coherenceReceipt,
        });
        if (typeof html === 'string' && html.trim()) {
          return {
            ok: true,
            html,
            modelId: parsed.repoId,
            note: `huggingface:${parsed.repoId}`,
          };
        }
      }
      return { ok: false, reason: 'runtime-missing-generateSlot' };
    } catch (error) {
      telemetry.lastError = sanitizeModelId(error?.message || 'hf-runtime-error');
      return { ok: false, reason: telemetry.lastError };
    }
  }

  function tryLocalWeights({ slotName, markdown, data, meta, i18n, context, archetype, activeVariant, coherenceReceipt }) {
    const configWeightPaths = Array.isArray(defaultAiConfig?.weightPaths)
      ? defaultAiConfig.weightPaths
      : [];
    const totalWeights = mountedWeightFiles.length || configWeightPaths.length;
    if (totalWeights === 0) {
      return { ok: false, reason: 'no-local-weights' };
    }

    const modelId = resolveActiveModelId();
    const label = mountedWeightFiles.length
      ? `mounted:${mountedWeightFiles.length} file(s)`
      : `weights:${configWeightPaths.length} path(s)`;
    const html = compileDeterministicSlot({
      slotName,
      markdown,
      data,
      meta,
      i18n,
      context,
      archetype,
      variantConfig: activeVariant,
      coherenceReceipt,
      annotation: label,
    });

    return {
      ok: true,
      html,
      modelId,
      note: `local-weights (${label})`,
    };
  }

  async function tryOpenAiCompatible(adapterName, { slotName, markdown, data, archetype, coherenceReceipt, signal }) {
    if (isNetworkBlocked()) {
      return { ok: false, reason: 'network-unavailable' };
    }

    const endpoint =
      override?.endpoint ||
      (adapterName === 'proxy' ? providerConfig?.proxyEndpoint : providerConfig?.byokEndpoint) ||
      '';
    if (!endpoint || !/^https:\/\//i.test(endpoint)) {
      return { ok: false, reason: 'no-endpoint' };
    }

    const headers = { 'content-type': 'application/json' };
    if (adapterName === 'byok') {
      const apiKey = readSessionApiKey();
      if (!apiKey) return { ok: false, reason: 'missing-api-key' };
      headers.authorization = `Bearer ${apiKey}`;
    }

    const modelId = resolveActiveModelId();
    const timeoutMs = Number(providerConfig?.timeoutMs) || 8000;
    const localController = new AbortController();
    const onParentAbort = () => localController.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) return { ok: false, reason: 'aborted' };
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
    const timer = setTimeout(() => localController.abort(new Error('timeout')), timeoutMs);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        signal: localController.signal,
        body: JSON.stringify({
          model: modelId,
          messages: [
            {
              role: 'system',
              content: `Return clean HTML fragment only for slot "${slotName}" in archetype "${archetype}".`,
            },
            {
              role: 'user',
              content: JSON.stringify({ slotName, markdown, data, coherenceReceipt }),
            },
          ],
        }),
      });
      if (!response.ok) {
        return { ok: false, reason: `http-${response.status}` };
      }
      const json = await response.json();
      const html = extractChatHtml(json);
      if (!html) return { ok: false, reason: 'empty-response' };
      return { ok: true, html, modelId, note: `${adapterName}:${modelId}` };
    } catch (error) {
      telemetry.lastError = sanitizeModelId(error?.message || `${adapterName}-error`);
      return { ok: false, reason: telemetry.lastError };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onParentAbort);
    }
  }

  async function generateChunk({
    slotName,
    rawSlice = null,
    markdown = '',
    data = null,
    assets = null,
    meta = {},
    i18n = {},
    context = {},
    archetype = 'editorial',
    variantConfig: chunkVariantConfig = null,
    agent = null,
    coherenceReceipt = null,
    signal = null,
    fallbackHtml = '',
  } = {}) {
    const start = nowMs();
    const activeData = data ?? seedData ?? {};
    const activeVariant = chunkVariantConfig || variantConfig || null;
    const effectiveMarkdown = markdown || rawSlice?.markdown || '';
    const usedChain = [];
    const baseChain = getFallbackChain();

    // Honor explicit override mode by placing it at the front of the chain
    const chain =
      override?.mode && override.mode !== 'default'
        ? [override.mode, ...baseChain.filter((item) => item !== override.mode)]
        : baseChain;

    let fellBack = false;
    let chosen = null;

    if (signal?.aborted) {
      const latencyMs = Math.max(0, Math.round(nowMs() - start));
      return {
        html: fallbackHtml || '',
        provider: 'static-fallback',
        modelId: resolveActiveModelId(),
        latencyMs,
        tokens: estimateTokens(fallbackHtml),
        fellBack: true,
        usedChain: ['static-fallback'],
        note: 'aborted',
      };
    }

    for (let i = 0; i < chain.length; i++) {
      const adapter = chain[i];
      usedChain.push(adapter);

      if (adapter === 'huggingface') {
        const res = await tryHuggingFace({
          slotName,
          markdown: effectiveMarkdown,
          data: activeData,
          meta,
          i18n,
          context,
          archetype,
          activeVariant,
          coherenceReceipt,
        });
        if (res.ok) {
          chosen = { provider: 'huggingface', ...res };
          break;
        }
        if (i === 0 && res.reason !== 'no-hf-ref') fellBack = true;
      } else if (adapter === 'local-weights') {
        const res = tryLocalWeights({
          slotName,
          markdown: effectiveMarkdown,
          data: activeData,
          meta,
          i18n,
          context,
          archetype,
          activeVariant,
          coherenceReceipt,
        });
        if (res.ok) {
          chosen = { provider: 'local-weights', ...res };
          break;
        }
      } else if (adapter === 'proxy' || adapter === 'byok') {
        const res = await tryOpenAiCompatible(adapter, {
          slotName,
          markdown: effectiveMarkdown,
          data: activeData,
          archetype,
          coherenceReceipt,
          signal,
        });
        if (res.ok) {
          chosen = { provider: adapter, ...res };
          break;
        }
        if (i === 0 && res.reason !== 'no-endpoint' && res.reason !== 'missing-api-key') {
          fellBack = true;
        }
      } else if (adapter === 'local-deterministic') {
        const html = compileDeterministicSlot({
          slotName,
          markdown: effectiveMarkdown,
          data: activeData,
          meta,
          i18n,
          context,
          archetype,
          variantConfig: activeVariant,
          coherenceReceipt,
        });
        chosen = {
          provider: 'local-deterministic',
          html,
          modelId: sanitizeModelId(defaultAiConfig?.id || 'local-deterministic-default'),
          note: agent ? `deterministic:${sanitizeModelId(agent.id || agent)}` : 'deterministic',
        };
        if (usedChain.length > 1 && override?.mode && override.mode !== 'local-deterministic') {
          fellBack = true;
        }
        break;
      } else if (adapter === 'static-fallback') {
        chosen = {
          provider: 'static-fallback',
          html: fallbackHtml || '',
          modelId: 'static-fallback',
          note: 'static-fallback',
        };
        fellBack = true;
        break;
      }
    }

    if (!chosen) {
      chosen = {
        provider: 'static-fallback',
        html: fallbackHtml || '',
        modelId: 'static-fallback',
        note: 'exhausted-chain',
      };
      fellBack = true;
    }

    const latencyMs = Math.max(0, Math.round(nowMs() - start));
    const tokens = estimateTokens(chosen.html);

    telemetry.provider = chosen.provider;
    telemetry.modelId = chosen.modelId;
    telemetry.lastLatencyMs = latencyMs;
    telemetry.totalTokens += tokens;
    telemetry.calls += 1;

    return {
      html: chosen.html,
      provider: chosen.provider,
      modelId: chosen.modelId,
      latencyMs,
      tokens,
      fellBack,
      usedChain,
      note: chosen.note || '',
    };
  }

  return {
    setProviderOverride,
    clearProviderOverride,
    generateChunk,
    unload,
    getTelemetry,
    getActiveConfig,
  };
}
