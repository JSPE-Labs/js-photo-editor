(function(root){
  class ScenePreview {
    constructor(options={}){this.options=options;this.gpu=new SceneGpu(options);this.sequence=0;this.tokens=new Map();this.frames=new Map();this.views=new Map();this.pending=new Map();this.lanes=new Map();this.epoch=0;}
    // Surface and scratch leases last through queue completion. Replacing the
    // pending operation must not submit another full image behind a busy slot.
    lane(slot,operation,current=()=>true,version=0){
      let lane=this.lanes.get(slot);if(!lane){lane={serial:0,active:false,pending:null};this.lanes.set(slot,lane);}
      const serial=++lane.serial,epoch=this.epoch;
      lane.pending?.resolve(null);if(lane.active&&this.active?.key===slot)this.cancelCpu();
      return new Promise((resolve,reject)=>{
        lane.pending={resolve,reject,operation,version,valid:()=>epoch===this.epoch&&serial===lane.serial&&current()};
        this.mark(version,'lane-enqueue',slot,{active:lane.active,pending:1});this.pumpLane(lane);
      });
    }
    async pumpLane(lane){
      if(lane.active||!lane.pending)return;
      const job=lane.pending;lane.pending=null;
      if(!job.valid()){job.resolve(null);return;}
      lane.active=true;
      try{job.resolve(await job.operation(job.valid));}catch(error){job.reject(error);}
      finally{lane.active=false;this.pumpLane(lane);}
    }
    mark(version,stage,slot='fit',detail={}){this.onTrace?.({version,stage,slot,at:performance.now(),...detail});}
    view(slot,sourceKey){let view=this.views.get(slot);if(!view||view.sourceKey!==sourceKey){if(view)for(const c of [...view.canvases,...view.back])this.gpu.releaseSurface(c);const make=()=>[document.createElement('canvas'),...(slot==='fit'?[document.createElement('canvas')]:[])];view={sourceKey,canvases:make(),back:make()};this.views.set(slot,view);}
      // A native window can retire a spare's context even after DOM adoption
      // returns its canvas to the editor. Its previous render is complete.
      for(let i=0;i<view.back.length;i++){const canvas=view.back[i],owner=canvas.ownerDocument,previousOwner=this.gpu.surfaces.get(canvas)?.owner;
        if(owner&&owner!==document&&(!owner.defaultView||owner.defaultView.closed)||previousOwner&&previousOwner!==document&&previousOwner!==owner){this.gpu.releaseSurface(canvas);view.back[i]=document.createElement('canvas');}}
      return view;}
    cancelCpu(){if(this.active&&!this.active.cancelRequested){this.active.cancelRequested=true;this.mark(this.active.version,'cpu-cancel-request',this.active.key);this.worker.postMessage({type:'cancel',id:this.active.id});}}
    invalidate(version){this.cancelCpu();for(const lane of this.lanes.values())if(lane.pending&&lane.pending.version!==version){lane.pending.resolve(null);lane.pending=null;}for(const [key,job]of this.pending)if(job.version!==version){job.resolve(null);this.pending.delete(key);}}
    cpu(job,transfers=[]){return new Promise((resolve,reject)=>{const key=job.type==='cpu'?job.slot:'analysis';if(this.active?.key===key||key==='fit'&&job.selectionBand===undefined&&this.active?.key==='analysis')this.cancelCpu();this.pending.get(key)?.resolve(null);this.mark(job.version,'cpu-enqueue',key,{active:this.active?.key,pending:this.pending.size,pendingAfter:this.pending.size+(this.pending.has(key)?0:1)});this.pending.set(key,{...job,key,id:++this.sequence,resolve,reject,transfers});this.pump();});}
    pump(){
      if(this.active||!this.pending.size)return;
      if(!this.worker){this.worker=new Worker('/scene-preview-worker.js');this.worker.onmessage=({data})=>{if(data.id!==this.active?.id)return;const job=this.active;this.mark(job.version,data.cancelled?'cpu-cancelled':'cpu-receive',job.key,{worker:data.timings});clearTimeout(job.timer);this.active=null;this.workerMetrics=data.metrics;if(data.cancelled||this.pending.has(job.key))job.resolve(null);else data.error?job.reject(Object.assign(Error(data.error),{code:data.code})):job.resolve(data);this.pump();};this.worker.onerror=e=>{e.preventDefault();this.fail(Error(e.message));};}
      // One active job and one latest pending job per consumer. Analysis may
      // not cancel a detail image, nor retain an unbounded event backlog.
      const key=['fit','detail','analysis'].find(key=>this.pending.has(key));
      const job=this.active=this.pending.get(key);this.pending.delete(key);const {resolve,reject,transfers,...message}=job;
      if(job.type==='cpu'){
        let cached=this.tokens.get(job.slot);
        const key=SceneWork.frameKey(job.frame);
        if(cached?.frame===job.frame&&cached.key===key){message.frame=null;}else{cached={frame:job.frame,key,id:++this.sequence};this.tokens.set(job.slot,cached);}
        message.token=cached.id;
      }
      job.timer=setTimeout(()=>this.fail(Error('Scene Worker timeout')),120000);
      this.mark(job.version,'cpu-send-start',job.key);this.worker.postMessage(message,transfers);this.mark(job.version,'cpu-sent',job.key);
    }
    fail(error){if(this.active){clearTimeout(this.active.timer);this.active.reject(error);}for(const job of this.pending.values())job.reject(error);this.active=null;this.pending.clear();this.worker?.terminate();this.worker=null;this.workerMetrics=null;this.tokens.clear();}
    render(frame,settings,options={}){
      if(options.slot&&!['fit','detail'].includes(options.slot))return Promise.reject(Error('Unknown scene preview slot'));
      return this.lane(options.slot||'fit',current=>this.renderFrame(frame,settings,{...options,current}),options.current,options.version);
    }
    async renderFrame(frame,settings,{slot='fit',preferences={},storage='f16',current=()=>true,version=0,deferAnalysis=false}={}){
      if(!['fit','detail'].includes(slot))throw Error('Unknown scene preview slot');
      this.mark(version,'render-enter',slot);SceneColor.assertFrame(frame);SceneWork.assertChain(settings);this.frames.set(slot,frame);let fallbackReason='';
      const sourceKey=SceneWork.frameKey(frame),view=this.view(slot,sourceKey),targets=view.back;
      if(!this.options.forceCpu)try{
        const job=await this.gpu.render(frame,settings,{slot,canvases:targets,preferences,storage,current,forceSurfaceFallback:this.options.forceSurfaceFallback,trace:(stage,detail)=>this.mark(version,stage,slot,detail)});
        if(!job)return null;await job.done;if(!current())return null;for(const canvas of targets)canvas.dataset.sceneVersion=String(version);view.back=view.canvases;view.canvases=targets;return {canvases:targets,job,backend:'scene-webgpu',precision:job.policy,version};
      }catch(error){if(!current())return null;if(['SCENE_OKLAB_GPU_UNSUPPORTED','SCENE_CPU_REQUIRED'].includes(error.code))fallbackReason=error.message;else{if(error.code)throw error;this.gpu.failed=true;this.gpu.reason=String(error.message||error);this.gpu.release();}}
      let effective=ScenePresentation.preferences(preferences);
      if(this.options.forceSurfaceFallback)effective={...effective,colorSpace:'srgb',mode:'sdr'};
      let result=await this.cpu({type:'cpu',slot,frame,settings,preferences:effective,storage,version,deferAnalysis});if(!result||!current())return null;
      let canvas;
      try{canvas=ScenePresentation.paint(document.createElement('canvas'),result.display);}catch{
        effective={...effective,colorSpace:'srgb',mode:'sdr'};result=await this.cpu({type:'cpu',slot,frame,settings,preferences:effective,storage,version,deferAnalysis});if(!result||!current())return null;canvas=ScenePresentation.paint(document.createElement('canvas'),result.display);
      }
      const canvases=[canvas];if(slot==='fit')canvases.push(ScenePresentation.paint(document.createElement('canvas'),result.display));
      canvases.forEach(c=>{c.dataset.sceneVersion=String(version);c.dataset.sceneFallback=fallbackReason||this.gpu.reason||'forced CPU';c.dataset.requestedColorSpace=ScenePresentation.preferences(preferences).colorSpace;});
      return {canvases,analysis:result.analysis,analysisToken:result.analysisToken,backend:'scene-cpu',version,fallback:fallbackReason||this.gpu.reason};
    }
    sourceFrame(slot='fit'){return this.frames.get(slot);}
    selection(frame,settings,band,current=()=>true){return this.lane('fit',valid=>this.selectionFrame(frame,settings,band,valid),current);}
    async selectionFrame(frame,settings,band,current=()=>true){
      const preferences={colorSpace:'srgb',mode:'sdr',brightness:100};
      if(!this.options.forceCpu)try{this.selectionCanvas ||= document.createElement('canvas');this.selectionBack ||= document.createElement('canvas');const target=this.selectionBack,job=await this.gpu.render(frame,settings,{slot:'fit',canvases:[target],preferences,current,overlayBand:band});if(!job)return null;await job.done;if(!current())return null;this.selectionBack=this.selectionCanvas;this.selectionCanvas=target;return target;}catch(error){if(error.code&&!['SCENE_OKLAB_GPU_UNSUPPORTED','SCENE_CPU_REQUIRED'].includes(error.code))throw error;}
      const result=await this.cpu({type:'cpu',slot:'fit',frame,settings,preferences,storage:'f16',selectionBand:band,deferAnalysis:true});return result&&current()?ScenePresentation.paint(document.createElement('canvas'),result.display):null;
    }
    async analyze(result,requests,current=()=>true){
      if(result.analysisToken!==undefined){const prepared=await this.cpu({type:'analysis',analysisToken:result.analysisToken,requests,version:result.version});return current()?prepared?.analysis:null;}
      let frame=result.analysis;if(!frame)frame=await this.gpu.analyze(result.job);if(!frame||!current())return null;
      const prepared=await this.cpu({type:'analysis',frame,requests,version:result.version},[frame.data.buffer]);return current()?prepared?.analysis:null;
    }
    metrics(){return {...this.gpu.metrics(),workerSourceBytes:this.workerMetrics?.workerSourceBytes||0,workerAnalysisBytes:this.workerMetrics?.workerAnalysisBytes||0,cpuActive:this.active?1:0,cpuPending:this.pending.size,previewActive:[...this.lanes.values()].filter(l=>l.active).length,previewPending:[...this.lanes.values()].filter(l=>l.pending).length};}
    release(){this.epoch++;for(const lane of this.lanes.values()){lane.pending?.resolve(null);lane.pending=null;}this.fail(new DOMException('Scene preview cancelled','AbortError'));this.gpu.release();this.frames.clear();}
    dispose(){this.release();this.gpu.dispose();this.views.clear();this.selectionCanvas=this.selectionBack=null;}
  }
  root.ScenePreview=ScenePreview;
})(globalThis);
