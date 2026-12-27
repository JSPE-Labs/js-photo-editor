// Inputs and output are NCHW. Internal
// activations are NHWC so groups of four channels occupy one vec4.
const seq=(count,fn)=>Array.from({length:count},(_,i)=>fn(i)).join('\n');
const ceil=(n,d)=>Math.ceil(n/d);
const blocks=[['down1.0',32,5,5],['down2.0',64,3,5],['body.0',128,3,3],
              ['up2.1',64,3,5],['up1.1',32,5,5]];

// Keep the tensor bits intact. [out,in,ky,kx] becomes [ky,kx,in,out].
// Dense DCT tensors must be strictly block diagonal. Prove this
// before discarding off-block signed zeros.
function pack(name,{data,shape,k,bytes}) {
  if(shape.length!==4)return data;
  const [m,n,h,w]=shape;
  const src=bytes===2?new Uint16Array(data.buffer,data.byteOffset,data.length/2)
    :new Uint32Array(data.buffer,data.byteOffset,data.length/4);
  if(name.includes('dct_sub.')) {
    const result=new Uint16Array(m*k);
    for(let o=0;o<m;o++)for(let i=0;i<n;i++){
      const bits=src[o*n+i];
      if(Math.floor(i/k)===Math.floor(o/k))result[o*k+i%k]=bits;
      else if(bits&0x7fff)throw Error('Non-diagonal DCT');
    }
    return result;
  }
  const dst=new src.constructor(src.length);
  const up=/^up[12]\.0\./.test(name);
  for(let o=0;o<m;o++)for(let i=0;i<n;i++)for(let j=0;j<h*w;j++)
    dst[up?(j*m+o)*n+i:(j*n+i)*m+o]=src[(o*n+i)*h*w+j];
  return dst;
}

// A lane computes eight pixels × eight output channels. Store the inputs
// in groups of four adjacent pixels so each K step needs two vector reads.
// The K loop is deliberately serial. Unrolling it changed half rounding on
// D3D12. Using the actual bound weight length also covers inverse DCT.
function gemm(k,n,fold=false) {
  const rows=8,cols=2;
  return `
  let j=g.x*${cols}u;
  let p=g.y*${rows}u;
  let valid=${fold?'dim.core':'dim.pixels'};
  if(j>=${n/4}u||p>=valid){return;}
  let dst=${fold?'p+dim.coreStart':'p'};
  let second=select(0u,1u,p+4u<valid);
  ${seq(rows*cols,r=>'var a'+r+'=vec4h();')}
  for(var i=0u;i<arrayLength(&W)/${n/4}u;i++){
    ${seq(rows/4,r=>`let x${r}=X[(p/4u+${r?'second':'0u'})*${k}u+i];`)}
    ${seq(cols,t=>`let w${t}=W[i*${n/4}u+j+${t}u];
    ${seq(rows,r=>`a${t*rows+r}=fma(vec4h(x${r>>2}[${r%4}]),w${t},a${t*rows+r});`)}`)}
  }
  ${seq(cols,t=>seq(rows,r=>`if(p+${r}u<valid){Y[(dst+${r}u)*${n/4}u+j+${t}u]=a${t*rows+r};}`))}`;
}

const stripeRows=64;
const bindingTableSha256='31410d52c53be54a9b60d5c03210ee132161e490c76bce17b628b37637d7e2c7';
// Universal WDDM TDR safety cap: NEVER submit more than 8 compute dispatches
// per queue.submit() on any adapter (including unknown/privacy-masked/iGPUs).
const MAX_DISPATCHES_PER_SUBMIT=8;
const CONSERVATIVE_DISPATCHES_PER_SUBMIT=8;
const GPU_INIT_TIMEOUT_MS=15000;
const GPU_PIPELINE_TIMEOUT_MS=30000;
const GPU_SUBMIT_TIMEOUT_MS=30000;
const GPU_MAP_TIMEOUT_MS=60000;
const GPU_ERROR_SCOPE_TIMEOUT_MS=5000;

export function isKnownDiscreteGpuAdapter(info){
  if(!info||typeof info!=='object'||info.isFallbackAdapter)return false;
  const vendor=String(info.vendor||'').toLowerCase();
  const desc=String(info.description||'').toLowerCase();
  const arch=String(info.architecture||'').toLowerCase();
  const dev=String(info.device||'').toLowerCase();
  const text=`${vendor} ${desc} ${arch} ${dev}`;
  // Integrated NVIDIA Tegra SoCs must NOT be classified as desktop discrete GPUs.
  if(/\btegra\b/.test(text))return false;
  if(/\b(geforce|rtx|gtx|quadro|tesla|titan)\b/.test(text))return true;
  if(/\bnvidia\b/.test(text)&&!/\b(tegra|integrated|mobile\s*soc)\b/.test(text))return true;
  if(/\b(rx\s*\d{3,4}|radeon\s+pro|radeon\s+vii|firepro|instinct|w\d{4})\b/.test(text))return true;
  if(/\barc(?:\(tm\))?\s*(?:[ab][357]\d{2}|pro\s*[ab]?\d{2,3})\b/.test(text))return true;
  return false;
}

