import * as colorModule from './color-engine.js';import './scene-tone.js';import './scene-balance.js';import './scene-curves.js';import './scene-oklab.js';import './scene-wheels.js';import './scene-film.js';import './scene-effects.js';import './scene-optics.js';import './scene-lut.js';import './scene-color.js';
import './ainr-execution.js';import './raw-delta-work.js';import './scene-source-wb.js';import './scene-raw-profile.js';
import './raw-nr-contract.js';import './raw-nr-profiles.js';import './raw-nr-sensor.js';
import {SceneRawDeveloper} from './scene-raw-gpu.js';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
const E=globalThis.AdvancedColorEngine||colorModule.default;
import {decoderVersion} from './vendor/libraw-scene/decoder-version.js';

function uprightBayer(meta){
  return (meta.flip??0)===0&&meta.filters>1000&&meta.colors===3&&!meta.is_foveon&&!meta.bridge;
}

export async function produceScene(raw,bytes,{regionSource=false,retentionPolicy,onMosaic,sourceId,generation,storage='f16',storagePolicy=storage,sourceDevelop,whiteBalancePick,rawDeltaPayload,rawDeltaIdentity,warming}){
  if(typeof sourceId!=='string'||!sourceId||!Number.isSafeInteger(generation)||generation<1)throw Error(t('scene.raw.sceneSourceIdentityRequired.error', null, 'Scene source identity required'));
  sourceDevelop=SceneSourceWB.normalize(sourceDevelop);
  if(retentionPolicy!==undefined&&!['existing','exact-bayer-on-demand'].includes(retentionPolicy))
    throw Object.assign(Error('Unknown RAW retention policy'),{code:'INVALID_SOURCE'});
  raw.open(bytes,{});
  // Check geometry before unpacking large inputs. The default WebGPU
  // storage binding is 128 MiB and the retained source budget is 512 MiB.
  let stream=false;
  if(regionSource){
    const info=raw.metadata(false),pixels=info.raw_width*info.raw_height;
    const active=info.width*info.height;
    const required=active*2>128*1024*1024 || active*(storage==='f16'?6:12)>512*1024*1024;
    const memory=globalThis.navigator?.deviceMemory;
    const prefer=retentionPolicy==='exact-bayer-on-demand'||(retentionPolicy===undefined&&
      storage==='f16'&&(active>30_000_000||memory>0&&memory<=4));
    if(!Number.isSafeInteger(pixels)||pixels<1||pixels>250_000_000)
      throw Object.assign(Error('Invalid RAW sensor size'),{code:'SCENE_RAW_UNSUPPORTED'});
    if(required||prefer||bytes.byteLength>256*1024*1024){
      // Unpack can rotate a sensor or synthesize RGGB from linear RGB.
      const meta=raw.metadata(true);
      const eligible=uprightBayer(meta)&&(info.flip??0)===0&&!sourceDevelop.rawDelta;
      // Preserve the original mandatory streaming and file-size guards on export.
      if((required||bytes.byteLength>256*1024*1024)&&
         (!eligible||required&&meta.flip!==0||!prefer&&!meta.dng_version))
        throw Object.assign(Error('Large RAW requires upright Bayer without NR'),{code:'SCENE_RAW_UNSUPPORTED'});
      stream=eligible&&(required||prefer);
      if(stream)onMosaic?.();
    }
  }
  if(typeof raw.rawImageData!=='function')throw Object.assign(Error(t('scene.raw.unpackedSensorApiUnavailable.error', null, 'Unpacked sensor API unavailable')),{code:'SCENE_RAW_UNSUPPORTED'});
  const started=performance.now(),{packet,metadata}=SceneRawProfile.unpack(raw,bytes,{forDelta:!!sourceDevelop.rawDelta}),unpackMs=performance.now()-started;
  if(sourceDevelop.rawDelta){
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    if(sha!==rawDeltaIdentity?.sha256)throw RawDeltaWork.fail('RAW_DELTA_SOURCE_MISMATCH',t('scene.raw.hash.error', null, '실제 RAW 파일 hash가 delta 원본과 다릅니다.'));
    const prepared=await RawNRSensor.consume(packet,metadata,{sourceId,generation,identity:rawDeltaIdentity,recipe:sourceDevelop.rawDelta,payload:rawDeltaPayload});
    return developScenePacket(packet,metadata,{sourceId,generation,storage,storagePolicy,sourceDevelop,unpackMs,whiteBalancePick,identity:prepared.identity,byteBudget:prepared.byteBudget},prepared.frame);
  }
  stream=stream&&uprightBayer(metadata);
  if(stream){
    warming?.then(warm=>warm?.developer.dispose()).catch(()=>{});
    return developScenePacket(packet,metadata,{sourceId,generation,storage,storagePolicy,sourceDevelop,unpackMs,whiteBalancePick,stream:true});
  }
  const wait=performance.now(),warm=await warming;
  const compileWaitMs=performance.now()-wait;
  try{
    const result=await developScenePacket(packet,metadata,{sourceId,generation,storage,storagePolicy,sourceDevelop,unpackMs,whiteBalancePick,developer:warm?.developer});
    if(warm)Object.assign(result.metrics,{compileMs:warm.compileMs,compileWaitMs});
    return result;
  }finally{warm?.developer.dispose();}
}

