(function (root, factory) {
  const api = factory();
  root.JspeAIUpscale = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis, function () {
  'use strict';

  const MAX_OUTPUT_EDGE = 16_384;
  const MAX_OUTPUT_PIXELS = 16_384 * 10_000;
  const MAX_MEMORY_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB output buffer guard

  const finite = value => Number.isFinite(value) ? value : 0;
  function checkAbort(signal) {
    if (signal?.aborted) throw Object.assign(new Error('Upscale aborted'), { name: 'AbortError' });
  }

  async function yieldToUi(signal) {
    checkAbort(signal);
    if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
    else await new Promise(resolve => setTimeout(resolve, 0));
    checkAbort(signal);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  /**
   * Preflight guard ensuring output dimensions and memory fit safety bounds before running.
   * Suggests a safe fallback scale (e.g., 2x or crop) when 4x exceeds limits.
   */
  function checkUpscaleLimits(width, height, scale) {
    const s = Number(scale);
    if (![2, 4].includes(s) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
      return { ok: false, reason: 'invalid-params', suggestion: 'use-2x' };
    }
    const outWidth = width * s;
    const outHeight = height * s;
    const outPixels = outWidth * outHeight;
    // Float32 RGBA accumulator plus the editor's packed RGBA8 output.
    const estimatedBytes = outPixels * (16 + 4);
    if (outWidth > MAX_OUTPUT_EDGE || outHeight > MAX_OUTPUT_EDGE || outPixels > MAX_OUTPUT_PIXELS || estimatedBytes > MAX_MEMORY_BYTES) {
      const can2x = s === 4 && (width * 2 <= MAX_OUTPUT_EDGE && height * 2 <= MAX_OUTPUT_EDGE && width * height * 4 * 20 <= MAX_MEMORY_BYTES);
      return {
        ok: false,
        outWidth,
        outHeight,
        estimatedBytes,
        reason: outWidth > MAX_OUTPUT_EDGE || outHeight > MAX_OUTPUT_EDGE ? 'edge-limit' : 'memory-limit',
        suggestion: can2x ? 'use-2x' : 'crop-first',
      };
    }
    return { ok: true, outWidth, outHeight, estimatedBytes };
  }

  /**
   * Generates overlapping square tiles covering (width x height) with core + halo margin.
   */
  function planTiles(width, height, { tileSize = 256, overlap = 24, fixed = false } = {}) {
    const step = Math.max(16, tileSize - overlap * 2);
    const tiles = [];
    // Keep fixed-shape inputs on real pixels, including the last tile.
    // Distribute excess overlap uniformly instead of replicating an edge.
    const spans = size => {
      const count = fixed ? 1 + Math.ceil(Math.max(0, size - tileSize) / step) : Math.ceil(size / step);
      const starts = Array.from({length:count}, (_, i) => fixed
        ? Math.round(i * Math.max(0, size - tileSize) / Math.max(1, count - 1))
        : Math.max(0, i * step - overlap));
      const ends = starts.map((x,i) => Math.min(size, fixed ? x + tileSize : (i + 1) * step + overlap));
      const cuts = starts.map((x,i) => fixed && i ? Math.floor((ends[i-1] + x) / 2) : i * step);
      cuts.push(size);
      return starts.map((x,i)=>[x, ends[i], cuts[i], cuts[i+1]]);
    };
    const columns = spans(width);
    for (const [y0,y1,cy,bottom] of spans(height)) {
      const coreH = bottom - cy;
      for (const [x0,x1,cx,right] of columns) {
        const coreW = right - cx;
        tiles.push({
          x0, y0, w: x1 - x0, h: y1 - y0,
          coreX: cx, coreY: cy, coreW, coreH,
          padLeft: cx - x0,
          padTop: cy - y0,
          padRight: x1 - (cx + coreW),
          padBottom: y1 - (cy + coreH),
        });
      }
    }
    return tiles;
  }

  /**
   * Computes smooth cosine feather weight (0..1) inside overlap margins to eliminate tile seams.
   */
  function featherWeight(x, y, tileW, tileH, padLeft, padTop, padRight, padBottom, scale = 1) {
    const ramp = (dist, pad) => {
      if (pad <= 0) return 1;
      const t = clamp((dist + 0.5) / pad, 0, 1);
      return 0.5 - 0.5 * Math.cos(Math.PI * t);
    };
    const pl = padLeft * scale;
    const pt = padTop * scale;
    const pr = padRight * scale;
    const pb = padBottom * scale;
    const wl = pl > 0 && x < pl ? ramp(x, pl) : 1;
    const wr = pr > 0 && x >= tileW - pr ? ramp(tileW - 1 - x, pr) : 1;
    const wt = pt > 0 && y < pt ? ramp(y, pt) : 1;
    const wb = pb > 0 && y >= tileH - pb ? ramp(tileH - 1 - y, pb) : 1;
    return wl * wr * wt * wb;
  }

  /**
   * Catmull-Rom bicubic sampler for natural-texture blending and HDR highlight residual preservation.
   */
  function cubicWeight(x) {
    const a = -0.5;
    const ax = Math.abs(x);
    if (ax <= 1) return (a + 2) * ax * ax * ax - (a + 3) * ax * ax + 1;
    if (ax < 2) return a * ax * ax * ax - 5 * a * ax * ax + 8 * a * ax - 4 * a;
    return 0;
  }

  function resizeLinearBicubic(srcRgba, sw, sh, dw, dh, target = null, blend = 0, start = 0, end = dh) {
    const out = target ?? new Float32Array(dw * dh * 4);
    for (let y = start; y < end; y++) {
      const sy = ((y + 0.5) / dh) * sh - 0.5;
      const iy = Math.floor(sy);
      const wy = [0, 1, 2, 3].map(k => cubicWeight(sy - (iy + k - 1)));
      for (let x = 0; x < dw; x++) {
        const sx = ((x + 0.5) / dw) * sw - 0.5;
        const ix = Math.floor(sx);
        const wx = [0, 1, 2, 3].map(k => cubicWeight(sx - (ix + k - 1)));
        const dp = (y * dw + x) * 4;
        // Suppress neural checkerboard texture in flat fields. Retain
        // full detail gain once local contrast reaches 1% linear light.
        let gain = blend;
        if (target && blend > 0 && blend < 1) {
          const p = (clamp(iy, 0, sh - 1) * sw + clamp(ix, 0, sw - 1)) * 4;
          const right = ix >= sw - 1 ? p - (sw > 1 ? 4 : 0) : p + (sw > 1 ? 4 : 0);
          const down = iy >= sh - 1 ? p - (sh > 1 ? sw * 4 : 0) : p + (sh > 1 ? sw * 4 : 0);
          let contrast = 0;
          for (let c = 0; c < 3; c++) contrast = Math.max(contrast,
            Math.abs(srcRgba[p+c] - srcRgba[right+c]), Math.abs(srcRgba[p+c] - srcRgba[down+c]));
          gain *= Math.min(1, finite(contrast) * 100);
        }
        for (let c = 0; c < 4; c++) {
          const neural = out[dp + c];
          if (target && gain === 1 && c !== 3 && Number.isFinite(neural)) continue;
          let sum = 0;
          let wsum = 0;
          for (let ky = 0; ky < 4; ky++) {
            const ry = clamp(iy + ky - 1, 0, sh - 1);
            for (let kx = 0; kx < 4; kx++) {
              const rx = clamp(ix + kx - 1, 0, sw - 1);
              const w = wx[kx] * wy[ky];
              sum += finite(srcRgba[(ry * sw + rx) * 4 + c]) * w;
              wsum += w;
            }
          }
          const v = wsum > 1e-6 ? sum / wsum : 0;
          const base = finite(Math.fround(c === 3 ? clamp(v, 0, 1) : Math.max(0, v)));
          out[dp + c] = target && c !== 3 && gain > 0 && Number.isFinite(neural)
            ? base * (1 - gain) + neural * gain : base;
        }
      }
    }
    return out;
  }

  // RealPLKSR's 4x pixel shuffle can amplify transitions between source
  // cells. Estimate this periodic bias over the entire frame, independently
  // of tile placement. Mix each affected pair symmetrically to conserve RGB.
  async function balanceShufflePhase(data, width, height, hdrScale, signal) {
    // Estimate the periodic error in the network's encoding, so bright
    // edges do not dominate the phase estimate for a low-key scene.
    const luminance = p => encodeLogHdr(.2126 * data[p] + .7152 * data[p + 1] + .0722 * data[p + 2], hdrScale);
    const axis = async (length, lines, stride, pitch) => {
      const batch = Math.max(1, Math.floor(262144 / length));
      const sums = new Float64Array(4);
      for (let line = 0; line < lines; line++) {
        if (line && line % batch === 0) await yieldToUi(signal);
        const start = line * pitch;
        let last = luminance(start);
        for (let x = 1; x < length; x++) {
          const value = luminance(start + x * stride);
          sums[x % 4] += Math.abs(value - last);
          last = value;
        }
      }
      const count = length / 4;
      const between = sums[0] / (count - 1);
      const within = (sums[1] + sums[2] + sums[3]) / (3 * count);
      if (!(between > within && between > 0)) return 0;
      const weight = Math.min(.0625, .5 * (1 - within / between));
      for (let line = 0; line < lines; line++) {
        if (line && line % batch === 0) await yieldToUi(signal);
        for (let x = 4; x < length; x += 4) {
          const p = line * pitch + x * stride;
          for (let i = p; i < p + 3; i++) {
            const delta = weight * (data[i] - data[i - stride]);
            if (!Number.isFinite(delta)) continue;
            data[i] -= delta;
            data[i - stride] += delta;
          }
        }
      }
      return weight;
    };
    return { x: await axis(width, height, 4, width * 4), y: await axis(height, width, width * 4, 4) };
  }

  function encodeLogHdr(linearVal, hdrScale) {
    linearVal = finite(linearVal);
    if (hdrScale === 1) return linearVal <= .0031308 ? Math.max(0, linearVal) * 12.92 : 1.055 * linearVal ** (1 / 2.4) - .055;
    const norm = Math.log1p(Math.max(1, hdrScale));
    return clamp(Math.log1p(Math.max(0, linearVal)) / norm, 0, 1);
  }

  function decodeLogHdr(encodedVal, hdrScale) {
    if (!Number.isFinite(encodedVal)) return NaN; // Use source channel during blending.
    if (hdrScale === 1) {
      const v = clamp(encodedVal, 0, 1);
      return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
    }
    const norm = Math.log1p(Math.max(1, hdrScale));
    return Math.expm1(clamp(encodedVal, 0, 1) * norm);
  }

  /**
   * Measures vertical & horizontal tile-boundary seam discontinuity ratio against interior gradients.
   * Contract target: ratio <= 1.05 (ideally <= 1.01).
   */
  function measureTileSeamRatio(rgba, width, height, tileStepPx, overlapPx = 0, grid = null, start = 1, end = height - 1, totals = {}) {
    const luma = (x, y) => {
      const p = (y * width + x) * 4;
      return 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
    };
    const isBoundary = pos => {
      if (tileStepPx <= 0) return false;
      const mod = pos % tileStepPx;
      return pos >= tileStepPx && (mod === 0 || (overlapPx > 0 && mod === overlapPx));
    };
    let { bSum = 0, bN = 0, iSum = 0, iN = 0 } = totals;
    for (let y = Math.max(1, start); y < Math.min(height - 1, end); y++) {
      const hy = grid ? grid.y.has(y) : isBoundary(y);
      for (let x = 1; x < width - 1; x++) {
        const dx = Math.abs(luma(x, y) - luma(x - 1, y));
        const dy = Math.abs(luma(x, y) - luma(x, y - 1));
        if (grid ? grid.x.has(x) : isBoundary(x)) { bSum += dx; bN++; } else { iSum += dx; iN++; }
        if (hy) { bSum += dy; bN++; } else { iSum += dy; iN++; }
      }
    }
    Object.assign(totals, { bSum, bN, iSum, iN });
    const boundaryMean = bN ? bSum / bN : 0;
    const interiorMean = iN ? Math.max(1e-5, iSum / iN) : 1e-5;
    return { boundaryMean, interiorMean, ratio: boundaryMean / interiorMean };
  }

  /**
   * Runs tiled 2x/4x upscaling on a linear `scene-dwg-v1` RGBA Float32Array frame.
   * Preserves HDR highlights (>1.0) via log-domain normalization + highlight residual addition,
   * blends smoothly across tile overlaps with cosine feathering, and honors AbortSignal & progress.
   */
  async function upscaleFrameLinear({
    rgbaLinear,
    width,
    height,
    scale = 2,
    blend = 0.85,
    tileSize = 256,
    overlap = 24,
    aiRuntime = null,
    modelId = 'realesr-general-x4v3-fp32-v1',
    tileInferFn = null, // Injectable hook for testing or direct-WGSL fast path
    signal = null,
    onProgress = null,
  }) {
    const check = checkUpscaleLimits(width, height, scale);
    if (!check.ok) {
      const err = new Error(`Upscale output exceeds limit: ${check.reason} (suggest ${check.suggestion})`);
      err.code = 'AI_UPSCALE_LIMIT';
      err.details = check;
      throw err;
    }
    checkAbort(signal);

    const outW = check.outWidth;
    const outH = check.outHeight;
    // Detect global HDR headroom so linear values > 1.0 survive without clipping.
    let hdrScale = 1.0;
    for (let i = 0; i < rgbaLinear.length; i += 4) {
      hdrScale = Math.max(hdrScale, finite(rgbaLinear[i]), finite(rgbaLinear[i + 1]), finite(rgbaLinear[i + 2]));
    }
    const WASM_FALLBACK_MODEL_ID = 'realesr-general-x4v3-fp32-v1';
    const canFallbackToWasm = () => {
      if (tileInferFn || !aiRuntime || activeModelId === WASM_FALLBACK_MODEL_ID) return false;
      try { return Boolean(aiRuntime.getManifest?.(WASM_FALLBACK_MODEL_ID)); } catch { return false; }
    };

    let activeModelId = modelId;
    let activeTileSize = tileSize;
    let activePreferredProviders = undefined;
    let fallbackReason = null;

    if (!tileInferFn && aiRuntime && activeModelId !== WASM_FALLBACK_MODEL_ID && aiRuntime.detectBackend) {
      const probe = await aiRuntime.detectBackend({ signal });
      if ((!probe.webgpu || !probe.shaderF16) && canFallbackToWasm()) {
        fallbackReason = !probe.webgpu ? 'WebGPU unavailable' : 'shader-f16 unavailable';
        activeModelId = WASM_FALLBACK_MODEL_ID;
        activeTileSize = Math.min(activeTileSize, 192);
        activePreferredProviders = ['wasm'];
        onProgress?.({ phase: 'upscale-fallback', fallbackModelId: activeModelId, backend: 'wasm', reason: fallbackReason });
      }
    }

    async function executeTiles(runModelId, runTileSize, preferredProviders) {
      const fixed = runModelId === 'realplksr-x4-fp16-v1' && !tileInferFn;
      const tiles = planTiles(width, height, { tileSize: runTileSize, overlap, fixed });
      const accum = new Float32Array(outW * outH * 4);

      for (let tIdx = 0; tIdx < tiles.length; tIdx++) {
        checkAbort(signal);
        const tile = tiles[tIdx];
        const plane = tile.w * tile.h;
        const tileInput = new Float32Array(3 * plane);
        for (let y = 0; y < tile.h; y++) {
          for (let x = 0; x < tile.w; x++) {
            const sp = ((tile.y0 + y) * width + (tile.x0 + x)) * 4;
            const i = y * tile.w + x;
            tileInput[i] = encodeLogHdr(rgbaLinear[sp], hdrScale);
            tileInput[plane + i] = encodeLogHdr(rgbaLinear[sp + 1], hdrScale);
            tileInput[plane * 2 + i] = encodeLogHdr(rgbaLinear[sp + 2], hdrScale);
          }
        }

        let rawSr;
        let rawW;
        let rawH;
        if (tileInferFn) {
          const res = await tileInferFn(tileInput, tile.w, tile.h, { signal, scale });
          rawSr = res.data;
          rawW = res.width;
          rawH = res.height;
        } else if (aiRuntime) {
          const iw = fixed ? 256 : tile.w, ih = fixed ? 256 : tile.h;
          let input = tileInput;
          if (iw !== tile.w || ih !== tile.h) {
            input = new Float32Array(3 * iw * ih);
            for (let c = 0; c < 3; c++) for (let y = 0; y < ih; y++) {
              const start = c * plane + Math.min(y, tile.h - 1) * tile.w;
              const offset = (c * ih + y) * iw;
              input.set(tileInput.subarray(start, start + tile.w), offset);
              input.fill(tileInput[start + tile.w - 1], offset + tile.w, offset + iw);
            }
          }
          const res = await aiRuntime.runInference(runModelId, ort => ({
            input: new ort.Tensor('float32', input, [1, 3, ih, iw]),
          }), { signal, onProgress, ...(preferredProviders ? { preferredProviders } : {}) });
          const outTensor = res.outputs.output || Object.values(res.outputs)[0];
          rawSr = outTensor.data;
          // SPAN produces native 2x tiles, RealESR and RealPLKSR produce 4x.
          const nativeScale = Math.sqrt(rawSr.length / (3 * iw * ih));
          if (![2, 4].includes(nativeScale)) throw new Error('Invalid upscale output dimensions');
          rawW = tile.w * nativeScale;
          rawH = tile.h * nativeScale;
          if (input !== tileInput) {
            const cropped = new Float32Array(3 * rawW * rawH);
            for (let c = 0; c < 3; c++) for (let y = 0; y < rawH; y++) {
              const start = (c * ih * nativeScale + y) * iw * nativeScale;
              cropped.set(rawSr.subarray(start, start + rawW), (c * rawH + y) * rawW);
            }
            rawSr = cropped;
          }
        } else {
          throw new Error('AI upscale requires aiRuntime or tileInferFn');
        }

        checkAbort(signal);
        // Accumulate linear RGB directly. The fourth channel holds only feather weights.
        const dstW = tile.w * scale;
        const dstH = tile.h * scale;
        const rawPlane = rawW * rawH;
        // For native 4x -> 2x integrate the full footprint in linear light.
        // Picking only the lower-right sample shifts edges by 1/4 output pixel.
        const half = rawW === dstW * 2 && rawH === dstH * 2;
        const sample = half
          ? i => (decodeLogHdr(rawSr[i], hdrScale) + decodeLogHdr(rawSr[i - 1], hdrScale)
            + decodeLogHdr(rawSr[i - rawW], hdrScale) + decodeLogHdr(rawSr[i - rawW - 1], hdrScale)) / 4
          : i => decodeLogHdr(rawSr[i], hdrScale);
        const ox0 = tile.x0 * scale;
        const oy0 = tile.y0 * scale;
        for (let y = 0; y < dstH; y++) {
          const ry = half ? 2 * y + 1 : Math.min(rawH - 1, Math.floor(((y + 0.5) / dstH) * rawH));
          for (let x = 0; x < dstW; x++) {
            const rx = half ? 2 * x + 1 : Math.min(rawW - 1, Math.floor(((x + 0.5) / dstW) * rawW));
            const ri = ry * rawW + rx;
            const w = featherWeight(x, y, dstW, dstH, tile.padLeft, tile.padTop, tile.padRight, tile.padBottom, fixed ? 2 * scale : scale);
            if (w <= 0) continue;
            const op = (oy0 + y) * outW + (ox0 + x);
            accum[op * 4] += sample(ri) * w;
            accum[op * 4 + 1] += sample(rawPlane + ri) * w;
            accum[op * 4 + 2] += sample(rawPlane * 2 + ri) * w;
            accum[op * 4 + 3] += w;
          }
        }

        onProgress?.({
          phase: 'upscale-tiles',
          completedTiles: tIdx + 1,
          totalTiles: tiles.length,
          value: (tIdx + 1) / tiles.length,
        });
      }
      return { accum, tiles, fixed, usedTileSize: runTileSize };
    }

    let runResult;
    try {
      runResult = await executeTiles(activeModelId, activeTileSize, activePreferredProviders);
    } catch (err) {
      if (err?.name === 'AbortError' || err?.code === 'AI_ABORTED' || signal?.aborted || !canFallbackToWasm()) {
        throw err;
      }
      fallbackReason = err?.message || String(err);
      activeModelId = WASM_FALLBACK_MODEL_ID;
      activeTileSize = Math.min(activeTileSize, 192);
      activePreferredProviders = ['wasm'];
      onProgress?.({ phase: 'upscale-fallback', fallbackModelId: activeModelId, backend: 'wasm', reason: fallbackReason });
      runResult = await executeTiles(activeModelId, activeTileSize, activePreferredProviders);
    }

    const { accum, tiles, fixed, usedTileSize } = runResult;
    const alphaBlend = clamp(finite(blend), 0, 1);

    checkAbort(signal);
    // Alpha already holds the feather weight. Reuse the accumulator throughout
    // normalization and bicubic blending (one RGBA plane is 1.536 GB at 96 MP).
    const finalRgba = accum;
    for (let i = 0; i < accum.length; i += 4) {
      if (i && i % (4 * 262144) === 0) await yieldToUi(signal);
      const inv = accum[i + 3] > 1e-6 ? 1 / accum[i + 3] : 0;
      accum[i] *= inv;
      accum[i + 1] *= inv;
      accum[i + 2] *= inv;
    }
    const phaseWeights = fixed && scale === 4 && outW >= 256 && outH >= 256
      ? await balanceShufflePhase(finalRgba, outW, outH, hdrScale, signal) : null;

    const stepPx = Math.max(16, usedTileSize - overlap * 2) * scale;
    const grid = { x: new Set(tiles.map(t => t.coreX * scale)), y: new Set(tiles.map(t => t.coreY * scale)) };
    const batchRows = Math.max(1, Math.floor(65536 / outW));
    const totals = {};
    let seam;
    for (let y = 0; y < outH; y += batchRows) {
      if (y) await yieldToUi(signal);
      const end = Math.min(y + batchRows, outH);
      // Alpha always comes from the source. At full strength, resample RGB
      // only where the network produced a non-finite channel.
      resizeLinearBicubic(rgbaLinear, width, height, outW, outH, finalRgba, alphaBlend, y, end);
      seam = measureTileSeamRatio(finalRgba, outW, outH, stepPx, 0, grid, y, end, totals);
    }
    checkAbort(signal);
    return {
      width: outW,
      height: outH,
      scale,
      hdrScale,
      tileCount: tiles.length,
      usedModelId: activeModelId,
      fallbackReason,
      phaseWeights,
      grid,
      rgbaLinear: finalRgba,
      seam,
    };
  }

  /**
   * Returns verified Two-Track upscaling profile meeting 24MP RAW (<=10,000ms for 2x) and <1 GiB delta-VRAM budgets:
   * - Lite: realesr-general-x4v3 (2.3 MiB FP16 WebGPU / 4.6 MiB FP32 WASM).
   * - High 2x: 2xNomosUni_span_multijpg_ldl FP16 (0.80 MiB, 57.8ms/512-tile = 6.76s @ 24MP, delta-VRAM 749 MiB).
   * - High 4x: darktable RealPLKSR 4x FP16 (14.3 MiB MIT, 175ms/256-tile).
   */
  function getUpscaleTierProfile(tier = 'lite', scale = 2, backend = 'webgpu', { shaderF16 = true } = {}) {
    const s = Number(scale) === 4 ? 4 : 2;
    if (backend === 'wasm' || shaderF16 === false) {
      return {
        tier: 'lite',
        modelId: 'realesr-general-x4v3-fp32-v1',
        tileSize: 192,
        overlap: 24,
        defaultBlend: 0.85,
        nativeScale: 4,
      };
    }
    if (tier === 'high') {
      return {
        tier: 'high',
        modelId: s === 4 ? 'realplksr-x4-fp16-v1' : 'span-nomos-ldl-x2-fp16-v1',
        tileSize: s === 4 ? 256 : 512,
        overlap: 24,
        defaultBlend: s === 4 ? 0.95 : 0.92,
        nativeScale: s,
      };
    }
    return {
      tier: 'lite',
      modelId: 'realesr-general-x4v3-fp16-v1',
      tileSize: 256,
      overlap: 24,
      defaultBlend: 0.85,
      nativeScale: 4,
    };
  }

  return Object.freeze({
    MAX_OUTPUT_EDGE,
    MAX_OUTPUT_PIXELS,
    MAX_MEMORY_BYTES,
    checkUpscaleLimits,
    getUpscaleTierProfile,
    planTiles,
    featherWeight,
    resizeLinearBicubic,
    measureTileSeamRatio,
    upscaleFrameLinear,
  });
});
