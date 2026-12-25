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

import {
  cleanStreamOutput,
  parseSseStream,
  createCallbackStream,
  estimateTokens,
} from './streamer.js';

const SESSION_API_KEY = 'jit_genui_api_key';
const MODEL_CACHE_NAME = 'jit-genui-models';
const SYNTHESIS_MODES = Object.freeze(['freeform', 'hybrid-stream', 'slot-strict']);
const LIVE_AI_PROVIDERS = new Set(['local-server', 'huggingface', 'proxy', 'byok']);
const LOCAL_SERVER_CORS_FIX =
  'Start Ollama with CORS enabled: `OLLAMA_ORIGINS=* ollama serve`. If calling localhost from an https:// page (such as GitHub Pages), check your browser Private Network Access (PNA) / localhost / mixed-content permission (Safari is stricter than Chrome).';
const DEFAULT_FALLBACK_CHAIN = Object.freeze([
  'local-server',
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

/**
 * Allows http://localhost and http://127.0.0.1 (any port) for local AI servers
 * such as Ollama or LM Studio, plus any https:// URL. Rejects all other origins.
 */
export function isAllowedLocalEndpoint(url) {
  const value = String(url ?? '').trim();
  if (!value || /[\u0000-\u001F\u007F]/.test(value)) return false;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol === 'https:') return true;
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
  ) {
    return true;
  }
  return false;
}

