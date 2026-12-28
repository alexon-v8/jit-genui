async function fetchJson(url) {
 try {
  const r = await fetch(url);
  return r.ok ? await r.json() : null;
 } catch { return null; }
}
async function fetchText(url) {
 try {
  const r = await fetch(url);
  return r.ok ? await r.text() : '';
 } catch { return ''; }
}
export async function loadOrchestrationConfig(baseUrl = './dev/') {
 const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
 const [roster, routing, arbitration] = await Promise.all([
  fetchJson(`${base}specs/roster.json`),
  fetchJson(`${base}specs/routing.json`),
  fetchJson(`${base}specs/arbitration.json`),
 ]);
 if (!roster || !routing) return { mode: 'single-agent', specs: null, agents: {}, arbitration: { unloadBeforeNext: false } };
 const list = Array.isArray(roster.agents) ? roster.agents : [];
 const agents = {};
 await Promise.all(list.map(async (entry) => {
  const id = typeof entry === 'string' ? entry : entry?.id;
  if (!id) return;
  const [cfg, prompt] = await Promise.all([
   fetchJson(`${base}agents/${id}/agent.json`),
   fetchText(`${base}agents/${id}/prompt.md`),
  ]);
  if (cfg || prompt) agents[id] = { ...(cfg || {}), id, prompt };
 }));
 return Object.keys(agents).length
  ? { mode: 'multi-agent', specs: { roster, routing, arbitration }, agents, arbitration: arbitration || { unloadBeforeNext: true } }
  : { mode: 'single-agent', specs: null, agents: {}, arbitration: { unloadBeforeNext: false } };
}
export function createOrchestrator({ config = null, inference } = {}) {
 const isMulti = config?.mode === 'multi-agent' && Object.keys(config.agents || {}).length > 0;
 return {
  getMode: () => (isMulti ? 'multi-agent' : 'single-agent'),
  getPipelineForSlot(slot) {
   if (!isMulti) return [];
   const r = config.specs?.routing?.routes?.[slot] || config.specs?.routing?.[slot];
   return Array.isArray(r) ? r.filter((id) => config.agents[id]) : Object.keys(config.agents).slice(0, 1);
  },
  async run(args) {
   const pipeline = this.getPipelineForSlot(args.slotName || 'page');
   if (!isMulti || !pipeline.length) {
    const res = await inference.generate(args);
    return { ...res, mode: 'single-agent', agentUsed: 'prompt.md' };
   }
   let lastRes = null, prevHtml = '';
   for (let i = 0; i < pipeline.length; i++) {
    const agent = config.agents[pipeline[i]];
    lastRes = await inference.generate({ ...args, systemPrompt: agent.prompt || args.systemPrompt, previousOutput: prevHtml });
    prevHtml = lastRes.html || prevHtml;
    if (i < pipeline.length - 1 && config.arbitration?.unloadBeforeNext) await inference.unload?.();
   }
   return { ...lastRes, mode: 'multi-agent', agentUsed: pipeline[pipeline.length - 1] };
  },
 };
}
