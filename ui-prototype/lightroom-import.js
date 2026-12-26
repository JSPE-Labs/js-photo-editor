(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./catalog-model.js'):root.PhotoCatalog);if(typeof module==='object'&&module.exports)module.exports=api;else root.LightroomImport=api;})(globalThis,function(M){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const version=1,maxFileBytes=128*1024*1024,maxRecordBytes=96*1024*1024,maxRows=500000;
  const fail=(code,message)=>{throw Object.assign(Error(message),{code});};
  const cancelled=signal=>{if(signal?.aborted)throw new DOMException(t('lightroom.import.cancelled', null, '가져오기를 취소했습니다.'),'AbortError');};
  const quote=name=>'"'+name.replaceAll('"','""')+'"';
  const key=value=>{if(value?.sqliteType==='integer')return value.decimal;if(value!==null&&typeof value==='object')fail('LR_INVALID_ID',t('lightroom.import.idError', null, '지원하지 않는 원본 ID 형식입니다.'));return String(value??'');};
  const relative=value=>{const v=String(value).replaceAll('\\','/');if(!v||/^(?:[a-z]+:|\/)/i.test(v)||v.split('/').some(p=>p==='..'||p==='.'||!p)||v.includes('\0'))fail('LR_UNSAFE_PATH',t('lightroom.import.pathError', null, '안전하지 않은 카탈로그 상대 경로입니다.'));return v;};
  const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
  async function directoryReference(filename,entries){
    if(!/\.lrcat-data$/i.test(filename)||entries.length>10000)fail('LR_SIDECAR_DIRECTORY',t('lightroom.import.folderLimit', null, 'lrcat-data 폴더의 파일 목록은 1만개 이하만 참조합니다.'));
    const files=entries.map(e=>{const relativePath=relative(e.relativePath);if(!Number.isSafeInteger(e.byteLength)||e.byteLength<0||!Number.isFinite(e.lastModified))fail('LR_SIDECAR_DIRECTORY',t('lightroom.import.folderError', null, '폴더 참조 정보가 올바르지 않습니다.'));return {relativePath,byteLength:e.byteLength,lastModified:e.lastModified};}).sort((a,b)=>a.relativePath<b.relativePath?-1:a.relativePath>b.relativePath?1:0);
    if(new Set(files.map(f=>f.relativePath)).size!==files.length)fail('LR_SIDECAR_DIRECTORY',t('lightroom.import.duplicatePath', null, '폴더 참조의 경로가 중복됩니다.'));
    return {filename,kind:'opaque-directory-reference',files,byteLength:files.reduce((sum,f)=>sum+f.byteLength,0),manifestSHA256:await digest(new TextEncoder().encode(JSON.stringify({version:1,filename,files}))),contentHashVerified:false,copied:false};
  }
  function jsonCell(value){if(typeof value==='bigint')return value>=BigInt(Number.MIN_SAFE_INTEGER)&&value<=BigInt(Number.MAX_SAFE_INTEGER)?Number(value):{sqliteType:'integer',decimal:String(value)};if(value instanceof Uint8Array){let text='';for(let i=0;i<value.length;i+=8192)text+=String.fromCharCode(...value.subarray(i,i+8192));return {encoding:'base64',sqliteType:'blob',data:btoa(text)};}if(typeof value==='number'&&!Number.isFinite(value))fail('LR_NONFINITE',t('lightroom.import.nonfiniteError', null, '유한하지 않은 SQLite 값은 JSON으로 보존할 수 없습니다.'));return value;}
  function textCell(bytes){
    try{if(bytes.includes(0))throw Error('embedded NUL');return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}
    catch{const value=jsonCell(bytes);value.sqliteType='text-bytes';return value;}
  }
  async function extract(db,source,{signal,onProgress=()=>{},checkpoint=()=>new Promise(r=>setTimeout(r,0))}={}){
    cancelled(signal);db.run('PRAGMA query_only=ON');db.run('PRAGMA trusted_schema=OFF');
    const schema=db.exec("SELECT name,sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")[0];
    if(!schema)fail('LR_NOT_CATALOG',t('lightroom.import.schemaError', null, 'SQLite 테이블이 없습니다.'));
    const objects=db.exec("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name")[0];
    const schemaObjects=objects?objects.values.map(values=>Object.fromEntries(objects.columns.map((name,i)=>[name,values[i]]))):[];
    const tables={},columns={};let count=0,bytes=0;
    for(const [name]of schema.values){
      cancelled(signal);if(['__proto__','constructor','prototype'].includes(name))fail('LR_INVALID_TABLE',t('lightroom.import.tableError', null, '지원하지 않는 테이블 이름입니다.'));
      const info=db.exec('PRAGMA table_xinfo('+quote(name)+')')[0];columns[name]=info?.values.filter(v=>v[6]!==1).map(v=>String(v[1]))||[];
      if(columns[name].some(c=>['__proto__','constructor','prototype'].includes(c)))fail('LR_INVALID_COLUMN',t('lightroom.import.columnError', null, '지원하지 않는 열 이름입니다.'));
      const expressions=columns[name].flatMap((column,i)=>['typeof('+quote(column)+') AS '+quote('_lr_type_'+i),'CASE WHEN typeof('+quote(column)+")='text' THEN CAST("+quote(column)+' AS BLOB) ELSE '+quote(column)+' END AS '+quote('_lr_value_'+i)]);
      const stmt=db.prepare('SELECT '+expressions.join(',')+' FROM '+quote(name));const rows=[];
      try{while(stmt.step()){
        const raw=stmt.getAsObject(undefined,{useBigInt:true}),row=Object.fromEntries(columns[name].map((column,i)=>[column,raw['_lr_type_'+i]==='text'?textCell(raw['_lr_value_'+i]):jsonCell(raw['_lr_value_'+i])]));bytes+=new TextEncoder().encode(JSON.stringify(row)).length;
        if(++count>maxRows||bytes>maxRecordBytes)fail('LR_IMPORT_BUDGET',t('lightroom.import.budgetError', null, '가져오기 한도(50만 행 / 원자료 96MiB)를 넘었습니다. 작은 카탈로그로 내보낸 사본을 사용하세요.'));
        rows.push(row);if(count%1024===0){onProgress({phase:'read',completed:count,table:name});await checkpoint();cancelled(signal);}
      }}finally{stmt.free();}
      tables[name]=rows;
    }
    const required={Adobe_images:['id_local','rootFile'],AgLibraryFile:['id_local','folder'],AgLibraryFolder:['id_local','rootFolder','pathFromRoot'],AgLibraryRootFolder:['id_local','absolutePath']};
    for(const [name,fields]of Object.entries(required))if(!tables[name]||fields.some(f=>!columns[name].includes(f)))fail('LR_SCHEMA_UNSUPPORTED',t('lightroom.import.signatureError', { table: name }, 'Lightroom 테이블 서명을 확인하지 못했습니다: {table}. 원본은 변경하지 않았습니다.'));
    const variables=[...(tables.Adobe_variablesTable||[]),...(tables.Adobe_variables||[])];
    const dbVersion=variables.find(v=>v.name==='Adobe_DBVersion')?.value??null;
    const rawId=variables.find(v=>['Adobe_catalogUUID','AgLibraryCatalogUUID'].includes(v.name))?.value,stableId=typeof rawId==='string'&&rawId?rawId:null;
    onProgress({phase:'read',completed:count,table:null});cancelled(signal);
    return {version,source:{...source,dbVersion,stableId,sqliteVersion:db.exec('SELECT sqlite_version()')[0].values[0][0],schemaSignature:'lightroom-sqlite-tables-v1'},columns,schemaObjects,tables,rowCount:count,recordBytes:bytes};
  }
  // Read literals only. Never evaluate a Lua chunk or follow references.
  function parseLua(text){
    const invalid=()=>fail('LR_LUA_INVALID',t('lightroom.import.luaError', null, 'Lightroom 설정 표를 읽을 수 없습니다.'));
    if(typeof text!=='string'||text.length>4*1024*1024)invalid();
    const token=/\s+|--\[\[[\s\S]*?\]\]|--[^\r\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[a-zA-Z_]\w*|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[{}=,;[\]]/iy;
    let pos=0,current,count=0;
    function advance(){
      const previous=current;
      do{
        if(pos===text.length){current=null;break;}
        token.lastIndex=pos;
        const match=token.exec(text);
        if(!match||++count>200000||match[0].startsWith('--[[')&&!match[0].endsWith(']]'))invalid();
        current=match[0];pos=token.lastIndex;
      }while(/^\s|^--/.test(current));
      return previous;
    }
    function take(s){if(current!==s)return false;advance();return true;}
    function literal(depth){
      if(depth>40||current===null)invalid();
      if(take('{'))return table(depth+1,true);
      const v=advance();
      if(/^["']/.test(v))return v.slice(1,-1).replace(/\\(\d{1,3}|[\s\S])/g,(_,c)=>{
        if(/^\d/.test(c))return String.fromCharCode(Number(c));
        return ({n:'\n',r:'\r',t:'\t',b:'\b',f:'\f','\\':'\\','"':'"',"'":"'"})[c]??'\\'+c;
      });
      if(v==='true'||v==='false')return v==='true';
      if(v==='nil')return null;
      if(!Number.isFinite(Number(v)))invalid();
      return Number(v);
    }
    function table(depth,braced){
      const fields=Object.create(null),values=[];
      while(current!==null&&current!=='}'){
        let key;
        if(take('[')){key=literal(depth);if(!['string','number'].includes(typeof key)||!take(']'))invalid();}
        else if(/^[a-z_]/i.test(current)&&!['true','false','nil'].includes(current))key=advance();
        if(key===undefined)values.push(literal(depth));
        else{
          if(!take('=')||Object.hasOwn(fields,key))invalid();
          fields[key]=literal(depth);
        }
        if(!take(',')&&!take(';'))break;
      }
      if(braced&&!take('}'))invalid();
      if(!Object.keys(fields).length)return values;
      values.forEach((v,i)=>{fields[i+1]=v;});
      return fields;
    }
    advance();
    if(take('s')&&(!take('=')||current!=='{'))invalid();
    const result=current==='{'?literal(0):table(0,false);
    take(';');
    if(current!==null||Array.isArray(result))invalid();
    return result;
  }

  const scalarFields={
    Exposure2012:'exposure',Contrast2012:'contrast',Highlights2012:'highlights',Shadows2012:'shadows',
    Whites2012:'whites',Blacks2012:'blacks',Vibrance:'vibrance',Saturation:'saturation',
    Temperature:'temperature',Tint:'tint',Clarity2012:'clarity',Texture:'texture',Dehaze:'dehaze'
  };
  const engine=()=>typeof module==='object'&&module.exports?require('./color-engine.js'):globalThis.AdvancedColorEngine;
  function translateDevelop(fields,model=engine().processing.legacyModel){
    const E=engine(),settings={...E.createSettings(),processingModel:model},used=new Set(),warnings=[];
    const invalid=name=>fail('LR_INVALID_SETTING',t('lightroom.import.settingError', { name }, '잘못된 Lightroom 설정 · {name}'));
    function number(v,name){
      if(typeof v!=='number'&&(typeof v!=='string'||!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(v.trim())))invalid(name);
      if(!Number.isFinite(Number(v)))invalid(name);
      return Number(v);
    }
    function read(name,limit=100){
      used.add(name);
      let value=number(fields[name],name);
      // JSPE uses a relative slider. Kelvin is approximate without the camera's as-shot neutral.
      if(name==='Temperature'&&value>=1000){
        value=Math.round(100*Math.log2(value/5500));
        warnings.push(t('lightroom.import.temperatureWarning', null, 'Temperature · 5500K 기준 근사값'));
      }
      if(Math.abs(value)>limit)warnings.push(t('lightroom.import.rangeWarning', { name }, '{name} · 편집 범위로 제한'));
      return Math.min(limit,Math.max(-limit,value));
    }
    for(const [name,dest] of Object.entries(scalarFields)){
      const old=name.replace(/2012$/,''),key=Object.hasOwn(fields,name)?name:old;
      if(Object.hasOwn(fields,key))settings[dest]=read(key,dest==='exposure'?5:100);
    }
    if(fields.WhiteBalance){
      const wb=String(fields.WhiteBalance).trim().toLowerCase();
      const kelvin={daylight:5500,cloudy:6500,shade:7500,tungsten:2850,fluorescent:3800,flash:5500};
      if(!used.has('Temperature')&&Object.hasOwn(kelvin,wb)){
        settings.temperature=Math.round(100*Math.log2(kelvin[wb]/5500));
        used.add('WhiteBalance');warnings.push(t('lightroom.import.whiteBalanceWarning', null, 'WhiteBalance · 광원별 근사값'));
      }else if(wb==='custom'&&(used.has('Temperature')||used.has('Tint')))used.add('WhiteBalance');
    }
    for(const band of Object.keys(settings.colorMixer)){
      for(const control of ['Hue','Saturation','Luminance']){
        const name=control+'Adjustment'+band[0].toUpperCase()+band.slice(1);
        if(Object.hasOwn(fields,name))settings.colorMixer[band][control.toLowerCase()]=read(name);
      }
    }
    for(const [suffix,key] of [['','master'],['Red','r'],['Green','g'],['Blue','b']]){
      const name=Object.hasOwn(fields,'ToneCurvePV2012'+suffix)?'ToneCurvePV2012'+suffix:'ToneCurve'+suffix;
      if(!Object.hasOwn(fields,name))continue;
      const raw=fields[name];
      if(!Array.isArray(raw))invalid(name);
      const flat=raw.flatMap(v=>typeof v==='string'?v.split(','):v);
      if(flat.length<4||flat.length%2||flat.length>512)invalid(name);
      const points=[];
      for(let i=0;i<flat.length;i+=2){
        const x=number(flat[i],name)/255,y=number(flat[i+1],name)/255;
        if(x<0||x>1||y<0||y>1||points.length&&x-points.at(-1).x<.002)invalid(name);
        points.push({x,y});
      }
      if(points[0].x>0)points.unshift({x:0,y:points[0].y});
      if(points.at(-1).x<1)points.push({x:1,y:points.at(-1).y});
      if(points.length>32){
        warnings.push(t('lightroom.import.pointsWarning', { name }, '{name} · 32개 점으로 근사'));
        settings.curves[key]=Array.from({length:32},(_,i)=>points[Math.round(i*(points.length-1)/31)]);
      }else settings.curves[key]=points;
      used.add(name);
    }
    const cropKeys=['CropLeft','CropTop','CropRight','CropBottom'];
    if(!/^(false|0)$/i.test(String(fields.HasCrop))&&cropKeys.some(k=>Object.hasOwn(fields,k))){
      const [x,y,right,bottom]=cropKeys.map(k=>number(fields[k],k)),rotation=number(fields.CropAngle??0,'CropAngle');
      if(x<0||y<0||right>1||bottom>1||x>=right||y>=bottom||Math.abs(rotation)>180)invalid('Crop');
      settings.crop={x,y,w:right-x,h:bottom-y,rotation,flipX:false};
      for(const k of [...cropKeys,'CropAngle','HasCrop'])used.add(k);
    }
    if(!used.size)fail('LR_NO_SETTINGS',t('lightroom.import.emptyError', null, '변환할 수 있는 Lightroom 보정값이 없습니다.'));
    const ignored=Object.keys(fields).filter(k=>!used.has(k)&&!['Name','Group','UUID','PresetType','Version','ProcessVersion','HasSettings'].includes(k));
    if(model===E.processing.sceneModel){
      const scene=typeof module==='object'&&module.exports?require('./scene-work.js'):globalThis.SceneWork;
      scene.assertSetting(settings);
    }else E.processing.assertExecutable(settings);
    return {settings,warnings,ignored};
  }
  function labelFor(row,labels){
    const raw=row.colorLabels??row.colorLabel??row.label;
    if(typeof raw!=='string'||!raw.trim())return null;
    const name=raw.trim().normalize('NFC'),match=name.toLowerCase();
    const colors={red:['빨강','빨간색','적색','rouge','rot','rojo','赤'],yellow:['노랑','노란색','황색','jaune','gelb','amarillo','黄'],
      green:['초록','초록색','녹색','vert','grün','verde','緑'],blue:['파랑','파란색','청색','bleu','blau','azul','青'],
      purple:['보라','보라색','자주색','violet','lila','morado','紫']};
    const color=Object.keys(colors).find(c=>labels?.[c]===name)
      ||Object.keys(colors).find(c=>!labels?.[c]&&(c===match||colors[c].includes(match)));
    return {name,color:color||'custom'};
  }
  function developIndex(tables,warnings){
    const byImage=new Map(),references=new Map();
    for(const image of tables.Adobe_images){
      const ref=image.developSettingsID??image.developSettings;
      if(typeof ref==='number'||typeof ref==='string'||ref?.sqliteType==='integer')references.set(key(ref),image.id_local);
    }
    for(const name of ['Adobe_imageDevelopSettings','AgLibraryDevelopSettings']){
      for(const row of tables[name]||[]){
        const ref=row.image??row.imageId??(references.size?references.get(key(row.id_local)):null);
        const id=ref?.sqliteType&&ref.sqliteType!=='integer'?'':key(ref);
        if(!id){warnings.push({code:'LR_DEVELOP_REFERENCE',message:t('lightroom.import.missingIdWarning', { table: name }, '{table} · 사진 ID가 없어 원자료로 보존합니다.')});continue;}
        if(!byImage.has(id))byImage.set(id,row.text??row.settings??row.developSettings);
        else warnings.push({imageId:id,code:'LR_DEVELOP_DUPLICATE',message:t('lightroom.import.duplicateSettingsWarning', null, '중복 현상 설정은 첫 행만 변환합니다.')});
      }
    }
    return byImage;
  }
  function applyDevelop(doc,asset,image,text,model,connection,warnings){
    const W=typeof module==='object'&&module.exports?require('./work-recipes.js'):globalThis.WorkRecipes;
    try{
      if(W.get(doc,asset.assetId))return false;
      const parsed=parseLua(text),fields=parsed.value?.settings??parsed.settings??parsed;
      const {settings,ignored,warnings:notes}=translateDevelop(fields,model);
      if(ignored.length)notes.push(t('lightroom.import.ignoredWarning', { fields: ignored.join(', ') }, '원자료 전용 · {fields}'));
      if(notes.length)warnings.push({imageId:image.id,code:'LR_DEVELOP_APPROXIMATE',message:notes.join(' / ')});
      const work={processingModel:settings.processingModel,activeId:1,nextId:2,steps:[{id:1,name:'Lightroom',settings,icons:[]}]};
      const raw=globalThis.RawImport?.isRaw(image.filename)??(/^(RAW|DNG)$/i.test(asset.media.format)||/\.(arw|dng|cr[23]|nef|nrw|raf|orf|rw2|pef|srw|raw|3fr|fff|iiq|rwl|kdc|mos)$/i.test(image.filename));
      const source={version:1,photoId:'catalog-'+asset.assetId,filename:image.filename,folder:image.path.split('/').slice(0,-1).join('/'),
        kind:raw?'raw':'jpeg',width:asset.media.originalWidth||300,height:asset.media.originalHeight||200,identity:{assetId:asset.assetId,sha256:connection.sha256}};
      W.put(doc,asset.assetId,W.record(work,source));
      return true;
    }catch(error){
      warnings.push({imageId:image.id,code:'LR_DEVELOP_PRESERVED',message:t('lightroom.import.preservedWarning', { message: error.message }, '{message} · 현상 원자료를 보존합니다.')});
      return false;
    }
  }
  function namespaceFor(doc,snapshot){
    const sources=Object.entries(sourceStores(doc)),source=snapshot.source;
    const same=sources.find(([,s])=>s.source.sha256===source.sha256);
    if(same)return same[0];
    const related=sources.filter(([,s])=>source.stableId&&s.source.stableId===source.stableId);
    return related.length===1?related[0][0]:source.sha256;
  }
  function describe(snapshot,{labels}={}){
    const tables=snapshot.tables;
    function index(name){
      const rows=new Map();
      for(const row of tables[name]){
        const id=key(row.id_local);
        if(!id||rows.has(id))fail('LR_INVALID_ID',t('lightroom.import.duplicateId', { table: name }, '{table} · 원본 ID가 없거나 중복됩니다.'));
        rows.set(id,row);
      }
      return rows;
    }
    const files=index('AgLibraryFile'),folders=index('AgLibraryFolder'),roots=index('AgLibraryRootFolder');
    const errors=[],warnings=[],images=[];
    for(const name of ['rating','pick','masterImage','copyName'])if(!snapshot.columns.Adobe_images?.includes(name))warnings.push({code:'LR_OPTIONAL_COLUMN_ABSENT',message:t('lightroom.import.missingColumn', { column: name }, 'Adobe_images.{column}이 없어 해당 값을 가져오지 않습니다.')});
    for(const row of tables.Adobe_images){try{
      if(row.id_local==null||!key(row.id_local))fail('LR_MISSING_IMAGE_ID',t('lightroom.import.imageIdError', null, '원 이미지 ID가 없습니다.'));
      const file=files.get(key(row.rootFile)),folder=file&&folders.get(key(file.folder)),root=folder&&roots.get(key(folder.rootFolder));
      if(!file||!folder||!root||row.rootFile==null||file.folder==null||folder.rootFolder==null)fail('LR_MISSING_REFERENCE',t('lightroom.import.referenceError', null, '파일·폴더·루트 참조가 없습니다.'));
      const fallback=typeof file.baseName==='string'&&file.baseName&&(file.extension==null||typeof file.extension==='string')
        ?[file.baseName,(file.extension||'').replace(/^\./,'')].filter(Boolean).join('.'):'';
      const filename=file.idx_filename||file.filename||fallback;
      if(typeof filename!=='string'||!filename||folder.pathFromRoot!=null&&typeof folder.pathFromRoot!=='string')fail('LR_INVALID_FILENAME',t('lightroom.import.filenameError', null, '파일 또는 폴더 이름을 읽을 수 없습니다.'));
      relative(filename);if(filename.includes('/')||filename.includes('\\'))fail('LR_UNSAFE_PATH',t('lightroom.import.separatorError', null, '파일명에 경로가 포함되어 있습니다.'));
      const parent=String(folder.pathFromRoot||'').replaceAll('\\','/');
      const path=relative(parent&&!parent.endsWith('/')?parent+'/'+filename:parent+filename);
      const rating=typeof row.rating==='string'&&/^[0-5]$/.test(row.rating)?Number(row.rating):row.rating;
      const pick=typeof row.pick==='string'&&/^(1|-1|0)$/.test(row.pick)?Number(row.pick):row.pick;
      images.push({label:labelFor(row,labels),id:key(row.id_local),fileId:key(file.id_local),folderId:key(folder.id_local),rootId:key(root.id_local),filename,path,virtual:row.masterImage!=null&&Number(row.masterImage)!==0&&key(row.masterImage)!==key(row.id_local),masterId:key(row.masterImage),rating:Number.isInteger(rating)&&rating>=0&&rating<=5?rating:0,review:pick===1?'pass':pick===-1?'fail':'unmarked',row});
      if(row.rating!=null&&!(Number.isInteger(rating)&&rating>=0&&rating<=5))warnings.push({imageId:key(row.id_local),code:'LR_RATING_PRESERVED',message:t('lightroom.import.ratingWarning', null, '범위 밖 별점은 원자료로만 보존합니다.')});
      if(row.pick!=null&&![0,1,-1].includes(pick))warnings.push({imageId:key(row.id_local),code:'LR_FLAG_PRESERVED',message:t('lightroom.import.flagWarning', null, '알 수 없는 플래그는 원자료로만 보존합니다.')});
    }catch(error){errors.push({imageId:key(row.id_local),code:error.code||'LR_RECORD_UNSUPPORTED',message:error.message});}}
    if(new Set(tables.Adobe_images.map(v=>key(v.id_local))).size!==tables.Adobe_images.length)fail('LR_DUPLICATE_ID',t('lightroom.import.duplicateImage', null, '중복 Lightroom image ID가 있습니다.'));
    for(const name of ['AgLibraryCollection','AgLibraryCollectionImage','AgLibraryKeyword','AgLibraryKeywordImage'])if(!tables[name])warnings.push({code:'LR_OPTIONAL_TABLE_ABSENT',message:t('lightroom.import.missingTable', { table: name }, '{table} 테이블이 없어 해당 항목을 매핑하지 않습니다.')});
    return {images,roots:[...roots.values()],errors,warnings};
  }
  const sourceStores=doc=>{const ext=doc.extensions?.lightroomImports;if(ext?.version!==version||!ext.sources||Array.isArray(ext.sources)||typeof ext.sources!=='object')return {};const refs=v=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.values(v).every(x=>typeof x==='string');return Object.fromEntries(Object.entries(ext.sources).filter(([,s])=>s&&typeof s.source?.filename==='string'&&/^[a-f0-9]{64}$/.test(s.source?.sha256)&&refs(s.fileAssets)&&refs(s.imageAssets)));};
  function opaqueSource(value){const {filename,sha256,byteLength,lastModified,walMode,dbVersion,stableId,sqliteVersion,schemaSignature,...extra}=value;return extra;}
  const displayName=(name,id)=>{const v=String(name||'').trim().normalize('NFC')||t('lightroom.import.unnamedLabel', null, '이름 없음');return v.length<=100?v:Array.from(v).slice(0,36).join('')+' … '+key(id).slice(-20);};
  function hierarchy(index,id,nameField){let current=index.get(key(id)),parts=[],seen=new Set();while(current){const k=key(current.id_local);if(seen.has(k))fail('LR_HIERARCHY_CYCLE',t('lightroom.import.cycleError', null, '계층 순환을 발견했습니다.'));seen.add(k);if(current[nameField])parts.unshift(String(current[nameField]));const parent=key(current.parent);if(parent&&parent!=='0'&&!index.has(parent))fail('LR_MISSING_PARENT',t('lightroom.import.parentError', null, '원 계층의 부모를 찾을 수 없습니다.'));current=index.get(parent);}return parts.join(' / ');}
  function merge(doc,snapshot,{namespace=namespaceFor(doc,snapshot),resolved=new Map(),sidecars=[],labels,develop=true,model}={}){
    M.validate(doc);if(snapshot.version!==version||!/^[a-zA-Z0-9_-]{1,100}$/.test(namespace)||['__proto__','constructor','prototype'].includes(namespace))fail('LR_INVALID_PLAN',t('lightroom.import.planError', null, '가져오기 식별자가 올바르지 않습니다.'));
    const oldExtension=doc.extensions?.lightroomImports;if(oldExtension&&(oldExtension.version!==version||!oldExtension.sources||typeof oldExtension.sources!=='object'||Array.isArray(oldExtension.sources)||Object.keys(sourceStores(doc)).length!==Object.keys(oldExtension.sources).length))fail('LR_EXTENSION_VERSION',t('lightroom.import.extensionError', null, '미지원/손상된 Lightroom 확장을 덮어쓰지 않습니다.'));
    const next=structuredClone(doc),described=describe(snapshot,{labels}),sources=sourceStores(next),previous=Object.hasOwn(sources,namespace)?sources[namespace]:null;
    if(previous?.source.stableId&&snapshot.source.stableId&&previous.source.stableId!==snapshot.source.stableId)fail('LR_SOURCE_MISMATCH',t('lightroom.import.sourceError', null, '선택한 이전 가져오기와 원 카탈로그 식별자가 다릅니다.'));
    const prefix='lr:'+namespace+':',imageAssets={...(previous?.imageAssets||{})},fileAssets={...(previous?.fileAssets||{})},duplicates=[],connections=[],unresolvedRecords=[];
    const assetsById=new Map(next.assets.map(a=>[a.assetId,a])),assetsByHash=new Map(next.assets.filter(a=>a.identity?.sha256).map(a=>[a.identity.sha256,a]));
    const developRows=develop?developIndex(snapshot.tables,described.warnings):new Map();
    const labelTags=new Map(next.tags.map(t=>[t.name.toLowerCase(),t]));
    let added=0,unresolved=0,developed=0;
    for(const image of described.images.slice().sort((a,b)=>Number(a.virtual)-Number(b.virtual))){
      const connection=resolved.get(image.fileId),sha=connection?.sha256;
      let asset=assetsById.get(imageAssets['image:'+image.id])||assetsById.get(fileAssets['file:'+image.fileId]);
      if(!asset&&sha)asset=assetsByHash.get(sha);
      const identityChanged=!!(asset?.identity?.sha256&&sha&&asset.identity.sha256!==sha);
      if(identityChanged)described.warnings.push({imageId:image.id,code:'LR_SOURCE_IDENTITY_CHANGED',expectedSHA256:asset.identity.sha256,actualSHA256:sha,message:t('lightroom.import.identityWarning', null, '원본 내용이 기존 asset과 다릅니다. 기존 편집/원본 정체성을 유지하며 연결하지 않았습니다.')});
      const locator={kind:'relative-file',rootId:prefix+'root:'+image.rootId,relativePath:image.path};
      const fresh=!asset;
      if(!asset){const assetId=prefix+'file:'+encodeURIComponent(image.fileId);asset={assetId,media:{filename:image.filename,format:String(image.row.fileFormat||image.filename.split('.').pop()).toUpperCase()},identity:{...(sha?{sha256:sha}:{})},locators:[locator]};for(const [src,dst]of [['fileWidth','originalWidth'],['fileHeight','originalHeight']])if(Number.isSafeInteger(image.row[src])&&image.row[src]>0)asset.media[dst]=image.row[src];next.assets.push(asset);next.annotations[assetId]={review:image.review,rating:image.rating,tagIds:[]};added++;}
      else{duplicates.push({imageId:image.id,assetId:asset.assetId,reason:identityChanged?'identity-conflict':sha&&asset.identity?.sha256===sha?'sha256':'source-id'});if(!identityChanged&&!asset.locators.some(v=>v.rootId===locator.rootId&&v.relativePath===locator.relativePath))asset.locators.push(locator);if(sha&&!asset.identity?.sha256)asset.identity={...asset.identity,sha256:sha};}
      if(fresh&&image.label){
        const name=displayName('Lightroom · '+image.label.name,image.id);
        let tag=labelTags.get(name.toLowerCase());
        if(!tag){
          tag={tagId:prefix+'label:'+encodeURIComponent(image.id),name};
          next.tags.push(tag);labelTags.set(name.toLowerCase(),tag);
        }
        const annotation=next.annotations[asset.assetId];
        annotation.colorLabel=image.label.color;
        annotation.lightroomLabel=image.label.name;
        annotation.tagIds.push(tag.tagId);
      }
      // Offline placeholders can receive a recipe when their original is first verified.
      const owned=asset.assetId===prefix+'file:'+encodeURIComponent(image.fileId);
      if(owned&&!image.virtual&&connection?.sha256&&!identityChanged&&developRows.has(image.id)
        &&applyDevelop(next,asset,image,developRows.get(image.id),model,connection,described.warnings))developed++;
      imageAssets['image:'+image.id]=asset.assetId;fileAssets['file:'+image.fileId]=asset.assetId;
      assetsById.set(asset.assetId,asset);if(asset.identity?.sha256)assetsByHash.set(asset.identity.sha256,asset);
      if(connection&&!identityChanged)connections.push({assetId:asset.assetId,fileId:image.fileId,...connection});else{unresolved++;unresolvedRecords.push({imageId:image.id,rootId:image.rootId,relativePath:image.path,filename:image.filename,reason:identityChanged?'identity-changed':'not-selected-or-found'});}
    }
    const tagMap=new Map(),tagRows=snapshot.tables.AgLibraryKeyword||[],tagIndex=new Map(tagRows.map(r=>[key(r.id_local),r])),tagsByName=new Map(next.tags.map(t=>[t.name.toLowerCase(),t]));
    const tagsById=new Map(next.tags.map(t=>[t.tagId,t]));
    for(const row of tagRows){let full;try{full=hierarchy(tagIndex,row.id_local,'name');}catch(error){described.warnings.push({code:error.code,message:error.message});continue;}if(!full)continue;const name=displayName(full,row.id_local);if(full.length>100)described.warnings.push({code:'LR_NAME_ALIAS',message:t('lightroom.import.keywordWarning', null, '긴 키워드 이름은 표시 별칭을 사용하며 원 계층명을 보존합니다.')});
      const tagId=prefix+'keyword:'+encodeURIComponent(key(row.id_local));
      let tag=tagsById.get(tagId)||tagsByName.get(name.toLowerCase());
      if(!tag){
        tag={tagId,name,extensions:{lightroom:{source:namespace,id:key(row.id_local),fullName:full,parentId:key(row.parent)}}};
        next.tags.push(tag);tagsByName.set(name.toLowerCase(),tag);
      }else if(tag.tagId===tagId&&tag.name!==name){
        described.warnings.push({code:'LR_KEYWORD_NAME_PRESERVED',message:t('lightroom.import.tagWarning', { existing: tag.name, incoming: name }, '기존 태그 이름을 유지합니다. {existing} · Lightroom {incoming}')});
      }
      tagMap.set(key(row.id_local),tag.tagId);
    }
    const newAssets=new Set(next.assets.slice(doc.assets.length).map(a=>a.assetId));
    const virtualIds=new Set(described.images.filter(i=>i.virtual).map(i=>i.id));
    for(const row of snapshot.tables.AgLibraryKeywordImage||[]){const assetId=imageAssets['image:'+key(row.image)],tagId=tagMap.get(key(row.tag??row.keyword));if(!virtualIds.has(key(row.image))&&newAssets.has(assetId)&&tagId&&!next.annotations[assetId].tagIds.includes(tagId))next.annotations[assetId].tagIds.push(tagId);}
    const collectionsById=new Map(next.collections.map(c=>[c.collectionId,c])),collectionRows=snapshot.tables.AgLibraryCollection||[],collectionIndex=new Map(collectionRows.map(r=>[key(r.id_local),r])),collectionMembers=new Map(),folderMembers=new Map();
    const memberships=[...(snapshot.tables.AgLibraryCollectionImage||[])];
    memberships.sort((a,b)=>{
      const x=a.positionInCollection,y=b.positionInCollection;
      if(x==null||y==null)return Number(x==null)-Number(y==null);
      return x<y?-1:x>y?1:0;
    });
    const currentIds=new Set(described.images.map(i=>i.id));
    for(const row of memberships){
      const id=key(row.collection),image=key(row.image);
      if(!currentIds.has(image)||!collectionIndex.has(id)){
        described.warnings.push({code:'LR_COLLECTION_REFERENCE',imageId:image,collectionId:id,message:t('lightroom.import.collectionWarning', null, '컬렉션 또는 사진 참조를 찾지 못했습니다.')});
        continue;
      }
      if(!collectionMembers.has(id))collectionMembers.set(id,[]);
      collectionMembers.get(id).push(imageAssets['image:'+image]);
    }
    for(const image of described.images){if(!folderMembers.has(image.folderId))folderMembers.set(image.folderId,[]);folderMembers.get(image.folderId).push(imageAssets['image:'+image.id]);}
    const addCollection=(id,name,assetIds,metadata)=>{const members=[...new Set(assetIds.filter(Boolean))];let c=collectionsById.get(id);if(!c){c={collectionId:id,name:displayName(name,id),assetIds:members,extensions:{lightroom:metadata}};next.collections.push(c);collectionsById.set(id,c);}else{c.assetIds=[...new Set([...c.assetIds,...members])];if(c.extensions?.lightroom?.source===namespace)c.extensions.lightroom={...c.extensions.lightroom,...metadata};}if(name.length>100)described.warnings.push({code:'LR_NAME_ALIAS',message:t('lightroom.import.aliasWarning', null, '긴 컬렉션/폴더 이름은 표시 별칭을 사용하며 원 이름을 보존합니다.')});};
    let mappedCollections=0,preservedCollections=0;
    for(const row of collectionRows){
      const creationId=String(row.creationId||''),known=['','com.adobe.ag.library.collection','com.adobe.ag.library.group','com.adobe.ag.library.smart_collection'];
      if(!known.includes(creationId)){preservedCollections++;described.warnings.push({collectionId:key(row.id_local),code:'LR_COLLECTION_MODULE_PRESERVED',message:t('lightroom.import.moduleWarning', { module: creationId }, '지원하지 않는 컬렉션 모듈 {module}의 원자료/관계를 보존하고 일반 컬렉션으로 변환하지 않습니다.')});continue;}
      let full;try{full=hierarchy(collectionIndex,row.id_local,'name');}catch(error){described.warnings.push({code:error.code,message:error.message});continue;}
      const smart=creationId==='com.adobe.ag.library.smart_collection',group=creationId==='com.adobe.ag.library.group',system=row.systemOnly===1||row.systemOnly===true||row.systemOnly==='1';
      const kind=smart?'smart-collection-snapshot':group?'collection-group':system?'system-collection-snapshot':'collection',label=smart?t('lightroom.import.smartLabel', { name: full }, '스마트 · {name} (규칙 미적용)'):group?t('lightroom.import.groupLabel', { name: full }, '그룹 · {name}'):system?t('lightroom.import.systemLabel', { name: full }, '시스템 · {name} (정적)'):full;
      if(smart)described.warnings.push({collectionId:key(row.id_local),code:'LR_SMART_COLLECTION_STATIC',message:t('lightroom.import.smartWarning', null, '스마트 컬렉션의 저장된 멤버십만 참조하며 Adobe 규칙은 실행하지 않습니다.')});
      addCollection(prefix+'collection:'+key(row.id_local),label,collectionMembers.get(key(row.id_local))||[],{source:namespace,kind,creationId,systemOnly:row.systemOnly??null,id:key(row.id_local),parentId:key(row.parent),fullName:full,smartRulesApplied:false});mappedCollections++;
    }
    for(const folder of snapshot.tables.AgLibraryFolder){const root=described.roots.find(r=>key(r.id_local)===key(folder.rootFolder)),full=[root?.name||root?.absolutePath,folder.pathFromRoot].filter(Boolean).join(' / ');addCollection(prefix+'folder:'+key(folder.id_local),full,folderMembers.get(key(folder.id_local))||[],{source:namespace,kind:'folder',id:key(folder.id_local),rootId:key(folder.rootFolder),pathFromRoot:folder.pathFromRoot});}
    next.extensions ||= {};const extension=next.extensions.lightroomImports;if(extension&&extension.version!==version)fail('LR_EXTENSION_VERSION',t('lightroom.import.extensionVersionError', null, '미지원 Lightroom 확장을 덮어쓰지 않습니다.'));
    const previousSnapshots={...(previous?.previousSnapshots||{})};if(previous&&previous.source.sha256!==snapshot.source.sha256)previousSnapshots[previous.source.sha256]={source:previous.source,schema:previous.schema,...(previous.schemaObjects?{schemaObjects:previous.schemaObjects}:{}),tables:previous.tables,sidecars:previous.sidecars};
    const retainedSidecars=[...new Map([...(previous?.sidecars||[]),...sidecars].map(s=>[(s.kind||'')+':'+s.filename+':'+(s.sha256||s.manifestSHA256),s])).values()];
    next.extensions.lightroomImports={...extension,version,sources:{...sources,[namespace]:{...previous,source:structuredClone(previous?.source.sha256===snapshot.source.sha256?{...opaqueSource(previous.source),...snapshot.source}:snapshot.source),schema:structuredClone(snapshot.columns),schemaObjects:structuredClone(snapshot.schemaObjects),tables:structuredClone(snapshot.tables),imageAssets,fileAssets,sidecars:structuredClone(retainedSidecars),issues:[...described.errors,...described.warnings],rendering:'Supported develop values approximated for connected originals only. Source data retained.',developed,previousSourceSHA256:previous?.source.sha256||null,previousSnapshots}}};
    M.validate(next);return {document:next,namespace,baseCatalogId:doc.catalogId,baseRevision:doc.revision,summary:{developed,imageRecords:snapshot.tables.Adobe_images.length,addedAssets:added,duplicateRecords:duplicates.length,unresolvedImages:unresolved,virtualCopies:described.images.filter(i=>i.virtual).length,failedRecords:described.errors.length,mappedCollections,preservedCollections},duplicates,unresolvedRecords,issues:[...described.errors,...described.warnings],connections};
  }
  function matchPath(root,path){
    const normal=path.normalize('NFC');
    return /^(?:[a-z]:|[\\/]{2})/i.test(root.absolutePath)?normal.toLowerCase():normal;
  }
  async function resolve(snapshot,mappings,{signal,onProgress=()=>{}}={}){
    cancelled(signal);
    const description=describe(snapshot),files=new Map(),resolved=new Map(),issues=[];
    const roots=new Map(description.roots.map(r=>[key(r.id_local),r]));
    for(const [id,root] of roots){
      const paths=new Map();
      for(const entry of mappings.get(id)||[]){
        const path=matchPath(root,relative(entry.path));
        if(!paths.has(path))paths.set(path,[]);
        paths.get(path).push(entry.file);
      }
      files.set(id,paths);
    }
    const unique=new Map(description.images.map(i=>[i.fileId,i]));
    let completed=0;
    for(const image of unique.values()){
      cancelled(signal);
      const path=matchPath(roots.get(image.rootId),image.path),matches=files.get(image.rootId).get(path)||[];
      if(matches.length===1){
        const file=matches[0];
        try{
          const sha256=await digest(await file.arrayBuffer());
          resolved.set(image.fileId,{file,sha256});
        }catch(error){
          issues.push({fileId:image.fileId,code:'LR_FILE_UNREADABLE',message:image.path+' · '+error.message});
        }
        cancelled(signal);
      }else if(matches.length>1){
        issues.push({fileId:image.fileId,code:'LR_AMBIGUOUS_FILE',message:t('lightroom.import.pathWarning', { path: image.path }, '{path} · 중복 경로이므로 원본을 자동 연결하지 않았습니다.')});
      }
      onProgress({phase:'resolve',completed:++completed,total:unique.size});
    }
    return {resolved,issues};
  }
  return {parseLua,translateDevelop,namespaceFor,version,maxFileBytes,maxRecordBytes,maxRows,id:key,extract,describe,merge,resolve,sourceStores,digest,directoryReference,relative};
});
