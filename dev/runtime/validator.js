/**
 * JIT-genUI runtime contract validator module.
 * Zero-dependency ES2022 module for validating generated HTML chunks
 * against slot contracts and verified asset lists, with single-pass repair.
 */

const textEncoder = new TextEncoder();

/**
 * Resolves the contract object for a given slot name.
 * @param {string} slotName
 * @param {Record<string, any>} contract
 * @returns {Record<string, any>}
 */
function resolveSlotContract(slotName, contract) {
  if (!contract || typeof contract !== 'object') return {};
  if (contract.slots && typeof contract.slots === 'object' && contract.slots[slotName]) {
    return contract.slots[slotName];
  }
  if (contract[slotName] && typeof contract[slotName] === 'object') {
    return contract[slotName];
  }
  return contract;
}

/**
 * Resolves enforcement mode ("strict" | "advisory") with priority:
 * options.enforcement -> slotContract.enforcement -> contract.enforcement -> "strict".
 * @param {Record<string, any>} slotContract
 * @param {Record<string, any>} contract
 * @param {Record<string, any>} [options]
 * @returns {'strict' | 'advisory'}
 */
function resolveEnforcement(slotContract, contract, options) {
  const candidate =
    options?.enforcement ??
    slotContract?.enforcement ??
    contract?.enforcement ??
    'strict';
  return String(candidate).toLowerCase() === 'advisory' ? 'advisory' : 'strict';
}

/**
 * Extracts a Set of verified asset URLs from supported shapes.
 * @param {unknown} assets
 * @returns {Set<string>}
 */
function buildVerifiedAssetSet(assets) {
  const verified = new Set();
  if (!assets) return verified;

  const list = Array.isArray(assets)
    ? assets
    : Array.isArray(assets.assets)
      ? assets.assets
      : Array.isArray(assets.verified)
        ? assets.verified
        : [];

  for (const entry of list) {
    if (typeof entry === 'string' && entry.trim()) {
      verified.add(entry.trim());
    } else if (entry && typeof entry === 'object') {
      const candidate = entry.url ?? entry.src;
      if (typeof candidate === 'string' && candidate.trim()) {
        verified.add(candidate.trim());
      }
    }
  }

  return verified;
}

/**
 * Lightweight fallback element extractor for environments without DOMParser.
 * Returns array of { tag, id, classes, attrs }.
 * @param {string} html
 * @returns {Array<{ tag: string, id: string, classes: Set<string>, attrs: Record<string, string> }>}
 */
function parseElementsFallback(html) {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');
  const elements = [];
  const tagRe = /<([a-zA-Z][a-zA-Z0-9:-]*)(\s[^>]*)?\/?>/g;
  const attrRe = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

  let m;
  while ((m = tagRe.exec(withoutComments)) !== null) {
    const tag = m[1].toLowerCase();
    const rawAttrs = m[2] ?? '';
    const attrs = {};
    let am;
    attrRe.lastIndex = 0;
    while ((am = attrRe.exec(rawAttrs)) !== null) {
      const name = am[1].toLowerCase();
      const val = am[2] ?? am[3] ?? am[4] ?? '';
      attrs[name] = val;
    }
    const classes = new Set(
      (attrs.class ?? '').split(/\s+/).filter(Boolean)
    );
    elements.push({
      tag,
      id: attrs.id ?? '',
      classes,
      attrs,
    });
  }

  return elements;
}

/**
 * Matches a single simple/compound CSS selector (tag, #id, .class, [attr], [attr="val"])
 * against parsed fallback elements.
 * @param {string} selector
 * @param {Array<{ tag: string, id: string, classes: Set<string>, attrs: Record<string, string> }>} elements
 * @returns {boolean}
 */
function matchesFallbackSelector(selector, elements) {
  const trimmed = String(selector ?? '').trim();
  if (!trimmed) return true;

  // Support comma-separated selector lists
  const branches = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  for (const branch of branches) {
    // Support simple descendant chains by taking each part in order
    const parts = branch.split(/\s+/).filter(Boolean);
    const target = parts[parts.length - 1];
    if (elements.some((el) => matchesSimpleCompound(target, el))) {
      return true;
    }
  }
  return false;
}

