const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
import './ainr-execution.js';
import {mixedPacing} from './web-nr-mixed-pacing.mjs';
import './raw-nr-contract.js';
import './raw-nr-profiles.js';
import './web-nr-mixed-profile.js';
import './web-nr-core.js';
import './web-nr-tensor-input.js';
import './web-nr-mode-input.js';
import './web-nr-parameter-input.js';
import './web-nr-fold-input.js';
import './web-nr-mixed-graph.js';
const C=globalThis.WebNRCore;
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');

// Per-job AbortController state (never reuse a single module-scoped controller;
// a cancelled job must never permanently poison subsequent jobs in this worker).
let activeJob=null;

const checkedFetch=async(path,expected,fetchFn=fetch,abortSignal)=>{
  const response=await fetchFn(path,{cache:'no-store',...(abortSignal?{signal:abortSignal}:{})});
  if(!response.ok)throw Object.assign(Error(t('webnr.mixedWorker.assetError', { path }, 'Browser runtime asset unavailable: {path}')+` (HTTP ${response.status})`),{code:'WEB_NR_ASSET_HTTP',status:response.status});
  const bytes=await response.arrayBuffer();
  if(expected&&await hash(bytes)!==expected)throw Object.assign(Error(t('webnr.mixedWorker.hashError', null, 'Browser runtime asset hash differs')),{code:'WEB_NR_ASSET_HASH'});
  return bytes;
};

export async function fetchBurnWasm(wasmPath,expectedSha256,{fetchFn=fetch,abortSignal,pathname=globalThis.location?.pathname||''}={}){
  let directError=null;
  try{
    return await checkedFetch(wasmPath,expectedSha256,fetchFn,abortSignal);
  }catch(error){
    if(abortSignal?.aborted||error.name==='AbortError')throw error;
    directError=error;
    // Only fall back to split static parts when single-file is missing/unavailable (e.g. HTTP 404/503 on Pages).
    if(error.code==='WEB_NR_ASSET_HASH')throw error;
  }
  const prefersEditor=pathname.startsWith('/editor/');
  const manifestPaths=prefersEditor
    ?['/editor/web-nr/mixed-runtime-parts/manifest.json','/web-nr/mixed-runtime-parts/manifest.json']
    :['/web-nr/mixed-runtime-parts/manifest.json','/editor/web-nr/mixed-runtime-parts/manifest.json'];
  let manifest=null,manifestError=null;
  for(const manifestPath of manifestPaths){
    try{
      const res=await fetchFn(manifestPath,{cache:'no-store',...(abortSignal?{signal:abortSignal}:{})});
      if(!res.ok){manifestError=Error(`HTTP ${res.status} (${manifestPath})`);continue;}
      manifest=await res.json();
      break;
    }catch(error){
      if(abortSignal?.aborted||error.name==='AbortError')throw error;
      manifestError=error;
    }
  }
  if(!manifest){
    throw Object.assign(Error(`${directError.message}; split manifest unavailable: ${manifestError?.message||'not found'}`),{code:directError.code||'WEB_NR_ASSET_HTTP'});
  }
  if(!Array.isArray(manifest.parts)||!manifest.parts.length||manifest.parts.length>8||
     !Number.isSafeInteger(manifest.bytes)||manifest.bytes<=0||manifest.bytes>64*1024*1024||
     (expectedSha256&&manifest.sha256!==expectedSha256)){
    throw Object.assign(Error(t('webnr.mixedWorker.hashError', null, 'Browser runtime asset hash differs')),{code:'WEB_NR_ASSET_HASH'});
  }
  const assembled=new Uint8Array(manifest.bytes);
  let offset=0;
  for(const part of manifest.parts){
    const partUrl=typeof part==='string'?part:part?.url;
    if(typeof partUrl!=='string'||!/^\/(?:editor\/)?web-nr\/mixed-runtime-parts\/part-\d{2}\.bin$/.test(partUrl)){
      throw Object.assign(Error(t('webnr.mixedWorker.assetError', { path: String(partUrl) }, 'Browser runtime asset unavailable: {path}')),{code:'WEB_NR_ASSET_INVALID'});
    }
    const partBytes=new Uint8Array(await checkedFetch(partUrl,part?.sha256||null,fetchFn,abortSignal));
    if(part?.bytes!==undefined&&partBytes.byteLength!==part.bytes){
      throw Object.assign(Error(t('webnr.mixedWorker.hashError', null, 'Browser runtime asset hash differs')),{code:'WEB_NR_ASSET_SIZE'});
    }
    if(offset+partBytes.byteLength>assembled.byteLength){
      throw Object.assign(Error(t('webnr.mixedWorker.hashError', null, 'Browser runtime asset hash differs')),{code:'WEB_NR_ASSET_SIZE'});
    }
    assembled.set(partBytes,offset);
    offset+=partBytes.byteLength;
  }
  if(offset!==manifest.bytes){
    throw Object.assign(Error(t('webnr.mixedWorker.hashError', null, 'Browser runtime asset hash differs')),{code:'WEB_NR_ASSET_SIZE'});
  }
  if(expectedSha256&&await hash(assembled)!==expectedSha256){
    throw Object.assign(Error(t('webnr.mixedWorker.hashError', null, 'Browser runtime asset hash differs')),{code:'WEB_NR_ASSET_HASH'});
  }
  return assembled.buffer;
}

