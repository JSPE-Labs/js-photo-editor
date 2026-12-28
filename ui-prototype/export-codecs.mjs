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
// Real per-format specification ceilings + streaming-encoder capability hooks.
// Single-buffer unstreamed encoders are bounded honestly by format specs and runtime memory
// rather than an arbitrary MP cap; future strip-streaming encoders (180MP–1GP+) set streamingEncoder: true.
export const CODEC_SPEC_LIMITS=Object.freeze({
  jpeg:Object.freeze({maxAxis:65535,maxPayloadBytes:Infinity,wasmMaxBytes:512*1024*1024,streamingEncoder:false}),
  webp:Object.freeze({maxAxis:16383,maxPayloadBytes:Infinity,wasmMaxBytes:256*1024*1024,streamingEncoder:false}),
  png:Object.freeze({maxAxis:65535,maxPayloadBytes:Infinity,streamingEncoder:false}),
  tiff:Object.freeze({maxAxis:65535,maxPayloadBytes:0xffffffff,streamingEncoder:false}),
  exr:Object.freeze({maxAxis:65535,maxPayloadBytes:0x7fffffff,streamingEncoder:false}),
  dng:Object.freeze({maxAxis:65535,maxPayloadBytes:0xffffffff,streamingEncoder:false}),
});
export function defaultRuntimeExportBudgetBytes(){
  const memGiB=Number(globalThis.navigator?.deviceMemory)||8;
  return memGiB<=4?512*1024*1024:1024*1024*1024;
}
export function exportLimitsFor({width=0,height=0,format='png',bits=8,colorMode='sdr',streaming=false,runtimeBudgetBytes}={}){
  const fmt=String(format||'png').toLowerCase();
  const codec=CODEC_SPEC_LIMITS[fmt]||{maxAxis:65535,maxPayloadBytes:0x7fffffff,streamingEncoder:false};
  const effectiveBits=fmt==='jpeg'||fmt==='webp'?8:(Number(bits)||8);
  const linear=colorMode==='linear'||fmt==='exr'||fmt==='dng';
  const bytesPerPixel=linear?16:(effectiveBits===16?8:4);
  const encodedBytesPerPixel=fmt==='dng'?(effectiveBits===16?6:12)
    :fmt==='exr'?(effectiveBits===16?8:16)
    :fmt==='tiff'||fmt==='png'?(effectiveBits===16?8:4)
    :4;
  const useStreaming=streaming===true&&codec.streamingEncoder===true;
  const envBudget=Number.isFinite(runtimeBudgetBytes)&&runtimeBudgetBytes>0?runtimeBudgetBytes:defaultRuntimeExportBudgetBytes();
  const maxContainerBytes=codec.maxPayloadBytes;
  const budgetBytes=useStreaming?maxContainerBytes:Math.min(envBudget,codec.wasmMaxBytes||Infinity);
  const maxAxis=codec.maxAxis;
  const maxWorkingPixels=useStreaming?Number.MAX_SAFE_INTEGER:Math.floor(budgetBytes/bytesPerPixel);
  const maxContainerPixels=Number.isFinite(maxContainerBytes)?Math.floor(maxContainerBytes/encodedBytesPerPixel):Number.MAX_SAFE_INTEGER;
  const maxPixels=Math.min(maxWorkingPixels,maxContainerPixels);
  const validDims=Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>=1&&height>=1;
  const workingBufferBytes=validDims?width*height*bytesPerPixel:NaN;
  const estimatedEncodedBytes=validDims?width*height*encodedBytesPerPixel:NaN;
  const withinAxis=validDims&&width<=maxAxis&&height<=maxAxis;
  const withinPayload=validDims&&estimatedEncodedBytes<=maxContainerBytes;
  const withinBudget=validDims&&(useStreaming||workingBufferBytes<=budgetBytes);
  let reason=null;
  if(!validDims)reason='invalid-dimensions';
  else if(!withinAxis)reason='codec-max-axis';
  else if(!withinPayload)reason='codec-max-payload';
  else if(!withinBudget)reason='runtime-memory-budget';
  return {
    ok:reason===null,reason,format:fmt,bits:effectiveBits,bytesPerPixel,
    workingBufferBytes,bufferBytes:workingBufferBytes,
    encodedBytesPerPixel,estimatedEncodedBytes,maxContainerBytes,budgetBytes,
    maxAxis,maxPixels,streaming:Boolean(streaming),streamingEncoder:Boolean(codec.streamingEncoder),
    effectiveStreaming:useStreaming
  };
}
export function assertExportLimits(spec){
  const check=exportLimitsFor(spec);
  if(check.ok)return check;
  const fmtLabel=check.format.toUpperCase();
  if(check.reason==='codec-max-axis'){
    throw Object.assign(Error(t('export.codecs.axisLimit', { format: fmtLabel, maxAxis: check.maxAxis }, '{format} 한 변 최대 크기는 {maxAxis}px입니다.')),{code:'EXPORT_OUTPUT_LIMIT',exportLimits:check});
  }
  if(check.reason==='runtime-memory-budget'||check.reason==='codec-max-payload'){
    const isPayload=check.reason==='codec-max-payload';
    const needMiB=Math.ceil((isPayload?check.estimatedEncodedBytes:check.workingBufferBytes)/(1024*1024));
    const budgetMiB=Math.floor((isPayload?check.maxContainerBytes:check.budgetBytes)/(1024*1024));
    throw Object.assign(Error(t('export.codecs.memoryLimit', { format: fmtLabel, needMiB, budgetMiB }, '{format} 단일 버퍼 출력 크기({needMiB}MiB)가 현재 메모리 한도({budgetMiB}MiB)를 초과합니다. 크기를 조정하거나 잘라내어 내보내세요.')),{code:'EXPORT_OUTPUT_LIMIT',exportLimits:check});
  }
  throw Object.assign(Error(t('export.codecs.sizeError', null, '출력 크기가 형식 또는 메모리 제한을 초과합니다.')),{code:'EXPORT_OUTPUT_LIMIT',exportLimits:check});
}
export const limits={get maxPixels(){return Math.floor(defaultRuntimeExportBudgetBytes()/4);},maxAxis:65535,get maxBytes(){return defaultRuntimeExportBudgetBytes();}};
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
  const room=Math.max(windowBytes,512*1024-stride);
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
      for(let x=0;x<bpp;x++){
        const r=row[x],u=(r-prev[x])&255;
        sub+=r<128?r:256-r;
        up+=u<128?u:256-u;
      }
      for(let x=bpp;x<stride;x++){
        const r=row[x],s=(r-row[x-bpp])&255,u=(r-prev[x])&255;
        sub+=s<128?s:256-s;
        up+=u<128?u:256-u;
      }
      filter=sub<up?1:2;
    }
    // The previous row can be overwritten once the predictor is chosen.
    // Sub/Up operate bytewise, so swapping each pair while writing preserves
    // both predictor scores and the PNG16 big-endian residuals in one pass.
    if(bits===16&&littleEndian){
      if(filter===1){
        for(let x=0;x<bpp;x+=2){prev[x]=row[x+1];prev[x+1]=row[x];}
        for(let x=bpp;x<stride;x+=2){prev[x]=(row[x+1]-row[x+1-bpp])&255;prev[x+1]=(row[x]-row[x-bpp])&255;}
      }else if(filter===2){
        for(let x=0;x<stride;x+=2){const lo=(row[x]-prev[x])&255;prev[x]=(row[x+1]-prev[x+1])&255;prev[x+1]=lo;}
      }else{
        for(let x=0;x<stride;x+=2){prev[x]=row[x+1];prev[x+1]=row[x];}
      }
    }else if(filter===1){
      for(let x=0;x<bpp;x++)prev[x]=row[x];
      for(let x=bpp;x<stride;x++)prev[x]=row[x]-row[x-bpp];
    }else if(filter===2){
      for(let x=0;x<stride;x++)prev[x]=row[x]-prev[x];
    }else prev.set(row);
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
export function png(pixels,width,height,bits,effort,metadata,icc,limitOptions){
  if(bits!==8&&bits!==16)throw new RangeError('PNG requires 8 or 16 bits per channel');
  const check=exportLimitsFor({width,height,format:'png',bits,runtimeBudgetBytes:limitOptions?.runtimeBudgetBytes,streaming:Boolean(limitOptions?.streaming)});
  if(!check.ok)throw new RangeError(`PNG dimensions (${width}x${height}) exceed ${check.reason} (maxAxis=${check.maxAxis}, maxPixels=${check.maxPixels})`);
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
// Generation-stamped flat Int32Array replaces JS Map + clear() with O(1) resets.
const lzwTable=new Int32Array(512*256);
let lzwGen=0;
export function tiffLzw(bytes,effort=6){
  if(bytes&&!(bytes instanceof Uint8Array||Array.isArray(bytes)||ArrayBuffer.isView(bytes))&&typeof bytes[Symbol.iterator]==='function'){
    bytes=Uint8Array.from(bytes);
  }else if(bytes&&typeof bytes.length!=='number'){
    bytes=Uint8Array.from(bytes);
  }
  const len=bytes?.length??0;
  const eff=Number.isFinite(effort)?Math.max(0,effort):0;
  const cap=Math.min(508,258+Math.min(250,32+Math.round(eff*21)));
  const maxBytes=Math.ceil((len+(len>>>5)+4)*9/8)+8;
  let out=new Uint8Array(maxBytes),pos=0;
  let next=258,buffer=0,bits=0,prefix=-1;
  if(++lzwGen>=0x3fffff){lzwTable.fill(0);lzwGen=1;}
  let gen=lzwGen;
  const ensure=need=>{if(pos+need>out.length){const grown=new Uint8Array(Math.max(out.length*2,pos+need+64));grown.set(out.subarray(0,pos));out=grown;}};
  const emit=code=>{
    buffer=(buffer<<9)|code;bits+=9;
    if(pos+2>out.length)ensure(2);
    while(bits>=8){bits-=8;out[pos++]=(buffer>>>bits)&255;}
    buffer&=(1<<bits)-1;
  };
  emit(256);
  for(let i=0;i<len;i++){
    const byte=bytes[i]&255;
    if(prefix<0){prefix=byte;continue;}
    const key=(prefix<<8)|byte,entry=lzwTable[key];
    if((entry>>>9)===gen){prefix=entry&511;continue;}
    emit(prefix);
    lzwTable[key]=(gen<<9)|next++;
    prefix=byte;
    if(next>=cap){
      emit(256);
      if(++lzwGen>=0x3fffff){lzwTable.fill(0);lzwGen=1;}
      gen=lzwGen;next=258;
    }
  }
  if(prefix>=0)emit(prefix);
  emit(257);
  if(bits){if(pos>=out.length)ensure(1);out[pos++]=(buffer<<(8-bits))&255;}
  return out.slice(0,pos);
}
function classicTiffHeaderBytes(main,exif=[],gps=[]){
  const groups=[main.filter(t=>![34665,34853].includes(t.tag)),exif,gps];
  const mainCount=groups[0].length+(exif.length?1:0)+(gps.length?1:0);
  let cursor=8+(mainCount?2+12*mainCount+4:0);
  for(let i=1;i<groups.length;i++)if(groups[i].length)cursor+=2+12*groups[i].length+4;
  for(const group of groups)for(const entry of group)if(entry.data.length>4)cursor+=(entry.data.length+1)&~1;
  return cursor;
}
function classicTiffLimitError(needBytes){
  const maxBytes=CODEC_SPEC_LIMITS.tiff.maxPayloadBytes;
  return Object.assign(Error(t('export.codecs.memoryLimit', {
    format: 'TIFF',
    needMiB: Math.ceil(needBytes/(1024*1024)),
    budgetMiB: Math.floor(maxBytes/(1024*1024)),
  }, 'TIFF 출력 크기({needMiB}MiB)가 Classic TIFF 32비트 오프셋 한도({budgetMiB}MiB)를 초과합니다. 크기를 조정하거나 잘라내어 내보내세요.')),{code:'EXPORT_OUTPUT_LIMIT'});
}
export function tiff(pixels,width,height,bits,compression,effort,metadata,icc){
  const rows=64,sampleBytes=bits===16?2:1,maxTiffBytes=CODEC_SPEC_LIMITS.tiff.maxPayloadBytes;
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width>CODEC_SPEC_LIMITS.tiff.maxAxis||height>CODEC_SPEC_LIMITS.tiff.maxAxis){
    assertExportLimits({width,height,format:'tiff',bits});
  }
  const stripCount=Math.ceil(height/rows);
  const rawPayloadBytes=width*height*4*sampleBytes;
  const estHeaderBytes=8+2+12*(16+(metadata?.main?.length||0)+(metadata?.exif?.length||0)+(metadata?.gps?.length||0))+4+stripCount*8+(icc?.length||0)+(metadata?.xmp?.length||0);
  if(compression==='none'&&estHeaderBytes+rawPayloadBytes>maxTiffBytes){
    throw classicTiffLimitError(estHeaderBytes+rawPayloadBytes);
  }
  const strips=[],offsets=[],counts=[];let offset=0;
  for(let y=0;y<height;y+=rows){
    const values=pixels.subarray(y*width*4,Math.min(height,y+rows)*width*4);
    let bytes;
    if(bits===8){
      bytes=values instanceof Uint8Array?values
        :values instanceof Uint8ClampedArray?new Uint8Array(values.buffer,values.byteOffset,values.byteLength)
        :Uint8Array.from(values);
    }else if(littleEndian&&values instanceof Uint16Array){
      bytes=new Uint8Array(values.buffer,values.byteOffset,values.byteLength);
    }else{
      bytes=new Uint8Array(values.length*2);
      for(let i=0;i<values.length;i++){const n=values[i];bytes[i*2]=n&255;bytes[i*2+1]=(n>>>8)&255;}
    }
    const data=compression==='deflate'?zlibSync(bytes,{level:level(effort)}):compression==='lzw'?tiffLzw(bytes,effort):bytes;
    if(estHeaderBytes+offset+data.length>maxTiffBytes){
      throw classicTiffLimitError(estHeaderBytes+offset+data.length);
    }
    offsets.push(offset);counts.push(data.length);strips.push(data);offset+=data.length;
  }
  const tags=[tag(256,4,width),tag(257,4,height),tag(258,3,[bits,bits,bits,bits]),tag(259,3,{none:1,lzw:5,deflate:8}[compression]),tag(262,3,2),tag(273,4,offsets),tag(274,3,1),tag(277,3,4),tag(278,4,rows),tag(279,4,counts),tag(284,3,1),tag(338,3,2),...metadata.main.filter(e=>e.tag!==274)];
  if(icc)tags.push(tag(34675,7,icc));if(metadata.xmp)tags.push(tag(700,1,metadata.xmp));if(metadata.iptc)metadata.warnings.push(t('export.codecs.tiffWarning', null, 'TIFF 출력에서는 Photoshop IPTC 원문을 제외했습니다.'));
  const payloadAt=classicTiffHeaderBytes(tags,metadata.exif,metadata.gps);
  if(payloadAt+offset>maxTiffBytes){
    throw classicTiffLimitError(payloadAt+offset);
  }
  return tiffDocument(tags,metadata.exif,metadata.gps,concat(strips));
}
export function jpegOptions(options,width=0,height=0){
  const e=options.effort;
  // Above ~60MP, MozJPEG's multi-pass progressive/Huffman coefficient buffering can exceed
  // the 2 GiB WASM32 heap; switch cleanly to single-pass sequential baseline so 100MP+ encodes reliably.
  if(width*height>60_000_000){
    return {quality:options.quality,baseline:true,progressive:false,optimize_coding:false,trellis_multipass:false,trellis_opt_zero:false,trellis_opt_table:false,trellis_loops:1};
  }
  return {quality:options.quality,progressive:e>=3,optimize_coding:e>0,trellis_multipass:e>=6,trellis_opt_zero:e>=7,trellis_opt_table:e>=8,trellis_loops:1+Math.floor(e/2)};
}
export function webpOptions(options){return {quality:options.lossless?options.effort*10:options.quality,lossless:options.lossless?1:0,method:Math.round(options.effort*.6),exact:1};}
export function isAllocationFailure(err){
  return err instanceof RangeError || /\boom\b|out of memory|(?:cannot|could not|failed to) allocate|std::bad_alloc|malloc failed|memory access|allocation failed/i.test(String(err?.message||err||''));
}
const WASM_RETAIN_INPUT_BYTES=64*1024*1024;
const WASM_RETAIN_HEAP_BYTES=96*1024*1024;
function wasmHeapBytes(mod){
  return mod?.HEAPU8?.buffer?.byteLength ?? mod?.HEAPU8?.byteLength ?? 0;
}
export function createCodecPool(loaders,{maxRetainInputBytes=WASM_RETAIN_INPUT_BYTES,maxRetainHeapBytes=WASM_RETAIN_HEAP_BYTES}={}){
  const states=Object.fromEntries(Object.keys(loaders).map(name=>[name,{factory:null,instance:null,queue:Promise.resolve()}]));
  function evict(name){if(states[name])states[name].instance=null;}
  function evictOtherLarge(activeName,force){
    for(const name of Object.keys(states)){
      if(name===activeName)continue;
      const inst=states[name].instance;
      if(inst&&(force||wasmHeapBytes(inst)>maxRetainHeapBytes/2))states[name].instance=null;
    }
  }
  async function loadFactory(name){
    const state=states[name];
    if(!state.factory){
      state.factory=Promise.resolve().then(()=>loaders[name]()).catch(err=>{state.factory=null;throw err;});
    }
    return state.factory;
  }
  function run(name,inputBytes,fn){
    const state=states[name];
    const exec=async()=>{
      evictOtherLarge(name,inputBytes>maxRetainInputBytes);
      const {factory,defaultOptions}=await loadFactory(name);
      if(!state.instance){
        state.instance=await factory();
      }
      const mod=state.instance;
      try{
        const result=await fn(mod,defaultOptions);
        if(inputBytes>maxRetainInputBytes||wasmHeapBytes(mod)>maxRetainHeapBytes){
          state.instance=null;
        }
        return result;
      }catch(err){
        state.instance=null;
        throw err;
      }
    };
    const next=state.queue.then(exec,exec);
    state.queue=next.then(()=>{},()=>{});
    return next;
  }
  return {run,evict,hasInstance:name=>Boolean(states[name]?.instance)};
}
const wasmPool=createCodecPool({
  jpeg:()=>Promise.all([import('./vendor/export-codecs/jpeg/codec/enc/mozjpeg_enc.js'),import('./vendor/export-codecs/jpeg/meta.js')])
    .then(([{default:factory},{defaultOptions}])=>({factory,defaultOptions})),
  webp:()=>Promise.all([import('./vendor/export-codecs/webp/codec/enc/webp_enc.js'),import('./vendor/export-codecs/webp/meta.js')])
    .then(([{default:factory},{defaultOptions}])=>({factory,defaultOptions})),
});
export async function encode(pixels,width,height,request,metadata,icc){
  const o=request.options;let encoded;
  const color=ExportColor.normalize(request.color),errors=ExportColor.validate(request.color,request.format,o.bitDepth);if(errors.length)throw Error(errors[0]);
  if(color.mode==='sdr'&&color.gamut!=='srgb'&&!icc)throw Error(t('export.codecs.iccError', null, '광색역 SDR 출력에는 올바른 ICC 프로파일이 필요합니다.'));
  metadata.profileName=ExportColor.spaces[color.gamut].name;if(color.mode==='pq'){metadata.cicp=[9,16,0,1];icc=null;}
  assertExportLimits({width,height,format:request.format,bits:['jpeg','webp'].includes(request.format)?8:o.bitDepth,colorMode:color.mode,streaming:Boolean(request.streaming),runtimeBudgetBytes:request.runtimeBudgetBytes});
  if(request.format==='png')return png(pixels,width,height,o.bitDepth,o.effort,metadata,icc,{runtimeBudgetBytes:request.runtimeBudgetBytes,streaming:Boolean(request.streaming)});
  if(request.format==='tiff')return tiff(pixels,width,height,o.bitDepth,o.compression,o.effort??0,metadata,icc);
  if(request.format==='dng')return dng(pixels,width,height,o,color,metadata);
  if(request.format==='exr'){const result=exr(pixels,width,height,o,color);if(result.clippedHalf)metadata.warnings.push(t('export.codecs.halfWarning', { count: result.clippedHalf }, 'HALF 범위(±65504)를 넘는 채널 {count}개를 제한했습니다. FLOAT32를 사용하면 더 큰 값을 보존할 수 있습니다.'));return result.bytes;}
  if(request.format==='jpeg'||request.format==='webp'){
    const fmt=request.format,inputBytes=width*height*4;
    try{
      encoded=await wasmPool.run(fmt,inputBytes,(module,defaultOptions)=>{
        const opts=fmt==='jpeg'?{...defaultOptions,...jpegOptions(o,width,height)}:{...defaultOptions,...webpOptions(o)};
        const out=new Uint8Array(module.encode(pixels,width,height,opts)).slice();
        if(fmt==='webp'&&!out.length)throw Error(t('export.codecs.webpError', null, 'WebP 인코딩 실패'));
        return out;
      });
    }catch(err){
      if(isAllocationFailure(err)){
        const fmtLabel=fmt.toUpperCase();
        throw Object.assign(Error(t('export.codecs.memoryLimit', {
          format: fmtLabel,
          needMiB: Math.ceil(inputBytes/(1024*1024)),
          budgetMiB: Math.floor(exportLimitsFor({width,height,format:fmt,bits:8,runtimeBudgetBytes:request.runtimeBudgetBytes,streaming:Boolean(request.streaming)}).budgetBytes/(1024*1024)),
        }, '{format} 단일 버퍼 출력 크기가 현재 WASM 메모리 한도를 초과했습니다. 크기를 조정하여 내보내세요.')),{code:'EXPORT_OUTPUT_LIMIT',cause:err});
      }
      throw err;
    }
    return fmt==='jpeg'?jpegMetadata(encoded,metadata,icc):webpMetadata(encoded,metadata,icc,width,height);
  }
  throw Error(t('export.codecs.encoderError', null, '이 형식의 인코더가 연결되지 않았습니다.'));
}
export function archive(files){const entries={};for(const file of files){if(Object.hasOwn(entries,file.name))throw Error(t('export.codecs.zipError', null, 'ZIP 파일명이 중복됩니다.'));entries[file.name]=file.bytes;}return zipSync(entries,{level:0});}