/**
 * Matches a compound selector (without combinators) against a single fallback element.
 * @param {string} compound
 * @param {{ tag: string, id: string, classes: Set<string>, attrs: Record<string, string> }} el
 * @returns {boolean}
 */
function matchesSimpleCompound(compound, el) {
  let rest = compound.trim();
  if (!rest || rest === '*') return true;

  // Attribute selectors: [attr], [attr="val"], [attr='val'], [attr=val]
  const attrChecks = [];
  rest = rest.replace(/\[([^\]=~|^$*]+)(?:=([^\]]+))?\]/g, (_m, name, rawVal) => {
    const cleanName = name.trim().toLowerCase();
    const cleanVal = rawVal !== undefined
      ? rawVal.trim().replace(/^(['"])(.*)\1$/, '$2')
      : undefined;
    attrChecks.push({ name: cleanName, val: cleanVal });
    return '';
  });

  // Class selectors
  const classChecks = [];
  rest = rest.replace(/\.([a-zA-Z0-9_-]+)/g, (_m, cls) => {
    classChecks.push(cls);
    return '';
  });

  // ID selectors
  const idChecks = [];
  rest = rest.replace(/#([a-zA-Z0-9_-]+)/g, (_m, id) => {
    idChecks.push(id);
    return '';
  });

  // Remaining string should be tag name (or empty)
  const tagCheck = rest.trim().toLowerCase();
  if (tagCheck && tagCheck !== '*' && el.tag !== tagCheck) {
    return false;
  }

  for (const id of idChecks) {
    if (el.id !== id) return false;
  }

  for (const cls of classChecks) {
    if (!el.classes.has(cls)) return false;
  }

  for (const { name, val } of attrChecks) {
    if (!Object.prototype.hasOwnProperty.call(el.attrs, name)) return false;
    if (val !== undefined && el.attrs[name] !== val) return false;
  }

  return true;
}

/**
 * Validates an HTML chunk for a named slot against its contract and optional verified assets list.
 * @param {string} slotName
 * @param {string} html
 * @param {Record<string, any>} [contract]
 * @param {unknown} [assets]
 * @param {{ enforcement?: 'strict' | 'advisory' }} [options]
 * @returns {{
 *   valid: boolean,
 *   slot: string,
 *   enforcement: 'strict' | 'advisory',
 *   advisory: boolean,
 *   issues: string[],
 *   warnings: string[],
 *   metrics: { nodes: number, bytes: number }
 * }}
 */
