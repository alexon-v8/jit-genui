/**
 * Optional lifecycle hooks for the JIT-genUI demo Seed Bundle.
 * Every hook is lightweight and non-throwing.
 */

export function onBoot(info = {}) {
  try {
    if (typeof console !== 'undefined' && console.debug) {
      console.debug('[seed:hooks] onBoot', info.activeModelId || 'offline-deterministic-v1');
    }
  } catch (_) {}
}

export function beforeCompile(ctx = {}) {
  try {
    return ctx;
  } catch (_) {
    return ctx;
  }
}

export function afterValidate(report = {}) {
  try {
    return report;
  } catch (_) {
    return report;
  }
}

export function beforeMount(payload = {}) {
  try {
    return payload;
  } catch (_) {
    return payload;
  }
}

export function onToolAction(tool, payload) {
  try {
    if (typeof console !== 'undefined' && console.debug) {
      console.debug('[seed:hooks] onToolAction', tool, payload);
    }
  } catch (_) {}
}

export function onError(err) {
  try {
    if (typeof console !== 'undefined' && console.warn) {
      console.warn('[seed:hooks] onError', err?.message || err);
    }
  } catch (_) {}
}
