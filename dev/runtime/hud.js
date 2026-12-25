/**
 * JIT-genUI Developer HUD (Zero-dependency ES2022 module)
 *
 * Mounts inside an isolated Shadow DOM host so HUD styles never bleed into
 * the portfolio or cover. Starts collapsed as a floating live status pill.
 * Zero hardcoded AI models, zero remote CDNs/fonts, system fonts only.
 */

const DEFAULT_SLOTS = ['hero', 'projects', 'deep-dive', 'footer'];
const SESSION_KEY_STORAGE = 'jit-genui.byok.apiKey';
const SESSION_ENDPOINT_STORAGE = 'jit-genui.byok.endpoint';
const SESSION_MODEL_STORAGE = 'jit-genui.byok.model';
const SESSION_LOCAL_ENDPOINT_STORAGE = 'jit-genui.local.endpoint';
const SESSION_LOCAL_MODEL_STORAGE = 'jit-genui.local.model';

const LOCAL_PRESETS = Object.freeze([
  { id: 'ollama', label: 'Ollama', endpoint: 'http://localhost:11434/v1/chat/completions', defaultModel: '' },
  { id: 'lmstudio', label: 'LM Studio', endpoint: 'http://localhost:1234/v1/chat/completions', defaultModel: '' },
]);

const BYOK_PRESETS = Object.freeze([
  { id: 'openrouter', label: 'OpenRouter', endpoint: 'https://openrouter.ai/api/v1/chat/completions' },
  { id: 'groq', label: 'Groq', endpoint: 'https://api.groq.com/openai/v1/chat/completions' },
  { id: 'gemini', label: 'Gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions' },
  { id: 'custom', label: 'Custom', endpoint: '' },
]);

const VIBE_CHIPS = Object.freeze([
  '90s CRT Terminal',
  'Brutalist Print Zine',
  'Interactive Blueprint',
  'Minimal Editorial',
]);

const SYNTHESIS_MODES = Object.freeze([
  { id: 'freeform', label: 'Freeform' },
  { id: 'hybrid-stream', label: 'Hybrid Stream' },
  { id: 'slot-strict', label: 'Slot-Strict' },
]);

function readSession(key) {
  try {
    return globalThis.sessionStorage?.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function writeSession(key, value) {
  try {
    if (value) {
      globalThis.sessionStorage?.setItem(key, value);
    } else {
      globalThis.sessionStorage?.removeItem(key);
    }
  } catch {
    // ignore storage errors (e.g. private browsing)
  }
}

function formatNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  return Math.round(num).toLocaleString();
}

function formatRate(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '0.0';
  return num.toFixed(1);
}

function clampTemp(value, fallback = 0.7) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(0.95, Math.max(0.25, Math.round(num * 20) / 20));
}

function normalizeChunkStatus(status) {
  const allowed = new Set(['skeleton', 'queued', 'running', 'ready', 'error']);
  if (typeof status === 'string' && allowed.has(status.toLowerCase())) {
    return status.toLowerCase();
  }
  return 'skeleton';
}

function shortenModelLabel(modelId) {
  const text = String(modelId ?? '').trim();
  if (!text || text === '—' || text === 'local-deterministic' || text === 'offline-deterministic-v1') {
    return 'AI';
  }
  const parts = text.split('/');
  const leaf = parts[parts.length - 1] || text;
  return leaf.length > 22 ? `${leaf.slice(0, 21)}…` : leaf;
}

