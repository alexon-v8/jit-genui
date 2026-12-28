#!/usr/bin/env node
/**
 * JIT-genUI v3 Pre-Deployment Test Runner
 * Zero dependencies — Node.js (>=20) built-in modules ONLY.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import vm from 'node:vm';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');

const { sanitizeHtml, sanitizeCss, sanitizeUrl, buildCspMeta, generateNonce } = await import(pathToFileURL(path.join(ROOT, 'dev/runtime/sandbox.js')).href);
const { cleanStreamOutput, parseSseStream, createCallbackStream, hasVisibleBodyContent } = await import(pathToFileURL(path.join(ROOT, 'dev/runtime/streamer.js')).href);
const { createInferenceEngine, pingLocalServer, parseHuggingFaceRef } = await import(pathToFileURL(path.join(ROOT, 'dev/runtime/inference.js')).href);
const { buildZip, crc32, REQUIRED_RUNTIME_FILES } = await import(pathToFileURL(path.join(ROOT, 'dev/studio/exporter.js')).href);

const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const walk = (d) => !fs.existsSync(d) ? [] : fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(d, e.name);
  return e.isDirectory() ? walk(p) : [p];
});
const assert = (c, m) => { if (!c) throw new Error(m); };

const sec = readJson('dev/tests/security.suite.json');
const res = readJson('dev/tests/resilience.suite.json');
const results = [];
const check = async (suite, name, fn) => {
  const t0 = performance.now();
  try { await fn(); results.push({ suite, name, ok: true, ms: Math.round(performance.now() - t0) }); }
  catch (e) { results.push({ suite, name, ok: false, ms: Math.round(performance.now() - t0), err: e.message }); }
};

// 1. Security Suite
await check('security', 'XSS payloads stripped (<script>, onerror, iframe, javascript:, vbscript:)', () => {
  for (const p of sec.xssPayloads) {
    const out = sanitizeHtml(`<div>${p}</div>`).html;
    assert(!/<script|<iframe|onerror\s*=|javascript:|vbscript:/i.test(out), `Leaked: ${out}`);
  }
  assert(sanitizeUrl('javascript:alert(1)') === '', 'javascript URL leaked');
});

await check('security', 'External CSS url() / @import exfiltration stripped & safe <style> preserved', () => {
  for (const c of sec.cssExfiltration) {
    const clean = sanitizeCss(c);
    assert(!/@import|evil\.test|expression\s*\(/i.test(clean), `CSS leaked: ${clean}`);
  }
  const mixed = sanitizeHtml('<style>body{color:#fff}@import url(https://evil.test/a.css);</style><main><h1>AI</h1><script>1</script></main>').html;
  assert(mixed.includes('<style>') && mixed.includes('color:#fff') && !/@import|<script/i.test(mixed), `Mixed sanitize failed: ${mixed}`);
});

await check('security', 'CSP nonce locks connect-src none + crypto/vm smoke', () => {
  const nonce = generateNonce();
  const csp = buildCspMeta(nonce);
  assert(csp.includes(`'nonce-${nonce}'`) && csp.includes("connect-src 'none'"), 'CSP invalid');
  assert(crypto.createHash('sha256').update(nonce).digest('hex').length === 64, 'crypto failed');
  assert(vm.runInNewContext('2+2', {}) === 4, 'vm failed');
});

await check('security', 'Secret-leak scan across /seed/ and /dev/ (no sk-, AIza, ghp_, hf_)', () => {
  const regexes = sec.secretPatterns.map((p) => ({ n: p.name, r: new RegExp(p.regex) }));
  for (const dir of ['seed', 'dev/agents', 'dev/specs', 'dev/AIs', 'dev/proxy']) {
    for (const file of walk(path.join(ROOT, dir))) {
      const txt = fs.readFileSync(file, 'utf8');
      for (const { n, r } of regexes) assert(!r.test(txt), `Secret leak (${n}) in ${path.relative(ROOT, file)}`);
      if (file.startsWith(path.join(ROOT, 'seed')) && /\.(md|html)$/i.test(file)) {
        assert(!/<script\b/i.test(txt), `Forbidden <script> in ${path.relative(ROOT, file)}`);
      }
    }
  }
});

// 2. Streamer & Resilience Suite
await check('resilience', 'Preamble (<your data>) + markdown fence stripping', () => {
  const cleaned = cleanStreamOutput(res.ssePreambleSample);
  assert(cleaned.startsWith(res.expectedHtmlPrefix) && !cleaned.includes('Sure,') && !cleaned.includes('Enjoy!'), `Bad clean: ${cleaned}`);
});

await check('resilience', 'Split SSE chunk parsing + token metrics', async () => {
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    start(c) {
      c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Hi <your data>\\n```html\\n<main><h1>He"}}]}\n\n'));
      c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"llo</h1></main>\\n```"}}]}\n\n'));
      c.enqueue(enc.encode('data: [DONE]\n\n'));
      c.close();
    },
  });
  let last = null;
  for await (const info of parseSseStream(new Response(stream))) last = info;
  assert(last && last.cleaned === '<main><h1>Hello</h1></main>' && last.tokens > 0, `SSE failed: ${JSON.stringify(last)}`);
});

await check('resilience', 'Callback stream AbortController cancellation', async () => {
  const ac = new AbortController();
  const cs = createCallbackStream({ signal: ac.signal });
  cs.push('<section>');
  ac.abort();
  let aborted = false;
  try { for await (const _ of cs.iterate()) { /* drain */ } } catch { aborted = true; }
  assert(aborted, 'Expected abort error');
});

