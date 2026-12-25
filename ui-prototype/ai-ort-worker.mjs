// Dedicated Web Worker isolating ONNX Runtime Web (WebGPU / WASM) execution.
// Physical worker.terminate() from the main thread guarantees instant recovery
// from driver hangs, WDDM TDR, ORT global init locks, or poisoned initWasm() state.

let ort = null;
let currentBackend = null;
let webgpuDevice = null;
let webgpuAdapterInfo = null;
let webgpuLimits = null;
let webgpuLostReason = null;
const sessions = new Map();

function buildConservativeLimits(adapterLimits) {
  if (!adapterLimits) return undefined;
  const pick = (key, maxCap) => {
    const val = Number(adapterLimits[key]);
    if (!Number.isFinite(val) || val <= 0) return undefined;
    return Math.min(val, maxCap);
  };
  const limits = {};
  const caps = {
    maxBufferSize: 1024 * 1024 * 1024,
    maxStorageBufferBindingSize: 512 * 1024 * 1024,
    maxStorageBuffersPerShaderStage: 10,
    maxComputeWorkgroupStorageSize: 32768,
    maxComputeInvocationsPerWorkgroup: 1024,
    maxComputeWorkgroupsPerDimension: 65535,
  };
  for (const [key, cap] of Object.entries(caps)) {
    const v = pick(key, cap);
    if (v !== undefined) limits[key] = v;
  }
  return Object.keys(limits).length ? limits : undefined;
}

async function initWebGpuDevice() {
  if (!globalThis.navigator?.gpu?.requestAdapter) {
    throw Object.assign(new Error('WebGPU unavailable in AI worker'), { code: 'AI_WEBGPU_UNAVAILABLE' });
  }
  const adapter = await globalThis.navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter || adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter) {
    throw Object.assign(new Error('No hardware WebGPU adapter available'), { code: 'AI_WEBGPU_UNAVAILABLE' });
  }
  const shaderF16 = Boolean(adapter.features?.has?.('shader-f16'));
  const requiredFeatures = shaderF16 ? ['shader-f16'] : [];
  const requiredLimits = buildConservativeLimits(adapter.limits);
  let device;
  try {
    device = await adapter.requestDevice({
      ...(requiredFeatures.length ? { requiredFeatures } : {}),
      ...(requiredLimits ? { requiredLimits } : {}),
    });
  } catch {
    // Retry with minimal feature request if strict limit negotiation is rejected by driver.
    device = await adapter.requestDevice(requiredFeatures.length ? { requiredFeatures } : undefined);
  }
  webgpuDevice = device;
  webgpuLostReason = null;
  webgpuAdapterInfo = adapter.info ? {
    vendor: adapter.info.vendor || '',
    architecture: adapter.info.architecture || '',
    description: adapter.info.description || '',
    device: adapter.info.device || '',
  } : null;
  webgpuLimits = device.limits ? {
    maxBufferSize: device.limits.maxBufferSize,
    maxStorageBufferBindingSize: device.limits.maxStorageBufferBindingSize,
    maxComputeWorkgroupStorageSize: device.limits.maxComputeWorkgroupStorageSize,
    maxStorageBuffersPerShaderStage: device.limits.maxStorageBuffersPerShaderStage,
  } : null;
  device.lost?.then?.(info => {
    webgpuLostReason = info?.message || info?.reason || 'WebGPU device lost';
    try {
      self.postMessage({ type: 'device-lost', reason: info?.reason || 'unknown', message: webgpuLostReason });
    } catch { /* ignore */ }
  });
  device.addEventListener?.('uncapturederror', ev => {
    const msg = ev?.error?.message || 'WebGPU uncaptured error';
    try {
      self.postMessage({ type: 'gpu-error', message: msg });
    } catch { /* ignore */ }
  });
  return { shaderF16, adapterInfo: webgpuAdapterInfo, limits: webgpuLimits };
}

function serializeError(error) {
  return {
    name: error?.name || 'Error',
    code: error?.code || 'AI_WORKER_ERROR',
    message: error?.message || String(error),
  };
}

function cloneTypedArray(data) {
  if (!data || !ArrayBuffer.isView(data)) return data;
  // Always slice to detach from WASM linear memory before structured transfer.
  if (typeof data.slice === 'function') return data.slice();
  return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
}

