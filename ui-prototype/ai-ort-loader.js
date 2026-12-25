(function (root, factory) {
  const api = factory();
  root.JspeAIOrtLoader = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis, function () {
  'use strict';
  const ORT_VERSION = '1.31.1';
  const vendor = '/vendor/onnxruntime-web/';
  const ASYNCIFY_WASM_MANIFEST = Object.freeze({
    modelId: 'ort-wasm-simd-threaded-asyncify-1.31.1', version: ORT_VERSION, tier: 'runtime', license: 'MIT',
    bytes: 28747738, sha256: 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec',
    parts: [
      { url: vendor + 'asyncify-wasm-parts/part-00.bin', bytes: 20971520, sha256: 'fdfe42aa423bb3c58ed9c596aa27b297b95264462235b09905f201d1735f48ac' },
      { url: vendor + 'asyncify-wasm-parts/part-01.bin', bytes: 7776218, sha256: 'b1f726483ea256d7a5255558922d4d2d136738bd6150d269ed2cd20452d31bab' },
    ],
  });

  function resolveAssetBase({ pathname = globalThis.location?.pathname, downloadBaseUrl } = {}) {
    return downloadBaseUrl?.replace(/\/+$/, '') || (pathname?.startsWith('/editor/') ? '/editor' : '');
  }

  function resolveWorkerAssets({ basePath = resolveAssetBase(), origin = globalThis.location?.href } = {}) {
    const prefix = basePath.replace(/\/+$/, '');
    const localVendor = new URL(prefix + vendor, origin);
    const workerUrl = new URL(prefix + '/ai-ort-worker.mjs', origin);
    if (globalThis.location?.origin && (localVendor.origin !== globalThis.location.origin || workerUrl.origin !== globalThis.location.origin)) {
      throw Error('Expected local ORT modules');
    }
    return {
      workerUrl: workerUrl.href,
      ortModuleUrl: new URL('ort.webgpu.min.mjs', localVendor).href,
      wasmMjsUrl: new URL('ort-wasm-simd-threaded.asyncify.mjs', localVendor).href,
      wasmManifestId: ASYNCIFY_WASM_MANIFEST.modelId,
    };
  }

  function createOrtLoader({ runtime, basePath = resolveAssetBase(), importModule = url => import(url), useWorker = typeof Worker === 'function' }) {
    const loader = async ({ signal, onProgress, budget }) => {
      if (globalThis.ort?.InferenceSession?.create && globalThis.ort.Tensor) return globalThis.ort;
      const wasmBinary = await runtime.loadModelBytes(ASYNCIFY_WASM_MANIFEST.modelId, { signal, onProgress });
      signal?.throwIfAborted();
      const local = new URL(basePath.replace(/\/+$/, '') + vendor, globalThis.location.href);
      if (local.origin !== globalThis.location.origin) throw Error('Expected local ORT modules');
      const ort = await importModule(new URL('ort.webgpu.min.mjs', local).href);
      signal?.throwIfAborted();
      Object.assign(ort.env.wasm, {
        wasmBinary, wasmPaths: { mjs: new URL('ort-wasm-simd-threaded.asyncify.mjs', local).href },
        numThreads: budget.ortWasmThreads, proxy: false,
      });
      return ort;
    };
    loader.getWorkerConfig = () => useWorker ? resolveWorkerAssets({ basePath }) : null;
    return loader;
  }

  async function probeModelHost({ fetch = globalThis.fetch, baseUrl = resolveAssetBase(), signal } = {}) {
    const response = await fetch(baseUrl.replace(/\/+$/, '') + '/ai-models/availability.json',
      { cache: 'no-store', signal, credentials: 'same-origin' });
    if (!response.ok) throw Error('Model host HTTP ' + response.status);
    const data = await response.json();
    return { available: data.available === true, ortWasmAvailable: data.ortWasmAvailable === true,
      models: data.models ?? data.modelCount ?? 0 };
  }
  return Object.freeze({ ORT_VERSION, ASYNCIFY_WASM_MANIFEST, resolveAssetBase, resolveWorkerAssets, createOrtLoader, probeModelHost });
});
