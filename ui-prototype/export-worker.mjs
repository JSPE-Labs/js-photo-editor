import './ai-mask.js';
import './color-engine.js';
import './preview-cache.js';
import './viewport-preview.js';
import './viewport-tiles.js';
import './raw-region-provider.js';
import './export-color.js';
import {assertSceneExport,connectSourcePort,verifyLegacyNRSource,finishRaster} from './export-engine.mjs';
import {renderPixels} from './export-render.mjs';
import {renderScenePixels} from './scene-export.mjs';
import {encode,exportLimitsFor,assertExportLimits,defaultRuntimeExportBudgetBytes} from './export-codecs.mjs';
import {extractMetadata,outputMetadata} from './export-metadata.mjs';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};

function linearMetadataWarning(request,metadata){
  if(request.color?.mode!=='linear'||!['exif','gps','xmp','iptc'].some(key=>request.metadata[key]))return;
  metadata.warnings.push(request.format==='dng'?t('export.worker.dngWarning', null, 'DNG는 색역과 선택한 카메라 제조사·모델만 기록합니다.'):t('export.worker.exrWarning', null, 'OpenEXR은 색역·기준 백색을 기록하며 EXIF/GPS/XMP/IPTC 원문은 제외합니다.'));
}

const hasGeometricTransform=settings=>Array.isArray(settings)&&settings.some(s=>Boolean(s?.crop||s?.optics));

function computeFitDims(srcW,srcH,resize){
  const {width,height}=resize;
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>0))throw Error(t('export.worker.dimensionsError', null, '출력 크기가 올바르지 않습니다.'));
  const scale=Math.min(1,width/srcW,height/srcH);
  if(scale===1)return {scale:1,width:srcW,height:srcH};
  return {scale,width:Math.max(1,Math.round(srcW*scale)),height:Math.max(1,Math.round(srcH*scale))};
}

function shouldReleaseBitmapEagerly(srcW,srcH,dstW,dstH,runtimeBudgetBytes){
  const budgetBytes=Number.isFinite(runtimeBudgetBytes)&&runtimeBudgetBytes>0
    ?runtimeBudgetBytes:defaultRuntimeExportBudgetBytes();
  return srcW*srcH*4+dstW*dstH*4>Math.floor(budgetBytes*0.5);
}

function scaleRasterExact(source,w,h,options={}){
  if(w===source.width&&h===source.height)return source;
  if(options.allowMaterialize!==false&&typeof source.materializeScale==='function'){
    const materialized=source.materializeScale(w,h,{
      runtimeBudgetBytes:options.runtimeBudgetBytes,
      exclusive:Boolean(options.exclusive),
    });
    if(materialized)return materialized;
  }
  const sx=source.width/w,sy=source.height/h;
  const scaled=region=>({x:region.x*sx,y:region.y*sy,width:region.width*sx,height:region.height*sy});
  return {...source,width:w,height:h,dispose:()=>source.dispose?.(),readRegion(region,columns,rows,readOptions){
    return source.readRegion(scaled(region),columns,rows,readOptions?.contentRegion?{...readOptions,contentRegion:scaled(readOptions.contentRegion)}:readOptions);
  }};
}

// An explicit bounding box scales the entire raster before the existing
// normalized edit chain. Unresized exports still use native dimensions.
export function fitRaster(source,resize,options={}){
  if(resize===undefined)return source;
  const {scale,width:w,height:h}=computeFitDims(source.width,source.height,resize);
  if(scale===1)return source;
  return scaleRasterExact(source,w,h,options);
}

