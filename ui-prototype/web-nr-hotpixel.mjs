// The immutable, globally padded input is retained until every core is repaired.
// Tiling reuses native nano's 2*n+2 halo; it does not change the NN mode or halo.
export async function correctHotpixels(input, height, width, options) {
 const {wasm, a, b, strength, gains, radius=3, core=512, onProgress=()=>{}, signal, reverse=false}=options;
 if(!(input instanceof Float32Array)||input.length!==8*height*width||![height,width,core,radius].every(Number.isSafeInteger)||height<2*radius+4||width<2*radius+4||core<16||core>512||radius<1||radius>8||!Array.isArray(gains)||gains.length!==4||gains.some(x=>!Number.isFinite(x)||x<=0))throw Error('Invalid Web hotpixel input');
 if(strength===0)return {data:input,changed:0,bypass:true};
 const {instance}=await WebAssembly.instantiate(wasm),e=instance.exports,output=input.slice(),plane=height*width,halo=2*radius+2,tiles=[];
 for(let y=0;y<height;y+=core)for(let x=0;x<width;x+=core)tiles.push({y,x,h:Math.min(core,height-y),w:Math.min(core,width-x)});
 if(reverse)tiles.reverse();let changed=0,completed=0,maxScratchBytes=0;
 for(const tile of tiles){
  if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
  const y0=Math.max(0,Math.min(tile.y-halo,height-(2*radius+4))),x0=Math.max(0,Math.min(tile.x-halo,width-(2*radius+4))),y1=Math.min(height,tile.y+tile.h+halo),x1=Math.min(width,tile.x+tile.w+halo),h=y1-y0,w=x1-x0,n=h*w;
  const ptr=e.hp_new(h,w,radius,a,b,strength,...gains);if(!ptr)throw Error('Web hotpixel parameters refused');
  try{
   const packed=new Float32Array(e.memory.buffer,e.hp_input(ptr),8*n);
   for(let c=0;c<8;c++)for(let y=0;y<h;y++)packed.set(input.subarray(c*plane+(y0+y)*width+x0,c*plane+(y0+y)*width+x1),c*n+y*w);
   let state=0;
   while(state!==3){
    const started=performance.now();
    do{if(signal?.aborted)throw new DOMException('Cancelled','AbortError');state=e.hp_step(ptr,1024);if(state<0)throw Error('Nonfinite Web hotpixel input');}while(state!==3&&performance.now()-started<8);
    // Retain cancellation turns without scheduling a timer for every1024 samples.
    if(state!==3)await new Promise(resolve=>setTimeout(resolve,4));
   }
   const repaired=new Float32Array(e.memory.buffer,e.hp_output(ptr),8*n);
   for(let c=0;c<8;c++)for(let y=0;y<tile.h;y++){
    const from=c*n+(tile.y-y0+y)*w+tile.x-x0,to=c*plane+(tile.y+y)*width+tile.x;
    for(let x=0;x<tile.w;x++){const v=repaired[from+x];if(c<4&&v!==input[to+x])changed++;output[to+x]=v;}
   }
   maxScratchBytes=Math.max(maxScratchBytes,e.memory.buffer.byteLength);
  }finally{e.hp_free(ptr);}
  onProgress({completed:++completed,total:tiles.length});
 }
 return {data:output,changed,bypass:false,resources:{wasmLinearMemoryBytes:maxScratchBytes,immutableInputBytes:input.byteLength,correctedOutputBytes:output.byteLength},algorithm:'selected-v14-sequential-f32-exp-v1',radius,halo,gains:gains.slice(),exp:'rust-f32-exp',precision:'f32-statistics-f64-sigma'};
}
