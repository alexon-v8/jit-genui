import { mountSandboxed, sanitizeHtml, sanitizeCss } from '../runtime/sandbox.js';
import { createInferenceEngine, pingLocalServer } from '../runtime/inference.js';
import { buildZip, downloadZip } from './exporter.js';

const CORE_FILES = ['seed.manifest.json', 'meta.json', 'provider.json', 'prompt.md', 'raw/content.md', 'raw/data.json', 'raw/assets.json', 'model.html', 'cover.html', 'splitter.json'];
const RUNTIME_FILES = ['hud.js', 'inference.js', 'morph.js', 'orchestrator.js', 'sandbox.js', 'splitter.js', 'streamer.js'];

const state = { tpl: 'beginner-4-file', active: 'prompt.md', files: {}, mounted: null, aiCfg: { mode: 'no-ai' } };
const $ = (id) => document.getElementById(id);

const fetchText = async (u) => { try { const r = await fetch(u); return r.ok ? await r.text() : null; } catch { return null; } };
const parseJson = (s, fb = {}) => { try { return JSON.parse(s); } catch { return fb; } };

async function loadTemplate(tpl) {
  state.tpl = tpl;
  const files = {};
  const list = tpl === 'beginner-4-file' ? ['seed.manifest.json', 'provider.json', 'model.html', 'raw/content.md'] : CORE_FILES;
  await Promise.all(list.map(async (f) => { const t = await fetchText(`../templates/${tpl}/${f}`); if (t !== null) files[f] = t; }));
  state.files = files;
  state.active = Object.keys(files).includes(state.active) ? state.active : Object.keys(files)[0] || 'model.html';
  renderFiles();
  renderEditor();
  showRawPreview();
}

function renderFiles() {
  const el = $('files');
  el.innerHTML = '';
  for (const f of Object.keys(state.files).sort()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `fbtn${f === state.active ? ' on' : ''}`;
    b.textContent = f;
    b.onclick = () => { state.active = f; renderFiles(); renderEditor(); };
    el.appendChild(b);
  }
}

function renderEditor() {
  $('ed-title').textContent = state.active;
  $('editor').value = state.files[state.active] ?? '';
}

function renderAiFields() {
  const mode = $('ai-mode').value;
  state.aiCfg.mode = mode;
  const box = $('ai-fields');
  if (mode === 'local-server') {
    box.innerHTML = `<input id="af-url" type="url" value="http://localhost:11434/v1/chat/completions" placeholder="Ollama / LM Studio URL"><input id="af-mod" type="text" placeholder="model (e.g. llama3.2)"><button id="af-ping" class="btn" type="button">Ping Server</button>`;
    $('af-ping').onclick = async () => {
      const r = await pingLocalServer($('af-url').value);
      $('tel').textContent = r.ok ? `OK · ${r.models.join(', ') || 'server alive'}` : `${r.error} — ${r.corsFix}`;
    };
  } else if (mode === 'byok') {
    box.innerHTML = `<input id="af-url" type="url" value="https://openrouter.ai/api/v1/chat/completions" placeholder="Endpoint URL"><input id="af-mod" type="text" placeholder="model name"><input id="af-key" type="password" placeholder="API key (sessionStorage)">`;
  } else if (mode === 'huggingface') {
    box.innerHTML = `<input id="af-hf" type="text" placeholder="owner/model"><input id="af-rt" type="url" placeholder="WebGPU runtime module URL">`;
  } else if (mode === 'local-weights') {
    box.innerHTML = `<input id="af-disk" type="file" webkitdirectory directory multiple>`;
  } else {
    box.innerHTML = '';
  }
}

function showRawPreview() {
  const html = state.files['model.html'] || '<main><h1>No model.html</h1></main>';
  state.mounted = mountSandboxed($('frame'), html, { title: $('proj').value || 'JIT-genUI' });
  $('p-badge').textContent = 'raw model.html';
}

