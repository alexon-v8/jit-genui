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

function extractMorphSlots(modelHtml) {
  const slots = [];
  const regex = /data-morph-slot=["']([^"']+)["']/g;
  let match;
  while ((match = regex.exec(modelHtml || '')) !== null) {
    if (!slots.includes(match[1])) {
      slots.push(match[1]);
    }
  }
  return slots;
}

function parseCssVars(cssText) {
  const vars = [];
  const regex = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);/g;
  let match;
  while ((match = regex.exec(cssText || '')) !== null) {
    vars.push({ name: match[1].trim(), value: match[2].trim() });
  }
  return vars;
}

export function renderSlotDesigner(container, state, onChange) {
  if (!container) return;
  const files = state?.files || {};
  const modelHtml = files['model.html'] ?? '';
  const splitterRaw = files['splitter.json'] ?? '{"chunks":[]}';
  const splitter = safeParseJson(splitterRaw, { chunks: [] });
  if (!Array.isArray(splitter.chunks)) splitter.chunks = [];

  const tokensCss = files['tokens.css'] ?? ':root {\n  --accent: #58a6ff;\n}\n';
  const cssVars = parseCssVars(tokensCss);
  const slots = extractMorphSlots(modelHtml);
  const selectedChunkId = state?.selectedChunkId || splitter.chunks[0]?.id || '';
  const activeChunk = splitter.chunks.find((c) => c.id === selectedChunkId) || splitter.chunks[0] || null;

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-card-title">
        <span>model.html — data-morph-slot Anchors</span>
        <span class="badge badge-accent">${slots.length} slot${slots.length === 1 ? '' : 's'} detected</span>
      </div>
      <div class="form-field" style="margin-bottom: 8px;">
        <label>Detected Anchors</label>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${slots.length ? slots.map((s) => `<span class="badge">${escapeHtml(s)}</span>`).join('') : '<span class="badge">None</span>'}
        </div>
      </div>
      <div class="form-field">
        <label for="sd-model-html">model.html Source</label>
        <textarea id="sd-model-html" class="code-input" spellcheck="false">${escapeHtml(modelHtml)}</textarea>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-card-title">
        <span>splitter.json — Chunk Trigger, Budget &amp; Skeleton</span>
        ${activeChunk ? `<span class="badge">${escapeHtml(activeChunk.id)}</span>` : ''}
      </div>
      ${
        activeChunk
          ? `
        <div class="form-grid">
          <div class="form-field">
            <label for="sd-chunk-select">Active Chunk</label>
            <select id="sd-chunk-select">
              ${splitter.chunks
                .map(
                  (c) =>
                    `<option value="${escapeHtml(c.id)}" ${c.id === activeChunk.id ? 'selected' : ''}>${escapeHtml(c.id)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="form-field">
            <label for="sd-chunk-trigger">Trigger</label>
            <select id="sd-chunk-trigger">
              ${['immediate', 'viewport', 'interaction', 'idle']
                .map(
                  (t) =>
                    `<option value="${t}" ${activeChunk.trigger === t ? 'selected' : ''}>${t}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="form-field">
            <label for="sd-chunk-budget">Token Budget (tokenBudgets)</label>
            <input
              id="sd-chunk-budget"
              type="number"
              min="32"
              step="32"
              value="${Number(activeChunk.tokenBudgets ?? activeChunk.tokenBudget ?? 512)}"
            />
          </div>
          <div class="form-field">
            <label for="sd-chunk-minheight">Skeleton minHeight</label>
            <input
              id="sd-chunk-minheight"
              type="text"
              class="code-input"
              value="${escapeHtml(activeChunk.skeleton?.minHeight ?? '120px')}"
            />
          </div>
        </div>
      `
          : `<p style="color:var(--text-secondary);margin:0;">No splitter chunks defined. Click <strong>+ Add Slot/Chunk</strong> in the sidebar to create one.</p>`
      }
    </div>

    <div class="panel-card">
      <div class="panel-card-title">
        <span>tokens.css — Design Variables</span>
        <span class="badge">${cssVars.length} vars</span>
      </div>
      ${
        cssVars.length
          ? `<div class="form-grid" style="margin-bottom:10px;">
              ${cssVars
                .map(
                  (v, idx) => `
                <div class="form-field">
                  <label for="sd-cssvar-${idx}">${escapeHtml(v.name)}</label>
                  <input
                    id="sd-cssvar-${idx}"
                    type="text"
                    class="code-input sd-cssvar-input"
                    data-var-name="${escapeHtml(v.name)}"
                    value="${escapeHtml(v.value)}"
                  />
                </div>`
                )
                .join('')}
            </div>`
          : ''
      }
      <div class="form-field">
        <label for="sd-tokens-css">tokens.css Source</label>
        <textarea id="sd-tokens-css" class="code-input" spellcheck="false">${escapeHtml(tokensCss)}</textarea>
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-card-title">
        <span>Raw Seed Inputs (raw/content.md, raw/data.json, raw/assets.json)</span>
      </div>
      <div class="form-field" style="margin-bottom:10px;">
        <label for="sd-raw-content">raw/content.md</label>
        <textarea id="sd-raw-content" class="code-input" spellcheck="false">${escapeHtml(files['raw/content.md'] ?? '')}</textarea>
      </div>
      <div class="form-field" style="margin-bottom:10px;">
        <label for="sd-raw-data">raw/data.json</label>
        <textarea id="sd-raw-data" class="code-input" spellcheck="false">${escapeHtml(files['raw/data.json'] ?? '{}')}</textarea>
      </div>
      <div class="form-field">
        <label for="sd-raw-assets">raw/assets.json</label>
        <textarea id="sd-raw-assets" class="code-input" spellcheck="false">${escapeHtml(files['raw/assets.json'] ?? '{}')}</textarea>
      </div>
    </div>
  `;

  const emit = () => {
    if (typeof onChange === 'function') onChange(state);
  };

  container.querySelector('#sd-model-html')?.addEventListener('input', (e) => {
    files['model.html'] = e.target.value;
    emit();
  });

  container.querySelector('#sd-chunk-select')?.addEventListener('change', (e) => {
    state.selectedChunkId = e.target.value;
    renderSlotDesigner(container, state, onChange);
  });

  const updateActiveChunk = (updater) => {
    if (!activeChunk) return;
    updater(activeChunk);
    files['splitter.json'] = JSON.stringify(splitter, null, 2);
    emit();
  };

  container.querySelector('#sd-chunk-trigger')?.addEventListener('change', (e) => {
    updateActiveChunk((c) => {
      c.trigger = e.target.value;
    });
  });

  container.querySelector('#sd-chunk-budget')?.addEventListener('input', (e) => {
    const val = Math.max(32, Number(e.target.value) || 512);
    updateActiveChunk((c) => {
      c.tokenBudgets = val;
    });
  });

  container.querySelector('#sd-chunk-minheight')?.addEventListener('input', (e) => {
    updateActiveChunk((c) => {
      if (!c.skeleton || typeof c.skeleton !== 'object') c.skeleton = {};
      c.skeleton.minHeight = e.target.value;
    });
  });

  container.querySelectorAll('.sd-cssvar-input').forEach((input) => {
    input.addEventListener('input', (e) => {
      const varName = e.target.dataset.varName;
      const newVal = e.target.value;
      const current = files['tokens.css'] ?? tokensCss;
      const escaped = varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(${escaped}\\s*:\\s*)([^;]+)(;)`);
      files['tokens.css'] = current.replace(re, `$1${newVal}$3`);
      const cssTextarea = container.querySelector('#sd-tokens-css');
      if (cssTextarea) cssTextarea.value = files['tokens.css'];
      emit();
    });
  });

  container.querySelector('#sd-tokens-css')?.addEventListener('input', (e) => {
    files['tokens.css'] = e.target.value;
    emit();
  });

  container.querySelector('#sd-raw-content')?.addEventListener('input', (e) => {
    files['raw/content.md'] = e.target.value;
    emit();
  });

  container.querySelector('#sd-raw-data')?.addEventListener('input', (e) => {
    files['raw/data.json'] = e.target.value;
    emit();
  });

  container.querySelector('#sd-raw-assets')?.addEventListener('input', (e) => {
    files['raw/assets.json'] = e.target.value;
    emit();
  });
}
