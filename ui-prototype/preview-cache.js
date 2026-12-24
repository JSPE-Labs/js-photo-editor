(function(root, factory) {
  const api = root.PhotoPreviewCache || factory({onClear:()=>root.demoAssets?.clear()});
  root.PhotoPreviewCache = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PreviewCache = api;
})(typeof globalThis === 'object' ? globalThis : this, function PersistentCache({
  name = globalThis.editorMode === 'demo' ? 'jspe-photo-preview-cache-demo' : 'jspe-photo-preview-cache',
  onClear
} = {}) {
  function equal(a, b) {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || a.constructor !== b.constructor) return false;
    if (ArrayBuffer.isView(a)) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
      return true;
    }
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
  }
  class Cache {
    constructor(engine, budget = 96 * 1024 * 1024) {
      this.engine = engine; this.budget = budget; this.clear();
    }
    clear() { this.source = null; this.settings = []; this.frames = new Map(); this.bytes = 0; }
    trim() {
      // Prefer later checkpoints: slider edits normally change the final operation.
      while (this.bytes > this.budget && this.frames.size) {
        const key = this.frames.keys().next().value;
        this.bytes -= this.frames.get(key).data.byteLength; this.frames.delete(key);
      }
    }
    async render(base, settings, {cancelled = () => false, yieldStage = () => Promise.resolve()} = {}) {
      const sourceKey=this.engine.processing.sourceKey(base);for(const setting of settings)this.engine.processing.assertExecutable(setting);
      if (this.source !== base || this.sourceKey!==sourceKey) { this.clear(); this.source = base;this.sourceKey=sourceKey; }
      let common = 0;
      while (common < settings.length && common < this.settings.length && equal(settings[common], this.settings[common])) common++;
      for (const [key, frame] of this.frames) if (key > common) { this.bytes -= frame.data.byteLength; this.frames.delete(key); }
      this.settings = structuredClone(settings);
      const prefix = Math.max(0, settings.length - 1);
      let completed = 0, current = base, input = base;
      for (const [key, frame] of this.frames) if (key <= prefix && key > completed) { completed = key; current = frame; }
      const reused = completed;
      let computed = 0;
      for (let i = completed; i < settings.length; i++) {
        if (cancelled()) return null;
        if (i === prefix) input = current;
        const cached = this.frames.get(i + 1);
        current = cached || this.engine.render(current, [settings[i]]);
        if (!cached) {
          computed++;
          this.frames.set(i + 1, current); this.bytes += current.data.byteLength; this.trim();
        }
        await yieldStage();
      }
      if (cancelled()) return null;
      return {input, frame: current, stats: {reused, computed, cacheBytes: this.bytes, cacheBudget: this.budget}};
    }
  }
  // F057 is independent of the short-lived render checkpoints above. Persistent
  // keys must identify the content and processing revision, not a live frame ID.
  const emptyUsage=()=>({totalBytes:0,maxBytes:10e9,buckets:{thumbnail:0,preview:0,rawDecode:0},entries:0,serial:0});
  const validBucket=bucket=>{
    if(!['thumbnail','preview','rawDecode'].includes(bucket))throw new RangeError('Unknown cache bucket');
  };
  function cost(payload){
    if(ArrayBuffer.isView(payload)||payload instanceof ArrayBuffer)return payload.byteLength;
    if(typeof Blob==='function'&&payload instanceof Blob)return payload.size;
    if(ArrayBuffer.isView(payload?.data))return payload.data.byteLength;
    return new TextEncoder().encode(typeof payload==='string'?payload:JSON.stringify(payload)).byteLength;
  }
  const memory=new Map(),usage=emptyUsage();
  const memoryStore={
    type:'memory',usage,
    info:key=>memory.get(key)?.info,
    read:key=>structuredClone(memory.get(key).payload),
    write(key,info,payload){
      const value=payload===undefined?memory.get(key).payload:structuredClone(payload);
      memory.delete(key);memory.set(key,{info,payload:value});
    },
    remove:key=>memory.delete(key),
    clear:()=>memory.clear(),
    sweep(bucket,visit){
      for(const {info} of memory.values())if((!bucket||info.bucket===bucket)&&!visit(info))break;
    }
  };
  function openDatabase(){
    return new Promise((resolve,reject)=>{
      const request=globalThis.indexedDB.open(name,1);
      let blocked=false;
      request.onupgradeneeded=()=>{
        const db=request.result;
        db.createObjectStore('usage');
        db.createObjectStore('payloads');
        const index=db.createObjectStore('entries',{keyPath:'key'});
        index.createIndex('age','serial');
        index.createIndex('bucket','bucket');
      };
      request.onsuccess=()=>{
        const db=request.result;
        if(blocked){db.close();return;}
        db.onversionchange=()=>{db.close();database=null;};
        resolve(db);
      };
      request.onblocked=()=>{blocked=true;resolve(null);};
      request.onerror=()=>reject(request.error);
    }).catch(()=>null);
  }
  const result=request=>new Promise((resolve,reject)=>{
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
  // Eviction, recency and counters commit together across windows and workers.
  // Reading usage or touching a key never scans/clones the other payloads.
  async function transaction(db,operation,readOnly){
    const tx=db.transaction(['usage','entries','payloads'],readOnly?'readonly':'readwrite');
    const done=new Promise((resolve,reject)=>{
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(tx.error||new Error('Cache transaction aborted'));
    });
    const state=tx.objectStore('usage'),entries=tx.objectStore('entries'),payloads=tx.objectStore('payloads');
    try{
      const usage=await result(state.get('current'))||emptyUsage();
      const value=await operation({
        type:'indexeddb',usage,
        info:key=>result(entries.get(key)),read:key=>result(payloads.get(key)),
        write(key,info,payload){
          if(payload!==undefined)payloads.put(payload,key);
          entries.put(info);
        },
        remove(key){entries.delete(key);payloads.delete(key);},
        clear(){entries.clear();payloads.clear();},
        first:prefix=>result(entries.get(IDBKeyRange.bound(prefix,prefix+'\uffff'))),
        sweep(bucket,visit){
          return new Promise((resolve,reject)=>{
            const request=bucket?entries.index('bucket').openCursor(bucket):entries.index('age').openCursor();
            request.onerror=()=>reject(request.error);
            request.onsuccess=()=>{
              const cursor=request.result;
              if(cursor&&visit(cursor.value))cursor.continue();
              else resolve();
            };
          });
        }
      });
      if(!readOnly)state.put(usage,'current');
      await done;
      return value;
    }catch(error){
      try{tx.abort();}catch{}
      await done.catch(()=>{});
      throw error;
    }
  }
  let database,queue=Promise.resolve();
  function run(operation,readOnly=false){
    const task=queue.then(async()=>{
      const db=await (database??=openDatabase());
      if(!db)return operation(memoryStore);
      try{return await transaction(db,operation,readOnly);}
      catch(error){
        if(!['SecurityError','InvalidStateError','UnknownError'].includes(error.name))throw error;
        db.close();database=Promise.resolve(null);
        return operation(memoryStore);
      }
    });
    queue=task.catch(()=>{});
    return task;
  }
  function charge(usage,entry,sign){
    usage.totalBytes+=sign*entry.bytes;
    usage.buckets[entry.bucket]+=sign*entry.bytes;
    usage.entries+=sign;
  }
  // One channel per database per realm. Local peers are notified synchronously
  // on commit, including in hosts without BroadcastChannel.
  const instancesByDbName=PersistentCache.instancesByDbName??=new Map();
  let group=instancesByDbName.get(name);
  if(!group){
    group={listeners:new Set()};
    instancesByDbName.set(name,group);
    if(typeof BroadcastChannel==='function')try{
      const channel=group.channel=new BroadcastChannel('jspe-preview-cache-v1');
      channel.unref?.();
      channel.onmessage=({data})=>{
        if(data?.type==='invalidate'&&data.name===name)
          for(const receive of group.listeners)receive(data);
      };
    }catch{}
  }
  let revision=0,evictGen=0;
  function invalidate({bucket,prefix,reset}){
    evictGen++;
    if(bucket&&bucket!=='preview')return;
    if(reset)revision++;
    if(prefix)fits.delete(prefix);
    else fits.clear();
  }
  group.listeners.add(invalidate);
  function publish(change,includeSelf=true){
    const message={type:'invalidate',name,...change};
    for(const receive of group.listeners)if(includeSelf||receive!==invalidate)receive(message);
    try{group.channel?.postMessage(message);}catch{/* The owner may have closed during commit. */}
  }
  function dispose(){
    if(!group.listeners.delete(invalidate))return;
    invalidate({reset:true});
    if(!group.listeners.size){
      group.channel?.close();
      instancesByDbName.delete(name);
    }
    database?.then(db=>db?.close?.());
  }
  async function evict(store,clear=false,bucket){
    evictGen++;
    const {usage}=store,before=usage.totalBytes;
    const needed=()=>clear?usage.entries>0:usage.totalBytes>usage.maxBytes;
    if(needed())await store.sweep(bucket,entry=>{
      forgetFit(entry.key);
      store.remove(entry.key);
      charge(usage,entry,-1);
      return needed();
    });
    return before-usage.totalBytes;
  }
  const stats=()=>run(({usage:{serial,fitEpoch,...stats},type})=>({...structuredClone(stats),storageType:type}),true);
  async function setMaxBytes(bytes){
    fits.clear();
    const {limit,removed}=await run(async store=>{
      if(!Number.isFinite(bytes))throw new RangeError('Invalid cache budget');
      // Decimal GB, matching v5 diskCacheMaxGB (0.4 to 100).
      store.usage.maxBytes=Math.max(400e6,Math.min(100e9,Math.floor(bytes)));
      return {limit:store.usage.maxBytes,removed:await evict(store)};
    });
    if(removed)publish({bucket:'preview'});
    return limit;
  }
  const clearEntries=bucket=>run(store=>{
    if(!bucket||bucket==='preview')store.usage.fitEpoch=(store.usage.fitEpoch||0)+1;
    if(bucket===undefined){
      const {totalBytes,maxBytes}=store.usage;
      store.clear();
      Object.assign(store.usage,emptyUsage(),{maxBytes});
      return totalBytes;
    }
    validBucket(bucket);
    return evict(store,true,bucket);
  });
  async function clear(bucket) {
    evictGen++;
    if(!bucket||bucket==='preview'){
      revision++;fits.clear();
      if(!bucket)try{globalThis.localStorage?.removeItem('jspe-source-meta-v1');}catch{}
    }
    const bytes=await clearEntries(bucket);
    publish({bucket,reset:true},false);
    if(bucket===undefined)await onClear?.();
    return bytes;
  }
  async function put(key,payload,{bucket='preview',bytes,lease,token}={}){
    let changed=false;
    const saved=await run(async store=>{
      if(lease&&(store.type!=='indexeddb'||lease.revision!==revision||lease.epoch!==(store.usage.fitEpoch||0)))return false;
      validBucket(bucket);
      if(typeof key!=='string'||!key||payload===undefined)throw new TypeError('Cache key and payload required');
      bytes??=cost(payload);
      if(!Number.isSafeInteger(bytes)||bytes<0)throw new RangeError('Invalid cache size');
      const {usage}=store;
      if(bytes>usage.maxBytes||store.type==='memory'&&bucket==='rawDecode'&&bytes>16*1024*1024)return false;
      const previous=await store.info(key);
      if(token?.valid===false||lease&&lease.revision!==revision)return false;
      const info={key,bucket,bytes,serial:++usage.serial,writeSerial:usage.serial};
      if(previous)evictGen++;
      forgetFit(key);
      store.write(key,info,payload);
      if(previous)charge(usage,previous,-1);
      charge(usage,info,1);
      changed=!!(await evict(store))||!!previous&&key.startsWith('scene-fit-v1|');
      return true;
    });
    if(saved&&changed)publish({bucket:'preview'},false);
    return saved;
  }
  const get=key=>run(async store=>{
    if(typeof key!=='string'||!key)return undefined;
    const entry=await store.info(key);
    if(!entry)return undefined;
    store.write(key,{...entry,serial:++store.usage.serial});
    return store.read(key);
  });
  const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),x=>x.toString(16).padStart(2,'0')).join('');
  // Content and recipe select a range. Verify the producer-derived grid,
  // camera contract and geometry against the suffix before using the pixels.
  const fitKey=(prefix,header)=>prefix+JSON.stringify(header);
  // Fit pixels are shared read-only. Headers are rebound to each new generation.
  const fits=new Map(),hashes=new WeakMap(),maxEntries=2,maxFitBytes=58*1024*1024;
  async function invalidatePrefix(prefix){
    if(typeof prefix!=='string'||!prefix.startsWith('scene-fit-v1|')||!prefix.endsWith('|'))throw new TypeError('Invalid Fit prefix');
    invalidate({prefix});
    await run(async store=>{
      if(store.type!=='indexeddb')return;
      for(let entry; (entry=await store.first(prefix)); ){
        store.remove(entry.key);
        charge(store.usage,entry,-1);
      }
    });
    publish({bucket:'preview',prefix});
  }
  function forgetFit(key){
    for(const prefix of fits.keys())if(key.startsWith(prefix))fits.delete(prefix);
  }
  function validFit(header,data){
    const {width,height}=header?.grid??{};
    return data instanceof Float32Array&&[width,height].every(n=>Number.isInteger(n)&&n>0&&n<=2400)&&
      data.length===width*height*4;
  }
  function rememberFit(lease,key,header,data,hash){
    if(lease.revision!==revision||!validFit(header,data))return;
    hashes.set(data,hash);
    const bytes=data.buffer.byteLength;
    // Keep a large 2400px Fit alone, without increasing the two-entry budget.
    if(bytes>2400*2400*16||bytes>maxFitBytes&&bytes!==data.byteLength)return;
    fits.delete(lease.prefix);
    let total=bytes;
    for(const entry of fits.values())total+=entry.bytes;
    while(fits.size&&(fits.size>=maxEntries||total>maxFitBytes)){
      const oldest=fits.values().next().value;
      total-=oldest.bytes;fits.delete(oldest.prefix);
    }
    fits.set(lease.prefix,{...lease,key,header:structuredClone(header),data,hash,bytes});
  }
  async function lookupFit(identity,start=revision){
    const prefix='scene-fit-v1|'+JSON.stringify(identity)+'|';
    try{
      if(start!==revision)return {};
      const entry=fits.get(prefix);
      if(entry){
        fits.delete(prefix);
        if(entry.revision===revision&&validFit(entry.header,entry.data)){
          fits.set(prefix,entry);
          return {lease:{prefix,epoch:entry.epoch,revision:start},header:structuredClone(entry.header),data:entry.data,hash:entry.hash};
        }
      }
      const record=await run(async store=>{
        if(store.type!=='indexeddb'||start!==revision)return;
        const lease={prefix,epoch:store.usage.fitEpoch||0,revision:start};
        const info=await store.first(prefix);
        if(!info)return {lease};
        store.write(info.key,{...info,serial:++store.usage.serial});
        return {lease,key:info.key,writeSerial:info.writeSerial,value:await store.read(info.key)};
      });
      if(!record||start!==revision)return {};
      const {lease,key,value,writeSerial}=record;
      if(value){
        const {header,data,hash}=value;
        const beforeHash=evictGen;
        if(header&&key===fitKey(prefix,header)&&validFit(header,data)&&
          hash===await digest(data)&&start===revision){
          // Check the actual write, even if another window's notification
          // hasn't arrived. A recency touch only changes serial.
          const checking=evictGen;
          const current=await run(async store=>{
            if(store.type!=='indexeddb'||(store.usage.fitEpoch||0)!==lease.epoch)return false;
            const info=await store.info(key);
            return !!info&&info.writeSerial===writeSerial;
          },true);
          if(!current||checking!==evictGen||start!==revision)return {};
          if(beforeHash===evictGen)rememberFit(lease,key,header,data,hash);
          return {lease,header,data,hash};
        }
      }
      return {lease};
    }catch{return {};}
  }
  async function saveFit(lease,header,data,token){
    if(!lease||lease.revision!==revision||token?.valid===false)return false;
    try{
      const key=fitKey(lease.prefix,header),hash=await digest(data);
      if(token?.valid===false)return false;
      const saved=await put(key,{header,data,hash},{lease,token,bytes:data.byteLength+2*key.length});
      if(token?.valid===false)return false;
      if(saved)rememberFit(lease,key,header,data,hash);
      return saved;
    }catch{return false;}
  }
  return {Cache,PersistentCache,name,equal,stats,setMaxBytes,clear,dispose,invalidatePrefix,put,get,lookupFit,saveFit,
    hashOf:data=>hashes.get(data),get revision(){return revision;},
    accountFits(add){for(const entry of fits.values())add(entry.data);}};

});
