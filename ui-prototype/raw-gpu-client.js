// One-shot child Worker lets GPU compilation overlap synchronous LibRaw CPU
// unpack/preprocessing. Ownership of sparse RGB16/result buffers is transferred.
export function supportsRawGpu(meta) {
  if(meta?.camera_model!=='ILCE-6600'||meta.flip!==0||meta.colors!==3||meta.filters<=1000||
      meta.width<16||meta.height<16||meta.width*meta.height>32000000||meta.color_data?.rgb_cam?.length!==3||
      (meta.color_data.raw_bps && meta.color_data.raw_bps!==14)||meta.is_foveon||meta.dng_version)return false;
  const color=(x,y)=>{const c=(meta.filters>>>((((y<<1)&14)+(x&1))<<1))&3;return c===3?1:c;};
  const counts=[0,0,0];for(let y=0;y<2;y++)for(let x=0;x<2;x++)counts[color(x,y)]++;
  if(counts[0]!==1||counts[1]!==2||counts[2]!==1)return false;
  for(let y=0;y<8;y++)for(let x=0;x<2;x++)if(color(x,y)!==color(x,y%2)||color(x,y)===color(x+1,y)||color(x,y)===color(x,y+1))return false;
  return true;
}
export class RawGpuSession {
  constructor(){
    this.worker=new Worker(new URL('./raw-gpu-worker.js',import.meta.url),{type:'module'});
    this.result=new Promise((resolve,reject)=>{this.resolve=resolve;this.reject=reject;});this.result.catch(()=>{});
    this.initializationStarted=new Promise((resolve,reject)=>{this.initializing=resolve;this.prepareReject=reject;});this.initializationStarted.catch(()=>{});
    const fail=error=>{clearTimeout(this.timer);this.prepareReject(error);this.reject(error);};
    this.worker.onmessage=({data})=>{if(data.type==='initializing'){this.initializing();return;}clearTimeout(this.timer);data.error?fail(Error(data.error)):this.resolve(data);};
    this.worker.onerror=e=>{e.preventDefault?.();fail(Error(e.message||'GPU RAW worker failed'));};
    this.worker.onmessageerror=()=>fail(Error('GPU RAW reply unreadable'));
    this.timer=setTimeout(()=>{fail(Error('GPU RAW timeout'));this.worker.terminate();},60000);
  }
  develop(image,metadata){
    try{this.worker.postMessage({image,metadata},[image.data.buffer]);}catch(error){clearTimeout(this.timer);this.reject(error);}
    return this.result;
  }
  dispose(){clearTimeout(this.timer);this.worker.terminate();const error=Error('GPU RAW session disposed');this.prepareReject(error);this.reject(error);}
}
