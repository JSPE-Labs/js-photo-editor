(function (root, factory) {
  const api = factory();
  root.JspeAICulling = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis, function () {
  'use strict';

  const ANALYZER_VERSION = 'cull-v2';
  const CACHE_PREFIX = 'ai-cull:v1:';
  const CACHE_DB_NAME = 'jspe-ai-cull-v1';
  const CACHE_STORE_NAME = 'results';

  // MediaPipe 468-point FaceMesh eye contour indices (standard EAR geometry).
  // [outer, top1, top2, inner, bottom2, bottom1]
  const LEFT_EYE_EAR_IDX = Object.freeze([33, 160, 158, 133, 153, 144]);
  const RIGHT_EYE_EAR_IDX = Object.freeze([362, 385, 387, 263, 373, 380]);

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  // Exact IEEE-754 float32 -> float16 encoder/decoder for compact embeddingF16 storage.
  const f32View = new Float32Array(1);
  const u32View = new Uint32Array(f32View.buffer);

  function float32ToFloat16(val) {
    f32View[0] = val;
    const x = u32View[0];
    let bits = (x >> 16) & 0x8000;
    let m = (x >> 12) & 0x07ff;
    const e = (x >> 23) & 0xff;
    if (e < 103) return bits;
    if (e > 142) {
      bits |= 0x7c00;
      bits |= (e === 255 && (x & 0x007fffff)) ? 1 : 0;
      return bits;
    }
    if (e < 113) {
      m |= 0x0800;
      bits |= (m >> (114 - e)) + ((m >> (113 - e)) & 1);
      return bits;
    }
    bits |= ((e - 112) << 10) | (m >> 1);
    bits += m & 1;
    return bits;
  }

  function float16ToFloat32(h) {
    const s = (h & 0x8000) >> 15;
    const e = (h & 0x7c00) >> 10;
    const f = h & 0x03ff;
    if (e === 0) return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
    if (e === 0x1f) return f ? NaN : ((s ? -1 : 1) * Infinity);
    return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
  }

  function encodeEmbeddingF16(vec) {
    const out = new Uint16Array(vec.length);
    for (let i = 0; i < vec.length; i++) out[i] = float32ToFloat16(vec[i]);
    return out;
  }

  function decodeEmbeddingF16(packed) {
    const out = new Float32Array(packed.length);
    for (let i = 0; i < packed.length; i++) out[i] = float16ToFloat32(packed[i]);
    return out;
  }

  function normalizeVector(vec) {
    let normSq = 0;
    for (let i = 0; i < vec.length; i++) normSq += vec[i] * vec[i];
    const norm = Math.sqrt(normSq);
    const out = new Float32Array(vec.length);
    if (norm > 1e-12) {
      const inv = 1 / norm;
      for (let i = 0; i < vec.length; i++) out[i] = vec[i] * inv;
    }
    return out;
  }

  function cosineSimilarity(a, b) {
    if (!a || !b || a.length !== b.length || a.length === 0) return 0;
    let dot = 0;
    let na = 0;
    let nb = 0;
    for (let i = 0; i < a.length; i++) {
      const va = a[i];
      const vb = b[i];
      dot += va * vb;
      na += va * va;
      nb += vb * vb;
    }
    const denom = Math.sqrt(na * nb);
    return denom > 1e-12 ? clamp(dot / denom, -1, 1) : 0;
  }

  function toGrayscale(rgba, width, height) {
    const gray = new Float32Array(width * height);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
    }
    return gray;
  }

  /**
   * Computes Laplacian variance + Tenengrad (Sobel) gradient energy within optional ROI.
   * Returns raw metrics and a perceptually scaled 0..100 sharpness score.
   */
  function computeSharpness(rgba, width, height, roi = null) {
    if (width < 3 || height < 3) {
      return { laplacianVar: 0, tenengrad: 0, score: 0 };
    }
    const gray = toGrayscale(rgba, width, height);
    const x0 = roi ? Math.max(1, Math.floor(roi.x * width)) : 1;
    const y0 = roi ? Math.max(1, Math.floor(roi.y * height)) : 1;
    const x1 = roi ? Math.min(width - 1, Math.ceil((roi.x + roi.w) * width)) : width - 1;
    const y1 = roi ? Math.min(height - 1, Math.ceil((roi.y + roi.h) * height)) : height - 1;

    if (x1 - x0 < 2 || y1 - y0 < 2) {
      return { laplacianVar: 0, tenengrad: 0, score: 0 };
    }

    let lapSum = 0;
    let lapSqSum = 0;
    let gradSum = 0;
    let count = 0;

    for (let y = y0; y < y1; y++) {
      const row = y * width;
      const up = row - width;
      const dn = row + width;
      for (let x = x0; x < x1; x++) {
        const c = gray[row + x];
        const l = gray[row + x - 1];
        const r = gray[row + x + 1];
        const u = gray[up + x];
        const d = gray[dn + x];
        const lap = u + d + l + r - 4 * c;
        lapSum += lap;
        lapSqSum += lap * lap;

        const ul = gray[up + x - 1];
        const ur = gray[up + x + 1];
        const dl = gray[dn + x - 1];
        const dr = gray[dn + x + 1];
        const gx = (ur + 2 * r + dr) - (ul + 2 * l + dl);
        const gy = (dl + 2 * d + dr) - (ul + 2 * u + ur);
        gradSum += gx * gx + gy * gy;
        count++;
      }
    }

    const lapMean = lapSum / count;
    const laplacianVar = Math.max(0, lapSqSum / count - lapMean * lapMean);
    const tenengrad = gradSum / count;

    // Log-compressed calibration tuned for 256..1024px thumbnails/previews.
    const lapScore = clamp((Math.log10(1 + laplacianVar) / 3.2) * 100, 0, 100);
    const tenScore = clamp((Math.log10(1 + tenengrad) / 4.2) * 100, 0, 100);
    const score = Math.round((lapScore * 0.55 + tenScore * 0.45) * 10) / 10;
    return { laplacianVar, tenengrad, score };
  }

  /**
   * Computes exposure clipping metrics and alert label without mutating user marks.
   */
  function computeExposureMetrics(rgba, width, height) {
    const n = width * height;
    if (n <= 0) {
      return { meanLuma: 0, shadowClipRatio: 0, highlightClipRatio: 0, exposureAlert: null };
    }
    let sum = 0;
    let dark = 0;
    let bright = 0;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const luma = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
      sum += luma;
      if (luma <= 4) dark++;
      else if (luma >= 251) bright++;
    }
    const meanLuma = sum / n;
    const shadowClipRatio = dark / n;
    const highlightClipRatio = bright / n;
    let exposureAlert = null;
    if (shadowClipRatio > 0.35 && highlightClipRatio > 0.20) exposureAlert = 'high-clip';
    else if (meanLuma < 28 || shadowClipRatio > 0.45) exposureAlert = 'underexposed';
    else if (meanLuma > 228 || highlightClipRatio > 0.28) exposureAlert = 'overexposed';
    return {
      meanLuma: Math.round(meanLuma * 10) / 10,
      shadowClipRatio: Math.round(shadowClipRatio * 10000) / 10000,
      highlightClipRatio: Math.round(highlightClipRatio * 10000) / 10000,
      exposureAlert,
    };
  }

  /**
   * Fast 0-byte fallback visual embedding (8x8 RGB grid + 8x8 luma gradient + 16-bin luma hist).
   * Normalized 272-dim vector used when optional MobileNetV4 model is not yet downloaded.
   */
  function computeVisualDescriptor(rgba, width, height) {
    const grid = 8;
    const vec = new Float32Array(grid * grid * 3 + grid * grid + 16);
    const counts = new Uint32Array(grid * grid);
    const lumaGrid = new Float32Array(grid * grid);

    for (let y = 0; y < height; y++) {
      const gy = Math.min(grid - 1, Math.floor((y * grid) / height));
      for (let x = 0; x < width; x++) {
        const gx = Math.min(grid - 1, Math.floor((x * grid) / width));
        const cell = gy * grid + gx;
        const p = (y * width + x) * 4;
        const r = rgba[p] / 255;
        const g = rgba[p + 1] / 255;
        const b = rgba[p + 2] / 255;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        vec[cell * 3] += r;
        vec[cell * 3 + 1] += g;
        vec[cell * 3 + 2] += b;
        lumaGrid[cell] += luma;
        counts[cell]++;
        const bin = Math.min(15, Math.floor(luma * 16));
        vec[grid * grid * 4 + bin] += 1;
      }
    }

    for (let i = 0; i < grid * grid; i++) {
      const inv = counts[i] ? 1 / counts[i] : 0;
      vec[i * 3] *= inv;
      vec[i * 3 + 1] *= inv;
      vec[i * 3 + 2] *= inv;
      lumaGrid[i] *= inv;
    }
    for (let gy = 0; gy < grid; gy++) {
      for (let gx = 0; gx < grid; gx++) {
        const c = lumaGrid[gy * grid + gx];
        const rx = gx + 1 < grid ? lumaGrid[gy * grid + gx + 1] : c;
        const dy = gy + 1 < grid ? lumaGrid[(gy + 1) * grid + gx] : c;
        vec[grid * grid * 3 + gy * grid + gx] = Math.hypot(rx - c, dy - c) * 2.0;
      }
    }
    const totalPixels = Math.max(1, width * height);
    for (let i = 0; i < 16; i++) vec[grid * grid * 4 + i] = (vec[grid * grid * 4 + i] / totalPixels) * 0.5;
    return normalizeVector(vec);
  }

  /**
   * Computes Eye Aspect Ratio (EAR) from MediaPipe 468 3D landmarks (shape [468, 3] flat).
   * Returns { leftEar, rightEar, eyeOpenScore (0..1), blinkSuspected }.
   */
  function computeEyeOpenFromLandmarks(landmarks, blinkThreshold = 0.21) {
    if (!landmarks || landmarks.length < 468 * 3) {
      return { leftEar: null, rightEar: null, eyeOpenScore: null, blinkSuspected: false };
    }
    const dist = (a, b) => {
      const ax = landmarks[a * 3], ay = landmarks[a * 3 + 1];
      const bx = landmarks[b * 3], by = landmarks[b * 3 + 1];
      return Math.hypot(ax - bx, ay - by);
    };
    const ear = idx => {
      const [p0, p1, p2, p3, p4, p5] = idx;
      const horiz = dist(p0, p3);
      if (horiz < 1e-6) return 0;
      return (dist(p1, p5) + dist(p2, p4)) / (2 * horiz);
    };
    const leftEar = ear(LEFT_EYE_EAR_IDX);
    const rightEar = ear(RIGHT_EYE_EAR_IDX);
    const minEar = Math.min(leftEar, rightEar);
    const avgEar = (leftEar + rightEar) * 0.5;
    // Map typical closed (~0.10) .. open (~0.34) EAR into 0..1 score.
    const eyeOpenScore = Math.round(clamp((avgEar - 0.10) / 0.24, 0, 1) * 1000) / 1000;
    const blinkSuspected = minEar < blinkThreshold;
    return {
      leftEar: Math.round(leftEar * 1000) / 1000,
      rightEar: Math.round(rightEar * 1000) / 1000,
      eyeOpenScore,
      blinkSuspected,
    };
  }

  /**
   * Decodes YuNet ONNX multi-scale outputs (640x640 input, strides 8/16/32) with NMS.
   */
  function decodeYuNetDetections(outputs, {
    inputSize = 640,
    scoreThreshold = 0.6,
    nmsThreshold = 0.3,
    topK = 20,
  } = {}) {
    const strides = [8, 16, 32];
    const candidates = [];
    for (const stride of strides) {
      const cls = outputs[`cls_${stride}`]?.data;
      const obj = outputs[`obj_${stride}`]?.data;
      const bbox = outputs[`bbox_${stride}`]?.data;
      const kps = outputs[`kps_${stride}`]?.data;
      if (!cls || !obj || !bbox) continue;
      const cols = Math.floor(inputSize / stride);
      const rows = Math.floor(inputSize / stride);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          const score = Math.sqrt(clamp(cls[idx], 0, 1) * clamp(obj[idx], 0, 1));
          if (score < scoreThreshold) continue;
          const cx = (c + bbox[idx * 4]) * stride;
          const cy = (r + bbox[idx * 4 + 1]) * stride;
          const w = Math.exp(bbox[idx * 4 + 2]) * stride;
          const h = Math.exp(bbox[idx * 4 + 3]) * stride;
          const x = clamp((cx - w * 0.5) / inputSize, 0, 1);
          const y = clamp((cy - h * 0.5) / inputSize, 0, 1);
          const nw = clamp(w / inputSize, 0, 1 - x);
          const nh = clamp(h / inputSize, 0, 1 - y);
          const keypoints = [];
          if (kps) {
            for (let k = 0; k < 5; k++) {
              keypoints.push({
                x: clamp(((c + kps[idx * 10 + k * 2]) * stride) / inputSize, 0, 1),
                y: clamp(((r + kps[idx * 10 + k * 2 + 1]) * stride) / inputSize, 0, 1),
              });
            }
          }
          candidates.push({ x, y, w: nw, h: nh, score, keypoints });
        }
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const iou = (a, b) => {
      const ix0 = Math.max(a.x, b.x);
      const iy0 = Math.max(a.y, b.y);
      const ix1 = Math.min(a.x + a.w, b.x + b.w);
      const iy1 = Math.min(a.y + a.h, b.y + b.h);
      const iw = Math.max(0, ix1 - ix0);
      const ih = Math.max(0, iy1 - iy0);
      const inter = iw * ih;
      const union = a.w * a.h + b.w * b.h - inter;
      return union > 1e-8 ? inter / union : 0;
    };
    const picked = [];
    for (const det of candidates) {
      if (picked.length >= topK) break;
      if (picked.some(p => iou(p, det) > nmsThreshold)) continue;
      picked.push(det);
    }
    return picked;
  }

  function resizeRgbaBilinear(src, sw, sh, dw, dh, roi = null) {
    const out = new Uint8ClampedArray(dw * dh * 4);
    const sx0 = roi ? roi.x * sw : 0;
    const sy0 = roi ? roi.y * sh : 0;
    const spanW = roi ? roi.w * sw : sw;
    const spanH = roi ? roi.h * sh : sh;
    for (let y = 0; y < dh; y++) {
      const fy = clamp(sy0 + ((y + 0.5) / dh) * spanH - 0.5, 0, Math.max(0, sh - 1));
      const y0 = Math.floor(fy);
      const y1 = Math.min(sh - 1, y0 + 1);
      const wy = fy - y0;
      for (let x = 0; x < dw; x++) {
        const fx = clamp(sx0 + ((x + 0.5) / dw) * spanW - 0.5, 0, Math.max(0, sw - 1));
        const x0 = Math.floor(fx);
        const x1 = Math.min(sw - 1, x0 + 1);
        const wx = fx - x0;
        const p00 = (y0 * sw + x0) * 4;
        const p10 = (y0 * sw + x1) * 4;
        const p01 = (y1 * sw + x0) * 4;
        const p11 = (y1 * sw + x1) * 4;
        const dp = (y * dw + x) * 4;
        for (let c = 0; c < 4; c++) {
          const top = src[p00 + c] * (1 - wx) + src[p10 + c] * wx;
          const bot = src[p01 + c] * (1 - wx) + src[p11 + c] * wx;
          out[dp + c] = Math.round(top * (1 - wy) + bot * wy);
        }
      }
    }
    return out;
  }

  function rgbaToChwFloat(rgba, width, height, { mean = [0, 0, 0], std = [1, 1, 1], scale = 1 / 255, bgr = false } = {}) {
    const plane = width * height;
    const out = new Float32Array(3 * plane);
    for (let i = 0, p = 0; i < plane; i++, p += 4) {
      const c0 = bgr ? rgba[p + 2] : rgba[p];
      const c1 = rgba[p + 1];
      const c2 = bgr ? rgba[p] : rgba[p + 2];
      out[i] = (c0 * scale - mean[0]) / std[0];
      out[plane + i] = (c1 * scale - mean[1]) / std[1];
      out[plane * 2 + i] = (c2 * scale - mean[2]) / std[2];
    }
    return out;
  }

  function scorePhotoMetrics(record, { blurThreshold = 32, blinkPenalty = 28, exposurePenalty = 10 } = {}) {
    const baseSharp = Number.isFinite(record.focusRoiScore)
      ? record.focusRoiScore * 0.65 + record.sharpness * 0.35
      : record.sharpness;
    let total = baseSharp;
    const reasons = [];
    if (baseSharp >= blurThreshold + 18) reasons.push('sharp');
    else if (baseSharp < blurThreshold) reasons.push('blur-suspected');

    // Never penalize non-portrait photos where hasFace is false (eyeOpenScore is null).
    if (record.hasFace && record.eyeOpenScore !== null) {
      if (record.blinkSuspected) {
        total -= blinkPenalty;
        reasons.push('blink-suspected');
      } else {
        total += (record.eyeOpenScore - 0.5) * 12;
        if (record.eyeOpenScore >= 0.65) reasons.push('eyes-open');
      }
    }
    if (record.exposureAlert) {
      total -= exposurePenalty;
      reasons.push(record.exposureAlert);
    }
    return {
      score: Math.round(clamp(total, 0, 100) * 10) / 10,
      reasons,
    };
  }

  /**
   * Clusters photos into burst groups using capture timestamp proximity + embedding cosine similarity.
   * Returns groups sorted by first photo timestamp/order, each with ranked candidates and bestPickId.
   */
  function clusterBursts(items, {
    maxTimeDeltaSec = 3.0,
    minSimilarity = 0.86,
    blurThreshold = 32,
  } = {}) {
    const enriched = items.map((item, idx) => {
      const emb = item.embeddingF16
        ? decodeEmbeddingF16(item.embeddingF16)
        : (item.embedding || null);
      const timeMs = Number.isFinite(item.captureTimeMs) ? item.captureTimeMs : null;
      const scored = scorePhotoMetrics(item, { blurThreshold });
      return { ...item, _idx: idx, _emb: emb, _timeMs: timeMs, qualityScore: scored.score, reasons: scored.reasons };
    });

    // Sort by capture time when available, preserving original order as tie-breaker.
    const ordered = enriched.slice().sort((a, b) => {
      if (a._timeMs !== null && b._timeMs !== null && a._timeMs !== b._timeMs) return a._timeMs - b._timeMs;
      return a._idx - b._idx;
    });

    const groups = [];
    for (const item of ordered) {
      let target = null;
      // Compare against recent open burst groups within time window (or embedding-only if EXIF time missing).
      for (let g = groups.length - 1; g >= 0; g--) {
        const group = groups[g];
        const tail = group.members[group.members.length - 1];
        const timeOk = (item._timeMs === null || tail._timeMs === null)
          ? (item._idx - tail._idx <= 4)
          : (Math.abs(item._timeMs - tail._timeMs) <= maxTimeDeltaSec * 1000);
        if (!timeOk) {
          if (item._timeMs !== null && tail._timeMs !== null && item._timeMs - tail._timeMs > maxTimeDeltaSec * 1000) break;
          continue;
        }
        const sim = cosineSimilarity(item._emb, tail._emb);
        if (sim >= minSimilarity) {
          target = { group, sim };
          break;
        }
      }
      if (target) {
        target.group.members.push(item);
        target.group.similarities.push(Math.round(target.sim * 1000) / 1000);
      } else {
        groups.push({ id: `burst-${groups.length + 1}`, members: [item], similarities: [1] });
      }
    }

    return groups.map(group => {
      const ranked = group.members.slice().sort((a, b) => {
        if (b.qualityScore !== a.qualityScore) return b.qualityScore - a.qualityScore;
        return a._idx - b._idx;
      });
      const best = ranked[0];
      const members = group.members.map((m, i) => ({
        photoId: m.photoId,
        filename: m.filename || m.photoId,
        qualityScore: m.qualityScore,
        sharpness: m.sharpness,
        focusRoiScore: m.focusRoiScore,
        hasFace: m.hasFace,
        eyeOpenScore: m.eyeOpenScore,
        blinkSuspected: m.blinkSuspected,
        exposureAlert: m.exposureAlert,
        reasons: m.reasons,
        similarityToPrev: group.similarities[i],
        isBestPick: m.photoId === best.photoId,
        suggestedAction: (m.photoId === best.photoId && !m.reasons.includes('blur-suspected') && !m.blinkSuspected)
          ? 'pass'
          : ((m.blinkSuspected || m.reasons.includes('blur-suspected')) ? 'reject' : 'none'),
      }));
      return {
        id: group.id,
        count: members.length,
        isBurst: members.length > 1,
        bestPickId: best.photoId,
        compareIds: ranked.slice(0, 4).map(m => m.photoId),
        members,
      };
    });
  }

  /**
   * Builds non-destructive marking patch proposals strictly preserving existing user marks unless
   * the user explicitly invokes apply() with overwriteExisting=true.
   */
  function buildMarkingProposal(groups, getCurrentMark, { mode = 'pass', includeBurstsOnly = false } = {}) {
    const changes = [];
    for (const group of groups) {
      if (includeBurstsOnly && !group.isBurst) continue;
      for (const member of group.members) {
        const want = mode === 'pass'
          ? (member.suggestedAction === 'pass' ? 'pass' : null)
          : (member.suggestedAction === 'reject' ? 'fail' : null);
        if (!want) continue;
        const prev = getCurrentMark(member.photoId) || { review: 'unmarked', rating: 0 };
        if (prev.review === want) continue;
        changes.push({
          photoId: member.photoId,
          before: { review: prev.review || 'unmarked' },
          after: { review: want },
        });
      }
    }
    return {
      mode,
      changes,
      async apply(patchFn) {
        for (const ch of changes) await patchFn(ch.photoId, ch.after);
      },
      async undo(patchFn) {
        for (const ch of changes) await patchFn(ch.photoId, ch.before);
      },
    };
  }

  function makeCacheKey(photoFingerprint, analyzerVersion = ANALYZER_VERSION) {
    return `${CACHE_PREFIX}${photoFingerprint}:${analyzerVersion}`;
  }

  function createMemoryResultCache() {
    const map = new Map();
    return {
      async get(key) { return map.get(key) || null; },
      async set(key, value) { map.set(key, structuredClone(value)); },
      async clear() { map.clear(); },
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

  function createIndexedDbResultCache(dbName = CACHE_DB_NAME) {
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
            if (!req.result.objectStoreNames.contains(CACHE_STORE_NAME)) {
              req.result.createObjectStore(CACHE_STORE_NAME);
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
        tx = db.transaction(CACHE_STORE_NAME, mode);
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
        const req = fn(tx.objectStore(CACHE_STORE_NAME));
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
      get: key => wrap('readonly', s => s.get(key)),
      set: (key, value) => wrap('readwrite', s => s.put(value, key)),
      clear: () => wrap('readwrite', s => s.clear()),
    };
  }

  /**
   * Analyzes a single RGBA frame (thumbnail / embedded preview). Uses optional AI models
   * (YuNet face detector + MediaPipe 468 landmark EAR + MobileNetV4 embedding) when aiRuntime
   * has those models registered and enabled; always falls back cleanly to 0-byte metrics.
   */
  async function analyzeFrame({
    photoId,
    photoFingerprint,
    rgba,
    width,
    height,
    captureTimeMs = null,
    aiRuntime = null,
    useModels = false,
    models = {},
    resultCache = null,
    analyzerVersion = ANALYZER_VERSION,
    blinkThreshold = 0.21,
    signal = null,
    onProgress = null,
  }) {
    if (signal?.aborted) throw Object.assign(new Error('Culling aborted'), { name: 'AbortError' });
    const embedModel = models.embedding || 'mobilenetv4-small-fp16-v1';
    const version = useModels ? analyzerVersion + ':' + embedModel : analyzerVersion;
    const cacheKey = photoFingerprint ? makeCacheKey(photoFingerprint, version) : null;
    if (resultCache && cacheKey) {
      try {
        const cached = await resultCache.get(cacheKey);
        if (cached) return { ...cached, photoId, captureTimeMs, fromCache: true };
      } catch (err) {
        if (!isRecoverableStorageError(err)) throw err;
        aiRuntime?.recordStorageError?.({
          phase: 'culling-cache-read',
          dbName: CACHE_DB_NAME,
          storeName: CACHE_STORE_NAME,
          modelId: useModels ? embedModel : null,
          requestedBytes: 0,
          error: err,
          inferenceCompleted: false,
        });
      }
    }

    const globalSharp = computeSharpness(rgba, width, height);
    const centerSharp = computeSharpness(rgba, width, height, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 });
    const exposure = computeExposureMetrics(rgba, width, height);

    let hasFace = false;
    let focusRoiScore = centerSharp.score;
    let eyeOpenScore = null;
    let blinkSuspected = false;
    let embedding = null;
    let backend = 'classical';
    let modelError = null;
    const recordModelErr = (stage, err) => {
      if (!modelError) {
        modelError = {
          stage,
          code: err?.code || 'AI_INFERENCE_FAILED',
          message: err?.message || String(err),
        };
      }
    };

    if (useModels && aiRuntime) {
      const faceModel = models.face || 'yunet-2023mar-v1';
      const landmarkModel = models.landmark || 'mediapipe-facemesh-v1';

      // 1. Face detection (YuNet) + eye-blink landmark EAR (MediaPipe FaceMesh).
      try {
        const yunetRgba = resizeRgbaBilinear(rgba, width, height, 640, 640);
        const yunetInput = rgbaToChwFloat(yunetRgba, 640, 640, { scale: 1, bgr: true });
        const detRes = await aiRuntime.runInference(faceModel, ort => ({
          input: new ort.Tensor('float32', yunetInput, [1, 3, 640, 640]),
        }), { signal, onProgress });
        const faces = decodeYuNetDetections(detRes.outputs, { inputSize: 640, scoreThreshold: 0.6 });
        backend = detRes.backend;
        if (faces.length > 0) {
          hasFace = true;
          const mainFace = faces[0];
          const faceSharp = computeSharpness(rgba, width, height, {
            x: mainFace.x, y: mainFace.y, w: Math.max(0.02, mainFace.w), h: Math.max(0.02, mainFace.h),
          });
          focusRoiScore = faceSharp.score;

          // Expand face box slightly for reliable eye contour capture.
          const pad = Math.max(mainFace.w, mainFace.h) * 0.25;
          const cropRoi = {
            x: clamp(mainFace.x - pad, 0, 0.95),
            y: clamp(mainFace.y - pad, 0, 0.95),
            w: clamp(mainFace.w + pad * 2, 0.05, 1),
            h: clamp(mainFace.h + pad * 2, 0.05, 1),
          };
          cropRoi.w = Math.min(cropRoi.w, 1 - cropRoi.x);
          cropRoi.h = Math.min(cropRoi.h, 1 - cropRoi.y);
          const cropRgba = resizeRgbaBilinear(rgba, width, height, 192, 192, cropRoi);
          const lmInput = rgbaToChwFloat(cropRgba, 192, 192, { scale: 1 / 255 });
          const lmRes = await aiRuntime.runInference(landmarkModel, ort => ({
            image: new ort.Tensor('float32', lmInput, [1, 3, 192, 192]),
          }), { signal, onProgress });
          const lmData = lmRes.outputs.landmarks?.data;
          if (lmData) {
            const ear = computeEyeOpenFromLandmarks(lmData, blinkThreshold);
            eyeOpenScore = ear.eyeOpenScore;
            blinkSuspected = ear.blinkSuspected;
          }
        }
      } catch (err) {
        if (err?.name === 'AbortError' || err?.code === 'AI_ABORTED') throw err;
        recordModelErr('face', err);
        // Keep classical sharpness/descriptor intact if optional face model is unavailable.
      }

      // 2. Semantic burst embedding (MobileNetV4-Small).
      try {
        const embRgba = resizeRgbaBilinear(rgba, width, height, 224, 224);
        const embInput = rgbaToChwFloat(embRgba, 224, 224, {
          mean: [0.485, 0.456, 0.406],
          std: [0.229, 0.224, 0.225],
          scale: 1 / 255,
        });
        const embRes = await aiRuntime.runInference(embedModel, ort => ({
          pixel_values: new ort.Tensor('float32', embInput, [1, 3, 224, 224]),
        }), { signal, onProgress });
        const outTensor = embRes.outputs.embedding || embRes.outputs.logits || Object.values(embRes.outputs)[0];
        if (outTensor?.data?.length) {
          // MobileNet returns class logits. A shared offset has no class
          // information but makes unrelated frames nearly parallel.
          const values = outTensor.data;
          if (embedModel === 'mobilenetv4-small-fp16-v1') {
            const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
            embedding = normalizeVector(Float32Array.from(values, v => v - mean));
          } else if (embedModel === 'dinov2-reg-base-q4f16-v1' && outTensor.dims?.length === 3) {
            // CLS comes before the register and patch tokens.
            embedding = normalizeVector(values.subarray(0, outTensor.dims[2]));
          } else {
            embedding = normalizeVector(values);
          }
          backend = embRes.backend;
        }
      } catch (err) {
        if (err?.name === 'AbortError' || err?.code === 'AI_ABORTED') throw err;
        recordModelErr('embedding', err);
      }
    }

    const record = {
      sharpness: globalSharp.score,
      focusRoiScore,
      hasFace,
      eyeOpenScore,
      blinkSuspected,
      exposureAlert: exposure.exposureAlert,
      embeddingF16: Array.from(encodeEmbeddingF16(embedding ?? computeVisualDescriptor(rgba, width, height))),
      analyzedAt: Date.now(),
      backend,
      analyzerVersion,
    };
    if (resultCache && cacheKey && (!useModels || embedding)) {
      const storeStart = performance.now();
      try {
        await resultCache.set(cacheKey, record);
      } catch (err) {
        if (!isRecoverableStorageError(err)) throw err;
        aiRuntime?.recordStorageError?.({
          phase: 'culling-cache-write',
          dbName: CACHE_DB_NAME,
          storeName: CACHE_STORE_NAME,
          modelId: useModels ? embedModel : null,
          requestedBytes: record.embeddingF16.length * 2,
          error: err,
          inferenceCompleted: true,
          elapsedMs: performance.now() - storeStart,
        });
      }
    }
    return { ...record, ...(modelError ? { modelError } : {}), photoId, captureTimeMs, fromCache: false };
  }

  return Object.freeze({
    ANALYZER_VERSION,
    CACHE_PREFIX,
    CACHE_DB_NAME,
    LEFT_EYE_EAR_IDX,
    RIGHT_EYE_EAR_IDX,
    float32ToFloat16,
    float16ToFloat32,
    encodeEmbeddingF16,
    decodeEmbeddingF16,
    normalizeVector,
    cosineSimilarity,
    computeSharpness,
    computeExposureMetrics,
    computeVisualDescriptor,
    computeEyeOpenFromLandmarks,
    decodeYuNetDetections,
    resizeRgbaBilinear,
    rgbaToChwFloat,
    scorePhotoMetrics,
    clusterBursts,
    buildMarkingProposal,
    makeCacheKey,
    createMemoryResultCache,
    createIndexedDbResultCache,
    analyzeFrame,
  });
});
