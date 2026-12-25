/**
 * JIT-genUI Runtime — Core Morph Engine & Deterministic Offline Compiler
 * Zero dependencies, zero build step, vanilla ES2022 module.
 */

import { mountSandboxed, sanitizeUrl } from './sandbox.js';
import { validateWithRepair } from './validator.js';
import { createStore, createCache, computeContentHash } from './store.js';
import { resolveRawRefs, createCoherenceReceipt, createChunkScheduler } from './splitter.js';
import { createInferenceEngine, sanitizeModelId, parseHuggingFaceRef, synthesizeDesignGrammar, pingLocalServer, isAllowedLocalEndpoint } from './inference.js';
import { cleanStreamOutput, createIframeFlushController, throttleStreamCallback } from './streamer.js';
import { loadOrchestrationConfig, createOrchestrator } from './orchestrator.js';
import { mountHud } from './hud.js';

const SLOT_NAMES = ['hero', 'projects', 'deep-dive', 'footer'];

const DEFAULT_TOKENS_CSS = `
:root {
  color-scheme: light dark;
  --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  --bg: #f8f9fb;
  --surface: #ffffff;
  --surface-subtle: #f1f3f7;
  --text: #111827;
  --text-muted: #4b5563;
  --border: #e5e7eb;
  --accent: #2563eb;
  --accent-soft: #eff6ff;
  --accent-text: #1d4ed8;
  --radius: 14px;
  --radius-sm: 8px;
  --space-unit: 1rem;
  --shadow: 0 1px 2px rgba(15, 23, 42, 0.05), 0 8px 24px rgba(15, 23, 42, 0.04);
}
[data-state-theme="dark"] {
  --bg: #0b0f17;
  --surface: #111827;
  --surface-subtle: #1f2937;
  --text: #f3f4f6;
  --text-muted: #9ca3af;
  --border: #263042;
  --accent: #60a5fa;
  --accent-soft: rgba(96, 165, 250, 0.14);
  --accent-text: #93c5fd;
  --shadow: 0 1px 2px rgba(0, 0, 0, 0.35), 0 8px 24px rgba(0, 0, 0, 0.25);
}
[data-state-compact="true"] {
  --space-unit: 0.7rem;
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--text);
  font-family: var(--font-sans);
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
}
body {
  padding: calc(var(--space-unit) * 1.5) var(--space-unit) calc(var(--space-unit) * 3);
}
.jit-shell, main {
  max-width: 980px;
  margin: 0 auto;
  display: grid;
  gap: calc(var(--space-unit) * 1.75);
}
[data-morph-slot] {
  display: block;
}
.jit-card, .project-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: calc(var(--space-unit) * 1.35);
  box-shadow: var(--shadow);
}
.jit-hero {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: calc(var(--space-unit) * 1.75);
  box-shadow: var(--shadow);
}
.jit-hero h1 {
  margin: 0.35rem 0 0.5rem;
  font-size: clamp(1.75rem, 3.8vw, 2.5rem);
  letter-spacing: -0.025em;
  line-height: 1.15;
}
.jit-eyebrow {
  font-family: var(--font-mono);
  font-size: 0.75rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--accent-text);
  margin: 0;
}
.jit-lead {
  font-size: 1.05rem;
  color: var(--text-muted);
  margin: 0 0 1rem;
  max-width: 65ch;
}
.jit-actions, .filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
  margin-top: 0.85rem;
}
button, .jit-btn {
  appearance: none;
  border: 1px solid var(--border);
  background: var(--surface-subtle);
  color: var(--text);
  font: inherit;
  font-size: 0.85rem;
  font-weight: 500;
  padding: 0.42rem 0.82rem;
  border-radius: var(--radius-sm);
  cursor: pointer;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
button:hover, .jit-btn:hover {
  border-color: var(--accent);
}
button.is-active, button[aria-pressed="true"], .filter-btn.is-active {
  background: var(--accent-soft);
  border-color: var(--accent);
  color: var(--accent-text);
}
.jit-grid, .projects-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: var(--space-unit);
  margin-top: var(--space-unit);
}
.project-card {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}
.project-card[hidden] { display: none !important; }
.project-card h3 {
  margin: 0;
  font-size: 1.08rem;
  letter-spacing: -0.01em;
}
.project-card p {
  margin: 0;
  color: var(--text-muted);
  font-size: 0.92rem;
}
.project-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-family: var(--font-mono);
  font-size: 0.72rem;
  color: var(--text-muted);
}
.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin-top: auto;
  padding-top: 0.35rem;
}
.tag {
  font-family: var(--font-mono);
  font-size: 0.72rem;
  padding: 0.18rem 0.5rem;
  border-radius: 999px;
  background: var(--surface-subtle);
  color: var(--text-muted);
  border: 1px solid var(--border);
}
.jit-deep-dive h2, .jit-section-head h2 {
  margin: 0 0 0.4rem;
  font-size: 1.25rem;
  letter-spacing: -0.015em;
}
.jit-deep-dive p, .jit-md p {
  margin: 0.5rem 0;
  color: var(--text-muted);
}
.jit-md ul {
  margin: 0.5rem 0;
  padding-left: 1.25rem;
  color: var(--text-muted);
}
.jit-md code {
  font-family: var(--font-mono);
  font-size: 0.85em;
  background: var(--surface-subtle);
  padding: 0.1rem 0.35rem;
  border-radius: 4px;
}
.jit-footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  padding-top: var(--space-unit);
  border-top: 1px solid var(--border);
  font-size: 0.85rem;
  color: var(--text-muted);
}
a {
  color: var(--accent-text);
  text-decoration: none;
}
a:hover { text-decoration: underline; }
.jit-status-pill {
  font-family: var(--font-mono);
  font-size: 0.74rem;
  padding: 0.18rem 0.55rem;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--surface-subtle);
  color: var(--text-muted);
}
`;

export const BEGINNER_DEFAULTS = Object.freeze({
  tokens: DEFAULT_TOKENS_CSS,
  meta: Object.freeze({
    title: 'JIT-genUI Portfolio',
    description: 'Local-first adaptive generative UI built with zero dependencies.',
    author: 'Developer',
    version: '1.0.0',
    license: 'MIT',
    defaultTheme: 'light',
  }),
  contextSchema: Object.freeze({
    type: 'object',
    properties: {
      theme: { type: 'string', enum: ['light', 'dark'] },
      density: { type: 'string', enum: ['comfortable', 'compact'] },
      lang: { type: 'string' },
      viewport: { type: 'string' },
      activeModelId: { type: 'string' },
      persona: { type: 'string' },
    },
  }),
  guardrails: Object.freeze({
    disallowedPatterns: ['<script', 'javascript:', 'vbscript:', 'onerror=', 'onload='],
    maxTextLength: 4000,
    allowedProtocols: ['https:', 'mailto:', 'relative'],
  }),
  contract: Object.freeze({
    slots: {
      hero: {
        mustContain: ['h1'],
        maxNodes: 80,
        maxBytes: 24000,
        forbidPatterns: ['<script', 'javascript:', 'onerror='],
        requireVerifiedAssets: false,
      },
      projects: {
        mustContain: ['article'],
        maxNodes: 200,
        maxBytes: 48000,
        forbidPatterns: ['<script', 'javascript:', 'onerror='],
        requireVerifiedAssets: false,
      },
      'deep-dive': {
        mustContain: ['h2'],
        maxNodes: 150,
        maxBytes: 36000,
        forbidPatterns: ['<script', 'javascript:', 'onerror='],
        requireVerifiedAssets: false,
      },
      footer: {
        mustContain: ['footer'],
        maxNodes: 80,
        maxBytes: 16000,
        forbidPatterns: ['<script', 'javascript:', 'onerror='],
        requireVerifiedAssets: false,
      },
    },
  }),
  stateSchema: Object.freeze({
    properties: {
      theme: { type: 'string', default: 'light', enum: ['light', 'dark'] },
      activeFilter: { type: 'string', default: 'all' },
      selectedProject: { type: 'string', default: '' },
      compactMode: { type: 'boolean', default: false },
      visitorPersona: { type: 'string', default: 'reader' },
      lastCopiedEmail: { type: 'string', default: '' },
    },
  }),
  budget: Object.freeze({
    respectSaveData: true,
    minDeviceMemoryGB: 2,
    minHardwareConcurrency: 2,
    maxCompileMs: 1500,
    cacheTtlMs: 86400000,
  }),
  i18n: Object.freeze({
    defaultLocale: 'en',
    locales: {
      en: {
        projectsHeading: 'Selected Projects',
        filterAll: 'All',
        deepDiveHeading: 'Technical Deep Dive',
        toggleTheme: 'Toggle Theme',
        toggleCompact: 'Compact Mode',
        copyEmail: 'Copy Email',
        resetState: 'Reset',
        viewProject: 'Inspect',
      },
    },
  }),
  tools: Object.freeze({
    tools: {
      set_theme: { description: 'Switch light or dark theme' },
      filter_projects: { description: 'Filter projects by tag' },
      select_project: { description: 'Select a project for details' },
      copy_email: { description: 'Copy contact email to clipboard' },
      toggle_compact: { description: 'Toggle compact layout density' },
      reset_state: { description: 'Reset interactive state to defaults' },
    },
  }),
  data: Object.freeze({}),
  assets: Object.freeze({ assets: [] }),
});

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

