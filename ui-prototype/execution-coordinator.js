(function(root){
  'use strict';
  const lockName='jspe-heavy-gpu-v1';
  const channelName='jspe-execution-coordinator-v1';
  const aiPriority=Symbol('step46Priority');
  const aborted=()=>new DOMException('GPU operation cancelled','AbortError');

  class ExecutionCoordinator {
    #queue=[];
    #previews=new Map();
    #exports=new WeakMap();
    #running=false;
    #closed=false;
    #shutdown=new AbortController();
    #leases=new WeakSet();
    #navigator;
    #channel;
    #epoch=0;

    constructor({navigator=root.navigator,BroadcastChannel=root.BroadcastChannel}={}){
      this.#navigator=navigator;
      try{
        if(BroadcastChannel){
          this.#channel=new BroadcastChannel(channelName);
          this.#channel.unref?.();
          this.#channel.onmessage=({data})=>{
            if(Number.isSafeInteger(data?.epoch))this.#epoch=Math.max(this.#epoch,data.epoch);
          };
        }
      }catch{/* Cross-window notices are optional. */}
    }

    capabilities(){
      const nav=this.#navigator;
      const hasWebLocks=typeof nav?.locks?.request==='function';
      const totalVramKnown=false;
      return {hasWebLocks,hasWebGPU:!!nav?.gpu,hasBatteryApi:typeof nav?.getBattery==='function',
        totalVramKnown,speculativeGpuAllowed:totalVramKnown&&hasWebLocks&&!nav?.connection?.saveData};
    }

    #announce(intent,priority){
      // Never publish labels, filenames or other user data.
      try{this.#channel?.postMessage({epoch:++this.#epoch,intent,priority});}catch{}
    }

    // The window-hosted export provider receives the renderer's signal.
    // Only that exact running export may lend its lease to the sampler.
    exportLeaseFor(signal){return this.#exports.get(signal);}

    cancelPreviews(lane){
      if(lane!==undefined){
        this.#previews.get(lane)?.abort();
        this.#previews.delete(lane);
        return;
      }
      for(const pending of this.#previews.values())pending.abort();
      this.#previews.clear();
    }

    async runPreview(label,task){
      this.cancelPreviews(label);
      const controller=new AbortController();
      this.#previews.set(label,controller);
      const forget=()=>{
        if(this.#previews.get(label)===controller)this.#previews.delete(label);
      };
      try{
        return await this.runExclusive({owner:'preview',label,priority:label==='analysis'?4:2,
          signal:controller.signal},lease=>{
          // Once admitted, the renderer owns staleness checks and GPU retirement.
          forget();
          return task(lease);
        });
      }catch(error){
        if(controller.signal.aborted&&error.name==='AbortError')return null;
        throw error;
      }finally{forget();}
    }

    async runExclusive({owner,label,priority=3,signal,resource='heavy-gpu',ifAvailable=false,
                        parentLease=null,[aiPriority]:rank=0},task){
      if(resource!=='heavy-gpu'||!Number.isInteger(priority)||priority<0||priority>5)
        throw new RangeError('Invalid GPU resource or priority');
      if(this.#closed||signal?.aborted)throw aborted();
      if(parentLease&&!this.#leases.has(parentLease))throw new TypeError('Inactive or foreign GPU lease');
      const inherited=parentLease?.signal||this.#shutdown.signal;
      const combined=signal?AbortSignal.any([inherited,signal]):inherited;
      if(combined.aborted)throw aborted();
      const entry={owner,label,priority,resource,signal:combined,ifAvailable,rank,task,state:'QUEUED'};
      if(parentLease){
        const child=this.#execute(entry);
        // A detached child still owns a share of its parent's retirement.
        const retired=child.then(()=>{},()=>{});
        parentLease.onDrain(()=>retired);
        return child;
      }
      if(ifAvailable&&(this.#running||this.#queue.length))return null;
      return new Promise((resolve,reject)=>{
        const cancel=()=>{
          const index=this.#queue.indexOf(entry);
          if(index<0)return;
          this.#queue.splice(index,1);
          reject(aborted());
        };
        Object.assign(entry,{resolve,reject,cancel});
        combined.addEventListener('abort',cancel,{once:true});
        // Speculative requests may not wait behind a later same-turn arrival.
        if(this.#queue[0]?.ifAvailable){
          const probe=this.#queue.shift();
          probe.signal.removeEventListener('abort',probe.cancel);
          probe.resolve(null);
        }
        this.#queue.push(entry);
        // Stable FIFO ties. Step 46's descending rank only breaks tier-3 ties.
        this.#queue.sort((a,b)=>a.priority-b.priority||b.rank-a.rank);
        this.#announce('queued',priority);
        if(!this.#running){
          this.#running=true;
          queueMicrotask(()=>this.#pump());
        }
      });
    }

    async #pump(){
      while(this.#queue.length){
        let entry=this.#queue[0];
        const {signal,ifAvailable}=entry;
        // A window may wait for another tab. Select the local winner only
        // when the lock is actually granted, so export can still overtake AI.
        const admit=lock=>{
          if(signal.aborted||!this.#queue.includes(entry))return null;
          entry=this.#queue.shift();
          entry.signal.removeEventListener('abort',entry.cancel);
          return lock?this.#execute(entry):null;
        };
        try{
          // Web Locks disallows signal together with ifAvailable.
          const options=ifAvailable?{mode:'exclusive',ifAvailable:true}:{mode:'exclusive',signal};
          const value=this.capabilities().hasWebLocks
            ?await this.#navigator.locks.request(lockName,options,admit)
            :await admit(true);
          entry.resolve(value);
        }catch(error){
          const index=this.#queue.indexOf(entry);
          if(index>=0)this.#queue.splice(index,1);
          entry.signal.removeEventListener('abort',entry.cancel);
          entry.reject(entry.signal.aborted?aborted():error);
        }
      }
      this.#running=false;
    }

    async #execute(entry){
      const {owner,label,priority,resource,signal}=entry;
      if(signal.aborted)throw aborted();
      entry.state='ADMITTED';
      const drains=[];
      const lease=Object.freeze({owner,label,priority,resource,signal,
        get state(){return entry.state;},
        onDrain(fn){
          if(entry.state!=='RUNNING'||typeof fn!=='function')throw new TypeError('Invalid GPU drain');
          drains.push(fn);
        }
      });
      this.#leases.add(lease);
      entry.state='RUNNING';
      this.#announce('running',priority);
      let result,failed=false,failure;
      const exporting=owner==='export'&&label==='render-file';
      if(exporting)this.#exports.set(signal,lease);
      try{result=await entry.task(lease);}
      catch(error){failed=true;failure=error;}
      if(exporting)this.#exports.delete(signal);
      this.#leases.delete(lease);
      entry.state='DRAINING';
      // A rejected fence must not release the lock ahead of the other fences.
      const settled=await Promise.allSettled(drains.map(fn=>Promise.resolve().then(fn)));
      entry.state='RELEASED';
      this.#announce('released',priority);
      if(failed)throw failure;
      const rejected=settled.find(item=>item.status==='rejected');
      if(rejected)throw rejected.reason;
      if(signal.aborted)throw aborted();
      return result;
    }

    dispose(){
      if(this.#closed)return;
      this.#closed=true;
      this.cancelPreviews();
      this.#shutdown.abort();
      this.#channel?.close();
      this.#channel=null;
    }
  }

  function createSerialSchedulerAdapter(coordinator,{owner='step46-ai'}={}){
    let pending=0,active=null;
    return {
      get busy(){return pending>0||active!==null;},
      get activeLabel(){return active?.label??null;},
      get pendingCount(){return pending;},
      async run(label,task,{signal,priority=0}={}){
        const job={label};
        pending++;
        try{
          return await coordinator.runExclusive({owner,label,signal,resource:'heavy-gpu',priority:3,
            [aiPriority]:Number.isFinite(priority)?priority:0},lease=>{
            job.started=true;
            pending--;
            active=job;
            return task({signal:lease.signal,gpuLease:lease});
          });
        }finally{
          if(active===job)active=null;
          if(!job.started)pending--;
        }
      }
    };
  }

  Object.assign(ExecutionCoordinator,{ExecutionCoordinator,createSerialSchedulerAdapter});
  root.ExecutionCoordinator=ExecutionCoordinator;
  if(typeof module==='object'&&module.exports)module.exports=ExecutionCoordinator;
})(globalThis);
