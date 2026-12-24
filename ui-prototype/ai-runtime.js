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
    return error?.name === 'AbortError' || error?.code === 'AI_ABORTED';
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
    // Cap ORT WASM worker threads at 4 for memory stability and UI responsiveness while always leaving >=4 cores free.
    const ortWasmThreads = globalThis.crossOriginIsolated ? Math.max(1, Math.min(4, maxCpuThreads)) : 1;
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
        throw new AIRuntimeError('AI_NO_IDB', t('ai.runtime.noIdb.error', null, 'IndexedDB를 사용할 수 없습니다.'));
      }
      if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
          const req = globalThis.indexedDB.open(dbName, CACHE_VERSION);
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
            reject(new AIRuntimeError('AI_IDB_ERROR', t('ai.runtime.cacheOpen.error', null, 'AI 모델 캐시를 열지 못했습니다.'), req.error));
          };
        });
      }
      return dbPromise;
    }

    function reqPromise(req) {
      return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }

    function txDone(tx) {
      return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error || new Error('IDB transaction aborted'));
        tx.onerror = () => reject(tx.error || new Error('IDB transaction error'));
      });
    }

    return {
      async getMeta(modelId) {
        const db = await openDb();
        const tx = db.transaction(CACHE_META_STORE, 'readonly');
        const result = await reqPromise(tx.objectStore(CACHE_META_STORE).get(modelId));
        return result || null;
      },
      async putMeta(meta) {
        const db = await openDb();
        const tx = db.transaction(CACHE_META_STORE, 'readwrite');
        tx.objectStore(CACHE_META_STORE).put({ ...meta });
        await txDone(tx);
      },
      async getChunk(key) {
        const db = await openDb();
        const tx = db.transaction(CACHE_STORE_NAME, 'readonly');
        const result = await reqPromise(tx.objectStore(CACHE_STORE_NAME).get(key));
        return result ? toUint8Array(result) : null;
      },
      async putChunk(key, bytes) {
        const db = await openDb();
        const tx = db.transaction(CACHE_STORE_NAME, 'readwrite');
        const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        tx.objectStore(CACHE_STORE_NAME).put(copy, key);
        await txDone(tx);
      },
      async deleteChunks(keys) {
        const db = await openDb();
        const tx = db.transaction(CACHE_STORE_NAME, 'readwrite');
        const chunks = tx.objectStore(CACHE_STORE_NAME);
        for (const key of keys) chunks.delete(key);
        await txDone(tx);
      },
      async deleteModel(modelId) {
        const db = await openDb();
        const meta = await this.getMeta(modelId);
        const tx = db.transaction([CACHE_META_STORE, CACHE_STORE_NAME], 'readwrite');
        const chunkStore = tx.objectStore(CACHE_STORE_NAME);
        if (meta?.chunkKeys) {
          for (const k of meta.chunkKeys) chunkStore.delete(k);
        }
        tx.objectStore(CACHE_META_STORE).delete(modelId);
        await txDone(tx);
      },
      async clear() {
        const db = await openDb();
        const tx = db.transaction([CACHE_META_STORE, CACHE_STORE_NAME], 'readwrite');
        tx.objectStore(CACHE_META_STORE).clear();
        tx.objectStore(CACHE_STORE_NAME).clear();
        await txDone(tx);
      },
      async list() {
        const db = await openDb();
        const tx = db.transaction(CACHE_META_STORE, 'readonly');
        return (await reqPromise(tx.objectStore(CACHE_META_STORE).getAll())) || [];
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
    const TIER_STORAGE_KEY = demoMode ? 'jspe-ai-quality-tier-demo' : 'jspe-ai-quality-tier';
    const VALID_TIERS = ['auto', 'lite', 'high'];
    let qualityTier = (() => {
      try {
        const saved = globalThis.localStorage?.getItem?.(TIER_STORAGE_KEY);
        if (VALID_TIERS.includes(saved)) return saved;
      } catch { /* ignore storage restrictions */ }
      return options.qualityTier && VALID_TIERS.includes(options.qualityTier) ? options.qualityTier : 'auto';
    })();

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
        });
      }
      if (qualityTier === 'lite') return 'lite';
      if (qualityTier === 'high') return probe.webgpu ? 'high' : 'lite';
      return (probe.webgpu && probe.shaderF16 && !probe.isFallbackAdapter) ? 'high' : 'lite';
    }

    async function selectModelId({ featureId, role, tier = null, backend = null } = {}) {
      const effectiveTier = (tier === 'lite' || tier === 'high') ? tier : await resolveEffectiveTier();
      const probe = await detectBackend();
      const ep = backend || probe.preferredBackend || 'wasm';
      const manifestApi = globalThis.JspeAIModelManifest;
      if (manifestApi?.selectModelId) {
        return manifestApi.selectModelId({ featureId, role, tier: effectiveTier, backend: ep });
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
        const files = [...manifest.parts, ...manifest.externalData];
        const chunkKeys = files.map((part, idx) => `${modelId}:${manifest.version || '1'}:part-${idx}:${part.sha256}`);
        const meta = await cache.getMeta(modelId);
        let cacheHit = meta && meta.sha256 === manifest.sha256 && meta.bytes === manifest.totalBytes;

        const assembled = new Uint8Array(manifest.bytes);
        const externalData = [];
        function append(i, chunk) {
          if (i < manifest.parts.length) {
            assembled.set(chunk, writeOffset);
            writeOffset += chunk.byteLength;
          } else {
            externalData.push({ path: files[i].path, data: chunk });
          }
        }
        let writeOffset = 0;
        let receivedBytes = 0;

        if (cacheHit) {
          let allChunksValid = true;
          for (let i = 0; i < files.length; i++) {
            throwIfAborted(signal);
            const part = files[i];
            const chunk = await cache.getChunk(chunkKeys[i]);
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
          // Corrupt cache entry: purge immediately before refusing or redownloading.
          await cache.deleteModel(modelId);
          emit({ type: 'model-cache-purged', modelId, reason: 'hash-mismatch' });
          externalData.length = 0;
          writeOffset = 0;
          receivedBytes = 0;
        }

        if (!downloadIfMissing) {
          throw new AIRuntimeError('AI_MODEL_NOT_CACHED', t('ai.runtime.notCached.error', { model: modelId }, '모델이 캐시되어 있지 않습니다: {model}'));
        }

        const writtenKeys = [];
        try {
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
            await cache.putChunk(chunkKeys[i], chunk);
            writtenKeys.push(chunkKeys[i]);
            append(i, chunk);
          }

          const fullDigest = await sha256Hex(assembled);
          throwIfAborted(signal);
          if (fullDigest !== manifest.sha256) {
            throw new AIRuntimeError('AI_HASH_MISMATCH', t('ai.runtime.hashMismatch.error', null, '모델 파일 무결성(SHA-256) 검증에 실패했습니다.'));
          }
          await cache.putMeta({
            modelId,
            featureId: manifest.featureId || '',
            version: manifest.version || '1',
            bytes: manifest.totalBytes,
            sha256: manifest.sha256,
            chunkKeys,
            cachedAt: Date.now(),
          });
        } catch (error) {
          if (writtenKeys.length) await cache.deleteChunks(writtenKeys);
          throw error;
        }
        emit({ type: 'model-cached', modelId, bytes: manifest.totalBytes });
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
      const meta = await cache.getMeta(modelId);
      return Boolean(meta && meta.sha256 === manifest.sha256 && meta.bytes === manifest.totalBytes);
    }

    async function detectBackend({ refresh = false, signal } = {}) {
      throwIfAborted(signal);
      const budget = getExecutionBudget('webgpu');
      if (!refresh && cachedBackendProbe?.budget.forceCpu === budget.forceCpu) {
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
            } : null;
            result.webgpu = !result.isFallbackAdapter;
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

    async function ensureOrt({ backend = 'webgpu', signal, onProgress } = {}) {
      if (ortModulePromise) return ortModulePromise;
      if (!ortLoader) {
        throw new AIRuntimeError('AI_NO_ORT_LOADER', t('ai.runtime.noOrt.error', null, 'ONNX Runtime Web 로더가 구성되지 않았습니다.'));
      }
      ortModulePromise = (async () => {
        try {
          const ort = await ortLoader({ backend, budget: getExecutionBudget(backend), signal, onProgress, runtime });
          if (!ort?.InferenceSession?.create || !ort?.Tensor) {
            throw new AIRuntimeError('AI_INVALID_ORT', 'Invalid ONNX Runtime module');
          }
          const budget = getExecutionBudget(backend);
          if (ort.env?.wasm) {
            ort.env.wasm.numThreads = budget.ortWasmThreads;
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
        await entry.session.release?.();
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
    }

    // ORT does not interrupt submitted GPU work. On cancellation keep the
    // coordinator lease until the outstanding call retires, and dispose late sessions.
    async function runOrt(operation, gpuLease, timeout, code, message, signal, cleanup) {
      try {
        return await withTimeout(operation, timeout, code, message, signal);
      } catch (error) {
        if (isAbortError(error) || error.code === code) {
          const retired = Promise.resolve(operation).then(cleanup || (() => {})).catch(() => {});
          // A stalled backend must not permanently lock RAW, preview and AINR.
          gpuLease?.onDrain(() => withTimeout(retired, DEFAULT_INIT_TIMEOUT_MS, code, message));
        }
        throw error;
      }
    }

    async function prepareSession(modelId, { signal, onProgress, preferredProviders }) {
      const manifest = getManifest(modelId);
      throwIfAborted(signal);
      const cached = sessions.get(modelId);
      if (cached && cached.sha256 === manifest.sha256 &&
          !(cached.backend === 'webgpu' && getExecutionBudget().forceCpu)) return { cached };
      if (cached) await releaseSession(modelId);
      const probe = await detectBackend({ signal });
      throwIfAborted(signal);
      const candidates = (preferredProviders || manifest.executionProviders).filter(ep => {
        if (ep === 'webgpu') return probe.webgpu;
        if (ep === 'wasm') return probe.wasm;
        return false;
      });
      if (!candidates.length) {
        throw new AIRuntimeError('AI_NO_BACKEND', t('ai.runtime.noBackend.error', null, '이 환경에서 지원하는 AI 실행 백엔드(WebGPU/WASM)가 없습니다.'));
      }

      const { bytes, externalData } = await loadModelFiles(modelId, { signal, onProgress });
      throwIfAborted(signal);

      // The loader also fetches and verifies the split ORT WASM binary.
      const ort = await withTimeout(ensureOrt({ backend: candidates[0], signal, onProgress }),
        DEFAULT_INIT_TIMEOUT_MS + 2 * DEFAULT_DOWNLOAD_TIMEOUT_MS, 'AI_INIT_TIMEOUT', t('ai.runtime.initTimeout.error'), signal);
      return { bytes, externalData, candidates, ort, sha256: manifest.sha256 };
    }

    async function getOrCreateSession(modelId, options = {}, prepared) {
      const { signal, gpuLease, onProgress } = options;
      const plan = prepared ?? await prepareSession(modelId, options);
      throwIfAborted(signal);
      const cached = sessions.get(modelId);
      if (cached) {
        cached.lastUsed = Date.now();
        return cached;
      }
      // A queued warm session may have been evicted. Retry preparation outside the lease.
      if (plan.cached) return null;
      const { bytes, externalData, candidates, ort } = plan;
      let lastError = null;
      for (const ep of candidates) {
        try {
          throwIfAborted(signal);
          onProgress?.({ phase: 'session-init', modelId, backend: ep, value: null });
          await evictIfNeeded(modelId);
          throwIfAborted(signal);
          const session = await runOrt(
            ort.InferenceSession.create(bytes, {
              executionProviders: [ep],
              logSeverityLevel: 3, // ORT writes routine CPU shape placement warnings to stderr.
              graphOptimizationLevel: 'all',
              ...(externalData.length ? { externalData } : {}),
            }), gpuLease,
            DEFAULT_INIT_TIMEOUT_MS,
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
          if (isAbortError(error) || error.code === 'AI_INIT_TIMEOUT') throw error;
          emit({ type: 'backend-fallback', modelId, failedBackend: ep, message: error?.message || String(error) });
        }
      }
      throw lastError || new AIRuntimeError('AI_INIT_FAILED', t('ai.runtime.initFailed.error', null, 'AI 세션을 시작하지 못했습니다.'));
    }

    async function runInference(modelId, feedsBuilder, { signal: callerSignal, onProgress, timeoutMs = DEFAULT_RUN_TIMEOUT_MS, priority = 0, preferredProviders } = {}) {
      for (;;) {
        const plan = await prepareSession(modelId, { signal: callerSignal, onProgress, preferredProviders });
        const result = await scheduler.run(`ai:${modelId}`, async ({ signal: leaseSignal, gpuLease } = {}) => {
          const signal = callerSignal && leaseSignal && callerSignal !== leaseSignal
            ? AbortSignal.any([callerSignal, leaseSignal]) : leaseSignal || callerSignal;
          throwIfAborted(signal);
          if (getExecutionBudget().forceCpu && (plan.candidates?.includes('webgpu') || sessions.get(modelId)?.backend === 'webgpu')) return null;
          const entry = await getOrCreateSession(modelId, { signal, gpuLease, onProgress }, plan);
          if (!entry || sessions.get(modelId) !== entry) return null;
          throwIfAborted(signal);
          entry.inFlight++;
          entry.lastUsed = Date.now();
          // Pin during feed construction too, but start the timeout only at submission.
          let operation;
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
            return { outputs, backend: entry.backend, ort: entry.ort };
          } catch (error) {
            // Synchronous submission or feed failures have no promise to drain.
            if (!operation) await retire();
            const msg = String(error?.message || '').toLowerCase();
            if (isAbortError(error) || error?.code === 'AI_RUN_TIMEOUT' ||
                (entry.backend === 'webgpu' && (msg.includes('device') || msg.includes('lost') || msg.includes('webgpu')))) {
              cachedBackendProbe = null;
              if (sessions.get(modelId) === entry) await releaseSession(modelId);
            }
            throw error;
          }
        }, { signal: callerSignal, priority });
        if (result) return result;
      }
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
      get hasOrtLoader() { return Boolean(ortLoader); },
      get hasModelHost() { return Boolean(modelHostAvailable || downloadBaseUrl); },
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
    createMemoryCache,
    createIndexedDbCache,
    createAIRuntime,
    assertValidManifest,
    getExecutionBudget,
    sha256Hex,
    formatBytes,
    yieldToUi,
    isAbortError,
  });
});
