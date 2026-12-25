import { unzlibSync } from './vendor/export-codecs/fflate/esm/browser.js';

export const LINEAR_DNG_DECODER_ID = 'linear-dng-direct';
export const LINEAR_DNG_DECODER_VERSION = 'linear-dng-direct-v1';
export const MAX_RETAINED_BYTES = 512 * 1024 * 1024;
export const MAX_PIXELS = 250_000_000;

// Bradford D65 -> D50 chromatic adaptation (matches export-color.js)
const ADAPTATION_D65_TO_D50 = [
  [1.0479297925449969, 0.022946870601609652, -0.05019226628920524],
  [0.02962780877005599, 0.9904344267538799, -0.017073799063418826],
  [-0.009243058152591178, 0.015055144896577895, 0.7518742814281371],
];
// Bradford cone response matrix & inverse for arbitrary white-point adaptation
const BRADFORD = [
  [0.8951, 0.2664, -0.1614],
  [-0.7502, 1.7135, 0.0367],
  [0.0389, -0.0685, 1.0296],
];
const XYZ_DWG = [
  [0.70062239, 0.14877482, 0.10105872],
  [0.27411851, 0.87363190, -0.14775041],
  [-0.09896291, -0.13789533, 1.32591599],
];
const XYZ_SRGB = [
  [0.41239079926595934, 0.357584339383878, 0.1804807884018343],
  [0.21263900587151027, 0.715168678767756, 0.07219231536073371],
  [0.01933081871559185, 0.11919477979462598, 0.9505321522496607],
];
const WHITE_D50 = [0.96422, 1.0, 0.82521];
const WHITE_D65 = [0.9504559270516717, 1.0, 1.0890577507598784];