export function isIntegratedGpuAdapter(info){
  if(!info||typeof info!=='object')return true;
  if(info.isFallbackAdapter)return true;
  if(isKnownDiscreteGpuAdapter(info))return false;
  const vendor=String(info.vendor||'').toLowerCase();
  const desc=String(info.description||'').toLowerCase();
  const arch=String(info.architecture||'').toLowerCase();
  const dev=String(info.device||'').toLowerCase();
  const text=`${vendor} ${desc} ${arch} ${dev}`;
  if(/\b(tegra|intel|uhd|iris|hd\s*graphics|xe\s*graphics|arc\(tm\)\s*graphics|alder|raptor|meteor|lunar|arrow|tiger|ice|comet|coffee)\b/.test(text))return true;
  if(/\b(amd|radeon|ati)\b/.test(text)){
    if(/radeon\(tm\)\s*graphics|\bradeon\s+graphics\b|\bvega\s*\d|\b[678]\d0m\b|\b(cezanne|rembrandt|phoenix|hawk\s*point|strix|renoir|lucienne|barcelo|mendocino|picasso|raven)\b/.test(text))return true;
    // Generic AMD adapter with no discrete RX/Pro model identifier is treated conservatively as iGPU.
    if(!desc||desc==='amd'||/^amd\s+radeon(?:\(tm\))?\s*graphics?$/i.test(desc.trim()))return true;
  }
  if(/\b(microsoft\s+basic|warp|swiftshader|llvmpipe|qualcomm|adreno|mali|apple)\b/.test(text))return true;
  // Unknown / privacy-masked / unrecognized adapters are treated conservatively as integrated/constrained.
  return true;
}

export function selectDispatchChunkSize(mode,adapterInfo){
  // Enforce <= 8 dispatches/submit across all modes and adapters, including
  // unknown/unrecognized/privacy-masked adapters (strict cross-iGPU TDR protection).
  if(mode==='mini'||mode==='nano'||!isKnownDiscreteGpuAdapter(adapterInfo)||isIntegratedGpuAdapter(adapterInfo)){
    return CONSERVATIVE_DISPATCHES_PER_SUBMIT;
  }
  return MAX_DISPATCHES_PER_SUBMIT;
}

function withTimeout(promise,ms,message,code){
  let timer;
  const timeout=new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Object.assign(Error(message),{code})),ms);
    timer.unref?.();
  });
  return Promise.race([promise,timeout]).finally(()=>clearTimeout(timer));
}

// Layout expected by the kernels. Graph also checks each role against the
// hash-pinned binding table and fold proofs before handing us the bytes.
function roles(mode){
  const specs=new Map();
  const add=(name,shape,bytes=2,k=0)=>specs.set(name,{shape,bytes,k});
  add('head.weight',[32,8,3,3],4);
  add('tail.weight',[4,32,3,3],4);
  for(const [level,ch] of [[1,32],[2,64]]){
    add('down'+level+'.1.weight',[2*ch,ch,2,2]);
    add('up'+level+'.0.weight',[2*ch,ch,2,2]);
  }
  for(const [name,ch,h,w] of blocks){
    const k=h*w,n=ch*k;
    for(const stage of ['encoder','decoder']){
      const prefix=name+'.'+stage+'.0.';
      add(prefix+'dwconv.weight',[ch,1,7,7]);
      add(prefix+'ffn.ffn.0.weight',[ch,ch*2]);
      add(prefix+'ffn.ffn.4.weight',[ch*2,ch]);
    }
    for(let i=0;i<=10;i+=2){
      const prefix=name+'.offset_cnn.cnn.'+i;
      const out=i===10?k*2:ch,size=i===0||i===10?1:3;
      add(prefix+'.weight',[out,ch,size,size],4);
      add(prefix+'.bias',[out],4);
    }
    const dense=k===25||(k===9&&mode!=='normal');
    add(name+'.dct_sub.weight',dense?[n,n,1,1]:[ch,k,k],2,k);
    for(const i of [0,3,6]){
      add(name+'.wiener_sub.'+i+'.weight',[n,n,1,1]);
      add(name+'.wiener_sub.'+(i+1)+'.weight',[n,1,3,3]);
    }
    add(name+'.inv_dct_folded.weight',[ch,n,1,1]);
  }
  return specs;
}

