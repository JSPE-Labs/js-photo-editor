(function(root){
  const Q=root.SceneCurves,S=root.SceneColor;
  const clamp=v=>Math.max(0,Math.min(1,v));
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
  function rgbToHsl(r, g, b, out) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
    if (d < 1e-9) { out[0] = 0; out[1] = 0; out[2] = l; return out; }
    const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6;
    out[0] = h; out[1] = d / (1 - Math.abs(2 * l - 1)); out[2] = l; return out;
  }
  function* histograms(frame,resolutions,rows=frame.height){
    const a=axis(frame),sets=resolutions.map(n=>({last:n-1,bins:Object.fromEntries(['white','r','g','b','h','s','l'].map(k=>[k,new Uint32Array(n)]))})),outside={below:{r:0,g:0,b:0,white:0},above:{r:0,g:0,b:0,white:0},samples:0};
    const d=frame.sceneAnalysis.data,bytes=frame.data,m=S.xyz.dwg[1],hsl=new Float64Array(3);
    function add(k,value){
      const x=coordinate(value,a);
      if(x<0){outside.below[k]++;return;}
      if(x>1){outside.above[k]++;return;}
      for(let j=0;j<sets.length;j++)sets[j].bins[k][Math.round(x*sets[j].last)]++;
    }
    for(let y=0;y<frame.height;y+=rows){
      const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
      for(let i=start;i<end;i+=4){
        // The SDR histogram includes transparent samples.
        rgbToHsl(bytes[i]/255,bytes[i+1]/255,bytes[i+2]/255,hsl);
        for(let j=0;j<sets.length;j++){
          const {last,bins}=sets[j];
          bins.h[Math.round(hsl[0]*last)]++;
          bins.s[Math.round(hsl[1]*last)]++;
          bins.l[Math.round(hsl[2]*last)]++;
        }
        if(d[i+3]<=0)continue;
        outside.samples++;
        const r=d[i],g=d[i+1],b=d[i+2];
        add('r',r);add('g',g);add('b',b);add('white',m[0]*r+m[1]*g+m[2]*b);
      }
      yield;
    }
    for(const set of sets){set.bins.analysisAxis={...a,channels:['r','g','b','white'],otherChannels:'encoded-sRGB SDR reference'};set.bins.outside=outside;}return sets.map(s=>s.bins);
  }
  function* waveform(frame,width,height,scale,rows=frame.height){
    const E=root.AdvancedColorEngine,a=axis(frame),channels=Object.fromEntries(['white','r','g','b'].map(k=>[k,new Uint32Array(width*height)])),outside={below:0,above:0,samples:0};
    const d=frame.sceneAnalysis.data,m=S.xyz.dwg[1];
    function add(channel,x,value){
      const q=coordinate(value,a);
      outside.samples++;
      if(q<0){outside.below++;return;}
      if(q>1){outside.above++;return;}
      channel[x*height+Math.round(E.scopeScale(q,scale)*(height-1))]++;
    }
    for(let y=0;y<frame.height;y+=rows){
      const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
      for(let i=start;i<end;i+=4){
        if(d[i+3]<=0)continue;
        const x=Math.floor(((i/4)%frame.width)*width/frame.width),r=d[i],g=d[i+1],b=d[i+2];
        add(channels.white,x,m[0]*r+m[1]*g+m[2]*b);
        add(channels.r,x,r);add(channels.g,x,g);add(channels.b,x,b);
      }
      yield;
    }
    return {width,height,scale,channels,analysisAxis:a,outside,bitDepth:32,sourceMaximum:a.max};
  }
  // Forward half of scene-oklab.js createTransform. Both axes need the
  // same compensated result, so compute it once with scan-local scratch.
  function createLab(){
    const f=Math.fround,{forward:first,lab:last}=S.oklab.matrices,lab=new Float32Array(3);
    const pairs=new Float32Array(6),pair=new Float32Array(2);
    function sum(a,b){
      const hi=f(a+b),v=f(hi-a);pair[0]=hi;pair[1]=f(f(a-f(hi-v))+f(b-v));
    }
    function compensated(row,x,y,z){
      const p0=f(row[0]*x),p1=f(row[1]*y),p2=f(row[2]*z);
      const e0=f(row[0]*x-p0),e1=f(row[1]*y-p1),e2=f(row[2]*z-p2);
      sum(p0,p1);const ab=pair[0],abLow=pair[1];sum(ab,p2);
      const hi=pair[0],low=f(f(f(f(e0+e1)+e2)+abLow)+pair[1]);sum(hi,low);
    }
    function transform(x,y,z){
      for(let k=0;k<3;k++){
        compensated(first[k],x,y,z);const hi=pair[0],lo=pair[1];
        if(hi===0){pairs[k]=f(Math.cbrt(lo));pairs[k+3]=0;}
        else{
          const root=f(Math.cbrt(hi)),square=f(root*root),squareError=f(root*root-square),v=f(square*root);
          const error=f(f(square*root-v)+f(squareError*root)),residual=f(f(hi-v)+f(lo-error));
          pairs[k]=root;pairs[k+3]=f(residual/f(3*square));
        }
      }
      for(let k=0;k<3;k++){
        const row=last[k];compensated(row,pairs[0],pairs[1],pairs[2]);
        const low=f(row[0]*pairs[3]+f(row[1]*pairs[4]+f(row[2]*pairs[5])));
        lab[k]=f(pair[0]+f(pair[1]+low));
      }
    }
    return (r,g,b)=>{transform(r,g,b);return lab;};
  }
  const f=Math.fround,tau=f(2*Math.PI);
  function hypot(a,b){const scale=Math.max(Math.abs(a),Math.abs(b));if(!scale)return 0;const x=f(a/scale),y=f(b/scale);return f(scale*f(Math.sqrt(f(f(x*x)+f(y*y)))));}
  function fraction(a,b){if(!a)return 0;return a>=b?f(1/f(1+f(b/a))):f(f(a/b)/f(1+f(a/b)));}
  function* vectorscope(frame,size,scale,rows=frame.height){
    const E=root.AdvancedColorEngine,bins=new Uint32Array(size*size),colorSums=Object.fromEntries(['r','g','b'].map(k=>[k,new Float64Array(size*size)]));let count=0,sumX=0,sumY=0,weightedX=0,weightedY=0,totalWeight=0;
    const toLab=createLab(),d=frame.sceneAnalysis.data,m=S.xyz.dwg[1],center=(size-1)/2;
    for(let y=0;y<frame.height;y+=rows){
      const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
      for(let i=start;i<end;i+=4){
        if(d[i+3]<=0)continue;
        const r=d[i],g=d[i+1],b=d[i+2],lab=toLab(r,g,b),C=hypot(lab[1],lab[2]);
        const h=C?f(Math.atan2(lab[2],lab[1])/tau):0,angle=f(h-Math.floor(h))*360*Math.PI/180;
        const dx=-Math.cos(angle),dy=-Math.sin(angle);
        const chroma=clamp(fraction(C,f(.25*Math.max(Math.abs(lab[0]),f(.02)))));
        const radius=E.scopeScale(chroma,scale)*(size-1)/2;
        const index=Math.round(center+dy*radius)*size+Math.round(center+dx*radius);
        const weight=Math.max(0,m[0]*r+m[1]*g+m[2]*b);
        count++;bins[index]++;
        colorSums.r[index]+=frame.data[i];colorSums.g[index]+=frame.data[i+1];colorSums.b[index]+=frame.data[i+2];
        sumX+=dx*chroma;sumY+=dy*chroma;weightedX+=dx*chroma*weight;weightedY+=dy*chroma*weight;totalWeight+=weight;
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
