(function(root,factory){const node=typeof module==='object'&&module.exports,api=factory(root,node?require('./scene-color.js'):root.SceneColor,node?require('./display-color.js'):root.DisplayColor);root.ScenePresentation=api;if(node)module.exports=api;})(globalThis,function(root,S,D){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const M=typeof module==='object'&&module.exports?require('./display-mapping.js'):root.DisplayMapping;
  const failure=message=>Object.assign(Error(message),{code:'SCENE_PRESENTATION_UNSUPPORTED'});
  function preferences(value={},environment={}){
    if(value.hdrMaxMultiplier!=null&&(!Number.isFinite(value.hdrMaxMultiplier)||value.hdrMaxMultiplier<1.5||value.hdrMaxMultiplier>100))throw failure(t('scene.presentation.hdr.error', null, 'HDR 최대 밝기는 SDR의 1.5~100배입니다.'));
    const brightness=Number(value.brightness??100);
    if(!Number.isFinite(brightness)||brightness<50||brightness>200)throw failure(t('scene.presentation.brightness.error', null, '표시 기준 밝기는50~200%입니다.'));
    const selection=D.surface(value.colorSpace&&!Object.hasOwn(value,'displaySpace')?{...value,displaySpace:value.colorSpace}:value,root),colorSpace=value.colorSpace||selection.colorSpace;
    if(!['srgb','display-p3'].includes(colorSpace))throw failure(t('scene.presentation.space.error', null, 'scene 표시는 sRGB/P3만 지원합니다.'));
    const hdr=environment.hdrSignal===true||value.hdrSignal===true||value.mappingParameters?.native?.hdrSignal===true||
      root.matchMedia?.('(dynamic-range: high)').matches;
    const extended=value.mode==='hdr'||value.mode==='extended'||value.mode==='auto'&&hdr;
    const previewRange=value.previewRange??(extended?'extended':'sdr');
    if(!['sdr','extended'].includes(previewRange))throw failure(t('scene.presentation.range.error', null, '알 수 없는 미리보기 범위입니다.'));
    return {colorSpace,mode:extended?'extended':'sdr',brightness,displaySpace:selection.displaySpace,displayProfile:selection.displayProfile,referenceSpace:selection.referenceSpace,monitorP3Media:selection.monitorP3Media,mapping:M.normalize(value.mapping),previewRange,analysisReferenceWhite:value.analysisReferenceWhite||1,hdrMaxMultiplier:value.hdrMaxMultiplier,mappingParameters:value.mappingParameters||M.parameters({...value,previewRange},environment)};
  }
  function matrix(value,actualSpace=value.colorSpace){return ['srgb','display-p3','auto'].includes(value.displaySpace)?S.matrix('dwg',actualSpace):D.matrix(value,S.xyz.dwg,actualSpace);}
  function display(frame,value={}){
    const p=preferences(value);
    const copy=S.presentation(frame,{...p,displayMatrix:matrix(p),displayEncode:M.encode,displayMapper:rgb=>M.map(rgb,p.mappingParameters,p.colorSpace)});Object.assign(copy.presentation,{selectedDisplaySpace:p.displaySpace,referenceColorSpace:p.referenceSpace,displayColorBridge:'reference RGB → Canvas → browser/OS monitor',previewRange:p.previewRange,displayMapping:p.mappingParameters.method,displayMappingReason:p.mappingParameters.reason});
    Object.defineProperty(copy,'retarget',{value:colorSpace=>{const next=display(frame,{...p,colorSpace});next.presentation.requestedColorSpace=copy.presentation.requestedColorSpace||p.colorSpace;return next;}});return copy;
  }
  // DisplayMapping.inGamut specialized for the extended sRGB reference.
  // Keep the same f32 rounding points, with one scratch triple per scan.
  const f=Math.fround;
  const product=(a,b)=>f(f(a)*f(b)),inverse=x=>f(1/x);
  const sRGB=[.212639006,.715168679,.072192315];
  // Below half the smallest binary16 subnormal there is room to ease
  // into the face without changing representable positive shadow detail.
  const face=2**-25,maxFloat=3.4028234663852886e38;
  function mapReference(rgb){
    const min=Math.min(rgb[0],rgb[1],rgb[2]),max=Math.max(rgb[0],rgb[1],rgb[2]);
    if(max<=0)return rgb.fill(0);
    if(min>=face||min===0)return rgb;
    if(max<1e-30)return rgb; // clamped at encode
    // Scale extreme signed inputs before adding the neutral offset.
    const magnitude=Math.max(max,-min),scale=magnitude>1e30?Math.max(2**32,magnitude/maxFloat*2**32):1;
    const low=f(min/scale),high=f(max/scale);
    const l=sRGB;
    const r=f(rgb[0]/scale),g=f(rgb[1]/scale),b=f(rgb[2]/scale);
    const rg=f(product(r,l[0])+product(g,l[1]));
    let y=Math.max(0,f(rg+product(b,l[2])));
    // Ease the minimum onto the face with zero slope from both sides.
    // Keep neutral shadows and the rest of the positive cube exact.
    let offset;
    if(low>0){
      const width=Math.min(face,f(.125*y));
      if(low>=width)return;
      const t=f(1-f(low*inverse(width)));
      offset=f(f(-low*t)*t);
    }else{
      const toe=Math.min(f(.00075/scale),high,-low);
      if(y<2*toe)y=toe<1e-30?toe:f(toe+f(f(y*y)*inverse(4*toe)));
      const t=f(-low*inverse(f(y-low)));
      offset=f(-low+f(f(-.25*low)*t));
    }
    const k=f(y*inverse(f(y+offset)));
    rgb[0]=Math.max(0,f(f(r+offset)*k))*scale;
    rgb[1]=Math.max(0,f(f(g+offset)*k))*scale;
    rgb[2]=Math.max(0,f(f(b+offset)*k))*scale;
  }

  function row(m,r,g,b){return f(f(f(m[0]*r)+f(m[1]*g))+f(m[2]*b));}
  function referenceByte(v){
    if(!Number.isFinite(v))throw Object.assign(Error('Nonfinite presentation'),{code:'NONFINITE_SCENE'});
    return v<=0?0:v>=1?255:f(M.encode(v))*255;
  }
  function floatToClampedBytes(src,dst){
    const n=src.length;
    const out=dst||new Uint8ClampedArray(n);
    for(let i=0;i<n;i++)out[i]=src[i]*255;
    return out;
  }
  function extendedAnalysis(frame,value,owned=false){
    const mappingParameters=M.parameters({brightness:100,previewRange:'extended',renderTransform:value.renderTransform??value.mappingParameters?.renderTransform});
    preferences({...value,displaySpace:'srgb',displayProfile:null,colorSpace:'srgb',mode:'sdr',mapping:undefined,mappingParameters});
    const {storage}=S.assertFrame(frame),{width,height}=frame;
    const data=new Uint8ClampedArray(frame.data.length),half=storage==='f16';
    const pixels=half?new Float32Array(data.length):owned?frame.data:frame.data.slice();
    const sdrWhite=value.analysisReferenceWhite||1,hdrMaxMultiplier=value.hdrMaxMultiplier??S.curves.decodeDouble(1);
    const sceneAnalysis={data:pixels,sdrWhite,hdrMaxMultiplier,maximum:sdrWhite*hdrMaxMultiplier};
    const analysisOf={processingModel:S.model,sourceKey:frame.sourceKey||S.sourceKey(frame.colorContract),colorSpace:'srgb',transfer:'srgb',mode:'hdr-tools',brightness:100,workingSpace:'scene-linear-dwg',displayMapping:'excluded'};
    const matrix=S.matrix('dwg','srgb').map(r=>r.map(f)),rgb=new Float64Array(3);
    function convert(start,end){
      for(let i=start;i<end;i+=4){
        if(half)for(let j=i;j<i+4;j++)pixels[j]=S.fromHalf(frame.data[j]);
        const r=pixels[i],g=pixels[i+1],b=pixels[i+2],alpha=pixels[i+3];
        if(r===g&&g===b){rgb[0]=r;rgb[1]=g;rgb[2]=b;}
        else{
          rgb[0]=row(matrix[0],r,g,b);
          rgb[1]=row(matrix[1],r,g,b);
          rgb[2]=row(matrix[2],r,g,b);
        }
        if(mappingParameters.renderTransform!=='clip')mapReference(rgb);
        data[i]=referenceByte(rgb[0]);data[i+1]=referenceByte(rgb[1]);data[i+2]=referenceByte(rgb[2]);
        if(!(alpha>=0&&alpha<=1))throw Object.assign(Error('Invalid scene alpha'),{code:'NONFINITE_SCENE'});
        data[i+3]=alpha*255;
      }
    }
    return {convert,result:{width,height,data,sceneAnalysis,analysisOf}};
  }
  async function workerAnalysis(frame,value,checkpoint,owned=true){
    const {convert,result}=extendedAnalysis(frame,value,owned);
    for(let start=0;start<result.data.length;start+=8192){
      convert(start,Math.min(start+8192,result.data.length));
      await checkpoint();
    }
    return result;
  }
  function analysis(frame,value={}){
    if(value.previewRange==='extended'){
      const {convert,result}=extendedAnalysis(frame,value);
      convert(0,result.data.length);
      return result;
    }
    const copy=display(frame,{...value,displaySpace:'srgb',displayProfile:null,colorSpace:'srgb',mode:'sdr',mapping:undefined,mappingParameters:M.parameters({brightness:100,previewRange:value.previewRange??'sdr',renderTransform:value.renderTransform??value.mappingParameters?.renderTransform})});
    return {width:copy.width,height:copy.height,data:floatToClampedBytes(copy.data),analysisOf:{processingModel:S.model,sourceKey:copy.presentation.sourceKey,colorSpace:'srgb',transfer:'srgb',mode:'sdr',brightness:100,workingSpace:'srgb',displayMapping:'excluded'}};
  }
  function assertCopy(copy){const p=copy?.presentation;if(copy?.processingModel!=='display-copy-v1'||p?.version!==1||p.rgbScale!==1||p.alphaScale!==1||p.transfer!=='srgb-signed'||!['srgb','display-p3'].includes(p.colorSpace)||!(copy.data instanceof Float32Array))throw failure(t('scene.presentation.scale.error', null, 'scale1 display copy가 필요합니다.'));return p;}
  function surface(canvas,value){
    const p=preferences(value);let ctx;try{ctx=canvas.getContext('2d',{colorSpace:p.colorSpace,colorType:'float16',toneMapping:{mode:p.mode==='extended'?'extended':'standard'}});}catch{}
    try{ctx ||= canvas.getContext('2d',{colorSpace:p.colorSpace});}catch{}
    try{ctx ||= canvas.getContext('2d',{colorSpace:'srgb',colorType:'float16',toneMapping:{mode:p.mode==='extended'?'extended':'standard'}});}catch{}ctx ||= canvas.getContext('2d',{colorSpace:'srgb'});
    const actual=ctx?.getContextAttributes();if(!['srgb','display-p3'].includes(actual?.colorSpace))throw failure(t('scene.presentation.canvas.error', null, '실제canvas색역을 확인하지 못했습니다.'));
    return {ctx,actual,preferences:p};
  }
  function paintFrame(canvas,frame,value){
    const target=surface(canvas,value),copy=display(frame,{...target.preferences,colorSpace:target.actual.colorSpace});
    copy.presentation.requestedColorSpace=target.preferences.colorSpace;return paint(canvas,copy);
  }
  function paint(canvas,copy,retargeted=false,packedCache=null,options=null){
    const p=assertCopy(copy);canvas.width=copy.width;canvas.height=copy.height;
    const {ctx,actual}=surface(canvas,p);let data=copy.data;
    if(actual.colorSpace!==p.colorSpace){
      if(copy.retarget&&!retargeted)return paint(canvas,copy.retarget(actual.colorSpace),true,null,options);
      if(p.displayMapping||p.previewRange)throw Object.assign(failure(t('scene.presentation.remap.error', null, '실제 출력 색공간에서 표시 매핑을 다시 계산해야 합니다.')),{actualColorSpace:actual.colorSpace});
      // Compatibility for pre-mapping linear display copies.
      const convert=D.converter(p.colorSpace,actual.colorSpace);data=new Float32Array(copy.data.length);for(let i=0;i<data.length;i+=4){data.set(convert(Array.from(copy.data.subarray(i,i+3))),i);data[i+3]=copy.data[i+3];}
    }
    const copyRef=data;
    const matchPacked=(slot)=>Boolean(slot?.imageData&&slot.copyRef===copyRef&&slot.width===copy.width&&slot.height===copy.height&&slot.colorSpace===actual.colorSpace);
    const storePacked=(kind,imageData)=>{
      if(!packedCache)return;
      const prevBytes=packedCache[kind]?.imageData?.data?.byteLength||0;
      const nextBytes=imageData?.data?.byteLength||0;
      packedCache[kind]={imageData,copyRef,width:copy.width,height:copy.height,colorSpace:actual.colorSpace};
      if(nextBytes!==prevBytes)packedCache.onBytesChanged?.(nextBytes-prevBytes);
    };
    let floating=false;
    if(actual.colorType==='float16'&&typeof root.Float16Array==='function'){
      if(matchPacked(packedCache?.float16)){
        try{ctx.putImageData(packedCache.float16.imageData,0,0);floating=true;}catch{}
      }else{
        let fitsHalf=true;
        for(let i=0,n=data.length;i<n;i++){
          const v=data[i];
          if(!Number.isFinite(v)||v>65504||v<-65504){fitsHalf=false;break;}
        }
        if(fitsHalf)try{
          const half=new root.Float16Array(data.length);
          half.set(data);
          const img=new root.ImageData(half,copy.width,copy.height,{colorSpace:actual.colorSpace,pixelFormat:'rgba-float16'});
          ctx.putImageData(img,0,0);
          storePacked('float16',img);
          floating=true;
        }catch{}
      }
    }
    if(!floating){
      if(matchPacked(packedCache?.rgba8)){
        ctx.putImageData(packedCache.rgba8.imageData,0,0);
      }else{
        const pixels=ctx.createImageData(copy.width,copy.height);
        floatToClampedBytes(data,pixels.data);
        ctx.putImageData(pixels,0,0);
        storePacked('rgba8',pixels);
      }
    }
    const requestedColorSpace=options?.requestedColorSpace||p.requestedColorSpace||p.colorSpace;
    Object.assign(canvas.dataset,{processingModel:S.model,presentationModel:'display-copy-v1',rgbScale:'1',colorSpace:actual.colorSpace,requestedColorSpace,selectedDisplaySpace:p.selectedDisplaySpace||p.colorSpace,referenceColorSpace:p.referenceColorSpace||p.colorSpace,displayColorBridge:p.displayColorBridge||'',displayColorFallback:actual.colorSpace!==requestedColorSpace?t('scene.presentation.fallback.message', { space: actual.colorSpace }, '요청 표면을 사용할 수 없어 {space}로 변환했습니다.'):'',outputPrecision:floating?'float16':'8bit-fallback',toneMapping:floating&&actual.toneMapping?.mode==='extended'?'extended':'standard',requestedToneMapping:p.mode,osHdrActive:'unknown',previewRange:p.previewRange||'extended',displayMapping:p.displayMapping||'system',displayMappingReason:p.displayMappingReason||'',monitorICC:'browser/OS-managed'});return canvas;
  }

  // =========================================================================
  // L0 Exact Presentation Cache Integration
  // Keyed strictly on (sourceKey, immutable frame revision/region, settingsFingerprint, displayContract).
  // =========================================================================
  function resolvePreviewCacheApi(){
    if(root.PreviewCache)return root.PreviewCache;
    if(root.PhotoPreviewCache)return root.PhotoPreviewCache;
    if(typeof module==='object'&&module.exports){
      try{return require('./preview-cache.js');}catch{}
    }
    return null;
  }
  function getPresentationCache(explicit){
    if(explicit)return explicit;
    return resolvePreviewCacheApi()?.presentationCache||null;
  }
  function normalizeBounds(rect){
    if(!rect||typeof rect!=='object')return null;
    return {
      x:rect.x??null,
      y:rect.y??null,
      width:rect.width??null,
      height:rect.height??null,
    };
  }
  function extractFrameRevision(frameOrSourceKey,viewport={}){
    if(typeof frameOrSourceKey==='string'){
      return viewport.revision??viewport.contentKey??viewport.contentDigest??null;
    }
    if(!frameOrSourceKey||typeof frameOrSourceKey!=='object')return null;
    const rev=frameOrSourceKey.revision??frameOrSourceKey.contentKey??frameOrSourceKey.contentDigest??
      viewport.revision??viewport.contentKey??viewport.contentDigest??null;
    return rev!==null&&rev!==undefined&&rev!==''?rev:null;
  }
  function displayContractFor(value={},viewport={}){
    const p=preferences(value);
    return {
      colorSpace:p.colorSpace,
      mode:p.mode,
      previewRange:p.previewRange,
      brightness:p.brightness,
      displaySpace:p.displaySpace,
      referenceSpace:p.referenceSpace,
      hdrMaxMultiplier:p.hdrMaxMultiplier??null,
      mapping:p.mapping,
      mappingParameters:p.mappingParameters,
      width:viewport.width??null,
      height:viewport.height??null,
      region:normalizeBounds(viewport.region),
      crop:normalizeBounds(viewport.crop),
      contentRegion:normalizeBounds(viewport.contentRegion),
      frameRevision:viewport.frameRevision??null,
      dpr:viewport.dpr??null,
      deviceGeneration:viewport.deviceGeneration??0,
    };
  }
  function presentationKey(frameOrSourceKey,settings=[],value={},viewport={}){
    const isObj=typeof frameOrSourceKey==='object'&&frameOrSourceKey!==null;
    const sourceKey=typeof frameOrSourceKey==='string'
      ? frameOrSourceKey
      : (frameOrSourceKey?.sourceKey || (frameOrSourceKey?.colorContract ? S.sourceKey(frameOrSourceKey.colorContract) : ''));
    if(!sourceKey)throw failure('L0 presentation cache requires sourceKey');
    const frameRevision=extractFrameRevision(frameOrSourceKey,viewport);
    const grid=isObj
      ? {
          width:frameOrSourceKey.width??viewport.width??null,
          height:frameOrSourceKey.height??viewport.height??null,
          region:frameOrSourceKey.region??viewport.region??null,
          crop:frameOrSourceKey.crop??viewport.crop??null,
          contentRegion:frameOrSourceKey.contentRegion??viewport.contentRegion??null,
          frameRevision,
        }
      : {
          width:viewport.width??null,
          height:viewport.height??null,
          region:viewport.region??null,
          crop:viewport.crop??null,
          contentRegion:viewport.contentRegion??null,
          frameRevision,
        };
    const contract=displayContractFor(value,{...viewport,...grid});
    const cacheApi=resolvePreviewCacheApi();
    if(!cacheApi?.canonicalFingerprint||!cacheApi?.PresentationCache){
      return null;
    }
    const settingsFingerprint=cacheApi.canonicalFingerprint(settings);
    const descriptor={sourceKey,settingsFingerprint,displayContract:contract};
    const key=cacheApi.PresentationCache.buildKey(descriptor);
    return {key,sourceKey,settingsFingerprint,displayContract:contract,frameRevision};
  }
  function cachedDisplay(frame,value={},{cache,settings=[],viewport={}}={}){
    const store=getPresentationCache(cache);
    const p=preferences(value);
    const frameRevision=extractFrameRevision(frame,viewport);
    // Require explicit immutable frame revision/content identity to admit/hit L0;
    // unversioned frames bypass L0 cleanly so in-place pixel mutations or ambiguous crops never return stale pixels.
    if(!store||frameRevision===null){
      const copy=display(frame,p);
      return {copy,packedCache:null,tier:'bypass',key:null};
    }
    const keyObj=presentationKey(frame,settings,p,viewport);
    if(!keyObj){
      const copy=display(frame,p);
      return {copy,packedCache:null,tier:'bypass',key:null};
    }
    const hit=store.acquire(keyObj);
    if(hit){
      try{
        if(hit.displayCopy)return {copy:hit.displayCopy,packedCache:hit.metadata?.packedCache||null,tier:'l0-presentation',key:keyObj.key};
      }finally{hit.release();}
    }
    const copy=display(frame,p);
    let admittedEntry=null;
    const packedCache={
      onBytesChanged(delta){
        if(!admittedEntry||admittedEntry.disposed)return;
        store.adjustEntryBytes?.(admittedEntry,delta);
      },
    };
    store.admit(keyObj,{
      sourceKey:keyObj.sourceKey,
      displayContract:keyObj.displayContract,
      displayCopy:copy,
      metadata:{packedCache},
      bytes:copy.data.byteLength,
      onAdmit(entry){admittedEntry=entry;},
    });
    return {copy,packedCache,tier:'computed',key:keyObj.key};
  }
  function paintFrameCached(canvas,frame,value={},{cache,settings=[],viewport={}}={}){
    const target=surface(canvas,value);
    const effective={...target.preferences,colorSpace:target.actual.colorSpace};
    const {copy,packedCache,tier,key}=cachedDisplay(frame,effective,{cache,settings,viewport});
    // Never mutate cached copy.presentation metadata; pass requestedColorSpace via paint options.
    paint(canvas,copy,false,packedCache,{requestedColorSpace:target.preferences.colorSpace});
    canvas.dataset.presentationCacheTier=tier;
    return {canvas,tier,key};
  }

  function thumbnail(frame){
    S.assertFrame(frame);const ratio=Math.min(1,240/Math.max(frame.width,frame.height)),width=Math.max(1,Math.round(frame.width*ratio)),height=Math.max(1,Math.round(frame.height*ratio)),data=new Float32Array(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=(Math.min(frame.height-1,Math.floor(y/ratio))*frame.width+Math.min(frame.width-1,Math.floor(x/ratio)))*4;for(let k=0;k<4;k++)data[(y*width+x)*4+k]=frame.colorContract.storage==='f16'?S.fromHalf(frame.data[i+k]):frame.data[i+k];}
    return display({...frame,width,height,data,colorContract:{...frame.colorContract,storage:'f32'}},{colorSpace:'srgb',mode:'sdr'});
  }
  return {
    preferences,matrix,display,analysis,workerAnalysis,surface,paintFrame,paint,assertCopy,thumbnail,
    displayContractFor,presentationKey,cachedDisplay,paintFrameCached,
  };
});
