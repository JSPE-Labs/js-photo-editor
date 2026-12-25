import LibRaw from './vendor/libraw-scene/libraw.js';
import { formatRawDecodeError } from './linear-dng-reader.mjs';
import './color-engine.js';import './scene-tone.js';import './scene-balance.js';import './scene-curves.js';import './scene-oklab.js';import './scene-wheels.js';import './scene-film.js';import './scene-effects.js';import './scene-optics.js';import './scene-lut.js';import './scene-color.js';import './ainr-execution.js';import './raw-delta-work.js';import './scene-source-wb.js';import './scene-raw-profile.js';import './raw-nr-contract.js';import './raw-nr-profiles.js';import './raw-nr-sensor.js';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
self.onmessage=async({data:{file,request}})=>{let raw,module;try{
  const mark=stage=>self.postMessage({progress:{phase:t('raw.nr.prepare.phase', null, '원본 센서 준비'),stage}});mark('sensor-file-hash');
  const bytes=new Uint8Array(await file.arrayBuffer()),sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
  if(sha!==request.source.identity.sha256)throw RawDeltaWork.fail('RAW_DELTA_SOURCE_MISMATCH',t('raw.nr.hash.error', null, '추론 원본 hash가 다릅니다.'));
  mark('sensor-wasm-init');const wasmMemory=new WebAssembly.Memory({initial:4096,maximum:32768,shared:true});module=await LibRaw({wasmMemory});mark('sensor-wasm-ready');raw=new module.LibRaw();mark('sensor-open');raw.open(bytes,{});mark('sensor-unpack');const {packet,metadata}=SceneRawProfile.unpack(raw,bytes);mark('sensor-describe');const sensor=RawNRSensor.describe(packet,metadata,{sourceId:request.source.identity.assetId,generation:1,identity:request.source.identity});
  // Reject an unsavable delta before allocating a full-frame tensor.
  RawDeltaWork.assertBasis(sensor.basis);mark('sensor-pack');const packed=RawNRSensor.pack(sensor,request.strength);mark('sensor-pad');const padded=RawNRContract.pad(packed,{byteBudget:RawNRSensor.budget});mark('sensor-original');const original=RawNRSensor.original(sensor),recipe=RawNRSensor.recipe(sensor,packed,{version:1,id:'packed-global-reflect-core256-halo128-phase0-v1',coreWidth:256,coreHeight:256,halo:128,phase:0});
  const {asShotWb}=metadata;
  if(request.execution&&!AINRExecution.equal(asShotWb,request.execution.asShotWb))throw Error(t('raw.nr.sensorRequestAsShotWbMismatch.error', null, 'Sensor/request as-shot WB mismatch'));
  self.postMessage({packed:{...packed,data:padded.data,shape:padded.shape},original,recipe,camera:sensor.input.camera,asShotWb:asShotWb.slice()},[padded.data.buffer,original.buffer]);
}catch(error){const formatted=formatRawDecodeError(error,module);self.postMessage({error:{code:error?.code||'NR_PACK',message:formatted.message}});}finally{raw?.delete?.();}};
