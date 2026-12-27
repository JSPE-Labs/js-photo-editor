import LibRawModule from './vendor/libraw-wasm/libraw.js';
import './raw-frame.js';
import {inspectLinearDng,decodeLinearDngToRgb16,formatRawDecodeError} from './linear-dng-reader.mjs';
// Only device/pipelines survive a job. Never capture a LibRaw instance,
// its shared heap, the input File or unpacked pixels in this promise.
let warming,cached,gpuUnavailable=!globalThis.navigator?.gpu;
function warmDeveloper(){
  if(gpuUnavailable)return null;
  if(cached?.lost||cached?.error||cached?.preferCpu){
    if(cached.preferCpu){gpuUnavailable=true;cached.dispose();cached=null;warming=null;return null;}
    cached.dispose();cached=null;warming=null;
  }
  if(cached)return {developer:cached,compileMs:0};
  return warming??=import('./scene-raw-gpu.js').then(async({SceneRawDeveloper})=>{
    const developer=new SceneRawDeveloper(),start=performance.now();
    try{
      await developer.initialize();cached=developer;
      return {developer,compileMs:performance.now()-start};
    }catch(error){
      gpuUnavailable=true;
      developer.markCpuFallback(error);
      return {developer,compileMs:0};
    }
  }).catch(()=>{gpuUnavailable=true;return null;}).then(value=>{if(!value||value.developer?.preferCpu)warming=null;return value;});
}
if(self.name==='scene-open'&&!gpuUnavailable)warmDeveloper();

