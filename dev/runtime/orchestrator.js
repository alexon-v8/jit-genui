/**
 * JIT-genUI Orchestrator (Zero-dependency ES2022 module)
 *
 * Gracefully detects optional multi-agent orchestration specs (`specs/` & `agents/`)
 * and falls back cleanly to single-agent mode when absent or unreachable.
 * No hardcoded AI models, no remote CDNs, no build step.
 */

export const DEFAULT_ARBITRATION = Object.freeze({
  unloadBeforeNext: false,
  maxConcurrentModels: 1,
  maxHandoffMs: 6000,
  fallbackToSingleAgent: true,
});

function createSingleAgentFallbackConfig() {
  return {
    mode: 'single-agent',
    specs: null,
    agents: {},
    arbitration: { ...DEFAULT_ARBITRATION },
  };
}

function normalizeBaseUrl(baseUrl = './dev/') {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    return './dev/';
  }
  const trimmed = baseUrl.trim();
  return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
}

function isSafeSegment(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !value.includes('..') &&
    !value.includes('/') &&
    !value.includes('\\') &&
    /^[a-zA-Z0-9._-]+$/.test(value)
  );
}

function extractAgentNames(roster) {
  if (!roster) return [];
  const rawList = Array.isArray(roster)
    ? roster
    : Array.isArray(roster.agents)
      ? roster.agents
      : Array.isArray(roster.roster)
        ? roster.roster
        : [];

  const names = [];
  const seen = new Set();
  for (const entry of rawList) {
    const candidate =
      typeof entry === 'string'
        ? entry.trim()
        : typeof entry?.name === 'string'
          ? entry.name.trim()
          : typeof entry?.id === 'string'
            ? entry.id.trim()
            : '';
    if (isSafeSegment(candidate) && !seen.has(candidate)) {
      seen.add(candidate);
      names.push(candidate);
    }
  }
  return names;
}

function normalizePipelineList(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw.pipeline)
      ? raw.pipeline
      : Array.isArray(raw.agents)
        ? raw.agents
        : Array.isArray(raw.steps)
          ? raw.steps
          : [];

  const result = [];
  for (const item of list) {
    const name =
      typeof item === 'string'
        ? item.trim()
        : typeof item?.agent === 'string'
          ? item.agent.trim()
          : typeof item?.name === 'string'
            ? item.name.trim()
            : typeof item?.id === 'string'
              ? item.id.trim()
              : '';
    if (name) {
      result.push(name);
    }
  }
  return result;
}

function mergeArbitration(raw) {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_ARBITRATION };
  }
  return {
    unloadBeforeNext:
      typeof raw.unloadBeforeNext === 'boolean'
        ? raw.unloadBeforeNext
        : DEFAULT_ARBITRATION.unloadBeforeNext,
    maxConcurrentModels:
      Number.isFinite(raw.maxConcurrentModels) && raw.maxConcurrentModels >= 1
        ? Math.floor(raw.maxConcurrentModels)
        : DEFAULT_ARBITRATION.maxConcurrentModels,
    maxHandoffMs:
      Number.isFinite(raw.maxHandoffMs) && raw.maxHandoffMs > 0
        ? raw.maxHandoffMs
        : DEFAULT_ARBITRATION.maxHandoffMs,
    fallbackToSingleAgent:
      typeof raw.fallbackToSingleAgent === 'boolean'
        ? raw.fallbackToSingleAgent
        : DEFAULT_ARBITRATION.fallbackToSingleAgent,
  };
}

async function fetchWithTimeout(url, { fetchFn, timeoutMs = 4000, as = 'json' } = {}) {
  const fetcher = fetchFn ?? globalThis.fetch;
  if (typeof fetcher !== 'function') {
    return null;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // ignore abort errors
        }
      }, timeoutMs)
    : null;

  try {
    const response = await fetcher(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!response || !response.ok) {
      return null;
    }
    if (as === 'text') {
      return await response.text();
    }
    return await response.json();
  } catch {
    return null;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

function nowMs() {
  if (typeof globalThis.performance?.now === 'function') {
    return globalThis.performance.now();
  }
  return Date.now();
}

function isAbortError(err, signal) {
  return Boolean(
    signal?.aborted ||
      err?.name === 'AbortError' ||
      err?.code === 'ABORT_ERR'
  );
}

function withTimeout(promise, timeoutMs, signal) {
  const hasTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0;
  if (!hasTimeout && !signal) {
    return promise;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;

    const cleanup = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const abortErr = new Error('Pipeline aborted');
      abortErr.name = 'AbortError';
      reject(abortErr);
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }

    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    if (hasTimeout) {
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        const timeoutErr = new Error(`Agent handoff timed out after ${timeoutMs}ms`);
        timeoutErr.name = 'TimeoutError';
        reject(timeoutErr);
      }, timeoutMs);
    }

    Promise.resolve(promise).then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      }
    );
  });
}

