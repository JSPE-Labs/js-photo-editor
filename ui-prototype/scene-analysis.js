(function(root){
  const Q=root.SceneCurves,S=root.SceneColor;
  const clamp=v=>Math.max(0,Math.min(1,v));
  function values(frame,i){const d=frame.sceneAnalysis.data,r=d[i],g=d[i+1],b=d[i+2],m=S.xyz.dwg[1];return {r,g,b,white:m[0]*r+m[1]*g+m[2]*b};}
  function axis(frame){
    const {maximum,sdrWhite=1,hdrMaxMultiplier=maximum/sdrWhite}=frame.sceneAnalysis;
    const a={min:0,max:maximum,encodedMax:Q.encode(maximum),space:'scene-linear-dwg',transfer:'DI',label:`HDR · DWG · 0–${Number(maximum.toPrecision(4))} · DI`};
    if(!Number.isFinite(hdrMaxMultiplier)||hdrMaxMultiplier<=1)return a;
    const hdrStops=Math.log2(hdrMaxMultiplier),ticks=[];
    for(let stop=1;stop<=hdrStops;stop++)ticks.push({stop,x:coordinate(sdrWhite*2**stop,a)});
    if(!Number.isInteger(hdrStops))ticks.push({stop:Number(hdrStops.toFixed(2)),x:1});
    return {...a,sdrWhite,sdrBoundaryX:coordinate(sdrWhite,a),hdrStops,ticks};
  }
  function coordinate(value,a){return Q.encode(value)/a.encodedMax;}
  function* histograms(frame,resolutions,rows=frame.height){
    const a=axis(frame),sets=resolutions.map(n=>({last:n-1,bins:Object.fromEntries(['white','r','g','b','h','s','l'].map(k=>[k,new Uint32Array(n)]))})),outside={below:{r:0,g:0,b:0,white:0},above:{r:0,g:0,b:0,white:0},samples:0};
    for(let y=0;y<frame.height;y+=rows){
      const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
      // The SDR reference channels are integer counts, so chunks add exactly.
      const reference=root.AdvancedColorEngine.histograms({...frame,sceneAnalysis:null,data:frame.data.subarray(start,end)},resolutions);
      sets.forEach(({bins},j)=>{
        for(const k of ['h','s','l'])for(let i=0;i<bins[k].length;i++)bins[k][i]+=reference[j][k][i];
      });
      for(let i=start;i<end;i+=4){if(frame.sceneAnalysis.data[i+3]<=0)continue;outside.samples++;const v=values(frame,i);
        for(const k of ['r','g','b','white']){const x=coordinate(v[k],a);if(x<0){outside.below[k]++;continue;}if(x>1){outside.above[k]++;continue;}for(const set of sets)set.bins[k][Math.round(x*set.last)]++;}
      }
      yield;
    }
    for(const set of sets){set.bins.analysisAxis={...a,channels:['r','g','b','white'],otherChannels:'encoded-sRGB SDR reference'};set.bins.outside=outside;}return sets.map(s=>s.bins);
  }
  function* waveform(frame,width,height,scale,rows=frame.height){
    const E=root.AdvancedColorEngine,a=axis(frame),channels=Object.fromEntries(['white','r','g','b'].map(k=>[k,new Uint32Array(width*height)])),outside={below:0,above:0,samples:0};
    for(let y=0;y<frame.height;y+=rows){
      const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
      for(let i=start;i<end;i+=4){if(frame.sceneAnalysis.data[i+3]<=0)continue;const x=Math.floor(((i/4)%frame.width)*width/frame.width),v=values(frame,i);for(const k of Object.keys(channels)){const q=coordinate(v[k],a);outside.samples++;if(q<0){outside.below++;continue;}if(q>1){outside.above++;continue;}channels[k][x*height+Math.round(E.scopeScale(q,scale)*(height-1))]++;}}
      yield;
    }
    return {width,height,scale,channels,analysisAxis:a,outside,bitDepth:32,sourceMaximum:a.max};
  }
  function* vectorscope(frame,size,scale,rows=frame.height){
    const E=root.AdvancedColorEngine,bins=new Uint32Array(size*size),colorSums=Object.fromEntries(['r','g','b'].map(k=>[k,new Float64Array(size*size)]));let count=0,sumX=0,sumY=0,weightedX=0,weightedY=0,totalWeight=0;
    for(let y=0;y<frame.height;y+=rows){
      const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
      for(let i=start;i<end;i+=4){const data=frame.sceneAnalysis.data;if(data[i+3]<=0)continue;const c=S.oklab.inputCoordinates([data[i],data[i+1],data[i+2]]),direction=E.hueDirection(c.h*360),chroma=clamp(c.xS),radius=E.scopeScale(chroma,scale)*(size-1)/2,x=Math.round((size-1)/2+direction.x*radius),y=Math.round((size-1)/2+direction.y*radius),index=y*size+x,weight=Math.max(0,values(frame,i).white);
        count++;bins[index]++;for(const [j,k]of ['r','g','b'].entries())colorSums[k][index]+=frame.data[i+j];sumX+=direction.x*chroma;sumY+=direction.y*chroma;weightedX+=direction.x*chroma*weight;weightedY+=direction.y*chroma*weight;totalWeight+=weight;
      }
      yield;
    }
    return {size,scale,bins,colorSums,contours:E.scopeContours(bins,size),centroids:{mean:count?{x:sumX/count,y:sumY/count}:null,weighted:totalWeight?{x:weightedX/totalWeight,y:weightedY/totalWeight}:null,count,weight:totalWeight,weighting:'linear-DWG-Y'},analysisAxis:{space:'oklab',label:'HDR · Oklab H / xS',chroma:'C/(C+0.25L)'}};
  }
  // One accumulator per scan preserves the exact order of floating-point sums.
  const scans={histograms,waveform,vectorscope};
  function sync(scan){
    return (...args)=>{
      const it=scan(...args);
      let step;
      do step=it.next();while(!step.done);
      return step.value;
    };
  }
  async function scan(kind,frame,args,cancelled,checkpoint){
    let last=performance.now();
    checkpoint ||= async()=>{
      if(performance.now()-last<6)return;
      await new Promise(resolve=>setTimeout(resolve,0));
      last=performance.now();
    };
    const rows=Math.max(1,Math.min(32,Math.floor(8192/frame.width)));
    const it=scans[kind](frame,...args,rows);
    while(!cancelled()){
      const step=it.next();
      if(step.done)return step.value;
      await checkpoint();
    }
    return null;
  }
  root.SceneAnalysis={axis,scan,histograms:sync(histograms),waveform:sync(waveform),vectorscope:sync(vectorscope)};
})(globalThis);