function hasControlChars(str) {
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Resolves a relative asset path against baseUrl, accepts remote https:// URLs,
 * and rejects javascript:, vbscript:, data:, and remote http: URLs cleanly.
 */
export function resolveAssetUrl(pathOrUrl, baseUrl) {
  if (typeof pathOrUrl !== 'string') return '';
  const trimmed = pathOrUrl.trim();
  if (!trimmed || hasControlChars(trimmed)) return '';

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:') || lower.startsWith('data:')) {
    return '';
  }

  // Reject explicit insecure remote http:// URLs.
  if (lower.startsWith('http://')) {
    return '';
  }

  if (lower.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'https:' ? parsed.href : '';
    } catch {
      return '';
    }
  }

  const effectiveBase = baseUrl || (typeof globalThis.location?.href === 'string' ? globalThis.location.href : '');
  if (!effectiveBase) {
    // Allow clean relative paths when no baseUrl is provided (e.g. unit tests / offline mode).
    return trimmed.startsWith('//') ? '' : trimmed;
  }

  if (trimmed.startsWith('//')) {
    return '';
  }

  try {
    const baseParsed = new URL(effectiveBase);
    const resolved = new URL(trimmed, baseParsed);
    if (resolved.protocol === 'https:') {
      return resolved.href;
    }
    if (resolved.protocol === 'http:') {
      const isSameOrigin = resolved.origin === baseParsed.origin;
      const isLocal =
        resolved.hostname === 'localhost' ||
        resolved.hostname === '127.0.0.1' ||
        resolved.hostname === '[::1]';
      return isSameOrigin || isLocal ? resolved.href : '';
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * Fetches a resource with an AbortController timeout and graceful null return
 * on 404, CORS, timeout, or network failure.
 */
export async function fetchWithFallback(url, { timeoutMs = 4000, as = 'json' } = {}) {
  if (!url || typeof url !== 'string') return null;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timer = null;

  if (controller && timeoutMs > 0) {
    timer = setTimeout(() => {
      try {
        controller.abort();
      } catch {
        // Ignore abort errors
      }
    }, timeoutMs);
  }

  try {
    const response = await fetch(url, {
      signal: controller?.signal,
      credentials: 'same-origin',
    });
    if (!response || !response.ok) return null;
    if (as === 'text') return await response.text();
    return await response.json();
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

const VALID_SYNTHESIS_MODES = new Set(['freeform', 'hybrid-stream', 'slot-strict']);

function isLocalHttpUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol !== 'http:') return false;
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

function clampTemperature(value, fallback = 0.7) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(0.95, Math.max(0.25, Math.round(num * 20) / 20));
}

/**
 * Strictly parses ?seed=<https-url>, ?model=<hf-repo-or-url>, ?variantSeed=<int>,
 * ?endpoint=<https-or-localhost-url>, ?synthesisMode=<freeform|hybrid-stream|slot-strict>,
 * ?vibe=<text>, and ?temperature=<0.25..0.95> from query string.
 * Never returns raw HTML or unsafe URL schemes.
 */
export function parseQueryConfig(search = typeof globalThis.location?.search === 'string' ? globalThis.location.search : '') {
  const params = new URLSearchParams(String(search ?? ''));
  let seedUrl = null;
  let modelId = null;
  let endpoint = null;
  let synthesisMode = null;
  let vibe = null;
  let temperature = null;

  const rawSeed = params.get('seed');
  if (rawSeed) {
    const trimmed = rawSeed.trim();
    if (!hasControlChars(trimmed) && trimmed.toLowerCase().startsWith('https://')) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'https:') {
          seedUrl = parsed.href;
        }
      } catch {
        seedUrl = null;
      }
    }
  }

  const rawModel = params.get('model');
  if (rawModel) {
    const trimmed = rawModel.trim();
    if (trimmed && !hasControlChars(trimmed) && trimmed.length <= 200) {
      if (trimmed.toLowerCase().startsWith('https://')) {
        try {
          const parsed = new URL(trimmed);
          if (parsed.protocol === 'https:') {
            modelId = parsed.href;
          }
        } catch {
          modelId = null;
        }
      } else if (/^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)?$/.test(trimmed)) {
        // Safe HF repo identifier or model slug (e.g. "owner/model-name" or "offline-deterministic-v1")
        modelId = trimmed;
      }
    }
  }

  let variantSeed = null;
  const rawVariantSeed = params.get('variantSeed');
  if (rawVariantSeed !== null && rawVariantSeed !== '') {
    const parsedSeed = Number.parseInt(rawVariantSeed.trim(), 10);
    if (Number.isFinite(parsedSeed) && parsedSeed >= 0 && String(parsedSeed) === rawVariantSeed.trim()) {
      variantSeed = parsedSeed;
    }
  }

  const rawEndpoint = params.get('endpoint');
  if (rawEndpoint) {
    const trimmed = rawEndpoint.trim();
    if (trimmed && !hasControlChars(trimmed) && trimmed.length <= 500) {
      if (trimmed.toLowerCase().startsWith('https://')) {
        try {
          const parsed = new URL(trimmed);
          if (parsed.protocol === 'https:') {
            endpoint = parsed.href;
          }
        } catch {
          endpoint = null;
        }
      } else if (trimmed.toLowerCase().startsWith('http://') && isLocalHttpUrl(trimmed)) {
        endpoint = new URL(trimmed).href;
      }
    }
  }

  const rawSynthesisMode = params.get('synthesisMode');
  if (rawSynthesisMode) {
    const candidate = rawSynthesisMode.trim().toLowerCase();
    if (VALID_SYNTHESIS_MODES.has(candidate)) {
      synthesisMode = candidate;
    }
  }

  const rawVibe = params.get('vibe');
  if (rawVibe !== null && rawVibe !== '') {
    const trimmed = rawVibe.trim().slice(0, 200);
    if (trimmed && !hasControlChars(trimmed)) {
      vibe = trimmed;
    }
  }

  const rawTemp = params.get('temperature');
  if (rawTemp !== null && rawTemp !== '') {
    const parsedTemp = Number(rawTemp.trim());
    if (Number.isFinite(parsedTemp)) {
      temperature = clampTemperature(parsedTemp);
    }
  }

  return { seedUrl, modelId, variantSeed, endpoint, synthesisMode, vibe, temperature };
}

/**
 * Evaluates device/network budget constraints and reports whether to degrade gracefully.
 */
export function evaluateBudget(budget = {}) {
  const reasons = [];
  const nav = typeof globalThis.navigator !== 'undefined' ? globalThis.navigator : null;

  if (nav) {
    if (budget.respectSaveData !== false && nav.connection?.saveData === true) {
      reasons.push('save-data-enabled');
    }

    const minMem = typeof budget.minDeviceMemoryGB === 'number' ? budget.minDeviceMemoryGB : 2;
    if (typeof nav.deviceMemory === 'number' && nav.deviceMemory < minMem) {
      reasons.push(`low-device-memory:${nav.deviceMemory}GB<${minMem}GB`);
    }

    const minCores = typeof budget.minHardwareConcurrency === 'number' ? budget.minHardwareConcurrency : 2;
    if (typeof nav.hardwareConcurrency === 'number' && nav.hardwareConcurrency < minCores) {
      reasons.push(`low-hardware-concurrency:${nav.hardwareConcurrency}<${minCores}`);
    }
  }

  return { degraded: reasons.length > 0, reasons };
}

