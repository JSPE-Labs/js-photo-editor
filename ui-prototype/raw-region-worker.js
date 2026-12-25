import './raw-frame.js';
import { formatRawDecodeError } from './linear-dng-reader.mjs';

let source = null;
let running = null;
let initializing = false;
let warming;
async function warmMosaic(){
  // The GPU module statically imports the ordered color dependencies.
  const {SceneRawDeveloper}=await import('./scene-raw-gpu.js');
  const developer=new SceneRawDeveloper();
  if(!globalThis.navigator?.gpu){
    developer.markCpuFallback('no-navigator-gpu');
    return developer;
  }
  try{await developer.initialize();return developer;}
  catch(error){
    // Keep sticky CPU fallback state so tile 1 never re-tries broken WebGPU.
    developer.markCpuFallback(error);
    return developer;
  }
}
async function loadScene(){
  await import('./color-engine.js');
  await import('./scene-tone.js');
  await import('./scene-balance.js');
  await import('./scene-curves.js');
  await import('./scene-oklab.js');
  await import('./scene-wheels.js');
  await import('./scene-film.js');
  await import('./scene-effects.js');
  await import('./scene-optics.js');
  await import('./scene-lut.js');
  await import('./raw-default-profile.js');
  await import('./scene-color.js');
  await import('./ainr-execution.js');
  await import('./raw-delta-work.js');
  await import('./scene-source-wb.js');
  await import('./scene-region.js');
}
const loading=self.name==='scene-region'?loadScene():null;
loading?.catch(()=>{}); // Report failures through the init response below.
const matches = message => source && message.sourceId === source.sourceId && message.generation === source.generation;
const fail = (message,error) => {
  const formatted = formatRawDecodeError(error);
  self.postMessage({type:'error',sourceKey:message.sourceKey,sourceId:message.sourceId,generation:message.generation,
    jobId:message.jobId,requestId:message.requestId,error:{name:error?.name||'Error',code:error?.code||'SAMPLE_FAILED',
      message:formatted.message,maxOutputPixels:error?.maxOutputPixels}});
};

self.onmessage = async ({data:message}) => {
  if(message.type==='warm-mosaic'&&!source&&!initializing){
    warming??=warmMosaic().catch(()=>null);
    return;
  }
  if(message.type==='cancel') {
    if(matches(message) && running?.jobId===message.jobId) running.cancelled=true;
    return;
  }
  if(message.type==='init') {
    if(source || running || initializing){fail(message,Error('Source already installed'));return;}
    initializing=true;
    try {
      const image=message.image;
      const scene=image?.colorContract?.processingModel==='scene-dwg-v1';
      if(scene){await (loading||loadScene());}
      let sample,developer;
      if(scene && image.mosaic){
        // The retained plane is sensor-sized. The sampler alone inverts
        // display ROIs and rotates the demosaiced leases.
        if(image.storage!==image.colorContract.storage||
           image.width!==(image.mosaic.displayWidth??image.width)||
           image.height!==(image.mosaic.displayHeight??image.height))
          throw Object.assign(Error('Invalid Bayer display or storage contract'),{code:'SCENE_RAW_UNSUPPORTED'});
        const {mosaicSampler,SceneRawDeveloper}=await import('./scene-raw-gpu.js');
        developer=(await warming)||new SceneRawDeveloper({forceCpu:Boolean(message.forceCpu)});
        if(message.forceCpu){developer.forceCpu=true;developer.preferCpu=true;}
        sample=mosaicSampler(image,developer);
      }else{
        warming?.then(dev=>dev?.dispose());
        if(scene)SceneRegion.validate(image);
        if((!scene&&(!(image?.data instanceof Uint16Array)||image.bits!==16)) || image.colors!==3 ||
          !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) || image.width<1 || image.height<1 ||
          image.data.length!==image.width*image.height*3 || image.data.byteLength>512*1024*1024)
          throw Error('Invalid retained RGB16 source');
        sample=(scene?SceneRegion.sample:RawFrame.sampleRegion).bind(null,image);
      }
      source={sourceId:message.sourceId,generation:message.generation,image,scene,sample,developer};
      self.postMessage({type:'ready',sourceId:source.sourceId,generation:source.generation,retainedBytes:image.data.byteLength,...(scene?{sourceKey:SceneColor.sourceKey(image.colorContract)}:{})});
    }catch(error){fail(message,error);}finally{initializing=false;}
    return;
  }
  if(message.type!=='sample') return;
  if(!matches(message)) {fail(message,{code:'STALE_SOURCE',message:'Source token is not retained'});return;}
  if(running) {fail(message,{code:'BUSY',message:'A sample is already running'});return;}
  const task={jobId:message.jobId,cancelled:false};running=task;
  try {
    const start=performance.now();
    const read=()=>source.sample(message.region,message.width,message.height,
      {contentRegion:message.contentRegion,cancelled:()=>task.cancelled});
    let frame;
    try{frame=await read();}
    catch(error){
      const {image,developer}=source;
      if(error.code!=='SCENE_HALF_RANGE_OVERFLOW'||!developer||image.storage!=='f16')throw error;
      // Discard every half row. Keep the promoted contract for subsequent reads.
      image.storage='f32';
      image.storageReason='half-range-promotion';
      delete image.range;
      image.colorContract={...image.colorContract,storage:'f32'};
      source.sample=(await import('./scene-raw-gpu.js')).mosaicSampler(image,developer);
      frame=await read();
    }
    if(task.cancelled) {const error=new Error('Region request cancelled');error.name='AbortError';error.code='ABORTED';throw error;}
    frame.metrics={...frame.metrics,sampleMs:performance.now()-start,outputBytes:frame.data.byteLength,retainedBytes:source.image.data.byteLength,
      persistentScratchBytes:source.scene?0:RawFrame.regionScratchBytes()};
    self.postMessage({type:'sampled',sourceId:message.sourceId,generation:message.generation,
      jobId:message.jobId,requestId:message.requestId,frame},[frame.data.buffer]);
  }catch(error){
    // Even a cancelled retry may already have permanently promoted the sampler.
    if(source.developer&&source.image.storage==='f32')message.sourceKey=SceneColor.sourceKey(source.image.colorContract);
    fail(message,error);
  }finally{running=null;}
};
