import {sceneRawShader,sceneNormalizedRawShader} from './scene-raw-shaders.js';
import './color-engine.js';
import './scene-tone.js';import './scene-balance.js';import './scene-curves.js';import './scene-oklab.js';import './scene-wheels.js';import './scene-film.js';import './scene-effects.js';import './scene-optics.js';import './scene-lut.js';import './scene-color.js';
import './ainr-execution.js';import './raw-delta-work.js';
import './scene-source-wb.js';
import './scene-raw-profile.js';
import './scene-normalized-bayer.js';

// Scatter developed sensor rows directly into upright RGB without a second full frame.
function copyStripe(values,data,{width:w,height:h,flip},top,count,lease){
  // LibRaw flips the sensor axes before the optional transpose.
  const swap=flip>=4,step=(flip&1?-1:1)*(swap?h:1);
  const xOrigin=flip&1?w-1:0,block=swap?32:w;
  let min=Infinity,max=-Infinity;
  const core=lease?.core;
  for(let x0=0;x0<w;x0+=block){
    const end=Math.min(x0+block,w);
    for(let y=top;y<top+count;y++){
      const row=flip&2?h-1-y:y;
      const start=swap?xOrigin*h+row:row*w+xOrigin;
      const coreRow=!core||(y>=core.top&&y<core.bottom);
      let dst=(start+x0*step)*3,src=((y-top)*w+x0)*4;
      for(let x=x0;x<end;x++,src+=4,dst+=step*3){
        const r=values[src],g=values[src+1],b=values[src+2];
        if(lease){
          // Validate every RGB store, but only the requested core determines
          // row precision. Demosaic halo pixels can differ at tile edges.
          if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b))
            throw Object.assign(Error('Scene contains NaN/Infinity'),{code:'NONFINITE_SCENE'});
          if(lease.half){
            const maxAbs=Math.max(Math.abs(r),Math.abs(g),Math.abs(b));
            if(maxAbs>65504)throw Object.assign(Error('Scene stripe exceeds binary16 range'),{code:'SCENE_HALF_RANGE_OVERFLOW',maxAbs});
          }
          if(coreRow&&(!core||(x>=core.left&&x<core.right))){
            min=Math.min(min,r,g,b);max=Math.max(max,r,g,b);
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
    lease.range.min=Math.min(lease.range.min,min);
    lease.range.max=Math.max(lease.range.max,max);
  }
}

// LibRaw may encode both greens as 1. Match the normalized Bayer contract
// by assigning G2 to the green site on the blue row.
function bayerPhase(filters){
  const phase=[0,1,2,3].map(i=>SceneRawProfile.cfa(filters,i&1,i>>1));
  phase[phase.indexOf(0)^2]=3;
  return phase.reduce((bits,c,i)=>bits|(c<<(i*2)),0);
}

const GPU_INIT_TIMEOUT_MS=15000;
const GPU_MAP_TIMEOUT_MS=30000;

function withTimeout(promise,ms,message,code){
  let timer;
  const timeout=new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Object.assign(Error(message),{code})),ms);
  });
  return Promise.race([promise,timeout]).finally(()=>clearTimeout(timer));
}