function formatInlineMarkdown(text) {
  // First escape ALL raw HTML so injected <script> or <img onerror=...> payloads
  // are neutralized before any safe inline Markdown formatting is applied.
  let out = escapeHtml(text);

  // Inline links: [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, rawUrl) => {
    const unescapedUrl = rawUrl
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
    const safe = sanitizeUrl(unescapedUrl);
    if (!safe) return label;
    return `<a href="${escapeAttr(safe)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // Inline code: `code`
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');

  // Bold: **text**
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  // Italic: *text*
  out = out.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');

  return out;
}

function parseMarkdownToHtml(md) {
  if (!md || typeof md !== 'string') return '';
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      html.push('</ul>');
      inList = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeList();
      continue;
    }

    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      closeList();
      const level = headingMatch[1].length;
      html.push(`<h${level}>${formatInlineMarkdown(headingMatch[2])}</h${level}>`);
      continue;
    }

    const listMatch = line.match(/^[-*]\s+(.*)$/);
    if (listMatch) {
      if (!inList) {
        html.push('<ul>');
        inList = true;
      }
      html.push(`<li>${formatInlineMarkdown(listMatch[1])}</li>`);
      continue;
    }

    closeList();
    html.push(`<p>${formatInlineMarkdown(line)}</p>`);
  }

  closeList();
  return html.join('\n');
}

function parseMarkdownSections(md) {
  const sections = [];
  let current = { heading: '', level: 0, bodyLines: [] };

  const lines = String(md ?? '').replace(/\r\n/g, '\n').split('\n');
  for (const line of lines) {
    const match = line.match(/^(#{1,3})\s+(.*)$/);
    if (match) {
      if (current.heading || current.bodyLines.some((l) => l.trim())) {
        sections.push({
          ...current,
          body: current.bodyLines.join('\n').trim(),
        });
      }
      current = {
        heading: match[2].trim(),
        level: match[1].length,
        bodyLines: [],
      };
    } else {
      current.bodyLines.push(line);
    }
  }

  if (current.heading || current.bodyLines.some((l) => l.trim())) {
    sections.push({
      ...current,
      body: current.bodyLines.join('\n').trim(),
    });
  }

  return sections;
}

function getLocaleStrings(i18n, context) {
  const fallback = BEGINNER_DEFAULTS.i18n.locales.en;
  if (!i18n || typeof i18n !== 'object') return fallback;
  const lang = String(context?.lang ?? i18n.defaultLocale ?? 'en').slice(0, 2).toLowerCase();
  const locales = i18n.locales ?? i18n;
  const picked = locales[lang] ?? locales[i18n.defaultLocale] ?? locales.en ?? {};
  return { ...fallback, ...picked };
}

function buildFallbackSlotHtml(slotName, meta = {}) {
  const title = escapeHtml(meta?.title ?? 'JIT-genUI Portfolio');
  switch (slotName) {
    case 'hero':
      return `<section class="jit-hero"><p class="jit-eyebrow">Offline Safe Fallback</p><h1>${title}</h1><p class="jit-lead">${escapeHtml(meta?.description ?? 'Adaptive interface ready.')}</p></section>`;
    case 'projects':
      return `<section class="jit-card"><h2>Projects</h2><div class="projects-grid"><article class="project-card"><h3>Portfolio Archive</h3><p>Project cards are temporarily showing a static fallback.</p></article></div></section>`;
    case 'deep-dive':
      return `<section class="jit-card jit-deep-dive"><h2>Technical Deep Dive</h2><p>Local-first deterministic rendering keeps this page readable offline.</p></section>`;
    case 'footer':
      return `<footer class="jit-footer"><p>${title}</p><button type="button" data-tool="reset_state">Reset</button></footer>`;
    default:
      return `<section class="jit-card"><p>${title}</p></section>`;
  }
}

/**
 * Deterministic offline slot compiler.
 * Populates hero, projects, deep-dive, and footer from data.json (Full Mode)
 * or raw/content.md (Beginner Mode). Strictly HTML-escapes all interpolated content.
 */
export function compileSlots({
  modelHtml = '',
  contentMd = '',
  data = {},
  meta = {},
  i18n = {},
  context = {},
  activeModelId = 'offline-deterministic-v1',
} = {}) {
  const safeMeta = { ...BEGINNER_DEFAULTS.meta, ...(meta && typeof meta === 'object' ? meta : {}) };
  const strings = getLocaleStrings(i18n, context);
  const hasStructuredData =
    data &&
    typeof data === 'object' &&
    (data.profile || (Array.isArray(data.projects) && data.projects.length > 0) || data.deepDive);

  const mdSections = parseMarkdownSections(contentMd);
  const modelLabel = escapeHtml(activeModelId || 'offline-deterministic-v1');

  // --- HERO ---
  const profile = data?.profile ?? {};
  const heroHeading = profile.name || mdSections.find((s) => s.level === 1)?.heading || safeMeta.title;
  const heroTagline =
    profile.tagline ||
    profile.role ||
    safeMeta.description ||
    mdSections.find((s) => s.level === 1)?.body.split('\n')[0] ||
    '';
  const heroBio =
    profile.bio ||
    (hasStructuredData ? '' : mdSections.find((s) => s.level === 1)?.body || '');
  const email = profile.email || '';

  const heroHtml = [
    `<section class="jit-hero">`,
    `  <p class="jit-eyebrow">${escapeHtml(profile.location || 'Local-First Adaptive UI')} · ${modelLabel}</p>`,
    `  <h1>${escapeHtml(heroHeading)}</h1>`,
    heroTagline ? `  <p class="jit-lead">${formatInlineMarkdown(heroTagline)}</p>` : '',
    heroBio && heroBio !== heroTagline
      ? `  <div class="jit-md">${parseMarkdownToHtml(heroBio)}</div>`
      : '',
    `  <div class="jit-actions">`,
    `    <button type="button" data-tool="set_theme">${escapeHtml(strings.toggleTheme)}</button>`,
    `    <button type="button" data-tool="toggle_compact">${escapeHtml(strings.toggleCompact)}</button>`,
    email
      ? `    <button type="button" data-tool="copy_email" data-tool-payload="${escapeAttr(JSON.stringify({ email }))}">${escapeHtml(strings.copyEmail)}</button>`
      : '',
    `    <button type="button" data-tool="reset_state">${escapeHtml(strings.resetState)}</button>`,
    `    <span class="jit-status-pill">Theme: <span data-bind="theme">${escapeHtml(context?.theme || safeMeta.defaultTheme || 'light')}</span></span>`,
    `  </div>`,
    `</section>`,
  ]
    .filter(Boolean)
    .join('\n');

  // --- PROJECTS ---
  let projects = [];
  if (Array.isArray(data?.projects) && data.projects.length > 0) {
    projects = data.projects;
  } else {
    // Derive project cards from Markdown sections in 4-file Beginner Mode.
    const candidateSections = mdSections.filter((s) => s.level >= 2 && s.body);
    projects = candidateSections.slice(0, 4).map((sec, idx) => ({
      id: `md-${idx + 1}`,
      title: sec.heading,
      summary: sec.body.split('\n').slice(0, 2).join(' ').replace(/^[-*]\s+/, ''),
      tags: ['markdown'],
      year: '',
      status: 'note',
      link: '',
    }));
  }

  if (projects.length === 0) {
    projects = [
      {
        id: 'overview',
        title: safeMeta.title,
        summary: contentMd ? contentMd.slice(0, 220) : safeMeta.description,
        tags: ['core'],
        year: '',
        status: 'active',
        link: '',
      },
    ];
  }

  const allTags = Array.from(
    new Set(
      projects.flatMap((p) => (Array.isArray(p.tags) ? p.tags.map((t) => String(t).trim()).filter(Boolean) : []))
    )
  ).slice(0, 8);

  const filterButtons = [
    `<button type="button" class="filter-btn is-active" data-tool="filter_projects" data-filter="all" data-tool-payload="${escapeAttr(JSON.stringify({ tag: 'all' }))}">${escapeHtml(strings.filterAll)}</button>`,
    ...allTags.map(
      (tag) =>
        `<button type="button" class="filter-btn" data-tool="filter_projects" data-filter="${escapeAttr(tag.toLowerCase())}" data-tool-payload="${escapeAttr(JSON.stringify({ tag: tag.toLowerCase() }))}">${escapeHtml(tag)}</button>`
    ),
  ].join('\n    ');

  const projectCards = projects
    .map((proj, idx) => {
      const id = String(proj.id || `project-${idx + 1}`);
      const tags = Array.isArray(proj.tags) ? proj.tags.map((t) => String(t).trim()).filter(Boolean) : [];
      const tagsAttr = tags.map((t) => t.toLowerCase()).join(',');
      const safeLink = proj.link ? sanitizeUrl(String(proj.link)) : '';
      const highlights = Array.isArray(proj.highlights) ? proj.highlights.slice(0, 3) : [];

      return [
        `<article class="project-card" data-project-id="${escapeAttr(id)}" data-project-tags="${escapeAttr(tagsAttr)}">`,
        `  <div class="project-meta"><span>${escapeHtml(proj.year || '')}</span><span>${escapeHtml(proj.status || '')}</span></div>`,
        `  <h3>${escapeHtml(proj.title || 'Untitled Project')}</h3>`,
        `  <p>${formatInlineMarkdown(proj.summary || '')}</p>`,
        highlights.length
          ? `  <ul>${highlights.map((h) => `<li>${formatInlineMarkdown(h)}</li>`).join('')}</ul>`
          : '',
        tags.length
          ? `  <div class="tag-list">${tags.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('')}</div>`
          : '',
        `  <div class="jit-actions">`,
        `    <button type="button" data-tool="select_project" data-tool-payload="${escapeAttr(JSON.stringify({ id }))}">${escapeHtml(strings.viewProject)}</button>`,
        safeLink
          ? `    <a href="${escapeAttr(safeLink)}" target="_blank" rel="noopener noreferrer">Open ↗</a>`
          : '',
        `  </div>`,
        `</article>`,
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n');

  const projectsHtml = [
    `<section class="jit-section">`,
    `  <div class="jit-section-head">`,
    `    <h2>${escapeHtml(strings.projectsHeading)}</h2>`,
    `    <span class="jit-status-pill">Filter: <span data-bind="activeFilter">all</span></span>`,
    `  </div>`,
    `  <div class="filter-bar">`,
    `    ${filterButtons}`,
    `  </div>`,
    `  <div class="projects-grid">`,
    projectCards,
    `  </div>`,
    `</section>`,
  ].join('\n');

  // --- DEEP DIVE ---
  const deepDiveData = data?.deepDive;
  let deepDiveTitle = strings.deepDiveHeading;
  let deepDiveBodyHtml = '';

  if (deepDiveData && typeof deepDiveData === 'object') {
    deepDiveTitle = deepDiveData.title || deepDiveTitle;
    const paragraphs = Array.isArray(deepDiveData.paragraphs)
      ? deepDiveData.paragraphs
      : deepDiveData.summary
        ? [deepDiveData.summary]
        : [];
    const bullets = Array.isArray(deepDiveData.points)
      ? deepDiveData.points
      : Array.isArray(deepDiveData.principles)
        ? deepDiveData.principles
        : [];
    deepDiveBodyHtml = [
      ...paragraphs.map((p) => `<p>${formatInlineMarkdown(p)}</p>`),
      bullets.length ? `<ul>${bullets.map((b) => `<li>${formatInlineMarkdown(b)}</li>`).join('')}</ul>` : '',
    ]
      .filter(Boolean)
      .join('\n');
  } else if (contentMd) {
    deepDiveBodyHtml = parseMarkdownToHtml(contentMd);
  } else {
    deepDiveBodyHtml = `<p>${escapeHtml(safeMeta.description)}</p>`;
  }

  const deepDiveHtml = [
    `<section class="jit-card jit-deep-dive">`,
    `  <h2>${escapeHtml(deepDiveTitle)}</h2>`,
    `  <div class="jit-md">${deepDiveBodyHtml}</div>`,
    `  <p class="jit-eyebrow">Selected project: <span data-bind="selectedProject">—</span></p>`,
    `</section>`,
  ].join('\n');

  // --- FOOTER ---
  const links = Array.isArray(data?.links) ? data.links : [];
  const linkHtml = links
    .map((l) => {
      const safe = sanitizeUrl(String(l?.url ?? l?.href ?? ''));
      if (!safe) return '';
      return `<a href="${escapeAttr(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(l?.label || safe)}</a>`;
    })
    .filter(Boolean)
    .join(' · ');

  const footerHtml = [
    `<footer class="jit-footer">`,
    `  <p>`,
    `    <strong>${escapeHtml(safeMeta.author || safeMeta.title)}</strong>`,
    linkHtml ? ` · ${linkHtml}` : '',
    `  </p>`,
    `  <div class="jit-actions">`,
    email
      ? `    <button type="button" data-tool="copy_email" data-tool-payload="${escapeAttr(JSON.stringify({ email }))}">${escapeHtml(email)}</button>`
      : '',
    `    <span class="jit-status-pill" data-bind="lastCopiedEmail"></span>`,
    `    <button type="button" data-tool="reset_state">${escapeHtml(strings.resetState)}</button>`,
    `  </div>`,
    `</footer>`,
  ].join('\n');

  return {
    slots: {
      hero: heroHtml,
      projects: projectsHtml,
      'deep-dive': deepDiveHtml,
      footer: footerHtml,
    },
    modelHtml,
    usedBeginnerFallback: !hasStructuredData,
  };
}

function deterministicRepairSlot(slotName, issues, html, contract, meta) {
  let repaired = String(html ?? '');

  // Strip dangerous tags and inline event handlers
  repaired = repaired
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');

  const slotContract = contract?.slots?.[slotName] ?? contract?.[slotName] ?? {};
  const maxBytes = typeof slotContract.maxBytes === 'number' ? slotContract.maxBytes : 0;

  if (maxBytes > 0 && new TextEncoder().encode(repaired).length > maxBytes) {
    // Trim excessive inner items cleanly while keeping valid wrapper semantics
    repaired = repaired.replace(/<li>[\s\S]*?<\/li>/gi, (m, offset) => (offset < maxBytes * 0.6 ? m : ''));
    if (new TextEncoder().encode(repaired).length > maxBytes) {
      return buildFallbackSlotHtml(slotName, meta);
    }
  }

  if (Array.isArray(slotContract.forbidPatterns)) {
    for (const pattern of slotContract.forbidPatterns) {
      try {
        repaired = repaired.replace(new RegExp(pattern, 'gi'), '');
      } catch {
        // Ignore invalid regex in contract
      }
    }
  }

  // If still missing a required node, fall back safely
  if (issues.some((i) => /maxNodes/i.test(i))) {
    return buildFallbackSlotHtml(slotName, meta);
  }

  return repaired;
}