function multiply3(a, b) {
  return a.map(row => b[0].map((_, j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]));
}
function transform3(v, m) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}
function inverse3(m) {
  const [a, b, c] = m[0], [d, e, f] = m[1], [g, h, i] = m[2];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-18) return null;
  return [
    [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

const ADAPTATION_D50_TO_D65 = inverse3(ADAPTATION_D65_TO_D50);
const INV_BRADFORD = inverse3(BRADFORD);
const INV_XYZ_DWG = inverse3(XYZ_DWG);
const INV_XYZ_SRGB = inverse3(XYZ_SRGB);

function bradfordAdapt(srcWhite, dstWhite) {
  const s = transform3(srcWhite, BRADFORD);
  const d = transform3(dstWhite, BRADFORD);
  if (s.some(v => !Number.isFinite(v) || Math.abs(v) < 1e-12)) return null;
  const diag = [
    [d[0] / s[0], 0, 0],
    [0, d[1] / s[1], 0],
    [0, 0, d[2] / s[2]],
  ];
  return multiply3(INV_BRADFORD, multiply3(diag, BRADFORD));
}

function fail(code, message) {
  return Object.assign(Error(message), { code });
}

export function formatRawDecodeError(error, wasmModule = null) {
  const fallback = 'RAW decoding failed (unsupported or corrupted RAW format)';
  if (error == null) return { message: fallback, code: 'DECODE_FAILED' };
  const code = typeof error === 'object' && typeof error.code === 'string' && error.code ? error.code : 'DECODE_FAILED';
  if (typeof error === 'string') {
    const trimmed = error.trim();
    return { message: trimmed && trimmed !== '[object Object]' ? trimmed : fallback, code };
  }
  if (typeof error === 'number') {
    return { message: 'RAW decoder native exception (unsupported or corrupted RAW format)', code };
  }
  if (typeof error === 'object') {
    if (typeof error.message === 'string') {
      const trimmed = error.message.trim();
      if (trimmed && trimmed !== '[object Object]') return { message: trimmed, code };
    }
    if (typeof error.excPtr === 'number') {
      if (typeof wasmModule?.getExceptionMessage === 'function') {
        try {
          const info = wasmModule.getExceptionMessage(error.excPtr);
          const detail = Array.isArray(info) ? info.filter(Boolean).join(': ') : String(info || '');
          if (detail && detail !== '[object Object]') return { message: `RAW decoder error: ${detail}`, code };
        } catch { /* Fall back to generic native exception message. */ }
      }
      return { message: 'RAW decoder native exception (unsupported or corrupted RAW format)', code };
    }
    try {
      const text = String(error);
      if (text && text !== '[object Object]') return { message: text, code };
    } catch { /* Ignore hostile toString. */ }
    const ctor = error.constructor?.name;
    if (ctor && ctor !== 'Object') return { message: `RAW decoding failed (${ctor})`, code };
  }
  return { message: fallback, code };
}

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
const ORIENTATION_TO_FLIP = { 1: 0, 2: 1, 3: 3, 4: 2, 5: 4, 6: 6, 7: 7, 8: 5 };

function readTagValues(view, bytes, le, type, count, valuePos) {
  const elemSize = TYPE_SIZE[type];
  if (!elemSize || count < 1) return null;
  const totalBytes = count * elemSize;
  if (!Number.isSafeInteger(totalBytes) || totalBytes > bytes.byteLength) return null;
  const start = totalBytes <= 4 ? valuePos : view.getUint32(valuePos, le);
  if (start < 0 || start + totalBytes > bytes.byteLength) return null;
  if (type === 2) {
    const raw = bytes.subarray(start, start + count);
    let end = raw.indexOf(0);
    if (end < 0) end = raw.length;
    let text = '';
    for (let i = 0; i < end; i++) {
      const ch = raw[i];
      if (ch >= 32 && ch < 127) text += String.fromCharCode(ch);
    }
    return text.trim();
  }
  if (type === 1 || type === 7) return Array.from(bytes.subarray(start, start + count));
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const at = start + i * elemSize;
    switch (type) {
      case 3: out[i] = view.getUint16(at, le); break;
      case 4:
      case 13: out[i] = view.getUint32(at, le); break;
      case 5: {
        const num = view.getUint32(at, le), den = view.getUint32(at + 4, le);
        out[i] = den ? num / den : NaN;
        break;
      }
      case 6: out[i] = view.getInt8(at); break;
      case 8: out[i] = view.getInt16(at, le); break;
      case 9: out[i] = view.getInt32(at, le); break;
      case 10: {
        const num = view.getInt32(at, le), den = view.getInt32(at + 4, le);
        out[i] = den ? num / den : NaN;
        break;
      }
      case 11: out[i] = view.getFloat32(at, le); break;
      case 12: out[i] = view.getFloat64(at, le); break;
      default: return null;
    }
  }
  return out;
}

function parseIfd(view, bytes, le, offset) {
  if (!Number.isSafeInteger(offset) || offset < 8 || offset + 2 > bytes.byteLength) return null;
  const entryCount = view.getUint16(offset, le);
  const end = offset + 2 + entryCount * 12;
  if (entryCount > 2048 || end + 4 > bytes.byteLength) return null;
  const tags = new Map();
  for (let pos = offset + 2; pos < end; pos += 12) {
    const id = view.getUint16(pos, le);
    const type = view.getUint16(pos + 2, le);
    const count = view.getUint32(pos + 4, le);
    const values = readTagValues(view, bytes, le, type, count, pos + 8);
    if (values !== null) tags.set(id, { type, count, values });
  }
  const nextIfd = view.getUint32(end, le);
  return { offset, tags, nextIfd };
}

function num1(tags, id, fallback = undefined) {
  const entry = tags.get(id);
  if (!entry || !Array.isArray(entry.values) || !entry.values.length) return fallback;
  const v = entry.values[0];
  return Number.isFinite(v) ? v : fallback;
}
function nums(tags, id) {
  const entry = tags.get(id);
  return entry && Array.isArray(entry.values) ? entry.values : null;
}
function strTag(tags, id) {
  const entry = tags.get(id);
  return entry && typeof entry.values === 'string' && entry.values ? entry.values : '';
}
function matrix3Tag(tags, id) {
  const v = nums(tags, id);
  if (!v || v.length !== 9 || !v.every(Number.isFinite)) return null;
  return [
    [v[0], v[1], v[2]],
    [v[3], v[4], v[5]],
    [v[6], v[7], v[8]],
  ];
}
function tripleLevel(tags, id, fallback) {
  const v = nums(tags, id);
  if (!v || !v.length || !v.every(Number.isFinite)) return [fallback, fallback, fallback];
  if (v.length === 1) return [v[0], v[0], v[0]];
  if (v.length >= 3) return [v[0], v[1], v[2]];
  return [v[0], v[0], v[0]];
}

/**
 * Inspect bytes to determine if they are a supported LinearRaw DNG
 * (PhotometricInterpretation = 34892, 3-channel chunky, 16-bit uint or 32-bit float,
 * Compression = none or deflate, Predictor = 1/2/3).
 *
 * Returns null for non-DNGs, Bayer/CFA DNGs (32803), or LinearRaw DNGs using
 * unsupported encodings (so LibRaw handles them untouched).
 * Throws a descriptive Error with code 'DECODE_FAILED' if a matching LinearRaw DNG
 * has corrupted dimensions, offsets, or byte counts.
 */
export function inspectLinearDng(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 8) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bom = view.getUint16(0, false);
  const le = bom === 0x4949;
  if (!le && bom !== 0x4d4d) return null;
  if (view.getUint16(2, le) !== 42) return null;
  const ifd0Offset = view.getUint32(4, le);
  const ifd0 = parseIfd(view, bytes, le, ifd0Offset);
  if (!ifd0) return null;

  const ifds = [];
  const visited = new Set();
  const queue = [ifd0];
  while (queue.length && ifds.length < 32) {
    const current = queue.shift();
    if (!current || visited.has(current.offset)) continue;
    visited.add(current.offset);
    ifds.push(current);
    const sub = nums(current.tags, 330);
    if (sub) {
      for (const off of sub) {
        if (off && !visited.has(off) && queue.length + ifds.length < 64) {
          const parsed = parseIfd(view, bytes, le, off);
          if (parsed) queue.push(parsed);
        }
      }
    }
    if (current.nextIfd && !visited.has(current.nextIfd) && queue.length + ifds.length < 64) {
      const next = parseIfd(view, bytes, le, current.nextIfd);
      if (next) queue.push(next);
    }
  }

  // Must be a DNG (Tag 50706 DNGVersion present)
  let dngVersionArr = null;
  for (const ifd of ifds) {
    const v = nums(ifd.tags, 50706);
    if (v && v.length === 4 && v.every(n => Number.isInteger(n) && n >= 0 && n <= 255)) {
      dngVersionArr = v;
      break;
    }
  }
  if (!dngVersionArr) return null;

  // Reject if ANY primary image IFD (NewSubfileType bit 0 == 0) is not LinearRaw (e.g. CFA 32803)
  for (const ifd of ifds) {
    if ((num1(ifd.tags, 254, 0) & 1) === 0) {
      const photometric = num1(ifd.tags, 262);
      if (photometric !== undefined ? photometric !== 34892 : (ifd.tags.has(273) || ifd.tags.has(324))) {
        return null;
      }
    }
  }

  // Locate primary full-resolution LinearRaw IFD (PhotometricInterpretation = 34892)
  const linearCandidates = ifds.filter(ifd => num1(ifd.tags, 262) === 34892);
  if (!linearCandidates.length) return null;

  const primaryCandidates = linearCandidates.filter(ifd => (num1(ifd.tags, 254, 0) & 1) === 0);
  if (ifds.length > 1 && !primaryCandidates.length) return null;
  const pool = primaryCandidates.length ? primaryCandidates : linearCandidates;
  pool.sort((a, b) => (num1(b.tags, 256, 0) * num1(b.tags, 257, 0)) - (num1(a.tags, 256, 0) * num1(a.tags, 257, 0)));
  const imageIfd = pool[0];

  // Merge tags: image IFD overrides IFD0
  const merged = new Map(ifd0.tags);
  for (const [id, entry] of imageIfd.tags) merged.set(id, entry);

  // Hand off LinearizationTable (50712) and BlackLevelDeltaH/V (50715/50716) to LibRaw
  if (merged.has(50712) || merged.has(50715) || merged.has(50716)) return null;

  const samplesPerPixel = num1(merged, 277, 1);
  const planarConfig = num1(merged, 284, 1);
  const compression = num1(merged, 259, 1);
  const bpsArr = nums(merged, 258);
  const sfArr = nums(merged, 339) || [1, 1, 1];
  const predictor = num1(merged, 317, 1);

  if (samplesPerPixel !== 3 || planarConfig !== 1) return null;
  if (![1, 8, 32946].includes(compression)) return null;
  if (!bpsArr || bpsArr.length !== 3 || bpsArr[0] !== bpsArr[1] || bpsArr[0] !== bpsArr[2]) return null;
  const bitsPerSample = bpsArr[0];
  if (bitsPerSample !== 16 && bitsPerSample !== 32) return null;
  const sampleFormat = sfArr.length === 1 ? sfArr[0] : (sfArr.length === 3 && sfArr[0] === sfArr[1] && sfArr[0] === sfArr[2] ? sfArr[0] : -1);
  if (bitsPerSample === 16 && sampleFormat !== 1) return null;
  if (bitsPerSample === 32 && sampleFormat !== 3) return null;
  if (bitsPerSample === 16 && predictor !== 1 && predictor !== 2) return null;
  if (bitsPerSample === 32 && predictor !== 1 && predictor !== 3) return null;

  // Now we own this LinearRaw DNG — validate dimensions and storage strictly
  const width = num1(merged, 256);
  const height = num1(merged, 257);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS) {
    throw fail('DECODE_FAILED', `Invalid Linear DNG dimensions: ${width}x${height}`);
  }

  const bytesPerSample = bitsPerSample / 8;
  let layout;
  const stripOffsets = nums(imageIfd.tags, 273);
  const stripByteCounts = nums(imageIfd.tags, 279);
  const tileOffsets = nums(imageIfd.tags, 324);
  const tileByteCounts = nums(imageIfd.tags, 325);

  if (stripOffsets && stripByteCounts) {
    const rowsPerStrip = Math.min(height, num1(imageIfd.tags, 278, height));
    if (!Number.isSafeInteger(rowsPerStrip) || rowsPerStrip < 1) {
      throw fail('DECODE_FAILED', 'Invalid Linear DNG RowsPerStrip');
    }
    const expectedStrips = Math.ceil(height / rowsPerStrip);
    if (stripOffsets.length !== expectedStrips || stripByteCounts.length !== expectedStrips) {
      throw fail('DECODE_FAILED', `Linear DNG strip table length mismatch (${stripOffsets.length}/${stripByteCounts.length} vs ${expectedStrips})`);
    }
    for (let i = 0; i < expectedStrips; i++) {
      const off = stripOffsets[i], cnt = stripByteCounts[i];
      if (!Number.isSafeInteger(off) || !Number.isSafeInteger(cnt) || off < 0 || cnt <= 0 || off + cnt > bytes.byteLength) {
        throw fail('DECODE_FAILED', `Linear DNG strip ${i} out of bounds`);
      }
      if (compression === 1) {
        const expected = Math.min(rowsPerStrip, height - i * rowsPerStrip) * width * 3 * bytesPerSample;
        if (cnt !== expected) {
          throw fail('DECODE_FAILED', `Linear DNG uncompressed strip ${i} size mismatch (${cnt} vs ${expected})`);
        }
      }
    }
    layout = { kind: 'strips', rowsPerStrip, offsets: stripOffsets, byteCounts: stripByteCounts };
  } else if (tileOffsets && tileByteCounts) {
    const tileWidth = num1(imageIfd.tags, 322);
    const tileLength = num1(imageIfd.tags, 323);
    if (
      !Number.isSafeInteger(tileWidth) || !Number.isSafeInteger(tileLength) ||
      tileWidth < 1 || tileLength < 1 ||
      tileWidth > 65536 || tileLength > 65536
    ) {
      throw fail('DECODE_FAILED', `Invalid Linear DNG tile dimensions: ${tileWidth}x${tileLength}`);
    }
    const tileUncompressedBytes = tileWidth * tileLength * 3 * bytesPerSample;
    if (!Number.isSafeInteger(tileUncompressedBytes) || tileUncompressedBytes > MAX_RETAINED_BYTES) {
      throw fail('DECODE_FAILED', `Linear DNG tile size exceeds memory budget (${tileWidth}x${tileLength})`);
    }
    const tilesAcross = Math.ceil(width / tileWidth);
    const tilesDown = Math.ceil(height / tileLength);
    const expectedTiles = tilesAcross * tilesDown;
    if (tileOffsets.length !== expectedTiles || tileByteCounts.length !== expectedTiles) {
      throw fail('DECODE_FAILED', `Linear DNG tile table length mismatch (${tileOffsets.length}/${tileByteCounts.length} vs ${expectedTiles})`);
    }
    for (let i = 0; i < expectedTiles; i++) {
      const off = tileOffsets[i], cnt = tileByteCounts[i];
      if (!Number.isSafeInteger(off) || !Number.isSafeInteger(cnt) || off < 0 || cnt <= 0 || off + cnt > bytes.byteLength) {
        throw fail('DECODE_FAILED', `Linear DNG tile ${i} out of bounds`);
      }
      if (compression === 1 && cnt !== tileUncompressedBytes) {
        throw fail('DECODE_FAILED', `Linear DNG uncompressed tile ${i} size mismatch (${cnt} vs ${tileUncompressedBytes})`);
      }
    }
    layout = { kind: 'tiles', tileWidth, tileLength, tilesAcross, tilesDown, offsets: tileOffsets, byteCounts: tileByteCounts };
  } else {
    throw fail('DECODE_FAILED', 'Linear DNG is missing strip or tile data offsets');
  }

  // ActiveArea (Tag 50829): [top, left, bottom, right]
  let activeTop = 0, activeLeft = 0, activeBottom = height, activeRight = width;
  const activeTag = nums(imageIfd.tags, 50829);
  if (activeTag && activeTag.length === 4 && activeTag.every(Number.isSafeInteger)) {
    const [t, l, b, r] = activeTag;
    if (t >= 0 && l >= 0 && b > t && r > l && b <= height && r <= width) {
      activeTop = t; activeLeft = l; activeBottom = b; activeRight = r;
    }
  }
  const activeWidth = activeRight - activeLeft;
  const activeHeight = activeBottom - activeTop;

  const orientation = num1(merged, 274, 1);
  const flip = ORIENTATION_TO_FLIP[orientation] ?? 0;
  const swap = flip >= 4;
  const displayWidth = swap ? activeHeight : activeWidth;
  const displayHeight = swap ? activeWidth : activeHeight;

  const blackLevel = tripleLevel(merged, 50714, 0);
  const whiteLevel = tripleLevel(merged, 50717, bitsPerSample === 32 ? 1 : 65535);
  for (let c = 0; c < 3; c++) {
    if (!Number.isFinite(blackLevel[c]) || !Number.isFinite(whiteLevel[c]) || whiteLevel[c] <= blackLevel[c]) {
      throw fail('DECODE_FAILED', 'Invalid Linear DNG BlackLevel/WhiteLevel');
    }
  }

  const neutralTag = nums(merged, 50728);
  const asShotNeutral = neutralTag && neutralTag.length >= 3 && neutralTag.slice(0, 3).every(v => Number.isFinite(v) && v > 0)
    ? [neutralTag[0], neutralTag[1], neutralTag[2]]
    : [1, 1, 1];
  const analogTag = nums(merged, 50727);
  const analogBalance = analogTag && analogTag.length >= 3 && analogTag.slice(0, 3).every(v => Number.isFinite(v) && v > 0)
    ? [analogTag[0], analogTag[1], analogTag[2]]
    : [1, 1, 1];
  const baselineExposure = num1(merged, 50730, 0);
  const dngVersion = ((dngVersionArr[0] << 24) | (dngVersionArr[1] << 16) | (dngVersionArr[2] << 8) | dngVersionArr[3]) >>> 0;

  // Optional EXIF sub-IFD (Tag 34665) for display metadata
  const exifOffset = num1(merged, 34665);
  const exifIfd = exifOffset ? parseIfd(view, bytes, le, exifOffset) : null;

  return {
    le,
    width,
    height,
    activeTop,
    activeLeft,
    activeWidth,
    activeHeight,
    orientation,
    flip,
    displayWidth,
    displayHeight,
    bitsPerSample,
    sampleFormat,
    compression,
    predictor,
    layout,
    dngVersion,
    make: strTag(merged, 271) || 'Unknown',
    model: strTag(merged, 272) || 'Linear DNG',
    software: strTag(merged, 305) || '',
    uniqueCameraModel: strTag(merged, 50708) || '',
    blackLevel,
    whiteLevel,
    asShotNeutral,
    analogBalance,
    baselineExposure: Number.isFinite(baselineExposure) && Math.abs(baselineExposure) <= 20 ? baselineExposure : 0,
    calibrationIlluminant1: num1(merged, 50778, 21),
    calibrationIlluminant2: num1(merged, 50779, 0),
    colorMatrix1: matrix3Tag(merged, 50721),
    colorMatrix2: matrix3Tag(merged, 50722),
    forwardMatrix1: matrix3Tag(merged, 50964),
    forwardMatrix2: matrix3Tag(merged, 50965),
    dngNoiseProfile: nums(merged, 51041) || undefined,
    exif: exifIfd ? {
      shutter: num1(exifIfd.tags, 33434),
      aperture: num1(exifIfd.tags, 33437),
      iso_speed: num1(exifIfd.tags, 34855),
      focal_len: num1(exifIfd.tags, 37386),
      lens_model: strTag(exifIfd.tags, 42036) || undefined,
    } : {},
  };
}

