// FP32 CPU fallback & Rust WASM SIMD128 accelerated port of scene-raw-shaders.js.
// Preserves all shader invariants: active-area CFA phase & G1/G2 calibration,
// black/white normalization without clipping negative or >1.0 HDR values,
// reflect boundary mirror(), adaptive directional green + color interpolation,
// 7x7 highlight-hazard clamp with exact measured CFA retention, pointwise C1
// highlight recovery using untruncated q, 3x3 cameraToDWG, flip 0..7 + transpose,
// binary16 RNE + SCENE_HALF_RANGE_OVERFLOW f32 promotion, and normalized AINR input.

import './color-engine.js';
import './scene-tone.js';
import './scene-balance.js';
import './scene-curves.js';
import './scene-oklab.js';
import './scene-wheels.js';
import './scene-film.js';
import './scene-effects.js';
import './scene-optics.js';
import './scene-lut.js';
import './scene-color.js';
import './ainr-execution.js';
import './raw-delta-work.js';
import './scene-source-wb.js';
import './scene-raw-profile.js';
import './scene-normalized-bayer.js';
import './raw-frame.js';
import './scene-region.js';

const f = Math.fround;
const _f32 = new Float32Array(1);
const _u32 = new Uint32Array(_f32.buffer);

// Exact FP32 constants shared between pure-JS fallback and Rust WASM SIMD128 kernel
// (matching WGSL scene-raw-shaders.js binary32 literals).
const K_005 = f(0.05);
const K_04 = f(0.4);
const K_020 = f(0.20);
const K_070 = f(0.70);
const K_096 = f(0.96);
const K_003 = f(0.003);
const K_012 = f(0.012);
const K_016 = f(0.16);
const K_022 = f(0.22);
const K_009 = f(0.09);
const K_025 = f(0.25);
const K_012_G = f(0.12);
const K_0009 = f(0.009);
const K_0035 = f(0.035);
const K_065 = f(0.65);
const K_090 = f(0.90);
const K_01 = f(0.1);
const K_055 = f(0.55);
const K_003_E = f(0.03);
const K_017 = f(0.17);
const K_068 = f(0.68);
const K_0995 = f(0.995);
const K_M0025 = f(-0.025);
const K_0005 = f(0.005);
const K_013 = f(0.13);
const K_0135 = f(0.135);
const K_312 = f(3.12);
const K_0312 = f(0.312);
const K_085 = f(0.85);
const K_0999 = f(0.999);
const K_023 = f(0.23);
const K_099 = f(0.99);
const K_007 = f(0.07);
const K_094 = f(0.94);
const K_047 = f(0.47);
const K_0001 = f(0.001);
const K_045 = f(0.45);
const K_M0015 = f(-0.015);
const K_0295 = f(0.295);
const K_074 = f(0.74);
const K_12 = f(1.2);

export function f32ToHalfRne(v) {
  _f32[0] = v;
  const bits = _u32[0];
  const sign = (bits >>> 16) & 0x8000;
  const a = bits & 0x7fffffff;
  if (a < 0x33000000) return sign;
  if (a > 0x477fe000) return sign | 0x7c00;
  if (a >= 0x38800000) {
    return sign | ((a - 0x38000000 + 0xfff + ((a >>> 13) & 1)) >>> 13);
  }
  const shift = 126 - (a >>> 23);
  const m = (a & 0x7fffff) | 0x800000;
  const bias = (1 << (shift - 1)) - 1 + ((m >>> shift) & 1);
  return sign | ((m + bias) >>> shift);
}

function decodeOrderedF32(key) {
  _u32[0] = key < 0x80000000 ? (~key >>> 0) : ((key ^ 0x80000000) >>> 0);
  return _f32[0];
}

function bitsToF32(bits) {
  _u32[0] = bits >>> 0;
  return _f32[0];
}

// Dynamic bounded stripe rows so CPU scratch memory stays <= 8 MiB even on >6144px sensors.
export function computeCpuStripeRows(width, halo = 6) {
  return Math.max(8, Math.min(64, Math.floor((8 * 1024 * 1024 / Math.max(1, width) - 8 * halo) / 20)));
}

// Minimal valid W3C Fixed-Width SIMD128 module (`v128.const 0; end`) for feature probing.
const SIMD128_PROBE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b,
  0x03, 0x02, 0x01, 0x00,
  0x0a, 0x16, 0x01, 0x14, 0x00,
  0xfd, 0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  0x0b,
]);

export function supportsWasmSimd128() {
  try {
    return (
      typeof WebAssembly === 'object' &&
      typeof WebAssembly.validate === 'function' &&
      typeof WebAssembly.compile === 'function' &&
      typeof WebAssembly.Instance === 'function' &&
      WebAssembly.validate(SIMD128_PROBE)
    );
  } catch {
    return false;
  }
}

const align16 = n => Math.ceil(n / 16) * 16;

export function planWasmScratch({
  width,
  height,
  coreWidth = width,
  inputType = 'u16',
  outputType = 'f32',
  byteBudget = 12 * 1024 * 1024,
  scratchBase = 65536,
} = {}) {
  if (
    !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || !Number.isSafeInteger(coreWidth) ||
    width < 4 || height < 4 || width > 65536 || height > 65536 || coreWidth < 1 || coreWidth > width ||
    (inputType !== 'u16' && inputType !== 'f32') ||
    (outputType !== 'f16' && outputType !== 'f32') ||
    !Number.isFinite(byteBudget) || byteBudget <= 0 || byteBudget > 0x7fffffff ||
    !Number.isSafeInteger(scratchBase) || scratchBase < 65536 || (scratchBase % 16) !== 0 || scratchBase > 0x7fffffff
  ) {
    return null;
  }
  const inputBpe = inputType === 'f32' ? 4 : 2;
  const outputBpe = outputType === 'f16' ? 2 : 4;
  const rowStride = Math.ceil((width + 12) / 4) * 4; // >= width + 12, 16-byte aligned
  const paramsBytes = 256;
  const statsBytes = 64;
  const ringStateBytes = 64;
  const ringBytes = align16(7 * 4 * rowStride * 4);
  const fixedBytes = paramsBytes + statsBytes + ringStateBytes + ringBytes;
  if (!Number.isFinite(fixedBytes) || fixedBytes <= 0 || fixedBytes >= byteBudget) return null;

  let chosenStripe = 0;
  let chosenSlice = 0;
  let chosenLayout = null;
  const maxCandidate = Math.min(64, height);
  for (let stripeRows = maxCandidate; stripeRows >= 1; stripeRows = stripeRows > 8 ? (stripeRows >> 1) : (stripeRows - 1)) {
    const sliceRows = Math.min(stripeRows, 8);
    const maxSensorRows = Math.min(height, stripeRows + 6);
    const maxGreenRows = Math.min(height, stripeRows + 2);
    const rawInBytes = align16(maxSensorRows * width * inputBpe);
    const sensorBytes = align16(maxSensorRows * rowStride * 4);
    const greenBytes = align16(maxGreenRows * rowStride * 4);
    const outBytes = align16(sliceRows * coreWidth * 3 * outputBpe);
    const totalBytes = fixedBytes + rawInBytes + sensorBytes + greenBytes + outBytes;
    if (Number.isFinite(totalBytes) && totalBytes > 0 && totalBytes <= byteBudget && scratchBase + totalBytes <= 0xffff0000) {
      chosenStripe = stripeRows;
      chosenSlice = sliceRows;
      const paramsPtr = scratchBase;
      const statsPtr = paramsPtr + paramsBytes;
      const ringStatePtr = statsPtr + statsBytes;
      const ringPtr = ringStatePtr + ringStateBytes;
      const rawInPtr = ringPtr + ringBytes;
      const sensorPtr = rawInPtr + rawInBytes;
      const greenPtr = sensorPtr + sensorBytes;
      const outPtr = greenPtr + greenBytes;
      chosenLayout = {
        width,
        height,
        coreWidth,
        inputBpe,
        outputBpe,
        rowStride,
        stripeRows: chosenStripe,
        sliceRows: chosenSlice,
        paramsPtr,
        statsPtr,
        ringStatePtr,
        ringPtr,
        rawInPtr,
        sensorPtr,
        greenPtr,
        outPtr,
        totalBytes,
        requiredMemoryBytes: scratchBase + totalBytes,
      };
      break;
    }
  }
  return chosenLayout;
}

const WASM_ABI_MIN_VERSION = 1;
const WASM_ABI_MAX_VERSION = 2;
const WASM_MIN_REGION_PIXELS = 4096;
const ERR_NONFINITE_SCENE = -1;
const ERR_HALF_RANGE_OVERFLOW = -2;
const ERR_INVALID_ARGS = -3;
const FLAG_NORMALIZED = 1;
const FLAG_DST_HALF = 2;
const FLAG_COUNT_EXTREMA = 4;
const FLAG_FLIP_X = 8;
const FLAG_FLIP_Y = 16;
const FLAG_SWAP = 32;
const FLAG_FIT_REDUCE = 64;
const FLAG_LINEAR_RGB = 128;

const WASM_POOL_MAX_INSTANCES = 2;
const WASM_MAX_ACTIVE_LEASES = 2;
const WASM_POOL_MAX_IDLE_BYTES = 24 * 1024 * 1024;
const _f64 = new Float64Array(1);
const _f64U32 = new Uint32Array(_f64.buffer);

let cachedWasmModulePromise = null;
let cachedWasmMeta = null;
let lastWasmLoadError = null;
let wasmInstancePool = [];
let activeWasmLeases = 0;
const wasmLeaseWaiters = [];

export function planLinearRgbWasmScratch({
  width,
  height,
  outputType = 'f16',
  byteBudget = 8 * 1024 * 1024,
  scratchBase = 65536,
} = {}) {
  if (
    !Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
    width < 1 || height < 1 || width > 65536 || height > 65536 ||
    (outputType !== 'f16' && outputType !== 'f32') ||
    !Number.isFinite(byteBudget) || byteBudget <= 0 || byteBudget > 0x7fffffff ||
    !Number.isSafeInteger(scratchBase) || scratchBase < 65536 || (scratchBase % 16) !== 0 || scratchBase > 0x7fffffff
  ) {
    return null;
  }
  const outBpe = outputType === 'f16' ? 2 : 4;
  const paramsBytes = 256;
  const statsBytes = 64;
  const fixedBytes = paramsBytes + statsBytes;
  if (byteBudget <= fixedBytes) return null;
  const rowInBytes = width * 3 * 2;
  const rowOutBytes = width * 3 * outBpe;
  const affordable = Math.floor((byteBudget - fixedBytes) / (rowInBytes + rowOutBytes));
  if (affordable < 1) return null;

  let maxSlice = Math.min(64, height, affordable);
  while (maxSlice >= 1) {
    const rawInBytes = align16(maxSlice * rowInBytes);
    const outBytes = align16(maxSlice * rowOutBytes);
    const totalBytes = fixedBytes + rawInBytes + outBytes;
    const requiredMemoryBytes = scratchBase + totalBytes;
    if (totalBytes <= byteBudget && requiredMemoryBytes <= 0xffff0000) {
      const paramsPtr = scratchBase;
      const statsPtr = paramsPtr + paramsBytes;
      const rawInPtr = statsPtr + statsBytes;
      const outPtr = rawInPtr + rawInBytes;
      return {
        width,
        height,
        outBpe,
        maxSlice,
        paramsPtr,
        statsPtr,
        rawInPtr,
        outPtr,
        totalBytes,
        requiredMemoryBytes,
      };
    }
    maxSlice--;
  }
  return null;
}

