(function(root,factory){const api=factory();root.SceneNormalizedBayer=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  'use strict';
  const version='normalized-bayer-f32-v1',normalizationVersion='sensor-clip-rgbg-sigma3.1-v1';
  const fail=message=>Object.assign(Error(message),{code:'SCENE_NORMALIZED_INVALID'});
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b),hashPattern=/^[a-f0-9]{64}$/;
  const hash=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(data.buffer,data.byteOffset,data.byteLength))),v=>v.toString(16).padStart(2,'0')).join('');
  function validate(frame,packet,p,identity){
    if(!(packet.data.buffer instanceof ArrayBuffer))throw fail('Original sensor must have a non-shared immutable input lease');
    if(frame?.format!==version||!(frame.data instanceof Float32Array)||!(frame.data.buffer instanceof ArrayBuffer)||frame.width!==p.width||frame.height!==p.height||frame.stride!==p.width||frame.data.length!==p.width*p.height)throw fail('Explicit contiguous active f32 Bayer plane required');
    if(!identity||typeof identity.sourceId!=='string'||!identity.sourceId||!Number.isSafeInteger(identity.generation)||identity.generation<1||!hashPattern.test(identity.sourceHash)||!hashPattern.test(identity.sensorSha256)||identity.nrFingerprint!==frame.nrFingerprint||typeof frame.nrFingerprint!=='string'||frame.nrFingerprint.length>8192)throw fail('Original sensor identity and expected NR fingerprint required');
    if(frame.sourceId!==undefined&&frame.sourceId!==identity.sourceId||frame.sourceGeneration!==undefined&&frame.sourceGeneration!==identity.generation)throw fail('Normalized frame source token mismatch');
    const norm=frame.normalization;
    if(norm?.version!==normalizationVersion||norm.blackSubtracted!==true||norm.whiteScaled!==true||norm.wbApplied!==false||norm.inputUnits!=='sensor-code'||norm.outputUnits!=='normalized-linear-sensor'||!equal(norm.black,p.black)||!equal(norm.white,p.white))throw fail('Normalization/levels/WB flags mismatch');
    if(frame.cfa?.originSpace!=='active'||frame.cfa.originX!==0||frame.cfa.originY!==0||!equal(frame.sensorOffset,{x:packet.left_margin,y:packet.top_margin}))throw fail('Active CFA origin mismatch');
    const color=(x,y)=>{const c=(p.filters>>>((((y<<1)&14)+(x&1))<<1))&3;return c===3?1:c;},phase=Array.from({length:4},(_,i)=>color(i&1,i>>1)),redRow=phase.indexOf(0)>>1;
    const local=phase.map((c,i)=>c===0?'R':c===2?'B':(i>>1)===redRow?'G1':'G2');
    if(!equal(frame.cfa.pattern,local))throw fail('CFA phase mismatch');
    let fp;try{fp=JSON.parse(frame.nrFingerprint);}catch{throw fail('Malformed NR fingerprint');}
    if(!Array.isArray(fp)||fp.length!==21||fp[0]!=='raw-nr-contract-v1'||fp[1]!==identity.sourceId||fp[2]!==identity.generation||fp[3]!==identity.sourceHash||!equal(fp[4],{x:packet.left_margin,y:packet.top_margin,width:p.width,height:p.height})||!equal(fp[6],p.black)||!equal(fp[7],p.white)||fp[18]!==normalizationVersion||fp[19]!=='sensor-odd-reflect101-packed-symmetric4-v1'||fp[20]!=='whole-packet-v1')throw fail('NR fingerprint/source/geometry/version mismatch');
    const cfa=fp[5],parity=x=>(x%2+2)%2;
    if(cfa?.originSpace!=='sensor'||!Number.isSafeInteger(cfa.originX)||!Number.isSafeInteger(cfa.originY)||!Array.isArray(cfa.pattern)||cfa.pattern.length!==4||!equal(Array.from({length:4},(_,i)=>cfa.pattern[parity(packet.top_margin+(i>>1)-cfa.originY)*2+parity(packet.left_margin+(i&1)-cfa.originX)]),local))throw fail('NR native CFA fingerprint mismatch');
    let maximum=0;if(!frame.data.every(v=>{maximum=Math.max(maximum,Math.abs(v));return Number.isFinite(v);}))throw fail('Nonfinite normalized sample');
    // A finite input can still overflow AHD's squared Lab distances. Reject
    // that domain explicitly rather than letting Inf choose a direction.
    const matrixNorm=m=>Math.max(...m.map(row=>row.reduce((sum,v)=>sum+Math.abs(v),0))),rawBound=maximum*Math.max(...p.wb)*1.000002,labBound=1000*(8*3*rawBound*matrixNorm(p.labMatrix)+1)+16,limit=3.4028234663852886e38;
    if(rawBound>limit/8||labBound>Math.sqrt(limit/8)||3*rawBound*matrixNorm(p.cameraToDWG)>limit)throw Object.assign(Error('Normalized Bayer exceeds finite AHD intermediate range'),{code:'SCENE_NORMALIZED_RANGE'});
    return Object.freeze({...identity});
  }
  function allocation(width,height,storage,packetBytes){
    const pixels=width*height,n=width*Math.min(height,140),recoveryScratch=Math.ceil(width/8)*Math.ceil(height/8)*31,gpuBytes=pixels*8+n*76+width*128*32+240;
    const cpuBytes=pixels*(20+(storage==='f16'?6:0))+Math.max(packetBytes,pixels*4)+recoveryScratch;
    return {gpuBytes,cpuBytes,recoveryScratch,totalBytes:gpuBytes+cpuBytes};
  }
  async function prepare(frame,packet,p,identity,{storage,byteBudget,check=()=>{}}){
    const id=validate(frame,packet,p,identity),budget=allocation(p.width,p.height,storage,packet.data.byteLength);
    if(!['f16','f32'].includes(storage)||!Number.isSafeInteger(byteBudget)||byteBudget<budget.totalBytes)throw Object.assign(Error('Normalized Bayer explicit byte budget exceeded'),{code:'SCENE_GPU_BUDGET'});
    check();const data=new Float32Array(frame.data); // Own upload lease; caller buffers are never detached or changed.
    const sensorSha256=await hash(packet.data);check();if(sensorSha256!==id.sensorSha256)throw fail('Original sensor payload hash mismatch');
    const normalizedSha256=await hash(data);check();
    const sourceStage=Object.freeze({version:'scene-normalized-bayer-stage-v1',inputVersion:version,normalizationVersion,sourceId:id.sourceId,sourceGeneration:id.generation,sourceHash:id.sourceHash,sensorSha256,normalizedSha256,nrFingerprint:id.nrFingerprint});
    return {data,sourceStage,budget};
  }
  return {version,normalizationVersion,validate,prepare,allocation,hash};
});
