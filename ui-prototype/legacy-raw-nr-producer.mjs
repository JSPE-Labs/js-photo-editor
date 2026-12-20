import * as colorModule from './color-engine.js';
import './scene-tone.js';import './scene-balance.js';import './scene-curves.js';import './scene-oklab.js';import './scene-wheels.js';import './scene-film.js';import './scene-effects.js';import './scene-optics.js';import './scene-lut.js';import './scene-color.js';
import {produceScene} from './scene-raw-producer.js';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
const E=globalThis.AdvancedColorEngine||colorModule.default,S=globalThis.SceneColor;

// Sensor development is shared. The Work stays encoded-sRGB; no scene recipe,
// tone operation or ACS preference is introduced by this source conversion.
export async function legacyRGB16(image,{cancelled=()=>false}={}){
  if(!Number.isSafeInteger(image?.width)||!Number.isSafeInteger(image?.height)||image.width<1||image.height<1||image.width*image.height>250000000||image?.storage!=='f32'||!(image.data instanceof Float32Array)||image.colors!==3||image.data.length!==image.width*image.height*3)throw Error(t('raw.legacy.sensorFrame.error', null, 'Legacy NR needs a finite f32 sensor-developed frame'));
  const matrix=S.matrix('dwg','srgb'),data=new Uint16Array(image.data.length);
  let deadline=performance.now()+8;
  for(let start=0;start<data.length;start+=12288){if(cancelled())throw new DOMException(t('raw.legacy.rawConsumerCancelled.error', null, 'RAW consumer cancelled'),'AbortError');for(let i=start;i<Math.min(data.length,start+12288);i+=3)for(let c=0;c<3;c++){const value=matrix[c][0]*image.data[i]+matrix[c][1]*image.data[i+1]+matrix[c][2]*image.data[i+2];if(!Number.isFinite(value))throw Error(t('raw.legacy.nonfiniteLegacyNrSource.error', null, 'Nonfinite legacy NR source'));data[i+c]=Math.round(Math.min(1,Math.max(0,value))*65535);}if(performance.now()>=deadline){await new Promise(r=>setTimeout(r,0));deadline=performance.now()+8;}}
  return {width:image.width,height:image.height,colors:3,bits:16,data};
}
export async function legacySourceResult(result,options){
  const input=E.processing.colorContract(S.model,result.image?.colorContract);
  if(input.sourceId!==options.sourceId||input.sourceGeneration!==options.generation)throw Object.assign(Error(t('raw.legacy.legacyNrSourceGenerationMismatch.error', null, 'Legacy NR source generation mismatch')),{code:'SOURCE_CONFLICT'});
  const image=await legacyRGB16(result.image,options),deltaKey=globalThis.RawDeltaWork.key(result.metadata.sourceDevelop);
  const colorContract=E.processing.colorContract(E.processing.legacyModel,{sourceId:options.sourceId,sourceGeneration:options.generation,storage:'f32',rawDeltaKey:deltaKey,rawNRConsumer:{id:'legacy-normalized-bayer-srgb16-v1',version:1,profile:structuredClone(input.profile),decoder:structuredClone(input.decoder)}});
  return {...result,image,colorContract,metadata:{...result.metadata,decodedBitDepth:16,developBackend:'legacy-normalized-bayer-srgb16-v1',rawNRSource:{version:1,profile:result.image.colorContract.profile,decoder:result.image.colorContract.decoder,sourceStage:result.image.colorContract.sourceStage}},metrics:{...result.metrics,retainedBytes:image.data.byteLength,decodedBytes:image.data.byteLength,sourceStorage:'rgb16',sourceRange:'legacy-linear-srgb-u16'},sourceKey:JSON.stringify(colorContract)};
}

export async function produceLegacyNR(raw,bytes,options){
  try{return await legacySourceResult(await produceScene(raw,bytes,{...options,storage:'f32'}),options);}
  catch(error){
    if(error.code==='SCENE_RAW_UNSUPPORTED')throw Object.assign(new Error(t('raw.legacy.unsupported.error', null, '현재 RAW 원본의 NR 적용을 지원하지 않습니다.'),{cause:error}),{code:'LEGACY_NR_SOURCE_UNSUPPORTED'});
    if(error.code==='SCENE_GPU_BUDGET')throw Object.assign(new Error(t('raw.legacy.budget.error', null, 'NR 원본 적용에 필요한 GPU 자원 한도를 넘었습니다. 이전 결과를 유지합니다.'),{cause:error}),{code:'LEGACY_NR_BUDGET'});
    if(error.code==='SCENE_GPU_LOST')throw Object.assign(new Error(t('raw.legacy.device.error', null, 'NR 원본 적용 중 GPU 연결이 끊어졌습니다. 이전 결과를 유지합니다.'),{cause:error}),{code:'LEGACY_NR_DEVICE_LOST'});
    throw error;
  }
}
