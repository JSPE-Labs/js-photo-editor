(function(root,factory){const library=factory(typeof module==='object'&&module.exports?require('./color-engine.js').processing:root.AdvancedColorEngine?.processing);if(typeof module==='object'&&module.exports)module.exports=library;else root.PresetLibrary=library;})(typeof globalThis==='object'?globalThis:this,function(models){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const schema=globalThis.StorageSchema||(typeof module==='object'&&module.exports?require('./storage-schema.js'):null);
  function opaqueDocumentFields(value){const {version,processing,colorModelVersion,cardStateVersion,folders,presets,...opaque}=value;return opaque;}
  function load(saved, fallback = []) {
    const input=saved===null?fallback:saved;
    const data=schema?schema.migrate('presets',input).value:structuredClone(input);
    const legacy=Array.isArray(data);
    const presets = legacy ? data : data?.presets;
    if (!Array.isArray(presets) || !presets.every(p => typeof p.name === 'string' && Array.isArray(p.items) && p.items.length && p.items.every(s => s.settings))) throw new Error(t('presetLib.load.dataError', null, '프리셋 데이터를 읽지 못했습니다.'));
    const folders = legacy ? [{ id: 'folder-initial', name: t('presetLib.folder.initial', null, '내 프리셋'), collapsed: false }] : data?.folders;
    if ((!legacy && ![2,3,4,5].includes(data?.version)) || data?.version===3 && data.processing!=='mask-v2' || [4,5].includes(data?.version) && (data.colorModelVersion!==1 || data.processing!==undefined && data.processing!=='mask-v2') || data?.version===5&&data.cardStateVersion!==1 || !Array.isArray(folders) || !folders.every(f => typeof f.id === 'string' && f.id && typeof f.name === 'string' && f.name.trim()) || new Set(folders.map(f => f.id)).size !== folders.length) throw new Error(t('presetLib.load.versionError', null, '프리셋 폴더 또는 처리 버전을 읽지 못했습니다.'));
    if(presets.some(p=>p.items.some(function visit(n){return n.type==='raw-delta'||n.rawDelta!==undefined||(n.operations||[]).some(visit);})))throw Error(t('presetLib.load.rawError', null, 'RAW delta는 해당 원본 전용입니다. 프리셋으로 다른 사진에 적용할 수 없습니다.'));const checkModel=value=>{if(Object.hasOwn(value,'processingModel')){if(!models)throw Error(t('presetLib.load.readerError', null, '처리 모델 reader가 연결되지 않았습니다.'));models.modelOf(value);if(![4,5].includes(data?.version)&&models.modelOf(value)!==models.legacyModel)throw Error(t('presetLib.load.sceneError', null, 'scene 처리 모델의 프리셋은 version4/5가 필요합니다.'));}};
    const visit=(step,model)=>{checkModel(step.settings);if(models&&models.modelOf(step.settings)!==model)throw Error(t('presetLib.load.modelError', null, '프리셋과 카드의 처리 모델이 다릅니다.'));for(const child of step.operations || [])visit(child,model);};for(const preset of presets){checkModel(preset);const model=models?.modelOf(preset);for(const item of preset.items)visit(item,model);}
    if(data?.version!==5&&presets.some(p=>models?.modelOf(p)===models.sceneModel&&p.items.some(hasCardState)))throw new Error(t('presetLib.load.cardError', null, '버전 없는 scene 카드 사용 상태를 자동 재해석하지 않습니다.'));
    const ids = new Set(folders.map(f => f.id));
    for (const preset of presets) preset.folderId = legacy ? 'folder-initial' : ids.has(preset.folderId) ? preset.folderId : null;
    return { ...(!legacy?opaqueDocumentFields(data):{}),...(data?.version===5?{cardStateVersion:1}:{}),version: data?.version===5?5:data?.version===4?4:data?.version===3?3:2, folders, presets };
  }
  function nameFor(library, name, exceptId = null) {
    const value = String(name).trim();
    if (!value || value.length > 80) throw new Error(t('presetLib.folder.nameError', null, '폴더 이름은 1~80자로 입력하세요.'));
    if (library.folders.some(f => f.id !== exceptId && f.name === value)) throw new Error(t('presetLib.folder.duplicate', null, '같은 이름의 폴더가 있습니다.'));
    return value;
  }
  function createFolder(library, name, id) {
    if (!id || library.folders.some(f => f.id === id)) throw new Error(t('presetLib.folder.idError', null, '폴더 ID가 중복됩니다.'));
    const folder = { id, name: nameFor(library, name), collapsed: false }; library.folders.push(folder); return folder;
  }
  function renameFolder(library, id, name) {
    const folder = library.folders.find(f => f.id === id); if (!folder) throw new Error(t('presetLib.rename.missing', null, '폴더를 찾지 못했습니다.'));
    folder.name = nameFor(library, name, id); return folder;
  }
  function movePreset(library, preset, folderId) {
    if (!library.presets.includes(preset)) throw new Error(t('presetLib.move.presetMissing', null, '프리셋을 찾지 못했습니다.'));
    const folder = folderId === null ? null : library.folders.find(f => f.id === folderId);
    if (folderId !== null && !folder) throw new Error(t('presetLib.move.folderMissing', null, '폴더를 찾지 못했습니다.'));
    preset.folderId = folderId; if (folder) folder.collapsed = false;
  }
  function removeFolder(library, id) {
    if (!library.folders.some(f => f.id === id)) return;
    for (const preset of library.presets) if (preset.folderId === id) preset.folderId = null;
    library.folders = library.folders.filter(f => f.id !== id);
  }
  function hasCardState(step){return !!step&&typeof step==='object'&&(Object.hasOwn(step,'enabled')||(Array.isArray(step.operations)?step.operations:[]).some(hasCardState));}
  function stackItems(work,{excludeRawNr=false,selectedIds=null}={}){
    let excludedCount=0;
    const selected=selectedIds?new Set(selectedIds):null;
    function filter(nodes){
      const result=[];
      for(const node of nodes){
        if(node.type==='raw-delta'){
          if(!excludeRawNr||node.operations?.length)throw Error(t('presetLib.card.rawError', null, 'RAW 노이즈 감소는 원본 전용입니다.'));
          excludedCount++;continue;
        }
        if(node.rawDelta!==undefined)throw Error(t('presetLib.card.deltaError', null, '잘못된 RAW delta 카드입니다.'));
        result.push(node.operations?{...node,operations:filter(node.operations)}:node);
      }
      return result;
    }
    const sourceSteps=selected?work.steps.filter(node=>selected.has(node.id)):work.steps;
    const items=filter(sourceSteps).reverse();
    if(!items.length)throw Error(t('presetLib.card.empty', null, '저장할 수 있는 작업 카드가 없습니다.'));
    return {items:structuredClone(items),excludedCount};
  }
  function stackPreset(work,{id=globalThis.crypto.randomUUID(),name,folderId=null,excludeRawNr=false,selectedIds=null}={}){
    const {items,excludedCount}=stackItems(work,{excludeRawNr,selectedIds});
    if(!name?.trim())throw Error(t('presetLib.save.nameError', null, '프리셋 이름을 입력하세요.'));
    return {preset:{id,name:name.trim(),folderId,processingModel:models.modelOf(work),items},excludedCount};
  }
  function serialize(library) {
    if(schema&&schema.assertVersion('presets',library)<schema.currentVersion('presets'))
      library=schema.migrate('presets',library).value;
    if(library.presets.some(p=>p.items.some(function visit(n){return n.type==='raw-delta'||n.rawDelta!==undefined||(n.operations||[]).some(visit);})))throw Error(t('presetLib.save.rawError', null, 'RAW delta는 원본 전용이며 프리셋에 저장할 수 없습니다.'));
    if(!models){const tagged=step=>Object.hasOwn(step.settings,'processingModel')||(step.operations || []).some(tagged);if(library.presets.some(preset=>Object.hasOwn(preset,'processingModel')||preset.items.some(tagged)))throw Error(t('presetLib.save.readerError', null, '처리 모델 reader가 연결되지 않아 저장하지 않습니다.'));}
    if(models)for(const preset of library.presets){const model=models.modelOf(preset),visit=step=>{if(models.modelOf(step.settings)!==model)throw Error(t('presetLib.save.modelError', null, '프리셋과 카드의 처리 모델이 다릅니다.'));for(const child of step.operations || [])visit(child);};for(const step of preset.items)visit(step);}
    const modernMask=mask=>mask.version===2||mask.space==='photo-v1'||mask.kind==='brush'||mask.children?.length||(mask.items || []).some(modernMask);
    const modernStep=step=>step.settings.effectStrength!==undefined||step.settings.maskScope!==undefined||step.settings.lutMix!==undefined||(step.settings.masks || []).some(modernMask)||(step.operations || []).some(modernStep);
    const modern=library.presets.some(preset=>preset.items.some(modernStep));
    const tagged=step=>!!models&&models.modelOf(step.settings)===models.sceneModel||(step.operations || []).some(tagged);
    const color=library.presets.some(preset=>!!models&&models.modelOf(preset)===models.sceneModel||preset.items.some(tagged));
    const state=color&&library.presets.some(preset=>models.modelOf(preset)===models.sceneModel&&preset.items.some(hasCardState));
    const legacyStep=step=>{const {processingModel,...settings}=step.settings;return {...step,settings,...(step.operations?{operations:step.operations.map(legacyStep)}:{})};};
    const presets=color?library.presets:library.presets.map(preset=>{const {processingModel,...rest}=preset;return {...rest,items:preset.items.map(legacyStep)};});
    return JSON.stringify({...opaqueDocumentFields(library),version:state?5:color?4:modern?3:2,...(color?{colorModelVersion:1}:{}),...(state?{cardStateVersion:1}:{}),...(modern?{processing:'mask-v2'}:{}),folders:library.folders,presets});
  }
  const lightroom=()=>typeof module==='object'&&module.exports?require('./lightroom-import.js'):globalThis.LightroomImport;
  function xmpFields(text){
    const rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#',crs='http://ns.adobe.com/camera-raw-settings/1.0/';
    const invalid=()=>{throw Error(t('presetLib.xmp.error', null, 'XMP 문서 또는 카메라 설정이 올바르지 않습니다.'));};
    if(/<!DOCTYPE|<!ENTITY/i.test(text))invalid();
    const doc=new DOMParser().parseFromString(text.replace(/^\uFEFF/,''),'application/xml');
    if(doc.getElementsByTagName('parsererror').length)invalid();
    const fields=Object.create(null);
    function set(name,value){
      if(Object.hasOwn(fields,name)&&JSON.stringify(fields[name])!==JSON.stringify(value))invalid();
      fields[name]=value;
    }
    for(const description of doc.getElementsByTagNameNS(rdf,'Description')){
      // Nested descriptions may belong to local masks or embedded profiles.
      if(description!==doc.documentElement&&description.parentElement?.namespaceURI!==rdf)continue;
      if(description!==doc.documentElement&&description.parentElement.localName!=='RDF')continue;
      for(const attr of description.attributes)if(attr.namespaceURI===crs)set(attr.localName,attr.value.trim());
      for(const child of description.children){
        if(child.namespaceURI!==crs)continue;
        const key=child.localName;
        if(!child.children.length){set(key,child.textContent.trim());continue;}
        const items=Array.from(child.getElementsByTagNameNS(rdf,'li'));
        if(key==='Name'||key==='Group'){
          const item=items.find(li=>li.getAttributeNS('http://www.w3.org/XML/1998/namespace','lang')==='x-default')||items[0];
          set(key,item?.textContent.trim()||'');
        }else if(/^ToneCurve(?:PV2012)?(?:Red|Green|Blue)?$/.test(key)){
          if(child.firstElementChild.namespaceURI!==rdf||child.firstElementChild.localName!=='Seq'||!items.length)invalid();
          set(key,items.map(li=>{
            const pair=li.textContent.split(',');
            if(pair.length!==2||li.children.length)invalid();
            return pair;
          }));
        }else set(key,null);
      }
    }
    return fields;
  }
  function parseLightroomPreset(text,filename,model){
    if(typeof text!=='string'||text.length>4*1024*1024)throw Error(t('presetLib.parse.sizeError', null, '프리셋은 파일당 4MiB 이하만 지원합니다.'));
    const I=lightroom();
    let name,group,fields;
    if(/\.xmp$/i.test(filename)){
      fields=xmpFields(text);name=fields.Name;group=fields.Group;
    }else if(/\.lrtemplate$/i.test(filename)){
      const lua=I.parseLua(text);
      name=lua.title?.trim?.()||lua.internalName;
      group=lua.group||lua.groupName||lua.folder||lua.value?.group||lua.value?.groupName;
      fields=lua.value?.settings??lua.settings;
    }
    if(!fields||typeof fields!=='object'||Array.isArray(fields))throw Error(t('presetLib.parse.typeError', null, 'Lightroom 현상 프리셋이 아닙니다.'));
    const clean=v=>typeof v==='string'?v.trim().normalize('NFC'):'';
    return {name:clean(name)||clean(filename.replace(/\.[^.]+$/,'')),group:clean(group),...I.translateDevelop(fields,model)};
  }
  async function importLightroomPresets(library,files,model){
    const imported=[],errors=[],warnings=[],namesByFolder=new Map();
    function folderNames(id){
      if(!namesByFolder.has(id))namesByFolder.set(id,new Set());
      return namesByFolder.get(id);
    }
    for(const p of library.presets)folderNames(p.folderId).add(p.name.normalize('NFC'));
    for(const file of files){
      const path=file.webkitRelativePath||file.name;
      try{
        if(!/\.(xmp|lrtemplate)$/i.test(file.name))throw Error(t('presetLib.import.formatError', null, '지원하지 않는 파일 형식입니다.'));
        if(file.size>4*1024*1024)throw Error(t('presetLib.import.sizeError', null, '프리셋은 파일당 4MiB 이하만 지원합니다.'));
        const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
        const parsed=parseLightroomPreset(text,file.name,model);
        const parts=path.split(/[\\/]/).slice(0,-1);
        if(parsed.group&&parts.at(-1)!==parsed.group)parts.push(parsed.group);
        const folderName=parts.join(' / ').normalize('NFC')||'Lightroom';
        const folder=library.folders.find(f=>f.name===folderName)||createFolder(library,folderName,'folder-'+crypto.randomUUID());
        const names=folderNames(folder.id);
        let name=parsed.name,n=2;
        while(names.has(name))name=parsed.name+' ('+(n++)+')';
        const preset={id:'lr-'+crypto.randomUUID(),name,folderId:folder.id,processingModel:parsed.settings.processingModel,
          items:[{settings:parsed.settings,icons:[]}],lightroom:{path,text,group:parsed.group,ignored:parsed.ignored,warnings:parsed.warnings}};
        folder.collapsed=false;names.add(name);
        library.presets.push(preset);imported.push(preset);
        const notes=[...parsed.warnings];
        if(parsed.ignored.length)notes.push(t('presetLib.import.ignored', { fields: parsed.ignored.join(', ') }, '원문만 보존 · {fields}'));
        if(notes.length)warnings.push({path,message:notes.join(' / ')});
      }catch(error){errors.push({path,message:error.message});}
    }
    return {imported,errors,warnings};
  }
  return { stackItems, stackPreset, parseLightroomPreset, importLightroomPresets, load, createFolder, renameFolder, movePreset, removeFolder, serialize };
});
