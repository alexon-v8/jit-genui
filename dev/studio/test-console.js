import { sanitizeHtml, sanitizeCss } from '../runtime/sandbox.js';
import { validateChunk } from '../runtime/validator.js';
import { compileSlots, parseQueryConfig, evaluateBudget } from '../runtime/morph.js';

function addResult(results, category, name, pass, detail) {
  results.push({
    id: `${category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${results.length + 1}`,
    category,
    name,
    pass: Boolean(pass),
    detail: String(detail || ''),
  });
}

function safeJsonParse(raw, fallback = null) {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * Run in-browser security, contract, persona, and resilience audit
 * against the current in-memory Studio workspaceState.
 * @param {object} workspaceState
 * @returns {{ passed: number, failed: number, total: number, results: Array<object> }}
 */
export function runInBrowserAudit(workspaceState) {
  const results = [];
  const files = workspaceState?.files || {};

  const modelHtml = files['model.html'] || '';
  const coverHtml = files['cover.html'] || '';
  const fallbackHtml = files['fallback.html'] || '';
  const tokensCss = files['tokens.css'] || '';
  const contract = safeJsonParse(files['contract.json'], {});
  const budget = safeJsonParse(files['budget.json'], {});
  const assets = safeJsonParse(files['raw/assets.json'], null);
  const splitter = safeJsonParse(files['splitter.json'], {});
  const contentMd = files['raw/content.md'] || '';
  const rawData = safeJsonParse(files['raw/data.json'], {});

  // 1. Security checks (XSS, CSS injection, script tags)
  const sanitizedModel = sanitizeHtml(modelHtml);
  const hasScriptInModel = /<script\b/i.test(modelHtml);
  addResult(
    results,
    'Security',
    'model.html free of <script> tags',
    !hasScriptInModel && !/<script\b/i.test(sanitizedModel),
    hasScriptInModel ? 'Found <script> tag in model.html' : 'No <script> tags detected'
  );

  const sanitizedCss = sanitizeCss(tokensCss);
  const hasUnsafeCss = /expression\s*\(|javascript:|@import/i.test(tokensCss);
  addResult(
    results,
    'Security',
    'tokens.css free of unsafe CSS directives',
    !hasUnsafeCss && sanitizedCss.length >= 0,
    hasUnsafeCss ? 'Detected unsafe CSS directive (expression/javascript:/@import)' : 'CSS passed sanitizeCss()'
  );

  const xssProbe = '<div onclick="alert(1)"><script>alert(1)</script><img src="javascript:alert(1)">Hello</div>';
  const cleanedProbe = sanitizeHtml(xssProbe);
  const xssBlocked = !/<script|onclick|javascript:/i.test(cleanedProbe);
  addResult(
    results,
    'Security',
    'XSS probe neutralized by sanitizeHtml()',
    xssBlocked,
    xssBlocked ? 'Stripped <script>, onclick, and javascript: URL' : `Leaked: ${cleanedProbe}`
  );

  // 2. Contract checks (every compiled slot vs contract.json)
  let compiled = { slots: {}, usedFallback: false };
  try {
    compiled = compileSlots({
      modelHtml,
      contentMd,
      data: rawData,
      assets,
      splitter,
      contract,
    });
  } catch (err) {
    addResult(results, 'Contract', 'compileSlots() execution', false, err?.message || String(err));
  }

  const slotEntries = Object.entries(compiled.slots || {});
  if (slotEntries.length === 0) {
    addResult(
      results,
      'Contract',
      'Compiled slots present',
      false,
      'No data-morph-slot anchors compiled from model.html'
    );
  } else {
    for (const [slotName, slotHtml] of slotEntries) {
      const check = validateChunk(slotName, slotHtml, contract || {}, assets);
      addResult(
        results,
        'Contract',
        `Slot "${slotName}" contract validation`,
        check.valid,
        check.valid
          ? 'Passed all contract & asset checks'
          : (check.errors || []).join('; ') || 'Validation failed'
      );
    }
  }

  // 3. Persona checks (budget & hostile query)
  const budgetEval = evaluateBudget(budget || {});
  addResult(
    results,
    'Persona',
    'Budget evaluation',
    Boolean(budgetEval && typeof budgetEval.degraded === 'boolean'),
    `degraded=${budgetEval?.degraded}, reasons=${(budgetEval?.reasons || []).join(',') || 'none'}`
  );

  const hostileQuery = '?persona=<script>alert(1)</script>&model=https://evil.example/hack.gguf';
  const parsedHostile = parseQueryConfig(hostileQuery);
  const querySanitized =
    !/<script/i.test(String(parsedHostile?.persona || '')) &&
    !/evil\.example/i.test(String(parsedHostile?.model || ''));
  addResult(
    results,
    'Persona',
    'Hostile query parameters rejected',
    querySanitized,
    querySanitized
      ? 'Hostile persona/model query params neutralized'
      : `Unsafe query accepted: ${JSON.stringify(parsedHostile)}`
  );

  // 4. Resilience checks (cover size & fallback presence)
  const coverBytes = new TextEncoder().encode(coverHtml).length;
  const coverOk = coverBytes <= 15360;
  addResult(
    results,
    'Resilience',
    'cover.html under 15KB budget',
    coverOk,
    `${coverBytes} bytes (limit 15360)`
  );

  const hasFallback = Boolean(fallbackHtml.trim() || modelHtml.trim());
  addResult(
    results,
    'Resilience',
    'Fallback HTML available',
    hasFallback,
    fallbackHtml.trim() ? 'fallback.html present' : 'Using model.html as fallback'
  );

  const passed = results.filter((r) => r.pass).length;
  const failed = results.length - passed;
  return {
    passed,
    failed,
    total: results.length,
    results,
  };
}

/**
 * Render audit results into the bottom drawer container.
 * @param {HTMLElement} container
 * @param {{ passed: number, failed: number, total: number, results: Array<object> }} audit
 */
export function renderTestConsole(container, audit) {
  if (!container) return;
  const summary = audit || { passed: 0, failed: 0, total: 0, results: [] };
  const allPass = summary.failed === 0 && summary.total > 0;

  container.innerHTML = '';

  const header = document.createElement('div');
  header.style.cssText =
    'display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-bottom:1px solid #30363d;font-size:12px;font-weight:600;';
  const badgeColor = allPass ? '#3fb950' : '#f85149';
  header.innerHTML = `
    <span>In-Browser Security &amp; Contract Audit</span>
    <span style="color:${badgeColor};">${summary.passed}/${summary.total} Passed (${summary.failed} Failed)</span>
  `;
  container.appendChild(header);

  const list = document.createElement('div');
  list.style.cssText = 'display:flex;flex-direction:column;gap:4px;padding:8px 12px;overflow-y:auto;max-height:180px;';

  for (const item of summary.results) {
    const row = document.createElement('div');
    row.style.cssText =
      'display:grid;grid-template-columns:64px 86px 1fr 1fr;gap:8px;align-items:center;padding:4px 8px;border-radius:4px;background:#0d1117;border:1px solid #30363d;font-size:12px;';
    const statusSpan = document.createElement('span');
    statusSpan.textContent = item.pass ? 'PASS' : 'FAIL';
    statusSpan.style.cssText = `font-weight:700;color:${item.pass ? '#3fb950' : '#f85149'};`;

    const catSpan = document.createElement('span');
    catSpan.textContent = item.category;
    catSpan.style.cssText = 'color:#8b949e;font-family:ui-monospace,monospace;';

    const nameSpan = document.createElement('span');
    nameSpan.textContent = item.name;
    nameSpan.style.cssText = 'color:#e6edf3;';

    const detailSpan = document.createElement('span');
    detailSpan.textContent = item.detail;
    detailSpan.style.cssText = 'color:#8b949e;font-family:ui-monospace,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    detailSpan.title = item.detail;

    row.append(statusSpan, catSpan, nameSpan, detailSpan);
    list.appendChild(row);
  }

  container.appendChild(list);
}
