/**
 * JIT-genUI Runtime — Splitter & Chunk Scheduler
 * Zero dependencies, zero build step, vanilla ES2022.
 */

const DEFAULT_MAX_TOKENS = 50;
const DEFAULT_IDLE_TIMEOUT_MS = 2500;
const DEFAULT_CHUNK_TIMEOUT_MS = 8000;

/**
 * Converts a Markdown heading string into a normalized URL-friendly slug.
 * Example: "Selected Work!" -> "selected-work"
 */
function slugifyHeading(text) {
  return String(text ?? '')
    .toLowerCase()
    .trim()
    .replace(/[`*_~]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Strips HTML tags and normalizes whitespace to plain text.
 */
function htmlToPlainText(html) {
  return String(html ?? '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Conservative token count estimator: max(whitespace words, ceil(chars / 4)).
 */
function estimateTokens(text) {
  const clean = String(text ?? '').trim();
  if (!clean) return 0;
  const wordCount = clean.split(/\s+/).filter(Boolean).length;
  const charEstimate = Math.ceil(clean.length / 4);
  return Math.max(wordCount, charEstimate);
}

/**
 * Truncates text so estimateTokens(result) <= maxTokens.
 */
function clampToTokenBudget(text, maxTokens) {
  const limit = Math.max(1, Number(maxTokens) || DEFAULT_MAX_TOKENS);
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (estimateTokens(clean) <= limit) return clean;

  const maxChars = limit * 4;
  const words = clean.split(' ');
  const kept = [];
  for (const word of words) {
    const candidate = kept.length ? `${kept.join(' ')} ${word}` : word;
    if (kept.length + 1 <= limit && candidate.length <= maxChars) {
      kept.push(word);
    } else {
      break;
    }
  }
  if (kept.length === 0) {
    return clean.slice(0, maxChars).trim();
  }
  return kept.join(' ').trim();
}

/**
 * Extracts the section under a matching Markdown heading (case-insensitive,
 * slugified match) up to the next heading of equal or higher level.
 * Returns empty string if not found.
 */
export function sliceMarkdownByHeading(markdown, heading) {
  if (typeof markdown !== 'string' || !markdown.trim()) return '';
  const targetSlug = slugifyHeading(heading);
  const targetRaw = String(heading ?? '').trim().toLowerCase();
  if (!targetSlug && !targetRaw) return '';

  const lines = markdown.split(/\r?\n/);
  let startIndex = -1;
  let matchLevel = 0;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(/^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
    if (!match) continue;

    const level = match[1].length;
    const titleText = match[2].trim();
    const titleSlug = slugifyHeading(titleText);

    if (
      titleSlug === targetSlug ||
      titleText.toLowerCase() === targetRaw
    ) {
      startIndex = i;
      matchLevel = level;
      break;
    }
  }

  if (startIndex === -1) return '';

  let endIndex = lines.length;
  for (let i = startIndex + 1; i < lines.length; i++) {
    const match = lines[i].match(/^(#{1,6})\s+/);
    if (match && match[1].length <= matchLevel) {
      endIndex = i;
      break;
    }
  }

  return lines.slice(startIndex, endIndex).join('\n').trim();
}

/**
 * Resolves RFC 6901 JSON Pointer strings like "/profile", "#/projects/0",
 * handling ~1 (/) and ~0 (~) escapes. Returns undefined if missing.
 */
export function resolveJsonPointer(obj, pointer) {
  if (obj === null || obj === undefined) return undefined;
  if (typeof pointer !== 'string') return undefined;

  let normalized = pointer.trim();
  if (normalized.startsWith('#')) {
    normalized = normalized.slice(1);
    if (normalized.startsWith('/')) {
      try {
        normalized = decodeURIComponent(normalized);
      } catch {
        // Keep raw pointer if URI decoding fails.
      }
    }
  }

  if (normalized === '') return obj;
  if (!normalized.startsWith('/')) return undefined;

  const segments = normalized
    .slice(1)
    .split('/')
    .map((seg) => seg.replace(/~1/g, '/').replace(/~0/g, '~'));

  let current = obj;
  for (const segment of segments) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(segment)) return undefined;
      const idx = Number(segment);
      if (idx >= current.length) return undefined;
      current = current[idx];
    } else if (typeof current === 'object') {
      if (!Object.prototype.hasOwnProperty.call(current, segment)) {
        return undefined;
      }
      current = current[segment];
    } else {
      return undefined;
    }
  }

  return current;
}

/**
 * Resolves an array of rawRefs like ["content.md#aarav-nair", "data.json#/projects"]
 * against { contentMd, data, assets }.
 * Returns { slices: Array<{ ref, value }>, markdown: string, dataSlice: any }.
 */
export function resolveRawRefs(rawRefs = [], sources = {}) {
  const { contentMd = '', data = undefined, assets = undefined } = sources || {};
  const refs = Array.isArray(rawRefs) ? rawRefs : [];
  const slices = [];
  const markdownParts = [];
  const dataEntries = [];

  for (const rawRef of refs) {
    if (typeof rawRef !== 'string' || !rawRef.trim()) continue;
    const ref = rawRef.trim();
    const hashIdx = ref.indexOf('#');
    const filePart = (hashIdx === -1 ? ref : ref.slice(0, hashIdx)).toLowerCase();
    const fragPart = hashIdx === -1 ? '' : ref.slice(hashIdx + 1);

    let value;

    if (
      filePart.endsWith('content.md') ||
      filePart.endsWith('.md') ||
      (filePart === '' && fragPart && !fragPart.startsWith('/'))
    ) {
      value = fragPart ? sliceMarkdownByHeading(contentMd, fragPart) : String(contentMd || '');
      if (typeof value === 'string' && value.trim()) {
        markdownParts.push(value);
      }
    } else if (
      filePart.endsWith('data.json') ||
      (filePart === '' && fragPart.startsWith('/'))
    ) {
      value = fragPart ? resolveJsonPointer(data, fragPart) : data;
      if (value !== undefined) {
        dataEntries.push({ ref, fragPart, value });
      }
    } else if (filePart.endsWith('assets.json')) {
      value = fragPart ? resolveJsonPointer(assets, fragPart) : assets;
      if (value !== undefined) {
        dataEntries.push({ ref, fragPart, value });
      }
    } else if (filePart.endsWith('.json')) {
      const target = sources?.[filePart] ?? data;
      value = fragPart ? resolveJsonPointer(target, fragPart) : target;
      if (value !== undefined) {
        dataEntries.push({ ref, fragPart, value });
      }
    }

    slices.push({ ref, value });
  }

  let dataSlice;
  if (dataEntries.length === 1) {
    dataSlice = dataEntries[0].value;
  } else if (dataEntries.length > 1) {
    dataSlice = {};
    for (const entry of dataEntries) {
      const key = entry.fragPart
        ? entry.fragPart.replace(/^\/+/, '').replace(/\//g, '.')
        : entry.ref;
      dataSlice[key] = entry.value;
    }
  }

  return {
    slices,
    markdown: markdownParts.join('\n\n'),
    dataSlice,
  };
}

/**
 * Produces a compact coherence receipt capped strictly to <= maxTokens.
 * Returns { slot, heading, archetype, tone, summary, tokenCount }.
 */
export function createCoherenceReceipt(
  slotName,
  html,
  { archetype = 'editorial', tone = 'crisp', maxTokens = DEFAULT_MAX_TOKENS } = {}
) {
  const limit = Math.max(1, Number(maxTokens) || DEFAULT_MAX_TOKENS);
  const rawHtml = String(html ?? '');

  // Extract first heading text if present
  const headingMatch = rawHtml.match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
  const rawHeading = headingMatch ? htmlToPlainText(headingMatch[1]) : String(slotName ?? '');

  // Strip heading out when building summary body so we don't duplicate
  const bodyHtml = headingMatch
    ? rawHtml.replace(headingMatch[0], ' ')
    : rawHtml;
  const plainBody = htmlToPlainText(bodyHtml);

  const safeSlot = String(slotName ?? '').trim().slice(0, 32);
  const safeArchetype = String(archetype || 'editorial').trim().slice(0, 24);
  const safeTone = String(tone || 'crisp').trim().slice(0, 24);

  // Reserve a small token budget for heading and keep summary strictly within remaining limit
  const headingBudget = Math.max(1, Math.min(12, Math.floor(limit * 0.35)));
  const heading = clampToTokenBudget(rawHeading, headingBudget);
  const headingTokens = estimateTokens(heading);

  const summaryBudget = Math.max(1, limit - headingTokens);
  const summarySource = plainBody || rawHeading || safeSlot;
  const summary = clampToTokenBudget(summarySource, summaryBudget);

  const combinedText = `${heading} ${summary}`.trim();
  const tokenCount = Math.min(limit, estimateTokens(combinedText));

  return {
    slot: safeSlot,
    heading,
    archetype: safeArchetype,
    tone: safeTone,
    summary,
    tokenCount,
  };
}

/**
 * Priority-queued chunk scheduler with trigger support (immediate, viewport,
 * interaction, idle), per-job AbortController cancellation, and coherence
 * receipt propagation along dependsOn edges.
 */
export function createChunkScheduler({
  splitterConfig = {},
  onRunChunk,
  onCancelChunk,
  onStatusChange,
} = {}) {
  const maxConcurrency = Math.max(1, Number(splitterConfig?.maxConcurrency) || 1);
  const defaultTimeoutMs = Math.max(200, Number(splitterConfig?.defaultTimeoutMs) || DEFAULT_CHUNK_TIMEOUT_MS);
  const coherenceMaxTokens = Math.max(1, Number(splitterConfig?.coherenceMaxTokens) || DEFAULT_MAX_TOKENS);
  const chunkDefs = Array.isArray(splitterConfig?.chunks) ? splitterConfig.chunks : [];

  const chunks = new Map();
  const states = new Map();
  const receipts = new Map();
  const controllers = new Map();
  const pendingReasons = new Map();
  const idleHandles = new Map();
  const observers = new Map();
  const queue = [];

  let activeCount = 0;
  let started = false;

  for (const def of chunkDefs) {
    const slotName = def?.slot || def?.id || def?.name;
    if (!slotName) continue;
    chunks.set(slotName, {
      ...def,
      slot: slotName,
      priority: Number.isFinite(def?.priority) ? def.priority : 100,
      dependsOn: Array.isArray(def?.dependsOn) ? def.dependsOn.slice() : [],
      trigger: def?.trigger || { type: 'immediate' },
    });
    states.set(slotName, 'skeleton');
  }

  function setState(slotName, nextState, meta = {}) {
    if (!states.has(slotName)) return;
    const prev = states.get(slotName);
    states.set(slotName, nextState);
    if (typeof onStatusChange === 'function' && (prev !== nextState || meta.force)) {
      try {
        onStatusChange(slotName, nextState, { previous: prev, ...meta });
      } catch {
        // Never let status listener break scheduling
      }
    }
  }

  function clearIdleTimer(slotName) {
    const handle = idleHandles.get(slotName);
    if (!handle) return;
    if (handle.kind === 'ric' && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(handle.id);
    } else if (handle.kind === 'timeout') {
      clearTimeout(handle.id);
    }
    idleHandles.delete(slotName);
  }

  function clearObserver(slotName) {
    const observer = observers.get(slotName);
    if (observer && typeof observer.disconnect === 'function') {
      observer.disconnect();
    }
    observers.delete(slotName);
  }

  function areDependenciesReady(def) {
    if (!def.dependsOn || def.dependsOn.length === 0) return true;
    for (const dep of def.dependsOn) {
      if (!chunks.has(dep)) continue;
      const st = states.get(dep);
      if (st === 'skeleton' || st === 'queued' || st === 'running') {
        return false;
      }
    }
    return true;
  }

  function collectUpstreamReceipts(def) {
    const map = {};
    for (const dep of def.dependsOn || []) {
      if (receipts.has(dep)) {
        map[dep] = receipts.get(dep);
      }
    }
    const lastDep = def.dependsOn && def.dependsOn.length
      ? def.dependsOn[def.dependsOn.length - 1]
      : null;
    const primary = lastDep && receipts.has(lastDep)
      ? receipts.get(lastDep)
      : (Object.values(map)[0] || null);
    return { receipts: map, coherenceReceipt: primary };
  }

  function sortQueue() {
    queue.sort((a, b) => {
      const defA = chunks.get(a);
      const defB = chunks.get(b);
      return (defA?.priority ?? 100) - (defB?.priority ?? 100);
    });
  }

  function enqueue(slotName, reason = 'manual') {
    const def = chunks.get(slotName);
    if (!def) return false;
    const current = states.get(slotName);
    if (current === 'ready' || current === 'running' || current === 'queued') {
      return false;
    }

    clearIdleTimer(slotName);
    pendingReasons.set(slotName, reason);

    if (!areDependenciesReady(def)) {
      // Wait for upstream dependency completion before queueing
      return false;
    }

    queue.push(slotName);
    sortQueue();
    setState(slotName, 'queued', { reason });
    pump();
    return true;
  }

  function wakeDependents(completedSlot) {
    for (const [slotName, def] of chunks.entries()) {
      if (!pendingReasons.has(slotName)) continue;
      if (states.get(slotName) !== 'skeleton') continue;
      if (def.dependsOn.includes(completedSlot) && areDependenciesReady(def)) {
        enqueue(slotName, pendingReasons.get(slotName));
      }
    }
  }

  function runJob(slotName) {
    const def = chunks.get(slotName);
    if (!def) return;

    const controller = new AbortController();
    controllers.set(slotName, controller);
    activeCount += 1;

    const reason = pendingReasons.get(slotName) || 'manual';
    const upstream = collectUpstreamReceipts(def);
    setState(slotName, 'running', { reason });

    let timeoutId = null;
    const timeoutMs = Number(def.timeoutMs) || defaultTimeoutMs;
    if (timeoutMs > 0) {
      timeoutId = setTimeout(() => {
        if (controllers.get(slotName) === controller && !controller.signal.aborted) {
          controller.abort(new Error(`Chunk "${slotName}" timed out after ${timeoutMs}ms`));
        }
      }, timeoutMs);
    }

    const finalize = () => {
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (controllers.get(slotName) === controller) {
        controllers.delete(slotName);
      }
      activeCount = Math.max(0, activeCount - 1);
      pump();
    };

    Promise.resolve()
      .then(() => {
        if (controller.signal.aborted) {
          const err = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }
        if (typeof onRunChunk !== 'function') {
          return { html: '' };
        }
        return onRunChunk(slotName, {
          chunk: def,
          reason,
          signal: controller.signal,
          coherenceReceipt: upstream.coherenceReceipt,
          upstreamReceipts: upstream.receipts,
        });
      })
      .then((result) => {
        if (controller.signal.aborted) {
          setState(slotName, 'aborted', { reason: 'aborted' });
          wakeDependents(slotName);
          return;
        }

        if (result && result.receipt) {
          receipts.set(slotName, result.receipt);
        } else if (result && typeof result.html === 'string' && result.html.trim()) {
          receipts.set(
            slotName,
            createCoherenceReceipt(slotName, result.html, {
              archetype: result.archetype || 'editorial',
              tone: result.tone || 'crisp',
              maxTokens: coherenceMaxTokens,
            })
          );
        }

        setState(slotName, 'ready', { reason });
        wakeDependents(slotName);
      })
      .catch((error) => {
        if (controller.signal.aborted || error?.name === 'AbortError') {
          setState(slotName, 'aborted', { reason: 'aborted', error });
        } else {
          setState(slotName, 'error', { reason, error });
        }
        wakeDependents(slotName);
      })
      .finally(finalize);
  }

  function pump() {
    while (activeCount < maxConcurrency && queue.length > 0) {
      const nextSlot = queue.shift();
      const state = states.get(nextSlot);
      if (state !== 'queued') continue;
      runJob(nextSlot);
    }
  }

  function scheduleIdle(slotName, timeoutMs) {
    clearIdleTimer(slotName);
    const delay = Math.max(50, Number(timeoutMs) || DEFAULT_IDLE_TIMEOUT_MS);
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(
        () => {
          idleHandles.delete(slotName);
          enqueue(slotName, 'idle');
        },
        { timeout: delay }
      );
      idleHandles.set(slotName, { kind: 'ric', id });
    } else {
      const id = setTimeout(() => {
        idleHandles.delete(slotName);
        enqueue(slotName, 'idle');
      }, delay);
      idleHandles.set(slotName, { kind: 'timeout', id });
    }
  }

  function observeViewport(slotName, targetEl = null) {
    const def = chunks.get(slotName);
    if (!def) return null;
    clearObserver(slotName);

    const el =
      targetEl ||
      (typeof document !== 'undefined'
        ? document.querySelector(`[data-morph-slot="${slotName}"]`)
        : null);

    if (!el || typeof IntersectionObserver === 'undefined') {
      return null;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            clearObserver(slotName);
            triggerViewport(slotName);
            break;
          }
        }
      },
      { rootMargin: def.trigger?.rootMargin || '200px 0px' }
    );
    observer.observe(el);
    observers.set(slotName, observer);
    return observer;
  }

  function trigger(slotName, reason = 'manual') {
    return enqueue(slotName, reason);
  }

  function triggerViewport(slotName) {
    return enqueue(slotName, 'viewport');
  }

  function triggerInteraction(slotName) {
    return enqueue(slotName, 'interaction');
  }

  function start() {
    if (started) return;
    started = true;

    for (const [slotName, def] of chunks.entries()) {
      const type = def.trigger?.type || 'immediate';
      if (type === 'immediate') {
        enqueue(slotName, 'immediate');
      } else if (type === 'idle') {
        pendingReasons.set(slotName, 'idle');
        scheduleIdle(slotName, def.trigger?.timeoutMs);
      } else if (type === 'viewport') {
        observeViewport(slotName);
      }
      // "interaction" chunks wait for triggerInteraction(slotName)
    }
  }

  function cancel(slotName, reason = 'cancelled') {
    if (!chunks.has(slotName)) return false;
    clearIdleTimer(slotName);
    clearObserver(slotName);
    pendingReasons.delete(slotName);

    const qIdx = queue.indexOf(slotName);
    if (qIdx !== -1) {
      queue.splice(qIdx, 1);
    }

    const controller = controllers.get(slotName);
    const wasRunningOrQueued = Boolean(controller) || qIdx !== -1;

    if (controller) {
      controllers.delete(slotName);
      if (!controller.signal.aborted) {
        controller.abort(new Error(reason));
      }
    }

    if (wasRunningOrQueued) {
      setState(slotName, 'aborted', { reason });
      if (typeof onCancelChunk === 'function') {
        try {
          onCancelChunk(slotName, reason);
        } catch {
          // Ignore callback errors
        }
      }
    }

    return wasRunningOrQueued;
  }

  function cancelAll(reason = 'cancelled') {
    const cancelled = [];
    for (const slotName of chunks.keys()) {
      if (cancel(slotName, reason)) {
        cancelled.push(slotName);
      }
    }
    return cancelled;
  }

  function reset() {
    cancelAll('reset');
    queue.length = 0;
    receipts.clear();
    pendingReasons.clear();
    started = false;
    for (const slotName of chunks.keys()) {
      setState(slotName, 'skeleton', { reason: 'reset', force: false });
    }
  }

  function getStates() {
    const snapshot = {};
    for (const [slotName, state] of states.entries()) {
      snapshot[slotName] = state;
    }
    return snapshot;
  }

  function getReceipt(slotName) {
    return receipts.get(slotName) || null;
  }

  return {
    start,
    trigger,
    observeViewport,
    triggerViewport,
    triggerInteraction,
    cancel,
    cancelAll,
    reset,
    getStates,
    getReceipt,
  };
}
