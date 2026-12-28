export const REAL_HTML_START_RE = /<(?:!doctype|html|head|style|body|main|header|section|div)\b/i;
const BOUNDARY_RE = /<\/(?:style|header|section|html)>/i;
export function estimateTokens(text) {
 const s = String(text ?? '').trim();
 return s ? Math.max(1, Math.ceil(s.length / 4)) : 0;
}
const VISIBLE_BLOCK_RE = /<\/(?:h1|h2|header|section|p|div)>/i;
export function hasStructuralBoundary(delta) {
 return BOUNDARY_RE.test(String(delta ?? ''));
}
export function hasVisibleBodyContent(html, minChars = 40) {
 const s = String(html ?? '');
 if (!s) return false;
 const body = s.replace(/<!--[\s\S]*?-->/g, '').replace(/<head\b[\s\S]*?<\/head>/gi, '').replace(/<style\b[\s\S]*?<\/style>/gi, '');
 if (!VISIBLE_BLOCK_RE.test(body)) return false;
 return body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().length >= minChars;
}
export function cleanStreamOutput(raw) {
 let s = String(raw ?? '').replace(/^\uFEFF/, '');
 const fence = s.match(/```(?:html|htm|xml)?[ \t]*\r?\n?([\s\S]*?)(?:```|$)/i);
 if (fence && REAL_HTML_START_RE.test(fence[1])) {
  s = fence[1];
 } else {
  s = s.replace(/^\s*```(?:html|htm|xml)?[ \t]*\r?\n?/i, '').replace(/```\s*$/g, '');
 }
 const m = REAL_HTML_START_RE.exec(s);
 if (!m) return '';
 let out = s.slice(m.index);
 const trailingFence = out.lastIndexOf('```');
 if (trailingFence !== -1) out = out.slice(0, trailingFence);
 const endHtml = out.search(/<\/html>/i);
 if (endHtml !== -1) out = out.slice(0, endHtml + 7);
 return out.trim();
}
export function throttleStreamCallback(fn, intervalMs = 120) {
 let last = 0, timer = null, pending = null;
 return (...args) => {
  const now = Date.now();
  pending = args;
  const wait = intervalMs - (now - last);
  if (wait <= 0) {
   if (timer) { clearTimeout(timer); timer = null; }
   last = now;
   fn(...pending);
   pending = null;
  } else if (!timer) {
   timer = setTimeout(() => {
    timer = null;
    last = Date.now();
    if (pending) { const a = pending; pending = null; fn(...a); }
   }, wait);
  }
 };
}
export function createIframeFlushController({ onFlush, debounceMs = 500, minChars = 250 } = {}) {
 let timer = null, first = false, lastHtml = '';
 const clear = () => { if (timer) { clearTimeout(timer); timer = null; } };
 const emit = (html, isFinal = false) => {
  clear();
  if (!html || (html === lastHtml && !isFinal)) return;
  lastHtml = html;
  first = true;
  onFlush?.(html, { isFinal });
 };
 return {
  push(cleanedHtml, delta = '') {
   if (!cleanedHtml) return;
   if ((!first && cleanedHtml.length >= minChars) || hasStructuralBoundary(delta)) {
    emit(cleanedHtml, false);
    return;
   }
   clear();
   timer = setTimeout(() => emit(cleanedHtml, false), debounceMs);
  },
  flush(cleanedHtml) { emit(cleanedHtml || lastHtml, true); },
  reset() { clear(); first = false; lastHtml = ''; },
 };
}
export async function* parseSseStream(response, { signal, onTelemetry, onChunk } = {}) {
 if (!response?.body?.getReader) throw new Error('Readable stream unavailable');
 const reader = response.body.getReader();
 const decoder = new TextDecoder();
 const t0 = performance.now();
 let buf = '', raw = '';
 try {
  while (true) {
   if (signal?.aborted) throw signal.reason || new DOMException('Aborted', 'AbortError');
   const { value, done } = await reader.read();
   if (done) break;
   buf += decoder.decode(value, { stream: true });
   const lines = buf.split(/\r?\n/);
   buf = lines.pop() || '';
   for (const line of lines) {
    const t = line.trim();
    if (!t.startsWith('data:')) continue;
    const data = t.slice(5).trim();
    if (!data) continue;
    if (data === '[DONE]') return;
    let delta = '';
    try {
     const j = JSON.parse(data);
     delta = j?.choices?.[0]?.delta?.content ?? j?.choices?.[0]?.text ?? j?.content ?? '';
    } catch { continue; }
    if (!delta) continue;
    raw += delta;
    const cleaned = cleanStreamOutput(raw);
    const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
    const tokens = estimateTokens(raw);
    const info = { delta, raw, cleaned, tokens, elapsedMs, tokensPerSec: +(tokens / (elapsedMs / 1000)).toFixed(1), isBoundary: hasStructuralBoundary(delta) };
    onTelemetry?.(info);
    onChunk?.(info);
    yield info;
   }
  }
  const tail = buf.trim();
  if (tail.startsWith('data:') && tail.slice(5).trim() !== '[DONE]') {
   try {
    const j = JSON.parse(tail.slice(5).trim());
    const delta = j?.choices?.[0]?.delta?.content ?? '';
    if (delta) {
     raw += delta;
     const cleaned = cleanStreamOutput(raw);
     const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
     const tokens = estimateTokens(raw);
     const info = { delta, raw, cleaned, tokens, elapsedMs, tokensPerSec: +(tokens / (elapsedMs / 1000)).toFixed(1), isBoundary: hasStructuralBoundary(delta) };
     onTelemetry?.(info);
     onChunk?.(info);
     yield info;
    }
   } catch { /* ignore */ }
  }
 } finally {
  try { reader.releaseLock(); } catch { /* ignore */ }
 }
}
export function createCallbackStream({ signal, onTelemetry } = {}) {
 const queue = [];
 let done = false, err = null, wake = null, raw = '';
 const t0 = performance.now();
 const notify = () => { if (wake) { const r = wake; wake = null; r(); } };
 if (signal) signal.addEventListener('abort', () => { err = signal.reason || new DOMException('Aborted', 'AbortError'); done = true; notify(); }, { once: true });
 return {
  push(delta) { if (done || !delta) return; queue.push(String(delta)); notify(); },
  end() { done = true; notify(); },
  abort(e) { err = e || new Error('Aborted'); done = true; notify(); },
  async *iterate() {
   while (true) {
    while (queue.length) {
     const delta = queue.shift();
     raw += delta;
     const cleaned = cleanStreamOutput(raw);
     const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
     const tokens = estimateTokens(raw);
     const info = { delta, raw, cleaned, tokens, elapsedMs, tokensPerSec: +(tokens / (elapsedMs / 1000)).toFixed(1), isBoundary: hasStructuralBoundary(delta) };
     onTelemetry?.(info);
     yield info;
    }
    if (err) throw err;
    if (done) return;
    await new Promise((r) => { wake = r; });
   }
  },
 };
}
