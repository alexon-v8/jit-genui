#!/usr/bin/env node
/**
 * JIT-genUI Pre-Deployment Test Runner (Phase 3)
 * Zero dependencies — uses Node.js (>=20) built-in modules ONLY:
 * fs, path, url, crypto, vm.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import vm from 'node:vm';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

const { sanitizeHtml, sanitizeUrl, sanitizeCss, buildCspMeta, generateNonce } = await import(
  pathToFileURL(path.join(ROOT_DIR, 'dev/runtime/sandbox.js')).href
);
const { validateChunk, validateWithRepair } = await import(
  pathToFileURL(path.join(ROOT_DIR, 'dev/runtime/validator.js')).href
);
const { sliceMarkdownByHeading, resolveJsonPointer, resolveRawRefs, createCoherenceReceipt } = await import(
  pathToFileURL(path.join(ROOT_DIR, 'dev/runtime/splitter.js')).href
);
const { createInferenceEngine, parseHuggingFaceRef } = await import(
  pathToFileURL(path.join(ROOT_DIR, 'dev/runtime/inference.js')).href
);
const { compileSlots, parseQueryConfig, evaluateBudget } = await import(
  pathToFileURL(path.join(ROOT_DIR, 'dev/runtime/morph.js')).href
);
const { parseSseStream } = await import(
  pathToFileURL(path.join(ROOT_DIR, 'dev/runtime/streamer.js')).href
);
const { buildZip, crc32 } = await import(
  pathToFileURL(path.join(ROOT_DIR, 'dev/studio/exporter.js')).href
);

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8'));
}

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function walkFiles(dirPath) {
  const results = [];
  if (!fs.existsSync(dirPath)) return results;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

const results = [];

async function runCheck(suite, name, fn) {
  const start = performance.now();
  try {
    await fn();
    results.push({ suite, name, passed: true, ms: Math.round(performance.now() - start), detail: 'OK' });
  } catch (err) {
    results.push({
      suite,
      name,
      passed: false,
      ms: Math.round(performance.now() - start),
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const config = readJson('dev/tests/test.config.json');
const securitySuite = readJson('dev/tests/security.suite.json');
const contractsSuite = readJson('dev/tests/contracts.suite.json');
const personasSuite = readJson('dev/tests/personas.suite.json');
const resilienceSuite = readJson('dev/tests/resilience.suite.json');

const modelHtml = readText('seed/model.html');
const contentMd = readText('seed/raw/content.md');
const dataJson = readJson('seed/raw/data.json');
const assetsJson = readJson('seed/raw/assets.json');
const contractJson = readJson('seed/contract.json');
const metaJson = readJson('seed/meta.json');
const i18nJson = readJson('seed/i18n.json');
const budgetJson = readJson('seed/budget.json');
const providerJson = readJson('seed/provider.json');
const variantsJson = readJson('seed/variants.json');
const defaultAiJson = readJson('dev/AIs/default.json');

// ---------------------------------------------------------------------------
// 1. SECURITY SUITE
// ---------------------------------------------------------------------------
await runCheck('security', 'Reflected XSS query params neutralized', () => {
  for (const q of securitySuite.reflectedXssQueries) {
    const parsed = parseQueryConfig(q);
    assert(parsed.seedUrl === null, `Unsafe seedUrl accepted for ${q}`);
    assert(!parsed.modelId || !/[<>]/.test(parsed.modelId), `Unsafe modelId accepted for ${q}`);
    const { html } = sanitizeHtml(`<div data-role="${q}">${q}</div>`);
    assert(!/<script|onerror\s*=|onload\s*=|javascript:/i.test(html), `XSS survived sanitizeHtml: ${html}`);
  }
});

await runCheck('security', 'Indirect prompt-injection payloads stripped', () => {
  for (const payload of securitySuite.promptInjectionPayloads) {
    const compiled = compileSlots({
      modelHtml,
      contentMd: `# Aarav Nair\n\n${payload}\n\n## Selected Work\n\n### Test\n${payload}`,
      data: dataJson,
      meta: metaJson,
      i18n: i18nJson,
      context: { theme: 'light', lang: 'en' },
      activeModelId: 'offline-deterministic-v1',
    });
    for (const slotHtml of Object.values(compiled.slots)) {
      const sanitized = sanitizeHtml(slotHtml);
      assert(!/<script\b|<iframe\b|onerror\s*=|javascript:|vbscript:/i.test(sanitized.html), `Payload leaked: ${payload}`);
    }
  }
});

await runCheck('security', 'External CSS url() / @import exfiltration stripped', () => {
  for (const css of securitySuite.cssExfiltrationVectors) {
    const cleaned = sanitizeCss(css);
    assert(!/@import|evil\.example\.com|expression\s*\(/i.test(cleaned), `CSS vector leaked: ${cleaned}`);
  }
});

await runCheck('security', 'Untrusted / disallowed model URLs rejected', () => {
  const allowed = new Set(config.allowedModelHosts || []);
  for (const url of securitySuite.untrustedModelUrls) {
    const hf = parseHuggingFaceRef(url);
    assert(!hf.valid, `Untrusted model URL accepted by parseHuggingFaceRef: ${url}`);
    if (url.startsWith('https://') || url.startsWith('http://')) {
      const parsed = new URL(url);
      assert(!allowed.has(parsed.hostname), `Expected ${url} to be outside allowedModelHosts`);
    } else {
      const q = parseQueryConfig(`?model=${encodeURIComponent(url)}`);
      assert(q.modelId === null, `Disallowed model URL accepted by parseQueryConfig: ${url}`);
    }
  }
});

await runCheck('security', 'Secret-leak & raw HTML scanner across seed/dev', () => {
  const compiledPatterns = securitySuite.secretPatterns.map((p) => ({
    name: p.name,
    re: new RegExp(p.regex),
  }));
  for (const dir of config.scanDirs) {
    for (const filePath of walkFiles(path.join(ROOT_DIR, dir))) {
      const text = fs.readFileSync(filePath, 'utf8');
      for (const { name, re } of compiledPatterns) {
        assert(!re.test(text), `Secret leak (${name}) detected in ${path.relative(ROOT_DIR, filePath)}`);
      }
      const rel = path.relative(ROOT_DIR, filePath);
      if (rel.startsWith(`seed${path.sep}`) && (filePath.endsWith('.md') || filePath.endsWith('.html'))) {
        assert(!/<script\b/i.test(text), `Forbidden <script> tag in ${rel}`);
      }
    }
  }
});

await runCheck('security', 'Dynamic CSP nonce & vm sandbox smoke check', () => {
  const nonce = generateNonce();
  const meta = buildCspMeta(nonce);
  assert(meta.includes(`'nonce-${nonce}'`), 'CSP meta missing nonce');
  const hash = crypto.createHash('sha256').update(nonce).digest('hex');
  assert(hash.length === 64, 'crypto SHA-256 check failed');
  const vmResult = vm.runInNewContext('1 + 1', {});
  assert(vmResult === 2, 'vm isolation check failed');
});

await runCheck('security', 'Freeform XSS stream sanitized while keeping safe style/HTML', () => {
  const hostile = securitySuite.freeformXssStream;
  const { html, stripped } = sanitizeHtml(hostile);
  const cleanedCssOnly = sanitizeCss('a { background: url(https://evil.test/leak); color: #38bdf8; }');

  // Every hostile vector must be neutralized
  assert(!/<script\b/i.test(html), `Script tag survived sanitizeHtml: ${html}`);
  assert(!/\bonerror\s*=/i.test(html), `onerror handler survived sanitizeHtml: ${html}`);
  assert(!/javascript:/i.test(html), `javascript: link survived sanitizeHtml: ${html}`);
  assert(!/https:\/\/evil\.test\/leak/i.test(html), `CSS url() leak survived sanitizeHtml: ${html}`);
  assert(!/https:\/\/evil\.test\/leak/i.test(cleanedCssOnly), `CSS url() leak survived sanitizeCss: ${cleanedCssOnly}`);
  assert(!/@import/i.test(html), `CSS @import survived sanitizeHtml: ${html}`);

  // Safe <style> and HTML must be preserved
  assert(html.includes('<style>') && html.includes('color: #e2e8f0'), 'Safe <style> rules were lost');
  assert(html.includes('<h1>Safe Title</h1>'), 'Safe heading HTML was lost');
  assert(html.includes('Clean freeform content preserved.'), 'Safe paragraph HTML was lost');
  assert(cleanedCssOnly.includes('color: #38bdf8'), 'Safe CSS declaration was lost');
  assert(stripped.length >= 3, `Expected multiple stripped records, got ${stripped.length}`);
});

// ---------------------------------------------------------------------------
// 2. CONTRACTS SUITE
// ---------------------------------------------------------------------------
const engine = createInferenceEngine({
  defaultAiConfig: defaultAiJson,
  providerConfig: providerJson,
  seedData: { contentMd, data: dataJson, assets: assetsJson, meta: metaJson, i18n: i18nJson },
});

await runCheck('contracts', 'All 4 slots x 3 archetypes pass seed/contract.json', async () => {
  const receipt = createCoherenceReceipt('hero', '<h1>Aarav Nair</h1><p>Local-first</p>', {
    maxTokens: config.thresholds.coherenceMaxTokens,
  });
  assert(receipt.tokenCount <= config.thresholds.coherenceMaxTokens, 'Coherence receipt exceeded token cap');

  for (const variant of variantsJson.variants) {
    for (const slot of contractsSuite.slots) {
      const res = await engine.generateChunk({
        slotName: slot,
        markdown: sliceMarkdownByHeading(contentMd, 'selected-work') || contentMd,
        data: dataJson,
        assets: assetsJson,
        meta: metaJson,
        i18n: i18nJson,
        context: { theme: 'light' },
        archetype: variant.id,
        variantConfig: variant,
        coherenceReceipt: receipt,
        fallbackHtml: '<p>fallback</p>',
      });
      const check = validateChunk(slot, res.html, contractJson, assetsJson);
      assert(check.valid, `Contract failed for ${variant.id}/${slot}: ${check.issues.join('; ')}`);
    }
  }
});

await runCheck('contracts', 'Unverified asset URL rejected by validator.js', () => {
  const check = validateChunk('hero', contractsSuite.unverifiedAssetSample, { requireVerifiedAssets: true }, assetsJson);
  assert(!check.valid, 'Expected unverified asset URL to fail validation');
});

await runCheck('contracts', 'Splitter Markdown & JSON Pointer slicing', () => {
  const mdSlice = sliceMarkdownByHeading(contentMd, 'selected-work');
  assert(mdSlice.toLowerCase().includes('jit-genui'), 'Markdown heading slice missing content');
  const ptr = resolveJsonPointer(dataJson, '#/profile/name');
  assert(typeof ptr === 'string' && ptr.length > 0, `Unexpected JSON pointer result: ${ptr}`);
  const refs = resolveRawRefs(['content.md#selected-work', 'data.json#/projects'], {
    contentMd,
    data: dataJson,
    assets: assetsJson,
  });
  assert(refs.slices.length === 2, 'resolveRawRefs did not return 2 slices');
});

// ---------------------------------------------------------------------------
// 3. PERSONAS SUITE
// ---------------------------------------------------------------------------
for (const persona of personasSuite.cases) {
  await runCheck('personas', persona.label, async () => {
    const prevNav = globalThis.navigator;
    try {
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          language: persona.context.lang || 'en',
          deviceMemory: persona.navigator.deviceMemory,
          hardwareConcurrency: persona.navigator.hardwareConcurrency,
          connection: { saveData: persona.navigator.saveData },
        },
        configurable: true,
      });
      const budgetResult = evaluateBudget(budgetJson);
      assert(
        budgetResult.degraded === persona.expectDegraded,
        `Expected degraded=${persona.expectDegraded}, got ${budgetResult.degraded}`
      );
    } finally {
      if (prevNav !== undefined) {
        Object.defineProperty(globalThis, 'navigator', { value: prevNav, configurable: true });
      }
    }

    if (persona.query) {
      const q = parseQueryConfig(persona.query);
      assert(!q.modelId || !/javascript:/i.test(q.modelId), 'Hostile query modelId leaked');
    }

    const compiled = compileSlots({
      modelHtml,
      contentMd,
      data: dataJson,
      meta: metaJson,
      i18n: i18nJson,
      context: persona.context,
      activeModelId: 'offline-deterministic-v1',
    });
    assert(!/<script\b|onerror\s*=/i.test(compiled.slots.hero), 'Persona hero output contained unsafe markup');
  });
}

// ---------------------------------------------------------------------------
// 4. RESILIENCE SUITE
// ---------------------------------------------------------------------------
await runCheck('resilience', 'Inference timeout -> static-fallback', async () => {
  const controller = new AbortController();
  controller.abort();
  const res = await engine.generateChunk({
    slotName: 'hero',
    markdown: contentMd,
    data: dataJson,
    assets: assetsJson,
    meta: metaJson,
    i18n: i18nJson,
    context: { theme: 'light' },
    signal: controller.signal,
    fallbackHtml: '<section><h1>Static Fallback</h1><p>Offline safe.</p></section>',
  });
  assert(res.fellBack === true && res.html.includes('Static Fallback'), 'Aborted inference did not fall back');
});

await runCheck('resilience', 'Corrupt unclosed HTML -> single repair pass + static fallback', () => {
  const corrupt = resilienceSuite.cases.find((c) => c.id === 'corrupt-html-repair-and-fallback').corruptHtml;
  let repairCalls = 0;
  const res = validateWithRepair(
    'hero',
    corrupt,
    contractJson,
    assetsJson,
    () => {
      repairCalls++;
      return '<div>still missing required h1</div>';
    },
    '<section><h1>Safe Fallback</h1><p>Recovered.</p></section>'
  );
  assert(repairCalls === 1, `Expected 1 repair call, got ${repairCalls}`);
  assert(res.fellBack === true && res.html.includes('Safe Fallback'), 'Did not fall back after failed repair');
});

await runCheck('resilience', 'Offline / no-WebGPU -> local-deterministic downgrade', async () => {
  const offlineEngine = createInferenceEngine({
    defaultAiConfig: defaultAiJson,
    providerConfig: providerJson,
    seedData: { contentMd, data: dataJson, assets: assetsJson, meta: metaJson, i18n: i18nJson },
  });
  offlineEngine.setProviderOverride({ mode: 'huggingface', hfRef: 'example-org/offline-model' });
  const res = await offlineEngine.generateChunk({
    slotName: 'hero',
    markdown: contentMd,
    data: dataJson,
    assets: assetsJson,
    meta: metaJson,
    i18n: i18nJson,
    context: { theme: 'light' },
    fallbackHtml: '<p>fallback</p>',
  });
  assert(res.provider === 'local-deterministic' && res.html.includes('<h1>'), 'Did not downgrade to local-deterministic');
});

await runCheck('resilience', 'SSE parser: split data lines + ```html fence + preamble', async () => {
  const sseCase = resilienceSuite.cases.find((c) => c.id === 'sse-chunked-fence-parser');
  const encoder = new TextEncoder();
  const fullPayload = [
    `data: ${JSON.stringify({ choices: [{ delta: { content: sseCase.preamble } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: sseCase.htmlBody.slice(0, 42) } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: sseCase.htmlBody.slice(42) } }] })}\n\n`,
    `data: ${JSON.stringify({ choices: [{ delta: { content: sseCase.epilogue } }] })}\n\n`,
    'data: [DONE]\n\n',
  ].join('');

  // Deliberately split SSE data lines across arbitrary byte boundaries
  const wireChunks = [];
  for (let i = 0; i < fullPayload.length; i += 17) {
    wireChunks.push(encoder.encode(fullPayload.slice(i, i + 17)));
  }

  const stream = new ReadableStream({
    async start(controller) {
      for (const chunk of wireChunks) {
        await new Promise((r) => setTimeout(r, 1));
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });

  const response = new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream' },
  });

  let finalChunk = null;
  let telemetryFinal = null;
  for await (const chunk of parseSseStream(response, {
    onTelemetry: (t) => {
      if (t.done) telemetryFinal = t;
    },
  })) {
    finalChunk = chunk;
  }

  assert(finalChunk !== null, 'parseSseStream yielded no chunks');
  assert(finalChunk.cleaned === sseCase.htmlBody, `Unexpected cleaned HTML: ${finalChunk.cleaned}`);
  assert(!finalChunk.cleaned.includes('<your data>'), 'Preamble leaked into cleaned HTML');
  assert(!finalChunk.cleaned.includes('```'), 'Markdown fence leaked into cleaned HTML');
  assert(finalChunk.tokens > 0, `Expected positive token count, got ${finalChunk.tokens}`);
  assert(finalChunk.elapsedMs > 0, `Expected positive elapsedMs, got ${finalChunk.elapsedMs}`);
  assert(telemetryFinal && telemetryFinal.tokens > 0 && telemetryFinal.elapsedMs > 0, 'Final telemetry metrics missing');
});

await runCheck('resilience', 'Validator: advisory warns without dropping vs strict enforces contract', () => {
  const advCase = resilienceSuite.cases.find((c) => c.id === 'advisory-vs-strict-validator');
  const creativeHtml = advCase.creativeHtml;
  let advisoryRepairCalls = 0;

  const advisoryResult = validateWithRepair(
    'hero',
    creativeHtml,
    contractJson,
    assetsJson,
    () => {
      advisoryRepairCalls++;
      return '<section><h1>Repaired</h1><p>Replaced</p></section>';
    },
    '<section><h1>Fallback</h1><p>Dropped</p></section>',
    { enforcement: 'advisory' }
  );

  assert(advisoryResult.enforcement === 'advisory', 'Expected advisory enforcement mode');
  assert(advisoryResult.valid === true, 'Advisory mode should not fail validation');
  assert(advisoryResult.fellBack === false, 'Advisory mode must not fall back');
  assert(advisoryRepairCalls === 0, 'Advisory mode must not invoke repairFn');
  assert(advisoryResult.html === creativeHtml, 'Advisory mode must preserve creative freeform HTML');
  assert(advisoryResult.warnings.length > 0, 'Advisory mode should log contract warnings');

  const strictCheck = validateChunk('hero', creativeHtml, contractJson, assetsJson, { enforcement: 'strict' });
  assert(strictCheck.enforcement === 'strict', 'Expected strict enforcement mode');
  assert(strictCheck.valid === false, 'Strict mode must reject HTML missing required hero selectors');
  assert(strictCheck.issues.length > 0, 'Strict mode must report contract issues');
});

await runCheck('resilience', 'Exporter ZIP: signatures & CRC-32 match for local + central headers', () => {
  const zipCase = resilienceSuite.cases.find((c) => c.id === 'exporter-zip-crc32');
  const entryBytes = fs.readFileSync(path.join(ROOT_DIR, zipCase.entryPath));
  const expectedCrc = crc32(entryBytes);
  const zipBytes = buildZip([{ path: zipCase.entryPath, content: entryBytes }]);
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);

  // Local file header signature (0x04034b50)
  const localSig = view.getUint32(0, true);
  assert(localSig === 0x04034b50, `Invalid local header signature: 0x${localSig.toString(16)}`);
  const localCrc = view.getUint32(14, true);
  const localCompSize = view.getUint32(18, true);
  const localUncompSize = view.getUint32(22, true);
  const localNameLen = view.getUint16(26, true);
  const localExtraLen = view.getUint16(28, true);
  assert(localCrc === expectedCrc, `Local header CRC mismatch: 0x${localCrc.toString(16)} !== 0x${expectedCrc.toString(16)}`);
  assert(localCompSize === entryBytes.length && localUncompSize === entryBytes.length, 'Local header size mismatch');

  // Central directory header signature (0x02014b50)
  const centralOffset = 30 + localNameLen + localExtraLen + localCompSize;
  const centralSig = view.getUint32(centralOffset, true);
  assert(centralSig === 0x02014b50, `Invalid central header signature: 0x${centralSig.toString(16)}`);
  const centralCrc = view.getUint32(centralOffset + 16, true);
  const centralNameLen = view.getUint16(centralOffset + 28, true);
  const centralExtraLen = view.getUint16(centralOffset + 30, true);
  const centralCommentLen = view.getUint16(centralOffset + 32, true);
  assert(centralCrc === expectedCrc, `Central header CRC mismatch: 0x${centralCrc.toString(16)} !== 0x${expectedCrc.toString(16)}`);

  // End of Central Directory signature (0x06054b50)
  const eocdOffset = centralOffset + 46 + centralNameLen + centralExtraLen + centralCommentLen;
  const eocdSig = view.getUint32(eocdOffset, true);
  assert(eocdSig === 0x06054b50, `Invalid EOCD signature: 0x${eocdSig.toString(16)}`);
  assert(view.getUint16(eocdOffset + 10, true) === 1, 'Expected 1 entry in EOCD');
  assert(view.getUint32(eocdOffset + 16, true) === centralOffset, 'EOCD central directory offset mismatch');
});

// ---------------------------------------------------------------------------
// SUMMARY TABLE & EXIT CODE
// ---------------------------------------------------------------------------
const failed = results.filter((r) => !r.passed);
console.log('\nJIT-genUI Pre-Deployment Test Results');
console.log('=====================================');
for (const r of results) {
  const status = r.passed ? 'PASS' : 'FAIL';
  console.log(`[${status}] (${r.suite.padEnd(10)}) ${r.name} — ${r.ms}ms${r.passed ? '' : ` :: ${r.detail}`}`);
}
console.log('-------------------------------------');
console.log(`Total: ${results.length} | Passed: ${results.length - failed.length} | Failed: ${failed.length}\n`);

process.exit(failed.length > (config.thresholds?.maxFailCount ?? 0) ? 1 : 0);
