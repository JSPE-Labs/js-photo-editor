(function(root) {
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const scriptURL = root.document?.currentScript?.src || new URL('raw-region-provider.js',root.location?.href || 'http://localhost/').href;
  const MAX_OUTPUT_PIXELS=8388608;
  const DEFAULT_CANCEL_RETIRE_MS=5000;
  const RAW_EXTENSION=/\.(arw|cr2|cr3|nef|nrw|raf|orf|rw2|dng|pef|srw|raw|3fr|fff|iiq|rwl|kdc|mos)$/i;
  const clampTimeout=(value,minMs,maxMs)=>Math.max(minMs,Math.min(maxMs,Math.round(value)));
  function isCpuBackend(state){
    if(state.forceCpu||!root.navigator?.gpu)return true;
    const lastProducer=state.metrics?.lastRegion?.producer;
    if(lastProducer)return lastProducer.startsWith('scene-cpu-');
    const openProducer=state.metrics?.producer;
    if(!openProducer)return true;
    return openProducer.startsWith('scene-cpu-');
  }
  function estimateDevelopedPixels(state,job){
    const sw=state.width||0,sh=state.height||0;
    if(!sw||!sh)return 0;
    const maxPixels=sw*sh;
    const r=job?.region;
    if(!r||!Number.isFinite(r.x)||!Number.isFinite(r.y)||!Number.isFinite(r.width)||!Number.isFinite(r.height))return maxPixels;
    const left=Math.max(0,Math.floor(r.x)),right=Math.min(sw,Math.ceil(r.x+r.width));
    const top=Math.max(0,Math.floor(r.y)),bottom=Math.min(sh,Math.ceil(r.y+r.height));
    const w=Math.max(16,right-left+8),h=Math.max(16,bottom-top+8);
    return Math.min(maxPixels,w*h);
  }
  function computeSampleTimeoutMs(state,job){
    if(!state.bayer)return {timeoutMs:30000,stage:'sample-rgb',backend:'cpu',developedPixels:(job?.width||0)*(job?.height||0)};
    const developedPixels=estimateDevelopedPixels(state,job);
    const cpu=isCpuBackend(state);
    const unconfirmedGpuFallback=!cpu&&!state.metrics?.lastRegion?.producer&&developedPixels>40_000_000;
    // Scale proportionally to developedPixels on CPU (and on unconfirmed >40MP GPU opens
    // that could fall back to CPU on first region) so 50MP–102MP sensors do not prematurely abort
    // while still catching genuinely hung workers.
    const timeoutMs=(cpu||unconfirmedGpuFallback)
      ? clampTimeout(45000+developedPixels*0.0025,45000,300000)
      : clampTimeout(60000+developedPixels*0.0005,60000,120000);
    return {timeoutMs,stage:'sample-bayer',backend:cpu?'cpu':'gpu',developedPixels};
  }
  function computeOpenTimeoutMs(state){
    const cpu=Boolean(state.forceCpu||!root.navigator?.gpu);
    const fileBytes=state.file?.size||0;
    const timeoutMs=cpu&&state.scene&&fileBytes>50*1024*1024
      ? clampTimeout(120000+(fileBytes-50*1024*1024)*0.001,120000,300000)
      : 120000;
    return {timeoutMs,stage:state.fitGrid?'open-fit':'open',backend:cpu?'cpu':'gpu'};
  }
  function failure(code,message,name='Error') {
    const error=new Error(message);error.code=code;error.name=name;
    if(code==='OUTPUT_BUDGET')error.maxOutputPixels=MAX_OUTPUT_PIXELS;
    return error;
  }
  const aborted=()=>failure('ABORTED',t('raw.region.rawRegionOperationCancelled.error', null, 'RAW region operation cancelled'),'AbortError');
  const tokenMatches=(state,message)=>message.sourceId===state.sourceId && message.generation===state.generation;
  function safeRetire(job){
    const retire=job?.retire;
    if(!retire)return;
    job.retire=null;
    try{
      const result=retire();
      if(result&&typeof result.then==='function')result.catch(()=>{});
    }catch{/* Never let a throwing coordinator retire() strand caller settlement or queue draining. */}
  }

  function validBayer(image,m){
    const maxSensorPixels=root.SceneRawProfile?.LIMITS?.maxDirectSensorPixels??250_000_000;
    const {width:w,height:h,flip,raw_width:rw,raw_height:rh,left_margin:left,top_margin:top}=m;
    return [w,h,flip,rw,rh,left,top].every(Number.isSafeInteger)&&flip>=0&&flip<=7&&w>=16&&h>=16&&
      left>=0&&top>=0&&left+w<=rw&&top+h<=rh&&rw*rh<=maxSensorPixels&&
      image.colors===1&&image.data instanceof Uint16Array&&image.data.length===rw*rh&&
      w===(m.sensorWidth??w)&&h===(m.sensorHeight??h)&&
      image.width===(flip>=4?h:w)&&image.height===(flip>=4?w:h)&&
      image.width===(m.displayWidth??image.width)&&image.height===(m.displayHeight??image.height);
  }

  class RawRegionProvider {
    static takeIdle(){
      const worker=this.idleDecoder;
      if(worker){
        this.idleDecoder=null;clearTimeout(this.idleTimer);
        worker.onerror=worker.onmessageerror=null;
      }
      return worker;
    }
    static takeIdleSampler(){
      const worker=this.idleSampler;
      if(worker){
        this.idleSampler=null;
        clearTimeout(this.idleSamplerTimer);this.idleSamplerTimer=null;
        clearTimeout(this.idleSamplerAckTimer);this.idleSamplerAckTimer=null;
        worker.onmessage=worker.onerror=worker.onmessageerror=null;
      }
      return worker;
    }
    static releaseIdleSampler(){this.takeIdleSampler()?.terminate();}
    static releaseIdle(){
      this.takeIdle()?.terminate();
      this.releaseIdleSampler();
    }
    static park(worker){
      this.takeIdle()?.terminate();
      this.idleDecoder=worker;
      worker.onmessage=null;
      const release=()=>{if(this.idleDecoder===worker){this.idleDecoder=null;clearTimeout(this.idleTimer);worker.terminate();}};
      worker.onerror=worker.onmessageerror=release;
      this.idleTimer=setTimeout(release,30000);
      this.idleTimer.unref?.();
    }
    static parkSampler(worker,{expectedSourceId,expectedGeneration,ackTimeoutMs=DEFAULT_CANCEL_RETIRE_MS}={}){
      this.releaseIdleSampler();
      this.idleSampler=worker;
      let acked=expectedSourceId===undefined;
      const release=()=>{if(this.idleSampler===worker)this.releaseIdleSampler();};
      worker.onmessage=({data})=>{
        if(data?.type==='released'){
          if(expectedSourceId!==undefined&&(data.sourceId!==expectedSourceId||data.generation!==expectedGeneration)){
            release();
            return;
          }
          acked=true;
          clearTimeout(this.idleSamplerAckTimer);this.idleSamplerAckTimer=null;
          return;
        }
        if(data?.type==='error')release();
      };
      worker.onerror=worker.onmessageerror=release;
      if(!acked){
        this.idleSamplerAckTimer=setTimeout(()=>{
          if(this.idleSampler===worker&&!acked)release();
        },ackTimeoutMs);
        this.idleSamplerAckTimer.unref?.();
      }
      this.idleSamplerTimer=setTimeout(release,30000);
      this.idleSamplerTimer.unref?.();
    }
    constructor(defaults={}) {
      this.defaults=defaults;
      this.disposed=false;this.current=null;this.generations=new Map();this.nextJob=0;
      this.cancelRetireTimeoutMs=Number.isFinite(defaults.cancelRetireTimeoutMs)&&defaults.cancelRetireTimeoutMs>0
        ? defaults.cancelRetireTimeoutMs
        : DEFAULT_CANCEL_RETIRE_MS;
    }
    // Speculative compilation owns no file or pixels. The next open either
    // adopts the worker or cancels it (cache hit, failed download, switch).
    warmScene(signal){
      if(!root.navigator?.gpu||this.defaults.forceCpu||root.v5Prefs?.webGPU===false||RawRegionProvider.idleDecoder||this.disposed||this.current||this.warming||signal.aborted||this.defaults.retentionPolicy==='exact-bayer-on-demand')return;
      try{
        const worker=new Worker(new URL('raw-worker.js',scriptURL),{type:'module',name:'scene-open'});
        const cancel=()=>this.finishWarmup(false);
        const timer=setTimeout(cancel,10000);
        this.warming={worker,signal,cancel,timer};
        root.addEventListener?.('pagehide',cancel,{once:true});
        signal.addEventListener('abort',cancel,{once:true});
        worker.onerror=cancel;
      }catch{/* open() still handles required worker errors. */}
    }
    finishWarmup(adopt=false){
      if(!this.warming)return;
      const {worker,signal,cancel,timer}=this.warming;
      root.removeEventListener?.('pagehide',cancel);
      this.warming=null;clearTimeout(timer);signal.removeEventListener('abort',cancel);
      if(adopt)return worker;
      worker.terminate();
    }
    open({sourceId,generation,file,processingModel='legacy-encoded-srgb-v1',storage='f16',storagePolicy=storage,sourceRange,fitGrid,retentionPolicy=this.defaults.retentionPolicy,forceCpu=this.defaults.forceCpu,sourceDevelop,rawDeltaPayload,rawDeltaIdentity,whiteBalancePick}, {signal,coordinator=root.jspeExecutionCoordinator,onPromotion}={}) {
      if(this.disposed)return Promise.reject(failure('DISPOSED',t('raw.region.providerIsDisposed.error', null, 'Provider is disposed')));
      if(signal?.aborted)return Promise.reject(aborted());
      const scene=processingModel==='scene-dwg-v1',develop=scene||sourceDevelop!==undefined;
      if(retentionPolicy!==undefined&&!['existing','exact-bayer-on-demand','exact-bayer-cold-fit'].includes(retentionPolicy))
        return Promise.reject(failure('INVALID_SOURCE','Unknown RAW retention policy'));
      if(!scene||sourceDevelop?.rawDelta||whiteBalancePick!==undefined)fitGrid=undefined;
      else if([1200,1600,2400].includes(fitGrid?.maxEdge)&&Object.keys(fitGrid).length===1){
        fitGrid={maxEdge:fitGrid.maxEdge};
      }else if(fitGrid!==undefined){
        const fitWidth=fitGrid?.fitWidth??fitGrid?.width,fitHeight=fitGrid?.fitHeight??fitGrid?.height;
        if(![fitWidth,fitHeight].every(n=>Number.isSafeInteger(n)&&n>0&&n<=16384)||fitWidth*fitHeight>MAX_OUTPUT_PIXELS)
          return Promise.reject(failure('INVALID_TARGET','Invalid Fit grid'));
        fitGrid={fitWidth,fitHeight};
      }
      let developKey;
      try{
        if(!scene&&whiteBalancePick!==undefined)throw failure('SCENE_SOURCE_DEVELOP_UNSUPPORTED',t('raw.region.whiteBalance.error', null, '원본 WB는 scene RAW에서만 지원합니다.'));
        if(develop){sourceDevelop=root.SceneSourceWB.normalize(sourceDevelop);if(sourceDevelop.rawDelta!==undefined&&(!rawDeltaPayload||!rawDeltaIdentity))throw failure('RAW_DELTA_MISSING',t('raw.region.delta.error', null, 'RAW delta payload와 원본 identity가 필요합니다.'));if(whiteBalancePick!==undefined){if(!whiteBalancePick||!Number.isSafeInteger(whiteBalancePick.x)||!Number.isSafeInteger(whiteBalancePick.y)||whiteBalancePick.x<0||whiteBalancePick.y<0||Object.keys(whiteBalancePick).some(k=>!['x','y'].includes(k)))throw failure('SCENE_WB_PICK_ROI',t('raw.region.coordinates.error', null, '유효한 원본 좌표가 필요합니다.'));whiteBalancePick={x:whiteBalancePick.x,y:whiteBalancePick.y};}developKey=root.SceneSourceWB.key(sourceDevelop)+(sourceDevelop.rawDelta?'|'+root.RawDeltaWork.key(sourceDevelop):'')+'|'+JSON.stringify(whiteBalancePick||null);}
      }catch(error){return Promise.reject(error);}
      if(!['legacy-encoded-srgb-v1','scene-dwg-v1'].includes(processingModel)||develop&&(!['f16','f32'].includes(storage)||!['f16','f32'].includes(storagePolicy)||generation<1))return Promise.reject(failure('INVALID_SOURCE',t('raw.region.invalidSceneModelStorageGeneration.error', null, 'Invalid scene model/storage/generation')));
      if(typeof sourceId!=='string' || !sourceId || !Number.isSafeInteger(generation) || generation<0)
        return Promise.reject(failure('INVALID_SOURCE',t('raw.region.sourceToken.error', null, 'Expected sourceId and non-negative integer generation')));
      const fileLimit=scene && root.RawImport?.sceneFileLimit?.(file?.name) || 256*1024*1024;
      if(!file || typeof file.arrayBuffer!=='function' || !Number.isFinite(file.size) || file.size<1 || file.size>fileLimit)
        return Promise.reject(failure('INVALID_SOURCE',t('work.import.sizeLimit', null, '파일 크기 제한')));
      const isRawName=typeof file.name==='string'&&(root.RawImport?.isRaw ? root.RawImport.isRaw(file.name) : RAW_EXTENSION.test(file.name));
      if(!isRawName)
        return Promise.reject(failure('INVALID_SOURCE',t('raw.region.unsupportedFormat.error', null, '지원하지 않는 RAW 파일 형식입니다.')));
      if(!root.crossOriginIsolated)return Promise.reject(failure('ISOLATION_REQUIRED',t('raw.region.rawWasmRequiresCrossOriginIsolation.error', null, 'RAW WASM requires cross-origin isolation')));
      const current=this.current;
      if(current && sourceId===current.sourceId && generation===current.generation) {
        if(file!==current.file||processingModel!==current.processingModel||(develop||current.develop)&&(storage!==current.storage||storagePolicy!==current.storagePolicy||retentionPolicy!==current.retentionPolicy||fitGrid?.maxEdge!==current.fitGrid?.maxEdge||fitGrid?.fitWidth!==current.fitGrid?.fitWidth||fitGrid?.fitHeight!==current.fitGrid?.fitHeight||developKey!==current.developKey))return Promise.reject(failure('SOURCE_CONFLICT',t('raw.region.tokenConflict.error', null, 'Different File/model/storage/WB for same source token')));
        this.watchOpenAbort(current,signal);return current.promise;
      }
      if(generation <= (this.generations.get(sourceId) ?? -1))return Promise.reject(failure('STALE_SOURCE',t('raw.region.reopeningRequiresANewerGeneration.error', null, 'Reopening requires a newer generation')));
      if(current)this.closeSource(current,aborted(),{allowSamplerReuse:true});
      this.generations.set(sourceId,generation);
      const state={sourceId,generation,file,processingModel,storage,storagePolicy,sourceRange,coordinator,onPromotion,retentionPolicy,fitGrid,forceCpu:Boolean(forceCpu),scene,develop,sourceDevelop,whiteBalancePick,developKey,decoder:null,sampler:null,active:null,pending:null,openListeners:[],
        opened:false,closed:false,samplerBroken:false,start:performance.now(),metrics:{decodeCount:0,sampleCount:0,retainedBytes:0,transferredBytes:0}};
      state.exportLease=coordinator?.exportLeaseFor?.(signal);
      state.promise=new Promise((resolve,reject)=>{state.resolve=resolve;state.reject=reject;});
      this.current=state;
      this.watchOpenAbort(state,signal);
      const hide=()=>this.closeSource(state,aborted(),{allowSamplerReuse:false});
      root.addEventListener?.('pagehide',hide,{once:true});
      state.openListeners.push(()=>root.removeEventListener?.('pagehide',hide));
      const openBudget=computeOpenTimeoutMs(state);
      state.openTimer=setTimeout(()=>{
        if(state.closed||state.opened||this.current!==state)return;
        const elapsedMs=Math.round(performance.now()-state.start);
        this.closeSource(state,failure('OPEN_TIMEOUT',t('raw.region.openTimeout.error', { elapsedMs, timeoutMs: openBudget.timeoutMs, stage: openBudget.stage, backend: openBudget.backend }, 'RAW 열기 시간 초과 ({elapsedMs}ms / 제한 {timeoutMs}ms · {stage} · {backend})')),{allowSamplerReuse:false});
      },openBudget.timeoutMs);
      try {
        const reusable=this.defaults.allowIdleReuse!==false&&scene&&!sourceDevelop?.rawDelta;
        const demandOnly=retentionPolicy==='exact-bayer-on-demand'&&!fitGrid;
        const warm=this.finishWarmup(reusable&&!demandOnly);
        const idle=reusable&&!warm&&RawRegionProvider.takeIdle();
        state.metrics.decoderReused=!!idle;
        state.reusable=reusable;
        state.decoder=warm||idle||new Worker(new URL('raw-worker.js',scriptURL),
          {type:'module',...(reusable&&!demandOnly?{name:'scene-open'}:{})});
        state.decoder.onmessage=({data})=>this.onDecoded(state,data);
        this.watchWorker(state,state.decoder);
        // Load the sampler's ordered scene dependencies during development.
        // Adopt a warm pooled sampler if available to preserve compiled WebGPU pipelines.
        if(scene){
          const idleSampler=reusable?RawRegionProvider.takeIdleSampler():null;
          state.metrics.samplerReused=Boolean(idleSampler);
          state.sampler=idleSampler||new Worker(new URL('raw-region-worker.js',scriptURL),{type:'module',name:'scene-region'});
          this.watchWorker(state,state.sampler);
          // Overlap pipeline compilation with worker startup and LibRaw unpack.
          if(!idleSampler&&demandOnly&&!sourceDevelop.rawDelta&&!state.forceCpu&&root.navigator?.gpu)
            state.sampler.postMessage({type:'warm-mosaic'});
        }
        state.decoder.postMessage({mode:scene?'scene':'rgb16',regionSource:scene,storage,storagePolicy,retentionPolicy,fitGrid,forceCpu:state.forceCpu,file,sourceId,generation,...(develop?{sourceDevelop,whiteBalancePick,rawDeltaPayload,rawDeltaIdentity}:{})});
      }catch(error){this.closeSource(state,error,{allowSamplerReuse:false});}
      return state.promise;
    }
    watchOpenAbort(state,signal) {
      if(!signal || state.opened)return;
      const listener=()=>this.closeSource(state,aborted(),{allowSamplerReuse:false});
      signal.addEventListener('abort',listener,{once:true});state.openListeners.push(()=>signal.removeEventListener('abort',listener));
    }
    watchWorker(state,worker) {
      worker.onerror=event=>{
        event.preventDefault?.();
        if(worker===state.sampler)state.samplerBroken=true;
        this.closeSource(state,failure('SOURCE_LOST',event.message||t('raw.region.rawWorkerFailed.error', null, 'RAW Worker failed')),{allowSamplerReuse:false});
      };
      worker.onmessageerror=()=>{
        if(worker===state.sampler)state.samplerBroken=true;
        this.closeSource(state,failure('SOURCE_LOST',t('raw.region.rawWorkerMessageCouldNotBeRead.error', null, 'RAW Worker message could not be read')),{allowSamplerReuse:false});
      };
    }
    onDecoded(state,message) {
      if(this.current!==state || !tokenMatches(state,message))return;
      if(message.error){
        const rawMsg=typeof message.error==='string'?message.error.trim():typeof message.error?.message==='string'?message.error.message.trim():'';
        const msg=rawMsg&&rawMsg!=='[object Object]'?rawMsg:'RAW decoding failed';
        this.closeSource(state,failure(message.code||'DECODE_FAILED',msg),{allowSamplerReuse:false});
        return;
      }
      if(message.type==='warm-mosaic'&&state.scene&&state.decoder){
        state.sampler.postMessage({type:'warm-mosaic'});
        return;
      }
      if(message.type!=='decoded')return;
      const {image,initialFit}=message;
      if(state.develop)try{if(root.RawDeltaWork.key(message.metadata?.sourceDevelop)!==root.RawDeltaWork.key(state.sourceDevelop))throw failure('SOURCE_CONFLICT',t('raw.region.decodedDeltaRecipeMismatch.error', null, 'Decoded delta recipe mismatch'));const wb=root.SceneSourceWB.normalize(message.metadata?.sourceDevelop),key=root.SceneSourceWB.key(wb),manual=wb.whiteBalance.mode==='camera-gains';if(!state.whiteBalancePick&&key!==root.SceneSourceWB.key(state.sourceDevelop)||state.scene&&(root.SceneSourceWB.key(image?.colorContract?.sourceDevelop)!==key||image.colorContract.sourceDevelopKey!==(manual?key:undefined)))throw failure('SOURCE_CONFLICT',t('raw.region.decodedSourceWbDoesNotMatchRequest.error', null, 'Decoded source WB does not match request'));}catch(error){this.closeSource(state,error,{allowSamplerReuse:false});return;}
      const bayer=state.scene&&image?.mosaic;
      const color=image?.colorContract;
      const layoutValid=state.scene ? color?.processingModel==='scene-dwg-v1'&&color.sourceId===state.sourceId&&
        color.sourceGeneration===state.generation&&(bayer ? color.storage===image.storage&&(color.storage===state.storage||
          state.storage==='f16'&&color.storage==='f32'&&!!initialFit&&image.storageReason==='half-range-promotion') :
          (color.storage==='f16'&&image.data instanceof Uint16Array)||(color.storage==='f32'&&image.data instanceof Float32Array)) :
        image?.data instanceof Uint16Array&&image.bits===16;
      const validPixels=bayer ? validBayer(image,bayer) :
        image?.colors===3&&image.data?.length===image.width*image.height*3;
      if(!layoutValid || !validPixels ||
          !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) || image.width<1 || image.height<1 ||
          image.data.byteLength>512*1024*1024) {
        this.closeSource(state,failure('SOURCE_BUDGET',t('raw.region.invalidOrOversizedRetainedRgb16.error', null, 'Invalid or oversized retained RGB16')),{allowSamplerReuse:false});return;
      }
      if(state.develop&&!state.scene){const c=message.colorContract;if(c?.processingModel!==state.processingModel||c.sourceId!==state.sourceId||c.sourceGeneration!==state.generation||c.rawDeltaKey!==root.RawDeltaWork.key(state.sourceDevelop)||(c.rawNRConsumer?.id!=='legacy-normalized-bayer-srgb16-v1'||c.rawNRConsumer.version!==1||!c.rawNRConsumer.profile?.version||!c.rawNRConsumer.decoder?.version)){this.closeSource(state,failure('SOURCE_CONFLICT',t('raw.region.legacyNrSourceIdentityMismatch.error', null, 'Legacy NR source identity mismatch')),{allowSamplerReuse:false});return;}}
      if(bayer){
        state.bayer=true;
        const range=state.sourceRange;
        if(!image.range&&Number.isFinite(range?.min)&&Number.isFinite(range.max)&&range.min<=range.max)
          image.range={min:range.min,max:range.max};
      }
      if(initialFit){
        const {width,height,data}=initialFit;
        const scale=Math.min(1,(state.fitGrid?.maxEdge??1600)/Math.max(image.width,image.height));
        if(!bayer||initialFit.sourceId!==state.sourceId||initialFit.generation!==state.generation||
           initialFit.originalWidth!==image.width||initialFit.originalHeight!==image.height||
           width!==(state.fitGrid?.fitWidth??Math.max(1,Math.round(image.width*scale)))||
           height!==(state.fitGrid?.fitHeight??Math.max(1,Math.round(image.height*scale)))||
           !(data instanceof Float32Array)||data.length!==width*height*4||data.buffer===image.data.buffer||
           initialFit.sourceStorage!==color.storage||initialFit.colorContract?.storage!=='f32'||
           !Number.isFinite(image.range?.min)||!Number.isFinite(image.range?.max)||image.range.min>image.range.max){
          this.closeSource(state,failure('SOURCE_CONFLICT','Invalid initial RAW Fit'),{allowSamplerReuse:false});return;
        }
        state.initialFit=initialFit;
      }
      // Hold the decoder until the sampler acknowledges the same source.
      // Aborts and failed installs must never put a worker back in the pool.
      Object.assign(state.metrics,message.metrics,{sourceRange:image.range,storagePolicy:state.storagePolicy,sampleCount:0,decodeCount:1,
        decoderTerminated:!state.reusable,wasmRetainedBytes:0,transferredBytes:image.data.byteLength*2+(initialFit?.data.byteLength||0),relayCopiedBytes:0});
      state.width=image.width;state.height=image.height;state.metadata=message.metadata;state.colorContract=message.colorContract||image.colorContract;
      try {
        if(!state.sampler){
          state.sampler=new Worker(new URL('raw-region-worker.js',scriptURL),{type:'module'});
          this.watchWorker(state,state.sampler);
        }
        state.sampler.onmessage=({data})=>this.onSampleMessage(state,data);
        state.sampler.postMessage({type:'init',sourceId:state.sourceId,generation:state.generation,image,forceCpu:state.forceCpu||Boolean(message.metrics?.producer?.startsWith('scene-cpu-'))},[image.data.buffer]);
      }catch(error){this.closeSource(state,error,{allowSamplerReuse:false});}
    }
    onSampleMessage(state,message) {
      if(this.current!==state || !tokenMatches(state,message))return;
      if(!state.opened) {
        if(message.type==='error'){this.closeSource(state,failure('SOURCE_LOST',message.error.message),{allowSamplerReuse:false});return;}
        if(message.type!=='ready')return;
        if(state.initialFit&&state.initialFit.sourceKey!==message.sourceKey){
          this.closeSource(state,failure('SOURCE_CONFLICT','Initial RAW Fit identity mismatch'),{allowSamplerReuse:false});return;
        }
        if(state.reusable)RawRegionProvider.park(state.decoder);
        else state.decoder.terminate();
        state.decoder=null;
        state.opened=true;clearTimeout(state.openTimer);state.openListeners.splice(0).forEach(remove=>remove());
        Object.assign(state.metrics,{retainedBytes:message.retainedBytes,openMsTotal:performance.now()-state.start,developerReused:Boolean(message.developerReused)});
        state.sourceKey=message.sourceKey||JSON.stringify(state.colorContract);
        const provider=this;
        state.handle=Object.freeze({id:state.sourceId,sourceId:state.sourceId,generation:state.generation,
          width:state.width,height:state.height,originalWidth:state.width,originalHeight:state.height,metadata:state.metadata,
          processingModel:state.processingModel,...(state.develop?{sourceDevelop:root.SceneSourceWB.normalize(state.metadata?.sourceDevelop)}:{}),
          get initialFit(){return state.initialFit;},
          get storage(){return state.colorContract?.storage;},
          get storagePolicy(){return state.colorContract?.storagePolicy??state.storagePolicy;},
          get colorContract(){return state.colorContract;},
          get sourceKey(){return state.develop?state.sourceKey:undefined;},
          get metrics(){return {...state.metrics};},
          readRegion(region,width,height,options){return provider.read(state,region,width,height,options);},
          dispose(){provider.closeSource(state,aborted(),{allowSamplerReuse:false});}});
        state.resolve(state.handle);return;
      }
      const job=state.active;
      if(!job || job.jobId!==message.jobId || job.requestId!==message.requestId)return;
      if(message.type!=='sampled' && message.type!=='error')return;
      clearTimeout(job.timer);job.timer=null;
      job.executionRetired=true;
      state.active=null;
      try{
        const promotedKey=message.type==='sampled'?
          (message.frame.sourceStorage==='f32'?message.frame.sourceKey:null):message.sourceKey;
        if(state.bayer&&state.colorContract.storage==='f16'&&promotedKey){
          state.initialFit=null;
          const previous=state.sourceKey;
          state.colorContract={...state.colorContract,storage:'f32'};
          state.sourceKey=promotedKey;
          Object.assign(state.metrics,{sourceStorage:'f32',storageReason:'half-range-promotion',sourceRange:undefined});
          state.onPromotion?.(state.handle,previous);
        }
        if(message.type==='error') {
          const error=failure(message.error.code,message.error.message,message.error.name);
          this.settle(job,error);
        } else {
          const frame=message.frame;
          if(frame.metrics.sourceRange)state.metrics.sourceRange=frame.metrics.sourceRange;
          state.metrics.sampleCount++;state.metrics.transferredBytes+=frame.data.byteLength;
          state.metrics.lastOutputBytes=frame.data.byteLength;
          if(frame.metrics.stripes){
            state.metrics.lastRegion={...frame.metrics};
            state.metrics.peakStripeGpuBytes=Math.max(state.metrics.peakStripeGpuBytes||0,frame.metrics.peakGpuBytes);
          }
          state.metrics.persistentScratchBytes=frame.metrics.persistentScratchBytes||0;
          const result={...frame,...(state.develop&&!state.scene?{colorContract:state.colorContract}:{}),sourceId:state.sourceId,generation:state.generation,requestId:job.requestId,
            metrics:{...state.metrics,...frame.metrics,requestMs:performance.now()-job.start}};
          this.settle(job,null,result);
        }
      }finally{
        safeRetire(job);
        this.startPending(state);
      }
    }
    read(state,region,width,height,{signal,requestId,contentRegion,background=false,parentLease}={}) {
      if(this.disposed)return Promise.reject(failure('DISPOSED',t('raw.region.readProviderIsDisposed.error', null, 'Provider is disposed')));
      if(state.lost)return Promise.reject(state.lost);
      if(this.current!==state || !state.opened)return Promise.reject(failure('STALE_SOURCE',t('raw.region.sourceHandleIsNoLongerRetained.error', null, 'Source handle is no longer retained')));
      if(signal?.aborted)return Promise.reject(aborted());
      if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1)
        return Promise.reject(failure('INVALID_TARGET',t('raw.region.targetDimensions.error', null, 'Expected positive integer target dimensions')));
      if(width>16384 || height>16384 || width*height>MAX_OUTPUT_PIXELS)
        return Promise.reject(failure('OUTPUT_BUDGET',t('raw.region.regionOutputExceedsBudget.error', null, 'Region output exceeds budget')));
      if(requestId!==undefined && (typeof requestId!=='string'||!requestId))return Promise.reject(failure('INVALID_REQUEST',t('raw.region.expectedRequestidString.error', null, 'Expected requestId string')));
      const jobId=++this.nextJob;requestId=requestId??`roi-${jobId}`;
      if([state.active,state.pending,state.background].some(job=>job?.requestId===requestId))return Promise.reject(failure('REQUEST_CONFLICT',t('raw.region.requestidIsAlreadyInFlight.error', null, 'requestId is already in flight')));
      const fit=state.initialFit;
      if(fit&&fit.data.byteLength&&fit.width===width&&fit.height===height&&
         region?.x===0&&region.y===0&&region.width===state.width&&region.height===state.height&&
         (contentRegion===undefined||contentRegion?.x===0&&contentRegion.y===0&&
           contentRegion.width===state.width&&contentRegion.height===state.height)){
        state.metrics.sampleCount++;state.metrics.lastOutputBytes=fit.data.byteLength;
        return Promise.resolve({...fit,requestId,metrics:{...state.metrics,initialFitHit:true,requestMs:0,sampleMs:0,outputBytes:fit.data.byteLength}});
      }
      parentLease??=state.exportLease;
      // A parent cannot wait for an earlier local reservation queued behind itself.
      if(parentLease&&state.active?.admission&&!state.active.retire)state.active.admission.abort();
      const job={jobId,requestId,parentLease,background,region:region&&{...region},width,height,contentRegion:contentRegion&&{...contentRegion},start:performance.now(),settled:false,executionRetired:false,cancelled:false};
      const promise=new Promise((resolve,reject)=>{job.resolve=resolve;job.reject=reject;});
      if(signal) {
        const listener=()=>{
          this.settle(job,aborted());
          if(state.pending===job){state.pending=null;job.executionRetired=true;}
          if(state.background===job){state.background=null;job.executionRetired=true;}
          if(state.active===job && this.current===state && !job.executionRetired) {
            job.cancelled=true;
            // Always arm cancel watchdog — even during coordinator admission — so
            // a stalled admission or hung worker can never wedge state.active.
            this.armCancelWatchdog(state,job);
            if(job.admission&&!job.retire){job.admission.abort();return;}
            try{state.sampler.postMessage({type:'cancel',sourceId:state.sourceId,generation:state.generation,jobId});}
            catch(error){this.closeSource(state,failure('SOURCE_LOST',error.message),{allowSamplerReuse:false});}
          }
        };
        signal.addEventListener('abort',listener,{once:true});job.removeListener=()=>signal.removeEventListener('abort',listener);
      }
      // Inspection crops coalesce independently and never evict a queued preview.
      const slot=background?'background':'pending';
      if(state[slot]){state[slot].executionRetired=true;this.settle(state[slot],aborted());}
      state[slot]=job;this.startPending(state);return promise;
    }
    armCancelWatchdog(state,job) {
      if(job.executionRetired || state.closed || this.current!==state || state.active!==job)return;
      clearTimeout(job.timer);
      const graceMs=this.cancelRetireTimeoutMs;
      job.timer=setTimeout(()=>{
        if(state.closed||this.current!==state||state.active!==job||job.executionRetired)return;
        state.samplerBroken=true;
        const elapsedMs=Math.round(performance.now()-(job.sentAt??job.start));
        this.closeSource(state,failure('SOURCE_LOST',t('raw.region.regionWorkerTimeout.error', { elapsedMs, timeoutMs: graceMs, stage: 'cancel-retire', backend: isCpuBackend(state)?'cpu':'gpu' }, 'RAW 영역 워커 취소 종료 시간 초과 ({elapsedMs}ms / 제한 {timeoutMs}ms · cancel-retire)')),{allowSamplerReuse:false});
      },graceMs);
      job.timer.unref?.();
    }
    startPending(state) {
      if(this.current!==state || state.active || !(state.pending||state.background))return;
      const slot=state.pending?'pending':'background';
      const job=state[slot];state[slot]=null;state.active=job;
      // A worker-hosted export is already covered by its host's render-file
      // lease. Window providers use admission even for auxiliary AINR crops.
      if(!state.bayer||!state.coordinator)return this.sendSample(state,job);
      job.admission=new AbortController();
      state.coordinator.runExclusive({owner:'raw',label:'bayer-region',priority:job.background?4:2,
        signal:job.admission.signal,parentLease:job.parentLease},lease=>{
        if(this.current!==state||job.settled)throw aborted();
        // Cancelling the caller does not retire submitted worker commands.
        const retired=new Promise(resolve=>{job.retire=resolve;});
        lease.onDrain(()=>retired);
        this.sendSample(state,job);
      }).catch(error=>{
        if(state.active!==job)return;
        clearTimeout(job.timer);job.timer=null;
        job.executionRetired=true;
        state.active=null;
        try{this.settle(job,error);}
        finally{safeRetire(job);this.startPending(state);}
      });
    }
    sendSample(state,job) {
      const budget=computeSampleTimeoutMs(state,job);
      job.sentAt=performance.now();
      job.timeoutMs=budget.timeoutMs;
      job.timer=setTimeout(()=>{
        // Check executionRetired (NOT job.settled!) so caller cancellation never
        // disables recovery if the worker hangs without acknowledging cancel.
        if(state.closed||this.current!==state||state.active!==job||job.executionRetired)return;
        state.samplerBroken=true;
        const elapsedMs=Math.round(performance.now()-job.sentAt);
        const backend=isCpuBackend(state)?'cpu':budget.backend;
        this.closeSource(state,failure('SOURCE_LOST',t('raw.region.regionWorkerTimeout.error', { elapsedMs, timeoutMs: budget.timeoutMs, stage: budget.stage, backend }, 'RAW 영역 워커 시간 초과 ({elapsedMs}ms / 제한 {timeoutMs}ms · {stage} · {backend})')),{allowSamplerReuse:false});
      },budget.timeoutMs);
      job.timer.unref?.();
      try{state.sampler.postMessage({type:'sample',sourceId:state.sourceId,generation:state.generation,
        jobId:job.jobId,requestId:job.requestId,region:job.region,width:job.width,height:job.height,contentRegion:job.contentRegion});}
      catch(error){this.closeSource(state,failure('SOURCE_LOST',error.message),{allowSamplerReuse:false});}
    }
    settle(job,error,value) {
      if(job.settled)return;job.settled=true;job.removeListener?.();
      if(error)job.reject(error);else job.resolve(value);
    }
    closeSource(state,error,{allowSamplerReuse=false}={}) {
      if(this.current!==state)return;
      state.closed=true;
      this.current=null;state.lost=error;clearTimeout(state.openTimer);
      state.openListeners.splice(0).forEach(remove=>remove());
      const active=state.active,sampler=state.sampler;
      const canReuseSampler=allowSamplerReuse && !this.disposed && state.opened && state.scene && state.reusable &&
        !active && sampler && !state.samplerBroken && error?.code==='ABORTED';
      if(canReuseSampler){
        try{
          sampler.postMessage({type:'release-source',sourceId:state.sourceId,generation:state.generation});
          RawRegionProvider.parkSampler(sampler,{
            expectedSourceId:state.sourceId,
            expectedGeneration:state.generation,
            ackTimeoutMs:this.cancelRetireTimeoutMs,
          });
        }catch{
          sampler.terminate();
        }
      }else if(active?.retire&&error.code!=='SOURCE_LOST'){
        // Return cancellation immediately, but keep the cross-window lock until
        // the worker acknowledges its last mapped stripe or times out.
        const retirement={retire:active.retire};
        active.retire=null;
        const finish=()=>{
          if(finished)return;
          finished=true;
          clearTimeout(timer);
          active.executionRetired=true;
          try{sampler.terminate();}catch{}
          safeRetire(retirement);
        };
        let finished=false;
        const timer=setTimeout(finish,this.cancelRetireTimeoutMs);
        timer.unref?.();
        sampler.onmessage=({data})=>{if(data.jobId===active.jobId)finish();};
        sampler.onerror=sampler.onmessageerror=finish;
        try{sampler.postMessage({type:'cancel',sourceId:state.sourceId,generation:state.generation,jobId:active.jobId});}
        catch{finish();}
      }else sampler?.terminate();
      state.decoder?.terminate();state.decoder=null;state.sampler=null;
      if(!state.opened)state.reject(error);
      for(const job of [state.active,state.pending,state.background])if(job){
        clearTimeout(job.timer);job.timer=null;
        job.executionRetired=true;
        try{job.admission?.abort();}catch{}
        safeRetire(job);
        this.settle(job,error);
      }
      state.active=null;state.pending=null;state.background=null;state.file=null;state.initialFit=null;state.metrics.retainedBytes=0;state.metrics.persistentScratchBytes=0;
    }
    dispose() {if(this.disposed)return;this.finishWarmup();this.disposed=true;if(this.current)this.closeSource(this.current,failure('DISPOSED',t('raw.region.disposeProviderIsDisposed.error', null, 'Provider is disposed')),{allowSamplerReuse:false});}
  }
  root.addEventListener?.('pagehide',()=>RawRegionProvider.releaseIdle());
  RawRegionProvider.computeSampleTimeoutMs=computeSampleTimeoutMs;
  RawRegionProvider.computeOpenTimeoutMs=computeOpenTimeoutMs;
  root.RawRegionProvider=RawRegionProvider;
  if(typeof module==='object')module.exports=RawRegionProvider;
})(globalThis);
