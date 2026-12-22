(function(root,factory){const api=factory(root);root.PhotoThumbnails=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(root){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  // Live edits can mutate nested fields without replacing the work object.
  // Only exact equality of the original hash input permits skipping the hash.
  const recipeKeys=new WeakMap();
  function recipeKey(work){
    if(!work)return '';
    let text;
    try{text=JSON.stringify(work);}catch{return 'unserializable';}
    if(typeof text!=='string')return 'unserializable';
    const cached=recipeKeys.get(work);
    if(cached && cached.text===text)return cached.key;
    let a=2166136261,b=5381;
    for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b,33)^c;}
    const key=[a>>>0,b>>>0,text.length].join('-');
    if(typeof work==='object')recipeKeys.set(work,{text,key});
    return key;
  }
  async function grade(input,{work,photoId,file,metadata}){
    const node=typeof module==='object'&&module.exports;
    const W=node?require('./scene-work.js'):root.SceneWork;
    const S=node?require('./scene-color.js'):root.SceneColor;
    const E=node?require('./color-engine.js'):root.AdvancedColorEngine;
    const P=node?require('./scene-presentation.js'):root.ScenePresentation;
    const {width,height}=input,sourceId=photoId||'thumbnail';
    // Embedded previews already include the camera development profile.
    const cards=structuredClone(W.previewChain(work,true).filter(s=>!s.rawProfile));
    await S.optics.resolve(cards,file,metadata);
    if(!W.isScene(work)){
      const frame=E.render({width,height,sourceId,data:Float32Array.from(input.data)},cards);
      return {...frame,data:Uint8ClampedArray.from(frame.data)};
    }
    const data=new Float32Array(input.data.length),matrix=S.matrix('srgb','dwg');
    for(let i=0;i<data.length;i+=4){
      data.set(S.transform([0,1,2].map(k=>S.decode(input.data[i+k]/255)),matrix),i);
      data[i+3]=input.data[i+3]/255;
    }
    const tag={id:'thumbnail-srgb',version:'1'};
    const colorContract=E.processing.colorContract(S.model,{sourceId,sourceGeneration:1,profile:tag,decoder:tag});
    return P.analysis(W.reference({data,width,height,colorContract},cards,{storage:'f32'}));
  }
  const version='thumbnail-jpeg-240-v2',abort=()=>new DOMException(t('thumb.pipeline.thumbnailCancelled.error', null, 'Thumbnail cancelled'),'AbortError');
  class Store {
    constructor({name=root.editorMode==='demo'?'jspe-thumbnails-demo-v1':'jspe-thumbnails-v1',maxBytes=64*1024*1024,maxEntries=4000}={}){this.name=name;this.maxBytes=maxBytes;this.maxEntries=maxEntries;this.memory=new Map();this.failure=null;}
    async open(){if(!root.indexedDB)return null;if(!this.opening)this.opening=new Promise((resolve,reject)=>{const request=root.indexedDB.open(this.name,1);request.onupgradeneeded=()=>{const store=request.result.createObjectStore('entries');store.createIndex('used','used');};request.onsuccess=()=>resolve(this.db=request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error(t('thumb.pipeline.thumbnailCacheIsBusy.error', null, 'Thumbnail cache is busy')));}).catch(error=>{this.failure=error;return null;});return this.opening;}
    async get(key){const db=await this.open();if(!db)return this.memory.get(key)?.blob||null;return new Promise(resolve=>{let tx;try{tx=db.transaction('entries','readwrite');}catch{return resolve(null);}const store=tx.objectStore('entries'),req=store.get(key);let blob=null;req.onsuccess=()=>{const record=req.result;if(record?.version===version&&record.blob instanceof Blob){blob=record.blob;try{store.put({...record,used:Date.now()},key);}catch{}}};tx.oncomplete=()=>resolve(blob);tx.onabort=tx.onerror=()=>resolve(null);});}
    async put(key,blob,signal){if(signal?.aborted)throw abort();if(!(blob instanceof Blob)||blob.size>512*1024)throw Error(t('thumb.pipeline.thumbnailExceedsCacheEntryBudget.error', null, 'Thumbnail exceeds cache entry budget'));const db=await this.open();if(signal?.aborted)throw abort();if(!db){this.memory.delete(key);this.memory.set(key,{blob});let bytes=[...this.memory.values()].reduce((n,r)=>n+r.blob.size,0);while(this.memory.size>this.maxEntries||bytes>this.maxBytes){const oldest=this.memory.keys().next().value;bytes-=this.memory.get(oldest).blob.size;this.memory.delete(oldest);}return;}
      return new Promise((resolve,reject)=>{let tx;try{tx=db.transaction('entries','readwrite');}catch(error){return reject(signal?.aborted?abort():error);}const store=tx.objectStore('entries'),stop=()=>{try{tx.abort();}catch{}};signal?.addEventListener('abort',stop,{once:true});let prior,budget;const save=()=>{if(prior===undefined||budget===undefined)return;const next={bytes:budget.bytes-(prior?.blob?.size||0)+blob.size,count:budget.count+(prior?0:1)};store.put({version,blob,used:Date.now()},key);const finish=()=>store.put(next,'__budget');if(next.bytes>this.maxBytes||next.count>this.maxEntries){const cursor=store.index('used').openCursor();cursor.onsuccess=()=>{const item=cursor.result;if(item&&(next.bytes>this.maxBytes||next.count>this.maxEntries)){if(item.primaryKey!==key){next.bytes-=item.value.blob.size;next.count--;item.delete();}item.continue();}else finish();};}else finish();};const a=store.get(key),b=store.get('__budget');a.onsuccess=()=>{prior=a.result||null;save();};b.onsuccess=()=>{budget=b.result||{bytes:0,count:0};save();};tx.oncomplete=()=>{signal?.removeEventListener('abort',stop);resolve();};tx.onabort=tx.onerror=()=>{signal?.removeEventListener('abort',stop);reject(signal?.aborted?abort():tx.error||Error(t('thumb.pipeline.thumbnailCacheWriteFailed.error', null, 'Thumbnail cache write failed')));};});
    }
    async stats(){
      const db=await this.open();
      if(!db)return {entries:this.memory.size,totalBytes:[...this.memory.values()].reduce((n,r)=>n+r.blob.size,0)};
      return new Promise((resolve,reject)=>{
        const request=db.transaction('entries').objectStore('entries').get('__budget');
        request.onsuccess=()=>resolve({entries:request.result?.count||0,totalBytes:request.result?.bytes||0});
        request.onerror=()=>reject(request.error);
      });
    }
    async clear(){
      this.memory.clear();
      const db=await this.open();if(!db)return;
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('entries','readwrite');
        tx.objectStore('entries').clear();
        tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error);
      });
    }
    close(){this.db?.close();}
  }
  function generate(spec,signal){return new Promise((resolve,reject)=>{if(signal.aborted)return reject(abort());const worker=new root.Worker('/thumbnail-worker.js'),finish=(error,value)=>{clearTimeout(timer);signal.removeEventListener('abort',cancel);worker.terminate();error?reject(error):resolve(value);},cancel=()=>finish(abort()),timer=setTimeout(()=>finish(Error(t('thumb.pipeline.thumbnailDecodeTimeout.error', null, 'Thumbnail decode timeout'))),20000);signal.addEventListener('abort',cancel,{once:true});worker.onmessage=({data})=>data.error?finish(Object.assign(Error(data.error.message),{code:data.error.code})):finish(null,data);worker.onerror=event=>{event.preventDefault();finish(Error(event.message||t('thumb.pipeline.thumbnailWorkerFailed.error', null, 'Thumbnail worker failed')));};try{worker.postMessage(spec);}catch(error){finish(error);}});}
  class Queue {
    constructor({store=new Store(),describe,identity,ready=Promise.resolve(),generate:producer=generate,onChange=()=>{},busy=()=>false,delay=100}={}){Object.assign(this,{store,describe,identity,ready,producer,onChange,busy,delay});this.entries=new Map();this.pending=new Set();this.epoch=0;this.metrics={generated:0,cacheHits:0,started:0,active:0,maxActive:0,cancelled:0,lateDropped:0};}
    register(id,photo){let entry=this.entries.get(id);if(!entry){entry={id,photo,state:'idle',token:0,priority:0};this.entries.set(id,entry);}else entry.photo=photo;return entry;}
    request(id,{priority=0,retry=false}={}){const entry=this.entries.get(id);if(!entry||this.closed||this.scope&&!this.scope.has(id))return;entry.priority=Math.max(entry.priority,priority);if(retry){this.cancel(id);entry.state='idle';entry.skipCache=true;}if(entry.state==='ready'||entry.state==='working'||this.pending.has(id))return;entry.state='queued';this.pending.add(id);this.emit(entry);this.schedule();}
    emit(entry){this.onChange(entry);}
    schedule(){if(this.closed||this.timer||this.active||!this.pending.size)return;this.timer=setTimeout(()=>{this.timer=null;this.pump();},this.delay);}
    async pump(){if(this.closed||this.active||!this.pending.size)return;if(this.busy()){this.schedule();return;}await this.ready;if(this.closed||this.active||!this.pending.size)return;const entry=[...this.pending].map(id=>this.entries.get(id)).sort((a,b)=>b.priority-a.priority)[0];this.pending.delete(entry.id);const controller=new AbortController(),token=entry.token,epoch=this.epoch,key=this.identity(entry.photo);Object.assign(entry,{state:'working',key});this.active={entry,controller};this.metrics.active=1;this.metrics.maxActive=Math.max(this.metrics.maxActive,1);this.metrics.started++;this.emit(entry);
      const current=()=>!this.closed&&!controller.signal.aborted&&epoch===this.epoch&&entry.token===token&&this.entries.get(entry.id)===entry&&this.identity(entry.photo)===key&&(!this.scope||this.scope.has(entry.id));
      try{let blob=entry.skipCache?null:await this.store.get(key),origin='persistent-cache';entry.skipCache=false;if(!current())throw abort();if(blob)this.metrics.cacheHits++;else{const spec=await this.describe(entry.photo);if(!current())throw abort();if(!spec)throw Object.assign(Error(t('thumb.pipeline.originalIsNotConnected.error', null, 'Original is not connected')),{code:'THUMBNAIL_OFFLINE'});const result=await this.producer(spec,controller.signal);if(!current())throw abort();blob=result.blob;origin=result.origin;this.metrics.generated++;try{await this.store.put(key,blob,controller.signal);}catch(error){if(error.name==='AbortError')throw error;entry.cacheError=error.message;}}
        if(!current())throw abort();Object.assign(entry,{state:'ready',blob,origin,error:null});this.emit(entry);
      }catch(error){if(!current()||error.name==='AbortError'){this.metrics.lateDropped++;if(entry.token===token&&entry.state==='working')entry.state='idle';}else{entry.state=error.code==='THUMBNAIL_OFFLINE'?'offline':'failed';entry.error=error.message;this.emit(entry);}}
      finally{const retry=entry.retryOnSettle;entry.retryOnSettle=false;this.active=null;this.metrics.active=0;if(retry&&['failed','offline'].includes(entry.state))this.request(entry.id);this.schedule();}
    }
    cancel(id){const entry=this.entries.get(id);if(!entry)return;entry.token++;this.pending.delete(id);if(this.active?.entry===entry){this.metrics.cancelled++;this.active.controller.abort();}if(entry.state!=='ready')entry.state='idle';}
    refresh(retryMissing=false){for(const entry of this.entries.values()){const key=this.identity(entry.photo);if(entry.key&&key!==entry.key){this.cancel(entry.id);entry.state='idle';entry.blob=null;this.emit(entry);}if(retryMissing&&entry.state==='working')entry.retryOnSettle=true;if(entry.state==='idle'||retryMissing&&['failed','offline'].includes(entry.state))this.request(entry.id);}}
    setScope(ids){this.scope=new Set(ids);for(const id of this.entries.keys())if(!this.scope.has(id))this.cancel(id);else this.request(id);}
    setCatalog(id){if(this.catalog===id)return;this.catalog=id;this.epoch++;for(const entry of this.entries.values()){this.cancel(entry.id);Object.assign(entry,{state:'idle',blob:null,key:null});this.emit(entry);this.request(entry.id);}}
    dispose(){this.closed=true;clearTimeout(this.timer);for(const id of this.entries.keys())this.cancel(id);this.store.close?.();}
  }
  class Strip {
    constructor(options){this.rows=new Map();this.options=options;this.queue=new Queue({...options,onChange:entry=>this.render(entry)});this.observer=typeof root.IntersectionObserver==='function'?new root.IntersectionObserver(changes=>{for(const change of changes){const id=change.target.dataset.photoKey,row=this.rows.get(id);if(row){row.visible=change.isIntersecting;this.queue.entries.get(id).priority=id===this.selected?100:row.visible?10:0;this.queue.request(id);}}},{root:options.root,rootMargin:'240px'}):null;}
    attach(photo,node,img){const status=node.ownerDocument.createElement('span');status.className='thumbnail-status';status.setAttribute('aria-live','polite');node.append(status);const row={photo,node,img,status,url:null};this.rows.set(photo.id,row);this.queue.register(photo.id,photo);img.addEventListener('load',()=>{if(this.rows.get(photo.id)===row&&img.getAttribute('src')===row.url){img.hidden=false;status.hidden=true;}});img.addEventListener('error',()=>{if(this.rows.get(photo.id)!==row)return;img.hidden=true;status.hidden=false;status.textContent=t('thumb.pipeline.failed.label', null, '미리보기 실패 · ↻');status.setAttribute('role','button');status.tabIndex=0;node.dataset.thumbnailState='failed';this.queue.entries.get(photo.id).state='failed';});const retry=event=>{if(!status.hidden&&status.getAttribute('role')==='button'){event.preventDefault();event.stopPropagation();this.queue.request(photo.id,{priority:100,retry:true});}};status.addEventListener('click',retry);status.addEventListener('keydown',event=>{if(['Enter',' '].includes(event.key))retry(event);});img.hidden=true;this.render(this.queue.entries.get(photo.id));this.observer?.observe(node);this.queue.request(photo.id);}
    render(entry){const row=this.rows.get(entry.id);if(!row||!row.node.isConnected)return;if(row.url&&entry.blob!==row.blob){row.img.removeAttribute('src');root.URL.revokeObjectURL(row.url);row.url=null;row.blob=null;}row.node.dataset.thumbnailState=entry.state;if(entry.state==='ready'&&entry.blob){if(!row.url||row.blob!==entry.blob){row.blob=entry.blob;row.url=root.URL.createObjectURL(entry.blob);row.img.src=row.url;}row.status.hidden=true;row.img.hidden=false;row.node.dataset.thumbnailOrigin=entry.origin||'';}else{row.img.hidden=true;row.status.hidden=false;row.status.textContent=entry.state==='offline'?t('thumb.pipeline.offline.status', null, '원본 미연결 · ↻'):entry.state==='failed'?t('thumb.pipeline.failed.status', null, '미리보기 실패 · ↻'):t('thumb.pipeline.preparing.status', null, '미리보기 준비');const retry=['failed','offline'].includes(entry.state);row.status.setAttribute('role',retry?'button':'status');row.status.tabIndex=retry?0:-1;row.status.title=retry?(entry.error||t('thumb.pipeline.retry.title', null, '다시 시도')):t('thumb.pipeline.pending.title', null, '선택하지 않은 사진도 차례로 준비합니다.');}}
    prioritize(id){this.selected=id;for(const [key,row]of this.rows)this.queue.entries.get(key).priority=key===id?100:row.visible?10:0;this.queue.request(id,{priority:100});}
    refresh(retryMissing=false){this.queue.setCatalog(this.options.catalog());this.queue.refresh(retryMissing);}
    refreshLabels(){for(const entry of this.queue.entries.values())if(entry.state!=='ready')this.render(entry);}
    setScope(ids){this.queue.setScope(ids);}
    dispose(){this.observer?.disconnect();this.queue.dispose();for(const row of this.rows.values()){row.img.removeAttribute('src');if(row.url)root.URL.revokeObjectURL(row.url);}this.rows.clear();}
  }
  return {grade,recipeKey,version,Store,Queue,Strip,generate};
});
