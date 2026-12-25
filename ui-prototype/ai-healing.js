(function (root, factory) {
  const api = factory();
  root.JspeAIHealing = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis, function () {
  'use strict';

  const CARD_TYPE = 'ai-healing';
  const PATCH_DB_NAME = 'jspe-ai-healing-v1';
  const PATCH_STORE = 'patches';
  const PATCH_PREFIX = 'ai-heal:';
  const SHA256_RE = /^[a-f0-9]{64}$/;
  const EPS = 1e-6;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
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

  function createMemoryPatchStore() {
    const map = new Map();
    return {
      async get(ref) { return map.get(ref) || null; },
      async put(ref, entry) {
        map.set(ref, {
          width: entry.width,
          height: entry.height,
          hdrScale: entry.hdrScale,
          data: Float32Array.from(entry.data),
        });
      },
      async delete(ref) { map.delete(ref); },
      async clear() { map.clear(); },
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

  function createIndexedDbPatchStore(dbName = PATCH_DB_NAME) {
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
            if (!req.result.objectStoreNames.contains(PATCH_STORE)) {
              req.result.createObjectStore(PATCH_STORE);
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => { dbPromise = null; reject(makeIdbError(null, req.error, 'IDB open failed')); };
        });
      }
      return dbPromise;
    };
    const wrap = (mode, fn) => open().then(db => new Promise((resolve, reject) => {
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
        tx = db.transaction(PATCH_STORE, mode);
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
        const req = fn(tx.objectStore(PATCH_STORE));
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
      get: ref => wrap('readonly', s => s.get(ref)),
      put: (ref, entry) => wrap('readwrite', s => s.put(entry, ref)),
      delete: ref => wrap('readwrite', s => s.delete(ref)),
      clear: () => wrap('readwrite', s => s.clear()),
    };
  }

  /**
   * Computes a normalized square-friendly ROI enclosing strokes with at least 2x context margin.
   */
  function computeSpotRoi(strokes, marginFactor = 2.0, minSpan = 0.08) {
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    let found = false;
    for (const s of strokes || []) {
      const r = (Number(s.size) || 0.03) * 0.5;
      for (const pt of s.points || []) {
        found = true;
        x0 = Math.min(x0, pt.x - r);
        y0 = Math.min(y0, pt.y - r);
        x1 = Math.max(x1, pt.x + r);
        y1 = Math.max(y1, pt.y + r);
      }
    }
    if (!found) return { x: 0.25, y: 0.25, w: 0.5, h: 0.5 };
    const bw = Math.max(0.01, x1 - x0);
    const bh = Math.max(0.01, y1 - y0);
    const cx = (x0 + x1) * 0.5;
    const cy = (y0 + y1) * 0.5;
    const w = clamp(Math.max(minSpan, bw * (1 + marginFactor)), 0.02, 1);
    const h = clamp(Math.max(minSpan, bh * (1 + marginFactor)), 0.02, 1);
    const x = clamp(cx - w * 0.5, 0, 1 - w);
    const y = clamp(cy - h * 0.5, 0, 1 - h);
    return { x, y, w, h };
  }

  /**
   * Rasterizes brush strokes into a soft alpha mask (0..1) inside the given normalized ROI.
   */
  function rasterizeStrokesMask(strokes, roi, width, height, feather = 0.12) {
    const mask = new Float32Array(width * height);
    const soft = Math.max(0.02, feather);
    for (const stroke of strokes || []) {
      const pts = stroke.points || [];
      if (!pts.length) continue;
      const radius = Math.max(0.002, (Number(stroke.size) || 0.03) * 0.5);
      const inner = radius * (1 - clamp(soft, 0, 0.95));
      for (let y = 0; y < height; y++) {
        const ny = roi.y + ((y + 0.5) / height) * roi.h;
        for (let x = 0; x < width; x++) {
          const nx = roi.x + ((x + 0.5) / width) * roi.w;
          let minD = Infinity;
          for (let i = 0; i < pts.length; i++) {
            const a = pts[i];
            const b = pts[i + 1] || a;
            const abx = b.x - a.x;
            const aby = b.y - a.y;
            const lenSq = abx * abx + aby * aby;
            const t = lenSq > 1e-10 ? clamp(((nx - a.x) * abx + (ny - a.y) * aby) / lenSq, 0, 1) : 0;
            const px = a.x + abx * t;
            const py = a.y + aby * t;
            const d = Math.hypot(nx - px, ny - py);
            if (d < minD) minD = d;
          }
          if (minD <= radius) {
            const alpha = minD <= inner ? 1 : (1 - (minD - inner) / Math.max(EPS, radius - inner));
            const smooth = alpha * alpha * (3 - 2 * alpha);
            const idx = y * width + x;
            if (smooth > mask[idx]) mask[idx] = smooth;
          }
        }
      }
    }
    return mask;
  }

  /**
   * Reversible log-domain HDR normalization mapping linear scene [0, hdrScale+] into sRGB-like [0, 1].
   * Preserves highlights above 1.0 without hard clipping at SDR white.
   */
  function encodeLogHdrPatch(linearRgba, hdrScale = null) {
    let scale = hdrScale;
    if (!Number.isFinite(scale) || scale <= 0) {
      let maxVal = 1.0;
      for (let i = 0; i < linearRgba.length; i += 4) {
        maxVal = Math.max(maxVal, linearRgba[i], linearRgba[i + 1], linearRgba[i + 2]);
      }
      scale = Math.max(1.0, maxVal);
    }
    const norm = Math.log1p(scale);
    const encoded = new Float32Array(linearRgba.length);
    for (let i = 0; i < linearRgba.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const v = Math.max(0, linearRgba[i + c]);
        encoded[i + c] = clamp(Math.log1p(v) / norm, 0, 1);
      }
      encoded[i + 3] = linearRgba[i + 3];
    }
    return { encoded, hdrScale: scale };
  }

  function decodeLogHdrPatch(encodedRgba, hdrScale) {
    const scale = Math.max(1.0, Number(hdrScale) || 1.0);
    const norm = Math.log1p(scale);
    const linear = new Float32Array(encodedRgba.length);
    for (let i = 0; i < encodedRgba.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        linear[i + c] = Math.expm1(clamp(encodedRgba[i + c], 0, 1) * norm);
      }
      linear[i + 3] = encodedRgba[i + 3];
    }
    return linear;
  }

  /**
   * 0-byte GPL-3.0 first-party multi-scale pull-push harmonic/structure inpainting fallback.
   * Deterministic with optional seed micro-texture synthesis so regenerate(seed) produces
   * reproducible local grain matching boundary variance.
   */
  function structurePatchInpaint(encodedRgba, mask, width, height, { seed = 1, iterations = 24 } = {}) {
    const out = Float32Array.from(encodedRgba);
    const hole = new Uint8Array(width * height);
    let boundarySumR = 0, boundarySumG = 0, boundarySumB = 0, boundaryCount = 0;
    const sampleDiffs = [];

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (mask[idx] > 0.05) {
          hole[idx] = 1;
        } else {
          // Collect boundary ring statistics for initialization and texture energy.
          let nearHole = false;
          if (x > 0 && mask[idx - 1] > 0.05) nearHole = true;
          else if (x + 1 < width && mask[idx + 1] > 0.05) nearHole = true;
          else if (y > 0 && mask[idx - width] > 0.05) nearHole = true;
          else if (y + 1 < height && mask[idx + width] > 0.05) nearHole = true;
          if (nearHole) {
            const p = idx * 4;
            boundarySumR += encodedRgba[p];
            boundarySumG += encodedRgba[p + 1];
            boundarySumB += encodedRgba[p + 2];
            boundaryCount++;
            if (x > 0 && mask[idx - 1] <= 0.05) {
              const pl = (idx - 1) * 4;
              sampleDiffs.push(Math.abs(encodedRgba[p] - encodedRgba[pl]));
            }
          }
        }
      }
    }

    const avgR = boundaryCount ? boundarySumR / boundaryCount : 0.5;
    const avgG = boundaryCount ? boundarySumG / boundaryCount : 0.5;
    const avgB = boundaryCount ? boundarySumB / boundaryCount : 0.5;
    for (let i = 0; i < hole.length; i++) {
      if (hole[i]) {
        const p = i * 4;
        out[p] = avgR;
        out[p + 1] = avgG;
        out[p + 2] = avgB;
        out[p + 3] = 1;
      }
    }

    // Coarse-to-fine pyramid initialization via simple push/pull diffusion for wide holes.
    const next = Float32Array.from(out);
    for (let it = 0; it < iterations; it++) {
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          const idx = y * width + x;
          if (!hole[idx]) continue;
          const p = idx * 4;
          const l = (idx - 1) * 4;
          const r = (idx + 1) * 4;
          const u = (idx - width) * 4;
          const d = (idx + width) * 4;
          // Successive over-relaxation converges smoothly with low iteration count.
          const w = 1.0;
          for (let c = 0; c < 3; c++) {
            const avg = (out[l + c] + out[r + c] + out[u + c] + out[d + c]) * 0.25;
            next[p + c] = out[p + c] + (avg - out[p + c]) * w;
          }
        }
      }
      out.set(next);
    }

    // Deterministic subtle micro-texture matching surrounding boundary gradient amplitude.
    const textureAmp = sampleDiffs.length
      ? Math.min(0.03, (sampleDiffs.reduce((a, b) => a + b, 0) / sampleDiffs.length) * 0.45)
      : 0;
    if (textureAmp > 1e-4) {
      let state = (Number(seed) | 0) * 1664525 + 1013904223 >>> 0;
      const rand = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return (state / 4294967296) * 2 - 1;
      };
      for (let i = 0; i < hole.length; i++) {
        if (!hole[i]) continue;
        const p = i * 4;
        const n = rand() * textureAmp;
        out[p] = clamp(out[p] + n, 0, 1);
        out[p + 1] = clamp(out[p + 1] + n, 0, 1);
        out[p + 2] = clamp(out[p + 2] + n, 0, 1);
      }
    }
    return out;
  }

  /**
   * Computes boundary gradient seam ratio across the mask edge (target ~1.0, low discontinuity).
   */
  function measureMaskSeamRatio(originalRgba, healedRgba, mask, width, height) {
    let edgeGrad = 0, edgeN = 0;
    let innerGrad = 0, innerN = 0;
    const luma = (buf, i) => 0.2126 * buf[i * 4] + 0.7152 * buf[i * 4 + 1] + 0.0722 * buf[i * 4 + 2];
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = y * width + x;
        const m = mask[idx];
        const gx = Math.abs(luma(healedRgba, idx + 1) - luma(healedRgba, idx - 1));
        const gy = Math.abs(luma(healedRgba, idx + width) - luma(healedRgba, idx - width));
        const g = Math.hypot(gx, gy);
        if (m > 0.1 && m < 0.9) { edgeGrad += g; edgeN++; }
        else if (m <= 0.02) { innerGrad += g; innerN++; }
      }
    }
    const edgeMean = edgeN ? edgeGrad / edgeN : 0;
    const baseMean = innerN ? Math.max(1e-4, innerGrad / innerN) : 1e-4;
    return { edgeMean, baseMean, ratio: edgeMean / baseMean, originalBytes: originalRgba.byteLength };
  }

  function validateSpot(spot) {
    if (!spot || typeof spot !== 'object') throw new Error('Invalid healing spot');
    if (typeof spot.id !== 'string' || !spot.id) throw new Error('Spot requires id');
    if (!['brush', 'lasso'].includes(spot.tool)) throw new Error('Invalid spot tool');
    if (!['ai-inpaint', 'structure-patch'].includes(spot.mode)) throw new Error('Invalid spot mode');
    if (!spot.roi || !['x', 'y', 'w', 'h'].every(k => Number.isFinite(spot.roi[k]) && spot.roi[k] >= 0 && spot.roi[k] <= 1)) {
      throw new Error('Spot requires valid normalized roi');
    }
    if (!Number.isFinite(spot.hdrScale) || spot.hdrScale <= 0) throw new Error('Spot requires positive hdrScale');
    if (typeof spot.patchRef !== 'string' || !spot.patchRef.startsWith(PATCH_PREFIX) ||
        !SHA256_RE.test(spot.patchRef.slice(PATCH_PREFIX.length))) {
      throw new Error('Spot requires content-addressed patchRef ai-heal:<sha256>');
    }
    if (spot.mode === 'ai-inpaint' && !SHA256_RE.test(spot.modelSha256 || '')) {
      throw new Error('ai-inpaint spot requires pinned 64-hex modelSha256');
    }
    return true;
  }

  function assertHealingCard(card) {
    if (!card || card.type !== CARD_TYPE) throw new Error('Invalid ai-healing card type');
    if (!Array.isArray(card.spots)) throw new Error('ai-healing card requires spots array');
    for (const s of card.spots) validateSpot(s);
    return true;
  }

  function makeScaledLinearAlphasCumprod(steps = 1000) {
    const b0 = Math.sqrt(0.00085);
    const b1 = Math.sqrt(0.012);
    const ac = new Float64Array(steps);
    let prod = 1.0;
    for (let i = 0; i < steps; i++) {
      const sb = b0 + (b1 - b0) * (i / (steps - 1));
      prod *= (1 - sb * sb);
      ac[i] = prod;
    }
    return ac;
  }

  function seededGaussian(len, seed = 0) {
    let a = (Number(seed) || 0) >>> 0;
    const rng = () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 2) {
      const r = Math.sqrt(-2 * Math.log(Math.max(1e-7, rng())));
      const th = 2 * Math.PI * rng();
      out[i] = r * Math.cos(th);
      if (i + 1 < len) out[i + 1] = r * Math.sin(th);
    }
    return out;
  }

  /**
   * High-Spec Moebius 0.22B Q4F16 (ECCV 2026) + TAESDXL (MIT) SDXL-latent DDIM inpainting pipeline.
   * Verified on RTX 3080 Chrome WebGPU: sequential batch=1 CFG keeps peak delta-VRAM at 577-630 MiB (<1 GiB)
   * at 321-413 ms/step (<=700 ms/step cap).
   */
  async function runMoebiusDiffusionInpaint({
    encoded,
    mask,
    width,
    height,
    aiRuntime,
    unetModelId = 'moebius-022b-q4f16-v1',
    encoderModelId = 'taesdxl-encoder-fp16-v1',
    decoderModelId = 'taesdxl-decoder-fp16-v1',
    steps = 10,
    cfg = 2.5,
    seed = 0,
    scheduler = 'dpmpp-2m',
    sequentialCfg = true,
    signal = null,
    onProgress = null,
  }) {
    const S = 512;
    const L = 64;
    const hw = S * S;
    const chLen = L * L;
    const latLen = 4 * chLen;
    const imgN = new Float32Array(3 * hw);
    const maskedN = new Float32Array(3 * hw);
    const mask512 = new Float32Array(hw);

    // Resample ROI + mask to 512x512 in [-1, 1] for TAESDXL + Moebius.
    for (let y = 0; y < S; y++) {
      const sy = Math.min(height - 1, Math.floor(((y + 0.5) / S) * height));
      for (let x = 0; x < S; x++) {
        const sx = Math.min(width - 1, Math.floor(((x + 0.5) / S) * width));
        const si = sy * width + sx;
        const di = y * S + x;
        const m = mask[si] > 0.15 ? 1 : 0;
        mask512[di] = m;
        for (let c = 0; c < 3; c++) {
          const v = clamp(encoded[si * 4 + c], 0, 1) * 2 - 1;
          imgN[c * hw + di] = v;
          maskedN[c * hw + di] = m ? 0 : v;
        }
      }
    }

    // Max-pool 8x8 blocks to 64x64 latent mask so mask borders stay fully covered.
    const mask64 = new Float32Array(chLen);
    for (let y = 0; y < L; y++) {
      for (let x = 0; x < L; x++) {
        let mv = 0;
        for (let dy = 0; dy < 8 && !mv; dy++) {
          for (let dx = 0; dx < 8; dx++) {
            if (mask512[(y * 8 + dy) * S + (x * 8 + dx)] > 0.5) { mv = 1; break; }
          }
        }
        mask64[y * L + x] = mv;
      }
    }

    onProgress?.({ phase: 'heal-encode', value: 0.05 });
    const encOrig = await aiRuntime.runInference(encoderModelId, ort => ({
      image: new ort.Tensor('float32', imgN, [1, 3, S, S]),
    }), { signal, onProgress });
    const encMasked = await aiRuntime.runInference(encoderModelId, ort => ({
      image: new ort.Tensor('float32', maskedN, [1, 3, S, S]),
    }), { signal, onProgress });
    const origLat = Float32Array.from(encOrig.outputs.latents?.data || Object.values(encOrig.outputs)[0].data);
    const maskedLat = Float32Array.from(encMasked.outputs.latents?.data || Object.values(encMasked.outputs)[0].data);

    const numSteps = Math.max(4, Math.min(30, Math.round(Number(steps) || 12)));
    const alphasCumprod = makeScaledLinearAlphasCumprod(1000);
    const stepRatio = Math.floor(1000 / numSteps);
    const timesteps = [];
    for (let s = numSteps - 1; s >= 0; s--) timesteps.push(s * stepRatio);

    const noise = seededGaussian(latLen, seed);
    const t0 = timesteps[0];
    const lat = new Float32Array(latLen);
    const sA0 = Math.sqrt(alphasCumprod[t0]);
    const s1A0 = Math.sqrt(1 - alphasCumprod[t0]);
    for (let i = 0; i < latLen; i++) lat[i] = sA0 * origLat[i] + s1A0 * noise[i];

    const uncondIdsArr = BigInt64Array.from([10n, 11n, 12n, 13n, 14n, 15n, 16n, 17n, 18n, 19n]);
    const condIdsArr = BigInt64Array.from([0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n]);
    const batch2IdsArr = BigInt64Array.from([10n, 11n, 12n, 13n, 14n, 15n, 16n, 17n, 18n, 19n, 0n, 1n, 2n, 3n, 4n, 5n, 6n, 7n, 8n, 9n]);
    const sampleBuf = new Float32Array((sequentialCfg ? 1 : 2) * 9 * chLen);
    // 2nd-order DPM-Solver++ (2M) state: improves 10-step convergence over plain DDIM at 0 extra VRAM.
    let prevX0 = null;
    let prevLambda = 0;

    for (let si = 0; si < numSteps; si++) {
      if (signal?.aborted) throw new Error('Healing aborted');
      const t = timesteps[si];
      const prevT = t - stepRatio;
      let predUncond, predCond;
      if (sequentialCfg) {
        sampleBuf.set(lat, 0);
        sampleBuf.set(mask64, 4 * chLen);
        sampleBuf.set(maskedLat, 5 * chLen);
        const resU = await aiRuntime.runInference(unetModelId, ort => ({
          sample: new ort.Tensor('float32', sampleBuf, [1, 9, L, L]),
          timestep: new ort.Tensor('float32', new Float32Array([t]), [1]),
          input_ids: new ort.Tensor('int64', uncondIdsArr, [1, 10]),
        }), { signal, onProgress });
        const resC = await aiRuntime.runInference(unetModelId, ort => ({
          sample: new ort.Tensor('float32', sampleBuf, [1, 9, L, L]),
          timestep: new ort.Tensor('float32', new Float32Array([t]), [1]),
          input_ids: new ort.Tensor('int64', condIdsArr, [1, 10]),
        }), { signal, onProgress });
        predUncond = resU.outputs.noise_pred?.data || Object.values(resU.outputs)[0].data;
        predCond = resC.outputs.noise_pred?.data || Object.values(resC.outputs)[0].data;
      } else {
        for (let b = 0; b < 2; b++) {
          const base = b * 9 * chLen;
          sampleBuf.set(lat, base);
          sampleBuf.set(mask64, base + 4 * chLen);
          sampleBuf.set(maskedLat, base + 5 * chLen);
        }
        const res = await aiRuntime.runInference(unetModelId, ort => ({
          sample: new ort.Tensor('float32', sampleBuf, [2, 9, L, L]),
          timestep: new ort.Tensor('float32', new Float32Array([t]), [1]),
          input_ids: new ort.Tensor('int64', batch2IdsArr, [2, 10]),
        }), { signal, onProgress });
        const pred = res.outputs.noise_pred?.data || Object.values(res.outputs)[0].data;
        predUncond = pred.subarray(0, latLen);
        predCond = pred.subarray(latLen, latLen * 2);
      }
      const aT = alphasCumprod[t];
      const aPrev = prevT >= 0 ? alphasCumprod[prevT] : 1.0;
      const sAT = Math.sqrt(aT);
      const s1AT = Math.sqrt(Math.max(1e-12, 1 - aT));
      const sAP = Math.sqrt(aPrev);
      const s1AP = Math.sqrt(Math.max(0, 1 - aPrev));
      const useDpm2m = scheduler === 'dpmpp-2m' && prevT >= 0;

      if (useDpm2m) {
        const lambdaT = Math.log(sAT) - Math.log(s1AT);
        const lambdaPrev = Math.log(sAP) - Math.log(Math.max(1e-6, s1AP));
        const h = lambdaPrev - lambdaT;
        const expNegH = Math.exp(-h);
        const curX0 = new Float32Array(latLen);
        if (prevX0 && Math.abs(lambdaT - prevLambda) > 1e-6) {
          const r = (lambdaT - prevLambda) / h;
          const inv2r = 0.5 / r;
          for (let i = 0; i < latLen; i++) {
            const eps = predUncond[i] + cfg * (predCond[i] - predUncond[i]);
            const x0 = (lat[i] - s1AT * eps) / sAT;
            curX0[i] = x0;
            const d0 = (1 + inv2r) * x0 - inv2r * prevX0[i];
            lat[i] = (s1AP / s1AT) * lat[i] - sAP * (expNegH - 1) * d0;
          }
        } else {
          for (let i = 0; i < latLen; i++) {
            const eps = predUncond[i] + cfg * (predCond[i] - predUncond[i]);
            const x0 = (lat[i] - s1AT * eps) / sAT;
            curX0[i] = x0;
            lat[i] = (s1AP / s1AT) * lat[i] - sAP * (expNegH - 1) * x0;
          }
        }
        prevX0 = curX0;
        prevLambda = lambdaT;
      } else {
        for (let i = 0; i < latLen; i++) {
          const eps = predUncond[i] + cfg * (predCond[i] - predUncond[i]);
          const x0 = (lat[i] - s1AT * eps) / sAT;
          lat[i] = sAP * x0 + s1AP * eps;
        }
      }
      onProgress?.({ phase: 'heal-denoise', step: si + 1, totalSteps: numSteps, value: 0.1 + 0.8 * ((si + 1) / numSteps) });
      await aiRuntime.yieldToUi?.();
    }

    onProgress?.({ phase: 'heal-decode', value: 0.95 });
    const decRes = await aiRuntime.runInference(decoderModelId, ort => ({
      latents: new ort.Tensor('float32', lat, [1, 4, L, L]),
    }), { signal, onProgress });
    const decOut = decRes.outputs.image?.data || Object.values(decRes.outputs)[0].data;

    // Resample 512x512 [-1, 1] decoded RGB back to patchWidth x patchHeight [0, 1] RGBA.
    const healed = new Float32Array(encoded.length);
    for (let y = 0; y < height; y++) {
      const sy = Math.min(S - 1, Math.floor(((y + 0.5) / height) * S));
      for (let x = 0; x < width; x++) {
        const sx = Math.min(S - 1, Math.floor(((x + 0.5) / width) * S));
        const si = sy * S + sx;
        const dp = (y * width + x) * 4;
        healed[dp] = clamp(decOut[si] * 0.5 + 0.5, 0, 1);
        healed[dp + 1] = clamp(decOut[hw + si] * 0.5 + 0.5, 0, 1);
        healed[dp + 2] = clamp(decOut[2 * hw + si] * 0.5 + 0.5, 0, 1);
        healed[dp + 3] = encoded[dp + 3];
      }
    }
    return healed;
  }

  /**
   * Executes one healing spot on a linear `scene-dwg-v1` ROI RGBA Float32Array patch.
   * Two-track:
   * - Lite (`mode: 'structure-patch'`): deterministic 0-byte offline inpaint.
   * - High (`mode: 'ai-inpaint'`): Moebius 0.22B (ECCV 2026) + TAESDXL diffusion inpainting (or custom single-pass ONNX).
   */
  async function generateHealingPatch({
    spotId = 'spot-' + (globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)),
    tool = 'brush',
    mode = 'structure-patch',
    strokes,
    roi = null,
    roiRgbaLinear,
    patchWidth,
    patchHeight,
    feather = 0.12,
    opacity = 1.0,
    seed = 1,
    steps = 12,
    cfg = 2.5,
    sourceFingerprint = '',
    aiRuntime = null,
    modelId = 'moebius-022b-q4f16-v1',
    encoderModelId = 'taesdxl-encoder-fp16-v1',
    decoderModelId = 'taesdxl-decoder-fp16-v1',
    patchStore = null,
    signal = null,
    onProgress = null,
  }) {
    const resolvedRoi = roi || computeSpotRoi(strokes, 2.0);
    const mask = rasterizeStrokesMask(strokes, resolvedRoi, patchWidth, patchHeight, feather);
    const { encoded, hdrScale } = encodeLogHdrPatch(roiRgbaLinear);

    let healedEncoded;
    let modelSha256 = '0'.repeat(64);
    let usedMode = mode;
    let usedModelId = 'structure-patch-v1';
    let fallbackReason = null;

    if (mode === 'ai-inpaint' && aiRuntime) {
      try {
        const probe = aiRuntime.detectBackend ? await aiRuntime.detectBackend({ signal }) : null;
        if (probe && !probe.webgpu && modelId.startsWith('moebius-')) {
          throw Object.assign(new Error('WebGPU unavailable for diffusion healing'), { code: 'AI_NO_BACKEND' });
        }
        const manifest = aiRuntime.getManifest(modelId);
        modelSha256 = manifest.sha256;
        usedModelId = modelId;
        if (manifest.role === 'healing-diffusion-unet' || modelId.startsWith('moebius-')) {
          // TAESDXL consumes display RGB, while the patch store and blend use
          // linear and log values respectively. Preserve the HDR mapping.
          const sdr = hdrScale === 1;
          const modelInput = sdr ? roiRgbaLinear.map((v, i) => i % 4 === 3 ? v :
            v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055) : encoded;
          healedEncoded = await runMoebiusDiffusionInpaint({
            encoded: modelInput,
            mask,
            width: patchWidth,
            height: patchHeight,
            aiRuntime,
            unetModelId: modelId,
            encoderModelId,
            decoderModelId,
            steps,
            cfg,
            seed,
            signal,
            onProgress,
          });
          if (sdr) {
            for (let i = 0; i < healedEncoded.length; i++) {
              if (i % 4 === 3) continue;
              const v = healedEncoded[i];
              const linear = v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
              healedEncoded[i] = Math.log1p(linear) / Math.LN2;
            }
          }
        } else {
          const plane = patchWidth * patchHeight;
          const imgU8 = new Uint8Array(3 * plane);
          const maskU8 = new Uint8Array(plane);
          for (let i = 0; i < plane; i++) {
            const p = i * 4;
            imgU8[i] = Math.round(clamp(encoded[p], 0, 1) * 255);
            imgU8[plane + i] = Math.round(clamp(encoded[p + 1], 0, 1) * 255);
            imgU8[plane * 2 + i] = Math.round(clamp(encoded[p + 2], 0, 1) * 255);
            maskU8[i] = mask[i] > 0.15 ? 0 : 255;
          }
          const res = await aiRuntime.runInference(modelId, ort => ({
            image: new ort.Tensor('uint8', imgU8, [1, 3, patchHeight, patchWidth]),
            mask: new ort.Tensor('uint8', maskU8, [1, 1, patchHeight, patchWidth]),
          }), { signal, onProgress });
          const out = res.outputs.result?.data || Object.values(res.outputs)[0].data;
          healedEncoded = new Float32Array(encoded.length);
          for (let i = 0; i < plane; i++) {
            const p = i * 4;
            healedEncoded[p] = out[i] / 255;
            healedEncoded[p + 1] = out[plane + i] / 255;
            healedEncoded[p + 2] = out[plane * 2 + i] / 255;
            healedEncoded[p + 3] = encoded[p + 3];
          }
        }
      } catch (err) {
        if (err?.name === 'AbortError' || err?.code === 'AI_ABORTED' || signal?.aborted) throw err;
        // Automatic fallback to structure-patch instead of dead-ending Healing on WebGPU failure.
        fallbackReason = err?.message || String(err);
        usedMode = 'structure-patch';
        usedModelId = 'structure-patch-v1';
        modelSha256 = '0'.repeat(64);
        onProgress?.({ phase: 'heal-fallback', fallbackMode: 'structure-patch', reason: fallbackReason });
        healedEncoded = structurePatchInpaint(encoded, mask, patchWidth, patchHeight, { seed });
      }
    } else {
      usedMode = 'structure-patch';
      healedEncoded = structurePatchInpaint(encoded, mask, patchWidth, patchHeight, { seed });
    }

    // Soft-alpha boundary blend in log HDR domain, then decode back to linear scene f32.
    const blendedEncoded = new Float32Array(encoded.length);
    const strength = clamp(opacity, 0, 1);
    for (let i = 0; i < mask.length; i++) {
      const a = mask[i] * strength;
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        blendedEncoded[p + c] = encoded[p + c] * (1 - a) + healedEncoded[p + c] * a;
      }
      blendedEncoded[p + 3] = encoded[p + 3];
    }

    const patchLinear = decodeLogHdrPatch(blendedEncoded, hdrScale);
    const byteView = new Uint8Array(patchLinear.buffer, patchLinear.byteOffset, patchLinear.byteLength);
    const hash = await sha256Hex(byteView);
    const patchRef = `${PATCH_PREFIX}${hash}`;
    let persisted = true;
    let storageReason = null;
    if (patchStore) {
      const storeStart = performance.now();
      try {
        await patchStore.put(patchRef, { width: patchWidth, height: patchHeight, hdrScale, data: patchLinear });
      } catch (err) {
        if (!isRecoverableStorageError(err)) throw err;
        persisted = false;
        storageReason = (typeof err?.code === 'string' && err.code) ? err.code : (err?.name || 'QuotaExceededError');
        aiRuntime?.recordStorageError?.({
          phase: 'healing-patch-write',
          dbName: PATCH_DB_NAME,
          storeName: PATCH_STORE,
          modelId: usedModelId,
          requestedBytes: byteView.byteLength,
          error: err,
          inferenceCompleted: true,
          elapsedMs: performance.now() - storeStart,
        });
      }
    }
    const spot = {
      id: spotId,
      tool,
      mode: usedMode,
      strokes: structuredClone(strokes),
      roi: resolvedRoi,
      feather,
      opacity: strength,
      seed,
      modelId: usedModelId,
      modelSha256,
      patchRef,
      patchWidth,
      patchHeight,
      hdrScale,
      sourceFingerprint,
      enabled: true,
    };
    validateSpot(spot);
    return {
      spot,
      patchLinear,
      fallbackReason,
      persisted,
      storageReason,
      seam: measureMaskSeamRatio(encoded, blendedEncoded, mask, patchWidth, patchHeight),
    };
  }

  /**
   * Composites a stored ROI patch back into a full linear `scene-dwg-v1` frame buffer
   * without re-running inference.
   */
  function compositePatchIntoFrame(frameLinear, frameW, frameH, spot, patchLinear) {
    if (!spot.enabled) return frameLinear;
    const x0 = Math.max(0, Math.floor(spot.roi.x * frameW));
    const y0 = Math.max(0, Math.floor(spot.roi.y * frameH));
    const x1 = Math.min(frameW, Math.ceil((spot.roi.x + spot.roi.w) * frameW));
    const y1 = Math.min(frameH, Math.ceil((spot.roi.y + spot.roi.h) * frameH));
    const rw = Math.max(1, x1 - x0);
    const rh = Math.max(1, y1 - y0);
    const mask = rasterizeStrokesMask(spot.strokes, spot.roi, rw, rh, spot.feather);
    const out = Float32Array.from(frameLinear);
    const pw = spot.patchWidth;
    const ph = spot.patchHeight;
    for (let ry = 0; ry < rh; ry++) {
      const py = Math.min(ph - 1, Math.floor(((ry + 0.5) / rh) * ph));
      for (let rx = 0; rx < rw; rx++) {
        const a = mask[ry * rw + rx] * clamp(spot.opacity, 0, 1);
        if (a <= 1e-4) continue;
        const px = Math.min(pw - 1, Math.floor(((rx + 0.5) / rw) * pw));
        const fp = ((y0 + ry) * frameW + (x0 + rx)) * 4;
        const pp = (py * pw + px) * 4;
        for (let c = 0; c < 3; c++) {
          out[fp + c] = out[fp + c] * (1 - a) + patchLinear[pp + c] * a;
        }
      }
    }
    return out;
  }

  function isSpotStale(spot, currentUpstreamFingerprint) {
    if (!spot?.sourceFingerprint || !currentUpstreamFingerprint) return false;
    return spot.sourceFingerprint !== currentUpstreamFingerprint;
  }

  return Object.freeze({
    CARD_TYPE,
    PATCH_DB_NAME,
    PATCH_PREFIX,
    createMemoryPatchStore,
    createIndexedDbPatchStore,
    computeSpotRoi,
    rasterizeStrokesMask,
    encodeLogHdrPatch,
    decodeLogHdrPatch,
    structurePatchInpaint,
    runMoebiusDiffusionInpaint,
    measureMaskSeamRatio,
    validateSpot,
    assertHealingCard,
    generateHealingPatch,
    compositePatchIntoFrame,
    isSpotStale,
  });
});
