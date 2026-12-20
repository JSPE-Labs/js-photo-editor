# JS Photo Editor — Web & Shared Engine (`ui-prototype/`)

Shared browser and desktop photo editor UI, 32-bit Linear DaVinci Wide Gamut (DWG) RAW pipeline, Oklab color grading, Direct WebGPU AINR client, catalog/preset schema migration, and multi-format export engine.

## Local Development Server

Run from the repository root (Node.js 24+):

```powershell
$env:REA_PREVIEW_PORT = '0'
node ui-prototype/server.mjs
```

The server sets the `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` headers required by LibRaw WASM and `SharedArrayBuffer`.

Optional AINR model path: set `JSPE_WEB_NR_MODEL` to the downloaded `selected-modes.jspe-mixed` path or place it in `ui-prototype/web-nr/models/`.