export class WebDirectMixedAinr {
  static backend='direct-webgpu-selected-mixed-v1';
  constructor(mode,workingBudgetBytes){
    if(!['normal','mini','nano'].includes(mode)||!Number.isSafeInteger(workingBudgetBytes)||
       workingBudgetBytes<=0||workingBudgetBytes>0xffffffff)throw Error('Invalid mixed mode or budget');
    this.mode=mode;
    this.workingBudgetBytes=workingBudgetBytes;
    this.specs=roles(mode);
    this.pending=new Map();
    this.parameterBytes=0;
    this.closed=false;
    this.lastBuildMetrics=null;
  }
  add_tensor(name,bytes,binding){
    const spec=this.specs.get(name);
    if(!spec||this.started||this.closed||this.pending.has(name)||!(bytes instanceof Uint8Array)||
       bytes.length!==spec.shape.reduce((a,b)=>a*b,spec.bytes)||
       (binding&&(binding.mode!==this.mode||binding.name!==name||
        binding.storageDtype!==(spec.bytes===2?'float16-le':'float32-le')||
        JSON.stringify(binding.shape)!==JSON.stringify(spec.shape))))throw Error('Invalid selected tensor '+name);
    const data=Uint8Array.from(bytes);
    this.pending.set(name,pack(name,{...spec,data}));
    this.parameterBytes+=data.length;
  }
  async initialize(){
    if(this.started||this.closed||this.pending.size!==136)throw Error('Expected a fresh session with 136 roles');
    this.started=true;
    try{
      const adapter=await withTimeout(
        globalThis.navigator?.gpu?.requestAdapter({powerPreference:'high-performance'})??Promise.resolve(null),
        GPU_INIT_TIMEOUT_MS,'WebGPU requestAdapter timed out','WEB_NR_GPU_TIMEOUT');
      if(!adapter?.features.has('shader-f16')||adapter.info?.isFallbackAdapter||adapter.isFallbackAdapter)
        throw Error('Hardware shader-f16 required');
      const devicePromise=adapter.requestDevice({requiredFeatures:['shader-f16']});
      devicePromise.then(late=>{if(this.closed)try{late.destroy();}catch{}},()=>{});
      const d=await withTimeout(devicePromise,GPU_INIT_TIMEOUT_MS,'WebGPU requestDevice timed out','WEB_NR_GPU_TIMEOUT');
      if(this.closed){d.destroy();throw Error('Mixed session closed');}
      this.device=d;
      this.adapterInfo=adapter.info||null;
      this.maxDispatchesPerSubmit=selectDispatchChunkSize(this.mode,adapter.info);
      this.pipelineCompileConcurrency=isKnownDiscreteGpuAdapter(adapter.info)?4:2;
      this.engine=createEngine(d,this);
      await this.engine.uploadWeights();
      this.pending.clear();
      const {vendor='',architecture='',description=''}=adapter.info||{};
      return JSON.stringify({mode:this.mode,bindingTableSha256,backend:WebDirectMixedAinr.backend,
        computeQualified:false,available:false,parameters:136,parameterF16:74,parameterF32:62,
        parameterBytes:this.parameterBytes,f16DeviceSupport:true,offsetSamplingFinalSum:'F32',
        bindingLimitBytes:d.limits.maxStorageBufferBindingSize,workingBudgetBytes:this.workingBudgetBytes,
        stripeRows,neighbourRows:16,maxDispatchesPerSubmit:this.maxDispatchesPerSubmit,
        adapterInfo:{vendor,architecture,description}});
    }catch(error){this.free();throw error;}
  }
  async infer_tile(input,height,width,options={}){
    if(!this.engine||this.pending.size||this.busy||this.closed)throw Error('Mixed session unavailable');
    if(![height,width].every(n=>Number.isSafeInteger(n)&&n>=4&&n%4===0)||
       !(input instanceof Float32Array)||input.length!==height*width*8||!input.every(Number.isFinite))
      throw Error('Expected finite aligned NCHW8 tile');
    this.busy=true;
    try{return await this.engine.infer(input,height,width,options);}
    catch(error){this.free();throw error;}
    finally{this.busy=false;}
  }
  free(){
    if(this.closed)return;
    this.closed=true;
    this.pending.clear();
    this.engine?.free();
    this.engine=null;
    this.device?.destroy();
    this.device=null;
  }
}
export {WebDirectMixedAinr as WebMixedAinr};

