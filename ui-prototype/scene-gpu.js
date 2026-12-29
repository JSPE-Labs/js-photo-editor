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
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const S=root.SceneColor,W=root.SceneWork,P=root.ScenePresentation;
  const vertex=`struct V{@builtin(position) position:vec4f,@location(0) uv:vec2f};
    @vertex fn vs(@builtin(vertex_index) i:u32)->V{let p=array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3));var v:V;v.position=vec4f(p[i],0,1);v.uv=vec2f((p[i].x+1)*.5,(1-p[i].y)*.5);return v;}`;
  const declaration=(storage,binding,name,access)=>`@group(0) @binding(${binding}) var<storage,${access}> ${name}:array<${storage==='f16'?'vec2u':'vec4f'}>;`;
  const read=(storage,name,index)=>storage==='f16'?`vec4f(unpack2x16float(${name}[${index}].x),unpack2x16float(${name}[${index}].y))`:`${name}[${index}]`;
  const write=(storage,name,index,value)=>storage==='f16'?`${name}[${index}]=vec2u(halfPack(${value}.rg),halfPack(${value}.ba));`:`${name}[${index}]=${value};`;
  // At |channel| <= 128 a full f32 ULP is <= 2^-16. Keep ample margin
  // below 1e-4 for the final rounding of the compensated interpolation.
  const maskLimit=128;
  const requiresCpu=message=>Object.assign(Error(message),{code:'SCENE_CPU_REQUIRED'});
  // Keep the same signed log-domain cross as SceneColor.evaluationSteps.
  // Each radius reads the previous complete image, never an in-place update.
  const frameShader=kind=>`
    ${declaration('f32',0,'source','read')}${declaration('f32',1,'result','read_write')}
    struct Params{width:u32,height:u32,radius:u32,pad:u32,amount:vec2f};
    @group(0) @binding(2) var<uniform> p:Params;
    ${kind==='mask'?`
      @group(0) @binding(3) var<storage,read> original:array<vec4f>;
      @group(0) @binding(4) var<storage,read> alpha:array<vec2f>;
      @group(0) @binding(5) var<storage,read_write> overflow:atomic<u32>;
      ${root.SceneDetailMath}`
      :kind==='crop'?`@group(0) @binding(3) var<storage,read> indices:array<u32>;`:root.SceneDetailMath}
    ${kind==='spatial'?declaration('f32',3,'encoded','read'):''}
    @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) at:vec3u){
      let i=at.x;if(i>=p.width*p.height){return;}
      ${kind==='mask'?`
        let v=source[i];let base=original[i].rgb;
        let a=alpha[i];
        if(!all(abs(v.rgb)<=vec3f(${maskLimit}.))){atomicStore(&overflow,1u);}
        if(all(a==vec2f(0))){result[i]=vec4f(base,v.a);return;}
        if(all(a==vec2f(1.,0.))){result[i]=v;return;}
        var rgb=base;
        for(var k=0u;k<3u;k++){
          let diff=dsSum(v[k],-base[k]);
          rgb[k]=dsAdd(ds(base[k]),dsMul(diff,a)).x;
        }
        result[i]=vec4f(rgb,v.a);`
      :kind==='crop'?`
        let j=indices[i];
        if(j==0xffffffffu){result[i]=vec4f(0);}else{result[i]=source[j];}`
      :kind==='detail-log'?`
        let v=source[i];result[i]=vec4f(detailLog(v.r),detailLog(v.g),detailLog(v.b),v.a);`
      :`
        let x=i%p.width;let y=i/p.width;let r=p.radius;
        let v=encoded[i];
        let l=encoded[i-min(r,x)];let right=encoded[i+min(r,p.width-1u-x)];
        let t=encoded[i-min(r,y)*p.width];let b=encoded[i+min(r,p.height-1u-y)*p.width];
        var out=source[i];
        for(var k=0u;k<3u;k++){
          let neighbors=dsAdd(dsSum(l[k],right[k]),dsSum(t[k],b[k]));
          let delta=dsAdd(ds(4.*v[k]),-neighbors);
          if(delta.x!=0.){
            let q=dsAdd(ds(v[k]),dsMul(delta,p.amount)).x;
            out[k]=detailExp(q);
          }
        }
        result[i]=out;`}
    }`;
  function postShader(input,output){
    return `${declaration(input,0,'source','read')}${declaration(output,1,'result','read_write')}
      ${root.SceneDetailMath}
      ${S.fx.shader}
      @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) at:vec3u){
        let i=at.x;if(i>=u.size.x*u.size.y){return;}
        let v=source[i];result[i]=vec4f(finish(v.rgb,i),v.a);
      }`;
  }
  function exposureShader(input,output,nativeHalf,profile=false){return `${nativeHalf?'enable f16;':''}
    ${root.DisplayMapping.halfStore}${declaration(input,0,'source','read')}${declaration(output,1,'result','read_write')}
    ${profile?root.RawDefaultProfile.shader(S):''}
    struct U{count:u32,gain:f32,${profile?'contrast:f32,roll:f32,vibrance:f32':'pad:vec2u'}};@group(0) @binding(2) var<uniform> u:U;
    @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) at:vec3u){let i=at.x;if(i>=u.count){return;}
      let v=${read(input,'source','i')};var rgb=v.rgb*u.gain;
      ${profile?'rgb=develop(rgb,u.contrast,u.roll,u.vibrance);':''}
      ${nativeHalf?`let halfRGB=vec3f(vec3h(v.rgb)*f16(u.gain));
      for(var k=0u;k<3;k++){if(abs(v[k])>=0.00006103515625&&abs(rgb[k])>=0.00006103515625){rgb[k]=halfRGB[k];}}`:''}
      let value=vec4f(rgb,v.a);${write(output,'result','i','value')}
    }`;}
  function toneShader(input,output,balance=false,curves=false,oklab=false,pin=false,residual=false){return `${root.DisplayMapping.halfStore}${declaration(input,0,'source','read')}${declaration(output,1,'result','read_write')}
    struct U{count:u32,gain:f32,pivot:f32,contrast:f32,toe:vec4f,coefficients:array<vec4f,9>${balance?',rows:array<vec4f,3>':''}${oklab?',options:vec4f':''}${pin?',pin:vec4f,tolerance:vec4f,grid:vec4u':''}};@group(0) @binding(2) var<uniform> u:U;
    ${curves?root.SceneCurveShaders:''}
    ${oklab?root.SceneOklabShaders:curves?root.SceneCurveMath:''}
    ${residual?declaration('f32',5,'profileResidual','read'):''}
    ${S.tone.shaderMath}
    fn toneGain(y:f32)->f32{
      let a=abs(y);if(a<u.toe.x){let v=a/u.toe.x;let k=u.toe.z-1.0;return u.toe.y*(1.0-k*v+k*v*v);}
      let e=toneLog(a)-u.toe.w;let z=u.contrast*e;var hz=z;
      if(z > -16.0 && z < 16.0){let xs=array<f32,10>(${S.tone.anchors});var i=0u;while(z>xs[i+1u]){i++;}let v=(z-xs[i])/(xs[i+1u]-xs[i]);let c=u.coefficients[i];hz=fma(1.0,fma(1.0,fma(1.0,c.x*v,c.y)*v,c.z)*v,c.w);}
      return toneExp(hz-e);
    }
    @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) at:vec3u){let i=at.x;if(i>=u.count){return;}
      let v=${read(input,'source','i')};${oklab?`if(u.options.y>0.0){let pair=okTwoSum(v.r,v.g);let value=vec4f(pair.x,pair.y*v.a,fma(v.r,v.g,-v.b)*v.a,0.0);${write(output,'result','i','value')}return;}`:''}var corrected=v.rgb;
      ${balance?`for(var k=0u;k<3;k++){let row=u.rows[k];let r=fma(row.x,v.r,0.0);let g=fma(row.y,v.g,0.0);let b=fma(row.z,v.b,0.0);corrected[k]=fma(1.0,r,g)+b;}`:''}
      let exposed=corrected*u.gain;
      let yr=fma(exposed.r,.27411851,0.0);let yg=fma(exposed.g,.87363190,0.0);let yb=fma(exposed.b,-.14775041,0.0);
      let y=fma(1.0,yr,yg)+yb;var rgb=exposed;${balance?'if(u.pivot>0.0){rgb=exposed*toneGain(y);}':'rgb=exposed*toneGain(y);'}${curves?'rgb=cvApply(rgb);':''}${residual?'rgb=okApplyLab(rgb,okToLabPair(rgb,profileResidual[i].rgb),u.options.x,u32(u.options.z));':pin?'if(u.grid.w>0u){rgb=okApplyFlags(rgb,u.options.x,u32(u.options.z));}':oklab?'rgb=okApplyFlags(rgb,u.options.x,u32(u.options.z));':''}
      ${pin?`
        let uv=(vec2f(vec2u(i%u.grid.x,i/u.grid.x))+vec2f(.5))/vec2f(u.grid.xy);
        let range=length((uv-u.pin.xy)*vec2f(f32(u.grid.x)/f32(u.grid.y),1.))/u.pin.z;
        var a=select(0.,1.,range<=1.);
        if(u.pin.w>0.){a=1.-smoothstep(1.-u.pin.w,1.,range);}
        let delta=okToLab(v.rgb)-okToLab(source[u.grid.z].rgb);
        a*=(1.-smoothstep(0.,u.tolerance.x,abs(delta.x)))*(1.-smoothstep(0.,u.tolerance.y,length(delta.yz)));
        if(u.tolerance.z>0.){a=1.-a;}
        let weight=a*u.tolerance.w;
        if(weight==0.){rgb=v.rgb;}
        else if(weight!=1.){
          for(var k=0u;k<3u;k++){
            let diff=okTwoSum(rgb[k],-v[k]);
            let prod=diff.x*weight;
            let total=okTwoSum(v[k],prod);
            rgb[k]=total.x+(total.y+fma(diff.x,weight,-prod)+diff.y*weight);
          }
        }
      `:''}
      let value=vec4f(rgb,v.a);${write(output,'result','i','value')}
    }`;}
  // Add the same half-LSB triangular noise to encoded R, G and B.
  // The pipeline target decides precision, independently of the preview range.
  const presentationConstants=format=>({dither8:format==='bgra8unorm'||format==='rgba8unorm'});
  const presentationStore=`
    override dither8:bool=false;
    fn hash32(v:u32)->u32 {
     var a=v^(v>>16u);a*=0x7feb352du;a^=a>>15u;a*=0x846ca68bu;return a^(a>>16u);
    }
    fn tpdf(x:u32,y:u32)->f32 {
     let h=x+y*65536u;
     return (f32(hash32(h)>>8u)-f32(hash32(h^0x9e3779b9u)>>8u))*(.5/16777216.);
    }
    fn present(c:vec4f,xy:vec2u)->vec4f{
      if(dither8){
        // Round in FP32 before the attachment can reduce precision.
        let rgb=clamp(c.rgb,vec3f(0),vec3f(1))*c.a;
        let codes=floor(rgb*255.+.5+tpdf(xy.x,xy.y));
        return vec4f(codes/255.,c.a);
      }
      return display_half(vec4f(c.rgb*c.a,c.a));
    }`;
  function displayShader(storage,analysis=false){return `${analysis?'':vertex+root.DisplayMapping.displayStore+presentationStore}
    ${declaration(storage,0,'source','read')}
    struct D{r:vec4f,g:vec4f,b:vec4f,options:vec4f,mappingA:vec4f,mappingB:vec4f,size:vec4u};@group(0) @binding(1) var<uniform> d:D;
    ${root.DisplayMapping.wgsl}
    ${root.DisplayMapping.transfer}
    fn display_row(r:vec3f,v:vec3f)->f32{
      if(v.r==v.g&&v.g==v.b){return v.g;}
      let p=r*v;return fma(1.0,fma(1.0,p.r,p.g),p.b);
    }
    fn color(i:u32)->vec4f{let v=${read(storage,'source','i')};let lit=v.rgb;
      var linear=vec3f(display_row(d.r.rgb,lit),display_row(d.g.rgb,lit),display_row(d.b.rgb,lit));linear=map_display(linear,d.mappingA,d.mappingB);if(d.options.y>0){linear=clamp(linear,vec3f(0),vec3f(1));}
      return vec4f(encode(linear.r),encode(linear.g),encode(linear.b),v.a);}
    ${analysis?`@group(0) @binding(2) var<storage,read_write> bytes:array<u32>;
      @compute @workgroup_size(256) fn main(@builtin(global_invocation_id) at:vec3u){if(at.x>=d.size.x*d.size.y){return;}bytes[at.x]=pack4x8unorm(color(at.x));}`:
      `@fragment fn fs(v:V)->@location(0) vec4f{let p=min(vec2u(v.uv*vec2f(d.size.xy)),d.size.xy-vec2u(1));let c=color(p.y*d.size.x+p.x);
        return present(c,vec2u(v.position.xy));}`}`;}
  // The worker copy is already mapped and transfer encoded. Share the final format conversion with GPU edits.
  const displayCopyShader=()=>`${vertex}${root.DisplayMapping.displayStore}${presentationStore}
    @group(0) @binding(0) var<storage,read> pixels:array<vec4f>;
    @group(0) @binding(1) var<uniform> size:vec4u;
    @fragment fn fs(v:V)->@location(0) vec4f{
      let p=min(vec2u(v.uv*vec2f(size.xy)),size.xy-vec2u(1));let c=pixels[p.y*size.x+p.x];
      return present(c,vec2u(v.position.xy));
    }`;
  const forwardIdentity=s=>!s.rawProfile&&s.gain===1&&s.input==='f16'&&s.output==='f16'&&!s.balance&&!s.tone&&!s.curves&&!s.oklab;
  const MiB=1024*1024;
  const aligned=bytes=>Math.max(16,Math.ceil(bytes/4)*4);
  const budgetError=space=>Object.assign(Error(t('scene.gpu.budget.error', { resource: space }, 'Scene preview {resource} budget exceeded')),{code:'SCENE_PREVIEW_BUDGET'});
  const surfaceCost=(width,height,mode)=>width*height*(mode==='extended'?8:4)*3;
  function setDataset(el,entries){
    const ds=el.dataset;
    for(const key in entries){
      const next=entries[key];
      if(ds[key]!==next)ds[key]=next;
    }
  }
  let deviceSerial=0;
  class SceneGpu {
    constructor({forceF32=false,onLost=()=>{},forceOklabProbeFailure=false,oklabProbeTimeoutMs=2000,
      gpuBudgetBytes=512*MiB,hostBudgetBytes=1536*MiB,vramBytes}={}){
      // WebGPU exposes no reliable total VRAM. Never raise the conservative
      // application cap when a host supplies a larger physical memory size.
      for(const bytes of [gpuBudgetBytes,hostBudgetBytes,vramBytes??0])
        if(!Number.isSafeInteger(bytes)||bytes<0)throw RangeError(t('scene.gpu.invalidSceneMemoryBudget.error', null, 'Invalid scene memory budget'));
      this.gpuBudgetBytes=Math.min(gpuBudgetBytes,512*MiB,vramBytes==null?Infinity:Math.floor(vramBytes*.8));
      this.hostBudgetBytes=Math.min(hostBudgetBytes,1536*MiB);
      this.surfaceSizes=new Map();this.retirements=new Set();this.uses=new Set();this.hostLeases=new Map();
      this.memoryStats={peakGpuBytes:0,peakHostBytes:0,evictions:0,budgetRejections:0};
      this.deviceGeneration=++deviceSerial;this.forceF32=forceF32;this.probeOptions={forceFailure:forceOklabProbeFailure,timeoutMs:Number.isFinite(oklabProbeTimeoutMs)&&oklabProbeTimeoutMs>0?oklabProbeTimeoutMs:2000};this.onLost=onLost;this.slots=new Map();this.surfaces=new Map();this.buffers=new Set();this.retiredBytes=0;this.sequence=0;this.stats={uploads:0,uploadBytes:0,readbackBytes:0,submissions:0,cardDispatches:0,maxDispatchesPerSubmit:0,bindGroupHits:0,bindGroupCreates:0,stagingPoolHits:0,neutralPassesSkipped:0,prefixHits:0,prefixFills:0,prefixReusedCards:0,prefixCopyBytes:0,shaderCompiles:0,deviceCreations:0,curveUploads:0,curveUploadBytes:0,colorUploads:0,colorUploadBytes:0,probeRuns:0,probeMs:0,probeDispatches:0,probeUploadBytes:0,probeReadbackBytes:0};this.identityCurves=new Float32Array(2564);
      this.resourceSerial=0;this.bufferIds=new WeakMap();this.pipelineIds=new WeakMap();
      this.bindGroups=new Map();this.bufferBindGroups=new Map();
      this.readStagingPool=[];
      this.paramScratch=new ArrayBuffer(288);this.paramF32=new Float32Array(this.paramScratch);this.paramU32=new Uint32Array(this.paramScratch);
      this.frameParamScratch=new ArrayBuffer(32);this.frameParamU32=new Uint32Array(this.frameParamScratch);this.frameParamF32=new Float32Array(this.frameParamScratch);
      this.displayParamScratch=new ArrayBuffer(112);this.displayParamF32=new Float32Array(this.displayParamScratch);this.displayParamU32=new Uint32Array(this.displayParamScratch);
      this.pinF32=new Float32Array(8);this.pinU32=new Uint32Array(4);this.rawProfileF32=new Float32Array(3);this.copySizeU32=new Uint32Array(4);
    }
    // Buffer.size covers uniforms, auxiliaries, scratch and staging. Canvas
    // attachments are charged separately as three images. Host views sharing
    // an ArrayBuffer are counted once, including views into larger buffers.
    memory(candidate){
      let gpuBufferBytes=0,gpuStagingBytes=0,gpuSurfaceBytes=0,hostReservedBytes=0,hostArrayBytes=0;
      for(const b of this.buffers){
        gpuBufferBytes+=b.size;
        if(b.usage&GPUBufferUsage.MAP_READ)gpuStagingBytes+=b.size;
      }
      for(const {bytes} of this.surfaceSizes.values())gpuSurfaceBytes+=bytes;
      for(const bytes of this.hostLeases.values())hostReservedBytes+=bytes;
      const buffers=new Set(),add=a=>{
        if(a?.buffer&&!buffers.has(a.buffer)){buffers.add(a.buffer);hostArrayBytes+=a.buffer.byteLength;}
      };
      for(const s of this.slots.values())add(s.identity.frameDataRef);
      for(const use of this.uses)for(const array of use.arrays)add(array);
      add(candidate);
      const hostExternalBytes=this.previewHostBytes?.(add)||0;
      const gpuBytes=gpuBufferBytes+gpuSurfaceBytes+this.retiredBytes;
      const hostBytes=hostReservedBytes+hostArrayBytes+hostExternalBytes;
      return {gpuBytes,gpuBufferBytes,gpuStagingBytes,gpuSurfaceBytes,gpuBudgetBytes:this.gpuBudgetBytes,
        hostBytes,hostReservedBytes,hostArrayBytes,hostExternalBytes,hostBudgetBytes:this.hostBudgetBytes};
    }
    fits(gpu=0,host=0,candidate){
      const m=this.memory(candidate);
      return m.gpuBytes+gpu<=this.gpuBudgetBytes&&m.hostBytes+host<=this.hostBudgetBytes;
    }
    admit(gpu=0,host=0,candidate){
      const m=this.memory(candidate),gpuBytes=m.gpuBytes+gpu,hostBytes=m.hostBytes+host;
      if(!(gpuBytes<=this.gpuBudgetBytes&&hostBytes<=this.hostBudgetBytes)){
        this.memoryStats.budgetRejections++;
        throw budgetError(gpuBytes>this.gpuBudgetBytes?'GPU':'host');
      }
      this.memoryStats.peakGpuBytes=Math.max(this.memoryStats.peakGpuBytes,gpuBytes);
      this.memoryStats.peakHostBytes=Math.max(this.memoryStats.peakHostBytes,hostBytes);
    }
    reserveHost(bytes){
      this.admit(0,bytes);
      const key={};this.hostLeases.set(key,bytes);
      return ()=>this.hostLeases.delete(key);
    }
    releaseSlot(slot){
      const state=this.slots.get(slot);
      if(state){this.slots.delete(slot);this.retire(state.resources);}
    }
    evictIdle(slot){
      // A detail request must not invalidate the fit awaiting its analysis.
      // Active lanes and connected display surfaces are never evicted here.
      const uses=[...this.uses];
      if(this.analysisOkDataBuf&&!uses.some(u=>u.analysis)){
        this.retire([this.analysisOkDataBuf]);
        this.analysisOkDataBuf=null;
      }
      if(this.readStagingPool.length){
        const keep=[],evict=[];
        for(const entry of this.readStagingPool){
          if(entry.busy)keep.push(entry);else evict.push(entry.buffer);
        }
        this.readStagingPool=keep;
        if(evict.length){this.retire(evict);this.memoryStats.evictions++;}
      }
      if(this.slots.has('curve-input')&&!uses.some(u=>u.slot==='curve-input')){
        this.releaseSlot('curve-input');this.memoryStats.evictions++;
      }
      if(slot==='fit'&&this.slots.has('detail')&&!uses.some(u=>u.slot==='detail')){
        this.releaseSlot('detail');this.memoryStats.evictions++;
      }
      for(const canvas of this.surfaceSizes.keys())if(!canvas.isConnected&&!uses.some(u=>u.canvases.includes(canvas))){
        this.releaseSurface(canvas);this.memoryStats.evictions++;
      }
    }
    async drain(){
      await Promise.all([...this.retirements]);
    }
    retireAfterFence(bytes,dispose){
      if(this.deviceFailed||this.disposed){dispose();return;}
      this.retiredBytes+=bytes;
      const finish=()=>{dispose();this.retiredBytes-=bytes;this.retirements.delete(fence);};
      const fence=this.waitForGpu(this.device.queue.onSubmittedWorkDone(),'retirement').then(finish,error=>{
        // Never uncharge an unconfirmed fence while its device can execute.
        this.failDevice(String(error.message||error));finish();
      });
      this.retirements.add(fence);
    }
    sizeSurface(canvas,width,height,mode){
      if(Math.max(width,height)>this.device.limits.maxTextureDimension2D)throw budgetError(t('scene.gpu.surfaceDimensions.reason', null, 'surface dimensions'));
      const prev=this.surfaceSizes.get(canvas),bytes=surfaceCost(width,height,mode);
      if(prev?.width===width&&prev.height===height&&prev.bytes===bytes)return;
      this.admit(bytes);
      if(prev)this.retireAfterFence(prev.bytes,()=>{});
      this.surfaceSizes.set(canvas,{bytes,width,height});
    }
    // A lost device can leave a fence or readback pending. Invalidate the whole
    // device before releasing its callers so no later job reuses busy buffers.
    waits = new Set();
    failDevice(reason){
      if(this.deviceFailed)return;
      this.deviceFailed=this.failed=true;
      this.bindGroups.clear();this.bufferBindGroups.clear();this.readStagingPool=[];
      this.device?.destroy();
      this.deviceReason=this.reason=reason;
      this.oklabProbe={...this.oklabProbe,supported:false,verdict:'NOT-SUPPORTED',deviceGeneration:this.deviceGeneration,reason};
      for(const reject of this.waits)reject(Error(reason));
      this.waits.clear();
      if(!this.disposed)this.onLost();
    }
    timeoutStage(stage){
      switch(stage){
          case 'retirement': return t('scene.gpu.retirement.phase', null, 'retirement');
          case 'initialization': return t('scene.gpu.initialization.phase', null, 'initialization');
          case 'pipeline': return t('scene.gpu.pipeline.phase', null, 'pipeline');
          case 'surface': return t('scene.gpu.surface.phase', null, 'surface');
          case 'display pipeline': return t('scene.gpu.displayPipeline.phase', null, 'display pipeline');
          case 'validation': return t('scene.gpu.validation.phase', null, 'validation');
          case 'presentation': return t('scene.gpu.presentation.phase', null, 'presentation');
          case 'render': return t('scene.gpu.render.phase', null, 'render');
          case 'readback': return t('scene.gpu.readback.phase', null, 'readback');
          default: return stage;
      }
    }
    async waitForGpu(operation,stage){
      let timer,stop;
      const failure=new Promise((_,reject)=>{
        stop=reject;
        if(this.deviceFailed||this.disposed){reject(Error(this.deviceReason||t('scene.gpu.disposedDuringWait.error', null, 'Scene GPU disposed')));return;}
        this.waits.add(stop);
        if(typeof setTimeout==='function')timer=setTimeout(()=>{
          try{this.device?.destroy();}finally{this.failDevice(t('scene.gpu.sceneGpuTimeout.error', { stage: this.timeoutStage(stage) }, 'Scene GPU timeout: {stage}'));}
        },15000);
      });
      try{return await Promise.race([failure,operation]);}
      finally{if(timer!==undefined)clearTimeout(timer);this.waits.delete(stop);}
    }
    // Explicit capability queries include the numeric probe. A render only
    // needs that result for an Oklab card or selection overlay.
    async ready(probe=true){
      if(this.failed||this.disposed)return false;
      this.initializing ||= this.initialize().catch(e=>{this.failed=true;this.reason=String(e.message||e);return false;});
      if(!await this.initializing||this.disposed||this.failed)return false;
      if(probe){
        // An explicit readiness check must exercise baseline compute even
        // when the optional Oklab probe is unsupported. Render stays lazy.
        try{await this.prepareCompute({input:'f32',output:'f32'});}
        catch(error){this.reason=String(error.message||error);this.failed=true;return false;}
        await this.ensureOklab();
      }
      return !this.failed&&!this.disposed;
    }
    async readyDevice(){
      if(this.deviceFailed||this.disposed)return false;
      this.deviceInitializing ||= this.waitForGpu(this.initializeDevice(),'initialization').catch(error=>{this.deviceFailed=true;this.deviceReason=String(error.message||error);return false;});return this.deviceInitializing;
    }
    async initializeDevice(){
      if(!navigator.gpu)throw Error(t('scene.gpu.webgpuUnavailable.error', null, 'WebGPU unavailable'));this.adapter=await navigator.gpu.requestAdapter({powerPreference:'high-performance'});if(!this.adapter)throw Error(t('scene.gpu.noGpuAdapter.error', null, 'No GPU adapter'));
      if(this.disposed)throw Error(t('scene.gpu.disposedBeforeDevice.error', null, 'Scene GPU disposed'));
      this.nativeHalf=this.adapter.features.has('shader-f16')&&!this.forceF32;
      this.stats.deviceCreations++;this.device=await this.adapter.requestDevice({requiredFeatures:this.nativeHalf?['shader-f16']:[]});const d=this.device;
      if(this.disposed||this.deviceFailed){d.destroy();throw Error(t('scene.gpu.lostDuringCreation.error', null, 'Scene GPU disposed'));}
      d.lost.then(info=>this.failDevice(t('scene.gpu.sceneGpuLost.error', { message: info.message }, 'scene GPU lost: {message}')));
      d.addEventListener('uncapturederror',event=>this.failDevice(event.error.message));return true;
    }
    async initialize(){
      const initializedAt=performance.now();
      if(!await this.readyDevice())throw Error(this.deviceReason||t('scene.gpu.sceneGpuUnavailable.error', null, 'Scene GPU unavailable'));
      this.pipelines=new Map();
      this.compute=new Map();
      this.stats.initializationMs=performance.now()-initializedAt;return !this.failed;
    }
    pipeline(key,compile){
      if(!this.pipelines.has(key))this.pipelines.set(key,this.waitForGpu(compile(),'pipeline'));
      return this.pipelines.get(key);
    }
    async shader(code){
      this.stats.shaderCompiles++;
      const module=this.device.createShaderModule({code}),info=await module.getCompilationInfo();
      const errors=info.messages.filter(x=>x.type==='error');
      if(errors.length)throw Error(errors.map(x=>x.message).join('; '));
      return module;
    }
    computeKey(step){
      if(step.frameOp)return step.input+':'+step.output+':op:'+step.frameOp;
      if(step.post)return step.input+':'+step.output+':post';
      const {oklab,curves,balance,tone}=step;
      if(oklab||curves||balance||tone){
        const bits=(balance||curves||oklab?1:0)|(curves||oklab?2:0)|(oklab?4:0)|(step.pin?8:0)|(step.residual?16:0);
        return step.input+':'+step.output+':t'+bits;
      }
      const nh=!!(step.halfArithmetic&&this.nativeHalf),rp=!!step.rawProfile;
      const bits=(nh?1:0)|(rp?2:0)|(step.pin?4:0)|(step.residual?8:0);
      return step.input+':'+step.output+':e'+bits;
    }
    prepareCompute(step){
      const key=this.computeKey(step);
      return this.pipeline(key,async()=>{
        const {input,output,oklab,curves,balance,tone}=step;
        const code=step.frameOp?frameShader(step.frameOp):step.post?postShader(input,output):oklab||curves||balance||tone
          ?toneShader(input,output,!!(balance||curves||oklab),!!(curves||oklab),!!oklab,!!step.pin,!!step.residual)
          :exposureShader(input,output,!!step.halfArithmetic&&this.nativeHalf,!!step.rawProfile);
        try{
          const module=await this.shader(code);
          const pipeline=await this.device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
          // Command encoding (including the precision probe) is synchronous.
          this.compute.set(key,pipeline);
        }catch(error){
          if(!oklab)throw error;
          this.rejectOklab(error);
          throw Object.assign(Error(this.oklabProbe.reason),{code:'SCENE_OKLAB_GPU_UNSUPPORTED'});
        }
      });
    }
    rejectOklab(error){
      this.oklabProbe={supported:false,verdict:'NOT-SUPPORTED',deviceGeneration:this.deviceGeneration,reason:t('scene.gpu.oklabGpu.error', { message: error.message }, 'Oklab GPU: {message}')};
    }
    warmCurves(job){
      // A RAW profile can emit f32 even on an f16 display path. The probe
      // itself only compiles f32 -> f32. Warm the actual card variants too.
      const input=job.policy.steps.at(-1)?.input||job.policy.inputStorage;
      const format=this.surfaces.get(job.canvases[0])?.format;
      if(!format||this.disposed||this.failed)return;
      this.warmedCurves ||= new Set();
      const key=input+':'+format+':'+!!job.state.residual;
      if(this.warmedCurves.has(key))return;
      this.warmedCurves.add(key);
      setTimeout(()=>{
        if(this.disposed||this.failed)return;
        const warm=[this.ensureOklab(),this.prepareCompute({input:'f32',output:'f32',post:true})];
        if(job.state.residual)warm.push(this.prepareCompute({input:'f32',output:'f32',oklab:true,residual:true}));
        for(const output of ['f16','f32']){
          warm.push(this.prepareCompute({input,output,curves:true}),this.drawPipeline(output,format));
          if(input!=='f32'||output!=='f32')warm.push(this.prepareCompute({input,output,oklab:true}));
        }
        // A speculative compilation must not fail an unrelated preview.
        // render() still checks each required pipeline and the numeric probe.
        void Promise.allSettled(warm);
      },120);
    }
    async warmDetail(format){
      if(!format||this.failed||this.disposed||!this.compute)return;
      // SDR JPEG detail stores its input checkpoint as half. The fit uses
      // f32, so warming its pipeline alone leaves the first detail edit cold.
      const key='detail:'+format;
      this.warmedDetails ||= new Set();
      if(this.warmedDetails.has(key))return;
      this.warmedDetails.add(key);
      const start=performance.now();
      const results=await Promise.allSettled([
        this.prepareCompute({input:'f16',output:'f16',oklab:true}),
        this.prepareCompute({input:'f16',output:'f16',curves:true}),
        this.drawPipeline('f16',format)
      ]);
      if(results.every(r=>r.status==='fulfilled'))this.stats.detailWarmMs=performance.now()-start;
      // render() still validates the surface, bounds and Oklab numeric probe.
    }
    ensureOklab(){
      this.probing ||= (async()=>{
        try{
          await this.prepareCompute({input:'f32',output:'f32',oklab:true});
          const result=await root.SceneOklabProbe.run(this,this.probeOptions);
          if(!this.failed&&!this.disposed)this.oklabProbe=result;
        }catch(error){this.rejectOklab(error);}
      })();
      return this.probing;
    }
    drawPipeline(storage,format){
      return this.pipeline('draw:'+storage+':'+format,async()=>{
        const module=await this.shader(displayShader(storage));
        return this.device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'vs'},fragment:{module,entryPoint:'fs',constants:presentationConstants(format),targets:[{format}]}});
      });
    }
    buffer(size,usage){
      const bytes=aligned(size);
      if(bytes>this.device.limits.maxBufferSize||usage&GPUBufferUsage.STORAGE&&bytes>this.device.limits.maxStorageBufferBindingSize)
        throw budgetError(t('scene.gpu.deviceBinding.error', null, 'device binding'));
      this.admit(bytes);
      const b=this.device.createBuffer({size:bytes,usage});
      this.buffers.add(b);return b;
    }
    retire(buffers){
      const list=buffers.filter(b=>{
        const had=this.buffers.delete(b);
        if(had)this.invalidateBindGroupsFor(b);
        return had;
      });
      if(list.length)this.retireAfterFence(list.reduce((n,b)=>n+b.size,0),()=>list.forEach(b=>b.destroy()));
    }
    bufferId(b){
      let id=this.bufferIds.get(b);
      if(!id){id=++this.resourceSerial;this.bufferIds.set(b,id);}
      return id;
    }
    pipelineId(p){
      let id=this.pipelineIds.get(p);
      if(!id){id=++this.resourceSerial;this.pipelineIds.set(p,id);}
      return id;
    }
    invalidateBindGroupsFor(buffer){
      const keys=this.bufferBindGroups.get(buffer);
      if(!keys)return;
      for(const key of keys){
        const entry=this.bindGroups.get(key);
        if(entry){
          for(const b of entry.buffers)if(b!==buffer)this.bufferBindGroups.get(b)?.delete(key);
          this.bindGroups.delete(key);
        }
      }
      this.bufferBindGroups.delete(buffer);
    }
    group(pipeline,buffers){
      let key=String(this.pipelineId(pipeline));
      for(let i=0;i<buffers.length;i++)key+=':'+this.bufferId(buffers[i]);
      const hit=this.bindGroups.get(key);
      if(hit){this.stats.bindGroupHits++;return hit.group;}
      const entries=new Array(buffers.length);
      for(let i=0;i<buffers.length;i++)entries[i]={binding:i,resource:{buffer:buffers[i]}};
      const group=this.device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries});
      if(this.bindGroups.size>=256){
        const oldestKey=this.bindGroups.keys().next().value;
        const old=this.bindGroups.get(oldestKey);
        if(old)for(const b of old.buffers)this.bufferBindGroups.get(b)?.delete(oldestKey);
        this.bindGroups.delete(oldestKey);
      }
      this.bindGroups.set(key,{group,buffers:buffers.slice()});
      for(let i=0;i<buffers.length;i++){
        let set=this.bufferBindGroups.get(buffers[i]);
        if(!set){set=new Set();this.bufferBindGroups.set(buffers[i],set);}
        set.add(key);
      }
      this.stats.bindGroupCreates++;
      return group;
    }
    parameters(buffer,count,gain,tone,balance,oklab,overlayBand=-1,probeMode=0){
      const bytes=oklab?240:balance?224:tone?176:16;
      const f=this.paramF32,u=this.paramU32;
      u.fill(0,0,bytes>>2);
      u[0]=count;f[1]=gain;
      if(tone){
        f[2]=tone.pivot;f[3]=tone.contrast;
        f[4]=tone.threshold;f[5]=tone.toeGain;f[6]=tone.toeSlope;f[7]=tone.logPivot;
        for(let i=0;i<tone.coefficients.length;i++)f.set(tone.coefficients[i],8+i*4);
      }
      if(balance)for(let i=0;i<balance.matrix.length;i++)f.set(balance.matrix[i],44+i*4);
      if(oklab){f[56]=overlayBand;f[57]=probeMode;f[58]=oklab.flags??1023;}
      this.device.queue.writeBuffer(buffer,0,this.paramScratch,0,bytes);
    }
    checkBufferLimits(storageBytes){
      if(!(storageBytes>0))return;
      const limits=this.device?.limits||{};
      const bytes=aligned(storageBytes);
      const maxBuf=limits.maxBufferSize||256*MiB;
      const maxStorage=limits.maxStorageBufferBindingSize||128*MiB;
      if(bytes>maxBuf||bytes>maxStorage)throw budgetError(t('scene.gpu.deviceBinding.error', null, 'device binding'));
    }
    checkComputeLimits(pixelCount,storageBytes=0){
      const limits=this.device?.limits||{};
      const maxWg=limits.maxComputeWorkgroupsPerDimension||65535;
      const wg=Math.ceil(pixelCount/256);
      if(wg>maxWg)throw budgetError(t('scene.gpu.deviceBinding.error', null, 'device binding'));
      this.checkBufferLimits(storageBytes);
      return wg;
    }
    validatePlanLimits(frame,size,policy,hybrid){
      const framePixels=frame.width*frame.height,sizePixels=size.width*size.height;
      const needsInputConvert=frame.colorContract.storage!==policy.inputStorage;
      const activeSteps=policy.steps.filter(step=>!forwardIdentity(step));
      const inputBytes=framePixels*(policy.inputStorage==='f16'?8:16);
      this.checkBufferLimits(inputBytes);
      if(needsInputConvert)this.checkComputeLimits(framePixels,frame.data.byteLength);
      if(hybrid?.spatial?.length)this.checkComputeLimits(framePixels,framePixels*16);
      for(const key of ['original','alpha','residual','indices']){
        if(hybrid?.[key])this.checkBufferLimits(hybrid[key].byteLength);
      }
      for(const step of activeSteps){
        const grid=step.post||step.frameOp==='crop'?size:frame;
        const pixels=grid.width*grid.height;
        const bytes=step.frameOp==='detail-log'?pixels*16:pixels*(step.output==='f16'?8:16);
        this.checkComputeLimits(pixels,bytes);
      }
      const outputBytes=sizePixels*(policy.outputStorage==='f16'?8:16);
      this.checkBufferLimits(outputBytes);
    }
    pass(encoder,input,output,uniform,policy,count,coefficients,color,residual){const wg=this.checkComputeLimits(count);const pipeline=this.compute.get(this.computeKey(policy)),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,this.group(pipeline,policy.oklab?[input,output,uniform,coefficients,color,...(policy.residual?[residual]:[])]:policy.curves?[input,output,uniform,coefficients]:[input,output,uniform]));pass.dispatchWorkgroups(wg);pass.end();}
    // Estimate additional allocations, including conversion, all distinct
    // ping-pong sizes and the readback needed by the current presentation.
    // Individual allocations check the shared ledger again after any await.
    planBytes(slot,frame,storage,policy,hybrid,size,canvases,mode,overlay){
      const cached=this.slots.get(slot);
      const state=cached?.frame===frame&&cached.storagePolicy===storage&&W.matchesFrame(cached.identity,frame)?cached:null;
      const bytes=(grid,type)=>aligned(grid.width*grid.height*(type==='f16'?8:16));
      let gpu=0,host=0;
      if(!state){
        gpu+=bytes(frame,policy.inputStorage)+240;
        host+=frame.data.byteLength;
        if(frame.colorContract.storage!==policy.inputStorage)gpu+=aligned(frame.data.byteLength);
      }
      for(const key of ['original','alpha','residual','indices'])if(hybrid?.[key]&&state?.[key]?.size!==aligned(hybrid[key].byteLength)){
        gpu+=aligned(hybrid[key].byteLength);host+=hybrid[key].byteLength;
      }
      if(hybrid?.alpha&&!state?.overflow)gpu+=16;
      if(hybrid?.spatial.length&&!state?.encoded)gpu+=bytes(frame,'f32');
      const pools=overlay?state?.overlayScratch:state?.scratch,counts=new Map();
      const spatial=hybrid?.spatial.length>0;
      for(const [i,step] of policy.steps.entries()){
        if(forwardIdentity(step))continue;
        if(!state?.params[i])gpu+=288;
        if((step.curves||step.oklab)&&!state?.curveBuffers[i])gpu+=10256;
        if(step.oklab&&!state?.colorBuffers[i])gpu+=7424;
        if(step.frameOp==='detail-log')continue;
        const grid=step.post||step.frameOp==='crop'?size:frame,n=bytes(grid,step.output);
        const key=step.output+':'+n,count=(counts.get(key)||0)+1;
        counts.set(key,count);
        if(count<=(spatial?3:2)&&count>(pools?.[step.output].filter(b=>b.size===n).length||0))gpu+=n;
      }
      for(const c of canvases){
        const old=this.surfaceSizes.get(c),n=surfaceCost(size.width,size.height,mode);
        if(old?.bytes!==n||old.width!==size.width||old.height!==size.height||this.surfaces.get(c)?.owner!==c.ownerDocument)gpu+=n;
      }
      // Account for a packed SDR output + readback or a full linear read.
      if(slot==='fit'&&!overlay)gpu+=bytes(size,policy.outputStorage);
      else gpu+=this.slots.get('fit')?.readbackAllowance||0;
      return {gpu,host};
    }
    source(slot,frame,storage,description,identity){
      let state=this.slots.get(slot);
      if(state?.frame===frame&&state.storagePolicy===storage&&W.matchesFrame(state.identity,frame))return state;
      if(state){this.slots.delete(slot);this.retire(state.resources);}
      if(!W.matchesFrame(identity,frame)){identity=W.frameSnapshot(frame);description=W.describe(frame);}
      const policy=W.plan(description,[],{storage}),count=frame.width*frame.height,resources=[];
      const allocate=(bytes,usage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC)=>{
        const b=this.buffer(bytes,usage);resources.push(b);return b;
      };
      const uniform=bytes=>allocate(bytes,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      let temporary;
      try{
        const source=allocate(count*(policy.inputStorage==='f16'?8:16)),params=uniform(16);
        state={frame,identity,description,source,inputStorage:policy.inputStorage,storagePolicy:storage,resources,allocate,
          scratch:{f16:[],f32:[]},overlayScratch:{f16:[],f32:[]},params:[],curveBuffers:[],curveKeys:[],
          colorBuffers:[],colorKeys:[],display:uniform(112),analysis:uniform(112)};
        const fitSource=slot==='curve-input'?this.slots.get('fit'):null;
        if(fitSource&&fitSource.frame===frame&&fitSource.inputStorage===policy.inputStorage&&W.matchesFrame(fitSource.identity,frame)&&this.buffers.has(fitSource.source)){
          const encoder=this.device.createCommandEncoder();
          encoder.copyBufferToBuffer(fitSource.source,0,source,0,source.size);
          this.device.queue.submit([encoder.finish()]);
          this.stats.submissions++;
        }else if(frame.colorContract.storage===policy.inputStorage)this.device.queue.writeBuffer(source,0,frame.data);
        else{
          temporary=this.buffer(frame.data.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
          this.device.queue.writeBuffer(temporary,0,frame.data);this.parameters(params,count,1);
          const encoder=this.device.createCommandEncoder();
          this.pass(encoder,temporary,source,params,{input:frame.colorContract.storage,output:policy.inputStorage},count);
          this.device.queue.submit([encoder.finish()]);
        }
        this.slots.set(slot,state);
        this.stats.uploads++;this.stats.uploadBytes+=frame.data.byteLength;return state;
      }catch(error){this.retire(resources);throw error;}
      finally{if(temporary)this.retire([temporary]);}
    }
    framePass(encoder,state,step,params,input,output,size,hybrid){
      const {width,height}=size;
      const u=this.frameParamU32,f=this.frameParamF32;
      u[0]=width;u[1]=height;u[2]=step.radius||0;u[3]=0;
      const amount=(step.amount||0)/5,hi=Math.fround(amount);
      f[4]=hi;f[5]=amount-hi;u[6]=0;u[7]=0;
      this.device.queue.writeBuffer(params,0,this.frameParamScratch,0,32);
      const upload=name=>this.hybridBuffer(state,hybrid,name);
      const resources=[input,output,params];
      if(step.frameOp==='spatial')resources.push(state.encoded);
      if(step.frameOp==='crop')resources.push(upload('indices'));
      if(step.frameOp==='mask'){
        state.overflow ||= state.allocate(16);
        encoder.clearBuffer(state.overflow);
        resources.push(hybrid.original?upload('original'):state.source,upload('alpha'),state.overflow);
      }
      const pipeline=this.compute.get(this.computeKey(step)),pass=encoder.beginComputePass();
      pass.setPipeline(pipeline);pass.setBindGroup(0,this.group(pipeline,resources));
      pass.dispatchWorkgroups(this.checkComputeLimits(width*height));pass.end();
    }
    hybridBuffer(state,hybrid,name){
      const array=hybrid[name];
      if(state[name]&&state[name].size!==aligned(array.byteLength)){
        state.resources.splice(state.resources.indexOf(state[name]),1);
        this.retire([state[name]]);
        state[name]=null;
      }
      state.hybridInputs ||= {};
      if(!state[name]||state.hybridInputs[name]?.deref()!==array){
        state[name] ||= state.allocate(array.byteLength);
        this.device.queue.writeBuffer(state[name],0,array);
        state.hybridInputs[name]=new WeakRef(array);
        this.stats.uploadBytes+=array.byteLength;
        this.stats.uploads++;
      }
      return state[name];
    }
    prefixCheckpoint(state,policy,count){
      // A spatial edit changes the cross, not the preceding grade. Preserve
      // that output while every subsequent radius reads its true neighbours.
      const spatial=policy.steps.findIndex(s=>s.frameOp==='detail-log');
      if(spatial<0&&policy.steps.some(s=>s.frameOp))return null;
      const boundary=spatial<0?policy.steps.length-1:spatial;
      if(boundary<1)return null;
      const key=[this.deviceGeneration,state.identity.sourceKey,state.identity.width,state.identity.height,state.identity.maskGeometrySnapshot,this.nativeHalf,policy.inputStorage,boundary,count];let active=false;
      for(let i=0;i<boundary;i++){
        const s=policy.steps[i];active ||= !forwardIdentity(s);
        // Prepared objects are immutable, as required by curve/color upload keys.
        if(s.rawProfile)key.push(s.rawProfile.contrast,s.rawProfile.roll,s.rawProfile.vibrance);
        if(s.pin)key.push(JSON.stringify(s.pin),s.grade);
        if(s.post)key.push(JSON.stringify(s.post));
        key.push(s.input,s.output,s.gain,!!s.halfArithmetic,!!s.residual,s.balance,s.tone,s.curves,s.oklab);
      }
      if(!active)return null;
      const bytes=count*(policy.steps[boundary-1].output==='f16'?8:16);
      const limit=Math.min(32*1024*1024,this.device.limits.maxBufferSize,this.device.limits.maxStorageBufferBindingSize);
      if(bytes>limit)return null;
      // Borrow one normal scratch buffer. Exclude it from every suffix
      // target, including a second radius or a following mask/post pass.
      const entry=state.prefix,hit=entry?.key?.length===key.length&&key.every((v,i)=>Object.is(v,entry.key[i]));
      return {key,bytes,boundary,hit,buffer:hit?entry.buffer:null};
    }
    async surface(canvas,requested,{forceSurfaceFallback=false,capture=false}={}){
      const owner=canvas.ownerDocument,key=JSON.stringify([requested.colorSpace,requested.mode,forceSurfaceFallback,capture]);let entry=this.surfaces.get(canvas);
      if(entry&&entry.owner!==owner){this.releaseSurface(canvas);entry=null;}
      this.sizeSurface(canvas,canvas.width,canvas.height,forceSurfaceFallback?'sdr':requested.mode);
      const matches=(actual,format,effective)=>actual?.format===format&&actual.colorSpace===effective.colorSpace&&actual.toneMapping?.mode===(effective.mode==='extended'?'extended':'standard')&&(!capture||!!(actual.usage&GPUTextureUsage.COPY_SRC));
      if(entry?.key===key){const actual=entry.context.getConfiguration?.();if(matches(actual,entry.format,entry.effective))return {...entry,actual,effective:{...requested,colorSpace:entry.effective.colorSpace,mode:entry.effective.mode}};}
      const context=entry?.context||canvas.getContext('webgpu');if(!context)throw Error(t('scene.gpu.sceneCanvasBelongsToAnotherRenderer.error', null, 'Scene canvas belongs to another renderer'));
      const attempts=forceSurfaceFallback?[{colorSpace:'srgb',mode:'sdr'}]:[requested,{...requested,colorSpace:'srgb'},{...requested,colorSpace:'srgb',mode:'sdr'}];
      for(const effective of attempts){const format=effective.mode==='extended'?'rgba16float':navigator.gpu.getPreferredCanvasFormat();let error;
        this.device.pushErrorScope('validation');try{context.configure({device:this.device,format,colorSpace:effective.colorSpace,alphaMode:'premultiplied',toneMapping:{mode:effective.mode==='extended'?'extended':'standard'},...(capture?{usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC}:{})});}catch(e){error=e;}
        const validation=await this.waitForGpu(this.device.popErrorScope(),'surface');error ||= validation;if(error)continue;
        const actual=context.getConfiguration?.();if(!matches(actual,format,effective))continue;
        entry={key,owner,context,format,capture,effective:{...requested,...effective,brightness:requested.brightness},actual};this.surfaces.set(canvas,entry);return entry;
      }this.releaseSurface(canvas);context.unconfigure();throw Error(t('scene.gpu.noVerifiedSceneDisplaySurface.error', null, 'No verified scene display surface'));
    }
    async prepareDisplay(canvases,preferences,{current=()=>true,forceSurfaceFallback=false,capture=false}={}){
      if(!await this.readyDevice())throw Error(this.deviceReason||t('scene.gpu.sceneDisplayGpuUnavailable.error', null, 'Scene display GPU unavailable'));if(!current()||this.disposed)return null;
      const requested=P.preferences(preferences),surfaces=[];
      for(const canvas of canvases){const entry=await this.surface(canvas,requested,{forceSurfaceFallback,capture});surfaces.push({...entry,canvas});if(!current()||this.disposed)return null;}
      const effective=surfaces[0]?.effective;if(!effective||surfaces.some(s=>s.effective.colorSpace!==effective.colorSpace||s.effective.mode!==effective.mode||s.format!==surfaces[0].format))throw Error(t('scene.gpu.cpuDisplaySurfacesDisagree.error', null, 'CPU display surfaces disagree'));
      return {surfaces,requested,effective,capture};
    }
    async copyPipeline(format){
      this.copyPipelines ||= new Map();
      if(!this.copyPipelines.has(format)){
        this.copyModule ||= (async()=>{this.stats.shaderCompiles++;const module=this.device.createShaderModule({code:displayCopyShader()}),info=await module.getCompilationInfo();if(info.messages.some(m=>m.type==='error'))throw Error(info.messages.map(m=>m.message).join('; '));return module;})();
        this.copyPipelines.set(format,this.copyModule.then(module=>this.device.createRenderPipelineAsync({layout:'auto',vertex:{module,entryPoint:'vs'},fragment:{module,entryPoint:'fs',constants:presentationConstants(format),targets:[{format}]}})));
      }return this.copyPipelines.get(format);
    }
    async presentCopy(copy,prepared,{current=()=>true}={}){
      const p=P.assertCopy(copy),surfaces=prepared.surfaces;
      if(p.alphaMode!=='straight')throw Error(t('scene.gpu.displayCopyRequiresStraightAlpha.error', null, 'Display copy requires straight alpha'));
      if(!Number.isSafeInteger(copy.width)||!Number.isSafeInteger(copy.height)||copy.width<1||copy.height<1||copy.data.length!==copy.width*copy.height*4)throw Error(t('scene.gpu.invalidDisplayCopyDimensions.error', null, 'Invalid display copy dimensions'));
      if(surfaces.some(s=>s.effective.colorSpace!==p.colorSpace||s.canvas.ownerDocument!==s.owner))throw Error(t('scene.gpu.displayCopyTargetChanged.error', null, 'Display copy target changed'));
      for(let i=0;i<copy.data.length;i+=4){const a=copy.data[i+3];if(!Number.isFinite(a)||a<0||a>1)throw Error(t('scene.gpu.invalidDisplayAlpha.error', null, 'Invalid display alpha'));for(let k=0;k<3;k++)if(!Number.isFinite(copy.data[i+k])||Math.abs(Math.fround(copy.data[i+k]*a))>65504)throw Error(t('scene.gpu.displayCopyExceedsFloat16SurfaceRange.error', null, 'Display copy exceeds float16 surface range'));}
      if(prepared.capture&&(surfaces.length>2||Math.ceil(copy.width*8/256)*256*copy.height*surfaces.length>1048576||surfaces.some(s=>s.format!=='rgba16float')))throw Error(t('scene.gpu.captureBudget.error', null, 'Display capture requires at most 1MiB of float16 targets'));
      const pipelines=await this.waitForGpu(Promise.all(surfaces.map(s=>this.copyPipeline(s.format))),'display pipeline');if(!current()||this.disposed||this.deviceFailed)return null;
      const resources=[],allocate=(size,usage)=>{const b=this.buffer(size,usage);resources.push(b);return b;},captures=[];let validation;
      const captureBytes=prepared.capture?Math.ceil(copy.width*8/256)*256*copy.height*surfaces.length:0;
      const releaseHost=this.reserveHost(copy.data.byteLength*2+captureBytes);
      const copySize=this.copySizeU32;
      copySize[0]=copy.width;copySize[1]=copy.height;copySize[2]=0;copySize[3]=0;
      this.device.pushErrorScope('validation');
      try{
        const source=allocate(copy.data.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST),size=allocate(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
        this.device.queue.writeBuffer(source,0,copy.data);this.device.queue.writeBuffer(size,0,copySize);const encoder=this.device.createCommandEncoder();
        for(let i=0;i<surfaces.length;i++){
          const s=surfaces[i],canvas=s.canvas;
          this.sizeSurface(canvas,copy.width,copy.height,s.effective.mode);
          if(canvas.width!==copy.width)canvas.width=copy.width;if(canvas.height!==copy.height)canvas.height=copy.height;
          const actual=s.context.getConfiguration?.();if(actual?.format!==s.format||actual.colorSpace!==p.colorSpace||actual.toneMapping?.mode!==(s.effective.mode==='extended'?'extended':'standard'))throw Error(t('scene.gpu.displaySurfaceConfigurationChanged.error', null, 'Display surface configuration changed'));
          const texture=s.context.getCurrentTexture(),pass=encoder.beginRenderPass({colorAttachments:[{view:texture.createView(),clearValue:[0,0,0,0],loadOp:'clear',storeOp:'store'}]});pass.setPipeline(pipelines[i]);pass.setBindGroup(0,this.group(pipelines[i],[source,size]));pass.draw(3);pass.end();
          if(prepared.capture){const bytesPerRow=Math.ceil(copy.width*8/256)*256,staging=allocate(bytesPerRow*copy.height,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);encoder.copyTextureToBuffer({texture},{buffer:staging,bytesPerRow},{width:copy.width,height:copy.height});captures.push({staging,bytesPerRow,width:copy.width,height:copy.height,configuration:{format:actual.format,colorSpace:actual.colorSpace,toneMapping:actual.toneMapping,alphaMode:actual.alphaMode}});}
          setDataset(canvas,{processingModel:S.model,presentationModel:'display-copy-v1',processingBackend:'scene-cpu',presentationBackend:'webgpu',rgbScale:'1',colorSpace:actual.colorSpace,requestedColorSpace:p.requestedColorSpace||prepared.requested.colorSpace,selectedDisplaySpace:p.selectedDisplaySpace||p.colorSpace,referenceColorSpace:p.referenceColorSpace||p.colorSpace,displayColorBridge:p.displayColorBridge||'',displayColorFallback:actual.colorSpace!==(p.requestedColorSpace||prepared.requested.colorSpace)?t('scene.gpu.fallback.message', { space: actual.colorSpace }, '요청 표면을 사용할 수 없어 {space}로 변환했습니다.'):'',outputPrecision:actual.format,toneMapping:actual.toneMapping.mode,requestedToneMapping:prepared.requested.mode,osHdrActive:'unknown',previewRange:p.previewRange||'extended',displayMapping:p.displayMapping||'system',displayMappingReason:p.displayMappingReason||'',monitorICC:'browser/OS-managed'});
        }
        this.device.queue.submit([encoder.finish()]);this.stats.submissions++;this.stats.displayCopySubmissions=(this.stats.displayCopySubmissions||0)+1;this.stats.displayCopyUploadBytes=(this.stats.displayCopyUploadBytes||0)+copy.data.byteLength;validation=this.waitForGpu(this.device.popErrorScope(),'validation');
      }catch(error){try{await this.waitForGpu(this.device.popErrorScope(),'validation');}finally{this.retire(resources);this.retireAfterFence(0,releaseHost);}throw error;}
      const submitted=this.waitForGpu(this.device.queue.onSubmittedWorkDone(),'presentation'),capture=Promise.all(captures.map(async c=>{try{await this.waitForGpu(c.staging.mapAsync(GPUMapMode.READ),'capture');const data=c.staging.getMappedRange().slice(0);this.stats.readbackBytes+=data.byteLength;return {...c,staging:undefined,data};}finally{try{c.staging.unmap();}catch{}}}));
      const done=Promise.all([submitted,validation,capture]).then(([,error])=>{if(error)throw Error(error.message);}).finally(()=>{this.retire(resources);this.retireAfterFence(0,releaseHost);});
      // Observe the terminal then/finally chain immediately, but return the original rejection.
      // Current callers must still await done and fall back on failure.
      done.catch(()=>{});
      return {done,capture,canvases:surfaces.map(s=>s.canvas),effective:prepared.effective};
    }
    displayParameters(buffer,frame,preferences){
      const f=this.displayParamF32,u=this.displayParamU32;
      u.fill(0);
      const m=P.matrix(preferences);
      for(let i=0;i<m.length;i++)f.set(m[i],i*4);
      f[12]=preferences.brightness/100;f[13]=preferences.mode==='sdr'?1:0;
      f.set(root.DisplayMapping.uniform(preferences.mappingParameters||root.DisplayMapping.parameters(preferences),preferences.colorSpace),16);
      u[24]=frame.width;u[25]=frame.height;
      this.device.queue.writeBuffer(buffer,0,this.displayParamScratch,0,112);
    }
    async render(frame,settings,options={}){
      const {slot='fit',canvases=[],hybrid}=options;
      const use={slot,canvases,identity:W.frameSnapshot(frame),arrays:[frame.data,hybrid?.original,hybrid?.alpha,hybrid?.residual,hybrid?.indices]};
      this.uses.add(use);
      const finish=()=>{this.uses.delete(use);use.releaseHost?.();};
      let job;
      try{
        job=await this.renderPass(frame,settings,options,use);
        if(job)job.done.then(finish,finish);
        return job;
      }finally{
        if(!job){
          if(use.encoding){
            if(this.slots.get(slot)===use.state)this.releaseSlot(slot);
            this.retireAfterFence(0,finish);
          }else finish();
        }
      }
    }
    async renderPass(frame,settings,{slot='fit',canvases=[],preferences={},storage='f16',current=()=>true,forceSurfaceFallback=false,overlayBand=-1,hybrid=null,trace=()=>{}},use){
      trace('gpu-enter');if(!Number.isInteger(overlayBand)||overlayBand < -1||overlayBand>7)throw Error(t('scene.gpu.invalidOverlayBand.error', null, 'Invalid overlay band'));
      S.assertFrame(frame);W.assertChain(settings);
      // A single control pin samples the same pre-card buffer in WGSL.
      // Composed mask trees and cropped coordinates use the shared evaluator.
      const pins=settings.map(s=>s.masks?.length===1&&s.masks[0].kind==='u-point'&&
        !s.masks[0].children?.length&&!s.rawProfile&&!frame.maskGeometry?.crops?.length?s.masks[0]:null);
      if(pins.some(Boolean))settings=settings.map((s,i)=>pins[i]?{...s,masks:[],maskScope:false}:s);
      if(settings.some(S.hasPost)||pins.some(Boolean)){
        if(overlayBand>=0)throw Object.assign(Error(t('scene.gpu.selectionRequiresCpu.error', null, 'Selection requires CPU')),{code:'SCENE_CPU_REQUIRED'});
        storage='f32';
      }
      if(settings.some(S.requiresCpu)||overlayBand>=0&&settings.at(-1)?.rawProfile)throw Object.assign(Error(t('scene.gpu.cpu.reason', null, '공간·마스크·기하 카드는 공통 float CPU evaluator로 처리합니다.')),{code:'SCENE_CPU_REQUIRED'});if(!await this.ready(false))throw Error(this.reason);
      const {identity}=use,cached=this.slots.get(slot);
      if(!W.matchesFrame(identity,frame))return null;
      const description=cached?.frame===frame&&W.matchesFrame(cached.identity,frame)?cached.description:
        W.matchesFrame(hybrid?.identity,frame)?hybrid.description:W.describe(frame);
      const policy=W.plan(description,settings,{storage}),requested=P.preferences(preferences);
      if(hybrid?.alpha&&Math.max(description.maximum,hybrid.originalMaximum??0)>maskLimit||
        pins.some(Boolean)&&Math.max(description.maximum,...policy.steps.map(s=>description.maximum*s.gain))>maskLimit)
        throw requiresCpu(t('scene.gpu.signedMaskInput.error', null, 'Signed mask input requires reference evaluation'));
      if(pins.some(Boolean)){
        let index=0;
        for(const step of policy.steps){
          if(step.post)continue;
          const pin=pins[index++];
          if(!pin)continue;
          step.pin=pin;step.grade=!!step.oklab;
          step.oklab ||= S.oklab.prepare({},{selection:true});
        }
      }
      const size=hybrid?.size||frame;
      if(hybrid){
        const grade=policy.steps[0];
        if(hybrid.residual&&grade.oklab&&!grade.tone&&!grade.curves)grade.residual=true;
        const passes=hybrid.spatial.flatMap(stage=>[{frameOp:'detail-log'},{frameOp:'spatial',...stage}]);
        if(hybrid.alpha)passes.push({frameOp:'mask'});
        if(hybrid.indices)passes.push({frameOp:'crop'});
        if(passes.length){
          // A split within a card has exactly one live grade, followed by
          // geometry and then any effects at the final output dimensions.
          policy.steps.splice(1,0,...passes.map(p=>({...p,input:'f32',output:'f32',gain:1})));
          policy.policy='scene-hybrid-f32-v1';
          // Bound a signed cross whose center weight is 1+4a/5 and
          // whose four other weights are -a/5. Post bounds follow crop.
          const post=policy.steps.at(-1).post;
          let maximum=post?policy.inputMaxima.at(-1):policy.maximum;
          policy.inputMaxima.length=1;
          for(const step of passes){
            policy.inputMaxima.push(maximum);
            if(step.frameOp==='spatial'){
              const k=step.amount/5;
              const q=Math.log2(1+maximum/.18)*(Math.abs(1+4*k)+4*Math.abs(k));
              if(q>=127)throw Object.assign(Error(t('scene.gpu.spatialRange.error', null, 'Spatial range requires reference evaluation')),{code:'SCENE_CPU_REQUIRED'});
              maximum=.18*Math.expm1(q*Math.LN2);
            }
            if(step.frameOp==='mask')maximum=Math.max(maximum,hybrid.originalMaximum??description.maximum);
          }
          if(post)policy.inputMaxima.push(maximum);
          policy.maximum=post?32*maximum+1:maximum;
        }
      }
      const needsOklab=overlayBand>=0||policy.steps.some(step=>step.oklab||step.frameOp==='mask');
      if(needsOklab&&!this.probing&&!this.fits(16*1024)){
        this.evictIdle(slot);await this.drain();this.admit(16*1024);
      }
      if(needsOklab)await this.ensureOklab();
      if(needsOklab&&!this.oklabProbe?.supported)throw Object.assign(Error(t('scene.gpu.precision.reason', { reason: this.oklabProbe?.reason||t('scene.gpu.oklab.reason', null, 'Oklab GPU precision unavailable') }, '{reason} · CPU 처리')),{code:'SCENE_OKLAB_GPU_UNSUPPORTED'});
      if(overlayBand>=0){const last=policy.steps.at(-1),setting=settings.at(-1);if(!last)throw Error(t('scene.gpu.selectionNeedsACard.error', null, 'Selection needs a card'));Object.assign(last,{oklab:S.oklab.prepare(setting,{selection:true}),gain:Math.fround(2**(setting.exposure??0)),balance:S.balance.prepare(setting),tone:S.tone.prepare(setting),curves:S.curves.prepare(setting),halfArithmetic:false,output:'f16'});let boundInput=policy.inputMaxima.at(-1);if(last.balance)boundInput=S.balance.bound(last.balance,boundInput).maximum;boundInput=Math.fround(boundInput*last.gain);if(last.tone)boundInput=S.tone.bound(last.tone,boundInput).maximum;if(last.curves)boundInput=S.curves.bound(last.curves,boundInput).maximum;S.oklab.bound(last.oklab,boundInput);policy.outputStorage='f16';policy.maximum=1;}
      trace('plan-ready');const bound=policy.maximum*requested.brightness/100*Math.max(...P.matrix(requested).map(row=>row.reduce((n,v)=>n+Math.abs(v),0)));
      if(bound>3.4028234663852886e38)throw Object.assign(Error(t('scene.gpu.displayRange.error', null, '표시 변환이 유효한 f32 범위를 넘습니다.')),{code:'SCENE_RANGE'});
      const rangeFallback=requested.mode==='extended'&&S.encode(bound)>65504;
      const mode=forceSurfaceFallback||rangeFallback?'sdr':requested.mode;
      this.validatePlanLimits(frame,size,policy,hybrid);
      const estimate=()=>this.planBytes(slot,frame,storage,policy,hybrid,size,canvases,mode,overlayBand>=0);
      let need=estimate();
      if(!this.fits(need.gpu,need.host)){
        this.evictIdle(slot);
        // Drop the idle pool for this lane too if a different source/size
        // or unused scratch blocks the new plan. Wait for retirement first.
        if(!this.fits(need.gpu,need.host)&&this.slots.has(slot)&&![...this.uses].some(u=>u!==use&&u.slot===slot)){
          this.releaseSlot(slot);this.memoryStats.evictions++;
        }
        await this.drain();
        if(!current()||this.disposed||this.deviceFailed)return null;
        need=estimate();
      }
      this.admit(need.gpu,need.host);
      use.releaseHost=this.reserveHost(need.host);
      // Both contexts can be validated together. surface() pops its own
      // validation scope synchronously before awaiting the device response.
      const surfaces=await Promise.all(canvases.map(canvas=>{
        if(canvas.width!==size.width)canvas.width=size.width;
        if(canvas.height!==size.height)canvas.height=size.height;
        const fallbackAttr=rangeFallback?'display-half-range-sdr':'';
        if(canvas.dataset.sceneSurfaceFallback!==fallbackAttr)canvas.dataset.sceneSurfaceFallback=fallbackAttr;
        return this.surface(canvas,requested,{forceSurfaceFallback:forceSurfaceFallback||rangeFallback});
      }));
      if(!current())return null;
      const needed=policy.steps.filter(step=>!forwardIdentity(step)).map(step=>this.prepareCompute(step));
      if(frame.colorContract.storage!==policy.inputStorage)needed.push(this.prepareCompute({input:frame.colorContract.storage,output:policy.inputStorage}));
      const draw=await Promise.all([...surfaces.map(s=>this.drawPipeline(policy.outputStorage,s.format)),...needed]);
      if(!current()||this.disposed)return null;
      if(this.failed)throw Error(this.reason);
      if(!W.matchesFrame(identity,frame))return null;
      trace('encode-start');use.encoding=true;
      const started=performance.now(),state=use.state=this.source(slot,frame,storage,description,identity),count=frame.width*frame.height;
      let encoder=this.device.createCommandEncoder(),output=state.source,dispatchesInBatch=0;
      const maxDispatchesPerSubmit=8;
      const flushBatch=()=>{
        if(!dispatchesInBatch)return;
        if(dispatchesInBatch>this.stats.maxDispatchesPerSubmit)this.stats.maxDispatchesPerSubmit=dispatchesInBatch;
        this.device.queue.submit([encoder.finish()]);this.stats.submissions++;
        encoder=this.device.createCommandEncoder();dispatchesInBatch=0;
      };
      if(hybrid?.residual)this.hybridBuffer(state,hybrid,'residual');
      const allowPrefix=(slot==='fit'||slot==='detail')&&overlayBand<0;
      const prefix=allowPrefix?this.prefixCheckpoint(state,policy,count):null;
      if(prefix?.hit)output=prefix.buffer;
      else if(allowPrefix)state.prefix=null;
      for(let i=prefix?.hit?prefix.boundary:0;i<policy.steps.length;i++){
        if(prefix&&!prefix.hit&&i===prefix.boundary)prefix.buffer=output;
        const step=policy.steps[i];
        // The source conversion already stored the input checkpoint. Forward only
        // an exposure-only f16 identity. Keep f32 arithmetic checkpoints, whose
        // subnormal behavior may differ from simply forwarding raw source bits.
        if(forwardIdentity(step)){this.stats.neutralPassesSkipped++;continue;}
        if(dispatchesInBatch>=maxDispatchesPerSubmit)flushBatch();
        const grid=step.post||step.frameOp==='crop'?size:frame;
        const pixels=grid.width*grid.height;
        state.params[i] ||= state.allocate(288,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
        if(step.frameOp==='detail-log'){
          state.encoded ||= state.allocate(pixels*16);
          this.framePass(encoder,state,step,state.params[i],output,state.encoded,grid,hybrid);
          this.stats.cardDispatches++;dispatchesInBatch++;continue;
        }
        const pool=(overlayBand>=0?state.overlayScratch:state.scratch)[step.output];let target=pool.find(b=>b!==output&&b!==prefix?.buffer&&b.size===Math.max(16,pixels*(step.output==='f16'?8:16)));
        if(!target){target=state.allocate(pixels*(step.output==='f16'?8:16));pool.push(target);}
        if(step.frameOp){
          this.framePass(encoder,state,step,state.params[i],output,target,grid,hybrid);
          this.stats.cardDispatches++;dispatchesInBatch++;output=target;continue;
        }
        this.parameters(state.params[i],pixels,step.gain,step.tone,step.balance||(step.curves||step.oklab?{matrix:[[1,0,0],[0,1,0],[0,0,1]]}:null),step.oklab,i===policy.steps.length-1?overlayBand:-1);
        if(step.pin){
          const m=step.pin,{width,height}=frame;
          const x=Math.min(width-1,Math.floor(m.x*width)),y=Math.min(height-1,Math.floor(m.y*height));
          const pf=this.pinF32,pu=this.pinU32;
          pf[0]=m.x;pf[1]=m.y;pf[2]=m.radius;pf[3]=m.feather??.65;
          pf[4]=Math.max(1e-6,m.lumaTolerance??.15);pf[5]=Math.max(1e-6,m.chromaTolerance??.08);
          pf[6]=m.invert||m.inverted?1:0;pf[7]=m.opacity??1;
          pu[0]=width;pu[1]=height;pu[2]=y*width+x;pu[3]=Number(step.grade);
          this.device.queue.writeBuffer(state.params[i],240,pf);
          this.device.queue.writeBuffer(state.params[i],272,pu);
        }
        if(step.post){
          const ctx=S.fx.prepare(step.post,grid.width,grid.height,frame.colorContract.sourceId);
          this.device.queue.writeBuffer(state.params[i],0,ctx.p);
        }
        if(step.rawProfile){
          const {contrast,roll,vibrance}=step.rawProfile,rf=this.rawProfileF32;
          rf[0]=contrast;rf[1]=roll;rf[2]=vibrance;
          this.device.queue.writeBuffer(state.params[i],8,rf);
        }
        if(step.curves||step.oklab){state.curveBuffers[i] ||= state.allocate(10256,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);if(state.curveKeys[i]!== (step.curves||this.identityCurves)){this.device.queue.writeBuffer(state.curveBuffers[i],0,step.curves?.packed||this.identityCurves);state.curveKeys[i]=step.curves||this.identityCurves;this.stats.curveUploads++;this.stats.curveUploadBytes+=10256;}}
        if(step.oklab){state.colorBuffers[i] ||= state.allocate(7424,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);if(state.colorKeys[i]!==step.oklab){this.device.queue.writeBuffer(state.colorBuffers[i],0,step.oklab.packed);state.colorKeys[i]=step.oklab;this.stats.colorUploads++;this.stats.colorUploadBytes+=step.oklab.packed.byteLength;}}
        this.pass(encoder,output,target,state.params[i],step,pixels,state.curveBuffers[i],state.colorBuffers[i],state.residual);this.stats.cardDispatches++;dispatchesInBatch++;output=target;
      }
      // Matrix bounds can be extremely loose for hue curves. When they do
      // not certify the grade, check the actual operands BEFORE presentation.
      // This single word includes every pixel after the last spatial pass.
      const maskIndex=policy.steps.findIndex(s=>s.frameOp==='mask');
      if(maskIndex>=0&&policy.inputMaxima[maskIndex]>maskLimit){
        state.revision=++this.sequence;
        if(dispatchesInBatch>this.stats.maxDispatchesPerSubmit)this.stats.maxDispatchesPerSubmit=dispatchesInBatch;
        this.device.queue.submit([encoder.finish()]);this.stats.submissions++;dispatchesInBatch=0;
        const overflow=new Uint32Array(await this.read(state.overflow,4))[0];
        if(!current()||this.slots.get(slot)!==state||!W.matchesFrame(identity,frame))return null;
        if(overflow)throw requiresCpu(t('scene.gpu.signedMaskBlend.error', null, 'Signed mask blend requires reference evaluation'));
        encoder=this.device.createCommandEncoder();
      }
      // Matching surfaces use the same effective color contract; never relabel a P3 copy as sRGB.
      const effective={...(surfaces[0]?.effective||requested),brightness:requested.brightness,mapping:requested.mapping,previewRange:requested.previewRange,analysisReferenceWhite:requested.analysisReferenceWhite,mappingParameters:requested.mappingParameters};
      if(surfaces.some(s=>s.effective.colorSpace!==effective.colorSpace||s.effective.mode!==effective.mode))throw Error(t('scene.gpu.sceneSurfacesDisagree.error', null, 'Scene surfaces disagree'));
      this.displayParameters(state.display,size,effective);
      const displayFallbackMsg=effective.colorSpace!==requested.colorSpace?t('scene.gpu.converted.message', { space: effective.colorSpace }, 'Requested surface unavailable; converted to {space}'):'';
      const toneMappingAttr=effective.mode==='extended'?'extended':'standard';
      const arithAttr=this.nativeHalf?'f16/f32':'f32-half-emulation';
      for(let i=0;i<surfaces.length;i++){const surface=surfaces[i],pipeline=draw[i],pass=encoder.beginRenderPass({colorAttachments:[{view:surface.context.getCurrentTexture().createView(),clearValue:[0,0,0,0],loadOp:'clear',storeOp:'store'}]});pass.setPipeline(pipeline);pass.setBindGroup(0,this.group(pipeline,[output,state.display]));pass.draw(3);pass.end();
        setDataset(canvases[i],{processingModel:S.model,presentationModel:'display-copy-v1',rgbScale:'1',colorSpace:effective.colorSpace,requestedColorSpace:requested.colorSpace,selectedDisplaySpace:requested.displaySpace,referenceColorSpace:requested.referenceSpace,monitorICC:'browser/OS-managed',displayColorFallback:displayFallbackMsg,toneMapping:toneMappingAttr,outputPrecision:surface.format,requestedToneMapping:requested.mode,osHdrActive:'unknown',previewRange:effective.previewRange,displayMapping:effective.mappingParameters.method,displayMappingReason:effective.mappingParameters.reason,sceneStorage:policy.outputStorage,sceneArithmetic:arithAttr});
      }
      trace('encode-end');const queuedAt=performance.now();trace('submit');
      if(dispatchesInBatch>this.stats.maxDispatchesPerSubmit)this.stats.maxDispatchesPerSubmit=dispatchesInBatch;
      this.device.queue.submit([encoder.finish()]);this.stats.submissions++;const revision=++this.sequence;if(overlayBand>=0)state.overlayRevision=revision;else state.revision=revision;
      if(allowPrefix){if(prefix){if(prefix.hit){this.stats.prefixHits++;this.stats.prefixReusedCards+=prefix.boundary;}else{state.prefix={buffer:prefix.buffer,key:prefix.key};this.stats.prefixFills++;}}else state.prefix=null;}
      if(slot==='fit'&&overlayBand<0)state.readbackAllowance=aligned(size.width*size.height*(policy.outputStorage==='f16'?8:16));
      const job={state,revision,overlayBand,output,storage:policy.outputStorage,policy,effective,frame:hybrid?.size?{...frame,...size,data:undefined}:frame,slot,canvases};
      job.done=this.waitForGpu(this.device.queue.onSubmittedWorkDone(),'render').then(()=>{job.gpuCompleteMs=performance.now()-started;job.queueCompleteMs=performance.now()-queuedAt;trace('queue-callback',{revision:job.revision});if(this.failed)throw Error(this.reason);});return job;
    }
    acquireReadStaging(bytes){
      const size=aligned(bytes);
      const maxPooledBytes=64*MiB;
      for(const entry of this.readStagingPool){
        if(!entry.busy&&entry.buffer.size===size&&this.buffers.has(entry.buffer)&&entry.buffer.mapState==='unmapped'){
          entry.busy=true;this.stats.stagingPoolHits++;return entry;
        }
      }
      const buffer=this.buffer(size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      let pooled=size<=32*MiB;
      if(pooled){
        const pooledBytes=()=>this.readStagingPool.reduce((n,e)=>n+e.buffer.size,0);
        while(this.readStagingPool.length>=2||pooledBytes()+size>maxPooledBytes){
          const idx=this.readStagingPool.findIndex(e=>!e.busy);
          if(idx<0){pooled=false;break;}
          const [old]=this.readStagingPool.splice(idx,1);
          this.retire([old.buffer]);
        }
      }
      const entry={buffer,busy:true,pooled};
      if(entry.pooled)this.readStagingPool.push(entry);
      return entry;
    }
    async read(buffer,bytes=buffer.size){
      const release=this.reserveHost(bytes);
      let entry;
      try{
        entry=this.acquireReadStaging(bytes);
        const staging=entry.buffer;
        const encoder=this.device.createCommandEncoder();
        encoder.copyBufferToBuffer(buffer,0,staging,0,bytes);this.device.queue.submit([encoder.finish()]);
        await this.waitForGpu(staging.mapAsync(GPUMapMode.READ),'readback');
        this.stats.readbackBytes+=bytes;
        return staging.getMappedRange().slice(0,bytes);
      }finally{
        if(entry){
          try{entry.buffer.unmap();}catch{}
          entry.busy=false;
          if(!entry.pooled||this.deviceFailed||this.disposed){
            const idx=this.readStagingPool.indexOf(entry);
            if(idx>=0)this.readStagingPool.splice(idx,1);
            this.retire([entry.buffer]);
          }
        }
        release();
      }
    }
    analysisPipeline(storage){
      return this.pipeline('analysis:'+storage,async()=>{
        const module=await this.shader(displayShader(storage,true));
        return this.device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
      });
    }
    async warmRawFit(){
      if(!await this.ready(false))return;
      await Promise.allSettled([this.drawPipeline('f32',navigator.gpu.getPreferredCanvasFormat()),this.analysisPipeline('f32')]);
    }
    async analyze(job,deferMapping=false,requests=null){
      if(job.done){
        try{await job.done;}
        catch(error){if(this.failed||this.deviceFailed)throw error;return null;}
      }
      const valid=()=>job.overlayBand<0&&this.slots.get(job.slot)===job.state&&
        job.state.revision===job.revision&&W.matchesFrame(job.state.identity,job.state.frame);
      if(!valid())return null;
      const pixels=job.frame.width*job.frame.height,linear=job.effective.previewRange==='extended';
      const bytes=linear?pixels*(job.storage==='f16'?8:16):pixels*4;
      const analysisWg=linear?0:this.checkComputeLimits(pixels,bytes);
      const hasStaging=this.readStagingPool.some(e=>!e.busy&&e.buffer.size===aligned(bytes)&&this.buffers.has(e.buffer));
      const hasOutput=!linear&&job.state.analysisOutput&&job.state.analysisOutput.size===aligned(bytes)&&!job.state.analysisBusy;
      const gpuNeeded=(hasStaging?0:aligned(bytes))+(linear||hasOutput?0:aligned(bytes));
      const hostNeeded=bytes;
      if(!this.fits(gpuNeeded,hostNeeded)){
        this.evictIdle(job.slot);await this.drain();
        if(!valid())return null;
      }
      if(linear){
        const raw=await this.read(job.output,bytes);
        if(!valid())return null;
        const frame={...job.frame,data:job.storage==='f16'?new Uint16Array(raw):new Float32Array(raw),colorContract:{...job.frame.colorContract,storage:job.storage}};
        return deferMapping?frame:P.analysis(frame,job.effective);
      }
      const pipeline=await this.analysisPipeline(job.storage);
      if(!valid())return null;
      const state=job.state;
      let output,transient=false;
      try{
        if(!state.analysisBusy){
          state.analysisBusy=true;
          if(state.analysisOutput&&state.analysisOutput.size!==aligned(bytes)){
            const idx=state.resources.indexOf(state.analysisOutput);
            if(idx>=0)state.resources.splice(idx,1);
            this.retire([state.analysisOutput]);
            state.analysisOutput=null;
          }
          state.analysisOutput ||= state.allocate(bytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
          output=state.analysisOutput;
        }else{
          transient=true;
          output=this.buffer(bytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
        }
        const encoder=this.device.createCommandEncoder();
        this.displayParameters(state.analysis,job.frame,{...job.effective,displaySpace:'srgb',displayProfile:null,colorSpace:'srgb',mode:'sdr',mappingParameters:root.DisplayMapping.parameters({brightness:100,previewRange:job.effective.previewRange,renderTransform:job.effective.mappingParameters.renderTransform})});
        const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,this.group(pipeline,[job.output,state.analysis,output]));pass.dispatchWorkgroups(analysisWg);pass.end();this.device.queue.submit([encoder.finish()]);
        return {width:job.frame.width,height:job.frame.height,data:new Uint8ClampedArray(await this.read(output,bytes)),analysisOf:{processingModel:S.model,sourceKey:job.frame.sourceKey,colorSpace:'srgb',mode:'sdr',brightness:100}};
      }finally{
        if(transient&&output)this.retire([output]);
        else if(!transient)state.analysisBusy=false;
      }
    }
    metrics(){const states=[...this.slots.values()];return {...this.stats,...this.memory(),...this.memoryStats,prefixBytes:states.reduce((n,s)=>n+(s.prefix?.buffer.size||0),0),surfaceCount:this.surfaces.size,deviceGeneration:this.deviceGeneration,oklabSupported:!!this.oklabProbe?.supported,oklabProbe:this.oklabProbe,nativeHalf:!!this.nativeHalf,gpuRetainedBytes:states.reduce((n,s)=>n+s.source.size,0),gpuScratchBytes:[...this.buffers].reduce((n,b)=>n+b.size,0)-states.reduce((n,s)=>n+s.source.size,0),retiringBytes:this.retiredBytes,cpuSourceBytes:states.reduce((n,s)=>n+s.identity.byteLength,0),sourceSlots:states.length};}
    release(){
      for(const state of this.slots.values())this.retire(state.resources);
      this.slots.clear();
      if(this.analysisOkDataBuf){
        this.retire([this.analysisOkDataBuf]);
        this.analysisOkDataBuf=null;
      }
      if(this.readStagingPool.length){
        const list=this.readStagingPool.map(e=>e.buffer);
        this.readStagingPool=[];
        this.retire(list);
      }
    }
    releaseSurface(canvas){
      const surface=this.surfaces.get(canvas),size=this.surfaceSizes.get(canvas);
      if(surface){surface.context.unconfigure();this.surfaces.delete(canvas);}
      if(size){this.surfaceSizes.delete(canvas);this.retireAfterFence(size.bytes,()=>{});}
    }
    dispose(){
      this.disposed=true;this.failDevice(t('scene.gpu.deviceReleased.error', null, 'Scene GPU disposed'));this.release();
      for(const canvas of this.surfaceSizes.keys())this.releaseSurface(canvas);
      for(const b of this.buffers)b.destroy();
      this.buffers.clear();this.hostLeases.clear();this.uses.clear();
      this.bindGroups.clear();this.bufferBindGroups.clear();this.readStagingPool=[];this.analysisOkDataBuf=null;
    }
  }
  root.SceneGpu=SceneGpu;
  if(root.SceneGpuAnalysis?.install)root.SceneGpuAnalysis.install(SceneGpu);
})(globalThis);
