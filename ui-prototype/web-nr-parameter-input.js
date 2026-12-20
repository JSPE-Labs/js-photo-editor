(function(root,factory){const node=typeof module==='object'&&module.exports,api=factory(node?require('./web-nr-mode-input.js'):root.WebNRModeInput,node?require('./web-nr-tensor-input.js'):root.WebNRTensorInput);root.WebNRParameterInput=api;if(node)module.exports=api;})(globalThis,function(ModeInput,TensorInput){
 'use strict';
 const proofSha256='be43aee5893b13a3a7f0b60a5f0a84460d2b6564e75e7e32ab029f08a0273ed4';
 const fail=message=>Object.assign(Error(message),{code:'WEB_NR_PARAMETER_INPUT'}),need=(ok,m)=>{if(!ok)throw fail(m);};
 const abort=signal=>{if(signal?.aborted)throw Object.assign(Error('Parameter input cancelled'),{name:'AbortError'});};
 const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
 async function prepareParameterInput(tableBytes,proofBytes,{mode,files,signal}={}){
  const controller=new AbortController(),ownedFiles=new Map();let base;
  const close=()=>{controller.abort();ownedFiles.clear();base?.close();signal?.removeEventListener('abort',close);};
  if(signal?.aborted)close();else signal?.addEventListener('abort',close,{once:true});
  try{
   const s=controller.signal;abort(s);need(ModeInput&&TensorInput&&files instanceof Map,'Fixed mode/tensor dependencies and source Map required');
   need(tableBytes instanceof Uint8Array&&proofBytes instanceof Uint8Array&&proofBytes.byteLength<=131072,'Fixed table and parameter proof bytes required');const tableSnapshot=Uint8Array.from(tableBytes),proofSnapshot=Uint8Array.from(proofBytes);
   need(await hash(proofSnapshot)===proofSha256,'Parameter generation proof hash differs');abort(s);
   const proof=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(proofSnapshot));need(proof.kind==='existing-w8-parameter-generation-proof'&&proof.noNewQuantization===true&&proof.computeQualified===false&&proof.parameterChecks.population===15&&proof.parameterChecks.GREEN===15&&proof.parameterChecks.RED===0&&proof.resolutions.length===30,'Unqualified parameter generation proof');
   // The unchanged mode preparer authenticates the original table and all source
   // files. No caller flag can turn an old UNKNOWN record into accepted input.
   for(const [id,file]of files){need(file instanceof Blob,'Source File/Blob required');ownedFiles.set(id,Blob.prototype.slice.call(file,0,file.size));}
   base=await ModeInput.prepareModeInput(tableSnapshot,{mode,files:ownedFiles,signal:s});abort(s);
   const table=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(tableSnapshot));need(proof.bindingTableSha256===base.tableSha256&&proof.checkpointSha256===base.checkpointSha256&&proof.referenceRegistrySha256===base.referenceRegistrySha256,'Proof source identity differs');
   const rows=table.bindings.filter(b=>b.mode===mode),originalByName=new Map(rows.map(b=>[b.name,b])),resolved=new Map();
   for(const p of proof.resolutions.filter(p=>p.mode===mode)){
    const b=originalByName.get(p.name);need(['mini','nano'].includes(mode)&&b?.verdict==='UNKNOWN'&&/^(down1\.0|down2\.0|body\.0|up2\.1|up1\.1)\.wiener_sub\.(0|3|6)\.weight$/.test(p.name)&&p.originalBindingVerdict==='UNKNOWN'&&p.parameterGenerationVerdict==='GREEN'&&p.computeQualified===false&&p.preQuantGraphFileLineage==='UNKNOWN'&&p.compileInputLineage==='UNKNOWN'&&p.sourceSha256===b.source.sha256&&p.tensorSha256===b.sha256&&!resolved.has(p.name),'Resolution does not match selected parameter');
    const evidence=Object.freeze({proofSha256,parameterGenerationVerdict:'GREEN',originalBindingVerdict:'UNKNOWN',preQuantGraphFileLineage:'UNKNOWN',compileInputLineage:'UNKNOWN',computeQualified:false});
    // A new trusted input record carries independently checked value generation.
    // The original table/history/reader and its rejection remain unchanged.
    resolved.set(p.name,{binding:{...b,verdict:'GREEN',reason:'Existing q/scale generation verified by fixed CPU proof',inputResolution:evidence},evidence});
   }
   need(resolved.size===(mode==='normal'?0:15),'Parameter resolution closure differs');
   const inputEligibility=Object.freeze({population:136,GREEN:base.lineage.GREEN+resolved.size,UNKNOWN:base.lineage.UNKNOWN-resolved.size,RED:0,uninspected:0});
   async function readParameterRows(name,options={}){
    abort(s);const r=resolved.get(name);
    if(!r)return base.readVerifiedRows(name,options);
    const out=await TensorInput.readRows(ownedFiles.get(r.binding.source.sha256),r.binding,{mode,rowStart:options.rowStart??0,rows:options.rows??1,signal:s});abort(s);
    return {...out,inputResolution:r.evidence,sourceFileIdentity:Object.freeze({sha256:r.binding.source.sha256,verifiedAtPreparation:true})};
   }
   return Object.freeze({mode,proofSha256,tableSha256:base.tableSha256,originalLineage:base.lineage,inputEligibility,resolvedParameters:Object.freeze([...resolved.keys()]),computeQualified:false,available:false,completeModelInputs:false,readVerifiedRows:base.readVerifiedRows,readParameterRows,auditSelectedBytes:base.auditSelectedBytes,close});
  }catch(e){close();throw e;}
 }
 return Object.freeze({prepareParameterInput,proofSha256,inputOnly:true});
});
