import './raw-frame.js';
import { formatRawDecodeError } from './linear-dng-reader.mjs';

let source = null;
let running = null;
let initializing = false;
let initializingToken = null;
let lifecycleGen = 0;
let invalidationGen = 0;
let disposing = false;
let warming = null;
let warmedDeveloper = null;
let sceneLoadPromise = null;

function isHealthyWarmGpuDeveloper(dev){
  return Boolean(dev && !dev.disposed && !dev.forceCpu && !dev.preferCpu && !dev.lost);
}

async function warmMosaic(){
  if (isHealthyWarmGpuDeveloper(warmedDeveloper)) return warmedDeveloper;
  if (warmedDeveloper) {
    try { warmedDeveloper.dispose?.(); } catch {}
    warmedDeveloper = null;
  }
  const myInvalidationGen = invalidationGen;
  // The GPU module statically imports the ordered color dependencies.
  const {SceneRawDeveloper}=await import('./scene-raw-gpu.js');
  if (!globalThis.navigator?.gpu || disposing || myInvalidationGen !== invalidationGen) {
    return null;
  }
  const developer=new SceneRawDeveloper({forceCpu:false});
  try{
    await developer.initialize();
    if (disposing || myInvalidationGen !== invalidationGen || !isHealthyWarmGpuDeveloper(developer)) {
      try { developer.dispose?.(); } catch {}
      return null;
    }
    warmedDeveloper=developer;
    return developer;
  }catch{
    // Never retain a CPU-fallback developer as a shared warm GPU developer so
    // transient init failure on one source does not poison subsequent GPU opens.
    try { developer.dispose?.(); } catch {}
    return null;
  }
}

// Parallelize the 16 scene module imports in 4 strict dependency waves
// (preserving every globalThis registration dependency without a 16-step waterfall).
function loadScene(){
  if(sceneLoadPromise)return sceneLoadPromise;
  const p=(async()=>{
    await Promise.all([
      import('./color-engine.js'),
      import('./scene-tone.js'),
      import('./scene-balance.js'),
      import('./scene-curves.js'),
      import('./scene-oklab.js'),
      import('./scene-film.js'),
      import('./scene-optics.js'),
      import('./scene-lut.js'),
      import('./raw-default-profile.js'),
      import('./ainr-execution.js'),
    ]);
    await Promise.all([
      import('./scene-wheels.js'),
      import('./scene-effects.js'),
      import('./raw-delta-work.js'),
    ]);
    await Promise.all([
      import('./scene-color.js'),
      import('./scene-source-wb.js'),
    ]);
    await import('./scene-region.js');
  })().catch(error=>{
    if(sceneLoadPromise===p)sceneLoadPromise=null;
    throw error;
  });
  sceneLoadPromise=p;
  return p;
}

// Speculative scene module preload; errors clear sceneLoadPromise so init() retries cleanly.
if(self.name==='scene-region')loadScene().catch(()=>{});
const matches = message => source && message.sourceId === source.sourceId && message.generation === source.generation;
const matchesInit = message => initializingToken && message.sourceId === initializingToken.sourceId && message.generation === initializingToken.generation;
const fail = (message,error) => {
  const formatted = formatRawDecodeError(error);
  self.postMessage({type:'error',sourceKey:message.sourceKey,sourceId:message.sourceId,generation:message.generation,
    jobId:message.jobId,requestId:message.requestId,error:{name:error?.name||'Error',code:error?.code||'SAMPLE_FAILED',
      message:formatted.message,maxOutputPixels:error?.maxOutputPixels}});
};