function retainMosaic(packet,metadata,sourceDevelop,storage){
  if(!uprightBayer(metadata)||packet.raw_width*packet.raw_height>250_000_000||sourceDevelop.rawDelta)
    throw Object.assign(Error('Retained RAW requires upright native Bayer without NR'),{code:'SCENE_RAW_UNSUPPORTED'});
  const profile=SceneRawProfile.prepare(packet,metadata,{sourceDevelop});
  if((profile.flip??0)!==0)
    throw Object.assign(Error('Retained Bayer profile must be upright'),{code:'SCENE_RAW_UNSUPPORTED'});
  const {width,height,data}=packet;
  const {raw_width,raw_height,left_margin,top_margin,raw_pitch,filters,colors,color_data}=metadata;
  const mosaic={width,height,raw_width,raw_height,left_margin,top_margin,raw_pitch,filters,colors,color_data,flip:0};
  return {image:{width,height,colors:1,data,mosaic,storage,storageReason:'region-development'},profile,
    metrics:{producer:'scene-webgpu-f32-gradient-c1-v1',retainedLayout:'bayer-u16',
      highlightRecovery:{version:'pointwise-c1-camera-v1',mode:'gpu-pointwise',onDemand:true}}};
}
// Explicit packet APIs share result/profile/WB handling; the file loader never
// guesses whether a Float32Array is an NR result.
export async function produceNormalizedScene(frame,packet,metadata,options){
  return developScenePacket(packet,metadata,options,frame);
}
export async function developScenePacket(packet,metadata,{sourceId,generation,storage='f16',storagePolicy=storage,sourceDevelop,unpackMs=0,picked,whiteBalancePick,developer:provided,cancelled=()=>false,byteBudget,identity,stream=false}={},normalizedFrame){
  if(typeof sourceId!=='string'||!sourceId||!Number.isSafeInteger(generation)||generation<1)throw Error(t('scene.raw.packetIdentity.error', null, 'Scene source identity required'));
  sourceDevelop=SceneSourceWB.normalize(sourceDevelop);
  if(normalizedFrame!==undefined&&(identity?.sourceId!==sourceId||identity?.generation!==generation))throw Object.assign(Error(t('scene.raw.normalizedIdentity.error', null, 'Normalized producer source identity mismatch')),{code:'SCENE_NORMALIZED_INVALID'});
  if(whiteBalancePick!==undefined){
    picked=SceneSourceWB.pick(packet,SceneRawProfile.prepare(packet,metadata),whiteBalancePick,SceneColor.inverse);
    sourceDevelop={...picked.sourceDevelop,...(sourceDevelop.rawDelta?{rawDelta:sourceDevelop.rawDelta}:{})};
  }
  const retain=stream&&normalizedFrame===undefined;
  const developer=provided||(retain?null:new SceneRawDeveloper());
  try{
    const result=retain ? retainMosaic(packet,metadata,sourceDevelop,storage) :
      await (normalizedFrame===undefined?developer.develop(packet,metadata,{storage,sourceDevelop,cancelled}):developer.developNormalized(normalizedFrame,packet,metadata,{storage,sourceDevelop,cancelled,byteBudget,identity}));
    if(normalizedFrame!==undefined&&!result.sourceStage)throw Object.assign(Error(t('scene.raw.missingStage.error', null, 'Normalized developer omitted source stage identity')),{code:'SCENE_SOURCE_STAGE_INVALID'});
    const colorContract=E.processing.colorContract(SceneColor.model,{sourceId,sourceGeneration:generation,cameraToDWG:result.profile.cameraToDWG,profile:result.profile.profile,decoder:{id:'libraw-scene-unpack',version:decoderVersion},storage:result.image.storage,storagePolicy,...(result.sourceStage?{sourceStage:result.sourceStage}:{}),...(sourceDevelop.whiteBalance.mode==='camera-gains'?{sourceDevelop,sourceDevelopKey:SceneSourceWB.key(sourceDevelop)}:{})});
    return {image:{...result.image,colorContract},...(result.sourceStage?{sourceKey:SceneColor.sourceKey(colorContract)}:{}),metadata:{width:result.image.width,height:result.image.height,camera_make:metadata.camera_make,camera_model:metadata.camera_model,sourceBitDepth:metadata.color_data.raw_bps||Math.ceil(Math.log2(result.profile.white[0]+1)),decodedBitDepth:32,activeRegion:{...result.profile.active,rawHeight:packet.raw_height,width:result.profile.width,height:result.profile.height},orientation:result.profile.flip||0,developBackend:result.metrics.producer,highlightRecovery:result.metrics.highlightRecovery,normalization:result.sourceStage?{...result.profile.normalization,black:'already-normalized-not-subtracted',white:'already-normalized-not-divided'}:result.profile.normalization,...(result.sourceStage?{sourceStage:result.sourceStage}:{}),black:result.profile.black,white:result.profile.white,asShotWb:(metadata.asShotWb??metadata.color_data.cam_mul).slice(),wb:result.profile.wb,profile:result.profile.profile,sourceDevelop,...(picked?{whiteBalancePick:picked}:{})},metrics:{...result.metrics,unpackMs,decodeCount:normalizedFrame===undefined?1:0,decodedBytes:result.image.data.byteLength,retainedBytes:result.image.data.byteLength,sourceStorage:result.image.storage,storageReason:result.image.storageReason,sourceRange:result.image.range}};
  }finally{if(!provided)developer?.dispose();}
}
