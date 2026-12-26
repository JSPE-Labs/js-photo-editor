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
import {encode,exportLimitsFor,assertExportLimits} from './export-codecs.mjs';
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

// An explicit bounding box scales the entire raster before the existing
// normalized edit chain. Unresized exports still use native dimensions.
function fitRaster(source,resize){
  if(resize===undefined)return source;
  const {width,height}=resize;
  if(![width,height].every(n=>Number.isSafeInteger(n)&&n>0))throw Error(t('export.worker.dimensionsError', null, '출력 크기가 올바르지 않습니다.'));
  const scale=Math.min(1,width/source.width,height/source.height);
  if(scale===1)return source;
  const w=Math.max(1,Math.round(source.width*scale)),h=Math.max(1,Math.round(source.height*scale));
  const sx=source.width/w,sy=source.height/h;
  const scaled=region=>({x:region.x*sx,y:region.y*sy,width:region.width*sx,height:region.height*sy});
  return {...source,width:w,height:h,dispose:()=>source.dispose?.(),readRegion(region,columns,rows,options){
    return source.readRegion(scaled(region),columns,rows,options?.contentRegion?{...options,contentRegion:scaled(options.contentRegion)}:options);
  }};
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
      let rw=Math.min(source.width,Math.max(minSrcW,Math.round(source.width*scale)));
      let rh=Math.min(source.height,Math.max(minSrcH,Math.round(source.height*scale)));
      let reduced=fitRaster(source,{width:rw,height:rh});
      let dims=ViewportPreview.dimensions(reduced.width,reduced.height,settings).at(-1);
      // Verify the reduced post-crop dimensions actually satisfy exportLimitsFor.
      if(!exportLimitsFor({...spec,width:dims.width,height:dims.height}).ok){
        const exactW=Math.min(source.width,Math.max(1,Math.round(source.width*(target[0]/width))));
        const exactH=Math.min(source.height,Math.max(1,Math.round(source.height*(target[1]/height))));
        const exact=fitRaster(source,{width:exactW,height:exactH});
        const exactDims=ViewportPreview.dimensions(exact.width,exact.height,settings).at(-1);
        if(exportLimitsFor({...spec,width:exactDims.width,height:exactDims.height}).ok){
          reduced=exact;dims=exactDims;
        }else{
          for(let step=0;step<8;step++){
            const shrink=Math.min(
              Math.sqrt(intermediate.maxPixels/(dims.width*dims.height)),
              intermediate.maxAxis/Math.max(dims.width,dims.height)
            );
            const nextW=Math.max(1,Math.min(reduced.width-1,Math.floor(reduced.width*shrink)));
            const nextH=Math.max(1,Math.min(reduced.height-1,Math.floor(reduced.height*shrink)));
            reduced=fitRaster(source,{width:nextW,height:nextH});
            dims=ViewportPreview.dimensions(reduced.width,reduced.height,settings).at(-1);
            if(exportLimitsFor({...spec,width:dims.width,height:dims.height}).ok)break;
          }
        }
      }
      source=reduced;
    }
  }
  return {source,target};
}

async function jpegSource(descriptor,requireFloat,resize){
  const response=await fetch(descriptor.url);if(!response.ok)throw Error(t('export.worker.fileError', null, '원본 파일을 읽지 못했습니다.'));const blob=await response.blob();if(blob.size>256*1024*1024)throw Error(t('export.worker.fileLimit', null, '원본 파일 제한은 256MiB입니다.'));
  const metadata=extractMetadata(new Uint8Array(await blob.slice(0,4*1024*1024).arrayBuffer())),bitmap=await createImageBitmap(blob);
  const {width,height}=bitmap;
  if(width*height>250000000){bitmap.close();throw Error(t('export.worker.pixelLimit', null, '원본 제한은 250MP입니다.'));}
  // Both export renderers request tiles of at most 256 x 256.
  let canvas,context;
  const dispose=()=>{bitmap.close();if(canvas)canvas.width=canvas.height=1;};
  try{
    // Context attributes are fixed on first use, so retry on a fresh tile.
    const tile=()=>new OffscreenCanvas(Math.min(width,256),Math.min(height,256));
    for(const colorSpace of (requireFloat||resize?['srgb']:['rec2020','display-p3','srgb'])){
      canvas=tile();
      try{context=canvas.getContext('2d',{colorSpace,colorType:'float16',...(requireFloat||resize?{toneMapping:{mode:'extended'}}:{}),willReadFrequently:true});}catch{context=null;}
      const attrs=context?.getContextAttributes();
      if(attrs?.colorType==='float16'&&attrs.colorSpace===colorSpace)break;
      context=null;
    }
    if(requireFloat&&!context)throw Error(t('export.worker.floatUnsupported', null, '이 브라우저에서는 광색역/HDR 원본의 확장 Float16 읽기를 지원하지 않습니다.'));
    if(!context){canvas=tile();context=canvas.getContext('2d',{colorSpace:'srgb',willReadFrequently:true});}
    context.globalCompositeOperation='copy';
    context.imageSmoothingQuality='high';
    return {id:descriptor.id,generation:1,width,height,metadata,dispose,async readRegion(region,width,height){
      if(width>canvas.width||height>canvas.height)throw Error(t('export.worker.tileLimit', null, '내보내기 타일 크기 제한을 초과했습니다.'));
      context.drawImage(bitmap,region.x,region.y,region.width,region.height,0,0,width,height);
      let image,factor=1;
      if(context.getContextAttributes().colorType==='float16')try{
        image=context.getImageData(0,0,width,height,{colorSpace:'srgb',pixelFormat:'rgba-float16'});
        if(image.data.BYTES_PER_ELEMENT!==2)throw Error(t('export.worker.floatError', null, 'Float16 읽기 실패'));
        factor=255;
      }catch(error){if(requireFloat)throw Error(t('export.worker.hdrError', null, '광색역/HDR 출력에 필요한 Float16 원본 읽기가 실패했습니다.'));}
      image||=context.getImageData(0,0,width,height,{colorSpace:'srgb'});
      return {width,height,data:Float32Array.from(image.data,n=>n*factor)};
    }};
  }catch(error){dispose();throw error;}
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
        source=fitRaster(source,request.resize);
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
      source=fitRaster(source,request.resize);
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
