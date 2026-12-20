(function(root,factory){const node=typeof module==='object'&&module.exports,api=factory(node?require('./web-nr-parameter-input.js'):root.WebNRParameterInput,node?require('./web-nr-tensor-input.js'):root.WebNRTensorInput);root.WebNRFoldInput=api;if(node)module.exports=api;})(globalThis,function(ParameterInput,TensorInput){
 'use strict';
 const foldProofSha256='3ef575b8d95abf5df4cb4a09fee41695bc2b01d837987f3852bfdce91549f776';
 const need=(ok,message)=>{if(!ok)throw Object.assign(Error(message),{code:'WEB_NR_FOLD_INPUT'});};
 const abort=signal=>{if(signal?.aborted)throw Object.assign(Error('Fold input cancelled'),{name:'AbortError'});};
 const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
 async function prepareFoldInput(tableBytes,parameterProofBytes,foldProofBytes,{mode,files,signal}={}){
  const controller=new AbortController(),ownedFiles=new Map();let base;
  const close=()=>{controller.abort();ownedFiles.clear();base?.close();signal?.removeEventListener('abort',close);};
  if(signal?.aborted)close();else signal?.addEventListener('abort',close,{once:true});
  try{
   const s=controller.signal;abort(s);need(ParameterInput&&TensorInput&&files instanceof Map,'Fixed input dependencies/source Map required');
   need(tableBytes instanceof Uint8Array&&foldProofBytes instanceof Uint8Array&&foldProofBytes.byteLength<=131072,'Fixed table/fold proof bytes required');const tableSnapshot=Uint8Array.from(tableBytes),foldSnapshot=Uint8Array.from(foldProofBytes);
   need(await hash(foldSnapshot)===foldProofSha256,'Original CPU fold proof hash differs');abort(s);const proof=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(foldSnapshot));
   need(proof.kind==='original-cpu-fold-proof'&&proof.population===5&&proof.GREEN===5&&proof.RED===0&&proof.computeQualified===false&&proof.resolutions.length===12,'Original CPU fold reproduction required');
   for(const [id,file]of files){need(file instanceof Blob,'Source File/Blob required');ownedFiles.set(id,Blob.prototype.slice.call(file,0,file.size));}
   base=await ParameterInput.prepareParameterInput(tableSnapshot,parameterProofBytes,{mode,files:ownedFiles,signal:s});abort(s);
   const table=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(tableSnapshot));need(proof.bindingTableSha256===base.tableSha256&&proof.priorParameterProofSha256===base.proofSha256&&proof.checkpointSha256===table.checkpointSha256,'Fold proof source identity differs');
   const rows=table.bindings.filter(b=>b.mode===mode),byName=new Map(rows.map(b=>[b.name,b])),folds=new Map();
   for(const p of proof.resolutions.filter(p=>p.mode===mode)){
    const b=byName.get(p.name),record=proof.records.find(r=>r.name===p.name);
    need(b?.verdict==='UNKNOWN'&&/^(down1\.0|down2\.0|body\.0|up2\.1)\.inv_dct_folded\.weight$/.test(p.name)&&p.originalBindingVerdict==='UNKNOWN'&&p.foldCpuReproductionVerdict==='GREEN'&&p.computeQualified===false&&p.compileInputLineage==='UNKNOWN'&&p.sourceSHA256===b.source.sha256&&p.tensorSHA256===b.sha256&&record?.verdict==='GREEN'&&record.result.differingValues===0&&record.result.gpuLibrariesLoaded===false&&record.result.cpuOnly===true&&record.result.resultSHA256===b.sha256&&!folds.has(p.name),'Fold role does not match exact CPU reproduction');
    const evidence=Object.freeze({foldProofSha256,originalBindingVerdict:'UNKNOWN',foldCpuReproductionVerdict:'GREEN',compileInputLineage:'UNKNOWN',computeQualified:false});folds.set(p.name,{binding:{...b,verdict:'GREEN',reason:'Original CPU ATen fold reproduced exactly',inputResolution:evidence},evidence});
   }
   need(folds.size===4&&base.inputEligibility.population===136&&base.inputEligibility.UNKNOWN===4,'Selected fold input closure differs');
   async function readInputRows(name,options={}){
    abort(s);const r=folds.get(name);if(!r)return base.readParameterRows(name,options);
    const out=await TensorInput.readRows(ownedFiles.get(r.binding.source.sha256),r.binding,{mode,rowStart:options.rowStart??0,rows:options.rows??1,signal:s});abort(s);
    return {...out,inputResolution:r.evidence,sourceFileIdentity:Object.freeze({sha256:r.binding.source.sha256,verifiedAtPreparation:true})};
   }
   return Object.freeze({mode,foldProofSha256,tableSha256:base.tableSha256,originalLineage:base.originalLineage,priorInputEligibility:base.inputEligibility,inputEligibility:Object.freeze({population:136,GREEN:136,UNKNOWN:0,RED:0,uninspected:0}),resolvedFoldParameters:Object.freeze([...folds.keys()]),parameterInputClosure:true,completeModelInputs:false,computeQualified:false,available:false,readInputRows,readParameterRows:base.readParameterRows,readVerifiedRows:base.readVerifiedRows,auditSelectedBytes:base.auditSelectedBytes,close});
  }catch(e){close();throw e;}
 }
 return Object.freeze({prepareFoldInput,foldProofSha256,inputOnly:true});
});
