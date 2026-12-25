# JIT-genUI

**AI-first, zero-build generative UI runtime.**  
Paint an instant `<15 KB` static cover in under 50 ms, then stream live, sandboxed HTML/CSS synthesized by your choice of AI brain—offline by default, or connected in one click to Hugging Face WebGPU, local Ollama / LM Studio, Bring-Your-Own-Key (BYOK) APIs, or local disk weights.

## What's New in v2

- **`freeform` vs. `slot-strict` Synthesis**: Let the model compose an entire page in `freeform` mode with advisory validation, or lock output into `contract.json`-enforced `slot-strict` anchors (`hero`, `projects`, `deep-dive`, `footer`).
- **1-Click Brain Connection**: Pick your provider live in the HUD or Studio—**HF WebGPU** (`hf:owner/repo`), **Ollama / LM Studio** (local OpenAI-compatible SSE), **BYOK** (in-memory only, never persisted to repo), **Disk Weights** (`webkitdirectory`), or zero-latency `local-deterministic`.
- **Visitor Vibe Prompt Bar**: Visitors can type a vibe right on the live page to re-theme and re-synthesize the UI with real-time `tok/s` streaming telemetry.
- **Vibe Lab + Pin as Fallback (`/dev/studio/`)**: Roll creative variants side-by-side (**Roll A vs. Roll B**), compare latency and aesthetic direction inside dual sandboxed iframes, and **Pin as Fallback** to bake any winning roll into a zero-JS static `fallback.html`.
- **Zero-Trust Sandboxing**: Every streamed chunk passes through `streamer.js` (markdown fence unwrapping + split-chunk SSE decoding), `sandbox.js` (HTML/CSS/URL sanitization + per-mount CSP nonces), and `validator.js` inside `sandbox="allow-scripts"` iframes.