// Compute the target from the edited crop. Enforce real codec & runtime
// memory limits against final post-crop/post-resize dimensions, and downscale
// oversized originals at provider level ONLY when the unresized intermediate
// exceeds limits, without undershooting target dimensions.
export function planOutput(source,settings,request){
  const {width,height}=ViewportPreview.dimensions(source.width,source.height,settings).at(-1);
  const bits=['jpeg','webp'].includes(request.format)?8:(request.options?.bitDepth??8);
  const colorMode=request.color?.mode||'sdr';
  const spec={format:request.format,bits,colorMode,streaming:Boolean(request.streaming),runtimeBudgetBytes:request.runtimeBudgetBytes};
  if(!request.resizeEnabled){
    assertExportLimits({...spec,width,height});
    return {source};
  }
  const target=ExportSettings.dimensions(width,height,request);
  assertExportLimits({...spec,width:target[0],height:target[1]});
  const intermediate=exportLimitsFor({...spec,width,height});
  if(!intermediate.ok){
    const targetScale=Math.max(target[0]/width,target[1]/height);
    const rawScale=Math.min(
      Math.sqrt(intermediate.maxPixels/(width*height)),
      intermediate.maxAxis/Math.max(width,height)
    );
    const scale=Math.min(1,Math.max(targetScale,Math.min(rawScale,2*targetScale)));
    if(scale<1){
      const minSrcW=Math.min(source.width,Math.max(1,Math.ceil(source.width*(target[0]/width))));
      const minSrcH=Math.min(source.height,Math.max(1,Math.ceil(source.height*(target[1]/height))));
      const rw=Math.min(source.width,Math.max(minSrcW,Math.ceil(source.width*scale)));
      const rh=Math.min(source.height,Math.max(minSrcH,Math.ceil(source.height*scale)));
      let cand=computeFitDims(source.width,source.height,{width:rw,height:rh});
      let dims=ViewportPreview.dimensions(cand.width,cand.height,settings).at(-1);
      // Verify the reduced post-crop dimensions actually satisfy exportLimitsFor.
      if(!exportLimitsFor({...spec,width:dims.width,height:dims.height}).ok){
        const exactW=Math.min(source.width,Math.max(1,Math.ceil(source.width*(target[0]/width))));
        const exactH=Math.min(source.height,Math.max(1,Math.ceil(source.height*(target[1]/height))));
        const exact=computeFitDims(source.width,source.height,{width:exactW,height:exactH});
        const exactDims=ViewportPreview.dimensions(exact.width,exact.height,settings).at(-1);
        if(exportLimitsFor({...spec,width:exactDims.width,height:exactDims.height}).ok){
          cand=exact;dims=exactDims;
        }else{
          for(let step=0;step<8;step++){
            const shrink=Math.min(
              Math.sqrt(intermediate.maxPixels/(dims.width*dims.height)),
              intermediate.maxAxis/Math.max(dims.width,dims.height)
            );
            const nextW=Math.max(1,Math.min(cand.width-1,Math.floor(cand.width*shrink)));
            const nextH=Math.max(1,Math.min(cand.height-1,Math.floor(cand.height*shrink)));
            cand=computeFitDims(cand.width,cand.height,{width:nextW,height:nextH});
            dims=ViewportPreview.dimensions(cand.width,cand.height,settings).at(-1);
            if(exportLimitsFor({...spec,width:dims.width,height:dims.height}).ok)break;
          }
        }
      }
      const allowMat=!hasGeometricTransform(settings);
      const eagerRelease=allowMat&&shouldReleaseBitmapEagerly(source.width,source.height,cand.width,cand.height,request.runtimeBudgetBytes);
      source=scaleRasterExact(source,cand.width,cand.height,{
        runtimeBudgetBytes:request.runtimeBudgetBytes,
        allowMaterialize:allowMat,
        exclusive:eagerRelease,
      });
    }
  }
  return {source,target};
}

function expandRasterToFloat32(src,factor){
  const len=src.length,out=new Float32Array(len);
  if(factor===1)out.set(src);
  else for(let i=0;i<len;i++)out[i]=src[i]*factor;
  return out;
}

