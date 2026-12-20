(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./web-nr-tensor-input.js'):root.WebNRTensorInput);root.WebNRModeInput=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(TensorInput){
 'use strict';
 const tableSha256='31410d52c53be54a9b60d5c03210ee132161e490c76bce17b628b37637d7e2c7',checkpointSha256='b31bc8e21022389b0b209a9d1e6649485ed4dacc552b7ea04612df5f7515fcf2',referenceRegistrySha256='4a4fb640f27d163d5dc1fb1ae68c824d82745ce154c7172b3cbb1a8597713043';
 const fail=(message,code='WEB_NR_MODE_INPUT')=>Object.assign(Error(message),{code});
 const need=(ok,message)=>{if(!ok)throw fail(message);};
 const abort=signal=>{if(signal?.aborted)throw Object.assign(Error('Mode input preparation cancelled'),{name:'AbortError'});};
 const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
 const pause=()=>new Promise(resolve=>setTimeout(resolve,0));
 const sha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
 async function selected(tableBytes,mode,signal){
  abort(signal);need(['normal','mini','nano'].includes(mode),'Explicit selected mode required');
  need(tableBytes instanceof Uint8Array&&tableBytes.byteLength>0&&tableBytes.byteLength<=2097152,'Fixed binding table bytes required');
  const bytes=Uint8Array.from(tableBytes);need(await hash(bytes)===tableSha256,'Fixed binding table hash differs');abort(signal);
  const table=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));need(table.checkpointSha256===checkpointSha256&&table.referenceRegistrySha256===referenceRegistrySha256&&table.bindings.length===408,'Selected table identity differs');
  const rows=table.bindings.filter(b=>b.mode===mode),names=new Set(),sources=new Map();
  need(rows.length===136,'Selected mode role closure differs');
  for(const b of rows){
   need(b.kind==='selected-native-tensor-binding-v1'&&!names.has(b.name)&&typeof b.name==='string'&&b.name&&b.computeQualified===false&&['GREEN','UNKNOWN'].includes(b.verdict),'Invalid or duplicated selected role');names.add(b.name);
   const width={'float16-le':2,'float32-le':4}[b.storageDtype],size=b.shape?.reduce((n,d)=>n*d,width);
   need(width&&b.shape.every(d=>Number.isSafeInteger(d)&&d>0)&&Number.isSafeInteger(size)&&size===b.bytes&&size<=8388608,'Selected storage shape/bytes differ');
   need(sha(b.sha256)&&sha(b.source?.sha256)&&Number.isSafeInteger(b.source.fileBytes)&&b.source.fileBytes>0&&b.source.fileBytes<=16777216&&Number.isSafeInteger(b.byteOffset)&&b.byteOffset>=0&&b.byteOffset+size<=b.source.fileBytes,'Selected source pin/range differs');
   const previous=sources.get(b.source.sha256);need(!previous||previous.fileBytes===b.source.fileBytes,'Inconsistent selected source');sources.set(b.source.sha256,{...b.source});
  }
  const lineage=Object.freeze({population:rows.length,GREEN:rows.filter(b=>b.verdict==='GREEN').length,UNKNOWN:rows.filter(b=>b.verdict==='UNKNOWN').length,RED:0,uninspected:0});
  return {rows,sources,lineage};
 }
 async function requirements(tableBytes,{mode,signal}={}){
  const plan=await selected(tableBytes,mode,signal);
  return Object.freeze({mode,tableSha256,checkpointSha256,referenceRegistrySha256,sourceFiles:Object.freeze([...plan.sources.values()].map(s=>Object.freeze({...s}))),lineage:plan.lineage,computeQualified:false,available:false});
 }
 async function prepareModeInput(tableBytes,{mode,files,signal}={}){
  const controller=new AbortController(),ownedFiles=new Map();
  const cancel=()=>{controller.abort();ownedFiles.clear();signal?.removeEventListener('abort',cancel);};
  const close=cancel;
  if(signal?.aborted)cancel();else signal?.addEventListener('abort',cancel,{once:true});
  try{
   const s=controller.signal,plan=await selected(tableBytes,mode,s);need(TensorInput&&typeof TensorInput.readRows==='function','Verified tensor input dependency required');need(files instanceof Map,'Source files keyed by selected SHA256 required');
   const sourceChecks=[];
   for(const [id,source]of plan.sources){
    abort(s);const file=files.get(id);need(file instanceof Blob&&file.size===source.fileBytes,'Missing selected source File/Blob: '+id);
    // Snapshot an immutable Blob view. A source filename or supplied Map key is
    // never accepted as evidence of its bytes.
    const snapshot=Blob.prototype.slice.call(file,0,file.size);const bytes=new Uint8Array(await snapshot.arrayBuffer());abort(s);
    need(bytes.length===source.fileBytes&&await hash(bytes)===id,'Selected source file SHA256 differs: '+id);abort(s);ownedFiles.set(id,snapshot);sourceChecks.push(Object.freeze({sha256:id,bytes:source.fileBytes,verdict:'GREEN'}));await pause();
   }
   abort(s);const byName=new Map(plan.rows.map(b=>[b.name,b]));
   async function readVerifiedRows(name,{rowStart=0,rows=1}={}){
    abort(s);const binding=byName.get(name);need(binding,'Unknown selected tensor role');
    // Keep the existing GREEN-only reader as the sole numeric input path.
    // UNKNOWN calls reach its existing rejection; no status is rewritten.
    const result=await TensorInput.readRows(ownedFiles.get(binding.source.sha256),binding,{mode,rowStart,rows,signal:s});abort(s);
    return {...result,sourceFileIdentity:Object.freeze({sha256:binding.source.sha256,verifiedAtPreparation:true})};
   }
   async function auditSelectedBytes(){
    abort(s);const checks=[];
    for(const b of plan.rows){
     abort(s);const file=ownedFiles.get(b.source.sha256),buffer=await file.slice(b.byteOffset,b.byteOffset+b.bytes).arrayBuffer();abort(s);const bytes=new Uint8Array(buffer),actual=await hash(bytes);abort(s);
     need(bytes.length===b.bytes&&actual===b.sha256,'Selected stored tensor bytes differ: '+b.name);
     // Inspection returns only observations, never bytes for UNKNOWN inputs.
     checks.push(Object.freeze({mode,name:b.name,selectedByteVerdict:'GREEN',lineageVerdict:b.verdict,sha256:actual,bytes:b.bytes,shape:Object.freeze([...b.shape]),storageDtype:b.storageDtype,computeQualified:false}));await pause();
    }
    abort(s);return Object.freeze({mode,tableSha256,selectedBytes:Object.freeze({population:checks.length,GREEN:checks.length,UNKNOWN:0,RED:0,uninspected:0}),lineage:plan.lineage,checks:Object.freeze(checks),computeQualified:false,available:false});
   }
   return Object.freeze({mode,tableSha256,checkpointSha256,referenceRegistrySha256,kind:'mode-input-preparation',lineage:plan.lineage,sourceChecks:Object.freeze(sourceChecks),blocked:Object.freeze(plan.rows.filter(b=>b.verdict==='UNKNOWN').map(b=>Object.freeze({name:b.name,verdict:'UNKNOWN',reason:b.reason}))),computeQualified:false,available:false,completeModelInputs:false,readVerifiedRows,auditSelectedBytes,close});
  }catch(e){close();throw e;}
 }
 return Object.freeze({requirements,prepareModeInput,tableSha256,inputOnly:true});
});
