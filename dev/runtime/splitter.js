const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export function sliceMarkdownByHeading(md, heading) {
 const target = slug(heading);
 if (!md || !target) return '';
 const lines = String(md).split(/\r?\n/);
 let start = -1, level = 0;
 for (let i = 0; i < lines.length; i++) {
  const m = lines[i].match(/^(#{1,6})\s+(.+)$/);
  if (!m) continue;
  if (start === -1 && slug(m[2]) === target) { start = i; level = m[1].length; }
  else if (start !== -1 && m[1].length <= level) return lines.slice(start, i).join('\n').trim();
 }
 return start === -1 ? '' : lines.slice(start).join('\n').trim();
}
export function resolveJsonPointer(obj, pointer) {
 const p = String(pointer ?? '').replace(/^#/, '');
 if (!p || p === '/') return obj;
 let cur = obj;
 for (const part of p.replace(/^\//, '').split('/')) {
  if (cur == null || typeof cur !== 'object') return undefined;
  cur = cur[part.replace(/~1/g, '/').replace(/~0/g, '~')];
 }
 return cur;
}
export function resolveRawRefs(refs = [], sources = {}) {
 const slices = [];
 const mdParts = [];
 let dataSlice;
 for (const ref of refs) {
  const [file, frag = ''] = String(ref || '').split('#');
  if (file.endsWith('.md')) {
   const val = frag ? sliceMarkdownByHeading(sources.contentMd, frag) : (sources.contentMd || '');
   slices.push({ ref, value: val });
   if (val) mdParts.push(val);
  } else if (file.endsWith('.json')) {
   const src = file.includes('assets') ? sources.assets : sources.data;
   const val = frag ? resolveJsonPointer(src, frag) : src;
   slices.push({ ref, value: val });
   if (dataSlice === undefined && val !== undefined) dataSlice = val;
  }
 }
 return { slices, markdown: mdParts.join('\n\n'), dataSlice };
}
export function createChunkScheduler({ splitterConfig = {}, onRunChunk, onCancelChunk, onStatusChange } = {}) {
 const maxConcurrency = Math.max(1, Number(splitterConfig.maxConcurrency) || 1);
 const chunks = Array.isArray(splitterConfig.chunks) ? splitterConfig.chunks : [];
 const states = new Map(chunks.map((c) => [c.slot || c.id, 'skeleton']));
 const controllers = new Map();
 const queue = [];
 let active = 0;
 const setState = (slot, st) => { states.set(slot, st); onStatusChange?.(slot, st, getStates()); };
 const getStates = () => Object.fromEntries(states.entries());
 const drain = () => {
  queue.sort((a, b) => a.priority - b.priority);
  while (active < maxConcurrency && queue.length) {
   const job = queue.shift();
   if (states.get(job.slot) === 'running' || states.get(job.slot) === 'ready') continue;
   const ac = new AbortController();
   controllers.set(job.slot, ac);
   active++;
   setState(job.slot, 'running');
   Promise.resolve()
    .then(() => onRunChunk?.(job.slot, { signal: ac.signal, reason: job.reason }))
    .then(() => { if (!ac.signal.aborted) setState(job.slot, 'ready'); })
    .catch(() => { setState(job.slot, ac.signal.aborted ? 'aborted' : 'error'); })
    .finally(() => { active--; controllers.delete(job.slot); drain(); });
  }
 };
 const enqueue = (slot, reason = 'manual') => {
  const def = chunks.find((c) => (c.slot || c.id) === slot);
  if (!def || states.get(slot) === 'running' || queue.some((q) => q.slot === slot)) return;
  setState(slot, 'queued');
  queue.push({ slot, priority: Number(def.priority) || 9, reason });
  drain();
 };
 return {
  start() {
   for (const c of chunks) {
    const slot = c.slot || c.id;
    const type = typeof c.trigger === 'string' ? c.trigger : c.trigger?.type || 'immediate';
    if (type === 'immediate') enqueue(slot, 'immediate');
    else if (type === 'idle') {
     const run = () => { if (states.get(slot) === 'skeleton') enqueue(slot, 'idle'); };
     if (typeof globalThis.requestIdleCallback === 'function') globalThis.requestIdleCallback(run, { timeout: c.trigger?.timeoutMs || 2000 });
     else setTimeout(run, c.trigger?.timeoutMs || 1500);
    }
   }
  },
  triggerViewport(slot) { if (states.get(slot) === 'skeleton') enqueue(slot, 'viewport'); },
  triggerInteraction(slot) { if (states.get(slot) === 'skeleton') enqueue(slot, 'interaction'); },
  trigger: enqueue,
  cancel(slot) {
   controllers.get(slot)?.abort();
   const idx = queue.findIndex((q) => q.slot === slot);
   if (idx !== -1) queue.splice(idx, 1);
   setState(slot, 'aborted');
   onCancelChunk?.(slot);
  },
  cancelAll() {
   queue.length = 0;
   for (const [slot, ac] of controllers) { ac.abort(); setState(slot, 'aborted'); onCancelChunk?.(slot); }
   controllers.clear();
  },
  reset() { for (const c of chunks) setState(c.slot || c.id, 'skeleton'); },
  getStates,
 };
}