function selectColorMatrices(info) {
  const prefer2 = info.calibrationIlluminant2 === 21 && info.calibrationIlluminant1 !== 21;
  const fm = (prefer2 && info.forwardMatrix2) || info.forwardMatrix1 || info.forwardMatrix2;
  const cm = (prefer2 && info.colorMatrix2) || info.colorMatrix1 || info.colorMatrix2;
  const [nr, ng, nb] = info.asShotNeutral;
  const asShotCamMul = [1 / nr, 1 / ng, 1 / nb];
  const minAsShot = Math.min(...asShotCamMul);
  const asShotWb = [
    asShotCamMul[0] / minAsShot,
    asShotCamMul[1] / minAsShot,
    asShotCamMul[2] / minAsShot,
    asShotCamMul[1] / minAsShot,
  ];
  const ab = info.analogBalance;

  let cameraToXYZ_D65;
  let useForwardMatrix = false;

  if (fm) {
    // DNG 1.4: ForwardMatrix maps white-balanced camera RGB (where neutral = [1,1,1]) to XYZ_D50
    useForwardMatrix = true;
    cameraToXYZ_D65 = multiply3(ADAPTATION_D50_TO_D65, fm);
  } else if (cm) {
    // DNG 1.4: ColorMatrix maps XYZ_D50 -> CameraRGB
    const abCm = [
      [ab[0] * cm[0][0], ab[0] * cm[0][1], ab[0] * cm[0][2]],
      [ab[1] * cm[1][0], ab[1] * cm[1][1], ab[1] * cm[1][2]],
      [ab[2] * cm[2][0], ab[2] * cm[2][1], ab[2] * cm[2][2]],
    ];
    const invCm = inverse3(abCm);
    if (invCm) {
      const isUnitNeutral = Math.abs(nr - 1) < 1e-6 && Math.abs(ng - 1) < 1e-6 && Math.abs(nb - 1) < 1e-6;
      if (isUnitNeutral) {
        cameraToXYZ_D65 = multiply3(ADAPTATION_D50_TO_D65, invCm);
      } else {
        const xyzShot = transform3(info.asShotNeutral, invCm);
        const y = xyzShot[1];
        const adapt = y > 1e-9 ? bradfordAdapt([xyzShot[0] / y, 1, xyzShot[2] / y], WHITE_D65) : null;
        cameraToXYZ_D65 = adapt ? multiply3(adapt, invCm) : multiply3(ADAPTATION_D50_TO_D65, invCm);
      }
    }
  }
  if (!cameraToXYZ_D65) cameraToXYZ_D65 = XYZ_SRGB;

  const cameraToDWG = multiply3(INV_XYZ_DWG, cameraToXYZ_D65);
  const cameraToSrgb = multiply3(INV_XYZ_SRGB, cameraToXYZ_D65);
  return { cameraToDWG, cameraToSrgb, asShotWb, minAsShot, useForwardMatrix };
}

