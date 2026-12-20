(function(root,factory){const api=factory();root.PresetStore=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const failure=(code,message)=>Object.assign(Error(message),{code});
  const schema=globalThis.StorageSchema||(typeof module==='object'&&module.exports?require('./storage-schema.js'):null);
  const library=globalThis.PresetLibrary||(typeof module==='object'&&module.exports?require('./preset-library.js'):null);
  function inspect(wrapper){
    if(wrapper===undefined)return null;
    schema?.assertVersion('presets',wrapper);
    if(wrapper?.version!==1||typeof wrapper.serialized!=='string')throw failure('PRESET_STORE_VERSION',t('presetLib.store.versionError', null, '지원하지 않는 프리셋 저장 형식입니다. 기존 데이터는 보존됩니다.'));
    if(schema)return schema.migrate('presets',JSON.parse(wrapper.serialized));
  }
  class PresetStore {
    constructor({indexedDB=globalThis.indexedDB,name='jspe-presets-v1'}={}){this.indexedDB=indexedDB;this.name=name;this.pending=0;this.queue=Promise.resolve();this.readable=false;this.disposed=false;this.lastError=null;}
    open(){
      if(this.disposed)return Promise.reject(failure('PRESET_STORE_CLOSED',t('presetLib.store.closed', null, '프리셋 저장소가 닫혔습니다.')));
      if(this.db)return Promise.resolve(this.db);if(this.opening)return this.opening;
      this.opening=new Promise((resolve,reject)=>{
        if(!this.indexedDB)return reject(failure('PRESET_STORE_UNAVAILABLE',t('presetLib.store.unavailable', null, '프리셋 저장소를 사용할 수 없습니다.')));
        const request=this.indexedDB.open(this.name,1);let failed=false;const rejectOpen=error=>{failed=true;reject(error);};
        request.onupgradeneeded=()=>request.result.createObjectStore('documents');
        request.onerror=()=>rejectOpen(request.error||failure('PRESET_STORE_UNAVAILABLE',t('presetLib.store.openError', null, '프리셋 저장소를 열지 못했습니다.')));
        request.onblocked=()=>rejectOpen(failure('PRESET_STORE_BLOCKED',t('presetLib.store.blocked', null, '다른 창이 프리셋 저장소를 사용하고 있습니다.')));
        request.onsuccess=()=>{const db=request.result;if(failed||this.disposed){db.close();rejectOpen(failure('PRESET_STORE_CLOSED',t('presetLib.store.closedOnOpen', null, '프리셋 저장소가 닫혔습니다.')));return;}this.db=db;db.onversionchange=()=>{this.readable=false;db.close();this.db=null;this.opening=null;};resolve(db);};
      });
      this.opening.catch(()=>{this.opening=null;});return this.opening;
    }
    async read(){
      await this.queue;const db=await this.open();
      const value=await new Promise((resolve,reject)=>{const tx=db.transaction('documents','readonly'),request=tx.objectStore('documents').get('active');let result;request.onsuccess=()=>{result=request.result;};tx.oncomplete=()=>resolve(result);tx.onerror=tx.onabort=()=>reject(tx.error||failure('PRESET_STORE_READ',t('presetLib.store.readError', null, '프리셋을 읽지 못했습니다.')));});
      this.readable=false;
      const result=inspect(value);
      this.serialized=value?.serialized;
      if(result){
        // Unsupported execution headers remain available for export, read-only.
        try{library.load(result.value);}
        catch(error){this.lastError=error;return value.serialized;}
        if(result.migrated){
          try{await this.commit(db,JSON.stringify(result.value),true);}
          catch(error){
            if(error.name!=='QuotaExceededError')throw error;
            this.lastError=error;
            return value.serialized;
          }
        }
      }
      this.readable=true;
      return this.serialized??null;
    }
    async commit(db,serialized,backup=false){
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('documents','readwrite'),store=tx.objectStore('documents'),request=store.get('active');
        let error;
        request.onsuccess=()=>{
          try{
            const previous=request.result;
            if(previous?.serialized!==this.serialized||(previous!==undefined&&previous?.version!==1)){
              inspect(previous);
              throw failure('PRESET_STORE_CONFLICT',t('presetLib.store.conflict', null, '다른 창에서 프리셋이 변경됐습니다.'));
            }
            schema?.assertVersion('presets',previous);
            if(backup)store.add(previous,'migration-backup:'+Date.now());
            store.put({...previous,version:1,serialized},'active');
          }catch(e){error=e;tx.abort();}
        };
        tx.oncomplete=()=>resolve();
        tx.onabort=()=>reject(error||tx.error||failure('PRESET_STORE_WRITE',t('presetLib.store.writeError', null, '프리셋을 저장하지 못했습니다.')));
      });
      this.serialized=serialized;
    }
    async saveStack(document,work,options){
      const result=library.stackPreset(work,options);
      const next={...document,presets:[...document.presets,result.preset]};
      await this.write(library.serialize(next));
      return {...result,library:next};
    }
    write(serialized){
      if(typeof serialized!=='string'||!this.readable||this.disposed)return Promise.reject(failure('PRESET_STORE_READONLY',t('presetLib.store.readOnly', null, '프리셋 저장소를 읽은 뒤 저장할 수 있습니다. 기존 데이터는 보존됩니다.')));
      this.pending++;
      const operation=this.queue.then(async()=>{
        if(!this.readable||this.disposed)throw failure('PRESET_STORE_READONLY',t('presetLib.store.saveError', null, '프리셋 저장소에 저장할 수 없습니다.'));
        if(schema){
          const input=JSON.parse(serialized);
          if(schema.assertVersion('presets',input)<schema.currentVersion('presets')){
            const {value}=schema.migrate('presets',input);
            library.load(value);
            serialized=JSON.stringify(value);
          }
        }
        await this.commit(await this.open(),serialized);
      });
      this.queue=operation.then(()=>{this.lastError=null;},error=>{this.lastError=error;}).finally(()=>{this.pending--;});return operation;
    }
    async flush(){await this.queue;if(this.lastError)throw this.lastError;}
    close(){this.disposed=true;this.readable=false;this.db?.close();this.db=null;}
  }
  return PresetStore;
});
