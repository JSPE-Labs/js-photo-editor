(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./ainr-execution.js'):root.AINRExecution);root.RawDeltaWork=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(X){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const version=1,type='raw-delta',format='normalized-bayer-delta-f32le-v1',maxBytes=1024*1024*1024;
  const model=Object.freeze({id:'nonlocal-matchfilter-rawnoise-25-15-9nbr',version:1,sha256:'b31bc8e21022389b0b209a9d1e6649485ed4dacc552b7ea04612df5f7515fcf2'});
  const fail=(code,message)=>Object.assign(Error(message),{code}),hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
  function canonical(value){if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';return JSON.stringify(value);}
  function assertBasis(b){
    const a=b?.active,n=b?.normalization;
    if(b?.version!==version||typeof b.source?.assetId!=='string'||!b.source.assetId||!hash(b.source.sha256)||!['RGGB','GRBG','GBRG','BGGR'].includes(b.cfa)||!a||!['width','height','rawWidth','rawHeight','left','top'].every(k=>Number.isSafeInteger(a[k]))||a.width<1||a.height<1||a.left<0||a.top<0||a.left+a.width>a.rawWidth||a.top+a.height>a.rawHeight||a.width*a.height*4>maxBytes||n?.version!==1||n.space!=='normalized-bayer-before-wb-v1'||!['black','white'].every(k=>Array.isArray(n[k])&&n[k].length===4&&n[k].every(Number.isFinite))||!n.white.every((v,i)=>v>n.black[i]))throw fail('RAW_DELTA_BASIS',t('raw.delta.identity.error', null, '지원하는 원본 identity·CFA·active 좌표·WB 이전 정규화가 필요합니다.'));
    return b;
  }
  function assertReference(ref){if(ref?.version!==version||ref.format!==format||!hash(ref.sha256)||ref.id!=='sha256:'+ref.sha256||!Number.isSafeInteger(ref.byteLength)||ref.byteLength<4||ref.byteLength%4||ref.byteLength>maxBytes)throw fail('RAW_DELTA_REFERENCE',t('raw.delta.reference.error', null, '지원하지 않는 RAW delta 참조/형식입니다.'));return ref;}
  function assertRecipe(r){
    assertBasis(r?.basis);assertReference(r?.payload);
    if(r.version!==version||canonical(r.model)!==canonical(model)||r.profile?.version!==1||typeof r.profile.id!=='string'||!r.profile.id||!Number.isFinite(r.profile.iso)||r.profile.iso<=0||!['a','b'].every(k=>Array.isArray(r.profile[k])&&r.profile[k].length===4&&r.profile[k].every(v=>Number.isFinite(v)&&v>=0))||!Number.isFinite(r.strength)||r.strength<=0||r.strength>200||r.sigmaScale!==3.1||r.tiling?.version!==1||typeof r.tiling.id!=='string'||!r.tiling.id||!['coreWidth','coreHeight','halo','phase'].every(k=>Number.isSafeInteger(r.tiling[k])&&r.tiling[k]>=0)||r.tiling.coreWidth<1||r.tiling.coreHeight<1||r.payload.byteLength!==r.basis.active.width*r.basis.active.height*4)throw fail('RAW_DELTA_RECIPE',t('raw.delta.recipe.error', null, '지원하지 않는 RAW delta 모델·profile·strength·tiling 레시피입니다.'));
    X.assertStored(r);return r;
  }
  // A delta is a result at one strength, not a scalable residual. The original
  // request id and modelCalls belong to the saved receipt, never to a replay.
  function matches(recipe,{strength,provider,mode,selection,asShotWb}){
    if(recipe.strength!==strength||!X.equal(recipe.model,model))return false;
    if(mode==='legacy')return provider==='native'&&!selection&&!recipe.execution;
    const execution=recipe.execution;
    if(!selection||!execution||execution.mode!==mode||execution.contract!==selection.contract||
       provider!==(execution.contract===X.webContract?'web':'native')||
       !X.equal(recipe.executionIdentity,selection.executionIdentity)||
       (asShotWb&&!X.equal(execution.asShotWb,asShotWb)))return false;
    // Repeat the accepted direct → Burn fallback rule against today's selection.
    if(!X.equal(recipe.executionBackend,selection.expectedBackend)){
      if(!X.mixedBackends||selection.expectedBackend!==X.mixedBackends.direct||
         recipe.executionBackend!==X.mixedBackends.burn||
         !['disabled','rejected'].includes(recipe.executionReceipt?.report?.webResources?.directFallback))return false;
    }
    return true;
  }
  function has(work){const visit=n=>n?.type===type||n?.rawDelta!==undefined||(n?.operations||[]).some(visit);return (work.steps||[]).some(visit);}
  function cards(work){return (work.steps||[]).filter(n=>n.type===type);}
  function assertWork(work){
    let count=0;const visit=(n,depth)=>{if(n.type!==undefined&&n.type!==type&&n.type!=='film-simulation'&&n.type!=='ai-healing')throw fail('RAW_DELTA_TYPE',t('raw.delta.unknownType.error', null, '알 수 없는 typed 작업입니다.'));if(n.type===type||n.rawDelta!==undefined){if(depth||n.type!==type||n.operations?.length||++count>1)throw fail('RAW_DELTA_STACK',t('raw.delta.position.error', null, 'RAW delta는 합치지 않은 원본 단계 카드 하나만 사용할 수 있습니다.'));assertRecipe(n.rawDelta);}for(const child of n.operations||[])visit(child,depth+1);};for(const n of work.steps||[])visit(n,0);
    if(work.sourceDevelop?.rawDelta!==undefined)throw fail('RAW_DELTA_STACK',t('raw.delta.duplicate.error', null, 'RAW delta 정본은 작업 카드이며 sourceDevelop에 중복 저장하지 않습니다.'));return work;
  }
  function assertSource(work,source){assertWork(work);for(const card of cards(work)){const b=card.rawDelta.basis;if(source?.kind!=='raw'||source.identity?.assetId!==b.source.assetId||source.identity.sha256!==b.source.sha256||source.width!==undefined&&source.width!==b.active.width||source.height!==undefined&&source.height!==b.active.height)throw fail('RAW_DELTA_SOURCE_MISMATCH',t('raw.delta.source.error', null, 'RAW delta와 연결된 원본이 다릅니다.'));}return true;}
  function effective(work){assertWork(work);const i=work.steps.findIndex(n=>n.id===work.activeId);return work.steps.slice(i).find(n=>n.type===type&&n.enabled!==false)?.rawDelta||null;}
  function project(work){const r=effective(work);return r?{...(structuredClone(work.sourceDevelop)||{}),rawDelta:structuredClone(r)}:structuredClone(work.sourceDevelop);}
  function key(sourceDevelop){return sourceDevelop?.rawDelta?canonical(assertRecipe(sourceDevelop.rawDelta)):'';}
  function candidate(work,recipe,settings){assertRecipe(recipe);assertWork(work);const old=cards(work)[0],card={...(old||{}),id:old?.id??work.nextId,type,name:t('raw.delta.card.label', null, 'RAW 노이즈 감소'),enabled:true,settings:old?.settings||settings,rawDelta:structuredClone(recipe),icons:old?.icons||[]};const steps=old?work.steps.map(n=>n===old?card:n):[card,...work.steps];return {...work,steps,activeId:old?work.activeId:card.id,nextId:work.nextId+(old?0:1)};}
  function enabledCandidate(work,id,enabled){assertWork(work);if(typeof enabled!=='boolean'||!cards(work).some(c=>c.id===id))throw fail('RAW_DELTA_STACK',t('raw.delta.toggle.error', null, 'RAW delta 카드와 boolean 사용 여부가 필요합니다.'));return {...work,steps:work.steps.map(c=>c.id===id?{...c,enabled}:c)};}
  async function digest(bytes){const crypto=globalThis.crypto||(typeof require==='function'?require('node:crypto').webcrypto:null);const result=await crypto.subtle.digest('SHA-256',bytes);return Array.from(new Uint8Array(result),n=>n.toString(16).padStart(2,'0')).join('');}
  async function yieldDelta(){
    if(globalThis.scheduler?.yield)await globalThis.scheduler.yield();
    else await new Promise(resolve=>setTimeout(resolve,0));
  }
  async function encode(data,{signal}={}){
    const invalid=()=>fail('RAW_DELTA_PAYLOAD',t('raw.delta.payload.error', null, '유한한 signed f32 delta가 필요합니다.'));
    signal?.throwIfAborted();
    if(!(data instanceof Float32Array)||!data.length||data.byteLength>maxBytes)throw invalid();
    // Snapshot once. The caller may reuse the array at the first await.
    const bytes=new Uint8Array(data.byteLength),view=new DataView(bytes.buffer);
    if(new Uint8Array(new Uint16Array([1]).buffer)[0])bytes.set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
    else for(let i=0;i<data.length;i++)view.setFloat32(i*4,data[i],true);
    for(let i=0;i<bytes.length;i+=4){
      if(!Number.isFinite(view.getFloat32(i,true)))throw invalid();
      if(i&&i%4194304===0){await yieldDelta();signal?.throwIfAborted();}
    }
    const sha256=await digest(bytes);signal?.throwIfAborted();
    return {reference:{version,format,id:'sha256:'+sha256,sha256,byteLength:bytes.length},blob:new Blob([bytes])};
  }
  async function verify(ref,blob){
    assertReference(ref);
    if(!blob||blob.size!==ref.byteLength||typeof blob.arrayBuffer!=='function')throw fail('RAW_DELTA_MISSING',t('raw.delta.missingPayload.error', null, 'RAW delta payload가 없거나 크기가 다릅니다.'));
    const buffer=await blob.arrayBuffer();
    if(await digest(buffer)!==ref.sha256)throw fail('RAW_DELTA_HASH',t('raw.delta.hash.error', null, 'RAW delta payload 해시가 다릅니다.'));
    const view=new DataView(buffer);
    for(let i=0;i<buffer.byteLength;i+=4){
      if(!Number.isFinite(view.getFloat32(i,true)))throw fail('RAW_DELTA_PAYLOAD',t('raw.delta.nonfinite.error', null, 'RAW delta에 NaN/Infinity가 있습니다.'));
      if(i&&i%4194304===0)await yieldDelta();
    }
    return blob;
  }
  return Object.freeze({version,type,format,model,maxBytes,fail,canonical,assertBasis,assertReference,assertRecipe,matches,has,cards,assertWork,assertSource,effective,project,key,candidate,enabledCandidate,encode,verify});
});
