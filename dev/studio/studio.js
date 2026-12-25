import { renderSlotDesigner } from './slot-designer.js?v=7';
import { renderModelPicker } from './model-picker.js?v=7';
import { renderAgentGraph } from './agent-graph.js?v=7';
import { renderVibeLab } from './vibe-lab.js?v=7';
import { runInBrowserAudit, renderTestConsole } from './test-console.js?v=7';
import { buildZip, downloadZip, REQUIRED_RUNTIME_FILES } from './exporter.js?v=7';
import { mountSandboxed, sanitizeHtml, sanitizeCss } from '../runtime/sandbox.js?v=7';
import { compileSlots, parseQueryConfig } from '../runtime/morph.js?v=7';
import { createInferenceEngine, synthesizeDesignGrammar } from '../runtime/inference.js?v=7';

function safeHtmlString(raw) {
  const res = sanitizeHtml(String(raw ?? ''));
  return typeof res === 'string' ? res : res?.html || '';
}

const TEMPLATE_FILES = [
  'seed.manifest.json',
  'provider.json',
  'model.html',
  'cover.html',
  'fallback.html',
  'tokens.css',
  'meta.json',
  'splitter.json',
  'contract.json',
  'state.schema.json',
  'budget.json',
  'variants.json',
  'tools.json',
  'i18n.json',
  'raw/content.md',
  'raw/data.json',
  'raw/assets.json',
];

const RUNTIME_FILES = Array.from(
  new Set([
    ...REQUIRED_RUNTIME_FILES,
    'streamer.js',
  ])
);

const DEFAULT_FALLBACK_CHAIN = [
  'local-server',
  'huggingface',
  'local-weights',
  'proxy',
  'byok',
  'local-deterministic',
  'static-fallback',
];

const workspaceState = {
  projectName: 'jit-genui-site',
  templateId: 'beginner-4-file',
  persona: 'default',
  activeTab: 'slots',
  selectedFile: 'model.html',
  mode: 'single',
  files: {},
  modelConfig: {
    repoId: '',
    localFiles: [],
    byokProvider: 'none',
    estimatedVramMb: 0,
  },
  agentConfig: {
    mode: 'single',
    unloadBeforeNext: true,
    steps: [],
  },
  vibeLab: {
    synthesisMode: 'freeform',
    vibePrompt: 'Modern dark obsidian developer landing page',
    systemPrompt:
      'Design an expressive, clean, accessible static HTML+CSS page grounded in the provided seed data. No <script>, no inline on* handlers, no external url().',
    temperature: 0.7,
    compareMode: false,
    feedback: '',
    lastRoll: { tokens: 0, tokPerSec: 0, label: 'Ready', html: '', css: '' },
    rollA: { tokens: 0, tokPerSec: 0, label: 'Idle', html: '', css: '' },
    rollB: { tokens: 0, tokPerSec: 0, label: 'Idle', html: '', css: '' },
  },
};

