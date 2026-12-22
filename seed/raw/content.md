# Aarav Nair

Systems & Interface Engineer — building local-first runtimes, sandboxed web interfaces, and zero-build tools.

I design fast, resilient browser software that works offline by default and treats security boundaries as architecture rather than afterthoughts. My work focuses on deterministic rendering, small byte budgets, and calm editorial typography.

## Selected Work

### jit-genui
Zero-build, local-first generative UI runtime with instant cover rendering, nonce-locked CSP iframes, contract validation, and IndexedDB content-addressed caching. Built in vanilla ES2022 with zero external dependencies.

### delta-dom
Sub-millisecond keyed DOM reconciler for streaming HTML fragments under strict byte and node budgets. Designed for progressive slot mounting without layout thrash.

### slot-contract
Lightweight CSS-selector and byte-budget validator that guarantees structural invariants before untrusted or model-generated markup reaches the viewport.

### paper-tokens
Editorial design-token stylesheet generator outputting zero-runtime CSS custom properties for light, dark, and compact reading modes using system font stacks.

## Architecture Note

Local-first generative UI flips the usual loading order. Instead of shipping a heavy framework bundle and waiting on remote APIs before painting anything meaningful, a Seed Bundle splits the experience into three layers:

1. **Instant Cover (`cover.html`)**: A pure HTML and inline-CSS shell under 15 KB that paints immediately in under 50 ms. No scripts, no external requests.
2. **Deterministic Runtime (`dev/runtime/`)**: Vanilla ES2022 modules load the manifest, verify visitor budgets, apply SHA-256 content-addressed caching, and compile slots deterministically when no live model is present.
3. **Sandboxed Stage (`sandbox.js`)**: Generated or compiled HTML passes through a strict sanitizer and contract validator, then mounts inside an isolated `sandbox="allow-scripts"` iframe protected by a fresh per-mount CSP nonce.

When interactivity is needed, elements emit declarative `data-tool` messages across a narrow postMessage bridge. The parent validates every tool name against `tools.json`, updates the schema-backed reactive store, and pushes minimal state updates back down.

## Contact

Available for systems engineering, runtime architecture, and design-engineering collaborations.

- Email: [aarav@jit-genui.dev](mailto:aarav@jit-genui.dev)
- GitHub: [github.com/jit-genui](https://github.com/jit-genui)
- Web: [jit-genui.dev](https://jit-genui.dev)
