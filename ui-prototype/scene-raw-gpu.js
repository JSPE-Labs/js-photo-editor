import {sceneRawShader,sceneNormalizedRawShader,sceneFitReduceShader} from './scene-raw-shaders.js';
import {developSceneCpu} from './scene-raw-cpu.js';
import './color-engine.js';
import './scene-tone.js';import './scene-balance.js';import './scene-curves.js';import './scene-oklab.js';import './scene-wheels.js';import './scene-film.js';import './scene-effects.js';import './scene-optics.js';import './scene-lut.js';import './scene-color.js';
import './ainr-execution.js';import './raw-delta-work.js';
import './scene-source-wb.js';
import './scene-raw-profile.js';
import './scene-normalized-bayer.js';
import './raw-frame.js';
import './scene-region.js';

// Scatter developed sensor rows directly into upright RGB without a second full frame.
function copyStripe(values,data,{width:w,height:h,flip},top,count,lease){
  // LibRaw flips the sensor axes before the optional transpose.
  const swap=flip>=4,step=(flip&1?-1:1)*(swap?h:1);
  const xOrigin=flip&1?w-1:0,block=swap?32:w;
  let min=Infinity,max=-Infinity,negative=0,aboveOne=0;
  const core=lease?.core;
  for(let x0=0;x0<w;x0+=block){
    const end=Math.min(x0+block,w);
    for(let y=top;y<top+count;y++){
      const row=flip&2?h-1-y:y;
      const start=swap?xOrigin*h+row:row*w+xOrigin;
      // Ignore halo output, including any artifacts at artificial tile edges.
      if(core&&(y<core.top||y>=core.bottom))continue;
      const first=core?Math.max(x0,core.left):x0,last=core?Math.min(end,core.right):end;
      let dst=(start+first*step)*3,src=((y-top)*w+first)*4;
      for(let x=first;x<last;x++,src+=4,dst+=step*3){
        const r=values[src],g=values[src+1],b=values[src+2];
        if(lease){
          if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b))
            throw Object.assign(Error('Scene contains NaN/Infinity'),{code:'NONFINITE_SCENE'});
          if(r<min)min=r;if(g<min)min=g;if(b<min)min=b;
          if(r>max)max=r;if(g>max)max=g;if(b>max)max=b;
          // Match Math.min/max on ties between +0 and -0.
          if(min===0&&(Object.is(r,-0)||Object.is(g,-0)||Object.is(b,-0)))min=-0;
          if(max===0&&(Object.is(r,0)||Object.is(g,0)||Object.is(b,0)))max=0;
          if(lease.half&&(min < -65504||max>65504))halfOverflow(min,max);
          if(lease.counts){
            negative+=(r<0)+(g<0)+(b<0);aboveOne+=(r>1)+(g>1)+(b>1);
          }
          if(lease.manualHalf){
            data[dst]=SceneColor.toHalf(r);data[dst+1]=SceneColor.toHalf(g);data[dst+2]=SceneColor.toHalf(b);
            continue;
          }
        }
        data[dst]=r;data[dst+1]=g;data[dst+2]=b;
      }
    }
  }
  if(lease){
    if(lease.counts){lease.range.negative+=negative;lease.range.aboveOne+=aboveOne;}
    lease.range.min=Math.min(lease.range.min,min);
    lease.range.max=Math.max(lease.range.max,max);
  }
}

function halfOverflow(min,max){
  throw Object.assign(Error('Scene stripe exceeds binary16 range'),{code:'SCENE_HALF_RANGE_OVERFLOW',maxAbs:Math.max(-min,max)});
}

const FIT_HEADER_BYTES=16;
function mergeRangeHeader(mapped,range,{half=false,counts=true}={}){
  const [inverseMin,high,negative,aboveOne]=new Uint32Array(mapped,0,4);
  // Invert the shader's sortable keys. Even a single NaN/Inf becomes
  // an endpoint, so the extrema also encode both rejection conditions.
  const bits=key=>key<0x80000000?~key:key^0x80000000;
  const [min,max]=new Float32Array(Uint32Array.of(bits(~inverseMin>>>0),bits(high)).buffer);
  if(!Number.isFinite(min)||!Number.isFinite(max))
    throw Object.assign(Error('Scene contains NaN/Infinity'),{code:'NONFINITE_SCENE'});
  if(half&&(min < -65504||max>65504))halfOverflow(min,max);
  range.min=Math.min(range.min,min);range.max=Math.max(range.max,max);
  if(counts){range.negative+=negative;range.aboveOne+=aboveOne;}
  return {min,max};
}
function mergeFitRange(mapped,range){
  return mergeRangeHeader(mapped,range,{half:true,counts:true});
}

export function splitF64To3Limbs(val){
  const f=Math.fround;
  const hi24=f(val);
  const s=f(hi24*4097);
  const a=f(s-f(s-hi24));
  const b=f(hi24-a);
  const c=f(val-a-b);
  return [a,b,c];
}

const alignBuf=size=>Math.max(16,Math.ceil(size/4)*4);

function buildFitSpansQ26(count,scale,limit){
  const buf=new Uint32Array(count*4);
  let maxLen=0;
  const Q26=67108864; // 2^26
  const spans=new Array(count);
  for(let i=0;i<count;i++){
    const a=i*scale,b=(i+1)*scale;
    const first=Math.max(0,Math.min(limit-1,Math.floor(a)));
    const last=Math.max(0,Math.min(limit-1,Math.ceil(b)-1));
    const cov=idx=>Math.max(0,(idx===limit-1?b:Math.min(b,idx+1))-(idx===0?a:Math.max(a,idx)));
    const leftQ=Math.round(cov(first)*Q26);
    const rightQ=Math.round(cov(last)*Q26);
    buf[i*4]=first;buf[i*4+1]=last;buf[i*4+2]=leftQ;buf[i*4+3]=rightQ;
    spans[i]={first,last};
    const len=last-first+1;
    if(len>maxLen)maxLen=len;
  }
  return {buf,spans,maxLen};
}

const MAX_IDLE_POOL_BYTES=256*1024*1024;
const MAX_DISPATCHES_PER_SUBMIT=8;

// LibRaw may encode both greens as 1. Match the normalized Bayer contract
// by assigning G2 to the green site on the blue row.
function bayerPhase(filters){
  const phase=[0,1,2,3].map(i=>SceneRawProfile.cfa(filters,i&1,i>>1));
  phase[phase.indexOf(0)^2]=3;
  return phase.reduce((bits,c,i)=>bits|(c<<(i*2)),0);
}

const GPU_INIT_TIMEOUT_MS=15000;
const GPU_REGION_INIT_TIMEOUT_MS=10000;
const GPU_MAP_TIMEOUT_MS=30000;
const GPU_REGION_MAP_TIMEOUT_MS=15000;

const NON_FALLBACK_CODES=new Set([
  'ABORTED','SCENE_HALF_RANGE_OVERFLOW','NONFINITE_SCENE',
  'SCENE_RAW_UNSUPPORTED','SCENE_NORMALIZED_INVALID','SCENE_NORMALIZED_RANGE',
  'SCENE_SOURCE_STAGE_INVALID','SCENE_BUSY','INVALID_TARGET','INVALID_SOURCE',
  'RAW_DELTA_SOURCE_MISMATCH','SCENE_CONTRACT_REQUIRED','INVALID_SCENE_STORAGE',
]);

function formatGpuFallbackReason(error){
  if(!error)return 'gpu-fallback';
  if(typeof error==='string')return error;
  const code=error.code?String(error.code):'';
  const name=error.name&&error.name!=='Error'?String(error.name):'';
  const msg=error.message?String(error.message):'';
  return [code,name,msg].filter(Boolean).join(': ').slice(0,240)||'gpu-fallback';
}

export function isSceneGpuFallbackError(error,isCancelled=()=>false){
  if(!error||isCancelled())return false;
  if(NON_FALLBACK_CODES.has(error.code))return false;
  if(error.name==='AbortError'&&!error.gpuError&&error.code!=='SCENE_GPU_LOST'&&error.code!=='SCENE_GPU_TIMEOUT')return false;
  if(['SCENE_GPU_UNAVAILABLE','SCENE_GPU_TIMEOUT','SCENE_GPU_LOST','SCENE_GPU_BUDGET','SCENE_GPU_INIT_FAILED'].includes(error.code))return true;
  if(['OperationError','GPUValidationError','GPUOutOfMemoryError','GPUInternalError','GPUPipelineError'].includes(error.name))return true;
  if(typeof globalThis.GPUError==='function'&&error instanceof globalThis.GPUError)return true;
  const msg=String(error.message||'').toLowerCase();
  return msg.includes('webgpu')||msg.includes('gpu')||msg.includes('adapter')||msg.includes('device lost')||msg.includes('shader')||msg.includes('pipeline');
}

function withTimeout(promise,ms,message,code){
  let timer;
  const timeout=new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Object.assign(Error(message),{code})),ms);
  });
  return Promise.race([promise,timeout]).finally(()=>clearTimeout(timer));
}

