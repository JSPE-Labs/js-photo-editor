import './scene-tone.js';import './scene-balance.js';import './scene-curves.js';import './scene-oklab.js';import './scene-wheels.js';import './scene-film.js';import './scene-effects.js';import './scene-optics.js';import './scene-lut.js';import './raw-default-profile.js';import './scene-color.js';
import './ainr-execution.js';import './raw-delta-work.js';
import './scene-source-wb.js';
import './scene-work.js';
import './scene-gamut-map.js';
import './export-color.js';
import './preview-cache.js';import * as geometryModule from './viewport-preview.js';import * as tilesModule from './viewport-tiles.js';
import {exportLimitsFor,assertExportLimits} from './export-codecs.mjs';
import {createStreamingResampler,assertSceneExrHalfRange} from './export-engine.mjs';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
const geometry=globalThis.ViewportPreview||geometryModule.default,tiles=globalThis.ViewportTiles||tilesModule.default;

// Input is signed linear DWG, never the legacy encoded-sRGB x255 contract.
export function sceneConverter(color={mode:'sdr',gamut:'srgb'},bits,{scenePolicy='clip',mappingVersion,format}={}){
  const target=ExportColor.normalize(color),linear=target.mode==='linear',errors=ExportColor.validate(color,format??(linear?'exr':'png'),bits);
  if(errors.length||!['sdr','linear'].includes(target.mode)||!(linear?[16,32]:[8,16]).includes(bits))throw Error(errors[0]||t('scene.export.format.error', null, 'Scene output requires SDR PNG8/16 or linear EXR/DNG16/32'));
  const matrix=ExportColor.multiply(ExportColor.inverse(ExportColor.spaces[target.gamut].xyz),SceneColor.xyz.dwg);
  const encode=target.gamut==='rec2020'?ExportColor.rec2020Encode:ExportColor.srgbEncode,maximum=2**bits-1;
  if(!(linear?['preserve']:['clip','map']).includes(scenePolicy)||scenePolicy==='map'&&mappingVersion!==SceneGamutMap.version||scenePolicy!=='map'&&mappingVersion!==undefined)throw Object.assign(Error(t('scene.export.mappingPolicy.error', null, 'Unknown scene output mapping policy/version')),{code:'SCENE_EXPORT_UNSUPPORTED'});
  const mapper=scenePolicy==='map'?SceneGamutMap.create(SceneGamutMap.prepare({target:target.gamut,matrix,mappingVersion})):null,mapped=mapper?new Float64Array(4):null;
  return (data,at,pixels,to)=>{
    const r=data[at],g=data[at+1],b=data[at+2],alpha=data[at+3];
    if((!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)||!Number.isFinite(alpha))||alpha<0||alpha>1)throw Object.assign(Error(t('scene.export.invalidSceneRgbAlpha.error', null, 'Invalid scene RGB/alpha')),{code:'NONFINITE_SCENE'});
    if(mapper)mapper.apply(data,at,mapped,0);
    for(let channel=0;channel<3;channel++){
      const row=matrix[channel],value=mapper?mapped[channel]:row[0]*r+row[1]*g+row[2]*b;
      if(!Number.isFinite(value))throw Object.assign(Error(t('scene.export.nonfiniteSceneOutputTransform.error', null, 'Nonfinite scene output transform')),{code:'NONFINITE_SCENE'});
      if(linear){
        const stored=Math.fround(value);
        if(!Number.isFinite(stored))throw Object.assign(Error(t('scene.export.linearRange.error', null, '선형 RGB 결과가 FLOAT32 범위를 넘습니다.')),{code:'SCENE_EXR_RANGE'});
        // The existing EXR encoder applies alpha once; range-check its final value.
        if(format!=='dng'&&bits===16&&Math.abs(stored*alpha)>65504)throw Object.assign(Error(t('scene.export.halfRange.error', null, '선형 EXR HALF 범위를 넘습니다. FLOAT32를 선택하세요.')),{code:'SCENE_EXR_HALF_RANGE'});
        pixels[to+channel]=stored;
      }else{
        // Match the existing f32 sRGB presentation checkpoint before quantization.
        pixels[to+channel]=Math.round(Math.fround(encode(Math.max(0,Math.min(1,value))))*maximum);
      }
    }
    pixels[to+3]=linear?alpha:Math.round(alpha*maximum);
  };
}

