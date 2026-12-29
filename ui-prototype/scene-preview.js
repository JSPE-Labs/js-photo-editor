(function(root){
  const canCancelAtomically=()=>typeof SharedArrayBuffer==='function'&&typeof Atomics==='object'&&
    typeof Atomics?.store==='function'&&typeof Atomics.load==='function';
  function setDataset(el,entries){
    const ds=el.dataset;
    for(const key in entries){
      const next=entries[key];
      if(ds[key]!==next)ds[key]=next;
    }
  }
  class ScenePreview {
    constructor(options={}){this.options=options;this.gpu=new SceneGpu(options);this.sequence=0;this.tokens=new Map();this.frames=new Map();this.views=new Map();this.retiredCanvases=new Map();this.pending=new Map();this.lanes=new Map();this.epoch=0;
      this.cpuSurfaces=new Map();this.tiledFallbacks=0;
      this.prefixes=new Map();
      this.frameIdentities=new Map();this.resultOwners=new WeakMap();
      if(root.RawFitProfiles)this.rawFits=new root.RawFitProfiles(this.gpu);
      this.draftOrigins=new WeakMap();
      this.gpu.previewHostBytes=add=>{
        const w=this.workerMetrics;
        this.rawFits?.account(add);
        options.accountFits?.(add);
        for(const f of this.frames.values())add(f.data);
        for(const identity of this.frameIdentities.values())add(identity.frameDataRef);
        for(const t of this.tokens.values())add(t.identity.frameDataRef);
        for(const lane of this.lanes.values()){
          add(lane.input);add(lane.pending?.input);
        }
        for(const job of [...this.pending.values(),this.active]){
          add(job?.frame?.data);add(job?.sceneFrame?.data);add(job?.frame?.sceneAnalysis?.data);
        }
        for(const entry of this.prefixes.values()){
          const p=entry?.inputs||entry?.reuse;
          for(const a of [p?.frame?.data,p?.residual,p?.original,p?.alpha,p?.indices])add(a);
        }
        return (w?.workerSourceBytes||0)+(w?.workerPrefixBytes||0)+(w?.workerAnalysisBytes||0)+(w?.workerDraftBytes||0)+(this.active?.transferBytes||0)+
          [...this.cpuSurfaces.values()].reduce((n,b)=>n+b,0)+(options.retainedHostBytes?.()||0);
      };
    }
    get prefix(){return this.prefixes.get('fit')||null;}
    set prefix(v){if(v)this.prefixes.set('fit',v);else this.prefixes.delete('fit');}
    // Upper bounds for simultaneously live worker arrays. A transfer moves
    // ownership, while postMessage of a new source also clones its backing store.
    workerBytes(job){
      if(job.type==='analysis'){
        const pixels=(job.sceneFrame||job.frame)?.data.length/4||this.workerMetrics?.analysisPixels||0;
        const cells=(job.requests||[]).reduce((n,r)=>n+(r.kind==='vector'?r.resolution**2:r.kind==='wave'?r.columns*r.levels:0),0);
        return pixels*24+Math.min(64*1024*1024,cells*80);
      }
      const {frame,hybrid}=job,token=this.tokens.get(job.draft?'draft':job.slot);
      const clone=token?.frame===frame&&SceneWork.matchesFrame(token.identity,frame)?0:frame.data.buffer.byteLength;
      const f32=frame.width*frame.height*16;
      if(hybrid){
        const arrays=f32*(1+Number(!!hybrid.develop)+Number(!!(hybrid.develop&&hybrid.mask))+
          (hybrid.mask ? .5 : 0)+(hybrid.crop ? .25 : 0));
        return clone+arrays+f32*(hybrid.prefix.some(SceneColor.needsFrame)?5:2);
      }
      const outputs=f32*((job.deferAnalysis?2:3.25)+Number(!!job.draft));
      if(job.tiled){
        // A 64px tile rotated by 45 degrees plus both 16px halos fits
        // in 128px. Each recursive parent can hold an output and an input.
        const grid=Math.min(frame.width,128)*Math.min(frame.height,128)*16;
        const cache=Math.min(SceneWork.tileBudget,job.settings.length*f32);
        const optical=job.settings.filter(s=>s.optics).length;
        return clone+outputs+cache+grid*(5+2*job.settings.length)+optical*f32;
      }
      return clone+outputs+f32*(job.settings.some(SceneColor.needsFrame)?5:2);
    }
    reserveWorker(job){
      let bytes=this.workerBytes(job);
      // A GPU-only JPEG may not have reached this worker yet. Prime the
      // matching full source once on the first optics draft, space permitting.
      if(job.draft&&!this.tokens.has('fit')&&job.settings.some(s=>s.optics)){
        const fit=this.sourceFrame();
        if(fit&&job.frame.sourceKey.startsWith(SceneWork.frameKey(fit)+'|draft|')&&
          this.gpu.fits(0,bytes+fit.data.buffer.byteLength)){
          job.fitSource=fit;bytes+=fit.data.buffer.byteLength;
        }
      }
      if(!this.gpu.fits(0,bytes)&&this.tokens.has('draft')){
        const token=this.tokens.get('draft');
        this.tokens.delete('draft');
        this.worker?.postMessage({type:'discard',id:++this.sequence,slot:'draft',token:token.id});
        if(this.workerMetrics)this.workerMetrics.workerDraftBytes=0;
        if(job.draft)throw Object.assign(Error('Draft dropped under pressure'),{code:'SCENE_PREVIEW_BUDGET'});
      }
      if(!this.gpu.fits(0,bytes)&&job.type==='cpu'&&job.slot==='fit'&&!job.draft&&job.selectionBand===undefined){
        this.gpu.evictIdle('fit');
        // pump calls this only between jobs. The next fit supersedes the
        // retained CPU analysis and can safely evict the idle worker.
        if(this.worker){
          this.worker.terminate();this.worker=null;this.tokens.clear();this.workerMetrics=null;
          this.gpu.memoryStats.evictions++;
        }
        bytes=this.workerBytes(job);
      }
      if(!this.gpu.fits(0,bytes)&&job.type==='cpu'&&!job.hybrid&&!job.draft&&job.selectionBand===undefined){
        job.tiled=true;bytes=this.workerBytes(job);
      }
      // Allow one immutable f32 checkpoint per fit/draft token. Under
      // pressure keep the original evaluator and its smaller reservation.
      if(job.type==='cpu'&&job.slot==='fit'&&!job.hybrid&&!job.tiled&&
        job.selectionBand===undefined&&job.settings.length>1){
        const extra=job.frame.width*job.frame.height*16;
        if(extra<=40*1024*1024&&this.gpu.fits(0,bytes+extra)){
          job.allowPrefix=true;bytes+=extra;
        }
      }
      return this.gpu.reserveHost(bytes);
    }
    // Surface and scratch leases last through queue completion. Replacing the
    // pending operation must not submit another full image behind a busy slot.
    lane(slot,operation,isLatest=()=>true,version=0,stillRelevant=null,input=null){
      let lane=this.lanes.get(slot);if(!lane){lane={serial:0,active:false,pending:null,inFlight:[]};this.lanes.set(slot,lane);}
      const serial=++lane.serial,epoch=this.epoch;
      this.discard(lane.pending);lane.pending=null;
      // A queued replacement owns its backing store too. Use the same unique
      // buffer ledger as uploads, including any still-running previous input.
      if(input){
        if(!this.gpu.fits(0,0,input)&&!lane.active){
          this.frames.delete(slot);this.frameIdentities.delete(slot);
          if(![...this.gpu.uses].some(use=>use.slot===slot))this.gpu.releaseSlot(slot);
          if(slot==='fit'&&!this.active&&this.worker){
            this.worker.terminate();this.worker=null;this.tokens.clear();this.workerMetrics=null;
            this.gpu.memoryStats.evictions++;
          }
        }
        this.gpu.admit(0,0,input);
      }
      if(lane.active&&this.active?.key===slot&&!this.active.hybrid)this.cancelCpu();
      return new Promise((resolve,reject)=>{
        const valid=()=>epoch===this.epoch&&serial===lane.serial&&isLatest();
        // Supersede pending work, but let an active GPU submission finish.
        const relevant=stillRelevant?()=>epoch===this.epoch&&stillRelevant():valid;
        lane.pending={resolve,reject,operation,version,valid,relevant,input,slot,enqueued:performance.now()};
        this.mark(version,'lane-enqueue',slot,{active:lane.active,pending:1});this.pumpLane(lane);
      });
    }
    async pumpLane(lane){
      if(lane.active||!lane.pending)return;
      const job=lane.pending;lane.pending=null;
      lane.active=true;lane.input=job.input;
      this.mark(job.version,'lane-start',job.slot,{waitMs:performance.now()-job.enqueued});
      try{job.resolve(job.valid()?await job.operation(job.valid,job.relevant):null);}catch(error){job.reject(error);}
      finally{lane.input=null;lane.active=false;this.pumpLane(lane);}
    }
    mark(version,stage,slot='fit',detail={}){
      if(['discard','stale','cpu-cancelled'].includes(stage))this.discards=(this.discards||0)+1;
      this.onTrace?.({version,stage,slot,at:performance.now(),discards:this.discards||0,...detail});
    }
    discard(job){
      if(!job)return;
      this.mark(job.version,'discard',job.key||job.slot);
      job.resolve(null);
    }
    retireCanvases(slot=null,disconnectedOnly=false){for(const [canvas,ownerSlot] of this.retiredCanvases)if((slot===null||slot===ownerSlot)&&(!disconnectedOnly||!canvas.isConnected)){this.gpu.releaseSurface(canvas);this.retiredCanvases.delete(canvas);}}
    view(slot,sourceKey){this.retireCanvases(null,true);let view=this.views.get(slot);if(!view||view.sourceKey!==sourceKey){if(view)for(const c of [...view.canvases,...view.back]){if(c.isConnected)this.retiredCanvases.set(c,slot);else this.gpu.releaseSurface(c);}const make=()=>[document.createElement('canvas'),...(slot==='fit'?[document.createElement('canvas')]:[])];view={sourceKey,canvases:make(),back:make()};this.views.set(slot,view);}
      // A native window can retire a spare's context even after DOM adoption
      // returns its canvas to the editor. Its previous render is complete.
      for(let i=0;i<view.back.length;i++){const canvas=view.back[i],owner=canvas.ownerDocument,previousOwner=this.gpu.surfaces.get(canvas)?.owner;
        if(owner&&owner!==document&&(!owner.defaultView||owner.defaultView.closed)||previousOwner&&previousOwner!==document&&previousOwner!==owner){this.gpu.releaseSurface(canvas);view.back[i]=document.createElement('canvas');}}
      return view;}
    cancelCpu(){
      const job=this.active;
      if(!job||job.cancelRequested||job.type==='discard')return;
      job.cancelRequested=true;
      if(job.cancelFlag&&canCancelAtomically())Atomics.store(job.cancelFlag,0,1);
      this.mark(job.version,'cpu-cancel-request',job.key);
      // A worker stuck in native code may never process cancel. Discard its
      // source tokens and resume the latest pending request on a new worker.
      clearTimeout(job.timer);
      job.timer=setTimeout(()=>{
        if(this.active!==job)return;
        this.worker?.terminate();this.worker=null;this.tokens.clear();this.workerMetrics=null;
        this.active=null;job.unreserve?.();job.resolve(null);this.pump();
      },2000);
      try{this.worker.postMessage({type:'cancel',id:job.id});}catch(error){this.fail(error);}
    }
    invalidate(version,keepDraft=false){if(!this.active?.hybrid&&(!keepDraft||!this.active?.draft))this.cancelCpu();for(const lane of this.lanes.values())if(lane.pending&&lane.pending.version!==version){this.discard(lane.pending);lane.pending=null;}for(const [key,job]of this.pending)if(!job.hybrid&&job.type!=='discard'&&job.version!==version){this.discard(job);this.pending.delete(key);}}
    cpu(job,transfers=[]){
      return new Promise((resolve,reject)=>{
        if(job.draft)this.gpu.admit(0,0,job.frame.data);
        const key=job.type==='discard'?'discard-'+job.slot:job.type==='cpu'?job.slot:'analysis';
        if(this.active?.key===key||key==='fit'&&job.selectionBand===undefined&&this.active?.key==='analysis')this.cancelCpu();
        this.discard(this.pending.get(key));
        this.mark(job.version,'cpu-enqueue',key,{active:this.active?.key,pending:this.pending.size,pendingAfter:this.pending.size+(this.pending.has(key)?0:1)});
        this.pending.set(key,{...job,key,enqueued:performance.now(),id:++this.sequence,resolve,reject,transfers});this.pump();
      });
    }
    warmWorker(){
      try{this.ensureWorker();}catch{/* Retry on demand. */}
    }
    ensureWorker(){
      if(!this.worker){const worker=this.worker=new Worker('/scene-preview-worker.js');worker.onmessage=({data})=>{if(this.worker!==worker||data.id!==this.active?.id)return;const job=this.active;this.mark(job.version,data.cancelled?'cpu-cancelled':'cpu-receive',job.key,{worker:data.timings});clearTimeout(job.timer);job.unreserve();this.active=null;this.workerMetrics=data.metrics;if(data.cancelled||this.pending.has(job.key))job.resolve(null);else data.error?job.reject(Object.assign(Error(data.error),{code:data.code})):job.resolve(data);this.pump();};worker.onerror=e=>{e.preventDefault();if(this.worker===worker)this.fail(Error(e.message));};worker.onmessageerror=()=>{if(this.worker===worker)this.fail(Error('Scene Worker response could not be decoded'));};}
    }
    pump(){
      if(this.active||!this.pending.size)return;
      const key=['discard-fit','discard-detail','fit','detail','analysis'].find(key=>this.pending.has(key));
      const job=this.active=this.pending.get(key);this.pending.delete(key);
      try{job.unreserve=job.type==='discard'?()=>{}:this.reserveWorker(job);}
      catch(error){this.active=null;job.reject(error);this.pump();return;}
      try{
      this.ensureWorker();
      // One active job and one latest pending job per consumer. Analysis may
      // not cancel a detail image, nor retain an unbounded event backlog.
      // A running card can observe cancellation before its next event-loop turn.
      if(root.crossOriginIsolated&&canCancelAtomically()&&job.type!=='discard')
        job.cancelFlag=new Int32Array(new SharedArrayBuffer(4));
      const {resolve,reject,transfers,unreserve,...message}=job;
      if(job.type==='cpu'){
        // Drafts share the fit scheduler, never its full-resolution token.
        const sourceSlot=job.draft?'draft':job.slot;
        let cached=this.tokens.get(sourceSlot);
        if(cached?.frame===job.frame&&SceneWork.matchesFrame(cached.identity,job.frame)){
          message.frame=null;
        }else{
          cached={frame:job.frame,identity:SceneWork.frameSnapshot(job.frame),id:++this.sequence};
          this.tokens.set(sourceSlot,cached);
        }
        if(job.fitSource){
          message.fitToken=++this.sequence;
          this.tokens.set('fit',{frame:job.fitSource,identity:SceneWork.frameSnapshot(job.fitSource),id:message.fitToken});
        }
        message.token=cached.id;
        // The worker owns a structured clone. Only send the scalar snapshot
        // on token hits, never another copy of its retained pixels.
        const {frameDataRef,...grid}=cached.identity;
        message.grid=grid;
      }
      job.timer=setTimeout(()=>this.fail(Error('Scene Worker timeout')),120000);
      this.mark(job.version,'cpu-send-start',job.key,{waitMs:performance.now()-job.enqueued});
      // Transferred analysis inputs detach here. Keep their charge until
      // the worker replies or is terminated, just like cloned sources.
      const transferBytes=transfers.reduce((n,b)=>n+b.byteLength,0);
      root.JspeAIWorkspaceUI?.attachMattes(message);
      this.worker.postMessage(message,transfers);job.transferBytes=transferBytes;
      this.mark(job.version,'cpu-sent',job.key);
      }catch(error){this.fail(error);}
    }
    fail(error){if(this.active){clearTimeout(this.active.timer);this.active.unreserve?.();this.active.reject(error);}for(const job of this.pending.values())job.reject(error);this.active=null;this.pending.clear();this.worker?.terminate();this.worker=null;this.workerMetrics=null;this.tokens.clear();}
    canUseGpu(){
      return !!globalThis.navigator?.gpu&&!this.options.forceCpu&&!this.options.forceCpuProcessing&&!this.gpu.failed;
    }
    discardSource(slot,token){
      this.tokens.delete(slot);
      // A failed worker also drops its sources. Keep the original render error.
      return this.cpu({type:'discard',slot,token:token.id}).catch(()=>{});
    }
    invalidatePrefix(slot=null){
      const slots=slot?[slot]:['fit','detail'];
      for(const s of slots){
        if(this.active?.hybrid&&this.active.key===s)this.cancelCpu();
        const pending=this.pending.get(s);
        if(pending?.hybrid){this.discard(pending);this.pending.delete(s);}
        this.prefixes.delete(s);
      }
    }
    detachReplacedData(frame){
      if(!frame)return;
      // One wrapper can be shared by fit and detail. Its old owners must
      // not acquire a new, possibly oversized backing store by aliasing it.
      for(const slot of ['fit','detail']){
        if(this.frames.get(slot)===frame&&this.frameIdentities.get(slot)?.frameDataRef!==frame.data){
          this.frames.delete(slot);this.frameIdentities.delete(slot);
        }
        const token=this.tokens.get(slot),state=this.gpu.slots.get(slot);
        if(token?.frame===frame&&token.identity.frameDataRef!==frame.data)void this.discardSource(slot,token);
        if(state?.frame===frame&&state.identity.frameDataRef!==frame.data)this.gpu.releaseSlot(slot);
        const prefix=this.prefixes.get(slot);
        if(prefix?.source===frame&&prefix.identity.frameDataRef!==frame.data)this.invalidatePrefix(slot);
      }
    }
    async render(frame,settings,options={}){
      if(options.slot&&!['fit','detail'].includes(options.slot))return Promise.reject(Error('Unknown scene preview slot'));
      const interactive=options.interactive===true&&(!options.slot||options.slot==='fit')&&typeof options.stillRelevant==='function';
      // New grade parameters can join an in-flight prefix. A different
      // prefix (including a photo switch) must not wait for that worker.
      this.detachReplacedData(frame);
      const slot=options.slot||'fit',identity=SceneWork.frameSnapshot(frame);
      const unchanged=()=>SceneWork.matchesFrame(identity,frame);
      const isLatest=options.isLatest||options.current||(()=>true);
      const split=(slot==='fit'||slot==='detail')&&this.canUseGpu()
        ?SceneWork.hybridPlan(frame,settings,this.gpu.deviceGeneration||0):null;
      const existingPrefix=this.prefixes.get(slot);
      if(existingPrefix&&(existingPrefix.source!==frame||existingPrefix.key!==split?.key||!SceneWork.matchesFrame(existingPrefix.identity,frame))){
        const old=existingPrefix;
        this.invalidatePrefix(slot);
        if(split&&!split.borrow&&old.inputs&&old.source===frame&&SceneWork.matchesFrame(old.identity,frame)){
          const reuse={},p=old.inputs,samePrior=old.keys.prior===split.keys.prior;
          if(samePrior&&old.keys.profile===split.keys.profile&&p.description)
            Object.assign(reuse,{frame:p.frame,identity:p.identity,description:p.description,residual:p.residual});
          if(samePrior&&old.keys.mask===split.keys.mask&&p.alpha)reuse.alpha=p.alpha;
          if(samePrior&&split.fixed.develop&&split.fixed.mask&&p.original)
            Object.assign(reuse,{original:p.original,originalMaximum:p.originalMaximum});
          if(old.keys.crop===split.keys.crop&&p.indices)Object.assign(reuse,{indices:p.indices,size:p.size});
          split.reuse=reuse;
        }
      }
      return this.lane(slot,async (current,stillRelevant)=>{
        // The lane accounts for the input during admission and fallback.
        // Publish only a completed, current render, never a rejected source.
        this.frames.delete(slot);this.frameIdentities.delete(slot);
        const previous=this.tokens.get(slot)?.id,hadPrefix=this.prefixes.has(slot);
        try{
          const result=await this.renderFrame(frame,settings,{...options,interactive,current,stillRelevant,split});
          if(!result||!(result.job||result.draft?stillRelevant():current()))return null;
          if(options.stamp){
            result.stamp=options.stamp;
            if(result.job)result.job.stamp=options.stamp;
            if(result.analysis)result.analysis.stamp=options.stamp;
          }
          if(!result.draft){
            this.frames.set(slot,frame);this.frameIdentities.set(slot,identity);
            this.resultOwners.set(result,{epoch:this.epoch,slot,frame,identity,settings});
          }
          return result;
        }catch(error){
          // Admission can still fail after a successful worker transfer.
          // Retire only this request's new source, preserving the other slot.
          if(!hadPrefix&&this.prefixes.get(slot)?.source===frame)this.prefixes.delete(slot);
          const cached=this.tokens.get(slot);
          if(cached&&cached.id!==previous&&cached.frame===frame)await this.discardSource(slot,cached);
          throw error;
        }
      },()=>isLatest()&&unchanged(),options.version,
        interactive?()=>unchanged()&&options.stillRelevant():null,identity.frameDataRef);
    }
    async renderFrame(frame,settings,{slot='fit',preferences={},storage,current=()=>true,stillRelevant=current,interactive=false,version=0,deferAnalysis=false,captureDisplay=false,stamp,split,allowDraft=false}={}){
      if(!['fit','detail'].includes(slot))throw Error('Unknown scene preview slot');
      this.mark(version,'render-enter',slot);SceneColor.assertFrame(frame);SceneWork.assertChain(settings);let fallbackReason='',tiled=false;
      const requested=ScenePresentation.preferences(preferences);
      // Rounding DWG channels independently before the display matrix can reverse
      // a smooth HDR ramp. Keep region and card values in f32 until presentation.
      if(storage===undefined){
        const extended=requested.previewRange==='extended'&&requested.mode==='extended'&&!this.options.forceSurfaceFallback;
        const intactRaw=slot==='fit'&&settings.some(s=>s.rawProfile&&SceneColor.requiresCpu(s));
        storage=extended||intactRaw?'f32':'f16';
      }
      const sourceKey=SceneWork.frameKey(frame),view=this.view(slot,sourceKey),targets=view.back;
      if(!this.options.forceCpu&&!this.options.forceCpuProcessing)try{
        // A connected front surface can go directly to the compositor. Keep
        // the lane leased through job.done, including lost-device failures.
        let input=frame,tail=settings,hybrid=null;
        if(split){
          let entry=this.prefixes.get(slot);
          if(!entry){
            entry={source:frame,key:split.key,cards:split.fixed.prefix,crop:split.fixed.crop,keys:split.keys,reuse:split.reuse,identity:SceneWork.frameSnapshot(frame)};
            this.prefixes.set(slot,entry);
            if(split.borrow){
              if(split.simpleTrim&&split.fixed.crop){
                const c=split.fixed.crop,w=frame.width,h=frame.height;
                const width=Math.max(1,Math.round(w*c.w)),height=Math.max(1,Math.round(h*c.h));
                if(width*height<=4194304&&this.gpu.fits(0,width*height*4)){
                  const geometry=AdvancedColorEngine.maskGeometry(frame);
                  const size={width,height,maskGeometry:{...geometry,crops:[...geometry.crops,{crop:c,width:w,height:h}]}};
                  const indices=new Uint32Array(width*height);
                  const map=SceneColor.cropMapper(c,w,h,width,height);
                  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
                    const p=map(x,y);
                    indices[y*width+x]=p.x>=0&&p.x<w&&p.y>=0&&p.y<h?p.y*w+p.x:0xffffffff;
                  }
                  entry.inputs={frame,size,indices};
                }
              }else entry.inputs={frame};
            }
            if(!entry.inputs)try{
              const fixed=split.fixed;
              if(slot==='fit'&&this.rawFits&&fixed.prefix.length===1&&!fixed.develop&&!fixed.crop&&!fixed.mask){
                const shared=await this.rawFits.profile(frame,fixed.prefix[0],name=>this.mark(version,name,slot));
                if(entry!==this.prefixes.get(slot)||!stillRelevant()||!SceneWork.matchesFrame(entry.identity,frame))return null;
                if(shared){
                  const {frame,identity,description}=shared;
                  entry.inputs={frame,identity,description};
                }
              }
              if(!entry.inputs){
                const p=entry.reuse;
                const reuse={profile:!!p?.frame,mask:!!p?.alpha,crop:!!p?.indices,original:!!p?.original};
                this.mark(version,'prefix-reuse',slot,reuse);
                const result=await this.cpu({type:'cpu',slot,frame,hybrid:{...fixed,reuse,deviceGeneration:this.gpu.deviceGeneration||0},version});
                if(!result||entry!==this.prefixes.get(slot)||!SceneWork.matchesFrame(entry.identity,frame))return null;
                entry.inputs={...entry.reuse,...result.hybrid};
              }
              delete entry.reuse;
            }finally{if(!entry.inputs&&entry===this.prefixes.get(slot))this.prefixes.delete(slot);}
          }
          const activePrefix=this.prefixes.get(slot);
          if(!stillRelevant()||activePrefix?.key!==split.key||activePrefix.source!==frame||
            !SceneWork.matchesFrame(activePrefix.identity,frame))return null;
          hybrid={...activePrefix.inputs,spatial:split.spatial};
          input=hybrid.frame;tail=split.tail;storage='f32';
        }
        const front=view.canvases[0],size=hybrid?.size||input;
        // A queued draw can reach the compositor before job.done. Keep a
        // retained detail over its own fit until the new fit can be swapped in.
        const direct=interactive&&front.isConnected&&!front.parentElement?.querySelector('.detail-preview[data-stale]')&&front.dataset.processingBackend==='scene-webgpu'&&
          front.width===size.width&&front.height===size.height&&this.gpu.surfaces.get(front)?.owner===front.ownerDocument;
        const laneState=this.lanes.get(slot);
        // Bound interactive GPU pipelining to 2 in-flight submissions; drain
        // before any settled render, surface swap, or non-direct submission.
        if(laneState?.inFlight?.length){
          if(interactive&&direct){
            if(laneState.inFlight.length>=2)await laneState.inFlight[0];
          }else{
            await Promise.allSettled(laneState.inFlight.slice());
          }
          if(!stillRelevant())return null;
        }
        const outputs=interactive?[direct?front:targets[0]]:targets;
        const job=await this.gpu.render(input,tail,{slot,hybrid,canvases:outputs,preferences,storage,current:stillRelevant,forceSurfaceFallback:this.options.forceSurfaceFallback,trace:(stage,detail)=>this.mark(version,stage,slot,detail)});
        if(!job)return null;
        if(interactive&&direct&&laneState){
          const submitEpoch=this.epoch;
          const tracked=job.done.then(()=>{},error=>{
            const failedVersion=String(version);
            for(const canvas of outputs){
              if(canvas.dataset.sceneVersion===failedVersion){
                delete canvas.dataset.sceneVersion;
                delete canvas.dataset.processingBackend;
                delete canvas.dataset.presentationBackend;
              }
            }
            if(submitEpoch===this.epoch){
              this.mark(version,'gpu-interactive-error',slot,{error:String(error?.message||error)});
              this.options.onInteractiveError?.({slot,version,error,canvases:outputs});
            }
          }).finally(()=>{
            const idx=laneState.inFlight.indexOf(tracked);
            if(idx>=0)laneState.inFlight.splice(idx,1);
          });
          laneState.inFlight.push(tracked);
        }else{
          await job.done;
        }
        if(!stillRelevant())return null;
        const versionStr=String(version);
        for(const canvas of outputs)setDataset(canvas,{sceneVersion:versionStr,processingBackend:'scene-webgpu',presentationBackend:'webgpu'});
        // A center-only swap must leave both navigator surfaces in place.
        if(!interactive){
          view.back=view.canvases;
          view.canvases=targets;
        }else if(!direct){
          view.back=[front,targets[1]];
          view.canvases=[outputs[0],view.canvases[1]];
        }
        this.retireCanvases(slot);
        this.cpuSurfaces.delete(slot);
        return {canvases:outputs,job,backend:'scene-webgpu',presentationBackend:'webgpu',precision:job.policy,version};
      }catch(error){
        if(!stillRelevant())return null;
        if(error.code==='SCENE_PREVIEW_BUDGET'){
          tiled=true;fallbackReason=error.message;
          this.prefixes.delete(slot);
          this.gpu.releaseSlot(slot);
          await this.gpu.drain();
        }else if(['SCENE_OKLAB_GPU_UNSUPPORTED','SCENE_CPU_REQUIRED'].includes(error.code))fallbackReason=error.message;
        else{if(error.code)throw error;this.gpu.failed=true;this.gpu.reason=String(error.message||error);this.gpu.release();}
      }
      if(allowDraft&&interactive&&stillRelevant())return {draft:true,version,fallback:fallbackReason||this.gpu.reason};
      if(!current())return null;
      let effective={...requested};
      if(this.options.forceSurfaceFallback)effective={...effective,colorSpace:'srgb',mode:'sdr'};
      const make=()=>Array.from({length:slot==='fit'?2:1},()=>document.createElement('canvas'));let canvases=make(),surfaces=canvases.map(c=>ScenePresentation.surface(c,effective));
      if(surfaces.some(s=>s.actual.colorSpace!==surfaces[0].actual.colorSpace)){effective={...effective,colorSpace:'srgb'};canvases=make();surfaces=canvases.map(c=>ScenePresentation.surface(c,effective));}
      if(surfaces.some(s=>s.actual.colorSpace!==surfaces[0].actual.colorSpace))throw Error('CPU display surfaces disagree');
      effective={...effective,colorSpace:surfaces[0].actual.colorSpace};
      // forceCpu keeps its established no-GPU diagnostic meaning. The processing-only
      // diagnostic and ordinary CPU-required cards may use a verified HDR display.
      let display=null,displayFallback='';
      if(!this.options.forceCpu&&!this.options.forceSurfaceFallback&&requested.mode==='extended')try{
        display=await this.gpu.prepareDisplay(targets,effective,{current,capture:captureDisplay});if(!current())return null;
        if(display?.effective.mode!=='extended'){displayFallback='HDR display surface unavailable';display=null;}
        if(display&&display.effective.colorSpace!==effective.colorSpace){
          const nextEffective={...effective,colorSpace:display.effective.colorSpace},nextCanvases=make(),nextSurfaces=nextCanvases.map(c=>ScenePresentation.surface(c,nextEffective));
          if(nextSurfaces.some(s=>s.actual.colorSpace!==nextEffective.colorSpace)){displayFallback='GPU and 2D fallback color spaces disagree';display=null;}else{effective=nextEffective;canvases=nextCanvases;surfaces=nextSurfaces;}
        }
      }catch(error){display=null;displayFallback=String(error.message||error);}
      if(!current())return null;
      const result=await this.cpu({type:'cpu',slot,frame,settings,preferences:effective,storage,version,deferAnalysis,stamp,tiled});if(!result||!current())return null;
      if(result.timings?.tiles){this.tiledFallbacks++;fallbackReason ||= 'Scene preview host budget exceeded';}
      result.display.presentation.requestedColorSpace=requested.colorSpace;let presentationBackend='canvas2d',displayCapture;
      if(display)try{
        const job=await this.gpu.presentCopy(result.display,display,{current});
        // Adopt every completion before the stale guard; a discarded job still owns failures.
        const completion=job&&Promise.allSettled([job.done,job.capture]);if(!current())return null;
        if(job){const [done,captured]=await completion;if(done.status==='rejected')throw done.reason;if(captured.status==='rejected')throw captured.reason;displayCapture=captureDisplay?captured.value:undefined;if(!current())return null;canvases=job.canvases;presentationBackend='webgpu';view.back=view.canvases;view.canvases=canvases;}else displayFallback=this.gpu.deviceReason||'Display operation superseded';
      }catch(error){if(!current())return null;displayFallback=String(error.message||error);}
      if(presentationBackend==='canvas2d'){
        const bytes=result.display.width*result.display.height*8*canvases.length;
        this.gpu.admit(0,bytes+result.display.data.byteLength);
        for(const canvas of canvases)ScenePresentation.paint(canvas,result.display);
        this.cpuSurfaces.set(slot,bytes);
      }else this.cpuSurfaces.delete(slot);
      if(!current())return null;
      const cpuMeta={sceneVersion:String(version),sceneFallback:fallbackReason||this.gpu.reason||(this.options.forceCpuProcessing?'forced CPU processing':'forced CPU'),processingBackend:'scene-cpu',presentationBackend,presentationFallback:displayFallback,requestedColorSpace:requested.colorSpace,requestedToneMapping:requested.mode};
      canvases.forEach(c=>setDataset(c,cpuMeta));
      this.retireCanvases(slot);return {canvases,tileStats:result.timings?.tiles,analysis:result.analysis,analysisToken:result.analysisToken,backend:'scene-cpu',presentationBackend,...(displayCapture?{displayCapture}:{}),version,fallback:fallbackReason||this.gpu.reason};
    }
    warmFitSpare(){
      const view=this.views.get('fit'),gpu=this.gpu;
      const front=view?.canvases[0],spare=view?.back[0];
      const entry=gpu.surfaces.get(front),size=gpu.surfaceSizes.get(front);
      if(!this.canUseGpu()||!entry||!size||!front.isConnected||spare.isConnected||
        this.lanes.get('fit')?.active||this.lanes.get('fit')?.pending||gpu.surfaceSizes.has(spare)||!gpu.fits(size.bytes))return;
      // Serialize configuration with fit renders. Only the detached spare
      // is touched, and it remains evictable under memory pressure.
      const epoch=this.epoch;
      this.mark(+front.dataset.sceneVersion,'spare-start','fit',{bytes:size.bytes});
      void this.lane('fit',async()=>{
        try{
          spare.width=front.width;spare.height=front.height;
          await gpu.surface(spare,entry.effective);
          if(this.epoch===epoch&&gpu.surfaceSizes.has(spare)){
            this.mark(+front.dataset.sceneVersion,'spare-ready');return;
          }
        }catch{/* The actual render can retry with its own display policy. */}
        gpu.releaseSurface(spare);
      });
    }
    warmDetail(result){
      const job=result?.job;
      if(!job||job.slot!=='fit'||job.frame.colorContract.decoder.id!=='browser-icc-to-linear-dwg'||
        job.effective.previewRange==='extended'&&job.effective.mode==='extended'||this.idleDetail)return;
      const epoch=this.epoch,format=this.gpu.surfaces.get(job.canvases[0])?.format;
      const run=()=>{
        this.idleDetail=null;
        if(epoch===this.epoch&&this.canUseGpu())void this.gpu.warmDetail(format);
      };
      if(root.requestIdleCallback){
        const id=root.requestIdleCallback(run,{timeout:800});
        this.idleDetail=()=>root.cancelIdleCallback(id);
      }else{
        const id=setTimeout(run,150);this.idleDetail=()=>clearTimeout(id);
      }
    }
    draftTier(optics){
      const forced=this.options.forceCpuProcessing||this.options.forceCpu;
      const levels=forced?[160,192,288,384]:optics?[192,256,384,512]:[288,384,512,720];
      let index=this.draftLevels?.[+optics]||0,fast=0,changes=0;
      return {
        get edge(){return levels[index];},
        sample:ms=>{
          if(changes>=2)return;
          fast=ms<(forced?14:32)?fast+1:0;
          const next=ms>(forced?33:50)?Math.max(0,index-1):fast>=4?Math.min(levels.length-1,index+1):index;
          if(next===index)return;
          (this.draftLevels??={})[+optics]=next;
          // Promotion would invalidate the warm grid mid-gesture.
          if(forced&&next>index)return;
          changes++;fast=0;index=next;
        }
      };
    }
    draftFrame(base,optics=false,edge=optics?192:288){
      const grid=edge+':'+this.gpu.deviceGeneration;
      // Only a resident draft can be reused. Key its provenance weakly in
      // both directions so a small cached draft cannot retain an old RAW.
      const token=this.tokens.get('draft');
      const origin=this.draftOrigins.get(token?.frame)?.get(base.data);
      if(origin?.grid===grid&&origin.optics===optics&&SceneWork.matchesFrame(origin,base)&&
        SceneWork.matchesFrame(token.identity,token.frame))return token.frame;
      if(!this.gpu.fits(0,Math.min(edge*edge,base.width*base.height)*16*10))return null;
      const frame=SceneWork.draftFrame(base,optics,edge);
      this.draftOrigins.set(frame,new WeakMap([[base.data,{...SceneWork.frameSnapshot(base),optics,grid}]]));
      return frame;
    }
    curvePrefix(base,chain){
      // Only complete f32 card boundaries can feed an independent scan.
      const p=this.prefix;
      if(p?.source!==base||!p.inputs?.frame||p.inputs.residual||!p.cards.length||
        !SceneWork.matchesFrame(p.identity,base)||p.cards.length>chain.length||
        SceneWork.structuralKey(p.cards)!==SceneWork.structuralKey(chain.slice(0,p.cards.length)))return;
      const suffix=chain.slice(p.cards.length);
      const indices=suffix.length===1&&p.inputs.indices&&SceneWork.structuralKey(suffix[0].crop)===SceneWork.structuralKey(p.crop)
        ?p.inputs.indices:undefined;
      return {base:p.inputs.frame,chain:suffix,indices};
    }
    sourceFrame(slot='fit'){
      const frame=this.frames.get(slot);
      return frame&&SceneWork.matchesFrame(this.frameIdentities.get(slot),frame)?frame:undefined;
    }
    selection(frame,settings,band,current=()=>true){return this.lane('fit',valid=>this.selectionFrame(frame,settings,band,valid),current);}
    async selectionFrame(frame,settings,band,current=()=>true){
      const preferences={colorSpace:'srgb',mode:'sdr',brightness:100};
      if(!this.options.forceCpu)try{this.selectionCanvas ||= document.createElement('canvas');this.selectionBack ||= document.createElement('canvas');const target=this.selectionBack,job=await this.gpu.render(frame,settings,{slot:'fit',canvases:[target],preferences,current,overlayBand:band});if(!job)return null;await job.done;if(!current())return null;this.selectionBack=this.selectionCanvas;this.selectionCanvas=target;return target;}catch(error){if(error.code&&!['SCENE_OKLAB_GPU_UNSUPPORTED','SCENE_CPU_REQUIRED','SCENE_PREVIEW_BUDGET'].includes(error.code))throw error;}
      const result=await this.cpu({type:'cpu',slot:'fit',frame,settings,preferences,storage:'f16',selectionBand:band,deferAnalysis:true});return result&&current()?ScenePresentation.paint(document.createElement('canvas'),result.display):null;
    }
    analysisCurrent(result,current){
      const owner=this.resultOwners.get(result);
      return current()&&(!owner||owner.epoch===this.epoch&&
        this.frameIdentities.get(owner.slot)===owner.identity&&SceneWork.matchesFrame(owner.identity,owner.frame));
    }
    // Only this phase needs the caller's GPU lease.
    async readAnalysis(result,current=()=>true,requests=null){
      if(!this.analysisCurrent(result,current))return null;
      if(result.analysisToken!==undefined)return {analysisToken:result.analysisToken};
      if(result.analysis)return {frame:result.analysis};
      const preferences=result.job.effective;
      // Fast WebGPU compute analysis path: computes persistent histogram, waveform/parade,
      // and Oklab vectorscope directly in VRAM with tiny binned readback!
      if(requests?.length&&this.gpu.analyzeRequestsGpu){
        try{
          const gpuAnalysis=await this.gpu.analyzeRequestsGpu(result.job,requests,()=>this.analysisCurrent(result,current));
          const covered=!!gpuAnalysis&&requests.every(r=>{
            if(!r||typeof r!=='object')return false;
            if(r.kind==='hist'){
              const h=gpuAnalysis.prepared?.hist?.[r.resolution];
              return !!h&&h.r?.length===r.resolution&&h.g?.length===r.resolution&&h.b?.length===r.resolution&&h.white?.length===r.resolution;
            }
            if(r.kind==='wave'){
              const sc=gpuAnalysis.prepared?.scopes?.[r.key];
              return !!sc&&sc.width===r.columns&&sc.height===r.levels&&sc.rasterPixels instanceof Uint8ClampedArray&&sc.rasterPixels.length===r.columns*r.levels*4;
            }
            if(r.kind==='vector'){
              const sc=gpuAnalysis.prepared?.scopes?.[r.key];
              return !!sc&&sc.size===r.resolution&&sc.rasterPixels instanceof Uint8ClampedArray&&sc.rasterPixels.length===r.resolution*r.resolution*4;
            }
            return false;
          });
          if(covered&&this.analysisCurrent(result,current))return {preparedAnalysis:gpuAnalysis};
        }catch(error){
          if(error?.code==='SCENE_PREVIEW_BUDGET'&&this.resultOwners.has(result)){
            return this.analysisCurrent(result,current)?{needsCpuFallback:true}:null;
          }
        }
      }
      try{
        const hdr=preferences.previewRange==='extended';
        const frame=hdr?await this.gpu.analyze(result.job,true,requests):await this.gpu.analyze(result.job,false,requests);
        if(!frame||!this.analysisCurrent(result,current))return null;
        return hdr?{sceneFrame:frame,preferences}:{frame};
      }catch(error){
        if(error.code!=='SCENE_PREVIEW_BUDGET'||!this.resultOwners.has(result))throw error;
        return this.analysisCurrent(result,current)?{needsCpuFallback:true}:null;
      }
    }
    async finishAnalysis(input,result,requests,current=()=>true){
      const valid=()=>this.analysisCurrent(result,current);
      if(!input||!valid())return null;
      if(input.preparedAnalysis){
        const analysis=input.preparedAnalysis;
        if(result.stamp)analysis.stamp=result.stamp;
        return analysis;
      }
      const {version,stamp}=result,owner=this.resultOwners.get(result);
      if(!input.needsCpuFallback){
        const {frame,sceneFrame}=input,transfer=[];
        if(sceneFrame)transfer.push(sceneFrame.data.buffer);
        if(frame)transfer.push(frame.data.buffer);
        if(frame?.sceneAnalysis)transfer.push(frame.sceneAnalysis.data.buffer);
        try{
          const prepared=await this.cpu({type:'analysis',...input,requests,version,stamp},transfer);
          return valid()?prepared?.analysis:null;
        }catch(error){
          if(!owner||!result.job||error.code!=='SCENE_PREVIEW_BUDGET')throw error;
        }
      }
      if(!valid())return null;
      // Readback or worker admission ran out of space. Replay the original recipe.
      const output=await this.cpu({type:'cpu',slot:owner.slot,frame:owner.frame,settings:owner.settings,
        preferences:result.job.effective,storage:'f32',version,stamp,requests,tiled:true});
      if(!output||!valid())return null;
      this.tiledFallbacks++;return output.analysis;
    }
    async analyze(result,requests,current=()=>true){
      const input=await this.readAnalysis(result,current,requests);
      return this.finishAnalysis(input,result,requests,current);
    }
    metrics(){
      let hybridBytes=0;
      for(const entry of this.prefixes.values()){
        const cached=entry?.inputs;
        if(!cached)continue;
        hybridBytes+=[cached.frame===entry.source?null:cached.frame.data,cached.residual,cached.alpha,cached.indices,cached.original]
          .reduce((n,a)=>n+(a?.byteLength||0),0);
      }
      return {...this.gpu.metrics(),hybridBytes,tiledFallbacks:this.tiledFallbacks,workerDraftBytes:this.workerMetrics?.workerDraftBytes||0,workerSourceBytes:this.workerMetrics?.workerSourceBytes||0,workerAnalysisBytes:this.workerMetrics?.workerAnalysisBytes||0,cpuActive:this.active?1:0,cpuPending:this.pending.size,previewActive:[...this.lanes.values()].filter(l=>l.active).length,previewPending:[...this.lanes.values()].filter(l=>l.pending).length};}
    releaseDetail(){
      this.invalidatePrefix('detail');
      this.frames.delete('detail');
      this.frameIdentities.delete('detail');
      this.cpuSurfaces.delete('detail');
      const token=this.tokens.get('detail');
      if(token)void this.discardSource('detail',token);
      if(![...this.gpu.uses].some(u=>u.slot==='detail'))this.gpu.releaseSlot('detail');
      this.retireCanvases('detail');
    }
    release(){this.idleDetail?.();this.idleDetail=null;this.prefixes.clear();this.epoch++;for(const lane of this.lanes.values()){this.discard(lane.pending);lane.pending=null;}this.fail(new DOMException('Scene preview cancelled','AbortError'));this.gpu.release();this.retireCanvases();this.frames.clear();this.frameIdentities.clear();this.cpuSurfaces.clear();}
    dispose(){this.rawFits?.release(true);this.release();this.gpu.dispose();this.views.clear();this.selectionCanvas=this.selectionBack=null;}
  }
  root.ScenePreview=ScenePreview;
})(globalThis);
