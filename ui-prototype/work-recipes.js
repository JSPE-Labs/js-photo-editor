(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./color-engine.js'):root.AdvancedColorEngine,typeof module==='object'&&module.exports?require('./scene-work.js'):root.SceneWork,typeof module==='object'&&module.exports?require('./raw-delta-work.js'):root.RawDeltaWork);root.WorkRecipes=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(E,Scene,Delta){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const schema=globalThis.StorageSchema||(typeof module==='object'&&module.exports?require('./storage-schema.js'):null);
  const key='workRecipes',fail=(code,message)=>Object.assign(Error(message),{code});
  function json(value,depth=0){
    if(depth>96)throw fail('WORK_STORAGE_INVALID',t('storage.recipe.depth.error', null, '작업 중첩이 너무 깊습니다.'));
    if(value===null||typeof value==='string'||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return;
    if(Array.isArray(value)){for(const item of value)json(item,depth+1);return;}
    if(value&&Object.getPrototypeOf(value)===Object.prototype){for(const [name,item]of Object.entries(value)){if(['__proto__','constructor','prototype'].includes(name))throw fail('WORK_STORAGE_INVALID',t('storage.recipe.property.error', null, '허용하지 않는 작업 키입니다.'));json(item,depth+1);}return;}
    throw fail('WORK_RUNTIME_DATA',t('storage.recipe.json.error', null, '작업에는 JSON 레시피만 저장할 수 있습니다. File·GPU buffer·frame/cache는 저장하지 않습니다.'));
  }
  function structural(work){
    json(work);if(!work||!Array.isArray(work.steps)||!work.steps.length||!Number.isSafeInteger(work.activeId)||!Number.isSafeInteger(work.nextId))throw fail('WORK_STORAGE_INVALID',t('storage.recipe.structure.error', null, '작업 카드/선택 구조가 올바르지 않습니다.'));
    const ids=new Set();for(const step of work.steps){if(!step||!Number.isSafeInteger(step.id)||ids.has(step.id)||!step.settings||typeof step.settings!=='object')throw fail('WORK_STORAGE_INVALID',t('storage.recipe.card.error', null, '카드 ID/설정이 올바르지 않습니다.'));ids.add(step.id);}
    if(!ids.has(work.activeId)||work.nextId<=Math.max(...ids))throw fail('WORK_STORAGE_INVALID',t('storage.recipe.selection.error', null, '선택/다음 카드 ID가 올바르지 않습니다.'));
    // Delta traversal also visits disabled and nested operations.
    function checkOperations(step){
      if(!step||typeof step!=='object'||Array.isArray(step)||step.operations!==undefined&&!Array.isArray(step.operations))throw fail('WORK_STORAGE_INVALID',t('storage.recipe.operations.error', null, '작업 연산 구조가 올바르지 않습니다.'));
      for(const child of step.operations||[])checkOperations(child);
    }
    work.steps.forEach(checkOperations);
    for(const name of ['frame','preview','cache','gpu','device','sourceFile'])if(Object.hasOwn(work,name))throw fail('WORK_RUNTIME_DATA',t('storage.recipe.runtime.error', { field: name }, '런타임 {field}는 레시피 정본에 저장하지 않습니다.'));return work;
  }
  function sourceShape(source){json(source);if(!source||source.version!==undefined&&source.version!==1||!['raw','jpeg'].includes(source.kind)||typeof source.photoId!=='string'||!source.photoId||typeof source.filename!=='string'||!source.filename||typeof source.identity?.assetId!=='string'||!source.identity.assetId)throw fail('WORK_SOURCE_INVALID',t('storage.recipe.sourceFormat.error', null, '원본 식별 정보의 형식/버전을 읽을 수 없습니다.'));if(source.identity.sha256&&!/^[a-f0-9]{64}$/.test(source.identity.sha256))throw fail('WORK_SOURCE_INVALID',t('storage.recipe.sourceHash.error', null, '원본 해시가 올바르지 않습니다.'));return source;}
  function hasCardState(work){const visit=step=>!!step&&typeof step==='object'&&(Object.hasOwn(step,'enabled')||(Array.isArray(step.operations)?step.operations:[]).some(visit));return work?.processingModel===Scene.model&&(work.steps||[]).some(visit);}
  function automatic(work){work.editIntent={version:1,origin:'automatic-default',userModified:false};return work;}
  function markEdited(work){if(work.editIntent!==undefined&&work.editIntent?.version!==1)return false;work.editIntent={...work.editIntent,version:1,origin:work.editIntent?.origin||'user-work',userModified:true};return true;}
  const factoryDefault=E.processing.createWork(E.createSettings);delete factoryDefault.processingModel;delete factoryDefault.steps[0].settings.processingModel;
  function exact(a,b){if(Object.is(a,b))return true;if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b)||Array.isArray(a)&&a.length!==b.length)return false;const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&exact(a[k],b[k]));}
  function pristineLegacy(work,record=null){
    try{
      if(E.processing.modelOf(work)!==E.processing.legacyModel||!Array.isArray(work.steps)||work.steps.length!==1||work.activeId!==1||work.nextId!==2||work.steps[0]?.id!==1)return false;
      const intent=work.editIntent;if(intent!==undefined&&(!intent||intent.version!==1||intent.origin!=='automatic-default'||intent.userModified!==false||Object.keys(intent).some(k=>!['version','origin','userModified'].includes(k))))return false;
      if(record&&(record.version!==1||record.schemaVersion!==undefined&&record.schemaVersion!==1||record.extensions!==undefined&&!exact(record.extensions,{})||Object.keys(record).some(k=>!['version','schemaVersion','extensions','work','source'].includes(k))||!pristineLegacy(record.work)))return false;
      if(E.processing.modelOf(work.steps[0].settings)!==E.processing.legacyModel)return false;
      const {editIntent,processingModel,...value}=work,{processingModel:cardModel,...settings}=work.steps[0].settings,step={...work.steps[0],settings};if(Object.hasOwn(step,'properties')){const p=step.properties;if(!intent||p?.version!==1||Object.keys(p).some(k=>!['version','createdAt','modifiedAt'].includes(k))||typeof p.createdAt!=='string'||p.createdAt!==p.modifiedAt||!Number.isFinite(Date.parse(p.createdAt))||new Date(p.createdAt).toISOString()!==p.createdAt)return false;delete step.properties;}value.steps=[step];
      if(value.optics===undefined)value.optics=E.editState.normalizeOptics();
      if(settings.wheelRange===undefined)settings.wheelRange={...E.editState.wheelDefaults};
      if(settings.effects===undefined)settings.effects={...E.editState.effectDefaults};
      return exact(value,factoryDefault);

    }catch{return false;}
  }
  function recordState(work,old){
    const modern=hasCardState(work)||old.version===2||old.version===3,rawDelta=Delta.has(work)||old.version===3;
    return {version:rawDelta?3:modern?2:1,...(modern||rawDelta?{cardStateVersion:1}:{}),...(rawDelta?{rawDeltaStateVersion:1}:{})};
  }
  function record(work,source,previous){
    // Normalize optional UI fields before the strict JSON-only guard.
    if(work&&typeof work==='object'&&[undefined,Scene.model,E.processing.legacyModel].includes(work.processingModel)){
      if(work.optics!=null&&Object.getPrototypeOf(work.optics)!==Object.prototype)throw fail('WORK_EDIT_INVALID',t('storage.recipe.optics.error', null, '광학 보정 값 오류'));
      if(Object.getPrototypeOf(work)!==Object.prototype)throw fail('WORK_RUNTIME_DATA',t('storage.recipe.object.error', null, '작업은 JSON 객체여야 합니다.'));
      work={...work,optics:E.editState.normalizeOptics(work.optics)};
    }
    structural(work);sourceShape(source);if(Delta.has(work))Delta.assertSource(work,source);const stored=structuredClone(work);schema?.normalizeWork(stored);if(stored.processingModel===Scene.model&&stored.sourceDevelop?.whiteBalance?.version===Scene.sourceWB.version)try{stored.sourceDevelop=Scene.sourceWB.normalize(stored.sourceDevelop);}catch{/* Preserve invalid/unknown JSON for explicit execution refusal. */}const old=previous?read(previous):{};
    const envelope=previous?old:schema?{schemaVersion:schema.currentVersion('work-recipe'),extensions:{}}:{};
    const descriptor=schema&&old.source?schema.mergePreservingUnknown(old.source,source):structuredClone(source);
    return {...envelope,...recordState(work,old),work:stored,source:descriptor};
  }
  function store(doc){const data=doc.extensions?.[key];if(data===undefined)return null;schema?.assertVersion('work-recipe',data);if(data?.version!==1||!data.items||typeof data.items!=='object'||Array.isArray(data.items))throw fail('WORK_VERSION_UNSUPPORTED',t('storage.recipe.unsupported.error', null, '저장된 Work 형식은 현재 버전에서 수정할 수 없습니다. 원본 데이터는 보존됩니다.'));return data;}
  function get(doc,assetId){const value=store(doc)?.items[assetId];if(value===undefined)return null;return structuredClone(value);}
  function read(value){
    if(schema)value=schema.migrate('work-recipe',value).value;
    if(![1,2,3].includes(value?.version)||[2,3].includes(value.version)&&value.cardStateVersion!==1||value.version===3&&value.rawDeltaStateVersion!==1)throw fail('WORK_VERSION_UNSUPPORTED',t('storage.recipe.newer.error', null, '더 새로운 Work 저장 형식입니다. 데이터는 보존됩니다.'));json(value);structural(value.work);sourceShape(value.source);if(value.version!==3&&Delta.has(value.work))throw fail('WORK_VERSION_UNSUPPORTED',t('storage.recipe.deltaVersion.error', null, 'RAW delta에는 version3 저장 형식이 필요합니다.'));if(value.version===1&&hasCardState(value.work))throw fail('WORK_VERSION_UNSUPPORTED',t('storage.recipe.sceneEnabled.error', null, '버전 없는 scene 카드 사용 상태를 자동 재해석하지 않습니다.'));return schema?value:structuredClone(value);
  }
  function status(value){try{const saved=read(value);if(Delta.has(saved.work))Delta.assertSource(saved.work,saved.source);const model=E.processing.modelOf(saved.work);if(model===Scene.model)Scene.assertWork(saved.work);else E.processing.assertWork(saved.work);return {supported:true,model,reason:''};}catch(error){return {supported:false,code:error.code,reason:error.message};}}
  function put(doc,assetId,value){let saved=read(value);
    const data=store(doc),previous=data?.items[assetId];
    if(previous!==undefined){
      const old=read(previous);
      saved={...old,...saved};
      if(schema&&old.extensions)saved.extensions=schema.mergePreservingUnknown(old.extensions,saved.extensions);
    }
    const copy=doc.virtualCopies?.find(c=>c.assetId===assetId);
    const original=copy?.sourceAssetId??assetId;
    if(copy&&saved.source.photoId!==assetId)throw fail('WORK_SOURCE_INVALID',t('storage.recipe.copyId.error', null, '가상 사본 ID가 다릅니다.'));
    const asset=doc.assets.find(a=>a.assetId===original);if(!asset)throw fail('WORK_SOURCE_INVALID',t('storage.recipe.missingSource.error', null, '카탈로그 원본을 찾지 못했습니다.'));if(saved.source.identity.assetId!==original)throw fail('WORK_SOURCE_INVALID',t('storage.recipe.sourceId.error', null, '작업의 원본 ID가 다릅니다.'));const sha=saved.source.identity.sha256;if(sha&&asset.identity?.sha256&&sha!==asset.identity.sha256)throw fail('WORK_SOURCE_MISMATCH',t('storage.recipe.hashMismatch.error', null, '기존 원본과 해시가 다릅니다.'));if(sha)asset.identity={...asset.identity,sha256:sha};doc.extensions ||= {};doc.extensions[key]=data||{version:1,items:{}};doc.extensions[key].items[assetId]=saved;return saved;}
  function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
  function fileIdentity(file,sha256){return {filename:file.name,size:file.size,lastModified:file.lastModified,sha256};}
  function verifySource(saved,identity){const expected=saved.source.identity;if(expected.sha256){if(expected.sha256!==identity?.sha256)throw fail('WORK_SOURCE_MISMATCH',t('storage.recipe.fileMismatch.error', null, '선택한 파일이 저장된 원본과 다릅니다. 기존 레시피는 유지됩니다.'));}else if(saved.source.filename!==identity?.filename||expected.size!==undefined&&expected.size!==identity.size)throw fail('WORK_SOURCE_MISMATCH',t('storage.recipe.metadataMismatch.error', null, '원본 이름/크기가 다릅니다. 기존 레시피는 유지됩니다.'));return true;}
  function verifyProcessing(saved,color){const expected=saved.source.processing;if(!expected)return;if(color?.processingModel===E.processing.legacyModel&&(color.rawNRConsumer!==undefined||color.rawDeltaKey)&&expected.legacyNRConsumer!==undefined&&!same(expected.legacyNRConsumer,color.rawNRConsumer))throw fail('WORK_SOURCE_VERSION',t('storage.recipe.legacyVersion.error', null, '저장 당시 legacy NR 원본 처리 버전과 다릅니다. 이전 결과를 유지합니다.'));for(const name of ['profile','decoder']){const item=expected[name];if(item?.id&&item.version!==null&&item.version!==undefined&&(item.id!==color?.[name]?.id||item.version!==color?.[name]?.version))throw fail('WORK_SOURCE_VERSION',t('storage.recipe.sourceVersion.error', { component: name }, '저장 당시 {component} 버전과 다릅니다. 레시피를 자동 재해석하지 않습니다.'));}}
  return {...E.editState,upgradeHueCurve:curves=>globalThis.SceneColor.oklab.hueAxis.upgrade(curves),previewWork:Scene.previewWork,previewChain:Scene.previewChain,key,json,structural,hasCardState,automatic,markEdited,pristineLegacy,recordState,record,store,get,read,status,put,same,fileIdentity,verifySource,verifyProcessing};
});