// The bundled Emscripten pthread mailbox otherwise leaves a waitAsync
// promise rooted after raw.delete(), retaining the entire shared heap.
// Select its built-in message fallback only during factory initialization
// in this dedicated, single-job decoder. Restore before unpack/development.
async function createDecoder(factory,wasmMemory,reusable){
  const wait=Atomics.waitAsync;
  if(!reusable||!wait)return factory({wasmMemory});
  try{
    Atomics.waitAsync=undefined;
    return await factory({wasmMemory});
  }finally{Atomics.waitAsync=wait;}
}
self.onmessage=async({data:{file,maxEdge=1600,halfSize=false,mode,regionSource,retentionPolicy,fitGrid,sourceId,generation,rawBackend='auto',forceCpu=false,storage='f16',storagePolicy=storage,sourceDevelop,whiteBalancePick,rawDeltaPayload,rawDeltaIdentity}})=>{
  let raw, gpuSession, module;
  try {
    const start=performance.now();
    const legacyDevelop=mode==='rgb16'&&sourceDevelop!==undefined;
    const mayBeDng=!file?.name||/\.dng$/i.test(file.name);
    let bytes=null,read=0,linearDngInfo=null;
    if(mayBeDng){
      bytes=new Uint8Array(await file.arrayBuffer());
      read=performance.now();
      linearDngInfo=inspectLinearDng(bytes);
    }
    // Supported LinearRaw DNGs bypass LibRaw WASM completely (no 256 MiB heap,
    // supports Deflate Predictor 1/2/3 and full 32-bit float HDR precision).
    if(linearDngInfo){
      if(mode==='scene'||legacyDevelop){
        const produce=legacyDevelop?(await import('./legacy-raw-nr-producer.mjs')).produceLegacyNR:(await import('./scene-raw-producer.js')).produceScene;
        const result=await produce(null,bytes,{regionSource,retentionPolicy,fitGrid,sourceId,generation,
          storage,storagePolicy,sourceDevelop,whiteBalancePick,rawDeltaPayload,rawDeltaIdentity,linearDngInfo});
        bytes=null;
        const transfer=[result.image.data.buffer];
        if(result.initialFit)transfer.push(result.initialFit.data.buffer);
        self.postMessage({type:'decoded',sourceId,generation,...result,metrics:{...result.metrics,fileBytes:file.size,
          initMs:0,readMs:read-start,wasmHeapBytes:0,totalWorkerMs:performance.now()-start}},transfer);
        return;
      }
      const decodeStart=performance.now();
      const {image,metadata}=decodeLinearDngToRgb16(bytes,linearDngInfo);
      const decoded=performance.now();
      bytes=null;
      if(mode==='rgb16'){
        const metrics={initMs:0,readMs:read-start,openMs:0,decodeMs:decoded-decodeStart,
          totalWorkerMs:performance.now()-start,fileBytes:file.size,decodedBytes:image.data.byteLength,
          wasmHeapBytes:0,decodedWidth:image.width,decodedHeight:image.height,
          decodeCount:1,metadataMs:0,developBackend:metadata.developBackend,gpuFallbackReason:'',
          transferredBytes:image.data.byteLength,retainedBytes:image.data.byteLength};
        self.postMessage({type:'decoded',sourceId,generation,image,metadata,metrics},[image.data.buffer]);
        return;
      }
      const convertStart=performance.now(),frame=RawFrame.convert(image,maxEdge),converted=performance.now();
      const metrics={initMs:0,readMs:read-start,openMs:0,decodeMs:decoded-decodeStart,metadataMs:0,
        convertMs:converted-convertStart,totalWorkerMs:converted-start,fileBytes:file.size,
        decodedBytes:image.data.byteLength,previewBytes:frame.data.byteLength,wasmHeapBytes:0,halfSize,
        decodedWidth:image.width,decodedHeight:image.height,developBackend:metadata.developBackend,gpuFallbackReason:''};
      self.postMessage({frame,metadata,metrics},[frame.data.buffer]);
      return;
    }
    let wasmMemory=new WebAssembly.Memory({initial:4096,maximum:32768,shared:true});
    // Fetch the scene module graph while LibRaw starts, keeping the WASM
    // heap owned by this single decode (and disposable on cancellation).
    const scene=mode==='scene'?import('./scene-raw-producer.js'):null;
    scene?.catch(()=>{});
    const useCpu=Boolean(forceCpu||rawBackend==='cpu'||gpuUnavailable);
    const needsGPU=!useCpu&&scene&&!sourceDevelop?.rawDelta&&(fitGrid!==undefined||retentionPolicy!=='exact-bayer-on-demand');
    const warm=needsGPU?warmDeveloper():null;
    const factory=mode==='scene'||legacyDevelop?(await import('./vendor/libraw-scene/libraw.js')).default:LibRawModule;
    // Overlap file.arrayBuffer() I/O with LibRaw WASM decoder instantiation for non-DNG RAWs.
    const bytesPromise=!bytes?file.arrayBuffer().then(buf=>({bytes:new Uint8Array(buf),doneAt:performance.now()})):null;
    bytesPromise?.catch(()=>{});
    module=await createDecoder(factory,wasmMemory,scene&&regionSource&&!sourceDevelop?.rawDelta);
    const ready=performance.now();
    raw=new module.LibRaw();
    if(bytesPromise){
      const loaded=await bytesPromise;
      bytes=loaded.bytes;
      read=loaded.doneAt;
    }
    if(mode==='scene'||legacyDevelop){
      const produce=legacyDevelop?(await import('./legacy-raw-nr-producer.mjs')).produceLegacyNR:(await scene).produceScene;
      const onMosaic=retentionPolicy==='exact-bayer-on-demand'||useCpu?undefined:
        ()=>self.postMessage({type:'warm-mosaic',sourceId,generation});
      const result=await produce(raw,bytes,{regionSource,retentionPolicy,fitGrid,onMosaic,sourceId,generation,
        storage,storagePolicy,sourceDevelop,whiteBalancePick,rawDeltaPayload,rawDeltaIdentity,warming:warm,linearDngInfo:null,forceCpu:useCpu});
      if(!useCpu&&result?.metrics?.producer?.startsWith('scene-cpu-')&&result?.metrics?.fallbackReason?.includes('SCENE_GPU_UNAVAILABLE'))gpuUnavailable=true;
      const wasmHeapBytes=wasmMemory.buffer.byteLength;
      raw.delete();raw=null;module=null;wasmMemory=null;bytes=null;
      const transfer=[result.image.data.buffer];
      if(result.initialFit)transfer.push(result.initialFit.data.buffer);
      self.postMessage({type:'decoded',sourceId,generation,...result,metrics:{...result.metrics,fileBytes:file.size,
        initMs:ready-start,readMs:Math.max(0,read-ready),wasmHeapBytes,totalWorkerMs:performance.now()-start}},transfer);
      return;
    }
    const settings={outputBps:16,outputColor:1,gamm:[1,1,0,0,0,0],useCameraWb:true,useAutoWb:false,noAutoBright:true,halfSize:mode==='rgb16'?false:halfSize,userQual:3,noInterpolation:false,userFlip:-1};
    raw.open(bytes,settings);
    const metadata=raw.metadata(false), opened=performance.now();
    if(metadata.raw_width*metadata.raw_height>80000000)throw Error('RAW exceeds the current 80 MP decode limit');
    let image,detailedMetadata,gpuMetrics={},developBackend='wasm',gpuFallbackReason='',reopen=false,metadataMs=0;
    const details=()=>{const t=performance.now();try{return raw.metadata(true);}finally{metadataMs+=performance.now()-t;}};
    if(rawBackend!=='cpu' && !settings.halfSize && navigator.gpu) {
      try {
        const before=details();
        const {RawGpuSession,supportsRawGpu}=await import('./raw-gpu-client.js');
        if(!supportsRawGpu(before)) {
          if(rawBackend==='gpu')throw Error('RAW source is outside the validated GPU profile');
          gpuFallbackReason='unsupported-source-profile';
        } else {
          gpuSession=new RawGpuSession();
          const kickoff=performance.now();await gpuSession.initializationStarted;
          gpuMetrics.gpuPrepareWaitMs=performance.now()-kickoff;
          const prep=performance.now();reopen=true;
          raw.open(bytes,{...settings,outputColor:0,noInterpolation:true,userFlip:0});
          const sparse=raw.imageData();gpuMetrics.cpuPreprocessMs=performance.now()-prep;
          detailedMetadata=details();
          const result=await gpuSession.develop(sparse,{...detailedMetadata,filters:before.filters});
          image=result.image;Object.assign(gpuMetrics,result.metrics);developBackend='webgpu-ahd';
        }
      }catch(error){
        if(rawBackend==='gpu')throw error;
        gpuFallbackReason=formatRawDecodeError(error,module).message;detailedMetadata=null;
      }finally{gpuSession?.dispose();gpuSession=null;}
    } else if(rawBackend==='gpu')throw Error('WebGPU RAW unavailable for this environment or half-size request');
    if(!image){if(reopen)raw.open(bytes,settings);image=raw.imageData();}
    const decoded=performance.now();
    // Source precision is metadata, not the 16-bit output container. Inspect it
    // after unpack/process; forward only the compact fields needed by the UI.
    let sourceBits=0;
    try { const color=(detailedMetadata||details())?.color_data;sourceBits=Number(color?.raw_bps)||0;const wb=color?.cam_mul;if(Array.isArray(wb)&&wb.length===4&&wb.every((v,i)=>Number.isFinite(v)&&(i===3?v>=0:v>0)))metadata.asShotWb=wb.slice(); } catch { /* Preserve image decode if optional metadata is unavailable. */ }
    metadata.color_data={raw_bps:Number.isInteger(sourceBits)&&sourceBits>0&&sourceBits<=32?sourceBits:0};
    metadata.sourceBitDepth=metadata.color_data.raw_bps||null;
    metadata.decodedBitDepth=image.bits;
    metadata.developBackend=developBackend;
    if(mode==='rgb16') {
      if(image.data.byteLength>512*1024*1024)throw Error('SOURCE_BUDGET: RGB16 exceeds 512 MiB');
      const metrics={initMs:ready-start,readMs:Math.max(0,read-ready),openMs:opened-read,decodeMs:decoded-opened,
        totalWorkerMs:performance.now()-start,fileBytes:file.size,decodedBytes:image.data.byteLength,
        wasmHeapBytes:wasmMemory.buffer.byteLength,decodedWidth:image.width,decodedHeight:image.height,
        decodeCount:1,metadataMs,developBackend,gpuFallbackReason,...gpuMetrics,transferredBytes:image.data.byteLength,retainedBytes:image.data.byteLength};
      self.postMessage({type:'decoded',sourceId,generation,image,metadata,metrics},[image.data.buffer]);
      return;
    }
    const convertStart=performance.now(),frame=RawFrame.convert(image,maxEdge), converted=performance.now();
    const metrics={initMs:ready-start,readMs:Math.max(0,read-ready),openMs:opened-read,decodeMs:decoded-opened,metadataMs,convertMs:converted-convertStart,totalWorkerMs:converted-start,fileBytes:file.size,decodedBytes:image.data.byteLength,previewBytes:frame.data.byteLength,wasmHeapBytes:wasmMemory.buffer.byteLength,halfSize,decodedWidth:image.width,decodedHeight:image.height,developBackend,gpuFallbackReason,...gpuMetrics};
    self.postMessage({frame,metadata,metrics},[frame.data.buffer]);
  }catch(e){const formatted=formatRawDecodeError(e,module);self.postMessage({sourceId,generation,error:formatted.message,code:formatted.code});}finally{gpuSession?.dispose();raw?.delete();}
};