async function handleMessage(msg) {
  const { id, type } = msg;
  if (type === 'init') {
    const { ortModuleUrl, wasmMjsUrl, wasmBinary, backend = 'wasm', numThreads = 1 } = msg;
    const localUrl = new URL(ortModuleUrl, globalThis.location?.href);
    if (globalThis.location?.origin && localUrl.origin !== globalThis.location.origin) {
      throw Object.assign(new Error('Expected same-origin ORT module'), { code: 'AI_INVALID_ORT' });
    }
    const mod = await import(localUrl.href);
    if (!mod?.InferenceSession?.create || !mod?.Tensor) {
      throw Object.assign(new Error('Invalid ONNX Runtime module'), { code: 'AI_INVALID_ORT' });
    }
    ort = mod;
    currentBackend = backend;
    if (ort.env?.wasm) {
      if (wasmBinary && wasmBinary.byteLength > 0) {
        ort.env.wasm.wasmBinary = wasmBinary instanceof Uint8Array
          ? wasmBinary
          : new Uint8Array(wasmBinary.buffer ?? wasmBinary, wasmBinary.byteOffset ?? 0, wasmBinary.byteLength);
      }
      ort.env.wasm.wasmPaths = { mjs: wasmMjsUrl };
      ort.env.wasm.numThreads = Math.max(1, Number(numThreads) || 1);
      ort.env.wasm.proxy = false;
    }
    if (ort.env?.webgpu) {
      ort.env.webgpu.powerPreference = 'high-performance';
    }
    let gpuInfo = null;
    if (backend === 'webgpu') {
      gpuInfo = await initWebGpuDevice();
    }
    return {
      result: {
        backend,
        numThreads: ort.env?.wasm?.numThreads || 1,
        shaderF16: Boolean(gpuInfo?.shaderF16),
        adapterInfo: gpuInfo?.adapterInfo || null,
        limits: gpuInfo?.limits || null,
      },
    };
  }

  if (type === 'create-session') {
    if (!ort) throw Object.assign(new Error('AI worker not initialized'), { code: 'AI_WORKER_UNINITIALIZED' });
    const { modelId, bytes, externalData = [], backend = currentBackend } = msg;
    if (backend === 'webgpu' && webgpuLostReason) {
      throw Object.assign(new Error(`WebGPU device lost: ${webgpuLostReason}`), { code: 'AI_DEVICE_LOST' });
    }
    const existing = sessions.get(modelId);
    if (existing) {
      try { await existing.release?.(); } catch { /* best-effort */ }
      sessions.delete(modelId);
    }
    const modelBytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const ext = externalData.map(item => ({
      path: item.path,
      data: item.data instanceof Uint8Array ? item.data : new Uint8Array(item.data),
    }));
    const baseOpts = {
      logSeverityLevel: 3,
      graphOptimizationLevel: 'all',
      ...(ext.length ? { externalData: ext } : {}),
    };
    let session;
    let usedExplicitDevice = false;
    if (backend === 'webgpu' && webgpuDevice) {
      try {
        session = await ort.InferenceSession.create(modelBytes, {
          ...baseOpts,
          executionProviders: [{ name: 'webgpu', device: webgpuDevice }],
        });
        usedExplicitDevice = true;
      } catch (err) {
        if (webgpuLostReason) {
          throw Object.assign(new Error(`WebGPU device lost: ${webgpuLostReason}`), { code: 'AI_DEVICE_LOST' });
        }
        // Only fall back to string EP name if ORT rejected the device option object format.
        if (/invalid gpu device|unsupported.*option/i.test(String(err?.message || ''))) {
          session = await ort.InferenceSession.create(modelBytes, {
            ...baseOpts,
            executionProviders: ['webgpu'],
          });
        } else {
          throw err;
        }
      }
    } else {
      session = await ort.InferenceSession.create(modelBytes, {
        ...baseOpts,
        executionProviders: [backend],
      });
    }
    sessions.set(modelId, session);
    return {
      result: {
        modelId,
        backend,
        usedExplicitDevice,
        inputNames: [...(session.inputNames || [])],
        outputNames: [...(session.outputNames || [])],
      },
    };
  }

  if (type === 'run') {
    if (!ort) throw Object.assign(new Error('AI worker not initialized'), { code: 'AI_WORKER_UNINITIALIZED' });
    const { modelId, feeds } = msg;
    if (currentBackend === 'webgpu' && webgpuLostReason) {
      throw Object.assign(new Error(`WebGPU device lost: ${webgpuLostReason}`), { code: 'AI_DEVICE_LOST' });
    }
    const session = sessions.get(modelId);
    if (!session) throw Object.assign(new Error(`AI session missing: ${modelId}`), { code: 'AI_SESSION_MISSING' });
    const ortFeeds = {};
    for (const [name, feed] of Object.entries(feeds || {})) {
      ortFeeds[name] = new ort.Tensor(feed.type, feed.data, feed.dims);
    }
    const rawOutputs = await session.run(ortFeeds);
    const outputs = {};
    const transfers = [];
    for (const [name, tensor] of Object.entries(rawOutputs || {})) {
      let rawData = tensor.data;
      if (tensor.location === 'gpu-buffer' && typeof tensor.getData === 'function') {
        rawData = await tensor.getData();
      }
      const copy = cloneTypedArray(rawData);
      outputs[name] = {
        type: tensor.type,
        dims: [...(tensor.dims || [])],
        data: copy,
      };
      if (copy?.buffer instanceof ArrayBuffer) transfers.push(copy.buffer);
      try { tensor.dispose?.(); } catch { /* ignore */ }
    }
    return { result: { outputs }, transfers };
  }

  if (type === 'release-session') {
    const session = sessions.get(msg.modelId);
    if (session) {
      sessions.delete(msg.modelId);
      try { await session.release?.(); } catch { /* best-effort */ }
    }
    return { result: { released: true } };
  }

  if (type === 'dispose') {
    for (const session of sessions.values()) {
      try { await session.release?.(); } catch { /* best-effort */ }
    }
    sessions.clear();
    try { webgpuDevice?.destroy?.(); } catch { /* best-effort */ }
    webgpuDevice = null;
    return { result: { disposed: true } };
  }

  throw Object.assign(new Error(`Unknown AI worker message: ${type}`), { code: 'AI_UNKNOWN_OP' });
}

if (typeof self !== 'undefined') {
  self.onmessage = async event => {
    const msg = event.data;
    if (!msg || typeof msg.id === 'undefined') return;
    try {
      const { result, transfers } = await handleMessage(msg);
      self.postMessage({ id: msg.id, ok: true, result }, transfers || []);
    } catch (error) {
      self.postMessage({ id: msg.id, ok: false, error: serializeError(error) });
    }
  };
}
