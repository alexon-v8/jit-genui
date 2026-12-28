const LOCK_KEY = 'jit_genui_locked_page';
const CSS = `
:host{position:fixed;right:16px;bottom:16px;z-index:9999;font-family:ui-sans-serif,system-ui,-apple-system,sans-serif;font-size:12px;color:#eef2f9}
*{box-sizing:border-box}
.pill{display:inline-flex;align-items:center;gap:8px;padding:8px 14px;border-radius:999px;border:1px solid rgba(255,255,255,.14);background:rgba(13,17,23,.92);color:#eef2f9;cursor:pointer;font:600 12px/1 inherit;box-shadow:0 8px 28px rgba(0,0,0,.45)}
.dot{width:8px;height:8px;border-radius:50%;background:#fbbf24}
.dot.live{background:#34d399;box-shadow:0 0 10px #34d399}
.drawer{width:min(340px,calc(100vw - 32px));max-height:82vh;overflow-y:auto;background:#0d1117;border:1px solid #30363d;border-radius:14px;padding:12px;box-shadow:0 20px 56px rgba(0,0,0,.6);margin-bottom:8px}
.drawer[hidden]{display:none}
.hdr{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}
.hdr strong{font-size:13px}
.x{background:none;border:0;color:#8b949e;cursor:pointer;font-size:18px;line-height:1}
.tabs{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:10px}
.tab{padding:5px 4px;border-radius:8px;border:1px solid #30363d;background:#161b22;color:#8b949e;cursor:pointer;font-size:10.5px}
.tab.on{background:#1f6feb;border-color:#388bfd;color:#fff}
.pane[hidden]{display:none}
label{display:block;color:#8b949e;font-size:11px;margin:6px 0 3px}
input[type=text],input[type=password],input[type=url]{width:100%;padding:6px 8px;border-radius:7px;border:1px solid #30363d;background:#161b22;color:#eef2f9;font:11.5px ui-monospace,monospace}
.row{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
.btn{padding:6px 10px;border-radius:7px;border:1px solid #30363d;background:#161b22;color:#eef2f9;cursor:pointer;font:500 11.5px inherit}
.btn.pri{background:#58a6ff;border-color:#58a6ff;color:#0d1117;font-weight:600}
.err{margin-top:8px;padding:7px 9px;border-radius:8px;background:rgba(248,113,113,.14);border:1px solid rgba(248,113,113,.4);color:#fca5a5;font-size:11px;white-space:pre-wrap}
.err[hidden]{display:none}
.tel{margin-top:8px;padding:7px 9px;border-radius:8px;background:#161b22;border:1px solid #30363d;font:11px ui-monospace,monospace;color:#8b949e}
.sep{height:1px;background:#21262d;margin:10px 0}
input[type=range]{width:100%}
`;
export function mountHud({ rootEl, initial = {}, onConnect, onSpin, onPing, onLock, onReset } = {}) {
 const host = rootEl || document.createElement('div');
 if (!rootEl) document.body.appendChild(host);
 const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
 shadow.innerHTML = `<style>${CSS}</style>
<div class="drawer" id="d" hidden>
 <div class="hdr"><strong>JIT-genUI Brain</strong><button class="x" id="x" aria-label="Close">×</button></div>
 <div class="tabs">
  <button class="tab on" data-t="hf">WebGPU</button>
  <button class="tab" data-t="local">Local</button>
  <button class="tab" data-t="byok">API Key</button>
  <button class="tab" data-t="disk">Disk</button>
 </div>
 <div class="pane" data-p="hf">
  <label>HF Repo ID or URL</label><input id="hf-repo" type="text" placeholder="owner/model">
  <label>Optional WebGPU runtime module URL</label><input id="hf-rt" type="url" placeholder="https://.../engine.js">
  <div class="row"><button class="btn pri" id="hf-go">Connect HF</button><button class="btn" id="hf-def">Load Default</button></div>
 </div>
 <div class="pane" data-p="local" hidden>
  <div class="row"><button class="btn" id="p-ollama">Ollama</button><button class="btn" id="p-lms">LM Studio</button></div>
  <label>Endpoint</label><input id="loc-url" type="url" value="http://localhost:11434/v1/chat/completions">
  <label>Model</label><input id="loc-mod" type="text" placeholder="llama3.2">
  <div class="row"><button class="btn" id="loc-ping">Ping Server</button><button class="btn pri" id="loc-go">Connect</button></div>
 </div>
 <div class="pane" data-p="byok" hidden>
  <div class="row">
   <button class="btn" data-pre="https://openrouter.ai/api/v1/chat/completions">OpenRouter</button>
   <button class="btn" data-pre="https://api.groq.com/openai/v1/chat/completions">Groq</button>
   <button class="btn" data-pre="https://generativelanguage.googleapis.com/v1beta/openai/chat/completions">Gemini</button>
  </div>
  <label>Endpoint</label><input id="ak-url" type="url" value="https://openrouter.ai/api/v1/chat/completions">
  <label>Model</label><input id="ak-mod" type="text" placeholder="model-name">
  <label>API Key (sessionStorage only)</label><input id="ak-key" type="password" placeholder="sk-...">
  <div class="row"><button class="btn pri" id="ak-go">Connect API</button></div>
 </div>
 <div class="pane" data-p="disk" hidden>
  <label>Select local weights folder</label><input id="dk-files" type="file" webkitdirectory directory multiple>
  <div class="row"><button class="btn pri" id="dk-go">Mount Folder</button></div>
 </div>
 <div class="sep"></div>
 <label>Vibe override (optional)</label><input id="vibe" type="text" placeholder="e.g. 90s terminal, brutalist zine">
 <label>Temperature: <span id="tv">0.7</span></label><input id="temp" type="range" min="0.2" max="1.0" step="0.05" value="0.7">
 <div class="row">
  <button class="btn pri" id="spin">Spin Up New Page</button>
  <button class="btn" id="lock">Lock This Page</button>
  <button class="btn" id="rst">Reset</button>
 </div>
 <div class="tel" id="tel">Ready · no AI connected</div>
 <div class="err" id="err" hidden></div>
</div>
<button class="pill" id="pill"><span class="dot" id="dot"></span><span id="pl">NO AI · Connect</span></button>`;
 const $ = (id) => shadow.getElementById(id);
 const d = $('d'), err = $('err'), tel = $('tel'), dot = $('dot'), pl = $('pl');
 const setErr = (m) => { err.textContent = m || ''; err.hidden = !m; };
 const open = () => { d.hidden = false; };
 const close = () => { d.hidden = true; };
 $('pill').onclick = () => { d.hidden = !d.hidden; };
 $('x').onclick = close;
 shadow.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
 shadow.querySelectorAll('.tab').forEach((b) => {
  b.onclick = () => {
   shadow.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t === b));
   shadow.querySelectorAll('.pane').forEach((p) => { p.hidden = p.dataset.p !== b.dataset.t; });
  };
 });
 $('p-ollama').onclick = () => { $('loc-url').value = 'http://localhost:11434/v1/chat/completions'; };
 $('p-lms').onclick = () => { $('loc-url').value = 'http://localhost:1234/v1/chat/completions'; };
 shadow.querySelectorAll('[data-pre]').forEach((b) => { b.onclick = () => { $('ak-url').value = b.dataset.pre; }; });
 $('temp').oninput = () => { $('tv').textContent = $('temp').value; };
 $('hf-go').onclick = () => onConnect?.({ mode: 'huggingface', hfRef: $('hf-repo').value, runtimeUrl: $('hf-rt').value });
 $('hf-def').onclick = () => onConnect?.({ mode: 'default-ai' });
 $('loc-go').onclick = () => onConnect?.({ mode: 'local-server', endpoint: $('loc-url').value, modelId: $('loc-mod').value });
 $('loc-ping').onclick = async () => {
  setErr('');
  const r = await onPing?.($('loc-url').value);
  if (r?.ok) tel.textContent = `Server OK · models: ${r.models.join(', ') || 'none listed'}`;
  else setErr(`${r?.error || 'Unreachable'}\n${r?.corsFix || ''}`);
 };
 $('ak-go').onclick = () => onConnect?.({ mode: 'byok', endpoint: $('ak-url').value, modelId: $('ak-mod').value, apiKey: $('ak-key').value });
 $('dk-go').onclick = () => onConnect?.({ mode: 'local-weights', weightFiles: $('dk-files').files });
 $('spin').onclick = () => onSpin?.({ vibePrompt: $('vibe').value, temperature: parseFloat($('temp').value) });
 $('rst').onclick = () => { try { sessionStorage.removeItem(LOCK_KEY); } catch { /* ignore */ } onReset?.(); };
 $('lock').onclick = () => {
  const locked = onLock?.();
  $('lock').textContent = locked ? 'Unlock Page' : 'Lock This Page';
 };
 function update(s = {}) {
  const live = s.modeState === 'ai-live';
  dot.classList.toggle('live', live);
  pl.textContent = live ? `LIVE AI · ${s.modelId || s.provider || 'model'}` : 'NO AI · Connect';
  tel.textContent = `${s.provider || 'no-ai'} · ${s.tokens || 0} tok · ${s.tokensPerSec || 0} tok/s · ${s.elapsedMs || 0} ms`;
  if (s.error) setErr(s.corsFix ? `${s.error}\n${s.corsFix}` : s.error);
  else if (live) setErr('');
 }
 update(initial);
 return { open, close, update };
}
