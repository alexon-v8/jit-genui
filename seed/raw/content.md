# JIT-genUI

AI-first, zero-build generative UI runtime — instant static cover, live `freeform` or `slot-strict` synthesis, and sandboxed CSP iframes.

You are looking at a live JIT-genUI v2 Seed Bundle. It paints an instant `<15 KB` cover in under 50 ms, then progressively streams and mounts sandboxed HTML/CSS—deterministically offline by default, or connected in one click to HF WebGPU, Ollama / LM Studio, BYOK, or local disk weights.

## Selected Work

### 1-Line Quickstart & Local Server
Drop JIT-genUI's `./dev` folder into any project and run `node dev/serve.mjs` to start a zero-dependency Node.js (`>=20`) HTTP server with `Cache-Control: no-store`, proper MIME types, and path-traversal protection—zero `npm install`, zero bundler.

### Vibe Lab: Roll A vs. Roll B
Open `/dev/studio/` to experiment inside the **Vibe Lab**. Compare two generated aesthetics side-by-side (**Roll A vs. Roll B**) in dual sandboxed iframes with live `tok/s` streaming telemetry.

### Pin as Fallback
Found a roll you love? Click **Pin as Fallback** to wrap its sanitized HTML and inline CSS into a standalone, zero-JS `fallback.html` inside your workspace—ready for instant offline paints and resilient static hosting.

### Freeform vs. Slot-Strict Modes
Choose **`freeform`** mode with advisory validation for full-page creative synthesis driven by the visitor vibe prompt bar, or switch to **`slot-strict`** mode to lock `hero`, `projects`, `deep-dive`, and `footer` against `contract.json` invariants.

## Architecture Note

Why use JIT-genUI v2? Traditional web apps ship heavy JS bundles and block on remote APIs. JIT-genUI flips the loading order into three progressive layers:

1. **Instant Cover (`cover.html`)**: Pure HTML and inline CSS under 15 KB that paints immediately in under 50 ms with zero scripts.
2. **AI-First Runtime (`dev/runtime/`)**: Vanilla ES2022 modules load the manifest, parse split-chunk SSE streams (`streamer.js`), enforce hardware/save-data budgets, cache via SHA-256 in IndexedDB, and support `freeform` or `slot-strict` synthesis.
3. **Sandboxed Stage (`sandbox.js`)**: Every streamed response is sanitized (stripping scripts, event handlers, unsafe URLs, and CSS exfiltration vectors), validated in `advisory` or `strict` mode (`validator.js`), and mounted in a `sandbox="allow-scripts"` iframe with a fresh per-mount CSP nonce.

## Contact

Launch the Visual Studio & Vibe Lab, spin up the local server with `node dev/serve.mjs`, or run the 21-check pre-deployment suite (`node dev/tests/runner.mjs`).

- Live Demo: [alexon-v8.github.io/jit-genui](https://alexon-v8.github.io/jit-genui/)
- Visual Studio: [alexon-v8.github.io/jit-genui/dev/studio](https://alexon-v8.github.io/jit-genui/dev/studio/)
- GitHub: [github.com/alexon-v8/jit-genui](https://github.com/alexon-v8/jit-genui)
