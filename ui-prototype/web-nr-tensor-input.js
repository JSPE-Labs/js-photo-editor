(function(root,factory){const api=factory();root.WebNRTensorInput=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
 'use strict';
 const checkpoint='b31bc8e21022389b0b209a9d1e6649485ed4dacc552b7ea04612df5f7515fcf2',registry='4a4fb640f27d163d5dc1fb1ae68c824d82745ce154c7172b3cbb1a8597713043';
 const need=(ok,message)=>{if(!ok)throw Object.assign(Error(message),{code:'WEB_NR_TENSOR_INPUT'});};
 const cancel=signal=>{if(signal?.aborted)throw Object.assign(Error('Tensor input cancelled'),{name:'AbortError'});};
 const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
 const sha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
 async function readRows(file,binding,{mode,rowStart=0,rows=1,signal}={}){
  cancel(signal);
  // The caller supplies a trusted static binding, never a descriptor selected by
  // the input file itself. UNKNOWN lineage is not promoted by matching shape.
  need(['normal','mini','nano'].includes(mode)&&binding?.mode===mode,'Selected binding mode differs');
  need(binding.kind==='selected-native-tensor-binding-v1'&&binding.verdict==='GREEN'&&binding.computeQualified===false&&binding.checkpointSha256===checkpoint&&binding.referenceRegistrySha256===registry,'Verified selected input binding required');
  need(typeof binding.name==='string'&&binding.name.length>0&&typeof binding.sourceTensor==='string'&&binding.sourceTensor.length>0,'Tensor role required');
  const shape=binding.shape;need(Array.isArray(shape)&&shape.length>=1&&shape.length<=4&&shape.every(v=>Number.isSafeInteger(v)&&v>0),'Invalid selected tensor shape');
  const elementBytes={'float16-le':2,'float32-le':4}[binding.storageDtype],count=shape.reduce((a,b)=>a*b,1),size=count*elementBytes;
  need(elementBytes&&Number.isSafeInteger(size)&&size>0&&size<=8388608&&binding.bytes===size,'Bounded selected tensor bytes differ');
  need(Number.isSafeInteger(binding.byteOffset)&&binding.byteOffset>=0&&Number.isSafeInteger(binding.source?.fileBytes)&&binding.byteOffset+size<=binding.source.fileBytes&&sha(binding.source.sha256)&&sha(binding.sha256),'Selected tensor source range/hash required');
  need(file&&typeof file.slice==='function'&&file.size===binding.source.fileBytes,'Source file size differs');
  need(Number.isSafeInteger(rowStart)&&rowStart>=0&&Number.isSafeInteger(rows)&&rows>0&&rowStart+rows<=shape[0],'Selected row slice differs');
  const spec={name:binding.name,sourceTensor:binding.sourceTensor,shape:[...shape],storage:binding.storageDtype,offset:binding.byteOffset,bytes:size,sha256:binding.sha256},rowBytes=size/shape[0];
  const buffer=await file.slice(spec.offset,spec.offset+size).arrayBuffer();cancel(signal);need(buffer instanceof ArrayBuffer&&buffer.byteLength===size,'Incomplete tensor read');
  const snapshot=Uint8Array.from(new Uint8Array(buffer));need(await digest(snapshot)===spec.sha256,'Selected tensor hash differs');cancel(signal);
  const bytes=snapshot.slice(rowStart*rowBytes,(rowStart+rows)*rowBytes),view=new DataView(bytes.buffer);
  for(let p=0;p<bytes.length;p+=elementBytes)need(elementBytes===2?(view.getUint16(p,true)&0x7c00)!==0x7c00:Number.isFinite(view.getFloat32(p,true)),'Nonfinite tensor values');
  cancel(signal);return {bytes,name:spec.name,sourceTensor:spec.sourceTensor,shape:[rows,...spec.shape.slice(1)],fullShape:spec.shape,rowStart,storage:spec.storage,mode,bindingOnly:true,computeQualified:false,fileShaVerified:false};
 }
 return Object.freeze({readRows,inputOnly:true});
});
