(function(root){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const extensions=Object.freeze(['arw','cr2','cr3','nef','nrw','raf','orf','rw2','dng','pef','srw','raw','3fr','fff','iiq','rwl','kdc','mos']);
  const extension=new RegExp(`\\.(${extensions.join('|')})$`,'i');
  const maxFileBytes=256*1024*1024;
  // Only scene DNG gets the larger envelope (a 45–61 MP 32-bit Linear DNG is 515–700 MiB).
  // Legacy decode, mobile and browser raster imports keep their existing file-size limits.
  const sceneFileLimit=name=>/\.dng$/i.test(name)?1024*1024*1024:maxFileBytes;
  function decode(file,options={}) {
    if(!extension.test(file.name))return Promise.reject(Error(t('raw.import.file.error', null, 'RAW 파일을 선택하세요.')));
    if(file.size>maxFileBytes)return Promise.reject(Error(t('raw.import.size.error', null, '현재 RAW 파일 제한은 256 MiB입니다.')));
    if(!root.crossOriginIsolated)return Promise.reject(Error(t('raw.import.isolation.error', null, 'RAW 디코더에 필요한 브라우저 격리 설정이 없습니다. 서버 설정을 확인하세요.')));
    return new Promise((resolve,reject)=>{
      const start=performance.now(),worker=new Worker('/raw-worker.js',{type:'module'});
      const finish=(error,result)=>{clearTimeout(timer);worker.terminate();error?reject(error):resolve({...result,metrics:{...result.metrics,importMs:performance.now()-start}});};
      const timer=setTimeout(()=>finish(Error(t('raw.import.timeout.error', null, 'RAW 디코딩 시간이 120초를 초과했습니다.'))),120000);
      worker.onmessage=({data})=>finish(data.error?Error(data.error):null,data);
      worker.onerror=e=>{e.preventDefault();finish(Error(e.message||t('raw.import.rawWorkerFailed.error', null, 'RAW Worker failed')));};
      worker.onmessageerror=()=>finish(Error(t('raw.import.rawWorkerMessageFailed.error', null, 'RAW Worker message failed')));
      try { worker.postMessage({...options,file}); } catch(error) { finish(error); }
    });
  }
  // Full-resolution demosaicing can occupy hundreds of MiB. Never overlap it
  // when source switching misses the small preview cache.
  let tail=Promise.resolve();
  function queuedDecode(file,options) {
    const result=tail.then(()=>decode(file,options));
    tail=result.catch(()=>{});
    return result;
  }
  function companionIndex(files) {
    const index=new Map();
    for(const file of files) {
      if(!/\.jpe?g$/i.test(file.name))continue;
      const key=(file.webkitRelativePath||file.name).replace(/\.[^.]+$/,'').toLowerCase();
      // Ambiguous duplicate names must not silently select an unrelated image.
      index.set(key,index.has(key)?null:file);
    }
    return index;
  }
  function companionFor(file,index) {
    return index.get((file.webkitRelativePath||file.name).replace(/\.[^.]+$/,'').toLowerCase())||null;
  }
  root.RawImport={decode:queuedDecode,isRaw:name=>typeof name==='string'&&extension.test(name),extensions,extension,maxFileBytes,sceneFileLimit,companionIndex,companionFor};
})(globalThis);
