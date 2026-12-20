(function(root,factory){const node=typeof module==='object'&&module.exports,api=factory(node?require('./work-recipes.js'):root.WorkRecipes,node?require('./scene-work.js'):root.SceneWork,node?require('./raw-delta-work.js'):root.RawDeltaWork);root.WorkProfileCompatibility=api;if(node)module.exports=api;})(globalThis,function(R,S,D){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const policy='sony-ilce6600-source-policy-v1',backupKey='workProfileBackups';
  const decoder={id:'libraw-scene-unpack',version:'libraw-0.22.1-scene-black-v1-sha256-f9e34a217f84b24ee7e7c7ca2dbee1a172ebe67e90afb4f0560aa914f8b4cfd8'};
  // Only documented source-policy changes with unchanged unpack/sensor basis.
  const familyReceiptSHA='7531d224a8a94c14c16616bfc3d34f6015cac3203dcd6cb16ab412fe05d39586';
  const minWBVersion='sony-ilce6600-float-ahd-min-wb-v1',minWBPolicy='sony-ilce6600-minwb-current-source-policy-v1';
  const minWBReceiptSHA='d33ebd50f8333ed3485c1e54602e6819c4fd912b93a93339fcb5f61659277617';
  const versions=[2,3,4,5,6].map(v=>'sony-ilce6600-float-ahd-local-highlight-v'+v);
  // JSON object order is immaterial. Decoder extensions still need a new pin.
  const pinned=value=>value?.id===decoder.id&&value.version===decoder.version&&Object.keys(value).length===2;
  const fail=(code,message,detail)=>Object.assign(Error(message),{code,...(detail?{profileCompatibility:detail}:{})});
  function classify(saved,color){
    const from=saved?.source?.processing,to={profile:color?.profile,decoder:color?.decoder},detail={from:structuredClone(from||null),to:structuredClone(to)};
    if(!from)return {required:false};
    if(R.same(from.profile,to.profile)&&R.same(from.decoder,to.decoder))return {required:false};
    if(from.profile?.id!=='sony-ilce6600-rgb-cam'||to.profile?.id!==from.profile.id)throw fail('WORK_PROFILE_UNSUPPORTED',t('storage.profile.camera.error', null, '서로 다른 카메라 profile은 자동 변환하지 않습니다. 원문 편집 내역을 보존했습니다.'),detail);
    if(!pinned(from.decoder)||!pinned(to.decoder))throw fail('WORK_PROFILE_DECODER',t('storage.profile.decoder.error', null, 'decoder 버전 또는 센서 해석이 달라 자동 변환하지 않습니다. 원본과 편집 내역 사본을 보존하세요.'),detail);
    if(from.profile.version===to.profile.version)return {required:false};
    const a=versions.indexOf(from.profile.version),b=versions.indexOf(to.profile.version);
    if(from.profile.version===minWBVersion&&to.profile.version===versions.at(-1))return {required:true,policy:minWBPolicy,basisReceiptSHA:minWBReceiptSHA,...detail};
    if(a<0||b<0||b<=a)throw fail('WORK_PROFILE_UNSUPPORTED',t('storage.profile.transition.error', { from: from.profile.version, to: to.profile.version }, '아직 지원하지 않는 profile 전환입니다: {from} → {to}. 지원 버전의 앱에서 다시 시도하세요. 원문 편집 내역은 보존됩니다.'),detail);
    return {required:true,policy,...detail};
  }
  async function digest(text){const crypto=globalThis.crypto||(typeof require==='function'?require('node:crypto').webcrypto:null);const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');}
  // A conservative observation, never permission to drop cards or extensions.
  function inspectWork(work){
    S.assertWork(work);const reasons=new Set(),neutral=S.create().steps[0].settings;
    if(S.sourceWB.key(work.sourceDevelop)!==S.sourceWB.key(undefined))reasons.add('source-white-balance');
    if(D.has(work))reasons.add('raw-delta-reference');
    if(!R.same(R.normalizeOptics(work.optics),R.opticsDefaults))reasons.add('optics');
    if(Object.keys(work).some(k=>!['processingModel','activeId','nextId','steps','editIntent','sourceDevelop','optics'].includes(k)))reasons.add('unknown-work-extension');
    const visit=step=>{
      if(Object.keys(step).some(k=>!['id','name','settings','icons','editKinds','properties','enabled','operations','type','rawDelta'].includes(k)))reasons.add('unknown-card-extension');
      if(step.type==='film-simulation')reasons.add('film-simulation');
      else if(step.type!==undefined&&step.type!==D.type)reasons.add('unknown-card-type');
      for(const [key,value]of Object.entries(step.settings))if(!R.same(value,neutral[key]))reasons.add(['masks','maskScope','crop','lut'].includes(key)?key:'settings');
      for(const child of step.operations||[])visit(child);
    };for(const step of work.steps)visit(step);
    return {neutral:reasons.size===0,reasons:[...reasons],retainedCards:work.steps.length};
  }
  async function candidate(doc,assetId,saved,work,source,{fileIdentity,now=new Date().toISOString()}={}){
    const plan=classify(saved,source.colorContract);
    R.read(saved);S.assertWork(work);
    if(saved.source.kind!=='raw'||work.processingModel!==S.model||source.processingModel!==S.model||source.colorContract.processingModel!==S.model||source.id!==saved.source.photoId||source.colorContract.sourceId!==source.id||source.colorContract.sourceGeneration!==source.generation||!Number.isSafeInteger(source.generation)||source.generation<1||!(source.metrics?.retainedBytes>0))throw fail('WORK_PROFILE_SOURCE',t('storage.profile.source.error', null, 'scene RAW 원본 현상 결과가 저장 원본과 일치하지 않습니다.'));
    const originalId=doc.virtualCopies?.find(c=>c.assetId===assetId)?.sourceAssetId??assetId;
    if(['__proto__','constructor','prototype'].includes(assetId)||saved.source.identity.assetId!==originalId||!/^[a-f0-9]{64}$/.test(saved.source.identity.sha256||''))throw fail('WORK_PROFILE_IDENTITY',t('storage.profile.hash.error', null, '저장 원본의 SHA256이 없어 안전하게 변환할 수 없습니다. 원문 사본과 올바른 원본을 확인하세요.'));
    R.verifySource(saved,fileIdentity);
    if(![saved.source.width,saved.source.height].every(v=>Number.isSafeInteger(v)&&v>0)||saved.source.width!==source.width||saved.source.height!==source.height)throw fail('WORK_PROFILE_GEOMETRY',t('storage.profile.dimensions.error', null, '원본 active 치수 또는 방향이 달라 변환하지 않습니다.'));
    if(S.sourceWB.key(work.sourceDevelop)!==S.sourceWB.key(source.sourceDevelop)||D.key(D.project(work))!==D.key(source.sourceDevelop))throw fail('WORK_PROFILE_BASIS',t('storage.profile.whiteBalance.error', null, '화이트밸런스 또는 RAW delta 참조가 달라 변환하지 않습니다.'));
    if(D.has(work))D.assertSource(work,{...saved.source,width:source.width,height:source.height});
    if(!plan.required)return null;
    const transitionPolicy=plan.policy,receiptSHA=plan.basisReceiptSHA||familyReceiptSHA,workState=inspectWork(work);
    const originalJSON=JSON.stringify(saved),backupId=await digest(originalJSON),draft=structuredClone(doc),data=draft.extensions?.[backupKey];
    if(data!==undefined&&(data?.version!==1||!data.items||typeof data.items!=='object'||Array.isArray(data.items)))throw fail('WORK_PROFILE_BACKUP_VERSION',t('storage.profile.backupFormat.error', null, '알 수 없는 profile 백업 형식입니다. 원문을 덮어쓰지 않습니다.'));
    const previous=saved.profileCompatibility;if(previous!==undefined&&(previous?.version!==1||!Array.isArray(previous.backupIds)))throw fail('WORK_PROFILE_BACKUP_VERSION',t('storage.profile.migration.error', null, '알 수 없는 profile 이관 기록입니다. 원문을 덮어쓰지 않습니다.'));
    const processing={...structuredClone(saved.source.processing),...structuredClone(plan.to),profile:{...structuredClone(saved.source.processing.profile),...structuredClone(plan.to.profile)}};
    // A card can be toggled while opening the source. Preserve the original
    // backup and WB representation, but use the live graph's storage version.
    const record={...structuredClone(saved),...R.recordState(work,saved),work:structuredClone(work),source:{...structuredClone(saved.source),processing},profileCompatibility:{...structuredClone(previous),version:1,policy:transitionPolicy,familyReceiptSHA:receiptSHA,backupIds:[...new Set([...(previous?.backupIds||[]),backupId])],lastTransition:{from:plan.from,to:plan.to,at:now,appearance:'current-source-policy',workState}}};
    R.read(record);R.verifyProcessing(record,source.colorContract);
    draft.extensions ||= {};draft.extensions[backupKey]=data||{version:1,items:{}};const items=draft.extensions[backupKey].items;if(!Object.hasOwn(items,assetId))items[assetId]={};if(!items[assetId]||typeof items[assetId]!=='object'||Array.isArray(items[assetId]))throw fail('WORK_PROFILE_BACKUP_VERSION',t('storage.profile.existingBackup.error', null, '기존 profile 백업 항목을 덮어쓰지 않습니다.'));
    if(!Object.hasOwn(items[assetId],backupId))items[assetId][backupId]={version:1,policy:transitionPolicy,familyReceiptSHA:receiptSHA,at:now,from:plan.from,to:plan.to,originalJSON,record:structuredClone(saved)};
    else if(items[assetId][backupId]?.version!==1||items[assetId][backupId].policy!==transitionPolicy||items[assetId][backupId].originalJSON!==originalJSON||JSON.stringify(items[assetId][backupId].record)!==originalJSON)throw fail('WORK_PROFILE_BACKUP_HASH',t('storage.profile.backupHash.error', null, '원문 백업 hash가 일치하지 않습니다.'));
    R.put(draft,assetId,record);
    return {document:draft,record,backupId,policy:transitionPolicy,from:plan.from,to:plan.to};
  }
  return Object.freeze({policy,backupKey,familyReceiptSHA,minWBVersion,minWBPolicy,minWBReceiptSHA,decoder:Object.freeze(decoder),versions:Object.freeze(versions),classify,inspectWork,candidate,digest});
});
