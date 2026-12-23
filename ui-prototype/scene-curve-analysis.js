// The same entry runs in an isolated Worker for large fit frames and directly
// for small inputs. Never transfer the preview owner's buffer or a RAW source.
(function(root){
  'use strict';
  const worker=typeof importScripts==='function';
  // The site mounts this shared entry under /editor/ for both worker roles.
  const workerURL='/scene-curve-analysis.js';
  if(worker)importScripts('/color-engine.js','/scene-tone.js','/scene-balance.js','/scene-curves.js','/scene-curve-axis.js',
    '/scene-oklab.js','/scene-wheels.js','/scene-film.js','/scene-effects.js','/scene-optics.js','/scene-lut.js','/raw-default-profile.js','/scene-color.js',
    '/ainr-execution.js','/raw-delta-work.js','/scene-source-wb.js','/scene-work.js');

  async function scanCurveChannels(data,key,domain,bins,checkpoint){
    // A positive float32 prefix covers a contiguous range. DI is monotone
    // on either side of its join. Only share bins proven equal at both ends.
    const bits=new Uint32Array(data.buffer,data.byteOffset,data.length);
    const lookup=new Uint16Array(1<<18),edge=new Float32Array(1),word=new Uint32Array(edge.buffer);
    const join=Math.fround(SceneCurves.constants.Lc),last=bins.length-1;
    const bin=x=>Math.round(SceneCurveAxis.toView(SceneCurves.encode(x),domain)*last);
    const exact=65535;
    function resolve(prefix){
      word[0]=prefix<<13;const lo=edge[0];
      word[0]|=8191;const hi=edge[0];
      if(hi>domain.linearMaximum||lo<=join&&hi>join)return exact;
      const left=bin(lo);
      return left===bin(hi)?left+1:exact;
    }
    let sourcePixels=0,below=0,above=0,nonfinite=0;
    function count(k){
      const prefix=bits[k]>>>13;
      if(prefix<lookup.length){
        const slot=lookup[prefix]||(lookup[prefix]=resolve(prefix));
        if(slot!==exact){bins[slot-1]++;return;}
      }
      const value=SceneCurves.encode(data[k]);
      if(!Number.isFinite(value))nonfinite++;
      else if(value<domain.min)below++;
      else if(value>domain.max)above++;
      else bins[Math.round(SceneCurveAxis.toView(value,domain)*last)]++;
    }
    const channel='rgb'.indexOf(key);
    for(let i=0;i<data.length;i+=4){
      if((i&65535)===0)await checkpoint();
      if(data[i+3]<=0)continue;
      sourcePixels++;
      if(channel<0){count(i);count(i+1);count(i+2);}
      else count(i+channel);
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
      if(inputs.size>=2)inputs.delete(inputs.keys().next().value);
      inputs.set(inputKey,frame);
    }
    const bins=new Uint32Array(resolution),data=frame.data;
    if(key==='master'||['r','g','b'].includes(key)){
      return {bins,...await scanCurveChannels(data,key,domain,bins,checkpoint)};
    }
    const axis=domain.tone?null:SceneColor.oklab.createInputAxis(key[0]);
    let sourcePixels=0,samples=0,below=0,above=0,nonfinite=0;
    // A crop-only card is a gather. Reuse its exact index grid without
    // allocating or regrading another full frame for the film input axis.
    const pixels=indices?.length??data.length/4;
    for(let j=0;j<pixels;j++){
      if((j&8191)===0)await yieldAxis();
      const src=indices?indices[j]:j;
      if(src===0xffffffff)continue;
      const i=src*4;
      if(data[i+3]<=0)continue;
      sourcePixels++;
      const value=axis?axis(data[i],data[i+1],data[i+2]):SceneCurves.inputValues(key,data[i],data[i+1],data[i+2])[0];
      if(!Number.isFinite(value)){nonfinite++;continue;}
      samples++;
      if(value<domain.min){below++;if(!axis)continue;}
      if(value>domain.max){above++;if(!axis)continue;}
      bins[Math.round(Math.max(0,Math.min(1,SceneCurveAxis.toView(value,domain)))*(resolution-1))]++;
    }
    return {bins,sourcePixels,samples,below,above,nonfinite};
  }

  if(worker){
    let base;
    const inputs=new Map();
    // Yield to incoming channel requests without chaining throttled timers.
    // Only the expensive axis scan yields to messages. An upstream frame is
    // fully evaluated before another plot may use it.
    const channel=new MessageChannel();
    const resumes=[];
    channel.port1.onmessage=()=>resumes.shift()();
    const yieldAxis=()=>new Promise(resolve=>{resumes.push(resolve);channel.port2.postMessage(null);});
    root.onmessage=async({data:{frame,job,id,stripe,card,plot}})=>{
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
        const result=await analyze(base,job,inputs,async()=>{},yieldAxis);
        root.postMessage({id,result},[result.bins.buffer]);
      }catch(error){root.postMessage({id,error:error.message,code:error.code});}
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
        if(item.plots.size>=8)item.plots.delete(item.plots.keys().next().value);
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
      this.inputs=new Map();
      this.histograms=new WeakMap();
      this.serial=0;
    }
    retire(){
      clearTimeout(this.idle);
      this.worker?.terminate();
      this.worker=null;
      this.active.clear();
    }
    release(error=new DOMException('Curve source replaced','AbortError')){
      this.retire();
      this.base=null;this.inputs.clear();
      for(const task of this.pending.values())task.reject(error);
      this.pending.clear();
    }
    request(base,job,signal,mark){
      signal.throwIfAborted();
      if(base!==this.base){this.release();this.base=base;}
      const key=JSON.stringify([job.inputKey,job.key,job.domain.key,job.resolution]);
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
        // Hard cancel even when a kernel cannot process messages. The other
        // plot, if still owned, is dispatched again with a new request id.
        if(this.active.has(task.id))this.retire();
        this.pump();
      };
      signal.addEventListener('abort',leave,{once:true});
      this.pump();
      return task.promise.then(value=>({...value,bins:value.bins.slice()}))
        .finally(()=>signal.removeEventListener('abort',leave));
    }
    finish(id,error,result){
      const task=this.active.get(id);
      if(!task)return;
      this.active.delete(id);
      this.pending.delete(task.key);
      if(error)task.reject(error);
      else{
        let bins=this.histograms.get(this.base);
        if(!bins)this.histograms.set(this.base,bins=new Map());
        if(bins.size>=8)bins.delete(bins.keys().next().value);
        bins.set(task.key,result);
        task.mark('curve-histogram-end',{sourcePixels:result.sourcePixels});
        task.resolve(result);
      }
      this.pump();
    }
    pump(){
      clearTimeout(this.idle);
      if(!this.pending.size){
        if(this.worker)this.idle=setTimeout(()=>this.retire(),2000);
        return;
      }
      for(const task of this.pending.values()){
        const {job,mark}=task,base=this.base;
        // At most one tone scan and one Oklab scan, in one worker.
        if([...this.active.values()].some(t=>t.job.domain.tone===job.domain.tone))continue;
        const id=task.id=++this.serial;
        this.active.set(id,task);
        try{
          mark('curve-histogram-scan');
          if(base.width*base.height<=16384){
            const check=async()=>{if(!this.active.has(id))throw new DOMException('Curve replaced','AbortError');};
            analyze(base,job,this.inputs,check).then(result=>this.finish(id,null,result),error=>this.finish(id,error));
            continue;
          }
          const frame=this.worker?undefined:base;
          if(!this.worker){
            const w=this.worker=new Worker(workerURL,{name:'scene-curve'});
            w.onerror=e=>{e.preventDefault();if(this.worker===w)this.release(Error(e.message||'Curve Worker failed'));};
            w.onmessageerror=()=>{if(this.worker===w)this.release(Error('Invalid curve Worker response'));};
            w.onmessage=({data})=>this.finish(data.id,data.error?Object.assign(Error(data.error),{code:data.code}):null,data.result);
          }
          this.worker.postMessage({frame,job,id});
        }catch(error){this.release(error);return;}
      }
    }
  }
  root.SceneCurveAnalysis=CurveAnalysis;
  root.scanCurveChannels=scanCurveChannels;
})(globalThis);