// Export owns an independently developed f32 source. Preview storage and
// display preferences never enter this original-resolution path.
export async function renderScenePixels(source,settings,{bits,color,format,file=source.file,scenePolicy='clip',mappingVersion,target,resampleMode='streaming',runtimeBudgetBytes,progress=()=>{},cancelled=()=>false}){
  SceneWork.assertChain(settings);
  const generation=source.generation;
  await SceneOptics.resolve(settings,file,source.metadata,{hosted:!source.file});
  if(source.colorContract?.processingModel!==SceneColor.model||source.colorContract.storage!=='f32')throw Error(t('scene.export.sourcePrecision.error', null, 'Scene export requires a newly developed f32 source'));
  const complex=settings.some(SceneColor.needsFrame),renderer=complex?new tiles.TileRenderer(SceneWork.tileEngine(source),geometry,{budget:24*1024*1024}):null;
  try{
    const plan=renderer?.compilePlan(source,settings);
    const {width,height}=plan??geometry.dimensions(source.width,source.height,settings).at(-1);
    const linear=color?.mode==='linear';
    const effectiveFormat=format??(linear?'exr':'png');
    const colorMode=color?.mode||'sdr';
    if(!(linear?[16,32]:[8,16]).includes(bits))throw Error(t('scene.export.limits.error', null, 'Scene 출력은 8/16bit SDR 또는 16/32bit 선형 EXR/DNG를 지원합니다.'));
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1){
      assertExportLimits({width,height,format:effectiveFormat,bits,colorMode,runtimeBudgetBytes});
    }
    const streamDown=Array.isArray(target)&&target.length===2&&resampleMode!=='reference'&&
      Number.isSafeInteger(target[0])&&Number.isSafeInteger(target[1])&&target[0]>=1&&target[1]>=1&&
      target[0]<=width&&target[1]<=height&&(target[0]<width||target[1]<height)&&
      exportLimitsFor({width:target[0],height:target[1],format:effectiveFormat,bits,colorMode,runtimeBudgetBytes}).ok;
    assertExportLimits({width:streamDown?target[0]:width,height:streamDown?target[1]:height,format:effectiveFormat,bits,colorMode,runtimeBudgetBytes});
    const ArrayType=linear?Float32Array:bits===16?Uint16Array:Uint8Array;
    const convert=sceneConverter(color,bits,{scenePolicy,mappingVersion,format});
    const resampler=streamDown?createStreamingResampler(width,height,target[0],target[1],ArrayType,color):null;
    const pixels=resampler?null:new ArrayType(width*height*4);
    let processed=0,opaque=true;
    for(let y=0;y<height;y+=256)for(let x=0;x<width;x+=256){
      const columns=Math.min(256,width-x),rows=Math.min(256,height-y);
      if(cancelled())throw new DOMException(t('scene.export.abort.error', null, '내보내기를 취소했습니다.'),'AbortError');
      let frame=renderer?await renderer.renderPrepared(plan,{region:{x,y,width:columns,height:rows},width:columns,height:rows},cancelled):await source.readRegion({x,y,width:columns,height:rows},columns,rows);
      if(renderer)frame={...frame,colorContract:{...source.colorContract,storage:'f32'}};
      else{
        if(cancelled())throw new DOMException(t('scene.export.abort.error', null, '내보내기를 취소했습니다.'),'AbortError');
        if(source.generation!==generation)throw Object.assign(Error('Export source changed'),{code:'STALE_SOURCE'});
      }
      SceneColor.assertFrame(frame);
      if(frame.colorContract.storage!=='f32'||frame.width!==columns||frame.height!==rows)throw Error(t('scene.export.regionLayout.error', null, 'Scene export region layout/precision changed'));
      if(!renderer)for(const setting of settings)frame=SceneColor.evaluate(frame,setting,{storage:'f32'});
      if(resampler){
        const scratch=resampler.tileScratch;
        for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){const at=(row*columns+column)*4;if(frame.data[at+3]!==1)opaque=false;convert(frame.data,at,scratch,at);}
        resampler.pushTile(x,y,columns,rows,scratch);
      }else{
        for(let row=0;row<rows;row++)for(let column=0;column<columns;column++){const at=(row*columns+column)*4;if(frame.data[at+3]!==1)opaque=false;convert(frame.data,at,pixels,((y+row)*width+x+column)*4);}
      }
      processed+=columns*rows;progress(processed/(width*height));
    }
    if(resampler){
      const outPixels=resampler.finish();
      if(format==='exr'&&bits===16)assertSceneExrHalfRange(outPixels);
      return {pixels:outPixels,width:target[0],height:target[1],bits,opaque};
    }
    return {pixels,width,height,bits,opaque};
  }finally{renderer?.dispose();}
}
