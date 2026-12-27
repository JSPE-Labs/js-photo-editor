import * as colorModule from './color-engine.js';import './scene-tone.js';import './scene-balance.js';import './scene-curves.js';import './scene-oklab.js';import './scene-wheels.js';import './scene-film.js';import './scene-effects.js';import './scene-optics.js';import './scene-lut.js';import './scene-color.js';
import './ainr-execution.js';import './raw-delta-work.js';import './scene-source-wb.js';import './scene-raw-profile.js';
import './raw-nr-contract.js';import './raw-nr-profiles.js';import './raw-nr-sensor.js';
import {SceneRawDeveloper} from './scene-raw-gpu.js';
import {f32ToHalfRne,developLinearRgbWasm} from './scene-raw-cpu.js';
import {inspectLinearDng,decodeLinearDngScene} from './linear-dng-reader.mjs';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
const E=globalThis.AdvancedColorEngine||colorModule.default;
import {decoderVersion} from './vendor/libraw-scene/decoder-version.js';

const cleanMetaText=v=>typeof v==='string'?v.replace(/\0/g,'').trim().replace(/\s+/g,' '):'';
function nativeBayer(meta,options){
  return SceneRawProfile.isNativeBayer(meta,options);
}
function isExecutableBayerPacket(packet,metadata,{allowDefaultFlip=false}={}){
  if(!packet||packet.linearRgb||!metadata)return false;
  const flip=allowDefaultFlip&&metadata.flip===undefined?0:metadata.flip;
  if(!Number.isInteger(flip)||flip<0||flip>7)return false;
  const dimsMatch=(metadata.width===packet.width&&metadata.height===packet.height)||
    (flip>=4&&metadata.width===packet.height&&metadata.height===packet.width);
  if(!dimsMatch)return false;
  return nativeBayer({
    ...metadata,flip,
    width:packet.width,height:packet.height,
    raw_width:packet.raw_width,raw_height:packet.raw_height,
    left_margin:packet.left_margin,top_margin:packet.top_margin,
  },{requireGeometry:true,requirePitch:true,requireExplicitFlip:true});
}
const f32=Math.fround;
function smoothstep32(e0,e1,x){
  let u=f32(f32(x-e0)/f32(e1-e0));
  if(u<0)u=0;else if(u>1)u=1;
  return f32(f32(u*u)*f32(3-f32(2*u)));
}
function pos32(x){
  let u=f32(x*1000);
  if(u<0)u=0;else if(u>1)u=1;
  return f32(f32(x*u)*f32(2-u));
}
async function developLinearRgbPacket(packet,metadata,{storage='f16',sourceDevelop,cancelled=()=>false,cpuEngine='auto'}){
  const check=()=>{if(cancelled())throw Object.assign(Error('Scene RAW cancelled'),{name:'AbortError',code:'ABORTED'});};
  check();
  const start=performance.now();
  const profile=SceneRawProfile.prepareLinearRgb(packet,metadata,{sourceDevelop});
  const w=profile.width,h=profile.height,flip=profile.flip??0;
  const swap=flip>=4,displayWidth=swap?h:w,displayHeight=swap?w:h;
  const flipX=(flip&1)!==0,flipY=(flip&2)!==0;
  const totalSamples=displayWidth*displayHeight*3;
  const invWhite=f32(1/65535);
  const wb0=f32(profile.wb[0]),wb1=f32(profile.wb[1]),wb2=f32(profile.wb[2]);
  const c00=f32(profile.cameraToDWG[0][0]),c01=f32(profile.cameraToDWG[0][1]),c02=f32(profile.cameraToDWG[0][2]);
  const c10=f32(profile.cameraToDWG[1][0]),c11=f32(profile.cameraToDWG[1][1]),c12=f32(profile.cameraToDWG[1][2]);
  const c20=f32(profile.cameraToDWG[2][0]),c21=f32(profile.cameraToDWG[2][1]),c22=f32(profile.cameraToDWG[2][2]);
  const gapR=f32(f32(f32(wb1+wb2)-1)-wb0),gapB=f32(f32(f32(wb0+wb1)-1)-wb2);
  const rangeR=f32(f32(0.55*smoothstep32(-0.015,0.295,gapR))+f32(0.45*smoothstep32(0.74,1.2,gapR)));
  const rangeB=f32(f32(0.55*smoothstep32(-0.015,0.295,gapB))+f32(0.45*smoothstep32(0.74,1.2,gapB)));
  const wbFastSafe=Number.isFinite(wb0)&&Number.isFinite(wb1)&&Number.isFinite(wb2)&&
    wb0>0&&wb1>0&&wb2>0&&wb0<=1024&&wb1<=1024&&wb2<=1024&&
    Number.isFinite(rangeR)&&Number.isFinite(rangeB);
  const src=packet.data,rawWidth=packet.raw_width,left=packet.left_margin,top=packet.top_margin;
  const isXtrans=metadata.bridge==='xtrans-linear-rgb-v2'||metadata.filters===9;

  async function runPass(targetStorage){
    if(cpuEngine!=='js'){
      try{
        const wasmRes=await developLinearRgbWasm(packet,profile,{storage:targetStorage,cancelled});
        if(wasmRes)return wasmRes;
      }catch(err){
        if(err?.name==='AbortError'||err?.code==='ABORTED'||
           err?.code==='NONFINITE_SCENE'||err?.code==='SCENE_HALF_RANGE_OVERFLOW'||
           err?.code==='SOURCE_BUDGET'||err?.code==='INVALID_SOURCE'){
          throw err;
        }
      }
    }
    const isHalf=targetStorage==='f16';
    if(totalSamples*(isHalf?2:4)>SceneRawProfile.LIMITS.maxRetainedLinearRgbBytes)
      throw Object.assign(Error('Linear RGB scene exceeds 512 MiB retained memory budget'),{code:'SOURCE_BUDGET'});
    if(!(src instanceof Uint16Array)||!Number.isSafeInteger(rawWidth)||!Number.isSafeInteger(left)||!Number.isSafeInteger(top)||
       left<0||top<0||rawWidth<left+w||((top+h-1)*rawWidth+left+w)*3>src.length)
      throw Object.assign(Error('Linear RGB input buffer is truncated or has invalid geometry'),{code:'INVALID_SOURCE'});
    const out=isHalf?new Uint16Array(totalSamples):new Float32Array(totalSamples);
    let min=Infinity,max=-Infinity,negative=0,aboveOne=0;
    let nextYieldAt=performance.now()+24;
    for(let y=0;y<h;y++){
      if((y&31)===0){
        check();
        if(performance.now()>=nextYieldAt){
          await new Promise(r=>setTimeout(r,0));
          check();
          nextYieldAt=performance.now()+24;
        }
      }
      const dy=flipY?h-1-y:y;
      let si=((top+y)*rawWidth+left)*3;
      for(let x=0;x<w;x++,si+=3){
        const qr=f32(src[si]*invWhite),qg=f32(src[si+1]*invWhite),qb=f32(src[si+2]*invWhite);
        let vr,vg,vb;
        if(wbFastSafe&&qr<0.85&&qg<0.85&&qb<0.85){
          vr=f32(f32(qr*wb0)+0);vg=f32(f32(qg*wb1)+0);vb=f32(f32(qb*wb2)+0);
        }else{
          // Pointwise C1 camera highlight recovery prevents clipped-green magenta while preserving HDR >1.0 headroom.
          const mr=f32(qr*wb0),mg=f32(qg*wb1),mb=f32(qb*wb2);
          const wR=smoothstep32(0.85,0.995,qr),wG=smoothstep32(0.85,0.995,qg),wB=smoothstep32(0.85,0.995,qb);
          const camR=f32(mr-pos32(f32(f32(qr-0.999)*wb0))),camG=f32(mg-pos32(f32(f32(qg-0.999)*wb1))),camB=f32(mb-pos32(f32(f32(qb-0.999)*wb2)));
          const upperR=f32(camG+pos32(f32(camB-camG))),upperB=f32(camR+pos32(f32(camG-camR)));
          const strR=smoothstep32(0.23,0.99,qr),strG=smoothstep32(0.23,0.99,qg),strB=smoothstep32(0.23,0.99,qb);
          const presR=f32(1-f32(f32(1-wG)*f32(1-wB))),presB=f32(1-f32(f32(1-wR)*f32(1-wG)));
          const supR=f32(f32(presR*strG)*strB),supB=f32(f32(presB*strR)*strG);
          const omR=f32(1-smoothstep32(0.07,0.94,qr)),omR2=f32(omR*omR),broadenR=f32(1-f32(f32(omR2*omR2)*omR));
          const omB=f32(1-smoothstep32(0.07,0.94,qb)),omB2=f32(omB*omB),broadenB=f32(1-f32(f32(omB2*omB2)*omB));
          const softR=f32(camR+f32(f32(f32(supR*rangeR)*broadenR)*pos32(f32(upperR-camR))));
          const softG=camG;
          const softB=f32(camB+f32(f32(f32(supB*rangeB)*broadenB)*pos32(f32(upperB-camB))));
          let dif=f32(softG-softB),jk=f32(softG+softB),bias=f32(f32(0.47*f32(dif*dif))/f32(f32(jk*jk)+0.001));
          let donor=f32(f32(0.5*f32(f32(jk+f32(wG*pos32(f32(softB-softG))))+f32(wB*pos32(f32(softG-softB)))))-f32(bias*f32(f32(pos32(dif)*f32(1-wB))+f32(pos32(-dif)*f32(1-wG)))));
          vr=f32(softR+f32(wR*pos32(f32(donor-softR))));
          dif=f32(softB-softR);jk=f32(softB+softR);bias=f32(f32(0.47*f32(dif*dif))/f32(f32(jk*jk)+0.001));
          donor=f32(f32(0.5*f32(f32(jk+f32(wB*pos32(f32(softR-softB))))+f32(wR*pos32(f32(softB-softR)))))-f32(bias*f32(f32(pos32(dif)*f32(1-wR))+f32(pos32(-dif)*f32(1-wB)))));
          vg=f32(softG+f32(wG*pos32(f32(donor-softG))));
          dif=f32(softR-softG);jk=f32(softR+softG);bias=f32(f32(0.47*f32(dif*dif))/f32(f32(jk*jk)+0.001));
          donor=f32(f32(0.5*f32(f32(jk+f32(wR*pos32(f32(softG-softR))))+f32(wG*pos32(f32(softR-softG)))))-f32(bias*f32(f32(pos32(dif)*f32(1-wG))+f32(pos32(-dif)*f32(1-wR)))));
          vb=f32(softB+f32(wB*pos32(f32(donor-softB))));
        }
        const dr=f32(f32(f32(c00*vr)+f32(c01*vg))+f32(c02*vb));
        const dg=f32(f32(f32(c10*vr)+f32(c11*vg))+f32(c12*vb));
        const db=f32(f32(f32(c20*vr)+f32(c21*vg))+f32(c22*vb));
        if(!Number.isFinite(dr)||!Number.isFinite(dg)||!Number.isFinite(db))
          throw Object.assign(Error('Scene contains NaN/Infinity'),{code:'NONFINITE_SCENE'});
        if(dr<min)min=dr;if(dg<min)min=dg;if(db<min)min=db;
        if(dr>max)max=dr;if(dg>max)max=dg;if(db>max)max=db;
        if(min===0&&(Object.is(dr,-0)||Object.is(dg,-0)||Object.is(db,-0)))min=-0;
        if(max===0&&(Object.is(dr,0)||Object.is(dg,0)||Object.is(db,0)))max=0;
        negative+=(dr<0)+(dg<0)+(db<0);
        aboveOne+=(dr>1)+(dg>1)+(db>1);
        const dx=flipX?w-1-x:x;
        const dst=(swap?dx*h+dy:dy*w+dx)*3;
        if(isHalf){
          if(dr<-65504||dr>65504||dg<-65504||dg>65504||db<-65504||db>65504)
            throw Object.assign(Error('Scene stripe exceeds binary16 range'),{code:'SCENE_HALF_RANGE_OVERFLOW'});
          out[dst]=f32ToHalfRne(dr);out[dst+1]=f32ToHalfRne(dg);out[dst+2]=f32ToHalfRne(db);
        }else{
          out[dst]=dr;out[dst+1]=dg;out[dst+2]=db;
        }
      }
    }
    return {data:out,storage:targetStorage,range:{samples:totalSamples,min,max,negative,aboveOne},cpuKernel:'js-f32'};
  }
  let stored,storageReason;
  try{
    stored=await runPass(storage==='f16'?'f16':'f32');
    storageReason=stored.storage==='f16'?'binary16-rne':'requested-f32';
  }catch(err){
    if(err?.code!=='SCENE_HALF_RANGE_OVERFLOW'||storage!=='f16')throw err;
    stored=await runPass('f32');
    storageReason='half-range-promotion';
  }
  const developMs=performance.now()-start;
  const producer=isXtrans?'scene-linear-rgb-xtrans-v2':'scene-linear-rgb-raw-v2';
  return {
    image:{width:displayWidth,height:displayHeight,colors:3,data:stored.data,storage:stored.storage,storageReason,range:stored.range},
    profile,
    metrics:{
      highlightRecovery:{version:'pointwise-c1-camera-v1',mode:'linear-rgb-pointwise',pixels:w*h},
      highlightRecoveryBytes:0,recoveryMs:0,producer,cpuKernel:stored.cpuKernel||'js-f32',computePrecision:'f32',
      sourceRange:stored.range,storeMs:0,gpuInitMs:0,developMs,totalMs:developMs,
      gpuBytes:0,readbackBytes:0,adapter:null
    }
  };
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
  let stream=false,required=false;
  if(regionSource){
    const info=raw.metadata(false),pixels=info.raw_width*info.raw_height;
    const active=info.width*info.height;
    required=active*2>128*1024*1024 || active*(storage==='f16'?6:12)>512*1024*1024;
    const memory=globalThis.navigator?.deviceMemory;
    const cpuOnly=Boolean(forceCpu||!globalThis.navigator?.gpu);
    const prefer=cold||retentionPolicy==='exact-bayer-on-demand'||(retentionPolicy===undefined&&
      (cpuOnly||(storage==='f16'&&(active>30_000_000||memory>0&&memory<=4))));
    if(!Number.isSafeInteger(pixels)||pixels<1||pixels>SceneRawProfile.LIMITS.maxDirectSensorPixels)
      throw Object.assign(Error('Invalid RAW sensor size'),{code:'SCENE_RAW_UNSUPPORTED'});
    if(required||prefer||bytes.byteLength>256*1024*1024){
      // Unpack can rotate a sensor or decode 3-channel linear RGB for X-Trans/LinearRaw.
      const meta=raw.metadata(true);
      const eligible=nativeBayer(meta)&&!sourceDevelop.rawDelta;
      // Keep the 256 MiB non-DNG file-size cap; allow any real 2x2 Bayer RAW
      // (DNG or non-DNG, including >42.6MP NEF/RAF/3FR/FFF) to stream cleanly.
      if(bytes.byteLength>256*1024*1024&&!meta.dng_version)
        throw Object.assign(Error('Large non-DNG RAW exceeds 256 MiB file limit'),{code:'SCENE_RAW_UNSUPPORTED'});
      if((required||bytes.byteLength>256*1024*1024)&&
         (!eligible||required&&!Number.isInteger(meta.flip)))
        throw Object.assign(Error('Large RAW requires native Bayer without NR'),{code:'SCENE_RAW_UNSUPPORTED'});
      stream=eligible&&(required||prefer);
      if(stream&&!cold)onMosaic?.();
    }
  }
  if(typeof raw.rawImageData!=='function'&&typeof raw.imageData!=='function')throw Object.assign(Error(t('scene.raw.unpackedSensorApiUnavailable.error', null, 'Unpacked sensor API unavailable')),{code:'SCENE_RAW_UNSUPPORTED'});
  const started=performance.now(),{packet,metadata}=SceneRawProfile.unpack(raw,bytes,{forDelta:!!sourceDevelop.rawDelta}),unpackMs=performance.now()-started;
  if(sourceDevelop.rawDelta){
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
    if(sha!==rawDeltaIdentity?.sha256)throw RawDeltaWork.fail('RAW_DELTA_SOURCE_MISMATCH',t('scene.raw.hash.error', null, '실제 RAW 파일 hash가 delta 원본과 다릅니다.'));
    const prepared=await RawNRSensor.consume(packet,metadata,{sourceId,generation,identity:rawDeltaIdentity,recipe:sourceDevelop.rawDelta,payload:rawDeltaPayload});
    return developScenePacket(packet,metadata,{sourceId,generation,storage,storagePolicy,sourceDevelop,unpackMs,whiteBalancePick,identity:prepared.identity,byteBudget:prepared.byteBudget,forceCpu},prepared.frame);
  }
  stream=stream&&isExecutableBayerPacket(packet,metadata);
  if(required&&!stream)throw Object.assign(Error('Required Bayer streaming unavailable'),{code:'SCENE_RAW_UNSUPPORTED'});
  // The caller owns the warm developer. A retained-only or direct linear RGB open has no GPU work.
  const wait=performance.now(),warm=(packet.linearRgb||(stream&&!cold))?null:await warming;
  const compileWaitMs=performance.now()-wait;
  const result=await developScenePacket(packet,metadata,{sourceId,generation,storage,storagePolicy,sourceDevelop,
    unpackMs,whiteBalancePick,stream,fitGrid:cold?(fitGrid??{}):undefined,developer:warm?.developer,forceCpu});
  if(warm)Object.assign(result.metrics,{compileMs:warm.compileMs,compileWaitMs});
  return result;
}

