(function(root, factory) {
  const api = factory(root,typeof module==='object'&&module.exports?require('./display-color.js'):root.DisplayColor);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HDRPresentation = api;
})(typeof globalThis === 'object' ? globalThis : this, function(root,D) {
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const M=typeof module==='object'&&module.exports?require('./display-mapping.js'):root.DisplayMapping;
  function normalizePreferences(value = {}) {
    if(value?.previewRange!==undefined&&!['sdr','extended'].includes(value.previewRange))throw Error(t('hdr.presentation.rangeError', null, '알 수 없는 미리보기 범위입니다.'));
    const brightness = Number(value?.brightness ?? 100);
    return {
      mode: ['auto', 'hdr', 'sdr'].includes(value?.mode) ? value.mode : 'auto',
      gamut: ['native', 'srgb'].includes(value?.gamut) ? value.gamut : 'native',
      brightness: Number.isFinite(brightness) ? Math.max(50, Math.min(200, brightness)) : 100,
      ...D.normalize(value),
      mapping:M.normalize(value.mapping),
      ...(value.previewRange?{previewRange:value.previewRange}:{}),
      ...(value.mappingParameters?{mappingParameters:value.mappingParameters}:{}),
    };
  }
  function storedPreferences(value={},previous={}){
    const fail=()=>{throw Error(t('hdr.presentation.preferenceError', null, '저장된 표시 설정의 지원하지 않는 값은 덮어쓰지 않습니다.'));};
    if(!value||typeof value!=='object'||Array.isArray(value)||!previous||typeof previous!=='object'||Array.isArray(previous))fail();
    const input={...previous,...Object.fromEntries(Object.entries(value).filter(([,v])=>v!==undefined))};
    for(const [key,allowed]of [['mode',['auto','hdr','sdr']],['gamut',['native','srgb']]])if(input[key]!=null&&!allowed.includes(input[key]))fail();
    if(input.brightness!=null&&!['number','string'].includes(typeof input.brightness))fail();
    const brightness=Number(input.brightness??100);if(!Number.isFinite(brightness)||brightness<50||brightness>200)fail();
    const profile=input.displayProfile;
    if(profile&&(profile.reference!=null&&profile.reference!=='display-relative'||profile.signedPolicy!=null&&profile.signedPolicy!=='odd-symmetric-gamma-parametric-v1'))fail();
    const next=normalizePreferences(input);
    // UI drafts contain known fields; keep opaque metadata from the stored mapping.
    if(next.mapping&&previous.mapping?.version===next.mapping.version)next.mapping={...previous.mapping,...next.mapping};
    return {...previous,...next};
  }
  function toneMappingMode(preferences, hdrCapable) {
    return preferences.mode === 'sdr' ? 'standard' : preferences.mode === 'hdr' || hdrCapable ? 'extended' : 'standard';
  }
  function mapChannel(value, preferences) {
    if (preferences.gamut === 'srgb'||preferences.previewRange==='sdr') value = Math.max(0, Math.min(1, value));
    if (preferences.brightness === 100) return value;
    const sign = Math.sign(value), a = Math.abs(value);
    const linear = (a <= .04045 ? a / 12.92 : ((a + .055) / 1.055) ** 2.4) * preferences.brightness / 100;
    return sign * (linear <= .0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - .055);
  }
  function context2D(canvas, options) {
    let context;try { context=canvas.getContext('2d', options); }catch{}
    if(!context)try{context=canvas.getContext('2d',{...options,colorSpace:'srgb'});}catch{}
    return context||canvas.getContext('2d', {colorSpace:'srgb',willReadFrequently:!!options.willReadFrequently});
  }
  class RasterReader {
    constructor(image,createCanvas){
      this.image=image;this.createCanvas=createCanvas;this.width=image.naturalWidth||image.width;this.height=image.naturalHeight||image.height;this.peakReadbackBytes=0;
      for(const colorSpace of ['rec2020','display-p3','srgb']){
        this.canvas=this.makeCanvas(1,1);
        try{this.context=this.canvas.getContext('2d',{colorSpace,colorType:'float16',willReadFrequently:true});}catch{this.context=null;}
        if(this.context?.getContextAttributes().colorSpace===colorSpace)break;
        this.canvas.width=this.canvas.height=1;this.context=null;
      }
      if(!this.context)this.context=context2D(this.canvas,{colorSpace:'srgb',willReadFrequently:true});
      if(!this.context)throw Error(t('hdr.presentation.surfaceError', null, '이미지 읽기 표면을 만들지 못했습니다.'));
      this.colorSpace=this.context.getContextAttributes().colorSpace;this.floating=false;
      if(this.context.getContextAttributes().colorType==='float16')try{const probe=this.context.getImageData(0,0,1,1,{colorSpace:'srgb',pixelFormat:'rgba-float16'});this.floating=typeof root.Float16Array==='function'&&probe.data instanceof root.Float16Array;}catch{}
    }
    makeCanvas(width,height){const canvas=this.createCanvas();canvas.width=width;canvas.height=height;return canvas;}
    rows(width){return Math.max(1,Math.min(64,Math.floor(8*1024*1024/(width*8))));}
    beginRowScan(){if(!this.image)throw Error(t('hdr.presentation.rowError', null, '이미지 행 읽기 범위가 올바르지 않습니다.'));this.scan={};}
    read(x,y,width,height){
      if(!this.image||height>this.rows(width))throw Error(t('hdr.presentation.boundsError', null, '이미지 행 읽기 범위가 올바르지 않습니다.'));
      if(this.scan&&x===0&&width===this.width&&Number.isInteger(y)&&Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0&&y>=0&&y+height<=this.height){
        const rows=Math.min(8*this.rows(width),Math.floor(64*1024*1024/(width*8)),this.height-y);
        if(rows>=height){
          if(!(y>=this.scan.top&&y+height<=this.scan.bottom)){
            this.scan={};this.canvas.width=width;this.canvas.height=rows;
            this.context.drawImage(this.image,0,y,width,rows,0,0,width,rows);this.scan={top:y,bottom:y+rows};
          }
          const pixels=this.context.getImageData(0,y-this.scan.top,width,height,{colorSpace:'srgb',pixelFormat:this.floating?'rgba-float16':'rgba-unorm8'});
          this.peakReadbackBytes=Math.max(this.peakReadbackBytes,pixels.data.byteLength);return pixels;
        }
      }
      this.scan=null;this.canvas.width=width;this.canvas.height=height;
      if(Number.isInteger(x)&&Number.isInteger(y)&&Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0&&x>=0&&y>=0&&x+width<=this.width&&y+height<=this.height)this.context.drawImage(this.image,x,y,width,height,0,0,width,height);
      else this.context.drawImage(this.image,-x,-y);
      // Select one precision for this source; never silently mix row formats.
      const pixels=this.context.getImageData(0,0,width,height,{colorSpace:'srgb',pixelFormat:this.floating?'rgba-float16':'rgba-unorm8'});
      this.peakReadbackBytes=Math.max(this.peakReadbackBytes,pixels.data.byteLength);return pixels;
    }
    close(){this.image=null;this.scan=null;this.canvas.width=this.canvas.height=1;}
  }
  const opaqueSources=new WeakMap(),opaqueFiles=new WeakMap();
  const rasterAbort=()=>new DOMException(t('hdr.presentation.cancelled', null, '이미지 원본 준비를 취소했습니다.'),'AbortError');
  const checkRasterAbort=signal=>{if(signal?.aborted)throw rasterAbort();};
  async function htmlRasterSource(descriptor,{signal,opaque=false}={}){
    checkRasterAbort(signal);const image=new root.Image(),ownedURL=descriptor.url?null:root.URL.createObjectURL(descriptor.file);let disposed=false,abort;
    const dispose=()=>{if(disposed)return;disposed=true;signal?.removeEventListener('abort',abort);image.onload=image.onerror=null;opaqueSources.delete(image);image.src='';if(ownedURL)root.URL.revokeObjectURL(ownedURL);};
    try{await new Promise((resolve,reject)=>{abort=()=>{dispose();reject(rasterAbort());};image.onload=()=>{signal?.removeEventListener('abort',abort);image.onload=image.onerror=null;resolve();};image.onerror=()=>{dispose();reject(Error(t('hdr.presentation.previewError', null, '사진 미리보기를 읽지 못했습니다.')));};signal?.addEventListener('abort',abort,{once:true});image.src=descriptor.url||ownedURL;});checkRasterAbort(signal);
      if(opaque)opaqueSources.set(image,{src:image.currentSrc||image.src,width:image.naturalWidth,height:image.naturalHeight});
      return{image,width:image.naturalWidth,height:image.naturalHeight,kind:opaque?'opaque-jpeg':'html-image',dispose};
    }catch(error){dispose();throw error;}
  }
  async function prepareRasterSource(descriptor,{signal}={}){
    checkRasterAbort(signal);let permitted=!!descriptor.file;
    if(descriptor.file?.type&&!['image/jpeg','image/pjpeg'].includes(descriptor.file.type))return htmlRasterSource(descriptor,{signal});
    if(!permitted)try{const url=new root.URL(descriptor.url,root.location.href);permitted=['blob:','data:'].includes(url.protocol)||url.origin===root.location.origin;}catch{}
    if(!permitted||!root.SceneRasterSource)return htmlRasterSource(descriptor,{signal});
    let file,opaque=false;
    try{file=await root.SceneRasterSource.fileFor(descriptor,{signal});checkRasterAbort(signal);
      if(!opaqueFiles.has(file))opaqueFiles.set(file,root.SceneRasterSource.describe(file).then(m=>m.format==='JPEG'&&m.sourceBitDepth===8).catch(()=>false));
      opaque=await opaqueFiles.get(file);checkRasterAbort(signal);
    }catch(error){checkRasterAbort(signal);return htmlRasterSource(descriptor,{signal});}
    if(!opaque)return htmlRasterSource(descriptor,{signal});
    // Gallery owns the matching immutable File/blob URL pair; fetched sources get our own URL.
    const url=descriptor.file&&descriptor.url?.startsWith('blob:')?descriptor.url:undefined;
    return htmlRasterSource({file,url},{signal,opaque:true});
  }
  function nativeCopyCapable(reader,context){
    const space=reader.colorSpace,target=context.getContextAttributes(),canvases=[];let supported=false;
    try{
      if(!root.Float16Array||!root.ImageData||typeof target.willReadFrequently!=='boolean')return false;
      const make=(working)=>{const canvas=reader.makeCanvas(8,4);canvases.push(canvas);const ctx=canvas.getContext('2d',working?{colorSpace:target.colorSpace,colorType:target.colorType,willReadFrequently:target.willReadFrequently,alpha:target.alpha,desynchronized:target.desynchronized,toneMapping:{mode:'extended'}}:{colorSpace:space,colorType:'float16',willReadFrequently:true}),a=ctx?.getContextAttributes();if(a?.colorSpace!==(working?target.colorSpace:space)||a?.colorType!=='float16'||working&&(a.willReadFrequently!==target.willReadFrequently||a.alpha!==target.alpha||a.desynchronized!==target.desynchronized||a.toneMapping?.mode!==target.toneMapping?.mode))throw Error(t('hdr.presentation.probePolicyError', null, 'Native probe target policy differs'));return{canvas,context:ctx};};
      const source=make(false),reference=make(true),native=make(true),values=new root.Float16Array(128),colors=[[-.25,.125,1.5],[2,4,-1],[16,.5,.01],[1,0,0],[0,1,0],[0,0,1],[.18,.18,.18],[0,0,0]];
      for(let i=0;i<32;i++)values.set([...colors[i%8],1],i*4);source.context.putImageData(new root.ImageData(values,8,4,{colorSpace:space,pixelFormat:'rgba-float16'}),0,0);
      const options={colorSpace:'srgb',pixelFormat:'rgba-float16'},expected=source.context.getImageData(0,0,8,4,options);reference.context.putImageData(expected,0,0);native.context.drawImage(source.canvas,0,0,8,4,0,0,8,4);
      const a=reference.context.getImageData(0,0,8,4,options).data,b=native.context.getImageData(0,0,8,4,options).data;
      supported=a instanceof root.Float16Array&&b instanceof root.Float16Array&&a.length===b.length&&!a.some((v,i)=>!Object.is(v,b[i])||!Object.is(v,expected.data[i]));
    }catch{}finally{for(const canvas of canvases)canvas.width=canvas.height=1;}
    if(context.isContextLost?.())throw Error(t('hdr.presentation.workLost', null, '작업 표면을 잃었습니다.'));return supported;
  }
  function copyOnlyCapable(reader,image,context){
    const target=context.getContextAttributes();
    const canvases=[];let supported=false;
    try{
      if(typeof target.willReadFrequently!=='boolean')return false;
      const make=(space,read,working=false)=>{const canvas=reader.makeCanvas(8,4);canvases.push(canvas);const ctx=canvas.getContext('2d',{colorSpace:space,colorType:'float16',willReadFrequently:read,...(working?{alpha:target.alpha,desynchronized:target.desynchronized,toneMapping:{mode:'extended'}}:{})}),a=ctx?.getContextAttributes();if(a?.colorSpace!==space||a?.colorType!=='float16'||a?.willReadFrequently!==read)throw Error(t('hdr.presentation.copyPolicyError', null, 'Copy surface policy unavailable'));if(working&&(a.alpha!==target.alpha||a.desynchronized!==target.desynchronized||a.toneMapping?.mode!==target.toneMapping?.mode))throw Error(t('hdr.presentation.copyTargetError', null, 'Copy target policy differs'));return{canvas,context:ctx};};
      const seed=make(reader.colorSpace,true),legacy=make(reader.colorSpace,true),copy=make(reader.colorSpace,false),reference=make('srgb',target.willReadFrequently,true),native=make('srgb',target.willReadFrequently,true),values=new root.Float16Array(128),colors=[[-.25,.125,1.5],[2,4,-1],[16,.5,.01],[1,0,0],[0,1,0],[0,0,1],[.18,.18,.18],[0,0,0]];
      for(let i=0;i<32;i++)values.set([...colors[i%8],1],i*4);seed.context.putImageData(new root.ImageData(values,8,4,{colorSpace:reader.colorSpace,pixelFormat:'rgba-float16'}),0,0);
      const compare=(input,x,y,w,h,signed)=>{for(const s of [legacy,copy,reference,native]){s.canvas.width=w;s.canvas.height=h;}legacy.context.drawImage(input,x,y,w,h,0,0,w,h);copy.context.drawImage(input,x,y,w,h,0,0,w,h);reference.context.drawImage(legacy.canvas,0,0,w,h,0,0,w,h);native.context.drawImage(copy.canvas,0,0,w,h,0,0,w,h);const opts={colorSpace:'srgb',pixelFormat:'rgba-float16'},a=reference.context.getImageData(0,0,w,h,opts).data,b=native.context.getImageData(0,0,w,h,opts).data;return a instanceof root.Float16Array&&b instanceof root.Float16Array&&a.length===b.length&&!a.some((v,i)=>!Object.is(v,b[i]))&&(!signed||Math.min(...a)<0&&Math.max(...a)>1);};
      const w=Math.min(8,reader.width),h=Math.min(4,reader.height);supported=w>0&&h>0&&compare(seed.canvas,0,0,8,4,true)&&compare(image,Math.floor((reader.width-w)/2),Math.floor((reader.height-h)/2),w,h,false);
    }catch{}finally{for(const canvas of canvases)canvas.width=canvas.height=1;}return supported;
  }
  function copyOpaqueWorking(reader,image,context){
    const source=opaqueSources.get(image),attrs=context.getContextAttributes();
    if(!source||source.src!==(image.currentSrc||image.src)||source.width!==image.naturalWidth||source.height!==image.naturalHeight||!reader.floating||attrs.colorSpace!=='srgb'||attrs.colorType!=='float16'||!nativeCopyCapable(reader,context))return false;
    const width=reader.width,height=reader.height,rows=Math.min(8*reader.rows(width),Math.floor(64*1024*1024/(width*8)));if(rows<1)return false;
    let canvas=reader.canvas,drawing=reader.context,owned;
    if(copyOnlyCapable(reader,image,context)){
      let candidate;try{candidate=reader.makeCanvas(width,Math.min(rows,height));const ctx=candidate.getContext('2d',{colorSpace:reader.colorSpace,colorType:'float16',willReadFrequently:false}),a=ctx?.getContextAttributes();if(a?.colorSpace===reader.colorSpace&&a?.colorType==='float16'&&a?.willReadFrequently===false&&!ctx.isContextLost?.()){owned=canvas=candidate;drawing=ctx;}}catch{}finally{if(candidate&&!owned)candidate.width=candidate.height=1;}
    }
    try{for(let y=0;y<height;y+=rows){const count=Math.min(rows,height-y);if(!owned||y){canvas.width=width;canvas.height=count;}drawing.drawImage(image,0,y,width,count,0,0,width,count);if(owned&&drawing.isContextLost?.())throw Error(t('hdr.presentation.copyLost', null, '복사 표면을 잃었습니다.'));context.drawImage(canvas,0,0,width,count,0,y,width,count);if(owned&&context.isContextLost?.())throw Error(t('hdr.presentation.copyWorkLost', null, '작업 표면을 잃었습니다.'));}return true;}finally{if(owned)owned.width=owned.height=1;}
  }
  const preparedFrames = new WeakMap();
  function prepare(frame, value) {
    if(frame.processingModel==='display-copy-v1'||frame.colorContract?.processingModel==='scene-dwg-v1')throw Object.assign(Error(t('hdr.presentation.adapterError', null, 'Scene scale1 requires its matching presentation adapter')),{code:'SCENE_PRESENTATION_REQUIRED'});
    const preferences = normalizePreferences(value), key = `${preferences.gamut}:${preferences.brightness}:${preferences.previewRange||'extended'}`;
    const cached = frame.presentation?.key === key ? frame.presentation : preparedFrames.get(frame);
    if (cached?.key === key) return cached;
    const bytes = new Uint8ClampedArray(frame.data.length);
    const floats = typeof root.Float16Array === 'function' ? new root.Float16Array(frame.data.length) : null;
    for (let i = 0; i < frame.data.length; i += 4) {
      for (let c = 0; c < 3; c++) {
        const mapped = mapChannel(frame.data[i + c] / 255, preferences);
        if (floats) floats[i + c] = mapped;
        bytes[i + c] = mapped * 255;
      }
      if (floats) floats[i + 3] = frame.data[i + 3] / 255;
      bytes[i + 3] = frame.data[i + 3];
    }
    const result = {key, bytes, floats}; preparedFrames.set(frame, result); return result;
  }
  class Display {
    constructor(onChange = () => {}, preferences, environment = root) {
      this.environment=environment;
      this.preferences = normalizePreferences(preferences); this.onChange = onChange;
      this.hdrQuery = environment.matchMedia('(dynamic-range: high)');
      this.gamutQuery = environment.matchMedia('(color-gamut: p3)');
      this.update = () => onChange();
      this.hdrQuery.addEventListener('change', this.update);
      this.gamutQuery.addEventListener('change', this.update);
    }
    getPreferences() { return { ...this.preferences }; }
    dispose() { this.hdrQuery.removeEventListener?.('change',this.update);this.gamutQuery.removeEventListener?.('change',this.update); }
    diagnosticSurface(kind) {
      if(!['hdr','wcg'].includes(kind))throw Error(t('hdr.presentation.diagnosticError', null, 'Unknown display diagnostic'));
      const root=this.environment;
      const canvas=root.document.createElement('canvas');canvas.width=2;canvas.height=1;
      const evidence={kind,hdrMedia:this.hdrQuery.matches,p3Media:this.gamutQuery.matches,attributes:null,probe:false};
      let context;
      try {
        // A diagnostic never inherits the normal photo renderer's SDR fallback.
        context=canvas.getContext('2d',{colorSpace:kind==='hdr'?'srgb':'display-p3',colorType:kind==='hdr'?'float16':'unorm8',toneMapping:{mode:kind==='hdr'?'extended':'standard'}});
        if(!context)throw Error(t('hdr.presentation.canvasError', null, '진단용 캔버스를 만들 수 없습니다.'));
        evidence.attributes=context.getContextAttributes();this.recordConfiguration(canvas,context);
        const a=evidence.attributes;
        if(kind==='hdr'){
          if(a.colorSpace!=='srgb'||a.colorType!=='float16'||a.toneMapping?.mode!=='extended'||typeof root.Float16Array!=='function')throw Error(t('hdr.presentation.hdrPathError', null, 'HDR 확장 출력 경로를 만들 수 없습니다.'));
          const pixels=new root.Float16Array([1.15,1.15,1.15,1,1.5,1.5,1.5,1]);
          context.putImageData(new root.ImageData(pixels,2,1,{colorSpace:'srgb',pixelFormat:'rgba-float16'}),0,0);
          const read=context.getImageData(0,0,2,1,{colorSpace:'srgb',pixelFormat:'rgba-float16'});
          evidence.probe=read.data instanceof root.Float16Array&&read.data[0]>1.1&&read.data[4]>1.4&&read.data[4]-read.data[0]>.2;
          if(!evidence.probe)throw Error(t('hdr.presentation.bufferError', null, 'SDR 백색을 넘는 시험값이 출력 버퍼에 유지되지 않습니다.'));
          if(!evidence.hdrMedia)throw Error(t('hdr.presentation.hdrMissing', null, '이 창에서 HDR 표시 능력이 감지되지 않았습니다.'));
        }else{
          if(a.colorSpace!=='display-p3')throw Error(t('hdr.presentation.gamutError', null, 'Display P3 출력 경로가 없습니다.'));
          context.putImageData(new root.ImageData(new Uint8ClampedArray([255,0,0,255,243,0,0,255]),2,1,{colorSpace:'display-p3'}),0,0);
          const wide=context.getImageData(0,0,2,1,{colorSpace:'display-p3'}).data,narrow=context.getImageData(0,0,2,1,{colorSpace:'srgb'}).data;
          // Both reds must collapse to the SAME sRGB pixel, while P3 retains
          // their distinction. Otherwise ordinary RGB contrast could pass.
          evidence.probe=wide[0]-wide[4]>=10&&[0,1,2,3].every(c=>narrow[c]===narrow[c+4])&&narrow[0]===255&&narrow[1]===0&&narrow[2]===0;
          if(!evidence.probe)throw Error(t('hdr.presentation.testError', null, '광색역 전용 시험색을 검증할 수 없습니다.'));
          if(!evidence.p3Media)throw Error(t('hdr.presentation.p3Missing', null, '이 창에서 Display P3 표시 능력이 감지되지 않았습니다.'));
        }
        context.clearRect(0,0,2,1);
        return {available:true,reason:'',canvas,context,evidence};
      }catch(error){canvas.width=canvas.height=1;return {available:false,reason:error.message,canvas:null,context:null,evidence};}
    }
    setPreferences(value) { this.preferences = normalizePreferences(value); this.onChange(); }
    recordConfiguration(canvas, context) {
      const actual = context.getContextAttributes();
      canvas.dataset.colorType = actual.colorType || 'unorm8';
      canvas.dataset.colorSpace = actual.colorSpace || 'srgb';
      canvas.dataset.toneMapping = actual.toneMapping?.mode || 'standard';
      canvas.dataset.hdrCapable = String(this.hdrQuery.matches);
      canvas.dataset.osHdrActive = 'unknown';
    }
    decode(image, size = {}) {
      const sourceWidth=image.naturalWidth,sourceHeight=image.naturalHeight;
      const width=Math.max(1,Math.min(sourceWidth,Math.floor(size.width||sourceWidth))),height=Math.max(1,Math.min(sourceHeight,Math.floor(size.height||sourceHeight)));
      const reader=new RasterReader(image,()=>root.document.createElement('canvas')),decodeColorSpace=reader.colorSpace;
      let working,reduced;
      try{
        reader.beginRowScan();
        const floating=reader.floating,factor=floating?255:1,rows=reader.rows(sourceWidth);
        if(width===sourceWidth&&height===sourceHeight){
          const data=floating?new Float32Array(width*height*4):new Uint8ClampedArray(width*height*4);
          for(let y=0;y<height;y+=rows){const band=reader.read(0,y,width,Math.min(rows,height-y)).data,offset=y*width*4;for(let i=0;i<band.length;i++)data[offset+i]=band[i]*factor;}
          return {width,height,data,decodeColorSpace};
        }
        // Preserve the wide-primary checkpoint, then filter the full working-sRGB surface.
        working=reader.makeCanvas(sourceWidth,sourceHeight);
        const workingContext=context2D(working,{colorSpace:'srgb',colorType:floating?'float16':'unorm8',toneMapping:{mode:'extended'}});
        let opaque=true;const fullAlpha=floating?1:255;
        if(!copyOpaqueWorking(reader,image,workingContext))for(let y=0;y<sourceHeight;y+=rows){const band=reader.read(0,y,sourceWidth,Math.min(rows,sourceHeight-y));if(opaque)for(let i=3;i<band.data.length;i+=4)if(band.data[i]!==fullAlpha){opaque=false;break;}workingContext.putImageData(band,0,y);}
        if(workingContext.isContextLost?.())throw Error(t('hdr.presentation.renderLost', null, '작업 표면을 잃었습니다.'));
        reader.close();reduced=reader.makeCanvas(width,height);
        const reducedContext=context2D(reduced,{colorSpace:'srgb',colorType:floating?'float16':'unorm8',toneMapping:{mode:'extended'},willReadFrequently:true});
        reducedContext.imageSmoothingEnabled=true;reducedContext.imageSmoothingQuality='high';reducedContext.drawImage(working,0,0,width,height);working.width=working.height=1;
        const pixels=reducedContext.getImageData(0,0,width,height,{colorSpace:'srgb',...(floating?{pixelFormat:'rgba-float16'}:{})});
        if(typeof root.Float16Array==='function'&&pixels.data instanceof root.Float16Array){const data=new Float32Array(pixels.data.length);for(let i=0;i<data.length;i++)data[i]=opaque&&i%4===3?255:pixels.data[i]*255;return {width,height,data,decodeColorSpace};}
        if(opaque)for(let i=3;i<pixels.data.length;i+=4)pixels.data[i]=255;
        return {width,height,data:pixels.data,decodeColorSpace};
      }finally{reader.close();if(working)working.width=working.height=1;if(reduced)reduced.width=reduced.height=1;}
    }
    paint(canvas, frame) {
      canvas.width = frame.width; canvas.height = frame.height;
      const preferences = normalizePreferences(this.renderPreferences?.()||this.preferences);
      const request=D.surface(preferences,this.environment);
      const context = context2D(canvas, { colorSpace: request.colorSpace, colorType: 'float16', toneMapping: { mode: toneMappingMode(preferences, this.hdrQuery.matches||preferences.mappingParameters?.native?.hdrSignal===true) } });
      const actualSpace=context.getContextAttributes().colorSpace||'srgb';
      if(!['srgb','display-p3'].includes(actualSpace))throw Error(t('hdr.presentation.colorError', null, '알 수 없는 실제 Canvas 색공간입니다.'));
      // Convert wide output before final surface quantization; prepared bytes
      // cannot carry colors that are outside sRGB but inside Display P3.
      const mapped=preferences.mappingParameters||M.parameters(preferences),useMapping=!!preferences.previewRange||preferences.mapping.method!=='system';
      const prepared=!useMapping&&actualSpace==='srgb'?prepare(frame,preferences):null;
      const source=prepared?(prepared.floats||prepared.bytes):frame.data,scale=prepared?.floats?1:255;
      const values=typeof root.Float16Array==='function'?new root.Float16Array(source.length):null,bytes=new Uint8ClampedArray(source.length);
      const convert=D.surfaceConverter(preferences,actualSpace);
      for(let i=0;i<source.length;i+=4){let rgb=convert([0,1,2].map(c=>prepared?source[i+c]/scale:useMapping?(preferences.gamut==='srgb'?Math.max(0,Math.min(1,source[i+c]/255)):source[i+c]/255):mapChannel(source[i+c]/255,preferences)));if(useMapping)rgb=M.map(rgb.map(v=>Math.sign(v)*(Math.abs(v)<=.04045?Math.abs(v)/12.92:((Math.abs(v)+.055)/1.055)**2.4)),mapped).map(v=>Math.sign(v)*(Math.abs(v)<=.0031308?12.92*Math.abs(v):1.055*Math.abs(v)**(1/2.4)-.055));for(let c=0;c<3;c++){if(values)values[i+c]=rgb[c];bytes[i+c]=rgb[c]*255;}if(values)values[i+3]=source[i+3]/scale;bytes[i+3]=source[i+3]/scale*255;}
      const floating = context.getContextAttributes().colorType === 'float16' && typeof root.Float16Array === 'function';
      let floatOutput = false;
      if (floating) {
        try {
          context.putImageData(new root.ImageData(values, frame.width, frame.height, { colorSpace: actualSpace, pixelFormat: 'rgba-float16' }), 0, 0);
          floatOutput = true;
        } catch { /* A partially implemented float API must not blank the preview. */ }
      }
      if (!floatOutput) {
        const pixels = context.createImageData(frame.width, frame.height);
        pixels.data.set(bytes);
        context.putImageData(pixels, 0, 0);
      }
      this.recordConfiguration(canvas, context);
      Object.assign(canvas.dataset,{previewRange:mapped.range,displayMapping:mapped.method,displayMappingReason:mapped.reason});
      canvas.dataset.sourcePrecision = frame.data instanceof Float32Array ? 'extended-float' : '8bit';
      canvas.dataset.outputPrecision = floatOutput ? 'float16' : '8bit-fallback';
      canvas.dataset.decodeColorSpace = frame.decodeColorSpace || 'unknown';
      canvas.dataset.outputModePreference = preferences.mode; canvas.dataset.gamutPolicy = preferences.gamut; canvas.dataset.referenceBrightness = String(preferences.brightness);
      Object.assign(canvas.dataset,{selectedDisplaySpace:request.selectedSpace,referenceColorSpace:request.referenceSpace,requestedColorSpace:request.colorSpace,displayColorBridge:request.bridge,displayColorFallback:actualSpace!==request.colorSpace?t('hdr.presentation.fallback', { space: actualSpace }, '요청 표면을 사용할 수 없어 {space}로 변환했습니다.'):'',monitorP3Media:String(request.monitorP3Media),monitorICC:'browser/OS-managed'});
      return canvas;
    }
  }
  function analysisFrame(frame) { if(frame.processingModel==='display-copy-v1'||frame.colorContract?.processingModel==='scene-dwg-v1')throw Object.assign(Error(t('hdr.presentation.analysisError', null, 'Scene requires an explicit SDR analysis conversion')),{code:'SCENE_PRESENTATION_REQUIRED'});return { width: frame.width, height: frame.height, data: new Uint8ClampedArray(frame.data) }; }
  return { Display, RasterReader, prepareRasterSource, analysisFrame, normalizePreferences, storedPreferences, toneMappingMode, mapChannel, prepare };
});
