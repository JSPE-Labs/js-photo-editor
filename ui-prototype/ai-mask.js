(function (root, factory) {
  const api = factory();
  root.JspeAIMask = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis, function () {
  'use strict';

  const PAYLOAD_DB_NAME = 'jspe-ai-masks-v1';
  const PAYLOAD_STORE = 'mattes';
  const PAYLOAD_PREFIX = 'ai-mask:';
  const AI_KINDS = Object.freeze(['subject', 'person', 'depth']);
  const SHA256_RE = /^[a-f0-9]{64}$/;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function smoothstep(edge0, edge1, x) {
    const d = edge1 - edge0;
    if (Math.abs(d) < 1e-6) return x >= edge0 ? 1 : 0;
    const t = clamp((x - edge0) / d, 0, 1);
    return t * t * (3 - 2 * t);
  }

  async function sha256Hex(bytes) {
    const u8 = bytes instanceof Uint8Array
      ? bytes
      : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (globalThis.crypto?.subtle?.digest) {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', u8);
      return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    }
    if (typeof require === 'function') {
      return require('node:crypto').createHash('sha256').update(u8).digest('hex');
    }
    throw new Error('SHA-256 unavailable');
  }

  function createMemoryPayloadStore() {
    const map = new Map();
    const index = new Map();
    return {
      async get(ref) { return map.get(ref) || null; },
      async put(ref, entry) {
        map.set(ref, {
          width: entry.width,
          height: entry.height,
          bitDepth: entry.bitDepth,
          data: entry.data instanceof Uint16Array ? Uint16Array.from(entry.data) : Uint8Array.from(entry.data),
        });
      },
      async lookup(cacheKey) { return index.get(cacheKey) || null; },
      async setLookup(cacheKey, ref) { index.set(cacheKey, ref); },
      async delete(ref) { map.delete(ref); },
      async clear() { map.clear(); index.clear(); },
      get size() { return map.size; },
    };
  }

  const STORAGE_ERROR_NAMES = new Set([
    'QuotaExceededError', 'UnknownError', 'InvalidStateError', 'DataCloneError',
    'ReadOnlyError', 'TransactionInactiveError', 'VersionError', 'SecurityError',
    'ConstraintError', 'NotFoundError',
  ]);

  function isRecoverableStorageError(error) {
    if (globalThis.JspeAIRuntime?.isRecoverableStorageError) {
      return globalThis.JspeAIRuntime.isRecoverableStorageError(error);
    }
    if (!error) return false;
    if ((error.name === 'AbortError' && !error.isIdbError && error.code !== 'AI_IDB_ERROR') || error.code === 'AI_ABORTED') return false;
    if (error.isIdbError || ['AI_NO_IDB', 'AI_IDB_ERROR', 'AI_STORAGE_QUOTA'].includes(error.code)) return true;
    if (STORAGE_ERROR_NAMES.has(error.name) || STORAGE_ERROR_NAMES.has(error.cause?.name)) return true;
    if (error.transactionErrorName && STORAGE_ERROR_NAMES.has(error.transactionErrorName)) return true;
    const msg = String(error.message || '').toLowerCase();
    return msg.includes('quota') || msg.includes('indexeddb') || msg.includes('idb transaction') || msg.includes('disk full');
  }

  function makeIdbError(txError, reqError, fallbackMsg) {
    const cause = txError || reqError || new Error(fallbackMsg);
    const err = new Error(cause?.message || fallbackMsg);
    err.name = cause?.name || 'Error';
    err.code = cause?.name === 'QuotaExceededError' ? 'AI_STORAGE_QUOTA' : 'AI_IDB_ERROR';
    err.isIdbError = true;
    err.cause = cause;
    err.transactionErrorName = txError?.name || null;
    return err;
  }

  const sessionFallbackByStore = new WeakMap();
  function getSessionFallback(store) {
    if (!store || typeof store !== 'object') return null;
    let map = sessionFallbackByStore.get(store);
    if (!map) {
      map = new Map();
      sessionFallbackByStore.set(store, map);
    }
    return map;
  }

  function createIndexedDbPayloadStore(dbName = PAYLOAD_DB_NAME) {
    let dbPromise = null;
    const open = () => {
      if (!globalThis.indexedDB) {
        return Promise.reject(makeIdbError(null, Object.assign(new Error('IndexedDB unavailable'), { code: 'AI_NO_IDB' }), 'IndexedDB unavailable'));
      }
      if (!dbPromise) {
        dbPromise = new Promise((resolve, reject) => {
          let req;
          try {
            req = globalThis.indexedDB.open(dbName, 1);
          } catch (syncErr) {
            dbPromise = null;
            reject(makeIdbError(null, syncErr, 'IDB open failed'));
            return;
          }
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(PAYLOAD_STORE)) db.createObjectStore(PAYLOAD_STORE);
            if (!db.objectStoreNames.contains('index')) db.createObjectStore('index');
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => { dbPromise = null; reject(makeIdbError(null, req.error, 'IDB open failed')); };
        });
      }
      return dbPromise;
    };
    const wrap = (store, mode, fn) => open().then(db => new Promise((resolve, reject) => {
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
        tx = db.transaction(store, mode);
      } catch (syncErr) {
        done(makeIdbError(null, syncErr, 'IDB transaction open failed'));
        return;
      }
      tx.onabort = () => done(makeIdbError(tx.error, requestError, 'IDB transaction aborted'));
      tx.onerror = () => {
        if (!requestError && tx.error) requestError = tx.error;
        if (mode === 'readonly') done(makeIdbError(tx.error, requestError, 'IDB transaction error'));
      };
      tx.oncomplete = () => done(null, mode === 'readonly' ? (requestResult ?? null) : undefined);
      try {
        const req = fn(tx.objectStore(store));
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
    return {
      get: ref => wrap(PAYLOAD_STORE, 'readonly', s => s.get(ref)),
      put: (ref, entry) => wrap(PAYLOAD_STORE, 'readwrite', s => s.put(entry, ref)),
      lookup: key => wrap('index', 'readonly', s => s.get(key)),
      setLookup: (key, ref) => wrap('index', 'readwrite', s => s.put(ref, key)),
      delete: ref => wrap(PAYLOAD_STORE, 'readwrite', s => s.delete(ref)),
      clear: () => open().then(db => new Promise((resolve, reject) => {
        let settled = false;
        let requestError = null;
        const done = err => {
          if (settled) return;
          settled = true;
          if (err) reject(err);
          else resolve();
        };
        let tx;
        try {
          tx = db.transaction([PAYLOAD_STORE, 'index'], 'readwrite');
        } catch (syncErr) {
          done(makeIdbError(null, syncErr, 'IDB transaction open failed'));
          return;
        }
        tx.onabort = () => done(makeIdbError(tx.error, requestError, 'IDB transaction aborted'));
        tx.onerror = () => { if (!requestError && tx.error) requestError = tx.error; };
        tx.oncomplete = () => done();
        try {
          const r1 = tx.objectStore(PAYLOAD_STORE).clear();
          const r2 = tx.objectStore('index').clear();
          r1.onerror = () => { requestError = requestError || r1.error; };
          r2.onerror = () => { requestError = requestError || r2.error; };
        } catch (syncErr) {
          done(makeIdbError(tx.error, syncErr, 'IDB clear failed'));
          try { tx.abort(); } catch { /* ignore */ }
        }
      })),
    };
  }

  function makeLookupKey(sourceHash, modelId, aiKind, modelSha256, edgeSha256) {
    return [sourceHash, modelId, aiKind, modelSha256, edgeSha256].filter(Boolean).join(':');
  }

  /**
   * Validates an `ai-mask` node matching docs/step46-ai-features-spec.md §2.2.
   */
  function validateAiMaskNode(mask) {
    if (!mask || typeof mask !== 'object' || mask.kind !== 'ai-mask') {
      throw new Error('Invalid ai-mask node kind');
    }
    if (!AI_KINDS.includes(mask.aiKind)) {
      throw new Error(`Invalid aiKind: ${mask.aiKind}`);
    }
    if (typeof mask.modelId !== 'string' || !mask.modelId) {
      throw new Error('ai-mask requires ASCII modelId');
    }
    if (!SHA256_RE.test(mask.modelSha256 || '') || !SHA256_RE.test(mask.sourceHash || '')) {
      throw new Error('ai-mask requires 64-hex modelSha256 and sourceHash');
    }
    if (typeof mask.payloadRef !== 'string' || !mask.payloadRef.startsWith(PAYLOAD_PREFIX) ||
        !SHA256_RE.test(mask.payloadRef.slice(PAYLOAD_PREFIX.length))) {
      throw new Error('ai-mask requires content-addressed payloadRef ai-mask:<sha256>');
    }
    if (!Number.isSafeInteger(mask.mapWidth) || mask.mapWidth < 1 ||
        !Number.isSafeInteger(mask.mapHeight) || mask.mapHeight < 1) {
      throw new Error('ai-mask requires positive integer mapWidth/mapHeight');
    }
    if (mask.aiKind === 'depth') {
      const dr = mask.depthRange;
      if (!dr || !['near', 'far', 'falloff'].every(k => Number.isFinite(dr[k]) && dr[k] >= 0 && dr[k] <= 1)) {
        throw new Error('depth ai-mask requires finite depthRange {near, far, falloff} in [0, 1]');
      }
    }
    return true;
  }

  function createAiMaskNode({
    id,
    aiKind,
    modelId,
    modelSha256,
    sourceHash,
    payloadRef,
    mapWidth,
    mapHeight,
    mode = 'add',
    feather = 0.15,
    expand = 0.0,
    opacity = 1.0,
    inverted = false,
    depthRange = { near: 0.0, far: 0.45, falloff: 0.15 },
    children = [],
  }) {
    const node = {
      id,
      version: 2,
      space: 'photo-v1',
      kind: 'ai-mask',
      aiKind,
      modelId,
      modelSha256,
      sourceHash,
      payloadRef,
      mapWidth,
      mapHeight,
      feather,
      expand,
      opacity,
      inverted,
      mode,
      ...(aiKind === 'depth' ? { depthRange: { ...depthRange } } : {}),
      children,
    };
    validateAiMaskNode(node);
    return node;
  }

  async function saveMattePayload(store, {
    sourceHash, modelId, aiKind, width, height, data, bitDepth = 8,
    lookupKey = makeLookupKey(sourceHash, modelId, aiKind),
    sessionFallback = getSessionFallback(store),
    onStorageError = null,
  }) {
    const typed = bitDepth === 16
      ? (data instanceof Uint16Array ? data : Uint16Array.from(data))
      : (data instanceof Uint8Array ? data : Uint8Array.from(data));
    if (typed.length !== width * height) {
      throw new Error(`Matte length mismatch: expected ${width * height}, got ${typed.length}`);
    }
    const rawBytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    const hash = await sha256Hex(rawBytes);
    const payloadRef = `${PAYLOAD_PREFIX}${hash}`;
    const entry = { width, height, bitDepth, data: typed };
    const start = performance.now();

    let persisted = false;
    let storageReason = null;
    try {
      await store.put(payloadRef, entry);
      persisted = true;
    } catch (error) {
      if (!isRecoverableStorageError(error)) throw error;
      persisted = false;
      storageReason = (typeof error?.code === 'string' && error.code) ? error.code : (error?.name || 'QuotaExceededError');
      sessionFallback?.set(payloadRef, entry);
      onStorageError?.({
        phase: 'mask-matte-write',
        dbName: PAYLOAD_DB_NAME,
        storeName: PAYLOAD_STORE,
        modelId: modelId || null,
        partIndex: null,
        requestedBytes: rawBytes.byteLength,
        error,
        inferenceCompleted: true,
        elapsedMs: performance.now() - start,
      });
    }

    if (persisted) {
      try {
        await store.setLookup(lookupKey, payloadRef);
      } catch (error) {
        if (!isRecoverableStorageError(error)) throw error;
        // Matte pixels ARE durably persisted; lookup index write is strictly optional.
        onStorageError?.({
          phase: 'mask-lookup-write',
          dbName: PAYLOAD_DB_NAME,
          storeName: 'index',
          modelId: modelId || null,
          partIndex: null,
          requestedBytes: payloadRef.length,
          error,
          inferenceCompleted: true,
          elapsedMs: performance.now() - start,
        });
      }
    }

    return { payloadRef, sha256: hash, width, height, bitDepth, persisted, storageReason };
  }

  /**
   * Maps normalized depth [0, 1] (0=near, 1=far) through
   * live near/far/falloff parameters WITHOUT re-running model inference.
   */
  function applyDepthRange(depthMap, depthRange = { near: 0.0, far: 0.45, falloff: 0.15 }, out = null) {
    const n = depthMap.length;
    const isU16 = depthMap instanceof Uint16Array;
    const isU8 = depthMap instanceof Uint8Array;
    const scale = isU16 ? 1 / 65535 : (isU8 ? 1 / 255 : 1);
    const target = out && out.length === n ? out : new Float32Array(n);
    const lo = Math.min(depthRange.near, depthRange.far);
    const hi = Math.max(depthRange.near, depthRange.far);
    const f = Math.max(0.001, depthRange.falloff);
    for (let i = 0; i < n; i++) {
      const d = depthMap[i] * scale;
      const enter = smoothstep(lo - f, lo + f * 0.25, d);
      const exit = 1 - smoothstep(hi - f * 0.25, hi + f, d);
      target[i] = clamp(enter * exit, 0, 1);
    }
    return target;
  }

  /**
   * Fast box filter using integral sum along separable horizontal/vertical passes (O(W*H)).
   */
  function boxFilter(src, width, height, radius) {
    const r = Math.max(1, Math.min(radius | 0, Math.max(width, height)));
    const tmp = new Float32Array(width * height);
    const dst = new Float32Array(width * height);
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let sum = 0;
      for (let x = -r; x <= r; x++) sum += src[row + clamp(x, 0, width - 1)];
      for (let x = 0; x < width; x++) {
        tmp[row + x] = sum / (2 * r + 1);
        const addX = clamp(x + r + 1, 0, width - 1);
        const subX = clamp(x - r, 0, width - 1);
        sum += src[row + addX] - src[row + subX];
      }
    }
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let y = -r; y <= r; y++) sum += tmp[clamp(y, 0, height - 1) * width + x];
      for (let y = 0; y < height; y++) {
        dst[y * width + x] = sum / (2 * r + 1);
        const addY = clamp(y + r + 1, 0, height - 1);
        const subY = clamp(y - r, 0, height - 1);
        sum += tmp[addY * width + x] - tmp[subY * width + x];
      }
    }
    return dst;
  }

  function resizeFloatBilinear(src, sw, sh, dw, dh) {
    if (sw === dw && sh === dh) return src instanceof Float32Array ? Float32Array.from(src) : Float32Array.from(src);
    const out = new Float32Array(dw * dh);
    for (let y = 0; y < dh; y++) {
      const fy = clamp(((y + 0.5) / dh) * sh - 0.5, 0, Math.max(0, sh - 1));
      const y0 = Math.floor(fy);
      const y1 = Math.min(sh - 1, y0 + 1);
      const wy = fy - y0;
      for (let x = 0; x < dw; x++) {
        const fx = clamp(((x + 0.5) / dw) * sw - 0.5, 0, Math.max(0, sw - 1));
        const x0 = Math.floor(fx);
        const x1 = Math.min(sw - 1, x0 + 1);
        const wx = fx - x0;
        const v00 = src[y0 * sw + x0];
        const v10 = src[y0 * sw + x1];
        const v01 = src[y1 * sw + x0];
        const v11 = src[y1 * sw + x1];
        out[y * dw + x] = (v00 * (1 - wx) + v10 * wx) * (1 - wy) + (v01 * (1 - wx) + v11 * wx) * wy;
      }
    }
    return out;
  }

  /**
   * Edge-aware Fast Guided Filter upsampling (He et al.).
   * Refines a low-res soft matte/depth map against the high-res luminance guide so zoomed
   * 100% previews and exports snap cleanly onto subject/hair/architecture boundaries.
   */
  function guidedFilterUpsample(guideLuma, guideW, guideH, matteLow, matteW, matteH, {
    radius = 6,
    eps = 0.0025,
    subSample = 1,
  } = {}) {
    const pUp = resizeFloatBilinear(matteLow, matteW, matteH, guideW, guideH);
    const n = guideW * guideH;
    const g = guideLuma instanceof Float32Array ? guideLuma : Float32Array.from(guideLuma);
    if (g.length !== n) throw new Error(`Guide length mismatch: ${g.length} != ${n}`);

    const workW = subSample > 1 ? Math.max(16, Math.round(guideW / subSample)) : guideW;
    const workH = subSample > 1 ? Math.max(16, Math.round(guideH / subSample)) : guideH;
    const workR = Math.max(1, Math.round(radius / Math.max(1, subSample)));
    const I = subSample > 1 ? resizeFloatBilinear(g, guideW, guideH, workW, workH) : g;
    const p = subSample > 1 ? resizeFloatBilinear(pUp, guideW, guideH, workW, workH) : pUp;

    const meanI = boxFilter(I, workW, workH, workR);
    const meanP = boxFilter(p, workW, workH, workR);
    const II = new Float32Array(workW * workH);
    const Ip = new Float32Array(workW * workH);
    for (let i = 0; i < II.length; i++) {
      II[i] = I[i] * I[i];
      Ip[i] = I[i] * p[i];
    }
    const meanII = boxFilter(II, workW, workH, workR);
    const meanIp = boxFilter(Ip, workW, workH, workR);

    const a = new Float32Array(workW * workH);
    const b = new Float32Array(workW * workH);
    for (let i = 0; i < a.length; i++) {
      const varI = Math.max(0, meanII[i] - meanI[i] * meanI[i]);
      const covIp = meanIp[i] - meanI[i] * meanP[i];
      a[i] = covIp / (varI + eps);
      b[i] = meanP[i] - a[i] * meanI[i];
    }
    const meanA = boxFilter(a, workW, workH, workR);
    const meanB = boxFilter(b, workW, workH, workR);
    const fullA = subSample > 1 ? resizeFloatBilinear(meanA, workW, workH, guideW, guideH) : meanA;
    const fullB = subSample > 1 ? resizeFloatBilinear(meanB, workW, workH, guideW, guideH) : meanB;

    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      out[i] = clamp(fullA[i] * g[i] + fullB[i], 0, 1);
    }
    return out;
  }

  /**
   * Samples an ai-mask payload in `photo-v1` normalized coordinates (u, v in [0, 1])
   * with optional expand/feather/invert/opacity post-processing.
   */
  function sampleMatteAtPhotoUV(matte, width, height, u, v, {
    bitDepth = 8,
    expand = 0,
    feather = 0,
    inverted = false,
    opacity = 1,
    depthRange = null,
  } = {}) {
    if (u < 0 || u > 1 || v < 0 || v > 1) return inverted ? clamp(opacity, 0, 1) : 0;
    const fx = clamp(u * width - 0.5, 0, Math.max(0, width - 1));
    const fy = clamp(v * height - 0.5, 0, Math.max(0, height - 1));
    const x0 = Math.floor(fx), x1 = Math.min(width - 1, x0 + 1);
    const y0 = Math.floor(fy), y1 = Math.min(height - 1, y0 + 1);
    const wx = fx - x0, wy = fy - y0;
    const norm = bitDepth === 16 ? 1 / 65535 : (matte instanceof Uint8Array ? 1 / 255 : 1);
    const v00 = matte[y0 * width + x0] * norm;
    const v10 = matte[y0 * width + x1] * norm;
    const v01 = matte[y1 * width + x0] * norm;
    const v11 = matte[y1 * width + x1] * norm;
    let val = (v00 * (1 - wx) + v10 * wx) * (1 - wy) + (v01 * (1 - wx) + v11 * wx) * wy;
    if (depthRange) {
      const lo = Math.min(depthRange.near, depthRange.far);
      const hi = Math.max(depthRange.near, depthRange.far);
      const f = Math.max(0.001, depthRange.falloff);
      val = smoothstep(lo - f, lo + f * 0.25, val) * (1 - smoothstep(hi - f * 0.25, hi + f, val));
    }
    // Expand shifts threshold center; feather softens transition width.
    const center = clamp(0.5 - expand * 0.4, 0.05, 0.95);
    const half = Math.max(0.02, feather * 0.5);
    if (expand !== 0 || feather > 0) {
      val = smoothstep(center - half, center + half, val);
    }
    if (inverted) val = 1 - val;
    return clamp(val * clamp(opacity, 0, 1), 0, 1);
  }

  /**
   * High-Spec Person-Only Mask Fusion:
   * Combines a human-specific semantic gate (MODNet 512^2) with high-res 1024^2 foreground
   * edge matting (ISNet-General-Use) so non-human foreground objects (cars, buildings, pets)
   * are excluded while hair & clothing retain full 1024^2 alpha fidelity.
   */
  function fusePersonMaskWithEdges(personGateLow, gateW, gateH, edgeMatteHi, hiW, hiH, {
    dilateRadius = 10,
    gateFloor = 0.08,
    gateCeil = 0.55,
  } = {}) {
    // Select connected IS-Net interiors once. A missing MODNet patch inside a
    // selected region must never attenuate its full-resolution alpha.
    const step = Math.ceil(Math.max(hiW, hiH) / 256);
    const cols = Math.ceil(hiW / step), rows = Math.ceil(hiH / step);
    const stride = cols + 2; // zero border for four-neighbour flood fill
    const cells = new Uint8Array(stride * (rows + 2));
    const queue = new Uint32Array(cols * rows);
    const half = step >> 1;
    for (let y = 0; y < rows; y++) {
      const py = Math.min(y * step + half, hiH - 1);
      const gy = Math.floor(py * gateH / hiH) * gateW;
      for (let x = 0; x < cols; x++) {
        const px = Math.min(x * step + half, hiW - 1);
        if (edgeMatteHi[py * hiW + px] >= 0.5) {
          cells[(y + 1) * stride + x + 1] = personGateLow[gy + Math.floor(px * gateW / hiW)] >= gateCeil ? 2 : 1;
        }
      }
    }
    const offsets = [-1, 1, -stride, stride];
    for (let i = stride; i < cells.length - stride; i++) {
      if (!cells[i] || cells[i] > 2) continue;
      let hits = cells[i] - 1, size = 1;
      queue[0] = i;
      cells[i] = 3;
      for (let j = 0; j < size; j++) {
        for (let k = 0; k < 4; k++) {
          const next = queue[j] + offsets[k], value = cells[next];
          if (value === 1 || value === 2) {
            hits += value - 1;
            cells[next] = 3;
            queue[size++] = next;
          }
        }
      }
      if (hits && hits >= size * gateFloor) {
        for (let j = 0; j < size; j++) cells[queue[j]] = 4;
      }
    }
    // Extend only into unsampled background cells for fine hair and soft edges.
    // Rejected foreground (3) blocks propagation.
    let head = 0, tail = 0;
    for (let i = stride; i < cells.length - stride; i++) if (cells[i] === 4) queue[tail++] = i;
    for (let r = 0; r < dilateRadius && head < tail; r += step) {
      const limit = tail;
      while (head < limit) {
        const i = queue[head++];
        for (let k = 0; k < 4; k++) {
          const next = i + offsets[k];
          if (cells[next] || next < stride || next >= cells.length - stride ||
              next % stride === 0 || next % stride === stride - 1) continue;
          cells[next] = 4;
          queue[tail++] = next;
        }
      }
    }
    const out = new Float32Array(hiW * hiH);
    for (let y = 0; y < hiH; y++) {
      const row = (1 + Math.floor(y / step)) * stride + 1;
      for (let x = 0; x < cols; x++) {
        if (cells[row + x] !== 4) continue;
        const end = y * hiW + Math.min((x + 1) * step, hiW);
        for (let i = y * hiW + x * step; i < end; i++) out[i] = clamp(edgeMatteHi[i], 0, 1);
      }
    }
    return out;
  }

  /**
   * Inverts a matte payload (e.g., Subject -> Background / Sky) without re-running inference.
   */
  function invertMatte(data, bitDepth = 8) {
    const maxVal = bitDepth === 16 ? 65535 : 255;
    const out = bitDepth === 16 ? new Uint16Array(data.length) : new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) out[i] = maxVal - data[i];
    return out;
  }

  function getMaskModelSpec(modelId, aiKind) {
    if (modelId.includes('isnet')) {
      return { inputSize: 1024, inputName: 'input', mean: [0.5, 0.5, 0.5], std: [1.0, 1.0, 1.0] };
    }
    if (modelId.includes('depth-anything-3')) {
      return { inputSize: 700, inputName: 'image', mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] };
    }
    if (aiKind === 'depth') {
      return { inputSize: 518, inputName: 'pixel_values', mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] };
    }
    if (aiKind === 'person' || modelId.includes('modnet')) {
      return { inputSize: 512, inputName: 'input', mean: [0.5, 0.5, 0.5], std: [0.5, 0.5, 0.5] };
    }
    return { inputSize: 320, inputName: 'input.1', mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] };
  }

  function normalizeMaskOutput(raw, len, isDepth) {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < len; i++) {
      if (raw[i] < lo) lo = raw[i];
      if (raw[i] > hi) hi = raw[i];
    }
    const inv = hi - lo > 1e-6 ? 1 / (hi - lo) : 1;
    const out = new Float32Array(len);
    if (isDepth) {
      for (let i = 0; i < len; i++) out[i] = clamp(1 - (raw[i] - lo) * inv, 0, 1);
    } else {
      for (let i = 0; i < len; i++) out[i] = clamp((raw[i] - lo) * inv, 0, 1);
    }
    return out;
  }

  function buildNormalizedTensor(rgba, width, height, { inputSize, mean, std }) {
    const plane = inputSize * inputSize;
    const tensor = new Float32Array(3 * plane);
    for (let y = 0; y < inputSize; y++) {
      const sy = Math.min(height - 1, Math.floor(((y + 0.5) / inputSize) * height));
      for (let x = 0; x < inputSize; x++) {
        const sx = Math.min(width - 1, Math.floor(((x + 0.5) / inputSize) * width));
        const p = (sy * width + sx) * 4;
        const i = y * inputSize + x;
        tensor[i] = (rgba[p] / 255 - mean[0]) / std[0];
        tensor[plane + i] = (rgba[p + 1] / 255 - mean[1]) / std[1];
        tensor[plane * 2 + i] = (rgba[p + 2] / 255 - mean[2]) / std[2];
      }
    }
    return tensor;
  }

  /**
   * Generates or reuses a cached AI mask payload (subject / person / depth) via JspeAIRuntime.
   * For High-Spec `person` masks, fuses MODNet (person semantic gate) with ISNet 1024^2 edge matting
   * sequentially so peak delta-VRAM remains strictly <1 GiB.
   */
  async function generateAiMask({
    aiKind,
    rgba,
    width,
    height,
    sourceHash,
    aiRuntime,
    payloadStore,
    tier = null,
    inverted = false,
    modelRegistryMap = {},
    depthRange = { near: 0.0, far: 0.45, falloff: 0.15 },
    signal = null,
    onProgress = null,
    idFactory = () => 'mask-' + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)),
  }) {
    if (!AI_KINDS.includes(aiKind)) throw new Error(`Unsupported aiKind: ${aiKind}`);
    const resolvedTier = (tier === 'lite' || tier === 'high')
      ? tier
      : (aiRuntime?.resolveEffectiveTier ? await aiRuntime.resolveEffectiveTier() : 'lite');
    const defaultIds = resolvedTier === 'high'
      ? {
          subject: 'isnet-general-fp16-v1',
          person: 'modnet-fp16-v1',
          personEdge: 'isnet-general-fp16-v1',
          depth: 'depth-anything-3-small-q4f16-v1',
        }
      : {
          subject: 'u2netp-fp16-v1',
          person: 'modnet-fp16-v1',
          depth: 'depth-anything-v2-small-q4f16-v1',
        };

    const modelId = modelRegistryMap[aiKind] || defaultIds[aiKind];
    const edgeModelId = aiKind === 'person' && resolvedTier === 'high'
      ? (modelRegistryMap.personEdge || defaultIds.personEdge)
      : null;
    const manifest = aiRuntime.getManifest(modelId);
    let edgeManifest;
    if (edgeModelId) {
      try { edgeManifest = aiRuntime.getManifest(edgeModelId); } catch { /* Base model only. */ }
    }
    const directDepth = aiKind === 'depth' && modelId.startsWith('depth-anything-3-');
    const cacheModelKey = directDepth ? modelId + ':near-zero' : edgeManifest ? `${modelId}+${edgeModelId}:components-v1` : modelId;
    const lookupKey = makeLookupKey(sourceHash, cacheModelKey, aiKind, manifest.sha256, edgeManifest?.sha256);

    const sessionFallback = getSessionFallback(payloadStore);
    let existingRef = null;
    try {
      existingRef = await payloadStore.lookup(lookupKey);
    } catch (error) {
      if (!isRecoverableStorageError(error)) throw error;
      aiRuntime?.recordStorageError?.({
        phase: 'mask-lookup-read',
        dbName: PAYLOAD_DB_NAME,
        storeName: 'index',
        modelId,
        requestedBytes: 0,
        error,
        inferenceCompleted: false,
      });
    }
    if (existingRef) {
      let cached = null;
      let persisted = true;
      try {
        cached = await payloadStore.get(existingRef);
      } catch (error) {
        if (!isRecoverableStorageError(error)) throw error;
        cached = sessionFallback?.get(existingRef) || null;
        persisted = false;
      }
      if (!cached && sessionFallback?.has(existingRef)) {
        cached = sessionFallback.get(existingRef);
        persisted = false;
      }
      if (cached) {
        return {
          mask: createAiMaskNode({
            id: idFactory(),
            aiKind,
            modelId,
            modelSha256: manifest.sha256,
            sourceHash,
            payloadRef: existingRef,
            mapWidth: cached.width,
            mapHeight: cached.height,
            inverted,
            depthRange,
          }),
          payload: cached,
          cacheHit: true,
          inferences: 0,
          persisted,
          storageReason: persisted ? null : 'AI_STORAGE_QUOTA',
        };
      }
    }

    const isDepth = aiKind === 'depth';
    const spec = getMaskModelSpec(modelId, aiKind);
    const tensor = buildNormalizedTensor(rgba, width, height, spec);
    const result = await aiRuntime.runInference(modelId, ort => ({
      [spec.inputName]: new ort.Tensor('float32', tensor, [1, 3, spec.inputSize, spec.inputSize]),
    }), { signal, onProgress });
    const outTensor = result.outputs.predicted_depth || result.outputs.depth || result.outputs.output || Object.values(result.outputs)[0];
    // DA3 predicts increasing distance. Only DA-V2 disparity needs inversion.
    let normMatte = normalizeMaskOutput(outTensor.data, spec.inputSize * spec.inputSize, isDepth && !directDepth);
    let finalSize = spec.inputSize;
    let inferences = 1;
    let usedBackend = result.backend;

    // High-Spec Person Fusion: release MODNet session before ISNet 1024^2 to stay strictly <1 GiB delta-VRAM.
    if (edgeManifest) {
      await aiRuntime.releaseSession?.(modelId);
      const edgeSpec = getMaskModelSpec(edgeModelId, 'subject');
      const edgeTensor = buildNormalizedTensor(rgba, width, height, edgeSpec);
      const edgeRes = await aiRuntime.runInference(edgeModelId, ort => ({
        [edgeSpec.inputName]: new ort.Tensor('float32', edgeTensor, [1, 3, edgeSpec.inputSize, edgeSpec.inputSize]),
      }), { signal, onProgress });
      const edgeOut = edgeRes.outputs.output || Object.values(edgeRes.outputs)[0];
      const edgeNorm = normalizeMaskOutput(edgeOut.data, edgeSpec.inputSize * edgeSpec.inputSize, false);
      normMatte = fusePersonMaskWithEdges(normMatte, spec.inputSize, spec.inputSize, edgeNorm, edgeSpec.inputSize, edgeSpec.inputSize);
      finalSize = edgeSpec.inputSize;
      inferences = 2;
      usedBackend = edgeRes.backend;
    }

    const finalPlane = finalSize * finalSize;
    const packed = isDepth ? new Uint16Array(finalPlane) : new Uint8Array(finalPlane);
    const scaleMax = isDepth ? 65535 : 255;
    for (let i = 0; i < finalPlane; i++) {
      packed[i] = Math.round(clamp(normMatte[i], 0, 1) * scaleMax);
    }

    const saved = await saveMattePayload(payloadStore, {
      sourceHash,
      modelId,
      aiKind,
      lookupKey,
      width: finalSize,
      height: finalSize,
      bitDepth: isDepth ? 16 : 8,
      data: packed,
      sessionFallback,
      onStorageError: diag => aiRuntime?.recordStorageError?.(diag),
    });
    const mask = createAiMaskNode({
      id: idFactory(),
      aiKind,
      modelId,
      modelSha256: manifest.sha256,
      sourceHash,
      payloadRef: saved.payloadRef,
      mapWidth: finalSize,
      mapHeight: finalSize,
      inverted,
      depthRange,
    });
    return {
      mask,
      payload: { width: finalSize, height: finalSize, bitDepth: isDepth ? 16 : 8, data: packed },
      cacheHit: false,
      inferences,
      backend: usedBackend,
      persisted: saved.persisted !== false,
      storageReason: saved.storageReason || null,
    };
  }

  return Object.freeze({
    PAYLOAD_DB_NAME,
    PAYLOAD_PREFIX,
    AI_KINDS,
    validateAiMaskNode,
    createAiMaskNode,
    createMemoryPayloadStore,
    createIndexedDbPayloadStore,
    saveMattePayload,
    makeLookupKey,
    applyDepthRange,
    guidedFilterUpsample,
    fusePersonMaskWithEdges,
    invertMatte,
    sampleMatteAtPhotoUV,
    generateAiMask,
  });
});
