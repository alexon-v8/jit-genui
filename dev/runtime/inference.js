import { cleanStreamOutput, parseSseStream, createCallbackStream, estimateTokens } from './streamer.js';
const KEY_STORAGE = 'jit_genui_api_key';
const OLLAMA_FIX = 'Start Ollama with CORS enabled: `OLLAMA_ORIGINS=* ollama serve`. If calling localhost from https:// (such as GitHub Pages), allow Private Network Access (PNA) / localhost / mixed-content permission in your browser (Safari is stricter than Chrome).';
export const sanitizeModelId = (v) => String(v ?? '').replace(/<[^>]*>/g, '').replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 200);
export function parseHuggingFaceRef(input) {
 const s = sanitizeModelId(input);
 if (!s) return { valid: false, repoId: '', url: '' };
 if (/^https:\/\//i.test(s)) {
  try {
   const u = new URL(s);
   if (u.hostname !== 'huggingface.co' && u.hostname !== 'www.huggingface.co') return { valid: false, repoId: '', url: '' };
   const parts = u.pathname.split('/').filter(Boolean);
   if (parts.length < 2) return { valid: false, repoId: '', url: '' };
   const repoId = `${parts[0]}/${parts[1]}`;
   return { valid: true, repoId, url: `https://huggingface.co/${repoId}` };
  } catch { return { valid: false, repoId: '', url: '' }; }
 }
 return /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(s)
  ? { valid: true, repoId: s, url: `https://huggingface.co/${s}` }
  : { valid: false, repoId: '', url: '' };
}
export function isAllowedEndpoint(raw) {
 try {
  const u = new URL(String(raw ?? '').trim());
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
 } catch { return false; }
}
export async function pingLocalServer(endpoint, { timeoutMs = 2500 } = {}) {
 if (!isAllowedEndpoint(endpoint)) return { ok: false, models: [], error: 'Endpoint must be https:// or http://localhost / http://127.0.0.1', corsFix: OLLAMA_FIX };
 const modelsUrl = String(endpoint).replace(/\/chat\/completions\/?$/i, '/models');
 const ac = new AbortController();
 const t = setTimeout(() => ac.abort(), timeoutMs);
 try {
  const r = await fetch(modelsUrl, { signal: ac.signal });
  if (!r.ok) return { ok: false, models: [], error: `HTTP ${r.status}`, corsFix: OLLAMA_FIX };
  const j = await r.json();
  const models = (j?.data || j?.models || []).map((m) => m?.id || m?.name).filter(Boolean);
  return { ok: true, models, error: '', corsFix: '' };
 } catch (e) {
  return { ok: false, models: [], error: e?.message || 'Failed to fetch', corsFix: OLLAMA_FIX };
 } finally { clearTimeout(t); }
}
export function buildCreativePrompt({ meta = {}, contentMd = '', data = null, assets = null, modelHtml = '', systemPrompt = '', vibePrompt = '', slotName = '', previousOutput = '' } = {}) {
 const sys = [
  systemPrompt || 'You are an expert web designer and frontend engineer. Invent a fresh, expressive, self-contained HTML+CSS webpage from the raw seed material.',
  'Output ONLY clean HTML with optional inline <style> (no markdown fences, no commentary, no <script>, no inline on* handlers, no @import, no external url()).',
  'Keep <style> tight (<35 lines, CSS custom properties) and emit above-the-fold hero HTML immediately in the first ~200 tokens.',
  slotName ? `Target ONLY the "${slotName}" section fragment.` : 'Output a complete semantic page (custom layout, typography, colors, micro-visuals).',
 ].join('\n');
 const user = [
  meta.title ? `Site: ${meta.title}` : '',
  meta.goal || meta.description ? `Goal: ${meta.goal || meta.description}` : '',
  vibePrompt ? `Visitor vibe override: ${vibePrompt}` : '',
  contentMd ? `\n--- RAW CONTENT ---\n${contentMd.slice(0, 6000)}` : '',
  data ? `\n--- RAW DATA ---\n${JSON.stringify(data).slice(0, 4000)}` : '',
  assets ? `\n--- RAW ASSETS ---\n${JSON.stringify(assets).slice(0, 1500)}` : '',
  modelHtml ? `\n--- LOOSE INSPIRATION ONLY (do NOT copy rigidly) ---\n${modelHtml.slice(0, 2500)}` : '',
  previousOutput ? `\n--- PREVIOUS AGENT OUTPUT ---\n${previousOutput.slice(0, 3000)}` : '',
 ].filter(Boolean).join('\n');
 return { system: sys, user, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] };
}
const getKey = () => { try { return sessionStorage.getItem(KEY_STORAGE) || ''; } catch { return ''; } };
const setKey = (k) => { try { k ? sessionStorage.setItem(KEY_STORAGE, k) : sessionStorage.removeItem(KEY_STORAGE); } catch { /* ignore */ } };
export function createInferenceEngine({ defaultAiConfig = null, providerConfig = {} } = {}) {
 let override = null;
 let blobUrls = [];
 let weightFiles = [];
 let activeHandle = null;
 let initPromise = null;
 let telemetry = { modeState: 'no-ai', provider: '', modelId: '', tokens: 0, elapsedMs: 0, tokensPerSec: 0, lastError: '', corsFix: '' };
 const revokeBlobs = () => { blobUrls.forEach((u) => { try { URL.revokeObjectURL(u); } catch { /* ignore */ } }); blobUrls = []; weightFiles = []; };
 const activeMode = () => override?.mode || (providerConfig.localServerUrl ? 'local-server' : providerConfig.proxyEndpoint ? 'proxy' : providerConfig.hfRepo ? 'huggingface' : providerConfig.byokEndpoint && getKey() ? 'byok' : defaultAiConfig?.hfRepo ? 'huggingface' : defaultAiConfig?.weightPaths?.length ? 'local-weights' : 'no-ai');
 const activeModel = () => sanitizeModelId(override?.modelId || override?.hfRef || providerConfig.activeModelId || providerConfig.hfRepo || defaultAiConfig?.id || '');
 const activeEndpoint = () => override?.endpoint || providerConfig.localServerUrl || providerConfig.proxyEndpoint || providerConfig.byokEndpoint || '';
 const ensureWebGpu = (onProgress) => {
  const ref = parseHuggingFaceRef(override?.hfRef || providerConfig.hfRepo || defaultAiConfig?.hfRepo);
  const fail = (error, id = ref.repoId) => { telemetry = { ...telemetry, modeState: 'no-ai', provider: 'huggingface', modelId: id, lastError: error }; return { ok: false, error }; };
  if (!ref.valid) return Promise.resolve({ ok: false, error: 'Invalid Hugging Face repo ID or URL.' });
  if (!globalThis.navigator?.gpu) return Promise.resolve(fail('WebGPU is unavailable in this browser. Connect an API key, Ollama/LM Studio, or view raw model.html.'));
  const runtimeUrl = override?.runtimeUrl || defaultAiConfig?.webllmRuntimeUrl || defaultAiConfig?.transformersRuntimeUrl || '';
  if (!runtimeUrl) return Promise.resolve(fail(`WebGPU runtime module URL required to load ${ref.repoId} in browser.`));
  const webId = activeModel() || defaultAiConfig?.id || ref.repoId;
  if (activeHandle?.__rtUrl === runtimeUrl && (!activeHandle.engine || activeHandle.webId === webId)) return Promise.resolve({ ok: true, ref, webId, runtimeUrl });
  if (initPromise) return initPromise;
  return (initPromise = (async () => {
   try {
    onProgress?.(2, `Loading ${webId}… (cached after first visit)`);
    const mod = activeHandle?.__rtUrl === runtimeUrl ? activeHandle.mod : await import(/* @vite-ignore */ runtimeUrl);
    if (typeof mod?.CreateMLCEngine === 'function') {
     const initProgressCallback = (p) => onProgress?.(Math.max(0, Math.min(100, Math.round((Number(p?.progress) || 0) * 100))), p?.text || `Loading ${webId}…`);
     const appConfig = defaultAiConfig?.modelLibUrl ? { model_list: [{ model: ref.url, model_id: webId, model_lib: defaultAiConfig.modelLibUrl }] } : undefined;
     activeHandle = { __rtUrl: runtimeUrl, mod, engine: await mod.CreateMLCEngine(webId, { initProgressCallback, ...(appConfig ? { appConfig } : {}) }), webId };
    } else if (typeof mod?.streamHtml === 'function' || typeof mod?.generate === 'function') {
     activeHandle = { __rtUrl: runtimeUrl, mod, webId };
    } else throw new Error('Runtime must export CreateMLCEngine(), streamHtml(), or generate()');
    return { ok: true, ref, webId, runtimeUrl };
   } catch (e) { return fail(sanitizeModelId(e?.message || 'WebGPU load failed'), webId); }
   finally { initPromise = null; }
  })());
 };
 return {
  setOverride(next = {}) {
   initPromise = null;
   if (next.weightFiles) {
    revokeBlobs();
    weightFiles = Array.from(next.weightFiles).map((f) => {
     const url = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(f) : '';
     if (url) blobUrls.push(url);
     return { name: f.name, size: f.size, url };
    });
   }
   if ('apiKey' in next) setKey(String(next.apiKey || '').trim());
   override = { mode: next.mode, modelId: sanitizeModelId(next.modelId), hfRef: sanitizeModelId(next.hfRef), runtimeUrl: sanitizeModelId(next.runtimeUrl), endpoint: sanitizeModelId(next.endpoint) };
   telemetry = { ...telemetry, modeState: next.mode && next.mode !== 'no-ai' ? 'ai-ready' : 'no-ai', provider: next.mode || '', modelId: activeModel(), lastError: '', corsFix: '' };
  },
  clearOverride() { initPromise = null; revokeBlobs(); override = null; telemetry.modeState = activeMode() === 'no-ai' ? 'no-ai' : 'ai-ready'; telemetry.lastError = ''; telemetry.corsFix = ''; },
  hasLiveAi: () => activeMode() !== 'no-ai',
  getActiveConfig: () => ({ mode: activeMode(), modelId: activeModel(), endpoint: activeEndpoint(), hasApiKey: Boolean(getKey()), weightCount: weightFiles.length }),
  getTelemetry: () => ({ ...telemetry }),
  init({ onProgress } = {}) { return activeMode() === 'huggingface' ? ensureWebGpu(onProgress) : Promise.resolve({ ok: activeMode() !== 'no-ai' }); },
  unload() { initPromise = null; revokeBlobs(); try { activeHandle?.dispose?.(); } catch { /* ignore */ } activeHandle = null; },
  async generate({ meta, contentMd, data, assets, modelHtml, systemPrompt, vibePrompt, temperature = 0.7, slotName = '', previousOutput = '', signal, onToken, onProgress } = {}) {
   const mode = activeMode();
   const modelId = activeModel();
   if (mode === 'no-ai') {
    telemetry = { ...telemetry, modeState: 'no-ai', provider: 'none', modelId: '' };
    return { ok: false, modeState: 'no-ai', html: '', error: 'No AI configured. Connect a Hugging Face WebGPU model, local server, disk weights, or API key.' };
   }
   const prompt = buildCreativePrompt({ meta, contentMd, data, assets, modelHtml, systemPrompt, vibePrompt, slotName, previousOutput });
   if (mode === 'huggingface') {
    const ready = await ensureWebGpu(onProgress);
    if (!ready.ok) return { ok: false, modeState: 'no-ai', html: '', error: ready.error };
    const { ref, webId } = ready;
    try {
     const { mod, engine } = activeHandle;
     const cs = createCallbackStream({ signal, onTelemetry: (t) => { telemetry = { ...telemetry, ...t, modeState: 'ai-live', provider: 'huggingface', modelId: webId }; onToken?.(t); } });
     const run = (async () => {
      if (engine) {
       const stream = await engine.chat.completions.create({ messages: prompt.messages, temperature, stream: true });
       for await (const part of stream) {
        if (signal?.aborted) break;
        const d = part?.choices?.[0]?.delta?.content || '';
        if (d) cs.push(d);
       }
      } else if (typeof mod?.streamHtml === 'function') {
       await mod.streamHtml({ modelId: ref.repoId, messages: prompt.messages, temperature, onToken: (d) => cs.push(d), onProgress });
      } else {
       cs.push(await mod.generate({ modelId: ref.repoId, messages: prompt.messages, temperature, onProgress }));
      }
      cs.end();
     })().catch((e) => cs.abort(e));
     let html = '';
     for await (const chunk of cs.iterate()) html = chunk.cleaned || html;
     await run;
     if (!html) throw new Error('WebGPU model returned empty HTML');
     return { ok: true, modeState: 'ai-live', provider: 'huggingface', modelId: webId, html, tokens: telemetry.tokens, elapsedMs: telemetry.elapsedMs, tokensPerSec: telemetry.tokensPerSec };
    } catch (e) {
     const err = sanitizeModelId(e?.message || 'WebGPU load failed');
     telemetry = { ...telemetry, modeState: 'no-ai', provider: 'huggingface', modelId: webId, lastError: err };
     return { ok: false, modeState: 'no-ai', html: '', error: err };
    }
   }
   if (mode === 'local-weights') {
    const count = weightFiles.length || defaultAiConfig?.weightPaths?.length || 0;
    const err = count ? `Mounted ${count} local weight file(s). Provide a WebGPU runtime URL to run inference in-browser.` : 'No local weight files selected.';
    telemetry = { ...telemetry, modeState: 'no-ai', provider: 'local-weights', modelId: modelId || 'disk-weights', lastError: err };
    return { ok: false, modeState: 'no-ai', html: '', error: err };
   }
   const endpoint = activeEndpoint();
   if (!isAllowedEndpoint(endpoint)) {
    const err = 'Endpoint must be https:// or http://localhost / http://127.0.0.1';
    telemetry = { ...telemetry, modeState: 'no-ai', provider: mode, modelId, lastError: err };
    return { ok: false, modeState: 'no-ai', html: '', error: err };
   }
   const headers = { 'Content-Type': 'application/json' };
   if (mode === 'byok') {
    const k = getKey();
    if (!k) return { ok: false, modeState: 'no-ai', html: '', error: 'Missing API key (stored in sessionStorage only).' };
    headers.Authorization = `Bearer ${k}`;
   }
   try {
    const res = await fetch(endpoint, {
     method: 'POST',
     headers,
     signal,
     body: JSON.stringify({ model: modelId || undefined, stream: true, temperature: Number(temperature) || 0.7, messages: prompt.messages }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = res.headers?.get?.('content-type') || '';
    let html = '';
    if (ct.includes('text/event-stream') && res.body?.getReader) {
     for await (const info of parseSseStream(res, { signal, onTelemetry: (t) => { telemetry = { ...telemetry, ...t, modeState: 'ai-live', provider: mode, modelId, lastError: '', corsFix: '' }; onToken?.(t); } })) {
      if (info.cleaned) html = info.cleaned;
     }
    } else {
     const j = await res.json();
     const raw = j?.choices?.[0]?.message?.content || j?.choices?.[0]?.text || '';
     html = cleanStreamOutput(raw);
     const tokens = estimateTokens(raw);
     telemetry = { ...telemetry, modeState: 'ai-live', provider: mode, modelId, tokens, lastError: '', corsFix: '' };
    }
    if (!html) throw new Error('Model returned no HTML output');
    return { ok: true, modeState: 'ai-live', provider: mode, modelId, html, tokens: telemetry.tokens, elapsedMs: telemetry.elapsedMs, tokensPerSec: telemetry.tokensPerSec };
   } catch (e) {
    const isLocal = /^http:\/\/(?:localhost|127\.0\.0\.1)/i.test(endpoint);
    const err = sanitizeModelId(e?.message || 'Inference failed');
    const corsFix = isLocal ? OLLAMA_FIX : '';
    telemetry = { ...telemetry, modeState: 'no-ai', provider: mode, modelId, lastError: err, corsFix };
    return { ok: false, modeState: 'no-ai', html: '', error: err, corsFix };
   }
  },
 };
}
