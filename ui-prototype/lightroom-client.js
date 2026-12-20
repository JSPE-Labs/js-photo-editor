(function(root){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  function readCatalog(file,{signal,onProgress=()=>{}}={}){
    return new Promise((resolve,reject)=>{
      if(signal?.aborted){reject(new DOMException(t('lightroom.client.startCancelled', null, '가져오기 취소'),'AbortError'));return;}
      const worker=new Worker('/lightroom-worker.js'),id=crypto.randomUUID();let settled=false;
      const finish=(error,value)=>{if(settled)return;settled=true;worker.terminate();signal?.removeEventListener('abort',abort);error?reject(error):resolve(value);};
      const abort=()=>finish(new DOMException(t('lightroom.client.readCancelled', null, '가져오기 취소'),'AbortError'));signal?.addEventListener('abort',abort,{once:true});
      worker.onmessage=event=>{const value=event.data;if(value.id!==id)return;if(value.error)finish(Object.assign(Error(value.error.message),value.error));else if(value.snapshot)finish(null,value.snapshot);else if(value.progress){try{onProgress(value.progress);}catch(error){finish(error);}}};
      worker.onerror=event=>finish(Error(event.message||t('lightroom.client.workerError', null, 'SQLite Worker를 실행할 수 없습니다.')));
      worker.onmessageerror=()=>finish(Error(t('lightroom.client.resultError', null, '카탈로그 읽기 결과를 받지 못했습니다.')));
      try{worker.postMessage({id,file});}catch(error){finish(error);}
    });
  }
  root.LightroomCatalogClient={readCatalog};
})(globalThis);