const f32BitBuf = new Float32Array(1);
const u32BitBuf = new Uint32Array(f32BitBuf.buffer);

function floatToHalfBits(v) {
  f32BitBuf[0] = v;
  const b = u32BitBuf[0];
  const sign = (b >>> 16) & 0x8000;
  const e = ((b >>> 23) & 255) - 127;
  const m = b & 0x7fffff;
  if (e < -25) return sign;
  const shift = e < -14 ? -e - 1 : 13;
  const mantissa = e < -14 ? (m | 0x800000) : m;
  const q = mantissa >>> shift;
  const remainder = mantissa & ((1 << shift) - 1);
  const half = 1 << (shift - 1);
  const rounded = q + (remainder > half || (remainder === half && (q & 1)) ? 1 : 0);
  return sign + (e < -14 ? 0 : (e + 15) << 10) + rounded;
}

function decodeEncodedRow(rawBytes, rowOffset, pixelWidth, info, outFloat, rowScratch) {
  const { le, bitsPerSample, predictor } = info;
  const samples = pixelWidth * 3;
  const rowBytes = samples * (bitsPerSample / 8);

  if (bitsPerSample === 16) {
    const view = new DataView(rawBytes.buffer, rawBytes.byteOffset + rowOffset, rowBytes);
    if (predictor === 1) {
      for (let i = 0; i < samples; i++) outFloat[i] = view.getUint16(i * 2, le);
    } else {
      // Predictor 2: horizontal differencing per channel (mod 65536)
      let r = view.getUint16(0, le), g = view.getUint16(2, le), b = view.getUint16(4, le);
      outFloat[0] = r; outFloat[1] = g; outFloat[2] = b;
      for (let i = 3; i < samples; i += 3) {
        r = (r + view.getUint16(i * 2, le)) & 0xffff;
        g = (g + view.getUint16((i + 1) * 2, le)) & 0xffff;
        b = (b + view.getUint16((i + 2) * 2, le)) & 0xffff;
        outFloat[i] = r; outFloat[i + 1] = g; outFloat[i + 2] = b;
      }
    }
    return;
  }

  // 32-bit IEEE-754 float
  if (predictor === 1) {
    const view = new DataView(rawBytes.buffer, rawBytes.byteOffset + rowOffset, rowBytes);
    for (let i = 0; i < samples; i++) {
      const v = view.getFloat32(i * 4, le);
      if (!Number.isFinite(v)) throw fail('NONFINITE_SCENE', 'Linear DNG contains NaN or Infinity pixel');
      outFloat[i] = v;
    }
    return;
  }

  // Predictor 3 (TIFF Tech Note 3 / DNG 1.4): horizontal byte delta (stride = 3) + big-endian byte-plane reassembly
  const buf = rowScratch;
  buf.set(rawBytes.subarray(rowOffset, rowOffset + rowBytes), 0);
  for (let i = 3; i < rowBytes; i++) {
    buf[i] = (buf[i] + buf[i - 3]) & 0xff;
  }
  const p1 = samples, p2 = samples * 2, p3 = samples * 3;
  for (let i = 0; i < samples; i++) {
    u32BitBuf[0] = ((buf[i] << 24) | (buf[p1 + i] << 16) | (buf[p2 + i] << 8) | buf[p3 + i]) >>> 0;
    const v = f32BitBuf[0];
    if (!Number.isFinite(v)) throw fail('NONFINITE_SCENE', 'Linear DNG contains NaN or Infinity pixel');
    outFloat[i] = v;
  }
}

