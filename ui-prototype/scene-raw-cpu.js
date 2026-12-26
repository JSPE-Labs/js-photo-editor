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

const WASM_ABI_VERSION = 1;
const WASM_MIN_REGION_PIXELS = 4096;
const ERR_NONFINITE_SCENE = -1;
const ERR_HALF_RANGE_OVERFLOW = -2;

let cachedWasmModulePromise = null;
let lastWasmLoadError = null;

export function resetWasmLoaderForTest() {
  cachedWasmModulePromise = null;
  lastWasmLoadError = null;
}

export function getWasmLoaderStatus() {
  return {
    simd128: supportsWasmSimd128(),
    cached: cachedWasmModulePromise !== null,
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

function createWasmKernel(wasmModule, profile, packet, normalizedData, wasmByteBudget) {
  const k = precomputeConstants(profile);
  const rawData = normalizedData || packet.data;
  const rawPitch = normalizedData ? profile.width : packet.raw_width;
  const baseLeft = normalizedData ? 0 : packet.left_margin;
  const baseTop = normalizedData ? 0 : packet.top_margin;
  const isNormalized = Boolean(normalizedData);

  // Per-job exclusive WebAssembly.Instance (no shared mutable linear memory across concurrent calls).
  const instance = new WebAssembly.Instance(wasmModule);
  const exports = instance.exports;
  const memory = exports.memory;
  const scratchBase = exports.scratch_base();

  async function developRegion({
    tileX, tileY, tileW, tileH,
    coreLeft, coreRight, coreTop, coreBottom,
    flip, dst, dstHalf, dstCoreOnly,
    range, countExtrema, checkCancel, yieldState,
  }) {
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

    const currentBytes = memory.buffer.byteLength;
    if (currentBytes < plan.requiredMemoryBytes) {
      const needPages = Math.ceil((plan.requiredMemoryBytes - currentBytes) / 65536);
      try {
        memory.grow(needPages);
      } catch {
        return null; // OOM growing WASM memory -> clean pure-JS fallback.
      }
    }
    if (exports.scratch_capacity() < plan.totalBytes) return null;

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
      (isNormalized ? 1 : 0) |
      (dstHalf ? 2 : 0) |
      (countExtrema ? 4 : 0) |
      (flipX ? 8 : 0) |
      (flipY ? 16 : 0) |
      (swap ? 32 : 0);

    // Static region header & float constants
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

      // Copy active sensor rows into WASM raw input buffer (1 memcpy per row).
      for (let r = 0; r < sensorRows; r++) {
        const rawOff = (baseTop + tileY + sensorStartY + r) * rawPitch + baseLeft + tileX;
        rawInView.set(rawData.subarray(rawOff, rawOff + tileW), r * tileW);
      }

      paramsU32[2] = sensorStartY;
      paramsU32[3] = sensorRows;
      paramsU32[4] = greenStartY;
      paramsU32[5] = greenRows;

      const prepRc = exports.prepare_stripe(plan.paramsPtr);
      if (prepRc !== 0) throw Error(`WASM prepare_stripe failed (${prepRc})`);

      // Responsive slice execution (4-8 rows per develop_slice) with pre/post cancellation + 24ms cooperative yields.
      for (let sy0 = y0; sy0 < y1; sy0 += plan.sliceRows) {
        checkCancel();
        const sy1 = Math.min(y1, sy0 + plan.sliceRows);
        const sliceRows = sy1 - sy0;
        const rc = exports.develop_slice(plan.paramsPtr, sy0, sy1);
        if (rc === ERR_NONFINITE_SCENE) {
          throw Object.assign(Error('Scene contains NaN/Infinity'), { code: 'NONFINITE_SCENE' });
        }
        if (rc === ERR_HALF_RANGE_OVERFLOW) {
          const maxAbs = bitsToF32(statsU32[5]);
          halfOverflow(-maxAbs, maxAbs);
        }
        if (rc !== 0) {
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

  return { developRegion };
}

async function runWasmSelfTest(mod) {
  const inst = new WebAssembly.Instance(mod);
  const exp = inst.exports;
  if (!(exp.memory instanceof WebAssembly.Memory)) throw Error('WASM missing memory export');
  if (typeof exp.abi_version !== 'function' || exp.abi_version() !== WASM_ABI_VERSION) {
    throw Error(`WASM ABI mismatch: ${exp.abi_version?.()}`);
  }
  if (typeof exp.scratch_base !== 'function' || typeof exp.scratch_capacity !== 'function' ||
      typeof exp.prepare_stripe !== 'function' || typeof exp.develop_slice !== 'function') {
    throw Error('WASM missing required ABI functions');
  }
  const base = exp.scratch_base();
  if (!Number.isSafeInteger(base) || base <= 0 || (base & 15) !== 0) {
    throw Error(`Invalid WASM scratch_base: ${base}`);
  }

  // Known tiny 8x8 Bayer self-test against pure-JS kernel (0-ULP bit parity!).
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
  const wInfo = await createWasmKernel(mod, profile, packet, null, 2 * 1024 * 1024).developRegion({ ...opts, dst: wasmDst, range: wasmRange });
  if (!wInfo) throw Error('WASM self-test returned null layout');
  const jsBits = new Uint32Array(jsDst.buffer);
  const wasmBits = new Uint32Array(wasmDst.buffer);
  for (let i = 0; i < jsBits.length; i++) {
    if (jsBits[i] !== wasmBits[i]) {
      throw Error(`WASM self-test mismatch at ${i}: js=0x${jsBits[i].toString(16)} wasm=0x${wasmBits[i].toString(16)}`);
    }
  }
}

async function loadWasmModule() {
  if (cachedWasmModulePromise) return cachedWasmModulePromise;
  cachedWasmModulePromise = (async () => {
    if (!supportsWasmSimd128()) {
      lastWasmLoadError = 'simd128-unsupported';
      return null;
    }
    try {
      const bytes = await fetchWasmBytes();
      const mod = await WebAssembly.compile(bytes);
      await runWasmSelfTest(mod);
      lastWasmLoadError = null;
      return mod;
    } catch (error) {
      lastWasmLoadError = String(error?.message || error);
      return null;
    }
  })();
  return cachedWasmModulePromise;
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

  const coreForThreshold = regionRows ? (regionCore || { left: 0, right: w, top: 0, bottom: h }) : null;
  const regionPixels = coreForThreshold
    ? (coreForThreshold.right - coreForThreshold.left) * (coreForThreshold.bottom - coreForThreshold.top)
    : w * h;
  const wantWasm =
    cpuEngine === 'wasm' ||
    (cpuEngine !== 'js' && (!regionRows || regionPixels >= WASM_MIN_REGION_PIXELS));

  let wasmModule = null;
  if (wantWasm) {
    wasmModule = await loadWasmModule();
    checkCancel();
  }

  const jsKernel = createCpuKernel(profile, packet, normalized ? normalized.data : null);
  const wasmKernel = wasmModule ? createWasmKernel(wasmModule, profile, packet, normalized ? normalized.data : null, wasmByteBudget) : null;
  const runDevelopRegion = async (args) => {
    if (wasmKernel) {
      const res = await wasmKernel.developRegion(args);
      if (res) return res;
    }
    return jsKernel.developRegion(args);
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

  if (fit) {
    const half = storage === 'f16';
    const stripe = computeCpuStripeRows(displayWidth, 6);
    const stripeRgb = new (half ? Uint16Array : Float32Array)(displayWidth * stripe * 3);
    const range = { min: Infinity, max: -Infinity, negative: 0, aboveOne: 0 };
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
}
