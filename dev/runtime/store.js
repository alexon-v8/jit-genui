/**
 * JIT-genUI Runtime — Reactive State Store, Content Hashing & Persistent Cache
 * Zero dependencies, vanilla ES2022 module.
 */

function extractProperties(schema) {
  if (!schema || typeof schema !== 'object') return {};
  if (schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)) {
    return schema.properties;
  }
  return schema;
}

function getDefaultForDef(def) {
  if (!def || typeof def !== 'object') return undefined;
  if ('default' in def) return def.default;
  if (Array.isArray(def.enum) && def.enum.length > 0) return def.enum[0];
  switch (def.type) {
    case 'string':
      return '';
    case 'boolean':
      return false;
    case 'number':
    case 'integer':
      return 0;
    default:
      return undefined;
  }
}

function coerceAndValidate(def, value, fallback) {
  if (!def || typeof def !== 'object') return value;

  let next = value;
  const type = def.type;

  if (type === 'boolean') {
    if (typeof value === 'boolean') {
      next = value;
    } else if (value === 'true' || value === '1' || value === 1) {
      next = true;
    } else if (value === 'false' || value === '0' || value === 0) {
      next = false;
    } else {
      return fallback;
    }
  } else if (type === 'number' || type === 'integer') {
    if (value === null || value === undefined || value === '' || typeof value === 'boolean') {
      return fallback;
    }
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    next = type === 'integer' ? Math.trunc(num) : num;
  } else if (type === 'string') {
    if (value === null || value === undefined) return fallback;
    next = String(value);
  }

  if (Array.isArray(def.enum) && def.enum.length > 0) {
    if (!def.enum.includes(next)) {
      return fallback;
    }
  }

  return next;
}

/**
 * Creates a lightweight reactive state store driven by a JSON-schema-like definition.
 * Accepts either { properties: { key: { type, default, enum } } } or a flat property map.
 */
