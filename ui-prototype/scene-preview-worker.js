importScripts('/color-engine.js','/scene-tone.js','/scene-balance.js','/scene-curves.js','/scene-oklab.js','/scene-wheels.js','/scene-film.js','/scene-effects.js','/scene-optics.js','/scene-lut.js','/raw-default-profile.js','/scene-color.js','/ainr-execution.js','/raw-delta-work.js','/scene-source-wb.js','/scene-work.js','/display-mapping.js','/scene-analysis.js','/display-color.js','/scene-presentation.js','/preview-analysis.js');
const sources=new Map();let active=null,analysisCache=null;
function metrics(){
  const buffers=new Set(),count=frame=>{
    const b=frame?.data.buffer;if(!b||buffers.has(b))return 0;
    buffers.add(b);return b.byteLength;
  };
  const draft=sources.get('draft');
  return {workerSourceBytes:count(sources.get('fit')?.frame)+count(sources.get('detail')?.frame)+count(sources.get('fit')?.prior?.frame)+count(sources.get('detail')?.prior?.frame),
    workerDraftBytes:count(draft?.frame)+count(draft?.draft?.frame)+count(draft?.prefix?.frame),
    workerPrefixBytes:count(sources.get('fit')?.prefix?.frame),
    workerAnalysisBytes:count(analysisCache?.frame),analysisPixels:analysisCache?.frame.data.length/4||0};
}
// Pressure fallback uses the exact native-grid tile evaluator, never a
// downsampled draft. The source may be a half checkpoint or a cropped frame.
async function tiledReference(frame,settings,checkpoint,cancelled){
  if(!self.ViewportTiles)importScripts('/preview-cache.js','/viewport-preview.js','/viewport-tiles.js');
  const {color}=SceneWork.describe(frame),colorContract={...color,storage:'f32'};
  const source={...frame,id:color.sourceId,colorContract,async readRegion({x,y},width,height){
    const data=new Float32Array(width*height*4);
    for(let row=0;row<height;row++){
      const start=((y+row)*frame.width+x)*4,to=row*width*4;
      if(color.storage==='f16')for(let i=0;i<width*4;i++)data[to+i]=SceneColor.fromHalf(frame.data[start+i]);
      else data.set(frame.data.subarray(start,start+width*4),to);
      await checkpoint();
    }
    return {width,height,colorContract,data};
  }};
  const renderer=new ViewportTiles.TileRenderer(SceneWork.tileEngine(source,{singleUse:true}),ViewportPreview,
    {tileSize:64,budget:SceneWork.tileBudget});
  const size=ViewportPreview.dimensions(frame.width,frame.height,settings).at(-1);
  try{
    const result=await renderer.render(source,settings,{...size,region:{...size,x:0,y:0}},cancelled);
    return {...result,colorContract,sourceKey:frame.sourceKey};
  }catch(error){
    if(cancelled())throw new DOMException('Scene tiles superseded','AbortError');
    throw error;
  }finally{renderer.clear();}
}
// Split only at an existing frame-card boundary before a pointwise tail.
// The full evaluator already forces f32 across this entire chain.
async function evaluate(source,job,options){
  const {settings}=job,last=settings.at(-1);
  if(job.allowPrefix&&SceneColor.needsFrame(settings.at(-2))&&!SceneColor.needsFrame(last)&&
    settings.some(SceneColor.needsFloat)&&!settings.some(s=>s.lut||s.optics||s.crop)){
    SceneWork.assertChain(settings);
    const prefix=settings.slice(0,-1),key=SceneWork.structuralKey(prefix);
    if(source.prefix?.key!==key){
      const frame=await SceneWork.referenceAsync(source.frame,prefix,{...options,storage:'f32'});
      source.prefix={key,frame};
    }else options.trace('prefix-hit');
    return SceneWork.referenceAsync(source.prefix.frame,[last],{...options,storage:'f32'});
  }
  return job.draft?SceneWork.evaluateDraft(source,settings,options):
    SceneWork.referenceAsync(source.frame,settings,options);
}
const channel=new MessageChannel();let resume;
channel.port1.onmessage=()=>{const callback=resume;resume=null;callback?.();};
const yieldTask=()=>new Promise(resolve=>{resume=resolve;channel.port2.postMessage(null);});
self.onmessage=async({data:job})=>{
  if(job.type==='cancel'){if(active?.id===job.id)active.cancelled=true;return;}
  if(job.type==='discard'){
    if(sources.get(job.slot)?.token===job.token){
      sources.delete(job.slot);
      if(job.slot==='fit')analysisCache=null;
    }
    self.postMessage({id:job.id,metrics:metrics()});
    return;
  }
  const state=active={id:job.id,cancelled:false},timings={origin:performance.timeOrigin,received:performance.now(),stages:[]};
  const trace=(stage,card)=>timings.stages.push({stage,card,at:performance.now()});let lastYield=performance.now();
  const cancelFlag=job.cancelFlag&&typeof SharedArrayBuffer==='function'&&typeof Atomics==='object'&&
    typeof Atomics?.store==='function'&&typeof Atomics.load==='function' ? job.cancelFlag : null;
  const checkpoint=async()=>{
    if(cancelFlag&&Atomics.load(cancelFlag,0))state.cancelled=true;
    if(!state.cancelled&&performance.now()-lastYield>=3){
      await yieldTask();lastYield=performance.now();
    }
    if(state.cancelled)throw new DOMException('Scene CPU request superseded','AbortError');
  };
  async function display(frame,preferences,analysis=false){
    // Only transferred readbacks can be detached when posting results.
    // Cached tokens and evaluated CPU frames may still own these pixels.
    if(analysis&&preferences?.previewRange==='extended')return ScenePresentation.workerAnalysis(frame,preferences,checkpoint,frame===job.sceneFrame);
    const data=analysis?new Uint8ClampedArray(frame.data.length):new Float32Array(frame.data.length);let part;
    for(let start=0;start<data.length;start+=65536){const end=Math.min(data.length,start+65536),slice={...frame,width:(end-start)/4,height:1,data:frame.data.subarray(start,end)};
      part=analysis?ScenePresentation.analysis(slice,preferences):ScenePresentation.display(slice,preferences);data.set(part.data,start);await checkpoint();
    }
    return {...part,width:frame.width,height:frame.height,data};
  }
  try{
    if (job.aiMattes && !self.JspeAIMask) importScripts('/ai-mask.js');
    self.JspeAIMaskCache = job.aiMattes;
    let analysis,copy,analysisToken;
    if(job.type==='analysis'){
      trace('analysis-start');
      if(job.analysisToken!==undefined){
        if(analysisCache?.id!==job.analysisToken||analysisCache.stamp?.renderVersion!==job.stamp?.renderVersion)throw new DOMException('Scene analysis source superseded','AbortError');
        analysis=await display(analysisCache.frame,analysisCache.preferences,true);
      }else if(job.sceneFrame)analysis=await display(job.sceneFrame,job.preferences,true);
      else analysis=job.frame;
      trace('analysis-copy-end');
    }else{
      const slot=job.draft?'draft':job.slot;
      if(job.fitSource)sources.set('fit',{token:job.fitToken,frame:job.fitSource,identity:SceneWork.frameSnapshot(job.fitSource)});
      if(job.frame)sources.set(slot,{token:job.token,frame:job.frame,identity:SceneWork.frameSnapshot(job.frame)});
      const source=sources.get(slot);
      if(!source||source.token!==job.token||!SceneWork.matchesFrame(source.identity,source.frame)||
        !SceneWork.matchesFrame({...job.grid,frameDataRef:source.identity.frameDataRef},source.frame))
        throw Error('Scene CPU source is stale');
      if(slot==='fit'&&job.selectionBand===undefined)analysisCache=null;
      if(job.hybrid){
        const hybrid=await SceneWork.prepareHybrid(source.frame,job.hybrid,checkpoint,trace,source);
        await checkpoint();timings.posted=performance.now();
        self.postMessage({id:job.id,hybrid,timings,metrics:metrics()},
          [hybrid.frame?.data,hybrid.residual,hybrid.original,hybrid.alpha,hybrid.indices].filter(Boolean).map(a=>a.buffer));
        return;
      }
      const options={storage:job.storage,selectionBand:job.selectionBand??-1,checkpoint,trace};
      const evaluated=job.tiled?await tiledReference(source.frame,job.settings,checkpoint,()=>state.cancelled):
        await evaluate(source,job,options);
      if(job.tiled)timings.tiles=evaluated.stats;
      trace('display-start');copy=await display(evaluated,job.preferences);trace('display-end');
      if(job.deferAnalysis){
        if(!job.draft&&job.slot==='fit'&&job.selectionBand===undefined){
          analysisCache={id:job.id,stamp:job.stamp,frame:evaluated,preferences:job.preferences};
          analysisToken=job.id;
        }
      }else{analysis=await display(evaluated,job.preferences,true);trace('analysis-end');}
    }
    if(job.requests?.length){const prepared=await PreviewAnalysis.prepare(AdvancedColorEngine,{...analysis,owned:true},job.requests,()=>state.cancelled,checkpoint);if(!prepared)throw new DOMException('Scene analysis superseded','AbortError');analysis={...prepared,analysisOf:analysis.analysisOf};}
    await checkpoint();timings.posted=performance.now();
    if(job.stamp){
      if(analysis)analysis.stamp=job.stamp;
      if(copy)copy.stamp=job.stamp;
    }
    const result={id:job.id,display:copy,analysis,analysisToken,timings,metrics:metrics()};
    self.postMessage(result,PreviewAnalysis.transfers(result));
  }catch(e){if(analysisCache?.id===job.id)analysisCache=null;timings.posted=performance.now();self.postMessage({id:job.id,cancelled:e.name==='AbortError',error:e.name==='AbortError'?undefined:String(e.message||e),code:e.code,timings,metrics:metrics()});}
  finally{if(active===state)active=null;}
};
