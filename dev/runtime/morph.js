import { mountSandboxed, sanitizeHtml } from './sandbox.js';
import { createInferenceEngine, pingLocalServer, parseHuggingFaceRef, isAllowedEndpoint } from './inference.js';
import { createIframeFlushController, throttleStreamCallback } from './streamer.js';
import { createChunkScheduler, resolveRawRefs } from './splitter.js';
import { loadOrchestrationConfig, createOrchestrator } from './orchestrator.js';
import { mountHud } from './hud.js';
const LOCK_KEY = 'jit_genui_locked_page';
async function fetchOrNull(url, as = 'text') {
 try {
  const r = await fetch(url);
  if (!r.ok) return null;
  return as === 'json' ? await r.json() : await r.text();
 } catch { return null; }
}
const rel = (p, base) => {
 if (!p) return '';
 if (/^https:\/\//i.test(p)) return p;
 if (/^(?:javascript|vbscript|data):/i.test(p.trim())) return '';
 try { return new URL(p, base || globalThis.location?.href).href; } catch { return p; }
};
export function parseQueryConfig(search = globalThis.location?.search || '') {
 const q = new URLSearchParams(search);
 const seed = q.get('seed');
 const model = q.get('model');
 const endpoint = q.get('endpoint');
 return {
  seedUrl: seed && /^https:\/\//i.test(seed.trim()) ? seed.trim() : null,
  modelId: model && !/[<>]/.test(model) ? model.trim().slice(0, 200) : null,
  endpoint: endpoint && isAllowedEndpoint(endpoint) ? endpoint.trim() : null,
 };
}
export async function boot({ stageEl, coverHost, hudRoot } = {}) {
 const stage = stageEl || document.getElementById('jit-stage');
 const cover = coverHost || document.getElementById('jit-cover');
 const hudEl = hudRoot || document.getElementById('jit-hud-root');
 if (!stage) return null;
 const q = parseQueryConfig();
 const manifestUrl = q.seedUrl || rel('./seed/seed.manifest.json');
 const manifest = await fetchOrNull(manifestUrl, 'json');
 if (!manifest) return null;
 const raw = manifest.raw || {};
 const [meta, provider, promptMd, contentMd, data, assets, modelHtml, coverHtml, splitterCfg, defaultAi, orchCfg] = await Promise.all([
  fetchOrNull(rel(manifest.meta || './meta.json', manifestUrl), 'json'),
  fetchOrNull(rel(manifest.provider || './provider.json', manifestUrl), 'json'),
  fetchOrNull(rel(manifest.prompt || './prompt.md', manifestUrl), 'text'),
  fetchOrNull(rel(raw.content || './raw/content.md', manifestUrl), 'text'),
  raw.data ? fetchOrNull(rel(raw.data, manifestUrl), 'json') : null,
  raw.assets ? fetchOrNull(rel(raw.assets, manifestUrl), 'json') : null,
  fetchOrNull(rel(manifest.model || './model.html', manifestUrl), 'text'),
  fetchOrNull(rel(manifest.cover || './cover.html', manifestUrl), 'text'),
  manifest.splitter ? fetchOrNull(rel(manifest.splitter, manifestUrl), 'json') : null,
  fetchOrNull(rel('./dev/AIs/default.json'), 'json'),
  loadOrchestrationConfig(rel('./dev/')),
 ]);
 if (cover && coverHtml) {
  const safeCover = sanitizeHtml(coverHtml).html;
  cover.innerHTML = safeCover;
 }
 const inference = createInferenceEngine({ defaultAiConfig: defaultAi, providerConfig: provider || {} });
 if (q.modelId) {
  const hf = parseHuggingFaceRef(q.modelId);
  if (hf.valid) inference.setOverride({ mode: 'huggingface', hfRef: hf.repoId });
 } else if (q.endpoint) {
  inference.setOverride({ mode: /^http:\/\/(?:localhost|127\.0\.0\.1)/i.test(q.endpoint) ? 'local-server' : 'proxy', endpoint: q.endpoint });
 }
 const orchestrator = createOrchestrator({ config: orchCfg, inference });
 let mounted = null, lastHtml = '', activeCtrl = null, hud = null;
 let vibePrompt = '', temperature = Number(provider?.temperature) || 0.7;
 const setCoverText = (id, text) => { const el = cover?.querySelector(`#${id}`); if (el) el.textContent = text; };
 const setCoverPill = (text, cls = '') => {
  setCoverText('cv-status', text);
  const pill = cover?.querySelector('#cv-pill');
  if (pill) pill.className = `cv-pill${cls ? ` ${cls}` : ''}`;
 };
 const setCoverProgress = (pct, label = '') => {
  const wrap = cover?.querySelector('#cv-prog');
  if (wrap) wrap.hidden = pct == null;
  if (pct == null) return;
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const fill = cover?.querySelector('#cv-fill');
  if (fill) fill.style.width = `${clamped}%`;
  setCoverText('cv-pct', `${clamped}%`);
  if (label) setCoverText('cv-prog-label', label);
 };
 const showStage = () => { if (cover) cover.hidden = true; stage.classList.add('is-ready'); };
 const showCover = () => { if (cover) cover.hidden = false; stage.classList.remove('is-ready'); };
 const mountHtml = (html, title = meta?.title || 'JIT-genUI') => {
  lastHtml = html;
  mounted = mountSandboxed(stage, html, { title });
  showStage();
 };
 const ticker = throttleStreamCallback((info) => {
  setCoverPill('STREAMING LIVE AI', 'live');
  setCoverProgress(100, 'Streaming HTML + CSS…');
  setCoverText('cv-tok', `${info.tokens} tok · ${info.tokensPerSec} tok/s · ${info.elapsedMs} ms`);
  if (info.cleaned) setCoverText('cv-preview', info.cleaned.replace(/\s+/g, ' ').slice(-80));
  hud?.update({ modeState: 'ai-live', ...info, provider: inference.getActiveConfig().mode, modelId: inference.getActiveConfig().modelId });
 }, 120);
 const flusher = createIframeFlushController({
  debounceMs: 500,
  minChars: 250,
  onFlush: (cleaned) => {
   if (!mounted) mountHtml(cleaned);
   else mounted.updateFreeform(cleaned);
  },
 });
 async function spin() {
  activeCtrl?.abort();
  activeCtrl = new AbortController();
  flusher.reset();
  if (!inference.hasLiveAi()) {
   setCoverPill('NO AI CONNECTED', 'warn');
   setCoverProgress(null);
   setCoverText('cv-preview', 'Connect an AI brain below to spin up a fresh page.');
   hud?.update({ modeState: 'no-ai', provider: 'none', modelId: '' });
   showCover();
   return;
  }
  showCover();
  setCoverPill('LOADING BUILT-IN AI');
  setCoverProgress(2, `Initializing ${inference.getActiveConfig().modelId || 'AI'}…`);
  if (splitterCfg?.chunks?.length) {
   mountHtml(modelHtml || '<main></main>');
   const sched = createChunkScheduler({
    splitterConfig: splitterCfg,
    onRunChunk: async (slot, { signal }) => {
     const def = splitterCfg.chunks.find((c) => (c.slot || c.id) === slot) || {};
     const slice = resolveRawRefs(def.rawRefs || [], { contentMd, data, assets });
     const res = await orchestrator.run({ meta: meta || {}, contentMd: slice.markdown || contentMd, data: slice.dataSlice ?? data, assets, modelHtml, systemPrompt: promptMd, vibePrompt, temperature, slotName: slot, signal, onToken: ticker, onProgress: setCoverProgress });
     if (res.ok) mounted?.updateSlot(slot, res.html, 'ready');
     else hud?.update({ modeState: 'no-ai', error: res.error, corsFix: res.corsFix });
    },
   });
   sched.start();
   return;
  }
  const res = await orchestrator.run({
   meta: meta || {},
   contentMd,
   data,
   assets,
   modelHtml,
   systemPrompt: promptMd,
   vibePrompt,
   temperature,
   signal: activeCtrl.signal,
   onProgress: setCoverProgress,
   onToken: (info) => { ticker(info); if (info.cleaned) flusher.push(info.cleaned, info.delta); },
  });
  if (res.ok) {
   flusher.flush(res.html);
   lastHtml = res.html;
   hud?.update({ modeState: 'ai-live', provider: res.provider, modelId: res.modelId, tokens: res.tokens, tokensPerSec: res.tokensPerSec, elapsedMs: res.elapsedMs });
  } else {
   const isGpu = /webgpu/i.test(res.error || '');
   setCoverPill(isGpu ? 'WEBGPU UNAVAILABLE' : 'AI LOAD FAILED', 'warn');
   setCoverProgress(null);
   setCoverText('cv-sub', isGpu ? 'Built-in WebGPU AI could not start in this browser. Swap to an API key / Ollama or view raw model.html.' : 'Built-in AI could not load. Swap providers via the HUD or view raw model.html.');
   setCoverText('cv-preview', res.error || 'Failed to connect.');
   hud?.update({ modeState: 'no-ai', error: res.error, corsFix: res.corsFix });
  }
 }
 cover?.querySelector('#cv-connect')?.addEventListener('click', () => hud?.open());
 cover?.querySelector('#cv-raw')?.addEventListener('click', (e) => {
  e.preventDefault();
  mountHtml(modelHtml || '<main><h1>No model.html found</h1></main>', `${meta?.title || 'JIT-genUI'} (raw model.html)`);
 });
 if (provider?.autoBootDefault === false && !q.modelId && !q.endpoint) inference.setOverride({ mode: 'no-ai' });
 hud = mountHud({
  rootEl: hudEl,
  initial: { modeState: inference.hasLiveAi() ? 'ai-live' : 'no-ai', provider: inference.getActiveConfig().mode, modelId: inference.getActiveConfig().modelId },
  onConnect: (cfg) => {
   if (cfg.mode === 'default-ai' && defaultAi) inference.setOverride({ mode: 'huggingface', hfRef: defaultAi.hfRepo || '', modelId: defaultAi.id || '', runtimeUrl: defaultAi.webllmRuntimeUrl || '' });
   else inference.setOverride(cfg);
   spin();
  },
  onPing: (url) => pingLocalServer(url),
  onSpin: (opts) => { vibePrompt = opts.vibePrompt || ''; temperature = opts.temperature || 0.7; spin(); },
  onReset: () => { inference.clearOverride(); spin(); },
  onLock: () => {
   try {
    if (sessionStorage.getItem(LOCK_KEY)) { sessionStorage.removeItem(LOCK_KEY); return false; }
    if (lastHtml) { sessionStorage.setItem(LOCK_KEY, lastHtml); return true; }
   } catch { /* ignore */ }
   return false;
  },
 });
 try {
  const pinned = sessionStorage.getItem(LOCK_KEY);
  if (pinned) { mountHtml(pinned); return { inference, hud }; }
 } catch { /* ignore */ }
 await spin();
 return { inference, hud, spin };
}
if (typeof document !== 'undefined') {
 const go = () => { if (document.getElementById('jit-stage')) boot(); };
 document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', go, { once: true }) : go();
}
