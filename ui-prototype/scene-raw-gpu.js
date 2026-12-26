import {sceneRawShader,sceneNormalizedRawShader} from './scene-raw-shaders.js';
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
function mergeFitRange(mapped,range){
  const [inverseMin,high,negative,aboveOne]=new Uint32Array(mapped,0,4);
  // Invert the shader's sortable keys. Even a single NaN/Inf becomes
  // an endpoint, so the extrema also encode both rejection conditions.
  const bits=key=>key<0x80000000?~key:key^0x80000000;
  const [min,max]=new Float32Array(Uint32Array.of(bits(~inverseMin>>>0),bits(high)).buffer);
  if(!Number.isFinite(min)||!Number.isFinite(max))
    throw Object.assign(Error('Scene contains NaN/Infinity'),{code:'NONFINITE_SCENE'});
  if(min < -65504||max>65504)halfOverflow(min,max);
  range.min=Math.min(range.min,min);range.max=Math.max(range.max,max);
  range.negative+=negative;range.aboveOne+=aboveOne;
}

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
    this.resources=[];this.device=null;this.adapter=null;this.disposed=false;this.pipelineCache=new Map();this.busy=false;
    this.forceCpu=Boolean(forceCpu);this.preferCpu=Boolean(forceCpu);this.fallbackReason=this.forceCpu?'force-cpu':null;
    this.lost=false;this.error=null;
  }
  markCpuFallback(reason){
    this.releaseBuffers();
    this.pipelineCache.clear();
    try{this.device?.destroy?.();}catch{}
    this.device=null;this.adapter=null;this.lost=false;this.error=null;
    this.preferCpu=true;
    this.fallbackReason=formatGpuFallbackReason(reason);
  }
  async initialize(kind='u16',check=()=>{},initTimeoutMs=GPU_INIT_TIMEOUT_MS){
    if(this.pipelineCache.has(kind)){this.pipelines=this.pipelineCache.get(kind);return;}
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
        this.adapter=await withTimeout(globalThis.navigator.gpu.requestAdapter({powerPreference:'high-performance'}),
          initTimeoutMs,'Scene GPU requestAdapter timed out','SCENE_GPU_TIMEOUT');
      }catch(error){wrapInit(error);}
      check();
      if(!this.adapter)throw Object.assign(Error('No WebGPU adapter'),{code:'SCENE_GPU_UNAVAILABLE'});
      let timedOut=false;
      let devicePromise;
      try{devicePromise=this.adapter.requestDevice();}catch(error){wrapInit(error);}
      Promise.resolve(devicePromise).then(late=>{if(timedOut||this.disposed)try{late.destroy();}catch{}},()=>{});
      try{
        this.device=await withTimeout(devicePromise,initTimeoutMs,'Scene GPU requestDevice timed out','SCENE_GPU_TIMEOUT');
      }catch(error){
        if(error?.code==='SCENE_GPU_TIMEOUT')timedOut=true;
        wrapInit(error);
      }
      if(!this.device)throw Object.assign(Error('No WebGPU device'),{code:'SCENE_GPU_UNAVAILABLE'});
      if(this.disposed){this.device.destroy();this.device=null;throw Object.assign(Error('Scene RAW disposed'),{name:'AbortError',code:'ABORTED'});}
      const d=this.device;d.lost?.then(()=>this.lost=true);d.addEventListener?.('uncapturederror',e=>this.error=e.error);
      try{
        this.layout=d.createBindGroupLayout({entries:['read-only-storage','storage','storage','uniform']
          .map((type,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type}}))});
      }catch(error){wrapInit(error);}
    }
    check();
    try{
      const d=this.device,module=d.createShaderModule({code:kind==='normalized'?sceneNormalizedRawShader:sceneRawShader}),info=await module.getCompilationInfo(),errors=info.messages.filter(m=>m.type==='error');
      if(errors.length)throw Object.assign(Error(errors.map(m=>m.message).join('\n')),{code:'SCENE_GPU_INIT_FAILED'});
      check();const layout=d.createPipelineLayout({bindGroupLayouts:[this.layout]});
      const entries=['greenPass','colorPass'];
      if(kind==='u16')entries.push('colorFitHalfPass');
      this.pipelines=await Promise.all(entries.map(entryPoint=>d.createComputePipelineAsync({layout,compute:{module,entryPoint}})));
      check();this.pipelineCache.set(kind,this.pipelines);
    }catch(error){wrapInit(error);}
  }
  buffer(size,usage){const b=this.device.createBuffer({size:Math.ceil(size/4)*4,usage});this.resources.push(b);return b;}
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
        await this.initialize(kind,checkGpu,initTimeout);checkGpu();
        const d=this.device,initialized=performance.now();
        const swap=profile.flip>=4,displayWidth=swap?h:w,displayHeight=swap?w:h;
        const packedFit=!!fit&&storage==='f16'&&!normalized;
        const halo=fit?4:6,uniformBytes=144,limit=Math.min(d.limits.maxStorageBufferBindingSize,d.limits.maxBufferSize);
        const planeBytes=normalized?normalized.data.byteLength:Math.ceil(w*h/2)*4;
        const tiledUpload=fit&&planeBytes>limit&&!normalized;
        // Cold tiles follow display rows even for rotations. Only the green
        // scratch and the fallback input need space for CFA-aligned halos.
        let stripe=512,greenPixels,outputBytes,rawBytes,stages;
        for(;;){
          greenPixels=fit?displayWidth*Math.min(displayHeight,stripe+10):w*Math.min(h,stripe+2*halo);
          outputBytes=packedFit?FIT_HEADER_BYTES+displayWidth*Math.min(displayHeight,stripe)*8:
            (fit?greenPixels:w*Math.min(h,stripe))*16;
          rawBytes=tiledUpload?Math.ceil(greenPixels/2)*4:planeBytes;
          stages=(fit?displayHeight:h)>stripe?2:1;
          const bytes=()=>rawBytes+greenPixels*4+outputBytes*(1+stages)+uniformBytes;
          if(normalized&&bytes()>normalized.budget.gpuBytes)stages=1;
          if(Math.max(rawBytes,greenPixels*4,outputBytes)<=limit&&
             greenPixels<=128*d.limits.maxComputeWorkgroupsPerDimension&&
             (!normalized||bytes()<=normalized.budget.gpuBytes))break;
          if(stripe<=16)throw Object.assign(Error('Scene GPU binding budget'),{code:'SCENE_GPU_BUDGET'});
          stripe/=2;
        }
        const usage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
        const raw=this.buffer(rawBytes,usage),green=this.buffer(greenPixels*4,GPUBufferUsage.STORAGE);
        const out=this.buffer(outputBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|(packedFit?GPUBufferUsage.COPY_DST:0));
        const uniform=this.buffer(uniformBytes,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
        const staging=Array.from({length:stages},()=>this.buffer(outputBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ));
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
          try{
            await withTimeout(job.mapped,mapTimeout,'Scene GPU mapAsync timed out','SCENE_GPU_TIMEOUT');
          }catch(error){
            if(error?.code==='SCENE_GPU_TIMEOUT'){
              this.lost=true;
            }else if(!cancelled()&&!this.disposed&&error?.name==='AbortError'){
              error=Object.assign(Error(error.message||'Scene GPU map aborted'),{code:'SCENE_GPU_LOST',gpuError:true,cause:error});
            }
            throw error;
          }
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
        const producer=normalized?'scene-webgpu-f32-normalized-gradient-c1-v1':'scene-webgpu-f32-gradient-c1-v1';
        return {...(fit?{initialFit}:{image:{width:displayWidth,height:displayHeight,colors:3,...result}}),profile,...(normalized?{sourceStage:normalized.sourceStage}:{}),metrics:{
          highlightRecovery:{version:'pointwise-c1-camera-v1',mode:'gpu-pointwise',pixels:w*h},
          highlightRecoveryBytes:0,recoveryMs:0,producer,stripeRows:stripe,haloRows:halo,
          ...(normalized?{validationMs:preparedAt-start,normalizationPasses:0,whiteBalancePasses:1,inputBytes:planeBytes,budget:normalized.budget}:{}),
          computePrecision:'f32',sourceRange:result.range,storeMs:fit?stripeStoreMs:performance.now()-storeAt,gpuInitMs:initialized-preparedAt,
          developMs:performance.now()-initialized,totalMs:performance.now()-start,
          gpuBytes:this.resources.reduce((n,b)=>n+b.size,0),readbackBytes,
          adapter:{vendor:this.adapter?.info?.vendor,architecture:this.adapter?.info?.architecture}
        }};
      }catch(error){
        // Drain only when the device is still alive and we are NOT already in a GPU loss/init failure.
        const gpuFailure=this.lost||Boolean(this.error)||isSceneGpuFallbackError(error,()=>cancelled()||this.disposed);
        if(!gpuFailure&&this.device?.queue?.onSubmittedWorkDone){
          try{await withTimeout(this.device.queue.onSubmittedWorkDone(),mapTimeout,'Scene GPU drain timed out','SCENE_GPU_TIMEOUT');}
          catch(fence){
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
    finally{this.releaseBuffers();this.busy=false;}
  }
  releaseBuffers(){for(const b of this.resources){try{b.destroy();}catch{}}this.resources=[];}
  clear(){if(this.busy)throw Object.assign(Error('Cannot clear an active lease'),{code:'SCENE_BUSY'});this.releaseBuffers();}
  dispose(){this.disposed=true;this.releaseBuffers();this.pipelineCache.clear();try{this.device?.destroy?.();}catch{}this.device=null;}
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
