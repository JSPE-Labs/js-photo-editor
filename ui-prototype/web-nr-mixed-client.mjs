const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
import './web-nr-core.js';
import {mixedPacing} from './web-nr-mixed-pacing.mjs';
import './web-nr-tensor-input.js';
import './web-nr-mode-input.js';
import './web-nr-parameter-input.js';
import './web-nr-fold-input.js';
import './web-nr-local-model.js';
import './raw-nr-profiles.js';
import './web-nr-mixed-profile.js';
let modelFile=null,revision=0,selection=null,active=null;
function sharedAdmission(){
  const policy=globalThis.ACSDefaultPolicy,collector=globalThis.ACSDeviceInfo;
  if(typeof policy?.ainrEligibility==='function'&&typeof collector?.collect==='function'){
    const result=policy.ainrEligibility(collector.collect(globalThis.navigator||{}));
    return {verdict:result.hardwareVerdict,eligible:result.eligible,reason:result.reason,source:'shared-ainr-policy',physicalVerified:false};
  }
  return {verdict:'UNKNOWN',eligible:true,reason:'hardware-evidence-unavailable',source:'unavailable',physicalVerified:false};
}
let readAdmission=sharedAdmission;
export function configureAdmission(provider){if(typeof provider!=='function')throw TypeError(t('webnr.mixed.providerError', null, 'Admission provider required'));readAdmission=provider;}
function chipPolicy(){
  try{
    const value=readAdmission();
    if(!value||!['GREEN','RED','UNKNOWN'].includes(value.verdict)||typeof value.reason!=='string'||!value.reason.trim()||value.physicalVerified!==false||value.eligible!==undefined&&typeof value.eligible!=='boolean')throw Error(t('webnr.mixed.policyError', null, 'Invalid chip policy'));
    policy().checked(value);
    return {...structuredClone(value),eligible:value.verdict!=='RED'&&value.eligible!==false};
  }catch{return {verdict:'UNKNOWN',eligible:false,reason:'device-policy-invalid',physicalVerified:false};}
}