function createEngine(d,session) {
  let failure,plan,weightBytes=0,buildGen=0;
  let inferChain=Promise.resolve();
  let rejectLost;
  const lostPromise=new Promise((_,reject)=>{rejectLost=reject;});
  lostPromise.catch(()=>{});
  d.onuncapturederror=e=>{failure=e.error;};
  d.lost.then(e=>{
    failure=Error('Device lost '+e.message);
    rejectLost(failure);
  });
  const U=GPUBufferUsage,pipelines=new Map(),weights=new Map();
  function invalidatePlan(target=plan){
    if(!target)return;
    if(plan===target)plan=null;
    try{target.free();}catch{}
  }
  function checkSize(size,total){
    if(!Number.isSafeInteger(size)||size<=0||size>d.limits.maxStorageBufferBindingSize||
       size>d.limits.maxBufferSize||total>session.workingBudgetBytes)
      throw Object.assign(Error('Direct WebGPU buffer exceeds device or working budget'),{code:'WEB_NR_BUDGET'});
  }
  async function checked(fn){
    if(failure)throw failure;
    if(session.closed)throw Error('Mixed session closed');
    d.pushErrorScope('out-of-memory');
    d.pushErrorScope('validation');
    let bodyError=null;
    try{await fn();}
    catch(err){bodyError=err;}
    // Issue both popErrorScope() calls upfront so a failure in one never leaks
    // the second scope, and race against bounded timeout + device.lost so a
    // hung driver can NEVER deadlock cleanup.
    let pVal,pOom;
    try{pVal=Promise.resolve(d.popErrorScope());}catch(err){pVal=Promise.reject(err);}
    try{pOom=Promise.resolve(d.popErrorScope());}catch(err){pOom=Promise.reject(err);}
    pVal.catch(()=>{});
    pOom.catch(()=>{});
    const scopeTimeoutMs=Number.isFinite(session.errorScopeTimeoutMs)&&session.errorScopeTimeoutMs>0
      ? session.errorScopeTimeoutMs : GPU_ERROR_SCOPE_TIMEOUT_MS;
    let settled;
    try{
      settled=await withTimeout(
        Promise.race([Promise.allSettled([pVal,pOom]),lostPromise]),
        scopeTimeoutMs,
        'Direct WebGPU popErrorScope timed out',
        'WEB_NR_GPU_TIMEOUT'
      );
    }catch(scopeErr){
      if(!failure)failure=scopeErr;
      try{session.free();}catch{}
      if(bodyError)throw bodyError;
      throw scopeErr;
    }
    if(bodyError)throw bodyError;
    const valErr=settled?.[0]?.status==='fulfilled'?settled[0].value:settled?.[0]?.reason;
    const oomErr=settled?.[1]?.status==='fulfilled'?settled[1].value:settled?.[1]?.reason;
    if(valErr||oomErr||failure||session.closed){
      const err=valErr||oomErr||failure;
      if(err&&!failure)failure=err instanceof Error?err:Error(err.message||String(err));
      throw Object.assign(Error(err?.message||'Mixed session closed'),{code:err?.code||'WEB_NR_GPU_ERROR'});
    }
  }
  function upload(data,label) {
    const buf=d.createBuffer({label,size:data.byteLength,usage:U.STORAGE,mappedAtCreation:true});
    try{
      new Uint8Array(buf.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
      buf.unmap();return buf;
    }catch(error){buf.destroy();throw error;}
  }
  async function uploadWeights(){
    for(const data of session.pending.values()){
      weightBytes+=data.byteLength;
      checkSize(data.byteLength,weightBytes);
    }
    await checked(()=>{
      for(const [name,data] of session.pending)weights.set(name,{buffer:upload(data,name)});
    });
  }
  async function compileMissingPipelines(ops,signal){
    const pending=[];
    const seen=new Set();
    for(const {label,code} of ops){
      if(!pipelines.has(code)&&!seen.has(code)){
        seen.add(code);
        pending.push({label,code});
      }
    }
    if(!pending.length)return 0;
    const myGen=++buildGen;
    const concurrency=Math.max(1,session.pipelineCompileConcurrency||4);
    const addedCodes=[];
    const compileTimeoutMs=Number.isFinite(session.pipelineTimeoutMs)&&session.pipelineTimeoutMs>0
      ? session.pipelineTimeoutMs : GPU_PIPELINE_TIMEOUT_MS;
    const abortError=()=>Object.assign(Error('Direct WebGPU pipeline compilation aborted'),{name:'AbortError',code:'ABORTED'});
    const compileOne=async({label,code})=>{
      if(signal?.aborted)throw abortError();
      if(failure||session.closed||myGen!==buildGen)throw failure||Error('Mixed session closed');
      const module=d.createShaderModule({code,label});
      let pipe;
      if(typeof d.createComputePipelineAsync==='function'){
        const p=Promise.resolve(d.createComputePipelineAsync({label,layout:'auto',compute:{module,entryPoint:'main'}}));
        p.catch(()=>{});
        pipe=await withTimeout(Promise.race([p,lostPromise]),compileTimeoutMs,
          'Direct WebGPU pipeline compilation timed out','WEB_NR_GPU_TIMEOUT');
      }else{
        pipe=d.createComputePipeline({label,layout:'auto',compute:{module,entryPoint:'main'}});
      }
      if(signal?.aborted)throw abortError();
      if(failure||session.closed||myGen!==buildGen)throw failure||Error('Mixed session closed');
      return {code,pipe};
    };
    try{
      for(let i=0;i<pending.length;i+=concurrency){
        if(signal?.aborted)throw abortError();
        if(failure||session.closed||myGen!==buildGen)throw failure||Error('Mixed session closed');
        const batch=pending.slice(i,i+concurrency);
        const results=await Promise.allSettled(batch.map(compileOne));
        let firstErr=null;
        for(const r of results){
          if(r.status==='rejected'){
            if(!firstErr)firstErr=r.reason;
          }else if(r.value){
            pipelines.set(r.value.code,r.value.pipe);
            addedCodes.push(r.value.code);
          }
        }
        if(firstErr)throw firstErr;
      }
      return addedCodes.length;
    }catch(error){
      // Clear partial pipelines added during a failed/aborted build so retries start clean.
      for(const code of addedCodes)pipelines.delete(code);
      buildGen++;
      throw error;
    }
  }
  // First describe every live allocation, including the unique stripe
  // dimensions. Compile missing pipelines concurrently via createComputePipelineAsync,
  // and materialize GPU buffers once the entire plan fits.
  async function build(height,width,signal) {
    const buildStart=performance.now();
    const ops=[],buffers=[],dimensions=new Map();
    let bytes=weightBytes;
    function alloc(label,size,usage=U.STORAGE,data){
      bytes+=size;
      checkSize(size,bytes);
      const slot={label,size,usage,data};
      buffers.push(slot);
      return slot;
    }
    const padded=n=>ceil(n,8)*8;
    const full=padded(height*width),middle=padded(height*width/4),low=padded(height*width/16);
    const input=alloc('input',full*32,U.STORAGE|U.COPY_DST);
    const output=alloc('output',full*16,U.STORAGE|U.COPY_SRC);
    const read=alloc('read',output.size,U.COPY_DST|U.MAP_READ);
    const features=Math.max(full*64,middle*128,low*256);
    const small=label=>alloc(label,features);
    const head=small('head'),skip1=alloc('skip1',middle*128),skip2=alloc('skip2',low*256);
    const v=small('features'),a=small('a'),b=small('b'),c=small('c');
    const offsets=alloc('offsets',Math.max(full*200,middle*120,low*72));
    const stripe=(scale,count)=>padded(width/scale*Math.min(height/scale,stripeRows+6))*count*2;
    const scratch=Math.max(stripe(1,800),stripe(2,960),stripe(4,1152));
    // Reuse the two FP32 offset temporaries after their last consumer.
    const sample=alloc('sample',scratch),dct=alloc('dct',Math.max(scratch,features*2));
    const temp=alloc('wiener',Math.max(scratch,features*2));
    const f=dct,g=temp;
    const get=name=>{
      const w=weights.get(name+'.weight');
      if(!w)throw Error(name);
      return w;
    };
    let rows,cols,area,dim,pixels;
    function setDim(h,w,start=0,end=h,coreY=0,coreEnd=end) {
      rows=h;cols=w;area=h*w;pixels=(end-start)*w;
      const spec=new Uint32Array([w,h,pixels,start*w,coreY*w,(coreEnd-coreY)*w]),key=spec.join();
      if(!dimensions.has(key))dimensions.set(key,alloc('dim',spec.byteLength,U.STORAGE,spec));
      dim=dimensions.get(key);
    }
    function dispatch(label,args,nx,ny,body,extra='') {
      let code='enable f16;\nstruct Dimensions {width:u32,height:u32,pixels:u32,origin:u32,coreStart:u32,core:u32}\n@group(0) @binding(0) var<storage,read> dim:Dimensions;\n';
      const entries=[{binding:0,resource:{buffer:dim}}];
      for(const [name,[buffer,type]] of Object.entries(args)) {
        const binding=entries.length;
        entries.push({binding,resource:{buffer}});
        code+='@group(0) @binding('+binding+') var<storage,'+(name==='Y'?'read_write':'read')+'> '+name+':array<'+type+'>;\n';
      }
      code+=extra+'\n@compute @workgroup_size(16,8) fn main(@builtin(global_invocation_id) g:vec3u){\n'+body+'\n}';
      const x=ceil(nx,16),y=ceil(ny,8);
      if(Math.max(x,y)>d.limits.maxComputeWorkgroupsPerDimension)throw Error('Dispatch exceeds device limit');
      ops.push({label,code,entries,x,y});
    }
    const half=x=>[x,'vec4h'],float=x=>[x,'vec4f'];
    function spatial(name,x,y,k,out,kind) {
      const last=kind==='tail',first=kind==='head',down=kind==='down',up=kind==='up';
      const narrow=kind==='offEnd';
      const isHalf=up||down,ty=isHalf?'vec4h':narrow?'vec2f':'vec4f';
      const width=narrow?2:4,channels=out/width;
      const sz=up||kind==='offStart'||narrow?1:down?2:3;
      const pad=sz===3?1:0;
      const args={X:first?[x,'f32']:up?[x,'f16']:isHalf||last||kind==='offStart'?half(x):float(x),W:[get(name),ty]};
      if(last)args.H=half(head);
      const bias=weights.get(name+'.bias');
      if(bias)args.B=[bias,ty];
      args.Y=last?[y,'f32']:first||isHalf?half(y):[y,ty];
      const src=first?'vec4f('+seq(4,i=>'X[(i+'+i+'u)*dim.pixels+q],')+')':
        last?'vec4f(X[idx])+vec4f(H[idx])':kind==='offStart'?'vec4f(X[idx])':'X[idx]';
      const write=last?seq(4,i=>'Y['+i+'u*dim.pixels+p]=acc['+i+'];'):
        'Y[p*'+channels+'u+j]='+(first?'vec4h(acc)':narrow?'tanh(acc)*9.0':
          bias?'select(acc*0.1,acc,acc>=vec4f(0))':'acc')+';';
      dispatch(name,args,channels,ceil(area,4),`
        let j=g.x;
        if(j>=${channels}u){return;}
        for(var r=0u;r<4u;r++){
          let p=g.y*4u+r;
          if(p>=dim.pixels){return;}
          let u=p%dim.width;let t=p/dim.width;
          var acc=${bias?'B[j]':ty+'()'};
          for(var h=0u;h<${sz}u;h++){
            for(var w=0u;w<${sz}u;w++){
              ${up?`let q=t/2u*(dim.width/2u)+u/2u;
                    let loc=t%2u*2u+u%2u;`:
                `let row=t*${down?2:1}u+h-${pad}u;
                 let col=u*${down?2:1}u+w-${pad}u;
                 let stride=dim.width*${down?2:1}u;
                 if(row>=dim.height*${down?2:1}u||col>=stride){continue;}
                 let q=row*stride+col;let loc=h*${sz}u+w;`}
              ${up?`for(var i=0u;i<arrayLength(&W)/${out}u;i++){
                  acc=fma(vec4h(X[q*${k}u+i]),W[(loc*${k}u+i)*${channels}u+j],acc);
                }`:`for(var i=0u;i<${k}u;i+=4u){
                let idx=(q*${k}u+i)/4u;
                let val=${src};
                ${seq(4,l=>kind==='offStart'||narrow?
                  `acc=fma(${ty}(val[${l}]),W[(loc*${k}u+i+${l}u)*${channels}u+j],acc);`:
                  `acc+=${ty}(val[${l}])*W[(loc*${k}u+i+${l}u)*${channels}u+j];`)}
              }`}
            }
          }
          ${write}
        }`);
    }
    function depth(name,x,y,count,size,activation='',valid=pixels) {
      const mul=activation==='gate';
      const args={X:half(x),W:half(get(name)),Y:half(y)};
      if(mul)args.D=half(dct);
      const packPixels=size===3;
      dispatch('depth'+size+activation,args,count/4,ceil(valid,4),`
        let j=g.x;
        if(j>=${count/4}u){return;}
        // Pack only the folded core at the gate. Its first pixel may
        // be unaligned in the stripe, even with a 4-aligned input.
        let valid=${mul?'dim.core':'dim.pixels'};
        if(g.y*4u>=valid){return;}
        ${packPixels?'var tile:array<vec4h,4>;':''}
        for(var r=0u;r<4u;r++){
          let lane=g.y*4u+r;if(lane>=valid){break;}
          let p=lane${mul?'+dim.coreStart-dim.origin':''};
          var acc=vec4h();
          for(var h=0u;h<${size}u;h++){
            let row=p/dim.width+h-${size>>1}u;
            if(row>=dim.pixels/dim.width){continue;}
            for(var w=0u;w<${size}u;w++){
              let col=p%dim.width+w-${size>>1}u;
              if(col>=dim.width){continue;}
              let x=X[(row*dim.width+col)*${count/4}u+j];
              acc=fma(x,W[(h*${size}u+w)*${count/4}u+j],acc);
            }
          }
          let idx=p*${count/4}u+j;
          ${packPixels?'tile[r]':'Y[idx]'}=${mul?'D[idx]*vec4h(exp(-log(vec4f(1.0)+exp(-vec4f(acc)))))':
                          activation?'max(acc,vec4h())':'acc'};
        }
        ${packPixels?seq(4,i=>`Y[g.y*${count}u+j*4u+${i}u]=vec4h(tile[0][${i}],tile[1][${i}],tile[2][${i}],tile[3][${i}]);`):''}`);
    }
    function linear(name,x,y,k,out,residual) {
      const args={X:half(x),W:half(get(name)),Y:half(y)};
      if(residual)args.R=half(residual);
      dispatch('linear',args,out/4,ceil(area,4),`
        let j=g.x;
        if(j>=${out/4}u){return;}
        for(var r=0u;r<4u;r++){
          let p=g.y*4u+r;if(p>=dim.pixels){return;}
          var acc=vec4f();
          for(var i=0u;i<${k/4}u;i++){
            let val=vec4f(X[p*${k/4}u+i]);
            ${seq(4,l=>`acc=fma(vec4f(val[${l}]),vec4f(W[(i*4u+${l}u)*${out/4}u+j]),acc);`)}
          }
          let idx=p*${out/4}u+j;
          Y[idx]=${residual?'R[idx]+vec4h(acc)':'max(vec4h(acc),vec4h())'};
        }`);
    }
    function next(name,x,y,ch) {
      depth(name+'.dwconv',x,a,ch,7);
      linear(name+'.ffn.ffn.0',a,f,ch,ch*2);
      linear(name+'.ffn.ffn.4',f,y,ch*2,ch,x);
    }
    function gather(ch,kh,kw) {
      const k=kh*kw,count=ch*k;
      dispatch('gather',{X:[b,'f16'],O:[offsets,'vec2f'],Y:half(sample)},count,ceil(pixels,4),`
        let j=g.x;
        if(j>=${count}u||g.y*4u>=dim.pixels){return;}
        var values=vec4h();
        for(var r=0u;r<4u;r++){
          let p=g.y*4u+r;
          if(p>=dim.pixels){break;}
          let q=p+dim.origin;
          let tap=j%${k}u;
          let ch=j/${k}u;
          let base=vec2f(f32(q/dim.width+tap/${kw}u)-${kh>>1}.0,f32(q%dim.width+tap%${kw}u)-${kw>>1}.0);
          let pos=base+O[q*${k}u+tap];
          let pt=vec2i(floor(pos));
          let t=fract(pos);
          let s=vec2f(1)-t;
          let v1=at(pt,ch);
          let v2=at(pt+vec2i(0,1),ch);
          let v3=at(pt+vec2i(1,0),ch);
          let v4=at(pt+vec2i(1,1),ch);
          let v=fma(s.x*s.y,v1,s.x*t.y*v2);
          values[r]=f16(fma(t.x*t.y,v4,fma(t.x*s.y,v3,v)));
        }
        Y[g.y*${count}u+j]=values;`,`
        fn at(pt:vec2i,c:u32)->f32 {
          if(any(pt<vec2i(0))||any(pt>=vec2i(i32(dim.height),i32(dim.width)))){return 0.0;}
          return f32(X[(u32(pt.x)*dim.width+u32(pt.y))*${ch}u+c]);
        }`);
    }
    function filter(name,ch,kh,kw,core) {
      const k=kh*kw,count=k*ch;
      const dense=session.specs.get(name+'.dct_sub.weight').shape.length===4;
      const dtype=dense?'vec4h':'vec4f';
      dispatch('DCT'+k,{X:half(sample),W:[get(name+'.dct_sub'),'f16'],Y:[dct,'f16']},count,ceil(pixels,4),`
        let j=g.x;let p=g.y;
        if(p*4u>=dim.pixels||j>=${count}u){return;}
        let base=p*${count}u+j/${k}u*${k}u;
        var acc=${dtype}(0);
        for(var i=0u;i<arrayLength(&W)/${count}u;i++){
          acc=fma(${dtype}(X[base+i]),${dtype}(${dense?'f16':'f32'}(W[j*${k}u+i])),acc);
        }
        let out=vec4h(acc);
        ${seq(4,l=>`if(p*4u+${l}u<dim.pixels){Y[(p*4u+${l}u)*${count}u+j]=out[${l}];}`)}`);
      for(const i of [0,3,6]) {
        dispatch('wiener'+count,{X:half(sample),W:half(get(name+'.wiener_sub.'+i)),Y:half(temp)},
          count/8,ceil(pixels,8),gemm(count,count));
        depth(name+'.wiener_sub.'+(i+1),temp,sample,count,3,i===6?'gate':'relu',i===6?core:pixels);
      }
      const folded=gemm(count,ch,true);
      dispatch('fold'+count,{X:half(sample),W:half(get(name+'.inv_dct_folded')),Y:half(c)},ch/8,ceil(core,8),folded);
    }
    function block(index,x,y) {
      const [name,ch,kh,kw]=blocks[index];
      next(name+'.encoder.0',x,b,ch);
      for(let i=0;i<=10;i+=2) {
        const source=i===0?b:i%4?f:g;
        const target=i===10?offsets:i%4?g:f;
        spatial(name+'.offset_cnn.cnn.'+i,source,target,ch,i===10?2*kh*kw:ch,
          i===0?'offStart':i===10?'offEnd':'offset');
      }
      for(let start=0;start<rows;start+=stripeRows) {
        const end=Math.min(rows,start+stripeRows),top=Math.max(0,start-3),bottom=Math.min(rows,end+3);
        setDim(rows,cols,top,bottom,start,end);
        gather(ch,kh,kw);filter(name,ch,kh,kw,(end-start)*cols);
      }
      setDim(rows,cols);
      next(name+'.decoder.0',c,y,ch);
    }
    function add(skip,ch) {
      dispatch('residual',{X:half(v),R:half(skip),Y:half(a)},ch/4,area,`
        if(g.x<${ch/4}u&&g.y<dim.pixels){
          let i=g.y*${ch/4}u+g.x;Y[i]=X[i]+R[i];
        }`);
    }
    // Mini and nano evaluate up2.1 in local 64x64 cores with 24px
    // context. Using tile-global offsets here changes FP32 rounding.
    // The stride-2 transpose itself has disjoint support, so it can
    // run once. Only crop its output and scatter the decoded cores.
    function windowedMiddle(h,w){
      for(let y=0;y<h;y+=64)for(let x=0;x<w;x+=64){
        const end=Math.min(y+64,h),right=Math.min(x+64,w);
        const bottom=Math.min(end+24,h),edge=Math.min(right+24,w);
        const top=Math.max(0,Math.min(y-24,bottom-32));
        const left=Math.max(0,Math.min(x-24,edge-32));
        const region=new Uint32Array([top*w+left,w,y-top,x-left,end-y,right-x]);
        const R=[alloc('window',region.byteLength,U.STORAGE,region),'u32'];
        setDim(bottom-top,edge-left);
        // Offsets aren't live until after the encoder. Likewise b is
        // dead by the time the decoder writes its final projection.
        dispatch('crop',{X:half(v),R,Y:half(offsets)},16,area,`
          if(g.y>=dim.pixels){return;}
          let p=R[0]+(g.y/dim.width)*R[1]+g.y%dim.width;
          Y[g.y*16u+g.x]=X[p*16u+g.x];`);
        block(3,offsets,b);
        dispatch('scatter',{X:half(b),R,Y:half(skip1)},16,area,`
          if(g.y>=dim.pixels){return;}
          let row=g.y/dim.width;let col=g.y%dim.width;
          if(row-R[2]>=R[4]||col-R[3]>=R[5]){return;}
          let i=(R[0]+row*R[1]+col)*16u+g.x;
          Y[i]=Y[i]+X[g.y*16u+g.x];`);
      }
    }
    setDim(height,width);
    spatial('head',input,head,8,32,'head');
    block(0,head,v);
    setDim(height/2,width/2);
    spatial('down1.1',v,skip1,32,64,'down');
    block(1,skip1,v);
    setDim(height/4,width/4);
    spatial('down2.1',v,skip2,64,128,'down');
    block(2,skip2,v);add(skip2,128);
    setDim(height/2,width/2);
    spatial('up2.0',a,v,128,64,'up');
    const windowed=session.mode!=='normal';
    if(windowed)windowedMiddle(height/2,width/2);
    else{block(3,v,v);add(skip1,64);}
    setDim(height,width);
    spatial('up1.0',windowed?skip1:a,v,64,32,'up');
    block(4,v,v);
    spatial('tail',v,output,32,4,'tail');
    const free=()=>buffers.forEach(slot=>slot.buffer?.destroy());
    try{
      // Compile all unique pipelines in bounded parallel async batches first.
      const compiledShaderCount=await compileMissingPipelines(ops,signal);
      let commands;
      await checked(()=>{
        for(const slot of buffers){
          const {label,size,usage,data}=slot;
          slot.buffer=data?upload(data,label):d.createBuffer({size,usage,label});
        }
        commands=ops.map(({code,entries,x,y})=>{
          const pipe=pipelines.get(code);
          for(const {resource} of entries)resource.buffer=resource.buffer.buffer;
          const group=d.createBindGroup({layout:pipe.getBindGroupLayout(0),entries});
          return {pipe,group,x,y};
        });
      });
      session.lastBuildMetrics={
        height,width,
        compiledShaderCount,
        totalUniqueShaders:pipelines.size,
        dispatchCount:commands.length,
        pipelineBuildMs:performance.now()-buildStart,
      };
      return {height,width,shapeKey:`${height}x${width}`,input:input.buffer,output:output.buffer,read:read.buffer,commands,free};
    }catch(error){free();throw error;}
  }
  async function runInferExclusive(x,height,width,signal) {
    if(signal?.aborted)throw Object.assign(Error('Direct WebGPU inference aborted'),{name:'AbortError',code:'ABORTED'});
    if(failure||session.closed)throw failure||Error('Mixed session closed');
    if(plan?.height!==height||plan?.width!==width){
      invalidatePlan(plan);
      plan=await build(height,width,signal);
    }
    const currentPlan=plan;
    const {output,read,commands}=currentPlan;
    if(!(x instanceof Float32Array)||x.byteLength!==currentPlan.input.size){
      invalidatePlan(currentPlan);
      throw Object.assign(Error('Direct WebGPU input buffer size mismatch'),{code:'WEB_NR_INPUT_SIZE'});
    }
    // Strictly enforce <= 8 dispatches/submit on every adapter to prevent WDDM TDR.
    const chunkSize=Math.max(1,Math.min(CONSERVATIVE_DISPATCHES_PER_SUBMIT,session.maxDispatchesPerSubmit||CONSERVATIVE_DISPATCHES_PER_SUBMIT));
    const submitTimeoutMs=Number.isFinite(session.submitTimeoutMs)&&session.submitTimeoutMs>0
      ? session.submitTimeoutMs : GPU_SUBMIT_TIMEOUT_MS;
    const mapTimeoutMs=Number.isFinite(session.mapTimeoutMs)&&session.mapTimeoutMs>0
      ? session.mapTimeoutMs : GPU_MAP_TIMEOUT_MS;
    const submitChunk=(offset,end,isLast)=>{
      const e=d.createCommandEncoder(),pass=e.beginComputePass();
      for(let i=offset;i<end;i++){
        const op=commands[i];
        pass.setPipeline(op.pipe);pass.setBindGroup(0,op.group);pass.dispatchWorkgroups(op.x,op.y);
      }
      pass.end();
      if(isLast)e.copyBufferToBuffer(output,0,read,0,output.size);
      d.queue.submit([e.finish()]);
    };
    // Wrap upload + ALL chunked submits in ONE lightweight outer validation+OOM
    // error scope on EVERY tile (Tile 1 AND Tile 2+), avoiding per-chunk scope
    // overhead while never silently dropping validation/OOM errors on Tile 2+.
    try{
      await checked(async()=>{
        if(signal?.aborted)throw Object.assign(Error('Direct WebGPU inference aborted'),{name:'AbortError',code:'ABORTED'});
        d.queue.writeBuffer(currentPlan.input,0,x);
        for(let offset=0;offset<commands.length;offset+=chunkSize){
          if(signal?.aborted)throw Object.assign(Error('Direct WebGPU inference aborted'),{name:'AbortError',code:'ABORTED'});
          if(session.closed||failure)throw failure||Error('Mixed session closed');
          const end=Math.min(offset+chunkSize,commands.length);
          const isLast=end===commands.length;
          submitChunk(offset,end,isLast);
          if(!isLast){
            const done=d.queue.onSubmittedWorkDone();
            done.catch(()=>{});
            await withTimeout(Promise.race([done,lostPromise]),submitTimeoutMs,
              'Direct WebGPU chunk timed out','WEB_NR_GPU_TIMEOUT');
          }
        }
      });
    }catch(error){
      invalidatePlan(currentPlan);
      throw error;
    }
    // Guard mapAsync timeout so a timed-out readback can never leave plan.read
    // mapped/poisoned for subsequent tiles.
    let mapCompleted=false;
    let mapTimedOut=false;
    const mapped=Promise.resolve(read.mapAsync(GPUMapMode.READ));
    mapped.then(()=>{
      mapCompleted=true;
      if(mapTimedOut){
        try{read.unmap();}catch{}
        try{read.destroy();}catch{}
      }
    },()=>{});
    try{
      await withTimeout(Promise.race([mapped,lostPromise]),mapTimeoutMs,
        'Direct WebGPU mapAsync timed out','WEB_NR_GPU_TIMEOUT');
      if(failure||session.closed)throw failure||Error('Mixed session closed');
      return new Float32Array(read.getMappedRange().slice(0));
    }catch(error){
      if(error?.code==='WEB_NR_GPU_TIMEOUT'&&!mapCompleted)mapTimedOut=true;
      invalidatePlan(currentPlan);
      throw error;
    }finally{
      if(mapCompleted){
        try{read.unmap();}catch{}
      }
    }
  }
  function infer(x,height,width,{signal}={}) {
    // Serialize infer() per engine instance with a single-flight chain so
    // overlapping calls can NEVER destroy or corrupt shared plan GPU buffers.
    const run=inferChain.then(()=>runInferExclusive(x,height,width,signal));
    inferChain=run.catch(()=>{});
    return run;
  }
  function free(){
    buildGen++;
    invalidatePlan(plan);
    for(const {buffer} of weights.values())buffer.destroy();
    weights.clear();pipelines.clear();
  }
  return {uploadWeights,infer,free};
}
