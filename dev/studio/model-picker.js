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

function normalizeHfRepo(input) {
  const trimmed = String(input || '').trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/huggingface\.co\/([^/\s]+\/[^/\s?#]+)/i);
  if (urlMatch) return urlMatch[1];
  return trimmed.replace(/^\/+|\/+$/g, '');
}

function estimateVramGb(repoId, localFiles) {
  if (Array.isArray(localFiles) && localFiles.length > 0) {
    const totalBytes = localFiles.reduce((acc, f) => acc + (Number(f.size) || 0), 0);
    if (totalBytes > 0) {
      return (totalBytes / (1024 ** 3)) * 1.15;
    }
  }
  const lower = String(repoId || '').toLowerCase();
  const sizeMatch = lower.match(/(\d+(?:\.\d+)?)\s*b\b/);
  const paramsB = sizeMatch ? parseFloat(sizeMatch[1]) : 1.5;
  const isQ4 = /q4|4bit|int4|awq|gptq/.test(lower);
  const isQ8 = /q8|8bit|int8/.test(lower);
  const bytesPerParam = isQ4 ? 0.55 : isQ8 ? 1.05 : 2.0;
  return Math.max(0.4, paramsB * bytesPerParam + 0.35);
}

const SESSION_KEY = 'jit_genui_byok_config';

function loadSessionByok() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : { provider: 'webgpu', apiKey: '', proxyUrl: '', fallbackOrder: ['local-webgpu', 'byok-api', 'static-fallback'] };
  } catch {
    return { provider: 'webgpu', apiKey: '', proxyUrl: '', fallbackOrder: ['local-webgpu', 'byok-api', 'static-fallback'] };
  }
}

function saveSessionByok(cfg) {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore sessionStorage quota/privacy errors
  }
}

export function renderModelPicker(container, state, onChange) {
  if (!container) return;
  const files = state?.files || {};
  const providerConfig = safeParseJson(files['provider.json'] ?? '{}', {});
  const currentRepo = providerConfig.model || providerConfig.hfRepo || 'Qwen/Qwen2.5-0.5B-Instruct';
  const localWeights = state?.localWeights || [];
  const byok = loadSessionByok();
  const estVram = estimateVramGb(currentRepo, localWeights);

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-card-title">
        <span>Hugging Face Model / Repo ID</span>
        <span class="badge badge-accent" id="mp-vram-badge">Est. VRAM: ${estVram.toFixed(2)} GB</span>
      </div>
      <div class="form-field" style="margin-bottom:10px;">
        <label for="mp-hf-input">Paste Hugging Face Repo ID or URL</label>
        <div style="display:flex;gap:8px;">
          <input
            id="mp-hf-input"
            type="text"
            class="code-input"
            style="flex:1;"
            placeholder="e.g. Qwen/Qwen2.5-1.5B-Instruct or https://huggingface.co/..."
            value="${escapeHtml(currentRepo)}"
          />
          <button id="mp-hf-apply" type="button" class="btn btn-primary">Apply</button>
        </div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${[
          'Qwen/Qwen2.5-0.5B-Instruct',
          'HuggingFaceTB/SmolLM2-360M-Instruct',
          'meta-llama/Llama-3.2-1B-Instruct',
          'mistralai/Ministral-3B-Instruct'
        ]
          .map(
            (preset) =>
              `<button type="button" class="btn btn-xs btn-secondary mp-preset-btn" data-repo="${escapeHtml(preset)}">${escapeHtml(preset)}</button>`
          )
          .join('')}
      </div>
    </div>

    <div class="panel-card">
      <div class="panel-card-title">
        <span>Local Weights Folder (Disk Mount)</span>
        <span class="badge">${localWeights.length} file${localWeights.length === 1 ? '' : 's'}</span>
      </div>
      <div class="form-field">
        <label for="mp-local-dir">Select local weights directory (safetensors / gguf / onnx / bin)</label>
        <input id="mp-local-dir" type="file" webkitdirectory directory multiple />
      </div>
      ${
        localWeights.length
          ? `<div style="margin-top:8px;max-height:110px;overflow-y:auto;font-family:var(--font-mono);font-size:11px;color:var(--text-secondary);">
              ${localWeights
                .slice(0, 12)
                .map((f) => `<div>${escapeHtml(f.webkitRelativePath || f.name)} (${(f.size / (1024 * 1024)).toFixed(1)} MB)</div>`)
                .join('')}
              ${localWeights.length > 12 ? `<div>…and ${localWeights.length - 12} more</div>` : ''}
            </div>`
          : `<p style="margin:8px 0 0;color:var(--text-secondary);font-size:12px;">No local weight folder mounted. Files stay in browser memory only.</p>`
      }
    </div>

    <div class="panel-card">
      <div class="panel-card-title">
        <span>BYOK &amp; Proxy Fallback Chain</span>
        <span class="badge">sessionStorage only</span>
      </div>
      <div class="form-grid">
        <div class="form-field">
          <label for="mp-byok-provider">Fallback Provider</label>
          <select id="mp-byok-provider">
            ${['webgpu', 'openai-compatible', 'anthropic-proxy', 'static-fallback']
              .map((p) => `<option value="${p}" ${byok.provider === p ? 'selected' : ''}>${p}</option>`)
              .join('')}
          </select>
        </div>
        <div class="form-field">
          <label for="mp-byok-key">API Key (never exported)</label>
          <input
            id="mp-byok-key"
            type="password"
            class="code-input"
            placeholder="sk-..."
            value="${escapeHtml(byok.apiKey || '')}"
          />
        </div>
        <div class="form-field">
          <label for="mp-byok-proxy">Custom Proxy URL (optional)</label>
          <input
            id="mp-byok-proxy"
            type="text"
            class="code-input"
            placeholder="https://your-proxy.example/v1"
            value="${escapeHtml(byok.proxyUrl || '')}"
          />
        </div>
      </div>
    </div>
  `;

  const emit = () => {
    if (typeof onChange === 'function') onChange(state);
  };

  const applyRepo = (rawVal) => {
    const normalized = normalizeHfRepo(rawVal);
    if (!normalized) return;
    providerConfig.model = normalized;
    providerConfig.hfRepo = normalized;
    files['provider.json'] = JSON.stringify(providerConfig, null, 2);
    emit();
    renderModelPicker(container, state, onChange);
  };

  container.querySelector('#mp-hf-apply')?.addEventListener('click', () => {
    const input = container.querySelector('#mp-hf-input');
    applyRepo(input?.value);
  });

  container.querySelectorAll('.mp-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => applyRepo(btn.dataset.repo));
  });

  container.querySelector('#mp-local-dir')?.addEventListener('change', (e) => {
    const fileList = Array.from(e.target.files || []);
    state.localWeights = fileList;
    emit();
    renderModelPicker(container, state, onChange);
  });

  const updateByok = () => {
    const next = {
      provider: container.querySelector('#mp-byok-provider')?.value || 'webgpu',
      apiKey: container.querySelector('#mp-byok-key')?.value || '',
      proxyUrl: container.querySelector('#mp-byok-proxy')?.value || '',
      fallbackOrder: ['local-webgpu', 'byok-api', 'static-fallback']
    };
    saveSessionByok(next);
    state.byok = next;
    emit();
  };

  container.querySelector('#mp-byok-provider')?.addEventListener('change', updateByok);
  container.querySelector('#mp-byok-key')?.addEventListener('input', updateByok);
  container.querySelector('#mp-byok-proxy')?.addEventListener('input', updateByok);
}