function resolveHandoffSpec(handoffs, fromAgent, toAgent, slotName) {
  if (!handoffs || typeof handoffs !== 'object') {
    return null;
  }
  const pairKey = fromAgent && toAgent ? `${fromAgent}->${toAgent}` : null;
  if (pairKey && handoffs[pairKey]) {
    return handoffs[pairKey];
  }
  if (Array.isArray(handoffs.handoffs)) {
    const match = handoffs.handoffs.find(
      (rule) =>
        (!rule.slot || rule.slot === slotName) &&
        (!rule.from || rule.from === fromAgent) &&
        (!rule.to || rule.to === toAgent)
    );
    if (match) return match;
  }
  if (handoffs.slots && slotName && handoffs.slots[slotName]) {
    return handoffs.slots[slotName];
  }
  return handoffs.default ?? null;
}

/**
 * Gracefully loads multi-agent orchestration specs from `baseUrl`.
 * Never throws; returns single-agent fallback config if `specs/` or `agents/` are missing.
 */
export async function loadOrchestrationConfig(baseUrl = './dev/', options = {}) {
  const timeoutMs = Number.isFinite(options?.timeoutMs) ? options.timeoutMs : 4000;
  const fetchFn = options?.fetchFn;
  const normalizedBase = normalizeBaseUrl(baseUrl);

  try {
    const [roster, routing, handoffs, rawArbitration] = await Promise.all([
      fetchWithTimeout(`${normalizedBase}specs/roster.json`, { fetchFn, timeoutMs, as: 'json' }),
      fetchWithTimeout(`${normalizedBase}specs/routing.json`, { fetchFn, timeoutMs, as: 'json' }),
      fetchWithTimeout(`${normalizedBase}specs/handoffs.json`, { fetchFn, timeoutMs, as: 'json' }),
      fetchWithTimeout(`${normalizedBase}specs/arbitration.json`, { fetchFn, timeoutMs, as: 'json' }),
    ]);

    const arbitration = mergeArbitration(rawArbitration);
    const declaredNames = extractAgentNames(roster);

    if (!roster || declaredNames.length === 0) {
      return createSingleAgentFallbackConfig();
    }

    const agents = {};
    await Promise.all(
      declaredNames.map(async (name) => {
        const [manifest, prompt] = await Promise.all([
          fetchWithTimeout(`${normalizedBase}agents/${name}/agent.json`, {
            fetchFn,
            timeoutMs,
            as: 'json',
          }),
          fetchWithTimeout(`${normalizedBase}agents/${name}/prompt.md`, {
            fetchFn,
            timeoutMs,
            as: 'text',
          }),
        ]);

        if (manifest || (typeof prompt === 'string' && prompt.length > 0)) {
          agents[name] = {
            name,
            manifest: manifest && typeof manifest === 'object' ? manifest : null,
            prompt: typeof prompt === 'string' ? prompt : '',
          };
        }
      })
    );

    if (Object.keys(agents).length === 0) {
      return createSingleAgentFallbackConfig();
    }

    return {
      mode: 'multi-agent',
      specs: {
        roster,
        routing: routing && typeof routing === 'object' ? routing : {},
        handoffs: handoffs && typeof handoffs === 'object' ? handoffs : {},
        arbitration,
      },
      agents,
      arbitration,
    };
  } catch {
    return createSingleAgentFallbackConfig();
  }
}

/**
 * Creates a slot execution orchestrator supporting single-agent direct inference
 * and sequential multi-agent pipelines with handoffs and arbitration.
 */