function injectSlotsIntoModel(modelHtml, compiledSlots) {
  const defaultSkeleton = `<main class="jit-shell">
  <div data-morph-slot="hero"></div>
  <div data-morph-slot="projects"></div>
  <div data-morph-slot="deep-dive"></div>
  <div data-morph-slot="footer"></div>
</main>`;

  let output = modelHtml && typeof modelHtml === 'string' && modelHtml.trim() ? modelHtml : defaultSkeleton;

  for (const slotName of SLOT_NAMES) {
    const content = compiledSlots[slotName] ?? '';
    const pattern = new RegExp(
      `(<([a-z0-9-]+)\\b[^>]*\\bdata-morph-slot=["']${slotName}["'][^>]*>)[\\s\\S]*?(<\\/\\2>)`,
      'i'
    );
    if (pattern.test(output)) {
      output = output.replace(pattern, `$1\n${content}\n$3`);
    } else {
      output += `\n<div data-morph-slot="${slotName}">\n${content}\n</div>`;
    }
  }

  return output;
}

function revealStage(coverEl, stageEl) {
  if (stageEl) {
    stageEl.classList.add('is-ready');
  }
  if (coverEl) {
    coverEl.classList.add('is-hidden');
    coverEl.style.opacity = '0';
    coverEl.style.pointerEvents = 'none';
  }
}

function setStatus(message, isVisible = true) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById('jit-status');
  if (!el) return;
  el.textContent = message;
  el.hidden = !isVisible || !message;
}

