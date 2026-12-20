(function(root,factory){const node=typeof module==='object'&&module.exports;const api=factory(node?require('./raw-nr-contract.js'):root.RawNRContract,node?require('./raw-delta-work.js'):root.RawDeltaWork,node?require('./scene-raw-profile.js'):root.SceneRawProfile,node?require('./raw-nr-profiles.js'):root.RawNRProfiles);root.RawNRSensor=api;if(node)module.exports=api;})(globalThis,function(N,D,P,profiles){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const budget=64_000_000*8*4,fail=(code,message)=>Object.assign(Error(message),{code});
  function describe(packet,metadata,{sourceId,generation,identity}){
    if(!identity?.assetId||!(/^[a-f0-9]{64}$/).test(identity.sha256||''))throw fail('RAW_DELTA_SOURCE_MISMATCH',t('raw.sensor.identity.error', null, '원본 identity가 필요합니다.'));
    const p=P.prepare(packet,metadata),phase=Array.from({length:4},(_,i)=>P.cfa(p.filters,i&1,i>>1)),row=phase.indexOf(0)>>1,labels=phase.map((c,i)=>c===0?'R':c===2?'B':(i>>1)===row?'G1':'G2');
    const input={format:'sensor-bayer-u16-v1',data:packet.data,rawWidth:packet.raw_width,rawHeight:packet.raw_height,stride:packet.raw_width,active:{x:packet.left_margin,y:packet.top_margin,width:p.width,height:p.height},cfa:{originSpace:'sensor',originX:packet.left_margin,originY:packet.top_margin,pattern:labels},black:p.black,white:p.white,wbApplied:false,sourceId,sensorGeneration:generation,sourceHash:identity.sha256,camera:{make:metadata.camera_make||"Generic",model:metadata.camera_model||"Unknown",iso:profiles.normalizeISO(metadata.iso_speed),dngNoiseProfile:metadata.dngNoiseProfile??metadata.dng_noise_profile??metadata.color_data?.dngNoiseProfile??metadata.color_data?.noise_profile}};
    const descriptor=N.describe(input),basis={version:1,source:{assetId:identity.assetId,sha256:identity.sha256},cfa:labels.map(c=>c[0]).join(''),active:{width:p.width,height:p.height,rawWidth:packet.raw_width,rawHeight:packet.raw_height,left:packet.left_margin,top:packet.top_margin},normalization:{version:1,space:'normalized-bayer-before-wb-v1',black:p.black.slice(),white:p.white.slice()}};
    return {input,descriptor,basis};
  }
  function original(sensor){const d=sensor.descriptor,out=new Float32Array(d.active.width*d.active.height);for(let y=0;y<d.active.height;y++)for(let x=0;x<d.active.width;x++){const c=N.channels.indexOf(d.localPattern[(y&1)*2+(x&1)]);out[y*d.active.width+x]=(sensor.input.data[(y+d.active.y)*d.stride+x+d.active.x]-d.black[c])/(d.white[c]-d.black[c]);}return out;}
  function pack(sensor,strength){return N.prepare(sensor.input,{version:N.version,strength},profiles,{byteBudget:budget});}
  function recipe(sensor,packed,tiling){D.assertBasis(sensor.basis);const p=packed.profile;return {version:1,basis:sensor.basis,model:D.model,profile:{version:1,id:p.id,iso:p.iso,a:Array(4).fill(p.a),b:Array(4).fill(p.b)},strength:packed.recipe.strength,sigmaScale:3.1,tiling};}
  function delta(sensor,qNR){const q=original(sensor);if(!(qNR instanceof Float32Array)||qNR.length!==q.length||!qNR.every(Number.isFinite))throw fail('NR_OUTPUT',t('raw.sensor.result.error', null, '잘못된 normalized 모델 결과입니다.'));const out=new Float32Array(q.length);for(let i=0;i<q.length;i++)out[i]=qNR[i]-q[i];return out;}
  async function consume(packet,metadata,{sourceId,generation,identity,recipe:stored,payload}){
    D.assertRecipe(stored);if(stored.tiling.id!=='packed-global-reflect-core256-halo128-phase0-v1'||stored.tiling.coreWidth!==256||stored.tiling.coreHeight!==256||stored.tiling.halo!==128||stored.tiling.phase!==0)throw fail('NR_TILING_UNSUPPORTED',t('raw.sensor.tiles.error', null, '저장된 tile 계약을 지원하지 않습니다.'));const sensor=describe(packet,metadata,{sourceId,generation,identity});if(D.canonical(sensor.basis)!==D.canonical(stored.basis))throw fail('RAW_DELTA_BASIS',t('raw.sensor.basis.error', null, '저장된 delta와 실제 센서 basis가 다릅니다.'));
    const packed=pack(sensor,stored.strength),expected=recipe(sensor,packed,stored.tiling);if(D.canonical(expected.profile)!==D.canonical(stored.profile))throw fail('NR_PROFILE_UNSUPPORTED',t('raw.sensor.profile.error', null, '저장된 profile과 지원 profile이 다릅니다.'));
    await D.verify(stored.payload,payload);const view=new DataView(await payload.arrayBuffer()),data=original(sensor);for(let i=0;i<data.length;i++)data[i]+=view.getFloat32(i*4,true);
    const d=sensor.descriptor,frame={format:'normalized-bayer-f32-v1',data,width:d.active.width,height:d.active.height,stride:d.active.width,cfa:{pattern:d.localPattern.slice(),originSpace:'active',originX:0,originY:0},sensorOffset:{x:d.active.x,y:d.active.y},normalization:{version:N.normalizationVersion,inputUnits:'sensor-code',outputUnits:'normalized-linear-sensor',black:d.black.slice(),white:d.white.slice(),blackSubtracted:true,whiteScaled:true,wbApplied:false},nrFingerprint:packed.fingerprint};
    const sensorSha256=await (async()=>{const h=await crypto.subtle.digest('SHA-256',packet.data);return Array.from(new Uint8Array(h),v=>v.toString(16).padStart(2,'0')).join('');})();
    return {frame,identity:{sourceId,generation,sourceHash:identity.sha256,sensorSha256,nrFingerprint:packed.fingerprint},byteBudget:budget};
  }
  return Object.freeze({budget,describe,original,pack,recipe,delta,consume});
});
