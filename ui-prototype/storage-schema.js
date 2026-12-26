(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.StorageSchema=api;
})(globalThis,function(){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
  const version=n=>Number.isSafeInteger(n)&&n>=0;
  const detect=()=>0;
  const extensions=Object.freeze({});
  // Storage only. A placeholder never selects an executable profile or LUT.
  const reservedPlaceholders=Object.freeze({
    extensions,
    rawDevelopDefaults:Object.freeze({mode:'linear',profileId:null,lutId:null,extensions:Object.freeze({})})
  });

  class SchemaError extends Error {
    constructor(code,domain,details={}){
      super(domain+' — '+code);
      this.name='SchemaError';
      Object.assign(this,{code,domain},details);
    }
  }

  // Arrays are ordered replacements. Define own keys even for JSON "__proto__".
  function mergePreservingUnknown(previous,patch){
    if(!object(previous)||!object(patch))return structuredClone(patch);
    const result=structuredClone(previous);
    function overlay(target,source){
      for(const [key,value] of Object.entries(source)){
        if(value===undefined)continue;
        if(Object.hasOwn(target,key)&&object(target[key])&&object(value))overlay(target[key],value);
        else Object.defineProperty(target,key,{value:structuredClone(value),enumerable:true,writable:true,configurable:true});
      }
    }
    overlay(result,patch);
    return result;
  }

  function snapshot(storage,key,raw,fromVersion){
    const prefix='jspe.backup.'+key+'.v',history=[];
    let stamp=Date.now();
    for(let i=0;i<storage.length;i++){
      const name=storage.key(i);
      if(!name?.startsWith(prefix))continue;
      const match=/^\d+\.(\d+)$/.exec(name.slice(prefix.length));
      if(match&&version(Number(match[1]))){
        history.push({name,time:Number(match[1])});
        stamp=Math.max(stamp,Number(match[1])+1);
      }
    }
    const base=prefix+fromVersion+'.';
    if(!version(stamp)||storage.getItem(base+stamp)!=null)throw new SchemaError('BACKUP_CONFLICT',key);
    storage.setItem(base+stamp,raw);
    for(const entry of history.sort((a,b)=>b.time-a.time).slice(2))storage.removeItem(entry.name);
  }

  function createRegistry(){
    const domains=new Map();
    function domain(name){
      if(!domains.has(name))throw new SchemaError('UNKNOWN_SCHEMA_DOMAIN',name);
      return domains.get(name);
    }
    function defineDomain(name,{currentVersion,minSupportedVersion=0,detectVersion=detect,migrations={},validate,normalize,preserveUnknown=true}){
      if(typeof name!=='string'||!name.trim()||domains.has(name)||!version(currentVersion)||
         !version(minSupportedVersion)||minSupportedVersion>currentVersion||typeof detectVersion!=='function'||
         (normalize!==undefined&&typeof normalize!=='function')||(validate!==undefined&&typeof validate!=='function'))throw new SchemaError('INVALID_SCHEMA_DOMAIN',name);
      domains.set(name,{currentVersion,minSupportedVersion,detectVersion,validate,normalize,preserveUnknown,steps:new Map()});
      try{
        for(const [from,fn] of Object.entries(migrations))registerMigration(name,Number(from),Number(from)+1,fn);
      }catch(error){domains.delete(name);throw error;}
    }
    function registerMigration(name,from,to,fn){
      const spec=domain(name);
      if(!version(from)||from<spec.minSupportedVersion||to!==from+1||to>spec.currentVersion||
         spec.steps.has(from)||typeof fn!=='function')throw new SchemaError('INVALID_MIGRATION',name);
      spec.steps.set(from,fn);
    }
    function assertVersion(name,raw,value=raw){
      const {currentVersion,minSupportedVersion,detectVersion}=domain(name);
      const sourceVersion=object(value)&&Object.hasOwn(value,'schemaVersion')?value.schemaVersion:detectVersion(value);
      const details={raw,sourceVersion,currentVersion};
      if(!version(sourceVersion))throw new SchemaError('INVALID_SCHEMA_VERSION',name,details);
      if(sourceVersion>currentVersion)throw new SchemaError('FUTURE_SCHEMA_VERSION',name,details);
      if(sourceVersion<minSupportedVersion)throw new SchemaError('UNSUPPORTED_SCHEMA_VERSION',name,details);
      return sourceVersion;
    }
    function migrate(name,raw,options={}){
      const spec=domain(name),steps=[];
      const textCatalog=name==='catalog'&&typeof raw==='string';
      let value=textCatalog?JSON.parse(raw):structuredClone(raw);
      const fromVersion=assertVersion(name,raw,value);
      for(let from=fromVersion;from<spec.currentVersion;from++){
        const convert=spec.steps.get(from);
        if(!convert)throw new SchemaError('MISSING_MIGRATION',name,{fromVersion:from});
        const previous=spec.preserveUnknown&&object(value)?value:null;
        const next=convert(previous?structuredClone(value):value,{fromVersion:from,toVersion:from+1});
        if(!object(next))throw new SchemaError('INVALID_MIGRATION_RESULT',name);
        value=previous?mergePreservingUnknown(previous,next):next;
        value.schemaVersion=from+1;
        steps.push({fromVersion:from,toVersion:from+1});
      }
      if(spec.normalize)value=spec.normalize(value);
      if(spec.validate?.(value)===false||options.validate?.(value)===false)throw new SchemaError('INVALID_SCHEMA_DOCUMENT',name);
      const migrated=textCatalog||steps.length>0;
      return {value,migrated,fromVersion,toVersion:spec.currentVersion,steps,backupRecommended:migrated};
    }
    function persist(storage,key,name,raw,old,value){
      const serialized=JSON.stringify(value);
      if(old?.backupRecommended)snapshot(storage,key,raw,old.fromVersion);
      if(storage.getItem(key)!==raw)throw new SchemaError('STORAGE_CONFLICT',name);
      storage.setItem(key,serialized);
    }
    function readLocalStorage(storage,key,name,fallback,options={}){
      let raw,result;
      try{
        raw=storage.getItem(key);
        if(raw==null)return fallback;
        result=migrate(name,JSON.parse(raw),options);
      }catch(error){
        if(options.onError)options.onError(error);
        else console.warn('JSPE storage read refused',key,error.code||error.name);
        return fallback;
      }
      if(result.migrated){
        try{persist(storage,key,name,raw,result,result.value);}
        catch(error){
          // Quota failure still permits reading the original.
          if(options.onError)options.onError(error);
          else console.warn('JSPE storage upgrade deferred',key,error.code||error.name);
        }
      }
      return result.value;
    }
    function writeLocalStorage(storage,key,name,patch,options={}){
      const raw=storage.getItem(key);
      const old=raw==null?null:migrate(name,JSON.parse(raw),options);
      if(object(patch)&&Object.hasOwn(patch,'schemaVersion'))assertVersion(name,patch);
      if(old&&object(old.value)&&!object(patch))throw new SchemaError('INVALID_SCHEMA_DOCUMENT',name);
      const merged=old?mergePreservingUnknown(old.value,patch):patch;
      const {value}=migrate(name,merged,options);
      persist(storage,key,name,raw,old,value);
      return value;
    }
    return {defineDomain,registerMigration,assertVersion,migrate,readLocalStorage,writeLocalStorage,
      currentVersion:name=>domain(name).currentVersion};
  }

  // Fill only fields owned by supported edit models. Unknown models must
  // remain byte-preservable, including foreign operations inside a known Work.
  function normalizeWork(work){
    const engine=typeof module==='object'&&module.exports?require('./color-engine.js'):globalThis.AdvancedColorEngine;
    if(!engine||!object(work)||!Array.isArray(work.steps))return work;
    const {editState:state,processing}=engine;
    const known=value=>object(value)&&[undefined,processing.sceneModel,processing.legacyModel].includes(value.processingModel);
    if(!known(work))return work;
    state.assertOptics(work.optics);
    work.optics=state.normalizeOptics(work.optics);
    function hydrate(s,film=false){
      if(!known(s))return;
      if(s.wheelRange===undefined)s.wheelRange={...state.wheelDefaults};
      if(s.effects===undefined)s.effects={...state.effectDefaults};
      else if(object(s.effects))s.effects={...state.effectDefaults,...s.effects};
      if(film)for(const [key,value] of Object.entries(state.filmDefaults))if(s[key]===undefined)s[key]=value;

    }
    const visited=new WeakSet();
    function visit(step){
      if(!object(step)||visited.has(step))return;
      visited.add(step);
      if(![undefined,'raw-delta','film-simulation','ai-healing'].includes(step.type))return;
      hydrate(step.settings,step.type==='film-simulation');
      if(known(step.settings)){state.assertCardType(step);state.assertSettings(step.settings);}
      if(Array.isArray(step.operations))step.operations.forEach(visit);
    }
    if(known(work.rawBase)){hydrate(work.rawBase);state.assertSettings(work.rawBase);}
    work.steps.forEach(visit);
    return work;
  }

  function virtualCopy({assetId,sourceAssetId,sourcePhotoId,copyIndex,copyLabel}){
    return {assetId,isVirtualCopy:true,sourceAssetId,sourcePhotoId,copyIndex,copyLabel:copyLabel||t('storage.defaults.copy.label', { index: copyIndex }, '사본 {index}')};
  }
  // Project runtime rows without serializing Files, URLs or preview buffers.
  function legacyCatalog(input){
    if(!Array.isArray(input))return input;
    const assets=[],copies=[],seen=new Set();
    for(const photo of input){
      const seedKey=photo.id;
      if(seedKey&&seen.has(seedKey))continue;
      if(seedKey)seen.add(seedKey);
      if(photo.isVirtualCopy===true){
        copies.push(virtualCopy({...photo,assetId:photo.id,sourceAssetId:'jspe-seed:'+photo.sourcePhotoId}));
        continue;
      }
      const media={filename:photo.filename,format:photo.format||photo.filename.split('.').pop().toUpperCase()};
      for(const [key,dimension] of [['originalWidth','width'],['originalHeight','height']]){
        const n=photo[key]??(!photo.rawIdentity&&!photo.defaultRaw?photo[dimension]:undefined);
        if(Number.isInteger(n)&&n>0)media[key]=n;
      }
      assets.push({assetId:seedKey?'jspe-seed:'+seedKey:globalThis.crypto.randomUUID(),identity:seedKey?{seedKey}:{},media,
        locators:[{kind:'relative-file',rootId:'seed-library',relativePath:[photo.folder,photo.filename].filter(Boolean).join('/')}]});
    }
    return {catalogId:globalThis.crypto.randomUUID(),revision:0,assets,...(copies.length?{virtualCopies:copies}:{}),annotations:{},tags:[],collections:[]};
  }
  function legacyPresets(input){
    if(!Array.isArray(input))return input;
    const id='folder-initial';
    // Persist the original seed name independently of bundle timing and display locale.
    return {version:2,folders:[{id,name:'내 프리셋',collapsed:false}],presets:input.map(p=>({...p,folderId:id}))};
  }
  function libraryView(input){
    if(object(input))return input;
    if(typeof input==='number'||typeof input==='string'&&input.trim())return {gridZoom:Number(input)};
    throw new SchemaError('INVALID_SCHEMA_DOCUMENT','library-view');
  }

  const registry=createRegistry();
  function define(name,convert=value=>value,validate=object,normalize){
    // These v0 converters carry the whole cloned document forward, including
    // opaque fields. Avoid another deep merge of large LUTs and catalog arrays.
    registry.defineDomain(name,{currentVersion:1,validate,normalize,preserveUnknown:false,migrations:{0(input){
      const value=convert(input);
      if(!object(value))throw new SchemaError('INVALID_SCHEMA_DOCUMENT',name);
      return {extensions:{},...value};
    }}});
  }
  define('catalog',legacyCatalog);
  define('presets',legacyPresets);
  registry.defineDomain('work-recipe',{currentVersion:1,preserveUnknown:false,validate:object,
    migrations:{0:value=>object(value)?{extensions:{},...value}:value},
    normalize(value){
      if([1,2,3].includes(value?.version)&&value.work)normalizeWork(value.work);
      return value;
    }
  });
  define('rawDefaultProfile',value=>object(value)?{
    mode:'A',style:'Standard',stack:false,profiles:[],lrId:null,lutId:null,...value
  }:value,value=>object(value)&&['A','B','C','lr','lut'].includes(value.mode)&&
    ['Standard','Vivid','Neutral'].includes(value.style)&&typeof value.stack==='boolean'&&
    Array.isArray(value.profiles)&&value.profiles.every(item=>object(item)&&typeof item.id==='string'&&
      ['lr','lut'].includes(item.mode)&&typeof item.name==='string'&&typeof item.filename==='string')&&
    [value.lrId,value.lutId,value.presetId].every(id=>id==null||typeof id==='string'));
  function normalizeUILocale(value){
    // Keep malformed containers intact so UIScale.fromPreferences can refuse a write.
    if(!object(value)||value.ui!==undefined&&!object(value.ui))return value;
    const ui=value.ui??{};
    const locale=ui.locale??value.v5?.ui?.locale;
    const supported=globalThis.JSPEi18n?.SUPPORTED_LOCALES??['ko','en','ja','zh-Hans','zh-Hant'];
    return {...value,ui:{...ui,locale:supported.includes(locale)?locale:'auto'}};
  }
  define('display-preferences',value=>{
    if(!object(value)||Object.hasOwn(value,'version'))return value;
    if(Object.hasOwn(value,'display'))return {version:1,...value};
    const fields=['mode','gamut','brightness','displaySpace','displayProfile','mapping','previewRange'];
    const display=Object.fromEntries(fields.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]]));
    return {version:1,...value,display};
  },object,normalizeUILocale);
  define('app-preferences',value=>mergePreservingUnknown(reservedPlaceholders,value),object,normalizeUILocale);
  define('library-view',libraryView,value=>object(value)&&(value.gridZoom===undefined||Number.isFinite(value.gridZoom)));
  define('google-drive-config');

  const settingsTabs=Object.freeze(['general','preedit','interface','display','performance','library','shortcuts','about']);
  const tabRoutes=Object.freeze({'hdr-tools':'display',keybindings:'shortcuts',shortcuts:'shortcuts'});
  const settingsTab=key=>Object.hasOwn(tabRoutes,key)?tabRoutes[key]:settingsTabs.includes(key)?key:'general';
  const defaultKeymap=Object.freeze({
    original:'Space',toggleOriginal:'T',zoom:'Z',fit:'Ctrl+0',actual:'Ctrl+1',double:'Ctrl+2',
    split:'\\',clip:'J',info:'I',history:'H',undo:'Ctrl+Z',redo:'Ctrl+Y',palette:'Ctrl+K',
    final:'V',crop:'R',previousStep:'Alt+ArrowUp',nextStep:'Alt+ArrowDown',rename:'F2',
    merge:'Ctrl+Shift+M',snapshot:'Ctrl+Shift+S',grading:'Ctrl+Shift+G',switchTool:'Q',hdr:'Ctrl+Shift+H',focus:'Tab',
    toolBasic:'Alt+1',toolColor:'Alt+2',toolMask:'Alt+3',toolCrop:'Alt+4',toolDevelop:'Alt+5',toolAi:'Alt+6',
    library:'L',batch:'B',pass:'P',reject:'X',unmark:'U',compare:'C',copy:'Ctrl+D',export:'Ctrl+Shift+E'
  });
  function normalizeKeymap(input){
    const result=object(input)?structuredClone(input):{};
    for(const [id,fallback] of Object.entries(defaultKeymap)){
      const value=result[id];
      if(value==='')continue; // Explicitly unbound.
      if(typeof value!=='string'||!/^(Ctrl\+)?(Shift\+)?(Alt\+)?([!-~]|Space|Tab|ArrowUp|ArrowDown|F(?:[1-9]|1[0-2]))$/.test(value)||/^[0-5]$/.test(value)){
        result[id]=fallback;continue;
      }
      result[id]=value.replace(/[a-z]$/i,last=>value.length===1||value.at(-2)==='+'?last.toUpperCase():last);
    }
    return result;
  }
  function shortcutConflicts(keymap){
    const pairs=[],used=new Map(),resolved=normalizeKeymap(keymap);
    for(const id of Object.keys(defaultKeymap)){
      const key=resolved[id];if(!key)continue;
      if(used.has(key))pairs.push({key,actions:[used.get(key),id]});
      else used.set(key,id);
    }
    return pairs;
  }

  // Preferences describe defaults for new operations. They do not start a
  // device, apply an edit, or replace a profile belonging to an existing Work.
  const settingsDefaults=Object.freeze({
    tab:'general',previewRatio:1/3,advancedColorScience:true,wheelColorSpace:'oklab',wheelRangePreset:'standard',
    previewFinalOutput:false,autoLensfun:false,autoCA:false,restoreCropZoom:true,historyLimit:100,autoSnapshotBeforeMerge:false,
    rawDevelopDefaults:reservedPlaceholders.rawDevelopDefaults,cameraProfileRules:Object.freeze([]),
    ui:Object.freeze({locale:'auto'}),workspaceTheme:'dark-gray',canvasBackground:'match-workspace',uiScale:100,gradingPlacement:'bottom',
    rememberGradingWindow:true,gradingWindow:null,filmstripDock:'bottom',checkCornerLock:true,
    shadowClipPercent:0,highlightClipPercent:100,undoToastMs:3000,mouseWheelMode:'ctrl-zoom',shiftSensitivity:.25,
    display:Object.freeze({mode:'auto',gamut:'native',displaySpace:'display-p3',displayProfile:null,brightness:100}),
    tools:Object.freeze({curveView:Object.freeze({version:1,hdr:false,hdrMaxMultiplier:16,referenceWhite:1})}),
    fitProxyEdge:1600,webGPU:true,nativeGPU:true,cpuThreads:0,cpuReservedCores:4,cpuBudgetPercent:80,gpuBudgetPercent:80,vramBudgetPercent:80,
    ainrProvider:'auto',ainrModel:'',ainrStrength:100,ainrCpuFallback:true,rawNrDeltaLimitGiB:1,
    diskCachePath:'',diskCacheMaxGB:10,importMode:'reference',importFolder:'',dateFolderRule:'YYYY/YYYY-MM-DD',
    duplicatePolicy:'skip',groupRawJpeg:false,catalogBackupCadence:'manual',catalogBackupCount:3,
    get virtualCopySuffix() { return t('storage.defaults.copy.pattern', null, '사본 {n}'); },exportFormat:'jpeg',exportColorSpace:'srgb',watermarkPresetId:'',
    watermarkPresets:Object.freeze([]),keymap:defaultKeymap
  });
  const choices={
    previewRatio:[1,.5,1/3,.25],wheelColorSpace:['oklab','linear-dwg-rgb'],wheelRangePreset:['standard','wide','precise'],
    fitProxyEdge:[1200,1600,2400],historyLimit:[50,100,200],workspaceTheme:['dark-gray','charcoal','oled-dark','mid-gray'],
    canvasBackground:['match-workspace','oled-black','charcoal','neutral-18'],gradingPlacement:['bottom','right','window'],
    filmstripDock:['bottom','left','right','top'],mouseWheelMode:['ctrl-zoom','zoom'],shiftSensitivity:[.25,.125],
    importMode:['reference','copy'],duplicatePolicy:['skip','rename'],catalogBackupCadence:['exit','weekly','manual'],
    exportFormat:['jpeg','png','webp','tiff','exr'],exportColorSpace:['srgb','display-p3']
  };
  const bounds={
    uiScale:[75,200],shadowClipPercent:[0,100],highlightClipPercent:[0,100],undoToastMs:[0,60000],
    cpuThreads:[0,1024],cpuReservedCores:[4,1024],cpuBudgetPercent:[1,100],gpuBudgetPercent:[1,100],vramBudgetPercent:[1,100],
    ainrStrength:[0,200],rawNrDeltaLimitGiB:[0,1024],diskCacheMaxGB:[.4,100],catalogBackupCount:[1,1000]
  };
  function normalizeSettings(value){
    if(!object(value))throw new SchemaError('INVALID_SCHEMA_DOCUMENT','v5-settings');
    if(value.version!==undefined&&(!version(value.version)||value.version>5))throw new SchemaError('FUTURE_SCHEMA_VERSION','v5-settings',{raw:value});
    const out=mergePreservingUnknown(settingsDefaults,value);
    if(value.previewRatio===undefined&&value.preview?.ratio!==undefined)out.previewRatio=value.preview.ratio;
    if(value.uiScale===undefined&&value.ui?.scale!==undefined)out.uiScale=value.ui.scale;
    if(value.keymap===undefined&&object(value.shortcuts)){
      // Before the split, 'original' meant toggle, not hold.
      const {original,...others}=value.shortcuts;
      out.keymap=Object.hasOwn(others,'toggleOriginal')?value.shortcuts:{...others,...(original===undefined?{}:{toggleOriginal:original})};
    }
    out.tab=settingsTab(out.tab);
    out.keymap=normalizeKeymap(out.keymap);
    for(const [key,fallback] of Object.entries(settingsDefaults)){
      if((typeof fallback==='boolean'||typeof fallback==='string')&&typeof out[key]!==typeof fallback||
        Array.isArray(fallback)&&!Array.isArray(out[key])||object(fallback)&&!object(out[key])||
        choices[key]&&!choices[key].includes(out[key]))out[key]=structuredClone(fallback);
    }
    for(const [key,[min,max]] of Object.entries(bounds)){
      const n=out[key];
      out[key]=Number.isFinite(n)?Math.min(max,Math.max(min,n)):settingsDefaults[key];
    }
    for(const key of ['cpuThreads','cpuReservedCores','catalogBackupCount'])out[key]=Math.trunc(out[key]);
    if(out.shadowClipPercent>out.highlightClipPercent)[out.shadowClipPercent,out.highlightClipPercent]=[out.highlightClipPercent,out.shadowClipPercent];
    return normalizeUILocale(out);
  }
  // The dedicated document accepts unversioned and earlier preferences.
  // Other domains retain their v1 envelopes and their own independent stores.
  registry.defineDomain('v5-settings',{currentVersion:5,preserveUnknown:false,
    migrations:{0:v=>v,1:v=>v,2:v=>v,3:v=>v,4:v=>v},normalize:normalizeSettings,validate:object});
  const migrateSettings=(value={})=>registry.migrate('v5-settings',value).value;

  return {...registry,settingsTabs,tabRoutes,settingsTab,settingsDefaults,defaultKeymap,normalizeKeymap,
    shortcutConflicts,migrateSettings,virtualCopy,normalizeWork,createRegistry,mergePreservingUnknown,reservedPlaceholders,SchemaError};
});
