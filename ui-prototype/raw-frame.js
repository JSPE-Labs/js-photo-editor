(function(root) {
  // LibRaw linear 16-bit sRGB -> area-averaged, encoded Float32 editor frame.
  // The existing editor operates on encoded sRGB scaled by 255, not scene linear.
  function convert(image, maxEdge = 1600) {
    const {width: w, height: h, colors, bits, data} = image;
    if (bits !== 16 || colors !== 3 || !(data instanceof Uint16Array) || data.length !== w*h*3 || !Number.isInteger(w) || !Number.isInteger(h) || w<1 || h<1) throw Error('Invalid 16-bit RGB decoder output');
    if (!Number.isInteger(maxEdge) || maxEdge<1 || maxEdge>4096) throw Error('Invalid preview size');
    const scale=Math.min(1,maxEdge/Math.max(w,h)), width=Math.max(1,Math.round(w*scale)), height=Math.max(1,Math.round(h*scale));
    const out=new Float32Array(width*height*4), sx=w/width, sy=h/height;
    const axis=(size,step,limit)=>Array.from({length:size},(_,i)=>{
      const start=i*step,end=(i+1)*step,first=Math.floor(start),weights=[];
      for(let j=first;j<Math.ceil(end);j++)weights.push(Math.min(j+1,end)-Math.max(j,start));
      return {first,weights,offsets:weights.map((_,j)=>Math.min(first+j,limit-1)*3)};
    });
    const xs=axis(width,sx,w),ys=axis(height,sy,h),divisor=65535*sx*sy;
    for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const xx=xs[x],yy=ys[y];let r=0,g=0,b=0;
      for(let dy=0;dy<yy.weights.length;dy++) {
        const row=Math.min(yy.first+dy,h-1)*w*3;
        for(let dx=0;dx<xx.weights.length;dx++) {
          const weight=xx.weights[dx]*yy.weights[dy],i=row+xx.offsets[dx];
          r+=data[i]*weight;g+=data[i+1]*weight;b+=data[i+2]*weight;
        }
      }
      const i=(y*width+x)*4;
      out[i]=encode(r/divisor);out[i+1]=encode(g/divisor);out[i+2]=encode(b/divisor);out[i+3]=255;
    }
    return {width,height,data:out,decodeColorSpace:'srgb',sourcePrecision:'raw-linear-16',originalWidth:w,originalHeight:h};
  }
  function encode(v) { return 255*(v<=.0031308?12.92*v:1.055*Math.pow(v,1/2.4)-.055); }
  const MAX_OUTPUT_PIXELS = 8388608;
  function regionError(code, message) {
    const error = new Error(message); error.code = code;
    if (code === 'OUTPUT_BUDGET') error.maxOutputPixels = MAX_OUTPUT_PIXELS;
    return error;
  }
  function validateRegion(originalWidth, originalHeight, region, width, height, contentRegion = region) {
    const valid = r => r && ['x','y','width','height'].every(k => Number.isFinite(r[k])) &&
      r.width >= 1 && r.height >= 1 && Number.isFinite(r.x+r.width) && Number.isFinite(r.y+r.height) &&
      r.x+r.width > r.x && r.y+r.height > r.y;
    if (!valid(region) || !valid(contentRegion) || !Number.isFinite(region.width*region.height*65535))
      throw regionError('INVALID_REGION', 'Invalid or numerically unrepresentable original-coordinate region');
    if (![width,height].every(v => Number.isSafeInteger(v) && v > 0) || width > region.width || height > region.height)
      throw regionError('INVALID_TARGET', 'Target must be positive integer pixels without upsampling');
    if (width > 16384 || height > 16384 || width*height > MAX_OUTPUT_PIXELS)
      throw regionError('OUTPUT_BUDGET', 'Region output exceeds 128 MiB or axis limit');
    if (contentRegion.x < region.x || contentRegion.y < region.y ||
        contentRegion.x+contentRegion.width > region.x+region.width || contentRegion.y+contentRegion.height > region.y+region.height)
      throw regionError('INVALID_REGION', 'Content region must be inside sampling region');
    const x = Math.max(0,region.x), y = Math.max(0,region.y);
    const right = Math.min(originalWidth,region.x+region.width), bottom = Math.min(originalHeight,region.y+region.height);
    if (right <= x || bottom <= y) throw regionError('EMPTY_REGION', 'Region does not intersect original image');
    return {requestedRegion:{...region}, region:{...region}, clampedRegion:{x,y,width:right-x,height:bottom-y},
      targetSize:{width,height}, contentRegion:{...contentRegion}, boundaryMode:'clamp',
      pixelToOriginal:{offsetX:region.x,offsetY:region.y,scaleX:region.width/width,scaleY:region.height/height}};
  }
  // Each interval aggregates the unbounded edge extension into its boundary cell.
  // No allocation or iteration proportional to the out-of-image extent is needed.
  function interval(start, end, limit) {
    return {start,end,first:Math.max(0,Math.min(limit-1,Math.floor(start))),last:Math.max(0,Math.min(limit-1,Math.ceil(end)-1))};
  }
  function coverage(span, cell, limit) {
    const left = cell === 0 ? span.start : Math.max(span.start,cell);
    const right = cell === limit-1 ? span.end : Math.min(span.end,cell+1);
    return Math.max(0,right-left);
  }
  function* slowRegionSteps(image, region, width, height, contentRegion) {
    const {width:w,height:h,data,bits,colors} = image;
    if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w<1 || h<1 || bits!==16 || colors!==3 ||
        !(data instanceof Uint16Array) || data.length!==w*h*3) throw regionError('INVALID_SOURCE','Expected RGB16 source');
    const geometry = validateRegion(w,h,region,width,height,contentRegion);
    const frame = {width,height,data:new Float32Array(width*height*4),decodeColorSpace:'srgb',
      sourcePrecision:'raw-linear-16',originalWidth:w,originalHeight:h,...geometry};
    const sx=region.width/width, sy=region.height/height;
    const exact = sx===1 && sy===1 && Number.isInteger(region.x) && Number.isInteger(region.y);
    const xs = exact ? null : Array.from({length:width},(_,x)=>interval(region.x+x*sx,region.x+(x+1)*sx,w));
    let work=0;
    for(let y=0;y<height;y++) {
      const yy = exact ? null : interval(region.y+y*sy,region.y+(y+1)*sy,h);
      for(let x=0;x<width;x++) {
        const out=(y*width+x)*4; let r=0,g=0,b=0;
        if(exact) {
          const i=(Math.max(0,Math.min(h-1,region.y+y))*w+Math.max(0,Math.min(w-1,region.x+x)))*3;
          r=data[i]/65535;g=data[i+1]/65535;b=data[i+2]/65535;
        } else {
          const xx=xs[x];
          for(let iy=yy.first;iy<=yy.last;iy++) {
            const wy=coverage(yy,iy,h), row=iy*w*3;
            for(let ix=xx.first;ix<=xx.last;ix++) {
              const weight=coverage(xx,ix,w)*wy, i=row+ix*3;
              r+=data[i]*weight;g+=data[i+1]*weight;b+=data[i+2]*weight;
              if(++work%16384===0) yield;
            }
          }
          const divisor=65535*sx*sy; r/=divisor;g/=divisor;b/=divisor;
        }
        frame.data[out]=encode(r);frame.data[out+1]=encode(g);frame.data[out+2]=encode(b);frame.data[out+3]=255;
        if(++work%16384===0) yield;
      }
      yield;
    }
    return frame;
  }
  let encoded16 = null;
  function encodedTable() {
    if(!encoded16) {
      encoded16=new Float32Array(65536);
      for(let i=0;i<encoded16.length;i++)encoded16[i]=encode(i/65535);
    }
    return encoded16;
  }
  function compactInterval(start,end,limit) {
    const span=interval(start,end,limit);
    span.firstWeight=coverage(span,span.first,limit);
    span.lastWeight=coverage(span,span.last,limit);
    return span;
  }
  // Keep yields outside these hot loops so the engine can optimize pixel math.
  function fillAreaSpan(image,frame,y,first,last,xs,yy,divisor) {
    for(let x=first;x<last;x++) {
      const xx=xs[x];let r=0,g=0,b=0;
      for(let iy=yy.first;iy<=yy.last;iy++) {
        const wy=iy===yy.first?yy.firstWeight:iy===yy.last?yy.lastWeight:1;
        let i=(iy*image.width+xx.first)*3;
        for(let ix=xx.first;ix<=xx.last;ix++,i+=3) {
          const weight=(ix===xx.first?xx.firstWeight:ix===xx.last?xx.lastWeight:1)*wy;
          r+=image.data[i]*weight;g+=image.data[i+1]*weight;b+=image.data[i+2]*weight;
        }
      }
      const out=(y*frame.width+x)*4;
      frame.data[out]=encode(r/divisor);frame.data[out+1]=encode(g/divisor);frame.data[out+2]=encode(b/divisor);frame.data[out+3]=255;
    }
  }
  function fillExactSpan(image,frame,region,y,first,last,table) {
    const row=Math.max(0,Math.min(image.height-1,region.y+y))*image.width;
    for(let x=first;x<last;x++) {
      const i=(row+Math.max(0,Math.min(image.width-1,region.x+x)))*3,out=(y*frame.width+x)*4;
      frame.data[out]=table[image.data[i]];frame.data[out+1]=table[image.data[i+1]];frame.data[out+2]=table[image.data[i+2]];frame.data[out+3]=255;
    }
  }
  function* regionSteps(image,region,width,height,contentRegion) {
    const {width:w,height:h,data,bits,colors}=image;
    if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||bits!==16||colors!==3||
        !(data instanceof Uint16Array)||data.length!==w*h*3)throw regionError('INVALID_SOURCE','Expected RGB16 source');
    const geometry=validateRegion(w,h,region,width,height,contentRegion),sx=region.width/width,sy=region.height/height;
    // A very large reduction can spend too long on one output pixel. The slow
    // path yields within its footprint and needs no source-sized weight arrays.
    if(sx*sy>65536)return yield* slowRegionSteps(image,region,width,height,contentRegion);
    const frame={width,height,data:new Float32Array(width*height*4),decodeColorSpace:'srgb',
      sourcePrecision:'raw-linear-16',originalWidth:w,originalHeight:h,...geometry};
    const exact=sx===1&&sy===1&&Number.isInteger(region.x)&&Number.isInteger(region.y);
    const table=exact?encodedTable():null;
    const xs=exact?null:Array.from({length:width},(_,x)=>compactInterval(region.x+x*sx,region.x+(x+1)*sx,w));
    const block=exact?4096:Math.max(1,Math.min(256,Math.floor(32768/((Math.ceil(sx)+1)*(Math.ceil(sy)+1)))));
    for(let y=0;y<height;y++) {
      const yy=exact?null:compactInterval(region.y+y*sy,region.y+(y+1)*sy,h);
      for(let x=0;x<width;x+=block) {
        const end=Math.min(width,x+block);
        if(exact)fillExactSpan(image,frame,region,y,x,end,table);
        else fillAreaSpan(image,frame,y,x,end,xs,yy,65535*sx*sy);
        yield;
      }
    }
    return frame;
  }
  async function sampleRegion(image, region, width, height, {contentRegion, cancelled=()=>false}={}) {
    const steps=regionSteps(image,region,width,height,contentRegion); let deadline=performance.now()+8;
    for(;;) {
      if(cancelled()) { const e=regionError('ABORTED','Region request cancelled');e.name='AbortError';throw e; }
      const next=steps.next(); if(next.done) return next.value;
      if(performance.now()>=deadline) { await new Promise(resolve=>setTimeout(resolve,0)); deadline=performance.now()+8; }
    }
  }
  root.RawFrame={convert,validateRegion,sampleRegion,MAX_OUTPUT_PIXELS,
    regionScratchBytes:()=>encoded16?.byteLength||0};
  if(typeof module==='object')module.exports=root.RawFrame;
})(globalThis);
