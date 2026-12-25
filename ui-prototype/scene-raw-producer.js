import * as colorModule from './color-engine.js';import './scene-tone.js';import './scene-balance.js';import './scene-curves.js';import './scene-oklab.js';import './scene-wheels.js';import './scene-film.js';import './scene-effects.js';import './scene-optics.js';import './scene-lut.js';import './scene-color.js';
import './ainr-execution.js';import './raw-delta-work.js';import './scene-source-wb.js';import './scene-raw-profile.js';
import './raw-nr-contract.js';import './raw-nr-profiles.js';import './raw-nr-sensor.js';
import {SceneRawDeveloper} from './scene-raw-gpu.js';
import {inspectLinearDng,decodeLinearDngScene} from './linear-dng-reader.mjs';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
const E=globalThis.AdvancedColorEngine||colorModule.default;
import {decoderVersion} from './vendor/libraw-scene/decoder-version.js';

function nativeBayer(meta){
  const flip=meta.flip??0;
  return Number.isInteger(flip)&&flip>=0&&flip<=7&&meta.filters>1000&&meta.colors===3&&!meta.is_foveon&&!meta.bridge;
}

export async function produceScene(raw,bytes,{regionSource=false,retentionPolicy,fitGrid,onMosaic,sourceId,generation,storage='f16',storagePolicy=storage,sourceDevelop,whiteBalancePick,rawDeltaPayload,rawDeltaIdentity,warming,linearDngInfo,forceCpu=false}){
  if(typeof sourceId!=='string'||!sourceId||!Number.isSafeInteger(generation)||generation<1)throw Error(t('scene.raw.sceneSourceIdentityRequired.error', null, 'Scene source identity required'));
  sourceDevelop=SceneSourceWB.normalize(sourceDevelop);
  if(retentionPolicy!==undefined&&!['existing','exact-bayer-on-demand','exact-bayer-cold-fit'].includes(retentionPolicy))
    throw Object.assign(Error('Unknown RAW retention policy'),{code:'INVALID_SOURCE'});
  // Direct pure-JS LinearRaw DNG path: preserves full 16-bit/32-bit float precision
  // without Bayer re-mosaic, supports Deflate (Predictor 1/2/3), and handles >256 MiB DNGs.
  // Bayer/CFA DNGs (PhotometricInterpretation = 32803) return null here and use LibRaw untouched.
  const linearInfo=linearDngInfo!==undefined?linearDngInfo:inspectLinearDng(bytes);
  if(linearInfo){
    return decodeLinearDngScene(bytes,{
      sourceId,generation,storage,storagePolicy,sourceDevelop,whiteBalancePick,
      Engine:E,SceneColor:globalThis.SceneColor,SceneSourceWB:globalThis.SceneSourceWB
    },linearInfo);
  }
  raw.open(bytes,{});
  // Check geometry before unpacking large inputs. The default WebGPU
  // storage binding is 128 MiB and the retained source budget is 512 MiB.
  const cold=regionSource&&!sourceDevelop.rawDelta&&whiteBalancePick===undefined&&
    (fitGrid!==undefined||retentionPolicy==='exact-bayer-cold-fit');
  let stream=false;
  if(regionSource){
    const info=raw.metadata(false),pixels=info.raw_width*info.raw_height;
    const active=info.width*info.height;
    const required=active*2>128*1024*1024 || active*(storage==='f16'?6:12)>512*1024*1024;
    const memory=globalThis.navigator?.deviceMemory;
    const cpuOnly=Boolean(forceCpu||!globalThis.navigator?.gpu);
    const prefer=cold||retentionPolicy==='exact-bayer-on-demand'||(retentionPolicy===undefined&&
      (cpuOnly||(storage==='f16'&&(active>30_000_000||memory>0&&memory<=4))));
    if(!Number.isSafeInteger(pixels)||pixels<1||pixels>250_000_000)
      throw Object.assign(Error('Invalid RAW sensor size'),{code:'SCENE_RAW_UNSUPPORTED'});
    if(required||prefer||bytes.byteLength>256*1024*1024){
      // Unpack can rotate a sensor or synthesize RGGB from linear RGB.
      const meta=raw.metadata(true);
      const eligible=nativeBayer(meta)&&!sourceDevelop.rawDelta;
      // Preserve the original mandatory streaming and file-size guards on export.
      if((required||bytes.byteLength>256*1024*1024)&&
         (!eligible||required&&!Number.isInteger(meta.flip)||!prefer&&!meta.dng_version))
        throw Object.assign(Error('Large RAW requires native Bayer without NR'),{code:'SCENE_RAW_UNSUPPORTED'});
      stream=eligible&&(required||prefer);
      if(stream&&!cold)onMosaic?.();
    }
  }
  if(typeof raw.rawImageData!=='function')throw Object.assign(Error(t('scene.raw.unpackedSensorApiUnavailable.error', null, 'Unpacked sensor API unavailable')),{code:'SCENE_RAW_UNSUPPORTED'});
  const started=performance.now(),{packet,metadata}=SceneRawProfile.unpack(raw,bytes,{forDelta:!!sourceDevelop.rawDelta}),unpackMs=performance.now()-started;
  if(sourceDevelop.rawDelta){
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    if(sha!==rawDeltaIdentity?.sha256)throw RawDeltaWork.fail('RAW_DELTA_SOURCE_MISMATCH',t('scene.raw.hash.error', null, '실제 RAW 파일 hash가 delta 원본과 다릅니다.'));
    const prepared=await RawNRSensor.consume(packet,metadata,{sourceId,generation,identity:rawDeltaIdentity,recipe:sourceDevelop.rawDelta,payload:rawDeltaPayload});
    return developScenePacket(packet,metadata,{sourceId,generation,storage,storagePolicy,sourceDevelop,unpackMs,whiteBalancePick,identity:prepared.identity,byteBudget:prepared.byteBudget,forceCpu},prepared.frame);
  }
  stream=stream&&nativeBayer(metadata);
  // The caller owns the warm developer. A retained-only open has no GPU work.
  const wait=performance.now(),warm=stream&&!cold?null:await warming;
  const compileWaitMs=performance.now()-wait;
  const result=await developScenePacket(packet,metadata,{sourceId,generation,storage,storagePolicy,sourceDevelop,
    unpackMs,whiteBalancePick,stream,fitGrid:cold?(fitGrid??{}):undefined,developer:warm?.developer,forceCpu});
  if(warm)Object.assign(result.metrics,{compileMs:warm.compileMs,compileWaitMs});
  return result;
}

