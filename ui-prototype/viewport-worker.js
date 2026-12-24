const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
importScripts('/ai-mask.js','/color-engine.js','/scene-tone.js','/scene-balance.js','/scene-curves.js','/scene-oklab.js','/scene-wheels.js','/scene-lut.js','/scene-film.js','/scene-effects.js','/scene-optics.js','/scene-color.js', '/preview-cache.js', '/viewport-preview.js', '/viewport-tiles.js', '/display-mapping.js','/display-color.js','/hdr-presentation.js');
const renderer = new ViewportTiles.TileRenderer(AdvancedColorEngine, ViewportPreview);
let source = null, generation = 0, cancelled = 0, readId = 0, latestRequestId = 0, prefetchTimer = 0;
let openingSource = null, pendingSource = null;
const reads = new Map();
function cancelReads(predicate) { for(const [id,read]of reads)if(predicate(read)){reads.delete(id);self.postMessage({type:'source-region-cancel',readId:id});read.reject(Error(t('viewport.worker.sourceRequestSuperseded.error', null, 'Source request superseded')));} }
function release() { openingSource?.controller.abort();clearTimeout(prefetchTimer);cancelReads(()=>true);source?.close?.(); source = null; renderer.clear(); }
function transfer(frame) { return [frame.data.buffer,...(frame.presentation?[frame.presentation.bytes.buffer,...(frame.presentation.floats?[frame.presentation.floats.buffer]:[])]:[])]; }
async function jpegSource(descriptor,{signal,current=()=>true}={}) {
  const check=()=>{if(signal?.aborted||!current())throw Object.assign(Error(t('viewport.worker.sourceOpeningCancelled.error', null, 'Source opening cancelled')),{name:'AbortError'});};
  const opened=performance.now(),response=await fetch(descriptor.url,{signal});check();
  if(!response.ok)throw Error(t('viewport.worker.source.error', null, '원본 사진을 읽지 못했습니다.'));
  const blob=await response.blob();check();let bitmap=await createImageBitmap(blob),reader,canvas,context;
  try{check();reader=new HDRPresentation.RasterReader(bitmap,()=>new OffscreenCanvas(1,1));}catch(error){bitmap.close();throw error;}
  const width=bitmap.width,height=bitmap.height,colorType=reader.context.getContextAttributes().colorType,storage=colorType==='float16'?8:4,mips=new Map(),mipBudget=64*1024*1024;
  let workingReady=false,mipBytes=0,workingError=null,closed=false;
  // ImageBitmap byte size is opaque. Known canvas/readback payload is reported separately.
  const metrics={decodeMs:performance.now()-opened,workingConversionMs:0,workingConversions:0,mipBuildMs:0,mipBuilds:0,mipHits:0,areaReads:0,mipCacheBytes:0,sourceBytes:null,bitmapPixels:width*height,scratchCanvasBytes:0,readbackPeakBytes:0,areaReadbackPeakBytes:0,peakKnownSourceBytes:0};
  function releaseOriginal(){reader.close();if(bitmap){bitmap.close();bitmap=null;}metrics.bitmapPixels=0;metrics.scratchCanvasBytes=0;}
  function record(pixels){metrics.readbackPeakBytes=Math.max(metrics.readbackPeakBytes,pixels.data.byteLength);metrics.scratchCanvasBytes=bitmap?reader.canvas.width*reader.canvas.height*storage:0;metrics.peakKnownSourceBytes=Math.max(metrics.peakKnownSourceBytes,(metrics.sourceBytes||0)+metrics.scratchCanvasBytes+pixels.data.byteLength+mipBytes);}
  function readPixels(ctx,x,y,w,h){
    let pixels,factor;
    if(!ctx){pixels=reader.read(x,y,w,h);factor=reader.floating?255:1;}
    else{
      if(ctx.getContextAttributes().colorType==='float16')try{pixels=ctx.getImageData(x,y,w,h,{colorSpace:'srgb',pixelFormat:'rgba-float16'});factor=255;}catch{}
      if(!pixels){pixels=ctx.getImageData(x,y,w,h,{colorSpace:'srgb'});factor=1;}
    }
    record(pixels);return {pixels,factor};
  }
  function direct(ctx,x,y,w,h){
    const data=new Float32Array(w*h*4),rows=reader.rows(w);let precision;
    for(let top=0;top<h;top+=rows){const {pixels,factor}=readPixels(ctx,x,y+top,w,Math.min(rows,h-top));if(precision!==undefined&&precision!==factor)throw Error(t('viewport.worker.imageReadbackPrecisionChanged.error', null, 'Image readback precision changed'));precision=factor;const offset=top*w*4;for(let i=0;i<pixels.data.length;i++)data[offset+i]=pixels.data[i]*factor;}
    return {width:w,height:h,data,decodeColorSpace:'srgb'};
  }
  function ensureWorking(){
    if(workingReady)return;const start=performance.now();let working;
    try{
      working=new OffscreenCanvas(width,height);const ctx=working.getContext('2d',{colorSpace:'srgb',colorType,toneMapping:{mode:'extended'}});if(!ctx)throw Error(t('viewport.worker.surface.error', null, '미리보기 작업 표면을 만들지 못했습니다.'));
      metrics.sourceBytes=width*height*storage;const rows=reader.rows(width);reader.beginRowScan?.();
      for(let y=0;y<height;y+=rows){const {pixels}=readPixels(null,0,y,width,Math.min(rows,height-y));ctx.putImageData(pixels,0,y);}
      canvas=working;context=ctx;workingReady=true;releaseOriginal();
    }catch(error){if(working)working.width=working.height=1;releaseOriginal();workingError=error;metrics.sourceBytes=0;throw error;}
    metrics.workingConversionMs+=performance.now()-start;metrics.workingConversions++;
  }
  function area(region,w,h){
    metrics.areaReads++;
    const x=Math.floor(region.x),y=Math.floor(region.y),sw=Math.min(width-x,Math.ceil(region.x+region.width)-x),sh=Math.min(height-y,Math.ceil(region.y+region.height)-y),rows=reader.rows(sw),cache=new Map(),data=new Float32Array(w*h*4);let precision;
    const band=sy=>{const start=Math.floor(sy/rows)*rows;if(!cache.has(start)){if(cache.size===2)cache.delete(cache.keys().next().value);const value=readPixels(context,x,y+start,sw,Math.min(rows,sh-start));if(precision!==undefined&&precision!==value.factor)throw Error(t('viewport.worker.bandPrecision.error', null, 'Image readback precision changed'));precision=value.factor;cache.set(start,value);metrics.areaReadbackPeakBytes=Math.max(metrics.areaReadbackPeakBytes,[...cache.values()].reduce((n,v)=>n+v.pixels.data.byteLength,0));}return {start,...cache.get(start)};};
    for(let oy=0;oy<h;oy++){
      const top=region.y-y+oy*region.height/h,bottom=region.y-y+(oy+1)*region.height/h;
      // Each destination retains its original sy→sx accumulation and Float32 stores.
      for(let sy=Math.floor(top);sy<Math.min(sh,Math.ceil(bottom));sy++){
        const block=band(sy);
        for(let ox=0;ox<w;ox++){
          const left=region.x-x+ox*region.width/w,right=region.x-x+(ox+1)*region.width/w,divisor=(right-left)*(bottom-top),at=(oy*w+ox)*4;
          for(let sx=Math.floor(left);sx<Math.min(sw,Math.ceil(right));sx++){
            const weight=(Math.min(right,sx+1)-Math.max(left,sx))*(Math.min(bottom,sy+1)-Math.max(top,sy))/divisor,from=((sy-block.start)*sw+sx)*4;
            for(let c=0;c<4;c++)data[at+c]+=block.pixels.data[from+c]*block.factor*weight;
          }
        }
      }
    }
    return {width:w,height:h,data,decodeColorSpace:'srgb'};
  }
  return {id:descriptor.id,width,height,metrics,close(){if(closed)return;closed=true;releaseOriginal();if(canvas)canvas.width=canvas.height=1;for(const mip of mips.values())mip.width=mip.height=1;mips.clear();mipBytes=0;metrics.mipCacheBytes=0;metrics.sourceBytes=0;},
    async readRegion(region,w,h){
      if(closed)throw Error(t('viewport.worker.imageSourceIsClosed.error', null, 'Image source is closed'));if(workingError)throw workingError;
      if(Number.isInteger(region.x)&&Number.isInteger(region.y)&&region.width===w&&region.height===h)return direct(context,region.x,region.y,w,h);
      const mw=Math.round(width*w/region.width),mh=Math.round(height*h/region.height),ox=region.x*mw/width,oy=region.y*mh/height;
      const aligned=Math.abs(ox-Math.round(ox))<1e-6&&Math.abs(oy-Math.round(oy))<1e-6&&Math.abs(region.width*mw/width-w)<1e-6&&Math.abs(region.height*mh/height-h)<1e-6;
      if(!aligned||mw*mh*storage>mipBudget)return area(region,w,h);
      const key=mw+'x'+mh;let mip=mips.get(key);
      if(mip){mips.delete(key);mips.set(key,mip);metrics.mipHits++;}
      else{
        ensureWorking();const start=performance.now(),bytes=mw*mh*storage;
        while(mipBytes+bytes>mipBudget&&mips.size){const first=mips.keys().next().value,old=mips.get(first);mipBytes-=old.width*old.height*storage;old.width=old.height=1;mips.delete(first);}
        mip=new OffscreenCanvas(mw,mh);const ctx=mip.getContext('2d',{colorSpace:'srgb',colorType:context.getContextAttributes().colorType,toneMapping:{mode:'extended'}});
        ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.drawImage(canvas,0,0,mw,mh);
        mips.set(key,mip);mipBytes+=bytes;metrics.mipBuildMs+=performance.now()-start;metrics.mipBuilds++;metrics.mipCacheBytes=mipBytes;metrics.peakKnownSourceBytes=Math.max(metrics.peakKnownSourceBytes,metrics.sourceBytes+mipBytes);
      }
      return direct(mip.getContext('2d'),Math.round(ox),Math.round(oy),w,h);
    }};
}
async function openNextSource() {
  if(openingSource||!pendingSource)return;
  const job=pendingSource;pendingSource=null;openingSource=job;
  const {data,token,controller}=job;
  try{
    const next=data.source.kind==='jpeg'?await jpegSource(data.source,{signal:controller.signal,current:()=>token===generation}):{...data.source,readRegion(region,width,height,request){return new Promise((resolve,reject)=>{const id=++readId;reads.set(id,{resolve,reject,epoch:data.epoch,sourceGeneration:data.source.generation,requestId:request.requestId});self.postMessage({type:'source-region',readId:id,sourceId:data.source.id,sourceGeneration:data.source.generation,region,width,height,epoch:data.epoch,requestId:request.requestId});});}};
    if(token!==generation||controller.signal.aborted){next.close?.();return;}
    source={...next,generation:data.source.generation,epoch:data.epoch};self.postMessage({type:'source-ready',sourceId:source.id,sourceGeneration:data.source.generation,epoch:data.epoch,width:source.width,height:source.height});
  }catch(error){if(token===generation&&!controller.signal.aborted)self.postMessage({type:'source-error',sourceId:data.source.id,sourceGeneration:data.source.generation,epoch:data.epoch,error:String(error.message||error),code:'SOURCE_OPEN_FAILED'});}
  finally{
    // A cancelled bitmap decode keeps its slot until it actually closes.
    if(openingSource===job)openingSource=null;
    openNextSource();
  }
}
self.onmessage=async({data})=>{
  if(data.type==='source-region-result') {
    const pending=reads.get(data.readId);if(!pending||pending.epoch!==data.epoch||pending.sourceGeneration!==data.sourceGeneration)return;reads.delete(data.readId);
    data.error?pending.reject(Error(data.error)):pending.resolve(data.frame);return;
  }
  if(data.type==='cancel'){clearTimeout(prefetchTimer);cancelled=Math.max(cancelled,data.requestId);cancelReads(read=>read.requestId<=cancelled);return;}
  if(data.type==='dispose'){generation++;pendingSource=null;release();return;}
  if(data.type==='source') {
    try{AdvancedColorEngine.processing.assertFrame(data.source);}catch(error){self.postMessage({type:'source-error',sourceId:data.source.id,sourceGeneration:data.source.generation,epoch:data.epoch,error:error.message,code:error.code || 'SOURCE_COLOR_CONTRACT'});return;}
    const token=++generation; release();
    pendingSource={data,token,controller:new AbortController()};openNextSource();
    return;
  }
  if(data.type!=='render')return;
  globalThis.JspeAIMaskCache=data.aiMattes ?? new Map();
  try{for(const setting of data.settings)AdvancedColorEngine.processing.assertExecutable(setting);}catch(error){self.postMessage({type:'result',requestId:data.requestId,sourceId:data.sourceId,sourceGeneration:data.sourceGeneration,epoch:data.epoch,error:error.message,code:error.code});return;}
  clearTimeout(prefetchTimer);latestRequestId=data.requestId;cancelReads(read=>read.requestId<data.requestId);
  const token=generation, activeSource=source;
  try {
    if(!activeSource||activeSource.id!==data.sourceId||activeSource.epoch!==data.epoch||activeSource.generation!==data.sourceGeneration)throw Error(t('viewport.worker.viewportSourceIsUnavailable.error', null, 'Viewport source is unavailable'));
    const renderSource={...activeSource,readRegion:(region,width,height)=>activeSource.readRegion(region,width,height,{requestId:data.requestId})};
    const started=performance.now();
    const frame=await renderer.render(renderSource,data.settings,data.request,()=>token!==generation||data.requestId<=cancelled);
    const preparedAt=performance.now();frame.presentation=HDRPresentation.prepare(frame,data.preferences);
    frame.stats.presentationMs=performance.now()-preparedAt;frame.stats.totalWorkerMs=performance.now()-started;
    if(activeSource.metrics)frame.stats.source={...activeSource.metrics};
    if(token!==generation||data.requestId<=cancelled)throw Error(t('viewport.worker.viewportRequestSuperseded.error', null, 'Viewport request superseded'));
    self.postMessage({type:'result',requestId:data.requestId,sourceId:activeSource.id,sourceGeneration:data.sourceGeneration,epoch:data.epoch,frame},transfer(frame));
    if(data.request.prefetchRegion)prefetchTimer=setTimeout(async()=>{
      const superseded=()=>token!==generation||data.requestId!==latestRequestId||data.requestId<=cancelled;
      if(superseded())return;
      try {
        const warmed=await renderer.render(renderSource,data.settings,data.request,superseded,true);
        if(!superseded())self.postMessage({type:'prefetch-result',requestId:data.requestId,sourceId:activeSource.id,sourceGeneration:data.sourceGeneration,epoch:data.epoch,stats:warmed.stats});
      }catch(error){if(!superseded())self.postMessage({type:'prefetch-result',requestId:data.requestId,sourceId:activeSource.id,sourceGeneration:data.sourceGeneration,epoch:data.epoch,stats:{error:String(error.message||error)}});}
    },120);
  }catch(error){self.postMessage({type:'result',requestId:data.requestId,sourceId:data.sourceId,sourceGeneration:data.sourceGeneration,epoch:data.epoch,error:String(error.message||error),code:error.code});}
};
