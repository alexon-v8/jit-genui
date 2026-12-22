import { renderSlotDesigner } from './slot-designer.js?v=5';
import { renderModelPicker } from './model-picker.js?v=5';
import { renderAgentGraph } from './agent-graph.js?v=5';
import { runInBrowserAudit, renderTestConsole } from './test-console.js?v=5';
import { buildZip, downloadZip } from './exporter.js?v=5';
import { mountSandboxed, sanitizeHtml, sanitizeCss } from '../runtime/sandbox.js?v=5';
import { compileSlots, parseQueryConfig } from '../runtime/morph.js?v=5';
import { createInferenceEngine, synthesizeDesignGrammar } from '../runtime/inference.js?v=5';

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

const RUNTIME_FILES = [
  'hud.js',
  'inference.js',
  'morph.js',
  'orchestrator.js',
  'sandbox.js',
  'splitter.js',
  'store.js',
  'validator.js',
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
      html: sanitizeHtml(`${html}<script>window.__xss=true</script><img src="javascript:alert(1)">`),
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

function renderActiveTab() {
  const slotsPanel = document.getElementById('tab-slots');
  const modelsPanel = document.getElementById('tab-models');
  const agentsPanel = document.getElementById('tab-agents');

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

async function exportProjectZip() {
  const files = [];

  // Bundle root index.html if available
  const rootIndex = await fetchTextIfExists('../../index.html');
  if (rootIndex !== null) {
    files.push({ path: 'index.html', content: rootIndex });
  }

  // Bundle all in-memory seed files under seed/
  for (const [relPath, content] of Object.entries(workspaceState.files)) {
    files.push({ path: `seed/${relPath}`, content });
  }

  // Bundle dev/runtime/*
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

export { workspaceState, loadTemplate, renderPreview, exportProjectZip, buildZip, createInferenceEngine };