function decompressChunk(bytes, offset, byteCount, compression, expectedBytes, label) {
  const slice = bytes.subarray(offset, offset + byteCount);
  if (compression === 1) {
    if (slice.byteLength !== expectedBytes) {
      throw fail('DECODE_FAILED', `Linear DNG ${label} byte count mismatch (${slice.byteLength} vs ${expectedBytes})`);
    }
    return slice;
  }
  if (!Number.isSafeInteger(expectedBytes) || expectedBytes < 0 || expectedBytes > MAX_RETAINED_BYTES) {
    throw fail('DECODE_FAILED', `Linear DNG ${label} expected uncompressed size exceeds budget (${expectedBytes})`);
  }
  let inflated;
  try {
    inflated = unzlibSync(slice, { out: new Uint8Array(expectedBytes + 1) });
  } catch (err) {
    throw fail('DECODE_FAILED', `Linear DNG ${label} deflate decompression failed: ${err?.message || 'corrupt stream'}`);
  }
  if (inflated.byteLength !== expectedBytes) {
    throw fail('DECODE_FAILED', `Linear DNG ${label} inflated size mismatch (${inflated.byteLength} vs ${expectedBytes})`);
  }
  return inflated;
}

function forEachActiveRow(bytes, info, onRow) {
  const { width, height, activeTop, activeLeft, activeWidth, activeHeight, bitsPerSample, compression, layout } = info;
  const bytesPerSample = bitsPerSample / 8;
  const activeBottom = activeTop + activeHeight;
  const activeRight = activeLeft + activeWidth;

  if (layout.kind === 'strips') {
    const { rowsPerStrip, offsets, byteCounts } = layout;
    const fullRowFloat = new Float32Array(width * 3);
    const rowScratch = new Uint8Array(width * 3 * bytesPerSample);
    const activeRowFloat = activeLeft === 0 && activeWidth === width ? fullRowFloat : new Float32Array(activeWidth * 3);

    for (let s = 0; s < offsets.length; s++) {
      const stripStartY = s * rowsPerStrip;
      const stripRows = Math.min(rowsPerStrip, height - stripStartY);
      const stripEndY = stripStartY + stripRows;
      if (stripEndY <= activeTop || stripStartY >= activeBottom) continue;

      const rowBytes = width * 3 * bytesPerSample;
      const chunk = decompressChunk(bytes, offsets[s], byteCounts[s], compression, stripRows * rowBytes, `strip ${s}`);
      const firstRow = Math.max(0, activeTop - stripStartY);
      const lastRow = Math.min(stripRows, activeBottom - stripStartY);
      for (let r = firstRow; r < lastRow; r++) {
        decodeEncodedRow(chunk, r * rowBytes, width, info, fullRowFloat, rowScratch);
        if (activeRowFloat !== fullRowFloat) {
          activeRowFloat.set(fullRowFloat.subarray(activeLeft * 3, activeRight * 3));
        }
        onRow(stripStartY + r - activeTop, activeRowFloat);
      }
    }
    return;
  }

  // Tiled LinearRaw DNG
  const { tileWidth, tileLength, tilesAcross, tilesDown, offsets, byteCounts } = layout;
  const tileRowBytes = tileWidth * 3 * bytesPerSample;
  const tileExpectedBytes = tileLength * tileRowBytes;
  const tileRowFloat = new Float32Array(tileWidth * 3);
  const rowScratch = new Uint8Array(tileRowBytes);
  const bandRows = new Array(Math.min(tileLength, height));

  for (let ty = 0; ty < tilesDown; ty++) {
    const bandStartY = ty * tileLength;
    const bandEndY = Math.min(height, bandStartY + tileLength);
    if (bandEndY <= activeTop || bandStartY >= activeBottom) continue;

    const firstRow = Math.max(0, activeTop - bandStartY);
    const lastRow = Math.min(bandEndY - bandStartY, activeBottom - bandStartY);
    for (let r = firstRow; r < lastRow; r++) {
      if (!bandRows[r]) bandRows[r] = new Float32Array(activeWidth * 3);
    }

    for (let tx = 0; tx < tilesAcross; tx++) {
      const tileStartX = tx * tileWidth;
      const tileEndX = Math.min(width, tileStartX + tileWidth);
      if (tileEndX <= activeLeft || tileStartX >= activeRight) continue;

      const tileIndex = ty * tilesAcross + tx;
      const chunk = decompressChunk(bytes, offsets[tileIndex], byteCounts[tileIndex], compression, tileExpectedBytes, `tile ${tileIndex}`);
      const copyStartX = Math.max(tileStartX, activeLeft);
      const copyEndX = Math.min(tileEndX, activeRight);
      const srcOffset = (copyStartX - tileStartX) * 3;
      const dstOffset = (copyStartX - activeLeft) * 3;
      const copyLen = (copyEndX - copyStartX) * 3;

      for (let r = firstRow; r < lastRow; r++) {
        decodeEncodedRow(chunk, r * tileRowBytes, tileWidth, info, tileRowFloat, rowScratch);
        bandRows[r].set(tileRowFloat.subarray(srcOffset, srcOffset + copyLen), dstOffset);
      }
    }

    for (let r = firstRow; r < lastRow; r++) {
      onRow(bandStartY + r - activeTop, bandRows[r]);
    }
  }
}

