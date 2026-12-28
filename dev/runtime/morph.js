import { mountSandboxed, sanitizeHtml } from './sandbox.js';
import { createInferenceEngine, pingLocalServer, parseHuggingFaceRef, isAllowedEndpoint } from './inference.js';
import { createIframeFlushController, throttleStreamCallback, hasVisibleBodyContent } from './streamer.js';
import { createChunkScheduler, resolveRawRefs } from './splitter.js';
import { loadOrchestrationConfig, createOrchestrator } from './orchestrator.js';
import { mountHud } from './hud.js';
const LOCK_KEY = 'jit_genui_locked_page';
async function fetchOrNull(url, as = 'text') {
 try { const r = await fetch(url); return r.ok ? (as === 'json' ? await r.json() : await r.text()) : null; } catch { return null; }
}
const rel = (p, base) => {
 if (!p || /^(?:javascript|vbscript|data):/i.test(p.trim())) return '';
 if (/^https:\/\//i.test(p)) return p;
 try { return new URL(p, base || globalThis.location?.href).href; } catch { return p; }
};
export function parseQueryConfig(search = globalThis.location?.search || '') {
 const q = new URLSearchParams(search), seed = q.get('seed'), model = q.get('model'), ep = q.get('endpoint');
 return {
  seedUrl: seed && /^https:\/\//i.test(seed.trim()) ? seed.trim() : null,
  modelId: model && !/[<>]/.test(model) ? model.trim().slice(0, 200) : null,
  endpoint: ep && isAllowedEndpoint(ep) ? ep.trim() : null,
 };
}
export async function boot({ stageEl, coverHost, hudRoot } = {}) {
 const stage = stageEl || document.getElementById('jit-stage');
 const cover = coverHost || document.getElementById('jit-cover');
 const hudEl = hudRoot || document.getElementById('jit-hud-root');
 const bar = document.getElementById('jit-stream-bar');
 if (!stage) return null;
 const q = parseQueryConfig(), mUrl = q.seedUrl || rel('./seed/seed.manifest.json');
 let hud = null, mounted = null, lastHtml = '', lastCleaned = '', ctrl = null;
 let morphed = false, painted = false, mt = null, st = null, modelHtml = '', meta = null;
 const cs = { pill: '', cls: '', pct: null, label: '', sub: '', tok: '', preview: '' };
 const tx = (id, v) => { const el = cover?.querySelector('#' + id); if (el) el.textContent = v; };
 const apply = () => {
  if (!cover) return;
  if (cs.pill) { tx('cv-status', cs.pill); const p = cover.querySelector('#cv-pill'); if (p) p.className = 'cv-pill' + (cs.cls ? ' ' + cs.cls : ''); }
  const w = cover.querySelector('#cv-prog');
  if (w) w.hidden = cs.pct == null;
  if (cs.pct != null) {
   const c = Math.max(0, Math.min(100, Math.round(cs.pct))), f = cover.querySelector('#cv-fill');
   if (f) f.style.width = c + '%';
   tx('cv-pct', c + '%');
   if (cs.label) tx('cv-prog-label', cs.label);
  }
  if (cs.sub) tx('cv-sub', cs.sub);
  if (cs.tok) tx('cv-tok', cs.tok);
  if (cs.preview) tx('cv-preview', cs.preview);
 };
 const setCs = (patch) => { Object.assign(cs, patch); apply(); };
 const onProg = (pct, label = '') => setCs(label ? { pct, label } : { pct });
 const setBar = (on) => { if (bar) bar.hidden = !on; };
 const clr = () => { clearTimeout(mt); clearTimeout(st); mt = st = null; };
 const showStage = () => {
  if (morphed) return;
  morphed = true; clr(); stage.classList.add('is-ready');
  if (cover) {
   cover.classList.add('jit-morphed');
   mt = setTimeout(() => { cover.style.visibility = 'hidden'; cover.style.pointerEvents = 'none'; }, 360);
  }
 };
 const showCover = () => {
  clr(); morphed = painted = false; setBar(false); stage.classList.remove('is-ready');
  if (cover) { cover.style.visibility = ''; cover.style.pointerEvents = ''; cover.classList.remove('jit-morphed'); }
 };
 const tryMorph = (force = false) => { if (!morphed && (force || (hasVisibleBodyContent(lastCleaned) && painted))) showStage(); };
 const armSafety = () => { if (!morphed && !st && hasVisibleBodyContent(lastCleaned)) st = setTimeout(() => tryMorph(true), 800); };
 const mountHtml = (html, title = meta?.title || 'JIT-genUI', immediate = false) => {
  lastHtml = html; painted = false;
  mounted = mountSandboxed(stage, html, { title, onPainted: () => { painted = true; if (!immediate) tryMorph(); } });
  if (immediate) showStage();
 };
 const bind = () => {
  cover?.querySelector('#cv-connect')?.addEventListener('click', () => hud?.open());
  cover?.querySelector('#cv-raw')?.addEventListener('click', (e) => {
   e.preventDefault(); setBar(false);
   mountHtml(modelHtml || '<main><h1>No model.html found</h1></main>', `${meta?.title || 'JIT-genUI'} (raw model.html)`, true);
  });
 };
 const setCoverHtml = (h) => { if (cover && h) { cover.innerHTML = sanitizeHtml(h).html; bind(); apply(); } };
 bind();
 const coverReq = fetchOrNull(rel('./seed/cover.html')).then((h) => { setCoverHtml(h); return h; });
 const [manifest, defaultAi, orchCfg] = await Promise.all([
  fetchOrNull(mUrl, 'json'),
  fetchOrNull(rel('./dev/AIs/default.json'), 'json'),
  loadOrchestrationConfig(rel('./dev/')),
 ]);
 if (!manifest) return null;
 const raw = manifest.raw || {};
 const [metaRes, provider, promptMd, contentMd, data, assets, modelRes, customCover, splitterCfg] = await Promise.all([
  fetchOrNull(rel(manifest.meta || './meta.json', mUrl), 'json'),
  fetchOrNull(rel(manifest.provider || './provider.json', mUrl), 'json'),
  fetchOrNull(rel(manifest.prompt || './prompt.md', mUrl), 'text'),
  fetchOrNull(rel(raw.content || './raw/content.md', mUrl), 'text'),
  raw.data ? fetchOrNull(rel(raw.data, mUrl), 'json') : null,
  raw.assets ? fetchOrNull(rel(raw.assets, mUrl), 'json') : null,
  fetchOrNull(rel(manifest.model || './model.html', mUrl), 'text'),
  manifest.cover && manifest.cover !== './cover.html' ? fetchOrNull(rel(manifest.cover, mUrl), 'text') : coverReq,
  manifest.splitter ? fetchOrNull(rel(manifest.splitter, mUrl), 'json') : null,
 ]);
 meta = metaRes; modelHtml = modelRes || '';
 if (customCover && manifest.cover && manifest.cover !== './cover.html') setCoverHtml(customCover);
 const inference = createInferenceEngine({ defaultAiConfig: defaultAi, providerConfig: provider || {} });
 if (q.modelId) { const hf = parseHuggingFaceRef(q.modelId); if (hf.valid) inference.setOverride({ mode: 'huggingface', hfRef: hf.repoId }); }
 else if (q.endpoint) inference.setOverride({ mode: /^http:\/\/(?:localhost|127\.0\.0\.1)/i.test(q.endpoint) ? 'local-server' : 'proxy', endpoint: q.endpoint });
 else if (provider?.autoBootDefault === false) inference.setOverride({ mode: 'no-ai' });
 const orchestrator = createOrchestrator({ config: orchCfg, inference });
 let vibePrompt = '', temperature = Number(provider?.temperature) || 0.7;
 const ticker = throttleStreamCallback((info) => {
  setCs({ pill: 'STREAMING LIVE AI', cls: 'live', pct: 100, label: 'Streaming HTML + CSS…', tok: `${info.tokens} tok · ${info.tokensPerSec} tok/s · ${info.elapsedMs} ms`, ...(info.cleaned ? { preview: info.cleaned.replace(/\s+/g, ' ').slice(-80) } : {}) });
  hud?.update({ modeState: 'ai-live', ...info, provider: inference.getActiveConfig().mode, modelId: inference.getActiveConfig().modelId });
 }, 120);
 const flusher = createIframeFlushController({
  debounceMs: 350, minChars: 250,
  onFlush: (cleaned, { isFinal } = {}) => {
   lastCleaned = cleaned;
   if (!mounted) mountHtml(cleaned); else mounted.updateFreeform(cleaned);
   armSafety(); if (isFinal) tryMorph(true);
  },
 });
 async function spin() {
  ctrl?.abort(); ctrl = new AbortController(); flusher.reset(); lastCleaned = '';
  if (!inference.hasLiveAi()) {
   setCs({ pill: 'NO AI CONNECTED', cls: 'warn', pct: null, preview: 'Connect an AI brain below to spin up a fresh page.' });
   hud?.update({ modeState: 'no-ai', provider: 'none', modelId: '' });
   return showCover();
  }
  showCover();
  setCs({ pill: 'LOADING BUILT-IN AI', cls: '', pct: 2, label: `Initializing ${inference.getActiveConfig().modelId || 'AI'}…` });
  setBar(true);
  if (splitterCfg?.chunks?.length) {
   mountHtml(modelHtml || '<main></main>', undefined, true);
   createChunkScheduler({
    splitterConfig: splitterCfg,
    onRunChunk: async (slot, { signal }) => {
     const def = splitterCfg.chunks.find((c) => (c.slot || c.id) === slot) || {};
     const sl = resolveRawRefs(def.rawRefs || [], { contentMd, data, assets });
     const r = await orchestrator.run({ meta: meta || {}, contentMd: sl.markdown || contentMd, data: sl.dataSlice ?? data, assets, modelHtml, systemPrompt: promptMd, vibePrompt, temperature, slotName: slot, signal, onToken: ticker, onProgress: onProg });
     if (r.ok) mounted?.updateSlot(slot, r.html, 'ready'); else hud?.update({ modeState: 'no-ai', error: r.error, corsFix: r.corsFix });
    },
   }).start();
   return setBar(false);
  }
  const r = await orchestrator.run({
   meta: meta || {}, contentMd, data, assets, modelHtml, systemPrompt: promptMd, vibePrompt, temperature, signal: ctrl.signal, onProgress: onProg,
   onToken: (info) => { ticker(info); if (info.cleaned) { lastCleaned = info.cleaned; flusher.push(info.cleaned, info.delta); armSafety(); } },
  });
  setBar(false);
  if (r.ok) {
   lastCleaned = lastHtml = r.html; flusher.flush(r.html); tryMorph(true);
   hud?.update({ modeState: 'ai-live', provider: r.provider, modelId: r.modelId, tokens: r.tokens, tokensPerSec: r.tokensPerSec, elapsedMs: r.elapsedMs });
  } else {
   const g = /webgpu/i.test(r.error || '');
   setCs({ pill: g ? 'WEBGPU UNAVAILABLE' : 'AI LOAD FAILED', cls: 'warn', pct: null, sub: g ? 'Built-in WebGPU AI could not start in this browser. Swap to an API key / Ollama or view raw model.html.' : 'Built-in AI could not load. Swap providers via the HUD or view raw model.html.', preview: r.error || 'Failed to connect.' });
   hud?.update({ modeState: 'no-ai', error: r.error, corsFix: r.corsFix });
  }
 }
 hud = mountHud({
  rootEl: hudEl,
  initial: { modeState: inference.hasLiveAi() ? 'ai-live' : 'no-ai', provider: inference.getActiveConfig().mode, modelId: inference.getActiveConfig().modelId },
  onConnect: (c) => {
   inference.setOverride(c.mode === 'default-ai' && defaultAi ? { mode: 'huggingface', hfRef: defaultAi.hfRepo || '', modelId: defaultAi.id || '', runtimeUrl: defaultAi.webllmRuntimeUrl || '' } : c);
   spin();
  },
  onPing: (u) => pingLocalServer(u),
  onSpin: (o) => { vibePrompt = o.vibePrompt || ''; temperature = o.temperature || 0.7; spin(); },
  onReset: () => { inference.clearOverride(); spin(); },
  onLock: () => {
   try {
    if (sessionStorage.getItem(LOCK_KEY)) { sessionStorage.removeItem(LOCK_KEY); return false; }
    if (lastHtml) { sessionStorage.setItem(LOCK_KEY, lastHtml); return true; }
   } catch { /* ignore */ }
   return false;
  },
 });
 try { const pinned = sessionStorage.getItem(LOCK_KEY); if (pinned) { mountHtml(pinned, undefined, true); return { inference, hud, spin }; } } catch { /* ignore */ }
 if (inference.hasLiveAi()) inference.init({ onProgress: onProg });
 await spin();
 return { inference, hud, spin };
}
if (typeof document !== 'undefined') {
 const go = () => { if (document.getElementById('jit-stage')) boot(); };
 document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', go, { once: true }) : go();
}
