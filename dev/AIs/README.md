# Local & Custom AI Configurations (`/dev/AIs/`)

This optional directory defines model backends that the JIT-genUI runtime can select when generating slots. Out of the box, `default.json` configures the zero-dependency `local-deterministic` compiler so the portfolio works completely offline with no weight downloads.

## Fallback Resolution Order

1. **Custom override** (`?model=` URL parameter or HUD selection)
2. **`/dev/AIs/default.json`** (this folder)
3. **`local-deterministic`** built-in compiler
4. **`static-fallback`** (`seed/fallback.html`)

## Options for Plugging In Models

### 1. Local Weight Folder inside `/dev/AIs/`
Place a model folder under `/dev/AIs/<model-id>/` containing your quantized weights (e.g. `.onnx`, `.bin`, `.safetensors`, or WebLLM shard files), and reference them from a JSON config:

```json
{
  "id": "my-local-model",
  "provider": "local-weights",
  "label": "My Local Model (Q4)",
  "modelType": "webllm",
  "weightPaths": ["./my-local-model/"],
  "webllmRuntimeUrl": "",
  "transformersRuntimeUrl": "",
  "notes": "Loaded from local static server."
}
```

### 2. Local Folder Picker (`webkitdirectory`) in the HUD
Open the runtime HUD and choose a local model directory via the folder picker. The browser reads manifests and weights directly from disk without uploading them anywhere.

### 3. Hugging Face Repo ID or URL
Pass any Hugging Face model repo ID or URL via `?model=<owner/repo>` or the HUD model field (for example, when a WebLLM or Transformers.js runtime URL is configured).

### 4. OpenAI-Compatible API Endpoint (Proxy or BYOK)
In the HUD, point the provider at a proxy URL or bring-your-own-key OpenAI-compatible `/v1/chat/completions` endpoint. Keys remain client-side in session memory unless explicitly persisted.
