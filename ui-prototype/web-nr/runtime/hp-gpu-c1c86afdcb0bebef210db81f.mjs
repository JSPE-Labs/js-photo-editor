const f=Math.fround, pause=()=>new Promise(resolve=>setTimeout(resolve,4));
const cancelled=signal=>{if(signal?.aborted)throw new DOMException('Cancelled','AbortError');};
export function planHotpixelTiles(height,width,{radius=3,core=512}={}){
 if(![height,width,radius,core].every(Number.isSafeInteger)||radius<1||radius>8||core<16||core>512||height<2*radius+4||width<2*radius+4||!Number.isSafeInteger(height*width*32))throw Error('Invalid HP grid');
 const halo=2*radius+2,tiles=[];
 for(let y=0;y<height;y+=core)for(let x=0;x<width;x+=core){const h=Math.min(core,height-y),w=Math.min(core,width-x),top=Math.max(0,Math.min(y-halo,height-(2*radius+4))),left=Math.max(0,Math.min(x-halo,width-(2*radius+4))),bottom=Math.min(height,y+h+halo),right=Math.min(width,x+w+halo);tiles.push({y,x,h,w,top,left,height:bottom-top,width:right-left});}
 return tiles;
}
export function noiseSigma(mean,variance,a,b){
 // This double expression and rounding boundary match the selected CPU/native rule.
 return f(Math.sqrt(Math.max(f(1e-20),variance,f(a*Math.max(0,mean)+b))));
}
export function repairedSigma(value,a,b,strength){return f(3.1*(strength/100)*Math.sqrt(a*value+b));}
export function extractSignal(input,height,width,tile){
 const plane=height*width,n=tile.height*tile.width,out=new Float32Array(4*n);
 for(let c=0;c<4;c++)for(let y=0;y<tile.height;y++)out.set(input.subarray(c*plane+(tile.top+y)*width+tile.left,c*plane+(tile.top+y)*width+tile.left+tile.width),c*n+y*tile.width);
 return out;
}
export async function assembleCorrected(input,output,height,width,tile,targets,{a,b,strength,signal}){
 cancelled(signal);const plane=height*width,n=tile.height*tile.width;let changed=0,last=performance.now();
 for(let c=0;c<4;c++)for(let y=0;y<tile.h;y++){
  const from=c*n+(tile.y-tile.top+y)*tile.width+tile.x-tile.left,to=c*plane+(tile.y+y)*width+tile.x;
  for(let x=0;x<tile.w;x++){const value=targets[from+x],prior=input[to+x];if(!Number.isFinite(value))throw Error('Nonfinite GPU HP target');if(value!==prior){if(value<0||value>prior)throw Error('GPU HP repair increased signal');output[to+x]=value;output[to+x+4*plane]=repairedSigma(value,a,b,strength);changed++;}}
  if(performance.now()-last>=8){cancelled(signal);await pause();last=performance.now();}
 }
 cancelled(signal);return changed;
}
export async function createGpuHotpixel(shader,{signal,onProgress=()=>{}}={}){
 cancelled(signal);if(!globalThis.isSecureContext||!navigator.gpu)throw Error('Secure WebGPU required for GPU HP');
 const adapter=await navigator.gpu.requestAdapter();if(!adapter)throw Error('GPU HP adapter unavailable');
 const info=adapter.info,adapterInfo={vendor:info?.vendor||'',architecture:info?.architecture||'',device:info?.device||'',description:info?.description||'',isFallbackAdapter:info?.isFallbackAdapter??adapter.isFallbackAdapter??null};
 if(adapterInfo.isFallbackAdapter===true||/swiftshader|llvmpipe/i.test(adapterInfo.description))throw Error('GPU HP software adapter refused');
 const device=await adapter.requestDevice();let lost=null,active=false,disposed=false,peak=0;device.lost.then(value=>{lost=value;});
 const ensure=()=>{cancelled(signal);if(disposed||lost)throw Error('GPU HP device lost or disposed');};
 const limits={maxBufferSize:device.limits.maxBufferSize,maxStorageBufferBindingSize:device.limits.maxStorageBufferBindingSize,maxStorageBuffersPerShaderStage:device.limits.maxStorageBuffersPerShaderStage,maxComputeWorkgroupsPerDimension:device.limits.maxComputeWorkgroupsPerDimension};
 const actualDevice={backend:'webgpu',adapter:adapterInfo,limits,features:Array.from(device.features),hardwareQualified:false};
 let pipelines,layout;
 try{
  ensure();onProgress({phase:'hp-gpu-device',device:actualDevice});if(limits.maxStorageBuffersPerShaderStage<6)throw Error('GPU HP storage binding population unsupported');
  device.pushErrorScope('validation');const module=device.createShaderModule({label:'JSPE HP f32, CPU f64 sigma',code:shader});
  const compilation=await module.getCompilationInfo();const errors=compilation.messages.filter(m=>m.type==='error');if(errors.length)throw Error(errors.map(m=>`${m.lineNum}:${m.linePos} ${m.message}`).join('\n'));
  layout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform'}},...[1,2,3,4,5,6].map(binding=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type:binding===1||binding===3?'read-only-storage':'storage'}}))]});
  const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});pipelines={};
  for(const entryPoint of ['stats_main','candidate_main','gate_main','repair_main']){pipelines[entryPoint]=await device.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}});ensure();}
  const validation=await device.popErrorScope();if(validation)throw Error(validation.message);
 }catch(error){device.destroy();throw error;}
 async function tile(signalData,tile,options){
  const {radius=3,gains,a,b,strength,signal:abort,captureStages=false}=options,n=tile.height*tile.width,bytes=4*n*4,statsBytes=bytes*2,workgroups=Math.ceil(4*n/128);
  if(statsBytes>limits.maxStorageBufferBindingSize||statsBytes>limits.maxBufferSize||workgroups>limits.maxComputeWorkgroupsPerDimension)throw Error('GPU HP tile exceeds actual device limits');
  if(captureStages&&(tile.height>64||tile.width>64))throw Error('Stage capture is limited to small numeric fixtures');cancelled(abort);ensure();const buffers=[],make=(size,usage)=>{const v=device.createBuffer({size,usage});buffers.push(v);return v;};
  const started=performance.now();let errorScope=false;
  try{
   device.pushErrorScope('validation');errorScope=true;
   const uniform=make(32,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),source=make(bytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),moments=make(statsBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),sigma=make(bytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),candidate=make(bytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),mask=make(bytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),output=make(bytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),statsRead=make(statsBytes,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST),targetRead=make(bytes,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
   const candidateRead=captureStages?make(bytes,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST):null,maskRead=captureStages?make(bytes,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST):null;const gpuBytes=32+bytes*6+statsBytes*2+(captureStages?bytes*2:0);peak=Math.max(peak,gpuBytes);
   const params=new ArrayBuffer(32);new Uint32Array(params,0,4).set([tile.height,tile.width,radius,0]);new Float32Array(params,16,4).set(gains);
   device.queue.writeBuffer(uniform,0,params);device.queue.writeBuffer(source,0,signalData);
   const group=device.createBindGroup({layout,entries:[uniform,source,moments,sigma,candidate,mask,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
   const dispatch=(encoder,name)=>{const pass=encoder.beginComputePass();pass.setPipeline(pipelines[name]);pass.setBindGroup(0,group);pass.dispatchWorkgroups(workgroups);pass.end();};
   let encoder=device.createCommandEncoder();dispatch(encoder,'stats_main');encoder.copyBufferToBuffer(moments,0,statsRead,0,statsBytes);device.queue.submit([encoder.finish()]);await statsRead.mapAsync(GPUMapMode.READ);ensure();cancelled(abort);
   const values=new Float32Array(statsRead.getMappedRange()).slice();statsRead.unmap();const statsEnd=performance.now(),sigmas=new Float32Array(4*n);let checkpoint=performance.now();
   for(let i=0;i<sigmas.length;i++){const mean=values[2*i],variance=values[2*i+1];if(!Number.isFinite(mean)||!Number.isFinite(variance)||variance<0)throw Error('GPU HP statistics invalid');sigmas[i]=noiseSigma(mean,variance,a,b);if((i&4095)===0&&performance.now()-checkpoint>=8){ensure();cancelled(abort);await pause();checkpoint=performance.now();}}
   const sigmaEnd=performance.now();device.queue.writeBuffer(sigma,0,sigmas);encoder=device.createCommandEncoder();
   for(const name of ['candidate_main','gate_main','repair_main'])dispatch(encoder,name);
   if(captureStages){encoder.copyBufferToBuffer(candidate,0,candidateRead,0,bytes);encoder.copyBufferToBuffer(mask,0,maskRead,0,bytes);}encoder.copyBufferToBuffer(output,0,targetRead,0,bytes);device.queue.submit([encoder.finish()]);await targetRead.mapAsync(GPUMapMode.READ);ensure();cancelled(abort);const targets=new Float32Array(targetRead.getMappedRange()).slice();targetRead.unmap();
   let stages;if(captureStages){await candidateRead.mapAsync(GPUMapMode.READ);const candidates=new Float32Array(candidateRead.getMappedRange()).slice();candidateRead.unmap();await maskRead.mapAsync(GPUMapMode.READ);const mask=new Float32Array(maskRead.getMappedRange()).slice();maskRead.unmap();stages={moments:values,sigma:sigmas,candidates,mask};}const validation=await device.popErrorScope();errorScope=false;if(validation)throw Error(validation.message);
   return {targets,stages,timing:{statsUploadGpuReadbackMs:statsEnd-started,sigmaCpuWallMs:sigmaEnd-statsEnd,detectRepairReadbackMs:performance.now()-sigmaEnd,gpuBufferBytes:gpuBytes}};
  }finally{if(errorScope)await device.popErrorScope().catch(()=>{});for(const buffer of buffers){if(buffer.mapState==='mapped')buffer.unmap();buffer.destroy();}}
 }
 return {
  device:actualDevice,
  async run(input,height,width,options){
   if(active||disposed)throw Error('GPU HP session unavailable');const {a,b,strength,gains,radius=3,core=512,onProgress:progress=()=>{},signal:abort}=options;
   if(!(input instanceof Float32Array)||input.length!==8*height*width||![a,b,strength].every(Number.isFinite)||a<0||b<0||strength<0||strength>200||!Array.isArray(gains)||gains.length!==4||gains.some(v=>!Number.isFinite(f(v))||f(v)<=0))throw Error('Invalid GPU HP input/parameters');
   cancelled(abort);if(strength===0)return {data:input,changed:0,bypass:true};const tiles=planHotpixelTiles(height,width,{radius,core});active=true;
   try{
    let last=performance.now();for(let i=0;i<input.length;i++){if(!Number.isFinite(input[i]))throw Error('Nonfinite GPU HP input');if((i&16383)===0&&performance.now()-last>=8){cancelled(abort);await pause();last=performance.now();}}
    const output=input.slice(),trace=[],stages=[];let changed=0;
    for(let index=0;index<tiles.length;index++){
     ensure();cancelled(abort);const t=tiles[index],begin=performance.now(),source=extractSignal(input,height,width,t),packed=performance.now();
     const result=await tile(source,t,{...options,radius});const assembly=performance.now(),count=await assembleCorrected(input,output,height,width,t,result.targets,options);changed+=count;if(result.stages)stages.push(result.stages);
     const row={index,shape:[t.height,t.width],core:[t.y,t.x,t.h,t.w],packMs:packed-begin,...result.timing,assemblyMs:performance.now()-assembly,changed:count,totalMs:performance.now()-begin};trace.push(row);progress({completed:index+1,total:tiles.length,tile:row});cancelled(abort);
    }
    return {data:output,changed,bypass:false,algorithm:'selected-v14-webgpu-f32-cpu-f64-v1',radius,halo:2*radius+2,gains:gains.slice(),exp:'wgsl-exp',precision:'f32-gpu-statistics-cpu-f64-noise-and-sigma',device:actualDevice,...(options.captureStages?{stages}:{}),resources:{gpuBufferPeakBytes:peak,immutableInputBytes:input.byteLength,correctedOutputBytes:output.byteLength,tiles:trace}};
   }finally{active=false;}
  },
  destroy(){if(!disposed){disposed=true;device.destroy();}}
 };
}
