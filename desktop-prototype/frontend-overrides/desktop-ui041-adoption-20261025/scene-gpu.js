/*
 * GPU stage reuse adapted from LightCraft gpu/render.rs::sample and GpuStages,
 * d999e382bafbb5d5c54482fdb1d11f6a63bfdf69. See scene-gpu-PROVENANCE.md.
 * MIT License
 * Copyright (c) 2026 ArtCraft Team and the LightCraft contributors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
(function(root){
  const S=root.SceneColor,W=root.SceneWork,P=root.ScenePresentation;
  // pack2x16float permits implementation-dependent rounding. Keep storage
  // checkpoints identical to SceneColor's binary16 round-to-nearest-even.
  const halfStore=`fn halfBits(x:f32)->u32{
    let b=bitcast<u32>(x);let sign=(b>>16u)&32768u;let e=i32((b>>23u)&255u)-127;let m=b&8388607u;
    if(e < -25){return sign;}let shift=u32(select(13,-e-1,e < -14));
    let mantissa=select(m,m|8388608u,e < -14);let q=mantissa>>shift;
    let remainder=mantissa&((1u<<shift)-1u);let halfway=1u<<(shift-1u);
    let rounded=q+select(0u,1u,remainder>halfway||(remainder==halfway&&(q&1u)==1u));
    return sign+select(u32(e+15)<<10u,0u,e < -14)+rounded;
  }fn halfPack(v:vec2f)->u32{return halfBits(v.x)|(halfBits(v.y)<<16u);}`;
  const vertex=`struct V{@builtin(position) position:vec4f,@location(0) uv:vec2f};
    @vertex fn vs(@builtin(vertex_index) i:u32)->V{let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));var v:V;v.position=vec4f(p[i],0,1);v.uv=vec2f((p[i].x+1)*.5,(1-p[i].y)*.5);return v;}`;
  const declaration=(storage,binding,name,access)=>`@group(0) @binding(${binding}) var<storage,${access}> ${name}:array<${storage==='f16'?'vec2u':'vec4f'}>;`;
  const read=(storage,name,index)=>storage==='f16'?`vec4f(unpack2x16float(${name}[${index}].x),unpack2x16float(${name}[${index}].y))`:`${name}[${index}]`;
  const write=(storage,name,index,value)=>storage==='f16'?`${name}[${index}]=vec2u(halfPack(${value}.rg),halfPack(${value}.ba));`:`${name}[${index}]=${value};`;
  function exposureShader(input,output,nativeHalf){return `${nativeHalf?'enable f16;':''}
    ${halfStore}${declaration(input,0,'source','read')}${declaration(output,1,'result','read_write')}
    struct U{count:u32,gain:f32,pad:vec2u};@group(0) @binding(2) var<uniform> u:U;
    @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) at:vec3u){let i=at.x;if(i>=u.count){return;}
      let v=${read(input,'source','i')};var rgb=v.rgb*u.gain;
      ${nativeHalf?`let halfRGB=vec3f(vec3h(v.rgb)*f16(u.gain));
      for(var k=0u;k<3;k++){if(abs(v[k])>=0.00006103515625&&abs(rgb[k])>=0.00006103515625){rgb[k]=halfRGB[k];}}`:''}
      let value=vec4f(rgb,v.a);${write(output,'result','i','value')}
    }`;}
  function toneShader(input,output,balance=false,curves=false,oklab=false){return `${halfStore}${declaration(input,0,'source','read')}${declaration(output,1,'result','read_write')}
    struct U{count:u32,gain:f32,pivot:f32,contrast:f32,toe:vec4f,coefficients:array<vec4f,9>${balance?',rows:array<vec4f,3>':''}${oklab?',options:vec4f':''}};@group(0) @binding(2) var<uniform> u:U;
    ${curves?root.SceneCurveShaders:''}
    ${oklab?root.SceneOklabShaders:''}
    fn toneGain(y:f32)->f32{
      let a=abs(y);if(a<u.toe.x){let v=a/u.toe.x;let k=u.toe.z-1.0;return u.toe.y*(1.0-k*v+k*v*v);}
      let e=log2(a)-u.toe.w;let z=u.contrast*e;var hz=z;
      if(z > -16.0 && z < 16.0){let xs=array<f32,10>(-16,-6,-3,-1,0,1,2,3.5,6,16);var i=0u;while(z>xs[i+1u]){i++;}let v=(z-xs[i])/(xs[i+1u]-xs[i]);let c=u.coefficients[i];hz=((c.x*v+c.y)*v+c.z)*v+c.w;}
      return exp2(hz-e);
    }
    @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) at:vec3u){let i=at.x;if(i>=u.count){return;}
      let v=${read(input,'source','i')};${oklab?`if(u.options.y>0.0){let pair=okTwoSum(v.r,v.g);let value=vec4f(pair.x,pair.y*v.a,fma(v.r,v.g,-v.b)*v.a,0.0);${write(output,'result','i','value')}return;}`:''}var corrected=v.rgb;
      ${balance?`for(var k=0u;k<3;k++){let row=u.rows[k];let r=fma(row.x,v.r,0.0);let g=fma(row.y,v.g,0.0);let b=fma(row.z,v.b,0.0);corrected[k]=fma(1.0,r,g)+b;}`:''}
      let exposed=corrected*u.gain;
      let yr=fma(exposed.r,.27411851,0.0);let yg=fma(exposed.g,.87363190,0.0);let yb=fma(exposed.b,-.14775041,0.0);
      let y=fma(1.0,yr,yg)+yb;var rgb=exposed;${balance?'if(u.pivot>0.0){rgb=exposed*toneGain(y);}':'rgb=exposed*toneGain(y);'}${curves?'rgb=cvApply(rgb);':''}${oklab?'rgb=okApply(rgb,u.options.x);':''}let value=vec4f(rgb,v.a);${write(output,'result','i','value')}
    }`;}
  function displayShader(storage,analysis=false){return `${analysis?'':vertex}
    ${declaration(storage,0,'source','read')}
    struct D{r:vec4f,g:vec4f,b:vec4f,options:vec4f,size:vec4u};@group(0) @binding(1) var<uniform> d:D;
    fn encode(x:f32)->f32{let a=abs(x);return sign(x)*select(1.055*pow(a,1.0/2.4)-.055,12.92*a,a<=.0031308);}
    fn color(i:u32)->vec4f{let v=${read(storage,'source','i')};let lit=v.rgb*d.options.x;
      var linear=vec3f(dot(d.r.rgb,lit),dot(d.g.rgb,lit),dot(d.b.rgb,lit));if(d.options.y>0){linear=clamp(linear,vec3f(0),vec3f(1));}
      return vec4f(encode(linear.r),encode(linear.g),encode(linear.b),v.a);}
    ${analysis?`@group(0) @binding(2) var<storage,read_write> bytes:array<u32>;
      @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) at:vec3u){if(at.x>=d.size.x*d.size.y){return;}bytes[at.x]=pack4x8unorm(color(at.x));}`:
      `@fragment fn fs(v:V)->@location(0) vec4f{let p=min(vec2u(v.uv*vec2f(d.size.xy)),d.size.xy-vec2u(1));let c=color(p.y*d.size.x+p.x);return vec4f(c.rgb*c.a,c.a);}`}`;}
  let deviceSerial=0;
  class SceneGpu {
    constructor({forceF32=false,onLost=()=>{},forceOklabProbeFailure=false,oklabProbeTimeoutMs=2000}={}){this.forceF32=forceF32;this.probeOptions={forceFailure:forceOklabProbeFailure,timeoutMs:Number.isFinite(oklabProbeTimeoutMs)&&oklabProbeTimeoutMs>0?oklabProbeTimeoutMs:2000};this.onLost=onLost;this.slots=new Map();this.surfaces=new Map();this.buffers=new Set();this.retiredBytes=0;this.sequence=0;this.stats={uploads:0,uploadBytes:0,readbackBytes:0,submissions:0,cardDispatches:0,neutralPassesSkipped:0,prefixHits:0,prefixFills:0,prefixReusedCards:0,prefixCopyBytes:0,shaderCompiles:0,deviceCreations:0,curveUploads:0,curveUploadBytes:0,colorUploads:0,colorUploadBytes:0,probeRuns:0,probeMs:0,probeDispatches:0,probeUploadBytes:0,probeReadbackBytes:0};this.identityCurves=new Float32Array(1280);}
    async ready(){
      if(this.failed)return false;
      this.initializing ||= this.initialize().catch(e=>{this.failed=true;this.reason=String(e.message||e);return false;});return this.initializing;
    }
    async initialize(){
      const initializedAt=performance.now();
      if(!navigator.gpu)throw Error('WebGPU unavailable');this.adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});if(!this.adapter)throw Error('No GPU adapter');
      this.nativeHalf=this.adapter.features.has('shader-f16')&&!this.forceF32;
      this.stats.deviceCreations++;this.device=await this.adapter.requestDevice({requiredFeatures:this.nativeHalf?['shader-f16']:[]});const d=this.device;this.deviceGeneration=++deviceSerial;
      d.lost.then(info=>{if(!this.disposed){this.failed=true;this.reason='scene GPU lost: '+info.message;this.oklabProbe={...this.oklabProbe,supported:false,verdict:'NOT-SUPPORTED',deviceGeneration:this.deviceGeneration,reason:this.reason};this.onLost();}});
      d.addEventListener('uncapturederror',event=>{if(this.disposed)return;this.failed=true;this.reason=event.error.message;this.onLost();});
      const module=async code=>{this.stats.shaderCompiles++;const m=d.createShaderModule({code}),info=await m.getCompilationInfo();const errors=info.messages.filter(x=>x.type==='error');if(errors.length)throw Error(errors.map(x=>x.message).join('; '));return m;};
      this.compute=new Map();this.draw=new Map();this.analysisPipelines=new Map();
      for(const input of ['f16','f32'])for(const output of ['f16','f32'])for(const half of [false,...(this.nativeHalf&&input==='f16'&&output==='f16'?[true]:[])]){
        this.compute.set(`${input}:${output}:${half}`,await d.createComputePipelineAsync({layout:'auto',compute:{module:await module(exposureShader(input,output,half)),entryPoint:'main'}}));
      }
      for(const input of ['f16','f32'])for(const output of ['f16','f32'])this.compute.set(`${input}:${output}:tone`,await d.createComputePipelineAsync({layout:'auto',compute:{module:await module(toneShader(input,output)),entryPoint:'main'}}));
      for(const input of ['f16','f32'])for(const output of ['f16','f32'])this.compute.set(`${input}:${output}:balance`,await d.createComputePipelineAsync({layout:'auto',compute:{module:await module(toneShader(input,output,true)),entryPoint:'main'}}));
      for(const input of ['f16','f32'])for(const output of ['f16','f32'])this.compute.set(`${input}:${output}:curves`,await d.createComputePipelineAsync({layout:'auto',compute:{module:await module(toneShader(input,output,true,true)),entryPoint:'main'}}));
      let oklabPipelines=true;try{
      for(const input of ['f16','f32'])for(const output of ['f16','f32'])this.compute.set(`${input}:${output}:oklab`,await d.createComputePipelineAsync({layout:'auto',compute:{module:await module(toneShader(input,output,true,true,true)),entryPoint:'main'}}));
      }catch(error){oklabPipelines=false;this.oklabProbe={supported:false,verdict:'NOT-SUPPORTED',deviceGeneration:this.deviceGeneration,reason:'Oklab pipeline: '+error.message};}
      for(const storage of ['f16','f32']){
        const m=await module(displayShader(storage));
        for(const format of new Set([navigator.gpu.getPreferredCanvasFormat(),'rgba16float']))this.draw.set(storage+':'+format,await d.createRenderPipelineAsync({layout:'auto',vertex:{module:m,entryPoint:'vs'},fragment:{module:m,entryPoint:'fs',targets:[{format}]}}));
        this.analysisPipelines.set(storage,await d.createComputePipelineAsync({layout:'auto',compute:{module:await module(displayShader(storage,true)),entryPoint:'main'}}));
      }
      if(oklabPipelines)try{this.oklabProbe=await root.SceneOklabProbe.run(this,this.probeOptions);}catch(error){this.oklabProbe={supported:false,verdict:'NOT-SUPPORTED',deviceGeneration:this.deviceGeneration,reason:'Oklab probe unavailable: '+error.message};}
      this.stats.initializationMs=performance.now()-initializedAt;return !this.failed;
    }
    buffer(size,usage){if(size>this.device.limits.maxBufferSize||usage&GPUBufferUsage.STORAGE&&size>this.device.limits.maxStorageBufferBindingSize)throw Error('Scene GPU buffer limit exceeded');const b=this.device.createBuffer({size:Math.max(16,Math.ceil(size/4)*4),usage});this.buffers.add(b);return b;}
    retire(buffers){const list=buffers.filter(b=>this.buffers.delete(b));if(!list.length)return;const bytes=list.reduce((n,b)=>n+b.size,0);this.retiredBytes+=bytes;this.device.queue.onSubmittedWorkDone().catch(()=>{}).then(()=>{list.forEach(b=>b.destroy());this.retiredBytes-=bytes;});}
    group(pipeline,buffers){return this.device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:buffers.map((buffer,binding)=>({binding,resource:{buffer}}))});}
    parameters(buffer,count,gain,tone,balance,oklab,overlayBand=-1,probeMode=0){const data=new ArrayBuffer(oklab?240:balance?224:tone?176:16),f=new Float32Array(data);new Uint32Array(data)[0]=count;f[1]=gain;if(tone){f[2]=tone.pivot;f[3]=tone.contrast;f.set([tone.threshold,tone.toeGain,tone.toeSlope,tone.logPivot],4);tone.coefficients.forEach((row,i)=>f.set(row,8+i*4));}if(balance)balance.matrix.forEach((row,i)=>f.set(row,44+i*4));if(oklab){f[56]=overlayBand;f[57]=probeMode;}this.device.queue.writeBuffer(buffer,0,data);}
    pass(encoder,input,output,uniform,policy,count,coefficients,color){const pipeline=this.compute.get(`${policy.input}:${policy.output}:${policy.oklab?'oklab':policy.curves?'curves':policy.balance?'balance':policy.tone?'tone':!!policy.halfArithmetic&&this.nativeHalf}`),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,this.group(pipeline,policy.oklab?[input,output,uniform,coefficients,color]:policy.curves?[input,output,uniform,coefficients]:[input,output,uniform]));pass.dispatchWorkgroups(Math.ceil(count/256));pass.end();}
    source(slot,frame,storage,description){
      let state=this.slots.get(slot);if(state?.frame===frame&&state.description.sourceKey===W.frameKey(frame)&&state.storagePolicy===storage)return state;
      if(state)this.retire(state.resources);
      description ||= W.describe(frame);const policy=W.plan(description,[],{storage}),count=frame.width*frame.height,resources=[];
      const allocate=(bytes,usage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC)=>{const b=this.buffer(bytes,usage);resources.push(b);return b;};
      const source=allocate(count*(policy.inputStorage==='f16'?8:16)),uniform=allocate(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      state={frame,description,source,inputStorage:policy.inputStorage,storagePolicy:storage,resources,allocate,scratch:{f16:[],f32:[]},overlayScratch:{f16:[],f32:[]},params:[],curveBuffers:[],curveKeys:[],colorBuffers:[],colorKeys:[],display:allocate(80,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),analysis:allocate(80,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST)};this.slots.set(slot,state);
      if(frame.colorContract.storage===policy.inputStorage)this.device.queue.writeBuffer(source,0,frame.data);
      else{
        const temporary=this.buffer(frame.data.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);this.device.queue.writeBuffer(temporary,0,frame.data);this.parameters(uniform,count,1);
        const encoder=this.device.createCommandEncoder();this.pass(encoder,temporary,source,uniform,{input:frame.colorContract.storage,output:policy.inputStorage},count);this.device.queue.submit([encoder.finish()]);this.retire([temporary]);
      }
      this.stats.uploads++;this.stats.uploadBytes+=frame.data.byteLength;return state;
    }
    prefixCheckpoint(state,policy,count){
      const boundary=policy.steps.length-1;if(boundary<1)return null;
      const key=[this.deviceGeneration,this.nativeHalf,policy.inputStorage,boundary,count];let active=false;
      for(let i=0;i<boundary;i++){
        const s=policy.steps[i];active ||= !(s.gain===1&&s.input==='f16'&&s.output==='f16'&&!s.balance&&!s.tone&&!s.curves&&!s.oklab);
        // Prepared objects are immutable, as required by curve/color upload keys.
        key.push(s.input,s.output,s.gain,!!s.halfArithmetic,s.balance,s.tone,s.curves,s.oklab);
      }
      if(!active)return null;
      const bytes=count*(policy.steps[boundary-1].output==='f16'?8:16);
      const limit=Math.min(32*1024*1024,this.device.limits.maxBufferSize,this.device.limits.maxStorageBufferBindingSize);
      if(bytes>limit)return null;
      // Borrow a normal scratch buffer. The single suffix pass must choose a
      // different output; overlay has its own pool and detail has its own slot.
      const entry=state.prefix,hit=entry?.key?.length===key.length&&key.every((v,i)=>Object.is(v,entry.key[i]));
      return {key,bytes,boundary,hit,buffer:hit?entry.buffer:null};
    }
    async surface(canvas,requested,{forceSurfaceFallback=false}={}){
      const owner=canvas.ownerDocument,key=JSON.stringify([requested.colorSpace,requested.mode,forceSurfaceFallback]);let entry=this.surfaces.get(canvas);
      if(entry?.key===key){entry.owner=owner;return {...entry,effective:{...requested,colorSpace:entry.effective.colorSpace,mode:entry.effective.mode}};}
      const context=entry?.context||canvas.getContext('webgpu');if(!context)throw Error('Scene canvas belongs to another renderer');
      const attempts=forceSurfaceFallback?[{colorSpace:'srgb',mode:'sdr'}]:[requested,{...requested,colorSpace:'srgb'},{...requested,colorSpace:'srgb',mode:'sdr'}];
      for(const effective of attempts){const format=effective.mode==='extended'?'rgba16float':navigator.gpu.getPreferredCanvasFormat();let error;
        this.device.pushErrorScope('validation');try{context.configure({device:this.device,format,colorSpace:effective.colorSpace,alphaMode:'premultiplied',toneMapping:{mode:effective.mode==='extended'?'extended':'standard'}});}catch(e){error=e;}
        const validation=await this.device.popErrorScope();error ||= validation;if(error)continue;
        const actual=context.getConfiguration?.();if(actual&&(actual.colorSpace!==effective.colorSpace||effective.mode==='extended'&&actual.toneMapping?.mode!=='extended'))continue;
        entry={key,owner,context,format,effective:{...requested,...effective,brightness:requested.brightness},actual};this.surfaces.set(canvas,entry);return entry;
      }throw Error('No matching scene sRGB display surface');
    }
    displayParameters(buffer,frame,preferences){const data=new ArrayBuffer(80),f=new Float32Array(data),u=new Uint32Array(data);P.matrix(preferences).forEach((row,i)=>f.set(row,i*4));f[12]=preferences.brightness/100;f[13]=preferences.mode==='sdr'?1:0;u[16]=frame.width;u[17]=frame.height;this.device.queue.writeBuffer(buffer,0,data);}
    async render(frame,settings,{slot='fit',canvases=[],preferences={},storage='f16',current=()=>true,forceSurfaceFallback=false,overlayBand=-1,trace=()=>{}}={}){
      trace('gpu-enter');if(!Number.isInteger(overlayBand)||overlayBand < -1||overlayBand>7)throw Error('Invalid overlay band');
      S.assertFrame(frame);W.assertChain(settings);if(settings.some(S.requiresCpu))throw Object.assign(Error('공간·마스크·기하 카드는 공통 float CPU evaluator로 처리합니다.'),{code:'SCENE_CPU_REQUIRED'});if(!await this.ready())throw Error(this.reason);
      const cached=this.slots.get(slot),description=cached?.frame===frame&&cached.description.sourceKey===W.frameKey(frame)?cached.description:W.describe(frame),policy=W.plan(description,settings,{storage}),requested=P.preferences(preferences);
      if((overlayBand>=0||policy.steps.some(step=>step.oklab))&&!this.oklabProbe?.supported)throw Object.assign(Error((this.oklabProbe?.reason||'Oklab GPU precision unavailable')+' · CPU 처리'),{code:'SCENE_OKLAB_GPU_UNSUPPORTED'});
      if(overlayBand>=0){const last=policy.steps.at(-1),setting=settings.at(-1);if(!last)throw Error('Selection needs a card');Object.assign(last,{oklab:S.oklab.prepare(setting,{selection:true}),gain:Math.fround(2**(setting.exposure??0)),balance:S.balance.prepare(setting),tone:S.tone.prepare(setting),curves:S.curves.prepare(setting),halfArithmetic:false,output:'f16'});let boundInput=policy.inputMaxima.at(-1);if(last.balance)boundInput=S.balance.bound(last.balance,boundInput).maximum;boundInput=Math.fround(boundInput*last.gain);if(last.tone)boundInput=S.tone.bound(last.tone,boundInput).maximum;if(last.curves)boundInput=S.curves.bound(last.curves,boundInput).maximum;S.oklab.bound(last.oklab,boundInput);policy.outputStorage='f16';policy.maximum=1;}
      trace('plan-ready');const bound=policy.maximum*requested.brightness/100*Math.max(...P.matrix(requested).map(row=>row.reduce((n,v)=>n+Math.abs(v),0)));
      if(bound>3.4028234663852886e38)throw Object.assign(Error('표시 변환이 유효한 f32 범위를 넘습니다.'),{code:'SCENE_RANGE'});
      const rangeFallback=requested.mode==='extended'&&S.encode(bound)>65504;
      const surfaces=[];for(const canvas of canvases){if(canvas.width!==frame.width)canvas.width=frame.width;if(canvas.height!==frame.height)canvas.height=frame.height;surfaces.push(await this.surface(canvas,requested,{forceSurfaceFallback:forceSurfaceFallback||rangeFallback}));canvas.dataset.sceneSurfaceFallback=rangeFallback?'display-half-range-sdr':'';}
      if(!current())return null;
      trace('encode-start');const started=performance.now(),state=this.source(slot,frame,storage,description),count=frame.width*frame.height,encoder=this.device.createCommandEncoder();let output=state.source;
      const prefix=slot==='fit'&&overlayBand<0?this.prefixCheckpoint(state,policy,count):null;
      if(prefix?.hit)output=prefix.buffer;
      for(let i=prefix?.hit?prefix.boundary:0;i<policy.steps.length;i++){
        if(prefix&&!prefix.hit&&i===prefix.boundary)prefix.buffer=output;
        const step=policy.steps[i];
        // The source conversion already stored the input checkpoint. Forward only
        // an exposure-only f16 identity. Keep f32 arithmetic checkpoints, whose
        // subnormal behavior may differ from simply forwarding raw source bits.
        if(step.gain===1&&step.input==='f16'&&step.output==='f16'&&!step.balance&&!step.tone&&!step.curves&&!step.oklab){this.stats.neutralPassesSkipped++;continue;}
        const pool=(overlayBand>=0?state.overlayScratch:state.scratch)[step.output];let target=pool.find(b=>b!==output);
        if(!target){target=state.allocate(count*(step.output==='f16'?8:16));pool.push(target);}
        state.params[i] ||= state.allocate(240,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);this.parameters(state.params[i],count,step.gain,step.tone,step.balance||(step.curves||step.oklab?{matrix:[[1,0,0],[0,1,0],[0,0,1]]}:null),step.oklab,i===policy.steps.length-1?overlayBand:-1);
        if(step.curves||step.oklab){state.curveBuffers[i] ||= state.allocate(5120,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);if(state.curveKeys[i]!== (step.curves||this.identityCurves)){this.device.queue.writeBuffer(state.curveBuffers[i],0,step.curves?.packed||this.identityCurves);state.curveKeys[i]=step.curves||this.identityCurves;this.stats.curveUploads++;this.stats.curveUploadBytes+=5120;}}
        if(step.oklab){state.colorBuffers[i] ||= state.allocate(6896,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);if(state.colorKeys[i]!==step.oklab){this.device.queue.writeBuffer(state.colorBuffers[i],0,step.oklab.packed);state.colorKeys[i]=step.oklab;this.stats.colorUploads++;this.stats.colorUploadBytes+=step.oklab.packed.byteLength;}}
        this.pass(encoder,output,target,state.params[i],step,count,state.curveBuffers[i],state.colorBuffers[i]);this.stats.cardDispatches++;output=target;
      }
      // Matching surfaces use the same effective color contract; never relabel a P3 copy as sRGB.
      const effective={...(surfaces[0]?.effective||requested),brightness:requested.brightness};
      if(surfaces.some(s=>s.effective.colorSpace!==effective.colorSpace||s.effective.mode!==effective.mode))throw Error('Scene surfaces disagree');
      this.displayParameters(state.display,frame,effective);
      for(let i=0;i<surfaces.length;i++){const surface=surfaces[i],pipeline=this.draw.get(policy.outputStorage+':'+surface.format),pass=encoder.beginRenderPass({colorAttachments:[{view:surface.context.getCurrentTexture().createView(),clearValue:[0,0,0,0],loadOp:'clear',storeOp:'store'}]});pass.setPipeline(pipeline);pass.setBindGroup(0,this.group(pipeline,[output,state.display]));pass.draw(3);pass.end();
        Object.assign(canvases[i].dataset,{processingModel:S.model,presentationModel:'display-copy-v1',rgbScale:'1',colorSpace:effective.colorSpace,requestedColorSpace:requested.colorSpace,selectedDisplaySpace:requested.displaySpace,referenceColorSpace:requested.referenceSpace,monitorICC:'browser/OS-managed',displayColorFallback:effective.colorSpace!==requested.colorSpace?'Requested surface unavailable; converted to '+effective.colorSpace:'',toneMapping:effective.mode==='extended'?'extended':'standard',outputPrecision:surface.format,requestedToneMapping:requested.mode,osHdrActive:'unknown',sceneStorage:policy.outputStorage,sceneArithmetic:this.nativeHalf?'f16/f32':'f32-half-emulation'});
      }
      trace('encode-end');const queuedAt=performance.now();trace('submit');this.device.queue.submit([encoder.finish()]);this.stats.submissions++;const revision=++this.sequence;if(overlayBand>=0)state.overlayRevision=revision;else state.revision=revision;
      if(slot==='fit'&&overlayBand<0){if(prefix){if(prefix.hit){this.stats.prefixHits++;this.stats.prefixReusedCards+=prefix.boundary;}else{state.prefix={buffer:prefix.buffer,key:prefix.key};this.stats.prefixFills++;}}else state.prefix=null;}
      const job={state,revision,overlayBand,output,storage:policy.outputStorage,policy,effective,frame,slot,canvases};
      job.done=this.device.queue.onSubmittedWorkDone().then(()=>{job.gpuCompleteMs=performance.now()-started;job.queueCompleteMs=performance.now()-queuedAt;trace('queue-callback',{revision:job.revision});if(this.failed)throw Error(this.reason);});return job;
    }
    async read(buffer,bytes=buffer.size){const staging=this.buffer(bytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),encoder=this.device.createCommandEncoder();encoder.copyBufferToBuffer(buffer,0,staging,0,bytes);this.device.queue.submit([encoder.finish()]);try{await staging.mapAsync(GPUMapMode.READ);this.stats.readbackBytes+=bytes;return staging.getMappedRange().slice(0,bytes);}finally{staging.unmap();staging.destroy();this.buffers.delete(staging);}}
    async analyze(job){
      if(job.overlayBand>=0||this.slots.get(job.slot)!==job.state||job.state.revision!==job.revision)return null;
      const bytes=job.frame.width*job.frame.height*4,output=this.buffer(bytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC),encoder=this.device.createCommandEncoder();
      this.displayParameters(job.state.analysis,job.frame,{...job.effective,displaySpace:'srgb',displayProfile:null,colorSpace:'srgb',mode:'sdr'});
      const pipeline=this.analysisPipelines.get(job.storage),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,this.group(pipeline,[job.output,job.state.analysis,output]));pass.dispatchWorkgroups(Math.ceil(bytes/4/256));pass.end();this.device.queue.submit([encoder.finish()]);
      try{return {width:job.frame.width,height:job.frame.height,data:new Uint8ClampedArray(await this.read(output,bytes)),analysisOf:{processingModel:S.model,sourceKey:job.frame.sourceKey,colorSpace:'srgb',mode:'sdr',brightness:job.effective.brightness}};}finally{this.retire([output]);}
    }
    metrics(){const states=[...this.slots.values()];return {...this.stats,prefixBytes:states.reduce((n,s)=>n+(s.prefix?.buffer.size||0),0),surfaceCount:this.surfaces.size,deviceGeneration:this.deviceGeneration,oklabSupported:!!this.oklabProbe?.supported,oklabProbe:this.oklabProbe,nativeHalf:!!this.nativeHalf,gpuRetainedBytes:states.reduce((n,s)=>n+s.source.size,0),gpuScratchBytes:[...this.buffers].reduce((n,b)=>n+b.size,0)-states.reduce((n,s)=>n+s.source.size,0),retiringBytes:this.retiredBytes,cpuSourceBytes:states.reduce((n,s)=>n+s.frame.data.byteLength,0),sourceSlots:states.length};}
    release(){for(const state of this.slots.values())this.retire(state.resources);this.slots.clear();}
    releaseSurface(canvas){const surface=this.surfaces.get(canvas);if(surface){surface.context.unconfigure();this.surfaces.delete(canvas);}}
    dispose(){this.disposed=true;this.release();for(const s of this.surfaces.values())s.context.unconfigure();this.surfaces.clear();this.device?.destroy();}
  }
  root.SceneGpu=SceneGpu;
})(globalThis);
