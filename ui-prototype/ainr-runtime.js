(function(root,factory){const api=factory();root.AINRRuntime=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const preferredWebs=new WeakMap(),hardwareProbes=new WeakMap();
  function recommendMode({deviceClass,vendor,architecture,description,maxStorageBufferBindingSize,maxBufferSize,hardwareConcurrency,deviceMemory}){
    const gpu=[vendor,architecture,description].join(' ');
    if(deviceClass==='mobile'||deviceMemory>0&&deviceMemory<=4||hardwareConcurrency>0&&hardwareConcurrency<=2||
       maxBufferSize>0&&maxBufferSize<256*2**20||/swiftshader|llvmpipe/i.test(gpu))return 'nano';
    if(/iris|uhd|integrated|radeon.*(?:graphics|\d{3}m)\b/i.test(gpu)&&!/radeon.*\brx\b/i.test(gpu))return 'mini';
    return /nvidia|\b(?:rtx|gtx)\s*\d|radeon.*\brx\b|apple/i.test(gpu)||maxStorageBufferBindingSize>=512*2**20?'normal':'mini';
  }
  function detectHardware(device,nav=globalThis.navigator){
    if(!hardwareProbes.has(nav))hardwareProbes.set(nav,(async()=>{
      let adapter;
      try{adapter=await nav.gpu?.requestAdapter({powerPreference:'high-performance'});}catch{/* Private or unavailable GPU hints. */}
      const {vendor='',architecture='',description=''}=adapter?.info||{};
      const {maxBufferSize=0,maxStorageBufferBindingSize=0}=adapter?.limits||{};
      const spec={deviceClass:device.deviceClass,vendor,architecture,description,maxBufferSize,maxStorageBufferBindingSize,
        hardwareConcurrency:nav.hardwareConcurrency,deviceMemory:nav.deviceMemory};
      return Object.freeze({...spec,mode:recommendMode(spec)});
    })());
    return hardwareProbes.get(nav);
  }
  function preferWeb(runtime,scope=globalThis){if(!isWeb(runtime)||!registered(runtime,scope))throw Error(t('ainr.runtime.webRequired', null, '등록된 Web 실행기가 필요합니다.'));preferredWebs.set(scope,runtime);}
  async function modelProvider(file,scope=globalThis){const magic=new TextDecoder().decode(await file.slice(0,8).arrayBuffer());const runtime=magic==='JSPEWNR1'?scope.PhotoWebNR:magic==='JSPEMIX1'?scope.PhotoMixedNR:null;if(!runtime||!registered(runtime,scope)||typeof runtime.setModel!=='function')throw Error(t('ainr.runtime.formatError', null, '선택한 모델 형식의 Web 실행기가 준비되지 않았습니다.'));return runtime;}
  function provider(scope=globalThis){
    if(typeof scope.PhotoNativeNR?.run==='function')return scope.PhotoNativeNR;
    const preferredWeb=preferredWebs.get(scope);if(preferredWeb)return registered(preferredWeb,scope)?preferredWeb:null;
    if(scope.PhotoWebNR?.kind==='web'&&typeof scope.PhotoWebNR.run==='function')return scope.PhotoWebNR;
    if(scope.PhotoMixedNR?.kind==='web'&&typeof scope.PhotoMixedNR.run==='function')return scope.PhotoMixedNR;
    return null;
  }
  function providers(scope=globalThis){return [typeof scope.PhotoNativeNR?.run==='function'?scope.PhotoNativeNR:null,scope.PhotoWebNR?.kind==='web'&&typeof scope.PhotoWebNR.run==='function'?scope.PhotoWebNR:null,scope.PhotoMixedNR?.kind==='web'&&typeof scope.PhotoMixedNR.run==='function'?scope.PhotoMixedNR:null].filter((value,index,array)=>value&&array.indexOf(value)===index);}
  function registered(runtime,scope=globalThis){return providers(scope).includes(runtime);}
  function isWeb(runtime){return runtime?.kind==='web';}
  async function capability(runtime,{fetch:fetcher=globalThis.fetch}={}){
    if(!runtime)return {available:false,message:t('ainr.runtime.moduleError', null, '이 환경의 AINR 실행 모듈이 준비되지 않았습니다.')};
    if(isWeb(runtime)){if(typeof runtime.capability!=='function')throw Error(t('ainr.runtime.apiError', null, '브라우저 AINR 지원 조회 API가 없습니다.'));return runtime.capability();}
    const response=await fetcher('/native-nr/capability');if(!response.ok)throw Error(t('ainr.runtime.environmentError', null, 'AINR 실행 환경을 확인하지 못했습니다.'));return response.json();
  }
  function available(runtime,cap,mode,execution){
    if(typeof runtime?.run!=='function')return false;
    if(!isWeb(runtime)&&cap?.available!==true)return false;
    if(!isWeb(runtime)&&mode==='legacy')return (typeof cap.legacyAvailable==='boolean'?cap.legacyAvailable:!cap.localExecution);
    const row=isWeb(runtime)?cap?.webExecution:cap?.localExecution;
    if(typeof runtime.selectExecution!=='function'||typeof runtime.isExecutionCurrent!=='function'||row?.available!==true||(isWeb(runtime)?row.transportProtocol||row.hostProtocol:row.hostProtocol)!==(isWeb(runtime)?'jspe-ainr-web-v1':'jspe-ainr-local-host-v1')||typeof row.hardwareValidated!=='boolean'||!Object.hasOwn(row.modes||{},mode))return false;
    try{execution.select({contract:row.contract,...row.modes[mode],hardwareValidated:row.hardwareValidated},mode);return true;}catch{return false;}
  }
  function preparable(runtime,cap,mode){
    const row=cap?.webExecution;
    return isWeb(runtime)&&typeof runtime.setModel==='function'&&typeof runtime.selectExecution==='function'&&typeof runtime.isExecutionCurrent==='function'&&(row?.transportProtocol||row?.hostProtocol)==='jspe-ainr-web-v1'&&Object.hasOwn(row.modes||{},mode)&&row.modes[mode]?.executionIdentity?.mode===mode;
  }
  function choose(rows,mode,preferred,execution,scope=globalThis){
    const preferredWeb=preferredWebs.get(scope);
    const relevant=rows.filter(row=>registered(row.runtime,scope)&&(preferred==='auto'||(isWeb(row.runtime)?'web':'native')===preferred)&&(!isWeb(row.runtime)||!preferredWeb||row.runtime===preferredWeb));
    const priority=r=>!isWeb(r)?0:r===preferredWeb||r===scope.PhotoMixedNR?1:2;
    relevant.sort((a,b)=>priority(a.runtime)-priority(b.runtime));
    const ready=relevant.find(row=>available(row.runtime,row.capability,mode,execution));
    const setup=relevant.find(row=>preparable(row.runtime,row.capability,mode));
    const selected=ready||setup||null;
    return {provider:selected?.runtime||null,capability:selected?.capability||null,ready:!!ready,preparable:!!setup,mode,preferred};
  }
  class Selector {
    constructor({scope=()=>globalThis,fetch:fetcher=globalThis.fetch,execution=()=>globalThis.AINRExecution}={}){this.scope=scope;this.fetch=fetcher;this.execution=execution;this.revision=0;this.value=null;}
    async refresh(mode,preferred='auto',onUpdate=()=>{},recommendedMode){
      const revision=++this.revision,scope=this.scope(),rows=providers(scope).map(runtime=>({runtime,capability:null,error:null,pending:true}));
      const publish=()=>{
        if(revision!==this.revision)return;
        const select=key=>choose(rows,key,preferred,this.execution(),scope);
        let result=select(mode);
        if(recommendedMode&&mode==='legacy'&&!result.ready){
          const choices=[...new Set([recommendedMode,'normal','mini','nano','nano-cpu'])].map(select);
          result=choices.find(row=>row.ready)||choices.find(row=>row.preparable)||result;
        }
        this.value=Object.freeze({...result,revision,rows:rows.map(row=>Object.freeze({...row}))});
        onUpdate(this.value);
      };
      publish();
      await Promise.all(rows.map(async row=>{try{row.capability=await capability(row.runtime,{fetch:this.fetch});}catch(error){row.error=error;row.capability={available:false,message:error.message||t('ainr.runtime.supportError', null, '실행 지원을 확인하지 못했습니다.')};}finally{row.pending=false;publish();}}));
      return revision===this.revision?this.value:{stale:true,revision};
    }
    invalidate(){this.revision++;this.value=null;}
  }
  return Object.freeze({detectHardware,recommendMode,provider,providers,registered,preferWeb,modelProvider,isWeb,capability,available,preparable,choose,Selector});
});