function uprightCoordToActive(dx, dy, activeW, activeH, flip) {
  // Inverse of copyStripe orientation transform
  const swap = flip >= 4;
  let ax, ay;
  if (swap) {
    ax = (flip & 1) ? activeW - 1 - dy : dy;
    ay = (flip & 2) ? activeH - 1 - dx : dx;
  } else {
    ax = (flip & 1) ? activeW - 1 - dx : dx;
    ay = (flip & 2) ? activeH - 1 - dy : dy;
  }
  return [ax, ay];
}

function pickWhiteBalance(bytes, info, point, cameraToDWG, SceneSourceWB) {
  const { displayWidth: dw, displayHeight: dh, activeWidth: aw, activeHeight: ah, flip, blackLevel, whiteLevel } = info;
  const roi = SceneSourceWB.region(dw, dh, point);
  const invDwg = inverse3(cameraToDWG);
  if (!invDwg) throw fail('SCENE_WB_PICK_UNSUPPORTED', 'Camera profile cannot invert to neutral WB');
  const neutral = invDwg.map(row => row[0] + row[1] + row[2]);
  if (!neutral.every(v => Number.isFinite(v) && v > 0)) {
    throw fail('SCENE_WB_PICK_UNSUPPORTED', 'Camera profile cannot invert to neutral WB');
  }

  // Map 16x16 display ROI to active-row lookup map
  const wantedRows = new Map();
  for (let dy = roi.y; dy < roi.y + 16; dy++) {
    for (let dx = roi.x; dx < roi.x + 16; dx++) {
      const [ax, ay] = uprightCoordToActive(dx, dy, aw, ah, flip);
      let cols = wantedRows.get(ay);
      if (!cols) { cols = []; wantedRows.set(ay, cols); }
      cols.push(ax);
    }
  }

  const samples = [[], [], []];
  const invSpan = [0, 1, 2].map(c => 1 / (whiteLevel[c] - blackLevel[c]));
  forEachActiveRow(bytes, info, (ay, row) => {
    const cols = wantedRows.get(ay);
    if (!cols) return;
    for (const ax of cols) {
      const base = ax * 3;
      for (let c = 0; c < 3; c++) {
        // Check sensor saturation/black thresholds BEFORE applying BaselineExposure (expScale).
        const q = (row[base + c] - blackLevel[c]) * invSpan[c];
        if (Number.isFinite(q) && q >= 1 / 4096 && q <= 0.98) samples[c].push(q);
      }
    }
  });
  if (samples.some(v => v.length < 16)) {
    throw fail('SCENE_WB_PICK_SAMPLES', 'Insufficient neutral R/G/B samples for white balance pick');
  }
  const median = samples.map(values => {
    values.sort((a, b) => a - b);
    const n = values.length;
    return n % 2 ? values[(n - 1) / 2] : (values[n / 2 - 1] + values[n / 2]) / 2;
  });
  const sourceDevelop = SceneSourceWB.normalize({
    whiteBalance: { version: SceneSourceWB.version, mode: 'camera-gains', gains: neutral.map((n, i) => n / median[i]) },
  });
  return { sourceDevelop, region: roi, counts: samples.map(v => v.length), median, neutral, policy: SceneSourceWB.version };
}

function slug(v) {
  return String(v || 'unknown').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'unknown';
}

