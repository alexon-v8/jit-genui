function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function safeParseJson(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

const DEFAULT_AGENTS = [
  {
    id: 'planner',
    role: 'Layout & Intent Planner',
    specPath: '/dev/specs/planner.md',
    handoffOrder: 1,
    unloadBeforeNext: false,
    prompt: 'Analyze persona and budget constraints, then emit slot layout plan.'
  },
  {
    id: 'copywriter',
    role: 'Content & Copy Synthesizer',
    specPath: '/dev/specs/copywriter.md',
    handoffOrder: 2,
    unloadBeforeNext: true,
    prompt: 'Transform raw/content.md and raw/data.json into concise slot copy.'
  },
  {
    id: 'auditor',
    role: 'CSP & Contract Verifier',
    specPath: '/dev/specs/auditor.md',
    handoffOrder: 3,
    unloadBeforeNext: true,
    prompt: 'Verify output against contract.json selectors and strip unsafe HTML/CSS.'
  }
];

export function renderAgentGraph(container, state, onChange) {
  if (!container) return;
  const files = state?.files || {};
  const manifest = safeParseJson(files['seed.manifest.json'] ?? '{}', {});
  const agentConfig = state?.agentConfig || {};
  if (!agentConfig.mode) {
    agentConfig.mode = manifest.agents?.length > 1 ? 'multi' : 'single';
  }
  if (!agentConfig.specsRoot) {
    agentConfig.specsRoot = '/dev/specs/';
  }
  if (!Array.isArray(agentConfig.agents) || agentConfig.agents.length === 0) {
    agentConfig.agents =
      Array.isArray(manifest.agents) && manifest.agents.length
        ? manifest.agents
        : structuredClone(DEFAULT_AGENTS);
  }
  state.agentConfig = agentConfig;

  const isMulti = agentConfig.mode === 'multi';
  const visibleAgents = isMulti ? agentConfig.agents : agentConfig.agents.slice(0, 1);

  container.innerHTML = `
    <div class="panel-card">
      <div class="panel-card-title">
        <span>Orchestration Mode</span>
        <span class="badge badge-accent">${isMulti ? 'Multi-Agent Mode' : 'Single-Agent Beginner Mode'}</span>
      </div>
      <div class="form-grid">
        <div class="form-field">
          <label for="ag-mode">Execution Mode</label>
          <select id="ag-mode">
            <option value="single" ${!isMulti ? 'selected' : ''}>Single-Agent Beginner Mode</option>
            <option value="multi" ${isMulti ? 'selected' : ''}>Multi-Agent Mode (Sequential Handoff)</option>
          </select>
        </div>
        <div class="form-field">
          <label for="ag-specs-root">/dev/specs/ Routing Root</label>
          <input
            id="ag-specs-root"
            type="text"
            class="code-input"
            value="${escapeHtml(agentConfig.specsRoot || '/dev/specs/')}"
          />
        </div>
      </div>
    </div>

    ${visibleAgents
      .map(
        (agent, idx) => `
      <div class="panel-card" data-agent-index="${idx}">
        <div class="panel-card-title">
          <span>Step ${idx + 1}: ${escapeHtml(agent.id)} — ${escapeHtml(agent.role)}</span>
          <span class="badge">${agent.unloadBeforeNext ? 'unloadBeforeNext: true' : 'keep in VRAM'}</span>
        </div>
        <div class="form-grid" style="margin-bottom:10px;">
          <div class="form-field">
            <label>Spec Route</label>
            <input
              type="text"
              class="code-input ag-spec-input"
              data-idx="${idx}"
              value="${escapeHtml(agent.specPath || `${agentConfig.specsRoot}${agent.id}.md`)}"
            />
          </div>
          <div class="form-field">
            <label>Handoff Order</label>
            <input
              type="number"
              min="1"
              class="ag-order-input"
              data-idx="${idx}"
              value="${Number(agent.handoffOrder ?? idx + 1)}"
            />
          </div>
          <div class="form-field" style="justify-content:flex-end;">
            <label style="display:flex;align-items:center;gap:6px;cursor:pointer;">
              <input
                type="checkbox"
                class="ag-unload-input"
                data-idx="${idx}"
                ${agent.unloadBeforeNext ? 'checked' : ''}
              />
              <span>VRAM Eviction (unloadBeforeNext)</span>
            </label>
          </div>
        </div>
        <div class="form-field">
          <label>System Prompt</label>
          <textarea class="code-input ag-prompt-input" data-idx="${idx}" spellcheck="false">${escapeHtml(agent.prompt || '')}</textarea>
        </div>
      </div>
    `
      )
      .join('')}
  `;

  const syncManifest = () => {
    manifest.agentMode = agentConfig.mode;
    manifest.specsRoot = agentConfig.specsRoot;
    manifest.agents = agentConfig.agents;
    files['seed.manifest.json'] = JSON.stringify(manifest, null, 2);
    if (typeof onChange === 'function') onChange(state);
  };

  container.querySelector('#ag-mode')?.addEventListener('change', (e) => {
    agentConfig.mode = e.target.value;
    syncManifest();
    renderAgentGraph(container, state, onChange);
  });

  container.querySelector('#ag-specs-root')?.addEventListener('input', (e) => {
    agentConfig.specsRoot = e.target.value;
    syncManifest();
  });

  container.querySelectorAll('.ag-spec-input').forEach((el) => {
    el.addEventListener('input', (e) => {
      const idx = Number(e.target.dataset.idx);
      agentConfig.agents[idx].specPath = e.target.value;
      syncManifest();
    });
  });

  container.querySelectorAll('.ag-order-input').forEach((el) => {
    el.addEventListener('input', (e) => {
      const idx = Number(e.target.dataset.idx);
      agentConfig.agents[idx].handoffOrder = Number(e.target.value) || idx + 1;
      syncManifest();
    });
  });

  container.querySelectorAll('.ag-unload-input').forEach((el) => {
    el.addEventListener('change', (e) => {
      const idx = Number(e.target.dataset.idx);
      agentConfig.agents[idx].unloadBeforeNext = e.target.checked;
      syncManifest();
      renderAgentGraph(container, state, onChange);
    });
  });

  container.querySelectorAll('.ag-prompt-input').forEach((el) => {
    el.addEventListener('input', (e) => {
      const idx = Number(e.target.dataset.idx);
      agentConfig.agents[idx].prompt = e.target.value;
      syncManifest();
    });
  });
}
