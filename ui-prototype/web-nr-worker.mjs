const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
import './ainr-execution.js';
import './raw-nr-contract.js';
import './raw-nr-profiles.js';
import './web-nr-mixed-profile.js';
import './web-nr-core.js';
const C=globalThis.WebNRCore;
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
const checkedFetch=async(path,expected)=>{const response=await fetch(path,{cache:'no-store'});if(!response.ok)throw Error(t('webnr.worker.assetError', { path }, 'Browser runtime asset unavailable: {path}'));const bytes=await response.arrayBuffer();if(expected&&await hash(bytes)!==expected)throw Error(t('webnr.worker.hashError', null, 'Browser runtime asset hash differs'));return bytes;};
self.onmessage=async({data:job})=>{
 try{
  if(job.type!=='infer')throw Error(t('webnr.worker.operationError', null, 'Unknown browser NR operation'));
  const {fileName,prepared,request,modelFile,runtime,workingBudgetBytes}=job;
  if(new Uint8Array(new Uint32Array([0x01020304]).buffer)[0]!==4)throw Error(t('webnr.worker.endianError', null, 'Little-endian browser required'));
  if(!AINRExecution.equal(runtime,AINRExecution.webRuntime)||!AINRExecution.equal(request.expectedExecutionIdentity,AINRExecution.webIdentity))throw Error(t('webnr.worker.cohortError', null, 'Browser runtime cohort differs'));
  if(request.execution?.contract!==AINRExecution.webContract||!['GREEN','UNKNOWN'].includes(request.execution.chipPolicy?.verdict)||request.execution.chipPolicy.eligible===false||request.execution.chipPolicy.physicalVerified!==false)throw Error(t('webnr.worker.chipError', null, 'Browser chip policy is not admitted'));
  if(request.strength===0){self.postMessage({bypass:true,modelCalls:0});return;}
  if(!self.isSecureContext||!self.crossOriginIsolated||!self.navigator.gpu)throw Object.assign(Error(t('webnr.worker.capabilityError', null, 'This browser Worker requires secure isolated WebGPU')),{code:'WEB_NR_CAPABILITY'});
  const progress=(phase,value=null)=>self.postMessage({progress:{phase,value}});
  const {packed,original,recipe,camera,asShotWb}=prepared;
  WebNRMixedProfile.assert(camera,recipe.profile);
  if(packed.descriptor.localPattern.map(channel=>channel[0]).join('')!==recipe.basis.cfa)
    throw Error(t('webnr.worker.bayerError', null, 'Packed Bayer pattern differs from RAW basis'));
  if(!AINRExecution.equal(asShotWb,request.execution.asShotWb))throw Error(t('webnr.worker.wbError', null, 'Hotpixel as-shot WB mismatch'));
  const preHotpixelSha256=await hash(packed.data),g=asShotWb.slice();if(g[3]<=0)g[3]=g[1];const gains=g.map(v=>v/g[1]);
  progress(t('webnr.worker.preparePhase', null, '핫픽셀 보정 준비'));const hpStart=performance.now(),hr=runtime.hotpixel;
  await checkedFetch(hr.modulePath,hr.moduleSha256);const {createGpuHotpixel}=await import(hr.modulePath),shader=new TextDecoder().decode(await checkedFetch(hr.shaderPath,hr.shaderSha256));
  const hpSession=await createGpuHotpixel(shader);let hp,hpAdmission;
  try{
   const p=hr.probe,input=new Float32Array(await checkedFetch(p.inputPath,p.inputSha256)),expected=new Float32Array(await checkedFetch(p.outputPath,p.outputSha256)),stages=new Float32Array(await checkedFetch(p.stagesPath,p.stagesSha256));
   const result=await hpSession.run(input,p.height,p.width,{...p.parameters,captureStages:true}),count=p.height*p.width*4;let maxAbs=0,candidateDecisionMismatch=0,gateMismatch=0;
   if(result.data.length!==expected.length||result.stages?.length!==1||stages.length!==count*2)throw Error(t('webnr.worker.probeShapeError', null, 'GPU HP probe shape differs'));
   for(let i=0;i<expected.length;i++){if(!Number.isFinite(result.data[i]))throw Error(t('webnr.worker.probeFiniteError', null, 'GPU HP probe nonfinite'));maxAbs=Math.max(maxAbs,Math.abs(result.data[i]-expected[i]));}
   for(let i=0;i<count;i++){if((result.stages[0].candidates[i]>0)!==(stages[i]>0))candidateDecisionMismatch++;if(result.stages[0].mask[i]!==stages[count+i])gateMismatch++;}
   if(maxAbs>2e-5||candidateDecisionMismatch||gateMismatch)throw Error(t('webnr.worker.oracleError', null, 'GPU HP existing CPU numeric oracle differs'));
   hpAdmission={probeCalls:1,population:expected.length,inputSha256:p.inputSha256,outputSha256:p.outputSha256,stagesSha256:p.stagesSha256,maxAbs,candidateDecisionMismatch,gateMismatch};
   hp=await hpSession.run(packed.data,packed.shape[2],packed.shape[3],{a:recipe.profile.a[0],b:recipe.profile.b[0],strength:request.strength,gains,core:hr.tiling.core,onProgress:({completed,total})=>progress(t('webnr.worker.correctionPhase', null, '핫픽셀 보정'),completed/total)});
  }finally{hpSession.destroy();}
  const correctedSha256=await hash(hp.data),hotpixel={algorithm:hp.algorithm,backend:hr.backend,sourceSha256:hr.sourceSha256,moduleSha256:hr.moduleSha256,shaderSha256:hr.shaderSha256,radius:hp.radius,halo:hp.halo,core:hr.tiling.core,gains:hp.gains,exp:hp.exp,precision:hp.precision,changed:hp.changed,inputSha256:preHotpixelSha256,correctedSha256,milliseconds:performance.now()-hpStart,device:hp.device,admission:hpAdmission,resources:hp.resources};
  progress(t('webnr.worker.modelPhase', null, '로컬 모델 확인'));const packageInfo=await C.openModel(modelFile);
  const moduleBytes=await checkedFetch(runtime.wasmPath,runtime.wasmSha256);
  await checkedFetch(runtime.modulePath,runtime.moduleSha256);
  const binding=await import(runtime.modulePath);await binding.default({module_or_path:moduleBytes});
  const session=new binding.WebAinr(packageInfo.manifest,workingBudgetBytes);
  try{
   for(const row of packageInfo.ranges)session.add_tensor(row.name,await packageInfo.read(row));
   progress(t('webnr.worker.gpuPhase', null, 'WebGPU 준비'));const resources=JSON.parse(await session.initialize());
   progress(t('webnr.worker.verificationPhase', null, 'WebGPU 수치 검증'));
   const probe=runtime.probe,input=new Float32Array(await checkedFetch(probe.inputPath,probe.inputSha256)),expected=new Float32Array(await checkedFetch(probe.outputPath,probe.outputSha256));
   const actual=await session.infer_tile(input,32,32);
   if(!(actual instanceof Float32Array)||actual.length!==expected.length)throw Error(t('webnr.worker.shapeError', null, 'WebGPU model probe shape differs'));
   let squared=0,energy=0,max=0;
   for(let i=0;i<actual.length;i++){const d=actual[i]-expected[i];if(!Number.isFinite(actual[i]))throw Error(t('webnr.worker.nonfiniteError', null, 'Nonfinite WebGPU probe'));max=Math.max(max,Math.abs(d));squared+=d*d;energy+=expected[i]*expected[i];}
   const relative=energy?Math.sqrt(squared/energy):Math.sqrt(squared);
   if(max>0.0005||relative>0.0001)throw Object.assign(Error(t('webnr.worker.precisionError', null, 'WebGPU model numerical admission failed')),{code:'WEB_NR_PRECISION'});
   const [,channels,height,width]=packed.shape;if(channels!==8)throw Error(t('webnr.worker.packedError', null, 'Expected packed RAW8'));
   const output=await C.runTiles(hp.data,height,width,session,{...resources,onProgress:({phase,value})=>progress(phase,value)});
   const normalized=RawNRContract.unpack(packed,{format:'normalized-rgbg-f32-v1',nrFingerprint:packed.fingerprint,padding:'present',shape:[1,4,height,width],data:output});
   const delta=new Float32Array(original.length);
   for(let i=0;i<delta.length;i++){delta[i]=Math.fround(normalized.data[i]-original[i]);if(!Number.isFinite(delta[i])||Math.abs(Math.fround(original[i]+delta[i])-normalized.data[i])>2e-6+2e-5*Math.abs(normalized.data[i]))throw Error(t('webnr.worker.deltaError', null, 'Web RAW delta recomposition mismatch'));}
   const descriptor=packed.descriptor,source={path:fileName,sha256:request.source.identity.sha256,assetId:request.source.identity.assetId,metadata:{make:camera.make,model:camera.model,iso:camera.iso}};
   const meta={version:1,format:'web-nr-normalized-input-v1',execution:request.execution,source,modelHash:recipe.model.sha256,strength:request.strength,sigmaScale:3.1,wbApplied:false,active:recipe.basis.active,black:recipe.basis.normalization.black,white:recipe.basis.normalization.white,pattern:descriptor.localPattern,padding:descriptor.modelPadding,profile:{id:recipe.profile.id,iso:recipe.profile.iso,a:recipe.profile.a[0],b:recipe.profile.b[0]},fingerprint:packed.fingerprint,input:{shape:packed.shape,bytes:packed.data.byteLength,sha256:preHotpixelSha256},original:{shape:[normalized.height,normalized.width],bytes:original.byteLength,sha256:await hash(original)}};
   const report={contract:AINRExecution.webContract,chipPolicy:request.execution.chipPolicy,verdict:'GREEN',requestId:request.execution.requestId,fingerprint:meta.fingerprint,source,inputSha256:meta.input.sha256,originalSha256:meta.original.sha256,outputSha256:await hash(normalized.data),deltaSha256:await hash(delta),shape:meta.original.shape,strength:request.strength,sigmaScale:3.1,wbApplied:false,bypass:false,modelCalls:C.tiles(height,width).length+1,executionStarted:true,executionIdentity:request.expectedExecutionIdentity,actualBackend:'burn-webgpu-f32',basis:{active:meta.active,pattern:meta.pattern,black:meta.black,white:meta.white,padding:meta.padding,asShotWb:request.execution.asShotWb},webAdmission:{modelCalls:1,wasmSha256:runtime.wasmSha256,probeOutputSha256:probe.outputSha256,population:actual.length,maxAbs:max,relativeRMSE:relative},webResources:resources,hotpixel};
   self.postMessage({request:meta,report,recipe,payload:delta},[delta.buffer]);
  }finally{session.free();}
 }catch(error){self.postMessage({error:{code:error.code||'WEB_NR_EXECUTION',message:error.message}});}
};