export function decodeLinearDngToRgb16(bytes, preInspected = null) {
  const info = preInspected || inspectLinearDng(bytes);
  if (!info) return null;

  const { displayWidth: dw, displayHeight: dh, activeWidth: aw, activeHeight: ah, flip, blackLevel, whiteLevel } = info;
  const totalSamples = dw * dh * 3;
  const byteLength = totalSamples * 2;
  if (byteLength > MAX_RETAINED_BYTES) {
    throw fail('SOURCE_BUDGET', `Linear DNG (${dw}×${dh}) exceeds the 512 MiB RGB16 memory budget`);
  }

  const { cameraToSrgb, asShotWb, useForwardMatrix } = selectColorMatrices(info);
  const expScale = Math.pow(2, info.baselineExposure);
  const camGain = useForwardMatrix ? [asShotWb[0], asShotWb[1], asShotWb[2]] : [1, 1, 1];
  const scale = [0, 1, 2].map(c => (expScale * camGain[c]) / (whiteLevel[c] - blackLevel[c]));

  const m00 = cameraToSrgb[0][0], m01 = cameraToSrgb[0][1], m02 = cameraToSrgb[0][2];
  const m10 = cameraToSrgb[1][0], m11 = cameraToSrgb[1][1], m12 = cameraToSrgb[1][2];
  const m20 = cameraToSrgb[2][0], m21 = cameraToSrgb[2][1], m22 = cameraToSrgb[2][2];
  const b0 = blackLevel[0], b1 = blackLevel[1], b2 = blackLevel[2];
  const s0 = scale[0], s1 = scale[1], s2 = scale[2];

  const data = new Uint16Array(totalSamples);
  const swap = flip >= 4;
  const step = ((flip & 1) ? -1 : 1) * (swap ? ah : 1) * 3;
  const xOrigin = (flip & 1) ? aw - 1 : 0;

  forEachActiveRow(bytes, info, (ay, row) => {
    const fy = (flip & 2) ? ah - 1 - ay : ay;
    let dst = (swap ? xOrigin * ah + fy : fy * aw + xOrigin) * 3;
    for (let x = 0, src = 0; x < aw; x++, src += 3, dst += step) {
      const cr = (row[src] - b0) * s0;
      const cg = (row[src + 1] - b1) * s1;
      const cb = (row[src + 2] - b2) * s2;
      const r = m00 * cr + m01 * cg + m02 * cb;
      const g = m10 * cr + m11 * cg + m12 * cb;
      const b = m20 * cr + m21 * cg + m22 * cb;
      data[dst] = Math.round((r <= 0 ? 0 : r >= 1 ? 1 : r) * 65535);
      data[dst + 1] = Math.round((g <= 0 ? 0 : g >= 1 ? 1 : g) * 65535);
      data[dst + 2] = Math.round((b <= 0 ? 0 : b >= 1 ? 1 : b) * 65535);
    }
  });

  const metadata = {
    width: dw,
    height: dh,
    raw_width: info.width,
    raw_height: info.height,
    colors: 3,
    dng_version: info.dngVersion,
    camera_make: info.make,
    camera_model: info.model,
    asShotWb: asShotWb.slice(),
    color_data: { raw_bps: info.bitsPerSample },
    sourceBitDepth: info.bitsPerSample,
    decodedBitDepth: 16,
    developBackend: LINEAR_DNG_DECODER_ID,
    ...info.exif,
  };
  return { image: { width: dw, height: dh, colors: 3, bits: 16, data }, metadata };
}