export class SceneRawDeveloper {
  constructor({forceCpu=false}={}){
    this.resources=[];this.pool=[];this.poolBytes=0;this.poolUseSeq=0;this.deviceEpoch=0;
    this.device=null;this.adapter=null;this.disposed=false;this.pipelineCache=new Map();this.shaderCache=new Map();this.entryCache=new Map();this.fitReduceCache=null;this.busy=false;
    this.forceCpu=Boolean(forceCpu);this.preferCpu=Boolean(forceCpu);this.fallbackReason=this.forceCpu?'force-cpu':null;
    this.lost=false;this.error=null;
    this._lossListeners=new Set();this._lossHookedDevice=null;
  }
  _ensureDeviceLossHook(device){
    if(!device||this._lossHookedDevice===device)return;
    this._lossHookedDevice=device;
    const notify=()=>{
      if(this._lossHookedDevice!==device)return;
      for(const cb of [...this._lossListeners]){
        try{cb();}catch{}
      }
    };
    device.lost?.then?.(notify,notify);
  }
  evictIdlePoolToBudget(maxTotalBytes){
    while(this.poolBytes>maxTotalBytes){
      let victimIdx=-1,oldestSeq=Infinity;
      for(let i=0;i<this.pool.length;i++){
        const entry=this.pool[i];
        if(entry.inUse)continue;
        if((entry.lastUsed??0)<oldestSeq){oldestSeq=entry.lastUsed??0;victimIdx=i;}
      }
      if(victimIdx<0)break;
      const [victim]=this.pool.splice(victimIdx,1);
      try{victim.buffer.destroy();}catch{}
      this.poolBytes-=victim.size;
    }
  }
  destroyPool(){
    for(const entry of this.pool){try{entry.buffer.destroy();}catch{}}
    this.pool=[];this.poolBytes=0;
  }
  markCpuFallback(reason){
    this.releaseBuffers();
    this.destroyPool();
    this.pipelineCache.clear();
    this.shaderCache.clear();
    this.entryCache.clear();
    this.fitReduceCache=null;
    this.deviceEpoch++;
    this._lossListeners.clear();
    this._lossHookedDevice=null;
    try{this.device?.destroy?.();}catch{}
    this.device=null;this.adapter=null;this.lost=false;this.error=null;
    this.preferCpu=true;
    this.fallbackReason=formatGpuFallbackReason(reason);
  }
  raceDeviceOp(promise,{device=null,epoch=null,timeoutMs=GPU_INIT_TIMEOUT_MS,cancelled=()=>false,message='Scene GPU operation timed out',code='SCENE_GPU_TIMEOUT'}={}){
    let timer,poll,settled=false,onLoss=null;
    const abortErr=()=>Object.assign(Error('Scene RAW cancelled'),{name:'AbortError',code:'ABORTED'});
    const lostErr=()=>this.error||Object.assign(Error('Scene GPU lost'),{code:'SCENE_GPU_LOST'});
    const ms=Math.max(1,Number.isFinite(timeoutMs)?timeoutMs:GPU_INIT_TIMEOUT_MS);
    const guard=new Promise((_,reject)=>{
      const fail=err=>{if(!settled){settled=true;reject(err);}};
      if(cancelled()||this.disposed){fail(abortErr());return;}
      if(device&&(this.device!==device||this.deviceEpoch!==epoch||this.lost||this.error)){fail(lostErr());return;}
      timer=setTimeout(()=>fail(Object.assign(Error(message),{code})),ms);
      poll=setInterval(()=>{
        if(cancelled()||this.disposed)fail(abortErr());
        else if(device&&(this.device!==device||this.deviceEpoch!==epoch||this.lost||this.error))fail(lostErr());
      },50);
      if(device){
        this._ensureDeviceLossHook(device);
        onLoss=()=>fail(lostErr());
        this._lossListeners.add(onLoss);
      }
    });
    Promise.resolve(promise).catch(()=>{});
    return Promise.race([promise,guard]).finally(()=>{
      settled=true;
      clearTimeout(timer);
      clearInterval(poll);
      if(onLoss)this._lossListeners.delete(onLoss);
    });
  }
  async ensureEntryPipelines(kind,entries,check=()=>{},{timeoutMs=GPU_INIT_TIMEOUT_MS,cancelled=()=>false}={}){
    const d=this.device,epoch=this.deviceEpoch;
    if(!d)throw Object.assign(Error('No WebGPU device'),{code:'SCENE_GPU_LOST'});
    const deadline=performance.now()+timeoutMs;
    const rem=()=>Math.max(1,deadline-performance.now());
    let cachedShader=this.shaderCache.get(kind);
    if(!cachedShader||cachedShader.epoch!==epoch){
      const module=d.createShaderModule({code:kind==='normalized'?sceneNormalizedRawShader:sceneRawShader});
      const info=await this.raceDeviceOp(module.getCompilationInfo(),{
        device:d,epoch,timeoutMs:rem(),cancelled,message:'Scene GPU shader compilation timed out',code:'SCENE_GPU_TIMEOUT'
      });
      const errors=info.messages.filter(m=>m.type==='error');
      if(errors.length)throw Object.assign(Error(errors.map(m=>m.message).join('\n')),{code:'SCENE_GPU_INIT_FAILED'});
      check();
      if(this.disposed||this.lost||this.device!==d||this.deviceEpoch!==epoch){
        throw Object.assign(Error('Scene GPU invalidated during shader compile'),{code:'SCENE_GPU_LOST'});
      }
      const pipeLayout=d.createPipelineLayout({bindGroupLayouts:[this.layout]});
      cachedShader={epoch,module,pipeLayout};
      this.shaderCache.set(kind,cachedShader);
    }
    const missing=entries.filter(ep=>!this.entryCache.has(`${epoch}:${kind}:${ep}`));
    if(missing.length){
      const compiled=await this.raceDeviceOp(
        Promise.all(missing.map(entryPoint=>
          d.createComputePipelineAsync({layout:cachedShader.pipeLayout,compute:{module:cachedShader.module,entryPoint}}))),
        {device:d,epoch,timeoutMs:rem(),cancelled,message:'Scene GPU pipeline creation timed out',code:'SCENE_GPU_TIMEOUT'}
      );
      check();
      if(this.disposed||this.lost||this.device!==d||this.deviceEpoch!==epoch){
        throw Object.assign(Error('Scene GPU invalidated during pipeline compile'),{code:'SCENE_GPU_LOST'});
      }
      for(let i=0;i<missing.length;i++)this.entryCache.set(`${epoch}:${kind}:${missing[i]}`,compiled[i]);
    }
    return entries.map(ep=>this.entryCache.get(`${epoch}:${kind}:${ep}`));
  }
  async initialize(kind='u16',check=()=>{},initTimeoutMs=GPU_INIT_TIMEOUT_MS,neededEntries=null,cancelled=()=>false){
    const existing=this.pipelineCache.get(kind);
    if(existing&&!existing.fast){this.pipelines=existing;return;} // Mock / legacy 3-pipeline injection
    const targetEntries=neededEntries||(kind==='u16'?['greenPass','colorFitHalfPass','colorPackedF16Pass','colorPackedF32Pass']:['greenPass','colorPackedF16Pass','colorPackedF32Pass']);
    if(existing&&existing.fast&&this.device&&targetEntries.every(ep=>this.entryCache.has(`${this.deviceEpoch}:${kind}:${ep}`))){
      this.pipelines=existing;
      return;
    }
    const deadline=performance.now()+initTimeoutMs;
    const rem=()=>Math.max(1,deadline-performance.now());
    const wrapInit=error=>{
      if(error?.name==='AbortError'||error?.code==='ABORTED')throw error;
      if(!error?.code){
        if(error&&typeof error==='object'){try{error.code='SCENE_GPU_INIT_FAILED';}catch{}}
        if(!error?.code)throw Object.assign(Error(error?.message||String(error)),{name:error?.name||'Error',code:'SCENE_GPU_INIT_FAILED',cause:error});
      }
      throw error;
    };
    if(!this.device){
      if(!globalThis.navigator?.gpu)throw Object.assign(Error('Scene RAW requires WebGPU FP32'),{code:'SCENE_GPU_UNAVAILABLE'});
      try{
        this.adapter=await this.raceDeviceOp(globalThis.navigator.gpu.requestAdapter({powerPreference:'high-performance'}),{
          timeoutMs:rem(),cancelled,message:'Scene GPU requestAdapter timed out',code:'SCENE_GPU_TIMEOUT'
        });
      }catch(error){wrapInit(error);}
      check();
      if(!this.adapter)throw Object.assign(Error('No WebGPU adapter'),{code:'SCENE_GPU_UNAVAILABLE'});
      let timedOut=false;
      let devicePromise;
      try{devicePromise=this.adapter.requestDevice();}catch(error){wrapInit(error);}
      Promise.resolve(devicePromise).then(late=>{if(timedOut||this.disposed)try{late.destroy();}catch{}},()=>{});
      try{
        this.device=await this.raceDeviceOp(devicePromise,{
          timeoutMs:rem(),cancelled,message:'Scene GPU requestDevice timed out',code:'SCENE_GPU_TIMEOUT'
        });
      }catch(error){
        if(error?.code==='SCENE_GPU_TIMEOUT'||error?.code==='ABORTED')timedOut=true;
        wrapInit(error);
      }
      if(!this.device)throw Object.assign(Error('No WebGPU device'),{code:'SCENE_GPU_UNAVAILABLE'});
      if(this.disposed){this.device.destroy();this.device=null;throw Object.assign(Error('Scene RAW disposed'),{name:'AbortError',code:'ABORTED'});}
      const d=this.device;
      this.deviceEpoch++;
      const epoch=this.deviceEpoch;
      d.lost?.then(()=>{if(this.deviceEpoch===epoch){this.lost=true;this.destroyPool();}});
      d.addEventListener?.('uncapturederror',e=>{if(this.deviceEpoch===epoch)this.error=e.error;});
      try{
        this.layout=d.createBindGroupLayout({entries:['read-only-storage','storage','storage','uniform']
          .map((type,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type}}))});
      }catch(error){wrapInit(error);}
    }
    check();
    const d=this.device,epoch=this.deviceEpoch;
    try{
      await this.ensureEntryPipelines(kind,targetEntries,check,{timeoutMs:rem(),cancelled});
      if(this.disposed||this.lost||this.device!==d||this.deviceEpoch!==epoch){
        throw Object.assign(Error('Scene GPU invalidated during init'),{code:'SCENE_GPU_LOST'});
      }
      const get=ep=>this.entryCache.get(`${epoch}:${kind}:${ep}`);
      const pipelines=existing?.fast?existing:[];
      pipelines[0]=get('greenPass')??pipelines[0];
      pipelines[1]=get('colorPass')??pipelines[1];
      if(kind==='u16')pipelines[2]=get('colorFitHalfPass')??pipelines[2];
      pipelines.packedF32=get('colorPackedF32Pass')??pipelines.packedF32;
      pipelines.packedF16=get('colorPackedF16Pass')??pipelines.packedF16;
      pipelines.fast=true;
      this.pipelines=pipelines;
      this.pipelineCache.set(kind,this.pipelines);
    }catch(error){wrapInit(error);}
  }
  async ensureFitReducePipelines(check=()=>{},{timeoutMs=GPU_INIT_TIMEOUT_MS,cancelled=()=>false}={}){
    const d=this.device,epoch=this.deviceEpoch;
    if(this.fitReduceCache&&this.fitReduceCache.epoch===epoch&&this.fitReduceCache.device===d)return this.fitReduceCache;
    if(!d)throw Object.assign(Error('No WebGPU device'),{code:'SCENE_GPU_LOST'});
    const deadline=performance.now()+timeoutMs;
    const rem=()=>Math.max(1,deadline-performance.now());
    const layout=d.createBindGroupLayout({entries:['read-only-storage','read-only-storage','storage','uniform']
      .map((type,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type}}))});
    const module=d.createShaderModule({code:sceneFitReduceShader});
    const info=await this.raceDeviceOp(module.getCompilationInfo(),{
      device:d,epoch,timeoutMs:rem(),cancelled,message:'Scene GPU fit shader compilation timed out',code:'SCENE_GPU_TIMEOUT'
    });
    const errors=info.messages.filter(m=>m.type==='error');
    if(errors.length)throw Object.assign(Error(errors.map(m=>m.message).join('\n')),{code:'SCENE_GPU_INIT_FAILED'});
    check();
    if(this.disposed||this.lost||this.device!==d||this.deviceEpoch!==epoch){
      throw Object.assign(Error('Scene GPU invalidated during fit shader compile'),{code:'SCENE_GPU_LOST'});
    }
    const pipeLayout=d.createPipelineLayout({bindGroupLayouts:[layout]});
    const [horiz,vert]=await this.raceDeviceOp(
      Promise.all(['fitHorizPass','fitVertPass'].map(entryPoint=>
        d.createComputePipelineAsync({layout:pipeLayout,compute:{module,entryPoint}}))),
      {device:d,epoch,timeoutMs:rem(),cancelled,message:'Scene GPU fit pipeline creation timed out',code:'SCENE_GPU_TIMEOUT'}
    );
    check();
    if(this.disposed||this.lost||this.device!==d||this.deviceEpoch!==epoch){
      throw Object.assign(Error('Scene GPU invalidated during fit pipeline compile'),{code:'SCENE_GPU_LOST'});
    }
    this.fitReduceCache={device:d,epoch,layout,horiz,vert};
    return this.fitReduceCache;
  }
  buffer(size,usage){const b=this.device.createBuffer({size:Math.ceil(size/4)*4,usage});this.resources.push(b);return b;}
  leaseBuffer(size,usage,runLeases,maxSize=Infinity,totalBudget=Infinity){
    const need=alignBuf(size);
    const maxAcceptable=Math.min(maxSize,Math.max(need*2,need+262144));
    let bestIdx=-1,bestSize=Infinity;
    for(let i=0;i<this.pool.length;i++){
      const e=this.pool[i];
      if(!e.inUse&&e.usage===usage&&e.size>=need&&e.size<=maxAcceptable&&e.size<bestSize){
        bestIdx=i;bestSize=e.size;
      }
    }
    if(bestIdx>=0){
      const entry=this.pool[bestIdx];
      entry.inUse=true;
      entry.lastUsed=++this.poolUseSeq;
      runLeases.push(entry);
      if(Number.isFinite(totalBudget)&&this.poolBytes>totalBudget){
        this.evictIdlePoolToBudget(totalBudget);
      }
      return entry.buffer;
    }
    if(Number.isFinite(totalBudget)&&this.poolBytes+need>totalBudget){
      this.evictIdlePoolToBudget(Math.max(0,totalBudget-need));
    }
    const buf=this.device.createBuffer({size:need,usage});
    const entry={buffer:buf,size:need,usage,inUse:true,lastUsed:++this.poolUseSeq};
    this.pool.push(entry);
    this.poolBytes+=need;
    runLeases.push(entry);
    return buf;
  }
  releaseLeases(runLeases,destroyAll=false){
    for(const entry of runLeases){
      if(entry.buffer.mapState&&entry.buffer.mapState!=='unmapped'){
        try{entry.buffer.unmap();}catch{}
      }
      entry.inUse=false;
    }
    if(destroyAll||this.lost||this.error||this.disposed){
      this.destroyPool();
      return;
    }
    const maxIdle=Math.min(MAX_IDLE_POOL_BYTES,this.device?.limits?.maxBufferSize??MAX_IDLE_POOL_BYTES);
    // Evict idle buffers by LRU (oldest lastUsed first), dropping single oversized entries first.
    while(this.poolBytes>maxIdle){
      let victimIdx=-1,oldestSeq=Infinity;
      for(let i=0;i<this.pool.length;i++){
        const entry=this.pool[i];
        if(entry.inUse)continue;
        if(entry.size>maxIdle){victimIdx=i;break;}
        if((entry.lastUsed??0)<oldestSeq){oldestSeq=entry.lastUsed??0;victimIdx=i;}
      }
      if(victimIdx<0)break;
      const [victim]=this.pool.splice(victimIdx,1);
      try{victim.buffer.destroy();}catch{}
      this.poolBytes-=victim.size;
    }
  }
  async develop(packet,metadata,options={}){return this.run(packet,metadata,options);}
  async developNormalized(frame,packet,metadata,options={}){return this.run(packet,metadata,options,frame);}
  async run(packet,metadata,options={},normalizedFrame){
    const {cancelled=()=>false,storage='f16',sourceDevelop,identity,byteBudget,regionRows=false,regionCore,fit,forceCpu=false,gpuInitTimeoutMs,gpuMapTimeoutMs}=options;
    if(this.busy)throw Object.assign(Error('Scene developer already owns an active input lease'),{code:'SCENE_BUSY'});
    this.busy=true;
    // Separate user cancellation / disposal from GPU state so GPU loss NEVER poisons CPU fallback.
    const checkCancel=()=>{if(cancelled()||this.disposed)throw Object.assign(Error('Scene RAW cancelled'),{name:'AbortError',code:'ABORTED'});};
    const checkGpu=()=>{checkCancel();if(this.lost||this.error)throw this.error||Object.assign(Error('Scene GPU lost'),{code:'SCENE_GPU_LOST'});};
    const initTimeout=gpuInitTimeoutMs??(regionRows?GPU_REGION_INIT_TIMEOUT_MS:GPU_INIT_TIMEOUT_MS);
    const mapTimeout=gpuMapTimeoutMs??(regionRows?GPU_REGION_MAP_TIMEOUT_MS:GPU_MAP_TIMEOUT_MS);
    const runLeases=[];
    let destroyPoolOnExit=false;
    try{
      checkCancel();
      const start=performance.now(),profile=SceneRawProfile.prepare(packet,metadata,{sourceDevelop}),w=profile.width,h=profile.height;
      const normalized=normalizedFrame===undefined?null:await SceneNormalizedBayer.prepare(normalizedFrame,packet,profile,identity,{storage,byteBudget,check:checkCancel});
      const preparedAt=performance.now();
      const kind=normalized?'normalized':'u16';
      if(forceCpu||this.forceCpu||this.preferCpu){
        return await developSceneCpu(packet,metadata,{
          ...options,disposed:()=>this.disposed,preparedProfile:profile,preparedNormalized:normalized,
          fallbackReason:(forceCpu||this.forceCpu)?'force-cpu':this.fallbackReason,startedAt:start
        },normalizedFrame);
      }
      try{
        const neededEntries=fit
          ?(storage==='f16'&&!normalized?['greenPass','colorFitHalfPass']:['greenPass','colorPass'])
          :[ 'greenPass', storage==='f16'?'colorPackedF16Pass':'colorPackedF32Pass' ];
        await this.initialize(kind,checkGpu,initTimeout,neededEntries,cancelled);checkGpu();
        const d=this.device,initialized=performance.now();
        const swap=profile.flip>=4,displayWidth=swap?h:w,displayHeight=swap?w:h;
        const hasFast=Boolean(this.pipelines?.fast);
        const limit=Math.min(d.limits.maxStorageBufferBindingSize,d.limits.maxBufferSize);
        const poolCap=Math.min(MAX_IDLE_POOL_BYTES,d.limits.maxBufferSize??MAX_IDLE_POOL_BYTES);
        const uniformBytes=144;
        const planeBytes=normalized?normalized.data.byteLength:Math.ceil(w*h/2)*4;
        const producer=normalized?'scene-webgpu-f32-normalized-gradient-c1-v1':'scene-webgpu-f32-gradient-c1-v1';
        const hasErrorScope=typeof d.pushErrorScope==='function'&&typeof d.popErrorScope==='function';

        const awaitMap=async(mappedPromise)=>{
          try{
            await withTimeout(mappedPromise,mapTimeout,'Scene GPU mapAsync timed out','SCENE_GPU_TIMEOUT');
          }catch(error){
            if(error?.code==='SCENE_GPU_TIMEOUT'){
              this.lost=true;
            }else if(!cancelled()&&!this.disposed&&error?.name==='AbortError'){
              error=Object.assign(Error(error.message||'Scene GPU map aborted'),{code:'SCENE_GPU_LOST',gpuError:true,cause:error});
            }
            throw error;
          }
        };

        // ====================================================================
        // FAST PATH 1: GPU Area-Box Fit Downscale (slashing 102MP 816MB -> ~23MB!)
        // ====================================================================
        if(hasFast&&fit&&storage==='f16'&&!normalized&&fit.width<displayWidth&&fit.height<displayHeight){
          const sx=displayWidth/fit.width,sy=displayHeight/fit.height;
          const xSpans=buildFitSpansQ26(fit.width,sx,displayWidth);
          const ySpans=buildFitSpansQ26(fit.height,sy,displayHeight);
          if(xSpans.maxLen<=64&&ySpans.maxLen<=64){
            const fitReduce=await this.ensureFitReducePipelines(checkGpu,{timeoutMs:initTimeout,cancelled});
            checkGpu();
            const geometry=RawFrame.validateRegion(displayWidth,displayHeight,{x:0,y:0,width:displayWidth,height:displayHeight},fit.width,fit.height);
            const tiledUpload=planeBytes>limit;
            // Choose stripe row budget so all buffers fit within device limits and avoid pool thrash.
            let stripe=512;
            for(;;){
              const gp=displayWidth*Math.min(displayHeight,stripe+10);
              const fitTempBytes=FIT_HEADER_BYTES+displayWidth*Math.min(displayHeight,stripe)*8;
              const rawBytes=tiledUpload?Math.ceil(gp/2)*4:planeBytes;
              const horizBytes=fit.width*Math.min(displayHeight,stripe)*12;
              const fitWorkingSet=rawBytes+gp*4+fitTempBytes+horizBytes;
              const poolThrash=stripe>64&&fitWorkingSet>poolCap&&(stripe>>1)>=ySpans.maxLen+2;
              if(!poolThrash&&
                 Math.max(rawBytes,gp*4,fitTempBytes,horizBytes)<=limit&&
                 gp<=128*d.limits.maxComputeWorkgroupsPerDimension&&
                 stripe>=ySpans.maxLen+2)break;
              if(stripe<=32){stripe=0;break;}
              stripe>>=1;
            }
            if(stripe>0){
              // Partition Fit output rows [0..fit.height) into source-bounded chunks
              const chunks=[];
              let oy=0,statsNextRow=0;
              while(oy<fit.height){
                const oy0=oy;
                const srcY0=ySpans.spans[oy0].first;
                let oy1=oy0+1;
                while(oy1<fit.height&&(ySpans.spans[oy1].last+1-srcY0)<=stripe)oy1++;
                const srcY1=ySpans.spans[oy1-1].last+1;
                const statsMinY=Math.max(0,statsNextRow-srcY0);
                statsNextRow=Math.max(statsNextRow,srcY1);
                chunks.push({oy0,oy1,srcY0,srcY1,statsMinY});
                oy=oy1;
              }
              let maxGreenPx=0,maxFitTempBytes=0,maxHorizBytes=0,maxOutFitBytes=0;
              for(const c of chunks){
                const tile=sensorTile(profile,0,c.srcY0,displayWidth,c.srcY1);
                const gp=tile.width*tile.height;
                const srcRows=c.srcY1-c.srcY0;
                const sliceOy=c.oy1-c.oy0;
                if(gp>maxGreenPx)maxGreenPx=gp;
                const ftb=FIT_HEADER_BYTES+displayWidth*srcRows*8;
                if(ftb>maxFitTempBytes)maxFitTempBytes=ftb;
                const hb=fit.width*srcRows*12;
                if(hb>maxHorizBytes)maxHorizBytes=hb;
                const ofb=fit.width*sliceOy*12;
                if(ofb>maxOutFitBytes)maxOutFitBytes=ofb;
              }
              const rawBytes=tiledUpload?Math.ceil(maxGreenPx/2)*4:planeBytes;
              const stagingBytes=FIT_HEADER_BYTES+maxOutFitBytes;
              const stages=chunks.length>1?2:1;

              const raw=this.leaseBuffer(rawBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,runLeases);
              const green=this.leaseBuffer(maxGreenPx*4,GPUBufferUsage.STORAGE,runLeases);
              const fitTemp=this.leaseBuffer(maxFitTempBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST,runLeases);
              const uniform=this.leaseBuffer(uniformBytes,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,runLeases);
              const spansXBuf=this.leaseBuffer(xSpans.buf.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,runLeases);
              const spansYBuf=this.leaseBuffer(ySpans.buf.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,runLeases);
              const horizBuf=this.leaseBuffer(maxHorizBytes,GPUBufferUsage.STORAGE,runLeases);
              const fitOutBuf=this.leaseBuffer(maxOutFitBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC,runLeases);
              const fitUniform=this.leaseBuffer(64,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,runLeases);
              const staging=Array.from({length:stages},()=>this.leaseBuffer(stagingBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ,runLeases));

              const devGroup=d.createBindGroup({layout:this.layout,entries:[raw,green,fitTemp,uniform].map((buffer,binding)=>({binding,resource:{buffer}}))});
              const horizGroup=d.createBindGroup({layout:fitReduce.layout,entries:[fitTemp,spansXBuf,horizBuf,fitUniform].map((buffer,binding)=>({binding,resource:{buffer}}))});
              const vertGroup=d.createBindGroup({layout:fitReduce.layout,entries:[horizBuf,spansYBuf,fitOutBuf,fitUniform].map((buffer,binding)=>({binding,resource:{buffer}}))});

              const params=new ArrayBuffer(uniformBytes),u=new Uint32Array(params),f=new Float32Array(params);
              for(let i=0;i<3;i++)f.set(profile.cameraToDWG[i],8+i*4);
              f.set(profile.black,20);f.set(profile.white,24);f.set(profile.wb,28);
              u[6]=bayerPhase(profile.filters);
              if(!tiledUpload)d.queue.writeBuffer(raw,0,SceneRawProfile.packActive(packet,profile));
              d.queue.writeBuffer(spansXBuf,0,xSpans.buf);
              d.queue.writeBuffer(spansYBuf,0,ySpans.buf);

              const fitParams=new ArrayBuffer(64),fu=new Uint32Array(fitParams),ff=new Float32Array(fitParams);
              const [ix0,ix1,ix2]=splitF64To3Limbs(1/sx);
              const [iy0,iy1,iy2]=splitF64To3Limbs(1/sy);
              ff[8]=ix0;ff[9]=ix1;ff[10]=ix2;ff[11]=0;
              ff[12]=iy0;ff[13]=iy1;ff[14]=iy2;ff[15]=0;

              const upload=tiledUpload?new Uint16Array(rawBytes/2):null;
              const range={min:Infinity,max:-Infinity,negative:0,aboveOne:0,samples:w*h*3};
              const fitData=new Float32Array(fit.width*fit.height*4);
              let readbackBytes=0,wideRange=false;

              const submitChunk=(chunk,buffer)=>{
                checkGpu();
                const tile=sensorTile(profile,0,chunk.srcY0,displayWidth,chunk.srcY1);
                const {width:columns,height:lines,core}=tile;
                const colorWidth=core.right-core.left,colorRows=core.bottom-core.top;
                const srcRows=chunk.srcY1-chunk.srcY0,sliceOy=chunk.oy1-chunk.oy0;
                if(tiledUpload){
                  let src=(packet.top_margin+tile.y)*packet.raw_width+packet.left_margin+tile.x;
                  for(let y=0;y<lines;y++,src+=packet.raw_width)
                    upload.set(packet.data.subarray(src,src+columns),y*columns);
                  d.queue.writeBuffer(raw,0,upload,0,Math.ceil(columns*lines/2)*2);
                }
                u.set([columns,lines,0,lines,colorWidth,colorRows]);
                u[7]=(profile.flip??0)|(chunk.statsMinY<<4);
                u.set([tiledUpload?columns:w,tiledUpload?0:tile.y*w+tile.x,core.left,core.top],32);
                d.queue.writeBuffer(uniform,0,params);

                fu[0]=fit.width;fu[1]=srcRows;fu[2]=sliceOy;fu[3]=displayWidth;
                fu[4]=chunk.srcY0;fu[5]=chunk.oy0;fu[6]=0;fu[7]=0;
                d.queue.writeBuffer(fitUniform,0,fitParams);

                // 4 compute dispatches per submit (strictly <= 8 AMD/Intel iGPU TDR cap!)
                if(hasErrorScope)d.pushErrorScope('validation');
                const encoder=d.createCommandEncoder();
                encoder.clearBuffer(fitTemp,0,FIT_HEADER_BYTES);
                let pass=encoder.beginComputePass();
                pass.setPipeline(this.pipelines[0]);pass.setBindGroup(0,devGroup);
                pass.dispatchWorkgroups(Math.ceil(columns*lines/128));pass.end();
                pass=encoder.beginComputePass();
                pass.setPipeline(this.pipelines[2]);pass.setBindGroup(0,devGroup);
                pass.dispatchWorkgroups(Math.ceil(colorWidth*colorRows/128));pass.end();
                pass=encoder.beginComputePass();
                pass.setPipeline(fitReduce.horiz);pass.setBindGroup(0,horizGroup);
                pass.dispatchWorkgroups(Math.ceil(fit.width/16),Math.ceil(srcRows/8));pass.end();
                pass=encoder.beginComputePass();
                pass.setPipeline(fitReduce.vert);pass.setBindGroup(0,vertGroup);
                pass.dispatchWorkgroups(Math.ceil(fit.width/16),Math.ceil(sliceOy/8));pass.end();

                const fitBytes=fit.width*sliceOy*12;
                const copyTotal=FIT_HEADER_BYTES+fitBytes;
                readbackBytes+=copyTotal;
                encoder.copyBufferToBuffer(fitTemp,0,buffer,0,FIT_HEADER_BYTES);
                encoder.copyBufferToBuffer(fitOutBuf,0,buffer,FIT_HEADER_BYTES,fitBytes);
                d.queue.submit([encoder.finish()]);
                const validationError=hasErrorScope?d.popErrorScope().catch(()=>null):null;
                const mapped=buffer.mapAsync(GPUMapMode.READ,0,copyTotal);
                mapped.catch(()=>{});
                return {chunk,buffer,copyTotal,fitBytes,mapped,validationError};
              };

              const pending=[];
              let nextIdx=0;
              while(nextIdx<chunks.length||pending.length){
                while(nextIdx<chunks.length&&pending.length<staging.length){
                  pending.push(submitChunk(chunks[nextIdx],staging[nextIdx%staging.length]));
                  nextIdx++;
                }
                const job=pending.shift();
                await awaitMap(job.mapped);
                try{
                  if(job.validationError){
                    const valErr=await job.validationError;
                    if(valErr){this.error=valErr;throw valErr;}
                  }
                  checkGpu();
                  const mapped=job.buffer.getMappedRange(0,job.copyTotal);
                  const {min,max}=mergeRangeHeader(mapped,range,{half:true,counts:true});
                  if(min < -64||max>64)wideRange=true;
                  if(!wideRange){
                    const rgb=new Float32Array(mapped,FIT_HEADER_BYTES,job.fitBytes/4);
                    let dst=(job.chunk.oy0*fit.width)*4;
                    for(let i=0;i<rgb.length;i+=3,dst+=4){
                      fitData[dst]=rgb[i];fitData[dst+1]=rgb[i+1];fitData[dst+2]=rgb[i+2];fitData[dst+3]=1;
                    }
                  }
                }finally{job.buffer.unmap();}
              }

              if(!wideRange){
                checkGpu();
                const gpuBytes=runLeases.reduce((n,e)=>n+e.size,0);
                return {
                  initialFit:{
                    width:fit.width,height:fit.height,data:fitData,
                    colorContract:{...fit.color,storage:'f32'},
                    sourceStorage:fit.color.storage,
                    sourceKey:SceneColor.sourceKey(fit.color),
                    originalWidth:displayWidth,originalHeight:displayHeight,...geometry
                  },
                  profile,
                  metrics:{
                    highlightRecovery:{version:'pointwise-c1-camera-v1',mode:'gpu-pointwise',pixels:w*h},
                    highlightRecoveryBytes:0,recoveryMs:0,producer,gpuFit:true,
                    stripeRows:stripe,haloRows:4,computePrecision:'f32',sourceRange:range,
                    storeMs:0,gpuInitMs:initialized-preparedAt,
                    developMs:performance.now()-initialized,totalMs:performance.now()-start,
                    gpuBytes,readbackBytes,
                    adapter:{vendor:this.adapter?.info?.vendor,architecture:this.adapter?.info?.architecture}
                  }
                };
              }
              // Rare wide-range (64 < |v| <= 65504) scene: release leases and fall through to exact wide sampler.
              this.releaseLeases(runLeases);
              runLeases.length=0;
            }
          }
        }

        // ====================================================================
        // FAST PATH 2: GPU-Native Oriented Packed RGB32F / RGB16F + GPU Range
        // (Full-frame & regionRows; eliminates vec4f readback, portrait scatter,
        // and the 128-208ms JS SceneColor.store() second scan!)
        // ====================================================================
        if(hasFast&&!fit){
          const runPacked=async(effectiveStorage)=>{
            const isHalf=effectiveStorage==='f16';
            const colorPipeline=isHalf?this.pipelines.packedF16:this.pipelines.packedF32;
            const halo=regionRows?4:6;
            const flip=profile.flip??0;
            const flipX=(flip&1)!==0,flipY=(flip&2)!==0;
            const core=regionRows?(regionCore||{left:0,right:w,top:0,bottom:h}):null;
            const coreDispW=regionRows?(swap?(core.bottom-core.top):(core.right-core.left)):displayWidth;
            const coreDispH=regionRows?(swap?(core.right-core.left):(core.bottom-core.top)):displayHeight;
            const coreDispLeft=regionRows?(swap?(flipY?h-core.bottom:core.top):(flipX?w-core.right:core.left)):0;
            const coreDispTop=regionRows?(swap?(flipX?w-core.right:core.left):(flipY?h-core.bottom:core.top)):0;
            const tiledUpload=!regionRows&&planeBytes>limit&&!normalized;
            const outBytesFor=(px)=>FIT_HEADER_BYTES+(isHalf?Math.ceil(px/2)*12:px*12);

            let stripe=regionRows?coreDispH:512;
            let greenPixels,outputBytes,rawBytes,stages,exactTotal;
            for(;;){
              const rows=Math.min(coreDispH,stripe);
              if(regionRows){
                greenPixels=w*h;
              }else if(swap){
                greenPixels=displayWidth*Math.min(displayHeight,rows+10);
              }else{
                greenPixels=w*Math.min(h,rows+2*halo);
              }
              outputBytes=outBytesFor(coreDispW*rows);
              rawBytes=tiledUpload?Math.ceil(greenPixels/2)*4:planeBytes;
              stages=coreDispH>rows?2:1;
              const bytes=()=>alignBuf(rawBytes)+alignBuf(greenPixels*4)+alignBuf(outputBytes)*(1+stages)+alignBuf(uniformBytes);
              if(normalized&&bytes()>normalized.budget.gpuBytes)stages=1;
              exactTotal=bytes();
              const poolThrash=!regionRows&&!normalized&&stripe>64&&exactTotal>poolCap;
              const dispatchCount=isHalf?Math.ceil(Math.ceil(coreDispW*rows/2)/128):Math.ceil(coreDispW*rows/128);
              if(!poolThrash&&
                 Math.max(rawBytes,greenPixels*4,outputBytes)<=limit&&
                 greenPixels<=128*d.limits.maxComputeWorkgroupsPerDimension&&
                 dispatchCount<=d.limits.maxComputeWorkgroupsPerDimension&&
                 (!normalized||exactTotal<=normalized.budget.gpuBytes))break;
              if(stripe<=16)throw Object.assign(Error('Scene GPU binding budget'),{code:'SCENE_GPU_BUDGET'});
              stripe=Math.max(16,stripe>>1);
            }

            let budgetSlack=normalized?Math.max(0,normalized.budget.gpuBytes-exactTotal):Infinity;
            const totalBudget=normalized?normalized.budget.gpuBytes:Infinity;
            const leaseBudgeted=(sz,usg)=>{
              const need=alignBuf(sz);
              const maxAllowed=normalized?(need+budgetSlack):Infinity;
              const buf=this.leaseBuffer(need,usg,runLeases,maxAllowed,totalBudget);
              if(normalized){
                const actual=runLeases[runLeases.length-1].size;
                budgetSlack=Math.max(0,budgetSlack-(actual-need));
              }
              return buf;
            };
            const raw=leaseBudgeted(rawBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
            const green=leaseBudgeted(greenPixels*4,GPUBufferUsage.STORAGE);
            const out=leaseBudgeted(outputBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
            const uniform=leaseBudgeted(uniformBytes,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
            const staging=Array.from({length:stages},()=>leaseBudgeted(outputBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ));
            if(normalized&&this.poolBytes>normalized.budget.gpuBytes){
              this.evictIdlePoolToBudget(normalized.budget.gpuBytes);
            }
            const group=d.createBindGroup({layout:this.layout,entries:[raw,green,out,uniform].map((buffer,binding)=>({binding,resource:{buffer}}))});

            const params=new ArrayBuffer(uniformBytes),u=new Uint32Array(params),f=new Float32Array(params);
            for(let i=0;i<3;i++)f.set(profile.cameraToDWG[i],8+i*4);
            f.set(profile.black,20);f.set(profile.white,24);f.set(profile.wb,28);
            u[6]=bayerPhase(profile.filters);
            u[7]=flip;
            if(!tiledUpload)d.queue.writeBuffer(raw,0,normalized?normalized.data:SceneRawProfile.packActive(packet,profile));
            const upload=tiledUpload?new Uint16Array(rawBytes/2):null;

            const ArrayType=isHalf?Uint16Array:Float32Array;
            const dstData=new ArrayType(displayWidth*displayHeight*3);
            const range=regionRows?{min:Infinity,max:-Infinity}:{samples:w*h*3,min:Infinity,max:-Infinity,negative:0,aboveOne:0};
            let readbackBytes=0;

            const submitPacked=(offset,buffer)=>{
              checkGpu();
              let columns,lines,startY,tileRows,pitch,base,tileCoreLeft,tileCoreTop,dispW,dispRows,dstRowStart;
              if(regionRows){
                columns=w;lines=h;startY=0;tileRows=h;pitch=w;base=0;
                // Sub-stripe inside regionRows if ever needed (usually 1 stripe = entire core)
                if(offset===0&&stripe>=coreDispH){
                  tileCoreLeft=core.left;tileCoreTop=core.top;dispW=coreDispW;dispRows=coreDispH;dstRowStart=coreDispTop;
                }else{
                  const sliceRows=Math.min(stripe,coreDispH-offset);
                  const dY0=coreDispTop+offset,dY1=dY0+sliceRows;
                  if(swap){
                    const sX0=flipX?(w-dY1):dY0;
                    tileCoreLeft=sX0;tileCoreTop=core.top;dispW=coreDispW;dispRows=sliceRows;dstRowStart=dY0;
                  }else{
                    const sY0=flipY?(h-dY1):dY0;
                    tileCoreLeft=core.left;tileCoreTop=sY0;dispW=coreDispW;dispRows=sliceRows;dstRowStart=dY0;
                  }
                }
              }else if(swap){
                const end=Math.min(displayHeight,offset+stripe);
                const tile=sensorTile(profile,0,offset,displayWidth,end);
                columns=tile.width;lines=tile.height;startY=0;tileRows=lines;
                if(tiledUpload){
                  let src=(packet.top_margin+tile.y)*packet.raw_width+packet.left_margin+tile.x;
                  for(let y=0;y<lines;y++,src+=packet.raw_width)
                    upload.set(packet.data.subarray(src,src+columns),y*columns);
                  d.queue.writeBuffer(raw,0,upload,0,Math.ceil(columns*lines/2)*2);
                }
                pitch=tiledUpload?columns:w;base=tiledUpload?0:tile.y*w+tile.x;
                tileCoreLeft=tile.core.left;tileCoreTop=tile.core.top;
                dispW=displayWidth;dispRows=end-offset;dstRowStart=offset;
              }else{
                const count=Math.min(stripe,h-offset);
                columns=w;lines=h;
                startY=tiledUpload?(Math.max(0,offset-halo)&~1):Math.max(0,offset-halo);
                tileRows=Math.min(h,offset+count+halo)-startY;
                if(tiledUpload){
                  let src=(packet.top_margin+startY)*packet.raw_width+packet.left_margin;
                  for(let y=0;y<tileRows;y++,src+=packet.raw_width)
                    upload.set(packet.data.subarray(src,src+columns),y*columns);
                  d.queue.writeBuffer(raw,0,upload,0,Math.ceil(columns*tileRows/2)*2);
                }
                pitch=w;base=tiledUpload?(-startY*w):0;
                tileCoreLeft=0;tileCoreTop=offset;
                dispW=w;dispRows=count;dstRowStart=flipY?(h-offset-count):offset;
              }
              // When tiledUpload && !swap, shift tile coordinates to local [0..tileRows)
              if(tiledUpload&&!swap){
                tileCoreTop-=startY;
                lines=tileRows;
                startY=0;
                base=0;
              }
              u.set([columns,lines,startY,tileRows,dispW,dispRows]);
              u.set([pitch,base,tileCoreLeft,tileCoreTop],32);
              d.queue.writeBuffer(uniform,0,params);

              if(hasErrorScope)d.pushErrorScope('validation');
              const encoder=d.createCommandEncoder();
              encoder.clearBuffer(out,0,FIT_HEADER_BYTES);
              let pass=encoder.beginComputePass();
              pass.setPipeline(this.pipelines[0]);pass.setBindGroup(0,group);
              pass.dispatchWorkgroups(Math.ceil(columns*tileRows/128));pass.end();
              pass=encoder.beginComputePass();
              pass.setPipeline(colorPipeline);pass.setBindGroup(0,group);
              const nWork=isHalf?Math.ceil((dispW*dispRows)/2):dispW*dispRows;
              pass.dispatchWorkgroups(Math.ceil(nWork/128));pass.end();

              const bytes=outBytesFor(dispW*dispRows);
              readbackBytes+=bytes;
              encoder.copyBufferToBuffer(out,0,buffer,0,bytes);
              d.queue.submit([encoder.finish()]);
              const validationError=hasErrorScope?d.popErrorScope().catch(()=>null):null;
              const mapped=buffer.mapAsync(GPUMapMode.READ,0,bytes);
              mapped.catch(()=>{});
              return {buffer,bytes,dispW,dispRows,dstRowStart,mapped,validationError};
            };

            const pending=[];
            let next=0,copyMs=0;
            while(next<coreDispH||pending.length){
              while(next<coreDispH&&pending.length<staging.length){
                pending.push(submitPacked(next,staging[(next/stripe)%staging.length]));
                next+=stripe;
              }
              const job=pending.shift();
              await awaitMap(job.mapped);
              try{
                if(job.validationError){
                  const valErr=await job.validationError;
                  if(valErr){this.error=valErr;throw valErr;}
                }
                checkGpu();
                const mapped=job.buffer.getMappedRange(0,job.bytes);
                mergeRangeHeader(mapped,range,{half:isHalf,counts:!regionRows});
                const tCopy=performance.now();
                const samples=job.dispW*job.dispRows*3;
                const view=new ArrayType(mapped,FIT_HEADER_BYTES,samples);
                if(job.dispW===displayWidth&&coreDispLeft===0){
                  dstData.set(view,job.dstRowStart*displayWidth*3);
                }else{
                  const rowElems=job.dispW*3;
                  for(let r=0;r<job.dispRows;r++){
                    dstData.set(view.subarray(r*rowElems,(r+1)*rowElems),((job.dstRowStart+r)*displayWidth+coreDispLeft)*3);
                  }
                }
                copyMs+=performance.now()-tCopy;
              }finally{job.buffer.unmap();}
            }
            return {data:dstData,storage:effectiveStorage,range,readbackBytes,stripe,halo,copyMs,gpuBytes:runLeases.reduce((n,e)=>n+e.size,0)};
          };

          let outRes,storageReason=storage==='f16'?'binary16-rne':'requested-f32';
          try{
            outRes=await runPacked(storage);
          }catch(err){
            if(!regionRows&&storage==='f16'&&err?.code==='SCENE_HALF_RANGE_OVERFLOW'){
              this.releaseLeases(runLeases);
              runLeases.length=0;
              await this.initialize(kind,checkGpu,initTimeout,['greenPass','colorPackedF32Pass'],cancelled);
              outRes=await runPacked('f32');
              storageReason='half-range-promotion';
            }else throw err;
          }
          checkGpu();
          return {
            image:{
              width:displayWidth,height:displayHeight,colors:3,
              data:outRes.data,storage:outRes.storage,
              ...(regionRows?{}:{storageReason}),
              range:outRes.range
            },
            profile,
            ...(normalized?{sourceStage:normalized.sourceStage}:{}),
            metrics:{
              highlightRecovery:{version:'pointwise-c1-camera-v1',mode:'gpu-pointwise',pixels:w*h},
              highlightRecoveryBytes:0,recoveryMs:0,producer,packedGpu:true,
              stripeRows:outRes.stripe,haloRows:outRes.halo,
              ...(normalized?{validationMs:preparedAt-start,normalizationPasses:0,whiteBalancePasses:1,inputBytes:planeBytes,budget:normalized.budget}:{}),
              computePrecision:'f32',sourceRange:outRes.range,storeMs:outRes.copyMs,
              gpuInitMs:initialized-preparedAt,developMs:performance.now()-initialized,totalMs:performance.now()-start,
              gpuBytes:outRes.gpuBytes,readbackBytes:outRes.readbackBytes,
              adapter:{vendor:this.adapter?.info?.vendor,architecture:this.adapter?.info?.architecture}
            }
          };
        }

        // ====================================================================
        // COMPATIBILITY / MOCK 3-PIPELINE PATH (wide-range Fit fallback & mocks)
        // ====================================================================
        const packedFit=!!fit&&storage==='f16'&&!normalized;
        if(hasFast&&!packedFit&&!this.pipelines[1]){
          await this.initialize(kind,checkGpu,initTimeout,['greenPass','colorPass'],cancelled);
        }
        const halo=fit?4:6;
        const tiledUpload=fit&&planeBytes>limit&&!normalized;
        // Cold tiles follow display rows even for rotations. Only the green
        // scratch and the fallback input need space for CFA-aligned halos.
        let stripe=512,greenPixels,outputBytes,rawBytes,stages,compatExactTotal;
        for(;;){
          greenPixels=fit?displayWidth*Math.min(displayHeight,stripe+10):w*Math.min(h,stripe+2*halo);
          outputBytes=packedFit?FIT_HEADER_BYTES+displayWidth*Math.min(displayHeight,stripe)*8:
            (fit?greenPixels:w*Math.min(h,stripe))*16;
          rawBytes=tiledUpload?Math.ceil(greenPixels/2)*4:planeBytes;
          stages=(fit?displayHeight:h)>stripe?2:1;
          const bytes=()=>alignBuf(rawBytes)+alignBuf(greenPixels*4)+alignBuf(outputBytes)*(1+stages)+alignBuf(uniformBytes);
          if(normalized&&bytes()>normalized.budget.gpuBytes)stages=1;
          compatExactTotal=bytes();
          if(Math.max(rawBytes,greenPixels*4,outputBytes)<=limit&&
             greenPixels<=128*d.limits.maxComputeWorkgroupsPerDimension&&
             (!normalized||compatExactTotal<=normalized.budget.gpuBytes))break;
          if(stripe<=16)throw Object.assign(Error('Scene GPU binding budget'),{code:'SCENE_GPU_BUDGET'});
          stripe/=2;
        }
        const usage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
        let compatSlack=normalized?Math.max(0,normalized.budget.gpuBytes-compatExactTotal):Infinity;
        const compatTotalBudget=normalized?normalized.budget.gpuBytes:Infinity;
        const alloc=(sz,usg)=>{
          if(!hasFast)return this.buffer(sz,usg);
          const need=alignBuf(sz);
          const maxAllowed=normalized?(need+compatSlack):Infinity;
          const buf=this.leaseBuffer(need,usg,runLeases,maxAllowed,compatTotalBudget);
          if(normalized){
            const actual=runLeases[runLeases.length-1].size;
            compatSlack=Math.max(0,compatSlack-(actual-need));
          }
          return buf;
        };
        const raw=alloc(rawBytes,usage),green=alloc(greenPixels*4,GPUBufferUsage.STORAGE);
        const out=alloc(outputBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|(packedFit?GPUBufferUsage.COPY_DST:0));
        const uniform=alloc(uniformBytes,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
        const staging=Array.from({length:stages},()=>alloc(outputBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ));
        if(normalized&&this.poolBytes>normalized.budget.gpuBytes){
          this.evictIdlePoolToBudget(normalized.budget.gpuBytes);
        }
        const group=d.createBindGroup({layout:this.layout,entries:[raw,green,out,uniform].map((buffer,binding)=>({binding,resource:{buffer}}))});
        const params=new ArrayBuffer(uniformBytes),u=new Uint32Array(params),f=new Float32Array(params);
        for(let i=0;i<3;i++)f.set(profile.cameraToDWG[i],8+i*4);
        f.set(profile.black,20);f.set(profile.white,24);f.set(profile.wb,28);
        u[6]=bayerPhase(profile.filters);
        u[7]=profile.flip??0;
        if(!tiledUpload)d.queue.writeBuffer(raw,0,normalized?normalized.data:SceneRawProfile.packActive(packet,profile));
        const upload=tiledUpload?new Uint16Array(rawBytes/2):null;
        const passes=packedFit?[this.pipelines[0],this.pipelines[2]]:this.pipelines.slice(0,2);
        let readbackBytes=0,stripeStoreMs=0;
        // A lease cannot promote independently of the other stripes.
        const halfRows=(fit||regionRows)&&storage==='f16';
        const manualHalf=halfRows&&typeof Float16Array!=='function';
        const lease=(fit||regionRows)&&(halfRows||storage==='f32')
          ?{half:halfRows,manualHalf,core:regionCore,counts:!!fit,range:{min:Infinity,max:-Infinity,...(fit?{negative:0,aboveOne:0}:{})}}:null;
        const ArrayType=halfRows?(manualHalf?Uint16Array:Float16Array):Float32Array;
        const data=packedFit?null:new ArrayType((fit?greenPixels:w*h)*3);
        const rgb=data&&halfRows&&!manualHalf?new Uint16Array(data.buffer):data;
        const submit=(offset,buffer)=>{
          checkGpu();
          const tile=fit?sensorTile(profile,0,offset,displayWidth,Math.min(displayHeight,offset+stripe)):null;
          const {width:columns,height:lines}=tile||profile;
          const top=tile?0:offset,count=tile?lines:Math.min(stripe,h-top);
          const startY=Math.max(0,top-halo),tileRows=Math.min(lines,top+count+halo)-startY;
          if(tiledUpload){
            let src=(packet.top_margin+tile.y)*packet.raw_width+packet.left_margin+tile.x;
            for(let y=0;y<lines;y++,src+=packet.raw_width)
              upload.set(packet.data.subarray(src,src+columns),y*columns);
            d.queue.writeBuffer(raw,0,upload,0,Math.ceil(columns*lines/2)*2);
          }
          const core=tile?.core;
          const colorWidth=packedFit?core.right-core.left:columns;
          const colorRows=packedFit?core.bottom-core.top:count;
          u.set([columns,lines,startY,tileRows,packedFit?colorWidth:top,colorRows]);
          // The tile origin is even on both axes. Preserve local CFA and mirror
          // coordinates while addressing the full packed sensor, even at odd pitch.
          u.set([tiledUpload?columns:w,tile&&!tiledUpload?tile.y*w+tile.x:0,core?.left??0,core?.top??0],32);
          d.queue.writeBuffer(uniform,0,params);
          const encoder=d.createCommandEncoder();
          if(packedFit)encoder.clearBuffer(out,0,FIT_HEADER_BYTES);
          for(const [i,pipeline] of passes.entries()){
            const pass=encoder.beginComputePass();
            pass.setPipeline(pipeline);pass.setBindGroup(0,group);
            pass.dispatchWorkgroups(Math.ceil((i===0?columns*tileRows:colorWidth*colorRows)/128));pass.end();
          }
          const bytes=packedFit?FIT_HEADER_BYTES+colorWidth*colorRows*8:columns*count*16;
          readbackBytes+=bytes;
          encoder.copyBufferToBuffer(out,0,buffer,0,bytes);d.queue.submit([encoder.finish()]);
          const mapped=buffer.mapAsync(GPUMapMode.READ,0,bytes);
          // A cancelled previous stripe may release this buffer before we await it.
          mapped.catch(()=>{});
          return {top,count,bytes,buffer,mapped,tile,offset};
        };
        // The queue orders uniform writes and scratch reuse. Only readback
        // buffers need separate ownership while the CPU processes the last copy.
        const pending=[];
        const extent=fit?displayHeight:h;
        let next=0,leasedBuffer;
        const releaseRows=()=>{
          if(leasedBuffer){leasedBuffer.unmap();leasedBuffer=null;}
        };
        const consume=async()=>{
          // sampleRows has finished the previous lease before asking for more.
          // Unmap before reusing that staging slot for the next GPU copy.
          releaseRows();
          while(next<extent&&pending.length<staging.length){
            pending.push(submit(next,staging[(next/stripe)%staging.length]));
            next+=stripe;
          }
          const job=pending.shift(),{buffer,bytes,count}=job;
          await awaitMap(job.mapped);
          try{
            checkGpu();const mapped=buffer.getMappedRange(0,bytes);
            if(packedFit){
              mergeFitRange(mapped,lease.range);
              const pixels=new Uint16Array(mapped,FIT_HEADER_BYTES);
              leasedBuffer=buffer;
              return {left:0,top:job.offset,width:displayWidth,end:job.tile.lease.end,
                data:pixels,channels:4,range:lease.range};
            }
            const values=new Float32Array(mapped);
            const startCopy=performance.now();
            if(fit)lease.core=job.tile.core;
            copyStripe(values,data,job.tile||profile,job.top,count,lease);
            stripeStoreMs+=performance.now()-startCopy;
          }finally{if(leasedBuffer!==buffer)buffer.unmap();}
          if(fit)return {...job.tile.lease,data:rgb,range:lease.range};
        };
        let initialFit;
        if(fit){
          const size={width:displayWidth,height:displayHeight};
          try{
            initialFit=await SceneRegion.sampleRows(size,fit.color,{x:0,y:0,...size},
              fit.width,fit.height,{cancelled},consume);
          }finally{releaseRows();}
          lease.range.samples=w*h*3;
        }else while(next<extent||pending.length)await consume();
        checkGpu();const storeAt=performance.now();
        const result=lease?{data:rgb,storage,range:lease.range}:SceneColor.store(data,storage);
        return {...(fit?{initialFit}:{image:{width:displayWidth,height:displayHeight,colors:3,...result}}),profile,...(normalized?{sourceStage:normalized.sourceStage}:{}),metrics:{
          highlightRecovery:{version:'pointwise-c1-camera-v1',mode:'gpu-pointwise',pixels:w*h},
          highlightRecoveryBytes:0,recoveryMs:0,producer,stripeRows:stripe,haloRows:halo,
          ...(normalized?{validationMs:preparedAt-start,normalizationPasses:0,whiteBalancePasses:1,inputBytes:planeBytes,budget:normalized.budget}:{}),
          computePrecision:'f32',sourceRange:result.range,storeMs:fit?stripeStoreMs:performance.now()-storeAt,gpuInitMs:initialized-preparedAt,
          developMs:performance.now()-initialized,totalMs:performance.now()-start,
          gpuBytes:(hasFast?runLeases.reduce((n,e)=>n+e.size,0):this.resources.reduce((n,b)=>n+b.size,0)),readbackBytes,
          adapter:{vendor:this.adapter?.info?.vendor,architecture:this.adapter?.info?.architecture}
        }};
      }catch(error){
        // Drain only when the device is still alive and we are NOT already in a GPU loss/init failure.
        const gpuFailure=this.lost||Boolean(this.error)||isSceneGpuFallbackError(error,()=>cancelled()||this.disposed);
        if(!gpuFailure&&this.device?.queue?.onSubmittedWorkDone){
          try{await withTimeout(this.device.queue.onSubmittedWorkDone(),mapTimeout,'Scene GPU drain timed out','SCENE_GPU_TIMEOUT');}
          catch(fence){
            destroyPoolOnExit=true;
            this.markCpuFallback(fence);
            checkCancel();
            if(NON_FALLBACK_CODES.has(error?.code))throw error;
            return await developSceneCpu(packet,metadata,{
              ...options,disposed:()=>this.disposed,preparedProfile:profile,preparedNormalized:normalized,
              fallbackReason:this.fallbackReason,startedAt:start
            },normalizedFrame);
          }
        }
        checkCancel();
        if(!NON_FALLBACK_CODES.has(error?.code)&&gpuFailure){
          // Cleanly destroy broken GPU resources, discard partial GPU state, and rerun ONCE from scratch on CPU.
          destroyPoolOnExit=true;
          this.markCpuFallback(this.error||error);
          checkCancel();
          return await developSceneCpu(packet,metadata,{
            ...options,disposed:()=>this.disposed,preparedProfile:profile,preparedNormalized:normalized,
            fallbackReason:this.fallbackReason,startedAt:start
          },normalizedFrame);
        }
        throw error;
      }
    }
    finally{this.releaseBuffers();this.releaseLeases(runLeases,destroyPoolOnExit);this.busy=false;}
  }
  releaseBuffers(){for(const b of this.resources){try{b.destroy();}catch{}}this.resources=[];}
  clear(){if(this.busy)throw Object.assign(Error('Cannot clear an active lease'),{code:'SCENE_BUSY'});this.releaseBuffers();this.destroyPool();}
  dispose(){this.disposed=true;this.releaseBuffers();this.destroyPool();this.pipelineCache.clear();this.shaderCache.clear();this.entryCache.clear();this.fitReduceCache=null;this.deviceEpoch++;this._lossListeners.clear();this._lossHookedDevice=null;try{this.device?.destroy?.();}catch{}this.device=null;}
}

// Invert copyStripe on half-open display intervals, then align *sensor*
// origins. Local copyStripe uses the same flip on the halo-expanded tile.
function sensorTile({width:w,height:h,flip=0},x,y,right,end){
  const swap=flip>=4;
  const axis=(a,b,n,reverse)=>{
    if(reverse)[a,b]=[n-b,n-a];
    const start=Math.max(0,Math.min(n-16,a-4))&~1;
    const stop=Math.min(n,Math.max(start+16,b+4));
    return {start,size:stop-start,first:a-start,last:b-start,display:reverse?n-stop:start};
  };
  const u=axis(swap?y:x,swap?end:right,w,flip&1);
  const v=axis(swap?x:y,swap?right:end,h,flip&2);
  return {x:u.start,y:v.start,width:u.size,height:v.size,flip,
    core:{left:u.first,right:u.last,top:v.first,bottom:v.last},
    lease:{left:swap?v.display:u.display,top:swap?u.display:v.display,width:swap?v.size:u.size,end}};
}

export function mosaicSampler(image,developer=new SceneRawDeveloper()) {
  const {width:w,height:h,mosaic,data,colorContract}=image;
  if(!mosaic||!SceneRawProfile.isNativeBayer(mosaic,{requireGeometry:true,requirePitch:true,requireExplicitFlip:true})||colorContract?.sourceDevelop?.rawDelta||
     !(data instanceof Uint16Array)||data.length!==mosaic.raw_width*mosaic.raw_height||
     data.length>SceneRawProfile.LIMITS.maxDirectSensorPixels||w!==(mosaic.flip>=4?mosaic.height:mosaic.width)||h!==(mosaic.flip>=4?mosaic.width:mosaic.height)||
     w!==(mosaic.displayWidth??w)||h!==(mosaic.displayHeight??h)||
     mosaic.width!==(mosaic.sensorWidth??mosaic.width)||mosaic.height!==(mosaic.sensorHeight??mosaic.height))
    throw Object.assign(Error('Invalid retained Bayer source'),{code:'SCENE_RAW_UNSUPPORTED'});
  const color=AdvancedColorEngine.processing.colorContract(SceneColor.model,colorContract);
  return async (region,width,height,options={})=>{
    const pipelineReused=developer.pipelineCache.has('u16');
    let stripes=0,peakGpuBytes=0,developedPixels=0,lastProducer=null,lastFallbackReason=null;
    const readRows=async (y,bounds)=>{
      // Match sampleRows' actual last interval. For instance (29/7)*7
      // can touch one extra boundary pixel despite integer crop bounds.
      const left=Math.floor(bounds.x);
      const right=Math.min(w,Math.ceil(Math.max(bounds.x+bounds.width,region.x+width*(region.width/width))));
      const bottom=Math.min(h,Math.ceil(Math.max(bounds.y+bounds.height,region.y+height*(region.height/height))));
      const rows=Math.max(1,Math.min(502,Math.floor(2097152/(right-left+10))));
      const end=Math.min(y+rows,bottom);
      const tile=sensorTile(mosaic,left,y,right,end);
      const geometry={width:tile.width,height:tile.height,raw_width:mosaic.raw_width,raw_height:mosaic.raw_height,
        left_margin:mosaic.left_margin+tile.x,top_margin:mosaic.top_margin+tile.y};
      const regionCore=tile.core;
      const result=await developer.develop({...geometry,data},{...mosaic,...geometry},{
        regionRows:true,regionCore,storage:color.storage,sourceDevelop:color.sourceDevelop,cancelled:options.cancelled,forceCpu:options.forceCpu});
      if(result.image.storage!==color.storage)throw Error('Scene stripe exceeds requested precision');
      stripes++;
      developedPixels+=tile.width*tile.height;
      peakGpuBytes=Math.max(peakGpuBytes,result.metrics.gpuBytes||0);
      lastProducer=result.metrics.producer||lastProducer;
      if(result.metrics.fallbackReason)lastFallbackReason=result.metrics.fallbackReason;
      return {data:result.image.data,...tile.lease,range:result.image.range};
    };
    const frame=await SceneRegion.sampleRows(image,color,region,width,height,options,readRows);
    const limits=developer.device?.limits;
    frame.metrics={sourceRange:image.range,stripes,peakGpuBytes,developedPixels,pipelineReused,
      ...(lastProducer?{producer:lastProducer}:{}),
      ...(lastFallbackReason?{fallbackReason:lastFallbackReason}:{}),
      deviceLimits:limits?{maxTextureDimension2D:limits.maxTextureDimension2D,maxBufferSize:limits.maxBufferSize,maxStorageBufferBindingSize:limits.maxStorageBufferBindingSize}:null};
    return frame;
  };
}
