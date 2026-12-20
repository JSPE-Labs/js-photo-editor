(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./web-nr-fold-input.js'):root.WebNRFoldInput);root.WebNRMixedGraph=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(FoldInput){
 'use strict';
 const tableSha256='31410d52c53be54a9b60d5c03210ee132161e490c76bce17b628b37637d7e2c7';
 const need=(v,m)=>{if(!v)throw Object.assign(Error(m),{code:'WEB_NR_MIXED_GRAPH'});};
 const aborted=()=>Object.assign(Error('Mixed graph closed or cancelled'),{name:'AbortError'});
 async function prepare({tableBytes,parameterProofBytes,foldProofBytes,mode,files,engineModule,workingBudgetBytes,signal,onProgress=()=>{}}={}){
  need(['normal','mini','nano'].includes(mode),'Explicit mixed mode required');
  need(Number.isSafeInteger(workingBudgetBytes)&&workingBudgetBytes>0&&workingBudgetBytes<=0xffffffff,'Explicit u32 working budget required');
  need(typeof engineModule?.WebMixedAinr==='function','Exact mixed runtime export required; old normal runtime is not an alias');
  need(tableBytes instanceof Uint8Array,'Fixed table bytes required');const tableSnapshot=Uint8Array.from(tableBytes),Mixed=engineModule.WebMixedAinr;
  const backend=Mixed.backend==='direct-webgpu-selected-mixed-v1'?Mixed.backend:'burn-webgpu-selected-mixed-v1';
  let input,session,closed=false,busy=false,initialized=false;
  const release=()=>{if(session&&!busy){session.free();session=null;}};
  const close=()=>{closed=true;input?.close();input=null;release();signal?.removeEventListener('abort',close);};
  const check=()=>{if(closed||signal?.aborted)throw aborted();};
  if(signal?.aborted)close();else signal?.addEventListener('abort',close,{once:true});
  try{
   check();input=await FoldInput.prepareFoldInput(tableSnapshot,parameterProofBytes,foldProofBytes,{mode,files,signal});check();
   need(input.parameterInputClosure===true&&input.tableSha256===tableSha256&&input.available===false&&input.computeQualified===false,'Selected parameter-only closure required');
   const rows=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(tableSnapshot)).bindings.filter(b=>b.mode===mode);
   need(rows.length===136&&new Set(rows.map(b=>b.name)).size===136,'Exact semantic role population required');
   session=new Mixed(mode,workingBudgetBytes);
   for(let i=0;i<rows.length;i++){
    check();const b=rows[i],value=await input.readInputRows(b.name,{rowStart:0,rows:b.shape[0]});check();
    need(value.mode===mode&&value.storage===b.storageDtype&&JSON.stringify(value.shape)===JSON.stringify(b.shape),'Selected tensor dtype/shape/mode mismatch');
    session.add_tensor(b.name,value.bytes,b);onProgress({phase:'selected-parameters',completed:i+1,total:136,mode});
   }
   const lineage=input.originalLineage;input.close();input=null;
   async function operation(fn){check();need(!busy,'Mixed session operation already in flight');busy=true;try{const value=await fn();check();return value;}catch(error){close();throw error;}finally{busy=false;if(closed)release();}}
   return Object.freeze({mode,parameterInputClosure:true,computeQualified:false,available:false,compileInputLineage:'UNKNOWN',originalLineage:lineage,
    async initializeDiagnostic(){return operation(async()=>{need(!initialized,'Mixed session already initialized');const result=JSON.parse(await session.initialize());need(result.mode===mode&&result.bindingTableSha256===tableSha256&&result.computeQualified===false&&result.available===false&&result.backend===backend,'Mixed runtime identity/qualification mismatch');initialized=true;return {...result,originalLineage:lineage};});},
    async inferDiagnosticTile(values,height,width){return operation(async()=>{need(initialized,'Mixed session not initialized');need(values instanceof Float32Array,'Original F32 tile required');return session.infer_tile(values,height,width);});},close});
  }catch(error){close();throw error;}
 }
 return Object.freeze({prepare,tableSha256,experimental:true,computeQualified:false,available:false});
});
