// Pure-JS FP32 CPU fallback port of scene-raw-shaders.js.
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

// Dynamic bounded stripe rows so CPU scratch memory stays <= 8 MiB even on >6144px sensors.
export function computeCpuStripeRows(width, halo = 6) {
  return Math.max(8, Math.min(64, Math.floor((8 * 1024 * 1024 / Math.max(1, width) - 8 * halo) / 20)));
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
  let t = f(f(x - e0) / f(e1 - e0));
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

// Reusable per-image shader constants & scratch executor.
function createCpuKernel(profile, packet, normalizedData) {
  const phase = bayerPhase(profile.filters);
  const cfa4Table = new Uint8Array(4);
  const colorTable = new Uint8Array(4);
  for (let site = 0; site < 4; site++) {
    const c = (phase >>> (site * 2)) & 3;
    cfa4Table[site] = c;
    colorTable[site] = c === 3 ? 1 : c;
  }

  const black0 = f(profile.black[0]), black1 = f(profile.black[1]), black2 = f(profile.black[2]), black3 = f(profile.black[3]);
  const span0 = f(f(profile.white[0]) - black0);
  const span1 = f(f(profile.white[1]) - black1);
  const span2 = f(f(profile.white[2]) - black2);
  const span3 = f(f(profile.white[3]) - black3);
  const wb0 = f(profile.wb[0]), wb1 = f(profile.wb[1]), wb2 = f(profile.wb[2]), wb3 = f(profile.wb[3]);
  const g2Scale = f(wb3 / wb1);

  const blackArr = new Float32Array([black0, black1, black2, black3]);
  const spanArr = new Float32Array([span0, span1, span2, span3]);
  const wbArr = new Float32Array([wb0, wb1, wb2, wb3]);

  const c00 = f(profile.cameraToDWG[0][0]), c01 = f(profile.cameraToDWG[0][1]), c02 = f(profile.cameraToDWG[0][2]);
  const c10 = f(profile.cameraToDWG[1][0]), c11 = f(profile.cameraToDWG[1][1]), c12 = f(profile.cameraToDWG[1][2]);
  const c20 = f(profile.cameraToDWG[2][0]), c21 = f(profile.cameraToDWG[2][1]), c22 = f(profile.cameraToDWG[2][2]);

  // Precompute constant highlight recovery gap/range factors.
  const gapR = f(f(f(wb1 + wb2) - 1.0) - wb0);
  const gapG = f(f(f(wb2 + wb0) - 1.0) - wb1);
  const gapB = f(f(f(wb0 + wb1) - 1.0) - wb2);
  const rangeR = f(f(0.55 * smoothstep(-0.015, 0.295, gapR)) + f(0.45 * smoothstep(0.74, 1.2, gapR)));
  const rangeG = f(f(0.55 * smoothstep(-0.015, 0.295, gapG)) + f(0.45 * smoothstep(0.74, 1.2, gapG)));
  const rangeB = f(f(0.55 * smoothstep(-0.015, 0.295, gapB)) + f(0.45 * smoothstep(0.74, 1.2, gapB)));

  const rawData = normalizedData || packet.data;
  const rawPitch = normalizedData ? profile.width : packet.raw_width;
  const baseLeft = normalizedData ? 0 : packet.left_margin;
  const baseTop = normalizedData ? 0 : packet.top_margin;
  const isNormalized = Boolean(normalizedData);

  // Reusable 3-float pixel result (zero per-pixel allocation).
  const outRgb = new Float32Array(3);
  let sensorBuf = new Float32Array(0);
  let greenBuf = new Float32Array(0);

  function ensureScratch(sensorLen, greenLen) {
    if (sensorBuf.length < sensorLen) sensorBuf = new Float32Array(sensorLen);
    if (greenBuf.length < greenLen) greenBuf = new Float32Array(greenLen);
  }

  /**
   * Develops a sensor-space rectangle [coreLeft..coreRight) x [coreTop..coreBottom)
   * within a local tile of size (tileW x tileH) anchored at (tileX, tileY) relative to active sensor origin.
   * Writes directly into output buffer `dst` in upright (flipped/transposed) coordinates.
   */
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

      // 1. Precompute normalized pre-WB + G2-calibrated sensor rows for this stripe.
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

      // Helper to read mirrored sensor sample from sensorBuf.
      const getSensor = (x, y) => {
        const mx = (x >= 0 && x <= endX) ? x : mirror(x, endX);
        const my = (y >= 0 && y <= endY) ? y : mirror(y, endY);
        return sensorBuf[(my - sensorStartY) * tileW + mx];
      };

      // 2. Green pass for rows [greenStartY, greenEndY).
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

          // Axis X: dx=1, dy=0
          let a = getSensor(x - 1, gy);
          let b = getSensor(x + 1, gy);
          let ca = getSensor(x - 2, gy);
          let cb = getSensor(x + 2, gy);
          let mx = Math.max(Math.max(a, b), Math.max(q, Math.max(ca, cb)));
          let s05_40 = smoothstep(0.05, 0.4, mx);
          let strength = mix(f(gain * f(1.0 + f(0.20 * f(1.0 - s05_40)))), 1.0, smoothstep(0.70, 0.96, mx));
          let d2 = Math.abs(f(f(f(2.0 * q) - ca) - cb));
          let ab = Math.abs(f(a - b));
          let grad = f(ab + f(d2 * strength));
          let u = f(grad + f(f(0.4 * Math.abs(f(q - ca))) * strength));
          let v = f(grad + f(f(0.4 * Math.abs(f(q - cb))) * strength));
          let noise = f(0.003 + f(0.012 * (mx > 0 ? mx : 0)));
          let n2 = f(noise * noise);
          let wa = f(1.0 / f(n2 + f(u * u)));
          let wbW = f(1.0 / f(n2 + f(v * v)));
          let lo = a < b ? a : b;
          let hi = a > b ? a : b;
          let wSum = f(wa + wbW);
          let est = f(f(f(wa * f(a + f(f(0.5 * f(q - ca)) * strength))) + f(wbW * f(b + f(f(0.5 * f(q - cb)) * strength)))) / wSum);
          let slack = f(f(1.0 - s05_40) * Math.min(f(0.16 * (lo > 0 ? lo : 0)), f(f(0.22 * ab) + f(f(0.09 * d2) * strength))));
          const vx0 = f(clamp(est, f(lo - slack), f(hi + slack)) * wSum);
          const vy0 = wSum;

          // Axis Y: dx=0, dy=1
          a = getSensor(x, gy - 1);
          b = getSensor(x, gy + 1);
          ca = getSensor(x, gy - 2);
          cb = getSensor(x, gy + 2);
          mx = Math.max(Math.max(a, b), Math.max(q, Math.max(ca, cb)));
          s05_40 = smoothstep(0.05, 0.4, mx);
          strength = mix(f(gain * f(1.0 + f(0.20 * f(1.0 - s05_40)))), 1.0, smoothstep(0.70, 0.96, mx));
          d2 = Math.abs(f(f(f(2.0 * q) - ca) - cb));
          ab = Math.abs(f(a - b));
          grad = f(ab + f(d2 * strength));
          u = f(grad + f(f(0.4 * Math.abs(f(q - ca))) * strength));
          v = f(grad + f(f(0.4 * Math.abs(f(q - cb))) * strength));
          noise = f(0.003 + f(0.012 * (mx > 0 ? mx : 0)));
          n2 = f(noise * noise);
          wa = f(1.0 / f(n2 + f(u * u)));
          wbW = f(1.0 / f(n2 + f(v * v)));
          lo = a < b ? a : b;
          hi = a > b ? a : b;
          wSum = f(wa + wbW);
          est = f(f(f(wa * f(a + f(f(0.5 * f(q - ca)) * strength))) + f(wbW * f(b + f(f(0.5 * f(q - cb)) * strength)))) / wSum);
          slack = f(f(1.0 - s05_40) * Math.min(f(0.16 * (lo > 0 ? lo : 0)), f(f(0.22 * ab) + f(f(0.09 * d2) * strength))));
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
        const g12 = f(0.25 * Math.abs(f(gx - gy)));
        const g34 = f(0.25 * Math.abs(f(gz - gw)));
        const s12 = f(f(0.12 * gain) * Math.abs(f(sx - sy)));
        const s34 = f(f(0.12 * gain) * Math.abs(f(sz - sw)));
        const grX = f(f(Math.abs(f(gx - g)) + g12) + s12);
        const grY = f(f(Math.abs(f(gy - g)) + g12) + s12);
        const grZ = f(f(Math.abs(f(gz - g)) + g34) + s34);
        const grW = f(f(Math.abs(f(gw - g)) + g34) + s34);
        const eps = f(0.009 + f(0.035 * (g > 0 ? g : 0)));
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
        const bound = smoothstep(0.65, 0.90, peak);
        const edge = smoothstep(0.1, 0.55, f(Math.abs(f(g - guide)) / f(0.03 + (g > guide ? g : guide))));
        const raw = f(mean + delta);
        const v = mix(raw, clamp(raw, lo, hi), bound > edge ? bound : edge);
        return clamp(v, lo < 0 ? lo : 0, hi > 1 ? hi : 1);
      };

      // 3. Color + Highlight Hazard + Pointwise C1 Recovery + cameraToDWG + Flip/Transpose output.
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
          if (peak > 0.09) {
            let low0 = 1e8, low1 = 1e8, low2 = 1e8;
            let high0 = -1e8, high1 = -1e8, high2 = -1e8;
            for (let jj = -3; jj <= 3; jj++) {
              const ay = y + jj;
              const ayPar = (ay & 1) << 1;
              for (let ii = -3; ii <= 3; ii++) {
                const ax = x + ii;
                const k = colorTable[ayPar | (ax & 1)];
                const val = getSensor(ax, ay);
                if (k === 0) {
                  if (val < low0) low0 = val;
                  if (val > high0) high0 = val;
                } else if (k === 1) {
                  if (val < low1) low1 = val;
                  if (val > high1) high1 = val;
                } else {
                  if (val < low2) low2 = val;
                  if (val > high2) high2 = val;
                }
              }
            }
            const rgbR = f(r * wb0), rgbG = f(g * wb1), rgbB = f(b * wb2);
            const maxHigh = Math.max(high1, Math.max(high0, high2));
            const nearby = f(smoothstep(0.09, 0.17, peak) * smoothstep(0.68, 0.96, maxHigh));
            const risk = f(nearby * f(1.0 - smoothstep(0.90, 0.995, g)));
            const minRB = rgbR < rgbB ? rgbR : rgbB;
            const maxRB = rgbR > rgbB ? rgbR : rgbB;
            const deficit = f(minRB - g);
            const hazard = smoothstep(-0.025, 0.005, f(deficit + f(0.13 * f(maxRB - g))));
            const ceilR = f(g - f(0.135 * (rgbB > g ? f(rgbB - g) : 0.0)));
            const ceilB = f(g - f(0.135 * (rgbR > g ? f(rgbR - g) : 0.0)));
            const hr = f(hazard * risk);
            const rbR = mix(rgbR, rgbR < ceilR ? rgbR : ceilR, hr);
            const rbB = mix(rgbB, rgbB < ceilB ? rgbB : ceilB, hr);
            const estG = mix(g, g > minRB ? g : minRB, hr);
            const adjR = rbR;
            const adjG = Math.min(estG, f(3.12 * rgbB));
            const adjB = Math.max(rbB, f(0.312 * estG));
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

          // Pointwise C1 recovery with original untruncated q.
          const mr = f(qr * wb0), mg = f(qg * wb1), mb = f(qb * wb2);
          const wR = smoothstep(0.85, 0.995, qr);
          const wG = smoothstep(0.85, 0.995, qg);
          const wB = smoothstep(0.85, 0.995, qb);
          const camR = f(mr - pos(f(f(qr - 0.999) * wb0)));
          const camG = f(mg - pos(f(f(qg - 0.999) * wb1)));
          const camB = f(mb - pos(f(f(qb - 0.999) * wb2)));
          const upperR = f(camG + pos(f(camB - camG)));
          const upperB = f(camR + pos(f(camG - camR)));
          const strR = smoothstep(0.23, 0.99, qr);
          const strG = smoothstep(0.23, 0.99, qg);
          const strB = smoothstep(0.23, 0.99, qb);
          const presR = f(1.0 - f(f(1.0 - wG) * f(1.0 - wB)));
          const presB = f(1.0 - f(f(1.0 - wR) * f(1.0 - wG)));
          const supR = f(f(presR * strG) * strB);
          const supB = f(f(presB * strR) * strG);
          const uR = smoothstep(0.07, 0.94, qr);
          const omR = f(1.0 - uR);
          const omR2 = f(omR * omR);
          const broadenR = f(1.0 - f(f(omR2 * omR2) * omR));
          const uB = smoothstep(0.07, 0.94, qb);
          const omB = f(1.0 - uB);
          const omB2 = f(omB * omB);
          const broadenB = f(1.0 - f(f(omB2 * omB2) * omB));

          const softR = f(camR + f(f(f(supR * rangeR) * broadenR) * pos(f(upperR - camR))));
          const softG = camG;
          const softB = f(camB + f(f(f(supB * rangeB) * broadenB) * pos(f(upperB - camB))));

          // Channel R donor from (softG, softB)
          let dif = f(softG - softB), jk = f(softG + softB);
          let bias = f(f(0.47 * f(dif * dif)) / f(f(jk * jk) + 0.001));
          let donor = f(f(0.5 * f(f(jk + f(wG * pos(f(softB - softG)))) + f(wB * pos(f(softG - softB))))) -
            f(bias * f(f(pos(dif) * f(1.0 - wB)) + f(pos(-dif) * f(1.0 - wG)))));
          const vr = f(softR + f(wR * pos(f(donor - softR))));

          // Channel G donor from (softB, softR)
          dif = f(softB - softR); jk = f(softB + softR);
          bias = f(f(0.47 * f(dif * dif)) / f(f(jk * jk) + 0.001));
          donor = f(f(0.5 * f(f(jk + f(wB * pos(f(softR - softB)))) + f(wR * pos(f(softB - softR))))) -
            f(bias * f(f(pos(dif) * f(1.0 - wR)) + f(pos(-dif) * f(1.0 - wB)))));
          const vg = f(softG + f(wG * pos(f(donor - softG))));

          // Channel B donor from (softR, softG)
          dif = f(softR - softG); jk = f(softR + softG);
          bias = f(f(0.47 * f(dif * dif)) / f(f(jk * jk) + 0.001));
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
    return { stripeRows, haloRows: halo, scratchBytes: sensorBuf.byteLength + greenBuf.byteLength, outRgb };
  }

  return { developRegion };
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

  const kernel = createCpuKernel(profile, packet, normalized ? normalized.data : null);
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
    let next = 0, scratchBytes = 0;

    const consume = async () => {
      checkCancel();
      const offset = next;
      const end = Math.min(displayHeight, offset + stripe);
      next = end;
      const tile = sensorTile(profile, 0, offset, displayWidth, end);
      const info = await kernel.developRegion({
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
    const info = await kernel.developRegion({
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
      info = await kernel.developRegion({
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
