(function(root, factory) {
  const isValidCacheApi = value => Boolean(
    value && typeof value === 'object' &&
    typeof value.PersistentCache === 'function' &&
    typeof value.PresentationCache === 'function' &&
    value.PresentationCache.prototype?.supportsEntryRefAccounting === true &&
    typeof value.lookupFit === 'function' &&
    typeof value.saveFit === 'function'
  );
  const existing = isValidCacheApi(root.PhotoPreviewCache)
    ? root.PhotoPreviewCache
    : (isValidCacheApi(root.PreviewCache) ? root.PreviewCache : null);
  const api = existing || factory({onClear:()=>root.demoAssets?.clear()});
  root.PhotoPreviewCache = api;
  root.PreviewCache = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis === 'object' ? globalThis : this, function PersistentCache({
  name = globalThis.editorMode === 'demo' ? 'jspe-photo-preview-cache-demo' : 'jspe-photo-preview-cache',
  onClear,
  deviceMemory,
  maxFitEntries,
  maxFitBytes: maxFitBytesOption,
  presentationBudgetBytes,
} = {}) {
  function equal(a, b) {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || a.constructor !== b.constructor) return false;
    if (ArrayBuffer.isView(a)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
      return true;
    }
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
  }

  // Synchronous FIPS 180-4 SHA-256 for collision-free keying of large (>256B)
  // binary views / ArrayBuffers inside synchronous L0 key generation.
  const SHA256_K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ]);
  const sha256W = new Uint32Array(64);
  function sha256HexSync(bytes) {
    const len = bytes.byteLength;
    const bitLenHi = Math.floor(len / 0x20000000);
    const bitLenLo = (len << 3) >>> 0;
    const paddedLen = ((len + 9 + 63) & ~63);
    const block = new Uint8Array(64);
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const compress = (buf, off) => {
      for (let i = 0; i < 16; i++) {
        const j = off + (i << 2);
        sha256W[i] = ((buf[j] << 24) | (buf[j + 1] << 16) | (buf[j + 2] << 8) | buf[j + 3]) >>> 0;
      }
      for (let i = 16; i < 64; i++) {
        const w15 = sha256W[i - 15], w2 = sha256W[i - 2];
        const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
        const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
        sha256W[i] = (sha256W[i - 16] + s0 + sha256W[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ ((~e) & g);
        const t1 = (h + S1 + ch + SHA256_K[i] + sha256W[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    };
    let offset = 0;
    for (; offset + 64 <= len; offset += 64) compress(bytes, offset);
    const rem = len - offset;
    block.fill(0);
    if (rem > 0) block.set(bytes.subarray(offset, len), 0);
    block[rem] = 0x80;
    if (rem + 1 + 8 > 64) {
      compress(block, 0);
      block.fill(0);
    }
    block[56] = (bitLenHi >>> 24) & 255; block[57] = (bitLenHi >>> 16) & 255;
    block[58] = (bitLenHi >>> 8) & 255;  block[59] = bitLenHi & 255;
    block[60] = (bitLenLo >>> 24) & 255; block[61] = (bitLenLo >>> 16) & 255;
    block[62] = (bitLenLo >>> 8) & 255;  block[63] = bitLenLo & 255;
    compress(block, 0);
    void paddedLen;
    return [h0, h1, h2, h3, h4, h5, h6, h7].map(v => v.toString(16).padStart(8, '0')).join('');
  }

  function fingerprintBytes(tag, bytes) {
    if (bytes.byteLength <= 256) {
      let hex = '';
      for (let i = 0; i < bytes.byteLength; i++) hex += bytes[i].toString(16).padStart(2, '0');
      return `${tag}:${bytes.byteLength}:hex:${hex}`;
    }
    return `${tag}:${bytes.byteLength}:sha256:${sha256HexSync(bytes)}`;
  }

  // Canonical binary-safe fingerprint that distinguishes -0 vs +0, NaN, +/-Infinity,
  // raw ArrayBuffer/SharedArrayBuffer, and exact TypedArray bit patterns without JSON collisions.
  const f64Scratch = new Float64Array(1);
  const u32Scratch = new Uint32Array(f64Scratch.buffer);
  function canonicalFingerprint(value) {
    if (value === null) return 'null';
    const type = typeof value;
    if (type === 'undefined') return 'undef';
    if (type === 'boolean') return value ? 'true' : 'false';
    if (type === 'string') return 's:' + JSON.stringify(value);
    if (type === 'number') {
      if (Object.is(value, -0)) return 'n:-0';
      if (Number.isNaN(value)) return 'n:NaN';
      if (!Number.isFinite(value)) return value > 0 ? 'n:+Inf' : 'n:-Inf';
      f64Scratch[0] = value;
      return 'n:' + u32Scratch[1].toString(16).padStart(8, '0') + u32Scratch[0].toString(16).padStart(8, '0');
    }
    if (type === 'bigint') return 'bi:' + value.toString();
    if (value instanceof ArrayBuffer) {
      return fingerprintBytes('ab:ArrayBuffer', new Uint8Array(value));
    }
    if (typeof SharedArrayBuffer === 'function' && value instanceof SharedArrayBuffer) {
      return fingerprintBytes('sab:SharedArrayBuffer', new Uint8Array(value));
    }
    if (ArrayBuffer.isView(value)) {
      const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      return fingerprintBytes(`ta:${value.constructor.name}`, bytes);
    }
    if (Array.isArray(value)) {
      let out = '[';
      for (let i = 0; i < value.length; i++) {
        if (i) out += ',';
        out += canonicalFingerprint(value[i]);
      }
      return out + ']';
    }
    if (type === 'object') {
      const keys = Object.keys(value).sort();
      let out = '{';
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (i) out += ',';
        out += JSON.stringify(k) + ':' + canonicalFingerprint(value[k]);
      }
      return out + '}';
    }
    return 'other:' + JSON.stringify(String(value));
  }

  // =========================================================================
  // M8 Adaptive Lossless Half+Exception Fit Codec (0-bit exact parity!)
  // =========================================================================
  const M8_CODEC_ID = 'jspe-fit-m8-v1';
  const M8_MAX_EXCEPTION_RATE = 0.4375; // 43.75% break-even ceiling
  const M8_MAX_LENGTH = 256 * 1024 * 1024; // 256M floats (1 GiB f32) safe upper bound
  const OPAQUE_ALPHA_F32_BITS = 0x3f800000; // exact 1.0f
  const POPCOUNT_U8 = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let v = i, c = 0;
    while (v) { v &= v - 1; c++; }
    POPCOUNT_U8[i] = c;
  }

  function exactHalfBits(u) {
    const sign = (u >>> 16) & 0x8000;
    const exponent = (u >>> 23) & 255;
    const fraction = u & 0x7fffff;
    if (exponent === 0) return fraction === 0 ? sign : -1;
    if (exponent === 255) return -1;
    // Normal binary16 representation (unbiased exponent -14..15 => f32 exponent 113..142).
    if (exponent >= 113 && exponent <= 142) {
      if ((fraction & 0x1fff) !== 0) return -1;
      return sign | ((exponent - 112) << 10) | (fraction >>> 13);
    }
    // Exact binary16 subnormal (f32 exponent 103..112).
    if (exponent >= 103 && exponent <= 112) {
      const significand = 0x800000 | fraction;
      const shift = 126 - exponent;
      if ((significand & ((1 << shift) - 1)) !== 0) return -1;
      return sign | (significand >>> shift);
    }
    return -1;
  }

  function halfBitsToFloat32Bits(h) {
    const sign = (h & 0x8000) << 16;
    const exp = (h >>> 10) & 31;
    const frac = h & 0x3ff;
    if (exp === 0) {
      if (frac === 0) return sign >>> 0;
      const leadingBit = 31 - Math.clz32(frac);
      const uExp = (103 + leadingBit) << 23;
      const uFrac = (frac & ((1 << leadingBit) - 1)) << (23 - leadingBit);
      return (sign | uExp | uFrac) >>> 0;
    }
    if (exp === 31) {
      return (sign | 0x7f800000 | (frac << 13)) >>> 0;
    }
    return (sign | ((exp + 112) << 23) | (frac << 13)) >>> 0;
  }

  let halfToF32Lut = null;
  function getHalfToF32Lut() {
    if (halfToF32Lut) return halfToF32Lut;
    const lut = new Uint32Array(65536);
    for (let h = 0; h < 65536; h++) lut[h] = halfBitsToFloat32Bits(h);
    halfToF32Lut = lut;
    return lut;
  }

  function tightFloat32Copy(data) {
    if (data.byteOffset === 0 && data.byteLength === data.buffer.byteLength) return data;
    return new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  }

  function encodeFitPixels(data) {
    if (!(data instanceof Float32Array)) throw new TypeError('Expected Float32Array');
    const N = data.length;
    if (!Number.isSafeInteger(N) || N < 0 || N > M8_MAX_LENGTH) {
      throw new RangeError('Fit pixel buffer exceeds safe M8 length bound');
    }
    const rawBytes = data.byteLength;
    if (N === 0) {
      return { codec: M8_CODEC_ID, mode: 'f32-raw', length: 0, alphaOpaque: false, rawBytes: 0, encodedBytes: 0, exceptionRate: 0, data: tightFloat32Copy(data) };
    }
    const src = new Uint32Array(data.buffer, data.byteOffset, N);
    // Constant-alpha elimination: check if every RGBA alpha is exact 1.0f (0x3f800000).
    let alphaOpaque = (N % 4) === 0;
    if (alphaOpaque) {
      for (let i = 3; i < N; i += 4) {
        if (src[i] !== OPAQUE_ALPHA_F32_BITS) { alphaOpaque = false; break; }
      }
    }
    const compCount = alphaOpaque ? (N / 4) * 3 : N;
    const maskBytes = Math.ceil(compCount / 8);
    // Admit half+exception only when exception rate < 43.75% AND encoded payload is strictly smaller than raw f32.
    const rateCap = Math.ceil(compCount * M8_MAX_EXCEPTION_RATE) - 1;
    const sizeCap = Math.floor((rawBytes - 1 - compCount * 2 - maskBytes) / 4);
    const maxExceptions = Math.min(rateCap, sizeCap);

    if (maxExceptions >= 0) {
      // Pass 1 (zero allocation): count exact exceptions and abort early on non-compressible ramps
      // so we never over-allocate huge exception scratch buffers or copy via .slice().
      let excCount = 0;
      let aborted = false;
      if (alphaOpaque) {
        for (let i = 0; i < N; i += 4) {
          if (exactHalfBits(src[i]) < 0 && ++excCount > maxExceptions) { aborted = true; break; }
          if (exactHalfBits(src[i + 1]) < 0 && ++excCount > maxExceptions) { aborted = true; break; }
          if (exactHalfBits(src[i + 2]) < 0 && ++excCount > maxExceptions) { aborted = true; break; }
        }
      } else {
        for (let i = 0; i < N; i++) {
          if (exactHalfBits(src[i]) < 0 && ++excCount > maxExceptions) { aborted = true; break; }
        }
      }

      if (!aborted) {
        if (excCount === 0) {
          const encodedBytes = compCount * 2;
          if (encodedBytes < rawBytes) {
            const half = new Uint16Array(compCount);
            if (alphaOpaque) {
              for (let i = 0, j = 0; i < N; i += 4, j += 3) {
                half[j] = exactHalfBits(src[i]);
                half[j + 1] = exactHalfBits(src[i + 1]);
                half[j + 2] = exactHalfBits(src[i + 2]);
              }
            } else {
              for (let i = 0; i < N; i++) half[i] = exactHalfBits(src[i]);
            }
            return {
              codec: M8_CODEC_ID,
              mode: 'f16-exact',
              length: N,
              alphaOpaque,
              rawBytes,
              encodedBytes,
              exceptionCount: 0,
              exceptionRate: 0,
              half,
            };
          }
        } else {
          const excRate = excCount / compCount;
          const encodedBytes = compCount * 2 + maskBytes + excCount * 4;
          if (excRate < M8_MAX_EXCEPTION_RATE && encodedBytes < rawBytes) {
            const half = new Uint16Array(compCount);
            const exceptionMask = new Uint8Array(maskBytes);
            const exceptions = new Uint32Array(excCount);
            let excIdx = 0;
            if (alphaOpaque) {
              let outIdx = 0;
              for (let i = 0; i < N; i += 4) {
                for (let c = 0; c < 3; c++) {
                  const u = src[i + c];
                  const h = exactHalfBits(u);
                  if (h >= 0) {
                    half[outIdx] = h;
                  } else {
                    half[outIdx] = 0;
                    exceptionMask[Math.floor(outIdx / 8)] |= 1 << (outIdx & 7);
                    exceptions[excIdx++] = u;
                  }
                  outIdx++;
                }
              }
            } else {
              for (let i = 0; i < N; i++) {
                const u = src[i];
                const h = exactHalfBits(u);
                if (h >= 0) {
                  half[i] = h;
                } else {
                  half[i] = 0;
                  exceptionMask[Math.floor(i / 8)] |= 1 << (i & 7);
                  exceptions[excIdx++] = u;
                }
              }
            }
            return {
              codec: M8_CODEC_ID,
              mode: 'f16-exc',
              length: N,
              alphaOpaque,
              rawBytes,
              encodedBytes,
              exceptionCount: excCount,
              exceptionRate: excRate,
              half,
              exceptionMask,
              exceptions,
            };
          }
        }
      }
    }

    // Fallback: if opaque constant alpha strips 25% losslessly, store RGB f32;
    // otherwise keep tight raw Float32Array with zero bloat and no oversized parent ArrayBuffer.
    if (alphaOpaque && compCount * 4 < rawBytes) {
      const rgb = new Uint32Array(compCount);
      for (let i = 0, j = 0; i < N; i += 4, j += 3) {
        rgb[j] = src[i];
        rgb[j + 1] = src[i + 1];
        rgb[j + 2] = src[i + 2];
      }
      return {
        codec: M8_CODEC_ID,
        mode: 'rgb-f32',
        length: N,
        alphaOpaque: true,
        rawBytes,
        encodedBytes: rgb.byteLength,
        exceptionCount: compCount,
        exceptionRate: 1,
        rgb,
      };
    }

    const tight = tightFloat32Copy(data);
    return {
      codec: M8_CODEC_ID,
      mode: 'f32-raw',
      length: N,
      alphaOpaque: false,
      rawBytes,
      encodedBytes: rawBytes,
      exceptionCount: N,
      exceptionRate: 1,
      data: tight,
    };
  }

  function decodeFitPixels(encoded) {
    if (encoded instanceof Float32Array) {
      return encoded.length <= M8_MAX_LENGTH ? encoded : null;
    }
    if (!encoded || typeof encoded !== 'object' || encoded.codec !== M8_CODEC_ID) {
      return null;
    }
    const { mode, length, alphaOpaque } = encoded;
    if (!Number.isSafeInteger(length) || length < 0 || length > M8_MAX_LENGTH) {
      return null;
    }

    if (mode === 'f32-raw') {
      if (!(encoded.data instanceof Float32Array) || encoded.data.length !== length || encoded.data.byteLength !== length * 4) {
        return null;
      }
      return encoded.data;
    }

    if (mode === 'rgb-f32') {
      if (alphaOpaque !== true || (length % 4) !== 0) return null;
      const expectedComp = (length / 4) * 3;
      const rgb = encoded.rgb;
      if (!(rgb instanceof Uint32Array) || rgb.length !== expectedComp || rgb.byteLength !== expectedComp * 4) {
        return null;
      }
      const out = new Float32Array(length);
      const dst = new Uint32Array(out.buffer);
      for (let i = 0, j = 0; i < length; i += 4, j += 3) {
        dst[i] = rgb[j];
        dst[i + 1] = rgb[j + 1];
        dst[i + 2] = rgb[j + 2];
        dst[i + 3] = OPAQUE_ALPHA_F32_BITS;
      }
      return out;
    }

    if (mode !== 'f16-exact' && mode !== 'f16-exc') {
      return null;
    }
    if (typeof alphaOpaque !== 'boolean') return null;
    if (alphaOpaque && (length % 4) !== 0) return null;
    const expectedComp = alphaOpaque ? (length / 4) * 3 : length;
    const half = encoded.half;
    if (!(half instanceof Uint16Array) || half.length !== expectedComp || half.byteLength !== expectedComp * 2) {
      return null;
    }

    if (mode === 'f16-exc') {
      const { exceptionMask, exceptions } = encoded;
      const expectedMaskBytes = Math.ceil(expectedComp / 8);
      if (!(exceptionMask instanceof Uint8Array) || exceptionMask.length !== expectedMaskBytes ||
          exceptionMask.byteLength !== expectedMaskBytes ||
          !(exceptions instanceof Uint32Array) || exceptions.length > expectedComp ||
          exceptions.byteLength !== exceptions.length * 4) {
        return null;
      }
      // Verify unused trailing bits are zero and exact popcount matches exceptions.length BEFORE allocating out.
      const remBits = expectedComp & 7;
      if (remBits !== 0 && expectedMaskBytes > 0) {
        const unusedMask = (~((1 << remBits) - 1)) & 0xff;
        if ((exceptionMask[expectedMaskBytes - 1] & unusedMask) !== 0) return null;
      }
      let maskOnes = 0;
      for (let i = 0; i < expectedMaskBytes; i++) maskOnes += POPCOUNT_U8[exceptionMask[i]];
      if (maskOnes !== exceptions.length) return null;

      const lut = getHalfToF32Lut();
      const out = new Float32Array(length);
      const dst = new Uint32Array(out.buffer);
      let excIdx = 0;
      if (alphaOpaque) {
        let idx = 0;
        for (let i = 0; i < length; i += 4) {
          for (let c = 0; c < 3; c++, idx++) {
            if ((exceptionMask[Math.floor(idx / 8)] & (1 << (idx & 7))) !== 0) {
              dst[i + c] = exceptions[excIdx++];
            } else {
              dst[i + c] = lut[half[idx]];
            }
          }
          dst[i + 3] = OPAQUE_ALPHA_F32_BITS;
        }
      } else {
        for (let i = 0; i < length; i++) {
          if ((exceptionMask[Math.floor(i / 8)] & (1 << (i & 7))) !== 0) {
            dst[i] = exceptions[excIdx++];
          } else {
            dst[i] = lut[half[i]];
          }
        }
      }
      return out;
    }

    // mode === 'f16-exact'
    const lut = getHalfToF32Lut();
    const out = new Float32Array(length);
    const dst = new Uint32Array(out.buffer);
    if (alphaOpaque) {
      for (let i = 0, j = 0; i < length; i += 4, j += 3) {
        dst[i] = lut[half[j]];
        dst[i + 1] = lut[half[j + 1]];
        dst[i + 2] = lut[half[j + 2]];
        dst[i + 3] = OPAQUE_ALPHA_F32_BITS;
      }
    } else {
      for (let i = 0; i < length; i++) dst[i] = lut[half[i]];
    }
    return out;
  }

  // =========================================================================
  // L0 Exact Presentation Cache (Byte-Weighted 2Q-LRU)
  // Keyed strictly on (sourceKey, settingsFingerprint, displayContract).
  // =========================================================================
  function resolveDeviceMemory(explicit) {
    if (Number.isFinite(explicit) && explicit > 0) return explicit;
    const dm = globalThis.navigator?.deviceMemory;
    return Number.isFinite(dm) && dm > 0 ? dm : null;
  }

  function resolveFitBudget({ deviceMemory: dm, maxFitEntries: entriesOpt, maxFitBytes: bytesOpt } = {}) {
    if (entriesOpt !== undefined || bytesOpt !== undefined) {
      return {
        maxEntries: Number.isSafeInteger(entriesOpt) && entriesOpt > 0 ? entriesOpt : 2,
        maxBytes: Number.isFinite(bytesOpt) && bytesOpt > 0 ? Math.floor(bytesOpt) : 58 * 1024 * 1024,
      };
    }
    const mem = resolveDeviceMemory(dm);
    if (mem !== null && mem >= 8) return { maxEntries: 6, maxBytes: 192 * 1024 * 1024 };
    if (mem !== null && mem >= 6) return { maxEntries: 4, maxBytes: 128 * 1024 * 1024 };
    // Conservative default for <= 4 GiB devices and non-browser/Node environments.
    return { maxEntries: 2, maxBytes: 58 * 1024 * 1024 };
  }

  function resolvePresentationBudget(explicit, dm) {
    if (Number.isFinite(explicit) && explicit > 0) return Math.floor(explicit);
    const mem = resolveDeviceMemory(dm);
    if (mem !== null && mem >= 8) return 64 * 1024 * 1024;
    if (mem !== null && mem >= 6) return 40 * 1024 * 1024;
    return 24 * 1024 * 1024;
  }

  function presentationEntryBytes(entry) {
    if (Number.isFinite(entry?.bytes) && entry.bytes >= 0) return Math.floor(entry.bytes);
    let total = 0;
    const seen = new Set();
    const addBuf = view => {
      if (!view) return;
      const buf = view instanceof ArrayBuffer ? view : view.buffer;
      if (buf && !seen.has(buf)) { seen.add(buf); total += buf.byteLength; }
    };
    addBuf(entry?.displayCopy?.data);
    addBuf(entry?.imageData?.data);
    addBuf(entry?.pixels);
    addBuf(entry?.analysis?.data);
    addBuf(entry?.analysis?.sceneAnalysis?.data);
    const packed = entry?.metadata?.packedCache;
    if (packed) {
      addBuf(packed.float16?.imageData?.data);
      addBuf(packed.rgba8?.imageData?.data);
      addBuf(packed.float16ImageData?.data);
      addBuf(packed.rgba8ImageData?.data);
    }
    if (entry?.bitmap && Number.isFinite(entry.bitmap.width) && Number.isFinite(entry.bitmap.height)) {
      total += entry.bitmap.width * entry.bitmap.height * 4;
    }
    if (entry?.gpuTexture) {
      if (Number.isFinite(entry.gpuTextureBytes) && entry.gpuTextureBytes > 0) {
        total += Math.floor(entry.gpuTextureBytes);
      } else if (Number.isFinite(entry.gpuTexture.width) && Number.isFinite(entry.gpuTexture.height)) {
        const bpp = /16float|rgba16/i.test(String(entry.gpuTexture.format || '')) ? 8 : 4;
        total += entry.gpuTexture.width * entry.gpuTexture.height * bpp;
      } else if (Number.isFinite(entry.displayCopy?.width) && Number.isFinite(entry.displayCopy?.height)) {
        total += entry.displayCopy.width * entry.displayCopy.height * 8;
      } else {
        total += 4096;
      }
    }
    return total || 1024;
  }

  // Resource-level reference counts so shared or replaced ImageBitmap / GPUTexture
  // instances are NEVER prematurely closed/destroyed while another live or pinned entry owns them.
  const bitmapRefCounts = new WeakMap();
  const textureRefCounts = new WeakMap();
  function retainResource(map, res) {
    if (!res || typeof res !== 'object') return;
    map.set(res, (map.get(res) || 0) + 1);
  }
  function releaseResource(map, res, disposeFn) {
    if (!res || typeof res !== 'object') return;
    const prev = map.get(res) || 0;
    if (prev <= 1) {
      map.delete(res);
      try { disposeFn(res); } catch { /* ignore */ }
    } else {
      map.set(res, prev - 1);
    }
  }
  function retainEntryResources(entry) {
    if (!entry) return;
    retainResource(bitmapRefCounts, entry.bitmap);
    retainResource(textureRefCounts, entry.gpuTexture);
  }
  function disposePresentationResources(entry, { managed = true } = {}) {
    if (!entry || entry.disposed) return;
    entry.disposed = true;
    const bm = entry.bitmap;
    const tex = entry.gpuTexture;
    entry.bitmap = null;
    entry.gpuTexture = null;
    if (managed) {
      releaseResource(bitmapRefCounts, bm, r => r.close?.());
      releaseResource(textureRefCounts, tex, r => r.destroy?.());
    } else {
      if (bm && (bitmapRefCounts.get(bm) || 0) === 0) {
        try { bm.close?.(); } catch { /* ignore */ }
      }
      if (tex && (textureRefCounts.get(tex) || 0) === 0) {
        try { tex.destroy?.(); } catch { /* ignore */ }
      }
    }
    try { entry.onEvict?.(entry); } catch { /* ignore */ }
  }

  class PresentationCache {
    constructor({ maxBytes, maxEntries = 32, deviceMemory: dm } = {}) {
      this.maxBytes = resolvePresentationBudget(maxBytes, dm);
      this.maxEntries = maxEntries;
      this.probation = new Map();
      this.protected = new Map();
      this.retiredPinned = new Set();
      this.probationBytes = 0;
      this.protectedBytes = 0;
      this.retiredPinnedBytes = 0;
      this.hits = 0;
      this.misses = 0;
      this.evictions = 0;
    }
    static buildKey({ sourceKey, settingsFingerprint, displayContract }) {
      if (typeof sourceKey !== 'string' || !sourceKey) {
        throw new TypeError('PresentationCache key requires non-empty sourceKey');
      }
      const sTag = typeof settingsFingerprint === 'string'
        ? ['str', settingsFingerprint]
        : ['val', canonicalFingerprint(settingsFingerprint)];
      const dTag = typeof displayContract === 'string'
        ? ['str', displayContract]
        : ['val', canonicalFingerprint(displayContract)];
      return JSON.stringify(['l0-present-v2', sourceKey, sTag, dTag]);
    }
    get bytes() { return this.probationBytes + this.protectedBytes + this.retiredPinnedBytes; }
    get size() { return this.probation.size + this.protected.size; }
    _protectedLimit() { return Math.floor(this.maxBytes * 0.75); }
    _remove(key, dispose = true) {
      let entry = this.probation.get(key);
      if (entry) {
        this.probation.delete(key);
        this.probationBytes = Math.max(0, this.probationBytes - entry.bytes);
      } else {
        entry = this.protected.get(key);
        if (entry) {
          this.protected.delete(key);
          this.protectedBytes = Math.max(0, this.protectedBytes - entry.bytes);
        }
      }
      if (!entry) return false;
      if (dispose) {
        if (entry.pinCount > 0) {
          entry.pendingDispose = true;
          if (!this.retiredPinned.has(entry)) {
            this.retiredPinned.add(entry);
            this.retiredPinnedBytes += entry.bytes;
          }
        } else {
          disposePresentationResources(entry, { managed: true });
        }
      }
      return true;
    }
    _demoteProtectedIfNeeded() {
      const limit = this._protectedLimit();
      while (this.protected.size > 0 && this.protectedBytes > limit) {
        const oldest = this.protected.values().next().value;
        this.protected.delete(oldest.key);
        this.protectedBytes = Math.max(0, this.protectedBytes - oldest.bytes);
        this.probation.set(oldest.key, oldest);
        this.probationBytes += oldest.bytes;
      }
    }
    _evictFor(neededBytes) {
      const evictOne = map => {
        for (const entry of map.values()) {
          if (entry.pinCount > 0) continue;
          this._remove(entry.key, true);
          this.evictions++;
          return true;
        }
        return false;
      };
      while (
        this.size > 0 &&
        (this.bytes + neededBytes > this.maxBytes || this.size >= this.maxEntries)
      ) {
        if (!evictOne(this.probation) && !evictOne(this.protected)) return false;
      }
      return this.bytes + neededBytes <= this.maxBytes && this.size < this.maxEntries;
    }
    adjustEntryBytes(keyOrEntry, deltaBytes) {
      if (!Number.isFinite(deltaBytes) || deltaBytes === 0) return false;
      const delta = Math.floor(deltaBytes);
      const isEntryRef = typeof keyOrEntry === 'object' && keyOrEntry !== null;
      if (isEntryRef && keyOrEntry.disposed) return false;
      const key = isEntryRef ? keyOrEntry.key : keyOrEntry;
      let entry = this.probation.get(key);
      if (entry && (!isEntryRef || entry === keyOrEntry)) {
        const next = Math.max(0, entry.bytes + delta);
        this.probationBytes = Math.max(0, this.probationBytes + (next - entry.bytes));
        entry.bytes = next;
      } else if ((entry = this.protected.get(key)) && (!isEntryRef || entry === keyOrEntry)) {
        const next = Math.max(0, entry.bytes + delta);
        this.protectedBytes = Math.max(0, this.protectedBytes + (next - entry.bytes));
        entry.bytes = next;
        this._demoteProtectedIfNeeded();
      } else {
        for (const retired of this.retiredPinned) {
          if (isEntryRef ? retired === keyOrEntry : retired.key === key) {
            const next = Math.max(0, retired.bytes + delta);
            this.retiredPinnedBytes = Math.max(0, this.retiredPinnedBytes + (next - retired.bytes));
            retired.bytes = next;
            return true;
          }
        }
        return false;
      }
      // Evict other unpinned entries if newly charged packed buffers pushed resident bytes over budget.
      if (this.bytes > this.maxBytes) {
        const evictOther = map => {
          for (const candidate of map.values()) {
            if (candidate === entry || candidate.pinCount > 0) continue;
            this._remove(candidate.key, true);
            this.evictions++;
            return true;
          }
          return false;
        };
        while (this.bytes > this.maxBytes && (evictOther(this.probation) || evictOther(this.protected))) {
          /* evict until within budget */
        }
      }
      // If this entry itself still exceeds maxBytes after evicting others, evict/retire it cleanly.
      if (this.bytes > this.maxBytes) {
        this._remove(entry.key, true);
        this.evictions++;
      }
      return true;
    }
    acquire(keyOrDescriptor) {
      const key = typeof keyOrDescriptor === 'string'
        ? keyOrDescriptor
        : PresentationCache.buildKey(keyOrDescriptor);
      let entry = this.protected.get(key);
      if (entry) {
        this.protected.delete(key);
        this.protected.set(key, entry);
      } else {
        entry = this.probation.get(key);
        if (!entry) {
          this.misses++;
          return null;
        }
        // Promote on repeated hit (2Q-LRU).
        this.probation.delete(key);
        this.probationBytes = Math.max(0, this.probationBytes - entry.bytes);
        this.protected.set(key, entry);
        this.protectedBytes += entry.bytes;
        this._demoteProtectedIfNeeded();
      }
      this.hits++;
      entry.pinCount++;
      let released = false;
      const cacheRef = this;
      return {
        key: entry.key,
        sourceKey: entry.sourceKey,
        displayContract: entry.displayContract,
        deviceGeneration: entry.deviceGeneration,
        displayCopy: entry.displayCopy,
        imageData: entry.imageData,
        pixels: entry.pixels,
        bitmap: entry.bitmap,
        gpuTexture: entry.gpuTexture,
        analysis: entry.analysis,
        analysisKey: entry.analysisKey,
        metadata: entry.metadata,
        get bytes() { return entry.bytes; },
        release() {
          if (released) return;
          released = true;
          entry.pinCount = Math.max(0, entry.pinCount - 1);
          if (entry.pendingDispose && entry.pinCount === 0) {
            if (cacheRef.retiredPinned.delete(entry)) {
              cacheRef.retiredPinnedBytes = Math.max(0, cacheRef.retiredPinnedBytes - entry.bytes);
            }
            disposePresentationResources(entry, { managed: true });
          }
        },
      };
    }
    admit(keyOrDescriptor, payload) {
      if (!payload || typeof payload !== 'object') return false;
      const descriptor = typeof keyOrDescriptor === 'string' ? null : keyOrDescriptor;
      const key = descriptor ? PresentationCache.buildKey(descriptor) : keyOrDescriptor;
      const bytes = presentationEntryBytes(payload);
      if (bytes > this.maxBytes) {
        disposePresentationResources(payload, { managed: false });
        return false;
      }
      // Retain incoming resources BEFORE removing the existing key so identical
      // bitmap/gpuTexture replacements are never closed/destroyed during swap.
      const entry = {
        ...payload,
        key,
        sourceKey: descriptor?.sourceKey ?? payload.sourceKey ?? '',
        displayContract: descriptor?.displayContract ?? payload.displayContract ?? null,
        deviceGeneration: descriptor?.displayContract?.deviceGeneration ?? payload.deviceGeneration ?? 0,
        bytes,
        pinCount: 0,
        pendingDispose: false,
        disposed: false,
      };
      retainEntryResources(entry);
      this._remove(key, true);
      if (!this._evictFor(bytes)) {
        disposePresentationResources(entry, { managed: true });
        return false;
      }
      this.probation.set(key, entry);
      this.probationBytes += bytes;
      try { payload.onAdmit?.(entry); } catch { /* ignore */ }
      return true;
    }
    invalidateSource(sourceKey) {
      let removed = 0;
      for (const map of [this.probation, this.protected]) {
        for (const entry of [...map.values()]) {
          if (entry.sourceKey === sourceKey) {
            if (this._remove(entry.key, true)) removed++;
          }
        }
      }
      return removed;
    }
    invalidateDeviceGeneration(deviceGeneration) {
      let removed = 0;
      for (const map of [this.probation, this.protected]) {
        for (const entry of [...map.values()]) {
          if (entry.gpuTexture && entry.deviceGeneration === deviceGeneration) {
            if (this._remove(entry.key, true)) removed++;
          }
        }
      }
      return removed;
    }
    clear() {
      for (const map of [this.probation, this.protected]) {
        for (const entry of [...map.values()]) this._remove(entry.key, true);
      }
    }
    accountBytes(add) {
      const visit = entry => {
        if (entry.displayCopy?.data) add(entry.displayCopy.data);
        if (entry.imageData?.data) add(entry.imageData.data);
        if (entry.pixels) add(entry.pixels);
        const packed = entry.metadata?.packedCache;
        if (packed?.float16?.imageData?.data) add(packed.float16.imageData.data);
        if (packed?.rgba8?.imageData?.data) add(packed.rgba8.imageData.data);
      };
      for (const map of [this.probation, this.protected]) {
        for (const entry of map.values()) visit(entry);
      }
      for (const entry of this.retiredPinned) visit(entry);
    }
    stats() {
      return {
        entries: this.size,
        probationEntries: this.probation.size,
        protectedEntries: this.protected.size,
        retiredPinnedEntries: this.retiredPinned.size,
        retiredPinnedBytes: this.retiredPinnedBytes,
        bytes: this.bytes,
        maxBytes: this.maxBytes,
        hits: this.hits,
        misses: this.misses,
        evictions: this.evictions,
      };
    }
  }
  PresentationCache.prototype.supportsEntryRefAccounting = true;

  class Cache {
    constructor(engine, budget = 96 * 1024 * 1024) {
      this.engine = engine; this.budget = budget; this.clear();
    }
    clear() { this.source = null; this.settings = []; this.frames = new Map(); this.bytes = 0; }
    trim() {
      // Prefer later checkpoints: slider edits normally change the final operation.
      while (this.bytes > this.budget && this.frames.size) {
        const key = this.frames.keys().next().value;
        this.bytes -= this.frames.get(key).data.byteLength; this.frames.delete(key);
      }
    }
    async render(base, settings, {cancelled = () => false, yieldStage = () => Promise.resolve()} = {}) {
      const sourceKey=this.engine.processing.sourceKey(base);for(const setting of settings)this.engine.processing.assertExecutable(setting);
      if (this.source !== base || this.sourceKey!==sourceKey) { this.clear(); this.source = base;this.sourceKey=sourceKey; }
      let common = 0;
      while (common < settings.length && common < this.settings.length && equal(settings[common], this.settings[common])) common++;
      for (const [key, frame] of this.frames) if (key > common) { this.bytes -= frame.data.byteLength; this.frames.delete(key); }
      this.settings = structuredClone(settings);
      const prefix = Math.max(0, settings.length - 1);
      let completed = 0, current = base, input = base;
      for (const [key, frame] of this.frames) if (key <= prefix && key > completed) { completed = key; current = frame; }
      const reused = completed;
      let computed = 0;
      for (let i = completed; i < settings.length; i++) {
        if (cancelled()) return null;
        if (i === prefix) input = current;
        const cached = this.frames.get(i + 1);
        current = cached || this.engine.render(current, [settings[i]]);
        if (!cached) {
          computed++;
          this.frames.set(i + 1, current); this.bytes += current.data.byteLength; this.trim();
        }
        await yieldStage();
      }
      if (cancelled()) return null;
      return {input, frame: current, stats: {reused, computed, cacheBytes: this.bytes, cacheBudget: this.budget}};
    }
  }

  // F057 is independent of the short-lived render checkpoints above. Persistent
  // keys must identify the content and processing revision, not a live frame ID.
  const emptyUsage=()=>({totalBytes:0,maxBytes:10e9,buckets:{thumbnail:0,preview:0,rawDecode:0},entries:0,serial:0});
  const validBucket=bucket=>{
    if(!['thumbnail','preview','rawDecode'].includes(bucket))throw new RangeError('Unknown cache bucket');
  };
  function cost(payload){
    if(ArrayBuffer.isView(payload)||payload instanceof ArrayBuffer)return payload.byteLength;
    if(typeof Blob==='function'&&payload instanceof Blob)return payload.size;
    if(payload?.encoded?.codec===M8_CODEC_ID&&Number.isSafeInteger(payload.encoded.encodedBytes))return payload.encoded.encodedBytes;
    if(ArrayBuffer.isView(payload?.data))return payload.data.byteLength;
    return new TextEncoder().encode(typeof payload==='string'?payload:JSON.stringify(payload)).byteLength;
  }
  const memory=new Map(),usage=emptyUsage();
  const memoryStore={
    type:'memory',usage,
    info:key=>memory.get(key)?.info,
    read:key=>structuredClone(memory.get(key).payload),
    write(key,info,payload){
      const value=payload===undefined?memory.get(key).payload:structuredClone(payload);
      memory.delete(key);memory.set(key,{info,payload:value});
    },
    remove:key=>memory.delete(key),
    clear:()=>memory.clear(),
    first(prefix){
      const keys=[...memory.keys()].sort();
      const found=keys.find(k=>k>=prefix&&k<=prefix+'\uffff');
      return found?memory.get(found).info:undefined;
    },
    sweep(bucket,visit){
      for(const {info} of memory.values())if((!bucket||info.bucket===bucket)&&!visit(info))break;
    }
  };
  function openDatabase(){
    return new Promise((resolve,reject)=>{
      const request=globalThis.indexedDB.open(name,1);
      let blocked=false;
      request.onupgradeneeded=()=>{
        const db=request.result;
        db.createObjectStore('usage');
        db.createObjectStore('payloads');
        const index=db.createObjectStore('entries',{keyPath:'key'});
        index.createIndex('age','serial');
        index.createIndex('bucket','bucket');
      };
      request.onsuccess=()=>{
        const db=request.result;
        if(blocked){db.close();return;}
        db.onversionchange=()=>{db.close();database=null;};
        resolve(db);
      };
      request.onblocked=()=>{blocked=true;resolve(null);};
      request.onerror=()=>reject(request.error);
    }).catch(()=>null);
  }
  const result=request=>new Promise((resolve,reject)=>{
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });

  // Eviction, recency and counters commit together across windows and workers.
  // Readonly lookups open independent 'readonly' transactions without waiting
  // behind background Fit writes or forcing write-on-read recency updates.
  async function transaction(db,operation,readOnly,storeNames=['usage','entries','payloads']){
    const tx=db.transaction(storeNames,readOnly?'readonly':'readwrite');
    const done=new Promise((resolve,reject)=>{
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(tx.error||new Error('Cache transaction aborted'));
    });
    const hasUsage=storeNames.includes('usage');
    const hasEntries=storeNames.includes('entries');
    const hasPayloads=storeNames.includes('payloads');
    const state=hasUsage?tx.objectStore('usage'):null;
    const entries=hasEntries?tx.objectStore('entries'):null;
    const payloads=hasPayloads?tx.objectStore('payloads'):null;
    try{
      const usage=state?(await result(state.get('current'))||emptyUsage()):emptyUsage();
      const value=await operation({
        type:'indexeddb',usage,
        info:key=>result(entries.get(key)),
        read:key=>result(payloads.get(key)),
        write(key,info,payload){
          if(payload!==undefined)payloads.put(payload,key);
          entries.put(info);
        },
        remove(key){entries.delete(key);payloads.delete(key);},
        clear(){entries.clear();payloads.clear();},
        first:prefix=>result(entries.get(IDBKeyRange.bound(prefix,prefix+'\uffff'))),
        sweep(bucket,visit){
          return new Promise((resolve,reject)=>{
            const request=bucket?entries.index('bucket').openCursor(bucket):entries.index('age').openCursor();
            request.onerror=()=>reject(request.error);
            request.onsuccess=()=>{
              const cursor=request.result;
              if(cursor&&visit(cursor.value))cursor.continue();
              else resolve();
            };
          });
        }
      });
      if(!readOnly&&state)state.put(usage,'current');
      await done;
      return value;
    }catch(error){
      try{tx.abort();}catch{}
      await done.catch(()=>{});
      throw error;
    }
  }

  let database,writeQueue=Promise.resolve();
  // Serialized write path (readwrite transactions never race with each other).
  function runWrite(operation){
    const task=writeQueue.then(async()=>{
      const db=await (database??=openDatabase());
      if(!db)return operation(memoryStore);
      try{return await transaction(db,operation,false,['usage','entries','payloads']);}
      catch(error){
        if(!['SecurityError','InvalidStateError','UnknownError'].includes(error.name))throw error;
        db.close();database=Promise.resolve(null);
        return operation(memoryStore);
      }
    });
    writeQueue=task.catch(()=>{});
    return task;
  }
  // Concurrent readonly path: does NOT wait behind writeQueue (e.g. background 36–58 MiB saveFit writes).
  async function runRead(operation,storeNames=['usage','entries','payloads']){
    const db=await (database??=openDatabase());
    if(!db)return operation(memoryStore);
    try{return await transaction(db,operation,true,storeNames);}
    catch(error){
      if(!['SecurityError','InvalidStateError','UnknownError'].includes(error.name))throw error;
      db.close();database=Promise.resolve(null);
      return operation(memoryStore);
    }
  }

  // Deferred coalesced recency updates: reads record hits here and flush in a
  // single batched metadata-only readwrite transaction instead of blocking reads.
  const pendingTouches=new Map();
  let touchTimer=null;
  let disposedCache=false;
  const TOUCH_BATCH_LIMIT=64;
  const TOUCH_DEFER_MS=250;

  function scheduleTouch(key,expectedWriteSerial){
    if(disposedCache||typeof key!=='string'||!key)return;
    pendingTouches.set(key,expectedWriteSerial);
    if(pendingTouches.size>=TOUCH_BATCH_LIMIT){
      void flushTouches();
    }else if(!touchTimer){
      touchTimer=setTimeout(()=>{
        touchTimer=null;
        void flushTouches();
      },TOUCH_DEFER_MS);
      touchTimer.unref?.();
    }
  }
  async function flushTouches(){
    if(touchTimer){clearTimeout(touchTimer);touchTimer=null;}
    if(!pendingTouches.size||disposedCache)return 0;
    const batch=[...pendingTouches.entries()];
    pendingTouches.clear();
    try{
      return await runWrite(async store=>{
        let updated=0;
        for(const [key,expectedWriteSerial] of batch){
          const entry=await store.info(key);
          if(!entry)continue;
          if(entry.writeSerial!==expectedWriteSerial)continue;
          store.write(key,{...entry,serial:++store.usage.serial});
          updated++;
        }
        return updated;
      });
    }catch{return 0;}
  }

  function charge(usage,entry,sign){
    usage.totalBytes+=sign*entry.bytes;
    usage.buckets[entry.bucket]+=sign*entry.bytes;
    usage.entries+=sign;
  }
  // One channel per database per realm. Local peers are notified synchronously
  // on commit, including in hosts without BroadcastChannel.
  const instancesByDbName=PersistentCache.instancesByDbName??=new Map();
  let group=instancesByDbName.get(name);
  if(!group){
    group={listeners:new Set()};
    instancesByDbName.set(name,group);
    if(typeof BroadcastChannel==='function')try{
      const channel=group.channel=new BroadcastChannel('jspe-preview-cache-v1');
      channel.unref?.();
      channel.onmessage=({data})=>{
        if(data?.type==='invalidate'&&data.name===name)
          for(const receive of group.listeners)receive(data);
      };
    }catch{}
  }
  let revision=0,evictGen=0;
  const MAX_PREFIX_REVISIONS=512;
  const MAX_SAVE_SEQ_ENTRIES=1024;
  let nextPrefixRev=0,prefixRevFloor=0;
  const prefixRevisions=new Map();
  const pendingInvalidations=new Set();
  const pendingClears=new Set();
  const pendingWritesByKey=new Map();
  let nextSaveSeq=0;
  const latestSaveSeq=new Map();
  const presentationCache=new PresentationCache({maxBytes:presentationBudgetBytes,deviceMemory});
  function prefixesOverlap(a,b){
    return a.startsWith(b)||b.startsWith(a);
  }
  function readDurablePrefixEpoch(usage,prefix){
    let maxEpoch=usage.prefixEpochFloor||0;
    const map=usage.prefixEpochs;
    if(map&&typeof map==='object'){
      for(const [invPrefix,invEpoch] of Object.entries(map)){
        if(prefixesOverlap(prefix,invPrefix)&&invEpoch>maxEpoch)maxEpoch=invEpoch;
      }
    }
    return maxEpoch;
  }
  function bumpDurablePrefixEpoch(usage,prefix){
    const seq=(usage.prefixEpochSeq||0)+1;
    usage.prefixEpochSeq=seq;
    const map=usage.prefixEpochs&&typeof usage.prefixEpochs==='object'
      ?usage.prefixEpochs:(usage.prefixEpochs={});
    delete map[prefix];
    map[prefix]=seq;
    const keys=Object.keys(map);
    while(keys.length>MAX_PREFIX_REVISIONS){
      const oldestKey=keys.shift();
      const oldestVal=map[oldestKey];
      delete map[oldestKey];
      if(oldestVal>(usage.prefixEpochFloor||0))usage.prefixEpochFloor=oldestVal;
    }
    return seq;
  }
  function readFitClearEpoch(usage){
    return usage.fitClearEpoch!==undefined?usage.fitClearEpoch:(usage.fitEpoch||0);
  }
  function isDurableLeaseValid(store,lease){
    if(!lease)return true;
    if(store.type!=='indexeddb'||lease.revision!==revision||!isLeasePrefixValid(lease))return false;
    if(typeof lease.durablePrefixEpoch!=='number'||!Number.isFinite(lease.durablePrefixEpoch))return false;
    const currentFitClearEpoch=readFitClearEpoch(store.usage);
    const leaseClearEpoch=lease.fitClearEpoch!==undefined?lease.fitClearEpoch:(lease.fitEpoch??lease.epoch);
    if(leaseClearEpoch!==currentFitClearEpoch)return false;
    if(lease.prefix&&readDurablePrefixEpoch(store.usage,lease.prefix)>lease.durablePrefixEpoch)return false;
    return true;
  }
  async function waitPendingClears(){
    while(pendingClears.size){
      await Promise.allSettled([...pendingClears]);
    }
  }
  function maxInvalidationRevFor(prefix){
    let maxRev=prefixRevFloor;
    for(const [invPrefix,invRev] of prefixRevisions){
      if(prefixesOverlap(prefix,invPrefix)&&invRev>maxRev)maxRev=invRev;
    }
    return maxRev;
  }
  function isLeasePrefixValid(lease){
    if(!lease?.prefix||lease.prefixRevision===undefined)return true;
    return maxInvalidationRevFor(lease.prefix)<=lease.prefixRevision;
  }
  function hasPendingInvalidation(target){
    for(const inv of pendingInvalidations){
      if(prefixesOverlap(target,inv.prefix))return true;
    }
    return false;
  }
  async function waitPendingInvalidations(target){
    for(;;){
      const waiting=[];
      for(const inv of pendingInvalidations){
        if(prefixesOverlap(target,inv.prefix))waiting.push(inv.promise);
      }
      if(!waiting.length)return;
      await Promise.allSettled(waiting);
    }
  }
  async function waitPendingWritesForKey(key){
    for(;;){
      const set=pendingWritesByKey.get(key);
      if(!set||!set.size)return;
      await Promise.allSettled([...set]);
    }
  }
  function invalidate({bucket,prefix,reset}){
    evictGen++;
    if(bucket&&bucket!=='preview')return;
    if(reset){
      revision++;
      presentationCache.clear();
    }
    if(prefix){
      const rev=++nextPrefixRev;
      prefixRevisions.delete(prefix);
      prefixRevisions.set(prefix,rev);
      while(prefixRevisions.size>MAX_PREFIX_REVISIONS){
        const oldestKey=prefixRevisions.keys().next().value;
        const oldestRev=prefixRevisions.get(oldestKey);
        prefixRevisions.delete(oldestKey);
        if(oldestRev>prefixRevFloor)prefixRevFloor=oldestRev;
      }
      for(const p of [...fits.keys()]){
        if(prefixesOverlap(p,prefix))fits.delete(p);
      }
    }else{
      fits.clear();
      presentationCache.clear();
    }
  }
  group.listeners.add(invalidate);
  function publish(change,includeSelf=true){
    const message={type:'invalidate',name,...change};
    for(const receive of group.listeners)if(includeSelf||receive!==invalidate)receive(message);
    try{group.channel?.postMessage(message);}catch{/* The owner may have closed during commit. */}
  }
  function dispose(){
    disposedCache=true;
    if(touchTimer){clearTimeout(touchTimer);touchTimer=null;}
    pendingTouches.clear();
    presentationCache.clear();
    if(!group.listeners.delete(invalidate))return;
    invalidate({reset:true});
    if(!group.listeners.size){
      group.channel?.close();
      instancesByDbName.delete(name);
    }
    database?.then(db=>db?.close?.());
  }
  async function evict(store,clear=false,bucket){
    evictGen++;
    const {usage}=store,before=usage.totalBytes;
    const needed=()=>clear?usage.entries>0:usage.totalBytes>usage.maxBytes;
    if(needed())await store.sweep(bucket,entry=>{
      forgetFit(entry.key);
      store.remove(entry.key);
      charge(usage,entry,-1);
      return needed();
    });
    return before-usage.totalBytes;
  }
  const stats=()=>writeQueue.then(()=>runRead(({usage:{serial,fitEpoch,fitClearEpoch,prefixEpochs,prefixEpochSeq,prefixEpochFloor,...stats},type})=>({...structuredClone(stats),storageType:type}),['usage']));
  async function setMaxBytes(bytes){
    fits.clear();
    const {limit,removed}=await runWrite(async store=>{
      if(!Number.isFinite(bytes))throw new RangeError('Invalid cache budget');
      // Decimal GB, matching v5 diskCacheMaxGB (0.4 to 100).
      store.usage.maxBytes=Math.max(400e6,Math.min(100e9,Math.floor(bytes)));
      return {limit:store.usage.maxBytes,removed:await evict(store)};
    });
    if(removed)publish({bucket:'preview'});
    return limit;
  }
  const clearEntries=bucket=>{
    const op=runWrite(store=>{
      const prevFitEpoch=store.usage.fitEpoch||0;
      const prevFitClearEpoch=readFitClearEpoch(store.usage);
      if(!bucket||bucket==='preview'){
        store.usage.fitEpoch=prevFitEpoch+1;
        store.usage.fitClearEpoch=prevFitClearEpoch+1;
      }
      if(bucket===undefined){
        const {totalBytes,maxBytes}=store.usage;
        store.clear();
        delete store.usage.prefixEpochs;
        delete store.usage.prefixEpochSeq;
        delete store.usage.prefixEpochFloor;
        Object.assign(store.usage,emptyUsage(),{maxBytes,fitEpoch:prevFitEpoch+1,fitClearEpoch:prevFitClearEpoch+1});
        return totalBytes;
      }
      validBucket(bucket);
      return evict(store,true,bucket);
    });
    pendingClears.add(op);
    op.finally(()=>{pendingClears.delete(op);}).catch(()=>{});
    return op;
  };
  async function clear(bucket) {
    evictGen++;
    pendingTouches.clear();
    if(!bucket||bucket==='preview'){
      revision++;fits.clear();presentationCache.clear();
      if(!bucket)try{globalThis.localStorage?.removeItem('jspe-source-meta-v1');}catch{}
    }
    const bytes=await clearEntries(bucket);
    publish({bucket,reset:true},false);
    if(bucket===undefined)await onClear?.();
    return bytes;
  }
  async function put(key,payload,{bucket='preview',bytes,lease,token,saveSeq}={}){
    let changed=false;
    const op=runWrite(async store=>{
      if(lease&&!isDurableLeaseValid(store,lease))return false;
      if(saveSeq!==undefined&&latestSaveSeq.get(key)!==saveSeq)return false;
      validBucket(bucket);
      if(typeof key!=='string'||!key||payload===undefined)throw new TypeError('Cache key and payload required');
      bytes??=cost(payload);
      if(!Number.isSafeInteger(bytes)||bytes<0)throw new RangeError('Invalid cache size');
      const {usage}=store;
      if(bytes>usage.maxBytes||store.type==='memory'&&bucket==='rawDecode'&&bytes>16*1024*1024)return false;
      const previous=await store.info(key);
      if(token?.valid===false||(saveSeq!==undefined&&latestSaveSeq.get(key)!==saveSeq)||
        (lease&&!isDurableLeaseValid(store,lease)))return false;
      const info={key,bucket,bytes,serial:++usage.serial,writeSerial:usage.serial};
      if(previous)evictGen++;
      forgetFit(key);
      pendingTouches.delete(key);
      store.write(key,info,payload);
      if(previous)charge(usage,previous,-1);
      charge(usage,info,1);
      changed=!!(await evict(store))||!!previous&&key.startsWith('scene-fit-v1|');
      return true;
    });
    if(typeof key==='string'&&key){
      let set=pendingWritesByKey.get(key);
      if(!set){set=new Set();pendingWritesByKey.set(key,set);}
      set.add(op);
      op.finally(()=>{
        set.delete(op);
        if(!set.size&&pendingWritesByKey.get(key)===set)pendingWritesByKey.delete(key);
      }).catch(()=>{});
    }
    const saved=await op;
    if(saved&&changed)publish({bucket:'preview'},false);
    return saved;
  }
  const get=async key=>{
    if(typeof key!=='string'||!key)return undefined;
    // Preserve ordering behind queued clears and same-key writes without blocking unrelated reads behind saveFit.
    await waitPendingClears();
    await waitPendingWritesForKey(key);
    if(key.startsWith('scene-fit-v1|'))await waitPendingInvalidations(key);
    if(pendingClears.size)await waitPendingClears();
    const hit=await runRead(async store=>{
      const entry=await store.info(key);
      if(!entry)return undefined;
      return {writeSerial:entry.writeSerial,value:await store.read(key)};
    },['entries','payloads']);
    if(!hit)return undefined;
    scheduleTouch(key,hit.writeSerial);
    return hit.value;
  };
  const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
  // Content and recipe select a range. Verify the producer-derived grid,
  // camera contract and geometry against the suffix before using the pixels.
  const fitKey=(prefix,header)=>prefix+JSON.stringify(header);
  // Fit pixels are shared read-only. Headers are rebound to each new generation.
  const fitBudget=resolveFitBudget({deviceMemory,maxFitEntries,maxFitBytes:maxFitBytesOption});
  const fits=new Map(),hashes=new WeakMap(),maxEntries=fitBudget.maxEntries,maxFitBytes=fitBudget.maxBytes;
  async function invalidatePrefix(prefix){
    if(typeof prefix!=='string'||!prefix.startsWith('scene-fit-v1|')||!prefix.endsWith('|'))throw new TypeError('Invalid Fit prefix');
    invalidate({prefix});
    const op=runWrite(async store=>{
      // Keep incrementing legacy usage.fitEpoch on prefix invalidation so mixed-version tabs
      // running older builds are fenced in IndexedDB, while initializing separate fitClearEpoch
      // and bumping durable per-prefix generation so unrelated new-version concurrent saveFit
      // leases remain valid.
      if(store.usage.fitClearEpoch===undefined)store.usage.fitClearEpoch=store.usage.fitEpoch||0;
      store.usage.fitEpoch=(store.usage.fitEpoch||0)+1;
      bumpDurablePrefixEpoch(store.usage,prefix);
      for(let entry; (entry=await store.first(prefix)); ){
        pendingTouches.delete(entry.key);
        store.remove(entry.key);
        charge(store.usage,entry,-1);
      }
    });
    const marker={prefix,promise:op};
    pendingInvalidations.add(marker);
    try{await op;}finally{pendingInvalidations.delete(marker);}
    publish({bucket:'preview',prefix});
  }
  function forgetFit(key){
    for(const prefix of [...fits.keys()])if(key.startsWith(prefix)||prefix.startsWith(key))fits.delete(prefix);
  }
  function validFit(header,data){
    const {width,height}=header?.grid??{};
    return data instanceof Float32Array&&[width,height].every(n=>Number.isInteger(n)&&n>0&&n<=2400)&&
      data.length===width*height*4;
  }
  function rememberFit(lease,key,header,data,hash,saveSeq){
    if(!lease||lease.revision!==revision||!isLeasePrefixValid(lease)||hasPendingInvalidation(lease.prefix)||!validFit(header,data))return;
    if(saveSeq!==undefined&&latestSaveSeq.get(key)!==saveSeq)return;
    hashes.set(data,hash);
    const bytes=data.buffer.byteLength;
    // Enforce configured RAM budget strictly (including 58 MiB ceiling on 4 GiB devices).
    if(bytes>2400*2400*16||bytes>maxFitBytes)return;
    fits.delete(lease.prefix);
    let total=bytes;
    for(const entry of fits.values())total+=entry.bytes;
    while(fits.size&&(fits.size>=maxEntries||total>maxFitBytes)){
      const oldest=fits.values().next().value;
      total-=oldest.bytes;fits.delete(oldest.prefix);
    }
    fits.set(lease.prefix,{...lease,key,header:structuredClone(header),data,hash,bytes});
  }
  async function lookupFit(identity,start=revision){
    const prefix='scene-fit-v1|'+JSON.stringify(identity)+'|';
    try{
      if(start!==revision)return {};
      // Wait for any overlapping in-flight invalidation BEFORE checking RAM or IDB.
      await waitPendingInvalidations(prefix);
      if(start!==revision)return {};
      const entry=fits.get(prefix);
      if(entry){
        fits.delete(prefix);
        if(entry.revision===revision&&isLeasePrefixValid(entry)&&validFit(entry.header,entry.data)){
          fits.set(prefix,entry);
          const epoch=entry.fitEpoch??entry.epoch??0;
          const fitClearEpoch=entry.fitClearEpoch??epoch;
          const durablePrefixEpoch=entry.durablePrefixEpoch??0;
          return {lease:{prefix,epoch,fitEpoch:epoch,fitClearEpoch,durablePrefixEpoch,revision:start,prefixRevision:entry.prefixRevision},header:structuredClone(entry.header),data:entry.data,hash:entry.hash};
        }
      }
      // Concurrent readonly IDB lookup (never blocks behind unrelated background saveFit writes
      // and never opens a readwrite transaction on the read path).
      const record=await runRead(async store=>{
        if(store.type!=='indexeddb'||start!==revision)return;
        const epoch=store.usage.fitEpoch||0;
        const fitClearEpoch=readFitClearEpoch(store.usage);
        const durablePrefixEpoch=readDurablePrefixEpoch(store.usage,prefix);
        const lease={prefix,epoch,fitEpoch:epoch,fitClearEpoch,durablePrefixEpoch,revision:start,prefixRevision:nextPrefixRev};
        const info=await store.first(prefix);
        if(!info)return {lease};
        return {lease,key:info.key,writeSerial:info.writeSerial,value:await store.read(info.key)};
      },['usage','entries','payloads']);
      if(!record||start!==revision||!isLeasePrefixValid(record.lease))return {};
      const {lease,key,value,writeSerial}=record;
      if(value){
        const {header,hash}=value;
        let data=value.data;
        // Seamless M8 compressed Fit decoding + full backward compatibility with legacy raw entries.
        if(!data&&value.encoded?.codec===M8_CODEC_ID){
          try{data=decodeFitPixels(value.encoded);}catch{data=null;}
        }
        const beforeHash=evictGen;
        if(header&&key===fitKey(prefix,header)&&validFit(header,data)&&
          hash===await digest(data)&&start===revision&&isLeasePrefixValid(lease)){
          // Check the actual write, even if another window's notification
          // hasn't arrived. A recency touch only changes serial.
          const checking=evictGen;
          const current=await runRead(async store=>{
            if(store.type!=='indexeddb'||readFitClearEpoch(store.usage)!==lease.fitClearEpoch)return false;
            if(readDurablePrefixEpoch(store.usage,prefix)>(lease.durablePrefixEpoch??0))return false;
            const info=await store.info(key);
            return !!info&&info.writeSerial===writeSerial;
          },['usage','entries']);
          if(!current||checking!==evictGen||start!==revision||!isLeasePrefixValid(lease))return {};
          scheduleTouch(key,writeSerial);
          if(beforeHash===evictGen)rememberFit(lease,key,header,data,hash);
          return {lease,header,data,hash};
        }
      }
      return {lease};
    }catch{return {};}
  }
  async function saveFit(lease,header,data,token){
    if(!lease||lease.revision!==revision||token?.valid===false||!isLeasePrefixValid(lease))return false;
    try{
      const key=fitKey(lease.prefix,header);
      // Allocate monotonic per-key sequence BEFORE async SHA-256 so an earlier saveFit
      // whose digest resolves late can NEVER overwrite a newer saveFit.
      const saveSeq=++nextSaveSeq;
      latestSaveSeq.delete(key);
      latestSaveSeq.set(key,saveSeq);
      while(latestSaveSeq.size>MAX_SAVE_SEQ_ENTRIES){
        latestSaveSeq.delete(latestSaveSeq.keys().next().value);
      }
      const hash=await digest(data);
      if(token?.valid===false||latestSaveSeq.get(key)!==saveSeq||lease.revision!==revision||!isLeasePrefixValid(lease))return false;
      const encoded=encodeFitPixels(data);
      const useCompressed=encoded.mode!=='f32-raw'&&encoded.encodedBytes<data.byteLength;
      const rawPayloadData=useCompressed?null:tightFloat32Copy(data);
      const payload=useCompressed?{header,encoded,hash}:{header,data:rawPayloadData,hash};
      const payloadBytes=useCompressed?encoded.encodedBytes:data.byteLength;
      const saved=await put(key,payload,{lease,token,saveSeq,bytes:payloadBytes+2*key.length});
      if(!saved||token?.valid===false||latestSaveSeq.get(key)!==saveSeq||lease.revision!==revision||!isLeasePrefixValid(lease))return false;
      rememberFit(lease,key,header,data,hash,saveSeq);
      return true;
    }catch{return false;}
  }
  return {
    Cache,PersistentCache,PresentationCache,presentationCache,
    canonicalFingerprint,exactHalfBits,halfBitsToFloat32Bits,encodeFitPixels,decodeFitPixels,
    name,equal,stats,setMaxBytes,clear,dispose,invalidatePrefix,put,get,lookupFit,saveFit,flushTouches,
    hashOf:data=>hashes.get(data),
    get revision(){return revision;},
    get fitBudget(){return {...fitBudget};},
    accountFits(add){
      for(const entry of fits.values())add(entry.data);
      presentationCache.accountBytes(add);
    }
  };
});