async function copyTextSafely(text) {
  if (!text) return false;
  try {
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  return false;
}

function renderInlineFallback(stageEl, coverEl, fallbackUrl, reason) {
  const safeUrl = sanitizeUrl(fallbackUrl || './seed/fallback.html');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fallback</title><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;max-width:640px;margin:12vh auto;padding:1.5rem;line-height:1.6;color:#111827}a{color:#2563eb}</style></head><body><h1>Portfolio Fallback</h1><p>${escapeHtml(reason || 'The adaptive runtime could not load the seed bundle.')}</p>${safeUrl ? `<p><a href="${escapeAttr(safeUrl)}">Open static fallback page</a></p>` : ''}</body></html>`;
  if (stageEl) {
    stageEl.setAttribute('sandbox', 'allow-scripts');
    stageEl.srcdoc = html;
  }
  revealStage(coverEl, stageEl);
}

const LOCK_STORAGE_KEY = 'jit_genui_locked_version';

const FALLBACK_ARCHETYPES = Object.freeze([
  { id: 'editorial', label: 'Editorial', description: 'Balanced default layout.', css: '', layoutHints: {} },
  { id: 'terminal', label: 'Terminal', description: 'Monospace dark console layout.', css: '', layoutHints: {} },
  { id: 'brutalist', label: 'Brutalist', description: 'High-contrast brutalist layout.', css: '', layoutHints: {} },
]);

function readLockedVersion() {
  try {
    const raw = globalThis.localStorage?.getItem(LOCK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeLockedVersion(lock) {
  try {
    if (!lock) {
      globalThis.localStorage?.removeItem(LOCK_STORAGE_KEY);
    } else {
      globalThis.localStorage?.setItem(LOCK_STORAGE_KEY, JSON.stringify(lock));
    }
  } catch {
    // Ignore storage errors
  }
}

function selectVariant(variantsJson, variantSeed = 0) {
  const list =
    Array.isArray(variantsJson?.variants) && variantsJson.variants.length > 0
      ? variantsJson.variants
      : FALLBACK_ARCHETYPES;
  const idx = Math.abs(Number(variantSeed) || 0) % list.length;
  return list[idx] || FALLBACK_ARCHETYPES[0];
}

function buildSkeletonSlotHtml(slotName, chunkDef) {
  const minHeight = chunkDef?.skeleton?.minHeight || '160px';
  const label = chunkDef?.skeleton?.label || `Loading ${slotName}...`;
  return `<div class="jit-skeleton" data-skeleton-slot="${escapeAttr(slotName)}" style="min-height:${escapeAttr(minHeight)};display:flex;align-items:center;justify-content:center;padding:1.5rem;border:1px dashed var(--border,#d1d5db);border-radius:var(--radius,10px);color:var(--muted,#6b7280);font-size:0.9rem;" role="status" aria-live="polite"><span>${escapeHtml(label)}</span></div>`;
}

function buildDefaultSplitterConfig() {
  return {
    maxConcurrency: 1,
    defaultTimeoutMs: 8000,
    coherenceMaxTokens: 50,
    chunks: [
      { id: 'hero', slot: 'hero', trigger: { type: 'immediate' }, priority: 1, skeleton: { minHeight: '260px', label: 'Loading profile...' }, rawRefs: [], dependsOn: [] },
      { id: 'projects', slot: 'projects', trigger: { type: 'viewport', rootMargin: '200px 0px' }, priority: 2, skeleton: { minHeight: '420px', label: 'Scroll to load projects...' }, rawRefs: [], dependsOn: ['hero'] },
      { id: 'deep-dive', slot: 'deep-dive', trigger: { type: 'interaction', selectors: ["[data-morph-slot='deep-dive']"] }, priority: 3, skeleton: { minHeight: '320px', label: 'Click to expand architecture deep dive' }, rawRefs: [], dependsOn: ['projects'] },
      { id: 'footer', slot: 'footer', trigger: { type: 'idle', timeoutMs: 2500 }, priority: 4, skeleton: { minHeight: '140px', label: 'Loading links...' }, rawRefs: [], dependsOn: ['hero'] },
    ],
  };
}

/**
 * Main boot sequence for JIT-genUI (Phase 1 + Phase 2).
 */
export async function boot(options = {}) {
  const stageEl = options.stageEl ?? (typeof document !== 'undefined' ? document.getElementById('jit-stage') : null);
  const coverEl = options.coverEl ?? (typeof document !== 'undefined' ? document.getElementById('jit-cover') : null);
  const hudRootEl = options.hudRootEl ?? (typeof document !== 'undefined' ? document.getElementById('jit-hud-root') : null);

  if (!stageEl) return null;

  const query = parseQueryConfig(options.search);
  const lockedInitial = readLockedVersion();
  const defaultManifestUrl = resolveAssetUrl('./seed/seed.manifest.json', globalThis.location?.href);
  const manifestUrl = query.seedUrl || options.manifestUrl || defaultManifestUrl;

  const manifest = await fetchWithFallback(manifestUrl, { as: 'json', timeoutMs: 4500 });
  if (!manifest || typeof manifest !== 'object') {
    setStatus('Seed manifest unavailable — showing fallback.');
    const fallbackUrl = resolveAssetUrl('./seed/fallback.html', manifestUrl);
    const fallbackHtml = await fetchWithFallback(fallbackUrl, { as: 'text', timeoutMs: 3000 });
    if (fallbackHtml) {
      stageEl.setAttribute('sandbox', 'allow-scripts');
      stageEl.srcdoc = fallbackHtml;
      revealStage(coverEl, stageEl);
    } else {
      renderInlineFallback(stageEl, coverEl, fallbackUrl, 'Unable to fetch seed.manifest.json.');
    }
    return null;
  }

  // Resolve URLs relative to the manifest location
  const resolveRel = (path) => (path ? resolveAssetUrl(path, manifestUrl) : '');
  const controls = manifest.controls && typeof manifest.controls === 'object' ? manifest.controls : {};
  const raw = manifest.raw && typeof manifest.raw === 'object' ? manifest.raw : {};
  const devBaseUrl = resolveAssetUrl('./dev/', globalThis.location?.href);
  const defaultAiUrl = resolveAssetUrl('./dev/AIs/default.json', globalThis.location?.href);

  // Parallel fetch of required core + optional controls + optional /dev/AIs & /dev/specs
  const [
    providerJson,
    modelHtmlRaw,
    contentMdRaw,
    dataJson,
    assetsJson,
    tokensCss,
    metaJson,
    contextSchemaJson,
    guardrailsJson,
    contractJson,
    stateSchemaJson,
    budgetJson,
    i18nJson,
    toolsJson,
    splitterJson,
    componentsJson,
    examplesJson,
    variantsJson,
    defaultAiConfig,
    orchestrationConfig,
  ] = await Promise.all([
    fetchWithFallback(resolveRel(manifest.provider || './provider.json'), { as: 'json' }),
    fetchWithFallback(resolveRel(manifest.model || './model.html'), { as: 'text' }),
    fetchWithFallback(resolveRel(raw.content || './raw/content.md'), { as: 'text' }),
    raw.data ? fetchWithFallback(resolveRel(raw.data), { as: 'json' }) : Promise.resolve(null),
    raw.assets ? fetchWithFallback(resolveRel(raw.assets), { as: 'json' }) : Promise.resolve(null),
    controls.tokens ? fetchWithFallback(resolveRel(controls.tokens), { as: 'text' }) : Promise.resolve(null),
    controls.meta ? fetchWithFallback(resolveRel(controls.meta), { as: 'json' }) : Promise.resolve(null),
    controls.contextSchema ? fetchWithFallback(resolveRel(controls.contextSchema), { as: 'json' }) : Promise.resolve(null),
    controls.guardrails ? fetchWithFallback(resolveRel(controls.guardrails), { as: 'json' }) : Promise.resolve(null),
    controls.contract ? fetchWithFallback(resolveRel(controls.contract), { as: 'json' }) : Promise.resolve(null),
    controls.stateSchema ? fetchWithFallback(resolveRel(controls.stateSchema), { as: 'json' }) : Promise.resolve(null),
    controls.budget ? fetchWithFallback(resolveRel(controls.budget), { as: 'json' }) : Promise.resolve(null),
    controls.i18n ? fetchWithFallback(resolveRel(controls.i18n), { as: 'json' }) : Promise.resolve(null),
    controls.tools ? fetchWithFallback(resolveRel(controls.tools), { as: 'json' }) : Promise.resolve(null),
    controls.splitter ? fetchWithFallback(resolveRel(controls.splitter), { as: 'json' }) : Promise.resolve(null),
    controls.components ? fetchWithFallback(resolveRel(controls.components), { as: 'json' }) : Promise.resolve(null),
    controls.examples ? fetchWithFallback(resolveRel(controls.examples), { as: 'json' }) : Promise.resolve(null),
    controls.variants ? fetchWithFallback(resolveRel(controls.variants), { as: 'json' }) : Promise.resolve(null),
    defaultAiUrl ? fetchWithFallback(defaultAiUrl, { as: 'json' }) : Promise.resolve(null),
    loadOrchestrationConfig(devBaseUrl || './dev/'),
  ]);

  const optionalPresentCount = [
    dataJson,
    tokensCss,
    metaJson,
    contractJson,
    stateSchemaJson,
    budgetJson,
    i18nJson,
    toolsJson,
  ].filter(Boolean).length;

  const mode = optionalPresentCount >= 4 ? 'full' : 'beginner';

  const provider = providerJson && typeof providerJson === 'object' ? providerJson : {};
  const modelHtml = typeof modelHtmlRaw === 'string' ? modelHtmlRaw : '';
  const contentMd = typeof contentMdRaw === 'string' ? contentMdRaw : '';
  const data = dataJson && typeof dataJson === 'object' ? dataJson : BEGINNER_DEFAULTS.data;
  const assets = assetsJson && typeof assetsJson === 'object' ? assetsJson : BEGINNER_DEFAULTS.assets;
  const tokens = typeof tokensCss === 'string' && tokensCss.trim() ? tokensCss : BEGINNER_DEFAULTS.tokens;
  const meta = metaJson && typeof metaJson === 'object' ? metaJson : BEGINNER_DEFAULTS.meta;
  const contract = contractJson && typeof contractJson === 'object' ? contractJson : BEGINNER_DEFAULTS.contract;
  const stateSchema =
    stateSchemaJson && typeof stateSchemaJson === 'object' ? stateSchemaJson : BEGINNER_DEFAULTS.stateSchema;
  const budget = budgetJson && typeof budgetJson === 'object' ? budgetJson : BEGINNER_DEFAULTS.budget;
  const i18n = i18nJson && typeof i18nJson === 'object' ? i18nJson : BEGINNER_DEFAULTS.i18n;
  const tools = toolsJson && typeof toolsJson === 'object' ? toolsJson : BEGINNER_DEFAULTS.tools;
  const splitterConfig =
    splitterJson && Array.isArray(splitterJson.chunks) ? splitterJson : buildDefaultSplitterConfig();
  const _contextSchema = contextSchemaJson || BEGINNER_DEFAULTS.contextSchema;
  const guardrails = guardrailsJson && typeof guardrailsJson === 'object' ? guardrailsJson : BEGINNER_DEFAULTS.guardrails;
  const allowLocalHttpInference = guardrails.allowLocalHttpInference !== false;
  const _components = componentsJson || null;
  const _examples = examplesJson || null;
  void _contextSchema;
  void _components;
  void _examples;

  let variantSeed =
    query.variantSeed !== null
      ? query.variantSeed
      : typeof lockedInitial?.variantSeed === 'number'
        ? lockedInitial.variantSeed
        : 0;
  let rollNonce = 0;
  let synthesisMode =
    query.synthesisMode ||
    (VALID_SYNTHESIS_MODES.has(String(provider.synthesisMode || '').toLowerCase())
      ? String(provider.synthesisMode).toLowerCase()
      : 'freeform');
  let vibePrompt = query.vibe || '';
  let temperature =
    query.temperature !== null
      ? query.temperature
      : clampTemperature(provider.temperature, 0.7);
  let isLocked = Boolean(lockedInitial && query.variantSeed === null);
  let activeVariant = selectVariant(variantsJson, variantSeed);

  // Sanitize provider endpoints against guardrails (allow localhost HTTP when enabled)
  const isEndpointAllowed = (url) => {
    if (!url || typeof url !== 'string') return false;
    const trimmed = url.trim();
    if (trimmed.toLowerCase().startsWith('https://')) {
      return isAllowedLocalEndpoint(trimmed);
    }
    if (allowLocalHttpInference && isLocalHttpUrl(trimmed)) {
      return isAllowedLocalEndpoint(trimmed);
    }
    return false;
  };

  const sanitizedProvider = { ...provider };
  if (sanitizedProvider.localServerUrl && !isEndpointAllowed(sanitizedProvider.localServerUrl)) {
    sanitizedProvider.localServerUrl = '';
  }
  if (sanitizedProvider.proxyEndpoint && !isEndpointAllowed(sanitizedProvider.proxyEndpoint)) {
    sanitizedProvider.proxyEndpoint = '';
  }
  if (sanitizedProvider.byokEndpoint && !isEndpointAllowed(sanitizedProvider.byokEndpoint)) {
    sanitizedProvider.byokEndpoint = '';
  }

  // Optional hooks.js (same-origin/local only)
  let hooks = null;
  if (controls.hooks) {
    const hooksUrl = resolveRel(controls.hooks);
    try {
      const sameOrigin =
        hooksUrl &&
        typeof globalThis.location?.origin === 'string' &&
        new URL(hooksUrl, globalThis.location.href).origin === globalThis.location.origin;
      if (sameOrigin) {
        hooks = await import(hooksUrl);
      }
    } catch {
      hooks = null;
    }
  }

  const callHook = (name, payload) => {
    try {
      if (hooks && typeof hooks[name] === 'function') {
        return hooks[name](payload);
      }
    } catch (err) {
      try {
        hooks?.onError?.(err);
      } catch {
        // Never let hook errors break boot
      }
    }
    return undefined;
  };

  // Initialize dynamic inference engine (zero hardcoded AI models)
  const inference = createInferenceEngine({
    defaultAiConfig,
    providerConfig: sanitizedProvider,
    seedData: { contentMd, data, assets, meta, i18n },
    variantConfig: activeVariant,
  });

  if (query.endpoint && isEndpointAllowed(query.endpoint)) {
    const localEndpoint = isLocalHttpUrl(query.endpoint);
    inference.setProviderOverride({
      mode: localEndpoint ? 'local-server' : 'byok',
      endpoint: query.endpoint,
      localServerUrl: localEndpoint ? query.endpoint : '',
      byokEndpoint: localEndpoint ? '' : query.endpoint,
      modelId: query.modelId ? sanitizeModelId(query.modelId) : '',
      model: query.modelId ? sanitizeModelId(query.modelId) : '',
    });
  } else if (query.modelId) {
    const hf = parseHuggingFaceRef(query.modelId);
    if (hf.valid) {
      inference.setProviderOverride({
        mode: 'huggingface',
        hfRef: hf.repoId || hf.url,
        modelId: sanitizeModelId(query.modelId),
      });
    } else {
      inference.setProviderOverride({
        mode: 'local-deterministic',
        modelId: sanitizeModelId(query.modelId),
      });
    }
  }

  const orchestrator = createOrchestrator({
    orchestrationConfig,
    inference,
    hooks,
  });

  const activeConfigInit = inference.getActiveConfig();
  callHook('onBoot', {
    mode,
    orchestrationMode: orchestrator.getMode(),
    activeModelId: activeConfigInit.modelId,
    manifestUrl,
    variantSeed,
    archetype: activeVariant.id,
  });

  // Evaluate device/network budget
  const budgetResult = evaluateBudget(budget);

  // Initialize reactive store
  const initialTheme = meta.defaultTheme === 'dark' ? 'dark' : 'light';
  const store = createStore(stateSchema, {
    theme: initialTheme,
    compactMode: budgetResult.degraded ? true : undefined,
  });

  const getContext = () => ({
    theme: store.get('theme'),
    density: store.get('compactMode') ? 'compact' : 'comfortable',
    lang: (typeof globalThis.navigator?.language === 'string' ? globalThis.navigator.language : 'en').slice(0, 2),
    viewport:
      typeof globalThis.innerWidth === 'number'
        ? globalThis.innerWidth < 640
          ? 'mobile'
          : 'desktop'
        : 'desktop',
    activeModelId: inference.getActiveConfig().modelId || 'local-deterministic',
    persona: store.get('visitorPersona') || 'reader',
    archetype: activeVariant.id,
    variantSeed,
  });

  // Cache setup
  const cacheTtlMs = typeof budget.cacheTtlMs === 'number' ? budget.cacheTtlMs : 86400000;
  const cache = createCache({ defaultTtlMs: cacheTtlMs });
  const buildHashInput = (extra = {}) => {
    const activeCfg = inference.getActiveConfig();
    return {
      context: getContext(),
      rawSlice: contentMd.slice(0, 4096) + JSON.stringify(data).slice(0, 4096),
      prompt: activeVariant.id,
      activeModelId: activeCfg.modelId || 'local-deterministic',
      provider: activeCfg.provider || 'local-deterministic',
      modelId: activeCfg.modelId || 'local-deterministic',
      variantSeed: String(variantSeed),
      rollNonce,
      synthesisMode,
      vibePrompt,
      temperature,
      ...extra,
    };
  };
  let cacheKey = await computeContentHash(buildHashInput());

  // Build skeleton body reserving minHeight for zero CLS
  const chunkMap = new Map();
  for (const c of splitterConfig.chunks || []) {
    chunkMap.set(c.slot || c.id, c);
  }
  const skeletonSlots = {};
  for (const slotName of SLOT_NAMES) {
    skeletonSlots[slotName] = buildSkeletonSlotHtml(slotName, chunkMap.get(slotName));
  }
  const skeletonBody = injectSlotsIntoModel(modelHtml, skeletonSlots);

  let strippedCount = 0;
  let mounted = null;
  let hud = null;
  let revealed = false;
  let lastAgentUsed = orchestrator.getMode() === 'multi-agent' ? 'pending' : 'single-agent';
  const validationReport = {};
  const chunkLatencies = {};
  const chunkTokens = {};
  let totalLatencyMs = 0;
  let totalTokens = 0;
  let tokensPerSec = 0;
  let elapsedMs = 0;
  let isStreaming = false;
  let downloadProgress = null;
  let downloadText = '';
  let lastError = '';
  let advisoryWarnings = [];
  let skipCacheNextRun = false;

  const isLiveProvider = (cfg) => {
    const p = String(cfg?.provider || '').toLowerCase();
    return (
      p === 'byok' ||
      p === 'proxy' ||
      p === 'huggingface' ||
      p === 'local-server' ||
      p === 'local-weights'
    );
  };

  let modeState = isLiveProvider(inference.getActiveConfig()) ? 'ai-live' : 'offline-preview';

  const revealOnce = () => {
    if (revealed) return;
    revealed = true;
    revealStage(coverEl, stageEl);
  };

  const COVER_STATUS_MAP = {
    offline: 'OFFLINE PREVIEW',
    connecting: 'CONNECTING AI',
    streaming: 'STREAMING',
    live: 'LIVE AI',
  };

  let coverSkipBound = false;
  const bindCoverSkipButton = () => {
    if (coverSkipBound || !coverEl) return;
    try {
      const btn = coverEl.contentDocument?.getElementById('skip-cover');
      if (btn) {
        coverSkipBound = true;
        btn.addEventListener('click', () => {
          clearTimeout(safetyTimer);
          revealOnce();
        });
      }
    } catch {
      // Cross-origin cover falls back to postMessage
    }
  };
  if (coverEl && typeof coverEl.addEventListener === 'function') {
    coverEl.addEventListener('load', bindCoverSkipButton);
    bindCoverSkipButton();
  }

  const postCoverTelemetry = (payload = {}) => {
    try {
      const doc = coverEl?.contentDocument;
      if (doc) {
        const bar = doc.getElementById('telemetry');
        const statusLabel = doc.getElementById('status-label');
        const providerEl = doc.getElementById('provider');
        const modelEl = doc.getElementById('model');
        const dlWrap = doc.getElementById('download');
        const dlBar = doc.getElementById('download-bar');
        const dlPct = doc.getElementById('download-pct');
        const previewEl = doc.getElementById('token-preview');
        const rateEl = doc.getElementById('tok-rate');
        const elapsedEl = doc.getElementById('elapsed');
        const rawState = String(payload.status || payload.state || (payload.streaming ? 'streaming' : modeState === 'ai-live' ? 'live' : 'offline')).toLowerCase();
        if (bar && COVER_STATUS_MAP[rawState]) {
          bar.setAttribute('data-state', rawState);
          if (statusLabel) statusLabel.textContent = COVER_STATUS_MAP[rawState];
        }
        if (providerEl && typeof payload.provider === 'string' && payload.provider.trim()) {
          providerEl.textContent = payload.provider.trim().slice(0, 32);
        }
        if (modelEl && typeof (payload.model || payload.modelId) === 'string') {
          const m = String(payload.model || payload.modelId).trim();
          if (m) modelEl.textContent = m.slice(0, 64);
        }
        const pctRaw = typeof payload.downloadProgress === 'number' ? payload.downloadProgress : payload.progress;
        if (dlWrap && dlBar && dlPct && typeof pctRaw === 'number' && Number.isFinite(pctRaw)) {
          const pct = Math.max(0, Math.min(100, Math.round(pctRaw)));
          dlWrap.hidden = pct >= 100 && !payload.downloading;
          dlBar.style.width = `${pct}%`;
          dlPct.textContent = `${pct}%`;
        }
        if (previewEl && typeof payload.tokenPreview === 'string') {
          previewEl.textContent = payload.tokenPreview.replace(/\s+/g, ' ').trim().slice(-64) || 'Awaiting live stream…';
        }
        const rate = typeof payload.tokensPerSec === 'number' ? payload.tokensPerSec : payload.tokPerSec;
        if (rateEl && typeof rate === 'number' && Number.isFinite(rate)) {
          rateEl.textContent = `${rate.toFixed(1)} tok/s`;
        }
        if (elapsedEl && typeof payload.elapsedMs === 'number' && Number.isFinite(payload.elapsedMs)) {
          elapsedEl.textContent = `${Math.max(0, Math.round(payload.elapsedMs))} ms`;
        }
        bindCoverSkipButton();
        return;
      }
    } catch {
      // Cross-origin cover falls back to postMessage
    }
    try {
      coverEl?.contentWindow?.postMessage(
        {
          type: 'jit-cover-telemetry',
          ...payload,
        },
        '*'
      );
    } catch {
      // Ignore cross-frame postMessage errors
    }
  };

  const throttledCoverTelemetry = throttleStreamCallback((payload) => {
    postCoverTelemetry(payload);
    if (hud) {
      hud.update({
        modeState,
        isStreaming: Boolean(payload.streaming),
        tokensPerSec: payload.tokensPerSec ?? tokensPerSec,
        elapsedMs: payload.elapsedMs ?? elapsedMs,
        totalTokens: payload.tokens ?? totalTokens,
        downloadProgress: payload.progress ?? downloadProgress,
        downloadText: payload.progressText ?? downloadText,
        lastError: payload.error ?? lastError,
      });
    }
  }, 120);

  // Listen for "View Offline Preview" postMessage fallback
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('message', (event) => {
      if (event?.data?.type === 'jit-skip-cover') {
        clearTimeout(safetyTimer);
        revealOnce();
      }
    });
  }

  // Safety timeout so cover never hangs if iframe ready event is delayed
  const safetyTimer = setTimeout(revealOnce, 1200);

  let scheduler = null;

  const syncDiagnosticsAndHud = (overrideNote = '') => {
    const activeCfg = inference.getActiveConfig();
    const chunkStates = scheduler ? scheduler.getStates() : {};
    const telemetry = inference.getTelemetry();
    const effectiveProvider = telemetry.provider || activeCfg.provider || 'local-deterministic';
    const effectiveModelId = telemetry.modelId || activeCfg.modelId || 'local-deterministic';
    const effectiveError = lastError || telemetry.lastError || '';
    const effectiveModeState =
      telemetry.modeState === 'ai-live' || modeState === 'ai-live'
        ? isLiveProvider(activeCfg) && !effectiveError
          ? 'ai-live'
          : modeState
        : 'offline-preview';

    const snapshot = {
      mode,
      modeState: effectiveModeState,
      synthesisMode,
      vibePrompt,
      temperature,
      orchestrationMode: orchestrator.getMode(),
      activeProvider: activeCfg.provider,
      activeModelId: effectiveModelId,
      activeAgent: lastAgentUsed,
      archetype: activeVariant.id,
      variantSeed,
      rollNonce,
      locked: isLocked,
      cacheKey,
      budget: budgetResult,
      state: store.getAll(),
      strippedCount,
      validationReport,
      advisoryWarnings,
      chunkStates,
      lastError: effectiveError,
      telemetry: {
        provider: effectiveProvider,
        modelId: effectiveModelId,
        modeState: effectiveModeState,
        lastLatencyMs: telemetry.lastLatencyMs || 0,
        totalLatencyMs: Math.round(totalLatencyMs),
        elapsedMs: Math.round(elapsedMs || totalLatencyMs),
        totalTokens: Math.round(totalTokens),
        tokensPerSec: Number(tokensPerSec) || 0,
        isStreaming,
        calls: telemetry.calls || 0,
        lastError: effectiveError,
        chunkLatencies,
        chunkTokens,
      },
      feedback: overrideNote || undefined,
    };

    if (typeof window !== 'undefined') {
      window.__JIT_GENUI__ = snapshot;
    }

    if (hud) {
      hud.update({
        mode: orchestrator.getMode(),
        modeState: effectiveModeState,
        synthesisMode,
        vibePrompt,
        temperature,
        provider: effectiveProvider,
        modelId: effectiveModelId,
        activeAgent: lastAgentUsed,
        archetype: activeVariant.id,
        variantSeed,
        rollNonce,
        locked: isLocked,
        totalLatencyMs: Math.round(totalLatencyMs),
        elapsedMs: Math.round(elapsedMs || totalLatencyMs),
        totalTokens: Math.round(totalTokens),
        tokensPerSec: Number(tokensPerSec) || 0,
        isStreaming,
        downloadProgress,
        downloadText,
        lastError: effectiveError,
        advisoryWarnings,
        chunks: chunkStates,
        feedback: overrideNote || undefined,
      });
    }
  };

  const runChunk = async (slotName, { signal, receipts = {}, reason = 'boot' } = {}) => {
    const chunkDef = chunkMap.get(slotName) || {};
    const refs = Array.isArray(chunkDef.rawRefs) ? chunkDef.rawRefs : [];
    const sliced = resolveRawRefs(refs, { contentMd, data, assets });
    const rawSliceMd = sliced.markdown || contentMd;
    const rawSliceData = sliced.dataSlice !== undefined ? sliced.dataSlice : data;
    const fallbackHtml = buildFallbackSlotHtml(slotName, meta);

    // Build combined coherence receipt from upstream dependencies
    const depIds = Array.isArray(chunkDef.dependsOn) ? chunkDef.dependsOn : [];
    const upstreamReceipt = depIds.map((id) => receipts[id]).find(Boolean) || null;

    const ctx = getContext();
    const activeCfgForSlot = inference.getActiveConfig();
    const slotCacheKey = await computeContentHash({
      context: ctx,
      rawSlice: `${slotName}:${rawSliceMd.slice(0, 1024)}:${JSON.stringify(rawSliceData ?? {}).slice(0, 1024)}`,
      prompt: `${activeVariant.id}:${slotName}`,
      activeModelId: activeCfgForSlot.modelId || 'local-deterministic',
      provider: activeCfgForSlot.provider || 'local-deterministic',
      modelId: activeCfgForSlot.modelId || 'local-deterministic',
      variantSeed: String(variantSeed),
      rollNonce,
      synthesisMode,
      vibePrompt,
      temperature,
    });

    callHook('beforeCompile', { slotName, context: ctx, reason });

    let resultHtml = '';
    let resultLatency = 0;
    let resultTokens = 0;

    const cachedChunk = !skipCacheNextRun ? await cache.get(slotCacheKey, { allowStale: true }) : null;
    if (cachedChunk && cachedChunk.value && typeof cachedChunk.value.html === 'string' && !cachedChunk.isStale && reason === 'boot') {
      resultHtml = cachedChunk.value.html;
      resultLatency = 0;
      resultTokens = cachedChunk.value.tokens || 0;
      lastAgentUsed = cachedChunk.value.agentUsed || lastAgentUsed;
    } else {
      const pipeResult = await orchestrator.runSlotPipeline({
        slotName,
        context: ctx,
        rawSlice: sliced,
        markdown: rawSliceMd,
        data,
        assets,
        meta,
        i18n,
        archetype: activeVariant.id,
        variantConfig: activeVariant,
        coherenceReceipt: upstreamReceipt,
        signal,
        fallbackHtml,
        onAgentStep(step) {
          lastAgentUsed = step.agent || lastAgentUsed;
          syncDiagnosticsAndHud();
        },
      });
      if (signal?.aborted) return null;
      resultHtml = pipeResult.html;
      resultLatency = pipeResult.latencyMs || 0;
      resultTokens = pipeResult.tokens || 0;
      lastAgentUsed = pipeResult.agentUsed || lastAgentUsed;
    }

    const slotEnforcement =
      synthesisMode === 'freeform'
        ? (contract?.freeformEnforcement || 'advisory')
        : 'strict';

    const validated = validateWithRepair(
      slotName,
      resultHtml,
      contract,
      assets,
      (issues, badHtml) => deterministicRepairSlot(slotName, issues, badHtml, contract, meta),
      fallbackHtml,
      { enforcement: slotEnforcement }
    );

    validationReport[slotName] = {
      valid: validated.valid,
      repaired: validated.repaired,
      fellBack: validated.fellBack,
      advisory: Boolean(validated.advisory),
      enforcement: validated.enforcement || slotEnforcement,
      issues: validated.issues,
      warnings: Array.isArray(validated.warnings) ? validated.warnings : [],
    };
    if (validated.advisory && Array.isArray(validated.warnings) && validated.warnings.length > 0) {
      advisoryWarnings = Array.from(new Set([...advisoryWarnings, ...validated.warnings.map((w) => `[${slotName}] ${w}`)]));
    }

    callHook('afterValidate', { slotName, validationReport: validationReport[slotName] });

    chunkLatencies[slotName] = Math.round(resultLatency);
    chunkTokens[slotName] = Math.round(resultTokens);
    totalLatencyMs += resultLatency;
    totalTokens += resultTokens;

    await cache.set(
      slotCacheKey,
      { html: validated.html, tokens: resultTokens, agentUsed: lastAgentUsed },
      cacheTtlMs
    );

    mounted?.updateSlot(slotName, validated.html, {
      status: 'ready',
      minHeight: chunkDef?.skeleton?.minHeight || '',
    });

    if (slotName === 'hero') {
      clearTimeout(safetyTimer);
      revealOnce();
    }

    const receipt = createCoherenceReceipt(slotName, validated.html, {
      archetype: activeVariant.id,
      tone: 'crisp',
      maxTokens: splitterConfig.coherenceMaxTokens || 50,
    });

    syncDiagnosticsAndHud();
    return receipt;
  };

  scheduler = createChunkScheduler({
    splitterConfig,
    onRunChunk: async (slotName, metaInfo) => runChunk(slotName, metaInfo),
    onCancelChunk: (slotName) => {
      syncDiagnosticsAndHud(`Cancelled pending ${slotName}`);
    },
    onStatusChange: () => {
      syncDiagnosticsAndHud();
    },
  });

  callHook('beforeMount', {
    activeModelId: inference.getActiveConfig().modelId,
    mode,
    orchestrationMode: orchestrator.getMode(),
    archetype: activeVariant.id,
  });

  mounted = mountSandboxed(stageEl, skeletonBody, {
    css: tokens,
    variantCss: activeVariant.css || '',
    archetype: activeVariant.id,
    title: meta.title || 'JIT-genUI Portfolio',
    tools,
    state: store.getAll(),
    onSecurityReport(stripped) {
      strippedCount += Array.isArray(stripped) ? stripped.length : 0;
    },
    onReady() {
      // Trigger immediate chunk once iframe bridge is ready
      scheduler.start();
    },
    onChunkVisible(slotName) {
      scheduler.triggerViewport(slotName);
    },
    onChunkInteract(slotName) {
      scheduler.triggerInteraction(slotName);
    },
    onStateChange(key, value) {
      store.set(key, value);
    },
    async onToolAction(tool, payload) {
      callHook('onToolAction', { tool, payload });

      switch (tool) {
        case 'set_theme': {
          const requested =
            payload && typeof payload === 'object' ? payload.theme : typeof payload === 'string' ? payload : null;
          const next = requested === 'light' || requested === 'dark'
            ? requested
            : store.get('theme') === 'dark'
              ? 'light'
              : 'dark';
          store.set('theme', next);
          break;
        }
        case 'filter_projects': {
          const tag =
            payload && typeof payload === 'object'
              ? payload.tag || payload.filter || 'all'
              : typeof payload === 'string'
                ? payload
                : 'all';
          store.set('activeFilter', String(tag).toLowerCase());
          break;
        }
        case 'select_project': {
          const id =
            payload && typeof payload === 'object'
              ? payload.id || ''
              : typeof payload === 'string'
                ? payload
                : '';
          store.set('selectedProject', String(id));
          scheduler.triggerInteraction('deep-dive');
          break;
        }
        case 'copy_email': {
          const emailAddr =
            (payload && typeof payload === 'object' ? payload.email : typeof payload === 'string' ? payload : '') ||
            data?.profile?.email ||
            '';
          if (emailAddr) {
            await copyTextSafely(emailAddr);
            store.set('lastCopiedEmail', `Copied: ${emailAddr}`);
          }
          break;
        }
        case 'toggle_compact': {
          store.set('compactMode', !store.get('compactMode'));
          break;
        }
        case 'reset_state': {
          store.reset();
          break;
        }
        default:
          break;
      }
    },
  });

  let activeFreeformAbort = null;

  const runFreeformSynthesis = async (note = '') => {
    const activeCfg = inference.getActiveConfig();
    if (!isLiveProvider(activeCfg) || typeof inference.generateFreeform !== 'function') {
      return false;
    }

    if (activeFreeformAbort) {
      try {
        activeFreeformAbort.abort();
      } catch {
        // Ignore abort errors
      }
    }
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeFreeformAbort = controller;

    scheduler.cancelAll();
    isStreaming = true;
    lastError = '';
    advisoryWarnings = [];
    tokensPerSec = 0;
    elapsedMs = 0;
    totalTokens = 0;
    modeState = 'ai-live';
    syncDiagnosticsAndHud(note || `Streaming with ${activeCfg.modelId || activeCfg.provider}...`);

    postCoverTelemetry({
      status: 'CONNECTING AI',
      provider: activeCfg.provider,
      modelId: activeCfg.modelId || activeCfg.provider,
      streaming: true,
      tokensPerSec: 0,
      elapsedMs: 0,
    });

    const flushController = createIframeFlushController({
      debounceMs: 500,
      minChars: 250,
      onFlush(cleanedHtml) {
        if (!cleanedHtml) return;
        mounted?.updateFreeform?.(cleanedHtml, { isFinal: false });
        revealOnce();
      },
    });

    try {
      const result = await inference.generateFreeform({
        contentMd,
        data,
        assets,
        modelHtml,
        vibePrompt,
        temperature,
        signal: controller?.signal,
        onProgress(progressInfo) {
          if (typeof progressInfo === 'number') {
            downloadProgress = progressInfo <= 1 ? progressInfo * 100 : progressInfo;
          } else if (progressInfo && typeof progressInfo === 'object') {
            const p = progressInfo.progress ?? progressInfo.percent;
            if (typeof p === 'number' && Number.isFinite(p)) {
              downloadProgress = p <= 1 ? p * 100 : p;
            }
            if (progressInfo.text || progressInfo.status) {
              downloadText = String(progressInfo.text || progressInfo.status);
            }
          }
          throttledCoverTelemetry({
            status: 'CONNECTING AI',
            provider: activeCfg.provider,
            modelId: activeCfg.modelId || activeCfg.provider,
            progress: downloadProgress,
            progressText: downloadText,
            streaming: true,
          });
        },
        onToken(chunk) {
          if (controller?.signal?.aborted) return;
          const delta = typeof chunk === 'string' ? chunk : chunk?.delta || '';
          const cleaned =
            typeof chunk === 'object' && typeof chunk?.cleaned === 'string'
              ? chunk.cleaned
              : cleanStreamOutput(typeof chunk === 'string' ? chunk : chunk?.raw || delta);
          if (typeof chunk === 'object') {
            if (Number.isFinite(chunk.tokens)) totalTokens = chunk.tokens;
            if (Number.isFinite(chunk.elapsedMs)) elapsedMs = chunk.elapsedMs;
            if (Number.isFinite(chunk.tokensPerSec)) tokensPerSec = chunk.tokensPerSec;
          }
          throttledCoverTelemetry({
            status: 'STREAMING',
            provider: activeCfg.provider,
            modelId: activeCfg.modelId || activeCfg.provider,
            streaming: true,
            tokens: totalTokens,
            elapsedMs,
            tokensPerSec,
            preview: delta.slice(-80),
          });
          if (cleaned) {
            flushController.push(cleaned, delta);
          }
        },
      });

      if (controller?.signal?.aborted) return true;

      if (result?.error || result?.modeState === 'offline-preview') {
        lastError = result?.error || inference.getTelemetry()?.lastError || 'Live AI synthesis failed.';
        modeState = 'offline-preview';
        isStreaming = false;
        downloadProgress = null;
        postCoverTelemetry({
          status: 'OFFLINE PREVIEW',
          provider: activeCfg.provider,
          modelId: activeCfg.modelId || activeCfg.provider,
          error: lastError,
          streaming: false,
        });
        syncDiagnosticsAndHud(`AI error: ${lastError}`);
        return false;
      }

      const finalHtml = cleanStreamOutput(result?.html || result?.cleaned || '');
      if (finalHtml) {
        flushController.flush(finalHtml);
        mounted?.updateFreeform?.(finalHtml, { isFinal: true });
        revealOnce();

        const advisory = validateWithRepair(
          'hero',
          finalHtml,
          contract,
          assets,
          null,
          '',
          { enforcement: 'advisory' }
        );
        const warnings = Array.isArray(advisory.warnings)
          ? advisory.warnings
          : Array.isArray(advisory.issues)
            ? advisory.issues
            : [];
        advisoryWarnings = warnings;
        validationReport.freeform = {
          valid: true,
          repaired: false,
          fellBack: false,
          advisory: true,
          enforcement: 'advisory',
          issues: [],
          warnings,
        };
      }

      if (Number.isFinite(result?.tokens)) totalTokens = result.tokens;
      if (Number.isFinite(result?.latencyMs)) {
        totalLatencyMs = result.latencyMs;
        elapsedMs = result.latencyMs;
      }
      if (Number.isFinite(result?.tokensPerSec)) tokensPerSec = result.tokensPerSec;
      isStreaming = false;
      downloadProgress = null;
      downloadText = '';
      modeState = 'ai-live';
      postCoverTelemetry({
        status: 'LIVE AI',
        provider: activeCfg.provider,
        modelId: activeCfg.modelId || activeCfg.provider,
        streaming: false,
        tokens: totalTokens,
        elapsedMs,
        tokensPerSec,
      });
      syncDiagnosticsAndHud(note || `Live AI ready (${activeCfg.modelId || activeCfg.provider})`);
      return true;
    } catch (err) {
      if (controller?.signal?.aborted) return true;
      lastError = err?.message || String(err);
      modeState = 'offline-preview';
      isStreaming = false;
      downloadProgress = null;
      postCoverTelemetry({
        status: 'OFFLINE PREVIEW',
        provider: activeCfg.provider,
        modelId: activeCfg.modelId || activeCfg.provider,
        error: lastError,
        streaming: false,
      });
      syncDiagnosticsAndHud(`AI error: ${lastError}`);
      return false;
    } finally {
      flushController.reset();
      if (activeFreeformAbort === controller) {
        activeFreeformAbort = null;
      }
    }
  };

  const rerunAllChunks = async (note = '', { bypassCache = false } = {}) => {
    skipCacheNextRun = Boolean(bypassCache);
    scheduler.cancelAll();
    scheduler.reset();
    totalLatencyMs = 0;
    totalTokens = 0;
    elapsedMs = 0;
    tokensPerSec = 0;
    advisoryWarnings = [];
    cacheKey = await computeContentHash(buildHashInput());

    const activeCfg = inference.getActiveConfig();
    if (synthesisMode === 'freeform' && isLiveProvider(activeCfg)) {
      const handled = await runFreeformSynthesis(note);
      if (handled) {
        skipCacheNextRun = false;
        return;
      }
    } else {
      modeState = isLiveProvider(activeCfg) && !lastError ? 'ai-live' : 'offline-preview';
    }

    for (const slotName of SLOT_NAMES) {
      await scheduler.trigger(slotName, 'manual-refresh');
    }
    skipCacheNextRun = false;
    syncDiagnosticsAndHud(note);
  };

  if (hudRootEl && typeof document !== 'undefined') {
    hud = mountHud({
      rootEl: hudRootEl,
      initialState: {
        mode: orchestrator.getMode(),
        modeState,
        synthesisMode,
        vibePrompt,
        temperature,
        provider: inference.getActiveConfig().provider || 'local-deterministic',
        modelId: inference.getActiveConfig().modelId || 'local-deterministic',
        activeAgent: lastAgentUsed,
        archetype: activeVariant.id,
        variantSeed,
        rollNonce,
        locked: isLocked,
        chunks: scheduler.getStates(),
        totalLatencyMs: 0,
        totalTokens: 0,
        tokensPerSec: 0,
        elapsedMs: 0,
        isStreaming: false,
        lastError,
        advisoryWarnings,
      },
      async onSwitchProvider(override) {
        lastError = '';
        downloadProgress = null;
        downloadText = '';
        if (override?.type === 'default-ai' || override?.useDefaultConfig) {
          const cfgUrl = resolveAssetUrl(override.configUrl || './dev/AIs/default.json', globalThis.location?.href);
          const loadedDefault = cfgUrl ? await fetchWithFallback(cfgUrl, { as: 'json', timeoutMs: 4000 }) : null;
          if (!loadedDefault || typeof loadedDefault !== 'object') {
            throw new Error('Could not load /dev/AIs/default.json.');
          }
          const hfRef = loadedDefault.hfRepo || loadedDefault.repo || loadedDefault.modelId || '';
          if (!hfRef) {
            throw new Error('/dev/AIs/default.json does not specify an hfRepo or modelId.');
          }
          inference.setProviderOverride({
            mode: 'huggingface',
            hfRef,
            modelId: sanitizeModelId(loadedDefault.modelId || hfRef),
            runtimeUrl: loadedDefault.runtimeUrl || loadedDefault.wasmLibUrl || null,
          });
          modeState = 'ai-live';
          await rerunAllChunks(`Loaded default AI: ${loadedDefault.modelId || hfRef}`, { bypassCache: true });
          return;
        }
        const normalizedMode = override?.mode || override?.type || 'default';
        if ((normalizedMode === 'local-server' || normalizedMode === 'byok') && override.endpoint && !isEndpointAllowed(override.endpoint)) {
          throw new Error(`Endpoint blocked by guardrails: ${override.endpoint}`);
        }
        inference.setProviderOverride({
          ...override,
          mode: normalizedMode === 'local' ? 'local-weights' : normalizedMode,
        });
        modeState = isLiveProvider(inference.getActiveConfig()) ? 'ai-live' : 'offline-preview';
        await rerunAllChunks(`Switched provider: ${normalizedMode}`, { bypassCache: true });
      },
      async onPingLocalServer(endpoint) {
        return await pingLocalServer(endpoint);
      },
      async onVibeSubmit(promptText) {
        vibePrompt = String(promptText ?? '').trim();
        rollNonce += 1;
        variantSeed += 1;
        const grammarOut = synthesizeDesignGrammar({
          prompt: vibePrompt,
          seed: variantSeed,
          archetype: activeVariant.id,
        });
        activeVariant = {
          ...activeVariant,
          id: grammarOut.grammar.id,
          label: grammarOut.grammar.label,
          css: grammarOut.css,
        };
        mounted?.updateCss(grammarOut.css, grammarOut.grammar.id);
        await rerunAllChunks(
          vibePrompt ? `Vibe: ${vibePrompt} (roll #${rollNonce})` : `Cleared vibe (roll #${rollNonce})`,
          { bypassCache: true }
        );
      },
      async onFreedomChange(nextTemp) {
        temperature = clampTemperature(nextTemp, 0.7);
        rollNonce += 1;
        await rerunAllChunks(`Freedom ${temperature.toFixed(2)} (roll #${rollNonce})`, { bypassCache: true });
      },
      async onSynthesisModeChange(nextMode) {
        const candidate = String(nextMode || '').trim().toLowerCase();
        if (!VALID_SYNTHESIS_MODES.has(candidate)) {
          throw new Error(`Unknown synthesis mode: ${nextMode}`);
        }
        synthesisMode = candidate;
        rollNonce += 1;
        await rerunAllChunks(`Synthesis mode: ${synthesisMode}`, { bypassCache: true });
      },
      async onReroll() {
        rollNonce += 1;
        variantSeed = variantSeed + 1;
        activeVariant = selectVariant(variantsJson, variantSeed);
        mounted?.updateCss(activeVariant.css || '', activeVariant.id);
        await rerunAllChunks(`Variant: ${activeVariant.id} (seed ${variantSeed}, roll #${rollNonce})`, { bypassCache: true });
      },
      onToggleLock() {
        isLocked = !isLocked;
        if (isLocked) {
          writeLockedVersion({
            variantSeed,
            rollNonce,
            archetype: activeVariant.id,
            modelId: inference.getActiveConfig().modelId,
            synthesisMode,
            vibePrompt,
            temperature,
          });
        } else {
          writeLockedVersion(null);
        }
        syncDiagnosticsAndHud(isLocked ? `Locked seed ${variantSeed}` : 'Unlocked version');
      },
      async onShareLink() {
        const url = new URL(globalThis.location?.href || 'http://localhost/');
        url.searchParams.set('variantSeed', String(variantSeed));
        url.searchParams.set('synthesisMode', synthesisMode);
        url.searchParams.set('temperature', temperature.toFixed(2));
        if (vibePrompt) {
          url.searchParams.set('vibe', vibePrompt);
        }
        await copyTextSafely(url.href);
        syncDiagnosticsAndHud(`Copied link: ${url.search}`);
        return url.href;
      },
      async onResetDefault() {
        lastError = '';
        downloadProgress = null;
        downloadText = '';
        inference.clearProviderOverride();
        modeState = isLiveProvider(inference.getActiveConfig()) ? 'ai-live' : 'offline-preview';
        await rerunAllChunks('Reverted to offline preview', { bypassCache: true });
      },
    });
  }

  store.subscribe((nextState) => {
    mounted?.updateState(nextState);
    syncDiagnosticsAndHud();
  });

  // Wire homepage floating prompt bar ("Adapt this page for...")
  if (typeof document !== 'undefined') {
    const promptForm = document.getElementById('jit-prompt-form');
    const promptInput = document.getElementById('jit-prompt-input');
    const openAiBtn = document.getElementById('jit-open-ai-btn');
    const engineLabel = document.getElementById('jit-engine-label');
    const chips = document.querySelectorAll('[data-jit-preset]');

    const SURPRISE_PROMPTS = [
      'Indie Dev obsidian',
      'AI Builder aurora mint',
      'Creator Zine warm sunset studio',
      'Security Auditor minimal paper editorial',
      'Terminal CLI hacker console',
      'Brutalist acid poster',
    ];

    const applyAdaptationPrompt = async (rawPrompt) => {
      const promptText =
        rawPrompt === 'surprise'
          ? SURPRISE_PROMPTS[(variantSeed + 1) % SURPRISE_PROMPTS.length]
          : String(rawPrompt || '').trim();
      vibePrompt = promptText;
      rollNonce += 1;
      variantSeed += 1;
      const grammarOut = synthesizeDesignGrammar({
        prompt: promptText,
        seed: variantSeed,
        archetype: activeVariant.id,
      });
      activeVariant = {
        ...activeVariant,
        id: grammarOut.grammar.id,
        label: grammarOut.grammar.label,
        css: grammarOut.css,
      };
      mounted?.updateCss(grammarOut.css, grammarOut.grammar.id);
      if (engineLabel) {
        const cfg = inference.getActiveConfig();
        const isLive = isLiveProvider(cfg) && !lastError;
        engineLabel.textContent = isLive
          ? `LIVE AI (${cfg.modelId}) · ${grammarOut.grammar.label}`
          : `OFFLINE PREVIEW · ${grammarOut.grammar.label} (seed ${variantSeed})`;
      }
      if (grammarOut.tagline) {
        setStatus(grammarOut.tagline);
      }
      await rerunAllChunks(grammarOut.tagline || `Adapted with ${grammarOut.grammar.label}`, { bypassCache: true });
    };

    if (promptForm && promptInput) {
      promptForm.addEventListener('submit', (e) => {
        e.preventDefault();
        applyAdaptationPrompt(promptInput.value);
      });
    }
    chips.forEach((chip) => {
      chip.addEventListener('click', () => {
        chips.forEach((c) => c.classList.remove('is-active'));
        chip.classList.add('is-active');
        const preset = chip.getAttribute('data-jit-preset') || '';
        if (promptInput && preset !== 'surprise') {
          promptInput.value = preset;
        }
        applyAdaptationPrompt(preset);
      });
    });
    if (openAiBtn && hud) {
      openAiBtn.addEventListener('click', () => {
        hud.open();
      });
    }
  }

  postCoverTelemetry({
    status: modeState === 'ai-live' ? 'CONNECTING AI' : 'OFFLINE PREVIEW',
    provider: inference.getActiveConfig().provider,
    modelId: inference.getActiveConfig().modelId || 'offline-preview',
    streaming: false,
  });

  syncDiagnosticsAndHud();
  if (budgetResult.degraded) {
    setStatus(`Lite mode (${budgetResult.reasons.join(', ')})`);
  }

  return {
    mode,
    modeState,
    synthesisMode,
    vibePrompt,
    temperature,
    orchestrationMode: orchestrator.getMode(),
    activeModelId: inference.getActiveConfig().modelId,
    variantSeed,
    rollNonce,
    archetype: activeVariant.id,
    cacheKey,
    budget: budgetResult,
    store,
    mounted,
    scheduler,
    inference,
    orchestrator,
    hud,
    validationReport,
    advisoryWarnings,
    lastError,
    strippedCount,
  };
}

// Auto-boot when loaded in a browser page with #jit-stage
if (typeof document !== 'undefined') {
  const tryAutoBoot = () => {
    if (document.getElementById('jit-stage')) {
      boot().catch(() => {
        setStatus('Runtime failed to initialize.');
      });
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', tryAutoBoot, { once: true });
  } else {
    tryAutoBoot();
  }
}