function validateBayerInputBounds(rawData, { rawPitch, baseLeft, baseTop, tileX = 0, tileY = 0, tileW, tileH, isNormalized = false }) {
  const validType = isNormalized ? (rawData instanceof Float32Array) : (rawData instanceof Uint16Array);
  if (
    !validType ||
    !Number.isSafeInteger(rawPitch) || !Number.isSafeInteger(baseLeft) || !Number.isSafeInteger(baseTop) ||
    !Number.isSafeInteger(tileX) || !Number.isSafeInteger(tileY) ||
    !Number.isSafeInteger(tileW) || !Number.isSafeInteger(tileH) ||
    baseLeft < 0 || baseTop < 0 || tileX < 0 || tileY < 0 || tileW < 1 || tileH < 1 ||
    rawPitch < baseLeft + tileX + tileW
  ) {
    throw Object.assign(Error('Bayer input buffer is truncated or has invalid geometry'), { code: 'INVALID_SOURCE' });
  }
  const required = (baseTop + tileY + tileH - 1) * rawPitch + baseLeft + tileX + tileW;
  if (!Number.isSafeInteger(required) || required > rawData.length) {
    throw Object.assign(Error('Bayer input buffer is truncated or has invalid geometry'), { code: 'INVALID_SOURCE' });
  }
}

function validateLinearRgbInputBounds(src, { rawWidth, left, top, width, height }) {
  if (
    !(src instanceof Uint16Array) ||
    !Number.isSafeInteger(rawWidth) || !Number.isSafeInteger(left) || !Number.isSafeInteger(top) ||
    !Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
    left < 0 || top < 0 || width < 1 || height < 1 ||
    rawWidth < left + width
  ) {
    throw Object.assign(Error('Linear RGB input buffer is truncated or has invalid geometry'), { code: 'INVALID_SOURCE' });
  }
  const required = ((top + height - 1) * rawWidth + left + width) * 3;
  if (!Number.isSafeInteger(required) || required > src.length) {
    throw Object.assign(Error('Linear RGB input buffer is truncated or has invalid geometry'), { code: 'INVALID_SOURCE' });
  }
}

export function resetWasmLoaderForTest() {
  cachedWasmModulePromise = null;
  cachedWasmMeta = null;
  lastWasmLoadError = null;
  wasmInstancePool = [];
  if (wasmLeaseWaiters.length === 0) activeWasmLeases = 0;
}

function acquireWasmInstance(wasmModule) {
  for (let i = wasmInstancePool.length - 1; i >= 0; i--) {
    if (wasmInstancePool[i].module === wasmModule) {
      return wasmInstancePool.splice(i, 1)[0];
    }
  }
  const instance = new WebAssembly.Instance(wasmModule);
  return { module: wasmModule, instance };
}

function releaseWasmInstance(slot, poisoned = false) {
  if (!slot || poisoned) return;
  const memBytes = slot.instance?.exports?.memory?.buffer?.byteLength ?? 0;
  if (memBytes > WASM_POOL_MAX_IDLE_BYTES || wasmInstancePool.length >= WASM_POOL_MAX_INSTANCES) return;
  wasmInstancePool.push(slot);
}

function releaseWasmPermit() {
  while (wasmLeaseWaiters.length > 0) {
    const waiter = wasmLeaseWaiters.shift();
    if (waiter.wake()) return;
  }
  activeWasmLeases = Math.max(0, activeWasmLeases - 1);
}

async function acquireWasmLease(wasmModule, checkCancel = () => {}) {
  checkCancel();
  if (activeWasmLeases >= WASM_MAX_ACTIVE_LEASES) {
    await new Promise((resolve, reject) => {
      let done = false;
      const waiter = {
        wake() {
          if (done) return false;
          done = true;
          clearInterval(poll);
          resolve();
          return true;
        },
      };
      const poll = setInterval(() => {
        if (done) return;
        try {
          checkCancel();
        } catch (err) {
          done = true;
          clearInterval(poll);
          const idx = wasmLeaseWaiters.indexOf(waiter);
          if (idx >= 0) wasmLeaseWaiters.splice(idx, 1);
          reject(err);
        }
      }, 20);
      wasmLeaseWaiters.push(waiter);
    });
    try {
      checkCancel();
    } catch (err) {
      releaseWasmPermit();
      throw err;
    }
  } else {
    activeWasmLeases++;
  }
  try {
    return acquireWasmInstance(wasmModule);
  } catch (err) {
    releaseWasmPermit();
    throw err;
  }
}

function releaseWasmLease(slot, poisoned = false) {
  try {
    if (slot) releaseWasmInstance(slot, poisoned);
  } finally {
    releaseWasmPermit();
  }
}

export function getWasmLoaderStatus() {
  return {
    simd128: supportsWasmSimd128(),
    cached: cachedWasmModulePromise !== null,
    abiVersion: cachedWasmMeta?.abiVersion ?? null,
    supportsFusedFit: Boolean(cachedWasmMeta?.supportsFusedFit),
    supportsLinearRgb: Boolean(cachedWasmMeta?.supportsLinearRgb),
    pooledInstances: wasmInstancePool.length,
    activeLeases: activeWasmLeases,
    lastError: lastWasmLoadError,
  };
}

