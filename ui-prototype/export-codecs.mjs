import {Zlib,zlibSync,zipSync} from './vendor/export-codecs/fflate/esm/browser.js';
import {concat,utf8,tag,tiffDocument,pngChunk} from './export-binary.mjs';
import {jpegMetadata,webpMetadata} from './export-metadata.mjs';
import './export-color.js';
import {dng} from './export-dng.mjs';
import {exr} from './export-exr.mjs';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
export const limits={maxPixels:40000000,maxAxis:16384,maxBytes:512*1024*1024};
export function quantize(data,bits){const out=bits===16?new Uint16Array(data.length):new Uint8Array(data.length),factor=bits===16?257:1;for(let i=0;i<data.length;i++)out[i]=Math.round(Math.max(0,Math.min(255,Number.isFinite(data[i])?data[i]:0))*factor);return out;}
const level=effort=>Math.round(effort*.9);
const littleEndian=new Uint8Array(Uint16Array.of(1).buffer)[0]===1;
function pngData(chunks,pixels,width,height,bits,effort){
  const bpp=bits===16?8:4,stride=width*bpp;
  // Borrow the current scanline from the typed input. Only the previous
  // scanline needs writable storage, leaving at least 384 KiB for filtering.
  const prev=new Uint8Array(stride);
  const compression=level(effort),windowBytes=32*1024;
  // Crossing a 32 KiB fflate window by one byte keeps the short tail
  // buffered instead of emitting extra blocks when space permits.
  // At level 0 avoid a final 65535-byte stored block: this fflate version
  // appends another final block in that case, invalidating the checksum.
  const room=512*1024-stride;
  const batch=compression===0||(stride+1)*height<=windowBytes
    ?windowBytes:Math.min(room,Math.floor(room/windowBytes)*windowBytes+1);
  const slab=new Uint8Array(batch);
  // Highly compressible slabs can produce just a few hundred bytes each.
  // Group small output fragments to amortize the 12-byte chunk framing.
  const pending=[];
  let pendingBytes=0,first=true;
  const stream=new Zlib({level:compression,mem:6},(data,final)=>{
    if(data.length){pending.push(data);pendingBytes+=data.length;}
    if(pendingBytes&&(first||final||pendingBytes>=8192)){
      chunks.push(pngChunk('IDAT',pending.length===1?pending[0]:concat(pending)));
      pending.length=0;pendingBytes=0;first=false;
    }
  });
  let used=0;
  for(let y=0;y<height;y++){
    const row=new Uint8Array(pixels.buffer,pixels.byteOffset+y*stride,stride);
    let filter=effort>0?(y?2:1):0;
    if(effort>=5){
      let sub=0,up=0;
      for(let x=0;x<stride;x++){
        // Absolute signed-byte residual equals min(d mod 256, -d mod 256).
        sub+=Math.abs((row[x]-(x>=bpp?row[x-bpp]:0))<<24>>24);
        up+=Math.abs((row[x]-prev[x])<<24>>24);
      }
      filter=sub<up?1:2;
    }
    // The previous row can be overwritten once the predictor is chosen.
    if(filter===1){
      for(let x=0;x<bpp;x++)prev[x]=row[x];
      for(let x=bpp;x<stride;x++)prev[x]=row[x]-row[x-bpp];
    }else if(filter===2){
      for(let x=0;x<stride;x++)prev[x]=row[x]-prev[x];
    }else prev.set(row);
    // Sub/Up operate bytewise, so swapping each pair after filtering
    // preserves both predictor scores and the PNG16 big-endian residuals.
    if(bits===16&&littleEndian){
      for(let x=0;x<stride;x+=2){
        const low=prev[x];prev[x]=prev[x+1];prev[x+1]=low;
      }
    }
    const filtered=prev;
    if(used===batch){stream.push(slab,false);used=0;}
    slab[used++]=filter;
    let offset=0;
    while(used+stride-offset>batch){
      const take=batch-used;
      slab.set(filtered.subarray(offset,offset+take),used);
      stream.push(slab,false);
      offset+=take;used=0;
    }
    slab.set(offset?filtered.subarray(offset):filtered,used);
    used+=stride-offset;
    if(effort>0)prev.set(row);
  }
  stream.push(slab.subarray(0,used),true);
}
export function png(pixels,width,height,bits,effort,metadata,icc){
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
     width>limits.maxAxis||height>limits.maxAxis||width*height>limits.maxPixels)
    throw new RangeError('PNG dimensions must be positive integers within export limits');
  if(bits!==8&&bits!==16)throw new RangeError('PNG requires 8 or 16 bits per channel');
  if(bits===16?!(pixels instanceof Uint16Array):!(pixels instanceof Uint8Array||pixels instanceof Uint8ClampedArray))
    throw new TypeError('PNG pixel array type must match the bit depth');
  if(pixels.length!==width*height*4)throw new RangeError('PNG pixel view must contain exactly width * height * 4 RGBA samples');
  const header=new Uint8Array(13),v=new DataView(header.buffer);v.setUint32(0,width);v.setUint32(4,height);header[8]=bits;header[9]=6;
  const chunks=[Uint8Array.of(137,80,78,71,13,10,26,10),pngChunk('IHDR',header)];
  if(metadata.cicp)chunks.push(pngChunk('cICP',Uint8Array.from(metadata.cicp)));
  if(icc)chunks.push(pngChunk('iCCP',concat([utf8((metadata.profileName||'sRGB')+'\0'),Uint8Array.of(0),zlibSync(icc,{level:6})])));
  if(metadata.exifBytes)chunks.push(pngChunk('eXIf',metadata.exifBytes));if(metadata.xmp)chunks.push(pngChunk('iTXt',concat([utf8('XML:com.adobe.xmp\0'),new Uint8Array(4),metadata.xmp])));
  if(metadata.iptc)metadata.warnings.push(t('export.codecs.pngWarning', null, 'PNG 출력에서는 IPTC 원문을 제외했습니다.'));
  pngData(chunks,pixels,width,height,bits,effort);
  chunks.push(pngChunk('IEND',new Uint8Array()));return concat(chunks);
}
// TIFF permits frequent clear codes. Keeping 9bit dictionaries avoids ambiguous
// TIFF/GIF early-change variants and bounds the encoder's dictionary memory.
export function tiffLzw(bytes,effort=6){
  const out=[],dict=new Map();let next=258,buffer=0,bits=0,prefix=null;const cap=258+Math.min(250,32+Math.round(effort*21));
  const emit=code=>{buffer=(buffer<<9)|code;bits+=9;while(bits>=8){bits-=8;out.push((buffer>>>bits)&255);}buffer&=(1<<bits)-1;};
  emit(256);for(const byte of bytes){if(prefix===null){prefix=byte;continue;}const key=prefix*256+byte,known=dict.get(key);if(known!==undefined){prefix=known;continue;}emit(prefix);dict.set(key,next++);prefix=byte;if(next>=cap){emit(256);dict.clear();next=258;}}
  if(prefix!==null)emit(prefix);emit(257);if(bits)out.push((buffer<<(8-bits))&255);return Uint8Array.from(out);
}
export function tiff(pixels,width,height,bits,compression,effort,metadata,icc){
  const strips=[],offsets=[],counts=[],rows=64,stride=width*4*(bits/8);let offset=0;
  for(let y=0;y<height;y+=rows){const values=pixels.subarray(y*width*4,Math.min(height,y+rows)*width*4);let bytes;if(bits===8)bytes=values;else{bytes=new Uint8Array(values.length*2);const v=new DataView(bytes.buffer);values.forEach((n,i)=>v.setUint16(i*2,n,true));}const data=compression==='deflate'?zlibSync(bytes,{level:level(effort)}):compression==='lzw'?tiffLzw(bytes,effort):bytes;offsets.push(offset);counts.push(data.length);strips.push(data);offset+=data.length;}
  const tags=[tag(256,4,width),tag(257,4,height),tag(258,3,[bits,bits,bits,bits]),tag(259,3,{none:1,lzw:5,deflate:8}[compression]),tag(262,3,2),tag(273,4,offsets),tag(274,3,1),tag(277,3,4),tag(278,4,rows),tag(279,4,counts),tag(284,3,1),tag(338,3,2),...metadata.main.filter(e=>e.tag!==274)];
  if(icc)tags.push(tag(34675,7,icc));if(metadata.xmp)tags.push(tag(700,1,metadata.xmp));if(metadata.iptc)metadata.warnings.push(t('export.codecs.tiffWarning', null, 'TIFF 출력에서는 Photoshop IPTC 원문을 제외했습니다.'));return tiffDocument(tags,metadata.exif,metadata.gps,concat(strips));
}
export function jpegOptions(options){const e=options.effort;return {quality:options.quality,progressive:e>=3,optimize_coding:e>0,trellis_multipass:e>=6,trellis_opt_zero:e>=7,trellis_opt_table:e>=8,trellis_loops:1+Math.floor(e/2)};}
export function webpOptions(options){return {quality:options.lossless?options.effort*10:options.quality,lossless:options.lossless?1:0,method:Math.round(options.effort*.6),exact:1};}
export async function encode(pixels,width,height,request,metadata,icc){
  const o=request.options;let encoded;
  const color=ExportColor.normalize(request.color),errors=ExportColor.validate(request.color,request.format,o.bitDepth);if(errors.length)throw Error(errors[0]);
  if(color.mode==='sdr'&&color.gamut!=='srgb'&&!icc)throw Error(t('export.codecs.iccError', null, '광색역 SDR 출력에는 올바른 ICC 프로파일이 필요합니다.'));
  metadata.profileName=ExportColor.spaces[color.gamut].name;if(color.mode==='pq'){metadata.cicp=[9,16,0,1];icc=null;}
  if(width*height>limits.maxPixels||width>limits.maxAxis||height>limits.maxAxis)throw Error(t('export.codecs.sizeError', null, '출력 제한은 40MP, 한 변 16384px입니다.'));
  if(request.format==='png')return png(pixels,width,height,o.bitDepth,o.effort,metadata,icc);
  if(request.format==='tiff')return tiff(pixels,width,height,o.bitDepth,o.compression,o.effort??0,metadata,icc);
  if(request.format==='dng')return dng(pixels,width,height,o,color,metadata);
  if(request.format==='exr'){const result=exr(pixels,width,height,o,color);if(result.clippedHalf)metadata.warnings.push(t('export.codecs.halfWarning', { count: result.clippedHalf }, 'HALF 범위(±65504)를 넘는 채널 {count}개를 제한했습니다. FLOAT32를 사용하면 더 큰 값을 보존할 수 있습니다.'));return result.bytes;}
  if(request.format==='jpeg'){
    const [{default:factory},{defaultOptions}]=await Promise.all([import('./vendor/export-codecs/jpeg/codec/enc/mozjpeg_enc.js'),import('./vendor/export-codecs/jpeg/meta.js')]);
    const module=await factory();encoded=new Uint8Array(module.encode(pixels,width,height,{...defaultOptions,...jpegOptions(o)})).slice();return jpegMetadata(encoded,metadata,icc);
  }
  if(request.format==='webp'){
    if(width>16383||height>16383)throw Error(t('export.codecs.webpLimit', null, 'WebP 한 변 제한은 16383px입니다.'));
    const [{default:factory},{defaultOptions}]=await Promise.all([import('./vendor/export-codecs/webp/codec/enc/webp_enc.js'),import('./vendor/export-codecs/webp/meta.js')]);
    const module=await factory();encoded=new Uint8Array(module.encode(pixels,width,height,{...defaultOptions,...webpOptions(o)})).slice();if(!encoded.length)throw Error(t('export.codecs.webpError', null, 'WebP 인코딩 실패'));return webpMetadata(encoded,metadata,icc,width,height);
  }
  throw Error(t('export.codecs.encoderError', null, '이 형식의 인코더가 연결되지 않았습니다.'));
}
export function archive(files){const entries={};for(const file of files){if(Object.hasOwn(entries,file.name))throw Error(t('export.codecs.zipError', null, 'ZIP 파일명이 중복됩니다.'));entries[file.name]=file.bytes;}return zipSync(entries,{level:0});}
