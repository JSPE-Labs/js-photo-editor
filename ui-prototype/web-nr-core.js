(function(root,factory){const api=factory();root.WebNRCore=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
 'use strict';
 const manifestSha256='3a56d706ee2e6f06a55293b9ea4b10372bc5bd126ef69077f19beb72f3c87b8e',weightSha256='b31bc8e21022389b0b209a9d1e6649485ed4dacc552b7ea04612df5f7515fcf2',parameterBytes=61131464;
 const fail=(code,message)=>Object.assign(Error(message),{code});
 const need=(ok,code,message)=>{if(!ok)throw fail(code,message);};
 const check=signal=>{if(signal?.aborted)throw new DOMException('AINR cancelled','AbortError');};
 const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 async function openModel(file,{signal}={}){
  check(signal);need(file&&typeof file.slice==='function'&&Number.isSafeInteger(file.size),'WEB_NR_MODEL','Local model File required');
  const header=new Uint8Array(await file.slice(0,12).arrayBuffer());check(signal);
  need(header.length===12&&new TextDecoder().decode(header.subarray(0,8))==='JSPEWNR1','WEB_NR_MODEL','Unknown local model container');
  const length=new DataView(header.buffer).getUint32(8,true);
  need(length>0&&length<=2097152&&file.size===12+length+parameterBytes,'WEB_NR_MODEL','Model container length differs');
  const manifest=new Uint8Array(await file.slice(12,12+length).arrayBuffer());check(signal);
  need(await hash(manifest)===manifestSha256,'WEB_NR_MODEL','Selected model manifest hash differs');
  const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(manifest)),entries=Object.entries(value.tensors).sort(([a],[b])=>a<b?-1:a>b?1:0);
  need(entries.length===141&&value.checkpointSha256===weightSha256&&value.parameters===15282866&&value.dtype==='float32-le','WEB_NR_MODEL','Selected model identity differs');
  let offset=12+length;
  const ranges=entries.map(([name,spec])=>{need(Number.isSafeInteger(spec.bytes)&&spec.bytes>0&&spec.bytes%4===0&&spec.shape.reduce((n,d)=>n*d,4)===spec.bytes,'WEB_NR_MODEL','Tensor shape/bytes differs');const row={name,spec,offset};offset+=spec.bytes;return row;});
  need(offset===file.size,'WEB_NR_MODEL','Model tensor closure differs');
  return {manifest,ranges,async read(row){check(signal);const bytes=new Uint8Array(await file.slice(row.offset,row.offset+row.spec.bytes).arrayBuffer());check(signal);need(await hash(bytes)===row.spec.sha256,'WEB_NR_MODEL','Tensor hash differs: '+row.name);return bytes;}};
 }
 function tiles(height,width){
  need([height,width].every(n=>Number.isSafeInteger(n)&&n>=4&&n%4===0)&&height*width<=64_000_000,'WEB_NR_SHAPE','Bounded global padded grid required');
  const result=[];
  for(let y=0;y<height;y+=256)for(let x=0;x<width;x+=256){
   const h=Math.min(256,height-y),w=Math.min(256,width-x),top=Math.floor(Math.max(0,y-128)/4)*4,left=Math.floor(Math.max(0,x-128)/4)*4,bottom=Math.min(height,Math.ceil((y+h+128)/4)*4),right=Math.min(width,Math.ceil((x+w+128)/4)*4);
   result.push({y,x,h,w,top,left,height:bottom-top,width:right-left});
  }
  return result;
 }
 function extract(input,height,width,tile){
  need(input instanceof Float32Array&&input.length===8*height*width,'WEB_NR_SHAPE','NCHW8 input required');
  const data=new Float32Array(8*tile.height*tile.width);
  for(let c=0;c<8;c++)for(let y=0;y<tile.height;y++)data.set(input.subarray((c*height+tile.top+y)*width+tile.left,(c*height+tile.top+y)*width+tile.left+tile.width),(c*tile.height+y)*tile.width);
  return data;
 }
 function assemble(output,height,width,tile,data){
  need(output instanceof Float32Array&&output.length===4*height*width&&data instanceof Float32Array&&data.length===4*tile.height*tile.width&&data.every(Number.isFinite),'WEB_NR_OUTPUT','Finite matching RAW4 tile required');
  for(let c=0;c<4;c++)for(let y=0;y<tile.h;y++){
   const start=(c*tile.height+tile.y-tile.top+y)*tile.width+tile.x-tile.left;
   output.set(data.subarray(start,start+tile.w),(c*height+tile.y+y)*width+tile.x);
  }
 }
 function tileBudget(tile,{bindingLimitBytes,workingBudgetBytes}){
  need([bindingLimitBytes,workingBudgetBytes].every(n=>Number.isSafeInteger(n)&&n>0),'WEB_NR_BUDGET','Explicit device binding and working budget required');
  const largest=Math.min(tile.height,44)*tile.width*800*4,estimated=largest*8+parameterBytes;
  need(largest<=bindingLimitBytes&&estimated<=workingBudgetBytes,'WEB_NR_BUDGET','Selected tile exceeds device/working budget; precision and halo are unchanged');
  return {largestNeighbourBytes:largest,estimatedWorkingBytes:estimated};
 }
 async function runTiles(input,height,width,session,{signal,onProgress=()=>{},bindingLimitBytes,workingBudgetBytes}={}){
  check(signal);const plan=tiles(height,width);for(const tile of plan)tileBudget(tile,{bindingLimitBytes,workingBudgetBytes});
  const output=new Float32Array(4*height*width);let completed=0;
  for(const tile of plan){
   check(signal);const data=extract(input,height,width,tile);const result=await session.infer_tile(data,tile.height,tile.width);check(signal);
   assemble(output,height,width,tile,result);completed++;onProgress({phase:'AINR WebGPU',value:completed/plan.length,completedTiles:completed,totalTiles:plan.length});
  }
  check(signal);return output;
 }
 return Object.freeze({manifestSha256,weightSha256,parameterBytes,openModel,tiles,extract,assemble,tileBudget,runTiles});
});
