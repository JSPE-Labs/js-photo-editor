// Dedicated Web Worker isolating ONNX Runtime Web (WebGPU / WASM) execution.
// Physical worker.terminate() from the main thread guarantees instant recovery
// from driver hangs, WDDM TDR, ORT global init locks, or poisoned initWasm() state.

const DEFAULT_ADAPTER_TIMEOUT_MS = 15000;
const DEFAULT_DEVICE_TIMEOUT_MS = 15000;
const DEFAULT_READBACK_TIMEOUT_MS = 30000;
const DEFAULT_RELEASE_TIMEOUT_MS = 5000;
const DEFAULT_DISPOSE_DRAIN_TIMEOUT_MS = 5000;
const DEFAULT_MAX_SESSIONS = 4;
const DEFAULT_WEBGPU_SESSION_BUDGET_BYTES = 512 * 1024 * 1024;
const DEFAULT_WASM_SESSION_BUDGET_BYTES = 768 * 1024 * 1024;
const LOW_RAM_WEBGPU_SESSION_BUDGET_BYTES = 256 * 1024 * 1024;
const LOW_RAM_WASM_SESSION_BUDGET_BYTES = 384 * 1024 * 1024;

let ort = null;
let currentBackend = null;
let webgpuDevice = null;
let webgpuAdapterInfo = null;
let webgpuLimits = null;
let webgpuLostReason = null;
let disposed = false;
let workerGeneration = 0;

// Bounded VRAM-aware LRU session registry:
// modelId -> { modelId, session, backend, bytes, lastUsed, pinCount, pendingReadbacks, retiring, releasePromise }
const sessions = new Map();
// Concurrent create-session deduplication + byte reservation:
// modelId -> { generation, reservedBytes, promise }
const inFlightCreations = new Map();
// Active inference run promises for bounded dispose drain before webgpuDevice.destroy():
const activeRuns = new Set();
// Retiring sessions whose physical release() (or deferred GPU readback) has not settled yet:
const retiringSessions = new Set();
let lruSerial = 0;
let totalSessionBytes = 0;
let retiringSessionBytes = 0;
let maxSessionBytes = DEFAULT_WASM_SESSION_BUDGET_BYTES;
let maxSessions = DEFAULT_MAX_SESSIONS;

function resolveDefaultSessionBudget(backend, explicitDeviceMemory) {
  const dm = Number.isFinite(explicitDeviceMemory) && explicitDeviceMemory > 0
    ? explicitDeviceMemory
    : (Number.isFinite(globalThis.navigator?.deviceMemory) && globalThis.navigator.deviceMemory > 0
        ? globalThis.navigator.deviceMemory
        : null);
  const lowMem = dm !== null && dm <= 4;
  if (backend === 'webgpu') {
    return lowMem ? LOW_RAM_WEBGPU_SESSION_BUDGET_BYTES : DEFAULT_WEBGPU_SESSION_BUDGET_BYTES;
  }
  return lowMem ? LOW_RAM_WASM_SESSION_BUDGET_BYTES : DEFAULT_WASM_SESSION_BUDGET_BYTES;
}

function inFlightReservedBytes() {
  let sum = 0;
  for (const item of inFlightCreations.values()) sum += item.reservedBytes;
  return sum;
}

function accountedSessionBytes() {
  return totalSessionBytes + retiringSessionBytes + inFlightReservedBytes();
}

function accountedSessionCount() {
  return sessions.size + inFlightCreations.size;
}

function withTimeout(promise, ms, message, code) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(message), { code })), ms);
    timer.unref?.();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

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

