/**
 * JIT-genUI Developer HUD (Zero-dependency ES2022 module)
 *
 * Mounts inside an isolated Shadow DOM host so HUD styles never bleed into
 * the portfolio or cover. Starts collapsed as a floating pill button.
 * Zero hardcoded AI models, zero remote CDNs/fonts, system fonts only.
 */

const DEFAULT_SLOTS = ['hero', 'projects', 'deep-dive', 'footer'];
const SESSION_KEY_STORAGE = 'jit-genui.byok.apiKey';
const SESSION_ENDPOINT_STORAGE = 'jit-genui.byok.endpoint';
const SESSION_MODEL_STORAGE = 'jit-genui.byok.model';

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

function normalizeChunkStatus(status) {
  const allowed = new Set(['skeleton', 'queued', 'running', 'ready', 'error']);
  if (typeof status === 'string' && allowed.has(status.toLowerCase())) {
    return status.toLowerCase();
  }
  return 'skeleton';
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
    background: rgba(15, 23, 42, 0.84);
    color: #f8fafc;
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    border-radius: 999px;
    padding: 8px 13px;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.02em;
    cursor: pointer;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    transition: transform 140ms ease, background 140ms ease, border-color 140ms ease;
  }

  .pill:hover {
    background: rgba(15, 23, 42, 0.94);
    border-color: rgba(148, 163, 184, 0.42);
    transform: translateY(-1px);
  }

  .pill:focus-visible {
    outline: 2px solid #38bdf8;
    outline-offset: 2px;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: #22c55e;
    box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.22);
    flex-shrink: 0;
  }

  .dot.is-running {
    background: #38bdf8;
    box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.28);
  }

  .dot.is-error {
    background: #f87171;
    box-shadow: 0 0 0 3px rgba(248, 113, 113, 0.28);
  }

  .drawer {
    width: min(340px, calc(100vw - 24px));
    max-width: 340px;
    max-height: min(82vh, 640px);
    overflow-y: auto;
    border-radius: 14px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(11, 17, 32, 0.9);
    backdrop-filter: blur(18px);
    -webkit-backdrop-filter: blur(18px);
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.08);
    padding: 12px;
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
    gap: 8px;
    min-width: 0;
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
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.02em;
    border: 1px solid rgba(56, 189, 248, 0.35);
    background: rgba(56, 189, 248, 0.14);
    color: #bae6fd;
    white-space: nowrap;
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

  .section-label {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #94a3b8;
  }

  .telemetry-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .metric {
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 8px;
    padding: 6px 8px;
    min-width: 0;
  }

  .metric.full {
    grid-column: span 2;
  }

  .metric-k {
    font-size: 10px;
    color: #94a3b8;
    margin-bottom: 1px;
  }

  .metric-v {
    font-size: 11px;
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
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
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
    font-size: 11px;
    font-weight: 600;
    padding: 5px 4px;
    border-radius: 6px;
    cursor: pointer;
    transition: background 120ms ease, color 120ms ease;
  }

  .tab:hover {
    color: #e2e8f0;
  }

  .tab[aria-selected="true"] {
    background: rgba(255, 255, 255, 0.13);
    color: #f8fafc;
  }

  .tab-panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-radius: 9px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.08);
  }

  .tab-panel[hidden] {
    display: none;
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
    background: rgba(2, 6, 23, 0.65);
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
    font-size: 11px;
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

  @media (max-width: 420px) {
    .jit-hud-root {
      right: 12px;
      bottom: 12px;
    }

    .drawer {
      width: calc(100vw - 24px);
      max-height: 76vh;
      padding: 10px;
    }

    .actions-grid {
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
    mode: initialState.mode ?? 'single-agent',
    provider: initialState.provider ?? 'default',
    modelId: initialState.modelId ?? '—',
    activeAgent: initialState.activeAgent ?? '—',
    archetype: initialState.archetype ?? '—',
    variantSeed: initialState.variantSeed ?? '—',
    totalLatencyMs: initialState.totalLatencyMs ?? 0,
    totalTokens: initialState.totalTokens ?? 0,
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

  // Collapsed pill toggle button
  const pill = createEl('button', {
    type: 'button',
    class: 'pill',
    'aria-expanded': 'false',
    'aria-label': 'Toggle JIT-genUI HUD',
  });
  const pillDot = createEl('span', { class: 'dot', 'aria-hidden': 'true' });
  const pillLabel = createEl('span', {}, 'JIT HUD');
  pill.append(pillDot, pillLabel);

  // Expanded drawer panel
  const drawer = createEl('section', {
    class: 'drawer',
    role: 'dialog',
    'aria-label': 'JIT-genUI HUD',
    hidden: true,
  });

  // 1. Header
  const header = createEl('header', { class: 'header' });
  const headerLeft = createEl('div', { class: 'header-left' });
  const title = createEl('h2', { class: 'title' }, 'JIT-genUI HUD');
  const modeBadge = createEl('span', { class: 'badge' }, state.mode);
  headerLeft.append(title, modeBadge);

  const closeBtn = createEl(
    'button',
    { type: 'button', class: 'close-btn', 'aria-label': 'Close HUD' },
    '×'
  );
  header.append(headerLeft, closeBtn);

  // 2. Live Telemetry
  const telemetrySection = createEl('div', { class: 'section' });
  telemetrySection.append(createEl('div', { class: 'section-label' }, 'Live Telemetry'));

  const telemetryGrid = createEl('div', { class: 'telemetry-grid' });
  const providerVal = createEl('div', { class: 'metric-v' });
  const modelVal = createEl('div', { class: 'metric-v' });
  const agentVal = createEl('div', { class: 'metric-v' });
  const seedVal = createEl('div', { class: 'metric-v' });
  const archetypeBadge = createEl('span', { class: 'badge archetype' }, '—');
  const latencyVal = createEl('div', { class: 'metric-v' });
  const tokensVal = createEl('div', { class: 'metric-v' });

  const makeMetric = (label, valueEl, full = false) => {
    const box = createEl('div', { class: full ? 'metric full' : 'metric' });
    box.append(createEl('div', { class: 'metric-k' }, label), valueEl);
    return box;
  };

  const archetypeWrap = createEl('div', { class: 'metric-v' });
  archetypeWrap.append(archetypeBadge);

  telemetryGrid.append(
    makeMetric('Provider', providerVal),
    makeMetric('Active Agent', agentVal),
    makeMetric('Model', modelVal, true),
    makeMetric('Archetype', archetypeWrap),
    makeMetric('Variant Seed', seedVal),
    makeMetric('Total Latency', latencyVal),
    makeMetric('Total Tokens', tokensVal)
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

  telemetrySection.append(telemetryGrid, chipsWrap);

  // 3. AI Model Switcher
  const switcherSection = createEl('div', { class: 'section' });
  switcherSection.append(createEl('div', { class: 'section-label' }, 'AI Model Switcher'));

  const tabs = createEl('div', { class: 'tabs', role: 'tablist' });
  const tabHf = createEl('button', { type: 'button', class: 'tab', role: 'tab', 'data-tab': 'hf' }, 'Hugging Face');
  const tabLocal = createEl('button', { type: 'button', class: 'tab', role: 'tab', 'data-tab': 'local' }, 'Local');
  const tabByok = createEl('button', { type: 'button', class: 'tab', role: 'tab', 'data-tab': 'byok' }, 'API / BYOK');
  tabs.append(tabHf, tabLocal, tabByok);

  // HF panel
  const panelHf = createEl('div', { class: 'tab-panel', role: 'tabpanel', 'data-panel': 'hf' });
  const hfRepoField = createEl('div', { class: 'field' });
  hfRepoField.append(createEl('label', { for: 'jit-hf-repo' }, 'HF Repo ID or URL'));
  const hfRepoInput = createEl('input', {
    id: 'jit-hf-repo',
    type: 'text',
    placeholder: 'owner/model-name or https://...',
    autocomplete: 'off',
  });
  hfRepoField.append(hfRepoInput);

  const hfRuntimeField = createEl('div', { class: 'field' });
  hfRuntimeField.append(createEl('label', { for: 'jit-hf-runtime' }, 'WebGPU Runtime Module URL (optional)'));
  const hfRuntimeInput = createEl('input', {
    id: 'jit-hf-runtime',
    type: 'url',
    placeholder: './path/to/runtime.js or https://...',
    autocomplete: 'off',
  });
  hfRuntimeField.append(hfRuntimeInput);

  const hfLoadBtn = createEl('button', { type: 'button', class: 'btn primary' }, 'Load HF Model');
  panelHf.append(hfRepoField, hfRuntimeField, hfLoadBtn);

  // Local Weights panel
  const panelLocal = createEl('div', { class: 'tab-panel', role: 'tabpanel', 'data-panel': 'local', hidden: true });
  const localField = createEl('div', { class: 'field' });
  localField.append(createEl('label', { for: 'jit-local-dir' }, 'Local Weights Folder'));
  const localInput = createEl('input', {
    id: 'jit-local-dir',
    type: 'file',
    webkitdirectory: true,
    directory: true,
    multiple: true,
  });
  const fileCountEl = createEl('div', { class: 'file-count' }, '0 files selected');
  localField.append(localInput, fileCountEl);
  const localMountBtn = createEl('button', { type: 'button', class: 'btn primary' }, 'Mount Folder');
  panelLocal.append(localField, localMountBtn);

  // BYOK panel
  const panelByok = createEl('div', { class: 'tab-panel', role: 'tabpanel', 'data-panel': 'byok', hidden: true });
  const byokEndpointField = createEl('div', { class: 'field' });
  byokEndpointField.append(createEl('label', { for: 'jit-byok-endpoint' }, 'Endpoint URL'));
  const byokEndpointInput = createEl('input', {
    id: 'jit-byok-endpoint',
    type: 'url',
    placeholder: 'https://api.example.com/v1/chat/completions',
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
  byokKeyLabel.append(createEl('span', { class: 'field-note' }, 'stored in sessionStorage only'));
  const byokKeyInput = createEl('input', {
    id: 'jit-byok-key',
    type: 'password',
    placeholder: 'Paste API key',
    value: readSession(SESSION_KEY_STORAGE),
    autocomplete: 'off',
  });
  byokKeyField.append(byokKeyLabel, byokKeyInput);

  const byokConnectBtn = createEl('button', { type: 'button', class: 'btn primary' }, 'Connect API');
  panelByok.append(byokEndpointField, byokModelField, byokKeyField, byokConnectBtn);

  const resetBtn = createEl('button', { type: 'button', class: 'btn ghost' }, 'Reset to Default');
  switcherSection.append(tabs, panelHf, panelLocal, panelByok, resetBtn);

  // 4. Layout Actions
  const actionsSection = createEl('div', { class: 'section' });
  actionsSection.append(createEl('div', { class: 'section-label' }, 'Layout Actions'));

  const actionsGrid = createEl('div', { class: 'actions-grid' });
  const rerollBtn = createEl('button', { type: 'button', class: 'btn' }, 'Re-roll Layout');
  const lockBtn = createEl('button', { type: 'button', class: 'btn' }, 'Lock This Version');
  const shareBtn = createEl('button', { type: 'button', class: 'btn span-2' }, 'Share Seed Link');
  actionsGrid.append(rerollBtn, lockBtn, shareBtn);
  actionsSection.append(actionsGrid);

  // Inline feedback line
  const feedbackEl = createEl('div', { class: 'feedback', role: 'status', 'aria-live': 'polite' });

  drawer.append(header, telemetrySection, switcherSection, actionsSection, feedbackEl);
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

    const mode = state.mode === 'multi-agent' ? 'multi-agent' : 'single-agent';
    modeBadge.textContent = mode;
    modeBadge.classList.toggle('multi', mode === 'multi-agent');

    providerVal.textContent = state.provider || '—';
    modelVal.textContent = state.modelId || '—';
    agentVal.textContent = state.activeAgent || '—';
    archetypeBadge.textContent = state.archetype || '—';
    seedVal.textContent =
      state.variantSeed !== undefined && state.variantSeed !== null && state.variantSeed !== ''
        ? String(state.variantSeed)
        : '—';
    latencyVal.textContent = `${formatNumber(state.totalLatencyMs)} ms`;
    tokensVal.textContent = formatNumber(state.totalTokens);

    let hasRunning = false;
    let hasError = false;
    for (const slot of DEFAULT_SLOTS) {
      const status = normalizeChunkStatus(state.chunks?.[slot]);
      const entry = chipEls.get(slot);
      if (entry) {
        entry.chip.setAttribute('data-status', status);
        entry.statusEl.textContent = status;
      }
      if (status === 'running') hasRunning = true;
      if (status === 'error') hasError = true;
    }

    pillDot.classList.toggle('is-running', hasRunning);
    pillDot.classList.toggle('is-error', !hasRunning && hasError);

    lockBtn.textContent = state.locked ? 'Unlock Version' : 'Lock This Version';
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
    Object.assign(state, rest);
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
  ]) {
    tabBtn.addEventListener('click', () => {
      state.activeTab = id;
      renderTabs();
    });
  }

  hfLoadBtn.addEventListener('click', async () => {
    const repo = hfRepoInput.value.trim();
    const runtimeUrl = hfRuntimeInput.value.trim();
    if (!repo) {
      setFeedback('Enter a Hugging Face repo ID or URL.', 'error');
      return;
    }
    setFeedback(`Loading HF model: ${repo}...`, 'info');
    try {
      await onSwitchProvider?.({
        type: 'huggingface',
        repo,
        modelId: repo,
        runtimeUrl: runtimeUrl || null,
      });
      setFeedback(`Switched to Hugging Face: ${repo}`, 'ok');
    } catch (err) {
      setFeedback(err?.message ?? 'Failed to load HF model.', 'error');
    }
  });

  localInput.addEventListener('change', () => {
    const files = Array.from(localInput.files ?? []);
    state.selectedFiles = files;
    fileCountEl.textContent = `${files.length} file${files.length === 1 ? '' : 's'} selected`;
  });

  localMountBtn.addEventListener('click', async () => {
    const files = state.selectedFiles;
    if (!files || files.length === 0) {
      setFeedback('Select a local weights folder first.', 'error');
      return;
    }
    setFeedback(`Mounting ${files.length} local files...`, 'info');
    try {
      await onSwitchProvider?.({
        type: 'local',
        files,
      });
      setFeedback(`Loaded ${files.length} local file${files.length === 1 ? '' : 's'}`, 'ok');
    } catch (err) {
      setFeedback(err?.message ?? 'Failed to mount local folder.', 'error');
    }
  });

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
        endpoint,
        model,
        modelId: model,
        apiKey,
      });
      setFeedback('Switched to BYOK', 'ok');
    } catch (err) {
      setFeedback(err?.message ?? 'Failed to connect API.', 'error');
    }
  });

  resetBtn.addEventListener('click', async () => {
    try {
      await onResetDefault?.();
      setFeedback('Reset to default provider', 'ok');
    } catch (err) {
      setFeedback(err?.message ?? 'Failed to reset provider.', 'error');
    }
  });

  rerollBtn.addEventListener('click', async () => {
    try {
      await onReroll?.();
      setFeedback('Layout re-rolled', 'ok');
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
