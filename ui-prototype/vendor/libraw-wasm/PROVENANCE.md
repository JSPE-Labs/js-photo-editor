# LibRaw WASM development dependency

Upstream: https://github.com/ybouane/LibRaw-Wasm
Exact revision and SHA-256 file hashes: `REVISION.txt`, `manifest.json`.
Downloaded upstream JS/WASM are unmodified. The application Worker and converter live outside this vendor directory.

`package.json` declares ISC for the wrapper. The repository snapshot did not provide a standalone wrapper LICENSE file. JSPE selects LGPL-2.1 for LibRaw 0.22.1 and applies GPL-3.0-or-later to the incorporated copy under LGPL-2.1 §3. See [the combined work notice](../../raw-gpu-LICENSE.md). The original COPYRIGHT and alternative upstream texts are retained for provenance. The upstream build script pins LibRaw 0.22.1, Little-CMS 2.19.1 and Emscripten ports for JPEG, PNG and zlib. The wrapper's ISC declaration must not be mistaken for the license of the combined WASM binary.

This is a local development dependency, not a completed commercial-distribution license audit. Before publishing the monetized web/app build: obtain and retain the exact corresponding dependency sources and notices, verify binary/source reproducibility and Emscripten port versions, and fulfill the chosen LibRaw license's source/distribution requirements. Source pointers:

- https://github.com/LibRaw/LibRaw/tree/0.22.1
- https://github.com/mm2/Little-CMS/tree/lcms2.19.1
- https://github.com/emscripten-core/emscripten/tree/5.0.7

The public `example-sony.ARW` comes from the same wrapper revision and is retained only in local test evidence, not served as an app catalog asset. Its photograph redistribution permission has not been established; do not ship the sample as product content.