async function initWebGpuDevice({
  adapterTimeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
  deviceTimeoutMs = DEFAULT_DEVICE_TIMEOUT_MS,
  generation = workerGeneration,
} = {}) {
  if (!globalThis.navigator?.gpu?.requestAdapter) {
    throw Object.assign(new Error('WebGPU unavailable in AI worker'), { code: 'AI_WEBGPU_UNAVAILABLE' });
  }
  const adapter = await withTimeout(
    globalThis.navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }),
    adapterTimeoutMs,
    'WebGPU requestAdapter timed out in AI worker',
    'AI_WEBGPU_TIMEOUT'
  );
  if (disposed || generation !== workerGeneration) {
    throw Object.assign(new Error('AI worker disposed during WebGPU init'), { code: 'AI_WORKER_DISPOSED' });
  }
  if (!adapter || adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter) {
    throw Object.assign(new Error('No hardware WebGPU adapter available'), { code: 'AI_WEBGPU_UNAVAILABLE' });
  }
  const shaderF16 = Boolean(adapter.features?.has?.('shader-f16'));
  const requiredFeatures = shaderF16 ? ['shader-f16'] : [];
  const requiredLimits = buildConservativeLimits(adapter.limits);

  const requestDeviceBounded = async (descriptor) => {
    let timedOut = false;
    const rawPromise = adapter.requestDevice(descriptor);
    // Destroy late-resolving GPUDevice if timeout, dispose, or generation switch already fired.
    rawPromise.then(lateDevice => {
      if ((timedOut || disposed || generation !== workerGeneration) && lateDevice && lateDevice !== webgpuDevice) {
        try { lateDevice.destroy?.(); } catch { /* ignore */ }
      }
    }, () => {});
    try {
      return await withTimeout(
        rawPromise,
        deviceTimeoutMs,
        'WebGPU requestDevice timed out in AI worker',
        'AI_WEBGPU_TIMEOUT'
      );
    } catch (err) {
      if (err?.code === 'AI_WEBGPU_TIMEOUT') timedOut = true;
      throw err;
    }
  };

  let device;
  try {
    device = await requestDeviceBounded({
      ...(requiredFeatures.length ? { requiredFeatures } : {}),
      ...(requiredLimits ? { requiredLimits } : {}),
    });
  } catch (err) {
    if (err?.code === 'AI_WEBGPU_TIMEOUT') throw err;
    // Retry with minimal feature request if strict limit negotiation is rejected by driver.
    device = await requestDeviceBounded(requiredFeatures.length ? { requiredFeatures } : undefined);
  }
  if (disposed || generation !== workerGeneration) {
    try { device?.destroy?.(); } catch { /* ignore */ }
    throw Object.assign(new Error('AI worker disposed during WebGPU init'), { code: 'AI_WORKER_DISPOSED' });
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
    if (webgpuDevice !== device) return;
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

function prepareTransferableOutput(rawData, { workerConstructed = false, ownedBuffers = new Set() } = {}) {
  if (!rawData || !ArrayBuffer.isView(rawData)) return rawData;
  // Always copy arbitrary runtime-returned views (tensor.data / tensor.getData())
  // into a fresh worker-owned ArrayBuffer so we NEVER detach ORT internal pools,
  // WASM linear memory, or hit DataCloneError on SharedArrayBuffer.
  if (workerConstructed) {
    const buf = rawData.buffer;
    const isPlainArrayBuffer = buf instanceof ArrayBuffer &&
      !(typeof SharedArrayBuffer === 'function' && buf instanceof SharedArrayBuffer);
    if (isPlainArrayBuffer && rawData.byteOffset === 0 && rawData.byteLength === buf.byteLength && !ownedBuffers.has(buf)) {
      ownedBuffers.add(buf);
      return rawData;
    }
  }
  const cloned = cloneTypedArray(rawData);
  if (cloned?.buffer instanceof ArrayBuffer) ownedBuffers.add(cloned.buffer);
  return cloned;
}

async function finalizeRetiringEntry(entry, releaseTimeoutMs = DEFAULT_RELEASE_TIMEOUT_MS) {
  if (!entry) return { released: false, deferred: false, releaseError: null };
  if (entry.releasePromise) return entry.releasePromise;
  if (!entry.session) {
    if (retiringSessions.delete(entry)) {
      retiringSessionBytes = Math.max(0, retiringSessionBytes - entry.bytes);
    }
    return { released: true, deferred: false, releaseError: null };
  }
  const sessionToRelease = entry.session;
  const runRelease = (async () => {
    let rawRelease;
    try {
      rawRelease = Promise.resolve(sessionToRelease.release?.());
    } catch (syncErr) {
      return { released: false, deferred: false, releaseError: serializeError(syncErr) };
    }
    // If a timed-out release eventually settles cleanly later, reclaim its retiring bytes.
    let timedOut = false;
    rawRelease.then(() => {
      if (timedOut) {
        entry.session = null;
        if (retiringSessions.delete(entry)) {
          retiringSessionBytes = Math.max(0, retiringSessionBytes - entry.bytes);
        }
      }
    }, () => {});
    try {
      await withTimeout(
        rawRelease,
        releaseTimeoutMs,
        'ORT session.release() timed out',
        'AI_SESSION_RELEASE_TIMEOUT'
      );
      entry.session = null;
      if (retiringSessions.delete(entry)) {
        retiringSessionBytes = Math.max(0, retiringSessionBytes - entry.bytes);
      }
      return { released: true, deferred: false, releaseError: null };
    } catch (err) {
      if (err?.code === 'AI_SESSION_RELEASE_TIMEOUT') timedOut = true;
      // Keep entry in retiringSessions so its unrecovered bytes stay accounted!
      return { released: false, deferred: false, releaseError: serializeError(err) };
    }
  })();
  entry.releasePromise = runRelease;
  return runRelease;
}

async function releaseSessionEntry(entry, { releaseTimeoutMs = DEFAULT_RELEASE_TIMEOUT_MS } = {}) {
  if (!entry) return { released: false, deferred: false, releaseError: null };
  if (sessions.get(entry.modelId) === entry) {
    sessions.delete(entry.modelId);
    totalSessionBytes = Math.max(0, totalSessionBytes - entry.bytes);
    if (!retiringSessions.has(entry)) {
      retiringSessions.add(entry);
      retiringSessionBytes += entry.bytes;
    }
  }
  entry.retiring = true;
  if (entry.pinCount > 0 || (entry.pendingReadbacks || 0) > 0) {
    // Report deferred honestly; bytes stay accounted in retiringSessionBytes until release settles.
    return { released: false, deferred: true, releaseError: null };
  }
  return finalizeRetiringEntry(entry, releaseTimeoutMs);
}

async function evictIdleSessionsFor(neededBytes, excludeModelId = null, releaseTimeoutMs = DEFAULT_RELEASE_TIMEOUT_MS) {
  const needsRoom = () => {
    const selfRes = excludeModelId ? inFlightCreations.get(excludeModelId) : null;
    const otherCount = sessions.size + inFlightCreations.size - (selfRes ? 1 : 0);
    const otherBytes = totalSessionBytes + retiringSessionBytes + inFlightReservedBytes() - (selfRes?.reservedBytes || 0);
    return otherCount + 1 > maxSessions || otherBytes + neededBytes > maxSessionBytes;
  };
  while (sessions.size > 0 && needsRoom()) {
    let victim = null;
    for (const entry of sessions.values()) {
      if (entry.modelId === excludeModelId || entry.pinCount > 0 || (entry.pendingReadbacks || 0) > 0 || entry.retiring) continue;
      if (!victim || entry.lastUsed < victim.lastUsed) victim = entry;
    }
    if (!victim) break; // Only pinned sessions remain; never evict an active run.
    await releaseSessionEntry(victim, { releaseTimeoutMs });
  }
}

export function getSessionStats() {
  return {
    count: sessions.size,
    totalSessionBytes,
    retiringSessionBytes,
    retiringCount: retiringSessions.size,
    inFlightCount: inFlightCreations.size,
    accountedBytes: accountedSessionBytes(),
    maxSessionBytes,
    maxSessions,
    modelIds: [...sessions.keys()],
    pinned: [...sessions.values()].filter(e => e.pinCount > 0).map(e => e.modelId),
  };
}

export async function handleMessage(msg) {
  const { type } = msg;
  if (type === 'init') {
    const gen = ++workerGeneration;
    disposed = false;
    const {
      ortModuleUrl,
      ortModule,
      wasmMjsUrl,
      wasmBinary,
      backend = 'wasm',
      numThreads = 1,
      adapterTimeoutMs = DEFAULT_ADAPTER_TIMEOUT_MS,
      deviceTimeoutMs = DEFAULT_DEVICE_TIMEOUT_MS,
      sessionBudgetBytes,
      maxSessions: requestedMaxSessions,
      deviceMemory,
    } = msg;
    let mod = ortModule;
    if (!mod) {
      const localUrl = new URL(ortModuleUrl, globalThis.location?.href);
      if (globalThis.location?.origin && localUrl.origin !== globalThis.location.origin) {
        throw Object.assign(new Error('Expected same-origin ORT module'), { code: 'AI_INVALID_ORT' });
      }
      mod = await import(localUrl.href);
    }
    if (disposed || gen !== workerGeneration) {
      throw Object.assign(new Error('AI worker disposed during init'), { code: 'AI_WORKER_DISPOSED' });
    }
    if (!mod?.InferenceSession?.create || !mod?.Tensor) {
      throw Object.assign(new Error('Invalid ONNX Runtime module'), { code: 'AI_INVALID_ORT' });
    }
    ort = mod;
    currentBackend = backend;
    maxSessionBytes = Number.isFinite(sessionBudgetBytes) && sessionBudgetBytes > 0
      ? Math.max(1, Math.floor(sessionBudgetBytes))
      : resolveDefaultSessionBudget(backend, deviceMemory);
    maxSessions = Number.isSafeInteger(requestedMaxSessions) && requestedMaxSessions >= 1
      ? requestedMaxSessions
      : DEFAULT_MAX_SESSIONS;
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
      gpuInfo = await initWebGpuDevice({ adapterTimeoutMs, deviceTimeoutMs, generation: gen });
    }
    return {
      result: {
        backend,
        numThreads: ort.env?.wasm?.numThreads || 1,
        shaderF16: Boolean(gpuInfo?.shaderF16),
        adapterInfo: gpuInfo?.adapterInfo || null,
        limits: gpuInfo?.limits || null,
        maxSessionBytes,
        maxSessions,
      },
    };
  }

  if (type === 'create-session') {
    if (disposed) throw Object.assign(new Error('AI worker is disposed'), { code: 'AI_WORKER_DISPOSED' });
    if (!ort) throw Object.assign(new Error('AI worker not initialized'), { code: 'AI_WORKER_UNINITIALIZED' });
    const {
      modelId,
      bytes,
      externalData = [],
      backend = currentBackend,
      estimatedBytes,
      releaseTimeoutMs = DEFAULT_RELEASE_TIMEOUT_MS,
    } = msg;
    if (backend === 'webgpu' && webgpuLostReason) {
      throw Object.assign(new Error(`WebGPU device lost: ${webgpuLostReason}`), { code: 'AI_DEVICE_LOST' });
    }
    // Deduplicate concurrent create-session requests for the same modelId so the
    // first session is NEVER leaked and totalSessionBytes is NEVER double-added.
    const inflight = inFlightCreations.get(modelId);
    if (inflight && inflight.generation === workerGeneration) {
      return inflight.promise;
    }

    const myGen = workerGeneration;
    const modelBytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const ext = externalData.map(item => ({
      path: item.path,
      data: item.data instanceof Uint8Array ? item.data : new Uint8Array(item.data),
    }));
    const rawBytes = modelBytes.byteLength + ext.reduce((sum, item) => sum + item.data.byteLength, 0);
    // Clamp estimatedBytes >= 1 so fractional/tiny values can never bypass budget accounting.
    const sessionBytes = Number.isFinite(estimatedBytes) && estimatedBytes > 0
      ? Math.max(1, Math.ceil(estimatedBytes))
      : Math.max(1, rawBytes * 2);

    if (sessionBytes > maxSessionBytes) {
      throw Object.assign(
        new Error(`AI session (${sessionBytes}B) exceeds max session budget (${maxSessionBytes}B)`),
        { code: 'AI_SESSION_BUDGET' }
      );
    }

    const createTask = (async () => {
      const existing = sessions.get(modelId);
      if (existing) {
        await releaseSessionEntry(existing, { releaseTimeoutMs });
      }
      if (disposed || myGen !== workerGeneration) {
        throw Object.assign(new Error('AI worker disposed during session creation'), { code: 'AI_WORKER_DISPOSED' });
      }
      // Evict idle unpinned sessions to make room, then re-verify hard capacity
      // BEFORE reserving/creating (reject cleanly if all victims are pinned/retiring).
      await evictIdleSessionsFor(sessionBytes, modelId, releaseTimeoutMs);
      if (disposed || myGen !== workerGeneration) {
        throw Object.assign(new Error('AI worker disposed during session creation'), { code: 'AI_WORKER_DISPOSED' });
      }
      // Exclude our own reservation entry from the pre-check by computing current usage without ourselves.
      const otherCount = sessions.size + (inFlightCreations.size - (inFlightCreations.has(modelId) ? 1 : 0));
      const otherBytes = totalSessionBytes + retiringSessionBytes + inFlightReservedBytes() -
        (inFlightCreations.get(modelId)?.reservedBytes || 0);
      if (otherCount >= maxSessions || otherBytes + sessionBytes > maxSessionBytes) {
        throw Object.assign(
          new Error('AI session budget exhausted by active or retiring sessions'),
          { code: 'AI_SESSION_BUDGET' }
        );
      }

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

      // Reject stale-generation publication if worker was disposed or re-initialized mid-create!
      if (disposed || myGen !== workerGeneration) {
        try { await withTimeout(Promise.resolve(session?.release?.()), releaseTimeoutMs, 'Stale session release timed out', 'AI_SESSION_RELEASE_TIMEOUT'); } catch { /* best-effort */ }
        throw Object.assign(new Error('AI worker disposed before session publication'), { code: 'AI_WORKER_DISPOSED' });
      }

      const superseded = sessions.get(modelId);
      if (superseded) {
        await releaseSessionEntry(superseded, { releaseTimeoutMs });
      }
      const entry = {
        modelId,
        session,
        backend,
        bytes: sessionBytes,
        lastUsed: ++lruSerial,
        pinCount: 0,
        pendingReadbacks: 0,
        retiring: false,
        releasePromise: null,
      };
      sessions.set(modelId, entry);
      totalSessionBytes += sessionBytes;
      return {
        result: {
          modelId,
          backend,
          usedExplicitDevice,
          estimatedBytes: sessionBytes,
          residentSessions: sessions.size,
          residentBytes: totalSessionBytes + retiringSessionBytes,
          inputNames: [...(session.inputNames || [])],
          outputNames: [...(session.outputNames || [])],
        },
      };
    })();

    const reservation = { generation: myGen, reservedBytes: sessionBytes, promise: createTask };
    inFlightCreations.set(modelId, reservation);
    try {
      return await createTask;
    } finally {
      if (inFlightCreations.get(modelId) === reservation) {
        inFlightCreations.delete(modelId);
      }
    }
  }

  if (type === 'run') {
    if (disposed) throw Object.assign(new Error('AI worker is disposed'), { code: 'AI_WORKER_DISPOSED' });
    if (!ort) throw Object.assign(new Error('AI worker not initialized'), { code: 'AI_WORKER_UNINITIALIZED' });
    const {
      modelId,
      feeds,
      readbackTimeoutMs = DEFAULT_READBACK_TIMEOUT_MS,
      releaseTimeoutMs = DEFAULT_RELEASE_TIMEOUT_MS,
    } = msg;
    const entry = sessions.get(modelId);
    if (!entry || !entry.session || entry.retiring) {
      throw Object.assign(new Error(`AI session missing: ${modelId}`), { code: 'AI_SESSION_MISSING' });
    }
    if (entry.backend === 'webgpu' && webgpuLostReason) {
      throw Object.assign(new Error(`WebGPU device lost: ${webgpuLostReason}`), { code: 'AI_DEVICE_LOST' });
    }

    entry.pinCount++;
    entry.lastUsed = ++lruSerial;
    let resolveRunDone;
    const runTracker = { entry, done: new Promise(r => { resolveRunDone = r; }) };
    activeRuns.add(runTracker);
    const ownedTensors = [];
    const deferredTensors = new Set();
    try {
      const ortFeeds = {};
      for (const [name, feed] of Object.entries(feeds || {})) {
        const tensor = new ort.Tensor(feed.type, feed.data, feed.dims);
        ownedTensors.push(tensor);
        ortFeeds[name] = tensor;
      }
      const rawOutputs = await entry.session.run(ortFeeds);
      for (const tensor of Object.values(rawOutputs || {})) {
        if (tensor) ownedTensors.push(tensor);
      }
      const outputs = {};
      const transfers = [];
      const ownedBuffers = new Set();
      for (const [name, tensor] of Object.entries(rawOutputs || {})) {
        // Check tensor.location BEFORE reading tensor.data! Reading .data on a
        // 'gpu-buffer' tensor throws in ONNX Runtime Web.
        let rawData;
        if (tensor.location === 'gpu-buffer' || (tensor.location && tensor.location !== 'cpu')) {
          if (typeof tensor.getData !== 'function') {
            throw Object.assign(new Error(`ORT tensor on ${tensor.location} lacks getData()`), { code: 'AI_TENSOR_READBACK' });
          }
          let settled = false;
          const rawGetData = Promise.resolve(tensor.getData());
          rawGetData.then(() => { settled = true; }, () => { settled = true; });
          try {
            rawData = await withTimeout(
              rawGetData,
              readbackTimeoutMs,
              'ORT GPU tensor getData() timed out',
              'AI_WEBGPU_TIMEOUT'
            );
          } catch (err) {
            if (!settled) {
              // On readback timeout, defer tensor.dispose() & session unpin until
              // the underlying GPU download physically settles so readback never races disposal.
              deferredTensors.add(tensor);
              entry.pendingReadbacks = (entry.pendingReadbacks || 0) + 1;
              entry.pinCount++;
              let resolveDeferred;
              const deferredTracker = { entry, done: new Promise(r => { resolveDeferred = r; }) };
              activeRuns.add(deferredTracker);
              rawGetData.finally(async () => {
                try { tensor?.dispose?.(); } catch { /* ignore */ }
                entry.pendingReadbacks = Math.max(0, (entry.pendingReadbacks || 1) - 1);
                entry.pinCount = Math.max(0, entry.pinCount - 1);
                try {
                  if (entry.retiring && entry.pinCount === 0 && entry.pendingReadbacks === 0 && entry.session) {
                    await finalizeRetiringEntry(entry, releaseTimeoutMs);
                  }
                } finally {
                  activeRuns.delete(deferredTracker);
                  resolveDeferred();
                }
              });
            }
            throw err;
          }
        } else {
          rawData = tensor.data;
        }
        const prepared = prepareTransferableOutput(rawData, { workerConstructed: false, ownedBuffers });
        outputs[name] = {
          type: tensor.type,
          dims: [...(tensor.dims || [])],
          data: prepared,
        };
        if (prepared?.buffer instanceof ArrayBuffer) transfers.push(prepared.buffer);
      }
      return { result: { outputs }, transfers };
    } finally {
      // Guarantee every non-deferred feed and output tensor is disposed even on exception.
      for (const tensor of ownedTensors) {
        if (deferredTensors.has(tensor)) continue;
        try { tensor?.dispose?.(); } catch { /* ignore */ }
      }
      entry.pinCount = Math.max(0, entry.pinCount - 1);
      try {
        if (entry.retiring && entry.pinCount === 0 && (entry.pendingReadbacks || 0) === 0 && entry.session) {
          await finalizeRetiringEntry(entry, releaseTimeoutMs);
        }
      } finally {
        activeRuns.delete(runTracker);
        resolveRunDone();
      }
    }
  }

  if (type === 'release-session') {
    const releaseTimeoutMs = msg.releaseTimeoutMs ?? DEFAULT_RELEASE_TIMEOUT_MS;
    const entry = sessions.get(msg.modelId);
    if (!entry) {
      return {
        result: {
          released: false,
          deferred: false,
          releaseError: null,
          missing: true,
          residentSessions: sessions.size,
          residentBytes: totalSessionBytes + retiringSessionBytes,
        },
      };
    }
    const outcome = await releaseSessionEntry(entry, { releaseTimeoutMs });
    return {
      result: {
        ...outcome,
        residentSessions: sessions.size,
        residentBytes: totalSessionBytes + retiringSessionBytes,
      },
    };
  }

  if (type === 'dispose') {
    const drainTimeoutMs = msg.drainTimeoutMs ?? DEFAULT_DISPOSE_DRAIN_TIMEOUT_MS;
    const releaseTimeoutMs = msg.releaseTimeoutMs ?? DEFAULT_RELEASE_TIMEOUT_MS;
    // Immediately reject new admissions and invalidate in-flight creations/inits.
    disposed = true;
    workerGeneration++;
    // Wait with bounded timeout for active pinned runs and in-flight creations to drain
    // BEFORE releasing sessions and BEFORE calling webgpuDevice.destroy().
    const pendingDrain = [
      ...[...activeRuns].map(r => r.done),
      ...[...inFlightCreations.values()].map(c => c.promise.catch(() => {})),
    ];
    let drained = true;
    if (pendingDrain.length > 0) {
      try {
        await withTimeout(
          Promise.allSettled(pendingDrain),
          drainTimeoutMs,
          'AI worker dispose drain timed out',
          'AI_DISPOSE_TIMEOUT'
        );
      } catch {
        drained = false;
      }
    }
    const releaseErrors = [];
    let deferredCount = 0;
    for (const entry of [...sessions.values()]) {
      const res = await releaseSessionEntry(entry, { releaseTimeoutMs });
      if (res.deferred) deferredCount++;
      if (res.releaseError) releaseErrors.push({ modelId: entry.modelId, error: res.releaseError });
    }
    for (const entry of [...retiringSessions]) {
      if (entry.pinCount === 0 && (entry.pendingReadbacks || 0) === 0 && entry.session) {
        const res = await finalizeRetiringEntry(entry, releaseTimeoutMs);
        if (res.releaseError) releaseErrors.push({ modelId: entry.modelId, error: res.releaseError });
      }
    }
    const dev = webgpuDevice;
    webgpuDevice = null;
    webgpuLostReason = null;
    try { dev?.destroy?.(); } catch { /* best-effort */ }
    return {
      result: {
        disposed: true,
        drained,
        deferredCount,
        releaseErrors,
        leakedBytes: retiringSessionBytes,
      },
    };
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