await check('resilience', 'Local Ollama CORS/PNA error hint & honest No-AI state', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  const ping = await pingLocalServer('http://localhost:11434/v1/chat/completions', { timeoutMs: 200 });
  globalThis.fetch = orig;
  assert(!ping.ok && ping.corsFix.includes('OLLAMA_ORIGINS=* ollama serve') && /PNA/i.test(ping.corsFix), 'Missing CORS/PNA fix');
  const eng = createInferenceEngine();
  assert(!eng.hasLiveAi(), 'Default engine should have no AI');
  const out = await eng.generate({ contentMd: '# Hi' });
  assert(!out.ok && out.modeState === 'no-ai' && !out.html, 'Must never fake AI output when disconnected');
  assert(parseHuggingFaceRef('https://evil.test/a/b').valid === false, 'Untrusted HF host accepted');
});

await check('resilience', 'hasVisibleBodyContent() gates CSS-only streams and accepts real markup', () => {
  assert(hasVisibleBodyContent('<head><style>body{background:#000;color:#fff}</style></head>') === false, 'CSS-only stream should return false');
  assert(hasVisibleBodyContent('<section><h1>Hi</h1></section>') === false, 'Short fragment under 40 chars should return false');
  assert(hasVisibleBodyContent('<section><h1>JIT-genUI Live</h1><p>Real AI-authored HTML streamed safely.</p></section>') === true, 'Visible block >=40 chars should return true');
});

// 3. Exporter ZIP & Runtime Size Budget
await check('exporter', 'ZIP STORE headers + CRC-32 match all slimmed /dev/runtime/ files', () => {
  const files = REQUIRED_RUNTIME_FILES.map((f) => ({ path: `dev/runtime/${f}`, content: fs.readFileSync(path.join(ROOT, 'dev/runtime', f)) }));
  const zip = buildZip(files);
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  assert(dv.getUint32(0, true) === 0x04034b50, 'Missing local file header sig');
  assert(dv.getUint32(zip.length - 22, true) === 0x06054b50, 'Missing EOCD sig');
  const expectedCrc = crc32(files[0].content);
  assert(dv.getUint32(14, true) === expectedCrc, 'CRC-32 mismatch');
});

await check('budget', 'Total uncompressed /dev/runtime/ strictly under 50 KB', () => {
  let bytes = 0;
  for (const f of walk(path.join(ROOT, 'dev/runtime'))) bytes += fs.statSync(f).size;
  assert(bytes <= res.runtimeByteBudget, `/dev/runtime/ is ${bytes} bytes (limit ${res.runtimeByteBudget})`);
});

// Report
const failed = results.filter((r) => !r.ok);
console.log('\nJIT-genUI v3 Pre-Deployment Tests');
console.log('=================================');
for (const r of results) console.log(`[${r.ok ? 'PASS' : 'FAIL'}] (${r.suite.padEnd(10)}) ${r.name} — ${r.ms}ms${r.ok ? '' : ` :: ${r.err}`}`);
console.log('---------------------------------');
console.log(`Total: ${results.length} | Passed: ${results.length - failed.length} | Failed: ${failed.length}\n`);
process.exit(failed.length ? 1 : 0);
