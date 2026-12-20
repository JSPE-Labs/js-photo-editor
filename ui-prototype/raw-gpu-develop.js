import {rawAhdShader} from './raw-gpu-shaders.js';
import {supportsRawGpu} from './raw-gpu-client.js';

// CPU LibRaw retains black/WB/pre_interpolate semantics. GPU handles the same
// AHD stages and camera→linear-sRGB conversion, returning the existing RGB16 API.
export class RawGpuDeveloper {
  constructor(){this.device=null;this.resources=[];this.lost=false;this.initializing=null;}
  static supports(meta) {
    return supportsRawGpu(meta);
  }
  ready(){return this.initializing ||= this.initialize();}
  async initialize(){
    if(!navigator.gpu)throw Error('WebGPU unavailable');
    const start=performance.now();
    const tablePromise=fetch(new URL('./raw-gpu-cbrt.bin',import.meta.url)).then(async response=>{
      if(!response.ok)throw Error('LibRaw AHD lookup table unavailable');
      const bytes=await response.arrayBuffer();
      if(bytes.byteLength!==262144)throw Error('Invalid AHD lookup table size');
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      if(digest!=='9fb836a42d4f830ff353cdd868a9a1d82effb4eaead876e052dd7e7631e6a772')throw Error('AHD lookup table checksum mismatch');
      return new Float32Array(bytes);
    });
    tablePromise.catch(()=>{});
    this.adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});
    if(!this.adapter)throw Error('GPU adapter unavailable');
    this.device=await this.adapter.requestDevice();const d=this.device;
    d.lost.then(()=>{this.lost=true;});d.addEventListener('uncapturederror',event=>{this.error=event.error;});
    const moduleStart=performance.now(),module=d.createShaderModule({code:rawAhdShader});
    this.shaderModuleMs=performance.now()-moduleStart;
    const messages=await module.getCompilationInfo();this.validationMs=performance.now()-moduleStart-this.shaderModuleMs;const errors=messages.messages.filter(m=>m.type==='error');
    if(errors.length)throw Error(errors.map(e=>e.message).join('\n'));
    const entries=Array.from({length:7},(_,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,
      buffer:{type:binding===0||binding===6?'read-only-storage':'storage'}}));
    entries.push({binding:7,visibility:GPUShaderStage.COMPUTE,buffer:{type:'uniform'}});
    this.layout=d.createBindGroupLayout({entries});const pipelineLayout=d.createPipelineLayout({bindGroupLayouts:[this.layout]});
    const submitStart=performance.now();
    const pipelines=['interpolateGreen','interpolateColor','buildHomogeneity','combineAndConvert'].map(entryPoint=>
      d.createComputePipelineAsync({layout:pipelineLayout,compute:{module,entryPoint}}));
    this.compileSubmitMs=performance.now()-submitStart;
    this.pipelines=await Promise.all(pipelines);
    this.cubeRootTable=await tablePromise;
    this.initMs=performance.now()-start;
  }
  buffer(size,usage){const b=this.device.createBuffer({size:Math.ceil(size/4)*4,usage});this.resources.push(b);return b;}
  async develop(image,metadata,{cubeRootTable}={}){
    await this.ready();const started=performance.now(),d=this.device,w=image.width,h=image.height,filters=metadata.filters>>>0;
    if(!RawGpuDeveloper.supports(metadata)||image.bits!==16||image.colors!==3||w!==metadata.width||h!==metadata.height)throw Error('Unsupported GPU RAW source');
    if(w*h*2>d.limits.maxStorageBufferBindingSize)throw Error('GPU RAW input binding limit');
    const matrix=metadata.color_data.rgb_cam;
    if(matrix.some(row=>row.slice(0,3).some(v=>!Number.isFinite(v))))throw Error('Invalid camera matrix');
    // Sparse preprocessed RGB16 contains exactly the CFA channel at each pixel.
    const packed=new Uint16Array(Math.ceil(w*h/2)*2);let nonCfa=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      let c=(filters>>((((y<<1)&14)+(x&1))<<1))&3;if(c===3)c=1;
      const i=y*w+x;packed[i]=image.data[i*3+c];
      for(let k=0;k<3;k++)if(k!==c&&image.data[i*3+k]!==0)nonCfa++;
    }
    if(nonCfa)throw Error('Preprocessed source is not a sparse Bayer mosaic');
    const packMs=performance.now()-started,storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST;
    const stripe=128,rows=Math.min(h,stripe+12),pixels=w*rows;
    const raw=this.buffer(packed.byteLength,storage),green=this.buffer(pixels*4,storage),rgb=this.buffer(pixels*16,storage),
      lab=this.buffer(pixels*16,storage),hom=this.buffer(pixels*4,storage),out=this.buffer(Math.ceil(w*stripe/2)*12,storage|GPUBufferUsage.COPY_SRC),
      lut=this.buffer(65536*4,storage),uniform=this.buffer(128,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),
      staging=this.buffer(Math.ceil(w*stripe/2)*12,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
    const table=cubeRootTable||this.cubeRootTable,f=Math.fround;
    d.queue.writeBuffer(raw,0,packed);d.queue.writeBuffer(lut,0,table);
    const group=d.createBindGroup({layout:this.layout,entries:[raw,green,rgb,lab,hom,out,lut,uniform].map((buffer,binding)=>({binding,resource:{buffer}}))});
    const params=new ArrayBuffer(128),ints=new Uint32Array(params),floats=new Float32Array(params);
    const xyz=[[.4124564,.3575761,.1804375],[.2126729,.7151522,.072175],[.0193339,.119192,.9503041]],white=[f(.95047),1,f(1.08883)];
    for(let i=0;i<3;i++)for(let j=0;j<3;j++){
      floats[8+i*4+j]=matrix[i][j];let sum=0;for(let k=0;k<3;k++)sum=f(sum+f(xyz[i][k]*matrix[k][j]/white[i]));floats[20+i*4+j]=sum;
    }
    const data=new Uint16Array(w*h*3);let gpuAndReadbackMs=0,unpackMs=0;
    for(let top=0;top<h;top+=stripe){
      if(this.lost||this.error)throw this.error||Error('GPU device lost');
      const count=Math.min(stripe,h-top),startY=Math.max(0,top-6),endY=Math.min(h,top+count+6),tileRows=endY-startY;
      ints.set([w,h,startY,tileRows,top,count,filters,0]);d.queue.writeBuffer(uniform,0,params);
      const t=performance.now(),encoder=d.createCommandEncoder();
      for(let i=0;i<4;i++){const pass=encoder.beginComputePass();pass.setPipeline(this.pipelines[i]);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(w*(i===3?count/2:tileRows)/128));pass.end();}
      const transferBytes=Math.ceil(w*count/2)*12;
      encoder.copyBufferToBuffer(out,0,staging,0,transferBytes);d.queue.submit([encoder.finish()]);
      await staging.mapAsync(GPUMapMode.READ,0,transferBytes);gpuAndReadbackMs+=performance.now()-t;
      const unpackStart=performance.now(),values=new Uint16Array(staging.getMappedRange(0,transferBytes));
      data.set(values.subarray(0,w*count*3),top*w*3);
      staging.unmap();unpackMs+=performance.now()-unpackStart;
    }
    if(this.error)throw this.error;
    return {image:{width:w,height:h,colors:3,bits:16,data},metrics:{gpuInitMs:this.initMs,shaderModuleMs:this.shaderModuleMs,validationMs:this.validationMs,compileSubmitMs:this.compileSubmitMs,packMs,gpuAndReadbackMs,unpackMs,
      gpuDevelopMs:performance.now()-started,gpuBytes:this.resources.reduce((n,b)=>n+b.size,0),uploadBytes:packed.byteLength+table.byteLength,readbackBytes:w*h*6,
      adapter:{vendor:this.adapter.info?.vendor,architecture:this.adapter.info?.architecture}}};
  }
  dispose(){for(const b of this.resources)b.destroy();this.resources=[];this.device?.destroy();}
}
