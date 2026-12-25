/**
 * JIT-genUI Runtime — Streaming Engine & Chunk Buffer
 * Zero dependencies, zero build step, vanilla ES2022.
 *
 * Handles:
 * - Unwrapping markdown fences (```html / ```) BEFORE slicing at the first real HTML tag
 * - Structural boundary detection (</style>, </header>, </section>, </html>)
 * - Fast throttle (~120ms) for token tickers & slow debounce/boundary flush (~500ms) for iframe srcdoc
 * - Split-chunk UTF-8 SSE stream parsing (OpenAI-compatible Ollama / LM Studio / proxy / BYOK)
 * - Async-generator adapter for WebGPU callback-driven token streams
 */

/**
 * Matches the first real HTML root or block opening tag (case-insensitive).
 * Intentionally excludes arbitrary angle brackets such as "<your data>" in model preambles.
 */
export const REAL_HTML_START_RE =
  /(?:<!doctype|<html|<head|<style|<body|<main|<header|<section|<div)(?=[\s>/]|$)/i;

const STRUCTURAL_BOUNDARY_RE = /<\/(?:style|header|section|html)\s*>/i;

/**
 * Unwraps leading ```html / ``` (and trailing ```) markdown fences FIRST,
 * then slices at the first real HTML root/block tag.
 */