self.onmessage = async ({data:message}) => {
  if(message.type==='warm-mosaic'&&!source&&!initializing&&!disposing){
    if(!isHealthyWarmGpuDeveloper(warmedDeveloper)){
      if(warmedDeveloper){try{warmedDeveloper.dispose?.();}catch{} warmedDeveloper=null;}
      warming??=warmMosaic().catch(()=>null).finally(()=>{warming=null;});
    }
    return;
  }
  if(message.type==='cancel') {
    if(matches(message) && running?.jobId===message.jobId) running.cancelled=true;
    return;
  }
  if(message.type==='release-source') {
    if(running){
      if(!message.sourceId || matches(message)) running.cancelled=true;
      fail(message, Object.assign(Error('Cannot release source while sample is running'), {code:'BUSY'}));
      return;
    }
    // Reject mismatched sourceId/generation tokens cleanly instead of posting a false 'released' ack.
    if(message.sourceId !== undefined && !matches(message) && !matchesInit(message)){
      fail(message, Object.assign(Error('Source token does not match retained or initializing source'), {code:'STALE_SOURCE'}));
      return;
    }
    // Bump lifecycleGen and invalidationGen so any in-flight async init() or warmMosaic() is invalidated.
    lifecycleGen++;
    invalidationGen++;
    if(source){
      if(source.ownedDeveloper && source.developer && source.developer !== warmedDeveloper){
        try{source.developer.dispose?.();}catch{/* best-effort */}
      }
      source=null;
    }
    if(warmedDeveloper && !isHealthyWarmGpuDeveloper(warmedDeveloper)){
      try{warmedDeveloper.dispose?.();}catch{/* best-effort */}
      warmedDeveloper=null;
    }else if(warmedDeveloper && !warmedDeveloper.busy){
      try{warmedDeveloper.clear?.();}catch{/* best-effort */}
    }
    self.postMessage({
      type:'released',
      sourceId:message.sourceId,
      generation:message.generation,
      developerRetained:isHealthyWarmGpuDeveloper(warmedDeveloper),
    });
    return;
  }
  if(message.type==='dispose') {
    disposing=true;
    lifecycleGen++;
    invalidationGen++;
    const activeTask=running;
    if(activeTask){
      activeTask.cancelled=true;
      // Wait for active sample to finish before disposing developer/GPU buffers!
      await activeTask.done.catch(()=>{});
    }
    if(source?.ownedDeveloper && source.developer && source.developer !== warmedDeveloper){
      try{source.developer.dispose?.();}catch{/* best-effort */}
    }
    source=null;
    const pendingWarm=warming;
    warming=null;
    if(warmedDeveloper){
      try{warmedDeveloper.dispose?.();}catch{/* best-effort */}
      warmedDeveloper=null;
    }
    if(pendingWarm){
      pendingWarm.then(dev=>{if(dev&&!dev.disposed)try{dev.dispose?.();}catch{}}).catch(()=>{});
    }
    disposing=false;
    self.postMessage({type:'disposed'});
    return;
  }
  if(message.type==='init') {
    if(disposing){fail(message,Object.assign(Error('Worker is disposing'),{code:'DISPOSED'}));return;}
    if(source || running || initializing){fail(message,Error('Source already installed'));return;}
    const myGen=++lifecycleGen;
    const token={sourceId:message.sourceId,generation:message.generation,gen:myGen};
    initializing=true;
    initializingToken=token;
    let developer=null,ownedDeveloper=false;
    const checkLifecycle=()=>{
      if(disposing || myGen!==lifecycleGen){
        throw Object.assign(Error('Init superseded by release or dispose'),{name:'AbortError',code:'ABORTED'});
      }
    };
    try {
      const image=message.image;
      const scene=image?.colorContract?.processingModel==='scene-dwg-v1';
      if(scene){await loadScene();checkLifecycle();}
      let sample,developerReused=false;
      if(scene && image.mosaic){
        // The retained plane is sensor-sized. The sampler alone inverts
        // display ROIs and rotates the demosaiced leases.
        if(image.storage!==image.colorContract.storage||
           image.width!==(image.mosaic.displayWidth??image.width)||
           image.height!==(image.mosaic.displayHeight??image.height))
          throw Object.assign(Error('Invalid Bayer display or storage contract'),{code:'SCENE_RAW_UNSUPPORTED'});
        const {mosaicSampler,SceneRawDeveloper}=await import('./scene-raw-gpu.js');
        checkLifecycle();
        if(message.forceCpu){
          // Never mutate a shared GPU developer with forceCpu/preferCpu flags.
          developer=new SceneRawDeveloper({forceCpu:true});
          developer.forceCpu=true;
          developer.preferCpu=true;
          ownedDeveloper=true;
        }else if(isHealthyWarmGpuDeveloper(warmedDeveloper)){
          developer=warmedDeveloper;
          developerReused=true;
        }else{
          if(warmedDeveloper){
            try{warmedDeveloper.dispose?.();}catch{}
            warmedDeveloper=null;
          }
          const warmed=warming ? await warming : null;
          checkLifecycle();
          if(isHealthyWarmGpuDeveloper(warmed)){
            developer=warmed;
            warmedDeveloper=warmed;
            developerReused=true;
          }else{
            if(warmed && !warmed.disposed){try{warmed.dispose?.();}catch{}}
            developer=new SceneRawDeveloper({forceCpu:false});
            warmedDeveloper=developer;
          }
        }
        sample=mosaicSampler(image,developer);
      }else{
        if(scene)SceneRegion.validate(image);
        if((!scene&&(!(image?.data instanceof Uint16Array)||image.bits!==16)) || image.colors!==3 ||
          !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) || image.width<1 || image.height<1 ||
          image.data.length!==image.width*image.height*3 || image.data.byteLength>512*1024*1024)
          throw Error('Invalid retained RGB16 source');
        sample=(scene?SceneRegion.sample:RawFrame.sampleRegion).bind(null,image);
      }
      checkLifecycle();
      source={sourceId:message.sourceId,generation:message.generation,image,scene,sample,developer,ownedDeveloper};
      self.postMessage({
        type:'ready',
        sourceId:source.sourceId,
        generation:source.generation,
        retainedBytes:image.data.byteLength,
        developerReused,
        ...(scene?{sourceKey:SceneColor.sourceKey(image.colorContract)}:{})
      });
    }catch(error){
      if(developer){
        if(ownedDeveloper && developer !== warmedDeveloper){
          try{developer.dispose?.();}catch{}
        }else if(developer === warmedDeveloper && (disposing || myGen !== lifecycleGen || !isHealthyWarmGpuDeveloper(developer))){
          try{developer.dispose?.();}catch{}
          warmedDeveloper=null;
        }
      }
      fail(message,error);
    }finally{
      if(initializingToken===token){
        initializing=false;
        initializingToken=null;
      }
    }
    return;
  }
  if(message.type!=='sample') return;
  if(disposing || !matches(message)) {fail(message,{code:'STALE_SOURCE',message:'Source token is not retained'});return;}
  if(running) {fail(message,{code:'BUSY',message:'A sample is already running'});return;}
  let resolveDone;
  const task={jobId:message.jobId,cancelled:false,done:new Promise(r=>{resolveDone=r;})};
  running=task;
  const activeSource=source;
  try {
    const start=performance.now();
    const read=()=>activeSource.sample(message.region,message.width,message.height,
      {contentRegion:message.contentRegion,cancelled:()=>task.cancelled});
    let frame;
    try{frame=await read();}
    catch(error){
      const {image,developer}=activeSource;
      if(error.code!=='SCENE_HALF_RANGE_OVERFLOW'||!developer||image.storage!=='f16')throw error;
      // Discard every half row. Keep the promoted contract for subsequent reads.
      image.storage='f32';
      image.storageReason='half-range-promotion';
      delete image.range;
      image.colorContract={...image.colorContract,storage:'f32'};
      activeSource.sample=(await import('./scene-raw-gpu.js')).mosaicSampler(image,developer);
      frame=await read();
    }
    if(task.cancelled) {const error=new Error('Region request cancelled');error.name='AbortError';error.code='ABORTED';throw error;}
    frame.metrics={...frame.metrics,sampleMs:performance.now()-start,outputBytes:frame.data.byteLength,retainedBytes:activeSource.image.data.byteLength,
      persistentScratchBytes:activeSource.scene?0:RawFrame.regionScratchBytes()};
    self.postMessage({type:'sampled',sourceId:message.sourceId,generation:message.generation,
      jobId:message.jobId,requestId:message.requestId,frame},[frame.data.buffer]);
  }catch(error){
    // Even a cancelled retry may already have permanently promoted the sampler.
    if(activeSource?.developer&&activeSource.image.storage==='f32')message.sourceKey=SceneColor.sourceKey(activeSource.image.colorContract);
    fail(message,error);
  }finally{
    // If a runtime GPU fallback turned the shared warm developer into CPU-only,
    // detach it so the next GPU source probes WebGPU fresh instead of inheriting sticky CPU fallback.
    if(activeSource?.developer && activeSource.developer === warmedDeveloper && !isHealthyWarmGpuDeveloper(warmedDeveloper)){
      warmedDeveloper=null;
      activeSource.ownedDeveloper=true;
    }
    running=null;
    resolveDone();
  }
};
