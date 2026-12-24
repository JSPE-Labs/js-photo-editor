(function(root) {
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  class Client {
    constructor() {
      this.worker=null;this.sequence=0;this.epoch=0;this.active=null;this.pending=null;this.source=null;this.ready=null;this.reads=new Map();this.state='closed';this.disposed=false;
      this.createWorker();
    }
    createWorker() {
      const worker=new Worker('/viewport-worker.js');this.worker=worker;
      worker.onmessage=({data})=>{if(this.worker===worker)this.receive(data);};
      worker.onerror=event=>{event.preventDefault();if(this.worker===worker)this.fail(Object.assign(Error(event.message||t('viewport.client.worker.error', null, '확대 미리보기 Worker 오류')),{code:'SOURCE_WORKER_FAILED'}));};
      worker.onmessageerror=()=>{if(this.worker===worker)this.fail(Object.assign(Error(t('viewport.client.message.error', null, '확대 미리보기 데이터 오류')),{code:'SOURCE_WORKER_FAILED'}));};
    }
    matchesSource(source) {
      return !!source&&['opening','ready'].includes(this.state)&&this.source?.id===source.id&&this.source?.generation===source.generation&&this.sourceColorKey===root.AdvancedColorEngine.processing.sourceKey(source);
    }
    setSource(source) {
      try{root.AdvancedColorEngine.processing.assertFrame(source);}catch(error){return Promise.reject(error);}
      if(this.disposed)return Promise.reject(Object.assign(Error(t('viewport.client.viewportClientIsDisposed.error', null, 'Viewport client is disposed')),{code:'DISPOSED'}));
      if(this.matchesSource(source))return this.ready.promise;
      this.invalidate();this.source=source;this.sourceColorKey=root.AdvancedColorEngine.processing.sourceKey(source);this.epoch++;
      if(!this.worker)this.createWorker();
      this.state='opening';
      let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});
      this.ready={promise,resolve,reject};
      this.ready.timer=setTimeout(()=>this.fail(Object.assign(Error(t('viewport.client.openTimeout.error', null, '원본을 여는 시간이 초과됐습니다.')),{code:'SOURCE_OPEN_TIMEOUT'})),120000);
      const {id,kind,url,width,height,generation,processingModel}=source;const colorContract=source.colorContract || root.AdvancedColorEngine.processing.colorContract(root.AdvancedColorEngine.processing.legacyModel,{sourceId:id,sourceGeneration:generation ?? 0,decoder:{id:kind==='jpeg'?'browser-canvas':'raw-region-provider',version:null}});this.worker.postMessage({type:'source',epoch:this.epoch,source:{id,kind,url,width,height,generation,colorContract,...(processingModel?{processingModel}:{})}});
      return promise;
    }
    invalidate() {
      this.prefetchStats=null;
      if(this.active){clearTimeout(this.active.timer);this.worker?.postMessage({type:'cancel',requestId:this.active.id});this.active.resolve(null);}
      this.pending?.resolve(null);this.active=null;this.pending=null;
      if(this.ready)clearTimeout(this.ready.timer);this.ready?.resolve(null);this.ready=null;
      for(const controller of this.reads.values())controller.abort();this.reads.clear();
    }
    async render(settings,request,preferences) {
      for(const setting of settings)root.AdvancedColorEngine.processing.assertExecutable(setting);
      this.prefetchStats=null;
      const ready=this.ready;
      if(this.state==='opening')await ready.promise;
      if(ready!==this.ready||this.state==='closed')return null;
      if(this.state!=='ready')throw Object.assign(Error(t('viewport.client.viewportSourceIsNotReady.error', null, 'Viewport source is not ready')),{code:'SOURCE_NOT_READY'});
      return new Promise((resolve,reject)=>{
        this.pending?.resolve(null);this.pending={id:++this.sequence,sourceId:this.source.id,settings:structuredClone(settings),request,preferences,resolve,reject};
        if(this.active)this.worker.postMessage({type:'cancel',requestId:this.active.id});
        this.pump();
      });
    }
    pump() {
      if(this.active||!this.pending||this.state!=='ready')return;
      this.active=this.pending;this.pending=null;
      this.active.timer=setTimeout(()=>this.fail(Error(t('viewport.client.previewTimeout.error', null, '확대 미리보기 시간이 초과됐습니다.'))),120000);
      const job=this.active;
      const message={type:'render',requestId:job.id,sourceId:job.sourceId,sourceGeneration:this.source.generation,epoch:this.epoch,settings:job.settings,request:job.request,preferences:job.preferences};
      root.JspeAIWorkspaceUI?.attachMattes(message);
      this.worker.postMessage(message);
    }
    async receive(data) {
      const matches=data.epoch===this.epoch&&data.sourceId===this.source?.id&&data.sourceGeneration===this.source?.generation;
      if(data.type==='source-ready'){if(matches&&this.state==='opening'){clearTimeout(this.ready.timer);this.state='ready';this.ready.resolve(data);}return;}
      if(data.type==='source-error'){if(matches)this.fail(Object.assign(Error(data.error),{code:data.code||'SOURCE_OPEN_FAILED'}));return;}
      if(data.type==='prefetch-result'){if(matches&&this.state==='ready'&&data.requestId===this.sequence)this.prefetchStats=data.stats;return;}
      if(data.type==='source-region-cancel'){this.reads.get(data.readId)?.abort();this.reads.delete(data.readId);return;}
      if(data.type==='source-region') {
        const source=this.source,worker=this.worker;
        const controller=new AbortController();this.reads.set(data.readId,controller);
        try {
          if(!matches)throw Error(t('viewport.client.sourceSuperseded.error', null, 'Source superseded'));
          const frame=await source.readRegion(data.region,data.width,data.height,{signal:controller.signal,requestId:`viewport-${data.epoch}-${data.requestId}-${data.readId}`});
          if(controller.signal.aborted||worker!==this.worker)throw Error(t('viewport.client.sourceRequestAborted.error', null, 'Source request aborted'));
          worker.postMessage({type:'source-region-result',readId:data.readId,epoch:data.epoch,sourceGeneration:data.sourceGeneration,frame},[frame.data.buffer]);
        }catch(error){if(worker===this.worker)worker.postMessage({type:'source-region-result',readId:data.readId,epoch:data.epoch,sourceGeneration:data.sourceGeneration,error:String(error.message||error)});}
        finally{if(this.reads.get(data.readId)===controller)this.reads.delete(data.readId);}
        return;
      }
      if(data.type!=='result'||data.requestId!==this.active?.id||!matches)return;
      const job=this.active;this.active=null;clearTimeout(job.timer);
      if(this.pending)job.resolve(null);else if(data.error)job.reject(Object.assign(Error(data.error),{code:data.code}));else job.resolve(data.frame);
      this.pump();
    }
    fail(error){
      this.active?.reject(error);this.pending?.reject(error);this.ready?.reject(error);
      const worker=this.worker;this.worker=null;this.invalidate();this.source=null;this.epoch++;this.state='failed';worker?.terminate();
    }
    release(){if(this.state==='closed')return;this.invalidate();this.epoch++;this.worker?.postMessage({type:'dispose'});this.source=null;this.state='closed';}
    dispose(){if(this.disposed)return;this.release();this.worker?.terminate();this.worker=null;this.disposed=true;}
  }
  root.ViewportPreviewClient=Client;
})(globalThis);
