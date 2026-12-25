(function (root, factory) {
  const api = factory();
  root.JspeAIRuntime = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis, function () {
  'use strict';

  const CACHE_DB_NAME = 'jspe-ai-models-v1';
  const CACHE_STORE_NAME = 'chunks';
  const CACHE_META_STORE = 'models';
  const CACHE_VERSION = 1;
  const MAX_CHUNK_BYTES = 24 * 1024 * 1024;
  const DEFAULT_INIT_TIMEOUT_MS = 30_000;
  const DEFAULT_RUN_TIMEOUT_MS = 60_000;
  const DEFAULT_DOWNLOAD_TIMEOUT_MS = 120_000;
  const DEFAULT_MAX_VRAM_FRACTION = 0.8;
  const RESERVED_CPU_CORES = 4;
  const SHA256_RE = /^[a-f0-9]{64}$/;
  const MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]{1,79}$/;

  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };

  class AIRuntimeError extends Error {
    constructor(code, message, cause) {
      super(message);
      this.name = 'AIRuntimeError';
      this.code = code;
      if (cause !== undefined) this.cause = cause;
    }
  }

  function isAbortError(error) {
    return (error?.name === 'AbortError' && !error?.isIdbError && error?.code !== 'AI_IDB_ERROR') ||
      error?.code === 'AI_ABORTED';
  }

  const STORAGE_ERROR_NAMES = new Set([
    'QuotaExceededError', 'UnknownError', 'InvalidStateError', 'DataCloneError',
    'ReadOnlyError', 'TransactionInactiveError', 'VersionError', 'SecurityError',
    'ConstraintError', 'NotFoundError',
  ]);
  const NON_STORAGE_ERROR_CODES = new Set([
    'AI_ABORTED', 'AI_HASH_MISMATCH', 'AI_SIZE_MISMATCH', 'AI_MODEL_NOT_CACHED',
    'AI_DOWNLOAD_HTTP', 'AI_DOWNLOAD_TIMEOUT', 'AI_DOWNLOAD_FAILED',
    'AI_UNKNOWN_MODEL', 'AI_INVALID_MANIFEST', 'AI_NO_BACKEND',
  ]);

  function isRecoverableStorageError(error, signal = null) {
    if (!error || signal?.aborted) return false;
    if (NON_STORAGE_ERROR_CODES.has(error.code)) return false;
    if (isAbortError(error)) return false;
    if (error.isIdbError || ['AI_NO_IDB', 'AI_IDB_ERROR', 'AI_STORAGE_QUOTA'].includes(error.code)) return true;
    if (STORAGE_ERROR_NAMES.has(error.name) || STORAGE_ERROR_NAMES.has(error.cause?.name)) return true;
    if (error.transactionErrorName && STORAGE_ERROR_NAMES.has(error.transactionErrorName)) return true;
    const msg = String(error.message || '').toLowerCase();
    return msg.includes('quota') || msg.includes('indexeddb') || msg.includes('idb transaction') || msg.includes('disk full');
  }

  function makeIdbError(txError, reqError, fallbackMsg) {
    const cause = txError || reqError || new Error(fallbackMsg);
    const err = new AIRuntimeError(
      cause?.name === 'QuotaExceededError' ? 'AI_STORAGE_QUOTA' : 'AI_IDB_ERROR',
      cause?.message || fallbackMsg,
      cause
    );
    err.isIdbError = true;
    err.errorName = cause?.name || 'Error';
    err.transactionErrorName = txError?.name || null;
    return err;
  }

  function sanitizeDiagnosticMessage(msg) {
    return String(msg || '')
      .replace(/[A-Za-z]:[\\/][^\s"'<>|]+/g, '<local-path>')
      .replace(/\/(?:Users|home)\/[^\s"'<>|]+/g, '<local-path>')
      .slice(0, 400);
  }

  function classifyGpuAdapter(info, isFallbackAdapter = false) {
    if (isFallbackAdapter || info?.isFallbackAdapter) return 'fallback';
    if (!info || typeof info !== 'object') return 'unknown';
    const vendor = String(info.vendor || '').toLowerCase();
    const desc = String(info.description || '').toLowerCase();
    const arch = String(info.architecture || '').toLowerCase();
    const dev = String(info.device || '').toLowerCase();
    const text = `${vendor} ${desc} ${arch} ${dev}`.trim();
    if (!text) return 'unknown';
    // Discrete NVIDIA / AMD RX / Radeon Pro / Intel discrete Arc A/B/Pro.
    if (/\b(nvidia|geforce|rtx|gtx|quadro|tesla|titan)\b/.test(text)) return 'discrete';
    if (/\b(rx\s*\d{3,4}|radeon\s+pro|radeon\s+vii|firepro|instinct|w\d{4})\b/.test(text)) return 'discrete';
    if (/\barc(?:\(tm\))?\s*(?:[ab][357]\d{2}|pro\s*[ab]?\d{2,3})\b/.test(text)) return 'discrete';
    // Integrated Intel / AMD / mobile / software adapters.
    if (/\b(microsoft\s+basic|warp|swiftshader|llvmpipe)\b/.test(text)) return 'fallback';
    if (/\b(intel|uhd|iris|hd\s*graphics|xe\s*graphics|arc\(tm\)\s*graphics|alder|raptor|meteor|lunar|arrow|tiger|ice|comet|coffee)\b/.test(text)) {
      return 'integrated';
    }
    if (/\b(amd|radeon|ati)\b/.test(text)) {
      if (/radeon\(tm\)\s*graphics|\bradeon\s+graphics\b|\bvega\s*\d|\b[678]\d0m\b|\b(cezanne|rembrandt|phoenix|hawk\s*point|strix|renoir|lucienne|barcelo|mendocino|picasso|raven)\b/.test(text)) {
        return 'integrated';
      }
      if (!desc || desc === 'amd' || /^amd\s+radeon(?:\(tm\))?\s*graphics?$/i.test(desc.trim())) {
        return 'integrated';
      }
      return 'unknown';
    }
    if (/\b(qualcomm|adreno|mali|apple)\b/.test(text)) return 'integrated';
    return 'unknown';
  }

  function isWebGpuPoisonError(error) {
    if (!error) return false;
    if (['AI_INIT_TIMEOUT', 'AI_RUN_TIMEOUT', 'AI_DEVICE_LOST', 'AI_WEBGPU_UNAVAILABLE'].includes(error.code)) {
      return true;
    }
    const msg = String(error.message || '').toLowerCase();
    return msg.includes('device lost') ||
      msg.includes('another webgpu ep inference session is being created') ||
      msg.includes("previous call to 'initwasm()' failed") ||
      msg.includes('initwasm') ||
      msg.includes('out of memory') ||
      /\boom\b/.test(msg) ||
      msg.includes('webgpu') ||
      msg.includes('d3d12') ||
      msg.includes('vk_error');
  }

  function isWasmThreadInitError(error) {
    if (!error) return false;
    if (error.code === 'AI_INIT_TIMEOUT' || error.code === 'AI_RUN_TIMEOUT') return true;
    const msg = String(error.message || '').toLowerCase();
    return msg.includes('initwasm') ||
      msg.includes('pthread') ||
      msg.includes('sharedarraybuffer') ||
      msg.includes('wasm') ||
      msg.includes('worker') ||
      msg.includes('memory') ||
      msg.includes('thread');
  }

  class WorkerTensor {
    constructor(type, data, dims) {
      this.type = type;
      this.data = data;
      this.dims = dims ? [...dims] : [data?.length ?? 0];
    }
  }

  function cloneFeedData(data) {
    if (!data) return data;
    if (ArrayBuffer.isView(data) && typeof data.slice === 'function') return data.slice();
    if (data instanceof ArrayBuffer) return data.slice(0);
    return data;
  }

  function cloneBytes(data) {
    if (!data) return null;
    if (data instanceof Uint8Array) return data.slice();
    if (data instanceof ArrayBuffer) return new Uint8Array(data.slice(0));
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    return null;
  }

  function buildConservativeWebGpuLimits(adapterLimits) {
    if (!adapterLimits) return undefined;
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
      const val = Number(adapterLimits[key]);
      if (Number.isFinite(val) && val > 0) limits[key] = Math.min(val, cap);
    }
    return Object.keys(limits).length ? limits : undefined;
  }

  function throwIfAborted(signal) {
    if (signal?.aborted) {
      throw new AIRuntimeError('AI_ABORTED', t('ai.runtime.aborted.error', null, 'AI 작업이 취소되었습니다.'));
    }
  }

  async function withTimeout(promise, ms, code, message, signal) {
    throwIfAborted(signal);
    let timer;
    let onAbort;
    const races = [promise];
    if (Number.isFinite(ms) && ms > 0) {
      races.push(new Promise((_, reject) => {
        timer = setTimeout(() => reject(new AIRuntimeError(code, message)), ms);
      }));
    }
    if (signal) {
      races.push(new Promise((_, reject) => {
        onAbort = () => reject(new AIRuntimeError('AI_ABORTED', t('ai.runtime.aborted.error', null, 'AI 작업이 취소되었습니다.')));
        signal.addEventListener('abort', onAbort, { once: true });
      }));
    }
    try {
      return await Promise.race(races);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    }
  }

  async function yieldToUi() {
    if (globalThis.scheduler?.yield) {
      await globalThis.scheduler.yield();
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }

  function toUint8Array(input) {
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    throw new AIRuntimeError('AI_INVALID_BYTES', 'Expected binary buffer');
  }

  async function sha256Hex(input) {
    const bytes = toUint8Array(input);
    const subtle = globalThis.crypto?.subtle;
    if (subtle?.digest) {
      const digest = await subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    }
    if (typeof require === 'function') {
      const nodeCrypto = require('node:crypto');
      return nodeCrypto.createHash('sha256').update(bytes).digest('hex');
    }
    throw new AIRuntimeError('AI_NO_CRYPTO', 'SHA-256 digest unavailable');
  }

  function getExecutionBudget(mode = 'webgpu') {
    const hw = Math.max(1, Number(globalThis.navigator?.hardwareConcurrency) || 4);
    const fallbackThreads = Math.max(1, hw - RESERVED_CPU_CORES);
    let prefsBudget = null;
    try {
      if (globalThis.jspeAIEditorBridge?.getExecutionBudget) {
        prefsBudget = globalThis.jspeAIEditorBridge.getExecutionBudget(mode);
      } else if (globalThis.V5Settings?.executionBudget && globalThis.v5Prefs) {
        prefsBudget = globalThis.V5Settings.executionBudget(globalThis.v5Prefs, mode === 'wasm' ? 'nano-cpu' : 'normal');
      }
    } catch {
      prefsBudget = null;
    }
    const maxCpuThreads = Math.max(1, Math.min(fallbackThreads, Number(prefsBudget?.cpuThreads) || fallbackThreads));
    const vramBudgetPercent = Math.max(20, Math.min(80, Number(prefsBudget?.vramBudgetPercent) || DEFAULT_MAX_VRAM_FRACTION * 100));
    const targetDutyFraction = Math.max(0.1, Math.min(0.85, Number(prefsBudget?.targetDutyFraction) || 0.8));
    const isDesktopTauriProtocol = globalThis.location?.protocol === 'jspe:' ||
      Boolean(globalThis.__TAURI__ || globalThis.__TAURI_INTERNALS__);
    // Cap ORT WASM worker threads at 4 for memory stability and UI responsiveness while always leaving >=4 cores free.
    // On Desktop Tauri / WebView2 custom protocol (jspe://), nested pthread workers inside a Dedicated Worker fail/hang.
    const ortWasmThreads = (globalThis.crossOriginIsolated && !isDesktopTauriProtocol)
      ? Math.max(1, Math.min(4, maxCpuThreads))
      : 1;
    return Object.freeze({
      hardwareConcurrency: hw,
      reservedCores: Math.min(RESERVED_CPU_CORES, hw - 1),
      maxCpuThreads,
      ortWasmThreads,
      vramBudgetPercent,
      targetDutyFraction,
      forceCpu: prefsBudget?.forceCpu ?? (globalThis.v5Prefs?.webGPU === false),
    });
  }

  function formatBytes(bytes) {
    const n = Math.max(0, Number(bytes) || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KiB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MiB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
  }

  function assertValidManifest(manifest) {
    if (!manifest || typeof manifest !== 'object') {
      throw new AIRuntimeError('AI_INVALID_MANIFEST', 'Model manifest must be an object');
    }
    if (!MODEL_ID_RE.test(manifest.modelId || '')) {
      throw new AIRuntimeError('AI_INVALID_MANIFEST', `Invalid modelId: ${manifest.modelId}`);
    }
    if (!SHA256_RE.test(manifest.sha256 || '')) {
      throw new AIRuntimeError('AI_INVALID_MANIFEST', `Model ${manifest.modelId} requires a 64-hex SHA-256 pin`);
    }
    if (!Number.isSafeInteger(manifest.bytes) || manifest.bytes <= 0) {
      throw new AIRuntimeError('AI_INVALID_MANIFEST', `Model ${manifest.modelId} requires positive integer bytes`);
    }
    if (!Array.isArray(manifest.parts) || manifest.parts.length === 0) {
      throw new AIRuntimeError('AI_INVALID_MANIFEST', `Model ${manifest.modelId} requires at least one part`);
    }
    const externalData = manifest.externalData ?? [];
    if (!Array.isArray(externalData) || externalData.some(part => !part?.path || typeof part.path !== 'string')) {
      throw new AIRuntimeError('AI_INVALID_MANIFEST', 'Invalid external data path');
    }
    for (const part of [...manifest.parts, ...externalData]) {
      if (!part || typeof part.url !== 'string' || !part.url) {
        throw new AIRuntimeError('AI_INVALID_MANIFEST', `Invalid part url for ${manifest.modelId}`);
      }
      if (!SHA256_RE.test(part.sha256 || '')) {
        throw new AIRuntimeError('AI_INVALID_MANIFEST', `Invalid part sha256 for ${manifest.modelId}`);
      }
      if (!Number.isSafeInteger(part.bytes) || part.bytes <= 0 || part.bytes > MAX_CHUNK_BYTES) {
        throw new AIRuntimeError('AI_INVALID_MANIFEST', `Part bytes out of range (<=24 MiB) for ${manifest.modelId}`);
      }
    }
    const total = manifest.parts.reduce((n, part) => n + part.bytes, 0);
    if (total !== manifest.bytes) {
      throw new AIRuntimeError('AI_INVALID_MANIFEST', `Part byte sum (${total}) != manifest bytes (${manifest.bytes}) for ${manifest.modelId}`);
    }
    if (typeof manifest.license !== 'string' || !manifest.license.trim()) {
      throw new AIRuntimeError('AI_INVALID_MANIFEST', `Model ${manifest.modelId} requires an explicit GPL-3.0-compatible license`);
    }
    return Object.freeze({
      ...manifest,
      externalData: Object.freeze(externalData.map(p => Object.freeze({ ...p }))),
      totalBytes: total + externalData.reduce((n, p) => n + p.bytes, 0),
      parts: Object.freeze(manifest.parts.map(p => Object.freeze({ ...p }))),
      executionProviders: Object.freeze([...(manifest.executionProviders || ['webgpu', 'wasm'])]),
      estimatedVramMiB: Math.max(0, Number(manifest.estimatedVramMiB) || 0),
    });
  }

  function createMemoryCache() {
    const models = new Map();
    const chunks = new Map();
    return {
      async getMeta(modelId) { return models.get(modelId) || null; },
      async putMeta(meta) { models.set(meta.modelId, { ...meta }); },
      async getChunk(key) { return chunks.get(key) || null; },
      async putChunk(key, bytes) { chunks.set(key, Uint8Array.from(bytes)); },
      async deleteChunks(keys) {
        for (const key of keys) chunks.delete(key);
      },
      async deleteModel(modelId) {
        const meta = models.get(modelId);
        if (meta?.chunkKeys) for (const k of meta.chunkKeys) chunks.delete(k);
        models.delete(modelId);
      },
      async clear() {
        models.clear();
        chunks.clear();
      },
      async list() {
        return [...models.values()].map(m => ({ ...m }));
      },
      async usage() {
        let totalBytes = 0;
        const items = [];
        for (const m of models.values()) {
          totalBytes += Number(m.bytes) || 0;
          items.push({ modelId: m.modelId, featureId: m.featureId || '', version: m.version || '', bytes: m.bytes || 0, sha256: m.sha256 || '', cachedAt: m.cachedAt || 0 });
        }
        return { totalBytes, count: items.length, models: items };
      },
    };
  }

  function createIndexedDbCache(dbName = CACHE_DB_NAME) {
    let dbPromise = null;
    function openDb() {
      if (!globalThis.indexedDB) {
        return Promise.reject(new AIRuntimeError('AI_NO_IDB', t('ai.runtime.noIdb.error', null, 'IndexedDB를 사용할 수 없습니다.')));
      }
      if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
          let req;
          try {
            req = globalThis.indexedDB.open(dbName, CACHE_VERSION);
          } catch (syncErr) {
            dbPromise = null;
            reject(makeIdbError(null, syncErr, t('ai.runtime.cacheOpen.error', null, 'AI 모델 캐시를 열지 못했습니다.')));
            return;
          }
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(CACHE_META_STORE)) {
              db.createObjectStore(CACHE_META_STORE, { keyPath: 'modelId' });
            }
            if (!db.objectStoreNames.contains(CACHE_STORE_NAME)) {
              db.createObjectStore(CACHE_STORE_NAME);
            }
          };
          req.onsuccess = () => {
            const db = req.result;
            db.onversionchange = () => {
              db.close();
              dbPromise = null;
            };
            resolve(db);
          };
          req.onerror = () => {
            dbPromise = null;
            reject(makeIdbError(null, req.error, t('ai.runtime.cacheOpen.error', null, 'AI 모델 캐시를 열지 못했습니다.')));
          };
        });
      }
      return dbPromise;
    }

    function runTx(stores, mode, fn) {
      return openDb().then(db => new Promise((resolve, reject) => {
        let settled = false;
        let requestError = null;
        let requestResult = null;
        const done = (err, val) => {
          if (settled) return;
          settled = true;
          if (err) reject(err);
          else resolve(val);
        };
        let tx;
        try {
          tx = db.transaction(stores, mode);
        } catch (syncErr) {
          done(makeIdbError(null, syncErr, 'IDB transaction open failed'));
          return;
        }
        tx.onabort = () => done(makeIdbError(tx.error, requestError, 'IDB transaction aborted'));
        tx.onerror = () => {
          if (!requestError && tx.error) requestError = tx.error;
          if (mode === 'readonly') done(makeIdbError(tx.error, requestError, 'IDB transaction error'));
        };
        tx.oncomplete = () => done(null, mode === 'readonly' ? requestResult : undefined);
        try {
          const req = fn(tx);
          if (req) {
            req.onsuccess = () => { requestResult = req.result; };
            req.onerror = () => {
              requestError = req.error;
              if (mode === 'readonly') done(makeIdbError(tx.error, req.error, 'IDB request error'));
            };
          }
        } catch (syncErr) {
          done(makeIdbError(tx.error, syncErr, 'IDB operation failed'));
          try { tx.abort(); } catch { /* ignore */ }
        }
      }));
    }

    return {
      async getMeta(modelId) {
        const result = await runTx(CACHE_META_STORE, 'readonly', tx => tx.objectStore(CACHE_META_STORE).get(modelId));
        return result || null;
      },
      async putMeta(meta) {
        await runTx(CACHE_META_STORE, 'readwrite', tx => tx.objectStore(CACHE_META_STORE).put({ ...meta }));
      },
      async getChunk(key) {
        const result = await runTx(CACHE_STORE_NAME, 'readonly', tx => tx.objectStore(CACHE_STORE_NAME).get(key));
        return result ? toUint8Array(result) : null;
      },
      async putChunk(key, bytes) {
        const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        await runTx(CACHE_STORE_NAME, 'readwrite', tx => tx.objectStore(CACHE_STORE_NAME).put(copy, key));
      },
      async deleteChunks(keys) {
        await runTx(CACHE_STORE_NAME, 'readwrite', tx => {
          const chunks = tx.objectStore(CACHE_STORE_NAME);
          for (const key of keys) chunks.delete(key);
        });
      },
      async deleteModel(modelId) {
        const meta = await this.getMeta(modelId);
        await runTx([CACHE_META_STORE, CACHE_STORE_NAME], 'readwrite', tx => {
          const chunkStore = tx.objectStore(CACHE_STORE_NAME);
          if (meta?.chunkKeys) {
            for (const k of meta.chunkKeys) chunkStore.delete(k);
          }
          tx.objectStore(CACHE_META_STORE).delete(modelId);
        });
      },
      async clear() {
        await runTx([CACHE_META_STORE, CACHE_STORE_NAME], 'readwrite', tx => {
          tx.objectStore(CACHE_META_STORE).clear();
          tx.objectStore(CACHE_STORE_NAME).clear();
        });
      },
      async list() {
        return (await runTx(CACHE_META_STORE, 'readonly', tx => tx.objectStore(CACHE_META_STORE).getAll())) || [];
      },
      async usage() {
        const list = await this.list();
        let totalBytes = 0;
        const models = list.map(m => {
          const bytes = Number(m.bytes) || 0;
          totalBytes += bytes;
          return { modelId: m.modelId, featureId: m.featureId || '', version: m.version || '', bytes, sha256: m.sha256 || '', cachedAt: m.cachedAt || 0 };
        });
        return { totalBytes, count: models.length, models };
      },
    };
  }

  /**
   * Serializes heavy GPU inference tasks globally across AI features.
   * Ensures at most one heavy GPU workload executes at any time, with AbortSignal support.
   */
  class SerialGpuScheduler {
    constructor({ isExternalBusy = () => false, pollMs = 150 } = {}) {
      this._queue = [];
      this._running = false;
      this._activeTask = null;
      this._isExternalBusy = isExternalBusy;
      this._pollMs = pollMs;
    }

    get busy() {
      return this._running || Boolean(this._activeTask);
    }

    get activeLabel() {
      return this._activeTask?.label || null;
    }

    get pendingCount() {
      return this._queue.length;
    }

    async run(label, task, { signal, priority = 0 } = {}) {
      throwIfAborted(signal);
      return new Promise((resolve, reject) => {
        const entry = { label, task, signal, priority, resolve, reject, cancelled: false };
        const onAbort = () => {
          entry.cancelled = true;
          const idx = this._queue.indexOf(entry);
          if (idx >= 0) {
            this._queue.splice(idx, 1);
            reject(new AIRuntimeError('AI_ABORTED', t('ai.runtime.aborted.error', null, 'AI 작업이 취소되었습니다.')));
          }
        };
        if (signal) {
          entry.onAbort = onAbort;
          signal.addEventListener('abort', onAbort, { once: true });
        }
        let insertAt = this._queue.length;
        for (let i = 0; i < this._queue.length; i++) {
          if (priority > this._queue[i].priority) {
            insertAt = i;
            break;
          }
        }
        this._queue.splice(insertAt, 0, entry);
        this._pump();
      });
    }

    async _pump() {
      if (this._running) return;
      this._running = true;
      try {
        while (this._queue.length > 0) {
          // Wait politely while an external GPU pipeline (e.g. AINR) owns the GPU
          // before popping the next entry so higher-priority arrivals can preempt.
          while (this._queue.length > 0 && this._isExternalBusy()) {
            await new Promise(r => setTimeout(r, this._pollMs));
          }
          if (!this._queue.length) break;
          const entry = this._queue.shift();
          if (entry.cancelled || entry.signal?.aborted) {
            if (entry.signal && entry.onAbort) entry.signal.removeEventListener('abort', entry.onAbort);
            if (!entry.cancelled) {
              entry.reject(new AIRuntimeError('AI_ABORTED', t('ai.runtime.aborted.error', null, 'AI 작업이 취소되었습니다.')));
            }
            continue;
          }
          this._activeTask = entry;
          try {
            const result = await entry.task({ signal: entry.signal });
            entry.resolve(result);
          } catch (error) {
            entry.reject(error);
          } finally {
            this._activeTask = null;
            if (entry.signal && entry.onAbort) entry.signal.removeEventListener('abort', entry.onAbort);
          }
        }
      } finally {
        this._running = false;
      }
    }
  }

  function createAIRuntime(options = {}) {
    const demoMode = Boolean(options.demoMode);
    const dbName = options.dbName || (demoMode ? `${CACHE_DB_NAME}:demo` : CACHE_DB_NAME);
    const cache = options.cache || (globalThis.indexedDB ? createIndexedDbCache(dbName) : createMemoryCache());
    const fetcher = options.fetch || ((...args) => globalThis.fetch(...args));
    const scheduler = options.scheduler || new SerialGpuScheduler({
      isExternalBusy: options.isExternalBusy || (() => Boolean(globalThis.ainrRunning || globalThis.ainrBusy)),
    });
    const registry = new Map();
    const sessions = new Map();
    const pendingDownloads = new Map();
    let maxActiveSessions = Math.max(1, Number(options.maxActiveSessions) || 2);
    let modelHostAvailable = false;
    let downloadBaseUrl = options.downloadBaseUrl || '';
    let ortModulePromise = null;
    let ortLoader = options.ortLoader || null;
    let cachedBackendProbe = null;
    const initTimeoutMs = Math.max(50, Number(options.initTimeoutMs) || DEFAULT_INIT_TIMEOUT_MS);
    const defaultRunTimeoutMs = Math.max(50, Number(options.runTimeoutMs) || DEFAULT_RUN_TIMEOUT_MS);
    const workerFactory = options.workerFactory || null;
    const useWorkerOption = options.useWorker;
    let webgpuDisabledForSession = false;
    let webgpuValidated = false;
    let demotedTier = null;
    let wasmSingleThreadForSession = false;
    let lastError = null;
    let lastStorageError = null;
    const workersByBackend = new Map();
    let workerRpcSeq = 0;
    let inThreadWebGpuDevice = null;
    const TIER_STORAGE_KEY = demoMode ? 'jspe-ai-quality-tier-demo' : 'jspe-ai-quality-tier';
    const VALID_TIERS = ['auto', 'lite', 'high'];
    let qualityTier = (() => {
      try {
        const saved = globalThis.localStorage?.getItem?.(TIER_STORAGE_KEY);
        if (VALID_TIERS.includes(saved)) return saved;
      } catch { /* ignore storage restrictions */ }
      return options.qualityTier && VALID_TIERS.includes(options.qualityTier) ? options.qualityTier : 'auto';
    })();

    function recordError(code, message) {
      lastError = {
        code: String(code || 'AI_ERROR'),
        message: sanitizeDiagnosticMessage(message),
        at: Date.now(),
      };
      return lastError;
    }

    function recordStorageError(diag = {}) {
      const err = diag.error || null;
      lastStorageError = {
        phase: String(diag.phase || 'unknown'),
        dbName: String(diag.dbName || dbName),
        storeName: String(diag.storeName || ''),
        modelId: diag.modelId ? String(diag.modelId) : null,
        partIndex: Number.isInteger(diag.partIndex) ? diag.partIndex : null,
        requestedBytes: Number.isFinite(diag.requestedBytes) ? diag.requestedBytes : 0,
        errorName: String(diag.errorName || err?.errorName || err?.name || 'Error'),
        causeName: diag.causeName ?? (err?.cause?.name || null),
        transactionErrorName: diag.transactionErrorName ?? (err?.transactionErrorName || null),
        inferenceCompleted: Boolean(diag.inferenceCompleted),
        elapsedMs: Number.isFinite(diag.elapsedMs) ? Math.round(diag.elapsedMs) : 0,
        message: sanitizeDiagnosticMessage(diag.message || err?.message || ''),
        at: Date.now(),
      };
      return lastStorageError;
    }

    function disableWebGpuForSession(reason = 'WebGPU execution failed', code = 'AI_WEBGPU_DISABLED') {
      const changed = !webgpuDisabledForSession;
      webgpuDisabledForSession = true;
      demotedTier = 'lite';
      cachedBackendProbe = null;
      recordError(code, reason);
      if (changed) {
        emit({ type: 'webgpu-disabled', code, message: sanitizeDiagnosticMessage(reason) });
      }
    }

    function getQualityTier() {
      return qualityTier;
    }

    function setQualityTier(nextTier) {
      const normalized = VALID_TIERS.includes(nextTier) ? nextTier : 'auto';
      if (qualityTier === normalized) return qualityTier;
      qualityTier = normalized;
      try {
        globalThis.localStorage?.setItem?.(TIER_STORAGE_KEY, normalized);
      } catch { /* ignore storage restrictions */ }
      emit({ type: 'quality-tier-changed', tier: qualityTier });
      return qualityTier;
    }

    async function resolveEffectiveTier({ refresh = false } = {}) {
      const probe = await detectBackend({ refresh });
      const manifestApi = globalThis.JspeAIModelManifest;
      if (manifestApi?.resolveEffectiveTier) {
        return manifestApi.resolveEffectiveTier(qualityTier, {
          webgpu: probe.webgpu,
          shaderF16: probe.shaderF16,
          isFallback: probe.isFallbackAdapter,
          isFallbackAdapter: probe.isFallbackAdapter,
          gpuClass: probe.gpuClass,
          adapterLimits: probe.adapterLimits,
          webgpuValidated: probe.webgpuValidated,
          webgpuDisabledForSession: probe.webgpuDisabledForSession,
          demotedTier: probe.demotedTier,
        });
      }
      if (qualityTier === 'lite' || probe.webgpuDisabledForSession) return 'lite';
      if (qualityTier === 'high') return probe.webgpu ? 'high' : 'lite';
      if (probe.demotedTier === 'lite') return 'lite';
      return (probe.webgpu && probe.shaderF16 && !probe.isFallbackAdapter) ? 'high' : 'lite';
    }

    async function selectModelId({ featureId, role, tier = null, backend = null } = {}) {
      const effectiveTier = (tier === 'lite' || tier === 'high') ? tier : await resolveEffectiveTier();
      const probe = await detectBackend();
      const ep = backend || probe.preferredBackend || 'wasm';
      const manifestApi = globalThis.JspeAIModelManifest;
      if (manifestApi?.selectModelId) {
        return manifestApi.selectModelId({
          featureId, role, tier: effectiveTier, backend: ep, shaderF16: probe.shaderF16,
        });
      }
      return null;
    }
    const listeners = new Set();

    function emit(event) {
      for (const fn of listeners) {
        try { fn(event); } catch { /* Listener errors must not break runtime state. */ }
      }
    }

    function onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    }

    function registerModel(manifest) {
      const frozen = assertValidManifest(manifest);
      registry.set(frozen.modelId, frozen);
      return frozen;
    }

    function getManifest(modelId) {
      const m = registry.get(modelId);
      if (!m) throw new AIRuntimeError('AI_UNKNOWN_MODEL', `Unknown AI model: ${modelId}`);
      return m;
    }

    function listRegisteredModels() {
      return [...registry.values()].filter(model => model.tier !== 'runtime');
    }

    function resolvePartUrl(url) {
      if (/^https?:\/\//i.test(url) || url.startsWith('blob:') || url.startsWith('data:')) return url;
      if (downloadBaseUrl) {
        const base = downloadBaseUrl.replace(/\/+$/, '');
        const rel = url.replace(/^\/+/, '');
        return `${base}/${rel}`;
      }
      return globalThis.location?.pathname?.startsWith('/editor/') && url.startsWith('/') ? '/editor' + url : url;
    }

    function setDownloadBaseUrl(url) {
      downloadBaseUrl = typeof url === 'string' ? url.trim() : '';
    }

    async function fetchChunkVerified(part, { signal, onBytes, timeoutMs = DEFAULT_DOWNLOAD_TIMEOUT_MS } = {}) {
      const url = resolvePartUrl(part.url);
      const controller = new AbortController();
      const onParentAbort = () => controller.abort();
      if (signal) {
        if (signal.aborted) throw new AIRuntimeError('AI_ABORTED', t('ai.runtime.aborted.error', null, 'AI 작업이 취소되었습니다.'));
        signal.addEventListener('abort', onParentAbort, { once: true });
      }
      let timer;
      try {
        if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
          timer = setTimeout(() => controller.abort(), timeoutMs);
        }
        const isCrossOrigin = globalThis.location?.href && new URL(url, globalThis.location.href).origin !== globalThis.location.origin;
        const response = await fetcher(url, { signal: controller.signal, credentials: isCrossOrigin ? 'omit' : 'same-origin' });
        if (!response.ok) {
          throw new AIRuntimeError('AI_DOWNLOAD_HTTP', t('ai.runtime.downloadHttp.error', { status: response.status }, '모델 다운로드에 실패했습니다 (HTTP {status}).'));
        }
        const out = new Uint8Array(part.bytes);
        let offset = 0;
        if (response.body?.getReader) {
          const reader = response.body.getReader();
          while (true) {
            throwIfAborted(signal);
            const { done, value } = await reader.read();
            if (done) break;
            if (offset + value.byteLength > part.bytes) {
              await reader.cancel();
              throw new AIRuntimeError('AI_SIZE_MISMATCH', `Chunk exceeded declared size (${part.bytes})`);
            }
            out.set(value, offset);
            offset += value.byteLength;
            onBytes?.(value.byteLength);
          }
        } else {
          const buf = toUint8Array(await response.arrayBuffer());
          if (buf.byteLength !== part.bytes) {
            throw new AIRuntimeError('AI_SIZE_MISMATCH', `Chunk size mismatch: got ${buf.byteLength}, expected ${part.bytes}`);
          }
          out.set(buf);
          offset = buf.byteLength;
          onBytes?.(offset);
        }
        if (offset !== part.bytes) {
          throw new AIRuntimeError('AI_SIZE_MISMATCH', `Chunk incomplete: got ${offset}, expected ${part.bytes}`);
        }
        const digest = await sha256Hex(out);
        if (digest !== part.sha256) {
          throw new AIRuntimeError('AI_HASH_MISMATCH', t('ai.runtime.hashMismatch.error', null, '모델 파일 무결성(SHA-256) 검증에 실패했습니다.'));
        }
        return out;
      } catch (error) {
        if (error instanceof AIRuntimeError) throw error;
        if (signal?.aborted) {
          throw new AIRuntimeError('AI_ABORTED', t('ai.runtime.aborted.error', null, 'AI 작업이 취소되었습니다.'), error);
        }
        if (controller.signal.aborted) {
          throw new AIRuntimeError('AI_DOWNLOAD_TIMEOUT', t('ai.runtime.downloadTimeout.error', null, '모델 다운로드 시간이 초과되었습니다.'), error);
        }
        throw new AIRuntimeError('AI_DOWNLOAD_FAILED', t('ai.runtime.downloadFailed.error', null, '모델 다운로드 중 오류가 발생했습니다.'), error);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onParentAbort);
      }
    }

    async function loadModelFiles(modelId, { signal, onProgress, downloadIfMissing = true } = {}) {
      const manifest = getManifest(modelId);
      throwIfAborted(signal);

      // Coalesce concurrent requests for the same model when no independent cancellation conflicts occur.
      const existing = pendingDownloads.get(modelId);
      if (existing) {
        if (!signal && !existing.signal) return existing.work;
        // Independent callers can cancel without rolling back another writer's chunks.
        await withTimeout(existing.work.catch(() => {}), 0, null, null, signal);
        return loadModelFiles(modelId, { signal, onProgress, downloadIfMissing });
      }

      const work = (async () => {
        const opStart = performance.now();
        const files = [...manifest.parts, ...manifest.externalData];
        const chunkKeys = files.map((part, idx) => `${modelId}:${manifest.version || '1'}:part-${idx}:${part.sha256}`);
        let meta = null;
        let cacheReadable = true;
        try {
          meta = await cache.getMeta(modelId);
        } catch (error) {
          throwIfAborted(signal);
          if (!isRecoverableStorageError(error, signal)) throw error;
          cacheReadable = false;
          recordStorageError({
            phase: 'cache-read-meta',
            dbName,
            storeName: CACHE_META_STORE,
            modelId,
            partIndex: null,
            requestedBytes: 0,
            error,
            inferenceCompleted: false,
            elapsedMs: performance.now() - opStart,
          });
        }
        let cacheHit = Boolean(cacheReadable && meta && meta.sha256 === manifest.sha256 && meta.bytes === manifest.totalBytes);

        const assembled = new Uint8Array(manifest.bytes);
        const externalData = [];
        const partOffsets = [];
        let writeOffset = 0;
        let receivedBytes = 0;
        function append(i, chunk) {
          if (i < manifest.parts.length) {
            partOffsets[i] = writeOffset;
            assembled.set(chunk, writeOffset);
            writeOffset += chunk.byteLength;
          } else {
            externalData.push({ path: files[i].path, data: chunk });
          }
        }

        if (cacheHit) {
          let allChunksValid = true;
          let storageReadFailed = false;
          for (let i = 0; i < files.length; i++) {
            throwIfAborted(signal);
            const part = files[i];
            let chunk = null;
            try {
              chunk = await cache.getChunk(chunkKeys[i]);
            } catch (error) {
              throwIfAborted(signal);
              if (!isRecoverableStorageError(error, signal)) throw error;
              storageReadFailed = true;
              allChunksValid = false;
              recordStorageError({
                phase: 'cache-read-chunk',
                dbName,
                storeName: CACHE_STORE_NAME,
                modelId,
                partIndex: i,
                requestedBytes: part.bytes,
                error,
                inferenceCompleted: false,
                elapsedMs: performance.now() - opStart,
              });
              break;
            }
            if (!chunk || chunk.byteLength !== part.bytes) {
              allChunksValid = false;
              break;
            }
            const partHash = await sha256Hex(chunk);
            if (partHash !== part.sha256) {
              allChunksValid = false;
              break;
            }
            append(i, chunk);
            receivedBytes += part.bytes;
            onProgress?.({ phase: 'cache-verify', modelId, loadedBytes: receivedBytes, totalBytes: manifest.totalBytes, value: receivedBytes / manifest.totalBytes });
          }
          if (allChunksValid) {
            const fullHash = await sha256Hex(assembled);
            if (fullHash === manifest.sha256) {
              emit({ type: 'model-cache-hit', modelId, bytes: manifest.totalBytes });
              return { bytes: assembled, externalData };
            }
          }
          if (!storageReadFailed) {
            // Corrupt cache entry: purge immediately before refusing or redownloading.
            try { await cache.deleteModel(modelId); } catch { /* Best-effort purge. */ }
            emit({ type: 'model-cache-purged', modelId, reason: 'hash-mismatch' });
          }
          externalData.length = 0;
          partOffsets.length = 0;
          writeOffset = 0;
          receivedBytes = 0;
        }

        if (!downloadIfMissing) {
          throw new AIRuntimeError('AI_MODEL_NOT_CACHED', t('ai.runtime.notCached.error', { model: modelId }, '모델이 캐시되어 있지 않습니다: {model}'));
        }

        // Download and verify ALL chunk hashes + assembled main-model SHA-256 FIRST
        // before touching IndexedDB persistence.
        for (let i = 0; i < files.length; i++) {
          throwIfAborted(signal);
          const part = files[i];
          const chunk = await fetchChunkVerified(part, {
            signal,
            onBytes: n => {
              receivedBytes += n;
              onProgress?.({
                phase: 'download',
                modelId,
                partIndex: i,
                partCount: files.length,
                loadedBytes: receivedBytes,
                totalBytes: manifest.totalBytes,
                value: Math.min(1, receivedBytes / manifest.totalBytes),
              });
            },
          });
          throwIfAborted(signal);
          append(i, chunk);
        }

        const fullDigest = await sha256Hex(assembled);
        throwIfAborted(signal);
        if (fullDigest !== manifest.sha256) {
          throw new AIRuntimeError('AI_HASH_MISMATCH', t('ai.runtime.hashMismatch.error', null, '모델 파일 무결성(SHA-256) 검증에 실패했습니다.'));
        }

        // Best-effort IDB persistence separated from inference:
        // - Never blocks current inference on QuotaExceededError / IDB failure
        // - Never caches unverified bytes
        // - Never deletes pre-existing valid chunks shared by another tab
        const newlyWrittenKeys = [];
        let persistPhase = 'cache-write-chunk';
        let persistStore = CACHE_STORE_NAME;
        let persistPartIndex = null;
        let persistRequestedBytes = manifest.totalBytes;
        try {
          for (let i = 0; i < files.length; i++) {
            throwIfAborted(signal);
            const part = files[i];
            persistPhase = 'cache-write-chunk';
            persistStore = CACHE_STORE_NAME;
            persistPartIndex = i;
            persistRequestedBytes = part.bytes;
            let alreadyPresent = false;
            try {
              const existingChunk = await cache.getChunk(chunkKeys[i]);
              if (existingChunk && existingChunk.byteLength === part.bytes) {
                alreadyPresent = true;
              }
            } catch {
              alreadyPresent = false;
            }
            if (alreadyPresent) continue;
            const chunkView = i < manifest.parts.length
              ? assembled.subarray(partOffsets[i], partOffsets[i] + part.bytes)
              : externalData[i - manifest.parts.length].data;
            await cache.putChunk(chunkKeys[i], chunkView);
            newlyWrittenKeys.push(chunkKeys[i]);
          }
          throwIfAborted(signal);
          persistPhase = 'cache-write-meta';
          persistStore = CACHE_META_STORE;
          persistPartIndex = null;
          persistRequestedBytes = manifest.totalBytes;
          await cache.putMeta({
            modelId,
            featureId: manifest.featureId || '',
            version: manifest.version || '1',
            bytes: manifest.totalBytes,
            sha256: manifest.sha256,
            chunkKeys,
            cachedAt: Date.now(),
          });
          emit({ type: 'model-cached', modelId, bytes: manifest.totalBytes });
        } catch (error) {
          if (newlyWrittenKeys.length && !(await cache.getMeta(modelId).catch(() => null))) {
            try { await cache.deleteChunks(newlyWrittenKeys); } catch { /* Never clobber original error. */ }
          }
          if (isAbortError(error) || signal?.aborted) throw error;
          if (!isRecoverableStorageError(error, signal)) throw error;
          recordStorageError({
            phase: persistPhase,
            dbName,
            storeName: persistStore,
            modelId,
            partIndex: persistPartIndex,
            requestedBytes: persistRequestedBytes,
            error,
            inferenceCompleted: false,
            elapsedMs: performance.now() - opStart,
          });
          emit({
            type: 'model-cache-persist-skipped',
            modelId,
            reason: (typeof error?.code === 'string' && error.code) ? error.code : (error?.name || 'QuotaExceededError'),
            requestedBytes: persistRequestedBytes,
            phase: persistPhase,
          });
        }
        return { bytes: assembled, externalData };
      })();

      pendingDownloads.set(modelId, { work, signal });
      try {
        return await work;
      } finally {
        if (pendingDownloads.get(modelId)?.work === work) pendingDownloads.delete(modelId);
      }
    }

    async function loadModelBytes(modelId, options) {
      return (await loadModelFiles(modelId, options)).bytes;
    }

    async function isModelCached(modelId) {
      const manifest = getManifest(modelId);
      try {
        const meta = await cache.getMeta(modelId);
        return Boolean(meta && meta.sha256 === manifest.sha256 && meta.bytes === manifest.totalBytes);
      } catch (error) {
        if (isRecoverableStorageError(error)) return false;
        throw error;
      }
    }

    async function detectBackend({ refresh = false, signal } = {}) {
      throwIfAborted(signal);
      const budget = getExecutionBudget('webgpu');
      if (!refresh && cachedBackendProbe &&
          cachedBackendProbe.budget.forceCpu === budget.forceCpu &&
          cachedBackendProbe.webgpuDisabledForSession === webgpuDisabledForSession &&
          cachedBackendProbe.webgpuValidated === webgpuValidated &&
          cachedBackendProbe.demotedTier === demotedTier &&
          cachedBackendProbe.wasmSingleThreadForSession === wasmSingleThreadForSession) {
        return Object.freeze({ ...cachedBackendProbe, budget });
      }
      const result = {
        webgpu: false,
        shaderF16: false,
        isFallbackAdapter: false,
        wasm: typeof WebAssembly === 'object',
        crossOriginIsolated: Boolean(globalThis.crossOriginIsolated),
        preferredBackend: 'unavailable',
        adapterInfo: null,
        adapterLimits: null,
        gpuClass: 'unknown',
        webgpuDisabledForSession,
        webgpuValidated,
        demotedTier,
        wasmSingleThreadForSession,
        budget,
      };
      if (!budget.forceCpu && globalThis.navigator?.gpu?.requestAdapter) {
        try {
          const adapter = await withTimeout(
            globalThis.navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }),
            10_000,
            'AI_GPU_TIMEOUT',
            'WebGPU requestAdapter timed out', signal
          );
          if (adapter) {
            result.isFallbackAdapter = Boolean(adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter);
            result.shaderF16 = Boolean(adapter.features?.has?.('shader-f16'));
            result.adapterInfo = adapter.info ? {
              vendor: adapter.info.vendor || '',
              architecture: adapter.info.architecture || '',
              description: adapter.info.description || '',
              device: adapter.info.device || '',
            } : null;
            result.adapterLimits = adapter.limits ? {
              maxBufferSize: adapter.limits.maxBufferSize,
              maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
              maxComputeWorkgroupStorageSize: adapter.limits.maxComputeWorkgroupStorageSize,
              maxStorageBuffersPerShaderStage: adapter.limits.maxStorageBuffersPerShaderStage,
            } : null;
            result.gpuClass = classifyGpuAdapter(result.adapterInfo, result.isFallbackAdapter);
            result.webgpu = !result.isFallbackAdapter && !webgpuDisabledForSession;
          }
        } catch {
          throwIfAborted(signal);
          result.webgpu = false;
        }
      }
      result.preferredBackend = result.webgpu ? 'webgpu' : (result.wasm ? 'wasm' : 'unavailable');
      cachedBackendProbe = Object.freeze(result);
      return cachedBackendProbe;
    }

    function getWorkerConfig() {
      if (useWorkerOption === false) return null;
      if (typeof ortLoader?.getWorkerConfig === 'function') {
        const cfg = ortLoader.getWorkerConfig();
        if (cfg) return cfg;
      }
      if (workerFactory) {
        return {
          workerUrl: '/ai-ort-worker.mjs',
          ortModuleUrl: '/vendor/onnxruntime-web/ort.webgpu.min.mjs',
          wasmMjsUrl: '/vendor/onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs',
          wasmManifestId: null,
        };
      }
      return null;
    }

    function shouldUseWorker() {
      if (useWorkerOption === false) return false;
      // Honor an explicitly pre-injected in-memory ORT module (e.g. test stand-in) unless a custom workerFactory is supplied.
      if (!workerFactory && globalThis.ort?.InferenceSession?.create && globalThis.ort.Tensor) return false;
      const cfg = getWorkerConfig();
      if (!cfg) return false;
      return typeof workerFactory === 'function' || typeof globalThis.Worker === 'function';
    }

    function isWorkerActive(workerState) {
      return Boolean(workerState && workersByBackend.get(workerState.backend) === workerState);
    }

    function terminateWorker(workerState, reason) {
      if (!workerState) return;
      if (workersByBackend.get(workerState.backend) === workerState) {
        workersByBackend.delete(workerState.backend);
      }
      const err = reason instanceof Error
        ? reason
        : new AIRuntimeError('AI_WORKER_TERMINATED', String(reason || 'AI worker terminated'));
      for (const pending of workerState.pending.values()) {
        pending.reject(err);
      }
      workerState.pending.clear();
      for (const [id, entry] of [...sessions.entries()]) {
        if (entry.workerRef === workerState) sessions.delete(id);
      }
      try { workerState.worker.terminate?.(); } catch { /* ignore */ }
      emit({ type: 'worker-terminated', backend: workerState.backend, numThreads: workerState.numThreads, message: err.message });
    }

    function terminateAllWorkers(reason) {
      for (const workerState of [...workersByBackend.values()]) {
        terminateWorker(workerState, reason);
      }
    }

    function sendWorkerRpc(workerState, payload, { timeoutMs = initTimeoutMs, timeoutCode = 'AI_INIT_TIMEOUT', timeoutMessage = t('ai.runtime.initTimeout.error', null, 'AI 모델 초기화 시간이 초과되었습니다.'), signal = null, transfers = [] } = {}) {
      throwIfAborted(signal);
      if (!isWorkerActive(workerState)) {
        return Promise.reject(new AIRuntimeError('AI_WORKER_TERMINATED', 'AI worker no longer active'));
      }
      const id = ++workerRpcSeq;
      const rawPromise = new Promise((resolve, reject) => {
        workerState.pending.set(id, { resolve, reject });
        try {
          workerState.worker.postMessage({ id, ...payload }, transfers);
        } catch (err) {
          workerState.pending.delete(id);
          reject(err);
        }
      });
      return withTimeout(rawPromise, timeoutMs, timeoutCode, timeoutMessage, signal).catch(error => {
        workerState.pending.delete(id);
        throw error;
      });
    }

    async function ensureWorkerReady(backend, { wasmBinary = null, workerConfig, signal, onProgress } = {}) {
      const budget = getExecutionBudget(backend);
      const desiredThreads = backend === 'wasm'
        ? (wasmSingleThreadForSession ? 1 : budget.ortWasmThreads)
        : 1;
      const existing = workersByBackend.get(backend);
      if (existing && existing.ready && (backend !== 'wasm' || existing.numThreads === desiredThreads)) {
        return existing;
      }
      if (existing) {
        terminateWorker(existing, 'Recreating AI worker');
      }
      const create = workerFactory || (url => new globalThis.Worker(url, { type: 'module' }));
      const worker = create(workerConfig.workerUrl, { backend, numThreads: desiredThreads });
      const workerState = {
        worker,
        backend,
        numThreads: desiredThreads,
        ready: false,
        pending: new Map(),
        sessionIds: new Set(),
      };
      worker.onmessage = event => {
        const data = event?.data;
        if (!data) return;
        if (data.type === 'device-lost') {
          const lostErr = new AIRuntimeError('AI_DEVICE_LOST', data.message || 'WebGPU device lost');
          disableWebGpuForSession(lostErr.message, 'AI_DEVICE_LOST');
          terminateWorker(workerState, lostErr);
          return;
        }
        if (data.type === 'gpu-error') {
          recordError('AI_GPU_ERROR', data.message || 'WebGPU error');
          return;
        }
        const pending = workerState.pending.get(data.id);
        if (!pending) return;
        workerState.pending.delete(data.id);
        if (data.ok) {
          pending.resolve(data.result);
        } else {
          const e = data.error || {};
          pending.reject(new AIRuntimeError(e.code || 'AI_WORKER_ERROR', e.message || 'AI worker error'));
        }
      };
      worker.onerror = event => {
        const err = new AIRuntimeError('AI_WORKER_CRASH', event?.message || 'AI worker error');
        terminateWorker(workerState, err);
      };
      workersByBackend.set(backend, workerState);
      onProgress?.({ phase: 'session-init', backend, value: null });
      try {
        const binaryCopy = (wasmBinary && wasmBinary.byteLength > 0) ? cloneBytes(wasmBinary) : null;
        const initTransfers = binaryCopy?.buffer instanceof ArrayBuffer ? [binaryCopy.buffer] : [];
        await sendWorkerRpc(workerState, {
          type: 'init',
          ortModuleUrl: workerConfig.ortModuleUrl,
          wasmMjsUrl: workerConfig.wasmMjsUrl,
          wasmBinary: binaryCopy,
          backend,
          numThreads: desiredThreads,
        }, {
          timeoutMs: initTimeoutMs,
          timeoutCode: 'AI_INIT_TIMEOUT',
          timeoutMessage: t('ai.runtime.initTimeout.error', null, 'AI 모델 초기화 시간이 초과되었습니다.'),
          signal,
          transfers: initTransfers,
        });
        workerState.ready = true;
        return workerState;
      } catch (error) {
        terminateWorker(workerState, error);
        throw error;
      }
    }

    async function getInThreadWebGpuDevice() {
      if (inThreadWebGpuDevice && !inThreadWebGpuDevice._lost) return inThreadWebGpuDevice;
      if (!globalThis.navigator?.gpu?.requestAdapter) return null;
      const adapter = await withTimeout(
        globalThis.navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }),
        10_000,
        'AI_GPU_TIMEOUT',
        'WebGPU requestAdapter timed out'
      );
      if (!adapter || adapter.isFallbackAdapter || adapter.info?.isFallbackAdapter) return null;
      const requiredFeatures = adapter.features?.has?.('shader-f16') ? ['shader-f16'] : [];
      const requiredLimits = buildConservativeWebGpuLimits(adapter.limits);
      let device;
      try {
        device = await adapter.requestDevice({
          ...(requiredFeatures.length ? { requiredFeatures } : {}),
          ...(requiredLimits ? { requiredLimits } : {}),
        });
      } catch {
        device = await adapter.requestDevice(requiredFeatures.length ? { requiredFeatures } : undefined);
      }
      if (device) {
        device.lost?.then?.(() => { device._lost = true; });
        inThreadWebGpuDevice = device;
      }
      return device;
    }

    async function ensureOrt({ backend = 'webgpu', signal, onProgress } = {}) {
      if (ortModulePromise) return ortModulePromise;
      if (!ortLoader) {
        throw new AIRuntimeError('AI_NO_ORT_LOADER', t('ai.runtime.noOrt.error', null, 'ONNX Runtime Web 로더가 구성되지 않았습니다.'));
      }
      ortModulePromise = (async () => {
        try {
          const budget = getExecutionBudget(backend);
          const ort = await ortLoader({ backend, budget, signal, onProgress, runtime });
          if (!ort?.InferenceSession?.create || !ort?.Tensor) {
            throw new AIRuntimeError('AI_INVALID_ORT', 'Invalid ONNX Runtime module');
          }
          if (ort.env?.wasm) {
            ort.env.wasm.numThreads = wasmSingleThreadForSession ? 1 : budget.ortWasmThreads;
            ort.env.wasm.proxy = false;
          }
          return ort;
        } catch (error) {
          ortModulePromise = null;
          throw error;
        }
      })();
      return ortModulePromise;
    }

    async function evictIfNeeded(targetModelId) {
      if (sessions.size < maxActiveSessions) return;
      const oldest = [...sessions.entries()]
        .filter(([id, entry]) => id !== targetModelId && entry.inFlight === 0)
        .sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (oldest) {
        await releaseSession(oldest[0]);
      }
    }

    async function finishRelease(entry) {
      if (entry.inFlight || !entry.pendingRelease) return;
      entry.pendingRelease = false;
      try {
        if (entry.workerRef && isWorkerActive(entry.workerRef)) {
          entry.workerRef.sessionIds.delete(entry.modelId);
          await sendWorkerRpc(entry.workerRef, { type: 'release-session', modelId: entry.modelId }, { timeoutMs: 5000 }).catch(() => {});
        } else {
          await entry.session?.release?.();
        }
      } catch { /* Best-effort session cleanup. */ }
      emit({ type: 'session-released', modelId: entry.modelId });
    }

    async function releaseSession(modelId) {
      const entry = sessions.get(modelId);
      if (!entry) return;
      sessions.delete(modelId);
      entry.pendingRelease = true;
      if (!entry.inFlight) await finishRelease(entry);
    }

    async function disposeAllSessions() {
      await Promise.all([...sessions.keys()].map(releaseSession));
      terminateAllWorkers('Disposing all AI sessions');
      if (inThreadWebGpuDevice) {
        try { inThreadWebGpuDevice.destroy?.(); } catch { /* best-effort */ }
        inThreadWebGpuDevice = null;
      }
    }

    // ORT does not interrupt submitted GPU work in-thread. On cancellation keep the
    // coordinator lease until the outstanding call retires, and dispose late sessions.
    async function runOrt(operation, gpuLease, timeout, code, message, signal, cleanup) {
      try {
        return await withTimeout(operation, timeout, code, message, signal);
      } catch (error) {
        if (isAbortError(error) || error.code === code) {
          const retired = Promise.resolve(operation).then(cleanup || (() => {})).catch(() => {});
          // A stalled backend must not permanently lock RAW, preview and AINR.
          gpuLease?.onDrain(() => withTimeout(retired, initTimeoutMs, code, message));
        }
        throw error;
      }
    }

    async function prepareSession(modelId, { signal, onProgress, preferredProviders }) {
      const manifest = getManifest(modelId);
      throwIfAborted(signal);
      const cached = sessions.get(modelId);
      const forceCpu = getExecutionBudget().forceCpu || webgpuDisabledForSession;
      if (cached && cached.sha256 === manifest.sha256 &&
          !(cached.backend === 'webgpu' && forceCpu) &&
          (!cached.workerRef || isWorkerActive(cached.workerRef))) {
        return { cached };
      }
      if (cached) await releaseSession(modelId);
      const probe = await detectBackend({ signal });
      throwIfAborted(signal);
      const candidates = (preferredProviders || manifest.executionProviders).filter(ep => {
        if (ep === 'webgpu') return probe.webgpu && !webgpuDisabledForSession;
        if (ep === 'wasm') return probe.wasm;
        return false;
      });
      if (!candidates.length) {
        throw new AIRuntimeError('AI_NO_BACKEND', t('ai.runtime.noBackend.error', null, '이 환경에서 지원하는 AI 실행 백엔드(WebGPU/WASM)가 없습니다.'));
      }

      const { bytes, externalData } = await loadModelFiles(modelId, { signal, onProgress });
      throwIfAborted(signal);

      if (shouldUseWorker()) {
        const workerConfig = getWorkerConfig();
        let wasmBinary = null;
        const needsWorkerInit = candidates.some(ep => !workersByBackend.get(ep)?.ready);
        if (needsWorkerInit && workerConfig.wasmManifestId && registry.has(workerConfig.wasmManifestId)) {
          wasmBinary = await loadModelBytes(workerConfig.wasmManifestId, { signal, onProgress });
          throwIfAborted(signal);
        }
        return { bytes, externalData, candidates, workerMode: true, workerConfig, wasmBinary, sha256: manifest.sha256 };
      }

      // The loader also fetches and verifies the split ORT WASM binary.
      const ort = await withTimeout(ensureOrt({ backend: candidates[0], signal, onProgress }),
        initTimeoutMs + 2 * DEFAULT_DOWNLOAD_TIMEOUT_MS, 'AI_INIT_TIMEOUT', t('ai.runtime.initTimeout.error', null, 'AI 모델 초기화 시간이 초과되었습니다.'), signal);
      return { bytes, externalData, candidates, ort, workerMode: false, sha256: manifest.sha256 };
    }

    async function createWorkerSessionWithRecovery(modelId, plan, { signal, onProgress }) {
      const { bytes, externalData, candidates, workerConfig, wasmBinary } = plan;
      let lastErr = null;
      const proxyOrt = { Tensor: WorkerTensor };

      for (const ep of candidates) {
        if (ep === 'webgpu' && webgpuDisabledForSession) continue;
        const attemptBackend = async targetEp => {
          throwIfAborted(signal);
          onProgress?.({ phase: 'session-init', modelId, backend: targetEp, value: null });
          const workerState = await ensureWorkerReady(targetEp, { wasmBinary, workerConfig, signal, onProgress });
          await evictIfNeeded(modelId);
          throwIfAborted(signal);
          const modelBytesCopy = cloneBytes(bytes);
          const extPayload = externalData.map(item => ({ path: item.path, data: cloneBytes(item.data) }));
          const sessionTransfers = [];
          if (modelBytesCopy?.buffer instanceof ArrayBuffer) sessionTransfers.push(modelBytesCopy.buffer);
          for (const item of extPayload) {
            if (item.data?.buffer instanceof ArrayBuffer && !sessionTransfers.includes(item.data.buffer)) {
              sessionTransfers.push(item.data.buffer);
            }
          }
          const meta = await sendWorkerRpc(workerState, {
            type: 'create-session',
            modelId,
            bytes: modelBytesCopy,
            externalData: extPayload,
            backend: targetEp,
          }, {
            timeoutMs: initTimeoutMs,
            timeoutCode: 'AI_INIT_TIMEOUT',
            timeoutMessage: t('ai.runtime.initTimeout.error', null, 'AI 모델 초기화 시간이 초과되었습니다.'),
            signal,
            transfers: sessionTransfers,
          });
          workerState.sessionIds.add(modelId);
          const entry = {
            modelId,
            sha256: plan.sha256,
            backend: targetEp,
            workerRef: workerState,
            session: { inputNames: meta.inputNames || [], outputNames: meta.outputNames || [] },
            ort: proxyOrt,
            lastUsed: Date.now(),
            inFlight: 0,
            pendingRelease: false,
            activeRuns: new Set(),
          };
          sessions.set(modelId, entry);
          emit({
            type: 'session-created',
            modelId,
            backend: targetEp,
            isolatedWorker: true,
            usedExplicitDevice: Boolean(meta.usedExplicitDevice),
          });
          return entry;
        };

        try {
          return await attemptBackend(ep);
        } catch (error) {
          lastErr = error;
          if (isAbortError(error) || signal?.aborted) {
            terminateWorker(workersByBackend.get(ep), error);
            throw error;
          }
          // Physically terminate hung/poisoned worker immediately — ZERO 30s gpuLease.onDrain freeze!
          terminateWorker(workersByBackend.get(ep), error);
          recordError(error.code || 'AI_INIT_FAILED', error.message || String(error));
          if (ep === 'webgpu') {
            disableWebGpuForSession(error.message || String(error), error.code || 'AI_WEBGPU_FAILED');
            emit({ type: 'backend-fallback', modelId, failedBackend: ep, message: error?.message || String(error) });
            continue;
          }
          if (ep === 'wasm' && !wasmSingleThreadForSession && getExecutionBudget('wasm').ortWasmThreads > 1 && isWasmThreadInitError(error)) {
            wasmSingleThreadForSession = true;
            cachedBackendProbe = null;
            emit({ type: 'wasm-single-thread-fallback', modelId, message: error?.message || String(error) });
            try {
              return await attemptBackend('wasm');
            } catch (singleErr) {
              lastErr = singleErr;
              terminateWorker(workersByBackend.get('wasm'), singleErr);
              recordError(singleErr.code || 'AI_INIT_FAILED', singleErr.message || String(singleErr));
            }
          }
          emit({ type: 'backend-fallback', modelId, failedBackend: ep, message: error?.message || String(error) });
        }
      }
      throw lastErr || new AIRuntimeError('AI_INIT_FAILED', t('ai.runtime.initFailed.error', null, 'AI 세션을 시작하지 못했습니다.'));
    }

    async function getOrCreateSession(modelId, options = {}, prepared) {
      const { signal, gpuLease, onProgress } = options;
      const plan = prepared ?? await prepareSession(modelId, options);
      throwIfAborted(signal);
      const cached = sessions.get(modelId);
      if (cached && (!cached.workerRef || isWorkerActive(cached.workerRef))) {
        cached.lastUsed = Date.now();
        return cached;
      }
      // A queued warm session may have been evicted. Retry preparation outside the lease.
      if (plan.cached) return null;
      if (plan.workerMode) {
        return createWorkerSessionWithRecovery(modelId, plan, { signal, onProgress });
      }
      const { bytes, externalData, candidates, ort } = plan;
      let lastError = null;
      for (const ep of candidates) {
        if (ep === 'webgpu' && webgpuDisabledForSession) continue;
        try {
          throwIfAborted(signal);
          onProgress?.({ phase: 'session-init', modelId, backend: ep, value: null });
          await evictIfNeeded(modelId);
          throwIfAborted(signal);
          let epOption = ep;
          if (ep === 'webgpu' && typeof globalThis.GPUDevice !== 'undefined') {
            try {
              const device = await getInThreadWebGpuDevice();
              if (device && device instanceof globalThis.GPUDevice) {
                epOption = { name: 'webgpu', device };
              }
            } catch { /* fall back to string EP name */ }
          }
          const session = await runOrt(
            ort.InferenceSession.create(bytes, {
              executionProviders: [epOption],
              logSeverityLevel: 3, // ORT writes routine CPU shape placement warnings to stderr.
              graphOptimizationLevel: 'all',
              ...(externalData.length ? { externalData } : {}),
            }), gpuLease,
            initTimeoutMs,
            'AI_INIT_TIMEOUT',
            t('ai.runtime.initTimeout.error', null, 'AI 모델 초기화 시간이 초과되었습니다.'),
            signal, late => late.release?.()
          );
          const entry = {
            modelId, sha256: plan.sha256, backend: ep, session, ort, lastUsed: Date.now(),
            inFlight: 0, pendingRelease: false, activeRuns: new Set(),
          };
          sessions.set(modelId, entry);
          emit({ type: 'session-created', modelId, backend: ep });
          return entry;
        } catch (error) {
          lastError = error;
          throwIfAborted(signal);
          if (isAbortError(error)) throw error;
          recordError(error.code || 'AI_INIT_FAILED', error.message || String(error));
          if (ep === 'webgpu' && isWebGpuPoisonError(error)) {
            disableWebGpuForSession(error.message || String(error), error.code || 'AI_WEBGPU_FAILED');
          }
          emit({ type: 'backend-fallback', modelId, failedBackend: ep, message: error?.message || String(error) });
        }
      }
      throw lastError || new AIRuntimeError('AI_INIT_FAILED', t('ai.runtime.initFailed.error', null, 'AI 세션을 시작하지 못했습니다.'));
    }

    async function runInference(modelId, feedsBuilder, { signal: callerSignal, onProgress, timeoutMs = defaultRunTimeoutMs, priority = 0, preferredProviders } = {}) {
      for (;;) {
        const plan = await prepareSession(modelId, { signal: callerSignal, onProgress, preferredProviders });
        const result = await scheduler.run(`ai:${modelId}`, async ({ signal: leaseSignal, gpuLease } = {}) => {
          const signal = callerSignal && leaseSignal && callerSignal !== leaseSignal
            ? AbortSignal.any([callerSignal, leaseSignal]) : leaseSignal || callerSignal;
          throwIfAborted(signal);
          const forceCpu = getExecutionBudget().forceCpu || webgpuDisabledForSession;
          if (forceCpu && (plan.candidates?.includes('webgpu') || sessions.get(modelId)?.backend === 'webgpu')) return null;
          const entry = await getOrCreateSession(modelId, { signal, gpuLease, onProgress }, plan);
          if (!entry || sessions.get(modelId) !== entry) return null;
          throwIfAborted(signal);
          entry.inFlight++;
          entry.lastUsed = Date.now();
          let operation;
          let ranInference = false;
          const retire = () => {
            entry.activeRuns.delete(operation);
            entry.inFlight--;
            entry.lastUsed = Date.now();
            if (entry.pendingRelease && !entry.inFlight) return finishRelease(entry);
          };
          try {
            onProgress?.({ phase: 'inference', modelId, backend: entry.backend });
            const feeds = await feedsBuilder(entry.ort, entry.session, signal);
            throwIfAborted(signal);
            ranInference = true;
            if (entry.workerRef) {
              const serializedFeeds = {};
              const runTransfers = [];
              for (const [name, tensor] of Object.entries(feeds || {})) {
                const cloned = cloneFeedData(tensor.data);
                serializedFeeds[name] = {
                  type: tensor.type,
                  dims: [...(tensor.dims || [])],
                  data: cloned,
                };
                const buf = cloned instanceof ArrayBuffer ? cloned : cloned?.buffer;
                if (buf instanceof ArrayBuffer && !runTransfers.includes(buf)) runTransfers.push(buf);
              }
              operation = sendWorkerRpc(entry.workerRef, {
                type: 'run',
                modelId,
                feeds: serializedFeeds,
              }, {
                timeoutMs,
                timeoutCode: 'AI_RUN_TIMEOUT',
                timeoutMessage: t('ai.runtime.runTimeout.error', null, 'AI 추론 시간이 초과되었습니다.'),
                signal,
                transfers: runTransfers,
              }).finally(retire);
              entry.activeRuns.add(operation);
              const workerOut = await operation;
              throwIfAborted(signal);
              if (entry.backend === 'webgpu') {
                webgpuValidated = true;
                cachedBackendProbe = null;
              }
              if (lastStorageError && !lastStorageError.inferenceCompleted) {
                lastStorageError = { ...lastStorageError, inferenceCompleted: true };
              }
              return { outputs: workerOut.outputs, backend: entry.backend, ort: entry.ort };
            }
            operation = Promise.resolve(entry.session.run(feeds)).finally(retire);
            entry.activeRuns.add(operation);
            const outputs = await runOrt(
              operation, gpuLease,
              timeoutMs,
              'AI_RUN_TIMEOUT',
              t('ai.runtime.runTimeout.error', null, 'AI 추론 시간이 초과되었습니다.'),
              signal
            );
            throwIfAborted(signal);
            if (entry.backend === 'webgpu') {
              webgpuValidated = true;
              cachedBackendProbe = null;
            }
            if (lastStorageError && !lastStorageError.inferenceCompleted) {
              lastStorageError = { ...lastStorageError, inferenceCompleted: true };
            }
            return { outputs, backend: entry.backend, ort: entry.ort };
          } catch (error) {
            if (!operation) await retire();
            if (isAbortError(error) || signal?.aborted) {
              if (entry.workerRef) terminateWorker(entry.workerRef, error);
              else if (sessions.get(modelId) === entry) await releaseSession(modelId);
              throw error;
            }
            recordError(error.code || 'AI_RUN_FAILED', error.message || String(error));
            if (ranInference && entry.backend === 'webgpu') {
              if (entry.workerRef) terminateWorker(entry.workerRef, error);
              else if (sessions.get(modelId) === entry) await releaseSession(modelId);
              disableWebGpuForSession(error.message || String(error), error.code || 'AI_WEBGPU_FAILED');
              // If WASM is an allowed provider for this model, loop once to retry transparently on a fresh WASM worker!
              const manifest = getManifest(modelId);
              const allowed = preferredProviders || manifest.executionProviders;
              if (allowed.includes('wasm') && typeof WebAssembly === 'object') {
                emit({ type: 'backend-fallback', modelId, failedBackend: 'webgpu', message: error?.message || String(error) });
                return null;
              }
            } else if (entry.workerRef) {
              terminateWorker(entry.workerRef, error);
            } else if (error?.code === 'AI_RUN_TIMEOUT') {
              cachedBackendProbe = null;
              if (sessions.get(modelId) === entry) await releaseSession(modelId);
            }
            throw error;
          }
        }, { signal: callerSignal, priority });
        if (result) return result;
      }
    }

    async function getDiagnostics() {
      const probe = await detectBackend();
      const effectiveTier = await resolveEffectiveTier();
      return {
        gpu: {
          vendor: probe.adapterInfo?.vendor || '',
          architecture: probe.adapterInfo?.architecture || '',
          description: probe.adapterInfo?.description || '',
          device: probe.adapterInfo?.device || '',
          gpuClass: probe.gpuClass,
          isFallbackAdapter: probe.isFallbackAdapter,
          limits: probe.adapterLimits || null,
        },
        ai: {
          preferredBackend: probe.preferredBackend,
          shaderF16: probe.shaderF16,
          crossOriginIsolated: probe.crossOriginIsolated,
          webgpuDisabledForSession,
          wasmSingleThreadForSession,
          webgpuValidated,
          demotedTier,
          qualityTier,
          effectiveTier,
          isolatedWorker: shouldUseWorker(),
          lastError,
          lastStorageError,
        },
      };
    }

    async function deleteCachedModel(modelId) {
      await releaseSession(modelId);
      await cache.deleteModel(modelId);
      emit({ type: 'model-deleted', modelId });
    }

    async function clearAllCachedModels() {
      await disposeAllSessions();
      await cache.clear();
      emit({ type: 'cache-cleared' });
    }

    async function getCacheUsage() {
      return cache.usage();
    }

    function setOrtLoader(loader) {
      ortLoader = loader;
      ortModulePromise = null;
    }

    const runtime = {
      CACHE_DB_NAME,
      dbName,
      scheduler,
      onChange,
      registerModel,
      getManifest,
      listRegisteredModels,
      setDownloadBaseUrl,
      ensureOrt,
      setModelHostAvailable(flag) { modelHostAvailable = Boolean(flag); },
      setOrtLoader,
      get hasOrtLoader() { return Boolean(ortLoader || workerFactory); },
      get hasModelHost() { return Boolean(modelHostAvailable || downloadBaseUrl); },
      get webgpuDisabledForSession() { return webgpuDisabledForSession; },
      get wasmSingleThreadForSession() { return wasmSingleThreadForSession; },
      get webgpuValidated() { return webgpuValidated; },
      get lastError() { return lastError; },
      get lastStorageError() { return lastStorageError; },
      recordError,
      recordStorageError,
      disableWebGpuForSession,
      getDiagnostics,
      getQualityTier,
      setQualityTier,
      resolveEffectiveTier,
      selectModelId,
      loadModelBytes,
      isModelCached,
      detectBackend,
      getOrCreateSession: (modelId, options) => getOrCreateSession(modelId, options),
      runInference,
      releaseSession,
      disposeAllSessions,
      deleteCachedModel,
      clearAllCachedModels,
      getCacheUsage,
      getExecutionBudget,
      formatBytes,
      sha256Hex,
      yieldToUi,
      get activeSessions() { return [...sessions.keys()]; },
    };
    return runtime;
  }

  return Object.freeze({
    CACHE_DB_NAME,
    MAX_CHUNK_BYTES,
    AIRuntimeError,
    SerialGpuScheduler,
    WorkerTensor,
    classifyGpuAdapter,
    sanitizeDiagnosticMessage,
    createMemoryCache,
    createIndexedDbCache,
    createAIRuntime,
    assertValidManifest,
    getExecutionBudget,
    sha256Hex,
    formatBytes,
    yieldToUi,
    isAbortError,
    isRecoverableStorageError,
  });
});
