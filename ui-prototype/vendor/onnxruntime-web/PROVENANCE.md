# ONNX Runtime Web 1.31.1

Copyright (c) Microsoft Corporation. [MIT](LICENSE). https://github.com/microsoft/onnxruntime

The WebGPU build loads Asyncify. No runtime or model bytes are required at initial page load. WASM and model weights are downloaded on demand, SHA-256 verified and cached locally. See [model credits](../../../desktop-prototype/notices/ai-models/PROVENANCE.md).

Unmodified npm distribution modules and on-demand WASM slices (20 MiB boundary). SHA-256 pins

- ort.webgpu.min.mjs 329cd956772397a1aedd668e911195d39afefb182f6fc14aafa4f08ac8d8f379
- ort-wasm-simd-threaded.asyncify.mjs 59cf781530e1a16df2a291d78798e3ec1152467edaec402d6f9599d85047c302
- ort-wasm-simd-threaded.asyncify.wasm ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec
- /vendor/onnxruntime-web/asyncify-wasm-parts/part-00.bin fdfe42aa423bb3c58ed9c596aa27b297b95264462235b09905f201d1735f48ac
- /vendor/onnxruntime-web/asyncify-wasm-parts/part-01.bin b1f726483ea256d7a5255558922d4d2d136738bd6150d269ed2cd20452d31bab
