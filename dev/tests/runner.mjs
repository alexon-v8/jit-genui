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