export function decodeLinearDngScene(bytes, {
  sourceId,
  generation,
  storage = 'f16',
  storagePolicy = storage,
  sourceDevelop,
  whiteBalancePick,
  Engine,
  SceneColor,
  SceneSourceWB,
}, preInspected = null) {
  const started = performance.now();
  const info = preInspected || inspectLinearDng(bytes);
  if (!info) return null;

  if (typeof sourceId !== 'string' || !sourceId || !Number.isSafeInteger(generation) || generation < 1) {
    throw Error('Scene source identity required');
  }
  sourceDevelop = SceneSourceWB.normalize(sourceDevelop);
  if (sourceDevelop.rawDelta) {
    throw fail('SCENE_RAW_UNSUPPORTED', 'AI Noise Reduction requires a Bayer CFA RAW source');
  }

  const { displayWidth: dw, displayHeight: dh, activeWidth: aw, activeHeight: ah, flip, blackLevel, whiteLevel } = info;
  const totalSamples = dw * dh * 3;
  const requestedF16 = storage === 'f16';
  const minBytes = totalSamples * (requestedF16 ? 2 : 4);
  if (minBytes > MAX_RETAINED_BYTES) {
    throw fail('SOURCE_BUDGET', `Linear DNG (${dw}×${dh}, ${storage}) exceeds the 512 MiB retained scene memory budget`);
  }

  const { cameraToDWG, asShotWb, minAsShot, useForwardMatrix } = selectColorMatrices(info);
  const expScale = Math.pow(2, info.baselineExposure);

  let picked;
  if (whiteBalancePick !== undefined) {
    picked = pickWhiteBalance(bytes, info, whiteBalancePick, cameraToDWG, SceneSourceWB);
    sourceDevelop = picked.sourceDevelop;
  }

  const manual = SceneSourceWB.gains(sourceDevelop);
  const wb = manual || (useForwardMatrix ? asShotWb.slice() : [1, 1, 1, 1]);
  const camGain = manual ? [manual[0], manual[1], manual[2]] : (useForwardMatrix ? [asShotWb[0], asShotWb[1], asShotWb[2]] : [1, 1, 1]);
  const scale = [0, 1, 2].map(c => (expScale * camGain[c]) / (whiteLevel[c] - blackLevel[c]));

  const m00 = cameraToDWG[0][0], m01 = cameraToDWG[0][1], m02 = cameraToDWG[0][2];
  const m10 = cameraToDWG[1][0], m11 = cameraToDWG[1][1], m12 = cameraToDWG[1][2];
  const m20 = cameraToDWG[2][0], m21 = cameraToDWG[2][1], m22 = cameraToDWG[2][2];
  const b0 = blackLevel[0], b1 = blackLevel[1], b2 = blackLevel[2];
  const s0 = scale[0], s1 = scale[1], s2 = scale[2];

  const swap = flip >= 4;
  const step = ((flip & 1) ? -1 : 1) * (swap ? ah : 1) * 3;
  const xOrigin = (flip & 1) ? aw - 1 : 0;

  function decodePass(targetStorage) {
    const isHalf = targetStorage === 'f16';
    if (!isHalf && totalSamples * 4 > MAX_RETAINED_BYTES) {
      throw fail('SOURCE_BUDGET', `Linear DNG (${dw}×${dh}, f32) exceeds the 512 MiB retained scene memory budget`);
    }
    const out = isHalf ? new Uint16Array(totalSamples) : new Float32Array(totalSamples);
    let min = Infinity, max = -Infinity, negative = 0, aboveOne = 0;

    forEachActiveRow(bytes, info, (ay, row) => {
      const fy = (flip & 2) ? ah - 1 - ay : ay;
      let dst = (swap ? xOrigin * ah + fy : fy * aw + xOrigin) * 3;
      for (let x = 0, src = 0; x < aw; x++, src += 3, dst += step) {
        const cr = (row[src] - b0) * s0;
        const cg = (row[src + 1] - b1) * s1;
        const cb = (row[src + 2] - b2) * s2;
        const r = Math.fround(m00 * cr + m01 * cg + m02 * cb);
        const g = Math.fround(m10 * cr + m11 * cg + m12 * cb);
        const b = Math.fround(m20 * cr + m21 * cg + m22 * cb);
        if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
          throw fail('NONFINITE_SCENE', 'Linear DNG scene pixel is non-finite');
        }
        if (r < min) min = r; if (g < min) min = g; if (b < min) min = b;
        if (r > max) max = r; if (g > max) max = g; if (b > max) max = b;
        if (min === 0 && (Object.is(r, -0) || Object.is(g, -0) || Object.is(b, -0))) min = -0;
        if (max === 0 && (Object.is(r, 0) || Object.is(g, 0) || Object.is(b, 0))) max = 0;
        negative += (r < 0) + (g < 0) + (b < 0);
        aboveOne += (r > 1) + (g > 1) + (b > 1);
        if (isHalf) {
          if (r < -65504 || r > 65504 || g < -65504 || g > 65504 || b < -65504 || b > 65504) {
            throw fail('SCENE_HALF_RANGE_OVERFLOW', 'Linear DNG exceeds binary16 range');
          }
          out[dst] = floatToHalfBits(r);
          out[dst + 1] = floatToHalfBits(g);
          out[dst + 2] = floatToHalfBits(b);
        } else {
          out[dst] = r;
          out[dst + 1] = g;
          out[dst + 2] = b;
        }
      }
    });

    return {
      data: out,
      storage: targetStorage,
      range: { samples: totalSamples, min, max, negative, aboveOne },
    };
  }

  let stored;
  let storageReason;
  try {
    stored = decodePass(requestedF16 ? 'f16' : 'f32');
    storageReason = stored.storage === 'f16' ? 'binary16-rne' : 'requested-f32';
  } catch (err) {
    if (err?.code !== 'SCENE_HALF_RANGE_OVERFLOW' || !requestedF16) throw err;
    stored = decodePass('f32');
    storageReason = 'half-range-promotion';
  }

  const totalMs = performance.now() - started;
  const profile = {
    id: `${slug(info.make)}-${slug(info.model)}-linear-dng`,
    version: LINEAR_DNG_DECODER_VERSION,
  };
  const colorContract = Engine.processing.colorContract(SceneColor.model, {
    sourceId,
    sourceGeneration: generation,
    cameraToDWG,
    profile,
    decoder: { id: LINEAR_DNG_DECODER_ID, version: LINEAR_DNG_DECODER_VERSION },
    storage: stored.storage,
    storagePolicy,
    ...(sourceDevelop.whiteBalance.mode === 'camera-gains'
      ? { sourceDevelop, sourceDevelopKey: SceneSourceWB.key(sourceDevelop) }
      : {}),
  });

  const highlightRecovery = { version: 'none-linear-rgb', mode: 'passthrough', pixels: dw * dh };
  return {
    image: {
      width: dw,
      height: dh,
      colors: 3,
      data: stored.data,
      storage: stored.storage,
      storageReason,
      range: stored.range,
      colorContract,
    },
    metadata: {
      width: dw,
      height: dh,
      camera_make: info.make,
      camera_model: info.model,
      lens_model: info.exif.lens_model,
      aperture: info.exif.aperture,
      focal_len: info.exif.focal_len,
      iso_speed: info.exif.iso_speed,
      shutter: info.exif.shutter,
      sourceBitDepth: info.bitsPerSample,
      decodedBitDepth: 32,
      activeRegion: { left: info.activeLeft, top: info.activeTop, rawWidth: info.width, rawHeight: info.height, width: aw, height: ah },
      orientation: 0,
      developBackend: LINEAR_DNG_DECODER_VERSION,
      highlightRecovery,
      normalization: {
        black: 'dng-black-level',
        white: 'dng-white-level',
        wb: manual ? 'source-camera-gains/min-positive' : (useForwardMatrix ? 'as-shot-neutral/min-positive' : 'as-shot-neutral'),
        wbMinimum: manual ? Math.min(...sourceDevelop.whiteBalance.gains) : minAsShot,
        coefficientVersion: SceneColor.coefficientVersion,
      },
      black: [blackLevel[0], blackLevel[1], blackLevel[2], blackLevel[1]],
      white: [whiteLevel[0], whiteLevel[1], whiteLevel[2], whiteLevel[1]],
      asShotWb: asShotWb.slice(),
      wb: wb.slice(),
      profile,
      sourceDevelop,
      ...(picked ? { whiteBalancePick: picked } : {}),
    },
    metrics: {
      producer: LINEAR_DNG_DECODER_VERSION,
      computePrecision: 'f32',
      highlightRecovery,
      highlightRecoveryBytes: 0,
      recoveryMs: 0,
      unpackMs: totalMs,
      developMs: 0,
      totalMs,
      decodeCount: 1,
      decodedBytes: stored.data.byteLength,
      retainedBytes: stored.data.byteLength,
      sourceStorage: stored.storage,
      storageReason,
      sourceRange: stored.range,
      gpuBytes: 0,
      readbackBytes: 0,
    },
  };
}
