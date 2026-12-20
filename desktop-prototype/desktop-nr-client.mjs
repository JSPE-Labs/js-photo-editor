// Match the host protocol exactly. Unknown messages pass through unchanged.
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
function hostMessage(message) {
  switch (message) {
    case 'Native AINR 가중치가 설치되지 않았습니다. WebGPU AINR 실행기를 사용하세요.': return t('host.nr.weights.error', null, message);
    case '로컬 Rust CLI 또는 가중치가 없습니다.': return t('host.nr.cli.error', null, message);
    case '최종 LOCAL adapter 배포 pin이 아직 없습니다.': return t('host.nr.pin.error', null, message);
    case '명시적인 LOCAL bundle 절대 경로가 필요합니다.': return t('host.nr.bundlePath.error', null, message);
    case '로컬 AINR 실행기가 설치되지 않았습니다. 실행기 설치를 확인하세요.': return t('host.nr.adapter.error', null, message);
    case '로컬 AINR 모델이 설치되지 않았습니다. 모델 설치를 확인하세요.': return t('host.nr.bundle.error', null, message);
    case '로컬 AINR 실행기 파일이 선택된 버전과 다릅니다. 설치 파일을 확인하세요.': return t('host.nr.adapterVersion.error', null, message);
    case '로컬 AINR 모델 파일이 선택된 버전과 다릅니다. 모델 설치를 확인하세요.': return t('host.nr.bundleVersion.error', null, message);
    case '선택된 로컬 실행기는 이 모드를 지원하지 않습니다.': return t('host.nr.unsupportedMode.error', null, message);
    case '로컬 실행 정리가 확인되지 않아 새 실행을 중지했습니다. 앱을 다시 시작하세요.': return t('host.nr.quarantine.error', null, message);
    default: return message;
  }
}

const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
const aborted=()=>new DOMException(t('desktop.nr.aborted.error', null, '노이즈 감소를 취소했습니다.'),'AbortError');
const protocolError=part=>Object.assign(Error(t('desktop.nr.protocol.error', null, '로컬 NR 응답 형식을 확인할 수 없습니다. 새 결과는 적용하지 않았습니다. 데스크톱 앱과 NR 실행기를 같은 배포본으로 맞춘 뒤 앱을 다시 시작하고 원본을 다시 연결하세요.')),{code:'NATIVE_NR_PROTOCOL',phase:part});
async function readJSON(response,part){
  try{return await response.json();}catch(error){if(error?.name==='AbortError')throw error;throw protocolError(part);}
}

const localContract='jspe-ainr-local-v1',hostProtocol='jspe-ainr-local-host-v1';
let selectionRevision=0,currentSelection=null;
const executionPolicy=()=>{const policy=globalThis.AINRExecution;if(policy?.contract!==localContract||typeof policy.select!=='function')throw protocolError(t('desktop.nr.selection.phase', null, 'LOCAL 선택 계약'));return policy;};
const sourceKey=source=>JSON.stringify([source?.identity?.assetId,source?.identity?.sha256]);
async function localCapability(){
  const response=await fetch('/native-nr/capability',{signal:AbortSignal.timeout(35000)});if(!response.ok)throw protocolError(t('desktop.nr.localCapability.phase', null, 'LOCAL capability'));
  const capability=(await readJSON(response,t('desktop.nr.capabilityRead.phase', null, 'LOCAL capability')))?.localExecution;
  if(capability?.contract!==localContract||capability.hostProtocol!==hostProtocol||capability.available!==true||typeof capability.hardwareValidated!=='boolean')throw Object.assign(Error(hostMessage(capability?.message)||t('desktop.nr.unsupported.error', null, '이 데스크톱 실행기는 새 LOCAL 모드를 지원하지 않습니다.')),{code:'AINR_LOCAL_UNAVAILABLE'});
  return capability;
}
export async function selectExecution({mode,source}){
  const revision=++selectionRevision;currentSelection=null;const policy=executionPolicy(),capability=await localCapability();if(revision!==selectionRevision)throw aborted();
  const row=capability.modes?.[mode];if(!row)throw protocolError(t('desktop.nr.localMode.phase', null, 'LOCAL mode'));
  const selection=policy.select({contract:localContract,...row,hardwareValidated:capability.hardwareValidated,hostSelectionRevision:revision,hostSourceKey:sourceKey(source)},mode);currentSelection=selection;return selection;
}
export function isExecutionCurrent(snapshot){
  try{return !!currentSelection&&snapshot?.hostSelectionRevision===selectionRevision&&executionPolicy().equal(snapshot,currentSelection);}catch{return false;}
}
function checkExecution(request,snapshot=currentSelection){
  if(request.execution===undefined)return;
  const policy=executionPolicy();if(!isExecutionCurrent(snapshot)||request.execution?.contract!==localContract||request.execution.mode!==snapshot.executionIdentity.mode||request.execution.bundleSha256!==snapshot.executionIdentity.bundleSha256||sourceKey(request.source)!==snapshot.hostSourceKey||!policy.equal(request.expectedExecutionIdentity,snapshot.executionIdentity)||!policy.equal(request.expectedBackend,snapshot.expectedBackend))throw aborted();
}

