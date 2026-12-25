(function(root){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const M=root.PhotoCatalog,DB_NAME='jspe-photo-catalog-v1';
  const schema=root.StorageSchema||(typeof module==='object'&&module.exports?require('./storage-schema.js'):null);
  // Work records share the catalog's active key and transaction. Opaque
  // execution formats stay byte-for-byte in the document until supported.
  function upgradeRecipes(doc){
    const data=doc.extensions?.workRecipes;
    if(!schema||!root.WorkRecipes||data?.version!==1||!data.items||typeof data.items!=='object'||Array.isArray(data.items))return false;
    schema.assertVersion('work-recipe',data);
    let migrated=false;
    for(const [id,record] of Object.entries(data.items)){
      if(!record||typeof record!=='object'||Array.isArray(record))continue;
      if(schema.assertVersion('work-recipe',record)===schema.currentVersion('work-recipe'))continue;
      try{data.items[id]=root.WorkRecipes.read(record);migrated=true;}
      catch(error){if(!error.code?.startsWith('WORK_'))throw error;}
    }
    return migrated;
  }
  function conflict(){const e=new Error(t('catalog.store.conflict', null, '다른 창에서 카탈로그가 변경됐습니다. 이 창의 변경은 저장되지 않았습니다.'));e.code='CONFLICT';return e;}
  // Versioned side records share the existing documents store, never the active
  // catalog revision. Only small recipes are indexed. Blobs remain content-addressed.
  const ainrPrefix=identity=>'ainr-index:v1:'+JSON.stringify([identity.assetId,identity.sha256])+':';
  function ainrKey(recipe){
    const x=recipe.execution;
    return ainrPrefix(recipe.basis.source)+JSON.stringify([recipe.strength,recipe.model.sha256,
      x?.contract,x?.mode,x?.bundleSha256,recipe.executionIdentity?.selection,recipe.executionBackend,recipe.payload.sha256]);
  }
  class IndexedCatalogAdapter {
    constructor(name=DB_NAME){this.name=name;}
    async open(){if(this.db)return this.db;this.db=await new Promise((resolve,reject)=>{const request=indexedDB.open(this.name,1);request.onupgradeneeded=()=>request.result.createObjectStore('documents');request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(Error(t('catalog.store.blocked', null, '다른 창에서 카탈로그 저장소를 사용 중입니다.')));});return this.db;}
    async read(){const db=await this.open();return new Promise((resolve,reject)=>{const request=db.transaction('documents').objectStore('documents').get('active');request.onsuccess=()=>resolve(request.result??null);request.onerror=()=>reject(request.error);});}
    async backup(doc,cadence,count,exiting=false){
      const db=this.db||await this.open(),prefix='auto-backup:'+doc.catalogId+':',now=Date.now();
      const key=prefix+now+':'+root.crypto.randomUUID();
      // A page can be destroyed before an IDB callback runs. Submit and commit
      // the last durable snapshot synchronously, then prune again at next open.
      if(exiting&&cadence==='exit'){
        const write=db.transaction('documents','readwrite');
        const store=write.objectStore('documents');
        store.add(doc,key);
        // The startup scan gives us keys we can delete even during teardown.
        const known=(this.backupKeys||[]).filter(k=>k.startsWith(prefix));
        for(const old of known.slice(0,Math.max(0,known.length+1-count)))store.delete(old);
        write.commit?.();
        await new Promise((resolve,reject)=>{write.oncomplete=resolve;write.onabort=()=>reject(write.error);});
      }
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('documents','readwrite'),store=tx.objectStore('documents');
        const scan=store.getAllKeys(IDBKeyRange.bound(prefix,prefix+'\uffff'));
        scan.onsuccess=()=>{
          const keys=scan.result,last=Number(keys.at(-1)?.slice(prefix.length).split(':')[0]);
          if(cadence==='weekly'&&(!keys.length||now-last>=7*86400000)){
            const active=store.get('active');
            active.onsuccess=()=>{
              if(active.result?.catalogId!==doc.catalogId){tx.abort();return;}
              store.add(active.result,key);
            };
            keys.push(key);
          }
          for(const old of keys.slice(0,-count))store.delete(old);
          this.backupKeys=keys.slice(-count);
        };
        tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error||Error(t('catalog.store.backupError', null, '카탈로그 백업 실패')));
      });
    }
    async commit(doc,expectedRevision,backup,{signal,validate=()=>{},commitState}={}){const db=await this.open();if(signal?.aborted)throw new DOMException(t('catalog.store.startCancelled', null, '가져오기 저장 취소'),'AbortError');return new Promise((resolve,reject)=>{const tx=db.transaction('documents','readwrite'),store=tx.objectStore('documents'),request=store.get('active');let error;
      const abort=()=>{error=new DOMException(t('catalog.store.transactionCancelled', null, '가져오기 저장 취소'),'AbortError');try{tx.abort();}catch{}};signal?.addEventListener('abort',abort,{once:true});const cleanup=()=>signal?.removeEventListener('abort',abort);
      request.onsuccess=()=>{
        try{
          validate();
          if(signal?.aborted)return;
          const previous=request.result;
          if(previous!=null&&schema){
            const version=schema.assertVersion('catalog',previous,typeof previous==='string'?JSON.parse(previous):previous);
            if(backup===undefined&&(typeof previous==='string'||version!==schema.currentVersion('catalog')))throw conflict();
          }
          if((previous?.revision??null)!==expectedRevision)throw conflict();
          if(backup!==undefined){
            if(JSON.stringify(previous)!==JSON.stringify(backup))throw conflict();
            store.add(backup,'migration-backup:'+Date.now());
          }
          store.put(doc,'active');
        }catch(e){error=e;tx.abort();}
      };
      tx.oncomplete=()=>{if(commitState)commitState.committed=true;cleanup();resolve();};tx.onabort=()=>{cleanup();reject(error||tx.error||Error(t('catalog.store.saveCancelled', null, '카탈로그 저장을 취소했습니다.')));};tx.onerror=()=>{error ||= tx.error;};
    });}
    async readRawDelta(ref){const db=await this.open();return new Promise((resolve,reject)=>{const r=db.transaction('documents').objectStore('documents').get('raw-delta:'+ref.id);r.onsuccess=()=>resolve(r.result?.blob??null);r.onerror=()=>reject(r.error);});}
    async readAINR(identity){
      const db=await this.open(),prefix=ainrPrefix(identity);
      return new Promise((resolve,reject)=>{
        const read=db.transaction('documents').objectStore('documents').getAll(IDBKeyRange.bound(prefix,prefix+'\uffff'));
        read.onsuccess=()=>resolve(read.result.filter(row=>row?.version===1).sort((a,b)=>b.savedAt-a.savedAt).map(row=>row.recipe));
        read.onerror=()=>reject(read.error);
      });
    }
    async putRawDelta(ref,blob,recipe,limitBytes=2**30,signal){
      signal?.throwIfAborted();
      const limit=Math.min(limitBytes,2**30),db=await this.open();
      const write=async verified=>{
        signal?.throwIfAborted();
        let cancel;
        return new Promise((resolve,reject)=>{
          const tx=db.transaction('documents','readwrite'),store=tx.objectStore('documents');
          let error,duplicate;
          cancel=()=>{
            error ||= signal.reason;
            try{tx.abort();}catch{/* Already committing. Completion decides the outcome. */}
          };
          signal?.addEventListener('abort',cancel,{once:true});
          tx.oncomplete=()=>resolve(duplicate);
          tx.onabort=()=>reject(error||tx.error||Error(t('catalog.store.deltaCancelled', null, 'RAW delta 저장을 취소했습니다.')));
          tx.onerror=event=>{error ||= event.target.error;};
          // Keep every request in the active transaction, including the optional lookup.
          const guarded=fn=>()=>{try{signal?.throwIfAborted();fn();}catch(e){error=e;tx.abort();}};
          const checkBudget=bytes=>{
            if(!(bytes<=limit))throw Object.assign(Error(t('catalog.store.budgetError', null, 'RAW delta 저장 한도512MiB를 넘습니다. 이전 undo payload는 자동 삭제하지 않습니다.').replace(/512\s*MiB/, (limit/2**20)+' MiB')),{code:'RAW_DELTA_BUDGET'});
          };
          const validate=(key,row)=>{
            const stored=root.RawDeltaWork.assertReference(row?.reference);
            if(key!=='raw-delta:'+stored.id||!(row.blob instanceof Blob)||row.blob.size!==stored.byteLength)
              throw Error(t('catalog.store.collision', null, 'Immutable RAW delta collision'));
            return stored;
          };
          const index=()=>{if(recipe)store.put({version:1,recipe,savedAt:Date.now()},ainrKey(recipe));};
          guarded(()=>{
            const key='raw-delta:'+ref.id;
            checkBudget(blob.size);
            validate(key,{reference:ref,blob});
            const request=store.get(key);
            request.onsuccess=guarded(()=>{
              if(request.result!==undefined){
                const stored=validate(key,request.result);
                if(stored.sha256!==ref.sha256||stored.byteLength!==ref.byteLength)
                  throw Error(t('catalog.store.collision', null, 'Immutable RAW delta collision'));
                if(!verified){duplicate=request.result.blob;return;}
                return index();
              }
              let bytes=blob.size;
              const scan=store.openCursor(IDBKeyRange.bound('raw-delta:','raw-delta:\uffff'));
              scan.onsuccess=guarded(()=>{
                const cursor=scan.result;
                if(!cursor){
                  store.add({reference:ref,blob},key);
                  return index();
                }
                validate(cursor.key,cursor.value);
                bytes+=cursor.value.blob.size;
                checkBudget(bytes);
                cursor.continue();
              });
            });
          })();
        }).finally(()=>signal?.removeEventListener('abort',cancel));
      };
      const duplicate=await write(false);
      if(duplicate){
        // Blob reads and hashing outlive an IDB transaction. Recheck the immutable
        // key in a fresh write transaction before publishing its recipe.
        await root.RawDeltaWork.verify(ref,duplicate);
        signal?.throwIfAborted();
        if(recipe)await write(true);
      }
    }
    close(){this.db?.close();}
  }
  class CatalogStore {
    constructor(adapter=new IndexedCatalogAdapter()) {this.adapter=adapter;this.document=null;this.savedDocument=null;this.listeners=new Set();this.bindings=new Map();this.pending=null;this.error=null;this.readOnly=false;this.queue=Promise.resolve();}
    ainrIndex=new Map();
    async ainrRecipes(identity){
      if(!identity?.assetId||!identity.sha256||!this.adapter.readAINR)return [];
      const key=ainrPrefix(identity);
      if(!this.ainrIndex.has(key)){
        const read=this.adapter.readAINR(identity);
        this.ainrIndex.set(key,read);
        read.catch(()=>{if(this.ainrIndex.get(key)===read)this.ainrIndex.delete(key);});
      }
      return structuredClone(await this.ainrIndex.get(key));
    }
    async indexExistingAINR(recipe,source,verifiedBlob){
      if(this.readOnly||this.pending||!this.adapter.readAINR||!this.adapter.putRawDelta)return;
      const recipes=await this.ainrRecipes(source.identity);
      if(recipes.some(r=>root.RawDeltaWork.canonical(r)===root.RawDeltaWork.canonical(recipe)))return;
      root.RawDeltaWork.assertSource({steps:[{type:root.RawDeltaWork.type,rawDelta:recipe}]},source);
      const blob=verifiedBlob||await this.rawDelta(recipe.payload);
      await this.adapter.putRawDelta(recipe.payload,blob,recipe);
      this.invalidateAINR(source.identity);
    }
    invalidateAINR(identity){
      const ainr=ainrPrefix(identity);
      this.ainrIndex.delete(ainr);
      this.channel?.postMessage({ainr});
    }
    async findAINR(source,card,matches=()=>true){
      // Check the Work card first, including disabled and pre-index cards.
      const check=async recipe=>{
        if(!recipe)return null;
        try{
          root.RawDeltaWork.assertSource({steps:[{type:root.RawDeltaWork.type,rawDelta:recipe}]},source);
          if(!matches(recipe))return null;
        }catch{return null;}
        try{
          const blob=await this.rawDelta(recipe.payload);
          return {recipe:structuredClone(recipe),blob};
        }catch(error){
          if(!['RAW_DELTA_MISSING','RAW_DELTA_HASH','RAW_DELTA_PAYLOAD'].includes(error.code))throw error;
          return null;
        }
      };
      const hit=await check(card?.rawDelta);
      if(hit)return hit;
      for(const recipe of await this.ainrRecipes(source.identity)){
        const saved=await check(recipe);
        if(saved)return saved;
      }
      return null;
    }
    subscribe(listener){this.listeners.add(listener);return()=>this.listeners.delete(listener);}
    emit(){for(const listener of this.listeners)listener();}
    async init(photos){
      try{
        this.raw=await this.adapter.read();
        const loaded=this.raw===null?{value:M.create(),migrated:false}:M.loadWithMeta(this.raw);
        this.document=loaded.value;
        this.savedDocument=structuredClone(this.document);
        const expected=this.raw?.revision??null,draft=structuredClone(this.document);
        const migrated=upgradeRecipes(draft)||loaded.migrated;
        const initialCount=draft.assets.length;
        for(const photo of photos){if(photo.isVirtualCopy)continue;const assetId=M.register(draft,photo,{seed:true});this.bindings.set(photo.id,assetId);}
        if(this.raw===null||migrated||draft.assets.length!==initialCount){
          draft.revision++;
          M.validate(draft);
          await this.adapter.commit(draft,expected,migrated?this.raw:undefined);
          this.document=draft;this.savedDocument=structuredClone(draft);
        }
        this.channel=typeof root.BroadcastChannel==='function'?new root.BroadcastChannel(this.adapter.name || DB_NAME):null;
        if(this.channel)this.channel.onmessage=event=>{
          if(event?.data?.ainr){this.ainrIndex.delete(event.data.ainr);return;}
          return this.enqueue(async()=>{if(this.pending)return;const latest=M.loadWithMeta(await this.adapter.read()).value;if(latest.catalogId!==this.document.catalogId||latest.revision>this.document.revision){this.document=latest;this.savedDocument=structuredClone(latest);this.emit();}}).catch(e=>{this.setError(e);this.emit();});
        };
      }catch(error){this.setError(error);this.readOnly=true;if(!this.document){this.document=M.create();for(const photo of photos)this.bindings.set(photo.id,M.register(this.document,photo,{seed:true}));}}
      this.emit();return this;
    }
    setError(error){
      this.error=error;
      if(error.code==='FUTURE_SCHEMA_VERSION'){
        this.readOnly=true;
        if(error.domain==='catalog')this.raw=error.raw;
      }
    }
    enqueue(action){const result=this.queue.then(action);this.queue=result.catch(()=>{});return result;}
    assetId(photoId){return this.bindings.get(photoId)??this.document?.virtualCopies?.find(c=>c.assetId===photoId)?.assetId;}
    sourceAssetId(photoId){return M.sourceAssetId(this.document,this.assetId(photoId));}
    listVirtualCopies(photoId){
      if(photoId!==undefined&&!this.assetId(photoId))return [];
      return M.listVirtualCopies(this.document,this.assetId(photoId));
    }
    createVirtualCopy(photoId,options={}){
      if(options.copyId&&this.bindings.has(options.copyId))throw Error(t('catalog.store.duplicateId', null, '사용 중인 사진 ID입니다.'));
      return this.change(doc=>M.createVirtualCopy(doc,this.assetId(photoId),{...options,sourcePhotoId:photoId}));
    }
    deleteVirtualCopy(photoId){return this.change(doc=>M.deleteVirtualCopy(doc,this.assetId(photoId)));}
    async deletePhoto(photoId){
      const removed=await this.change(doc=>M.deletePhoto(doc,this.assetId(photoId)));
      for(const [id,key] of this.bindings)if(removed.includes(key))this.bindings.delete(id);
      return removed;
    }
    async pruneLegacyWorkSeeds(){
      return this.enqueue(async()=>{
        for(let attempt=0;attempt<2;attempt++){
          if(this.readOnly||this.pending||!this.document)return [];
          const obsolete=this.document.assets.filter(M.isLegacyDemoSeed);
          if(!obsolete.length)return [];
          const draft=structuredClone(this.document),expected=draft.revision,removed=[];
          for(const {assetId} of obsolete)removed.push(...M.deletePhoto(draft,assetId));
          draft.revision=expected+1;
          M.validate(draft);
          try{
            await this.adapter.commit(draft,expected);
          }catch(error){
            if(error?.code==='CONFLICT'){
              try{
                const latest=await this.adapter.read();
                if(latest!=null){
                  const loaded=M.loadWithMeta(latest).value;
                  if(loaded.catalogId!==this.document.catalogId||loaded.revision>this.document.revision){
                    this.document=loaded;this.savedDocument=structuredClone(loaded);this.emit();
                  }
                }
              }catch(syncError){this.setError(syncError);this.emit();throw syncError;}
              if(attempt===0)continue;
              return [];
            }
            this.setError(error);this.emit();throw error;
          }
          this.document=draft;this.savedDocument=structuredClone(draft);this.error=null;
          for(const [id,key] of this.bindings)if(removed.includes(key))this.bindings.delete(id);
          this.channel?.postMessage({revision:draft.revision});this.emit();
          return removed;
        }
        return [];
      });
    }
    get(photoId){const a=M.annotation(this.document,this.assetId(photoId));return {...a,tags:structuredClone(a.tagIds.map(id=>this.document.tags.find(t=>t.tagId===id)).filter(Boolean))};}
    async change(mutator){return this.enqueue(async()=>{
      if(this.readOnly)throw this.error||Error(t('catalog.store.readOnly', null, '카탈로그가 읽기 전용입니다.'));if(this.pending)throw Error(t('catalog.store.dirty', null, '저장되지 않은 변경이 있습니다. 먼저 재시도하거나 사본을 저장하세요.'));
      const draft=structuredClone(this.document),expected=draft.revision,result=mutator(draft);draft.revision++;M.validate(draft);this.pending={draft,expected};this.document=draft;this.error=null;this.emit();
      try{await this.adapter.commit(draft,expected);this.savedDocument=structuredClone(draft);this.pending=null;this.channel?.postMessage({revision:draft.revision});this.emit();return result;}
      catch(error){this.setError(error);this.emit();throw error;}
    });}
    async retry(){return this.enqueue(async()=>{if(this.readOnly)throw this.error;if(!this.pending)return;try{await this.adapter.commit(this.pending.draft,this.pending.expected);this.savedDocument=structuredClone(this.document);this.pending=null;this.error=null;this.channel?.postMessage({revision:this.document.revision});this.emit();}catch(error){this.setError(error);this.emit();throw error;}});}
    async importDocument(candidate,expectedRevision,{signal,validate=()=>{},commitState}={}){return this.enqueue(async()=>{
      if(this.readOnly||this.pending)throw this.error||Error(t('catalog.store.unsaved', null, '기존 카탈로그의 미저장 변경을 먼저 해결하세요.'));
      if(signal?.aborted)throw new DOMException(t('catalog.store.importCancelled', null, '가져오기 취소'),'AbortError');
      if(this.document.revision!==expectedRevision||candidate.catalogId!==this.document.catalogId)throw Object.assign(Error(t('catalog.store.changed', null, '미리보기 이후 카탈로그가 변경됐습니다. 다시 확인하세요.')),{code:'IMPORT_STALE_PLAN'});
      const previousError=this.error;validate();const draft=structuredClone(candidate);draft.revision=expectedRevision+1;M.validate(draft);
      try{await this.adapter.commit(draft,expectedRevision,undefined,{signal,validate,commitState});}
      catch(error){if(error.name==='AbortError')this.error=previousError;else this.setError(error);this.emit();throw error;}
      this.document=draft;this.savedDocument=structuredClone(draft);this.error=null;
      try{this.channel?.postMessage({revision:draft.revision});this.emit();}
      catch(error){throw Object.assign(error,{catalogCommitted:true,catalogRevision:draft.revision});}
      return {revision:draft.revision};
    });}
    patch(photoId,changes){return this.change(doc=>M.patch(doc,this.assetId(photoId),changes));}
    patchMany(photoIds,changes){
      return this.change(doc=>M.patchMany(doc,photoIds.map(id=>this.assetId(id)),changes));
    }
    // Publish membership only after the whole batch passes the revision check.
    async importLibrary(entries){
      const draft=structuredClone(this.document),assets=new Map(draft.assets.map(a=>[a.assetId,a]));
      const added=new Map();
      for(const entry of entries){
        const id=M.register(draft,entry.photo,{sha256:entry.sha256});
        if(added.has(id))continue;
        const asset=assets.get(id)||draft.assets.at(-1);
        if(!asset.identity?.seedKey)asset.jspeLibrary={...asset.jspeLibrary,direct:true};
        if(asset.jspeLibrary)delete asset.jspeLibrary.removed;
        added.set(id,entry);
      }
      await this.importDocument(draft,draft.revision);
      return added;
    }
    async setLibraryRemoved(photoIds,removed){
      const draft=structuredClone(this.document),ids=new Set(photoIds.map(id=>this.assetId(id)));
      if(ids.has(undefined))throw Error(t('catalog.store.unknownPhoto', null, '등록되지 않은 사진입니다.'));
      for(const copy of draft.virtualCopies||[])if(ids.has(copy.assetId)){
        if(removed)copy.removed=true;
        else delete copy.removed;
      }
      for(const asset of draft.assets)if(ids.has(asset.assetId)){
        if(removed)asset.jspeLibrary={...asset.jspeLibrary,removed:true};
        else if(asset.jspeLibrary)delete asset.jspeLibrary.removed;
      }
      await this.importDocument(draft,draft.revision);
    }
    work(photoId){return root.WorkRecipes.get(this.document,this.assetId(photoId));}
    workBase(photoId){
      return {catalogId:this.document.catalogId,revision:this.document.revision,assetId:this.assetId(photoId),record:this.work(photoId)};
    }
    async saveWork(photoId,record,base){
      if(root.RawDeltaWork?.has(record.work)){
        root.RawDeltaWork.assertSource(record.work,record.source);
        for(const card of root.RawDeltaWork.cards(record.work))await this.rawDelta(card.rawDelta.payload);
      }
      return this.change(doc=>{
        const assetId=this.assetId(photoId);
        // A broadcast may have advanced the catalog while the editor retained
        // its local Work. Rebase unrelated changes only, inside the save queue.
        if(base&&(base.catalogId!==doc.catalogId||base.assetId!==assetId||
          base.revision!==doc.revision&&!root.WorkRecipes.same(base.record,root.WorkRecipes.get(doc,assetId))))throw conflict();
        return root.WorkRecipes.put(doc,assetId,record);
      });
    }
    autoBackup({catalogBackupCadence:cadence,catalogBackupCount:count},exiting=false){
      if(!this.savedDocument||this.readOnly||!['weekly','exit'].includes(cadence))return;
      return this.adapter.backup(this.savedDocument,cadence,count,exiting);
    }
    async putRawDelta(data,limitBytes,signal){return this.saveRawDelta(await root.RawDeltaWork.encode(data,{signal}),null,null,limitBytes,signal);}
    async saveRawDelta(encoded,recipe,source,limitBytes,signal){
      signal?.throwIfAborted();
      if(this.readOnly||this.pending)throw this.error||Error(t('catalog.store.pendingError', null, '먼저 카탈로그 저장 오류를 해결하세요.'));
      if(recipe){
        recipe=structuredClone(recipe);
        root.RawDeltaWork.assertSource({steps:[{type:root.RawDeltaWork.type,rawDelta:recipe}]},source);
        if(recipe.payload.id!==encoded.reference.id||recipe.payload.byteLength!==encoded.reference.byteLength)throw Error(t('catalog.store.referenceError', null, 'RAW delta 참조가 다릅니다.'));
      }
      await root.RawDeltaWork.verify(encoded.reference,encoded.blob);
      if(!this.adapter.putRawDelta)throw Object.assign(Error(t('catalog.store.writeUnsupported', null, '현재 저장 adapter가 RAW delta payload를 지원하지 않습니다.')),{code:'RAW_DELTA_STORAGE_UNSUPPORTED'});
      signal?.throwIfAborted();
      await this.adapter.putRawDelta(encoded.reference,encoded.blob,recipe,limitBytes,signal);
      // Past commit, finish invalidation and readback even if the caller cancels.
      if(recipe)this.invalidateAINR(recipe.basis.source);
      await this.rawDelta(encoded.reference);
      return encoded.reference;
    }
    async rawDelta(ref){root.RawDeltaWork.assertReference(ref);if(!this.adapter.readRawDelta)throw Object.assign(Error(t('catalog.store.readUnsupported', null, '현재 저장 adapter가 RAW delta payload를 지원하지 않습니다.')),{code:'RAW_DELTA_STORAGE_UNSUPPORTED'});const blob=await this.adapter.readRawDelta(ref);return root.RawDeltaWork.verify(ref,blob);}
    addTag(photoId,name){return this.change(doc=>M.addTag(doc,this.assetId(photoId),name));}
    removeTag(photoId,tagId){return this.change(doc=>{const a=M.annotation(doc,this.assetId(photoId));return M.patch(doc,this.assetId(photoId),{tagIds:a.tagIds.filter(id=>id!==tagId)});});}
    async registerPhoto(photo,file){
      if(this.assetId(photo.id))return this.assetId(photo.id);
      if(photo.isVirtualCopy)throw Error(t('catalog.store.copyError', null, '가상 사본은 원본으로 등록할 수 없습니다.'));
      const sha256=file?await this.fingerprint(file):undefined;
      const existing=sha256&&this.document?.assets.find(asset=>asset.identity?.sha256===sha256);
      if(existing){this.bindings.set(photo.id,existing.assetId);this.emit();return existing.assetId;}
      let assetId;try{await this.change(doc=>{assetId=M.register(doc,photo,{sha256,seed:!file});});return assetId;}finally{if(assetId)this.bindings.set(photo.id,assetId);this.emit();}
    }
    fingerprint(file){this.fileHashes ||= new WeakMap();if(!this.fileHashes.has(file)){const promise=file.arrayBuffer().then(bytes=>root.crypto.subtle.digest('SHA-256',bytes)).then(hash=>Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join(''));this.fileHashes.set(file,promise);promise.catch(()=>{if(this.fileHashes.get(file)===promise)this.fileHashes.delete(file);});}return this.fileHashes.get(file);}
    addCollection(collectionId,name,photoIds){return this.change(doc=>M.collection(doc,collectionId,name,photoIds.map(id=>this.assetId(id)).filter(Boolean)));}
    exportText(){if(this.readOnly&&this.raw!==undefined&&this.raw!==null)return typeof this.raw==='string'?this.raw:JSON.stringify(this.raw,null,2);return M.serialize(this.document);}
    dispose(){this.ainrIndex.clear();this.channel?.close();this.adapter.close?.();this.listeners.clear();}
  }
  root.CatalogStore=CatalogStore;root.IndexedCatalogAdapter=IndexedCatalogAdapter;
})(globalThis);