function retainMosaic(packet,metadata,sourceDevelop,storage,{onCpu=false}={}){
  if(!isExecutableBayerPacket(packet,metadata,{allowDefaultFlip:true})||!(packet?.data instanceof Uint16Array)||packet.data.length!==packet.raw_width*packet.raw_height||packet.raw_width*packet.raw_height>SceneRawProfile.LIMITS.maxDirectSensorPixels||sourceDevelop.rawDelta)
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
export async function developScenePacket(packet,metadata,{sourceId,generation,storage='f16',storagePolicy=storage,sourceDevelop,unpackMs=0,picked,whiteBalancePick,developer:provided,cancelled=()=>false,byteBudget,identity,stream=false,fitGrid,forceCpu=false,cpuEngine='auto'}={},normalizedFrame){
  if(typeof sourceId!=='string'||!sourceId||!Number.isSafeInteger(generation)||generation<1)throw Error(t('scene.raw.packetIdentity.error', null, 'Scene source identity required'));
  sourceDevelop=SceneSourceWB.normalize(sourceDevelop);
  if(normalizedFrame!==undefined&&(identity?.sourceId!==sourceId||identity?.generation!==generation))throw Object.assign(Error(t('scene.raw.normalizedIdentity.error', null, 'Normalized producer source identity mismatch')),{code:'SCENE_NORMALIZED_INVALID'});
  if(whiteBalancePick!==undefined){
    picked=SceneSourceWB.pick(packet,SceneRawProfile.prepare(packet,metadata),whiteBalancePick,SceneColor.inverse);
    sourceDevelop={...picked.sourceDevelop,...(sourceDevelop.rawDelta?{rawDelta:sourceDevelop.rawDelta}:{})};
  }
  const directLinear=Boolean(packet?.linearRgb)&&normalizedFrame===undefined;
  const retain=stream&&!directLinear&&normalizedFrame===undefined;
  const cold=retain&&fitGrid!==undefined&&whiteBalancePick===undefined;
  const developer=provided||(directLinear||(retain&&!cold)?null:new SceneRawDeveloper({forceCpu}));
  const onCpu=Boolean(forceCpu||developer?.forceCpu||developer?.preferCpu||(!developer?.device&&!developer?.pipelineCache?.size&&!globalThis.navigator?.gpu));
  try{
    const result=directLinear ? await developLinearRgbPacket(packet,metadata,{storage,sourceDevelop,cancelled,cpuEngine}) :
      retain ? retainMosaic(packet,metadata,sourceDevelop,storage,{onCpu}) :
      await (normalizedFrame===undefined?developer.develop(packet,metadata,{storage,sourceDevelop,cancelled,forceCpu}):developer.developNormalized(normalizedFrame,packet,metadata,{storage,sourceDevelop,cancelled,byteBudget,identity,forceCpu}));
    if(normalizedFrame!==undefined&&!result.sourceStage)throw Object.assign(Error(t('scene.raw.missingStage.error', null, 'Normalized developer omitted source stage identity')),{code:'SCENE_SOURCE_STAGE_INVALID'});
    const decoderVer=directLinear&&metadata.bridge?`${metadata.bridge}:${decoderVersion}`:decoderVersion;
    const contract=()=>E.processing.colorContract(SceneColor.model,{sourceId,sourceGeneration:generation,cameraToDWG:result.profile.cameraToDWG,profile:result.profile.profile,decoder:{id:'libraw-scene-unpack',version:decoderVer},storage:result.image.storage,storagePolicy,...(directLinear&&metadata.inputContract?{inputContract:metadata.inputContract}:{}),...(result.sourceStage?{sourceStage:result.sourceStage}:{}),...(sourceDevelop.whiteBalance.mode==='camera-gains'?{sourceDevelop,sourceDevelopKey:SceneSourceWB.key(sourceDevelop)}:{})});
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
    const cleanMake=cleanMetaText(metadata.camera_make)||metadata.camera_make;
    const cleanModel=cleanMetaText(metadata.camera_model)||metadata.camera_model;
    const cleanLens=cleanMetaText(metadata.lens_model||metadata.lensModel||metadata.lens?.Lens||metadata.lens?.makernotes?.Lens)||undefined;
    return {image:{...result.image,colorContract},...(initialFit?{initialFit}:{}),...(result.sourceStage?{sourceKey:SceneColor.sourceKey(colorContract)}:{}),metadata:{width:result.image.width,height:result.image.height,camera_make:cleanMake,camera_model:cleanModel,
      ...(metadata.normalized_make?{normalized_make:cleanMetaText(metadata.normalized_make)}:{}),
      ...(metadata.normalized_model?{normalized_model:cleanMetaText(metadata.normalized_model)}:{}),
      lens_model:cleanLens,
      aperture:metadata.aperture,
      focal_len:metadata.focal_len??metadata.focalLength,iso_speed:metadata.iso_speed??metadata.iso,
      shutter:metadata.shutter,sourceBitDepth:metadata.color_data.raw_bps||Math.ceil(Math.log2(result.profile.white[0]+1)),decodedBitDepth:32,activeRegion:{...result.profile.active,rawHeight:packet.raw_height,width:result.profile.width,height:result.profile.height},orientation:result.profile.flip||0,developBackend:result.metrics.producer,highlightRecovery:result.metrics.highlightRecovery,normalization:result.sourceStage?{...result.profile.normalization,black:'already-normalized-not-subtracted',white:'already-normalized-not-divided'}:result.profile.normalization,...(result.sourceStage?{sourceStage:result.sourceStage}:{}),black:result.profile.black,white:result.profile.white,asShotWb:(metadata.asShotWb??metadata.color_data.cam_mul).slice(),wb:result.profile.wb,profile:result.profile.profile,sourceDevelop,...(picked?{whiteBalancePick:picked}:{})},metrics:{...result.metrics,unpackMs,decodeCount:normalizedFrame===undefined?1:0,decodedBytes:result.image.data.byteLength,retainedBytes:result.image.data.byteLength,sourceStorage:result.image.storage,storageReason:result.image.storageReason,sourceRange:result.image.range}};
  }finally{if(!provided)developer?.dispose();}
}