export function createBitmapRasterSource(bitmap,{id='bitmap',metadata={},requireFloat=false,resize=undefined,isJpeg=false,CanvasClass=globalThis.OffscreenCanvas}={}){
  const {width,height}=bitmap;
  if(width*height>250000000){bitmap.close?.();throw Error(t('export.worker.pixelLimit', null, '원본 제한은 250MP입니다.'));}
  // Both export renderers request tiles of at most 256 x 256.
  let canvas,context,chosenColorSpace='srgb',chosenFloat16=false,useExtended=Boolean(requireFloat||resize);
  let bitmapClosed=false;
  const closeBitmap=()=>{if(!bitmapClosed){bitmapClosed=true;bitmap.close?.();}};
  const dispose=()=>{closeBitmap();if(canvas)canvas.width=canvas.height=1;};
  const makeContext=(targetCanvas,colorSpace,float16,extended)=>{
    const ctx=targetCanvas.getContext('2d',{colorSpace,...(float16?{colorType:'float16'}:{}),...(float16&&extended?{toneMapping:{mode:'extended'}}:{}),willReadFrequently:true});
    if(!ctx)return null;
    ctx.globalCompositeOperation='copy';
    ctx.imageSmoothingQuality='high';
    return ctx;
  };
  const readImageData=(ctx,x,y,rw,rh,float16)=>{
    let image,factor=1;
    if(float16)try{
      image=ctx.getImageData(x,y,rw,rh,{colorSpace:'srgb',pixelFormat:'rgba-float16'});
      if(image.data.BYTES_PER_ELEMENT!==2)throw Error(t('export.worker.floatError', null, 'Float16 읽기 실패'));
      factor=255;
    }catch(error){if(requireFloat)throw Error(t('export.worker.hdrError', null, '광색역/HDR 출력에 필요한 Float16 원본 읽기가 실패했습니다.'));}
    image||=ctx.getImageData(x,y,rw,rh,{colorSpace:'srgb'});
    return {width:rw,height:rh,data:expandRasterToFloat32(image.data,factor)};
  };
  try{
    // Context attributes are fixed on first use, so retry on a fresh tile.
    const tile=()=>new CanvasClass(Math.min(width,256),Math.min(height,256));
    for(const colorSpace of (useExtended?['srgb']:['rec2020','display-p3','srgb'])){
      canvas=tile();
      try{context=makeContext(canvas,colorSpace,true,useExtended);}catch{context=null;}
      const attrs=context?.getContextAttributes?.();
      if(attrs?.colorType==='float16'&&attrs.colorSpace===colorSpace){chosenColorSpace=colorSpace;chosenFloat16=true;break;}
      context=null;
    }
    if(requireFloat&&!context)throw Error(t('export.worker.floatUnsupported', null, '이 브라우저에서는 광색역/HDR 원본의 확장 Float16 읽기를 지원하지 않습니다.'));
    if(!context){canvas=tile();context=makeContext(canvas,'srgb',false,false);chosenColorSpace='srgb';chosenFloat16=false;}
    if(!context)throw Error(t('export.worker.canvasError', null, '2D 캔버스 컨텍스트를 생성하지 못했습니다.'));
    // Materialize a single bounded downscale canvas once so huge panoramas (e.g. 176MP -> 4096x1092)
    // do not re-trigger full-image Skia software mipmap downscaling on every 256x256 tile readback.
    function materializeScale(w,h,options={}){
      const bpp=chosenFloat16?8:4;
      const maxPixels=chosenFloat16?16_777_216:33_554_432;
      const budgetBytes=Number.isFinite(options?.runtimeBudgetBytes)&&options.runtimeBudgetBytes>0
        ?options.runtimeBudgetBytes:defaultRuntimeExportBudgetBytes();
      const maxCanvasBytes=Math.min(maxPixels*bpp,Math.floor(budgetBytes*0.25));
      if(bitmapClosed||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w>16384||h>16384||w*h*bpp>maxCanvasBytes)return null;
      let midCanvas,midCtx;
      try{
        midCanvas=new CanvasClass(w,h);
        midCtx=makeContext(midCanvas,chosenColorSpace,chosenFloat16,useExtended);
        const attrs=midCtx?.getContextAttributes?.();
        if(!midCtx||(chosenFloat16&&(attrs?.colorType!=='float16'||attrs?.colorSpace!==chosenColorSpace))){
          midCanvas.width=midCanvas.height=1;return null;
        }
        midCtx.drawImage(bitmap,0,0,width,height,0,0,w,h);
        if(typeof midCtx.isContextLost==='function'&&midCtx.isContextLost()){
          midCanvas.width=midCanvas.height=1;return null;
        }
        const probe=readImageData(midCtx,0,0,1,1,chosenFloat16);
        const lostAfter=typeof midCtx.isContextLost==='function'&&midCtx.isContextLost();
        if(lostAfter||!probe?.data||probe.data.length<4||!Number.isFinite(probe.data[0])||!Number.isFinite(probe.data[3])||(isJpeg&&probe.data[3]<=0)){
          midCanvas.width=midCanvas.height=1;return null;
        }
      }catch{
        if(midCanvas)midCanvas.width=midCanvas.height=1;
        return null;
      }
      // Only release the original full-resolution bitmap when caller guarantees exclusive 1:1 integer reads.
      if(options?.exclusive===true)closeBitmap();
      const sx=width/w,sy=height/h;
      const midDispose=()=>{midCanvas.width=midCanvas.height=1;dispose();};
      return {id,generation:1,width:w,height:h,metadata,dispose:midDispose,async readRegion(region,rw,rh){
        if(rw>canvas.width||rh>canvas.height)throw Error(t('export.worker.tileLimit', null, '내보내기 타일 크기 제한을 초과했습니다.'));
        const exact1to1=Number.isInteger(region.x)&&Number.isInteger(region.y)&&region.width===rw&&region.height===rh&&
          region.x>=0&&region.y>=0&&region.x+rw<=w&&region.y+rh<=h;
        if(exact1to1){
          const lost=typeof midCtx.isContextLost==='function'&&midCtx.isContextLost();
          if(!lost){
            try{
              const result=readImageData(midCtx,region.x,region.y,rw,rh,chosenFloat16);
              const lostAfter=typeof midCtx.isContextLost==='function'&&midCtx.isContextLost();
              if(!lostAfter&&(!isJpeg||result.data[3]>0))return result;
            }catch(err){
              if(bitmapClosed)throw err;
            }
          }
          if(bitmapClosed)throw Error(t('export.worker.canvasLost', null, '캔버스 컨텍스트가 손실되어 내보내기를 계속할 수 없습니다.'));
        }
        if(bitmapClosed){
          throw Error(t('export.worker.nonIntegerMaterializedRead', null, '리샘플링된 캔버스에서는 비정수 영역 읽기를 지원하지 않습니다.'));
        }
        context.drawImage(bitmap,region.x*sx,region.y*sy,region.width*sx,region.height*sy,0,0,rw,rh);
        return readImageData(context,0,0,rw,rh,chosenFloat16);
      }};
    }
    return {id,generation:1,width,height,metadata,dispose,materializeScale,async readRegion(region,rw,rh){
      if(rw>canvas.width||rh>canvas.height)throw Error(t('export.worker.tileLimit', null, '내보내기 타일 크기 제한을 초과했습니다.'));
      context.drawImage(bitmap,region.x,region.y,region.width,region.height,0,0,rw,rh);
      return readImageData(context,0,0,rw,rh,chosenFloat16);
    }};
  }catch(error){dispose();throw error;}
}

