(function(root){
class GpuPreview {
  constructor(engine,onLost=()=>{}) {
    this.engine=engine;this.onLost=onLost;this.reason='not initialized';this.failed=false;this.contexts=new Map();this.waves=new Map();
    this.stats={uploads:0,uploadBytes:0,readbackBytes:0,submissions:0};this.inFlight=0;this.opaqueSources=new WeakMap();
  }
  supports(base,settings) {
    try{this.engine.processing.assertFrame(base);for(const setting of settings)this.engine.processing.assertExecutable(setting);}catch(error){return error.message;}
    if(!Number.isInteger(base.width)||!Number.isInteger(base.height)||base.width<1||base.height<1||base.data?.length!==base.width*base.height*4)return 'invalid frame dimensions';
    if(!(base.data instanceof Float32Array))return 'float working frame required';
    const colorKey=this.engine.processing.sourceKey(base);
    if(this.opaqueSources.get(base)?.colorKey!==colorKey){let opaque=true;for(let i=3;i<base.data.length;i+=4)if(base.data[i]!==255){opaque=false;break;}this.opaqueSources.set(base,{colorKey,opaque});}
    if(!this.opaqueSources.get(base).opaque)return 'transparent source uses Worker';
    if(settings.length>16)return 'more than16 operations';
    const known=new Set('processingModel brightness temperature tint exposure contrast highlights shadows whites blacks texture clarity dehaze vibrance saturation contrastPivot curves wheels colorMixer masks crop lut effects wheelRange'.split(' '));
    for(const s of settings){
      if(s.effects?.grainAmount||s.effects?.vignetteAmount)return 'spatial effects use Worker';
      if(s.maskScope || s.effectStrength !== undefined || s.lutMix !== undefined)return 'mask/effect amount uses Worker';
      if(this.engine.scalarKeys.some(k=>!Number.isFinite(Number(s[k]||0))))return 'non-finite setting';
      if(this.engine.scalarKeys.some(k=>Math.abs(Number(s[k]||0))>(k==='exposure'?5:100))||!Number.isFinite(Number(s.contrastPivot??.5)))return 'setting outside validated range';
      if(Object.keys(s).some(k=>!known.has(k)))return 'unknown operation field';
      if(s.crop||s.lut||s.masks?.length||s.texture||s.clarity)return 'crop/LUT/mask/spatial filter';
      if((s.wheels||[]).some(w=>w.blend!==0&&['strength','r','g','b','brightness'].some(k=>Number(w[k]||0))))return 'color wheels';
      if(Object.values(s.colorMixer||{}).some(w=>w.blend!==0&&['hue','saturation','luminance'].some(k=>Number(w[k]||0))))return 'color mixer';
      for(const key of this.engine.curveKeys){const points=s.curves?.[key]||this.engine.defaultCurve(key);if(points.length<2||points[0].x!==0||points.at(-1).x!==1||points.some((p,i)=>!Number.isFinite(p.x)||!Number.isFinite(p.y)||(i>0&&p.x<=points[i-1].x)||Math.abs(p.y-(['master','r','g','b'].includes(key)?p.x:.5))>=1e-9))return 'non-neutral curve';}
    }
    return null;
  }
  async ready(){
    if(this.failed)return false;
    if(!this.initializing)this.initializing=this.init().catch(error=>{this.failed=true;this.reason=String(error.message||error);return false;});
    return this.initializing;
  }
  async init(){
    if(!root.navigator?.gpu)throw Error('WebGPU unavailable');
    this.adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});if(!this.adapter)throw Error('No GPU adapter');
    this.device=await this.adapter.requestDevice();const d=this.device;
    d.lost.then(info=>{this.failed=true;this.reason='device lost: '+info.message;this.onLost();});
    d.addEventListener('uncapturederror',event=>{this.failed=true;this.reason=event.error.message;this.onLost();});
    const modules={};for(const [name,code]of Object.entries(root.JSPhotoGpuShaders)){const m=d.createShaderModule({code});const info=await m.getCompilationInfo();const errors=info.messages.filter(x=>x.type==='error');if(errors.length)throw Error(name+': '+errors.map(x=>x.message).join('; '));modules[name]=m;}
    this.color=await d.createComputePipelineAsync({layout:'auto',compute:{module:modules.color,entryPoint:'main'}});
    this.wave=await d.createComputePipelineAsync({layout:'auto',compute:{module:modules.wave,entryPoint:'main'}});
    this.presentModule=modules.present;this.waveModule=modules.wavePresent;this.presentPipelines=new Map();
    this.waveDraw=await d.createRenderPipelineAsync({layout:'auto',vertex:{module:modules.wavePresent,entryPoint:'vs'},fragment:{module:modules.wavePresent,entryPoint:'fs',targets:[{format:navigator.gpu.getPreferredCanvasFormat()}]}});
    this.displayUniform=d.createBuffer({size:64,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    this.params=Array.from({length:16},()=>d.createBuffer({size:80,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));
    this.reason='ready';return true;
  }
  buffer(size,extra=0){return this.device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC|extra});}
  async upload(base){
    const colorKey=this.engine.processing.sourceKey(base);if(this.base===base&&this.colorKey===colorKey)return;this.colorKey=colorKey;
    await this.device.queue.onSubmittedWorkDone();
    if(base.data.byteLength>this.device.limits.maxStorageBufferBindingSize)throw Error('Working frame exceeds GPU storage limit');
    for(const b of this.imageBuffers||[])b.destroy();
    this.imageBuffers=[this.buffer(base.data.byteLength)];
    const normalized=new Float32Array(base.data.length);for(let i=0;i<normalized.length;i++)normalized[i]=base.data[i]/255;
    this.device.queue.writeBuffer(this.imageBuffers[0],0,normalized);this.base=base;this.stats.uploads++;this.stats.uploadBytes+=normalized.byteLength;
  }
  group(pipeline,bindings){return this.device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:bindings.map((buffer,binding)=>({binding,resource:{buffer}}))});}
  parameters(s){
    const v=k=>Number(s[k]||0),exposure=2**v('exposure')*(1+v('brightness')/100),p=new Float32Array(20);
    p.set([this.base.width,this.base.height,this.engine.isNeutral(s)?1:0,0]);
    p.set([exposure*(1+v('temperature')*.003)*(1+v('tint')*.0015),exposure*(1-v('tint')*.003),exposure*(1-v('temperature')*.003)*(1+v('tint')*.0015),Math.max(0,1+v('contrast')/100+v('dehaze')/200)],4);
    p.set([v('shadows')/400,v('highlights')/400,v('whites')/500,v('blacks')/500],8);
    p.set([v('dehaze')/2000,(.5-Math.max(0,Math.min(1,s.contrastPivot??.5)))*v('contrast')/100,v('saturation')/100,v('vibrance')/100],12);return p;
  }
  async surface(canvas,hdr,capture=false){
    const format=hdr?'rgba16float':navigator.gpu.getPreferredCanvasFormat(),key=format+':'+hdr+(capture?':capture':'');
    let entry=this.contexts.get(canvas);
    if(entry?.key===key)return entry;
    const context=entry?.context||canvas.getContext('webgpu');if(!context)throw Error('Canvas is already owned by another renderer');
    context.configure({device:this.device,format,colorSpace:'srgb',alphaMode:'opaque',toneMapping:{mode:hdr?'extended':'standard'},...(capture?{usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC}:{})});
    let pipeline=this.presentPipelines.get(format);if(!pipeline){pipeline=await this.device.createRenderPipelineAsync({layout:'auto',vertex:{module:this.presentModule,entryPoint:'vs'},fragment:{module:this.presentModule,entryPoint:'fs',targets:[{format}]}});this.presentPipelines.set(format,pipeline);}
    entry={key,context,pipeline};this.contexts.set(canvas,entry);return entry;
  }
  encodeDraw(encoder,context,pipeline,group,capture=null){const texture=context.getCurrentTexture(),pass=encoder.beginRenderPass({colorAttachments:[{view:texture.createView(),clearValue:[0,0,0,1],loadOp:'clear',storeOp:'store'}]});pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.draw(3);pass.end();if(capture)encoder.copyTextureToBuffer({texture},{buffer:capture.staging,bytesPerRow:capture.bytesPerRow},{width:capture.width,height:capture.height});}
  async submit(base,settings,{canvases=[],waves=[],preferences={brightness:100,gamut:'native'},hdr=false,current=()=>true,captureSurface=false}={}){
    const reason=this.supports(base,settings);if(reason)throw Error(reason);
    const captureRow=Math.ceil(base.width*8/256)*256,captureBytes=captureRow*base.height;
    if(captureSurface&&(!hdr||canvases.length!==1||waves.length||captureBytes>1024*1024))throw Error('HDR surface validation requires one canvas, no scopes, and at most1MiB');
    if(!await this.ready())throw Error(this.reason);
    if(this.inFlight>=2)await this.device.queue.onSubmittedWorkDone();
    if(!current())return null;
    await this.upload(base);if(!current())return null;
    const surfaces=[];for(const c of canvases){if(c.width!==base.width)c.width=base.width;if(c.height!==base.height)c.height=base.height;surfaces.push(await this.surface(c,hdr,captureSurface));}
    if(!current())return null;
    const d=this.device,encoder=d.createCommandEncoder();let output=this.imageBuffers[0],at=0;
    for(const s of settings){if(this.engine.isNeutral(s))continue;const index=1+at%2,next=this.imageBuffers[index]||(this.imageBuffers[index]=this.buffer(base.data.byteLength)),uniform=this.params[at];d.queue.writeBuffer(uniform,0,this.parameters(s));const pass=encoder.beginComputePass();pass.setPipeline(this.color);pass.setBindGroup(0,this.group(this.color,[output,next,uniform]));pass.dispatchWorkgroups(Math.ceil(base.width*base.height/256));pass.end();output=next;at++;}
    this.output=output;
    d.queue.writeBuffer(this.displayUniform,0,new Float32Array([base.width,base.height,0,0,preferences.brightness,preferences.gamut==='srgb'?1:0,hdr?1:0,0,...root.DisplayMapping.uniform(preferences.mappingParameters||root.DisplayMapping.parameters(preferences))]));
    const actual=captureSurface?surfaces[0].context.getConfiguration?.():null;
    const capture=captureSurface?{width:base.width,height:base.height,bytesPerRow:captureRow,configuration:actual&&{format:actual.format,colorSpace:actual.colorSpace,alphaMode:actual.alphaMode,toneMapping:actual.toneMapping,usage:actual.usage},staging:d.createBuffer({size:captureBytes,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})}:null;
    try{
    surfaces.forEach(s=>this.encodeDraw(encoder,s.context,s.pipeline,this.group(s.pipeline,[output,this.displayUniform]),capture));
    for(const w of waves){
      const columns=w.columns||Math.min(base.width,512);let entry=this.waves.get(w.canvas);
      if(!entry||entry.columns!==columns){const previous=entry;if(previous)d.queue.onSubmittedWorkDone().catch(()=>{}).then(()=>{previous.counts.destroy();previous.uniform.destroy();});const context=w.canvas.getContext('webgpu');context.configure({device:d,format:navigator.gpu.getPreferredCanvasFormat(),alphaMode:'opaque'});entry={columns,counts:this.buffer(columns*256*4*4),uniform:d.createBuffer({size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}),context};this.waves.set(w.canvas,entry);}
      if(w.canvas.width!==w.width)w.canvas.width=w.width;if(w.canvas.height!==w.height)w.canvas.height=w.height;
      d.queue.writeBuffer(entry.uniform,0,new Uint32Array([base.width,base.height,columns,Math.min(base.width,512),{linear:0,log:1,hybrid:2}[w.scale]??0,{combined:0,luma:1,rgb:2}[w.mode]??0,w.cssWidth||w.width,w.cssHeight||w.height]));
      const pass=encoder.beginComputePass();pass.setPipeline(this.wave);pass.setBindGroup(0,this.group(this.wave,[output,entry.counts,entry.uniform]));pass.dispatchWorkgroups(columns);pass.end();
      this.encodeDraw(encoder,entry.context,this.waveDraw,this.group(this.waveDraw,[entry.counts,entry.uniform]));
    }
    d.queue.submit([encoder.finish()]);this.stats.submissions++;this.inFlight++;
    }catch(error){capture?.staging.destroy();throw error;}
    const submitted=d.queue.onSubmittedWorkDone().finally(()=>this.inFlight--);
    const surfaceCapture=capture?(async()=>{try{await capture.staging.mapAsync(GPUMapMode.READ);const data=capture.staging.getMappedRange().slice(0);this.stats.readbackBytes+=data.byteLength;return {width:capture.width,height:capture.height,bytesPerRow:capture.bytesPerRow,configuration:capture.configuration,data};}finally{try{capture.staging.unmap();}finally{capture.staging.destroy();}}})():null;
    const done=surfaceCapture?Promise.all([submitted,surfaceCapture]).then(()=>undefined):submitted;
    return {done,stats:{...this.stats},output,...(surfaceCapture?{surfaceCapture}:{})};
  }
  // Validation only: interactive rendering never calls readback.
  async readback(buffer){const staging=this.device.createBuffer({size:buffer.size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});const encoder=this.device.createCommandEncoder();encoder.copyBufferToBuffer(buffer,0,staging,0,buffer.size);this.device.queue.submit([encoder.finish()]);await staging.mapAsync(GPUMapMode.READ);const copy=staging.getMappedRange().slice(0);staging.unmap();staging.destroy();this.stats.readbackBytes+=buffer.size;return copy;}
  dispose(){for(const b of this.imageBuffers||[])b.destroy();for(const w of this.waves.values()){w.counts.destroy();w.uniform.destroy();w.context.unconfigure();}for(const s of this.contexts.values())s.context.unconfigure();this.device?.destroy();this.failed=true;}
}
root.JSPhotoGpuPreview=GpuPreview;
if(typeof module==='object'&&module.exports)module.exports=GpuPreview;
})(globalThis);
