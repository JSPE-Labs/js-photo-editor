(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./color-engine.js').processing:root.AdvancedColorEngine.processing,typeof module==='object'&&module.exports?require('./work-properties.js'):root.WorkProperties);if(typeof module==='object'&&module.exports)module.exports=api;else root.SettingsHistory=api;})(globalThis,function(models,properties){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const limit=100,groupMs=300;
  const keys=['wheelRange','effects','filmStock','filmOpacity','filmGrain','rawProfile','profileMix','brightness','temperature','tint','exposure','contrast','contrastPivot','highlights','shadows','whites','blacks','texture','clarity','dehaze','vibrance','saturation','curves','curveWarps','curveWarpPrefix','vectorNodes','wheels','colorMixer','masks','effectStrength','lutMix','maskScope','toneModel','balanceModel','curveModel','oklabModel','wheelModel'];
  function equal(a,b){if(Object.is(a,b))return true;if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;const names=Object.keys(a);return names.length===Object.keys(b).length&&names.every(key=>Object.hasOwn(b,key)&&equal(a[key],b[key]));}
  function capture(settings){return Object.fromEntries(keys.filter(key=>Object.hasOwn(settings,key)&&(key!=='rawProfile'||settings.rawProfile?.kind==='look')).map(key=>[key,structuredClone(settings[key])]));}
  function differences(before,after,path=[],out=[]){
    if(equal(before,after))return out;
    const array=Array.isArray(before)||Array.isArray(after);
    const entities=array&&['wheels','masks'].includes(path[0])&&Array.isArray(before)&&Array.isArray(after)&&before.length===after.length&&before.every((v,i)=>v?.id&&v.id===after[i]?.id);
    const atomic=path[0]==='wheelRange'||path[0]==='curveWarpPrefix'||path.length===2&&['wheels','masks'].includes(path[0]);
    if(!atomic&&before&&after&&typeof before==='object'&&typeof after==='object'&&(!array||entities)){
      for(const key of new Set([...Object.keys(before),...Object.keys(after)]))differences(before[key],after[key],[...path,key],out);
    }else out.push({path,before,after});
    return out;
  }
  function bytesEqual(a,b){
    const len=a.byteLength;
    if(len!==b.byteLength)return false;
    let i=0;
    if((a.byteOffset&3)===0&&(b.byteOffset&3)===0){
      const words=Math.floor(len/4);
      if(words>0){
        const ua=new Uint32Array(a.buffer,a.byteOffset,words);
        const ub=new Uint32Array(b.buffer,b.byteOffset,words);
        for(let w=0;w<words;w++)if(ua[w]!==ub[w])return false;
        i=words*4;
      }
    }
    for(;i<len;i++)if(a[i]!==b[i])return false;
    return true;
  }
  function isBinaryValue(val){return ArrayBuffer.isView(val)||val instanceof ArrayBuffer;}
  function isTypedArrayIndex(obj,key){
    if(!ArrayBuffer.isView(obj)||obj instanceof DataView)return false;
    if(!/^(0|[1-9]\d*)$/.test(key))return false;
    return Number(key)<obj.length;
  }
  function binaryMeta(val){
    if(val instanceof ArrayBuffer){
      return {isView:false,buf:val,byteOffset:0,byteLength:val.byteLength,length:val.byteLength,ctor:ArrayBuffer,isLengthTracking:false};
    }
    if(ArrayBuffer.isView(val)){
      const bpe=val.BYTES_PER_ELEMENT||1;
      const isDataView=val instanceof DataView;
      return {
        isView:true,
        buf:val.buffer,
        byteOffset:val.byteOffset,
        byteLength:val.byteLength,
        length:isDataView?val.byteLength:val.byteLength/bpe,
        ctor:val.constructor,
        isLengthTracking:Boolean(val.buffer.resizable)&&val.byteOffset+val.byteLength===val.buffer.byteLength,
      };
    }
    return null;
  }
  function addBufferRange(buffers,val){
    const meta=binaryMeta(val);
    if(!meta)return null;
    const buf=meta.buf;
    let rec=buffers.get(buf);
    if(!rec){
      rec={
        buf,
        wasDetached:Boolean(buf.detached),
        origByteLength:buf.byteLength,
        resizable:Boolean(buf.resizable),
        maxByteLength:buf.maxByteLength||buf.byteLength,
        fullBuffer:false,
        hasLengthTrackingView:false,
        rawRanges:[],
        ranges:[],
        maxEnd:0,
      };
      buffers.set(buf,rec);
    }
    if(rec.wasDetached)return meta;
    if(!meta.isView){
      rec.fullBuffer=true;
      rec.rawRanges.push([0,buf.byteLength]);
    }else{
      if(meta.isLengthTracking)rec.hasLengthTrackingView=true;
      rec.rawRanges.push([meta.byteOffset,meta.byteOffset+meta.byteLength]);
    }
    return meta;
  }
  function finalizeBufferRanges(buffers){
    for(const rec of buffers.values()){
      const raw=rec.rawRanges;
      rec.rawRanges=null;
      if(rec.wasDetached||!raw||!raw.length)continue;
      raw.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
      const merged=[raw[0].slice()];
      for(let i=1;i<raw.length;i++){
        const [s,e]=raw[i],last=merged[merged.length-1];
        if(s<=last[1])last[1]=Math.max(last[1],e);
        else merged.push([s,e]);
      }
      rec.ranges=merged.map(([start,end])=>({
        start,
        end,
        backup:new Uint8Array(rec.buf,start,end-start).slice(),
      }));
      rec.maxEnd=merged[merged.length-1][1];
    }
  }
  function rebuildBinary(meta,rebuiltBuf){
    if(!meta.isView)return rebuiltBuf;
    if(meta.ctor===DataView)return new DataView(rebuiltBuf,meta.byteOffset,meta.byteLength);
    return new meta.ctor(rebuiltBuf,meta.byteOffset,meta.length);
  }
  function descriptorMatches(cur,target){
    if(!cur)return false;
    if(cur.enumerable!==target.enumerable||cur.configurable!==target.configurable)return false;
    if('value' in target){
      return 'value' in cur&&cur.writable===target.writable&&Object.is(cur.value,target.value);
    }
    return !('value' in cur)&&cur.get===target.get&&cur.set===target.set;
  }
  function ownLutKeys(lut){
    const all=Object.keys(lut);
    return ArrayBuffer.isView(lut)?all.filter(k=>!isTypedArrayIndex(lut,k)):all;
  }
  function snapshotLut(lut){
    if(!lut||typeof lut!=='object')return null;
    const buffers=new Map(),entries=[];
    const rootMeta=isBinaryValue(lut)?addBufferRange(buffers,lut):null;
    for(const key of ownLutKeys(lut)){
      const desc=Object.getOwnPropertyDescriptor(lut,key);
      if(!desc)continue;
      if(!('value' in desc)){
        let got,hasGot=false,accMeta=null;
        if(typeof desc.get==='function'){
          try{
            got=desc.get.call(lut);
            hasGot=true;
            if(isBinaryValue(got))accMeta=addBufferRange(buffers,got);
          }catch{hasGot=false;}
        }
        entries.push({key,desc,kind:'accessor',val:got,hasGot,meta:accMeta});
        continue;
      }
      const val=desc.value;
      if(isBinaryValue(val)){
        const meta=addBufferRange(buffers,val);
        entries.push({key,desc,kind:'binary',val,meta});
        continue;
      }
      try{entries.push({key,desc,kind:'clone',val:structuredClone(val),meta:null});}
      catch{entries.push({key,desc,kind:'ref',val,meta:null});}
    }
    finalizeBufferRanges(buffers);
    return {ref:lut,rootMeta,entries,buffers};
  }
  function restoreLutSnapshot(snap){
    if(!snap)return null;
    const rebuiltBuffers=new Map();
    for(const [buf,rec] of snap.buffers){
      if(rec.wasDetached)continue;
      if(buf.detached){
        const fresh=rec.resizable
          ?new ArrayBuffer(rec.origByteLength,{maxByteLength:rec.maxByteLength})
          :new ArrayBuffer(rec.origByteLength);
        for(const {start,backup} of rec.ranges){
          new Uint8Array(fresh,start,backup.byteLength).set(backup);
        }
        rebuiltBuffers.set(buf,fresh);
        continue;
      }
      if(buf.byteLength!==rec.origByteLength&&rec.resizable&&(rec.fullBuffer||rec.hasLengthTrackingView||buf.byteLength<rec.maxEnd)){
        buf.resize(rec.origByteLength);
      }
      for(const {start,backup} of rec.ranges){
        if(start+backup.byteLength<=buf.byteLength){
          new Uint8Array(buf,start,backup.byteLength).set(backup);
        }
      }
    }
    let ref=snap.ref;
    let unrecoverableDetach=false;
    if(snap.rootMeta&&rebuiltBuffers.has(snap.rootMeta.buf)){
      ref=rebuildBinary(snap.rootMeta,rebuiltBuffers.get(snap.rootMeta.buf));
    }
    if(Object.isFrozen(ref)){
      for(const entry of snap.entries){
        if(entry.meta&&rebuiltBuffers.has(entry.meta.buf))unrecoverableDetach=true;
      }
      if(unrecoverableDetach)throw Error('Cannot roll back detached LUT ArrayBuffer on frozen object');
      return ref;
    }
    const keep=new Set(snap.entries.map(e=>e.key));
    for(const key of ownLutKeys(ref)){
      if(keep.has(key))continue;
      const cur=Object.getOwnPropertyDescriptor(ref,key);
      if(cur&&cur.configurable)delete ref[key];
    }
    for(const entry of snap.entries){
      const {key,desc,kind,val,meta}=entry;
      let targetDesc;
      if(kind==='accessor'){
        if(meta&&rebuiltBuffers.has(meta.buf))unrecoverableDetach=true;
        targetDesc={get:desc.get,set:desc.set,enumerable:desc.enumerable,configurable:desc.configurable};
      }else{
        let restored;
        if(kind==='clone')restored=structuredClone(val);
        else if(kind==='binary'&&meta&&rebuiltBuffers.has(meta.buf))restored=rebuildBinary(meta,rebuiltBuffers.get(meta.buf));
        else restored=val;
        targetDesc={value:restored,writable:desc.writable,enumerable:desc.enumerable,configurable:desc.configurable};
      }
      const cur=Object.getOwnPropertyDescriptor(ref,key);
      if(descriptorMatches(cur,targetDesc))continue;
      if((!cur&&Object.isExtensible(ref))||cur?.configurable){
        Object.defineProperty(ref,key,targetDesc);
      }else if(cur&&'value' in cur&&cur.writable&&'value' in targetDesc){
        ref[key]=targetDesc.value;
      }else if(meta&&rebuiltBuffers.has(meta.buf)){
        unrecoverableDetach=true;
      }
    }
    if(unrecoverableDetach)throw Error('Cannot roll back detached LUT ArrayBuffer on immutable or accessor property');
    return ref;
  }
  function binaryViewMatchesMeta(val,meta){
    if(!meta.isView)return Object.is(val,meta.buf);
    if(!ArrayBuffer.isView(val))return false;
    return val.buffer===meta.buf&&val.byteOffset===meta.byteOffset&&val.byteLength===meta.byteLength&&val.constructor===meta.ctor;
  }
  function lutChanged(lut,snap){
    if(!snap)return lut!==undefined&&lut!==null;
    if(lut!==snap.ref)return true;
    if(snap.rootMeta&&!binaryViewMatchesMeta(lut,snap.rootMeta))return true;
    const curKeys=ownLutKeys(lut);
    if(curKeys.length!==snap.entries.length)return true;
    for(const entry of snap.entries){
      const {key,desc:origDesc,kind,val,hasGot,meta}=entry;
      const curDesc=Object.getOwnPropertyDescriptor(lut,key);
      if(!curDesc||curDesc.enumerable!==origDesc.enumerable||curDesc.configurable!==origDesc.configurable)return true;
      if(kind==='accessor'){
        if('value' in curDesc||curDesc.get!==origDesc.get||curDesc.set!==origDesc.set)return true;
        if(meta&&typeof origDesc.get==='function'){
          let curGot,curHasGot=false;
          try{curGot=origDesc.get.call(lut);curHasGot=true;}catch{curHasGot=false;}
          if(curHasGot!==hasGot||(curHasGot&&!binaryViewMatchesMeta(curGot,meta)))return true;
        }
        continue;
      }
      if(!('value' in curDesc)||curDesc.writable!==origDesc.writable)return true;
      const cur=curDesc.value;
      if(kind==='binary'){
        if(!Object.is(cur,val)||!binaryViewMatchesMeta(cur,meta))return true;
      }else if(kind==='ref'){
        if(!Object.is(cur,val))return true;
      }else if(!equal(cur,val))return true;
    }
    for(const [buf,rec] of snap.buffers){
      if(rec.wasDetached)continue;
      if(buf.detached)return true;
      if(rec.fullBuffer&&buf.byteLength!==rec.origByteLength)return true;
      if(buf.byteLength<rec.maxEnd)return true;
      for(const {start,backup} of rec.ranges){
        if(!bytesEqual(new Uint8Array(buf,start,backup.byteLength),backup))return true;
      }
    }
    return false;
  }
  function makeTransactionSnapshot(work,settings){
    const before=capture(settings);
    const hasRawProfile=Object.hasOwn(settings,'rawProfile'),rawProfileBefore=settings.rawProfile;
    const hasCrop=Object.hasOwn(settings,'crop'),crop=hasCrop?structuredClone(settings.crop):undefined;
    const hasLut=Object.hasOwn(settings,'lut'),lut=settings.lut,lutSnap=snapshotLut(lut);
    const metadataBefore=properties.capture(properties.path(work,settings));
    const revert=()=>{
      let lutErr=null;
      for(const key of keys){
        if(key==='rawProfile'&&!Object.hasOwn(before,'rawProfile')){
          if(hasRawProfile)settings.rawProfile=rawProfileBefore;
          else delete settings.rawProfile;
          continue;
        }
        if(Object.hasOwn(before,key))settings[key]=structuredClone(before[key]);
        else delete settings[key];
      }
      if(hasCrop)settings.crop=structuredClone(crop);else delete settings.crop;
      if(hasLut){
        try{settings.lut=restoreLutSnapshot(lutSnap)??lut;}
        catch(err){settings.lut=lut;lutErr=err;}
      }else delete settings.lut;
      properties.restore(metadataBefore);
      if(lutErr)throw lutErr;
    };
    return {before,hasCrop,crop,hasLut,lut,lutSnap,metadataBefore,revert};
  }
  function restore(settings,patch,side='before'){let node=settings;for(const key of patch.path.slice(0,-1))node=node[key];const key=patch.path.at(-1);if(patch[side]===undefined)delete node[key];else node[key]=structuredClone(patch[side]);}
  // The workshop spreads an undone entry into change() to replay a slider.
  // An enumerable symbol survives that spread without entering saved Work.
  const replay=Symbol('settings redo');
  const rollback=Symbol('gesture rollback');
  function groupSignature(patches){
    const paths=patches.map(p=>p.path).filter(([key,field])=>
      !['toneModel','balanceModel','curveModel','oklabModel','wheelModel'].includes(key)&&
      !(key==='curves'&&field==='hhRange'));
    // Pressing an existing neutral point can upgrade just the range.
    if(!paths.length&&patches.some(({path})=>path[0]==='curves'&&path[1]==='hhRange'))paths.push(['curves','hh']);
    return JSON.stringify(paths);
  }
  const scene=()=>typeof module==='object'&&module.exports?require('./scene-work.js'):globalThis.SceneWork;
  const recipes=()=>typeof module==='object'&&module.exports?require('./work-recipes.js'):globalThis.WorkRecipes;
  const validateStack=work=>models.modelOf(work)===models.sceneModel?scene().assertWork(work):models.assertWork(work);
  function filmLabel(settings,key){
    if(key==='filmGrain')return t('history.edit.grain.label', { value: settings.filmGrain }, '시뮬레이션 입자 {value}');
    if(key==='filmOpacity')return t('history.edit.opacity.label', { value: settings.filmOpacity }, '필름 불투명도 {value}');
    const stock=settings.filmStock==='portra-400'?'Portra 400':settings.filmStock;
    return key==='filmStock'?t('history.edit.changeFilm.label', { stock }, '필름 변경 · {stock}'):t('history.edit.addFilm.label', { stock }, '필름 추가 · {stock}');
  }

  // One JSON document per photo. A deletion remembers its slot relative to
  // the then-current list, so popping in reverse restores the original order.
  class Snapshots {
    constructor(photoId,document={version:1,photoId,snapshots:[],deletedSnapshots:[]}){
      recipes().json(document);
      if(!photoId||document.version!==1||document.photoId!==photoId||!Array.isArray(document.snapshots)||!Array.isArray(document.deletedSnapshots))throw Error(t('history.edit.snapshotFormat.error', null, '스냅샷 형식 또는 사진이 다릅니다.'));
      const ids=new Set();
      for(const item of [...document.snapshots,...document.deletedSnapshots.map(row=>row.item)]){
        if(!item?.id||ids.has(item.id)||typeof item.name!=='string'||!item.name.trim())throw Error(t('history.edit.snapshotInfo.error', null, '스냅샷 정보가 올바르지 않습니다.'));
        ids.add(item.id);recipes().structural(item.work);
      }
      if(document.deletedSnapshots.some(row=>!Number.isSafeInteger(row.index)||row.index<0))throw Error(t('history.edit.snapshotIndex.error', null, '스냅샷 위치 오류'));
      this.document=structuredClone(document);
    }
    get snapshots(){return this.document.snapshots;}
    get deletedSnapshots(){return this.document.deletedSnapshots;}
    create(work,name){
      validateStack(work);recipes().structural(work);
      const item={id:globalThis.crypto.randomUUID(),name:name?.trim()||t('history.edit.snapshot.label', { index: this.snapshots.length+1 }, '스냅샷 {index}'),work:structuredClone(work)};
      this.snapshots.push(item);
      return item;
    }
    find(id){const item=this.snapshots.find(s=>s.id===id);if(!item)throw Error(t('history.edit.missingSnapshot.error', null, '스냅샷을 찾을 수 없습니다.'));return item;}
    rename(id,name){const item=this.find(id);if(!name.trim()||name.trim()===item.name)return false;item.name=name.trim();return true;}
    apply(id,history,target){
      const work=structuredClone(this.find(id).work);
      validateStack(work);
      if(!history)return work;
      if(target.photoId!==this.document.photoId||models.modelOf(target.work)!==models.modelOf(work))throw Error(t('history.edit.differentSource.error', null, '다른 사진 또는 처리 모델입니다.'));
      return history.changeStructure({...target,label:t('history.edit.applySnapshot.label', null, '스냅샷 적용')},work,{snapshot:true});
    }
    delete(id){
      const index=this.snapshots.findIndex(s=>s.id===id);
      if(index<0)return false;
      this.deletedSnapshots.push({index,item:this.snapshots.splice(index,1)[0]});
      return true;
    }
    restore(){
      const entry=this.deletedSnapshots.pop();
      if(!entry)return null;
      this.snapshots.splice(entry.index,0,entry.item);
      return entry.item;
    }
    restoreAll(){const items=[];while(this.deletedSnapshots.length)items.push(this.restore());return items;}
    serialize(){recipes().json(this.document);return JSON.stringify(this.document);}
    static load(photoId,text){return new Snapshots(photoId,JSON.parse(text));}
  }

  function assignStructure(work,state){
    for(const [key,value] of Object.entries(state)){
      if(value===undefined)delete work[key];
      else work[key]=value;
    }
  }
  class History {
    constructor({resolve,limit:historyLimit=limit,clock=()=>performance.now(),changed=()=>{},validateWork=models.assertWork,validateSetting=models.assertExecutable,validateModel=models.assertExecutable}={}){this.resolve=resolve;this.clock=clock;this.changed=changed;this.validateWork=validateWork;this.validateSetting=validateSetting;this.validateModel=validateModel;this.entries=[];this.group=null;this.sourceRedos=[];this.setLimit(historyLimit);}
    setLimit(value){
      if(![50,100,200].includes(value))throw RangeError(t('history.edit.limit.error', null, '이력 한도는 50, 100, 200 중 하나입니다.'));
      this.limit=value;this.boundary();
      for(const list of [this.entries,this.sourceRedos])list.splice(0,Math.max(0,list.length-value));
    }
    push(entry){let evicted=null;this.entries.push(entry);if(this.entries.length>this.limit)evicted=this.entries.shift();return evicted;}
    renameCard(target,name,currentName=target.step.customName||target.step.name||(t('history.edit.defaultCard.label', { id: target.step.id }, '새 작업 {id}'))){
      const {step,work}=target,customName=name.trim().slice(0,80);
      if(!customName||customName===currentName||!work.steps.includes(step))return null;
      const steps=work.steps.map(node=>node===step?{...node,customName}:node);
      return this.changeStructure({...target,label:t('history.edit.rename.label', null, '카드 이름 변경')},{...work,steps});
    }
    resetEffects(target){
      this.boundary();
      const result=this.change(target,models.editState.resetEffects);
      this.boundary();
      return result;
    }
    changeOptics(target,patch,gesture=null){
      const {work}=target,optics=models.editState.normalizeOptics({...work.optics,...patch});
      if(equal(optics,models.editState.normalizeOptics(work.optics)))return null;
      // Retain the first pre-drag state. Validate each subsequent value just
      // like a structural edit, without pushing an undo entry per sample.
      const entry=this.group;
      if(gesture&&gesture===this.opticsGesture&&entry?.work===work&&entry===this.entries.at(-1)&&
        entry.after.optics===work.optics&&entry.after.steps===work.steps&&entry.after.activeId===work.activeId){
        this.validateWork(work);this.validateWork({...work,optics});
        work.optics=entry.after.optics=optics;
        if(equal(optics,models.editState.normalizeOptics(entry.before.optics))){
          this.entries.pop();this.boundary();assignStructure(work,entry.before);
        }
        this.changed(entry);return entry;
      }
      const next=this.changeStructure({...target,label:target.label||t('history.edit.optics.label', null, '광학 보정')},{...work,optics});
      if(gesture){this.group=next;this.opticsGesture=gesture;}
      return next;
    }
    addFilm(target,values){
      const next=scene().filmCandidate(target.work,values);
      return this.changeStructure({...target,label:filmLabel(next.steps.find(s=>s.id===next.activeId).settings)},next);
    }
    valid(entry,steps=entry.work.steps){
      if(entry[replay]&&entry[replay]!==this.sourceRedos.at(-1)?.[replay])return false;
      try{
        if(models.modelOf(entry.work)!==(entry.modelAtEdit ?? models.modelOf(entry.work)))return false;
        this.validateModel(entry.work);
        if(this.resolve&&this.resolve(entry.photoId)!==entry.work)return false;
        if(['source-develop','structure'].includes(entry.kind)){this.validateWork(entry.work);return true;}
        this.validateSetting(entry.settingsTarget||entry.step.settings);
      }catch{return false;}
      const contains=node=>node.settings===entry.settingsTarget||(node.operations||[]).some(contains);
      return steps.some(node=>node===entry.step||node.id===entry.step.id&&node.settings===entry.step.settings)&&(!entry.settingsTarget||contains(entry.step));
    }
    prune(){
      // Validate each patch against the step objects that will be live when
      // undo reaches it. A snapshot temporarily replaces those with clones.
      const steps=new Map(),kept=[];
      for(let i=this.entries.length-1;i>=0;i--){
        const entry=this.entries[i];
        if(!this.valid(entry,steps.get(entry.work)))continue;
        kept.push(entry);
        if(entry.kind==='structure')steps.set(entry.work,entry.before.steps);
      }
      this.entries=kept.reverse();
      if(this.group&&!this.entries.includes(this.group)){if(this.group[rollback])delete this.group[rollback];this.group=null;}
    }
    get size(){this.prune();return this.entries.length;}
    get canUndo(){return this.size>0;}
    boundary(){if(this.group?.[rollback])delete this.group[rollback];this.group=null;this.opticsGesture=null;}
    bindDocument(doc){
      this.documents ||= new WeakMap();if(this.documents.has(doc))return this.documents.get(doc);
      const events=new doc.defaultView.AbortController(),options={capture:true,signal:events.signal};
      for(const type of ['pointerdown','focusin'])doc.addEventListener(type,()=>this.boundary(),options);
      const cleanup=()=>{events.abort();this.documents.delete(doc);};this.documents.set(doc,cleanup);return cleanup;
    }
    invalidate(){this.boundary();this.sourceRedos=[];this.entries=this.entries.filter(entry=>entry.kind!=='structure');this.prune();this.changed();}
    changeStructure(target,candidate,{snapshot=false}={}){
      this.validateWork(target.work);this.validateWork(candidate);if(!snapshot)properties.structure(target.work,candidate);
      const before={steps:target.work.steps,activeId:target.work.activeId,nextId:target.work.nextId},after={steps:candidate.steps,activeId:candidate.activeId,nextId:candidate.nextId};
      const fields=snapshot?new Set([...Object.keys(target.work),...Object.keys(candidate)]):['rawBase','optics'];
      for(const key of fields)if(target.work[key]!==candidate[key]){
        before[key]=target.work[key];after[key]=candidate[key];
      }
      this.boundary();this.sourceRedos=[];assignStructure(target.work,after);const entry={...target,snapshot,kind:'structure',modelAtEdit:models.modelOf(target.work),before,after};this.push(entry);this.changed(entry);return entry;
    }
    change(target,mutate){
      if(target.step?.type==='raw-delta')throw Object.assign(Error(t('history.edit.deltaRgb.error', null, 'RAW delta 카드에 RGB 보정을 적용할 수 없습니다.')),{code:'RAW_DELTA_RGB'});
      this.validateWork(target.work);
      if(target[replay]){
        if(!this.valid(target))return null;
        const entry=this.sourceRedos.at(-1);
        const settings=entry.settingsTarget||entry.step.settings;
        const tx=makeTransactionSnapshot(entry.work,settings);
        let result;
        try{
          result=mutate(settings);
          this.validateSetting(settings);
        }catch(error){
          tx.revert();
          throw error;
        }
        properties.restore(entry[replay]);
        delete entry[replay];
        this.sourceRedos.pop();this.push(entry);this.boundary();this.changed(entry);
        return result;
      }
      this.validateSetting(target.settingsTarget||target.step.settings);
      const settings=target.settingsTarget||target.step.settings;
      const tx=makeTransactionSnapshot(target.work,settings);
      const {before,crop,lut,lutSnap,metadataBefore,revert}=tx;
      let result;
      try{
        result=mutate(settings);
        this.validateSetting(settings);
      }catch(error){
        revert();
        throw error;
      }
      const after=capture(settings),patches=differences(before,after),excluded=!equal(crop,settings.crop)||lut!==settings.lut||lutChanged(settings.lut,lutSnap);
      if(patches.length&&!this.valid(target)){
        revert();
        return null;
      }
      if(excluded)this.boundary();
      if(patches.length){
        const savedRedos=this.sourceRedos;
        this.sourceRedos=[];
        this.prune();const now=this.clock(),signature=groupSignature(patches);let entry=this.group;
        const sameTarget=!!entry&&entry.step===target.step&&entry.settingsTarget===target.settingsTarget&&entry.work===target.work&&entry.photoId===target.photoId;
        const tokenized=target.gesture!=null||entry?.gesture!=null;
        const mergeable=sameTarget&&(tokenized?(target.gesture!=null&&entry.gesture===target.gesture):(entry.signature===signature&&now-entry.at>=0&&now-entry.at<groupMs));
        if(!mergeable){
          if(entry?.[rollback])delete entry[rollback];
          entry={...target,modelAtEdit:models.modelOf(target.work),patches,signature,at:now,metadataBefore};
          const evicted=this.push(entry);
          entry[rollback]={sourceRedos:savedRedos,evicted,beforeSnapshot:before};
        }else{
          if(entry[rollback]?.beforeSnapshot){
            entry.patches=differences(entry[rollback].beforeSnapshot,after);
          }else{
            for(const patch of patches){
              const keyPath=JSON.stringify(patch.path);
              entry.patches=entry.patches.filter(p=>!(p.path.length>patch.path.length&&patch.path.every((seg,i)=>p.path[i]===seg)));
              const existing=entry.patches.find(p=>JSON.stringify(p.path)===keyPath);
              if(existing)existing.after=patch.after;else entry.patches.push(patch);
            }
          }
          entry.at=now;
        }
        if(target.label)entry.label=target.label;
        if(target.step.type==='film-simulation'&&patches[0].path[0].startsWith('film'))entry.label=filmLabel(settings,patches[0].path[0]);
        this.group=entry;
        if(!entry.patches.length||entry.patches.every(patch=>equal(patch.before,patch.after))){
          this.entries.pop();
          const rb=entry[rollback];
          if(rb){
            delete entry[rollback];
            if(rb.evicted)this.entries.unshift(rb.evicted);
            this.sourceRedos=rb.sourceRedos;
          }
          this.group=null;properties.restore(entry.metadataBefore);this.changed();return result;
        }
      }
      if((patches.length||excluded)&&(!this.group||this.entries.includes(this.group)))for(const node of properties.path(target.work,settings))properties.touch(node);
      if(excluded){this.boundary();this.sourceRedos=[];}this.changed(target);return result;
    }
    commitCrop(target,before,defaults){
      const settings=target.step.settings,after=settings.crop;
      // A full turn or a double flip may only have materialized the defaults.
      const normalized=crop=>({...defaults,fit:'cover',flipX:false,...crop});
      if(equal(normalized(before),normalized(after))){settings.crop=before;return false;}
      this.boundary();
      const entry={...target,label:t('history.edit.crop.label', null, '자르기 · 회전'),previousEditKinds:target.step.editKinds,modelAtEdit:models.modelOf(target.work),
        patches:[{path:['crop'],before,after:structuredClone(after)}],
        metadataBefore:properties.capture(properties.path(target.work,settings))};
      this.sourceRedos=[];
      for(const node of properties.path(target.work,settings))properties.touch(node);
      this.push(entry);this.changed(entry);return true;
    }
    peekUndo(){this.prune();return this.entries.at(-1)||null;}
    changeSource(target,value){
      this.validateWork(target.work);this.validateWork({...target.work,sourceDevelop:value});const before=structuredClone(target.work.sourceDevelop),after=structuredClone(value);if(equal(before,after))return null;
      this.boundary();this.sourceRedos=[];if(after===undefined)delete target.work.sourceDevelop;else target.work.sourceDevelop=after;
      const entry={...target,kind:'source-develop',modelAtEdit:models.modelOf(target.work),before,after:structuredClone(after)};this.push(entry);this.changed(entry);return entry;
    }
    redo(){
      const entry=this.sourceRedos.at(-1);
      if(!entry?.patches)return this.peekSourceRedo()?this.redoSource():this.redoStructure();
      return this.change(entry,settings=>{
        for(const patch of entry.patches)restore(settings,patch,'after');
        return entry;
      });
    }
    redoRawDelta(){
      const entry=this.sourceRedos.at(-1);
      return entry?.kind==='structure'?this.redoStructure():null;
    }
    redoStructure(){
      const entry=this.sourceRedos.at(-1);
      if(entry?.kind!=='structure'||!this.valid(entry)||entry.work.steps!==entry.before.steps||entry.work.activeId!==entry.before.activeId)return null;
      this.validateWork({...entry.work,...entry.after});
      this.sourceRedos.pop();assignStructure(entry.work,entry.after);
      this.push(entry);this.boundary();this.changed(entry);return entry;
    }
    peekSourceRedo(){const entry=this.sourceRedos.at(-1);return entry?.kind==='source-develop'&&this.valid(entry)&&equal(entry.work.sourceDevelop,entry.before)?entry:null;}
    redoSource(){const entry=this.peekSourceRedo();if(!entry)return null;this.sourceRedos.pop();if(entry.after===undefined)delete entry.work.sourceDevelop;else entry.work.sourceDevelop=structuredClone(entry.after);this.push(entry);this.boundary();this.changed(entry);return entry;}
    undo(){
      this.prune();this.boundary();
      const entry=this.entries.pop();if(!entry)return null;
      this.sourceRedos.push(entry);
      if(entry.kind==='source-develop'){
        if(entry.before===undefined)delete entry.work.sourceDevelop;
        else entry.work.sourceDevelop=structuredClone(entry.before);
      }else if(entry.kind==='structure'){
        assignStructure(entry.work,entry.before);
      }else{
        const settings=entry.settingsTarget||entry.step.settings;
        entry[replay]=properties.capture(properties.path(entry.work,settings));
        for(const patch of entry.patches.slice().reverse())restore(settings,patch);
        properties.restore(entry.metadataBefore);
      }
      this.changed(entry);return entry;
    }
  }
  return {History,Snapshots,filmLabel,limit,groupMs,keys,capture,differences};
});