async function jpegSource(descriptor,requireFloat,resize){
  const response=await fetch(descriptor.url);if(!response.ok)throw Error(t('export.worker.fileError', null, '원본 파일을 읽지 못했습니다.'));const blob=await response.blob();if(blob.size>256*1024*1024)throw Error(t('export.worker.fileLimit', null, '원본 파일 제한은 256MiB입니다.'));
  const head=new Uint8Array(await blob.slice(0,4*1024*1024).arrayBuffer());
  const metadata=extractMetadata(head),bitmap=await createImageBitmap(blob);
  const isJpeg=blob.type==='image/jpeg'||(head.length>=2&&head[0]===0xff&&head[1]===0xd8);
  return createBitmapRasterSource(bitmap,{id:descriptor.id,metadata,requireFloat,resize,isJpeg});
}
async function hasWebGpuAdapter(){
  if(!globalThis.navigator?.gpu?.requestAdapter)return false;
  try{
    const adapter=await Promise.race([
      globalThis.navigator.gpu.requestAdapter({powerPreference:'high-performance'}),
      new Promise(resolve=>setTimeout(()=>resolve(null),2000)),
    ]);
    return Boolean(adapter);
  }catch{return false;}
}

if(typeof self!=='undefined')self.onmessage=async({data})=>{
  globalThis.JspeAIMaskCache=data.aiMattes ?? new Map();
  const {source:descriptor,settings,processingModel,request,hostedSource,sourcePort,forceCpu=false}=data;
  let source,provider;
  const progress=(phase,value)=>self.postMessage({type:'progress',phase,value});
  try{
    if(processingModel===SceneColor.model){
      assertSceneExport(request,{processingModel,source:descriptor,settings});
      progress(descriptor.kind==='raw'?t('export.worker.rawPhase', null, '선형 RAW 원본 현상'):t('export.worker.readPhase', null, '색관리 이미지 원본 읽기'),0);
      if(descriptor.kind==='jpeg'){
        await import('./scene-raster-source.js');
        source=await SceneRasterSource.open({...descriptor,generation:1});
        source=fitRaster(source,request.resize,{runtimeBudgetBytes:request.runtimeBudgetBytes,allowMaterialize:!hasGeometricTransform(settings)});
      }
      else if(sourcePort)source=connectSourcePort(hostedSource,sourcePort);
      else{if(descriptor.sourceDevelop?.rawDelta)await RawDeltaWork.verify(descriptor.sourceDevelop.rawDelta.payload,descriptor.rawDeltaPayload);provider=new RawRegionProvider({allowIdleReuse:false});
      const cpuExport=Boolean(forceCpu||!(await hasWebGpuAdapter()));
      source=await provider.open({sourceId:descriptor.id,generation:1,file:descriptor.file,processingModel,storage:'f32',...(!descriptor.sourceDevelop?.rawDelta&&cpuExport?{retentionPolicy:'exact-bayer-on-demand'}:{}),...(cpuExport?{forceCpu:true}:{}),sourceDevelop:descriptor.sourceDevelop,rawDeltaPayload:descriptor.rawDeltaPayload,rawDeltaIdentity:descriptor.rawDeltaIdentity});}
      if(descriptor.profile&&JSON.stringify(descriptor.profile)!==JSON.stringify(source.colorContract.profile)||descriptor.decoder&&JSON.stringify(descriptor.decoder)!==JSON.stringify(source.colorContract.decoder))throw Error(t('export.worker.decoderError', null, 'RAW profile/decoder version changed after snapshot'));
      const color=ExportColor.normalize(request.color);
      const plan=planOutput(source,settings,request);
      source=plan.source;
      const output=await renderScenePixels(source,settings,{file:descriptor.file,format:request.format,bits:['jpeg','webp'].includes(request.format)?8:request.options.bitDepth,color,scenePolicy:request.scenePolicy,mappingVersion:request.mappingVersion,target:plan.target,resampleMode:request.resampleMode,runtimeBudgetBytes:request.runtimeBudgetBytes,progress:value=>progress(t('export.worker.adjustPhase', { gamut: ExportColor.spaces[color.gamut].name, policy: request.scenePolicy==='preserve'?t('export.worker.preserveLabel', null, '선형 보존'):request.scenePolicy==='map'?t('export.worker.mapLabel', null, 'SDR Map'):t('export.worker.clipLabel', null, 'Clip') }, '선형 보정 · {gamut} {policy}'),value)});
      if(request.format==='jpeg'&&!output.opaque)throw Object.assign(Error(t('export.worker.alphaError', null, 'JPEG은 투명도를 보존할 수 없습니다. PNG·TIFF·WebP·EXR을 선택하세요.')),{code:'SCENE_EXPORT_ALPHA_UNSUPPORTED'});
      finishRaster(output,request,plan.target);
      const metadata=outputMetadata(extractMetadata(new Uint8Array(await descriptor.file.slice(0,4*1024*1024).arrayBuffer())),request.metadata,output.width,output.height,color);
      const icc=color.mode==='sdr'?ExportColor.profile(color.gamut):null;
      linearMetadataWarning(request,metadata);
      progress(t('export.worker.encodePhase', { format: request.format.toUpperCase() }, '{format} 인코딩'),0);const bytes=await encode(output.pixels,output.width,output.height,request,metadata,icc);
      self.postMessage({type:'result',bytes,width:output.width,height:output.height,bits:output.bits,color,warnings:metadata.warnings,processingModel,scenePolicy:request.scenePolicy,...(request.scenePolicy==='map'?{mappingVersion:request.mappingVersion}:{}),sourceStorage:source.colorContract.storage,sourceDevelop:source.sourceDevelop,sourceKey:source.sourceKey,metrics:source.metrics},[bytes.buffer]);return;
    }
    AdvancedColorEngine.processing.assertExecutable(processingModel===undefined?{}:{processingModel});for(const setting of settings)AdvancedColorEngine.processing.assertExecutable(setting);
    AdvancedColorEngine.processing.assertFrame(descriptor);
    const color=ExportColor.normalize(request.color),errors=ExportColor.validate(request.color,request.format,request.options.bitDepth);if(errors.length)throw Error(errors[0]);
    progress(t('export.worker.openPhase', null, '원본 열기'),0);
    if(descriptor.kind==='raw'){if(sourcePort)source=connectSourcePort(hostedSource,sourcePort);else{provider=new RawRegionProvider({allowIdleReuse:false});source=await provider.open({sourceId:descriptor.id,generation:1,file:descriptor.file,processingModel:AdvancedColorEngine.processing.legacyModel,sourceDevelop:descriptor.sourceDevelop,rawDeltaPayload:descriptor.rawDeltaPayload,rawDeltaIdentity:descriptor.rawDeltaIdentity});}source={...source,metadata:extractMetadata(new Uint8Array(await descriptor.file.slice(0,4*1024*1024).arrayBuffer()))};}
    else {
      source=await jpegSource(descriptor,color.mode!=='sdr'||color.gamut!=='srgb',request.resize);
      const allowMat=!hasGeometricTransform(settings);
      const fitDims=request.resize?computeFitDims(source.width,source.height,request.resize):{width:source.width,height:source.height};
      const eagerRelease=allowMat&&!request.resizeEnabled&&shouldReleaseBitmapEagerly(source.width,source.height,fitDims.width,fitDims.height,request.runtimeBudgetBytes);
      source=fitRaster(source,request.resize,{runtimeBudgetBytes:request.runtimeBudgetBytes,allowMaterialize:allowMat,exclusive:eagerRelease});
    }
    await SceneOptics.resolve(settings,descriptor.file,source.metadata);
    verifyLegacyNRSource(descriptor,source,processingModel);
    const plan=planOutput(source,settings,request);
    source=plan.source;
    source={...source,colorContract:source.colorContract||AdvancedColorEngine.processing.colorContract(AdvancedColorEngine.processing.legacyModel,{sourceId:source.id,sourceGeneration:source.generation ?? 1,decoder:{id:descriptor.kind==='raw'?'libraw-wasm':'browser-canvas',version:null}})};
    const output=await renderPixels(source,settings,{engine:AdvancedColorEngine,geometry:ViewportPreview,TileRenderer:ViewportTiles.TileRenderer,format:request.format,bits:['png','tiff','exr','dng'].includes(request.format)?request.options.bitDepth:8,color,target:plan.target,resampleMode:request.resampleMode,runtimeBudgetBytes:request.runtimeBudgetBytes,progress:value=>progress(t('export.worker.renderPhase', null, '보정 렌더'),value)});
    finishRaster(output,request,plan.target);
    const metadata=outputMetadata(source.metadata,request.metadata,output.width,output.height,color);
    if(request.metadata.exif&&color.mode!=='linear')metadata.warnings.push(t('export.worker.exifWarning', null, 'EXIF는 표준 촬영 정보만 유지하며 MakerNote·내장 썸네일은 제외합니다.'));
    let icc=null;if(color.mode==='sdr'&&request.metadata.icc){if(color.gamut!=='srgb')icc=ExportColor.profile(color.gamut);else{const response=await fetch('/export-srgb.icc');if(!response.ok)throw Error(t('export.worker.srgbError', null, '출력 sRGB 프로파일을 읽지 못했습니다.'));icc=new Uint8Array(await response.arrayBuffer());}}
    linearMetadataWarning(request,metadata);
    progress(t('export.worker.encodingPhase', null, '인코딩'),0);const bytes=await encode(output.pixels,output.width,output.height,request,metadata,icc);
    self.postMessage({type:'result',bytes,width:output.width,height:output.height,bits:output.bits,color,warnings:[...new Set(metadata.warnings)]},[bytes.buffer]);
  }catch(error){self.postMessage({type:'error',message:String(error.message||error),name:error.name,code:error.code});}
  finally{provider?.dispose();source?.dispose?.();self.close();}
};