const abort=()=>new DOMException(t('webnr.mixed.cancelled', null, '브라우저 AINR 요청이 취소됐습니다.'),'AbortError');
const policy=()=>globalThis.AINRExecution;
const sourceKey=source=>JSON.stringify([source?.identity?.assetId,source?.identity?.sha256]);
export async function autoLoadDefaultModel({signal}={}){
  if(modelFile||active||!chipPolicy().eligible)return false;
  const initialRevision=revision;
  const response=await fetch('/web-nr/default-model.json',{signal,cache:'no-store'});
  if(!response.ok)return false;
  const {available,url,name,parts,bytes,sha256}=await response.json();
  if(available!==true||initialRevision!==revision)return false;
  let buf;
  if(parts!==undefined){
    if(!Array.isArray(parts)||!parts.length||parts.length>4||!Number.isSafeInteger(bytes)||bytes<=0||
       bytes>80*1024**2||!/^[a-f0-9]{64}$/.test(sha256)||
       !parts.every(path=>/^\/(?:editor\/)?web-nr\/model-parts\/part-\d{2}\.bin$/.test(path)))throw Error(t('webnr.mixed.manifestError', null, 'Invalid model manifest'));
    const chunks=await Promise.all(parts.map(async path=>{
      const part=await fetch(path,{signal});
      if(!part.ok)throw Error(t('webnr.mixed.partError', null, 'Model part unavailable'));
      return new Uint8Array(await part.arrayBuffer());
    }));
    if(chunks.reduce((n,part)=>n+part.length,0)!==bytes)throw Error(t('webnr.mixed.sizeError', null, 'Model size mismatch'));
    buf=new Uint8Array(bytes);
    let offset=0;
    for(const part of chunks){buf.set(part,offset);offset+=part.length;}
    const hash=await crypto.subtle.digest('SHA-256',buf);
    const actual=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
    if(actual!==sha256)throw Error(t('webnr.mixed.hashError', null, 'Model SHA-256 mismatch'));
  }else{
    if(url!=='/web-nr/selected-modes.jspe-mixed')return false;
    const model=await fetch(url,{signal});
    if(!model.ok)return false;
    buf=await model.blob();
  }
  if(signal?.aborted||initialRevision!==revision||globalThis.PhotoWebNR?.modelName)return false;
  await setModel(new File([buf],name),{signal});
  return true;
}
export async function setModel(file,{signal}={}){
  if(active)throw Error(t('webnr.mixed.fileBusy', null, 'AINR 실행 중에는 모델을 바꿀 수 없습니다.'));
  const request=++revision;selection=null;modelFile=null;
  const metadata=await WebNRLocalModel.loadMetadata({signal}),bundle=await WebNRLocalModel.open(file,{...metadata,signal});
  if(signal?.aborted||request!==revision)throw abort();return prepareBundle(bundle,request,signal);
}
export async function setModelBundle(bundle,{signal}={}){
  if(active)throw Error(t('webnr.mixed.bundleBusy', null, 'AINR 실행 중에는 모델을 바꿀 수 없습니다.'));
  const request=++revision;selection=null;modelFile=null;return prepareBundle(bundle,request,signal);
}
async function prepareBundle(bundle,request,signal){
  if(!(bundle?.files instanceof Map)||!['tableBytes','parameterProofBytes','foldProofBytes'].every(k=>bundle[k]instanceof Uint8Array))throw Error(t('webnr.mixed.proofError', null, '고정 로컬 모델 입력과 proof가 필요합니다.'));
  const snapshots=new Map();
  for(const [mode,cohort]of Object.entries(policy().webMixedModes)){
    if(!cohort.runtime.input.sourceFiles.every(sha=>bundle.files.has(sha)))continue;
    const snapshot={files:new Map(cohort.runtime.input.sourceFiles.map(sha=>{const f=bundle.files.get(sha);return[sha,Blob.prototype.slice.call(f,0,f.size)];})),tableBytes:Uint8Array.from(bundle.tableBytes),parameterProofBytes:Uint8Array.from(bundle.parameterProofBytes),foldProofBytes:Uint8Array.from(bundle.foldProofBytes)};
    const prepared=await WebNRFoldInput.prepareFoldInput(snapshot.tableBytes,snapshot.parameterProofBytes,snapshot.foldProofBytes,{mode,files:snapshot.files,signal});
    try{if(!prepared.parameterInputClosure||prepared.computeQualified!==false||prepared.available!==false)throw Error(t('webnr.mixed.inputError', null, '검증된 parameter 입력 닫힘이 필요합니다.'));if(signal?.aborted||request!==revision)throw abort();snapshots.set(mode,snapshot);}finally{prepared.close();}
  }
  if(!snapshots.size)throw Error(t('webnr.mixed.modeError', null, '완성된 모드 입력이 없습니다.'));
  if(signal?.aborted||request!==revision)throw abort();modelFile={bundles:snapshots,name:bundle.name||t('webnr.mixed.modelLabel', null, '선정 mixed 모델')};
}
export async function capability(){
  let reason='';
  if(!globalThis.isSecureContext)reason=t('webnr.mixed.secureError', null, '보안 연결에서 WebGPU AINR을 사용할 수 있습니다.');
  else if(!globalThis.crossOriginIsolated||typeof SharedArrayBuffer==='undefined')reason=t('webnr.mixed.isolationError', null, '현재 페이지의 격리 설정이 RAW 준비를 지원하지 않습니다.');
  else if(!globalThis.navigator?.gpu||typeof Worker==='undefined')reason=t('webnr.mixed.workerError', null, '현재 브라우저에 필요한 WebGPU Worker 기능이 없습니다.');
  const chip=chipPolicy(),runtimeAvailable=!reason,available=runtimeAvailable&&chip.eligible&&!!modelFile;
  const modes={};for(const[mode,cohort]of Object.entries(policy().webMixedModes)){
    const loaded=modelFile?.bundles.has(mode)===true;
    modes[mode]={present:true,available:runtimeAvailable&&chip.eligible&&loaded,webChipPolicy:chip,expectedBackend:policy().mixedBackends.direct,executionIdentity:cohort.identity,actualBackend:null,executionStarted:false,executionAdmissionRequired:true,message:reason||(!loaded?t('webnr.mixed.selectMode', null, '이 모드의 입력을 포함한 .jspe-mixed 모델 파일을 선택하세요.'):t('webnr.mixed.ready', null, '준비됨'))};
  }
  return {available,message:reason||(!chip.eligible?t('webnr.mixed.deviceError', null, '기기 정책을 확인할 수 없습니다.'):!modelFile?t('webnr.mixed.selectFile', null, '로컬 .jspe-mixed 모델 파일을 선택하세요.'):''),chipPolicy:chip,inputRestriction:WebNRMixedProfile.restriction,photoQualityValidated:false,deviceValidated:false,runtimeCandidate:{ready:runtimeAvailable,executionAdmissionRequired:true},webExecution:{contract:policy().webContract,transportProtocol:'jspe-ainr-web-v1',hostProtocol:'jspe-ainr-web-v1',available,hardwareValidated:false,modes}};
}
export async function selectExecution({mode,source}){
  if(!Object.hasOwn(policy().webMixedModes,mode))throw Error(t('webnr.mixed.unsupported', null, '이 Web 모델에는 요청한 모드가 없습니다.'));
  const cap=await capability(),row=cap.webExecution.modes[mode];if(!row.available)throw Error(row.message||cap.message);
  selection=policy().select({contract:policy().webContract,...row,webRevision:revision,webSourceKey:sourceKey(source),hardwareValidated:false},mode);return selection;
}
export function isExecutionCurrent(value){return !!selection&&value?.webRevision===revision&&policy().equal(value,selection)&&policy().equal(value.webChipPolicy,chipPolicy());}
export async function run(file,request,{signal,onProgress=()=>{},disableDirect=false,targetDutyFraction=1}={}){
  if(signal?.aborted)throw abort();if(request?.strength===0)return {bypass:true,modelCalls:0};if(active)throw Error(t('webnr.mixed.busy', null, '브라우저 AINR은 한 번에 한 작업만 실행합니다.'));
  const selected=selection,heldModel=modelFile;
  if(!selected)throw abort();const expected=policy().begin(selected,request.execution?.asShotWb,request.execution?.requestId);
  if(!policy().equal(request.execution,expected.execution)||request.expectedBackend!==selected.expectedBackend)throw abort();
  if(!isExecutionCurrent(selected)||sourceKey(request.source)!==selected.webSourceKey||!policy().equal(request.expectedExecutionIdentity,selected.executionIdentity)||!heldModel.bundles.has(request.execution.mode)||!policy().equal(request.execution.chipPolicy,selected.webChipPolicy))throw abort();
  mixedPacing(targetDutyFraction);
  const token={worker:null};active=token;
  const invoke=async(url,message,transfers,timeout)=>{
    if(signal?.aborted)throw abort();const worker=new Worker(url,{type:'module'});token.worker=worker;
    let stop,timer,stall,stopping=false;
    try{return await new Promise((resolve,reject)=>{
      const cancel=error=>{
        if(stopping)return;
        stopping=true;
        if(message.type!=='infer'){reject(error);return;}
        // Give the GPU owner a chance to close the graph and destroy its
        // device. A stuck driver or a synchronous kernel cannot hold the UI.
        worker.onmessage=({data})=>{if(!data?.progress)reject(error);};
        worker.onerror=event=>{event.preventDefault();reject(error);};
        clearTimeout(stall);
        stall=setTimeout(()=>reject(error),250);
        try{worker.postMessage({type:'cancel'});}catch{reject(error);}
      };
      stop=()=>cancel(abort());signal?.addEventListener('abort',stop,{once:true});
      const expired=()=>cancel(Error(t('webnr.mixed.timeout', null, '브라우저 AINR 작업 제한 시간을 넘었습니다. 이전 결과를 유지합니다.')));
      timer=setTimeout(expired,timeout);
      const heartbeat=()=>{if(message.type==='infer'){clearTimeout(stall);stall=setTimeout(expired,120000);}};
      heartbeat();
      worker.onerror=event=>{event.preventDefault();reject(Error(event.message||t('webnr.mixed.executionError', null, '브라우저 AINR Worker 오류')));};
      worker.onmessageerror=()=>reject(Error(t('webnr.mixed.responseError', null, '브라우저 AINR 결과를 읽지 못했습니다.')));
      worker.onmessage=({data})=>{try{
        if(signal?.aborted||modelFile!==heldModel||!isExecutionCurrent(selected)){reject(abort());return;}
        if(data?.progress){heartbeat();onProgress(data.progress);return;}
        if(data?.error){reject(Object.assign(Error(data.error.message),{code:data.error.code}));return;}
        resolve(data);
      }catch(error){reject(error);}};
      worker.postMessage(message,transfers);
    });}finally{clearTimeout(timer);clearTimeout(stall);signal?.removeEventListener('abort',stop);worker.terminate();if(token.worker===worker)token.worker=null;}
  };
  try{
    onProgress({phase:t('webnr.mixed.normalizePhase', null, '원본 센서 정규화'),value:null});
    const prepared=await invoke('/raw-nr-worker.mjs',{file,request},[],120000);
    WebNRMixedProfile.assert(prepared?.camera,prepared?.recipe?.profile);
    if(!(prepared?.packed?.data instanceof Float32Array)||!(prepared.original instanceof Float32Array))throw Error(t('webnr.mixed.sensorError', null, '센서 입력 형식이 다릅니다.'));
    // Sensor WASM heap is retired before the dedicated GPU session starts.
    const result=await invoke('/web-nr-mixed-worker.mjs',{type:'infer',disableDirect,targetDutyFraction,fileName:file.name,prepared,request,modelBundle:heldModel.bundles.get(request.execution.mode),runtime:policy().webMixedModes[request.execution.mode].runtime,workingBudgetBytes:1073741824},[prepared.packed.data.buffer,prepared.original.buffer],5400000);
    if(!(result?.payload instanceof Float32Array)||!result.report||!result.recipe)throw Error(t('webnr.mixed.resultError', null, '브라우저 AINR 결과 형식이 다릅니다.'));
    return result;
  }finally{token.worker?.terminate();if(active===token)active=null;}
}

globalThis.PhotoMixedNR=Object.freeze({kind:'web',modelKind:'selected-mixed',capability,autoLoadDefaultModel,setModel,setModelBundle,configureAdmission,selectExecution,isExecutionCurrent,run,get modelName(){return modelFile?.name||'';}});
globalThis.dispatchEvent?.(new Event('web-nr-ready'));