**Live Demos**: [Homepage](https://alexon-v8.github.io/jit-genui/) · [Visual Studio & Vibe Lab](https://alexon-v8.github.io/jit-genui/dev/studio/)

---

## Quick Start

### Option A: 1-Line `./dev`-Only Release Download + Local Server
Drop just the `./dev` runtime and Studio into any folder, then launch the zero-dependency Node.js (`>=20`) HTTP server:

```bash
curl -fsSL https://github.com/alexon-v8/jit-genui/archive/refs/heads/main.tar.gz | tar -xz --strip-components=1 jit-genui-main/dev && node dev/serve.mjs
```

Open the URLs printed in your terminal:
- **App**: `http://127.0.0.1:4173/` (if `index.html` exists beside `dev/`, otherwise serves `dev/` directly)
- **Studio & Vibe Lab**: `http://127.0.0.1:4173/dev/studio/`

Pass `--port <n>` or `PORT=<n>` to choose a custom port. `dev/serve.mjs` serves proper MIME types with `Cache-Control: no-store` and path-traversal protection using only Node built-ins (`node:http`, `node:fs`, `node:path`, `node:url`).

### Option B: Beginner 4-File Mode
Copy `dev/templates/beginner-4-file/` for the smallest possible live site:

```text
seed/
├── seed.manifest.json   # Points to provider, model, and raw.content
├── provider.json        # Engine & synthesisMode config (defaults to local-deterministic)
├── model.html           # Layout with 4 data-morph-slot anchors
└── raw/content.md       # Your Markdown content
```

Edit `raw/content.md`, run `node dev/serve.mjs`, and refresh—no `npm install`, no bundler.

### Option C: Power-User Multi-Agent Mode
Start from `dev/templates/power-multi-agent/` (or switch templates inside `/dev/studio/`) to unlock:
- **Lazy Splitter (`splitter.json`)**: Trigger chunks `immediate`, on `viewport`, on `interaction`, or on `idle`.
- **Dual Enforcement (`contract.json`)**: Strict `contract.json` invariants for `slot-strict` mode, advisory warnings for `freeform` mode.
- **Reactive Tools (`tools.json`)**: Declarative `data-tool` events over a validated `postMessage` bridge.

---

## Usage Guide

### Connecting Live AI Providers
JIT-genUI resolves models without hardcoding API keys in your repository:

1. **Local Ollama / LM Studio**: Start Ollama with CORS enabled for browser requests:
   ```bash
   OLLAMA_ORIGINS=* ollama serve
   ```
   > **Private Network Access (PNA) tip**: When connecting from an `https://` origin (like GitHub Pages) to `http://127.0.0.1:11434`, browsers may block local requests unless you allow local network access or serve the app locally with `node dev/serve.mjs` (`http://127.0.0.1:4173`).
2. **Hugging Face WebGPU**: Select a WebGPU-capable model repo (`hf:owner/repo`) directly in the HUD/Studio picker.
3. **BYOK (OpenAI-Compatible Endpoints)**: Enter an endpoint URL and API key in the browser session to stream SSE responses directly from your browser. Keys stay in memory only.
4. **Local Disk Weights**: Use the folder picker (`webkitdirectory`) to mount local `.gguf` / `.onnx` / WebGPU weights directly from disk.
5. **Drop-in `/dev/AIs/` Config**: Place defaults in `/dev/AIs/default.json` before falling back gracefully to `local-deterministic`.

### URL Query Parameters
Override runtime behavior directly via URL query parameters for testing and shareable links:

| Parameter | Example | Purpose |
| --- | --- | --- |
| `?model=` | `?model=hf:owner/repo` | Select a Hugging Face WebGPU repo or model ID |
| `?endpoint=` | `?endpoint=http://127.0.0.1:11434/v1` | Point to a local or remote OpenAI-compatible SSE server |
| `?synthesisMode=` | `?synthesisMode=freeform` | Switch between `freeform` and `slot-strict` |
| `?vibe=` | `?vibe=obsidian%20editorial` | Seed the initial visitor vibe prompt |
| `?temperature=` | `?temperature=0.8` | Adjust sampling temperature for live AI rolls |

### Vibe Lab & Pin as Fallback
Open `/dev/studio/` and select **Tab 4: Vibe Lab**:
1. Enter a creative vibe prompt and tweak temperature or synthesis mode.
2. Enable **Compare Mode** to roll **Roll A vs. Roll B** side-by-side inside dual `sandbox="allow-scripts"` iframes with live `tok/s` telemetry.
3. Click **Pin as Fallback** on the winner to wrap its sanitized HTML/CSS into a standalone static `fallback.html` (zero JS, zero external URLs) inside your workspace.

### Export ZIP
Click **Export ZIP** in `/dev/studio/` to download a complete, deployment-ready archive built in memory by `dev/studio/exporter.js` (pure-JS STORE ZIP with CRC-32 checksums). The export includes your `seed/` bundle (including v2 `provider.json` and any pinned `fallback.html`) plus the full `dev/runtime/` folder (`streamer.js`, `sandbox.js`, `validator.js`, `inference.js`, `morph.js`, `splitter.js`).

---

## Pre-Deployment CI/CD

Run the full 21-check security, contract, persona, streaming, validator, and exporter ZIP suite before pushing:

```bash
node dev/tests/runner.mjs
```

It runs with zero npm dependencies using Node.js (`>=20`) built-in modules (`fs`, `path`, `url`, `crypto`, `vm`) and verifies:
- Reflected XSS, prompt-injection, CSS `url()`/`@import` exfiltration, untrusted model URLs, secret leaks, CSP nonces, and freeform XSS stream sanitization.
- All 4 slots × 3 archetypes against `seed/contract.json`, unverified asset rejection, and Markdown/JSON Pointer splitting.
- Persona hardware/save-data budgets and offline downgrade behavior.
- Chunked SSE fence parsing (`streamer.js`), `advisory` vs `strict` contract enforcement (`validator.js`), and ZIP binary signatures + CRC-32 checksums (`exporter.js`).

GitHub Pages deployment is automated via `.github/workflows/`—every push to `main` runs `node dev/tests/runner.mjs` and publishes the static bundle.