async function prepare(file,request,signal){
  if(signal?.aborted)throw aborted();
  const worker=new Worker('/raw-nr-worker.mjs',{type:'module'});let abort;
  try{return await new Promise((resolve,reject)=>{
    abort=()=>reject(aborted());signal?.addEventListener('abort',abort,{once:true});
    worker.onerror=e=>{e.preventDefault();reject(Error(e.message||t('desktop.nr.prepare.error', null, '원본 센서 준비 실패')));};
    worker.onmessage=({data})=>data.error?reject(Object.assign(Error(data.error.message),{code:data.error.code})):resolve(data);
    worker.postMessage({file,request});
  });}finally{signal?.removeEventListener('abort',abort);worker.terminate();}
}
export async function runNativeNR(file,request,{signal,onProgress=()=>{}}={}){
  const selectedAtStart=currentSelection,assertExecutionCurrent=()=>checkExecution(request,selectedAtStart);
  const call=async(route,options={},requestSignal=signal)=>{
    const r=await fetch('/native-nr/'+route,{...options,signal:requestSignal});
    if(!r.ok){const part=`HTTP ${r.status} · ${route}`,error=await readJSON(r,part);if(typeof error?.message==='string'&&error.message)throw Error(hostMessage(error.message));throw protocolError(part);}return r;
  };
  assertExecutionCurrent();onProgress({phase:t('desktop.nr.normalize.phase', null, '원본 센서 정규화'),value:null});const prepared=await prepare(file,request,signal);if(signal?.aborted)throw aborted();
  const {packed,original,recipe,camera}=prepared,descriptor=packed.descriptor;
  const input=new Uint8Array(packed.data.buffer,packed.data.byteOffset,packed.data.byteLength),originalBytes=new Uint8Array(original.buffer,original.byteOffset,original.byteLength);
  const inputSHA=await hash(input),originalSHA=await hash(originalBytes);
  const meta={version:1,format:'native-nr-normalized-input-v1',source:{path:file.name,sha256:request.source.identity.sha256,assetId:request.source.identity.assetId,metadata:{make:camera.make,model:camera.model,iso:camera.iso}},modelHash:recipe.model.sha256,strength:request.strength,sigmaScale:3.1,wbApplied:false,active:recipe.basis.active,pattern:descriptor.localPattern,black:descriptor.black,white:descriptor.white,profile:{id:packed.profile.id,iso:packed.profile.iso,a:packed.profile.a,b:packed.profile.b,sourceSha256:packed.profile.version},padding:descriptor.modelPadding,fingerprint:packed.fingerprint,input:{file:'input.f32',shape:packed.shape,sha256:inputSHA,bytes:input.byteLength},original:{file:'original.f32',shape:[recipe.basis.active.height,recipe.basis.active.width],sha256:originalSHA,bytes:originalBytes.byteLength}};
  if(request.execution!==undefined)meta.execution=structuredClone(request.execution);
  assertExecutionCurrent();
  let id,finished=false;
  const cancel=()=>{if(id&&!finished)fetch('/native-nr/jobs/'+id,{method:'DELETE'}).catch(()=>{});};
  signal?.addEventListener('abort',cancel,{once:true});
  try{
    const created=await readJSON(await call('jobs',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(meta)},AbortSignal.timeout(request.execution===undefined?30000:45000)),t('desktop.nr.create.phase', null, '작업 생성'));
    if(typeof created?.id!=='string'||!created.id.trim())throw protocolError(t('desktop.nr.id.phase', null, '작업 ID'));id=created.id;
    if(request.execution!==undefined&&(created.executionContract!==localContract||created.hostProtocol!==hostProtocol||!executionPolicy().equal(created.executionIdentity,request.expectedExecutionIdentity)||!executionPolicy().equal(created.expectedBackend,request.expectedBackend)))throw protocolError(t('desktop.nr.verify.phase', null, 'LOCAL 실행 선택 확인'));
    globalThis.PhotoNativeNR.lastRun={id,source:meta.source,recipe:structuredClone(recipe),fingerprint:packed.fingerprint,inputSHA,originalSHA};
    if(signal?.aborted){cancel();throw aborted();}
    assertExecutionCurrent();
    for(const [name,bytes]of [['input',input],['original',originalBytes]])for(let offset=0;offset<bytes.byteLength;offset+=8*1024*1024){
      await call('jobs/'+id+'/'+name,{method:'PUT',headers:{'Content-Type':'application/octet-stream','X-NR-Offset':String(offset)},body:bytes.subarray(offset,Math.min(bytes.length,offset+8*1024*1024))});onProgress({phase:t('desktop.nr.transfer.phase', null, '원본 센서 전달'),value:(offset+Math.min(8*1024*1024,bytes.length-offset))/bytes.length});
    }
    assertExecutionCurrent();
    await call('jobs/'+id+'/run',{method:'POST'});
    const until=performance.now()+1250_000;let status;
    for(;;){
      if(signal?.aborted)throw aborted();if(performance.now()>until)throw Error(t('desktop.nr.timeout.error', null, 'Native NR 작업 시간 초과'));
      status=await readJSON(await call('jobs/'+id),t('desktop.nr.read.phase', null, '작업 상태'));if(!status||typeof status.state!=='string')throw protocolError(t('desktop.nr.status.phase', null, '작업 상태'));globalThis.PhotoNativeNR.lastRun.status=status;
      if(['failed','cancelled'].includes(status.state))throw Object.assign(Error(hostMessage(status.error)||t('desktop.nr.nativeNrCancelled.error', null, 'Native NR cancelled')),{name:status.state==='cancelled'?'AbortError':'Error'});
      if(status.state==='succeeded')break;
      onProgress({phase:t('desktop.nr.processing.phase', null, 'AINR 처리 중'),value:status.progress?.totalTiles?status.progress.completedTiles/status.progress.totalTiles:null});await new Promise(r=>setTimeout(r,1000));
    }
    assertExecutionCurrent();
    if(request.execution!==undefined&&(!executionPolicy().equal(status.request,meta)||status.report?.contract!==localContract||status.report.requestId!==request.execution.requestId||!executionPolicy().equal(status.report.executionIdentity,request.expectedExecutionIdentity)||!executionPolicy().equal(status.report.actualBackend,request.expectedBackend)))throw protocolError(t('desktop.nr.report.phase', null, 'LOCAL 정규화 요청/실행 보고서'));
    if(!status.report||!status.report.source||typeof status.report.source!=='object')throw protocolError(t('desktop.nr.result.phase', null, '결과 보고서'));
    if(status.fingerprint!==packed.fingerprint||status.report.source.sha256!==request.source.identity.sha256||status.report.inputSha256!==inputSHA||status.deltaBytes!==originalBytes.byteLength)throw Error(t('desktop.nr.identity.error', null, 'Native NR 결과 identity가 다릅니다.'));
    const buffer=new ArrayBuffer(status.deltaBytes),bytes=new Uint8Array(buffer);
    for(let offset=0;offset<bytes.length;offset+=8*1024*1024){const chunk=new Uint8Array(await(await call('jobs/'+id+'/delta',{headers:{'X-NR-Offset':String(offset)}})).arrayBuffer());if(chunk.length!==Math.min(8*1024*1024,bytes.length-offset))throw Error(t('desktop.nr.length.error', null, 'Native NR 출력 길이가 다릅니다.'));bytes.set(chunk,offset);}
    if(await hash(bytes)!==status.report.deltaSha256)throw Error(t('desktop.nr.hash.error', null, 'Native NR delta hash가 다릅니다.'));
    const payload=new Float32Array(buffer);if(!payload.every(Number.isFinite))throw Error(t('desktop.nr.nonfinite.error', null, 'Native NR 출력에 비정상 수치가 있습니다.'));
    assertExecutionCurrent();finished=true;globalThis.PhotoNativeNR.lastRun.deltaSHA=status.report.deltaSha256;return {recipe,payload,metrics:status.report.timings,request:status.request??meta,report:status.report};
  }finally{signal?.removeEventListener('abort',cancel);cancel();}
}
globalThis.PhotoNativeNR={run:runNativeNR,lastRun:null};
// Old hosts keep new modes disabled; never publish a relabeled legacy selection.
localCapability().then(()=>{executionPolicy();Object.assign(globalThis.PhotoNativeNR,{selectExecution,isExecutionCurrent});if(typeof renderTools==='function')renderTools(true);}).catch(()=>{});
if(typeof renderTools==='function')renderTools(true);
