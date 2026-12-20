(function(root,factory){
  const node=typeof module==='object'&&module.exports;
  const api=factory(node?require('./scene-color.js'):root.SceneColor);
  root.AutoAdjust=api;if(node)module.exports=api;
})(globalThis,function(S){
  'use strict';
  const limit=65536,rec709=[.2126,.7152,.0722];
  const clamp=(x,lo,hi)=>Math.max(lo,Math.min(hi,x));
  const integer=(x,lo,hi)=>clamp(Math.round(x),lo,hi)||0;
  function smooth(lo,hi,x){
    const t=clamp((x-lo)/(hi-lo),0,1);
    return t*t*(3-2*t);
  }
  const srgb=Float32Array.from({length:256},(_,i)=>S.decode(i/255));
  let half;
  function pixels(frame){
    const {width,height,data,colorContract}=frame;
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||data?.length!==width*height*4)
      throw new RangeError('Invalid RGBA dimensions');
    if(colorContract?.processingModel===S.model){
      if(data instanceof Float32Array)return {data};
      if(data instanceof Uint16Array){
        if(typeof Float16Array==='function')return {data:new Float16Array(data.buffer,data.byteOffset,data.length)};
        half??=Float32Array.from({length:65536},(_,i)=>(i&0x7c00)===0x7c00?NaN:S.fromHalf(i));
        return {data,table:half};
      }
    }else if(data instanceof Uint8Array||data instanceof Uint8ClampedArray)return {data,table:srgb};
    else if(data instanceof Float32Array&&colorContract?.storage==='f32')return {data,encoded:true};
    throw new TypeError('Unsupported auto adjustment frame');
  }

  // One deterministic sample per stratum. Vary the offset to avoid sampling
  // the same columns in every row when the stride divides the image width.
  function offset(i,stride){
    return stride===1 ? 4*i : 4*Math.floor((i+((i*40503)&65535)/65536)*stride);
  }
  // Sparse reads on multi-megapixel originals cost more cache misses than
  // reads on the editor's fit preview. Keep both passes on the same grid.
  const sampleCount=pixels=>Math.min(pixels,pixels>4000000 ? limit/2 : limit);
  function sampleFrame(frame){
    const {data,width,height}=frame,pixels=width*height,count=sampleCount(pixels);
    if(pixels===count)return frame;
    const stride=pixels/count,out=new data.constructor(4*count);
    for(let i=0;i<count;i++){
      const j=offset(i,stride),k=4*i;
      out[k]=data[j];out[k+1]=data[j+1];out[k+2]=data[j+2];out[k+3]=data[j+3];
    }
    return {...frame,width:256,height:count/256,data:out};
  }
  const percentiles={p01:.01,p05:.05,p10:.1,p25:.25,p50:.5,p75:.75,p90:.9,p98:.98,p99:.99,p995:.995};
  function scan(frame,balance){
    const {data,table,encoded}=pixels(frame),count=sampleCount(data.length/4),stride=data.length/(4*count);
    const scene=frame.colorContract?.processingModel===S.model,[yr,yg,yb]=scene?S.tone.Y:rec709;
    const chromaWidth=scene ? .085 : .16;
    let samples=0,weight=0,rr=0,gg=0,bb=0,r4=0,g4=0,b4=0;
    // Positive float bits are monotone. Group by exponent and seven
    // mantissa bits (128 bins/stop), and retain the mean of each bin.
    const counts=balance?null:new Uint32Array(32768),sums=balance?null:new Float64Array(counts.length);
    const value=new Float32Array(1),bits=new Uint32Array(value.buffer);
    for(let k=0;k<count;k++){
      const i=offset(k,stride);
      const alpha=scene&&table?table[data[i+3]]:data[i+3];
      if(!(alpha>0&&Number.isFinite(alpha)))continue;
      let r=data[i],g=data[i+1],b=data[i+2];
      if(encoded){r=S.decode(r/255);g=S.decode(g/255);b=S.decode(b/255);}
      else if(table){r=table[r];g=table[g];b=table[b];}
      const y=Math.max(0,r*yr+g*yg+b*yb);
      if(!Number.isFinite(y))continue;
      if(!balance){
        value[0]=y;
        if(!Number.isFinite(value[0]))continue;
        const bin=bits[0]>>>16;
        counts[bin]++;sums[bin]+=y;samples++;
        continue;
      }
      const hi=Math.max(r,g,b),lo=Math.min(r,g,b);
      if(y<.005||y>.92||hi>=1||lo<=0)continue;
      samples++;
      // A redescending chroma weight keeps large regions of sky or
      // foliage from dominating. Limit the leverage of bright speculars.
      const c=(hi-lo)/(hi*chromaWidth),w=1/(1+c*c*c*c);
      const scale=1/Math.max(.18,y);
      r*=scale;g*=scale;b*=scale;
      weight+=w;rr+=w*r;gg+=w*g;bb+=w*b;
      r4+=w*r*r*r*r;g4+=w*g*g*g*g;b4+=w*b*b*b*b;
    }
    if(balance)return {samples,weight,rr,gg,bb,r4,g4,b4};
    return quantiles(samples,counts,sums);
  }

  function quantiles(samples,counts,sums){
    const metrics={samples};
    let bin=0,start=0;
    for(const [name,p] of Object.entries(percentiles)){
      if(!samples){metrics[name]=0;continue;}
      const pos=p*(samples-1),lo=Math.floor(pos);
      while(start+counts[bin]<=lo)start+=counts[bin++];
      const a=sums[bin]/counts[bin];
      let next=bin;
      if(start+counts[bin]<=Math.ceil(pos)){
        do{next++;}while(!counts[next]);
      }
      metrics[name]=a+(sums[next]/counts[next]-a)*(pos-lo);
    }
    return metrics;
  }
  function computeAutoTone(frame){
    const metrics=scan(frame,false),{p01,p05,p10,p50,p90,p98,p99,p995}=metrics;
    if(p995<=1e-6)return {exposure:0,contrast:0,highlights:0,shadows:0,whites:0,blacks:0,metrics};
    const log=x=>Math.log2(Math.max(1e-6,x));
    const range=log(p90)-log(p05);
    // A small, bright HDR region may sit entirely above the 90th percentile.
    const spread=smooth(.25,3,Math.max(range,log(p99)-log(p50)));
    const ev=log(.18)-log(p50);
    // Trust the median on flat fields. On broad distributions leave a
    // shoulder around middle gray and room for scene-referred highlights.
    const correction=Math.sign(ev)*Math.max(0,Math.abs(ev)*(.94-.12*spread)-.32*spread)*smooth(.1,.9,Math.abs(ev));
    const headroom=1.62-log(.2*p98+.6*p99+.2*p995);
    const night=.45+2.05*smooth(.004,.045,p90);
    const lift=Math.min(night,clamp(headroom,.3,2.5));
    const exposure=Math.round(20*clamp(correction,-2.5,lift))/20||0;
    const gain=2**exposure,hot=log((.65*p98+.35*p99)*gain/.82);
    const contrast=integer(16-30*smooth(1,8,range),-20,25);
    const highlights=integer(spread*(8-63*smooth(-.6,2,hot)),-55,15);
    const depth=log(p50)-log(p10);
    const shadows=integer(45*smooth(.6,3.8,depth)*(1-smooth(.015,.08,p10*gain)),-10,45);
    const whites=integer(-18*spread*Math.tanh(log(p99*gain/.95)*.55),-25,25);
    const blacks=integer(-12*spread*Math.tanh(log(p01*gain/.005)*.45),-25,20);
    return {exposure,contrast,highlights,shadows,whites,blacks,metrics};
  }

  function uv([x,y,z]){
    const d=x+15*y+3*z;
    return [4*x/d,9*y/d];
  }
  const [u0,v0]=uv(S.balance.white);
  function computeAutoWhiteBalance(frame){
    const scene=frame.colorContract?.processingModel===S.model;
    const {samples,weight,rr,gg,bb,r4,g4,b4}=scan(frame,true);
    const metrics={samples,neutralWeight:samples?weight/samples:0};
    const neutral={temperature:0,tint:0,metrics};
    if(!weight)return neutral;
    const gray=[rr,gg,bb],shades=[r4,g4,b4].map(x=>Math.sqrt(Math.sqrt(x)));
    const rgb=gray.map((x,i)=>.85*x/gg+.15*shades[i]/shades[1]);
    const xyz=S.transform(rgb,scene?S.xyz.dwg:S.xyz.srgb),[u,v]=uv(xyz);
    const distance=Math.hypot(u-u0,v-v0);
    const confidence=(1-smooth(.021,.045,distance))*smooth(.002,.013,metrics.neutralWeight);
    Object.assign(metrics,{u,v,confidence});
    if(!confidence)return neutral;
    const target=S.balance.correctionTarget(xyz);
    if(!target)return neutral;
    const [tu,tv]=uv(target),du=tu-u0,dv=tv-v0;
    const det=.015*(-.0075)-.0125*.025;
    const slider=(x,max)=>Math.abs(x)<1?0:integer(x,-max,max);
    const temperature=slider(100*confidence*(-.0075*du-.0125*dv)/det,65);
    const tint=slider(100*confidence*(.015*dv-.025*du)/det,50);
    return {temperature,tint,metrics};
  }
  return {sampleFrame,computeAutoTone,computeAutoWhiteBalance};
});
