// The same entry runs in an isolated Worker for large fit frames and directly
// for small inputs. Never transfer the preview owner's buffer or a RAW source.
(function(root){
  'use strict';
  const worker=typeof importScripts==='function';
  const f=Math.fround;
  // The site mounts this shared entry under /editor/ for both worker roles.
  const workerURL='/scene-curve-analysis.js';
  if(worker)importScripts('/color-engine.js','/scene-tone.js','/scene-balance.js','/scene-curves.js','/scene-curve-axis.js',
    '/scene-oklab.js','/scene-wheels.js','/scene-film.js','/scene-effects.js','/scene-optics.js','/scene-lut.js','/raw-default-profile.js','/scene-color.js',
    '/ainr-execution.js','/raw-delta-work.js','/scene-source-wb.js','/scene-work.js');

  const canCancelAtomically=()=>typeof SharedArrayBuffer==='function'&&typeof Atomics==='object'&&
    typeof Atomics.store==='function'&&typeof Atomics.load==='function'&&Boolean(root.crossOriginIsolated);

  // Bit-LUT DI scan for master, r, g, b, AND luma (zero per-pixel array alloc, zero per-pixel Math.log2).
  async function scanCurveChannels(data,key,domain,bins,checkpoint){
    // A positive float32 prefix covers a contiguous range. DI is monotone
    // on either side of its join. Only share bins proven equal at both ends.
    const bits=new Uint32Array(data.buffer,data.byteOffset,data.length);
    const lookup=new Uint16Array(1<<18),edge=new Float32Array(1),word=new Uint32Array(edge.buffer);
    const join=f(SceneCurves.constants.Lc),last=bins.length-1,encode=SceneCurves.encode;
    const dMin=domain.min,dMax=domain.max,dSpan=dMax-dMin,linMax=domain.linearMaximum;
    const bin=x=>Math.round(((encode(x)-dMin)/dSpan)*last);
    const exact=65535;
    function resolve(prefix){
      word[0]=prefix<<13;const lo=edge[0];
      word[0]|=8191;const hi=edge[0];
      if(!Number.isFinite(hi)||lo<0||hi>linMax||(lo<=join&&hi>join))return exact;
      const eLo=encode(lo),eHi=encode(hi);
      if(eLo<dMin||eHi>dMax)return exact;
      const left=bin(lo);
      return left===bin(hi)?left+1:exact;
    }
    let sourcePixels=0,below=0,above=0,nonfinite=0;
    function countIndex(k){
      const prefix=bits[k]>>>13;
      if(prefix<262144){
        const slot=lookup[prefix]||(lookup[prefix]=resolve(prefix));
        if(slot!==exact){bins[slot-1]++;return;}
      }
      const value=encode(data[k]);
      if(!Number.isFinite(value))nonfinite++;
      else if(value<dMin)below++;
      else if(value>dMax)above++;
      else bins[Math.round(((value-dMin)/dSpan)*last)]++;
    }
    if(key==='luma'){
      const c0=f(.27411851),c1=f(.87363190),c2=f(-.14775041);
      for(let i=0;i<data.length;i+=4){
        if((i&16383)===0)await checkpoint();
        const alpha=data[i+3];
        if(!(Number.isFinite(alpha)&&alpha>0))continue;
        sourcePixels++;
        const r=data[i],g=data[i+1],b=data[i+2];
        if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)){nonfinite++;continue;}
        const y=f(f(f(c0*r)+f(c1*g))+f(c2*b));
        if(!Number.isFinite(y)){nonfinite++;continue;}
        edge[0]=y;
        const prefix=word[0]>>>13;
        if(prefix<262144){
          const slot=lookup[prefix]||(lookup[prefix]=resolve(prefix));
          if(slot!==exact){bins[slot-1]++;continue;}
        }
        const value=encode(y);
        if(!Number.isFinite(value))nonfinite++;
        else if(value<dMin)below++;
        else if(value>dMax)above++;
        else bins[Math.round(((value-dMin)/dSpan)*last)]++;
      }
      return {sourcePixels,samples:sourcePixels-nonfinite,below,above,nonfinite};
    }
    const channel='rgb'.indexOf(key);
    for(let i=0;i<data.length;i+=4){
      if((i&16383)===0)await checkpoint();
      const alpha=data[i+3];
      if(!(Number.isFinite(alpha)&&alpha>0))continue;
      sourcePixels++;
      if(channel<0){countIndex(i);countIndex(i+1);countIndex(i+2);}
      else countIndex(i+channel);
    }
    return {sourcePixels,samples:sourcePixels*(channel<0?3:1)-nonfinite,below,above,nonfinite};
  }
  async function analyze(base,job,inputs,checkpoint,yieldAxis=checkpoint){
    const {chain,inputKey,key,domain,resolution,neutral}=job;
    const indices=job.indices&&!domain.tone?job.indices:null;
    let frame=indices||neutral?base:inputs.get(inputKey);
    if(!frame){
      frame=await SceneWork.referenceAsync(base,chain,{storage:'f32',checkpoint});
      await checkpoint();
      if(inputs.size>=4)inputs.delete(inputs.keys().next().value);
      inputs.set(inputKey,frame);
    }
    const bins=new Uint32Array(resolution),data=frame.data;
    if(key==='master'||key==='luma'||['r','g','b'].includes(key)){
      return {bins,...await scanCurveChannels(data,key,domain,bins,checkpoint)};
    }
    const axis=SceneColor.oklab.createInputAxis(key[0]);
    let sourcePixels=0,samples=0,below=0,above=0,nonfinite=0;
    const dMin=domain.min,dMax=domain.max,dSpan=dMax-dMin,last=resolution-1;
    // A crop-only card is a gather. Reuse its exact index grid without
    // allocating or regrading another full frame for the film input axis.
    const pixels=indices?.length??data.length/4;
    for(let j=0;j<pixels;j++){
      if((j&2047)===0)await yieldAxis();
      const src=indices?indices[j]:j;
      if(src===0xffffffff)continue;
      const i=src*4;
      const alpha=data[i+3];
      if(!(Number.isFinite(alpha)&&alpha>0))continue;
      sourcePixels++;
      const r=data[i],g=data[i+1],b=data[i+2];
      if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)){nonfinite++;continue;}
      const value=axis(r,g,b);
      if(!Number.isFinite(value)){nonfinite++;continue;}
      samples++;
      if(value<dMin)below++;
      else if(value>dMax)above++;
      const view=(value-dMin)/dSpan;
      bins[Math.round(view<=0?0:view>=1?last:view*last)]++;
    }
    return {bins,sourcePixels,samples,below,above,nonfinite};
  }

  if(worker){
    let base,cancelFlags=null;
    const inputs=new Map();
    const runningIds=new Set();
    const cancelledIds=new Set();
    // Yield to incoming channel requests without chaining throttled timers.
    const channel=new MessageChannel();
    const resumes=[];
    channel.port1.onmessage=()=>resumes.shift()();
    const yieldTask=()=>new Promise(resolve=>{resumes.push(resolve);channel.port2.postMessage(null);});
    root.onmessage=async({data:{type,frame,job,id,stripe,card,plot,cancelBuffer,slot}})=>{
      if(type==='cancel'){
        if(runningIds.has(id))cancelledIds.add(id);
        return;
      }
      if(cancelBuffer)cancelFlags=new Int32Array(cancelBuffer);
      if(id!==undefined)runningIds.add(id);
      try{
        if(stripe){
          if(plot){
            const result=await analyze({data:stripe},{...plot,neutral:true},inputs,async()=>{});
            root.postMessage(result,[result.bins.buffer]);
          }else{
            const apply=SceneColor.createCpuRange(SceneColor.prepareCpuCard(card),'f32');
            apply(stripe,stripe,0,stripe.length);
            let maximum=0;
            for(let i=0;i<stripe.length;i+=4)
              maximum=Math.max(maximum,Math.abs(stripe[i]),Math.abs(stripe[i+1]),Math.abs(stripe[i+2]));
            if(!Number.isFinite(maximum))throw Error('Invalid RAW look result');
            root.postMessage({data:stripe,maximum},[stripe.buffer]);
          }
          return;
        }
        if(frame){base=frame;inputs.clear();}
        const laneSlot=slot??(job.domain.tone?0:1);
        let lastYield=performance.now();
        const isCancelled=()=>{
          if(cancelledIds.has(id))return true;
          if(cancelFlags){
            const flag=Atomics.load(cancelFlags,laneSlot);
            if(flag===id||flag===-1)return true;
          }
          return false;
        };
        const checkpoint=async()=>{
          if(isCancelled())throw new DOMException('Curve superseded','AbortError');
          if(performance.now()-lastYield>=3){
            await yieldTask();
            lastYield=performance.now();
            if(isCancelled())throw new DOMException('Curve superseded','AbortError');
          }
        };
        const yieldAxis=async()=>{
          if(isCancelled())throw new DOMException('Curve superseded','AbortError');
          await yieldTask();
          lastYield=performance.now();
          if(isCancelled())throw new DOMException('Curve superseded','AbortError');
        };
        if(isCancelled())throw new DOMException('Curve superseded','AbortError');
        const result=await analyze(base,job,inputs,checkpoint,yieldAxis);
        if(isCancelled())throw new DOMException('Curve superseded','AbortError');
        root.postMessage({id,result},[result.bins.buffer]);
      }catch(error){
        if(error?.name==='AbortError')root.postMessage({id,cancelled:true});
        else root.postMessage({id,error:error.message,code:error.code});
      }finally{
        if(id!==undefined){runningIds.delete(id);cancelledIds.delete(id);}
      }
    };
    return;
  }

  // Only the plain, pointwise RAW look is separable. Each worker runs the
  // same f32 card boundary as the preview and curve reference. Spatial cards,
  // profile residuals and non-neutral curve inputs keep their normal paths.
  // Fit pixels are immutable. Share even an in-flight digest across recipes.
  const fitDigests=new WeakMap();
  function fitDigest(frame){
    const data=frame.data;
    let pending=fitDigests.get(data);
    if(pending)return pending;
    const verified=frame.contentDigest||frame.dataHash;
    if(typeof verified==='string'&&verified){
      pending=Promise.resolve(verified);
    }else{
      pending=crypto.subtle.digest('SHA-256',data).then(buffer=>
        Array.from(new Uint8Array(buffer),v=>v.toString(16).padStart(2,'0')).join('')
      ).catch(error=>{fitDigests.delete(data);throw error;});
    }
    fitDigests.set(data,pending);
    return pending;
  }

  class RawFitProfiles {
    constructor(gpu){
      this.gpu=gpu;
      this.workers=[];
      this.cache=new Map();
      this.epoch=0;
    }
    eligible(base,card){
      return base.colorContract?.decoder?.id==='libraw-scene-unpack'&&base.colorContract.storage==='f32'&&
        base.data.byteLength<=40*1024*1024&&base.data.length>=262144&&
        card?.rawProfile?.kind==='look'&&Object.keys(card).every(k=>['processingModel','exposure','rawProfile'].includes(k))&&
        navigator.hardwareConcurrency>=8&&root.crossOriginIsolated;
    }
    warm(){
      clearTimeout(this.idle);
      try{
        const count=Math.min(8,navigator.hardwareConcurrency-4);
        while(this.workers.length<count){
          const w=new Worker(workerURL,{name:'raw-fit'});
          w.onerror=e=>{e.preventDefault();this.stop();};
          w.onmessageerror=()=>this.stop();
          this.workers.push(w);
        }
      }catch{this.stop();}
      this.idle=setTimeout(()=>this.stop(),10000);
    }
    stop(){
      clearTimeout(this.idle);
      for(const w of this.workers)w.terminate();
      this.workers=[];
      this.batch?.reject(Error('RAW Fit workers retired'));
    }
    release(clear=false){
      this.epoch++;
      this.current=null;
      if(this.batch||clear)this.stop();
      if(clear)this.cache.clear();
    }
    account(add){
      add(this.current?.identity.frameDataRef);
      for(const item of this.cache.values()){
        add(item.data);
        for(const plot of item.plots.values())add(plot.bins);
      }
    }
    async stripes(data,task){
      if(this.batch)return null;
      this.warm();
      if(!this.workers.length)return null;
      const batch=this.batch=Promise.withResolvers(),count=this.workers.length;
      try{
        const parts=this.workers.map((w,i)=>new Promise(resolve=>{
          const offset=Math.floor(data.length/4*i/count)*4;
          const stripe=data.slice(offset,Math.floor(data.length/4*(i+1)/count)*4);
          w.onmessage=({data})=>{w.onmessage=null;resolve(data);};
          w.postMessage({...task,stripe},[stripe.buffer]);
        }));
        const results=await Promise.race([Promise.all(parts),batch.promise]);
        return results.every(p=>!p.error)?results:null;
      }catch{this.stop();return null;}
      finally{this.batch=null;}
    }
    profile(base,card,mark){
      if(!this.eligible(base,card))return null;
      const key=JSON.stringify(card);
      if(this.current?.key===key&&SceneWork.matchesFrame(this.current.identity,base))return this.current.promise;
      const identity=SceneWork.frameSnapshot(base);
      const promise=this.prepare(base,card,key,mark,this.epoch).catch(()=>null);
      this.current={key,identity,promise};
      return promise;
    }
    async prepare(base,card,key,mark,epoch){
      const release=this.gpu.reserveHost(base.data.byteLength*3);
      try{
        const hash=await fitDigest(base);
        if(epoch!==this.epoch)return null;
        // Rebind only computed values, never a prior source or generation.
        key=JSON.stringify([key,base.width,base.height,hash]);
        let item=this.cache.get(key);
        if(!item){
          mark('profile-start');
          const parts=await this.stripes(base.data,{card});
          if(!parts||epoch!==this.epoch)return null;
          const data=new Float32Array(base.data.length);
          let offset=0,maximum=0;
          for(const part of parts){
            data.set(part.data,offset);offset+=part.data.length;
            maximum=Math.max(maximum,part.maximum);
          }
          if(offset!==data.length)return null;
          item={data,maximum,plots:new Map()};
          if(this.cache.size>=2)this.cache.delete(this.cache.keys().next().value);
          mark('profile-end');
        }else mark('profile-hit');
        this.cache.delete(key);this.cache.set(key,item);
        const frame={...base,data:item.data};
        const description={maximum:item.maximum,color:SceneColor.assertFrame(frame),sourceKey:SceneWork.frameKey(frame)};
        return {frame,description,identity:SceneWork.frameSnapshot(frame),plots:item.plots};
      }finally{release();}
    }
    async histogram(base,card,job,mark,signal){
      const item=await this.profile(base,card,mark);
      if(!item||signal.aborted)return null;
      const key=JSON.stringify(job);
      const cached=item.plots.get(key);
      if(cached){mark('curve-histogram-cache-hit');return {...cached,bins:cached.bins.slice()};}
      if(!this.gpu.fits(0,item.frame.data.byteLength))return null;
      const release=this.gpu.reserveHost(item.frame.data.byteLength);
      try{
        mark('curve-histogram-scan');
        const parts=await this.stripes(item.frame.data,{plot:job});
        if(!parts||signal.aborted)return null;
        const counts={bins:new Uint32Array(job.resolution),samples:0,sourcePixels:0,above:0,below:0,nonfinite:0};
        for(const part of parts){
          for(let i=0;i<counts.bins.length;i++)counts.bins[i]+=part.bins[i];
          for(const field of ['samples','sourcePixels','above','below','nonfinite'])counts[field]+=part[field];
        }
        if(item.plots.size>=16)item.plots.delete(item.plots.keys().next().value);
        item.plots.set(key,counts);
        mark('curve-histogram-end',{sourcePixels:counts.sourcePixels});
        return {...counts,bins:counts.bins.slice()};
      }finally{release();}
    }
  }
  root.RawFitProfiles=RawFitProfiles;

  class CurveAnalysis {
    constructor(){
      this.pending=new Map();
      this.active=new Map();
      this.cancelling=new Map();
      this.inputs=new Map();
      this.histograms=new WeakMap();
      this.serial=0;
      this.cancelFlags=null;
      this.cancelBuffer=null;
      this.workerBase=null;
    }
    retire(){
      clearTimeout(this.idle);
      for(const timer of this.cancelling.values())clearTimeout(timer);
      this.cancelling.clear();
      this.worker?.terminate();
      this.worker=null;
      this.workerBase=null;
      this.cancelFlags=null;
      this.cancelBuffer=null;
      this.active.clear();
    }
    release(error=new DOMException('Curve source replaced','AbortError')){
      this.retire();
      this.base=null;this.inputs.clear();
      for(const task of this.pending.values())task.reject(error);
      this.pending.clear();
    }
    canonicalAxisKey(key){
      return ['hh','hs','hl'].includes(key)?'oklab-h':key==='ls'?'oklab-l':['ss','sl'].includes(key)?'oklab-s':key;
    }
    cacheKey(job){
      const canon=this.canonicalAxisKey(job.key);
      const domKey=job.domain.tone?job.domain.key:('unit:'+canon);
      return JSON.stringify([job.inputKey,canon,domKey,job.domain.min,job.domain.max,job.resolution]);
    }
    peek(base,job){
      if(!base)return null;
      const cached=this.histograms.get(base)?.get(this.cacheKey(job));
      return cached?{...cached,bins:cached.bins.slice()}:null;
    }
    store(base,job,result){
      if(!base||!result?.bins)return;
      let bins=this.histograms.get(base);
      if(!bins)this.histograms.set(base,bins=new Map());
      const key=this.cacheKey(job);
      if(bins.has(key))bins.delete(key);
      else if(bins.size>=32)bins.delete(bins.keys().next().value);
      bins.set(key,{...result,bins:result.bins.slice()});
    }
    request(base,job,signal,mark){
      signal.throwIfAborted();
      if(base!==this.base){
        // Keep worker alive if cooperative atomic cancel is available; just swap base on next message.
        if(this.worker&&this.cancelFlags){
          Atomics.store(this.cancelFlags,0,-1);
          Atomics.store(this.cancelFlags,1,-1);
          for(const [id,t] of this.active){
            this.worker.postMessage({type:'cancel',id});
            this.watchCancel(id);
            t.reject(new DOMException('Curve source replaced','AbortError'));
          }
          this.active.clear();
          for(const t of this.pending.values())t.reject(new DOMException('Curve source replaced','AbortError'));
          this.pending.clear();
          this.inputs.clear();
          this.base=base;
        }else{
          this.release();
          this.base=base;
        }
      }
      const key=this.cacheKey(job);
      const cached=this.histograms.get(base)?.get(key);
      if(cached){mark('curve-histogram-cache-hit');return Promise.resolve({...cached,bins:cached.bins.slice()});}
      let task=this.pending.get(key);
      if(!task){
        task={key,job,mark,...Promise.withResolvers(),users:0};
        this.pending.set(key,task);
      }
      task.users++;
      const leave=()=>{
        if(--task.users||this.pending.get(key)!==task)return;
        this.pending.delete(key);
        task.reject(signal.reason);
        if(this.active.has(task.id)){
          const id=task.id,slot=task.job.domain.tone?0:1;
          this.active.delete(id);
          if(this.worker&&this.cancelFlags){
            // Cooperative atomic cancel: zero worker termination, preserves base & inputs cache!
            Atomics.store(this.cancelFlags,slot,id);
            try{this.worker.postMessage({type:'cancel',id});}catch{}
            this.watchCancel(id);
          }else if(this.worker){
            this.retire();
          }
        }
        this.pump();
      };
      signal.addEventListener('abort',leave,{once:true});
      this.pump();
      return task.promise.then(value=>({...value,bins:value.bins.slice()}))
        .finally(()=>signal.removeEventListener('abort',leave));
    }
    watchCancel(id){
      if(this.cancelling.has(id))return;
      const timer=setTimeout(()=>{
        if(!this.cancelling.has(id))return;
        this.retire();
        this.pump();
      },2000);
      this.cancelling.set(id,timer);
    }
    finish(id,error,result,cancelled=false){
      const cancelTimer=this.cancelling.get(id);
      if(cancelTimer){
        clearTimeout(cancelTimer);
        this.cancelling.delete(id);
      }
      const task=this.active.get(id);
      if(!task){this.pump();return;}
      this.active.delete(id);
      this.pending.delete(task.key);
      if(cancelled){
        task.reject(new DOMException('Curve superseded','AbortError'));
      }else if(error){
        task.reject(error);
      }else{
        let bins=this.histograms.get(this.base);
        if(!bins)this.histograms.set(this.base,bins=new Map());
        if(bins.has(task.key))bins.delete(task.key);
        else if(bins.size>=32)bins.delete(bins.keys().next().value);
        bins.set(task.key,result);
        task.mark('curve-histogram-end',{sourcePixels:result.sourcePixels});
        task.resolve(result);
      }
      this.pump();
    }
    pump(){
      clearTimeout(this.idle);
      if(!this.pending.size){
        if(this.worker&&!this.active.size&&!this.cancelling.size)this.idle=setTimeout(()=>this.retire(),15000);
        return;
      }
      for(const task of this.pending.values()){
        if(task.id&&this.active.has(task.id))continue;
        const {job,mark}=task,base=this.base;
        // At most one tone scan and one Oklab scan, in one worker.
        if([...this.active.values()].some(t=>t.job.domain.tone===job.domain.tone))continue;
        const id=task.id=++this.serial;
        const slot=job.domain.tone?0:1;
        this.active.set(id,task);
        try{
          mark('curve-histogram-scan');
          if(base.width*base.height<=16384){
            const check=async()=>{if(!this.active.has(id))throw new DOMException('Curve replaced','AbortError');};
            analyze(base,job,this.inputs,check).then(result=>this.finish(id,null,result),error=>this.finish(id,error));
            continue;
          }
          let sendCancelBuffer;
          if(!this.worker){
            const w=this.worker=new Worker(workerURL,{name:'scene-curve'});
            w.onerror=e=>{e.preventDefault();if(this.worker===w)this.release(Error(e.message||'Curve Worker failed'));};
            w.onmessageerror=()=>{if(this.worker===w)this.release(Error('Invalid curve Worker response'));};
            w.onmessage=({data})=>this.finish(data.id,data.error?Object.assign(Error(data.error),{code:data.code}):null,data.result,!!data.cancelled);
            if(canCancelAtomically()){
              this.cancelBuffer=new SharedArrayBuffer(16);
              this.cancelFlags=new Int32Array(this.cancelBuffer);
              sendCancelBuffer=this.cancelBuffer;
            }
          }
          if(this.cancelFlags&&Atomics.load(this.cancelFlags,slot)===-1){
            Atomics.store(this.cancelFlags,slot,0);
          }
          const frame=this.workerBase===base?undefined:base;
          if(frame)this.workerBase=base;
          this.worker.postMessage({frame,job,id,slot,cancelBuffer:sendCancelBuffer});
        }catch(error){this.release(error);return;}
      }
    }
  }
  root.SceneCurveAnalysis=CurveAnalysis;
  root.scanCurveChannels=scanCurveChannels;
})(globalThis);
