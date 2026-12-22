# JIT-genUI

**Zero-build, local-first generative UI runtime.**  
Paint an instant `<15 KB` static cover in under 50 ms, then progressively compile and mount sandboxed, contract-validated HTML slots—offline by default, with optional on-device or remote AI models.

---

## Why JIT-genUI?

- **Static-first**: Instant `cover.html` shell with inline CSS paints immediately—no framework bundle, no layout thrash.
- **Zero-build & zero-backend**: Pure vanilla ES2022 modules. Host anywhere static files live (GitHub Pages, S3, local disk).
- **Local-first AI**: Runs deterministically offline out of the box, or upgrades seamlessly to WebGPU / local weights / Hugging Face models.
- **Sandboxed CSP security**: Generated markup is escaped, sanitized, contract-checked, and mounted inside `sandbox="allow-scripts"` iframes with per-mount CSP nonces.
- **Progressive complexity**: Start with 4 files; scale up to lazy chunk splitting, multi-agent orchestration, and reactive `data-tool` state.

---

## Live Demos (GitHub Pages)

- **Root Homepage Demo**: [https://alexon-v8.github.io/jit-genui/](https://alexon-v8.github.io/jit-genui/)
- **Visual Studio**: [https://alexon-v8.github.io/jit-genui/dev/studio/](https://alexon-v8.github.io/jit-genui/dev/studio/)

---

## Quick Start: Beginner 4-File Mode → Power-User Mode

### 1. Beginner Quick Start (4-File Mode)
Copy `dev/templates/beginner-4-file/` to get started with just four files:

```text
seed/
├── seed.manifest.json   # Points to provider, model, and raw.content
├── provider.json        # Engine config (defaults to local-deterministic)
├── model.html           # Layout with 4 data-morph-slot anchors
└── raw/content.md       # Your Markdown content
```

Edit `raw/content.md` and serve the directory with any static server—no `npm install`, no bundler.

### 2. Power-User Mode
Upgrade to `dev/templates/power-multi-agent/` (or use the **Visual Studio** at `/dev/studio/`) to unlock:
- **Lazy Splitter (`splitter.json`)**: Trigger chunks `immediate`, on `viewport`, on `interaction`, or on `idle`.
- **Multi-Agent Orchestration**: Coordinate specialized slot compilers under strict `budget.json` and `contract.json` invariants.
- **Reactive Tools (`tools.json`)**: Declarative `data-tool` events over a validated `postMessage` bridge.

---

## Bring Your Own Hugging Face Repo / Local Weights

JIT-genUI resolves models in order without hardcoding credentials:

1. **Runtime HUD**: Switch models or inspect fallback chains live in the browser HUD.
2. **Query Parameter (`?model=`)**: Pass `?model=hf:owner/repo` in the URL to test a Hugging Face repository.
3. **Local Folder (`webkitdirectory`)**: Load local `.gguf` / `.onnx` / WebGPU weight folders directly from disk via the Studio/HUD picker.
4. **Drop-in `/dev/AIs/`**: Place model configs in `/dev/AIs/default.json` for automatic local resolution before falling back to `local-deterministic`.

---

## Pre-Deployment CI/CD

Run the full 17-check security, contract, persona, and resilience suite before pushing:

```bash
node dev/tests/runner.mjs
```

GitHub Pages deployment is automated via `.github/workflows/`—every push to `main` runs `node dev/tests/runner.mjs` and publishes the static bundle.