export function validateChunk(slotName, html, contract = {}, assets = null, options = {}) {
  const source = typeof html === 'string' ? html : String(html ?? '');
  const slotContract = resolveSlotContract(slotName, contract);
  const enforcement = resolveEnforcement(slotContract, contract, options);
  const issues = [];
  const bytes = textEncoder.encode(source).length;

  let nodes = 0;
  let doc = null;
  let fallbackElements = null;

  if (typeof DOMParser !== 'undefined') {
    doc = new DOMParser().parseFromString(source, 'text/html');
    nodes = doc.body ? doc.body.querySelectorAll('*').length : 0;
  } else {
    fallbackElements = parseElementsFallback(source);
    nodes = fallbackElements.length;
  }

  if (typeof slotContract.maxBytes === 'number' && bytes > slotContract.maxBytes) {
    issues.push(
      `Slot "${slotName}" exceeds maxBytes (${bytes} > ${slotContract.maxBytes})`
    );
  }

  if (typeof slotContract.maxNodes === 'number' && nodes > slotContract.maxNodes) {
    issues.push(
      `Slot "${slotName}" exceeds maxNodes (${nodes} > ${slotContract.maxNodes})`
    );
  }

  if (Array.isArray(slotContract.mustContain)) {
    for (const selector of slotContract.mustContain) {
      const sel = String(selector ?? '').trim();
      if (!sel) continue;
      let found = false;
      if (doc && doc.body) {
        try {
          found = Boolean(doc.body.querySelector(sel));
        } catch (_err) {
          found = false;
        }
      } else if (fallbackElements) {
        found = matchesFallbackSelector(sel, fallbackElements);
      }
      if (!found) {
        issues.push(`Slot "${slotName}" is missing required selector "${sel}"`);
      }
    }
  }

  if (Array.isArray(slotContract.forbidPatterns)) {
    for (const pattern of slotContract.forbidPatterns) {
      try {
        const regex = pattern instanceof RegExp
          ? new RegExp(pattern.source, pattern.flags.includes('i') ? pattern.flags : pattern.flags + 'i')
          : new RegExp(String(pattern), 'i');
        if (regex.test(source)) {
          issues.push(`Slot "${slotName}" matches forbidden pattern "${pattern}"`);
        }
      } catch (_err) {
        issues.push(`Slot "${slotName}" has invalid forbidPattern "${pattern}"`);
      }
    }
  }

  if (assets !== null && assets !== undefined && slotContract.requireVerifiedAssets !== false) {
    const verifiedSet = buildVerifiedAssetSet(assets);
    const mediaUrls = [];

    if (doc && doc.body) {
      const mediaEls = doc.body.querySelectorAll('img[src], source[src]');
      for (const el of mediaEls) {
        mediaUrls.push(el.getAttribute('src') ?? '');
      }
    } else if (fallbackElements) {
      for (const el of fallbackElements) {
        if ((el.tag === 'img' || el.tag === 'source') && Object.prototype.hasOwnProperty.call(el.attrs, 'src')) {
          mediaUrls.push(el.attrs.src);
        }
      }
    }

    for (const rawSrc of mediaUrls) {
      const src = rawSrc.trim();
      if (!src) continue;
      if (verifiedSet.has(src)) continue;

      const isSafeRelative =
        src.startsWith('./') || src.startsWith('../') || src.startsWith('/');
      const isDataImage = /^data:image\//i.test(src);

      if (slotContract.allowRelativeAssets === true && isSafeRelative) continue;
      if (slotContract.allowDataImageAssets === true && isDataImage) continue;

      issues.push(`Slot "${slotName}" uses unverified asset URL "${src}"`);
    }
  }

  if (enforcement === 'advisory') {
    return {
      valid: true,
      slot: slotName,
      enforcement: 'advisory',
      advisory: true,
      issues,
      warnings: [...issues],
      metrics: { nodes, bytes },
    };
  }

  return {
    valid: issues.length === 0,
    slot: slotName,
    enforcement: 'strict',
    advisory: false,
    issues,
    warnings: [],
    metrics: { nodes, bytes },
  };
}

/**
 * Validates an HTML chunk, attempts at most one repair pass via repairFn,
 * and falls back to fallbackHtml if still invalid.
 * In advisory enforcement mode, does not invoke repairFn or revert to fallbackHtml.
 * @param {string} slotName
 * @param {string} html
 * @param {Record<string, any>} [contract]
 * @param {unknown} [assets]
 * @param {((issues: string[], html: string) => string) | null} [repairFn]
 * @param {string} [fallbackHtml]
 * @param {{ enforcement?: 'strict' | 'advisory' }} [options]
 * @returns {{
 *   html: string,
 *   valid: boolean,
 *   repaired: boolean,
 *   fellBack: boolean,
 *   advisory?: boolean,
 *   enforcement: 'strict' | 'advisory',
 *   issues: string[],
 *   warnings: string[],
 * }}
 */
export function validateWithRepair(
  slotName,
  html,
  contract = {},
  assets = null,
  repairFn = null,
  fallbackHtml = '',
  options = {}
) {
  const firstResult = validateChunk(slotName, html, contract, assets, options);
  if (firstResult.enforcement === 'advisory') {
    return {
      html,
      valid: true,
      repaired: false,
      fellBack: false,
      advisory: true,
      enforcement: 'advisory',
      issues: [],
      warnings: [...firstResult.issues],
    };
  }

  if (firstResult.valid) {
    return {
      html,
      valid: true,
      repaired: false,
      fellBack: false,
      enforcement: 'strict',
      issues: [],
      warnings: [],
    };
  }

  const repairedHtml = typeof repairFn === 'function'
    ? repairFn(firstResult.issues, html)
    : html;

  const secondResult = validateChunk(slotName, repairedHtml, contract, assets, options);
  if (secondResult.valid) {
    return {
      html: repairedHtml,
      valid: true,
      repaired: true,
      fellBack: false,
      enforcement: 'strict',
      issues: [],
      warnings: [],
    };
  }

  return {
    html: fallbackHtml,
    valid: false,
    repaired: true,
    fellBack: true,
    enforcement: 'strict',
    issues: secondResult.issues,
    warnings: [],
  };
}