export function cleanStreamOutput(raw) {
  const input = String(raw ?? '');
  if (!input) return '';

  let text = input.trim();
  if (!text) return '';

  // 1. Unwrap markdown code fences FIRST
  const leadingFence = text.match(/^```(?:html|htm)?[ \t]*\r?\n?/i);
  if (leadingFence) {
    text = text.slice(leadingFence[0].length);
    text = text.replace(/\r?\n?```[ \t]*$/, '');
  } else {
    const embeddedFence = text.match(
      /```(?:html|htm)?[ \t]*\r?\n?([\s\S]*?)(?:\r?\n?```|$)/i
    );
    if (embeddedFence && REAL_HTML_START_RE.test(embeddedFence[1])) {
      text = embeddedFence[1];
    }
  }

  // Strip any stray trailing fence marker still present mid-stream
  text = text.replace(/\r?\n?```[ \t]*$/, '');

  // 2. Slice at the first real HTML root/block tag (NOT naive first "<")
  const match = text.match(REAL_HTML_START_RE);
  if (match && typeof match.index === 'number') {
    return text.slice(match.index).trim();
  }

  return text.trim();
}

/**
 * Returns true if a streamed delta crosses a structural HTML boundary
 * suitable for an immediate iframe srcdoc flush.
 */
export function hasStructuralBoundary(delta) {
  return STRUCTURAL_BOUNDARY_RE.test(String(delta ?? ''));
}

/**
 * Lightweight token estimate (~4 chars per token).
 */
export function estimateTokens(text) {
  const clean = String(text ?? '').trim();
  if (!clean) return 0;
  return Math.max(1, Math.ceil(clean.length / 4));
}

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Throttles a high-frequency token ticker callback (default ~120ms).
 * Delivers leading call immediately and guarantees trailing call with latest args.
 */
export function throttleStreamCallback(fn, intervalMs = 120) {
  if (typeof fn !== 'function') {
    const noop = () => {};
    noop.flush = () => {};
    noop.cancel = () => {};
    return noop;
  }

  let lastRun = 0;
  let timer = null;
  let pendingArgs = null;

  function invoke(args) {
    lastRun = nowMs();
    pendingArgs = null;
    fn(...args);
  }

  const throttled = function (...args) {
    const elapsed = nowMs() - lastRun;
    if (lastRun === 0 || elapsed >= intervalMs) {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      invoke(args);
      return;
    }

    pendingArgs = args;
    if (!timer) {
      const remaining = Math.max(0, intervalMs - elapsed);
      timer = setTimeout(() => {
        timer = null;
        if (pendingArgs) invoke(pendingArgs);
      }, remaining);
    }
  };

  throttled.flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingArgs) invoke(pendingArgs);
  };

  throttled.cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    pendingArgs = null;
  };

  return throttled;
}

/**
 * Slow debounce + structural-boundary flush controller for iframe srcdoc patching.
 * Flushes when:
 * 1) First time cleanedHtml.length >= minChars (fast initial paint),
 * 2) delta contains a structural boundary (</style>, </header>, </section>, </html>),
 * 3) debounceMs elapses after the most recent push, or
 * 4) flush(cleanedHtml) is called explicitly.
 */
export function createIframeFlushController({
  onFlush,
  debounceMs = 500,
  minChars = 250,
} = {}) {
  let timer = null;
  let hasFlushedInitial = false;
  let lastHtml = '';
  let lastFlushedHtml = '';

  function clearTimer() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function emit(html, reason) {
    const content = typeof html === 'string' ? html : lastHtml;
    if (!content || content === lastFlushedHtml) return false;
    lastFlushedHtml = content;
    hasFlushedInitial = true;
    if (typeof onFlush === 'function') {
      onFlush(content, { reason, length: content.length });
    }
    return true;
  }

  function push(cleanedHtml, delta = '') {
    lastHtml = String(cleanedHtml ?? '');
    if (!lastHtml) return false;

    const hitInitial = !hasFlushedInitial && lastHtml.length >= minChars;
    const hitBoundary = hasStructuralBoundary(delta);

    if (hitInitial || hitBoundary) {
      clearTimer();
      return emit(lastHtml, hitBoundary ? 'boundary' : 'initial');
    }

    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      emit(lastHtml, 'debounce');
    }, debounceMs);
    return false;
  }

  function flush(cleanedHtml) {
    clearTimer();
    if (typeof cleanedHtml === 'string') {
      lastHtml = cleanedHtml;
    }
    return emit(lastHtml, 'manual');
  }

  function reset() {
    clearTimer();
    hasFlushedInitial = false;
    lastHtml = '';
    lastFlushedHtml = '';
  }

  return { push, flush, reset };
}

function buildChunkPayload(delta, raw, startedAt) {
  const cleaned = cleanStreamOutput(raw);
  const elapsedMs = Math.max(0, Math.round(nowMs() - startedAt));
  const tokens = estimateTokens(raw);
  const tokensPerSec = elapsedMs > 0 ? Number(((tokens / elapsedMs) * 1000).toFixed(1)) : 0;
  const isBoundary = hasStructuralBoundary(delta);

  return {
    delta,
    raw,
    cleaned,
    tokens,
    elapsedMs,
    tokensPerSec,
    isBoundary,
    toString() {
      return this.cleaned;
    },
  };
}

/**
 * Parses an OpenAI-compatible SSE stream (text/event-stream).
 * Safely handles split UTF-8 byte sequences and SSE lines split across chunks.
 */
export async function* parseSseStream(
  response,
  { signal = null, onTelemetry = null, onChunk = null } = {}
) {
  if (!response?.body?.getReader) {
    throw new Error('Response body is not readable as a stream');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const startedAt = nowMs();
  let buffer = '';
  let raw = '';
  let doneBySentinel = false;

  const extractDelta = (evt) => {
    const content = evt?.choices?.[0]?.delta?.content;
    if (typeof content === 'string') return content;
    const text = evt?.choices?.[0]?.text;
    if (typeof text === 'string') return text;
    return '';
  };

  try {
    while (true) {
      if (signal?.aborted) {
        const abortErr = signal.reason instanceof Error
          ? signal.reason
          : new Error('Stream aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
      } else {
        buffer += decoder.decode(value, { stream: true });
      }

      const lines = buffer.split(/\r?\n/);
      buffer = done ? '' : (lines.pop() || '');

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        if (payload === '[DONE]') {
          doneBySentinel = true;
          break;
        }

        let evt;
        try {
          evt = JSON.parse(payload);
        } catch {
          // Ignore malformed/partial SSE JSON payloads
          continue;
        }

        const delta = extractDelta(evt);
        if (!delta) continue;

        raw += delta;
        const chunk = buildChunkPayload(delta, raw, startedAt);
        if (typeof onTelemetry === 'function') {
          onTelemetry({
            tokens: chunk.tokens,
            elapsedMs: chunk.elapsedMs,
            tokensPerSec: chunk.tokensPerSec,
            chars: chunk.cleaned.length,
            done: false,
          });
        }
        if (typeof onChunk === 'function') {
          onChunk(chunk);
        }
        yield chunk;
      }

      if (done || doneBySentinel) break;
    }

    if (typeof onTelemetry === 'function') {
      const elapsedMs = Math.max(0, Math.round(nowMs() - startedAt));
      const tokens = estimateTokens(raw);
      onTelemetry({
        tokens,
        elapsedMs,
        tokensPerSec: elapsedMs > 0 ? Number(((tokens / elapsedMs) * 1000).toFixed(1)) : 0,
        chars: cleanStreamOutput(raw).length,
        done: true,
      });
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore release errors
    }
  }
}

/**
 * Async-generator adapter for WebGPU callback-driven token streams.
 * Usage:
 *   const stream = createCallbackStream({ signal, onTelemetry });
 *   model.generate({ onToken: (tok) => stream.push(tok) }).then(() => stream.end(), (e) => stream.abort(e));
 *   for await (const chunk of stream.iterate()) { ... }
 */
export function createCallbackStream({ signal = null, onTelemetry = null } = {}) {
  const startedAt = nowMs();
  const queue = [];
  let waiters = [];
  let ended = false;
  let failure = null;
  let raw = '';

  function wakeAll() {
    const current = waiters;
    waiters = [];
    for (const resolve of current) resolve();
  }

  function push(delta) {
    if (ended || failure) return;
    if (typeof delta !== 'string' || !delta) return;
    queue.push(delta);
    wakeAll();
  }

  function end() {
    if (ended || failure) return;
    ended = true;
    wakeAll();
  }

  function abort(err) {
    if (ended || failure) return;
    failure = err instanceof Error ? err : new Error(String(err || 'Stream aborted'));
    wakeAll();
  }

  const onAbort = () => {
    const err = signal?.reason instanceof Error
      ? signal.reason
      : new Error('Stream aborted');
    err.name = 'AbortError';
    abort(err);
  };

  if (signal) {
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  }

  async function* iterate() {
    try {
      while (true) {
        if (queue.length > 0) {
          const delta = queue.shift();
          raw += delta;
          const chunk = buildChunkPayload(delta, raw, startedAt);
          if (typeof onTelemetry === 'function') {
            onTelemetry({
              tokens: chunk.tokens,
              elapsedMs: chunk.elapsedMs,
              tokensPerSec: chunk.tokensPerSec,
              chars: chunk.cleaned.length,
              done: false,
            });
          }
          yield chunk;
          continue;
        }

        if (failure) throw failure;
        if (ended) break;

        await new Promise((resolve) => waiters.push(resolve));
      }

      if (typeof onTelemetry === 'function') {
        const elapsedMs = Math.max(0, Math.round(nowMs() - startedAt));
        const tokens = estimateTokens(raw);
        onTelemetry({
          tokens,
          elapsedMs,
          tokensPerSec: elapsedMs > 0 ? Number(((tokens / elapsedMs) * 1000).toFixed(1)) : 0,
          chars: cleanStreamOutput(raw).length,
          done: true,
        });
      }
    } finally {
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  return { push, end, abort, iterate };
}
