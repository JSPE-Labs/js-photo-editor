(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./color-engine.js').processing:root.AdvancedColorEngine.processing,typeof module==='object'&&module.exports?require('./work-properties.js'):root.WorkProperties);if(typeof module==='object'&&module.exports)module.exports=api;else root.SettingsHistory=api;})(globalThis,function(models,properties){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const limit=100,groupMs=300;
  const keys=['wheelRange','effects','filmStock','filmOpacity','filmGrain','rawProfile','profileMix','brightness','temperature','tint','exposure','contrast','contrastPivot','highlights','shadows','whites','blacks','texture','clarity','dehaze','vibrance','saturation','curves','wheels','colorMixer','masks','effectStrength','lutMix','maskScope','toneModel','balanceModel','curveModel','oklabModel','wheelModel'];
  function equal(a,b){if(Object.is(a,b))return true;if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;const names=Object.keys(a);return names.length===Object.keys(b).length&&names.every(key=>Object.hasOwn(b,key)&&equal(a[key],b[key]));}
  function capture(settings){return Object.fromEntries(keys.filter(key=>Object.hasOwn(settings,key)&&(key!=='rawProfile'||settings.rawProfile?.kind==='look')).map(key=>[key,structuredClone(settings[key])]));}
  function differences(before,after,path=[],out=[]){
    if(equal(before,after))return out;
    const array=Array.isArray(before)||Array.isArray(after);
    const entities=array&&['wheels','masks'].includes(path[0])&&Array.isArray(before)&&Array.isArray(after)&&before.length===after.length&&before.every((v,i)=>v?.id&&v.id===after[i]?.id);
    const atomic=path[0]==='wheelRange'||path.length===2&&['wheels','masks'].includes(path[0]);
    if(!atomic&&before&&after&&typeof before==='object'&&typeof after==='object'&&(!array||entities)){
      for(const key of new Set([...Object.keys(before),...Object.keys(after)]))differences(before[key],after[key],[...path,key],out);
    }else out.push({path,before,after});
    return out;
  }
  function restore(settings,patch,side='before'){let node=settings;for(const key of patch.path.slice(0,-1))node=node[key];const key=patch.path.at(-1);if(patch[side]===undefined)delete node[key];else node[key]=structuredClone(patch[side]);}
  // The workshop spreads an undone entry into change() to replay a slider.
  // An enumerable symbol survives that spread without entering saved Work.
  const replay=Symbol('settings redo');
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
    push(entry){this.entries.push(entry);if(this.entries.length>this.limit)this.entries.shift();}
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
      if(this.group&&!this.entries.includes(this.group))this.group=null;
    }
    get size(){this.prune();return this.entries.length;}
    get canUndo(){return this.size>0;}
    boundary(){this.group=null;this.opticsGesture=null;}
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
        const entry=this.sourceRedos.at(-1),result=mutate(entry.settingsTarget||entry.step.settings);
        properties.restore(entry[replay]);
        delete entry[replay];
        this.sourceRedos.pop();this.push(entry);this.boundary();this.changed(entry);
        return result;
      }
      this.validateSetting(target.settingsTarget||target.step.settings);
      const settings=target.settingsTarget||target.step.settings,before=capture(settings),crop=structuredClone(settings.crop),lut=settings.lut;
      const metadataBefore=properties.capture(properties.path(target.work,settings)),result=mutate(settings),after=capture(settings),patches=differences(before,after),excluded=!equal(crop,settings.crop)||lut!==settings.lut;
      if(excluded)this.boundary();
      if(patches.length&&this.valid(target)){
        this.sourceRedos=[];
        this.prune();const now=this.clock(),signature=groupSignature(patches);let entry=this.group;
        if(!entry||entry.step!==target.step||entry.settingsTarget!==target.settingsTarget||entry.work!==target.work||entry.photoId!==target.photoId||entry.signature!==signature||now-entry.at<0||now-entry.at>=groupMs){
          entry={...target,modelAtEdit:models.modelOf(target.work),patches,signature,at:now,metadataBefore};this.push(entry);
        }else{for(const patch of patches){const existing=entry.patches.find(p=>JSON.stringify(p.path)===JSON.stringify(patch.path));if(existing)existing.after=patch.after;else entry.patches.push(patch);}entry.at=now;}
        if(target.label)entry.label=target.label;
        if(target.step.type==='film-simulation'&&patches[0].path[0].startsWith('film'))entry.label=filmLabel(settings,patches[0].path[0]);
        this.group=entry;
        if(entry.patches.every(patch=>equal(patch.before,patch.after))){this.entries.pop();this.group=null;properties.restore(entry.metadataBefore);this.changed();return result;}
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