const HUD_STYLES = `
  :host {
    all: initial;
    font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 12px;
    line-height: 1.4;
    color: #e5e7eb;
    -webkit-font-smoothing: antialiased;
  }

  *, *::before, *::after {
    box-sizing: border-box;
  }

  @keyframes jit-pulse {
    0%, 100% {
      transform: scale(1);
      box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.28);
    }
    50% {
      transform: scale(1.12);
      box-shadow: 0 0 0 6px rgba(34, 197, 94, 0.08);
    }
  }

  .jit-hud-root {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 2147483000;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 10px;
    pointer-events: none;
  }

  .jit-hud-root > * {
    pointer-events: auto;
  }

  .pill {
    appearance: none;
    border: 1px solid rgba(255, 255, 255, 0.16);
    background: rgba(11, 15, 25, 0.88);
    color: #f8fafc;
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    border-radius: 999px;
    padding: 8px 13px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font: inherit;
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.02em;
    cursor: pointer;
    max-width: min(360px, calc(100vw - 24px));
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    transition: transform 140ms ease, background 140ms ease, border-color 140ms ease;
  }

  .pill:hover {
    background: rgba(15, 23, 42, 0.96);
    border-color: rgba(148, 163, 184, 0.42);
    transform: translateY(-1px);
  }

  .pill:focus-visible {
    outline: 2px solid #38bdf8;
    outline-offset: 2px;
  }

  .pill-text {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: #f59e0b;
    box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.22);
    flex-shrink: 0;
  }

  .dot.is-live {
    background: #22c55e;
    box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.28);
    animation: jit-pulse 1.8s ease-in-out infinite;
  }

  .dot.is-running {
    background: #38bdf8;
    box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.3);
  }

  .dot.is-error {
    background: #f87171;
    box-shadow: 0 0 0 3px rgba(248, 113, 113, 0.28);
    animation: none;
  }

  .drawer {
    width: min(392px, calc(100vw - 24px));
    max-width: 392px;
    max-height: min(86vh, 720px);
    overflow-y: auto;
    border-radius: 14px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(9, 13, 24, 0.94);
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    padding: 13px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .drawer[hidden] {
    display: none;
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  }

  .header-left {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    flex-wrap: wrap;
  }

  .title {
    margin: 0;
    font-size: 13px;
    font-weight: 700;
    color: #f8fafc;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }

  .badge {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    border: 1px solid rgba(245, 158, 11, 0.36);
    background: rgba(245, 158, 11, 0.14);
    color: #fde68a;
    white-space: nowrap;
  }

  .badge.live {
    border-color: rgba(34, 197, 94, 0.42);
    background: rgba(34, 197, 94, 0.16);
    color: #86efac;
  }

  .badge.info {
    border-color: rgba(56, 189, 248, 0.35);
    background: rgba(56, 189, 248, 0.14);
    color: #bae6fd;
  }

  .badge.multi {
    border-color: rgba(167, 139, 250, 0.4);
    background: rgba(167, 139, 250, 0.16);
    color: #ddd6fe;
  }

  .badge.archetype {
    border-color: rgba(251, 191, 36, 0.35);
    background: rgba(251, 191, 36, 0.12);
    color: #fde68a;
    text-transform: none;
  }

  .close-btn {
    appearance: none;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.06);
    color: #cbd5e1;
    width: 24px;
    height: 24px;
    border-radius: 7px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    font-size: 15px;
    line-height: 1;
    padding: 0;
    flex-shrink: 0;
  }

  .close-btn:hover {
    background: rgba(255, 255, 255, 0.14);
    color: #f8fafc;
  }

  .section {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .section-label {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #94a3b8;
  }

  .error-banner {
    padding: 7px 9px;
    border-radius: 8px;
    border: 1px solid rgba(248, 113, 113, 0.42);
    background: rgba(127, 29, 29, 0.36);
    color: #fecaca;
    font-size: 10.5px;
    line-height: 1.45;
    word-break: break-word;
  }

  .error-banner[hidden] {
    display: none;
  }

  .advisory-box {
    padding: 7px 9px;
    border-radius: 8px;
    border: 1px solid rgba(251, 191, 36, 0.34);
    background: rgba(120, 53, 15, 0.24);
    color: #fde68a;
    font-size: 10px;
    line-height: 1.4;
  }

  .advisory-box[hidden] {
    display: none;
  }

  .advisory-box ul {
    margin: 4px 0 0;
    padding-left: 16px;
  }

  .advisory-box li {
    margin: 1px 0;
    word-break: break-word;
  }

  .segmented {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
    background: rgba(255, 255, 255, 0.05);
    padding: 3px;
    border-radius: 9px;
    border: 1px solid rgba(255, 255, 255, 0.08);
  }

  .seg-btn {
    appearance: none;
    border: none;
    background: transparent;
    color: #94a3b8;
    font: inherit;
    font-size: 10.5px;
    font-weight: 600;
    padding: 5px 4px;
    border-radius: 6px;
    cursor: pointer;
    transition: background 120ms ease, color 120ms ease;
    white-space: nowrap;
  }

  .seg-btn:hover {
    color: #e2e8f0;
  }

  .seg-btn[aria-pressed="true"] {
    background: rgba(56, 189, 248, 0.2);
    color: #e0f2fe;
    box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.38);
  }

  .vibe-row {
    display: flex;
    gap: 6px;
  }

  .vibe-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .vibe-chip {
    appearance: none;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.05);
    color: #cbd5e1;
    font: inherit;
    font-size: 10px;
    font-weight: 500;
    padding: 3px 8px;
    border-radius: 999px;
    cursor: pointer;
    transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
  }

  .vibe-chip:hover {
    border-color: rgba(56, 189, 248, 0.45);
    color: #f8fafc;
  }

  .vibe-chip.is-active {
    border-color: rgba(56, 189, 248, 0.55);
    background: rgba(56, 189, 248, 0.18);
    color: #e0f2fe;
  }

  .slider-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.08);
  }

  .slider-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 10px;
    color: #94a3b8;
  }

  .slider-val {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    color: #e0f2fe;
    font-weight: 700;
  }

  input[type="range"] {
    width: 100%;
    accent-color: #38bdf8;
    cursor: pointer;
    margin: 0;
  }

  .telemetry-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 5px;
  }

  .metric {
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 8px;
    padding: 5px 7px;
    min-width: 0;
  }

  .metric.span-2 {
    grid-column: span 2;
  }

  .metric.full {
    grid-column: span 3;
  }

  .metric-k {
    font-size: 9.5px;
    color: #94a3b8;
    margin-bottom: 1px;
  }

  .metric-v {
    font-size: 10.5px;
    font-weight: 600;
    color: #f1f5f9;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .chips {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 5px;
  }

  .chip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 4px 7px;
    border-radius: 7px;
    font-size: 10px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.04);
    color: #cbd5e1;
  }

  .chip-name {
    font-weight: 600;
    color: #e2e8f0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chip-state {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 9.5px;
    text-transform: lowercase;
    padding: 1px 5px;
    border-radius: 999px;
    background: rgba(148, 163, 184, 0.18);
    color: #cbd5e1;
  }

  .chip[data-status="running"] .chip-state {
    background: rgba(56, 189, 248, 0.22);
    color: #7dd3fc;
  }

  .chip[data-status="ready"] .chip-state {
    background: rgba(34, 197, 94, 0.2);
    color: #86efac;
  }

  .chip[data-status="queued"] .chip-state {
    background: rgba(251, 191, 36, 0.18);
    color: #fde68a;
  }

  .chip[data-status="error"] .chip-state {
    background: rgba(248, 113, 113, 0.22);
    color: #fca5a5;
  }

  .tabs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 3px;
    background: rgba(255, 255, 255, 0.05);
    padding: 3px;
    border-radius: 9px;
    border: 1px solid rgba(255, 255, 255, 0.08);
  }

  .tab {
    appearance: none;
    border: none;
    background: transparent;
    color: #94a3b8;
    font: inherit;
    font-size: 10px;
    font-weight: 600;
    padding: 5px 3px;
    border-radius: 6px;
    cursor: pointer;
    transition: background 120ms ease, color 120ms ease;
    white-space: nowrap;
  }

  .tab:hover {
    color: #e2e8f0;
  }

  .tab[aria-selected="true"] {
    background: rgba(255, 255, 255, 0.14);
    color: #f8fafc;
  }

  .tab-panel {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 9px;
    border-radius: 9px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.08);
  }

  .tab-panel[hidden] {
    display: none;
  }

  .preset-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .preset-btn {
    appearance: none;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.06);
    color: #cbd5e1;
    font: inherit;
    font-size: 10px;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: 6px;
    cursor: pointer;
  }

  .preset-btn:hover {
    border-color: rgba(56, 189, 248, 0.45);
    color: #f8fafc;
    background: rgba(56, 189, 248, 0.14);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .field label {
    font-size: 10px;
    color: #94a3b8;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
  }

  .field-note {
    font-size: 9.5px;
    color: #64748b;
  }

  input[type="text"],
  input[type="url"],
  input[type="password"] {
    width: 100%;
    padding: 6px 8px;
    border-radius: 7px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(2, 6, 23, 0.72);
    color: #f1f5f9;
    font: inherit;
    font-size: 11px;
    outline: none;
  }

  input[type="text"]:focus,
  input[type="url"]:focus,
  input[type="password"]:focus {
    border-color: rgba(56, 189, 248, 0.6);
  }

  input[type="file"] {
    font: inherit;
    font-size: 10.5px;
    color: #cbd5e1;
    width: 100%;
  }

  .progress-wrap {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .progress-wrap[hidden] {
    display: none;
  }

  .progress-track {
    width: 100%;
    height: 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
  }

  .progress-bar {
    height: 100%;
    width: 0%;
    background: linear-gradient(90deg, #38bdf8, #22c55e);
    transition: width 160ms ease;
  }

  .progress-label {
    font-size: 9.5px;
    color: #94a3b8;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }

  .ping-result {
    padding: 6px 8px;
    border-radius: 7px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: rgba(2, 6, 23, 0.55);
    font-size: 10px;
    line-height: 1.45;
    color: #cbd5e1;
    white-space: pre-wrap;
    word-break: break-word;
  }

  .ping-result[hidden] {
    display: none;
  }

  .ping-result.is-ok {
    border-color: rgba(34, 197, 94, 0.38);
    color: #bbf7d0;
  }

  .ping-result.is-error {
    border-color: rgba(248, 113, 113, 0.42);
    color: #fecaca;
  }

  .btn-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .file-count {
    font-size: 10.5px;
    color: #94a3b8;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  }

  .btn {
    appearance: none;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.08);
    color: #f8fafc;
    font: inherit;
    font-size: 11px;
    font-weight: 600;
    padding: 6px 10px;
    border-radius: 7px;
    cursor: pointer;
    transition: background 120ms ease, border-color 120ms ease;
    text-align: center;
    white-space: nowrap;
  }

  .btn:hover {
    background: rgba(255, 255, 255, 0.15);
    border-color: rgba(255, 255, 255, 0.25);
  }

  .btn.primary {
    border-color: rgba(56, 189, 248, 0.45);
    background: rgba(14, 165, 233, 0.24);
    color: #e0f2fe;
  }

  .btn.primary:hover {
    background: rgba(14, 165, 233, 0.36);
  }

  .btn.ghost {
    background: transparent;
    color: #cbd5e1;
    border-color: rgba(255, 255, 255, 0.1);
  }

  .btn.locked {
    border-color: rgba(251, 191, 36, 0.45);
    background: rgba(251, 191, 36, 0.16);
    color: #fde68a;
  }

  .actions-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .actions-grid .span-2 {
    grid-column: span 2;
  }

  .feedback {
    min-height: 16px;
    font-size: 10.5px;
    color: #93c5fd;
    padding: 2px 4px 0;
    word-break: break-word;
  }

  .feedback.is-error {
    color: #fca5a5;
  }

  .feedback.is-ok {
    color: #86efac;
  }

  @media (max-width: 440px) {
    .jit-hud-root {
      right: 12px;
      bottom: 12px;
    }

    .drawer {
      width: calc(100vw - 24px);
      max-height: 80vh;
      padding: 10px;
    }

    .telemetry-grid {
      grid-template-columns: 1fr 1fr;
    }

    .metric.full {
      grid-column: span 2;
    }

    .actions-grid,
    .btn-row {
      grid-template-columns: 1fr;
    }

    .actions-grid .span-2 {
      grid-column: span 1;
    }
  }
`;