export function createOrchestrator({ orchestrationConfig = null, inference, hooks = null } = {}) {
  const agents =
    orchestrationConfig?.agents && typeof orchestrationConfig.agents === 'object'
      ? orchestrationConfig.agents
      : {};
  const loadedAgentNames = Object.keys(agents);
  const specs =
    orchestrationConfig?.specs && typeof orchestrationConfig.specs === 'object'
      ? orchestrationConfig.specs
      : null;
  const hasValidMultiAgent =
    Boolean(specs) &&
    loadedAgentNames.length > 0 &&
    orchestrationConfig?.mode !== 'single-agent';

  const mode = hasValidMultiAgent ? 'multi-agent' : 'single-agent';
  const arbitration = mergeArbitration(
    orchestrationConfig?.arbitration ?? specs?.arbitration ?? null
  );

  const rosterOrder = (() => {
    if (!hasValidMultiAgent) return [];
    const declared = extractAgentNames(specs?.roster).filter((name) => Boolean(agents[name]));
    if (declared.length > 0) return declared;
    return [...loadedAgentNames];
  })();

  function getMode() {
    return mode;
  }

  function getRoster() {
    return [...rosterOrder];
  }

  function getPipelineForSlot(slotName) {
    if (mode !== 'multi-agent') {
      return ['direct'];
    }

    const routing = specs?.routing ?? {};
    const routeEntry =
      routing[slotName] ??
      routing.slots?.[slotName] ??
      routing.default ??
      null;

    const routed = normalizePipelineList(routeEntry).filter((name) => Boolean(agents[name]));
    if (routed.length > 0) {
      return routed;
    }

    if (rosterOrder.length > 0) {
      return [...rosterOrder];
    }

    return ['direct'];
  }

  async function runSingleAgent(params) {
    const {
      slotName,
      context,
      rawSlice,
      markdown,
      data,
      assets,
      meta,
      i18n,
      archetype,
      variantConfig,
      coherenceReceipt,
      signal,
      fallbackHtml,
    } = params;

    const started = nowMs();

    if (signal?.aborted) {
      return {
        html: fallbackHtml ?? '',
        provider: 'aborted',
        modelId: null,
        latencyMs: 0,
        tokens: 0,
        mode: 'single-agent',
        pipeline: ['direct'],
        agentUsed: 'single-agent',
        steps: [],
        aborted: true,
      };
    }

    try {
      const result = await inference?.generateChunk?.({
        slotName,
        context,
        rawSlice,
        markdown,
        data,
        assets,
        meta,
        i18n,
        archetype,
        variantConfig,
        coherenceReceipt,
        signal,
        fallbackHtml,
        agent: null,
      });

      const elapsedMs = Math.max(0, Math.round(nowMs() - started));
      return {
        ...(result && typeof result === 'object' ? result : {}),
        html: result?.html ?? fallbackHtml ?? '',
        provider: result?.provider ?? 'fallback',
        modelId: result?.modelId ?? null,
        latencyMs: Number.isFinite(result?.latencyMs) ? result.latencyMs : elapsedMs,
        tokens: Number.isFinite(result?.tokens) ? result.tokens : 0,
        mode: 'single-agent',
        pipeline: ['direct'],
        agentUsed: 'single-agent',
        steps: [],
      };
    } catch (err) {
      const elapsedMs = Math.max(0, Math.round(nowMs() - started));
      const aborted = isAbortError(err, signal);
      return {
        html: fallbackHtml ?? '',
        provider: aborted ? 'aborted' : 'fallback',
        modelId: null,
        latencyMs: elapsedMs,
        tokens: 0,
        mode: 'single-agent',
        pipeline: ['direct'],
        agentUsed: 'single-agent',
        steps: [],
        ...(aborted ? { aborted: true } : { error: err?.message ?? String(err) }),
      };
    }
  }

  async function runSlotPipeline(params = {}) {
    const {
      slotName,
      context,
      rawSlice,
      markdown,
      data,
      assets,
      meta,
      i18n,
      archetype,
      variantConfig,
      coherenceReceipt,
      signal,
      fallbackHtml,
      onAgentStep,
    } = params;

    if (mode !== 'multi-agent') {
      return runSingleAgent(params);
    }

    const pipeline = getPipelineForSlot(slotName);
    if (pipeline.length === 0 || (pipeline.length === 1 && pipeline[0] === 'direct')) {
      const directResult = await runSingleAgent(params);
      return {
        ...directResult,
        mode: 'multi-agent',
        pipeline: ['direct'],
      };
    }

    const steps = [];
    let previousOutput = null;
    let totalLatencyMs = 0;
    let totalTokens = 0;
    let lastHtml = null;
    let lastProvider = 'fallback';
    let lastModelId = null;
    let aborted = false;

    for (let i = 0; i < pipeline.length; i += 1) {
      if (signal?.aborted) {
        aborted = true;
        break;
      }

      const agentName = pipeline[i];
      const agentSpec = agents[agentName] ?? { name: agentName, manifest: null, prompt: '' };
      const prevAgentName = i > 0 ? pipeline[i - 1] : null;
      const handoffSpec = resolveHandoffSpec(specs?.handoffs, prevAgentName, agentName, slotName);
      const stepStart = nowMs();

      try {
        onAgentStep?.({
          slotName,
          agent: agentName,
          stepIndex: i,
          totalSteps: pipeline.length,
          latencyMs: 0,
          tokens: 0,
          status: 'running',
        });
      } catch {
        // ignore listener errors
      }

      try {
        const generatePromise = inference?.generateChunk?.({
          slotName,
          context,
          rawSlice,
          markdown,
          data,
          assets,
          meta,
          i18n,
          archetype,
          variantConfig,
          coherenceReceipt,
          signal,
          fallbackHtml,
          agent: agentSpec,
          agentName,
          previousOutput,
          handoff: handoffSpec,
          stepIndex: i,
          totalSteps: pipeline.length,
        });

        const result = await withTimeout(generatePromise, arbitration.maxHandoffMs, signal);
        const stepLatencyMs = Number.isFinite(result?.latencyMs)
          ? result.latencyMs
          : Math.max(0, Math.round(nowMs() - stepStart));
        const stepTokens = Number.isFinite(result?.tokens) ? result.tokens : 0;

        totalLatencyMs += stepLatencyMs;
        totalTokens += stepTokens;
        if (typeof result?.html === 'string') {
          lastHtml = result.html;
        }
        if (result?.provider) {
          lastProvider = result.provider;
        }
        if (result?.modelId !== undefined) {
          lastModelId = result.modelId;
        }

        const stepRecord = {
          agent: agentName,
          stepIndex: i,
          totalSteps: pipeline.length,
          latencyMs: stepLatencyMs,
          tokens: stepTokens,
          status: 'ready',
          provider: result?.provider ?? lastProvider,
          modelId: result?.modelId ?? lastModelId,
        };
        steps.push(stepRecord);

        try {
          onAgentStep?.({
            slotName,
            agent: agentName,
            stepIndex: i,
            totalSteps: pipeline.length,
            latencyMs: stepLatencyMs,
            tokens: stepTokens,
            status: 'ready',
          });
        } catch {
          // ignore listener errors
        }

        previousOutput = {
          ...(result && typeof result === 'object' ? result : {}),
          html: result?.html ?? lastHtml ?? '',
          agent: agentName,
        };

        if (i < pipeline.length - 1) {
          const nextAgent = pipeline[i + 1];
          const nextHandoffSpec = resolveHandoffSpec(
            specs?.handoffs,
            agentName,
            nextAgent,
            slotName
          );

          try {
            await hooks?.onAgentHandoff?.({
              slotName,
              from: agentName,
              to: nextAgent,
              stepIndex: i,
              totalSteps: pipeline.length,
              previousOutput,
              coherenceReceipt,
              handoff: nextHandoffSpec,
              latencyMs: stepLatencyMs,
              tokens: stepTokens,
            });
          } catch {
            // ignore hook errors
          }

          if (arbitration.unloadBeforeNext) {
            try {
              await inference?.unload?.();
            } catch {
              // ignore unload errors
            }
          }
        }
      } catch (err) {
        const stepLatencyMs = Math.max(0, Math.round(nowMs() - stepStart));
        totalLatencyMs += stepLatencyMs;
        aborted = isAbortError(err, signal);

        steps.push({
          agent: agentName,
          stepIndex: i,
          totalSteps: pipeline.length,
          latencyMs: stepLatencyMs,
          tokens: 0,
          status: aborted ? 'aborted' : 'error',
          error: err?.message ?? String(err),
        });

        try {
          onAgentStep?.({
            slotName,
            agent: agentName,
            stepIndex: i,
            totalSteps: pipeline.length,
            latencyMs: stepLatencyMs,
            tokens: 0,
            status: aborted ? 'aborted' : 'error',
          });
        } catch {
          // ignore listener errors
        }

        if (aborted) {
          break;
        }

        if (arbitration.fallbackToSingleAgent) {
          if (lastHtml === null) {
            const fallbackResult = await runSingleAgent(params);
            return {
              ...fallbackResult,
              mode: 'multi-agent',
              pipeline,
              latencyMs: totalLatencyMs + (fallbackResult.latencyMs ?? 0),
              tokens: totalTokens + (fallbackResult.tokens ?? 0),
              steps,
            };
          }
          break;
        }

        return {
          html: lastHtml ?? fallbackHtml ?? '',
          provider: 'fallback',
          modelId: lastModelId,
          latencyMs: totalLatencyMs,
          tokens: totalTokens,
          mode: 'multi-agent',
          pipeline,
          agentUsed: steps.length > 0 ? steps[steps.length - 1].agent : agentName,
          steps,
          error: err?.message ?? String(err),
        };
      }
    }

    const lastReadyStep = [...steps].reverse().find((s) => s.status === 'ready');

    return {
      html: lastHtml ?? fallbackHtml ?? '',
      provider: aborted && lastHtml === null ? 'aborted' : lastProvider,
      modelId: lastModelId,
      latencyMs: totalLatencyMs,
      tokens: totalTokens,
      mode: 'multi-agent',
      pipeline,
      agentUsed: lastReadyStep?.agent ?? steps[steps.length - 1]?.agent ?? pipeline[0],
      steps,
      ...(aborted ? { aborted: true } : {}),
    };
  }

  return {
    getMode,
    getRoster,
    getPipelineForSlot,
    runSlotPipeline,
  };
}
