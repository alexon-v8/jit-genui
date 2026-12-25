function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeParseJson(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

const DEFAULT_VIBE_LAB_STATE = Object.freeze({
  synthesisMode: 'freeform',
  vibePrompt: 'Modern dark obsidian developer landing page',
  systemPrompt:
    'Design an expressive, clean, accessible static HTML+CSS page grounded in the provided seed data. No <script>, no inline on* handlers, no external url().',
  temperature: 0.7,
  compareMode: false,
  lastRoll: { tokens: 0, tokPerSec: 0, label: 'Ready', html: '' },
  rollA: { tokens: 0, tokPerSec: 0, label: 'Idle', html: '' },
  rollB: { tokens: 0, tokPerSec: 0, label: 'Idle', html: '' },
  feedback: '',
});

const MOOD_PRESETS = Object.freeze([
  '90s CRT Terminal',
  'Brutalist Print Zine',
  'Interactive Blueprint',
  'Minimal Editorial',
  'Aurora Mint',
]);

function ensureVibeLabState(state) {
  if (!state.vibeLab || typeof state.vibeLab !== 'object') {
    state.vibeLab = {
      ...DEFAULT_VIBE_LAB_STATE,
      lastRoll: { ...DEFAULT_VIBE_LAB_STATE.lastRoll },
      rollA: { ...DEFAULT_VIBE_LAB_STATE.rollA },
      rollB: { ...DEFAULT_VIBE_LAB_STATE.rollB },
    };
  } else {
    state.vibeLab.synthesisMode = state.vibeLab.synthesisMode || DEFAULT_VIBE_LAB_STATE.synthesisMode;
    state.vibeLab.vibePrompt =
      typeof state.vibeLab.vibePrompt === 'string'
        ? state.vibeLab.vibePrompt
        : DEFAULT_VIBE_LAB_STATE.vibePrompt;
    state.vibeLab.systemPrompt =
      typeof state.vibeLab.systemPrompt === 'string'
        ? state.vibeLab.systemPrompt
        : DEFAULT_VIBE_LAB_STATE.systemPrompt;
    state.vibeLab.temperature = Number.isFinite(Number(state.vibeLab.temperature))
      ? Math.max(0.2, Math.min(1.0, Number(state.vibeLab.temperature)))
      : DEFAULT_VIBE_LAB_STATE.temperature;
    state.vibeLab.compareMode = Boolean(state.vibeLab.compareMode);
    state.vibeLab.lastRoll = { ...DEFAULT_VIBE_LAB_STATE.lastRoll, ...(state.vibeLab.lastRoll || {}) };
    state.vibeLab.rollA = { ...DEFAULT_VIBE_LAB_STATE.rollA, ...(state.vibeLab.rollA || {}) };
    state.vibeLab.rollB = { ...DEFAULT_VIBE_LAB_STATE.rollB, ...(state.vibeLab.rollB || {}) };
    state.vibeLab.feedback = typeof state.vibeLab.feedback === 'string' ? state.vibeLab.feedback : '';
  }

  // Keep synthesisMode synced from provider.json when present
  const files = state.files || {};
  if (typeof files['provider.json'] === 'string') {
    const provider = safeParseJson(files['provider.json'], null);
    if (provider && typeof provider.synthesisMode === 'string') {
      const valid = ['freeform', 'hybrid-stream', 'slot-strict'];
      if (valid.includes(provider.synthesisMode)) {
        state.vibeLab.synthesisMode = provider.synthesisMode;
      }
    }
  }

  return state.vibeLab;
}

function syncProviderJson(state, patch) {
  if (!state.files || typeof state.files !== 'object') {
    state.files = {};
  }
  const provider = safeParseJson(state.files['provider.json'] ?? '{}', {});
  Object.assign(provider, patch);
  state.files['provider.json'] = JSON.stringify(provider, null, 2);
}

function formatRollMeta(roll) {
  const tokens = Number(roll?.tokens) || 0;
  const tps = Number(roll?.tokPerSec) || 0;
  const label = roll?.label || 'Idle';
  return {
    tokensText: `${tokens} tok`,
    tpsText: `${tps.toFixed(1)} tok/s`,
    label,
  };
}

export function renderVibeLab(container, state, callbacks = {}) {
  if (!container || !state) return;

  const vl = ensureVibeLabState(state);
  const { onChange, onRoll, onToggleCompare, onPinFallback } = callbacks;

  const lastMeta = formatRollMeta(vl.lastRoll);
  const metaA = formatRollMeta(vl.rollA);
  const metaB = formatRollMeta(vl.rollB);

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-card-title">
        <span>Vibe Lab &amp; Synthesis Controls</span>
        <span class="badge badge-accent">${escapeHtml(vl.synthesisMode)}</span>
      </div>

      <div class="form-grid">
        <div class="form-field">
          <label for="vl-synthesis-mode">Synthesis Mode (synced to provider.json)</label>
          <select id="vl-synthesis-mode">
            <option value="freeform" ${vl.synthesisMode === 'freeform' ? 'selected' : ''}>freeform</option>
            <option value="hybrid-stream" ${vl.synthesisMode === 'hybrid-stream' ? 'selected' : ''}>hybrid-stream</option>
            <option value="slot-strict" ${vl.synthesisMode === 'slot-strict' ? 'selected' : ''}>slot-strict</option>
          </select>
        </div>

        <div class="form-field">
          <label for="vl-temperature" style="display:flex;justify-content:space-between;align-items:center;">
            <span>Freedom / Temperature</span>
            <span class="badge badge-accent" id="vl-temp-value">${vl.temperature.toFixed(2)}</span>
          </label>
          <input
            id="vl-temperature"
            type="range"
            min="0.2"
            max="1.0"
            step="0.05"
            value="${vl.temperature.toFixed(2)}"
            class="vl-slider"
          />
        </div>
      </div>

      <div class="form-field" style="margin-top:10px;">
        <label for="vl-system-prompt">Vibe System Prompt</label>
        <textarea
          id="vl-system-prompt"
          class="code-input"
          rows="3"
          placeholder="System instructions for expressive static HTML+CSS generation..."
        >${escapeHtml(vl.systemPrompt)}</textarea>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-card-title">
        <span>Live Vibe Prompt</span>
        <span class="badge">${escapeHtml(lastMeta.label)} · ${escapeHtml(lastMeta.tokensText)} · ${escapeHtml(lastMeta.tpsText)}</span>
      </div>

      <div class="form-field" style="margin-bottom:10px;">
        <label for="vl-vibe-input">Mood / Design Direction</label>
        <input
          id="vl-vibe-input"
          type="text"
          class="code-input"
          placeholder="Describe a visual mood, typography, palette, or layout..."
          value="${escapeHtml(vl.vibePrompt)}"
        />
      </div>

      <div class="vl-chip-row" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px;">
        ${MOOD_PRESETS.map(
          (mood) =>
            `<button type="button" class="btn btn-xs btn-secondary vl-preset-chip" data-mood="${escapeHtml(mood)}">${escapeHtml(mood)}</button>`
        ).join('')}
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
        <button id="vl-roll-btn" type="button" class="btn btn-primary">Roll Live Preview</button>
        <button
          id="vl-compare-toggle"
          type="button"
          class="btn ${vl.compareMode ? 'btn-primary' : 'btn-secondary'}"
          aria-pressed="${vl.compareMode ? 'true' : 'false'}"
        >${vl.compareMode ? 'Exit Compare Mode' : 'Roll A vs. Roll B'}</button>
        <button id="vl-pin-single" type="button" class="btn btn-secondary">Pin Winner as fallback.html</button>
      </div>

      <p id="vl-feedback" class="vl-feedback" role="status" aria-live="polite" style="margin:10px 0 0;min-height:18px;font-size:12px;color:var(--text-secondary);">${escapeHtml(vl.feedback || '')}</p>
    </div>

    ${
      vl.compareMode
        ? `
      <div class="panel-card">
        <div class="panel-card-title">
          <span>Side-by-Side Comparison</span>
          <span class="badge badge-accent">A vs. B</span>
        </div>
        <div class="form-grid">
          <div class="panel-card vl-roll-card" style="margin:0;">
            <div class="panel-card-title">
              <span>Roll A</span>
              <span class="badge">${escapeHtml(metaA.label)}</span>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;font-family:var(--font-mono);font-size:11px;color:var(--text-secondary);margin-bottom:10px;">
              <span>${escapeHtml(metaA.tokensText)}</span>
              <span>·</span>
              <span>${escapeHtml(metaA.tpsText)}</span>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              <button id="vl-roll-a" type="button" class="btn btn-xs btn-primary">Roll A</button>
              <button id="vl-pin-a" type="button" class="btn btn-xs btn-secondary">Pin A as fallback.html</button>
            </div>
          </div>

          <div class="panel-card vl-roll-card" style="margin:0;">
            <div class="panel-card-title">
              <span>Roll B</span>
              <span class="badge">${escapeHtml(metaB.label)}</span>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;font-family:var(--font-mono);font-size:11px;color:var(--text-secondary);margin-bottom:10px;">
              <span>${escapeHtml(metaB.tokensText)}</span>
              <span>·</span>
              <span>${escapeHtml(metaB.tpsText)}</span>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              <button id="vl-roll-b" type="button" class="btn btn-xs btn-primary">Roll B</button>
              <button id="vl-pin-b" type="button" class="btn btn-xs btn-secondary">Pin B as fallback.html</button>
            </div>
          </div>
        </div>
      </div>
    `
        : ''
    }
  `;

  const emitChange = () => {
    if (typeof onChange === 'function') onChange(state);
  };

  const setFeedback = (msg) => {
    vl.feedback = String(msg || '');
    const el = container.querySelector('#vl-feedback');
    if (el) el.textContent = vl.feedback;
  };

  container.querySelector('#vl-synthesis-mode')?.addEventListener('change', (e) => {
    const mode = e.target.value;
    vl.synthesisMode = mode;
    syncProviderJson(state, { synthesisMode: mode });
    setFeedback(`Synthesis mode set to "${mode}" (synced to provider.json).`);
    emitChange();
  });

  container.querySelector('#vl-temperature')?.addEventListener('input', (e) => {
    const temp = Math.max(0.2, Math.min(1.0, Number(e.target.value) || 0.7));
    vl.temperature = temp;
    const badge = container.querySelector('#vl-temp-value');
    if (badge) badge.textContent = temp.toFixed(2);
    syncProviderJson(state, { temperature: temp });
    emitChange();
  });

  container.querySelector('#vl-system-prompt')?.addEventListener('input', (e) => {
    vl.systemPrompt = e.target.value;
    emitChange();
  });

  container.querySelector('#vl-vibe-input')?.addEventListener('input', (e) => {
    vl.vibePrompt = e.target.value;
    emitChange();
  });

  container.querySelectorAll('.vl-preset-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mood = btn.dataset.mood || '';
      vl.vibePrompt = mood;
      const input = container.querySelector('#vl-vibe-input');
      if (input) input.value = mood;
      setFeedback(`Loaded preset "${mood}". Rolling preview…`);
      emitChange();
      if (typeof onRoll === 'function') onRoll('single');
    });
  });

  container.querySelector('#vl-roll-btn')?.addEventListener('click', () => {
    setFeedback('Rolling live preview…');
    if (typeof onRoll === 'function') onRoll('single');
  });

  container.querySelector('#vl-compare-toggle')?.addEventListener('click', () => {
    const nextMode = !vl.compareMode;
    vl.compareMode = nextMode;
    if (typeof onToggleCompare === 'function') {
      onToggleCompare(nextMode);
    } else {
      renderVibeLab(container, state, callbacks);
    }
  });

  container.querySelector('#vl-pin-single')?.addEventListener('click', () => {
    if (typeof onPinFallback === 'function') {
      onPinFallback('single');
    } else {
      setFeedback('Pin callback not connected.');
    }
  });

  container.querySelector('#vl-roll-a')?.addEventListener('click', () => {
    setFeedback('Rolling variant A…');
    if (typeof onRoll === 'function') onRoll('A');
  });

  container.querySelector('#vl-roll-b')?.addEventListener('click', () => {
    setFeedback('Rolling variant B…');
    if (typeof onRoll === 'function') onRoll('B');
  });

  container.querySelector('#vl-pin-a')?.addEventListener('click', () => {
    if (typeof onPinFallback === 'function') {
      onPinFallback('A');
    } else {
      setFeedback('Pin callback not connected.');
    }
  });

  container.querySelector('#vl-pin-b')?.addEventListener('click', () => {
    if (typeof onPinFallback === 'function') {
      onPinFallback('B');
    } else {
      setFeedback('Pin callback not connected.');
    }
  });
}
