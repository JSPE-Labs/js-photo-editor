const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
import './web-nr-core.js';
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
export function configureAdmission(provider){if(typeof provider!=='function')throw TypeError(t('webnr.client.providerError', null, 'Admission provider required'));readAdmission=provider;}
function chipPolicy(){
  try{
    const value=readAdmission();
    if(!value||!['GREEN','RED','UNKNOWN'].includes(value.verdict)||typeof value.reason!=='string'||!value.reason.trim()||value.physicalVerified!==false||value.eligible!==undefined&&typeof value.eligible!=='boolean')throw Error(t('webnr.client.policyError', null, 'Invalid chip policy'));
    policy().checked(value);
    return {...structuredClone(value),eligible:value.verdict!=='RED'&&value.eligible!==false};
  }catch{return {verdict:'UNKNOWN',eligible:false,reason:'device-policy-invalid',physicalVerified:false};}
}

const abort=()=>new DOMException(t('webnr.client.cancelled', null, '브라우저 AINR 요청이 취소됐습니다.'),'AbortError');
const policy=()=>globalThis.AINRExecution;
const sourceKey=source=>JSON.stringify([source?.identity?.assetId,source?.identity?.sha256]);
export async function setModel(file,{signal}={}){
  if(active)throw Error(t('webnr.client.modelBusy', null, 'AINR 실행 중에는 모델을 바꿀 수 없습니다.'));
  const request=++revision;selection=null;modelFile=null;
  await WebNRCore.openModel(file,{signal});if(signal?.aborted||request!==revision)throw abort();modelFile=file;
}
export async function capability(){
  const runtime=policy()?.webRuntime;
  let reason='';
  if(!globalThis.isSecureContext)reason=t('webnr.client.secureError', null, '보안 연결에서 WebGPU AINR을 사용할 수 있습니다.');
  else if(!globalThis.crossOriginIsolated||typeof SharedArrayBuffer==='undefined')reason=t('webnr.client.isolationError', null, '현재 페이지의 격리 설정이 RAW 준비를 지원하지 않습니다.');
  else if(!globalThis.navigator?.gpu||typeof Worker==='undefined')reason=t('webnr.client.workerError', null, '현재 브라우저에 필요한 WebGPU Worker 기능이 없습니다.');
  else if(!runtime)reason=t('webnr.client.moduleError', null, '이 판본의 브라우저 AINR 실행 모듈이 준비되지 않았습니다.');
  else if(!modelFile)reason=t('webnr.client.selectFile', null, '검증된 로컬 AINR 모델 파일을 선택하세요.');
  const identity=policy()?.webIdentity,chip=chipPolicy(),runtimeAvailable=!reason,available=runtimeAvailable&&chip.eligible;
  const message=reason||(chip.verdict==='RED'?t('webnr.client.mobileError', null, '이 기기는 모바일 AINR 지원 기준에 미달합니다.'):!chip.eligible?t('webnr.client.deviceError', null, '기기 정책 결과를 확인할 수 없습니다.'):'');
  return {available,message,chipPolicy:chip,runtimeCandidate:{ready:runtimeAvailable,reason,executionAdmissionRequired:true},webExecution:{contract:policy()?.webContract,transportProtocol:'jspe-ainr-web-v1',hostProtocol:'jspe-ainr-web-v1',available,hardwareValidated:false,modes:identity?{normal:{present:runtimeAvailable,available,webChipPolicy:chip,expectedBackend:'burn-webgpu-f32',executionIdentity:identity,actualBackend:null,executionStarted:false,executionAdmissionRequired:true}}:{}}};
}
export async function selectExecution({mode,source}){
  if(mode!=='normal')throw Error(t('webnr.client.modeError', null, '이 브라우저 모델은 일반 모드만 제공합니다.'));
  const cap=await capability();if(!cap.available)throw Error(cap.message);
  const row=cap.webExecution.modes.normal;
  selection=policy().select({contract:policy().webContract,...row,webRevision:revision,webSourceKey:sourceKey(source),hardwareValidated:false},mode);
  return selection;
}
export function isExecutionCurrent(value){return !!selection&&value?.webRevision===revision&&policy().equal(value,selection)&&policy().equal(value.webChipPolicy,chipPolicy());}
export async function run(file,request,{signal,onProgress=()=>{}}={}){
  if(signal?.aborted)throw abort();if(request?.strength===0)return {bypass:true,modelCalls:0};if(active)throw Error(t('webnr.client.busy', null, '브라우저 AINR은 한 번에 한 작업만 실행합니다.'));
  const selected=selection,heldModel=modelFile;
  if(!selected)throw abort();const expected=policy().begin(selected,request.execution?.asShotWb,request.execution?.requestId);
  if(!policy().equal(request.execution,expected.execution)||request.expectedBackend!==selected.expectedBackend)throw abort();
  if(!isExecutionCurrent(selected)||sourceKey(request.source)!==selected.webSourceKey||!policy().equal(request.expectedExecutionIdentity,selected.executionIdentity)||request.execution.mode!=='normal'||!policy().equal(request.execution.chipPolicy,selected.webChipPolicy))throw abort();
  const token={worker:null};active=token;
  const invoke=async(url,message,transfers,timeout)=>{
    if(signal?.aborted)throw abort();const worker=new Worker(url,{type:'module'});token.worker=worker;let stop,timer;
    try{return await new Promise((resolve,reject)=>{
      stop=()=>reject(abort());signal?.addEventListener('abort',stop,{once:true});
      timer=setTimeout(()=>reject(Error(t('webnr.client.timeout', null, '브라우저 AINR 작업 제한 시간을 넘었습니다. 이전 결과를 유지합니다.'))),timeout);
      worker.onerror=event=>{event.preventDefault();reject(Error(event.message||t('webnr.client.executionError', null, '브라우저 AINR Worker 오류')));};
      worker.onmessageerror=()=>reject(Error(t('webnr.client.responseError', null, '브라우저 AINR 결과를 읽지 못했습니다.')));
      worker.onmessage=({data})=>{try{
        if(signal?.aborted||modelFile!==heldModel||!isExecutionCurrent(selected)){reject(abort());return;}
        if(data?.progress){onProgress(data.progress);return;}
        if(data?.error){reject(Object.assign(Error(data.error.message),{code:data.error.code}));return;}
        resolve(data);
      }catch(error){reject(error);}};
      worker.postMessage(message,transfers);
    });}finally{clearTimeout(timer);signal?.removeEventListener('abort',stop);worker.terminate();if(token.worker===worker)token.worker=null;}
  };
  try{
    onProgress({phase:t('webnr.client.normalizePhase', null, '원본 센서 정규화'),value:null});
    const prepared=await invoke('/raw-nr-worker.mjs',{file,request},[],120000);
    if(!(prepared?.packed?.data instanceof Float32Array)||!(prepared.original instanceof Float32Array))throw Error(t('webnr.client.sensorError', null, '센서 입력 형식이 다릅니다.'));
    // Sensor WASM heap is retired before the dedicated GPU session starts.
    const result=await invoke('/web-nr-worker.mjs',{type:'infer',fileName:file.name,prepared,request,modelFile:heldModel,runtime:policy().webRuntime,workingBudgetBytes:1073741824},[prepared.packed.data.buffer,prepared.original.buffer],1200000);
    if(!(result?.payload instanceof Float32Array)||!result.report||!result.recipe)throw Error(t('webnr.client.resultError', null, '브라우저 AINR 결과 형식이 다릅니다.'));
    return result;
  }finally{token.worker?.terminate();if(active===token)active=null;}
}

globalThis.PhotoWebNR=Object.freeze({kind:'web',capability,setModel,configureAdmission,selectExecution,isExecutionCurrent,run,get modelName(){return modelFile?.name||'';}});
globalThis.dispatchEvent?.(new Event('web-nr-ready'));