export class SceneRawDeveloper {
  constructor(){this.resources=[];this.device=null;this.disposed=false;this.pipelineCache=new Map();this.busy=false;}
  async initialize(kind='u16',check=()=>{}){
    if(this.pipelineCache.has(kind)){this.pipelines=this.pipelineCache.get(kind);return;}
    if(!this.device){
      if(!navigator.gpu)throw Object.assign(Error('Scene RAW requires WebGPU FP32'),{code:'SCENE_GPU_UNAVAILABLE'});
      this.adapter=await withTimeout(navigator.gpu.requestAdapter({powerPreference:'high-performance'}),
        GPU_INIT_TIMEOUT_MS,'Scene GPU requestAdapter timed out','SCENE_GPU_TIMEOUT');check();
      if(!this.adapter)throw Object.assign(Error('No WebGPU adapter'),{code:'SCENE_GPU_UNAVAILABLE'});
      let timedOut=false;
      const devicePromise=this.adapter.requestDevice();
      devicePromise.then(late=>{if(timedOut||this.disposed)try{late.destroy();}catch{}},()=>{});
      try{
        this.device=await withTimeout(devicePromise,GPU_INIT_TIMEOUT_MS,'Scene GPU requestDevice timed out','SCENE_GPU_TIMEOUT');
      }catch(error){
        if(error?.code==='SCENE_GPU_TIMEOUT')timedOut=true;
        throw error;
      }
      if(this.disposed){this.device.destroy();this.device=null;throw Object.assign(Error('Scene RAW disposed'),{name:'AbortError',code:'ABORTED'});}
      const d=this.device;d.lost.then(()=>this.lost=true);d.addEventListener('uncapturederror',e=>this.error=e.error);
      this.layout=d.createBindGroupLayout({entries:['read-only-storage','storage','storage','uniform']
        .map((type,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type}}))});
    }
    check();const d=this.device,module=d.createShaderModule({code:kind==='normalized'?sceneNormalizedRawShader:sceneRawShader}),info=await module.getCompilationInfo(),errors=info.messages.filter(m=>m.type==='error');if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
    check();const layout=d.createPipelineLayout({bindGroupLayouts:[this.layout]});
    this.pipelines=await Promise.all(['greenPass','colorPass'].map(entryPoint=>d.createComputePipelineAsync({layout,compute:{module,entryPoint}})));check();this.pipelineCache.set(kind,this.pipelines);
  }
  buffer(size,usage){const b=this.device.createBuffer({size:Math.ceil(size/4)*4,usage});this.resources.push(b);return b;}
  async develop(packet,metadata,options={}){return this.run(packet,metadata,options);}
  async developNormalized(frame,packet,metadata,options={}){return this.run(packet,metadata,options,frame);}
  async run(packet,metadata,{cancelled=()=>false,storage='f16',sourceDevelop,identity,byteBudget,regionRows=false,regionCore}={},normalizedFrame){
    if(this.busy)throw Object.assign(Error('Scene developer already owns an active input lease'),{code:'SCENE_BUSY'});
    this.busy=true;
    const check=()=>{if(cancelled()||this.disposed)throw Object.assign(Error('Scene RAW cancelled'),{name:'AbortError',code:'ABORTED'});if(this.lost||this.error)throw this.error||Object.assign(Error('Scene GPU lost'),{code:'SCENE_GPU_LOST'});};
    try{
    check();const start=performance.now(),profile=SceneRawProfile.prepare(packet,metadata,{sourceDevelop}),w=profile.width,h=profile.height;
    const normalized=normalizedFrame===undefined?null:await SceneNormalizedBayer.prepare(normalizedFrame,packet,profile,identity,{storage,byteBudget,check});
    const preparedAt=performance.now();
    await this.initialize(normalized?'normalized':'u16',check);check();
    const d=this.device,initialized=performance.now();
    const packed=normalized?normalized.data:SceneRawProfile.packActive(packet,profile);
    // Keep the validated NR lease even on devices with smaller dispatch limits.
    const halo=6,uniformBytes=128,limit=Math.min(d.limits.maxStorageBufferBindingSize,d.limits.maxBufferSize);
    let stripe=512,rows,outputBytes,stages;
    for(;;){
      rows=Math.min(h,stripe+2*halo);
      outputBytes=w*Math.min(h,stripe)*16;
      stages=h>stripe?2:1;
      const bytes=()=>packed.byteLength+w*rows*4+outputBytes*(1+stages)+uniformBytes;
      if(normalized&&bytes()>normalized.budget.gpuBytes)stages=1;
      if(Math.max(packed.byteLength,w*rows*4,outputBytes)<=limit&&
         w*rows<=128*d.limits.maxComputeWorkgroupsPerDimension&&
         (!normalized||bytes()<=normalized.budget.gpuBytes))break;
      if(stripe<=16)throw Object.assign(Error('Scene GPU binding budget'),{code:'SCENE_GPU_BUDGET'});
      stripe/=2;
    }
    const usage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
    const raw=this.buffer(packed.byteLength,usage),green=this.buffer(w*rows*4,GPUBufferUsage.STORAGE);
    const out=this.buffer(outputBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
    const uniform=this.buffer(uniformBytes,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
    const staging=Array.from({length:stages},()=>this.buffer(outputBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ));
    const group=d.createBindGroup({layout:this.layout,entries:[raw,green,out,uniform].map((buffer,binding)=>({binding,resource:{buffer}}))});
    const params=new ArrayBuffer(uniformBytes),u=new Uint32Array(params),f=new Float32Array(params);
    for(let i=0;i<3;i++)f.set(profile.cameraToDWG[i],8+i*4);
    f.set(profile.black,20);f.set(profile.white,24);f.set(profile.wb,28);
    u[6]=bayerPhase(profile.filters);
    d.queue.writeBuffer(raw,0,packed);
    // A lease cannot promote independently of the other stripes.
    const halfRows=regionRows&&storage==='f16';
    const manualHalf=halfRows&&typeof Float16Array!=='function';
    const lease=regionRows&&(halfRows||storage==='f32')
      ?{half:halfRows,manualHalf,core:regionCore,range:{min:Infinity,max:-Infinity}}:null;
    const ArrayType=halfRows?(manualHalf?Uint16Array:Float16Array):Float32Array;
    const data=new ArrayType(w*h*3);
    const submit=(top,buffer)=>{
      check();const count=Math.min(stripe,h-top),startY=Math.max(0,top-halo),tileRows=Math.min(h,top+count+halo)-startY;
      u.set([w,h,startY,tileRows,top,count]);d.queue.writeBuffer(uniform,0,params);
      const encoder=d.createCommandEncoder();
      for(const [i,pipeline] of this.pipelines.entries()){
        const pass=encoder.beginComputePass();
        pass.setPipeline(pipeline);pass.setBindGroup(0,group);
        pass.dispatchWorkgroups(Math.ceil(w*(i===0?tileRows:count)/128));pass.end();
      }
      const bytes=w*count*16;
      encoder.copyBufferToBuffer(out,0,buffer,0,bytes);d.queue.submit([encoder.finish()]);
      const mapped=buffer.mapAsync(GPUMapMode.READ,0,bytes);
      // A cancelled previous stripe may release this buffer before we await it.
      mapped.catch(()=>{});
      return {top,count,bytes,buffer,mapped};
    };
    // The queue orders uniform writes and scratch reuse. Only readback
    // buffers need separate ownership while the CPU processes the last copy.
    const pending=[];
    for(let top=0;top<h||pending.length;){
      while(top<h&&pending.length<staging.length){
        pending.push(submit(top,staging[(top/stripe)%staging.length]));
        top+=stripe;
      }
      const job=pending.shift(),{buffer,bytes,count}=job;
      try{
        await withTimeout(job.mapped,GPU_MAP_TIMEOUT_MS,'Scene GPU mapAsync timed out','SCENE_GPU_TIMEOUT');
      }catch(error){
        if(error?.code==='SCENE_GPU_TIMEOUT'){
          this.lost=true;
          this.pipelineCache.clear();
          try{this.device?.destroy();}catch{}
          this.device=null;
        }
        throw error;
      }
      try{
        check();const values=new Float32Array(buffer.getMappedRange(0,bytes));
        copyStripe(values,data,profile,job.top,count,lease);
      }finally{try{buffer.unmap();}catch{}}
    }
    check();const storeAt=performance.now(),swap=profile.flip>=4;
    const result=lease?{data:halfRows&&!manualHalf?new Uint16Array(data.buffer):data,storage,range:lease.range}:SceneColor.store(data,storage);
    const producer=normalized?'scene-webgpu-f32-normalized-gradient-c1-v1':'scene-webgpu-f32-gradient-c1-v1';
    return {image:{width:swap?h:w,height:swap?w:h,colors:3,...result},profile,...(normalized?{sourceStage:normalized.sourceStage}:{}),metrics:{
      highlightRecovery:{version:'pointwise-c1-camera-v1',mode:'gpu-pointwise',pixels:w*h},
      highlightRecoveryBytes:0,recoveryMs:0,producer,stripeRows:stripe,haloRows:halo,
      ...(normalized?{validationMs:preparedAt-start,normalizationPasses:0,whiteBalancePasses:1,inputBytes:packed.byteLength,budget:normalized.budget}:{}),
      computePrecision:'f32',sourceRange:result.range,storeMs:performance.now()-storeAt,gpuInitMs:initialized-preparedAt,
      developMs:performance.now()-initialized,totalMs:performance.now()-start,
      gpuBytes:this.resources.reduce((n,b)=>n+b.size,0),readbackBytes:w*h*16,
      adapter:{vendor:this.adapter.info?.vendor,architecture:this.adapter.info?.architecture}
    }};
    }catch(error){
      // An early exit may leave a second staging copy in flight.
      if(this.device?.queue.onSubmittedWorkDone){
        try{await withTimeout(this.device.queue.onSubmittedWorkDone(),GPU_MAP_TIMEOUT_MS,'Scene GPU drain timed out','SCENE_GPU_TIMEOUT');}
        catch(fence){this.lost=true;this.pipelineCache.clear();this.device.destroy();this.device=null;throw fence;}
      }
      if(error?.code!=='SCENE_GPU_TIMEOUT')check();
      throw error;
    }
    finally{this.releaseBuffers();this.busy=false;}
  }
  releaseBuffers(){for(const b of this.resources)b.destroy();this.resources=[];}
  clear(){if(this.busy)throw Object.assign(Error('Cannot clear an active lease'),{code:'SCENE_BUSY'});this.releaseBuffers();}
  dispose(){this.disposed=true;this.releaseBuffers();this.pipelineCache.clear();this.device?.destroy();}
}

// The largest sensor dependency is three pixels (interpolated green uses
// one neighbour and two further taps). Keep four and align to the CFA.
export function mosaicSampler(image,developer=new SceneRawDeveloper()) {
  const {width:w,height:h,mosaic,data,colorContract}=image;
  if(!mosaic||mosaic.flip!==0||!(mosaic.filters>1000)||mosaic.colors!==3||mosaic.is_foveon||mosaic.bridge||colorContract?.sourceDevelop?.rawDelta||
     !(data instanceof Uint16Array)||data.length!==mosaic.raw_width*mosaic.raw_height||
     data.length>250_000_000||w!==mosaic.width||h!==mosaic.height)
    throw Object.assign(Error('Invalid retained Bayer source'),{code:'SCENE_RAW_UNSUPPORTED'});
  const color=AdvancedColorEngine.processing.colorContract(SceneColor.model,colorContract);
  const origin=(start,limit)=>Math.max(0,Math.min(limit-16,Math.floor(start)-4))&~1;
  return async (region,width,height,options={})=>{
    const pipelineReused=developer.pipelineCache.has('u16');
    let stripes=0,peakGpuBytes=0,developedPixels=0;
    const readRows=async (y,bounds)=>{
      const left=origin(bounds.x,w),top=origin(y,h);
      const right=Math.min(w,Math.max(left+16,Math.ceil(bounds.x+bounds.width)+4));
      const stride=right-left;
      const rows=Math.min(502,Math.floor(2097152/stride));
      const end=Math.min(y+rows,Math.ceil(bounds.y+bounds.height));
      const bottom=Math.min(h,Math.max(top+16,end+4));
      // packActive gathers just this rectangle from the retained sensor.
      const geometry={width:stride,height:bottom-top,raw_width:mosaic.raw_width,raw_height:mosaic.raw_height,
        left_margin:mosaic.left_margin+left,top_margin:mosaic.top_margin+top};
      const regionCore={left:Math.floor(bounds.x)-left,right:Math.ceil(bounds.x+bounds.width)-left,
        top:y-top,bottom:end-top};
      const result=await developer.develop({...geometry,data},{...mosaic,...geometry},{
        regionRows:true,regionCore,storage:color.storage,sourceDevelop:color.sourceDevelop,cancelled:options.cancelled});
      if(result.image.storage!==color.storage)throw Error('Scene stripe exceeds requested precision');
      stripes++;
      developedPixels+=stride*(bottom-top);
      peakGpuBytes=Math.max(peakGpuBytes,result.metrics.gpuBytes);
      return {data:result.image.data,left,top,width:stride,end,range:result.image.range};
    };
    const frame=await SceneRegion.sampleRows(image,color,region,width,height,options,readRows);
    const {maxTextureDimension2D,maxBufferSize,maxStorageBufferBindingSize}=developer.device.limits;
    frame.metrics={sourceRange:image.range,stripes,peakGpuBytes,developedPixels,pipelineReused,
      deviceLimits:{maxTextureDimension2D,maxBufferSize,maxStorageBufferBindingSize}};
    return frame;
  };
}