async function fetchWasmBytes() {
  const url = new URL('./scene-raw-cpu.wasm', import.meta.url);
  if (url.protocol === 'file:' && typeof process !== 'undefined' && process.versions?.node) {
    const { readFile } = await import('node:fs/promises');
    return new Uint8Array(await readFile(url));
  }
  const response = await fetch(url);
  if (!response.ok) throw Error(`Failed to fetch scene-raw-cpu.wasm (HTTP ${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
}

function bayerPhase(filters) {
  const phase = [0, 1, 2, 3].map(i => SceneRawProfile.cfa(filters, i & 1, i >> 1));
  phase[phase.indexOf(0) ^ 2] = 3;
  return phase.reduce((bits, c, i) => bits | (c << (i * 2)), 0);
}

function halfOverflow(min, max) {
  throw Object.assign(Error('Scene stripe exceeds binary16 range'), {
    code: 'SCENE_HALF_RANGE_OVERFLOW',
    maxAbs: Math.max(-min, max),
  });
}

function smoothstep(e0, e1, x) {
  const fe0 = f(e0), fe1 = f(e1);
  let t = f(f(x - fe0) / f(fe1 - fe0));
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return f(f(t * t) * f(3 - f(2 * t)));
}

function mix(a, b, t) {
  return f(a + f(f(b - a) * t));
}

function clamp(x, lo, hi) {
  return x < lo ? lo : (x > hi ? hi : x);
}

function pos(x) {
  let u = f(x * 1000.0);
  if (u < 0) u = 0;
  else if (u > 1) u = 1;
  return f(f(x * u) * f(2.0 - u));
}

function mirror(t, end) {
  const at = t < 0 ? -t : t;
  const diff = end - at;
  return end - (diff < 0 ? -diff : diff);
}

// Matches scene-raw-gpu.js sensorTile exactly.
function sensorTile({ width: w, height: h, flip = 0 }, x, y, right, end) {
  const swap = flip >= 4;
  const axis = (a, b, n, reverse) => {
    if (reverse) [a, b] = [n - b, n - a];
    const start = Math.max(0, Math.min(n - 16, a - 4)) & ~1;
    const stop = Math.min(n, Math.max(start + 16, b + 4));
    return { start, size: stop - start, first: a - start, last: b - start, display: reverse ? n - stop : start };
  };
  const u = axis(swap ? y : x, swap ? end : right, w, flip & 1);
  const v = axis(swap ? x : y, swap ? right : end, h, flip & 2);
  return {
    x: u.start,
    y: v.start,
    width: u.size,
    height: v.size,
    flip,
    core: { left: u.first, right: u.last, top: v.first, bottom: v.last },
    lease: { left: swap ? v.display : u.display, top: swap ? u.display : v.display, width: swap ? v.size : u.size, end },
  };
}

function precomputeConstants(profile) {
  const phase = bayerPhase(profile.filters);
  const black0 = f(profile.black[0]), black1 = f(profile.black[1]), black2 = f(profile.black[2]), black3 = f(profile.black[3]);
  const span0 = f(f(profile.white[0]) - black0);
  const span1 = f(f(profile.white[1]) - black1);
  const span2 = f(f(profile.white[2]) - black2);
  const span3 = f(f(profile.white[3]) - black3);
  const wb0 = f(profile.wb[0]), wb1 = f(profile.wb[1]), wb2 = f(profile.wb[2]), wb3 = f(profile.wb[3]);
  const g2Scale = f(wb3 / wb1);

  const c00 = f(profile.cameraToDWG[0][0]), c01 = f(profile.cameraToDWG[0][1]), c02 = f(profile.cameraToDWG[0][2]);
  const c10 = f(profile.cameraToDWG[1][0]), c11 = f(profile.cameraToDWG[1][1]), c12 = f(profile.cameraToDWG[1][2]);
  const c20 = f(profile.cameraToDWG[2][0]), c21 = f(profile.cameraToDWG[2][1]), c22 = f(profile.cameraToDWG[2][2]);

  const gapR = f(f(f(wb1 + wb2) - 1.0) - wb0);
  const gapG = f(f(f(wb2 + wb0) - 1.0) - wb1);
  const gapB = f(f(f(wb0 + wb1) - 1.0) - wb2);
  const rangeR = f(f(K_055 * smoothstep(K_M0015, K_0295, gapR)) + f(K_045 * smoothstep(K_074, K_12, gapR)));
  const rangeG = f(f(K_055 * smoothstep(K_M0015, K_0295, gapG)) + f(K_045 * smoothstep(K_074, K_12, gapG)));
  const rangeB = f(f(K_055 * smoothstep(K_M0015, K_0295, gapB)) + f(K_045 * smoothstep(K_074, K_12, gapB)));

  return {
    phase,
    black: [black0, black1, black2, black3],
    span: [span0, span1, span2, span3],
    wb: [wb0, wb1, wb2, wb3],
    g2Scale,
    cam: [c00, c01, c02, c10, c11, c12, c20, c21, c22],
    rangeR, rangeG, rangeB,
  };
}

// Reusable per-image pure-JS shader constants & scratch executor (fallback & reference).
function createCpuKernel(profile, packet, normalizedData) {
  const k = precomputeConstants(profile);
  const phase = k.phase;
  const cfa4Table = new Uint8Array(4);
  const colorTable = new Uint8Array(4);
  for (let site = 0; site < 4; site++) {
    const c = (phase >>> (site * 2)) & 3;
    cfa4Table[site] = c;
    colorTable[site] = c === 3 ? 1 : c;
  }

  const [wb0, wb1, wb2] = k.wb;
  const g2Scale = k.g2Scale;
  const blackArr = new Float32Array(k.black);
  const spanArr = new Float32Array(k.span);
  const wbArr = new Float32Array(k.wb);
  const [c00, c01, c02, c10, c11, c12, c20, c21, c22] = k.cam;
  const { rangeR, rangeB } = k;

  const rawData = normalizedData || packet.data;
  const rawPitch = normalizedData ? profile.width : packet.raw_width;
  const baseLeft = normalizedData ? 0 : packet.left_margin;
  const baseTop = normalizedData ? 0 : packet.top_margin;
  const isNormalized = Boolean(normalizedData);

  const outRgb = new Float32Array(3);
  let sensorBuf = new Float32Array(0);
  let greenBuf = new Float32Array(0);

  function ensureScratch(sensorLen, greenLen) {
    if (sensorBuf.length < sensorLen) sensorBuf = new Float32Array(sensorLen);
    if (greenBuf.length < greenLen) greenBuf = new Float32Array(greenLen);
  }

  async function developRegion({
    tileX, tileY, tileW, tileH,
    coreLeft, coreRight, coreTop, coreBottom,
    flip, dst, dstHalf, dstCoreOnly,
    range, countExtrema, checkCancel, yieldState,
  }) {
    validateBayerInputBounds(rawData, { rawPitch, baseLeft, baseTop, tileX, tileY, tileW, tileH, isNormalized });
    const endX = tileW - 1;
    const endY = tileH - 1;
    const halo = 6;
    const stripeRows = computeCpuStripeRows(tileW, halo);
    const swap = flip >= 4;
    const flipX = (flip & 1) !== 0;
    const flipY = (flip & 2) !== 0;
    const cw = dstCoreOnly ? (coreRight - coreLeft) : tileW;
    const ch = dstCoreOnly ? (coreBottom - coreTop) : tileH;

    let min = Infinity, max = -Infinity, negative = 0, aboveOne = 0;
    let pixelsSinceCheck = 0;

    const maybeYield = async () => {
      pixelsSinceCheck = 0;
      checkCancel();
      const now = performance.now();
      if (now >= yieldState.nextYieldAt) {
        await new Promise(resolve => setTimeout(resolve, 0));
        checkCancel();
        yieldState.nextYieldAt = performance.now() + 24;
      }
    };

    for (let y0 = coreTop; y0 < coreBottom; y0 += stripeRows) {
      checkCancel();
      const y1 = Math.min(coreBottom, y0 + stripeRows);
      const greenStartY = Math.max(0, y0 - 1);
      const greenEndY = Math.min(tileH, y1 + 1);
      const greenRows = greenEndY - greenStartY;
      const sensorStartY = Math.max(0, y0 - 3);
      const sensorEndY = Math.min(tileH, y1 + 3);
      const sensorRows = sensorEndY - sensorStartY;

      ensureScratch(tileW * sensorRows, tileW * greenRows);

      for (let sy = sensorStartY; sy < sensorEndY; sy++) {
        const sRowOff = (sy - sensorStartY) * tileW;
        const rawRowOff = (baseTop + tileY + sy) * rawPitch + baseLeft + tileX;
        const yParity = (sy & 1) << 1;
        if (isNormalized) {
          for (let x = 0; x < tileW; x++) {
            const c = cfa4Table[yParity | (x & 1)];
            const q = rawData[rawRowOff + x];
            sensorBuf[sRowOff + x] = c === 3 ? f(q * g2Scale) : q;
          }
        } else {
          for (let x = 0; x < tileW; x++) {
            const c = cfa4Table[yParity | (x & 1)];
            const dn = rawData[rawRowOff + x];
            const q = f(f(dn - blackArr[c]) / spanArr[c]);
            sensorBuf[sRowOff + x] = c === 3 ? f(q * g2Scale) : q;
          }
        }
        pixelsSinceCheck += tileW;
        if (pixelsSinceCheck >= 4096) await maybeYield();
      }

      const getSensor = (x, y) => {
        const mx = (x >= 0 && x <= endX) ? x : mirror(x, endX);
        const my = (y >= 0 && y <= endY) ? y : mirror(y, endY);
        return sensorBuf[(my - sensorStartY) * tileW + mx];
      };

      for (let gy = greenStartY; gy < greenEndY; gy++) {
        const gRowOff = (gy - greenStartY) * tileW;
        const sRowOff = (gy - sensorStartY) * tileW;
        const yParity = (gy & 1) << 1;
        for (let x = 0; x < tileW; x++) {
          const c = colorTable[yParity | (x & 1)];
          const q = sensorBuf[sRowOff + x];
          if (c === 1) {
            greenBuf[gRowOff + x] = q;
            continue;
          }
          const gain = wbArr[c];

          let a = getSensor(x - 1, gy);
          let b = getSensor(x + 1, gy);
          let ca = getSensor(x - 2, gy);
          let cb = getSensor(x + 2, gy);
          let mx = Math.max(Math.max(a, b), Math.max(q, Math.max(ca, cb)));
          let s05_40 = smoothstep(K_005, K_04, mx);
          let strength = mix(f(gain * f(1.0 + f(K_020 * f(1.0 - s05_40)))), 1.0, smoothstep(K_070, K_096, mx));
          let d2 = Math.abs(f(f(f(2.0 * q) - ca) - cb));
          let ab = Math.abs(f(a - b));
          let grad = f(ab + f(d2 * strength));
          let u = f(grad + f(f(K_04 * Math.abs(f(q - ca))) * strength));
          let v = f(grad + f(f(K_04 * Math.abs(f(q - cb))) * strength));
          let noise = f(K_003 + f(K_012 * (mx > 0 ? mx : 0)));
          let n2 = f(noise * noise);
          let wa = f(1.0 / f(n2 + f(u * u)));
          let wbW = f(1.0 / f(n2 + f(v * v)));
          let lo = a < b ? a : b;
          let hi = a > b ? a : b;
          let wSum = f(wa + wbW);
          let est = f(f(f(wa * f(a + f(f(0.5 * f(q - ca)) * strength))) + f(wbW * f(b + f(f(0.5 * f(q - cb)) * strength)))) / wSum);
          let slack = f(f(1.0 - s05_40) * Math.min(f(K_016 * (lo > 0 ? lo : 0)), f(f(K_022 * ab) + f(f(K_009 * d2) * strength))));
          const vx0 = f(clamp(est, f(lo - slack), f(hi + slack)) * wSum);
          const vy0 = wSum;

          a = getSensor(x, gy - 1);
          b = getSensor(x, gy + 1);
          ca = getSensor(x, gy - 2);
          cb = getSensor(x, gy + 2);
          mx = Math.max(Math.max(a, b), Math.max(q, Math.max(ca, cb)));
          s05_40 = smoothstep(K_005, K_04, mx);
          strength = mix(f(gain * f(1.0 + f(K_020 * f(1.0 - s05_40)))), 1.0, smoothstep(K_070, K_096, mx));
          d2 = Math.abs(f(f(f(2.0 * q) - ca) - cb));
          ab = Math.abs(f(a - b));
          grad = f(ab + f(d2 * strength));
          u = f(grad + f(f(K_04 * Math.abs(f(q - ca))) * strength));
          v = f(grad + f(f(K_04 * Math.abs(f(q - cb))) * strength));
          noise = f(K_003 + f(K_012 * (mx > 0 ? mx : 0)));
          n2 = f(noise * noise);
          wa = f(1.0 / f(n2 + f(u * u)));
          wbW = f(1.0 / f(n2 + f(v * v)));
          lo = a < b ? a : b;
          hi = a > b ? a : b;
          wSum = f(wa + wbW);
          est = f(f(f(wa * f(a + f(f(0.5 * f(q - ca)) * strength))) + f(wbW * f(b + f(f(0.5 * f(q - cb)) * strength)))) / wSum);
          slack = f(f(1.0 - s05_40) * Math.min(f(K_016 * (lo > 0 ? lo : 0)), f(f(K_022 * ab) + f(f(K_009 * d2) * strength))));
          const vx1 = f(clamp(est, f(lo - slack), f(hi + slack)) * wSum);
          const vy1 = wSum;

          greenBuf[gRowOff + x] = f(f(vx0 + vx1) / f(vy0 + vy1));
        }
        pixelsSinceCheck += tileW;
        if (pixelsSinceCheck >= 4096) await maybeYield();
      }

      const getGreen = (x, y) => {
        const mx = (x >= 0 && x <= endX) ? x : mirror(x, endX);
        const my = (y >= 0 && y <= endY) ? y : mirror(y, endY);
        return greenBuf[(my - greenStartY) * tileW + mx];
      };

      const interpChannel = (x, y, g, channel, c, peak) => {
        if (channel === c) return getSensor(x, y);
        const axial = c === 1;
        let ax, ay, bx, by;
        if (axial) {
          const rightIsChannel = colorTable[((y & 1) << 1) | ((x + 1) & 1)] === channel;
          ax = rightIsChannel ? 1 : 0;
          ay = rightIsChannel ? 0 : 1;
          bx = ax;
          by = ay;
        } else {
          ax = 1; ay = 1;
          bx = 1; by = -1;
        }
        const sx = getSensor(x - ax, y - ay);
        const sy = getSensor(x + ax, y + ay);
        const sz = getSensor(x - bx, y - by);
        const sw = getSensor(x + bx, y + by);
        const gx = getGreen(x - ax, y - ay);
        const gy = getGreen(x + ax, y + ay);
        const gz = getGreen(x - bx, y - by);
        const gw = getGreen(x + bx, y + by);
        const lo = Math.min(Math.min(sx, sy), Math.min(sz, sw));
        const hi = Math.max(Math.max(sx, sy), Math.max(sz, sw));
        const gain = wbArr[channel];
        const g12 = f(K_025 * Math.abs(f(gx - gy)));
        const g34 = f(K_025 * Math.abs(f(gz - gw)));
        const s12 = f(f(K_012_G * gain) * Math.abs(f(sx - sy)));
        const s34 = f(f(K_012_G * gain) * Math.abs(f(sz - sw)));
        const grX = f(f(Math.abs(f(gx - g)) + g12) + s12);
        const grY = f(f(Math.abs(f(gy - g)) + g12) + s12);
        const grZ = f(f(Math.abs(f(gz - g)) + g34) + s34);
        const grW = f(f(Math.abs(f(gw - g)) + g34) + s34);
        const eps = f(K_0009 + f(K_0035 * (g > 0 ? g : 0)));
        const e2 = f(eps * eps);
        const wx = f(1.0 / f(e2 + f(grX * grX)));
        const wy = f(1.0 / f(e2 + f(grY * grY)));
        const wz = f(1.0 / f(e2 + f(grZ * grZ)));
        const ww = f(1.0 / f(e2 + f(grW * grW)));
        const wTot = f(f(wx + wy) + f(wz + ww));
        const a0 = f(wx / wTot), a1 = f(wy / wTot), a2 = f(wz / wTot), a3 = f(ww / wTot);
        const mean = f(f(f(sx * a0) + f(sy * a1)) + f(f(sz * a2) + f(sw * a3)));
        const guide = f(f(f(gx * a0) + f(gy * a1)) + f(f(gz * a2) + f(gw * a3)));
        const delta = f(f(g - guide) / gain);
        const bound = smoothstep(K_065, K_090, peak);
        const edge = smoothstep(K_01, K_055, f(Math.abs(f(g - guide)) / f(K_003_E + (g > guide ? g : guide))));
        const raw = f(mean + delta);
        const v = mix(raw, clamp(raw, lo, hi), bound > edge ? bound : edge);
        return clamp(v, lo < 0 ? lo : 0, hi > 1 ? hi : 1);
      };

      for (let y = y0; y < y1; y++) {
        const yParity = (y & 1) << 1;
        const cy = dstCoreOnly ? (y - coreTop) : y;
        const dy = flipY ? (ch - 1 - cy) : cy;
        for (let x = coreLeft; x < coreRight; x++) {
          const c = colorTable[yParity | (x & 1)];
          let peak = getSensor(x, y);
          for (let jj = -1; jj <= 1; jj++) {
            for (let ii = -1; ii <= 1; ii++) {
              const sv = getSensor(x + ii, y + jj);
              if (sv > peak) peak = sv;
            }
          }
          const g = greenBuf[(y - greenStartY) * tileW + x];
          const r = interpChannel(x, y, g, 0, c, peak);
          const b = interpChannel(x, y, g, 2, c, peak);

          let qr = r, qg = g, qb = b;
          if (peak > K_009) {
            let low0 = 1e8, low1 = 1e8, low2 = 1e8;
            let high0 = -1e8, high1 = -1e8, high2 = -1e8;
            for (let jj = -3; jj <= 3; jj++) {
              const ay = y + jj;
              const ayPar = (ay & 1) << 1;
              for (let ii = -3; ii <= 3; ii++) {
                const ax = x + ii;
                const kCol = colorTable[ayPar | (ax & 1)];
                const val = getSensor(ax, ay);
                if (kCol === 0) {
                  if (val < low0) low0 = val;
                  if (val > high0) high0 = val;
                } else if (kCol === 1) {
                  if (val < low1) low1 = val;
                  if (val > high1) high1 = val;
                } else {
                  if (val < low2) low2 = val;
                  if (val > high2) high2 = val;
                }
              }
            }
            const rgbR = f(r * wb0), rgbB = f(b * wb2);
            const maxHigh = Math.max(high1, Math.max(high0, high2));
            const nearby = f(smoothstep(K_009, K_017, peak) * smoothstep(K_068, K_096, maxHigh));
            const risk = f(nearby * f(1.0 - smoothstep(K_090, K_0995, g)));
            const minRB = rgbR < rgbB ? rgbR : rgbB;
            const maxRB = rgbR > rgbB ? rgbR : rgbB;
            const deficit = f(minRB - g);
            const hazard = smoothstep(K_M0025, K_0005, f(deficit + f(K_013 * f(maxRB - g))));
            const ceilR = f(g - f(K_0135 * (rgbB > g ? f(rgbB - g) : 0.0)));
            const ceilB = f(g - f(K_0135 * (rgbR > g ? f(rgbR - g) : 0.0)));
            const hr = f(hazard * risk);
            const rbR = mix(rgbR, rgbR < ceilR ? rgbR : ceilR, hr);
            const rbB = mix(rgbB, rgbB < ceilB ? rgbB : ceilB, hr);
            const estG = mix(g, g > minRB ? g : minRB, hr);
            const adjR = rbR;
            const adjG = Math.min(estG, f(K_312 * rgbB));
            const adjB = Math.max(rbB, f(K_0312 * estG));
            const limR = clamp(f(adjR / wb0), low0 > 0 ? low0 : 0, high0 > 0 ? high0 : 0);
            const limG = clamp(f(adjG / wb1), low1 > 0 ? low1 : 0, high1 > 0 ? high1 : 0);
            const limB = clamp(f(adjB / wb2), low2 > 0 ? low2 : 0, high2 > 0 ? high2 : 0);
            qr = mix(r, limR, nearby);
            qg = mix(g, limG, nearby);
            qb = mix(b, limB, nearby);
            if (c === 0) qr = r;
            else if (c === 1) qg = g;
            else qb = b;
          }

          const mr = f(qr * wb0), mg = f(qg * wb1), mb = f(qb * wb2);
          const wR = smoothstep(K_085, K_0995, qr);
          const wG = smoothstep(K_085, K_0995, qg);
          const wB = smoothstep(K_085, K_0995, qb);
          const camR = f(mr - pos(f(f(qr - K_0999) * wb0)));
          const camG = f(mg - pos(f(f(qg - K_0999) * wb1)));
          const camB = f(mb - pos(f(f(qb - K_0999) * wb2)));
          const upperR = f(camG + pos(f(camB - camG)));
          const upperB = f(camR + pos(f(camG - camR)));
          const strR = smoothstep(K_023, K_099, qr);
          const strG = smoothstep(K_023, K_099, qg);
          const strB = smoothstep(K_023, K_099, qb);
          const presR = f(1.0 - f(f(1.0 - wG) * f(1.0 - wB)));
          const presB = f(1.0 - f(f(1.0 - wR) * f(1.0 - wG)));
          const supR = f(f(presR * strG) * strB);
          const supB = f(f(presB * strR) * strG);
          const uR = smoothstep(K_007, K_094, qr);
          const omR = f(1.0 - uR);
          const omR2 = f(omR * omR);
          const broadenR = f(1.0 - f(f(omR2 * omR2) * omR));
          const uB = smoothstep(K_007, K_094, qb);
          const omB = f(1.0 - uB);
          const omB2 = f(omB * omB);
          const broadenB = f(1.0 - f(f(omB2 * omB2) * omB));

          const softR = f(camR + f(f(f(supR * rangeR) * broadenR) * pos(f(upperR - camR))));
          const softG = camG;
          const softB = f(camB + f(f(f(supB * rangeB) * broadenB) * pos(f(upperB - camB))));

          let dif = f(softG - softB), jk = f(softG + softB);
          let bias = f(f(K_047 * f(dif * dif)) / f(f(jk * jk) + K_0001));
          let donor = f(f(0.5 * f(f(jk + f(wG * pos(f(softB - softG)))) + f(wB * pos(f(softG - softB))))) -
            f(bias * f(f(pos(dif) * f(1.0 - wB)) + f(pos(-dif) * f(1.0 - wG)))));
          const vr = f(softR + f(wR * pos(f(donor - softR))));

          dif = f(softB - softR); jk = f(softB + softR);
          bias = f(f(K_047 * f(dif * dif)) / f(f(jk * jk) + K_0001));
          donor = f(f(0.5 * f(f(jk + f(wB * pos(f(softR - softB)))) + f(wR * pos(f(softB - softR))))) -
            f(bias * f(f(pos(dif) * f(1.0 - wR)) + f(pos(-dif) * f(1.0 - wB)))));
          const vg = f(softG + f(wG * pos(f(donor - softG))));

          dif = f(softR - softG); jk = f(softR + softG);
          bias = f(f(K_047 * f(dif * dif)) / f(f(jk * jk) + K_0001));
          donor = f(f(0.5 * f(f(jk + f(wR * pos(f(softG - softR)))) + f(wG * pos(f(softR - softG))))) -
            f(bias * f(f(pos(dif) * f(1.0 - wG)) + f(pos(-dif) * f(1.0 - wR)))));
          const vb = f(softB + f(wB * pos(f(donor - softB))));

          const dr = f(f(f(c00 * vr) + f(c01 * vg)) + f(c02 * vb));
          const dg = f(f(f(c10 * vr) + f(c11 * vg)) + f(c12 * vb));
          const db = f(f(f(c20 * vr) + f(c21 * vg)) + f(c22 * vb));

          if (!Number.isFinite(dr) || !Number.isFinite(dg) || !Number.isFinite(db)) {
            throw Object.assign(Error('Scene contains NaN/Infinity'), { code: 'NONFINITE_SCENE' });
          }
          if (dr < min) min = dr; if (dg < min) min = dg; if (db < min) min = db;
          if (dr > max) max = dr; if (dg > max) max = dg; if (db > max) max = db;
          if (min === 0 && (Object.is(dr, -0) || Object.is(dg, -0) || Object.is(db, -0))) min = -0;
          if (max === 0 && (Object.is(dr, 0) || Object.is(dg, 0) || Object.is(db, 0))) max = 0;
          if (dstHalf && (min < -65504 || max > 65504)) halfOverflow(min, max);
          if (countExtrema) {
            negative += (dr < 0) + (dg < 0) + (db < 0);
            aboveOne += (dr > 1) + (dg > 1) + (db > 1);
          }

          const cx = dstCoreOnly ? (x - coreLeft) : x;
          const dx = flipX ? (cw - 1 - cx) : cx;
          const dstIdx = (swap ? (dx * ch + dy) : (dy * cw + dx)) * 3;
          if (dstHalf) {
            dst[dstIdx] = f32ToHalfRne(dr);
            dst[dstIdx + 1] = f32ToHalfRne(dg);
            dst[dstIdx + 2] = f32ToHalfRne(db);
          } else {
            dst[dstIdx] = dr;
            dst[dstIdx + 1] = dg;
            dst[dstIdx + 2] = db;
          }
        }
        pixelsSinceCheck += (coreRight - coreLeft);
        if (pixelsSinceCheck >= 4096) await maybeYield();
      }
    }

    range.min = Math.min(range.min, min);
    range.max = Math.max(range.max, max);
    if (countExtrema) {
      range.negative += negative;
      range.aboveOne += aboveOne;
    }
    return { stripeRows, haloRows: halo, scratchBytes: sensorBuf.byteLength + greenBuf.byteLength, outRgb, cpuKernel: 'js-f32' };
  }

  return { developRegion };
}

function createWasmKernel(wasmState, poolSlot, profile, packet, normalizedData, wasmByteBudget) {
  const k = precomputeConstants(profile);
  const rawData = normalizedData || packet.data;
  const rawPitch = normalizedData ? profile.width : packet.raw_width;
  const baseLeft = normalizedData ? 0 : packet.left_margin;
  const baseTop = normalizedData ? 0 : packet.top_margin;
  const isNormalized = Boolean(normalizedData);

  // Exclusive pooled WebAssembly.Instance lease; poisoned by default until explicit clean exit!
  let activeSlot = poolSlot;
  let poisoned = true;
  let trapped = false;
  const instance = activeSlot.instance;
  const exports = instance.exports;
  const memory = exports.memory;
  const scratchBase = exports.scratch_base();

  function markClean() {
    if (!trapped) poisoned = false;
  }

  function release(failed = false) {
    if (failed) poisoned = true;
    if (activeSlot) {
      releaseWasmLease(activeSlot, poisoned);
      activeSlot = null;
    }
  }

  function ensureMemory(requiredMemoryBytes, totalBytes) {
    const currentBytes = memory.buffer.byteLength;
    if (currentBytes < requiredMemoryBytes) {
      const needPages = Math.ceil((requiredMemoryBytes - currentBytes) / 65536);
      try {
        memory.grow(needPages);
      } catch {
        return false;
      }
    }
    return exports.scratch_capacity() >= totalBytes;
  }

  function writeStaticParams(paramsU32, paramsF32, plan, tileW, tileH, coreLeft, coreRight, flags) {
    paramsU32.fill(0);
    paramsU32[0] = tileW;
    paramsU32[1] = tileH;
    paramsU32[6] = coreLeft;
    paramsU32[7] = coreRight;
    paramsU32[8] = k.phase;
    paramsU32[9] = flags;
    paramsU32[10] = plan.rowStride;
    paramsU32[11] = plan.rowStride;
    paramsU32[12] = plan.rawInPtr;
    paramsU32[13] = plan.sensorPtr;
    paramsU32[14] = plan.greenPtr;
    paramsU32[15] = plan.ringPtr;
    paramsU32[16] = plan.outPtr;
    paramsU32[17] = plan.statsPtr;
    paramsU32[18] = plan.ringStatePtr;

    paramsF32[20] = k.black[0]; paramsF32[21] = k.black[1]; paramsF32[22] = k.black[2]; paramsF32[23] = k.black[3];
    paramsF32[24] = k.span[0]; paramsF32[25] = k.span[1]; paramsF32[26] = k.span[2]; paramsF32[27] = k.span[3];
    paramsF32[28] = k.wb[0]; paramsF32[29] = k.wb[1]; paramsF32[30] = k.wb[2]; paramsF32[31] = k.wb[3];
    paramsF32[32] = k.g2Scale;
    for (let i = 0; i < 9; i++) paramsF32[33 + i] = k.cam[i];
    paramsF32[42] = k.rangeR;
    paramsF32[43] = k.rangeG;
    paramsF32[44] = k.rangeB;
  }

  async function developRegion({
    tileX, tileY, tileW, tileH,
    coreLeft, coreRight, coreTop, coreBottom,
    flip, dst, dstHalf, dstCoreOnly,
    range, countExtrema, checkCancel, yieldState,
  }) {
    validateBayerInputBounds(rawData, { rawPitch, baseLeft, baseTop, tileX, tileY, tileW, tileH, isNormalized });
    const coreW = coreRight - coreLeft;
    const plan = planWasmScratch({
      width: tileW,
      height: tileH,
      coreWidth: coreW,
      inputType: isNormalized ? 'f32' : 'u16',
      outputType: dstHalf ? 'f16' : 'f32',
      byteBudget: wasmByteBudget ?? (12 * 1024 * 1024),
      scratchBase,
    });
    if (!plan) return null; // Caller falls back cleanly to pure-JS.

    if (!ensureMemory(plan.requiredMemoryBytes, plan.totalBytes)) return null;

    const buf = memory.buffer;
    const paramsU32 = new Uint32Array(buf, plan.paramsPtr, 64);
    const paramsF32 = new Float32Array(buf, plan.paramsPtr, 64);
    const statsU32 = new Uint32Array(buf, plan.statsPtr, 8);
    const rawInView = isNormalized
      ? new Float32Array(buf, plan.rawInPtr, Math.min(tileH, plan.stripeRows + 6) * tileW)
      : new Uint16Array(buf, plan.rawInPtr, Math.min(tileH, plan.stripeRows + 6) * tileW);
    const outView = dstHalf
      ? new Uint16Array(buf, plan.outPtr, plan.sliceRows * coreW * 3)
      : new Float32Array(buf, plan.outPtr, plan.sliceRows * coreW * 3);

    const swap = flip >= 4;
    const flipX = (flip & 1) !== 0;
    const flipY = (flip & 2) !== 0;
    const cw = dstCoreOnly ? coreW : tileW;
    const ch = dstCoreOnly ? (coreBottom - coreTop) : tileH;
    const dxBase = flipX ? (cw - (dstCoreOnly ? coreW : coreRight)) : (dstCoreOnly ? 0 : coreLeft);
    const flags =
      (isNormalized ? FLAG_NORMALIZED : 0) |
      (dstHalf ? FLAG_DST_HALF : 0) |
      (countExtrema ? FLAG_COUNT_EXTREMA : 0) |
      (flipX ? FLAG_FLIP_X : 0) |
      (flipY ? FLAG_FLIP_Y : 0) |
      (swap ? FLAG_SWAP : 0);

    writeStaticParams(paramsU32, paramsF32, plan, tileW, tileH, coreLeft, coreRight, flags);

    let min = Infinity, max = -Infinity, negative = 0, aboveOne = 0;

    for (let y0 = coreTop; y0 < coreBottom; y0 += plan.stripeRows) {
      checkCancel();
      const y1 = Math.min(coreBottom, y0 + plan.stripeRows);
      const greenStartY = Math.max(0, y0 - 1);
      const greenEndY = Math.min(tileH, y1 + 1);
      const greenRows = greenEndY - greenStartY;
      const sensorStartY = Math.max(0, y0 - 3);
      const sensorEndY = Math.min(tileH, y1 + 3);
      const sensorRows = sensorEndY - sensorStartY;

      // Copy active sensor rows into WASM raw input buffer (1 verified memcpy per row).
      for (let r = 0; r < sensorRows; r++) {
        const rawOff = (baseTop + tileY + sensorStartY + r) * rawPitch + baseLeft + tileX;
        const row = rawData.subarray(rawOff, rawOff + tileW);
        if (rawOff < 0 || row.length !== tileW) {
          throw Object.assign(Error('Bayer input row truncated'), { code: 'INVALID_SOURCE' });
        }
        rawInView.set(row, r * tileW);
      }

      paramsU32[2] = sensorStartY;
      paramsU32[3] = sensorRows;
      paramsU32[4] = greenStartY;
      paramsU32[5] = greenRows;

      let prepRc;
      let callOk = false;
      try {
        prepRc = exports.prepare_stripe(plan.paramsPtr);
        callOk = true;
      } finally {
        if (!callOk) {
          trapped = true;
          poisoned = true;
        }
      }
      if (prepRc !== 0) {
        trapped = true;
        poisoned = true;
        throw Error(`WASM prepare_stripe failed (${prepRc})`);
      }

      // Responsive slice execution (4-8 rows per develop_slice) with pre/post cancellation + 24ms cooperative yields.
      for (let sy0 = y0; sy0 < y1; sy0 += plan.sliceRows) {
        checkCancel();
        const sy1 = Math.min(y1, sy0 + plan.sliceRows);
        const sliceRows = sy1 - sy0;
        let rc;
        let sliceOk = false;
        try {
          rc = exports.develop_slice(plan.paramsPtr, sy0, sy1);
          sliceOk = true;
        } finally {
          if (!sliceOk) {
            trapped = true;
            poisoned = true;
          }
        }
        if (rc === ERR_NONFINITE_SCENE) {
          throw Object.assign(Error('Scene contains NaN/Infinity'), { code: 'NONFINITE_SCENE' });
        }
        if (rc === ERR_HALF_RANGE_OVERFLOW) {
          const maxAbs = bitsToF32(statsU32[5]);
          halfOverflow(-maxAbs, maxAbs);
        }
        if (rc !== 0) {
          trapped = true;
          poisoned = true;
          throw Error(`WASM develop_slice failed (${rc})`);
        }

        const cy0 = dstCoreOnly ? (sy0 - coreTop) : sy0;
        const dyBase = flipY ? (ch - (cy0 + sliceRows)) : cy0;
        if (!swap) {
          if (coreW === cw && dxBase === 0) {
            dst.set(outView.subarray(0, sliceRows * coreW * 3), dyBase * cw * 3);
          } else {
            const rowElems = coreW * 3;
            for (let r = 0; r < sliceRows; r++) {
              dst.set(outView.subarray(r * rowElems, (r + 1) * rowElems), ((dyBase + r) * cw + dxBase) * 3);
            }
          }
        } else {
          const stripLen = sliceRows * 3;
          for (let dxLocal = 0; dxLocal < coreW; dxLocal++) {
            const srcOff = dxLocal * stripLen;
            const dstOff = ((dxBase + dxLocal) * ch + dyBase) * 3;
            for (let i = 0; i < stripLen; i++) dst[dstOff + i] = outView[srcOff + i];
          }
        }

        const sMin = decodeOrderedF32(statsU32[0]);
        const sMax = decodeOrderedF32(statsU32[1]);
        min = Math.min(min, sMin);
        max = Math.max(max, sMax);
        if (countExtrema) {
          negative += statsU32[2];
          aboveOne += statsU32[3];
        }

        checkCancel();
        const now = performance.now();
        if (now >= yieldState.nextYieldAt) {
          await new Promise(resolve => setTimeout(resolve, 0));
          checkCancel();
          yieldState.nextYieldAt = performance.now() + 24;
        }
      }
    }

    range.min = Math.min(range.min, min);
    range.max = Math.max(range.max, max);
    if (countExtrema) {
      range.negative += negative;
      range.aboveOne += aboveOne;
    }
    return {
      stripeRows: plan.stripeRows,
      sliceRows: plan.sliceRows,
      haloRows: 6,
      scratchBytes: plan.totalBytes,
      cpuKernel: 'wasm-simd128',
    };
  }

  // Fused exact Fit area-box reduction inside WASM (0-ULP bit-exact vs SceneRegion.sampleRows
  // across all flips 0..7, f16 & f32, compact & wide ranges, with zero JS stripe sampling).
  async function developFitFused({
    flip, fitW, fitH, fitColor, dstHalf, range, checkCancel, yieldState,
  }) {
    if (!wasmState.supportsFusedFit) return null;
    const w = profile.width, h = profile.height;
    validateBayerInputBounds(rawData, { rawPitch, baseLeft, baseTop, tileX: 0, tileY: 0, tileW: w, tileH: h, isNormalized });
    const swap = flip >= 4;
    const flipX = (flip & 1) !== 0;
    const flipY = (flip & 2) !== 0;
    const displayW = swap ? h : w;
    const displayH = swap ? w : h;
    if (fitW > displayW || fitH > displayH || (fitW === displayW && fitH === displayH)) return null;

    const region = { x: 0, y: 0, width: displayW, height: displayH };
    const geometry = RawFrame.validateRegion(displayW, displayH, region, fitW, fitH);
    const sx = displayW / fitW;
    const sy = displayH / fitH;

    const totalBudget = wasmByteBudget ?? (16 * 1024 * 1024);
    const spansXBytes = align16(fitW * 24);
    const spansYBytes = align16(fitH * 24);
    const hrowLen = swap ? displayH : fitW;
    const hrowBytes = align16(hrowLen * 3 * 8);
    const wideAccBytes = swap ? 0 : align16(fitW * 3 * 8);
    const compAccBytes = swap ? 0 : align16(fitW * 3 * 8);
    const fitStateBytes = 32;
    const maxEmit = 16; // sliceRows <= 8 and sx,sy >= 1 => at most 9 emitted per slice
    const outWideBytes = align16(maxEmit * (swap ? fitH * 3 : fitW * 4) * 4);
    const outCompBytes = align16(maxEmit * (swap ? fitH * 3 : fitW * 3) * 4);
    const fitExtraBytes = spansXBytes + spansYBytes + hrowBytes + wideAccBytes + compAccBytes + fitStateBytes + outWideBytes + outCompBytes;
    const bayerBudget = totalBudget - fitExtraBytes;
    if (bayerBudget <= 0) return null;

    const plan = planWasmScratch({
      width: w,
      height: h,
      coreWidth: w,
      inputType: isNormalized ? 'f32' : 'u16',
      outputType: dstHalf ? 'f16' : 'f32',
      byteBudget: bayerBudget,
      scratchBase,
    });
    if (!plan) return null;

    const spansXPtr = plan.outPtr + align16(plan.sliceRows * w * 3 * plan.outputBpe);
    const spansYPtr = spansXPtr + spansXBytes;
    const hrowPtr = spansYPtr + spansYBytes;
    const wideAccPtr = swap ? 0 : (hrowPtr + hrowBytes);
    const compAccPtr = swap ? 0 : (wideAccPtr + wideAccBytes);
    const fitStatePtr = (swap ? (hrowPtr + hrowBytes) : (compAccPtr + compAccBytes));
    const outWidePtr = fitStatePtr + fitStateBytes;
    const outCompPtr = outWidePtr + outWideBytes;
    const fullTotalBytes = (outCompPtr + outCompBytes) - scratchBase;
    const requiredMemoryBytes = scratchBase + fullTotalBytes;
    if (requiredMemoryBytes > 0xffff0000 || !ensureMemory(requiredMemoryBytes, fullTotalBytes)) return null;

    const buf = memory.buffer;
    const paramsU32 = new Uint32Array(buf, plan.paramsPtr, 64);
    const paramsF32 = new Float32Array(buf, plan.paramsPtr, 64);
    const statsU32 = new Uint32Array(buf, plan.statsPtr, 8);
    const fitStateU32 = new Uint32Array(buf, fitStatePtr, 8);
    const rawInView = isNormalized
      ? new Float32Array(buf, plan.rawInPtr, Math.min(h, plan.stripeRows + 6) * w)
      : new Uint16Array(buf, plan.rawInPtr, Math.min(h, plan.stripeRows + 6) * w);
    const outWideView = new Float32Array(buf, outWidePtr, maxEmit * (swap ? fitH * 3 : fitW * 4));
    const outCompView = new Float32Array(buf, outCompPtr, maxEmit * (swap ? fitH * 3 : fitW * 3));

    // Populate exact SceneRegion interval/coverage spans into WASM linear memory
    const writeSpans = (ptr, count, scale, limit) => {
      const view = new DataView(buf, ptr, count * 24);
      for (let i = 0; i < count; i++) {
        const a = i * scale, b = (i + 1) * scale;
        const first = Math.max(0, Math.min(limit - 1, Math.floor(a)));
        const last = Math.max(0, Math.min(limit - 1, Math.ceil(b) - 1));
        const cov = idx => Math.max(0, (idx === limit - 1 ? b : Math.min(b, idx + 1)) - (idx === 0 ? a : Math.max(a, idx)));
        const off = i * 24;
        view.setUint32(off, first, true);
        view.setUint32(off + 4, last, true);
        view.setFloat64(off + 8, cov(first), true);
        view.setFloat64(off + 16, cov(last), true);
      }
    };
    writeSpans(spansXPtr, fitW, sx, displayW);
    writeSpans(spansYPtr, fitH, sy, displayH);

    const flags =
      (isNormalized ? FLAG_NORMALIZED : 0) |
      (dstHalf ? FLAG_DST_HALF : 0) |
      FLAG_COUNT_EXTREMA |
      (flipX ? FLAG_FLIP_X : 0) |
      (flipY ? FLAG_FLIP_Y : 0) |
      (swap ? FLAG_SWAP : 0) |
      FLAG_FIT_REDUCE;

    writeStaticParams(paramsU32, paramsF32, plan, w, h, 0, w, flags);
    paramsU32[45] = fitW;
    paramsU32[46] = fitH;
    paramsU32[47] = spansXPtr;
    paramsU32[48] = spansYPtr;
    paramsU32[49] = hrowPtr;
    paramsU32[50] = wideAccPtr;
    paramsU32[51] = compAccPtr;
    paramsU32[52] = fitStatePtr;
    paramsU32[53] = outWidePtr;
    paramsU32[54] = outCompPtr;
    paramsU32[55] = maxEmit;

    // Emit compact directly into fitData with zero extra compactRgb scratch;
    // only replay in wide mode on the rare scene with |v| > 64.
    const fitData = new Float32Array(fitW * fitH * 4);
    const expectedOut = swap ? fitW : fitH;
    const stripeCount = Math.ceil(h / plan.stripeRows);
    let min = Infinity, max = -Infinity, negative = 0, aboveOne = 0;

    for (let pass = 0; pass < 2; pass++) {
      const useWide = pass === 1;
      fitStateU32.fill(0);
      _f64[0] = sx; fitStateU32[4] = _f64U32[0]; fitStateU32[5] = _f64U32[1];
      _f64[0] = sy; fitStateU32[6] = _f64U32[0]; fitStateU32[7] = _f64U32[1];
      min = Infinity; max = -Infinity; negative = 0; aboveOne = 0;
      let totalEmitted = 0;
      let needWideReplay = false;

      // Traverse sensor stripes in strictly increasing display order (y forward when !flipY,
      // y backward from h down to 0 when flipY) so fused Fit accumulation runs in exact order.
      for (let sIdx = 0; sIdx < stripeCount && !needWideReplay; sIdx++) {
        checkCancel();
        const y0 = flipY ? Math.max(0, h - (sIdx + 1) * plan.stripeRows) : (sIdx * plan.stripeRows);
        const y1 = flipY ? (h - sIdx * plan.stripeRows) : Math.min(h, (sIdx + 1) * plan.stripeRows);
        const greenStartY = Math.max(0, y0 - 1);
        const greenEndY = Math.min(h, y1 + 1);
        const greenRows = greenEndY - greenStartY;
        const sensorStartY = Math.max(0, y0 - 3);
        const sensorEndY = Math.min(h, y1 + 3);
        const sensorRows = sensorEndY - sensorStartY;

        for (let r = 0; r < sensorRows; r++) {
          const rawOff = (baseTop + sensorStartY + r) * rawPitch + baseLeft;
          const row = rawData.subarray(rawOff, rawOff + w);
          if (rawOff < 0 || row.length !== w) {
            throw Object.assign(Error('Bayer fit input row truncated'), { code: 'INVALID_SOURCE' });
          }
          rawInView.set(row, r * w);
        }

        paramsU32[2] = sensorStartY;
        paramsU32[3] = sensorRows;
        paramsU32[4] = greenStartY;
        paramsU32[5] = greenRows;

        let prepRc;
        let prepOk = false;
        try {
          prepRc = exports.prepare_stripe(plan.paramsPtr);
          prepOk = true;
        } finally {
          if (!prepOk) {
            trapped = true;
            poisoned = true;
          }
        }
        if (prepRc !== 0) {
          trapped = true;
          poisoned = true;
          throw Error(`WASM prepare_stripe failed (${prepRc})`);
        }

        const sliceCount = Math.ceil((y1 - y0) / plan.sliceRows);
        for (let slIdx = 0; slIdx < sliceCount; slIdx++) {
          checkCancel();
          const sy0 = flipY ? Math.max(y0, y1 - (slIdx + 1) * plan.sliceRows) : (y0 + slIdx * plan.sliceRows);
          const sy1 = flipY ? (y1 - slIdx * plan.sliceRows) : Math.min(y1, y0 + (slIdx + 1) * plan.sliceRows);
          fitStateU32[3] = flipY ? (h - sy1) : sy0;

          let rc;
          let sliceOk = false;
          try {
            rc = exports.develop_slice(plan.paramsPtr, sy0, sy1);
            sliceOk = true;
          } finally {
            if (!sliceOk) {
              trapped = true;
              poisoned = true;
            }
          }
          if (rc === ERR_NONFINITE_SCENE) {
            throw Object.assign(Error('Scene contains NaN/Infinity'), { code: 'NONFINITE_SCENE' });
          }
          if (rc === ERR_HALF_RANGE_OVERFLOW) {
            const maxAbs = bitsToF32(statsU32[5]);
            halfOverflow(-maxAbs, maxAbs);
          }
          if (rc !== 0) {
            trapped = true;
            poisoned = true;
            throw Error(`WASM develop_slice (fit) failed (${rc})`);
          }

          const nextOut = fitStateU32[0];
          const emitted = fitStateU32[1];
          const firstOut = fitStateU32[2];
          if (
            emitted > maxEmit ||
            (emitted > 0 && (firstOut !== totalEmitted || firstOut + emitted > expectedOut || nextOut !== totalEmitted + emitted)) ||
            (emitted === 0 && nextOut !== totalEmitted)
          ) {
            trapped = true;
            poisoned = true;
            throw Error(`WASM fused fit emission invariant failed (next=${nextOut}, emitted=${emitted}, first=${firstOut}, total=${totalEmitted}/${expectedOut})`);
          }
          totalEmitted += emitted;

          const sMin = decodeOrderedF32(statsU32[0]);
          const sMax = decodeOrderedF32(statsU32[1]);
          min = Math.min(min, sMin);
          max = Math.max(max, sMax);
          negative += statsU32[2];
          aboveOne += statsU32[3];

          if (!useWide && (sMin < -64 || sMax > 64)) {
            needWideReplay = true;
            break;
          }

          if (emitted > 0) {
            if (!swap) {
              if (useWide) {
                fitData.set(outWideView.subarray(0, emitted * fitW * 4), firstOut * fitW * 4);
              } else {
                for (let rOut = 0; rOut < emitted; rOut++) {
                  let s3 = rOut * fitW * 3;
                  let d4 = (firstOut + rOut) * fitW * 4;
                  for (let ox = 0; ox < fitW; ox++, s3 += 3, d4 += 4) {
                    fitData[d4] = outCompView[s3];
                    fitData[d4 + 1] = outCompView[s3 + 1];
                    fitData[d4 + 2] = outCompView[s3 + 2];
                    fitData[d4 + 3] = 1;
                  }
                }
              }
            } else {
              const srcView = useWide ? outWideView : outCompView;
              for (let c = 0; c < emitted; c++) {
                const ox = firstOut + c;
                const srcBase = c * fitH * 3;
                for (let oy = 0; oy < fitH; oy++) {
                  const s3 = srcBase + oy * 3;
                  const d4 = (oy * fitW + ox) * 4;
                  fitData[d4] = srcView[s3];
                  fitData[d4 + 1] = srcView[s3 + 1];
                  fitData[d4 + 2] = srcView[s3 + 2];
                  fitData[d4 + 3] = 1;
                }
              }
            }
          }

          checkCancel();
          const now = performance.now();
          if (now >= yieldState.nextYieldAt) {
            await new Promise(resolve => setTimeout(resolve, 0));
            checkCancel();
            yieldState.nextYieldAt = performance.now() + 24;
          }
        }
      }

      if (needWideReplay) continue;
      if (fitStateU32[0] !== expectedOut || totalEmitted !== expectedOut) {
        trapped = true;
        poisoned = true;
        throw Error(`WASM fused fit incomplete emission: ${totalEmitted}/${expectedOut} (next=${fitStateU32[0]})`);
      }
      break;
    }

    range.min = Math.min(range.min, min);
    range.max = Math.max(range.max, max);
    range.negative += negative;
    range.aboveOne += aboveOne;

    return {
      initialFit: {
        width: fitW,
        height: fitH,
        data: fitData,
        colorContract: { ...fitColor, storage: 'f32' },
        sourceStorage: fitColor.storage,
        sourceKey: SceneColor.sourceKey(fitColor),
        originalWidth: displayW,
        originalHeight: displayH,
        ...geometry,
      },
      stripeRows: plan.stripeRows,
      sliceRows: plan.sliceRows,
      scratchBytes: fullTotalBytes,
      cpuKernel: 'wasm-simd128',
    };
  }

  return { developRegion, developFitFused, markClean, release };
}

async function runWasmSelfTest(mod) {
  const inst = new WebAssembly.Instance(mod);
  const exp = inst.exports;
  if (!(exp.memory instanceof WebAssembly.Memory)) throw Error('WASM missing memory export');
  const abiVersion = typeof exp.abi_version === 'function' ? exp.abi_version() : -1;
  if (abiVersion < WASM_ABI_MIN_VERSION || abiVersion > WASM_ABI_MAX_VERSION) {
    throw Error(`WASM ABI mismatch: ${abiVersion}`);
  }
  if (typeof exp.scratch_base !== 'function' || typeof exp.scratch_capacity !== 'function' ||
      typeof exp.prepare_stripe !== 'function' || typeof exp.develop_slice !== 'function') {
    throw Error('WASM missing required ABI functions');
  }
  const base = exp.scratch_base();
  if (!Number.isSafeInteger(base) || base <= 0 || (base & 15) !== 0) {
    throw Error(`Invalid WASM scratch_base: ${base}`);
  }

  const state = { module: mod, abiVersion, scratchBase: base, supportsFusedFit: false, supportsLinearRgb: false };

  // 1. Known tiny 8x8 Bayer self-test against pure-JS kernel (0-ULP bit parity!).
  const w = 8, h = 8;
  const raw = new Uint16Array(w * h);
  for (let i = 0; i < raw.length; i++) raw[i] = 512 + ((i * 733 + (i % 7) * 97) % 15000);
  raw[27] = 16300; // Exercise 7x7 highlight hazard + C1 recovery in self-test
  const packet = { width: w, height: h, raw_width: w, raw_height: h, left_margin: 0, top_margin: 0, data: raw };
  const profile = {
    width: w, height: h, flip: 0, filters: 0x94949494,
    black: [512, 512, 512, 512], white: [16383, 16383, 16383, 16383],
    wb: [2.1, 1.0, 1.6, 1.05],
    cameraToDWG: [[1.4, -0.3, -0.1], [-0.2, 1.3, -0.1], [0.05, -0.4, 1.35]],
  };
  const jsDst = new Float32Array(w * h * 3);
  const wasmDst = new Float32Array(w * h * 3);
  const jsRange = { min: Infinity, max: -Infinity, negative: 0, aboveOne: 0 };
  const wasmRange = { min: Infinity, max: -Infinity, negative: 0, aboveOne: 0 };
  const opts = {
    tileX: 0, tileY: 0, tileW: w, tileH: h,
    coreLeft: 0, coreRight: w, coreTop: 0, coreBottom: h,
    flip: 0, dstHalf: false, dstCoreOnly: false,
    countExtrema: true, checkCancel: () => {}, yieldState: { nextYieldAt: Infinity },
  };
  await createCpuKernel(profile, packet, null).developRegion({ ...opts, dst: jsDst, range: jsRange });

  const bayerSlot = await acquireWasmLease(mod);
  const testKernel = createWasmKernel(state, bayerSlot, profile, packet, null, 2 * 1024 * 1024);
  let wInfo;
  try {
    wInfo = await testKernel.developRegion({ ...opts, dst: wasmDst, range: wasmRange });
    if (!wInfo) throw Error('WASM self-test returned null layout');
    const jsBits = new Uint32Array(jsDst.buffer);
    const wasmBits = new Uint32Array(wasmDst.buffer);
    for (let i = 0; i < jsBits.length; i++) {
      if (jsBits[i] !== wasmBits[i]) {
        throw Error(`WASM self-test mismatch at ${i}: js=0x${jsBits[i].toString(16)} wasm=0x${wasmBits[i].toString(16)}`);
      }
    }
    testKernel.markClean();
  } finally {
    testKernel.release();
  }

  // 2. Capability probe for FLAG_FIT_REDUCE (v2+; older v1 binaries cleanly fall back to JS).
  if (abiVersion >= 2) {
    try {
      const probeState = { ...state, supportsFusedFit: true };
      const fitColor = globalThis.AdvancedColorEngine?.processing?.colorContract
        ? globalThis.AdvancedColorEngine.processing.colorContract(SceneColor.model, {
          sourceId: 'wasm-selftest', sourceGeneration: 1,
          profile: { id: 'selftest', version: '1' }, decoder: { id: 'selftest', version: '1' }, storage: 'f32',
        })
        : { storage: 'f32', sourceId: 'wasm-selftest', sourceGeneration: 1 };
      const fitSlot = await acquireWasmLease(mod);
      const fitKernel = createWasmKernel(probeState, fitSlot, profile, packet, null, 2 * 1024 * 1024);
      let fitRes = null;
      try {
        fitRes = await fitKernel.developFitFused({
          flip: 0, fitW: 4, fitH: 4, fitColor, dstHalf: false,
          range: { min: Infinity, max: -Infinity, negative: 0, aboveOne: 0 },
          checkCancel: () => {}, yieldState: { nextYieldAt: Infinity },
        });
        if (fitRes && fitRes.initialFit?.data?.length === 4 * 4 * 4) {
          let nonZero = 0;
          for (let i = 0; i < fitRes.initialFit.data.length; i += 4) {
            if (fitRes.initialFit.data[i + 3] !== 1) throw Error('Invalid fit alpha');
            if (fitRes.initialFit.data[i] !== 0 || fitRes.initialFit.data[i + 1] !== 0 || fitRes.initialFit.data[i + 2] !== 0) nonZero++;
          }
          if (nonZero > 0) {
            state.supportsFusedFit = true;
            fitKernel.markClean();
          }
        }
      } finally {
        fitKernel.release();
      }
    } catch {
      state.supportsFusedFit = false;
    }

    // 3. Capability probe for FLAG_LINEAR_RGB (v2+; also verifies 0xC0 conflict rejection).
    try {
      const linSlot = await acquireWasmLease(mod);
      let linPoisoned = true;
      try {
        const lexp = linSlot.instance.exports;
        const lmem = lexp.memory;
        const lbase = lexp.scratch_base();
        const plan = planLinearRgbWasmScratch({ width: 4, height: 2, outputType: 'f32', byteBudget: 65536, scratchBase: lbase });
        if (plan) {
          if (lmem.buffer.byteLength < plan.requiredMemoryBytes) {
            lmem.grow(Math.ceil((plan.requiredMemoryBytes - lmem.buffer.byteLength) / 65536));
          }
          const buf = lmem.buffer;
          const pu = new Uint32Array(buf, plan.paramsPtr, 64);
          const pf = new Float32Array(buf, plan.paramsPtr, 64);
          const rawIn = new Uint16Array(buf, plan.rawInPtr, 4 * 2 * 3);
          const outF32 = new Float32Array(buf, plan.outPtr, 4 * 2 * 3);
          const sampleCodes = [
            1000, 2000, 3000, 20000, 25000, 30000, 56000, 58000, 60000, 65535, 65535, 65535,
            0, 100, 500, 40000, 45000, 50000, 62000, 63000, 64000, 12345, 23456, 34567,
          ];
          rawIn.set(sampleCodes);
          pu.fill(0);
          pu[0] = 4; pu[1] = 2;
          pu[9] = FLAG_LINEAR_RGB | FLAG_COUNT_EXTREMA;
          pu[12] = plan.rawInPtr; pu[16] = plan.outPtr; pu[17] = plan.statsPtr;
          pf[28] = 2.0; pf[29] = 1.0; pf[30] = 1.5;
          pf[33] = 1; pf[37] = 1; pf[41] = 1;
          // Verify conflicting FLAG_LINEAR_RGB | FLAG_FIT_REDUCE returns ERR_INVALID_ARGS (-3)
          pu[9] = FLAG_LINEAR_RGB | FLAG_FIT_REDUCE;
          const conflictRc = lexp.develop_slice(plan.paramsPtr, 0, 2);
          pu[9] = FLAG_LINEAR_RGB | FLAG_COUNT_EXTREMA;
          const rc = lexp.develop_slice(plan.paramsPtr, 0, 2);
          const expected0 = f(f(1000 * f(1 / 65535)) * 2.0);
          const expected1 = f(f(2000 * f(1 / 65535)) * 1.0);
          const expected2 = f(f(3000 * f(1 / 65535)) * 1.5);
          if (
            conflictRc === ERR_INVALID_ARGS &&
            rc === 0 &&
            outF32[0] === expected0 &&
            outF32[1] === expected1 &&
            outF32[2] === expected2 &&
            Number.isFinite(outF32[9]) && outF32[9] > 0.85
          ) {
            state.supportsLinearRgb = true;
            linPoisoned = false;
          }
        }
      } finally {
        releaseWasmLease(linSlot, linPoisoned);
      }
    } catch {
      state.supportsLinearRgb = false;
    }
  }

  return state;
}

async function loadWasmModule() {
  if (cachedWasmModulePromise) return cachedWasmModulePromise;
  cachedWasmModulePromise = (async () => {
    if (!supportsWasmSimd128()) {
      lastWasmLoadError = 'simd128-unsupported';
      cachedWasmMeta = null;
      return null;
    }
    try {
      const bytes = await fetchWasmBytes();
      const mod = await WebAssembly.compile(bytes);
      const state = await runWasmSelfTest(mod);
      cachedWasmMeta = state;
      lastWasmLoadError = null;
      return state;
    } catch (error) {
      cachedWasmMeta = null;
      lastWasmLoadError = String(error?.message || error);
      return null;
    }
  })();
  return cachedWasmModulePromise;
}

// M4 Exact Linear-RGB WASM SIMD128 accelerator for Fuji X-Trans & Apple ProRAW.
// Preserves exact f32(1/65535) and f64->f32 highlight checkpoints (0 differing bits vs JS).
export async function developLinearRgbWasm(
  packet,
  profile,
  { storage = 'f16', cancelled = () => false, wasmByteBudget = 8 * 1024 * 1024 } = {}
) {
  const check = () => {
    if (cancelled()) throw Object.assign(Error('Scene RAW cancelled'), { name: 'AbortError', code: 'ABORTED' });
  };
  check();

  const w = profile?.width, h = profile?.height, flip = profile?.flip ?? 0;
  const src = packet?.data, rawWidth = packet?.raw_width, left = packet?.left_margin, top = packet?.top_margin;
  validateLinearRgbInputBounds(src, { rawWidth, left, top, width: w, height: h });
  if (w > 65536 || h > 65536) return null;

  const swap = flip >= 4, displayWidth = swap ? h : w, displayHeight = swap ? w : h;
  const flipX = (flip & 1) !== 0, flipY = (flip & 2) !== 0;
  const isHalf = storage === 'f16';
  const totalSamples = displayWidth * displayHeight * 3;
  if (totalSamples * (isHalf ? 2 : 4) > SceneRawProfile.LIMITS.maxRetainedLinearRgbBytes) {
    throw Object.assign(Error('Linear RGB scene exceeds 512 MiB retained memory budget'), { code: 'SOURCE_BUDGET' });
  }

  const wasmState = await loadWasmModule();
  if (!wasmState || !wasmState.supportsLinearRgb) return null;
  check();

  const plan = planLinearRgbWasmScratch({
    width: w,
    height: h,
    outputType: isHalf ? 'f16' : 'f32',
    byteBudget: wasmByteBudget,
    scratchBase: wasmState.scratchBase,
  });
  if (!plan) return null;

  let poisoned = true;
  const slot = await acquireWasmLease(wasmState.module, check);
  try {
    const exp = slot.instance.exports;
    const memory = exp.memory;
    const scratchBase = exp.scratch_base();
    if (scratchBase !== plan.scratchBase && scratchBase !== wasmState.scratchBase) return null;

    if (memory.buffer.byteLength < plan.requiredMemoryBytes) {
      const needPages = Math.ceil((plan.requiredMemoryBytes - memory.buffer.byteLength) / 65536);
      try {
        memory.grow(needPages);
      } catch {
        return null;
      }
    }
    if (exp.scratch_capacity() < plan.totalBytes) return null;

    const { maxSlice, paramsPtr, statsPtr, rawInPtr, outPtr } = plan;
    const buf = memory.buffer;
    const paramsU32 = new Uint32Array(buf, paramsPtr, 64);
    const paramsF32 = new Float32Array(buf, paramsPtr, 64);
    const statsU32 = new Uint32Array(buf, statsPtr, 8);
    const rawInView = new Uint16Array(buf, rawInPtr, maxSlice * w * 3);
    const outView = isHalf
      ? new Uint16Array(buf, outPtr, maxSlice * w * 3)
      : new Float32Array(buf, outPtr, maxSlice * w * 3);

    const wb0 = f(profile.wb[0]), wb1 = f(profile.wb[1]), wb2 = f(profile.wb[2]);
    const smoothJs = (e0, e1, x) => {
      let u = f(f(x - e0) / f(e1 - e0));
      if (u < 0) u = 0; else if (u > 1) u = 1;
      return f(f(u * u) * f(3 - f(2 * u)));
    };
    const gapR = f(f(f(wb1 + wb2) - 1) - wb0);
    const gapB = f(f(f(wb0 + wb1) - 1) - wb2);
    const rangeR = f(f(0.55 * smoothJs(-0.015, 0.295, gapR)) + f(0.45 * smoothJs(0.74, 1.2, gapR)));
    const rangeB = f(f(0.55 * smoothJs(-0.015, 0.295, gapB)) + f(0.45 * smoothJs(0.74, 1.2, gapB)));

    const flags =
      FLAG_LINEAR_RGB |
      (isHalf ? FLAG_DST_HALF : 0) |
      FLAG_COUNT_EXTREMA |
      (flipX ? FLAG_FLIP_X : 0) |
      (flipY ? FLAG_FLIP_Y : 0) |
      (swap ? FLAG_SWAP : 0);

    paramsU32.fill(0);
    paramsU32[0] = w;
    paramsU32[9] = flags;
    paramsU32[12] = rawInPtr;
    paramsU32[16] = outPtr;
    paramsU32[17] = statsPtr;

    paramsF32[28] = wb0; paramsF32[29] = wb1; paramsF32[30] = wb2;
    for (let i = 0; i < 3; i++) {
      paramsF32[33 + i * 3] = f(profile.cameraToDWG[i][0]);
      paramsF32[33 + i * 3 + 1] = f(profile.cameraToDWG[i][1]);
      paramsF32[33 + i * 3 + 2] = f(profile.cameraToDWG[i][2]);
    }
    paramsF32[42] = rangeR;
    paramsF32[44] = rangeB;

    const out = isHalf ? new Uint16Array(totalSamples) : new Float32Array(totalSamples);
    let min = Infinity, max = -Infinity, negative = 0, aboveOne = 0;
    let nextYieldAt = performance.now() + 24;

    for (let y0 = 0; y0 < h; y0 += maxSlice) {
      check();
      const sliceRows = Math.min(maxSlice, h - y0);
      if (left === 0 && rawWidth === w) {
        const startOff = (top + y0) * w * 3;
        const expectedLen = sliceRows * w * 3;
        const slice = src.subarray(startOff, startOff + expectedLen);
        if (startOff < 0 || slice.length !== expectedLen) {
          throw Object.assign(Error('Linear RGB input slice truncated'), { code: 'INVALID_SOURCE' });
        }
        rawInView.set(slice, 0);
      } else {
        const expectedLen = w * 3;
        for (let r = 0; r < sliceRows; r++) {
          const srcOff = ((top + y0 + r) * rawWidth + left) * 3;
          const row = src.subarray(srcOff, srcOff + expectedLen);
          if (srcOff < 0 || row.length !== expectedLen) {
            throw Object.assign(Error('Linear RGB input row truncated'), { code: 'INVALID_SOURCE' });
          }
          rawInView.set(row, r * expectedLen);
        }
      }
      paramsU32[1] = sliceRows;

      const rc = exp.develop_slice(paramsPtr, 0, sliceRows);
      if (rc === ERR_NONFINITE_SCENE) {
        throw Object.assign(Error('Scene contains NaN/Infinity'), { code: 'NONFINITE_SCENE' });
      }
      if (rc === ERR_HALF_RANGE_OVERFLOW) {
        const maxAbs = bitsToF32(statsU32[5]);
        halfOverflow(-maxAbs, maxAbs);
      }
      if (rc !== 0) {
        throw Error(`WASM linear RGB slice failed (${rc})`);
      }

      const dyBase = flipY ? (h - (y0 + sliceRows)) : y0;
      if (!swap) {
        out.set(outView.subarray(0, sliceRows * w * 3), dyBase * w * 3);
      } else {
        const stripLen = sliceRows * 3;
        for (let dxLocal = 0; dxLocal < w; dxLocal++) {
          const srcOff = dxLocal * stripLen;
          const dstOff = (dxLocal * h + dyBase) * 3;
          for (let i = 0; i < stripLen; i++) out[dstOff + i] = outView[srcOff + i];
        }
      }

      const sMin = decodeOrderedF32(statsU32[0]);
      const sMax = decodeOrderedF32(statsU32[1]);
      min = Math.min(min, sMin);
      max = Math.max(max, sMax);
      negative += statsU32[2];
      aboveOne += statsU32[3];

      check();
      if (performance.now() >= nextYieldAt) {
        await new Promise(r => setTimeout(r, 0));
        check();
        nextYieldAt = performance.now() + 24;
      }
    }

    poisoned = false;
    return {
      data: out,
      storage: isHalf ? 'f16' : 'f32',
      range: { samples: totalSamples, min, max, negative, aboveOne },
      cpuKernel: 'wasm-simd128',
    };
  } finally {
    releaseWasmLease(slot, poisoned);
  }
}

export async function developSceneCpu(
  packet,
  metadata,
  {
    cancelled = () => false,
    disposed = () => false,
    storage = 'f16',
    sourceDevelop,
    identity,
    byteBudget,
    wasmByteBudget,
    cpuEngine = 'auto', // 'auto' | 'wasm' | 'js'
    regionRows = false,
    regionCore,
    fit,
    preparedProfile = null,
    preparedNormalized = null,
    fallbackReason = null,
    startedAt = null,
  } = {},
  normalizedFrame
) {
  const checkCancel = () => {
    if (cancelled() || disposed()) {
      throw Object.assign(Error('Scene RAW cancelled'), { name: 'AbortError', code: 'ABORTED' });
    }
  };
  checkCancel();
  const start = startedAt ?? performance.now();
  const profile = preparedProfile || SceneRawProfile.prepare(packet, metadata, { sourceDevelop });
  const w = profile.width, h = profile.height, flip = profile.flip ?? 0;
  const swap = flip >= 4, displayWidth = swap ? h : w, displayHeight = swap ? w : h;

  let normalized = preparedNormalized;
  if (normalized === null && normalizedFrame !== undefined) {
    normalized = await SceneNormalizedBayer.prepare(normalizedFrame, packet, profile, identity, {
      storage, byteBudget, check: checkCancel,
    });
  }
  const preparedAt = performance.now();
  checkCancel();

  // Strictly validate full Bayer source bounds before acquiring any WASM lease/scratch.
  validateBayerInputBounds(normalized ? normalized.data : packet?.data, {
    rawPitch: normalized ? w : packet?.raw_width,
    baseLeft: normalized ? 0 : packet?.left_margin,
    baseTop: normalized ? 0 : packet?.top_margin,
    tileX: 0,
    tileY: 0,
    tileW: w,
    tileH: h,
    isNormalized: Boolean(normalized),
  });

  const coreForThreshold = regionRows ? (regionCore || { left: 0, right: w, top: 0, bottom: h }) : null;
  const regionPixels = coreForThreshold
    ? (coreForThreshold.right - coreForThreshold.left) * (coreForThreshold.bottom - coreForThreshold.top)
    : w * h;
  const wantWasm =
    cpuEngine === 'wasm' ||
    (cpuEngine !== 'js' && (!regionRows || regionPixels >= WASM_MIN_REGION_PIXELS));

  let wasmState = null;
  if (wantWasm) {
    wasmState = await loadWasmModule();
    checkCancel();
  }

  let jsKernel = null;
  const getJsKernel = () => jsKernel ??= createCpuKernel(profile, packet, normalized ? normalized.data : null);
  let wasmKernel = null;
  if (wasmState) {
    const slot = await acquireWasmLease(wasmState.module, checkCancel);
    try {
      wasmKernel = createWasmKernel(wasmState, slot, profile, packet, normalized ? normalized.data : null, wasmByteBudget);
    } catch (err) {
      releaseWasmLease(slot, true);
      throw err;
    }
  }
  const runDevelopRegion = async (args) => {
    if (wasmKernel) {
      const res = await wasmKernel.developRegion(args);
      if (res) return res;
    }
    return getJsKernel().developRegion(args);
  };

  const yieldState = { nextYieldAt: performance.now() + 24 };
  const producer = normalized ? 'scene-cpu-f32-normalized-gradient-c1-v1' : 'scene-cpu-f32-gradient-c1-v1';
  const baseMetrics = {
    highlightRecovery: { version: 'pointwise-c1-camera-v1', mode: 'cpu-pointwise', pixels: w * h },
    highlightRecoveryBytes: 0,
    recoveryMs: 0,
    producer,
    computePrecision: 'f32',
    gpuInitMs: 0,
    gpuBytes: 0,
    readbackBytes: 0,
    adapter: null,
    ...(fallbackReason ? { fallbackReason } : {}),
    ...(normalized ? {
      validationMs: preparedAt - start,
      normalizationPasses: 0,
      whiteBalancePasses: 1,
      inputBytes: normalized.data.byteLength,
      budget: normalized.budget,
    } : {}),
  };

  try {
    if (fit) {
      const half = storage === 'f16';
      const range = { min: Infinity, max: -Infinity, negative: 0, aboveOne: 0 };
      if (wasmKernel) {
        const fused = await wasmKernel.developFitFused({
          flip,
          fitW: fit.width,
          fitH: fit.height,
          fitColor: fit.color,
          dstHalf: half,
          range,
          checkCancel,
          yieldState,
        });
        if (fused) {
          checkCancel();
          range.samples = w * h * 3;
          const now = performance.now();
          wasmKernel?.markClean();
          return {
            initialFit: fused.initialFit,
            profile,
            ...(normalized ? { sourceStage: normalized.sourceStage } : {}),
            metrics: {
              ...baseMetrics,
              cpuKernel: fused.cpuKernel,
              fusedFit: true,
              ...(fused.sliceRows ? { sliceRows: fused.sliceRows } : {}),
              stripeRows: fused.stripeRows,
              haloRows: 6,
              cpuScratchBytes: fused.scratchBytes,
              sourceRange: range,
              storeMs: 0,
              developMs: now - preparedAt,
              totalMs: now - start,
            },
          };
        }
      }

      const stripe = computeCpuStripeRows(displayWidth, 6);
      const stripeRgb = new (half ? Uint16Array : Float32Array)(displayWidth * stripe * 3);
      let next = 0, scratchBytes = 0, usedKernel = 'js-f32', sliceRows = 0;

      const consume = async () => {
        checkCancel();
        const offset = next;
        const end = Math.min(displayHeight, offset + stripe);
        next = end;
        const tile = sensorTile(profile, 0, offset, displayWidth, end);
        const info = await runDevelopRegion({
          tileX: tile.x,
          tileY: tile.y,
          tileW: tile.width,
          tileH: tile.height,
          coreLeft: tile.core.left,
          coreRight: tile.core.right,
          coreTop: tile.core.top,
          coreBottom: tile.core.bottom,
          flip,
          dst: stripeRgb,
          dstHalf: half,
          dstCoreOnly: true,
          range,
          countExtrema: true,
          checkCancel,
          yieldState,
        });
        scratchBytes = Math.max(scratchBytes, info.scratchBytes);
        usedKernel = info.cpuKernel || usedKernel;
        if (info.sliceRows) sliceRows = info.sliceRows;
        return { left: 0, top: offset, width: displayWidth, end, data: stripeRgb, channels: 3, range };
      };

      const size = { width: displayWidth, height: displayHeight };
      const initialFit = await SceneRegion.sampleRows(
        size, fit.color, { x: 0, y: 0, ...size }, fit.width, fit.height, { cancelled }, consume
      );
      checkCancel();
      range.samples = w * h * 3;
      const now = performance.now();
      wasmKernel?.markClean();
      return {
        initialFit,
        profile,
        ...(normalized ? { sourceStage: normalized.sourceStage } : {}),
        metrics: {
          ...baseMetrics,
          cpuKernel: usedKernel,
          ...(sliceRows ? { sliceRows } : {}),
          stripeRows: stripe,
          haloRows: 6,
          cpuScratchBytes: scratchBytes + stripeRgb.byteLength,
          sourceRange: range,
          storeMs: 0,
          developMs: now - preparedAt,
          totalMs: now - start,
        },
      };
    }

    if (regionRows) {
      const half = storage === 'f16';
      const data = new (half ? Uint16Array : Float32Array)(w * h * 3);
      const range = { min: Infinity, max: -Infinity };
      const core = regionCore || { left: 0, right: w, top: 0, bottom: h };
      const info = await runDevelopRegion({
        tileX: 0,
        tileY: 0,
        tileW: w,
        tileH: h,
        coreLeft: core.left,
        coreRight: core.right,
        coreTop: core.top,
        coreBottom: core.bottom,
        flip,
        dst: data,
        dstHalf: half,
        dstCoreOnly: false,
        range,
        countExtrema: false,
        checkCancel,
        yieldState,
      });
      checkCancel();
      const now = performance.now();
      wasmKernel?.markClean();
      return {
        image: { width: displayWidth, height: displayHeight, colors: 3, data, storage, range },
        profile,
        ...(normalized ? { sourceStage: normalized.sourceStage } : {}),
        metrics: {
          ...baseMetrics,
          cpuKernel: info.cpuKernel || 'js-f32',
          ...(info.sliceRows ? { sliceRows: info.sliceRows } : {}),
          stripeRows: info.stripeRows,
          haloRows: info.haloRows,
          cpuScratchBytes: info.scratchBytes,
          sourceRange: range,
          storeMs: 0,
          developMs: now - preparedAt,
          totalMs: now - start,
        },
      };
    }

    // Full-frame development: write directly to Uint16Array (f16) or Float32Array (f32)
    // without an extra full-frame RGBA intermediate buffer. Promote automatically to f32
    // if binary16 range [-65504, 65504] is exceeded (matching SceneColor.store contract).
    let effectiveStorage = storage;
    let storageReason = storage === 'f16' ? 'binary16-rne' : 'requested-f32';
    let data, range, info;
    for (;;) {
      const half = effectiveStorage === 'f16';
      data = new (half ? Uint16Array : Float32Array)(w * h * 3);
      range = { samples: w * h * 3, min: Infinity, max: -Infinity, negative: 0, aboveOne: 0 };
      try {
        info = await runDevelopRegion({
          tileX: 0,
          tileY: 0,
          tileW: w,
          tileH: h,
          coreLeft: 0,
          coreRight: w,
          coreTop: 0,
          coreBottom: h,
          flip,
          dst: data,
          dstHalf: half,
          dstCoreOnly: false,
          range,
          countExtrema: true,
          checkCancel,
          yieldState,
        });
        break;
      } catch (error) {
        if (error?.code === 'SCENE_HALF_RANGE_OVERFLOW' && effectiveStorage === 'f16') {
          effectiveStorage = 'f32';
          storageReason = 'half-range-promotion';
          continue;
        }
        throw error;
      }
    }
    checkCancel();
    const now = performance.now();
    wasmKernel?.markClean();
    return {
      image: {
        width: displayWidth,
        height: displayHeight,
        colors: 3,
        data,
        storage: effectiveStorage,
        storageReason,
        range,
      },
      profile,
      ...(normalized ? { sourceStage: normalized.sourceStage } : {}),
      metrics: {
        ...baseMetrics,
        cpuKernel: info.cpuKernel || 'js-f32',
        ...(info.sliceRows ? { sliceRows: info.sliceRows } : {}),
        stripeRows: info.stripeRows,
        haloRows: info.haloRows,
        cpuScratchBytes: info.scratchBytes,
        sourceRange: range,
        storeMs: 0,
        developMs: now - preparedAt,
        totalMs: now - start,
      },
    };
  } finally {
    wasmKernel?.release();
  }
}