export function formatPrecisionError(max,relative,adapterInfo){
  const adapterLabel=adapterInfo?[adapterInfo.vendor,adapterInfo.description||adapterInfo.architecture].filter(Boolean).join(' '):'';
  const detail=`max=${max.toExponential(3)}, rel=${relative.toExponential(3)}${adapterLabel?', adapter='+adapterLabel:''}`;
  return `${t('webnr.mixedWorker.precisionError', null, 'WebGPU model numerical admission failed')} (${detail})`;
}

export function combineFallbackErrors(directError,burnError){
  return Object.assign(
    Error(`Direct WebGPU: ${directError.message} | Burn WASM: ${burnError.message}`),
    {code:directError.code||burnError.code||'WEB_NR_EXECUTION',directError:directError.message,burnError:burnError.message}
  );
}

async function admit({modelBundle,runtime,request,workingBudgetBytes,disableDirect},progress,signal){
 const start=performance.now(),engines=AINRExecution.mixedBackends;
 const probe=runtime.probe,input=new Float32Array(await checkedFetch(probe.inputPath,probe.inputSha256,fetch,signal));
 const expected=new Float32Array(await checkedFetch(probe.outputPath,probe.outputSha256,fetch,signal));
 const primary=request.expectedBackend===engines.direct;
 if(!primary&&request.expectedBackend!==engines.burn)throw Error(t('webnr.mixedWorker.backendError', null, 'Unexpected mixed backend'));
 let directFallback=primary&&disableDirect?'disabled':null;
 async function attempt(direct){
  let mixed;
  try{
   const provider=direct?engines:runtime;
   await checkedFetch(provider.modulePath,provider.moduleSha256,fetch,signal);
   const binding=await import(provider.modulePath);
   if(!direct)await binding.default({module_or_path:await fetchBurnWasm(runtime.wasmPath,runtime.wasmSha256,{abortSignal:signal})});
   mixed=await WebNRMixedGraph.prepare({...modelBundle,mode:request.execution.mode,engineModule:binding,workingBudgetBytes,signal});
   progress(t('webnr.mixedWorker.gpuPhase', null, 'WebGPU 준비'));
   const initialized=await mixed.initializeDiagnostic();
   progress(t('webnr.mixedWorker.verificationPhase', null, 'WebGPU 수치 검증'));
   const actual=await mixed.inferDiagnosticTile(input.slice(),32,32);
   if(!(actual instanceof Float32Array)||actual.length!==expected.length)throw Error(t('webnr.mixedWorker.shapeError', null, 'WebGPU model probe shape differs'));
   let squared=0,energy=0,max=0;
   for(let i=0;i<actual.length;i++){const d=actual[i]-expected[i];if(!Number.isFinite(actual[i]))throw Error(t('webnr.mixedWorker.nonfiniteError', null, 'Nonfinite WebGPU probe'));max=Math.max(max,Math.abs(d));squared+=d*d;energy+=expected[i]*expected[i];}
   const relative=energy?Math.sqrt(squared/energy):Math.sqrt(squared);
   if(max>0.0005||relative>0.0001){
    const info=initialized?.adapterInfo||null;
    console.warn('[WebNR] WEB_NR_PRECISION admission failed:',{direct,max,relative,adapterInfo:info});
    throw Object.assign(Error(formatPrecisionError(max,relative,info)),{code:'WEB_NR_PRECISION',maxAbs:max,relativeRMSE:relative,adapterInfo:info});
   }
   const resources={...initialized,core:256,halo:128,parameterInputClosure:mixed.parameterInputClosure,
    inputSourceSha256s:[...modelBundle.files.keys()].sort(),directFallback};
   const admission={modelCalls:1,...(direct?{moduleSha256:engines.moduleSha256}:{wasmSha256:runtime.wasmSha256}),
    probeOutputSha256:probe.outputSha256,population:actual.length,maxAbs:max,relativeRMSE:relative,milliseconds:performance.now()-start};
   return {mixed,resources,admission};
  }catch(error){mixed?.close();throw error;}
 }
 let directError=null;
 if(primary&&!disableDirect){
  try{return await attempt(true);}
  catch(error){
   if(signal.aborted||error.name==='AbortError')throw error;
   directError=error;
   directFallback='rejected';
   console.warn('Direct WebGPU admission failed, retrying with Burn:',error.message);
  }
 }
 try{
  return await attempt(false);
 }catch(burnError){
  if(signal.aborted||burnError.name==='AbortError'||!directError)throw burnError;
  throw combineFallbackErrors(directError,burnError);
 }
}

