const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
importScripts('/vendor/sql.js/sql-wasm.js','/catalog-model.js','/lightroom-import.js');
onmessage=async event=>{
  const {id,file}=event.data;let db;
  try{
    if(file.size>LightroomImport.maxFileBytes)throw Error(t('lightroom.worker.sizeError', null, '현재 웹 가져오기는 .lrcat 128MiB 이하를 지원합니다.'));
    const bytes=new Uint8Array(await file.arrayBuffer());if(new TextDecoder().decode(bytes.subarray(0,16))!=='SQLite format 3\0')throw Error(t('lightroom.worker.sqliteError', null, 'SQLite .lrcat 파일이 아닙니다. ZIP 백업은 먼저 압축을 푸세요.'));
    const sha256=await LightroomImport.digest(bytes),SQL=await initSqlJs({locateFile:()=>'/vendor/sql.js/sql-wasm.wasm'});db=new SQL.Database(bytes);
    const snapshot=await LightroomImport.extract(db,{filename:file.name,sha256,byteLength:file.size,lastModified:file.lastModified,walMode:bytes[18]===2},{onProgress:progress=>postMessage({id,progress})});postMessage({id,snapshot});
  }catch(error){postMessage({id,error:{name:error.name,code:error.code||'LR_READ_FAILED',message:error.message}});}finally{db?.close();}
};