function deriveModelsUrl(endpoint) {
  const parsed = new URL(endpoint);
  const path = parsed.pathname.replace(/\/+$/, '');
  if (/\/v1\/chat\/completions$/i.test(path)) {
    parsed.pathname = path.replace(/\/chat\/completions$/i, '/models');
  } else if (/\/chat\/completions$/i.test(path)) {
    parsed.pathname = path.replace(/\/chat\/completions$/i, '/models');
  } else if (/\/v1$/i.test(path)) {
    parsed.pathname = `${path}/models`;
  } else if (/\/models$/i.test(path)) {
    parsed.pathname = path;
  } else {
    parsed.pathname = `${path}/v1/models`.replace(/\/{2,}/g, '/');
  }
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

/**
 * Probes a local OpenAI-compatible server (Ollama / LM Studio) via /v1/models.
 * Returns { ok, endpoint, modelsUrl, models, error, corsFix }.
 */
export async function pingLocalServer(endpoint, { timeoutMs = 2500 } = {}) {
  const target = String(endpoint ?? '').trim();
  if (!isAllowedLocalEndpoint(target)) {
    return {
      ok: false,
      endpoint: target,
      modelsUrl: '',
      models: [],
      error: 'Endpoint must be https:// or http://localhost / http://127.0.0.1.',
      corsFix: LOCAL_SERVER_CORS_FIX,
    };
  }

  let modelsUrl = '';
  try {
    modelsUrl = deriveModelsUrl(target);
  } catch {
    return {
      ok: false,
      endpoint: target,
      modelsUrl: '',
      models: [],
      error: 'Invalid endpoint URL.',
      corsFix: LOCAL_SERVER_CORS_FIX,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);

  try {
    const response = await fetch(modelsUrl, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        endpoint: target,
        modelsUrl,
        models: [],
        error: `HTTP ${response.status} from ${modelsUrl}`,
        corsFix: LOCAL_SERVER_CORS_FIX,
      };
    }

    const payload = await response.json();
    const rawList = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
        ? payload.models
        : [];
    const models = rawList
      .map((item) => {
        if (typeof item === 'string') return sanitizeModelId(item);
        return sanitizeModelId(item?.id || item?.name || item?.model || '');
      })
      .filter(Boolean);

    return {
      ok: true,
      endpoint: target,
      modelsUrl,
      models,
      error: '',
      corsFix: '',
    };
  } catch (error) {
    const message = sanitizeModelId(
      error?.name === 'AbortError'
        ? `Timed out after ${timeoutMs}ms contacting ${modelsUrl}`
        : error?.message || `Network/CORS error contacting ${modelsUrl}`
    );
    return {
      ok: false,
      endpoint: target,
      modelsUrl,
      models: [],
      error: message,
      corsFix: LOCAL_SERVER_CORS_FIX,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Builds system/user prompts for freeform full-page HTML+CSS generation.
 * Treats model.html strictly as LOOSE inspiration, not a rigid template.
 */
export function buildFreeformPrompt({
  contentMd = '',
  data = null,
  assets = null,
  modelHtml = '',
  vibePrompt = '',
  temperature = 0.7,
} = {}) {
  const numericTemp = Number.isFinite(Number(temperature))
    ? Math.max(0, Math.min(2, Number(temperature)))
    : 0.7;

  const system = [
    'You are an expressive, principal frontend designer and HTML/CSS craftsperson.',
    'Generate a complete, self-contained HTML+CSS web page from the provided content, structured data, assets, and vibe prompt.',
    'CRITICAL RULES:',
    '- Output RAW HTML only, starting immediately with <!doctype html> or <html>. Do NOT wrap in markdown fences and do NOT write any preamble or commentary.',
    '- Design freely: craft custom inline <style> with bespoke layout, typography, color palette, spacing rhythm, borders, and pure CSS micro-visuals.',
    '- Treat any provided modelHtml strictly as LOOSE inspiration for tone and rough structure — do NOT copy its layout rigidly.',
    '- STRICT SECURITY: NO <script> tags, NO inline on* event handlers (onclick, onload, etc.), NO javascript: URLs, NO <iframe>/<object>/<embed>, NO @import, and NO external url(...) font/stylesheet/image requests.',
    '- Use only local system fonts, inline CSS gradients/shapes, and relative/https content links from the provided data.',
    '- Ensure strong contrast, responsive layout, semantic HTML (<header>, <main>, <section>, <footer>), and readable hierarchy on both desktop and mobile.',
  ].join('\n');

  const userPayload = {
    vibePrompt: String(vibePrompt ?? '').trim() || 'Clean, original, expressive web page honoring the content.',
    contentMd: String(contentMd ?? '').trim(),
    data: data && typeof data === 'object' ? data : {},
    assets: assets ?? {},
    looseInspirationModelHtml: String(modelHtml ?? '').trim().slice(0, 6000),
  };

  const user = [
    'Create a unique, complete HTML+CSS document that brings this content to life.',
    'Remember: looseInspirationModelHtml is LOOSE inspiration only — invent a fresh layout, typography, palette, and CSS micro-visuals that fit the vibePrompt.',
    '',
    JSON.stringify(userPayload, null, 2),
  ].join('\n');

  return {
    system,
    user,
    temperature: numericTemp,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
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
  return cleanStreamOutput(content);
}

function normalizeSynthesisMode(value) {
  const mode = String(value ?? '').trim().toLowerCase();
  if (SYNTHESIS_MODES.includes(mode)) return mode;
  return 'freeform';
}

function normalizeTemperature(value, fallback = 0.7) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(2, num));
}

/**
 * Creates a live inference engine with configurable fallbackChain, BYOK
 * sessionStorage isolation, Blob URL local weights lifecycle, local-server
 * (Ollama / LM Studio) streaming, freeform synthesis, and honest telemetry.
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

  const initialSynthesisMode = normalizeSynthesisMode(
    providerConfig?.synthesisMode || defaultAiConfig?.synthesisMode || 'freeform'
  );

  const telemetry = {
    provider: 'local-deterministic',
    modeState: 'offline-preview',
    synthesisMode: initialSynthesisMode,
    modelId: sanitizeModelId(
      providerConfig?.activeModelId || defaultAiConfig?.id || 'local-deterministic-default'
    ),
    lastLatencyMs: 0,
    totalTokens: 0,
    tokensPerSec: 0,
    calls: 0,
    lastError: '',
    corsFix: '',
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

  function resolveEndpoint(adapterName) {
    if (override?.endpoint && (override.mode === adapterName || !override.mode)) {
      return override.endpoint;
    }
    if (adapterName === 'local-server') {
      return String(
        providerConfig?.localServerUrl || defaultAiConfig?.localServerUrl || ''
      ).trim();
    }
    if (adapterName === 'proxy') {
      return String(
        providerConfig?.proxyEndpoint || defaultAiConfig?.proxyEndpoint || ''
      ).trim();
    }
    if (adapterName === 'byok') {
      return String(
        providerConfig?.byokEndpoint || defaultAiConfig?.byokEndpoint || ''
      ).trim();
    }
    return '';
  }

  function resolveSynthesisMode() {
    if (override?.synthesisMode) return normalizeSynthesisMode(override.synthesisMode);
    return normalizeSynthesisMode(
      providerConfig?.synthesisMode || defaultAiConfig?.synthesisMode || 'freeform'
    );
  }

  function resolveTemperature(requested) {
    if (requested !== undefined && requested !== null && requested !== '') {
      return normalizeTemperature(requested, 0.7);
    }
    if (override?.temperature !== undefined && override?.temperature !== '') {
      return normalizeTemperature(override.temperature, 0.7);
    }
    if (providerConfig?.temperature !== undefined && providerConfig?.temperature !== '') {
      return normalizeTemperature(providerConfig.temperature, 0.7);
    }
    if (defaultAiConfig?.temperature !== undefined && defaultAiConfig?.temperature !== '') {
      return normalizeTemperature(defaultAiConfig.temperature, 0.7);
    }
    return 0.7;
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

  function hasConfiguredLiveProvider() {
    if (override?.mode && LIVE_AI_PROVIDERS.has(override.mode)) {
      if (override.mode === 'huggingface') {
        return parseHuggingFaceRef(override.hfRef || providerConfig?.hfRepo || '').valid;
      }
      if (override.mode === 'local-server') {
        return isAllowedLocalEndpoint(resolveEndpoint('local-server'));
      }
      if (override.mode === 'proxy') {
        return /^https:\/\//i.test(resolveEndpoint('proxy'));
      }
      if (override.mode === 'byok') {
        return /^https:\/\//i.test(resolveEndpoint('byok')) && Boolean(readSessionApiKey());
      }
    }
    if (isAllowedLocalEndpoint(resolveEndpoint('local-server'))) return true;
    if (parseHuggingFaceRef(providerConfig?.hfRepo || defaultAiConfig?.hfRepo || '').valid) {
      const rt =
        override?.runtimeUrl ||
        defaultAiConfig?.webllmRuntimeUrl ||
        defaultAiConfig?.transformersRuntimeUrl ||
        '';
      if (rt) return true;
    }
    if (/^https:\/\//i.test(resolveEndpoint('proxy'))) return true;
    if (/^https:\/\//i.test(resolveEndpoint('byok')) && Boolean(readSessionApiKey())) return true;
    return false;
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
      synthesisMode: nextOverride.synthesisMode
        ? normalizeSynthesisMode(nextOverride.synthesisMode)
        : '',
      temperature:
        nextOverride.temperature !== undefined && nextOverride.temperature !== ''
          ? normalizeTemperature(nextOverride.temperature, 0.7)
          : '',
    };

    telemetry.provider = mode;
    telemetry.modelId = resolveActiveModelId();
    telemetry.synthesisMode = resolveSynthesisMode();
    telemetry.modeState = LIVE_AI_PROVIDERS.has(mode) ? 'ai-live' : 'offline-preview';
    telemetry.lastError = '';
    telemetry.corsFix = '';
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
    telemetry.synthesisMode = resolveSynthesisMode();
    telemetry.modeState = hasConfiguredLiveProvider() ? 'ai-live' : 'offline-preview';
    telemetry.lastError = '';
    telemetry.corsFix = '';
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
      modeState: telemetry.modeState,
      synthesisMode: resolveSynthesisMode(),
      streaming: providerConfig?.streaming !== false,
      temperature: resolveTemperature(),
      provider: telemetry.provider,
      modelId: resolveActiveModelId(),
      localServerUrl: resolveEndpoint('local-server'),
      proxyEndpoint: resolveEndpoint('proxy'),
      byokEndpoint: resolveEndpoint('byok'),
      hasLiveProvider: hasConfiguredLiveProvider(),
      hasLocalWeights: weightCount > 0,
      weightCount,
      hasApiKey: Boolean(readSessionApiKey()),
      lastError: telemetry.lastError,
      corsFix: telemetry.corsFix,
    };
  }

  async function tryHuggingFace({
    slotName,
    markdown,
    data,
    assets,
    modelHtml,
    vibePrompt,
    temperature,
    archetype,
    coherenceReceipt,
    signal,
    onProgress,
    onStreamChunk,
    freeform = false,
  }) {
    if (isNetworkBlocked()) {
      return { ok: false, reason: 'network-unavailable' };
    }
    const rawRef = override?.hfRef || providerConfig?.hfRepo || defaultAiConfig?.hfRepo || '';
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

      const streamAdapter =
        typeof onStreamChunk === 'function'
          ? createCallbackStream({
              signal,
              onTelemetry: (t) => {
                telemetry.tokensPerSec = t.tokensPerSec;
                telemetry.totalTokens = t.tokens;
              },
            })
          : null;

      const consumeStream = async (runner) => {
        const task = Promise.resolve(runner(streamAdapter)).then(
          (res) => {
            streamAdapter.end();
            return res;
          },
          (err) => {
            streamAdapter.abort(err);
            throw err;
          }
        );

        let lastChunk = null;
        for await (const chunk of streamAdapter.iterate()) {
          lastChunk = chunk;
          onStreamChunk(chunk);
        }
        const directResult = await task;
        return lastChunk?.cleaned || cleanStreamOutput(directResult || '');
      };

      const callParams = freeform
        ? {
            ...buildFreeformPrompt({
              contentMd: markdown,
              data,
              assets,
              modelHtml,
              vibePrompt,
              temperature: resolveTemperature(temperature),
            }),
            modelId: parsed.repoId,
            signal,
            onProgress,
          }
        : {
            slotName,
            markdown,
            data,
            archetype,
            modelId: parsed.repoId,
            coherenceReceipt,
            signal,
            onProgress,
          };

      if (freeform && typeof mod?.generateFreeform === 'function') {
        const html = streamAdapter
          ? await consumeStream((adapter) =>
              mod.generateFreeform({
                ...callParams,
                onToken: (tok) => adapter.push(tok),
              })
            )
          : cleanStreamOutput(await mod.generateFreeform(callParams));
        if (html) {
          return {
            ok: true,
            html,
            modelId: parsed.repoId,
            modeState: 'ai-live',
            note: `huggingface-freeform:${parsed.repoId}`,
          };
        }
      }

      if (typeof mod?.generateSlot === 'function') {
        const html = streamAdapter
          ? await consumeStream((adapter) =>
              mod.generateSlot({
                ...callParams,
                onToken: (tok) => adapter.push(tok),
              })
            )
          : cleanStreamOutput(await mod.generateSlot(callParams));
        if (html) {
          return {
            ok: true,
            html,
            modelId: parsed.repoId,
            modeState: 'ai-live',
            note: `huggingface:${parsed.repoId}`,
          };
        }
      }

      return { ok: false, reason: 'runtime-missing-generate-handler' };
    } catch (error) {
      const msg = sanitizeModelId(error?.message || 'hf-runtime-error');
      telemetry.lastError = msg;
      return { ok: false, reason: msg, error: msg };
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
      modeState: 'offline-preview',
      note: `local-weights (${label})`,
    };
  }

  async function tryOpenAiCompatible(
    adapterName,
    {
      slotName,
      markdown,
      data,
      archetype,
      coherenceReceipt,
      signal,
      onStreamChunk,
      userPrompt,
      messages: customMessages = null,
      temperature,
      maxTokens,
      freeform = false,
    }
  ) {
    if (adapterName !== 'local-server' && isNetworkBlocked()) {
      return { ok: false, reason: 'network-unavailable' };
    }

    const endpoint = resolveEndpoint(adapterName);
    if (!endpoint) {
      return { ok: false, reason: 'no-endpoint' };
    }

    const validEndpoint =
      adapterName === 'local-server'
        ? isAllowedLocalEndpoint(endpoint)
        : /^https:\/\//i.test(endpoint);
    if (!validEndpoint) {
      const reason =
        adapterName === 'local-server'
          ? 'invalid-local-endpoint'
          : 'endpoint-must-be-https';
      telemetry.lastError = reason;
      if (adapterName === 'local-server') {
        telemetry.corsFix = LOCAL_SERVER_CORS_FIX;
        return { ok: false, reason, error: reason, corsFix: LOCAL_SERVER_CORS_FIX };
      }
      return { ok: false, reason, error: reason };
    }

    const headers = { 'content-type': 'application/json' };
    if (adapterName === 'byok') {
      const apiKey = readSessionApiKey();
      if (!apiKey) return { ok: false, reason: 'missing-api-key' };
      headers.authorization = `Bearer ${apiKey}`;
    }

    const modelId = resolveActiveModelId();
    const timeoutMs =
      Number(providerConfig?.timeoutMs) || (adapterName === 'local-server' ? 60000 : 15000);
    const localController = new AbortController();
    const onParentAbort = () => localController.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) return { ok: false, reason: 'aborted' };
      signal.addEventListener('abort', onParentAbort, { once: true });
    }
    const timer = setTimeout(() => localController.abort(new Error('timeout')), timeoutMs);

    const streamingEnabled = providerConfig?.streaming !== false;
    const wantsStream = typeof onStreamChunk === 'function' && streamingEnabled;
    const resolvedTemp = resolveTemperature(temperature);
    const resolvedMaxTokens = Number(maxTokens ?? providerConfig?.maxTokens) || (freeform ? 4096 : 1200);

    const messages = Array.isArray(customMessages) && customMessages.length > 0
      ? customMessages
      : [
          {
            role: 'system',
            content: `Return clean semantic HTML fragment only (no markdown fences, no <script>, no inline on* handlers) for slot "${slotName}" in archetype "${archetype}". Honor contract selectors (hero: h1+p, projects: h2, deep-dive: h2+p, footer: p).`,
          },
          {
            role: 'user',
            content: JSON.stringify({
              slotName,
              userPrompt: userPrompt || '',
              markdown,
              data,
              coherenceReceipt,
            }),
          },
        ];

    try {
      const body = {
        model: modelId,
        stream: wantsStream,
        temperature: resolvedTemp,
        max_tokens: resolvedMaxTokens,
        messages,
      };

      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        signal: localController.signal,
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const reason = `http-${response.status}`;
        telemetry.lastError = reason;
        if (adapterName === 'local-server') {
          telemetry.corsFix = LOCAL_SERVER_CORS_FIX;
          return { ok: false, reason, error: reason, corsFix: LOCAL_SERVER_CORS_FIX };
        }
        return { ok: false, reason, error: reason };
      }

      const contentType = response.headers?.get?.('content-type') || '';
      if (wantsStream && contentType.includes('text/event-stream') && response.body?.getReader) {
        let lastChunk = null;
        for await (const chunk of parseSseStream(response, {
          signal: localController.signal,
          onTelemetry: (t) => {
            telemetry.tokensPerSec = t.tokensPerSec;
          },
          onChunk: (chunk) => {
            onStreamChunk(chunk);
          },
        })) {
          lastChunk = chunk;
        }
        const cleaned = lastChunk?.cleaned || '';
        if (!cleaned) {
          telemetry.lastError = 'empty-stream';
          return { ok: false, reason: 'empty-stream', error: 'empty-stream' };
        }
        telemetry.lastError = '';
        telemetry.corsFix = '';
        return {
          ok: true,
          html: cleaned,
          modelId,
          modeState: 'ai-live',
          tokens: lastChunk?.tokens || estimateTokens(cleaned),
          tokensPerSec: lastChunk?.tokensPerSec || 0,
          note: `${adapterName}-stream:${modelId}`,
        };
      }

      const json = await response.json();
      const cleaned = extractChatHtml(json);
      if (!cleaned) {
        telemetry.lastError = 'empty-response';
        return { ok: false, reason: 'empty-response', error: 'empty-response' };
      }
      if (typeof onStreamChunk === 'function') {
        const tokens = estimateTokens(cleaned);
        onStreamChunk({
          delta: cleaned,
          raw: cleaned,
          cleaned,
          tokens,
          elapsedMs: 0,
          tokensPerSec: 0,
          isBoundary: true,
          toString() {
            return this.cleaned;
          },
        });
      }
      telemetry.lastError = '';
      telemetry.corsFix = '';
      return {
        ok: true,
        html: cleaned,
        modelId,
        modeState: 'ai-live',
        note: `${adapterName}:${modelId}`,
      };
    } catch (error) {
      const msg = sanitizeModelId(error?.message || `${adapterName}-error`);
      telemetry.lastError = msg;
      if (adapterName === 'local-server') {
        telemetry.corsFix = LOCAL_SERVER_CORS_FIX;
        return {
          ok: false,
          reason: msg,
          error: msg,
          corsFix: LOCAL_SERVER_CORS_FIX,
        };
      }
      return { ok: false, reason: msg, error: msg };
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onParentAbort);
    }
  }

  /**
   * Freeform full-page HTML+CSS generation using a live AI provider.
   * NEVER disguises deterministic offline fallback output as AI.
   */
  async function generateFreeform({
    contentMd = '',
    data = null,
    assets = null,
    modelHtml = '',
    vibePrompt = '',
    temperature,
    signal = null,
    onToken = null,
    onProgress = null,
  } = {}) {
    const start = nowMs();
    const activeData = data ?? seedData ?? {};
    const promptBundle = buildFreeformPrompt({
      contentMd,
      data: activeData,
      assets,
      modelHtml,
      vibePrompt,
      temperature: resolveTemperature(temperature),
    });

    const baseChain = getFallbackChain().filter((adapter) => LIVE_AI_PROVIDERS.has(adapter));
    const chain =
      override?.mode && LIVE_AI_PROVIDERS.has(override.mode)
        ? [override.mode, ...baseChain.filter((item) => item !== override.mode)]
        : baseChain;

    const usedChain = [];
    let lastError = '';
    let corsFix = '';

    if (signal?.aborted) {
      const latencyMs = Math.max(0, Math.round(nowMs() - start));
      telemetry.modeState = 'offline-preview';
      telemetry.lastError = 'aborted';
      return {
        ok: false,
        html: '',
        modeState: 'offline-preview',
        provider: 'none',
        modelId: resolveActiveModelId(),
        latencyMs,
        tokens: 0,
        tokensPerSec: 0,
        lastError: 'aborted',
        corsFix: '',
        usedChain: [],
        fellBack: true,
        note: 'aborted',
      };
    }

    for (const adapter of chain) {
      usedChain.push(adapter);
      if (adapter === 'huggingface') {
        const res = await tryHuggingFace({
          markdown: contentMd,
          data: activeData,
          assets,
          modelHtml,
          vibePrompt,
          temperature: promptBundle.temperature,
          signal,
          onProgress,
          onStreamChunk: onToken,
          freeform: true,
        });
        if (res.ok) {
          const latencyMs = Math.max(0, Math.round(nowMs() - start));
          const tokens = estimateTokens(res.html);
          const tokensPerSec =
            latencyMs > 0 ? Number(((tokens / latencyMs) * 1000).toFixed(1)) : 0;
          telemetry.provider = 'huggingface';
          telemetry.modeState = 'ai-live';
          telemetry.synthesisMode = 'freeform';
          telemetry.modelId = res.modelId;
          telemetry.lastLatencyMs = latencyMs;
          telemetry.totalTokens += tokens;
          telemetry.tokensPerSec = tokensPerSec;
          telemetry.calls += 1;
          telemetry.lastError = '';
          telemetry.corsFix = '';
          return {
            ok: true,
            html: res.html,
            modeState: 'ai-live',
            provider: 'huggingface',
            modelId: res.modelId,
            latencyMs,
            tokens,
            tokensPerSec,
            lastError: '',
            corsFix: '',
            usedChain,
            fellBack: usedChain.length > 1,
            note: res.note || '',
          };
        }
        if (res.reason && res.reason !== 'no-hf-ref' && res.reason !== 'no-runtime-url') {
          lastError = res.error || res.reason;
        }
      } else if (adapter === 'local-server' || adapter === 'proxy' || adapter === 'byok') {
        const res = await tryOpenAiCompatible(adapter, {
          markdown: contentMd,
          data: activeData,
          signal,
          onStreamChunk: onToken,
          userPrompt: vibePrompt,
          messages: promptBundle.messages,
          temperature: promptBundle.temperature,
          freeform: true,
        });
        if (res.ok) {
          const latencyMs = Math.max(0, Math.round(nowMs() - start));
          const tokens = res.tokens || estimateTokens(res.html);
          const tokensPerSec =
            res.tokensPerSec ||
            (latencyMs > 0 ? Number(((tokens / latencyMs) * 1000).toFixed(1)) : 0);
          telemetry.provider = adapter;
          telemetry.modeState = 'ai-live';
          telemetry.synthesisMode = 'freeform';
          telemetry.modelId = res.modelId;
          telemetry.lastLatencyMs = latencyMs;
          telemetry.totalTokens += tokens;
          telemetry.tokensPerSec = tokensPerSec;
          telemetry.calls += 1;
          telemetry.lastError = '';
          telemetry.corsFix = '';
          return {
            ok: true,
            html: res.html,
            modeState: 'ai-live',
            provider: adapter,
            modelId: res.modelId,
            latencyMs,
            tokens,
            tokensPerSec,
            lastError: '',
            corsFix: '',
            usedChain,
            fellBack: usedChain.length > 1,
            note: res.note || '',
          };
        }
        if (res.corsFix) corsFix = res.corsFix;
        if (
          res.reason &&
          res.reason !== 'no-endpoint' &&
          res.reason !== 'missing-api-key'
        ) {
          lastError = res.error || res.reason;
        }
      }
    }

    const latencyMs = Math.max(0, Math.round(nowMs() - start));
    const finalError = lastError || 'no-live-ai-provider-configured';
    telemetry.modeState = 'offline-preview';
    telemetry.lastLatencyMs = latencyMs;
    telemetry.lastError = finalError;
    telemetry.corsFix = corsFix;

    return {
      ok: false,
      html: '',
      modeState: 'offline-preview',
      provider: 'local-deterministic',
      modelId: resolveActiveModelId(),
      latencyMs,
      tokens: 0,
      tokensPerSec: 0,
      lastError: finalError,
      corsFix,
      usedChain,
      fellBack: true,
      note: finalError,
    };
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
    onStreamChunk = null,
    onProgress = null,
    userPrompt = '',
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
    let lastError = '';
    let corsFix = '';

    if (signal?.aborted) {
      const latencyMs = Math.max(0, Math.round(nowMs() - start));
      telemetry.modeState = 'offline-preview';
      telemetry.lastError = 'aborted';
      return {
        html: fallbackHtml || '',
        provider: 'static-fallback',
        modeState: 'offline-preview',
        modelId: resolveActiveModelId(),
        latencyMs,
        tokens: estimateTokens(fallbackHtml),
        fellBack: true,
        usedChain: ['static-fallback'],
        lastError: 'aborted',
        corsFix: '',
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
          assets,
          archetype,
          coherenceReceipt,
          signal,
          onProgress,
          onStreamChunk,
        });
        if (res.ok) {
          chosen = { provider: 'huggingface', ...res };
          break;
        }
        if (res.reason && res.reason !== 'no-hf-ref' && res.reason !== 'no-runtime-url') {
          lastError = res.error || res.reason;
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
      } else if (adapter === 'local-server' || adapter === 'proxy' || adapter === 'byok') {
        const res = await tryOpenAiCompatible(adapter, {
          slotName,
          markdown: effectiveMarkdown,
          data: activeData,
          archetype,
          coherenceReceipt,
          signal,
          onStreamChunk,
          userPrompt,
        });
        if (res.ok) {
          chosen = { provider: adapter, ...res };
          break;
        }
        if (res.corsFix) corsFix = res.corsFix;
        if (
          res.reason &&
          res.reason !== 'no-endpoint' &&
          res.reason !== 'missing-api-key'
        ) {
          lastError = res.error || res.reason;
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
          modeState: 'offline-preview',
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
          modeState: 'offline-preview',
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
        modeState: 'offline-preview',
        html: fallbackHtml || '',
        modelId: 'static-fallback',
        note: 'exhausted-chain',
      };
      fellBack = true;
    }

    const latencyMs = Math.max(0, Math.round(nowMs() - start));
    const tokens = chosen.tokens || estimateTokens(chosen.html);
    const modeState = chosen.modeState || (LIVE_AI_PROVIDERS.has(chosen.provider) ? 'ai-live' : 'offline-preview');

    telemetry.provider = chosen.provider;
    telemetry.modeState = modeState;
    telemetry.modelId = chosen.modelId;
    telemetry.lastLatencyMs = latencyMs;
    telemetry.totalTokens += tokens;
    telemetry.tokensPerSec =
      chosen.tokensPerSec ||
      (latencyMs > 0 ? Number(((tokens / latencyMs) * 1000).toFixed(1)) : 0);
    telemetry.calls += 1;
    telemetry.lastError = lastError;
    telemetry.corsFix = corsFix;

    return {
      html: chosen.html,
      provider: chosen.provider,
      modeState,
      modelId: chosen.modelId,
      latencyMs,
      tokens,
      tokensPerSec: telemetry.tokensPerSec,
      fellBack,
      usedChain,
      lastError,
      corsFix,
      note: chosen.note || '',
    };
  }

  return {
    setProviderOverride,
    clearProviderOverride,
    generateChunk,
    generateFreeform,
    unload,
    getTelemetry,
    getActiveConfig,
  };
}

const DESIGN_GRAMMARS = Object.freeze([
  {
    id: 'obsidian',
    label: 'Obsidian AI',
    bg: '#0a0c10',
    surface: '#11141b',
    surfaceSubtle: '#171b24',
    ink: '#eef2f9',
    muted: '#8f9bb3',
    border: 'rgba(255,255,255,0.10)',
    accent: '#6ea8fe',
    accentAlt: '#9b87f5',
    accentInk: '#06080d',
    radius: '14px',
    shadow: '0 18px 48px rgba(0,0,0,0.42)',
    gridCols: 'repeat(auto-fit, minmax(260px, 1fr))',
    headingFont: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    headingTransform: 'none',
    eyebrowPrefix: '◆ ',
  },
  {
    id: 'editorial-paper',
    label: 'Editorial Paper',
    bg: '#f7f3eb',
    surface: '#fffdf9',
    surfaceSubtle: '#ede6d8',
    ink: '#1c1915',
    muted: '#5f564a',
    border: 'rgba(28,25,21,0.14)',
    accent: '#8a3b2a',
    accentAlt: '#c26d48',
    accentInk: '#fffdf9',
    radius: '6px',
    shadow: '0 10px 30px rgba(28,25,21,0.06)',
    gridCols: 'repeat(auto-fit, minmax(280px, 1fr))',
    headingFont: 'ui-serif, Georgia, Cambria, "Times New Roman", serif',
    headingTransform: 'none',
    eyebrowPrefix: '§ ',
  },
  {
    id: 'phosphor-terminal',
    label: 'Phosphor Terminal',
    bg: '#060d09',
    surface: '#0b1610',
    surfaceSubtle: '#102118',
    ink: '#d7ffe3',
    muted: '#72b88d',
    border: 'rgba(56,242,136,0.28)',
    accent: '#38f288',
    accentAlt: '#00d9ff',
    accentInk: '#041009',
    radius: '2px',
    shadow: '0 0 0 1px rgba(56,242,136,0.18)',
    gridCols: 'repeat(auto-fit, minmax(270px, 1fr))',
    headingFont: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    headingTransform: 'lowercase',
    eyebrowPrefix: '$ ',
  },
  {
    id: 'brutalist-poster',
    label: 'Brutalist Acid',
    bg: '#f4f100',
    surface: '#ffffff',
    surfaceSubtle: '#111111',
    ink: '#111111',
    muted: '#2b2b2b',
    border: '#111111',
    accent: '#ff2e00',
    accentAlt: '#111111',
    accentInk: '#ffffff',
    radius: '0px',
    shadow: '6px 6px 0 #111111',
    gridCols: 'repeat(auto-fit, minmax(240px, 1fr))',
    headingFont: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    headingTransform: 'uppercase',
    eyebrowPrefix: '// ',
  },
  {
    id: 'aurora-mint',
    label: 'Aurora Mint',
    bg: '#071114',
    surface: '#0e1d22',
    surfaceSubtle: '#142a31',
    ink: '#e7fbfa',
    muted: '#89b7b9',
    border: 'rgba(94,234,212,0.20)',
    accent: '#2dd4bf',
    accentAlt: '#38bdf8',
    accentInk: '#042f2e',
    radius: '18px',
    shadow: '0 16px 40px rgba(0,0,0,0.38)',
    gridCols: 'repeat(auto-fit, minmax(250px, 1fr))',
    headingFont: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    headingTransform: 'none',
    eyebrowPrefix: '✦ ',
  },
  {
    id: 'sunset-studio',
    label: 'Sunset Studio',
    bg: '#140c10',
    surface: '#1e1218',
    surfaceSubtle: '#2a1821',
    ink: '#fff1f4',
    muted: '#c59aa6',
    border: 'rgba(251,113,133,0.22)',
    accent: '#fb7185',
    accentAlt: '#f59e0b',
    accentInk: '#1c0a0e',
    radius: '16px',
    shadow: '0 16px 44px rgba(0,0,0,0.42)',
    gridCols: 'repeat(auto-fit, minmax(260px, 1fr))',
    headingFont: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    headingTransform: 'none',
    eyebrowPrefix: '◈ ',
  },
]);

/**
 * Generates varied design tokens, grid geometry, and CSS for any prompt + seed.
 * Zero hardcoded model IDs, zero external URLs or @import rules.
 */
export function synthesizeDesignGrammar({ prompt = '', seed = 0, archetype = '' } = {}) {
  const lower = String(prompt || '').toLowerCase();
  let chosen = null;

  if (/terminal|cli|hacker|console|shell|matrix/.test(lower)) {
    chosen = DESIGN_GRAMMARS.find((g) => g.id === 'phosphor-terminal');
  } else if (/brutal|poster|bold|loud|acid|punk/.test(lower)) {
    chosen = DESIGN_GRAMMARS.find((g) => g.id === 'brutalist-poster');
  } else if (/paper|editorial|magazine|essay|book|light|minimal|recruiter/.test(lower)) {
    chosen = DESIGN_GRAMMARS.find((g) => g.id === 'editorial-paper');
  } else if (/mint|aqua|aurora|research|science|security|audit/.test(lower)) {
    chosen = DESIGN_GRAMMARS.find((g) => g.id === 'aurora-mint');
  } else if (/creator|zine|warm|sunset|coral|art|studio/.test(lower)) {
    chosen = DESIGN_GRAMMARS.find((g) => g.id === 'sunset-studio');
  } else if (/dark|obsidian|ai|indie|engineer|dev/.test(lower)) {
    chosen = DESIGN_GRAMMARS.find((g) => g.id === 'obsidian');
  } else if (archetype === 'terminal') {
    chosen = DESIGN_GRAMMARS.find((g) => g.id === 'phosphor-terminal');
  } else if (archetype === 'brutalist') {
    chosen = DESIGN_GRAMMARS.find((g) => g.id === 'brutalist-poster');
  }

  if (!chosen) {
    const hash = Array.from(lower).reduce((acc, ch) => acc + ch.charCodeAt(0), Math.abs(Number(seed) || 0));
    chosen = DESIGN_GRAMMARS[hash % DESIGN_GRAMMARS.length];
  }

  const borderWidth = chosen.id === 'brutalist-poster' ? '3px' : '1px';
  const css = `
:root, :root[data-variant], :root[data-state-theme="light"], :root[data-state-theme="dark"] {
  --bg: ${chosen.bg};
  --surface: ${chosen.surface};
  --surface-subtle: ${chosen.surfaceSubtle};
  --ink: ${chosen.ink};
  --muted: ${chosen.muted};
  --border: ${chosen.border};
  --accent: ${chosen.accent};
  --accent-alt: ${chosen.accentAlt};
  --accent-soft: color-mix(in srgb, ${chosen.accent} 16%, transparent);
  --accent-ink: ${chosen.accentInk};
  --radius: ${chosen.radius};
  --radius-sm: ${chosen.id === 'brutalist-poster' ? '0px' : '8px'};
  --shadow: ${chosen.shadow};
}
html, body {
  background: var(--bg);
  color: var(--ink);
  font-family: ${chosen.headingFont};
}
.slot-hero h1, .slot-projects h2, .slot-deep-dive h2 {
  font-family: ${chosen.headingFont};
  text-transform: ${chosen.headingTransform};
}
.projects-grid {
  display: grid;
  grid-template-columns: ${chosen.gridCols};
  gap: 1rem;
}
.project-card, .slot-deep-dive, .jit-card {
  background: var(--surface);
  border: ${borderWidth} solid var(--border);
  border-radius: var(--radius);
  box-shadow: var(--shadow);
}
.eyebrow::before { content: "${chosen.eyebrowPrefix}"; color: var(--accent); }
`;

  let tagline = '';
  if (/recruiter/.test(lower)) {
    tagline = 'Tailored for Recruiters — instant load, clear architecture, zero server bills.';
  } else if (/security|audit/.test(lower)) {
    tagline = 'Tailored for Security Auditors — CSP nonces, DOMParser sanitization, secret-leak CI gates.';
  } else if (/creator|zine/.test(lower)) {
    tagline = 'Tailored for Creators — edit 4 plain Markdown/JSON files and ship an adaptive site anywhere.';
  } else if (/ai|research|webgpu/.test(lower)) {
    tagline = 'Tailored for AI Builders — plug in any Hugging Face WebGPU model or local disk weight folder.';
  } else if (/indie|dev|engineer/.test(lower)) {
    tagline = 'Tailored for Indie Developers — zero bundler, zero backend, 100% static GitHub Pages.';
  } else if (prompt.trim()) {
    tagline = `Adapted for "${sanitizeModelId(prompt).slice(0, 72)}" · ${chosen.label} grammar.`;
  }

  return { grammar: chosen, css, tagline };
}
