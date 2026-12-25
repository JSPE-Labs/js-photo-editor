(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else root.PhotoCatalog=api;})(globalThis,function(root){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const schema=globalThis.StorageSchema||(typeof module==='object'&&module.exports?require('./storage-schema.js'):null);
  const own=(object,key)=>Object.prototype.hasOwnProperty.call(object,key),clone=value=>structuredClone(value),uuid=()=>root.crypto.randomUUID();
  function fail(message,code='INVALID_CATALOG'){const error=new Error(message);error.code=code;throw error;}
  function id(value){return typeof value==='string'&&value.length>0&&!['__proto__','constructor','prototype'].includes(value);}
  const maxJSONDepth=128; // Work permits96 JSON levels before catalog/backup wrappers.
  function jsonValue(value,depth=0){
    if(depth>maxJSONDepth)fail(t('catalog.model.depthError', null, '카탈로그 중첩이 너무 깊습니다.'));
    if(value===null||typeof value==='string'||typeof value==='boolean')return;
    if(typeof value==='number'&&Number.isFinite(value))return;
    if(Array.isArray(value)){value.forEach(v=>jsonValue(v,depth+1));return;}
    if(value&&Object.getPrototypeOf(value)===Object.prototype){for(const [key,item]of Object.entries(value)){if(!id(key))fail(t('catalog.model.keyError', null, '허용되지 않는 카탈로그 키입니다.'));jsonValue(item,depth+1);}return;}
    fail(t('catalog.model.jsonError', null, '카탈로그는 JSON 데이터만 포함할 수 있습니다.'));
  }
  function names(value){if(typeof value!=='string')fail(t('catalog.model.nameRequired', null, '이름을 입력하세요.'));const name=value.trim().normalize('NFC');if(!name||name.length>100)fail(t('catalog.model.nameLength', null, '이름은 1~100자로 입력하세요.'));return name;}
  function validate(doc){
    jsonValue(doc);if(doc.schemaVersion!==(schema?.currentVersion('catalog')??1))fail(t('catalog.model.versionError', null, '지원하지 않는 카탈로그 버전입니다.'),'UNSUPPORTED_VERSION');
    if(!id(doc.catalogId)||!Number.isSafeInteger(doc.revision)||doc.revision<0||!Array.isArray(doc.assets)||!Array.isArray(doc.tags)||!Array.isArray(doc.collections)||!doc.annotations||Array.isArray(doc.annotations))fail(t('catalog.model.structureError', null, '카탈로그 구조가 올바르지 않습니다.'));
    const unique=(items,key)=>{const ids=new Set();for(const item of items){if(!item||!id(item[key])||ids.has(item[key]))fail(t('catalog.model.idError', null, '카탈로그 ID가 없거나 중복됩니다.'));ids.add(item[key]);}return ids;};
    const assets=unique(doc.assets,'assetId'),tags=unique(doc.tags,'tagId');unique(doc.collections,'collectionId');
    const originals=new Set(assets),indexes=new Map();
    if(doc.virtualCopies!==undefined&&!Array.isArray(doc.virtualCopies))fail(t('catalog.model.copiesError', null, '가상 사본 목록 오류'));
    for(const copy of doc.virtualCopies||[]){
      if(copy?.isVirtualCopy!==true||!id(copy.assetId)||assets.has(copy.assetId)||!id(copy.sourcePhotoId)||
         !originals.has(copy.sourceAssetId)||!Number.isSafeInteger(copy.copyIndex)||copy.copyIndex<1||
         names(copy.copyLabel)!==copy.copyLabel)fail(t('catalog.model.originalError', null, '가상 사본의 원본 또는 번호 오류'));
      const used=indexes.get(copy.sourceAssetId)||new Set();
      if(used.has(copy.copyIndex))fail(t('catalog.model.numberError', null, '가상 사본 번호 중복'));
      used.add(copy.copyIndex);indexes.set(copy.sourceAssetId,used);assets.add(copy.assetId);
    }
    for(const asset of doc.assets){if(!asset.media||typeof asset.media.filename!=='string'||!Array.isArray(asset.locators))fail(t('catalog.model.photoError', null, '사진 정보가 올바르지 않습니다.'));if(asset.identity?.sha256&&!/^[0-9a-f]{64}$/.test(asset.identity.sha256))fail(t('catalog.model.hashError', null, '원본 해시가 올바르지 않습니다.'));for(const locator of asset.locators)if(locator.kind!=='relative-file'||!id(locator.rootId)||typeof locator.relativePath!=='string'||!locator.relativePath||/^(?:[a-z]+:|[\\/])/i.test(locator.relativePath)||locator.relativePath.split(/[\\/]/).includes('..'))fail(t('catalog.model.pathError', null, '사진 위치는 루트 기준 상대 경로여야 합니다.'));}
    for(const tag of doc.tags)if(names(tag.name)!==tag.name)fail(t('catalog.model.tagError', null, '태그 이름이 정규화되지 않았습니다.'));
    for(const [assetId,a]of Object.entries(doc.annotations)){if(!assets.has(assetId)||!a||!['unmarked','pass','fail'].includes(a.review)||!Number.isInteger(a.rating)||a.rating<0||a.rating>5||!Array.isArray(a.tagIds)||a.tagIds.some(t=>!tags.has(t))||new Set(a.tagIds).size!==a.tagIds.length)fail(t('catalog.model.markingError', null, '사진 마킹 값 또는 참조가 올바르지 않습니다.'));}
    for(const c of doc.collections)if(names(c.name)!==c.name||!Array.isArray(c.assetIds)||c.assetIds.some(a=>!assets.has(a))||new Set(c.assetIds).size!==c.assetIds.length)fail(t('catalog.model.collectionError', null, '컬렉션 값 또는 참조가 올바르지 않습니다.'));
    return doc;
  }
  function isLegacyDemoSeed(asset){
    if(!asset||typeof asset.assetId!=='string'||!asset.assetId.startsWith('jspe-seed:'))return false;
    const seedKey=asset.identity?.seedKey;
    if(typeof seedKey!=='string'||!/^(photo|raw-default|demo)-\d{3}$/.test(seedKey))return false;
    if(asset.assetId!==`jspe-seed:${seedKey}`)return false;
    if(asset.jspeLibrary?.direct)return false;
    if(asset.identity?.sha256)return false;
    if(asset.fileHandle||asset.sourcePath)return false;
    const locators=Array.isArray(asset.locators)?asset.locators:[];
    if(locators.some(loc=>loc?.rootId&&loc.rootId!=='seed-library'))return false;
    return true;
  }
  function create(catalogId=uuid()){return {schemaVersion:schema?.currentVersion('catalog')??1,catalogId,revision:0,assets:[],annotations:{},tags:[],collections:[],extensions:{}};}
  function register(doc,photo,{sha256,assetId=uuid(),seed=false}={}){
    if(photo.isVirtualCopy)fail(t('catalog.model.registerCopy', null, '가상 사본을 별도 원본으로 등록할 수 없습니다.'));
    const seedKey=seed?photo.id:null;
    let asset=doc.assets.find(a=>seedKey&&a.identity?.seedKey===seedKey||sha256&&a.identity?.sha256===sha256);
    if(asset)return asset.assetId;
    const media={filename:photo.filename,format:photo.format||photo.filename.split('.').pop().toUpperCase()};
    const width=photo.originalWidth??(!photo.rawIdentity&&!photo.defaultRaw?photo.width:undefined),height=photo.originalHeight??(!photo.rawIdentity&&!photo.defaultRaw?photo.height:undefined);
    if(Number.isInteger(width)&&width>0)media.originalWidth=width;if(Number.isInteger(height)&&height>0)media.originalHeight=height;
    asset={assetId:seedKey?`jspe-seed:${seedKey}`:assetId,media,identity:{...(seedKey?{seedKey}:{}),...(sha256?{sha256}:{})},locators:[{kind:'relative-file',rootId:seed?'seed-library':'user-files',relativePath:[photo.folder,photo.filename].filter(Boolean).join('/')}]};
    if(doc.assets.some(a=>a.assetId===asset.assetId))fail(t('catalog.model.duplicatePhoto', null, '사진 ID가 중복됩니다.'));doc.assets.push(asset);return asset.assetId;
  }
  function sourceAssetId(doc,assetId){
    return doc.virtualCopies?.find(copy=>copy.assetId===assetId)?.sourceAssetId??assetId;
  }
  function listVirtualCopies(doc,assetId){
    const source=sourceAssetId(doc,assetId);
    return clone((doc.virtualCopies||[]).filter(c=>assetId===undefined||c.sourceAssetId===source));
  }
  function createVirtualCopy(doc,assetId,{copyId=uuid(),sourcePhotoId,record}={}){
    const original=sourceAssetId(doc,assetId),source=doc.assets.find(a=>a.assetId===original);
    if(!source||!id(copyId)||doc.assets.some(a=>a.assetId===copyId)||doc.virtualCopies?.some(c=>c.assetId===copyId))fail(t('catalog.model.copyIdError', null, '가상 사본 ID 또는 원본 오류'));
    const siblings=listVirtualCopies(doc,original);
    const copyIndex=siblings.reduce((n,c)=>Math.max(n,c.copyIndex),0)+1;
    const recipes=root.WorkRecipes||(typeof module==='object'&&module.exports?require('./work-recipes.js'):null);
    const saved=record??recipes.get(doc,assetId);
    const copy=schema.virtualCopy({assetId:copyId,sourceAssetId:original,copyIndex,
      sourcePhotoId:siblings[0]?.sourcePhotoId||sourcePhotoId||source.identity?.seedKey||saved?.source.photoId||original});
    if(!id(copy.sourcePhotoId)||!Number.isSafeInteger(copyIndex))fail(t('catalog.model.copyError', null, '가상 사본 정보 오류'));
    if(saved){
      const fork=recipes.read(saved);
      fork.source.photoId=copyId;
      // The recipe key is the copy. Source identity and RAW payload keys
      // always refer to the original, including copies of copies.
      const next={...doc,virtualCopies:[...(doc.virtualCopies||[]),copy]};
      recipes.put(next,copyId,fork);
      doc.extensions=next.extensions;
    }
    (doc.virtualCopies??=[]).push(copy);
    doc.annotations[copyId]=annotation(doc,assetId);
    validate(doc);
    return clone(copy);
  }
  function deletePhoto(doc,assetId){
    const original=doc.assets.some(a=>a.assetId===assetId);
    if(!original&&!doc.virtualCopies?.some(c=>c.assetId===assetId))return [];
    const removed=new Set([assetId]);
    if(original)for(const copy of listVirtualCopies(doc,assetId))removed.add(copy.assetId);
    const records=doc.extensions?.workRecipes;
    if(records){
      schema.assertVersion('work-recipe',records);
      if(records.version!==1)fail(t('catalog.model.workVersion', null, '작업 저장 버전을 확인하세요.'));
      for(const key of removed)if(records.items[key])schema.assertVersion('work-recipe',records.items[key]);
    }
    doc.assets=doc.assets.filter(a=>!removed.has(a.assetId));
    if(doc.virtualCopies)doc.virtualCopies=doc.virtualCopies.filter(c=>!removed.has(c.assetId));
    for(const key of removed){
      delete doc.annotations[key];
      if(records)delete records.items[key];
    }
    for(const c of doc.collections)c.assetIds=c.assetIds.filter(key=>!removed.has(key));
    validate(doc);
    return [...removed];
  }
  function deleteVirtualCopy(doc,assetId){
    if(!doc.virtualCopies?.some(c=>c.assetId===assetId))fail(t('catalog.model.deleteError', null, '가상 사본만 삭제할 수 있습니다.'));
    return deletePhoto(doc,assetId);
  }
  function annotation(doc,assetId){return clone(own(doc.annotations,assetId)?doc.annotations[assetId]:{review:'unmarked',rating:0,tagIds:[]});}
  function patchMany(doc,assetIds,changes){
    const ids=new Set(assetIds),known=new Set([...doc.assets,...(doc.virtualCopies||[])].map(asset=>asset.assetId));
    if(!ids.size||[...ids].some(id=>!known.has(id)))fail(t('catalog.model.missingPhoto', null, '사진을 찾을 수 없습니다.'));
    if(Object.keys(changes).some(k=>!['review','rating','tagIds','colorLabel'].includes(k)))fail(t('catalog.model.patchError', null, '알 수 없는 마킹 변경입니다.'));
    if(own(changes,'colorLabel')&&!['','red','yellow','green','blue','purple'].includes(changes.colorLabel))fail(t('catalog.model.colorError', null, '지원하지 않는 색상 라벨입니다.'));
    const updatedAt=new Date().toISOString();
    for(const assetId of ids)doc.annotations[assetId]={...annotation(doc,assetId),...clone(changes),updatedAt};
    validate(doc);
  }
  function patch(doc,assetId,changes){
    patchMany(doc,[assetId],changes);
    return doc.annotations[assetId];
  }
  function addTag(doc,assetId,value,tagId=uuid()){
    const name=names(value),existing=doc.tags.find(t=>t.name.toLowerCase()===name.toLowerCase());
    const tag=existing||{tagId,name};if(!existing)doc.tags.push(tag);
    const a=annotation(doc,assetId);return patch(doc,assetId,{tagIds:[...new Set([...a.tagIds,tag.tagId])]});
  }
  function collection(doc,collectionId,name,assetIds){
    let item=doc.collections.find(c=>c.collectionId===collectionId);if(!item){item={collectionId,name:names(name),assetIds:[]};doc.collections.push(item);}item.assetIds=[...new Set([...item.assetIds,...assetIds])];validate(doc);return item;
  }
  function loadWithMeta(raw){
    if(!schema)return {value:legacyLoad(raw),migrated:Array.isArray(raw)||typeof raw==='string'};
    return schema.migrate('catalog',raw,{validate});
  }
  function load(value){
    try{return loadWithMeta(value).value;}
    catch(error){
      // Preserve the standalone text importer's historical recovery code.
      if(!root.StorageSchema&&typeof value==='string'&&error.code==='FUTURE_SCHEMA_VERSION')
        throw Object.assign(Error(error.message,{cause:error}),{code:'UNSUPPORTED_VERSION'});
      throw error;
    }
  }
  function legacyLoad(value){const input=typeof value==='string'?JSON.parse(value):clone(value);if(Array.isArray(input)){const doc=create();for(const photo of input)register(doc,photo,{seed:true});return validate(doc);}return validate(input);}
  function serialize(doc){return JSON.stringify(validate(doc),null,2);}
  return {createVirtualCopy,listVirtualCopies,deleteVirtualCopy,deletePhoto,sourceAssetId,isLegacyDemoSeed,create,validate,load,loadWithMeta,serialize,register,annotation,patch,patchMany,addTag,collection,names};
});
