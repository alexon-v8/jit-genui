# JIT-genUI

Zero-build, local-first generative UI runtime — instant static cover, sandboxed CSP iframes, and deterministic offline compilation.

You are looking at a live JIT-genUI Seed Bundle. It paints an instant `<15 KB` cover in under 50 ms, then progressively compiles and mounts each slot (`hero`, `projects`, `deep-dive`, `footer`) inside isolated, contract-validated sandboxes.

## Selected Work

### Beginner 4-File Mode
Start with JIT-genUI's minimal 4-file bundle (`seed.manifest.json`, `provider.json`, `model.html`, `raw/content.md`). Edit Markdown and reload—zero `npm install`, zero bundler.

### Power-User Multi-Agent Mode
Scale up with `splitter.json` lazy chunking (`immediate`, `viewport`, `interaction`, `idle`), `contract.json` invariants, and `tools.json` reactive `data-tool` events.

### Bring Your Own Model
Run `local-deterministic` offline, or connect a Hugging Face repo (`?model=hf:owner/repo`), local weights (`webkitdirectory`), or `/dev/AIs/default.json`.

### Visual Studio
Inspect, edit, and preview Seed Bundles live in the browser at `/dev/studio/` with built-in persona and resilience testing.

## Architecture Note

Why use JIT-genUI? Traditional web apps ship heavy JS bundles and block on remote APIs. JIT-genUI flips the loading order into three progressive layers:

1. **Instant Cover (`cover.html`)**: Pure HTML and inline CSS under 15 KB that paints immediately in under 50 ms with zero scripts.
2. **Deterministic Runtime (`dev/runtime/`)**: Vanilla ES2022 modules load the manifest, enforce hardware/save-data budgets, cache via SHA-256 in IndexedDB, and compile slots deterministically offline.
3. **Sandboxed Stage (`sandbox.js`)**: Every slot is escaped, sanitized, validated against `contract.json`, and mounted in a `sandbox="allow-scripts"` iframe with a fresh per-mount CSP nonce.

## Contact

Explore the source, launch the Visual Studio, or run the 17-check pre-deployment suite (`node dev/tests/runner.mjs`).

- Live Demo: [alexon-v8.github.io/jit-genui](https://alexon-v8.github.io/jit-genui/)
- Visual Studio: [alexon-v8.github.io/jit-genui/dev/studio](https://alexon-v8.github.io/jit-genui/dev/studio/)
- GitHub: [github.com/alexon-v8/jit-genui](https://github.com/alexon-v8/jit-genui)
