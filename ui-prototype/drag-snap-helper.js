(function (root, factory) {
  const api = factory();
  root.DragSnapHelper = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';

  const DEFAULTS = Object.freeze({
    captureRadius: 4,
    rearmDistance: 7,
    windowMs: 12,
    emaTauMs: 24,
    maxGapMs: 40,
    slowThreshold: 0.12,
    zeroEps: 1e-9,
    neutralCurveEps: 0.004,
  });

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function inverseScopeScale(scaled, scale = 'linear') {
    const y = clamp(Number.isFinite(scaled) ? scaled : 0, 0, 1);
    if (y <= 0) return 0;
    if (y >= 1) return 1;
    if (!scale || scale === 'linear') return y;
    const invLog10 = 1 / Math.log(10);
    if (scale === true || scale === 'log') {
      return clamp((Math.pow(10, y) - 1) / 9, 0, 1);
    }
    if (scale === 'hybrid') {
      let lo = 0, hi = 1;
      for (let i = 0; i < 24; i++) {
        const mid = 0.5 * (lo + hi);
        const val = 0.5 * (mid + Math.log1p(9 * mid) * invLog10);
        if (val < y) lo = mid; else hi = mid;
      }
      return 0.5 * (lo + hi);
    }
    return y;
  }

  function createZeroSnap(options = {}) {
    const captureRadius = Number.isFinite(options.captureRadius) ? options.captureRadius : DEFAULTS.captureRadius;
    const rearmDistance = Number.isFinite(options.rearmDistance) ? options.rearmDistance : DEFAULTS.rearmDistance;
    const windowMs = Number.isFinite(options.windowMs) && options.windowMs > 0 ? options.windowMs : DEFAULTS.windowMs;
    const emaTauMs = Number.isFinite(options.emaTauMs) && options.emaTauMs > 0 ? options.emaTauMs : DEFAULTS.emaTauMs;
    const maxGapMs = Number.isFinite(options.maxGapMs) && options.maxGapMs > 0 ? options.maxGapMs : DEFAULTS.maxGapMs;
    const slowThreshold = Number.isFinite(options.slowThreshold) ? options.slowThreshold : DEFAULTS.slowThreshold;
    const zeroEps = Number.isFinite(options.zeroEps) ? options.zeroEps : DEFAULTS.zeroEps;

    let minU = Number.isFinite(options.minU) ? options.minU : -Infinity;
    let maxU = Number.isFinite(options.maxU) ? options.maxU : Infinity;
    let u = clamp(Number.isFinite(options.initialU) ? options.initialU : 0, minU, maxU);
    if (Math.abs(u) <= zeroEps) u = 0;

    let state = u === 0 ? 'LEAVING_ZERO' : 'FREE';
    let residual = 0;

    let z = 0;
    let t0 = Number.isFinite(options.timestamp) ? options.timestamp : 0;
    let lastT = t0;
    let samples = [{ t: t0, z: 0 }];
    let emaV = null;
    let lastVw = Infinity;

    function recordSample(delta, timestamp) {
      z += delta;
      const rawT = Number.isFinite(timestamp) ? timestamp : lastT;
      const t = rawT < lastT ? lastT : rawT;
      const dt = t - lastT;

      if (dt > maxGapMs) {
        t0 = t;
        lastT = t;
        samples = [{ t, z }];
        emaV = null;
        lastVw = Infinity;
        return { valid: false, slow: false, v_w: Infinity, V: Infinity };
      }

      const last = samples[samples.length - 1];
      if (last && last.t === t) {
        last.z = z;
      } else {
        samples.push({ t, z });
      }

      const elapsed = t - t0;
      if (!(elapsed > 0)) {
        lastVw = Infinity;
        return { valid: false, slow: false, v_w: Infinity, V: emaV === null ? Infinity : emaV };
      }

      const T = Math.min(windowMs, elapsed);
      const tStart = t - T;

      // Keep one sample at or before tStart for exact piecewise-linear boundary interpolation.
      let cut = 0;
      while (cut + 1 < samples.length && samples[cut + 1].t <= tStart) cut++;
      if (cut > 0) samples.splice(0, cut);

      let zStart = samples[0].z;
      if (samples.length >= 2 && samples[0].t < tStart && samples[1].t > samples[0].t) {
        const frac = (tStart - samples[0].t) / (samples[1].t - samples[0].t);
        zStart = samples[0].z + frac * (samples[1].z - samples[0].z);
      }

      let minZ = zStart;
      let maxZ = zStart;
      for (let i = 0; i < samples.length; i++) {
        if (samples[i].t < tStart) continue;
        if (samples[i].z < minZ) minZ = samples[i].z;
        if (samples[i].z > maxZ) maxZ = samples[i].z;
      }

      const v_w = (maxZ - minZ) / T;
      const instantSpeed = dt > 0 ? Math.abs(delta) / dt : (delta === 0 ? 0 : Infinity);
      lastVw = v_w;
      if (emaV === null) {
        emaV = v_w;
      } else if (dt > 0) {
        const alpha = 1 - Math.exp(-dt / emaTauMs);
        emaV = emaV + alpha * (v_w - emaV);
      }
      lastT = t;

      const slow = Math.max(emaV, v_w, instantSpeed) < slowThreshold;
      return { valid: true, slow, v_w, V: emaV };
    }

    function snapshot(vel) {
      return {
        u,
        snapped: state === 'SNAPPED',
        atZero: u === 0,
        state,
        residual,
        v_w: vel ? vel.v_w : lastVw,
        V: vel ? vel.V : (emaV === null ? Infinity : emaV),
      };
    }

    function step(delta, timestamp) {
      const d = Number.isFinite(delta) ? delta : 0;
      const vel = recordSample(d, timestamp);

      if (d === 0) return snapshot(vel);

      if (state === 'LEAVING_ZERO') {
        u = clamp(u + d, minU, maxU);
        if (Math.abs(u) <= zeroEps) u = 0;
        if (Math.abs(u) >= rearmDistance) state = 'FREE';
        return snapshot(vel);
      }

      if (state === 'SNAPPED') {
        const r = residual;
        if (r * d > 0) {
          // Reversing immediately exits SNAPPED, discards residual, and moves away cleanly.
          residual = 0;
          u = clamp(d, minU, maxU);
          if (Math.abs(u) <= zeroEps) u = 0;
          state = Math.abs(u) >= rearmDistance ? 'FREE' : 'LEAVING_ZERO';
          return snapshot(vel);
        }
        // Continuing inward through neutral consumes remaining approach residual r.
        const nextR = r + d;
        if (r * nextR > 0 && Math.abs(nextR) > zeroEps) {
          residual = nextR;
          u = 0;
          return snapshot(vel);
        }
        // Residual consumed: release cleanly preserving crossing overshoot.
        residual = 0;
        u = clamp(nextR, minU, maxU);
        if (Math.abs(u) <= zeroEps) u = 0;
        state = Math.abs(u) >= rearmDistance ? 'FREE' : 'LEAVING_ZERO';
        return snapshot(vel);
      }

      // state === 'FREE'
      if (Math.abs(u) <= zeroEps) {
        u = clamp(d, minU, maxU);
        if (Math.abs(u) <= zeroEps) u = 0;
        state = Math.abs(u) >= rearmDistance ? 'FREE' : 'LEAVING_ZERO';
        return snapshot(vel);
      }

      const q = u + d;
      const crossesZero = (u > 0 && q < 0) || (u < 0 && q > 0);
      const landsZero = Math.abs(q) <= zeroEps;

      if (crossesZero || landsZero) {
        u = landsZero ? 0 : clamp(q, minU, maxU);
        if (Math.abs(u) <= zeroEps) u = 0;
        state = Math.abs(u) >= rearmDistance ? 'FREE' : 'LEAVING_ZERO';
        return snapshot(vel);
      }

      if (u * q > 0 && Math.abs(q) < Math.abs(u) && Math.abs(q) <= captureRadius && vel.slow) {
        u = 0;
        residual = q;
        state = 'SNAPPED';
        return snapshot(vel);
      }

      u = clamp(q, minU, maxU);
      if (Math.abs(u) <= zeroEps) u = 0;
      return snapshot(vel);
    }

    function reset(newU, timestamp, bounds) {
      if (bounds) {
        if (Number.isFinite(bounds.minU)) minU = bounds.minU;
        if (Number.isFinite(bounds.maxU)) maxU = bounds.maxU;
      }
      u = clamp(Number.isFinite(newU) ? newU : 0, minU, maxU);
      if (Math.abs(u) <= zeroEps) u = 0;
      state = u === 0 ? 'LEAVING_ZERO' : 'FREE';
      residual = 0;
      z = 0;
      t0 = Number.isFinite(timestamp) ? timestamp : lastT;
      lastT = t0;
      samples = [{ t: t0, z: 0 }];
      emaV = null;
      lastVw = Infinity;
      return snapshot(null);
    }

    function rebaseBounds(nextMinU, nextMaxU, scale = 1) {
      if (Number.isFinite(nextMinU)) minU = nextMinU;
      if (Number.isFinite(nextMaxU)) maxU = nextMaxU;
      const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
      if (s !== 1) {
        u = clamp(u * s, minU, maxU);
        residual *= s;
        z *= s;
        for (let i = 0; i < samples.length; i++) samples[i].z *= s;
        if (emaV !== null) emaV *= s;
        if (Number.isFinite(lastVw)) lastVw *= s;
      } else {
        u = clamp(u, minU, maxU);
      }
      if (Math.abs(u) <= zeroEps) u = 0;
      if (state === 'SNAPPED') {
        if (0 < minU - zeroEps || 0 > maxU + zeroEps) {
          residual = 0;
          state = 'FREE';
        } else {
          if (Math.abs(residual) > captureRadius) residual = Math.sign(residual) * captureRadius;
          u = 0;
        }
      } else if (state === 'LEAVING_ZERO') {
        if (Math.abs(u) >= rearmDistance) state = 'FREE';
      }
    }

    return {
      step,
      reset,
      rebaseBounds,
      get u() { return u; },
      get state() { return state; },
      get residual() { return residual; },
      get snapped() { return state === 'SNAPPED'; },
      get V() { return emaV === null ? Infinity : emaV; },
      get v_w() { return lastVw; },
    };
  }

  return Object.freeze({
    DEFAULTS,
    createZeroSnap,
    inverseScopeScale,
  });
});
