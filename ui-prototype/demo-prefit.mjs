import {deflateSync, inflateSync} from './vendor/export-codecs/fflate/esm/browser.js';

const utf8 = new TextEncoder(), magic = utf8.encode('JSPEFIT1');
const headerLimit = 65536, fileLimit = 25 * 1024 * 1024;
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value);
const positive = n => Number.isSafeInteger(n) && n > 0;
function check(ok, what) {
  if (!ok) throw Error('Invalid JSPEFIT1 ' + what);
}
function validate(h) {
  check(h?.version === 1 && h.encoding === 'rgb-f16-delta-deflate' &&
    h.colorSpace === 'scene-dwg-v1' && h.maxEdge === 1600 &&
    h.fitAlgorithm === 'area-1600-v1', 'format');
  const {width, height, originalWidth, originalHeight, orientation, range} = h;
  check([width,height,originalWidth,originalHeight].every(positive) &&
    width <= Math.min(originalWidth,h.maxEdge) && height <= Math.min(originalHeight,h.maxEdge) &&
    originalWidth * originalHeight <= 250000000 &&
    Number.isInteger(orientation) && orientation >= 0 && orientation <= 8, 'dimensions');
  check(digest(h.sourceSha256) && positive(h.sourceBytes) &&
    Number.isFinite(range?.min) && Number.isFinite(range.max) && range.min <= range.max, 'source');
  for (const key of ['stats','exif'])
    check(h[key] && typeof h[key] === 'object' && !Array.isArray(h[key]), key);
}

export function encodeJspeFit1({header, rgba16}) {
  validate(header);
  const json = utf8.encode(JSON.stringify(header));
  check(json.length <= headerLimit, 'header length');
  const {width,height} = header, pixels = width * height;
  check(rgba16 instanceof Uint16Array && rgba16.length === pixels * 4, 'RGBA layout');
  const raw = new Uint8Array(pixels * 6), words = new DataView(raw.buffer);
  let offset = 0;
  for (let c = 0; c < 3; c++) {
    for (let i = c; i < rgba16.length;) {
      let prev = 0;
      for (let x = 0; x < width; x++, i += 4) {
        const value = rgba16[i];
        check((value & 0x7c00) !== 0x7c00, 'nonfinite pixel');
        if (!c) check(rgba16[i+3] === 0x3c00, 'alpha');
        words.setUint16(offset, (value - prev) & 65535, true);
        offset += 2;
        prev = value;
      }
    }
  }
  const body = deflateSync(raw), bytes = new Uint8Array(12 + json.length + body.length);
  bytes.set(magic);
  new DataView(bytes.buffer).setUint32(8, json.length, true);
  bytes.set(json, 12);
  bytes.set(body, 12 + json.length);
  return bytes;
}

export async function decodeJspeFit1(input, {expectedSha256} = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  check(bytes.length > 12 && bytes.length <= fileLimit && magic.every((v,i) => v === bytes[i]), 'magic or length');
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true);
  check(length && length <= headerLimit && 12 + length < bytes.length, 'header length');
  if (expectedSha256 !== undefined) {
    check(digest(expectedSha256), 'SHA-256');
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    const hex = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
    check(hex === expectedSha256.toLowerCase(), 'SHA-256');
  }
  const header = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes.subarray(12,12+length)));
  validate(header);
  const {width,height} = header, pixels = width * height;
  // One spare byte detects oversized streams even when fflate truncates to out.
  const raw = inflateSync(bytes.subarray(12+length), {out:new Uint8Array(pixels * 6 + 1)});
  check(raw.length === pixels * 6, 'payload length');
  const words = new DataView(raw.buffer,raw.byteOffset), rgba16 = new Uint16Array(pixels * 4);
  let offset = 0;
  for (let c = 0; c < 3; c++) {
    for (let i = c; i < rgba16.length;) {
      let value = 0;
      for (let x = 0; x < width; x++, i += 4) {
        value = (value + words.getUint16(offset,true)) & 65535;
        offset += 2;
        check((value & 0x7c00) !== 0x7c00, 'nonfinite pixel');
        rgba16[i] = value;
        if (!c) rgba16[i+3] = 0x3c00;
      }
    }
  }
  return {header, rgba16};
}

// Use native RNE stores where available. The fallback handles ties and subnormals.
function half(value) {
  const a = Math.abs(value), sign = value < 0 || Object.is(value,-0) ? 32768 : 0;
  const exponent = Math.max(-14,Math.floor(Math.log2(a)));
  const n = a * 2 ** (10-exponent), q = Math.floor(n);
  return sign | ((exponent+14)*1024 + q + Number(n-q > .5 || (n-q === .5 && q%2)));
}
let lut;
export function expandFitRgba16(bits) {
  if (typeof Float16Array === 'function')
    return new Float32Array(new Float16Array(bits.buffer,bits.byteOffset,bits.length));
  lut ??= Float32Array.from({length:65536}, (_,i) => {
    const e = (i>>10)&31, m = i&1023;
    return (i&32768 ? -1 : 1) * (e ? (1024+m)*2**(e-25) : m*2**-24);
  });
  return Float32Array.from(bits, i => lut[i]);
}

// Original geometry can round a short axis differently from scaling an already rounded Fit.
export function downsampleFitRgba16(rgba16, width, height, targetMaxEdge, grid) {
  check([width,height,targetMaxEdge].every(positive) && rgba16 instanceof Uint16Array &&
    rgba16.length === width*height*4, 'downsample input');
  const scale = Math.min(1,targetMaxEdge / Math.max(width,height));
  const w = grid?.width ?? Math.max(1,Math.round(width * scale));
  const h = grid?.height ?? Math.max(1,Math.round(height * scale));
  check(positive(w) && positive(h) && w <= width && h <= height && Math.max(w,h) <= targetMaxEdge, 'downsample grid');
  const src = expandFitRgba16(rgba16), out = new Uint16Array(w*h*4);
  const native = typeof Float16Array === 'function' && new Float16Array(out.buffer);
  // Integer overlap weights in units of 1/w by 1/h avoid fractional boundary drift.
  for (let y = 0, i = 0; y < h; y++) {
    const top = y*height, bottom = top+height;
    for (let x = 0; x < w; x++, i+=4) {
      const left = x*width, right = left+width;
      let r = 0, g = 0, b = 0;
      for (let v = Math.floor(top/h); v*h < bottom; v++) {
        const dy = Math.min(bottom,(v+1)*h)-Math.max(top,v*h);
        for (let u = Math.floor(left/w); u*w < right; u++) {
          const k = (v*width+u)*4, area = dy*(Math.min(right,(u+1)*w)-Math.max(left,u*w));
          r += src[k]*area; g += src[k+1]*area; b += src[k+2]*area;
        }
      }
      const area = width*height;
      r = Math.fround(r/area); g = Math.fround(g/area); b = Math.fround(b/area);
      if (native) { native[i]=r; native[i+1]=g; native[i+2]=b; }
      else { out[i]=half(r); out[i+1]=half(g); out[i+2]=half(b); }
      out[i+3]=0x3c00;
    }
  }
  return {rgba16:out,width:w,height:h};
}

if (typeof window !== 'undefined')
  window.JspeDemoPrefit = {encodeJspeFit1,decodeJspeFit1,downsampleFitRgba16,expandFitRgba16};