async function spinPreview() {
  const mode = $('ai-mode').value;
  if (mode === 'no-ai') { showRawPreview(); $('tel').textContent = 'No AI selected — showing raw model.html honestly.'; return; }
  const eng = createInferenceEngine({ providerConfig: parseJson(state.files['provider.json']) });
  if (mode === 'local-server') eng.setOverride({ mode, endpoint: $('af-url')?.value, modelId: $('af-mod')?.value });
  else if (mode === 'byok') eng.setOverride({ mode, endpoint: $('af-url')?.value, modelId: $('af-mod')?.value, apiKey: $('af-key')?.value });
  else if (mode === 'huggingface') eng.setOverride({ mode, hfRef: $('af-hf')?.value, runtimeUrl: $('af-rt')?.value });
  else if (mode === 'local-weights') eng.setOverride({ mode, weightFiles: $('af-disk')?.files });
  $('tel').textContent = 'Connecting AI…';
  const res = await eng.generate({
    meta: parseJson(state.files['meta.json']),
    contentMd: state.files['raw/content.md'] || '',
    data: parseJson(state.files['raw/data.json'], null),
    assets: parseJson(state.files['raw/assets.json'], null),
    modelHtml: state.files['model.html'] || '',
    systemPrompt: state.files['prompt.md'] || '',
    onToken: (t) => { $('tel').textContent = `LIVE · ${t.tokens} tok · ${t.tokensPerSec} tok/s`; },
  });
  if (res.ok) {
    state.mounted = mountSandboxed($('frame'), res.html, { title: $('proj').value || 'JIT-genUI' });
    $('p-badge').textContent = `LIVE · ${res.modelId || mode}`;
  } else {
    $('tel').textContent = `${res.error}${res.corsFix ? ` — ${res.corsFix}` : ''}`;
  }
}

function runSecurityCheck() {
  const out = [];
  const xss = sanitizeHtml('<style>body{color:#fff}@import url(https://evil.test/x);</style><div>ok<script>alert(1)</script><img src=x onerror=alert(1)></div>');
  out.push([xss.html.includes('color:#fff') && !/<script|onerror|@import/i.test(xss.html), 'XSS & @import stripped while safe &lt;style&gt; kept']);
  const css = sanitizeCss('a{background:url(https://evil.test/p.png);color:red}');
  out.push([!css.includes('evil.test') && css.includes('color:red'), 'External CSS url() stripped']);
  const leakRe = /\b(?:sk-|AIza|ghp_|hf_)[A-Za-z0-9_-]{20,}\b/;
  const leaked = Object.entries(state.files).filter(([, v]) => leakRe.test(v)).map(([k]) => k);
  out.push([leaked.length === 0, leaked.length ? `Secret leak in: ${leaked.join(', ')}` : 'Zero secret leaks in seed files']);
  const box = $('audit');
  box.hidden = false;
  box.innerHTML = out.map(([ok, msg]) => `<div class="${ok ? 'ok' : 'bad'}">[${ok ? 'PASS' : 'FAIL'}] ${msg}</div>`).join('');
}

async function exportZip() {
  const entries = [];
  const idx = await fetchText('../../index.html');
  if (idx !== null) entries.push({ path: 'index.html', content: idx });
  for (const [k, v] of Object.entries(state.files)) entries.push({ path: `seed/${k}`, content: v });
  await Promise.all(RUNTIME_FILES.map(async (f) => { const c = await fetchText(`../runtime/${f}`); if (c !== null) entries.push({ path: `dev/runtime/${f}`, content: c }); }));
  downloadZip(`${($('proj').value || 'jit-genui-site').replace(/[^a-zA-Z0-9._-]+/g, '-')}.zip`, entries);
}

$('editor').addEventListener('input', () => { state.files[state.active] = $('editor').value; });
$('tpl').addEventListener('change', () => loadTemplate($('tpl').value));
$('ai-mode').addEventListener('change', renderAiFields);
$('btn-spin').addEventListener('click', spinPreview);
$('btn-sec').addEventListener('click', runSecurityCheck);
$('btn-zip').addEventListener('click', exportZip);

renderAiFields();
loadTemplate('beginner-4-file');
export { buildZip };