function safeJsonParse(raw, fallback = {}) {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function fetchTextIfExists(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function loadTemplate(templateId) {
  const base = `../templates/${templateId}/`;
  const loaded = {};
  const filesToFetch =
    templateId === 'beginner-4-file'
      ? ['seed.manifest.json', 'provider.json', 'model.html', 'raw/content.md']
      : TEMPLATE_FILES;

  await Promise.all(
    filesToFetch.map(async (relPath) => {
      const text = await fetchTextIfExists(`${base}${relPath}`);
      if (text !== null) {
        loaded[relPath] = text;
      }
    })
  );

  // Ensure minimal defaults if template files are missing
  if (!loaded['model.html']) {
    loaded['model.html'] =
      '<main>\n  <section data-morph-slot="hero"></section>\n  <section data-morph-slot="projects"></section>\n  <footer data-morph-slot="footer"></footer>\n</main>';
  }
  if (!loaded['raw/content.md']) {
    loaded['raw/content.md'] = '# JIT-genUI Site\n\n## Projects\n\n- Static-first generative UI\n\n## Contact\n\nhello@example.com\n';
  }
  if (!loaded['splitter.json']) {
    loaded['splitter.json'] = JSON.stringify(
      {
        chunks: {
          hero: { trigger: 'immediate', tokenBudget: 400, skeleton: { minHeight: '180px' } },
          projects: { trigger: 'viewport', tokenBudget: 600, skeleton: { minHeight: '220px' } },
          footer: { trigger: 'idle', tokenBudget: 200, skeleton: { minHeight: '80px' } },
        },
      },
      null,
      2
    );
  }
  if (!loaded['tokens.css']) {
    loaded['tokens.css'] = ':root {\n  --bg: #0d1117;\n  --fg: #e6edf3;\n  --accent: #58a6ff;\n}\n';
  }

  workspaceState.templateId = templateId;
  workspaceState.files = loaded;
  workspaceState.mode = templateId === 'power-multi-agent' ? 'multi' : 'single';
  workspaceState.agentConfig.mode = workspaceState.mode;

  renderAll();
}

function getSlotNames() {
  const modelHtml = workspaceState.files['model.html'] || '';
  const matches = [...modelHtml.matchAll(/data-morph-slot=["']([^"']+)["']/g)];
  const fromModel = matches.map((m) => m[1]);
  const splitter = safeJsonParse(workspaceState.files['splitter.json'], {});
  const chunks = splitter.chunks;
  const fromSplitter = Array.isArray(chunks)
    ? chunks.map((c) => c.slot || c.id).filter(Boolean)
    : Object.keys(chunks || {});
  return Array.from(new Set([...fromModel, ...fromSplitter]));
}

function renderFileTree() {
  const treeEl = document.getElementById('studio-file-tree');
  if (!treeEl) return;
  treeEl.innerHTML = '';

  const paths = Object.keys(workspaceState.files).sort();
  for (const path of paths) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'studio-tree-item' + (workspaceState.selectedFile === path ? ' is-active' : '');
    btn.textContent = path;
    btn.addEventListener('click', () => {
      workspaceState.selectedFile = path;
      renderFileTree();
      renderActiveTab();
    });
    treeEl.appendChild(btn);
  }
}

function renderChunkList() {
  const listEl = document.getElementById('studio-chunk-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const splitter = safeJsonParse(workspaceState.files['splitter.json'], { chunks: [] });
  const slots = getSlotNames();
  const findTrigger = (slotName) => {
    const chunks = splitter.chunks;
    if (Array.isArray(chunks)) {
      const entry = chunks.find((c) => (c.slot || c.id) === slotName);
      if (!entry) return 'immediate';
      return typeof entry.trigger === 'string' ? entry.trigger : entry.trigger?.type || 'immediate';
    }
    const entry = chunks?.[slotName];
    if (!entry) return 'immediate';
    return typeof entry.trigger === 'string' ? entry.trigger : entry.trigger?.type || 'immediate';
  };

  for (const slotName of slots) {
    const row = document.createElement('div');
    row.className = 'chunk-item';

    const label = document.createElement('span');
    label.textContent = `${slotName} · ${findTrigger(slotName)}`;

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'chunk-delete';
    delBtn.textContent = '×';
    delBtn.title = `Remove ${slotName}`;
    delBtn.addEventListener('click', () => {
      deleteSlot(slotName);
    });

    row.append(label, delBtn);
    listEl.appendChild(row);
  }
}

function addSlot() {
  const existing = getSlotNames();
  let idx = existing.length + 1;
  let name = `section-${idx}`;
  while (existing.includes(name)) {
    idx += 1;
    name = `section-${idx}`;
  }

  const modelHtml = workspaceState.files['model.html'] || '<main></main>';
  const insertion = `  <section data-morph-slot="${name}"></section>\n`;
  workspaceState.files['model.html'] = modelHtml.includes('</main>')
    ? modelHtml.replace('</main>', `${insertion}</main>`)
    : `${modelHtml}\n${insertion}`;

  const splitter = safeJsonParse(workspaceState.files['splitter.json'], { chunks: {} });
  splitter.chunks = splitter.chunks || {};
  splitter.chunks[name] = {
    trigger: 'viewport',
    tokenBudget: 400,
    skeleton: { minHeight: '140px' },
  };
  workspaceState.files['splitter.json'] = JSON.stringify(splitter, null, 2);

  renderAll();
}

function deleteSlot(slotName) {
  const modelHtml = workspaceState.files['model.html'] || '';
  const slotRegex = new RegExp(`\\s*<[^>]*data-morph-slot=["']${slotName}["'][^>]*>\\s*</[^>]+>\\s*`, 'g');
  workspaceState.files['model.html'] = modelHtml.replace(slotRegex, '\n');

  const splitter = safeJsonParse(workspaceState.files['splitter.json'], { chunks: {} });
  if (splitter.chunks && splitter.chunks[slotName]) {
    delete splitter.chunks[slotName];
    workspaceState.files['splitter.json'] = JSON.stringify(splitter, null, 2);
  }

  renderAll();
}

function applyPersonaModifiers(html, css) {
  const persona = workspaceState.persona;
  if (persona === 'hostile-xss') {
    return {
      html: safeHtmlString(`${html}<script>window.__xss=true</script><img src="javascript:alert(1)">`),
      css: sanitizeCss(css),
      label: 'Hostile XSS (Sanitized)',
    };
  }
  if (persona === 'engineer-dark') {
    return {
      html,
      css: `${css}\n:root { --bg: #0a0c10; --fg: #f0f6fc; --accent: #79c0ff; }`,
      label: 'Engineer Dark',
    };
  }
  if (persona === 'mobile-save-data') {
    return {
      html,
      css: `${css}\nbody { font-size: 14px; }`,
      label: 'Mobile Save-Data',
    };
  }
  if (persona === 'recruiter') {
    return {
      html,
      css,
      label: 'Recruiter',
    };
  }
  return { html, css, label: 'Default' };
}

function renderPreview() {
  const iframe = document.getElementById('studio-preview-frame');
  const telemetry = document.getElementById('studio-preview-telemetry');
  if (!iframe) return;

  const t0 = performance.now();
  const modelHtml = workspaceState.files['model.html'] || '';
  const contentMd = workspaceState.files['raw/content.md'] || '';
  const data = safeJsonParse(workspaceState.files['raw/data.json'], {});
  const assets = safeJsonParse(workspaceState.files['raw/assets.json'], null);
  const splitter = safeJsonParse(workspaceState.files['splitter.json'], {});
  const contract = safeJsonParse(workspaceState.files['contract.json'], {});
  const tokensCss = workspaceState.files['tokens.css'] || '';

  let compiledHtml = modelHtml;
  let slotCount = 0;
  try {
    const compiled = compileSlots({
      modelHtml,
      contentMd,
      data,
      assets,
      splitter,
      contract,
    });
    if (compiled && compiled.html) {
      compiledHtml = compiled.html;
    }
    slotCount = Object.keys(compiled?.slots || {}).length;
  } catch {
    compiledHtml = workspaceState.files['fallback.html'] || modelHtml;
  }

  const personaOut = applyPersonaModifiers(compiledHtml, tokensCss);
  mountSandboxed(iframe, personaOut.html, {
    css: personaOut.css,
    variantCss: workspaceState.variantCss || '',
    archetype: workspaceState.activeGrammarId || 'obsidian',
    title: workspaceState.projectName || 'JIT-genUI Preview',
  });

  const elapsed = (performance.now() - t0).toFixed(1);
  if (telemetry) {
    const label = workspaceState.activeGrammarLabel || personaOut.label;
    telemetry.textContent = `${label} · ${slotCount} slots · ${elapsed}ms`;
  }
}

function replayCover() {
  const iframe = document.getElementById('studio-preview-frame');
  const telemetry = document.getElementById('studio-preview-telemetry');
  if (!iframe) return;

  const coverHtml = workspaceState.files['cover.html'] || '<div style="padding:24px;font-family:system-ui;">Loading JIT-genUI...</div>';
  mountSandboxed(iframe, coverHtml, {
    css: workspaceState.files['tokens.css'] || '',
    title: `${workspaceState.projectName} (Cover)`,
  });
  if (telemetry) {
    telemetry.textContent = 'Cover Replay';
  }
  setTimeout(() => {
    renderPreview();
  }, 900);
}

let vibeRollCounter = 0;

function ensureVibeLabState() {
  if (!workspaceState.vibeLab) {
    workspaceState.vibeLab = {
      synthesisMode: 'freeform',
      vibePrompt: 'Modern dark obsidian developer landing page',
      systemPrompt:
        'Design an expressive, clean, accessible static HTML+CSS page grounded in the provided seed data. No <script>, no inline on* handlers, no external url().',
      temperature: 0.7,
      compareMode: false,
      feedback: '',
      lastRoll: { tokens: 0, tokPerSec: 0, label: 'Ready', html: '', css: '' },
      rollA: { tokens: 0, tokPerSec: 0, label: 'Idle', html: '', css: '' },
      rollB: { tokens: 0, tokPerSec: 0, label: 'Idle', html: '', css: '' },
    };
  }
  return workspaceState.vibeLab;
}

function compileCurrentHtml() {
  const modelHtml = workspaceState.files['model.html'] || '';
  const contentMd = workspaceState.files['raw/content.md'] || '';
  const data = safeJsonParse(workspaceState.files['raw/data.json'], {});
  const assets = safeJsonParse(workspaceState.files['raw/assets.json'], null);
  const splitter = safeJsonParse(workspaceState.files['splitter.json'], {});
  const contract = safeJsonParse(workspaceState.files['contract.json'], {});

  let compiledHtml = modelHtml;
  let slotCount = 0;
  try {
    const compiled = compileSlots({
      modelHtml,
      contentMd,
      data,
      assets,
      splitter,
      contract,
    });
    if (compiled && compiled.html) {
      compiledHtml = compiled.html;
    }
    slotCount = Object.keys(compiled?.slots || {}).length;
  } catch {
    compiledHtml = workspaceState.files['fallback.html'] || modelHtml;
  }
  return { compiledHtml, slotCount };
}

function getLiveProviderConfig() {
  const provider = safeJsonParse(workspaceState.files['provider.json'], {});
  let hasApiKey = false;
  try {
    hasApiKey = Boolean(typeof sessionStorage !== 'undefined' && sessionStorage.getItem('jit_genui_api_key'));
  } catch {
    hasApiKey = false;
  }
  const hasLive = Boolean(
    provider.localServerUrl ||
      provider.proxyEndpoint ||
      (provider.byokEndpoint && hasApiKey) ||
      provider.hfRepo ||
      workspaceState.modelConfig?.repoId
  );
  return { provider, hasLive };
}

function estimateTokenCount(text) {
  const raw = String(text || '');
  return Math.max(1, Math.round(raw.length / 4));
}

function updateRollTelemetryEl(el, text) {
  if (el) el.textContent = text;
}

function refreshVibeTabIfActive() {
  if (workspaceState.activeTab === 'vibe') {
    const vibePanel = document.getElementById('tab-vibe');
    if (vibePanel) {
      renderVibeLab(vibePanel, workspaceState, getVibeLabCallbacks());
    }
  }
}

function animateOfflineTokenStream({ targetEl, totalTokens, label, onDone }) {
  const start = performance.now();
  const steps = 6;
  let step = 0;

  const tick = () => {
    step += 1;
    const elapsedMs = Math.max(16, performance.now() - start);
    const currentTokens = Math.min(totalTokens, Math.round((totalTokens * step) / steps));
    const tokPerSec = Math.round((currentTokens / elapsedMs) * 1000);
    updateRollTelemetryEl(targetEl, `${label} · ${currentTokens} tok · ${tokPerSec} tok/s`);
    if (step < steps) {
      setTimeout(tick, 45);
    } else if (typeof onDone === 'function') {
      onDone({ tokens: totalTokens, tokPerSec });
    }
  };
  tick();
}

async function runVibeRoll(target = 'single') {
  const vibe = ensureVibeLabState();
  const key = target === 'A' ? 'rollA' : target === 'B' ? 'rollB' : 'lastRoll';
  const iframeId =
    target === 'A'
      ? 'studio-preview-frame-a'
      : target === 'B'
        ? 'studio-preview-frame-b'
        : 'studio-preview-frame';
  const telemetryId =
    target === 'A'
      ? 'studio-roll-a-telemetry'
      : target === 'B'
        ? 'studio-roll-b-telemetry'
        : 'studio-preview-telemetry';

  const iframe = document.getElementById(iframeId);
  const telemetryEl = document.getElementById(telemetryId);
  if (!iframe) return;

  vibeRollCounter += 1;
  const seed = vibeRollCounter * 17 + (target === 'B' ? 101 : target === 'A' ? 3 : 0);
  const prompt = (vibe.vibePrompt || 'Modern dark obsidian developer landing page').trim();
  const temperature = Number(vibe.temperature ?? 0.7);
  const tokensCss = workspaceState.files['tokens.css'] || '';
  const { compiledHtml } = compileCurrentHtml();
  const { provider, hasLive } = getLiveProviderConfig();

  if (hasLive) {
    const start = performance.now();
    updateRollTelemetryEl(telemetryEl, `Streaming · ${prompt.slice(0, 18)}...`);
    try {
      const engine = createInferenceEngine({
        provider: {
          ...provider,
          synthesisMode: vibe.synthesisMode || 'freeform',
          temperature,
          streaming: true,
        },
        data: safeJsonParse(workspaceState.files['raw/data.json'], {}),
      });
      if (typeof engine?.generateFreeform === 'function') {
        const res = await engine.generateFreeform({
          contentMd: workspaceState.files['raw/content.md'] || '',
          data: safeJsonParse(workspaceState.files['raw/data.json'], {}),
          assets: safeJsonParse(workspaceState.files['raw/assets.json'], null),
          modelHtml: workspaceState.files['model.html'] || '',
          vibePrompt: prompt,
          temperature,
          onToken: (chunk) => {
            const elapsedMs = Math.max(16, performance.now() - start);
            const tok = estimateTokenCount(typeof chunk === 'string' ? chunk : chunk?.raw || chunk?.cleaned || '');
            const tps = Math.round((tok / elapsedMs) * 1000);
            updateRollTelemetryEl(telemetryEl, `LIVE · ${tok} tok · ${tps} tok/s`);
          },
        });
        if (res?.ok && res.html) {
          const cleanHtml = safeHtmlString(res.html);
          const cleanCss = sanitizeCss(tokensCss);
          const label = `LIVE · ${res.modelId || res.provider || 'AI'}`;
          mountSandboxed(iframe, cleanHtml, {
            css: cleanCss,
            title: `${workspaceState.projectName || 'JIT-genUI'} (${target})`,
          });
          vibe[key] = {
            tokens: res.tokens || estimateTokenCount(cleanHtml),
            tokPerSec: res.tokensPerSec || 0,
            label,
            html: cleanHtml,
            css: cleanCss,
          };
          updateRollTelemetryEl(
            telemetryEl,
            `${label} · ${vibe[key].tokens} tok · ${vibe[key].tokPerSec} tok/s`
          );
          refreshVibeTabIfActive();
          return;
        }
      }
    } catch {
      // Fall through cleanly to offline design grammar roll below
    }
  }

  const out = synthesizeDesignGrammar({ prompt, seed });
  const cleanHtml = safeHtmlString(compiledHtml);
  const cleanCss = sanitizeCss(`${tokensCss}\n${out.css}`);
  const label = out.grammar?.label || 'Obsidian';
  const totalTokens = estimateTokenCount(`${cleanHtml}\n${out.css}`);

  if (target === 'single') {
    workspaceState.variantCss = out.css;
    workspaceState.activeGrammarId = out.grammar?.id || 'obsidian';
    workspaceState.activeGrammarLabel = label;
  }

  mountSandboxed(iframe, cleanHtml, {
    css: cleanCss,
    variantCss: out.css,
    archetype: out.grammar?.id || 'obsidian',
    title: `${workspaceState.projectName || 'JIT-genUI'} (${target})`,
  });

  vibe[key] = {
    tokens: totalTokens,
    tokPerSec: 0,
    label,
    html: cleanHtml,
    css: cleanCss,
  };

  animateOfflineTokenStream({
    targetEl: telemetryEl,
    totalTokens,
    label,
    onDone: ({ tokens, tokPerSec }) => {
      vibe[key] = {
        ...vibe[key],
        tokens,
        tokPerSec,
      };
      refreshVibeTabIfActive();
    },
  });
}

function toggleCompareMode(enabled) {
  const vibe = ensureVibeLabState();
  const next = Boolean(enabled);
  vibe.compareMode = next;

  const singleShell = document.getElementById('studio-preview-shell');
  const compareGrid = document.getElementById('studio-compare-grid');
  if (singleShell) singleShell.hidden = next;
  if (compareGrid) compareGrid.hidden = !next;

  if (next) {
    runVibeRoll('A');
    runVibeRoll('B');
  } else {
    renderPreview();
  }
  refreshVibeTabIfActive();
}

function buildStandaloneFallbackHtml({ html, css, title }) {
  const safeHtml = safeHtmlString(html);
  const safeCss = sanitizeCss(css).replace(/<\/style/gi, '<\\/style');
  const safeTitle = String(title || 'JIT-genUI Static Fallback')
    .replace(/[<>]/g, '')
    .trim();
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
${safeCss}
  </style>
</head>
<body>
${safeHtml}
</body>
</html>
`;
}

function pinFallback(source = 'single') {
  const vibe = ensureVibeLabState();
  const roll =
    source === 'A'
      ? vibe.rollA
      : source === 'B'
        ? vibe.rollB
        : vibe.lastRoll;

  const { compiledHtml } = compileCurrentHtml();
  const rawHtml = roll?.html || compiledHtml;
  const rawCss = roll?.css || `${workspaceState.files['tokens.css'] || ''}\n${workspaceState.variantCss || ''}`;
  const doc = buildStandaloneFallbackHtml({
    html: rawHtml,
    css: rawCss,
    title: `${workspaceState.projectName || 'JIT-genUI'} — Fallback`,
  });

  workspaceState.files['fallback.html'] = doc;
  const label = roll?.label || 'Current Preview';
  const sourceLabel = source === 'A' ? 'Roll A' : source === 'B' ? 'Roll B' : 'Winner';
  vibe.feedback = `Pinned ${sourceLabel} (${label}) to fallback.html (${doc.length} bytes, static & script-free).`;

  renderFileTree();
  const telemetry = document.getElementById('studio-preview-telemetry');
  if (telemetry) {
    telemetry.textContent = `Pinned ${sourceLabel} -> fallback.html`;
  }
  refreshVibeTabIfActive();
}

function getVibeLabCallbacks() {
  return {
    onChange: () => {
      renderFileTree();
      renderChunkList();
      if (!workspaceState.vibeLab?.compareMode) {
        renderPreview();
      }
    },
    onRoll: (target = 'single') => {
      runVibeRoll(target);
    },
    onToggleCompare: (enabled) => {
      toggleCompareMode(enabled);
    },
    onPinFallback: (source = 'single') => {
      pinFallback(source);
    },
  };
}

function renderActiveTab() {
  const slotsPanel = document.getElementById('tab-slots');
  const modelsPanel = document.getElementById('tab-models');
  const agentsPanel = document.getElementById('tab-agents');
  const vibePanel = document.getElementById('tab-vibe');

  const onChange = () => {
    renderFileTree();
    renderChunkList();
    renderPreview();
  };

  if (workspaceState.activeTab === 'slots' && slotsPanel) {
    renderSlotDesigner(slotsPanel, workspaceState, onChange);
  } else if (workspaceState.activeTab === 'models' && modelsPanel) {
    renderModelPicker(modelsPanel, workspaceState, onChange);
  } else if (workspaceState.activeTab === 'agents' && agentsPanel) {
    renderAgentGraph(agentsPanel, workspaceState, onChange);
  } else if (workspaceState.activeTab === 'vibe' && vibePanel) {
    ensureVibeLabState();
    renderVibeLab(vibePanel, workspaceState, getVibeLabCallbacks());
  }
}

function switchTab(tabName) {
  workspaceState.activeTab = tabName;
  const buttons = document.querySelectorAll('[data-studio-tab], [data-tab]');
  buttons.forEach((btn) => {
    const key = btn.getAttribute('data-studio-tab') || btn.getAttribute('data-tab');
    const isMatch = key === tabName;
    btn.classList.toggle('is-active', isMatch);
    btn.classList.toggle('active', isMatch);
    btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
  });

  const panels = {
    slots: document.getElementById('tab-slots'),
    models: document.getElementById('tab-models'),
    agents: document.getElementById('tab-agents'),
    vibe: document.getElementById('tab-vibe'),
  };
  Object.entries(panels).forEach(([key, el]) => {
    if (el) {
      el.hidden = key !== tabName;
      el.classList.toggle('active', key === tabName);
    }
  });

  renderActiveTab();
}

function runAuditAndOpenDrawer() {
  const drawer = document.getElementById('studio-drawer');
  const drawerBody = document.getElementById('studio-drawer-body');
  if (drawer) {
    drawer.classList.add('is-open');
  }
  const audit = runInBrowserAudit(workspaceState);
  if (drawerBody) {
    renderTestConsole(drawerBody, audit);
  }
}

function buildExportProviderJson() {
  const existing = safeJsonParse(workspaceState.files['provider.json'], {});
  const vibe = ensureVibeLabState();
  const merged = {
    engine: existing.engine || 'local-deterministic',
    activeModelId: existing.activeModelId || '',
    hfRepo: existing.hfRepo || '',
    localServerUrl: existing.localServerUrl || '',
    proxyEndpoint: existing.proxyEndpoint || '',
    byokEndpoint: existing.byokEndpoint || '',
    synthesisMode: vibe.synthesisMode || existing.synthesisMode || 'freeform',
    fallbackMode: existing.fallbackMode || 'deterministic',
    fallbackChain: Array.isArray(existing.fallbackChain) && existing.fallbackChain.length > 0
      ? existing.fallbackChain
      : DEFAULT_FALLBACK_CHAIN,
    maxTokens: existing.maxTokens ?? 1200,
    temperature: Number(vibe.temperature ?? existing.temperature ?? 0.7),
    streaming: existing.streaming !== false,
    ...existing,
  };
  // Ensure v2 Vibe Lab fields always reflect latest Studio state
  merged.synthesisMode = vibe.synthesisMode || merged.synthesisMode || 'freeform';
  merged.temperature = Number(vibe.temperature ?? merged.temperature ?? 0.7);
  merged.streaming = merged.streaming !== false;
  merged.localServerUrl = existing.localServerUrl ?? '';
  merged.fallbackChain =
    Array.isArray(existing.fallbackChain) && existing.fallbackChain.length > 0
      ? existing.fallbackChain
      : DEFAULT_FALLBACK_CHAIN;
  return JSON.stringify(merged, null, 2);
}

async function exportProjectZip() {
  const files = [];

  // Bundle root index.html if available
  const rootIndex = await fetchTextIfExists('../../index.html');
  if (rootIndex !== null) {
    files.push({ path: 'index.html', content: rootIndex });
  }

  // Bundle all in-memory seed files under seed/, ensuring v2 provider.json
  const providerContent = buildExportProviderJson();
  let wroteProvider = false;
  for (const [relPath, content] of Object.entries(workspaceState.files)) {
    if (relPath === 'provider.json') {
      files.push({ path: 'seed/provider.json', content: providerContent });
      wroteProvider = true;
    } else {
      files.push({ path: `seed/${relPath}`, content });
    }
  }
  if (!wroteProvider) {
    files.push({ path: 'seed/provider.json', content: providerContent });
  }

  // Bundle dev/runtime/* (including streamer.js via REQUIRED_RUNTIME_FILES)
  await Promise.all(
    RUNTIME_FILES.map(async (file) => {
      const content = await fetchTextIfExists(`../runtime/${file}`);
      if (content !== null) {
        files.push({ path: `dev/runtime/${file}`, content });
      }
    })
  );

  const name = (workspaceState.projectName || 'jit-genui-site').replace(/[^a-zA-Z0-9._-]+/g, '-');
  downloadZip(`${name}.zip`, files);
}

function renderAll() {
  renderFileTree();
  renderChunkList();
  renderActiveTab();
  renderPreview();
}

function wireEvents() {
  const nameInput = document.getElementById('studio-project-name');
  if (nameInput) {
    workspaceState.projectName = nameInput.value || 'jit-genui-site';
    nameInput.addEventListener('input', () => {
      workspaceState.projectName = nameInput.value || 'jit-genui-site';
    });
  }

  const templateSelect = document.getElementById('studio-template');
  if (templateSelect) {
    templateSelect.addEventListener('change', () => {
      loadTemplate(templateSelect.value);
    });
  }

  const personaSelect = document.getElementById('studio-persona');
  if (personaSelect) {
    personaSelect.addEventListener('change', () => {
      workspaceState.persona = personaSelect.value;
      renderPreview();
    });
  }

  const addChunkBtn = document.getElementById('studio-add-chunk');
  if (addChunkBtn) {
    addChunkBtn.addEventListener('click', addSlot);
  }

  const replayBtn = document.getElementById('studio-replay-cover');
  if (replayBtn) {
    replayBtn.addEventListener('click', replayCover);
  }

  const auditBtn = document.getElementById('studio-run-audit');
  if (auditBtn) {
    auditBtn.addEventListener('click', runAuditAndOpenDrawer);
  }

  const exportBtn = document.getElementById('studio-export-zip');
  if (exportBtn) {
    exportBtn.addEventListener('click', exportProjectZip);
  }

  const drawerToggle = document.getElementById('studio-drawer-toggle');
  const drawer = document.getElementById('studio-drawer');
  if (drawerToggle && drawer) {
    drawerToggle.addEventListener('click', () => {
      const isOpen = drawer.classList.toggle('is-open');
      drawer.classList.toggle('collapsed', !isOpen);
      drawerToggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });
  }

  document.querySelectorAll('[data-studio-tab], [data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(btn.getAttribute('data-studio-tab') || btn.getAttribute('data-tab'));
    });
  });

  // Activity rail audit & explorer collapse buttons
  const railAuditBtn = document.getElementById('studio-rail-audit');
  if (railAuditBtn) {
    railAuditBtn.addEventListener('click', runAuditAndOpenDrawer);
  }
  const toggleSidebarBtn = document.getElementById('studio-toggle-sidebar');
  const sidebarEl = document.getElementById('studio-sidebar');
  if (toggleSidebarBtn && sidebarEl) {
    toggleSidebarBtn.addEventListener('click', () => {
      sidebarEl.classList.toggle('is-collapsed');
    });
  }

  // Preview viewport switcher (Desktop / Tablet / Mobile)
  const previewShell = document.getElementById('studio-preview-shell');
  document.querySelectorAll('[data-vp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-vp]').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      if (previewShell) {
        previewShell.style.width = btn.getAttribute('data-vp') || '100%';
      }
    });
  });

  // Compare preview top Pin buttons
  const pinATopBtn = document.getElementById('studio-pin-a-top');
  if (pinATopBtn) {
    pinATopBtn.addEventListener('click', () => pinFallback('A'));
  }
  const pinBTopBtn = document.getElementById('studio-pin-b-top');
  if (pinBTopBtn) {
    pinBTopBtn.addEventListener('click', () => pinFallback('B'));
  }

  // Inline Antigravity Agent Prompt dock (generative design grammar + Undo)
  const agentForm = document.getElementById('studio-agent-form');
  const agentInput = document.getElementById('studio-agent-input');
  const agentUndo = document.getElementById('studio-agent-undo');
  let promptSeed = 1;
  let previousTokensCss = null;

  if (agentForm && agentInput) {
    agentForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = agentInput.value.trim();
      if (!text) return;
      previousTokensCss = workspaceState.files['tokens.css'] || '';
      promptSeed += 1;
      const out = synthesizeDesignGrammar({ prompt: text, seed: promptSeed });
      workspaceState.variantCss = out.css;
      workspaceState.activeGrammarId = out.grammar.id;
      workspaceState.activeGrammarLabel = out.grammar.label;
      workspaceState.files['tokens.css'] = `${previousTokensCss}\n/* Prompt: ${text.replace(/\*\//g, '')} (${out.grammar.label}) */\n${out.css}`;
      if (agentUndo) agentUndo.hidden = false;
      renderAll();
      agentInput.value = '';
    });
  }
  if (agentUndo) {
    agentUndo.addEventListener('click', () => {
      if (previousTokensCss !== null) {
        workspaceState.files['tokens.css'] = previousTokensCss;
        workspaceState.variantCss = '';
        workspaceState.activeGrammarId = '';
        workspaceState.activeGrammarLabel = '';
        previousTokensCss = null;
        agentUndo.hidden = true;
        renderAll();
      }
    });
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    const query = parseQueryConfig();
    if (query?.persona) {
      workspaceState.persona = query.persona;
    }
    wireEvents();
    const templateSelect = document.getElementById('studio-template');
    const initialTemplate = templateSelect?.value || 'beginner-4-file';
    loadTemplate(initialTemplate);
  });
}

export {
  workspaceState,
  loadTemplate,
  renderPreview,
  runVibeRoll,
  toggleCompareMode,
  pinFallback,
  exportProjectZip,
  buildZip,
  createInferenceEngine,
};