export async function handleMixedWorkerMessage(job, postMessageFn = (...args) => self.postMessage(...args)) {
 const jobId=job?.jobId??null;
 const reply=(payload,transfers)=>postMessageFn({jobId,...payload},transfers);
 if(job?.type==='cancel'){
  if(activeJob && (job.jobId===undefined || activeJob.jobId===job.jobId)){
   activeJob.controller.abort();
  }
  return;
 }
 // Validate op and enforce strict single-flight admission BEFORE claiming activeJob
 // so invalid ops or overlapping jobs can NEVER clobber cancellation ownership.
 if(job?.type!=='infer'){
  reply({error:{code:'WEB_NR_EXECUTION',name:'Error',message:t('webnr.mixedWorker.operationError', null, 'Unknown browser NR operation')}});
  return;
 }
 if(activeJob){
  reply({error:{code:'BUSY',name:'Error',message:'Mixed worker already has an active job'}});
  return;
 }
 const jobController=new AbortController();
 const {signal}=jobController;
 const entry={jobId,controller:jobController};
 activeJob=entry;
 try{
  const {fileName,prepared,request,runtime}=job;
  if(new Uint8Array(new Uint32Array([0x01020304]).buffer)[0]!==4)throw Error(t('webnr.mixedWorker.endianError', null, 'Little-endian browser required'));
  const cohort=AINRExecution.webMixedModes[request.execution?.mode];if(!cohort||!AINRExecution.equal(runtime,cohort.runtime)||!AINRExecution.equal(request.expectedExecutionIdentity,cohort.identity))throw Error(t('webnr.mixedWorker.cohortError', null, 'Browser runtime cohort differs'));
  if(request.execution?.contract!==AINRExecution.webContract||!['GREEN','UNKNOWN'].includes(request.execution.chipPolicy?.verdict)||request.execution.chipPolicy.eligible===false||request.execution.chipPolicy.physicalVerified!==false)throw Error(t('webnr.mixedWorker.chipError', null, 'Browser chip policy is not admitted'));
  if(request.strength===0){reply({bypass:true,modelCalls:0});return;}
  if(!self.isSecureContext||!self.crossOriginIsolated||!self.navigator.gpu)throw Object.assign(Error(t('webnr.mixedWorker.capabilityError', null, 'This browser Worker requires secure isolated WebGPU')),{code:'WEB_NR_CAPABILITY'});
  const progress=(phase,value=null)=>reply({progress:{phase,value}});
  const {packed,original,recipe,camera,asShotWb}=prepared;
  WebNRMixedProfile.assert(camera,recipe.profile);
  if(packed.descriptor.localPattern.map(channel=>channel[0]).join('')!==recipe.basis.cfa)
    throw Error(t('webnr.mixedWorker.bayerError', null, 'Packed Bayer pattern differs from RAW basis'));
  // Packing already maps every Bayer phase to R, G1, B, G2 planes.
  if(!AINRExecution.equal(asShotWb,request.execution.asShotWb))throw Error(t('webnr.mixedWorker.wbError', null, 'Hotpixel as-shot WB mismatch'));
  const preHotpixelSha256=await hash(packed.data),g=asShotWb.slice();if(g[3]<=0)g[3]=g[1];const gains=g.map(v=>v/g[1]);
  signal.throwIfAborted();
  progress(t('webnr.mixedWorker.preparePhase', null, '핫픽셀 보정 준비'));const hpStart=performance.now(),hr=runtime.hotpixel;
  await checkedFetch(hr.modulePath,hr.moduleSha256,fetch,signal);const {createGpuHotpixel}=await import(hr.modulePath),shader=new TextDecoder().decode(await checkedFetch(hr.shaderPath,hr.shaderSha256,fetch,signal));
  const hpSession=await createGpuHotpixel(shader,{signal});let hp,hpAdmission;
  try{
   const p=hr.probe,input=new Float32Array(await checkedFetch(p.inputPath,p.inputSha256,fetch,signal)),expected=new Float32Array(await checkedFetch(p.outputPath,p.outputSha256,fetch,signal)),stages=new Float32Array(await checkedFetch(p.stagesPath,p.stagesSha256,fetch,signal));
   const result=await hpSession.run(input,p.height,p.width,{...p.parameters,captureStages:true,signal}),count=p.height*p.width*4;let maxAbs=0,candidateDecisionMismatch=0,gateMismatch=0;
   if(result.data.length!==expected.length||result.stages?.length!==1||stages.length!==count*2)throw Error(t('webnr.mixedWorker.probeShapeError', null, 'GPU HP probe shape differs'));
   for(let i=0;i<expected.length;i++){if(!Number.isFinite(result.data[i]))throw Error(t('webnr.mixedWorker.probeFiniteError', null, 'GPU HP probe nonfinite'));maxAbs=Math.max(maxAbs,Math.abs(result.data[i]-expected[i]));}
   for(let i=0;i<count;i++){if((result.stages[0].candidates[i]>0)!==(stages[i]>0))candidateDecisionMismatch++;if(result.stages[0].mask[i]!==stages[count+i])gateMismatch++;}
   if(maxAbs>2e-5||candidateDecisionMismatch||gateMismatch)throw Error(t('webnr.mixedWorker.oracleError', null, 'GPU HP existing CPU numeric oracle differs'));
   hpAdmission={probeCalls:1,population:expected.length,inputSha256:p.inputSha256,outputSha256:p.outputSha256,stagesSha256:p.stagesSha256,maxAbs,candidateDecisionMismatch,gateMismatch};
   hp=await hpSession.run(packed.data,packed.shape[2],packed.shape[3],{a:recipe.profile.a[0],b:recipe.profile.b[0],strength:request.strength,gains,signal,core:hr.tiling.core,onProgress:({completed,total})=>progress(t('webnr.mixedWorker.correctionPhase', null, '핫픽셀 보정'),completed/total)});
  }finally{hpSession.destroy();}
  signal.throwIfAborted();
  const correctedSha256=await hash(hp.data),hotpixel={algorithm:hp.algorithm,backend:hr.backend,sourceSha256:hr.sourceSha256,moduleSha256:hr.moduleSha256,shaderSha256:hr.shaderSha256,radius:hp.radius,halo:hp.halo,core:hr.tiling.core,gains:hp.gains,exp:hp.exp,precision:hp.precision,changed:hp.changed,inputSha256:preHotpixelSha256,correctedSha256,milliseconds:performance.now()-hpStart,device:hp.device,admission:hpAdmission,resources:hp.resources};
  signal.throwIfAborted();
  progress(t('webnr.mixedWorker.modelPhase', null, '로컬 모델 확인'));
  const pacing=mixedPacing(job.targetDutyFraction);
  const {mixed,resources,admission}=await admit(job,progress,signal);
  const session={async infer_tile(input,h,w){
   const started=performance.now(),result=await mixed.inferDiagnosticTile(input,h,w);
   signal.throwIfAborted();
   await pacing.afterTile(performance.now()-started);
   signal.throwIfAborted();
   return result;
  }};
  try{
   const [,channels,height,width]=packed.shape;if(channels!==8)throw Error(t('webnr.mixedWorker.packedError', null, 'Expected packed RAW8'));
   const output=await C.runTiles(hp.data,height,width,session,{...resources,onProgress:({phase,value,completedTiles,totalTiles})=>reply({progress:{phase,value,completedTiles,totalTiles}})});
   signal.throwIfAborted();
   const normalized=RawNRContract.unpack(packed,{format:'normalized-rgbg-f32-v1',nrFingerprint:packed.fingerprint,padding:'present',shape:[1,4,height,width],data:output});
   const delta=new Float32Array(original.length);
   for(let i=0;i<delta.length;i++){delta[i]=Math.fround(normalized.data[i]-original[i]);if(!Number.isFinite(delta[i])||Math.abs(Math.fround(original[i]+delta[i])-normalized.data[i])>2e-6+2e-5*Math.abs(normalized.data[i]))throw Error(t('webnr.mixedWorker.deltaError', null, 'Web RAW delta recomposition mismatch'));}
   resources.pacing=pacing.telemetry;
   const descriptor=packed.descriptor,source={path:fileName,sha256:request.source.identity.sha256,assetId:request.source.identity.assetId,metadata:{make:camera.make,model:camera.model,iso:camera.iso}};
   const originalSha256=await hash(original);
   signal.throwIfAborted();
   const outputSha256=await hash(normalized.data);
   signal.throwIfAborted();
   const deltaSha256=await hash(delta);
   signal.throwIfAborted();
   const meta={version:1,format:'web-nr-normalized-input-v1',execution:request.execution,source,modelHash:recipe.model.sha256,strength:request.strength,sigmaScale:3.1,wbApplied:false,active:recipe.basis.active,black:recipe.basis.normalization.black,white:recipe.basis.normalization.white,pattern:descriptor.localPattern,padding:descriptor.modelPadding,profile:{id:recipe.profile.id,iso:recipe.profile.iso,a:recipe.profile.a[0],b:recipe.profile.b[0]},fingerprint:packed.fingerprint,input:{shape:packed.shape,bytes:packed.data.byteLength,sha256:preHotpixelSha256},original:{shape:[normalized.height,normalized.width],bytes:original.byteLength,sha256:originalSha256}};
   const report={contract:AINRExecution.webContract,chipPolicy:request.execution.chipPolicy,verdict:'GREEN',requestId:request.execution.requestId,fingerprint:meta.fingerprint,source,inputSha256:meta.input.sha256,originalSha256:meta.original.sha256,outputSha256,deltaSha256,shape:meta.original.shape,strength:request.strength,sigmaScale:3.1,wbApplied:false,bypass:false,modelCalls:C.tiles(height,width).length+1,executionStarted:true,executionIdentity:request.expectedExecutionIdentity,actualBackend:resources.backend,basis:{active:meta.active,pattern:meta.pattern,black:meta.black,white:meta.white,padding:meta.padding,asShotWb:request.execution.asShotWb},webAdmission:admission,webResources:resources,hotpixel};
   signal.throwIfAborted();
   reply({request:meta,report,recipe,payload:delta},[delta.buffer]);
  }finally{mixed.close();}
 }catch(error){
  const code=error?.name==='AbortError'?'ABORTED':(error?.code||'WEB_NR_EXECUTION');
  reply({error:{code,name:error?.name||'Error',message:error?.message||String(error)}});
 }finally{
  if(activeJob===entry)activeJob=null;
 }
}

if(typeof self!=='undefined')self.onmessage=({data:job})=>handleMixedWorkerMessage(job);