function createEl(tag, attrs = {}, text = null) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (v === true) {
      el.setAttribute(k, '');
    } else {
      el.setAttribute(k, String(v));
    }
  }
  if (text !== null) {
    el.textContent = text;
  }
  return el;
}

/**
 * Mounts the collapsed-by-default JIT-genUI HUD inside a Shadow DOM host.
 */
export function mountHud({
  rootEl,
  initialState = {},
  onSwitchProvider,
  onReroll,
  onToggleLock,
  onShareLink,
  onResetDefault,
  onPingLocalServer,
  onVibeSubmit,
  onFreedomChange,
  onSynthesisModeChange,
} = {}) {
  const ownsContainer = !rootEl;
  const host = rootEl ?? document.createElement('div');
  if (ownsContainer) {
    host.setAttribute('data-jit-hud-host', '');
    document.body.appendChild(host);
  }

  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '';

  const style = document.createElement('style');
  style.textContent = HUD_STYLES;
  shadow.appendChild(style);

  const state = {
    open: false,
    modeState: initialState.modeState === 'ai-live' ? 'ai-live' : 'offline-preview',
    mode: initialState.mode ?? 'single-agent',
    synthesisMode: initialState.synthesisMode ?? 'freeform',
    provider: initialState.provider ?? 'offline-preview',
    modelId: initialState.modelId ?? '—',
    activeAgent: initialState.activeAgent ?? '—',
    archetype: initialState.archetype ?? '—',
    variantSeed: initialState.variantSeed ?? 0,
    rollNonce: initialState.rollNonce ?? 0,
    vibePrompt: initialState.vibePrompt ?? '',
    temperature: clampTemp(initialState.temperature, 0.7),
    totalLatencyMs: initialState.totalLatencyMs ?? 0,
    totalTokens: initialState.totalTokens ?? 0,
    tokensPerSec: initialState.tokensPerSec ?? 0,
    elapsedMs: initialState.elapsedMs ?? 0,
    isStreaming: Boolean(initialState.isStreaming),
    downloadProgress: initialState.downloadProgress ?? null,
    downloadText: initialState.downloadText ?? '',
    lastError: initialState.lastError ?? '',
    advisoryWarnings: Array.isArray(initialState.advisoryWarnings) ? initialState.advisoryWarnings : [],
    locked: Boolean(initialState.locked),
    chunks: {
      hero: 'skeleton',
      projects: 'skeleton',
      'deep-dive': 'skeleton',
      footer: 'skeleton',
      ...(initialState.chunks && typeof initialState.chunks === 'object'
        ? initialState.chunks
        : {}),
    },
    activeTab: 'hf',
    selectedFiles: [],
    feedback: initialState.feedback ?? '',
    feedbackTone: 'info',
  };

  const root = createEl('div', { class: 'jit-hud-root' });

  // Collapsed Live Status Pill
  const pill = createEl('button', {
    type: 'button',
    class: 'pill',
    'aria-expanded': 'false',
    'aria-label': 'Toggle JIT-genUI Brain Panel',
  });
  const pillDot = createEl('span', { class: 'dot', 'aria-hidden': 'true' });
  const pillLabel = createEl('span', { class: 'pill-text' }, 'OFFLINE PREVIEW · Plug in a Brain');
  pill.append(pillDot, pillLabel);

  // Expanded drawer panel
  const drawer = createEl('section', {
    class: 'drawer',
    role: 'dialog',
    'aria-label': 'JIT-genUI Brain Panel',
    hidden: true,
  });

  // 1. Header
  const header = createEl('header', { class: 'header' });
  const headerLeft = createEl('div', { class: 'header-left' });
  const title = createEl('h2', { class: 'title' }, 'JIT-genUI');
  const liveBadge = createEl('span', { class: 'badge' }, 'OFFLINE PREVIEW');
  const modeBadge = createEl('span', { class: 'badge info' }, state.mode);
  headerLeft.append(title, liveBadge, modeBadge);

  const closeBtn = createEl(
    'button',
    { type: 'button', class: 'close-btn', 'aria-label': 'Close HUD' },
    '×'
  );
  header.append(headerLeft, closeBtn);

  // Error Banner (never swallowed)
  const errorBanner = createEl('div', { class: 'error-banner', role: 'alert', hidden: true });

  // 2. Quick-Connect Brain Panel (4 frictionless tabs)
  const switcherSection = createEl('div', { class: 'section' });
  const switcherHead = createEl('div', { class: 'section-head' });
  switcherHead.append(createEl('div', { class: 'section-label' }, 'Quick-Connect Brain'));
  const resetBtn = createEl('button', { type: 'button', class: 'preset-btn' }, 'Reset Default');
  switcherHead.append(resetBtn);

  const tabs = createEl('div', { class: 'tabs', role: 'tablist' });
  const tabHf = createEl('button', { type: 'button', class: 'tab', role: 'tab', 'data-tab': 'hf' }, 'WebGPU (HF)');
  const tabLocal = createEl('button', { type: 'button', class: 'tab', role: 'tab', 'data-tab': 'local' }, 'Local LLM');
  const tabByok = createEl('button', { type: 'button', class: 'tab', role: 'tab', 'data-tab': 'byok' }, 'API Key');
  const tabDisk = createEl('button', { type: 'button', class: 'tab', role: 'tab', 'data-tab': 'disk' }, 'Disk Weights');
  tabs.append(tabHf, tabLocal, tabByok, tabDisk);

  // Tab 1: WebGPU (HF)
  const panelHf = createEl('div', { class: 'tab-panel', role: 'tabpanel', 'data-panel': 'hf' });
  const hfRepoField = createEl('div', { class: 'field' });
  hfRepoField.append(createEl('label', { for: 'jit-hf-repo' }, 'Hugging Face Repo ID or URL'));
  const hfRepoInput = createEl('input', {
    id: 'jit-hf-repo',
    type: 'text',
    placeholder: 'owner/model-name or https://huggingface.co/...',
    autocomplete: 'off',
  });
  hfRepoField.append(hfRepoInput);

  const hfRuntimeField = createEl('div', { class: 'field' });
  hfRuntimeField.append(createEl('label', { for: 'jit-hf-runtime' }, 'Optional WASM / Runtime Lib URL'));
  const hfRuntimeInput = createEl('input', {
    id: 'jit-hf-runtime',
    type: 'url',
    placeholder: './path/to/runtime.js or https://...',
    autocomplete: 'off',
  });
  hfRuntimeField.append(hfRuntimeInput);

  const hfProgressWrap = createEl('div', { class: 'progress-wrap', hidden: true });
  const hfProgressTrack = createEl('div', { class: 'progress-track' });
  const hfProgressBar = createEl('div', { class: 'progress-bar' });
  const hfProgressLabel = createEl('div', { class: 'progress-label' }, '0%');
  hfProgressTrack.append(hfProgressBar);
  hfProgressWrap.append(hfProgressTrack, hfProgressLabel);

  const hfBtnRow = createEl('div', { class: 'btn-row' });
  const hfLoadBtn = createEl('button', { type: 'button', class: 'btn primary' }, 'Load HF Model');
  const hfLoadDefaultBtn = createEl('button', { type: 'button', class: 'btn' }, 'Load Default');
  hfBtnRow.append(hfLoadBtn, hfLoadDefaultBtn);
  panelHf.append(hfRepoField, hfRuntimeField, hfProgressWrap, hfBtnRow);

  // Tab 2: Local LLM (Ollama / LM Studio)
  const panelLocal = createEl('div', { class: 'tab-panel', role: 'tabpanel', 'data-panel': 'local', hidden: true });
  const localPresetRow = createEl('div', { class: 'preset-row' });
  for (const preset of LOCAL_PRESETS) {
    const pBtn = createEl('button', { type: 'button', class: 'preset-btn' }, preset.label);
    pBtn.addEventListener('click', () => {
      localEndpointInput.value = preset.endpoint;
      writeSession(SESSION_LOCAL_ENDPOINT_STORAGE, preset.endpoint);
      setFeedback(`Preset set to ${preset.label}. Click Ping Server.`, 'info');
    });
    localPresetRow.append(pBtn);
  }

  const localEndpointField = createEl('div', { class: 'field' });
  localEndpointField.append(createEl('label', { for: 'jit-local-endpoint' }, 'Local Server Endpoint'));
  const localEndpointInput = createEl('input', {
    id: 'jit-local-endpoint',
    type: 'url',
    placeholder: 'http://localhost:11434/v1/chat/completions',
    value: readSession(SESSION_LOCAL_ENDPOINT_STORAGE) || LOCAL_PRESETS[0].endpoint,
    autocomplete: 'off',
  });
  localEndpointField.append(localEndpointInput);

  const localModelField = createEl('div', { class: 'field' });
  localModelField.append(createEl('label', { for: 'jit-local-model' }, 'Model Name'));
  const localModelInput = createEl('input', {
    id: 'jit-local-model',
    type: 'text',
    placeholder: 'e.g. llama3.2, qwen2.5-coder:7b',
    value: readSession(SESSION_LOCAL_MODEL_STORAGE),
    autocomplete: 'off',
  });
  localModelField.append(localModelInput);

  const localPingResult = createEl('div', { class: 'ping-result', hidden: true });
  const localBtnRow = createEl('div', { class: 'btn-row' });
  const localPingBtn = createEl('button', { type: 'button', class: 'btn' }, 'Ping Server');
  const localConnectBtn = createEl('button', { type: 'button', class: 'btn primary' }, 'Connect Local');
  localBtnRow.append(localPingBtn, localConnectBtn);
  panelLocal.append(localPresetRow, localEndpointField, localModelField, localBtnRow, localPingResult);

  // Tab 3: API Key (BYOK)
  const panelByok = createEl('div', { class: 'tab-panel', role: 'tabpanel', 'data-panel': 'byok', hidden: true });
  const byokPresetRow = createEl('div', { class: 'preset-row' });
  for (const preset of BYOK_PRESETS) {
    const pBtn = createEl('button', { type: 'button', class: 'preset-btn' }, preset.label);
    pBtn.addEventListener('click', () => {
      byokEndpointInput.value = preset.endpoint;
      writeSession(SESSION_ENDPOINT_STORAGE, preset.endpoint);
      if (!preset.endpoint) {
        byokEndpointInput.focus();
      } else {
        setFeedback(`Base URL filled for ${preset.label}.`, 'info');
      }
    });
    byokPresetRow.append(pBtn);
  }

  const byokEndpointField = createEl('div', { class: 'field' });
  byokEndpointField.append(createEl('label', { for: 'jit-byok-endpoint' }, 'Endpoint URL'));
  const byokEndpointInput = createEl('input', {
    id: 'jit-byok-endpoint',
    type: 'url',
    placeholder: 'https://openrouter.ai/api/v1/chat/completions',
    value: readSession(SESSION_ENDPOINT_STORAGE),
    autocomplete: 'off',
  });
  byokEndpointField.append(byokEndpointInput);

  const byokModelField = createEl('div', { class: 'field' });
  byokModelField.append(createEl('label', { for: 'jit-byok-model' }, 'Model Name'));
  const byokModelInput = createEl('input', {
    id: 'jit-byok-model',
    type: 'text',
    placeholder: 'Enter model identifier',
    value: readSession(SESSION_MODEL_STORAGE),
    autocomplete: 'off',
  });
  byokModelField.append(byokModelInput);

  const byokKeyField = createEl('div', { class: 'field' });
  const byokKeyLabel = createEl('label', { for: 'jit-byok-key' }, 'API Key');
  byokKeyLabel.append(createEl('span', { class: 'field-note' }, 'sessionStorage only'));
  const byokKeyInput = createEl('input', {
    id: 'jit-byok-key',
    type: 'password',
    placeholder: 'Paste API key',
    value: readSession(SESSION_KEY_STORAGE),
    autocomplete: 'off',
  });
  byokKeyField.append(byokKeyLabel, byokKeyInput);

  const byokConnectBtn = createEl('button', { type: 'button', class: 'btn primary' }, 'Connect API');
  panelByok.append(byokPresetRow, byokEndpointField, byokModelField, byokKeyField, byokConnectBtn);

  // Tab 4: Disk Weights
  const panelDisk = createEl('div', { class: 'tab-panel', role: 'tabpanel', 'data-panel': 'disk', hidden: true });
  const diskField = createEl('div', { class: 'field' });
  diskField.append(createEl('label', { for: 'jit-local-dir' }, 'Local Weights Folder'));
  const diskInput = createEl('input', {
    id: 'jit-local-dir',
    type: 'file',
    webkitdirectory: true,
    directory: true,
    multiple: true,
  });
  const fileCountEl = createEl('div', { class: 'file-count' }, '0 files selected');
  diskField.append(diskInput, fileCountEl);
  const diskMountBtn = createEl('button', { type: 'button', class: 'btn primary' }, 'Mount Folder');
  panelDisk.append(diskField, diskMountBtn);

  switcherSection.append(switcherHead, tabs, panelHf, panelLocal, panelByok, panelDisk);

  // 3. Synthesis Mode Selector
  const modeSection = createEl('div', { class: 'section' });
  modeSection.append(createEl('div', { class: 'section-label' }, 'Synthesis Mode'));
  const synthSeg = createEl('div', { class: 'segmented', role: 'group', 'aria-label': 'Synthesis mode' });
  const synthButtons = new Map();
  for (const m of SYNTHESIS_MODES) {
    const btn = createEl('button', { type: 'button', class: 'seg-btn', 'data-synth-mode': m.id, 'aria-pressed': 'false' }, m.label);
    btn.addEventListener('click', async () => {
      state.synthesisMode = m.id;
      render();
      try {
        await onSynthesisModeChange?.(m.id);
        setFeedback(`Synthesis mode: ${m.label}`, 'ok');
      } catch (err) {
        setFeedback(err?.message ?? 'Failed to switch synthesis mode.', 'error');
      }
    });
    synthButtons.set(m.id, btn);
    synthSeg.append(btn);
  }
  modeSection.append(synthSeg);

  // 4. Visitor Vibe Prompt Bar & Freedom Slider
  const vibeSection = createEl('div', { class: 'section' });
  vibeSection.append(createEl('div', { class: 'section-label' }, 'Visitor Vibe & Freedom'));

  const vibeForm = createEl('form', { class: 'vibe-row' });
  const vibeInput = createEl('input', {
    type: 'text',
    id: 'jit-vibe-input',
    placeholder: 'Describe a vibe (e.g. 90s CRT Terminal)...',
    value: state.vibePrompt,
    autocomplete: 'off',
  });
  const vibeGoBtn = createEl('button', { type: 'submit', class: 'btn primary' }, 'Morph');
  vibeForm.append(vibeInput, vibeGoBtn);

  const vibeChipsWrap = createEl('div', { class: 'vibe-chips' });
  const vibeChipEls = new Map();
  for (const chipLabel of VIBE_CHIPS) {
    const chipBtn = createEl('button', { type: 'button', class: 'vibe-chip' }, chipLabel);
    chipBtn.addEventListener('click', async () => {
      vibeInput.value = chipLabel;
      state.vibePrompt = chipLabel;
      render();
      try {
        await onVibeSubmit?.(chipLabel);
        setFeedback(`Morphed for "${chipLabel}"`, 'ok');
      } catch (err) {
        setFeedback(err?.message ?? 'Failed to apply vibe.', 'error');
      }
    });
    vibeChipEls.set(chipLabel, chipBtn);
    vibeChipsWrap.append(chipBtn);
  }

  const sliderRow = createEl('div', { class: 'slider-row' });
  const sliderHead = createEl('div', { class: 'slider-head' });
  sliderHead.append(createEl('span', {}, 'Guided 0.25'));
  const sliderValEl = createEl('span', { class: 'slider-val' }, state.temperature.toFixed(2));
  sliderHead.append(sliderValEl, createEl('span', {}, 'Wild 0.95'));
  const freedomSlider = createEl('input', {
    type: 'range',
    id: 'jit-freedom-slider',
    min: '0.25',
    max: '0.95',
    step: '0.05',
    value: state.temperature.toFixed(2),
    'aria-label': 'AI Freedom (Temperature)',
  });
  sliderRow.append(sliderHead, freedomSlider);

  vibeSection.append(vibeForm, vibeChipsWrap, sliderRow);

  // 5. Live Streaming Telemetry
  const telemetrySection = createEl('div', { class: 'section' });
  telemetrySection.append(createEl('div', { class: 'section-label' }, 'Live Streaming Telemetry'));

  const telemetryGrid = createEl('div', { class: 'telemetry-grid' });
  const providerVal = createEl('div', { class: 'metric-v' });
  const modelVal = createEl('div', { class: 'metric-v' });
  const tokSecVal = createEl('div', { class: 'metric-v' });
  const elapsedVal = createEl('div', { class: 'metric-v' });
  const tokensVal = createEl('div', { class: 'metric-v' });
  const seedVal = createEl('div', { class: 'metric-v' });
  const archetypeBadge = createEl('span', { class: 'badge archetype' }, '—');
  const agentVal = createEl('div', { class: 'metric-v' });

  const makeMetric = (label, valueEl, spanClass = '') => {
    const box = createEl('div', { class: spanClass ? `metric ${spanClass}` : 'metric' });
    box.append(createEl('div', { class: 'metric-k' }, label), valueEl);
    return box;
  };

  const archetypeWrap = createEl('div', { class: 'metric-v' });
  archetypeWrap.append(archetypeBadge);

  telemetryGrid.append(
    makeMetric('Provider', providerVal),
    makeMetric('tok/s', tokSecVal),
    makeMetric('Elapsed', elapsedVal),
    makeMetric('Model', modelVal, 'span-2'),
    makeMetric('Tokens', tokensVal),
    makeMetric('Agent', agentVal),
    makeMetric('Archetype', archetypeWrap),
    makeMetric('Seed / Roll', seedVal)
  );

  const chipsWrap = createEl('div', { class: 'chips' });
  const chipEls = new Map();
  for (const slot of DEFAULT_SLOTS) {
    const chip = createEl('div', { class: 'chip', 'data-slot': slot, 'data-status': 'skeleton' });
    const nameEl = createEl('span', { class: 'chip-name' }, slot);
    const statusEl = createEl('span', { class: 'chip-state' }, 'skeleton');
    chip.append(nameEl, statusEl);
    chipsWrap.append(chip);
    chipEls.set(slot, { chip, statusEl });
  }

  const advisoryBox = createEl('div', { class: 'advisory-box', hidden: true });

  telemetrySection.append(telemetryGrid, chipsWrap, advisoryBox);

  // 6. Layout Actions
  const actionsSection = createEl('div', { class: 'section' });
  actionsSection.append(createEl('div', { class: 'section-label' }, 'Layout Actions'));
  const actionsGrid = createEl('div', { class: 'actions-grid' });
  const rerollBtn = createEl('button', { type: 'button', class: 'btn' }, 'Re-roll');
  const lockBtn = createEl('button', { type: 'button', class: 'btn' }, 'Lock Version');
  const shareBtn = createEl('button', { type: 'button', class: 'btn span-2' }, 'Share Seed Link');
  actionsGrid.append(rerollBtn, lockBtn, shareBtn);
  actionsSection.append(actionsGrid);

  // Inline feedback line
  const feedbackEl = createEl('div', { class: 'feedback', role: 'status', 'aria-live': 'polite' });

  drawer.append(
    header,
    errorBanner,
    switcherSection,
    modeSection,
    vibeSection,
    telemetrySection,
    actionsSection,
    feedbackEl
  );
  root.append(drawer, pill);
  shadow.appendChild(root);

  function setFeedback(message, tone = 'info') {
    state.feedback = message ?? '';
    state.feedbackTone = tone;
    feedbackEl.textContent = state.feedback;
    feedbackEl.classList.toggle('is-error', tone === 'error');
    feedbackEl.classList.toggle('is-ok', tone === 'ok');
  }

  function renderTabs() {
    const map = [
      ['hf', tabHf, panelHf],
      ['local', tabLocal, panelLocal],
      ['byok', tabByok, panelByok],
      ['disk', tabDisk, panelDisk],
    ];
    for (const [id, tabBtn, panelEl] of map) {
      const selected = state.activeTab === id;
      tabBtn.setAttribute('aria-selected', selected ? 'true' : 'false');
      panelEl.hidden = !selected;
    }
  }

  function render() {
    drawer.hidden = !state.open;
    pill.setAttribute('aria-expanded', state.open ? 'true' : 'false');

    const isLive = state.modeState === 'ai-live';
    const shortModel = shortenModelLabel(state.modelId);
    const hasError = Boolean(state.lastError);

    // Live Status Pill
    pillDot.classList.toggle('is-live', isLive && !state.isStreaming && !hasError);
    pillDot.classList.toggle('is-running', state.isStreaming);
    pillDot.classList.toggle('is-error', !state.isStreaming && hasError && !isLive);
    pillLabel.textContent = isLive
      ? `LIVE AI · ${shortModel}`
      : 'OFFLINE PREVIEW · Plug in a Brain';

    liveBadge.textContent = isLive ? 'LIVE AI' : 'OFFLINE PREVIEW';
    liveBadge.classList.toggle('live', isLive);

    const mode = state.mode === 'multi-agent' ? 'multi-agent' : 'single-agent';
    modeBadge.textContent = mode;
    modeBadge.classList.toggle('multi', mode === 'multi-agent');

    // Error banner (never swallowed)
    if (state.lastError) {
      errorBanner.hidden = false;
      errorBanner.textContent = `Provider error: ${state.lastError}`;
    } else {
      errorBanner.hidden = true;
      errorBanner.textContent = '';
    }

    // Download progress bar
    if (typeof state.downloadProgress === 'number' && Number.isFinite(state.downloadProgress)) {
      const pct = Math.max(0, Math.min(100, Math.round(state.downloadProgress)));
      hfProgressWrap.hidden = false;
      hfProgressBar.style.width = `${pct}%`;
      hfProgressLabel.textContent = state.downloadText ? `${pct}% — ${state.downloadText}` : `${pct}%`;
    } else if (state.downloadText) {
      hfProgressWrap.hidden = false;
      hfProgressLabel.textContent = state.downloadText;
    } else {
      hfProgressWrap.hidden = true;
    }

    // Synthesis mode selector
    for (const [id, btn] of synthButtons.entries()) {
      btn.setAttribute('aria-pressed', state.synthesisMode === id ? 'true' : 'false');
    }

    // Vibe chips active state
    const vibeLower = String(state.vibePrompt ?? '').trim().toLowerCase();
    for (const [label, btn] of vibeChipEls.entries()) {
      btn.classList.toggle('is-active', vibeLower === label.toLowerCase());
    }

    // Freedom slider
    const temp = clampTemp(state.temperature, 0.7);
    if (document.activeElement !== freedomSlider && shadow.activeElement !== freedomSlider) {
      freedomSlider.value = temp.toFixed(2);
    }
    sliderValEl.textContent = temp.toFixed(2);

    // Telemetry metrics
    providerVal.textContent = state.provider || '—';
    modelVal.textContent = state.modelId || '—';
    tokSecVal.textContent = `${formatRate(state.tokensPerSec)}`;
    const elapsed = state.elapsedMs || state.totalLatencyMs || 0;
    elapsedVal.textContent = `${formatNumber(elapsed)} ms`;
    tokensVal.textContent = formatNumber(state.totalTokens);
    agentVal.textContent = state.activeAgent || '—';
    archetypeBadge.textContent = state.archetype || '—';
    seedVal.textContent = `${state.variantSeed ?? 0} / #${state.rollNonce ?? 0}`;

    for (const slot of DEFAULT_SLOTS) {
      const status = normalizeChunkStatus(state.chunks?.[slot]);
      const entry = chipEls.get(slot);
      if (entry) {
        entry.chip.setAttribute('data-status', status);
        entry.statusEl.textContent = status;
      }
    }

    // Advisory notices
    const warnings = Array.isArray(state.advisoryWarnings)
      ? state.advisoryWarnings.filter(Boolean)
      : [];
    if (warnings.length > 0) {
      advisoryBox.hidden = false;
      advisoryBox.innerHTML = '';
      advisoryBox.append(createEl('strong', {}, `Advisory notices (${warnings.length}):`));
      const list = createEl('ul');
      for (const w of warnings.slice(0, 8)) {
        list.append(createEl('li', {}, String(w)));
      }
      advisoryBox.append(list);
    } else {
      advisoryBox.hidden = true;
      advisoryBox.innerHTML = '';
    }

    lockBtn.textContent = state.locked ? 'Unlock Version' : 'Lock Version';
    lockBtn.classList.toggle('locked', state.locked);

    feedbackEl.textContent = state.feedback;
    feedbackEl.classList.toggle('is-error', state.feedbackTone === 'error');
    feedbackEl.classList.toggle('is-ok', state.feedbackTone === 'ok');

    renderTabs();
  }

  function open() {
    state.open = true;
    render();
  }

  function close() {
    state.open = false;
    render();
  }

  function toggle() {
    state.open = !state.open;
    render();
  }

  function update(partialState = {}) {
    if (!partialState || typeof partialState !== 'object') return;
    if (partialState.chunks && typeof partialState.chunks === 'object') {
      state.chunks = { ...state.chunks, ...partialState.chunks };
    }
    const { chunks: _ignoredChunks, ...rest } = partialState;
    for (const [k, v] of Object.entries(rest)) {
      if (v !== undefined) {
        state[k] = v;
      }
    }
    render();
  }

  // Event handlers
  const onKeyDown = (event) => {
    if (event.key === 'Escape' && state.open) {
      close();
      pill.focus();
    }
  };

  pill.addEventListener('click', toggle);
  closeBtn.addEventListener('click', close);
  document.addEventListener('keydown', onKeyDown);

  for (const [id, tabBtn] of [
    ['hf', tabHf],
    ['local', tabLocal],
    ['byok', tabByok],
    ['disk', tabDisk],
  ]) {
    tabBtn.addEventListener('click', () => {
      state.activeTab = id;
      renderTabs();
    });
  }

  // Tab 1: WebGPU (HF)
  hfLoadBtn.addEventListener('click', async () => {
    const repo = hfRepoInput.value.trim();
    const runtimeUrl = hfRuntimeInput.value.trim();
    if (!repo) {
      setFeedback('Enter a Hugging Face repo ID or URL.', 'error');
      return;
    }
    setFeedback(`Loading WebGPU/HF model: ${repo}...`, 'info');
    try {
      await onSwitchProvider?.({
        type: 'huggingface',
        mode: 'huggingface',
        hfRef: repo,
        repo,
        modelId: repo,
        runtimeUrl: runtimeUrl || null,
        wasmLibUrl: runtimeUrl || null,
      });
      setFeedback(`Switched to Hugging Face: ${repo}`, 'ok');
    } catch (err) {
      state.lastError = err?.message ?? 'Failed to load HF model.';
      render();
      setFeedback(state.lastError, 'error');
    }
  });

  hfLoadDefaultBtn.addEventListener('click', async () => {
    setFeedback('Loading default AI from /dev/AIs/default.json...', 'info');
    try {
      await onSwitchProvider?.({
        type: 'default-ai',
        mode: 'default-ai',
        useDefaultConfig: true,
        configUrl: './dev/AIs/default.json',
      });
      setFeedback('Requested default WebGPU model.', 'ok');
    } catch (err) {
      state.lastError = err?.message ?? 'Failed to load /dev/AIs/default.json.';
      render();
      setFeedback(state.lastError, 'error');
    }
  });

  // Tab 2: Local LLM
  localPingBtn.addEventListener('click', async () => {
    const endpoint = localEndpointInput.value.trim();
    if (!endpoint) {
      setFeedback('Enter a local server endpoint URL.', 'error');
      return;
    }
    writeSession(SESSION_LOCAL_ENDPOINT_STORAGE, endpoint);
    localPingResult.hidden = false;
    localPingResult.className = 'ping-result';
    localPingResult.textContent = `Pinging ${endpoint}...`;
    try {
      const res = await onPingLocalServer?.(endpoint);
      if (res?.ok) {
        const models = Array.isArray(res.models) ? res.models : [];
        localPingResult.classList.add('is-ok');
        localPingResult.textContent = models.length > 0
          ? `Connected! Discovered models:\n${models.join('\n')}`
          : 'Connected! Server responded OK (no models listed).';
        if (!localModelInput.value.trim() && models[0]) {
          localModelInput.value = models[0];
          writeSession(SESSION_LOCAL_MODEL_STORAGE, models[0]);
        }
        setFeedback(`Local server online (${models.length} model${models.length === 1 ? '' : 's'})`, 'ok');
      } else {
        const corsHint =
          res?.corsFix ||
          'Start Ollama with: OLLAMA_ORIGINS=* ollama serve\nAlso allow browser Private Network Access (PNA) / localhost / mixed-content permission for this site (Safari is stricter than Chrome).';
        localPingResult.classList.add('is-error');
        localPingResult.textContent = `${res?.error || 'Could not reach local server.'}\n\n${corsHint}`;
        setFeedback('Local server ping failed — see CORS / PNA hint.', 'error');
      }
    } catch (err) {
      const corsHint =
        'Start Ollama with: OLLAMA_ORIGINS=* ollama serve\nAlso allow browser Private Network Access (PNA) / localhost / mixed-content permission for this site (Safari is stricter than Chrome).';
      localPingResult.classList.add('is-error');
      localPingResult.textContent = `${err?.message || 'Ping error.'}\n\n${corsHint}`;
      setFeedback(err?.message ?? 'Ping failed.', 'error');
    }
  });

  localConnectBtn.addEventListener('click', async () => {
    const endpoint = localEndpointInput.value.trim();
    const model = localModelInput.value.trim();
    if (!endpoint) {
      setFeedback('Enter a local server endpoint URL.', 'error');
      return;
    }
    writeSession(SESSION_LOCAL_ENDPOINT_STORAGE, endpoint);
    writeSession(SESSION_LOCAL_MODEL_STORAGE, model);
    setFeedback(`Connecting to local server (${model || 'default'})...`, 'info');
    try {
      await onSwitchProvider?.({
        type: 'local-server',
        mode: 'local-server',
        endpoint,
        localServerUrl: endpoint,
        model,
        modelId: model || 'local-server',
      });
      setFeedback(`Connected to local server: ${model || endpoint}`, 'ok');
    } catch (err) {
      state.lastError = err?.message ?? 'Failed to connect local server.';
      render();
      setFeedback(state.lastError, 'error');
    }
  });

  // Tab 3: BYOK API Key
  byokConnectBtn.addEventListener('click', async () => {
    const endpoint = byokEndpointInput.value.trim();
    const model = byokModelInput.value.trim();
    const apiKey = byokKeyInput.value.trim();
    if (!endpoint) {
      setFeedback('Enter an API endpoint URL.', 'error');
      return;
    }
    writeSession(SESSION_ENDPOINT_STORAGE, endpoint);
    writeSession(SESSION_MODEL_STORAGE, model);
    writeSession(SESSION_KEY_STORAGE, apiKey);

    setFeedback('Connecting to BYOK endpoint...', 'info');
    try {
      await onSwitchProvider?.({
        type: 'byok',
        mode: 'byok',
        endpoint,
        byokEndpoint: endpoint,
        model,
        modelId: model,
        apiKey,
      });
      setFeedback(`Switched to BYOK (${model || endpoint})`, 'ok');
    } catch (err) {
      state.lastError = err?.message ?? 'Failed to connect API.';
      render();
      setFeedback(state.lastError, 'error');
    }
  });

  // Tab 4: Disk Weights
  diskInput.addEventListener('change', () => {
    const files = Array.from(diskInput.files ?? []);
    state.selectedFiles = files;
    fileCountEl.textContent = `${files.length} file${files.length === 1 ? '' : 's'} selected`;
  });

  diskMountBtn.addEventListener('click', async () => {
    const files = state.selectedFiles;
    if (!files || files.length === 0) {
      setFeedback('Select a local weights folder first.', 'error');
      return;
    }
    setFeedback(`Mounting ${files.length} local files...`, 'info');
    try {
      await onSwitchProvider?.({
        type: 'local',
        mode: 'local-weights',
        files,
      });
      setFeedback(`Loaded ${files.length} local file${files.length === 1 ? '' : 's'}`, 'ok');
    } catch (err) {
      state.lastError = err?.message ?? 'Failed to mount local folder.';
      render();
      setFeedback(state.lastError, 'error');
    }
  });

  // Vibe Prompt Bar
  vibeForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const prompt = vibeInput.value.trim();
    state.vibePrompt = prompt;
    render();
    try {
      await onVibeSubmit?.(prompt);
      setFeedback(prompt ? `Morphed for "${prompt}"` : 'Cleared vibe prompt', 'ok');
    } catch (err) {
      setFeedback(err?.message ?? 'Failed to submit vibe.', 'error');
    }
  });

  // Freedom Slider (immediate live re-synthesis)
  freedomSlider.addEventListener('input', () => {
    const temp = clampTemp(freedomSlider.value, 0.7);
    state.temperature = temp;
    sliderValEl.textContent = temp.toFixed(2);
  });
  freedomSlider.addEventListener('change', async () => {
    const temp = clampTemp(freedomSlider.value, 0.7);
    state.temperature = temp;
    sliderValEl.textContent = temp.toFixed(2);
    try {
      await onFreedomChange?.(temp);
      setFeedback(`Freedom set to ${temp.toFixed(2)}`, 'ok');
    } catch (err) {
      setFeedback(err?.message ?? 'Failed to update freedom.', 'error');
    }
  });

  resetBtn.addEventListener('click', async () => {
    try {
      state.lastError = '';
      state.downloadProgress = null;
      state.downloadText = '';
      await onResetDefault?.();
      setFeedback('Reset to default offline preview', 'ok');
    } catch (err) {
      setFeedback(err?.message ?? 'Failed to reset provider.', 'error');
    }
  });

  rerollBtn.addEventListener('click', async () => {
    try {
      await onReroll?.();
      setFeedback('Re-rolled fresh render', 'ok');
    } catch (err) {
      setFeedback(err?.message ?? 'Failed to re-roll layout.', 'error');
    }
  });

  lockBtn.addEventListener('click', async () => {
    const nextLocked = !state.locked;
    try {
      await onToggleLock?.(nextLocked);
      state.locked = nextLocked;
      render();
      setFeedback(nextLocked ? 'Version locked' : 'Version unlocked', 'ok');
    } catch (err) {
      setFeedback(err?.message ?? 'Failed to toggle lock.', 'error');
    }
  });

  shareBtn.addEventListener('click', async () => {
    try {
      const result = await onShareLink?.();
      if (result === false) {
        setFeedback('Could not copy link', 'error');
        return;
      }
      const prevLabel = shareBtn.textContent;
      shareBtn.textContent = 'Copied!';
      setFeedback('Link copied', 'ok');
      setTimeout(() => {
        if (shareBtn.isConnected) {
          shareBtn.textContent = prevLabel;
        }
      }, 1600);
    } catch (err) {
      setFeedback(err?.message ?? 'Failed to share link.', 'error');
    }
  });

  function destroy() {
    document.removeEventListener('keydown', onKeyDown);
    if (ownsContainer && host.parentNode) {
      host.parentNode.removeChild(host);
    } else {
      shadow.innerHTML = '';
    }
  }

  render();

  return {
    update,
    open,
    close,
    toggle,
    destroy,
  };
}
