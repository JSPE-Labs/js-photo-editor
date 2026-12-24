(function(root,factory){const node=typeof module==='object'&&module.exports,api=factory(node?require('./raw-frame.js'):root.RawFrame,node?require('./scene-color.js'):root.SceneColor,node?require('./color-engine.js'):root.AdvancedColorEngine);root.SceneRegion=api;if(node)module.exports=api;})(globalThis,function(R,S,E){
  function validate(image){
    const c=E.processing.colorContract(S.model,image.colorContract);
    if(!image.colorContract||image.colors!==3||!Number.isSafeInteger(image.width)||!Number.isSafeInteger(image.height)||image.width<1||image.height<1||image.data?.length!==image.width*image.height*3||!(image.data instanceof (c.storage==='f16'?Uint16Array:Float32Array)))throw Error('Invalid scene retained image');return c;
  }
  const interval=(a,b,limit)=>({a,b,first:Math.max(0,Math.min(limit-1,Math.floor(a))),last:Math.max(0,Math.min(limit-1,Math.ceil(b)-1))});
  const coverage=(span,i,limit)=>Math.max(0,(i===limit-1?span.b:Math.min(span.b,i+1))-(i===0?span.a:Math.max(span.a,i)));

  const HALF_LUT=new Float32Array(65536);
  for(let i=0;i<HALF_LUT.length;i++)HALF_LUT[i]=(i&0x7c00)===0x7c00?NaN:S.fromHalf(i);
  function nonfinite(half){
    if(half)throw Object.assign(Error('Non-finite half value'),{code:'NONFINITE_SCENE'});
    throw Error('Nonfinite scene region');
  }
  async function sample(image,region,width,height,options){
    return sampleRows(image,validate(image),region,width,height,options);
  }
  function observeRange(observed,lease,y,bounds,half){
    // GPU leases report pre-storage extrema. A plain RGB reader may only
    // have samples, in which case exclude the surrounding halo here too.
    let {min,max}=lease.range??lease;
    if(min===undefined||max===undefined){
      min=Infinity;max=-Infinity;
      const first=Math.floor(bounds.x),last=Math.ceil(bounds.x+bounds.width);
      const end=Math.min(lease.end,Math.ceil(bounds.y+bounds.height));
      const channels=lease.channels??3;
      for(;y<end;y++){
        const start=((y-lease.top)*lease.width+first-lease.left)*channels;
        for(let i=start,stop=start+(last-first)*channels;i<stop;i+=channels)for(let c=0;c<3;c++){
          const v=half?HALF_LUT[lease.data[i+c]]:lease.data[i+c];
          min=Math.min(min,v);max=Math.max(max,v);
        }
      }
    }
    observed.min=Math.min(observed.min,min);
    observed.max=Math.max(observed.max,max);
  }
  // A row lease contains interleaved RGB or RGB+padding in original coordinates. Read
  // monotonically so an area footprint can cross any number of leases.
  async function sampleRows(image,color,region,width,height,{contentRegion,cancelled=()=>false}={},readRows){
    const check=()=>{if(cancelled())throw Object.assign(Error('Scene region cancelled'),{code:'ABORTED',name:'AbortError'});};
    check();
    const w=image.width,h=image.height,geometry=R.validateRegion(w,h,region,width,height,contentRegion);
    const sx=region.width/width,sy=region.height/height,half=color.storage==='f16';
    const bounds=geometry.clampedRegion;
    // Use the same floating-point endpoints as the last output pixel.
    const requiredEnd=interval(region.x+(width-1)*sx,region.x+width*sx,w).last+1;
    const whole=bounds.x===0&&bounds.y===0&&bounds.width===w&&bounds.height===h;
    let src=image.data,left=0,top=0,stride=w,channels=3,end=readRows?0:h,observed;
    async function acquire(y){
      const lease=await readRows(y,geometry.clampedRegion);
      check();
      ({data:src,left,top,width:stride,channels=3,end}=lease??{});
      if(![left,top,stride,end].every(Number.isSafeInteger)||top<0||top>y||end<=y||end>h||
          left<0||left>Math.floor(bounds.x)||stride<1||left+stride>w||
          left+stride<requiredEnd||!(src instanceof (half?Uint16Array:Float32Array))||
          (channels!==3&&channels!==4)||src.length<(end-top)*stride*channels)throw Error('Invalid scene row lease coverage, stride or RGB buffer');
      if(observed)observeRange(observed,lease,y,geometry.clampedRegion,half);
    }
    if(readRows&&whole&&!image.range)observed={min:Infinity,max:-Infinity};
    const data=new Float32Array(width*height*4);
    let deadline=performance.now()+24;
    const pause=async()=>{await new Promise(resolve=>setTimeout(resolve,0));check();deadline=performance.now()+24;};
    if(sx===1&&sy===1&&Number.isInteger(region.x)&&Number.isInteger(region.y)){
      const inside=region.x>=0&&region.x+width<=w;
      let dst=0;
      for(let y=0;y<height;y++){
        const iy=Math.max(0,Math.min(h-1,region.y+y));
        if(iy>=end)await acquire(iy);
        const row=(iy-top)*stride-left;
        for(let x=0,i=(row+region.x)*channels;x<width;x++,i+=channels,dst+=4){
          const j=inside?i:(row+Math.max(0,Math.min(w-1,region.x+x)))*channels;
          const r=half?HALF_LUT[src[j]]:src[j],g=half?HALF_LUT[src[j+1]]:src[j+1],b=half?HALF_LUT[src[j+2]]:src[j+2];
          if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b))nonfinite(half);
          data[dst]=r;data[dst+1]=g;data[dst+2]=b;data[dst+3]=1;
        }
        if(performance.now()>=deadline)await pause();
      }
    }else{
      // Stream one horizontal row at a time. Adjacent vertical spans share
      // their boundary row, including when a crop extends beyond the sensor.
      const xs=Array.from({length:width},(_,x)=>{
        const span=interval(region.x+x*sx,region.x+(x+1)*sx,w);
        return {first:span.first,last:span.last,left:coverage(span,span.first,w),right:coverage(span,span.last,w)};
      });
      // Above 64, rounding both passes to f32 can exceed 1e-5. Only use
      // the compact row when the retained image has a measured safe range.
      const compact=image.range?.min>=-64&&image.range.max<=64;
      const row=compact?new Float32Array(width*3):new Float64Array(width*3);
      const sum=new Float64Array(width*3);
      // The last lease can change the precision for the very first row.
      // Keep one extra RGB output and a vertical sum only for unknown ranges.
      let compactSum,compactRGB;
      // Partial reads without a whole-source range must stay wide.
      if(observed){
        compactSum=new Float64Array(width*3);
        compactRGB=new Float32Array(width*height*3);
      }
      // Keep the hot half row outside the async state machine. Only the
      // endpoints have fractional weights. Preserve accumulation order,
      // including the initial +0 and the one-pixel span's single weight.
      function halfRow(base){
        for(let x=0,k=0;x<width;x++,k+=3){
          const span=xs[x],start=base+span.first*channels,end=base+span.last*channels;
          let r=0+HALF_LUT[src[start]]*span.left;
          let g=0+HALF_LUT[src[start+1]]*span.left;
          let b=0+HALF_LUT[src[start+2]]*span.left;
          for(let i=start+channels;i<end;i+=channels){
            r+=HALF_LUT[src[i]];g+=HALF_LUT[src[i+1]];b+=HALF_LUT[src[i+2]];
          }
          if(end>start){
            r+=HALF_LUT[src[end]]*span.right;
            g+=HALF_LUT[src[end+1]]*span.right;
            b+=HALF_LUT[src[end+2]]*span.right;
          }
          row[k]=r/sx;row[k+1]=g/sx;row[k+2]=b/sx;
        }
      }
      let cached=-1,dst=0;
      for(let y=0;y<height;y++){
        const yy=interval(region.y+y*sy,region.y+(y+1)*sy,h);
        sum.fill(0);
        if(compactSum)compactSum.fill(0);
        for(let iy=yy.first;iy<=yy.last;iy++){
          if(iy!==cached){
            if(iy>=end)await acquire(iy);
            const base=((iy-top)*stride-left)*channels;
            if(half)halfRow(base);
            else for(let x=0,k=0;x<width;x++,k+=3){
              const span=xs[x],start=base+span.first*channels,end=base+span.last*channels;
              let r=0,g=0,b=0;
              for(let i=start;i<=end;i+=channels){
                const weight=i===start?span.left:i===end?span.right:1;
                r+=src[i]*weight;
                g+=src[i+1]*weight;
                b+=src[i+2]*weight;
              }
              row[k]=r/sx;row[k+1]=g/sx;row[k+2]=b/sx;
            }
            cached=iy;
          }
          const weight=coverage(yy,iy,h);
          for(let k=0;k<sum.length;k++)sum[k]+=row[k]*weight;
          if(compactSum)for(let k=0;k<sum.length;k++)compactSum[k]+=Math.fround(row[k])*weight;
          if(performance.now()>=deadline)await pause();
        }
        if(compactSum)for(let k=0,i=y*sum.length;k<sum.length;k++)compactRGB[i+k]=compactSum[k]/sy;
        for(let k=0;k<sum.length;k+=3,dst+=4){
          data[dst]=sum[k]/sy;data[dst+1]=sum[k+1]/sy;data[dst+2]=sum[k+2]/sy;data[dst+3]=1;
          if(!Number.isFinite(data[dst])||!Number.isFinite(data[dst+1])||!Number.isFinite(data[dst+2]))nonfinite(half);
        }
      }
      if(observed&&observed.min>=-64&&observed.max<=64){
        for(let i=0,j=0;i<compactRGB.length;i+=3,j+=4){
          data[j]=compactRGB[i];data[j+1]=compactRGB[i+1];data[j+2]=compactRGB[i+2];
        }
      }
    }
    check();
    if(observed)image.range=observed;
    return {width,height,data,colorContract:{...color,storage:'f32'},sourceStorage:color.storage,sourceKey:S.sourceKey(color),originalWidth:w,originalHeight:h,...geometry};
  }
  // An explicit grid uses display axes. When dimensions are unknown at
  // open, derive the requested area grid once the prepared profile is known.
  function fitSize(w,h,grid={}){
    if(!grid||typeof grid!=='object')throw Object.assign(Error('Invalid Fit grid'),{code:'INVALID_TARGET'});
    const maxEdge=grid.maxEdge??1600;
    if(![1200,1600,2400].includes(maxEdge))throw Object.assign(Error('Invalid Fit edge'),{code:'INVALID_TARGET'});
    const scale=Math.min(1,maxEdge/Math.max(w,h));
    const automatic=Object.keys(grid).every(key=>key==='maxEdge');
    const width=automatic?Math.max(1,Math.round(w*scale)):grid.fitWidth??grid.width;
    const height=automatic?Math.max(1,Math.round(h*scale)):grid.fitHeight??grid.height;
    R.validateRegion(w,h,{x:0,y:0,width:w,height:h},width,height);
    return {width,height};
  }
  return {validate,sample,sampleRows,fitSize};
});
