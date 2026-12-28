# JIT-genUI

A lean, static-first, zero-dependency AI-first polymorphic web runtime.

Drop a small set of base files, connect **any AI** (Hugging Face WebGPU, local disk weights, Ollama/LM Studio, or an OpenAI-compatible BYOK API key), and let a background agent invent and stream fresh, unique HTML+CSS on every visit—inside a strict CSP-sandboxed iframe.

## Honest No-AI State
When no AI is connected, JIT-genUI never fakes output with deterministic templates. It keeps the instant `<4 KB` `cover.html` visible with a **Connect an AI** launcher and a **View raw `model.html`** link.

## Core Runtime (`/dev/runtime/` — <50 KB)
- **`morph.js`**: Loads `seed.manifest.json`, mounts zero-JS `cover.html` directly into the parent DOM, runs freeform or optional split-chunk synthesis, and cross-fades into the sandboxed iframe.
- **`inference.js` + `streamer.js`**: Real SSE & WebGPU callback streaming, strict HTML-tag preamble stripper, markdown fence unwrapper, live tok/s telemetry, and `AbortController` cancellation.
- **`sandbox.js`**: Strict DOMParser sanitizer stripping scripts, iframes, event handlers, unsafe URIs, `@import`, and external CSS `url(...)`, while preserving safe inline `<style>` and enforcing CSP `connect-src 'none'`.
- **`hud.js`**: Floating corner pill (`LIVE AI` green / `NO AI` amber), 4-tab AI picker, vibe override, temperature slider, **Spin Up New Page**, and **Lock This Page** (`sessionStorage`).
- **`splitter.js` & `orchestrator.js`**: Optional lazy chunking and multi-agent routing.

## Local Dev & Studio
Run `node dev/serve.mjs` → open `/` or `/dev/studio/`. Run `node dev/tests/runner.mjs` before deploying.