function retainMosaic(packet,metadata,sourceDevelop,storage,{onCpu=false}={}){
  if(!nativeBayer(metadata)||packet.raw_width*packet.raw_height>250_000_000||sourceDevelop.rawDelta)
    throw Object.assign(Error('Retained RAW requires native Bayer without NR'),{code:'SCENE_RAW_UNSUPPORTED'});
  const profile=SceneRawProfile.prepare(packet,metadata,{sourceDevelop});
  const {width:sensorWidth,height:sensorHeight,flip=0}=profile;
  if(flip!==(metadata.flip??0))throw Object.assign(Error('Mismatched Bayer orientation'),{code:'SCENE_RAW_UNSUPPORTED'});
  const width=flip>=4?sensorHeight:sensorWidth,height=flip>=4?sensorWidth:sensorHeight;
  const {raw_width,raw_height,left_margin,top_margin,raw_pitch,filters,colors,color_data}=metadata;
  const mosaic={width:sensorWidth,height:sensorHeight,sensorWidth,sensorHeight,displayWidth:width,displayHeight:height,
    raw_width,raw_height,left_margin,top_margin,raw_pitch,filters,colors,color_data,flip};
  return {image:{width,height,colors:1,data:packet.data,mosaic,storage,storageReason:'region-development'},profile,
    metrics:{producer:onCpu?'scene-cpu-f32-gradient-c1-v1':'scene-webgpu-f32-gradient-c1-v1',retainedLayout:'bayer-u16',
      highlightRecovery:{version:'pointwise-c1-camera-v1',mode:onCpu?'cpu-pointwise':'gpu-pointwise',onDemand:true}}};
}
// Explicit packet APIs share result/profile/WB handling; the file loader never
// guesses whether a Float32Array is an NR result.
export async function produceNormalizedScene(frame,packet,metadata,options){
  return developScenePacket(packet,metadata,options,frame);
}
export async function developScenePacket(packet,metadata,{sourceId,generation,storage='f16',storagePolicy=storage,sourceDevelop,unpackMs=0,picked,whiteBalancePick,developer:provided,cancelled=()=>false,byteBudget,identity,stream=false,fitGrid,forceCpu=false}={},normalizedFrame){
  if(typeof sourceId!=='string'||!sourceId||!Number.isSafeInteger(generation)||generation<1)throw Error(t('scene.raw.packetIdentity.error', null, 'Scene source identity required'));
  sourceDevelop=SceneSourceWB.normalize(sourceDevelop);
  if(normalizedFrame!==undefined&&(identity?.sourceId!==sourceId||identity?.generation!==generation))throw Object.assign(Error(t('scene.raw.normalizedIdentity.error', null, 'Normalized producer source identity mismatch')),{code:'SCENE_NORMALIZED_INVALID'});
  if(whiteBalancePick!==undefined){
    picked=SceneSourceWB.pick(packet,SceneRawProfile.prepare(packet,metadata),whiteBalancePick,SceneColor.inverse);
    sourceDevelop={...picked.sourceDevelop,...(sourceDevelop.rawDelta?{rawDelta:sourceDevelop.rawDelta}:{})};
  }
  const retain=stream&&normalizedFrame===undefined;
  const cold=retain&&fitGrid!==undefined&&whiteBalancePick===undefined;
  const developer=provided||(retain&&!cold?null:new SceneRawDeveloper({forceCpu}));
  const onCpu=Boolean(forceCpu||developer?.forceCpu||developer?.preferCpu||(!developer?.device&&!developer?.pipelineCache?.size&&!globalThis.navigator?.gpu));
  try{
    const result=retain ? retainMosaic(packet,metadata,sourceDevelop,storage,{onCpu}) :
      await (normalizedFrame===undefined?developer.develop(packet,metadata,{storage,sourceDevelop,cancelled,forceCpu}):developer.developNormalized(normalizedFrame,packet,metadata,{storage,sourceDevelop,cancelled,byteBudget,identity,forceCpu}));
    if(normalizedFrame!==undefined&&!result.sourceStage)throw Object.assign(Error(t('scene.raw.missingStage.error', null, 'Normalized developer omitted source stage identity')),{code:'SCENE_SOURCE_STAGE_INVALID'});
    const contract=()=>E.processing.colorContract(SceneColor.model,{sourceId,sourceGeneration:generation,cameraToDWG:result.profile.cameraToDWG,profile:result.profile.profile,decoder:{id:'libraw-scene-unpack',version:decoderVersion},storage:result.image.storage,storagePolicy,...(result.sourceStage?{sourceStage:result.sourceStage}:{}),...(sourceDevelop.whiteBalance.mode==='camera-gains'?{sourceDevelop,sourceDevelopKey:SceneSourceWB.key(sourceDevelop)}:{})});
    let colorContract=contract(),initialFit;
    if(cold){
      const {image}=result;
      const grid=SceneRegion.fitSize(image.width,image.height,fitGrid);
      const run=()=>developer.develop(packet,metadata,{storage:image.storage,sourceDevelop,cancelled,forceCpu,fit:{...grid,color:colorContract}});
      let output;
      try{output=await run();}
      catch(error){
        if(error.code!=='SCENE_HALF_RANGE_OVERFLOW'||image.storage!=='f16')throw error;
        // A late overflow invalidates even the first output row. Replay
        // from immutable Bayer with the same policy and a new source key.
        image.storage='f32';
        colorContract=contract();
        output=await run();
      }
      image.range=output.metrics.sourceRange;
      image.storageReason=image.storage==='f16'?'binary16-rne':
        image.range.min < -65504||image.range.max>65504?'half-range-promotion':'requested-f32';
      initialFit={...output.initialFit,sourceId,generation,sourceRange:image.range};
      Object.assign(result.metrics,output.metrics,{initialFitBytes:initialFit.data.byteLength});
    }
    return {image:{...result.image,colorContract},...(initialFit?{initialFit}:{}),...(result.sourceStage?{sourceKey:SceneColor.sourceKey(colorContract)}:{}),metadata:{width:result.image.width,height:result.image.height,camera_make:metadata.camera_make,camera_model:metadata.camera_model,
      lens_model:metadata.lens_model||metadata.lensModel||metadata.lens?.Lens||metadata.lens?.makernotes?.Lens,
      aperture:metadata.aperture,
      focal_len:metadata.focal_len??metadata.focalLength,iso_speed:metadata.iso_speed??metadata.iso,
      shutter:metadata.shutter,sourceBitDepth:metadata.color_data.raw_bps||Math.ceil(Math.log2(result.profile.white[0]+1)),decodedBitDepth:32,activeRegion:{...result.profile.active,rawHeight:packet.raw_height,width:result.profile.width,height:result.profile.height},orientation:result.profile.flip||0,developBackend:result.metrics.producer,highlightRecovery:result.metrics.highlightRecovery,normalization:result.sourceStage?{...result.profile.normalization,black:'already-normalized-not-subtracted',white:'already-normalized-not-divided'}:result.profile.normalization,...(result.sourceStage?{sourceStage:result.sourceStage}:{}),black:result.profile.black,white:result.profile.white,asShotWb:(metadata.asShotWb??metadata.color_data.cam_mul).slice(),wb:result.profile.wb,profile:result.profile.profile,sourceDevelop,...(picked?{whiteBalancePick:picked}:{})},metrics:{...result.metrics,unpackMs,decodeCount:normalizedFrame===undefined?1:0,decodedBytes:result.image.data.byteLength,retainedBytes:result.image.data.byteLength,sourceStorage:result.image.storage,storageReason:result.image.storageReason,sourceRange:result.image.range}};
  }finally{if(!provided)developer?.dispose();}
}
