(function(root,factory){const api=factory();root.WebNRWeightInput=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
 'use strict';
 const checkpointSha256='b31bc8e21022389b0b209a9d1e6649485ed4dacc552b7ea04612df5f7515fcf2';
 const referenceRegistrySha256='4a4fb640f27d163d5dc1fb1ae68c824d82745ce154c7172b3cbb1a8597713043';
 const fail=message=>Object.assign(Error(message),{code:'WEB_NR_WEIGHT_INPUT'});
 const need=(ok,message)=>{if(!ok)throw fail(message);};
 const check=signal=>{if(signal?.aborted)throw Object.assign(Error('Weight input cancelled'),{name:'AbortError',code:'ABORTED'});};
 const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
 function descriptor(expected,mode){
  need(['mini','nano'].includes(mode),'Only the selected mini/nano weight-input family is defined');
  need(expected?.kind==='selected-w8-row-slice-v1'&&expected.modeFamily==='mini-nano'&&expected.checkpointSha256===checkpointSha256&&expected.referenceRegistrySha256===referenceRegistrySha256,'Selected weight provenance differs');
  const match=/^(b[0-4])\/mini_w([0-2])_w$/.exec(expected.tensorId||'');need(match,'Selected dense tensor name differs');
  const dimension={b0:800,b1:960,b2:1152,b3:960,b4:800}[match[1]],shape=expected.fullShape;
  need(Array.isArray(shape)&&shape.length===4&&shape.every(Number.isSafeInteger)&&shape[0]===dimension&&shape[1]===dimension&&shape[2]===1&&shape[3]===1,'Selected dense tensor shape differs');
  need(Number.isSafeInteger(expected.rowStart)&&expected.rowStart>=0&&Number.isSafeInteger(expected.rows)&&expected.rows>0&&expected.rowStart+expected.rows<=dimension,'Invalid selected row window');
  need(expected.axis===0&&expected.zeroPoint===0&&expected.codeDtype==='int8'&&expected.scaleDtype==='float16-le'&&expected.materializationDtype==='float16-le'&&expected.rounding==='rne-ties-even'&&expected.scaleRule==='existing-f16-before-multiply','Unsupported weight qparams/materialization');
  for(const key of ['codeSha256','scaleSha256','materializedSha256'])need(typeof expected[key]==='string'&&/^[a-f0-9]{64}$/.test(expected[key]),'Trusted expected hash required: '+key);
  // Snapshot caller-trusted metadata before any await. A filename or an untrusted
  // self-declared descriptor is not an authority for selecting model weights.
  return Object.freeze({tensorId:expected.tensorId,fullShape:[...shape],rowStart:expected.rowStart,rows:expected.rows,columns:dimension,codeSha256:expected.codeSha256,scaleSha256:expected.scaleSha256,materializedSha256:expected.materializedSha256});
 }
 function halfValue(bits){const e=bits>>>10&31,m=bits&1023;need(!(bits&0x8000)&&e!==31&&(e||m),'Scale must be positive finite binary16');return e?(1024+m)*2**(e-25):m*2**-24;}
 const f32=new Float32Array(1),u32=new Uint32Array(f32.buffer);
 function roundShift(value,shift){const q=value>>>shift,r=value&((1<<shift)-1),half=1<<(shift-1);return q+(r>half||r===half&&(q&1)?1:0);}
 function halfBits(value){
  f32[0]=value;const b=u32[0],sign=b>>>16&0x8000,e=(b>>>23&255)-127,m=b&0x7fffff;
  if(e>15)return sign|0x7c00;
  if(e < -25)return sign;
  if(e < -14)return sign+roundShift(m|0x800000,-e-1);
  const rounded=roundShift(m,13);return sign+((e+15)<<10)+rounded;
 }
 async function materializeRows(file,expected,{mode,signal,yieldTask=pause}={}){
  check(signal);const spec=descriptor(expected,mode),count=spec.rows*spec.columns,bytes=count+spec.rows*2;
  need(file&&typeof file.slice==='function'&&Number.isSafeInteger(file.size)&&file.size===bytes,'Incomplete or trailing row-input bytes');
  need(typeof yieldTask==='function'&&globalThis.crypto?.subtle,'CPU hash/yield services required');
  const buffer=await file.slice(0,bytes).arrayBuffer();check(signal);need(buffer instanceof ArrayBuffer&&buffer.byteLength===bytes,'Invalid row-input buffer');
  const snapshot=Uint8Array.from(new Uint8Array(buffer)),codes=snapshot.subarray(0,count),scales=snapshot.subarray(count);
  need(await hash(codes)===spec.codeSha256,'Signed W8 code hash differs');check(signal);
  need(await hash(scales)===spec.scaleSha256,'Existing F16 scale hash differs');check(signal);
  const scaleView=new DataView(scales.buffer,scales.byteOffset,scales.byteLength),output=new Uint8Array(count*2),view=new DataView(output.buffer);
  for(let row=0;row<spec.rows;row++){
   check(signal);const scale=halfValue(scaleView.getUint16(row*2,true));
   for(let column=0;column<spec.columns;column++){
    const i=row*spec.columns+column,code=codes[i]<128?codes[i]:codes[i]-256;need(code!==-128,'Selected symmetric W8 code is outside [-127,127]');
    // Half-scale * int8 is exact in f32. RNE occurs on the final binary16
    // materialization, after the existing scale has already been rounded to f16.
    const bits=halfBits(Math.fround(code*scale));need((bits&0x7c00)!==0x7c00,'Nonfinite materialized half weight');view.setUint16(i*2,bits,true);
   }
   if((row+1)%16===0&&row+1<spec.rows){await yieldTask();check(signal);}
  }
  need(await hash(output)===spec.materializedSha256,'Selected materialized tensor bytes differ');check(signal);
  return {bytes:output,storage:'float16-le',shape:[spec.rows,spec.columns,1,1],fullShape:[...spec.fullShape],rowStart:spec.rowStart,tensorId:spec.tensorId,mode,inputOnly:true,computeQualified:false};
 }
 return Object.freeze({checkpointSha256,referenceRegistrySha256,materializeRows,inputOnly:true});
});
