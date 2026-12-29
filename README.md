# JIT-genUI
_Archived: local WebGPU inference proved too slow on everyday PCs_

**A lean, static-first, zero-dependency AI-first polymorphic web runtime.**

Drop a tiny set of base files, connect **any AI** (Hugging Face WebGPU, local disk weights, Ollama/LM Studio, or an OpenAI-compatible BYOK API key), and let a background agent invent and stream fresh, unique HTML+CSS on every visit—inside a strict CSP-sandboxed `<iframe>`.

When no AI is connected, JIT-genUI stays honest: it keeps the instant `<4 KB` `cover.html` visible with a **Connect an AI** launcher and a **View raw `model.html`** link. Nothing deterministic is ever disguised as AI.

- **Runtime footprint**: `<50 KB` total uncompressed across `/dev/runtime/` (zero npm deps, zero bundler, zero external CDNs/fonts)
- **Live Demo**: https://alexon-v8.github.io/jit-genui/
- **Visual Studio**: https://alexon-v8.github.io/jit-genui/dev/studio/

---

## Quick Start

```bash
node dev/serve.mjs
```

Opens locally at `http://127.0.0.1:4173/` and Studio at `http://127.0.0.1:4173/dev/studio/`.

### Core Seed Files (`/seed/`)

| File | Purpose |
| --- | --- |
| `seed.manifest.json` | Maps local paths or remote `https://` URLs |
| `meta.json` | Site title, description, and goal |
| `provider.json` | Optional default AI config (zero hardcoded keys) |
| `prompt.md` | Creative system prompt for the agent |
| `raw/{content.md,data.json,assets.json}` | Raw content & data |
| `model.html` | Loose inspiration & honest raw fallback |
| `cover.html` | Zero-JS `<4 KB` alive waiting screen |
| `splitter.json` | Optional lazy chunk triggers (`immediate`, `viewport`, `interaction`) |

---

## Connect Any AI

Open the floating bottom-right HUD pill (**`NO AI · Connect`** / **`LIVE AI · <model>`**):

1. **WebGPU (HF)**: Any Hugging Face repo ID/URL + optional runtime module URL (on-demand dynamic `import()`).
2. **Local LLM**: 1-click **Ollama** (`localhost:11434`) or **LM Studio** (`localhost:1234`) presets + **Ping Server**.
   - On CORS error: `OLLAMA_ORIGINS=* ollama serve` (and allow browser Private Network Access / localhost permission from `https://` pages).
3. **API Key (BYOK)**: OpenRouter, Groq, Gemini OpenAI-compat, or Custom (`sessionStorage` only).
4. **Disk Weights**: Select a local folder via `webkitdirectory`.

Use the **Vibe override** + **Temperature slider** and click **Spin Up New Page** for a fresh generation, or **Lock This Page** to pin it in `sessionStorage`.

---

## Security & CI

```bash
node dev/tests/runner.mjs
```

Verifies XSS & CSS `url()` exfiltration stripping, safe inline `<style>` preservation, secret-leak scanning, split SSE parsing, preamble/fence stripping, honest No-AI state, valid ZIP CRC-32 export, and the `<50 KB` runtime budget.