export function createStore(schema = {}, initialState = {}) {
  const properties = extractProperties(schema);
  const listeners = new Set();

  function buildDefaults() {
    const base = {};
    for (const [key, def] of Object.entries(properties)) {
      const defaultVal = getDefaultForDef(def);
      base[key] = defaultVal !== undefined ? coerceAndValidate(def, defaultVal, defaultVal) : undefined;
    }
    return base;
  }

  let state = buildDefaults();

  if (initialState && typeof initialState === 'object') {
    for (const [key, value] of Object.entries(initialState)) {
      if (Object.hasOwn(properties, key)) {
        const def = properties[key];
        const fallback = state[key] !== undefined ? state[key] : getDefaultForDef(def);
        state[key] = coerceAndValidate(def, value, fallback);
      } else {
        state[key] = value;
      }
    }
  }

  function notify(changedKeys) {
    if (!changedKeys.length) return;
    const snapshot = { ...state };
    for (const listener of [...listeners]) {
      listener(snapshot, [...changedKeys]);
    }
  }

  function get(key) {
    return state[key];
  }

  function getAll() {
    return { ...state };
  }

  function set(key, value) {
    const prev = state[key];
    const next = Object.hasOwn(properties, key)
      ? coerceAndValidate(properties[key], value, prev !== undefined ? prev : getDefaultForDef(properties[key]))
      : value;

    if (!Object.is(prev, next)) {
      state = { ...state, [key]: next };
      notify([key]);
    }
    return state[key];
  }

  function patch(obj) {
    if (!obj || typeof obj !== 'object') return getAll();
    const nextState = { ...state };
    const changedKeys = [];

    for (const [key, value] of Object.entries(obj)) {
      const prev = nextState[key];
      const next = Object.hasOwn(properties, key)
        ? coerceAndValidate(properties[key], value, prev !== undefined ? prev : getDefaultForDef(properties[key]))
        : value;

      if (!Object.is(prev, next)) {
        nextState[key] = next;
        changedKeys.push(key);
      }
    }

    if (changedKeys.length > 0) {
      state = nextState;
      notify(changedKeys);
    }
    return getAll();
  }

  function reset() {
    const nextState = buildDefaults();
    const allKeys = new Set([...Object.keys(state), ...Object.keys(nextState)]);
    const changedKeys = [];

    for (const key of allKeys) {
      if (!Object.is(state[key], nextState[key])) {
        changedKeys.push(key);
      }
    }

    state = nextState;
    if (changedKeys.length > 0) {
      notify(changedKeys);
    }
    return getAll();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return { get, getAll, set, patch, reset, subscribe };
}

function canonicalize(value, seen = new WeakSet()) {
  if (value === null || value === undefined) return value;
  const type = typeof value;
  if (type === 'boolean' || type === 'string') return value;
  if (type === 'number') return Number.isFinite(value) ? value : String(value);
  if (type === 'bigint') return value.toString();
  if (type !== 'object') return undefined;

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (seen.has(value)) return '[Circular]';
  seen.add(value);

  if (Array.isArray(value)) {
    const out = value.map((item) => canonicalize(item, seen));
    seen.delete(value);
    return out;
  }

  const sorted = {};
  const keys = Object.keys(value).sort();
  for (const key of keys) {
    const v = canonicalize(value[key], seen);
    if (v !== undefined) {
      sorted[key] = v;
    }
  }
  seen.delete(value);
  return sorted;
}

/**
 * Computes a deterministic SHA-256 hex digest over canonicalized inputs.
 */
export async function computeContentHash({
  context = {},
  rawSlice = '',
  prompt = '',
  activeModelId = '',
  variantSeed = '',
  rollNonce,
  synthesisMode,
  vibePrompt,
  temperature,
  provider,
  modelId,
} = {}) {
  const input = {
    activeModelId: String(activeModelId ?? ''),
    context: context ?? {},
    prompt: String(prompt ?? ''),
    rawSlice: String(rawSlice ?? ''),
    variantSeed: String(variantSeed ?? ''),
  };

  if (rollNonce !== undefined) input.rollNonce = String(rollNonce);
  if (synthesisMode !== undefined) input.synthesisMode = String(synthesisMode);
  if (vibePrompt !== undefined) input.vibePrompt = String(vibePrompt);
  if (temperature !== undefined) input.temperature = temperature;
  if (provider !== undefined) input.provider = String(provider);
  if (modelId !== undefined) input.modelId = String(modelId);

  const payload = canonicalize(input);

  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function') {
    // Graceful non-cryptographic fallback only if Web Crypto is completely unavailable.
    let h1 = 0xdeadbeef ^ encoded.length;
    let h2 = 0x41c6ce57 ^ encoded.length;
    for (let i = 0; i < encoded.length; i++) {
      const ch = encoded[i];
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
  }

  const hashBuffer = await subtle.digest('SHA-256', encoded);
  const hashBytes = new Uint8Array(hashBuffer);
  let hex = '';
  for (let i = 0; i < hashBytes.length; i++) {
    hex += hashBytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * IndexedDB async cache with graceful in-memory Map fallback when IndexedDB
 * is unavailable or blocked.
 */
export function createCache({
  dbName = 'jit-genui-cache',
  storeName = 'chunks',
  defaultTtlMs = 86400000,
} = {}) {
  const memoryFallback = new Map();
  let dbPromise = null;
  let useMemoryOnly = typeof globalThis.indexedDB === 'undefined' || globalThis.indexedDB === null;

  function openDb() {
    if (useMemoryOnly) return Promise.resolve(null);
    if (dbPromise) return dbPromise;

    dbPromise = new Promise((resolve) => {
      try {
        const request = globalThis.indexedDB.open(dbName, 1);

        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName, { keyPath: 'key' });
          }
        };

        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            dbPromise = null;
          };
          resolve(db);
        };

        request.onerror = () => {
          useMemoryOnly = true;
          resolve(null);
        };

        request.onblocked = () => {
          useMemoryOnly = true;
          resolve(null);
        };
      } catch {
        useMemoryOnly = true;
        resolve(null);
      }
    });

    return dbPromise;
  }

  function formatRecord(record, allowStale) {
    if (!record || typeof record !== 'object') return null;
    const createdAt = typeof record.createdAt === 'number' ? record.createdAt : 0;
    const ttlMs = typeof record.ttlMs === 'number' ? record.ttlMs : defaultTtlMs;
    const isStale = Date.now() - createdAt > ttlMs;
    if (isStale && !allowStale) return null;
    return {
      key: record.key,
      value: record.value,
      createdAt,
      ttlMs,
      isStale,
    };
  }

  async function get(key, { allowStale = true } = {}) {
    const db = await openDb();
    if (!db) {
      return formatRecord(memoryFallback.get(key) ?? null, allowStale);
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.get(key);
        req.onsuccess = () => {
          resolve(formatRecord(req.result ?? null, allowStale));
        };
        req.onerror = () => {
          resolve(formatRecord(memoryFallback.get(key) ?? null, allowStale));
        };
      } catch {
        resolve(formatRecord(memoryFallback.get(key) ?? null, allowStale));
      }
    });
  }

  async function set(key, value, ttlMs = defaultTtlMs) {
    const record = {
      key,
      value,
      createdAt: Date.now(),
      ttlMs: typeof ttlMs === 'number' && Number.isFinite(ttlMs) ? ttlMs : defaultTtlMs,
    };

    const db = await openDb();
    if (!db) {
      memoryFallback.set(key, record);
      return;
    }

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.put(record);
        req.onsuccess = () => resolve();
        req.onerror = () => {
          memoryFallback.set(key, record);
          resolve();
        };
      } catch {
        memoryFallback.set(key, record);
        resolve();
      }
    });
  }

  async function del(key) {
    memoryFallback.delete(key);
    const db = await openDb();
    if (!db) return;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.delete(key);
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async function clear() {
    memoryFallback.clear();
    const db = await openDb();
    if (!db) return;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        const req = store.clear();
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  return {
    get,
    set,
    delete: del,
    clear,
  };
}
