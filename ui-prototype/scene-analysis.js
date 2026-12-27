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
  // M6 Exact 2.25 MiB Integer HSL LUT + Tie-Correction (shared with color-engine.js).
  const localHslCache=new Map();
  function getHslClassifier(resolution){
    if(!Number.isInteger(resolution)||resolution<2||resolution>2048)return null;
    if(root.AdvancedColorEngine?.hslClassifier)return root.AdvancedColorEngine.hslClassifier(resolution);
    let entry=localHslCache.get(resolution);
    if(entry){
      localHslCache.delete(resolution);
      localHslCache.set(resolution,entry);
      return entry;
    }
    const last=resolution-1,sl=new Uint32Array(65536);
    for(let M=0;M<256;M++){
      const fM=M/255,row=M<<8;
      for(let m=0;m<=M;m++){
        const fm=m/255,d=fM-fm,l=(fM+fm)/2;
        const s=d<1e-9?0:d/(1-Math.abs(2*l-1));
        sl[row|m]=(Math.round(s*last)<<16)|Math.round(l*last);
      }
    }
    const tie=new Uint8Array(1<<21);
    for(let D=1;D<256;D++){
      const q=6*D,twoQ=12*D,maxM=255-D;
      for(let p=0;p<q;p++){
        const num=2*last*p+q;
        if(num%twoQ!==0)continue;
        const intBin=num/twoQ,sec=Math.floor(p/D),rem=p-sec*D;
        for(let m=0;m<=maxM;m++){
          const M=m+D;let R,G,B;
          if(sec===0){R=M;G=m+rem;B=m;}else if(sec===1){R=M-rem;G=M;B=m;}
          else if(sec===2){R=m;G=M;B=m+rem;}else if(sec===3){R=m;G=M-rem;B=M;}
          else if(sec===4){R=m+rem;G=m;B=M;}else{R=M;G=m;B=M-rem;}
          const r=R/255,g=G/255,b=B/255,d=M/255-m/255;
          const h=M===R?((g-b)/d+(g<b?6:0))/6:M===G?((b-r)/d+2)/6:((r-g)/d+4)/6;
          if(Math.round(h*last)!==intBin){const rgb24=(R<<16)|(G<<8)|B;tie[rgb24>>>3]|=1<<(rgb24&7);}
        }
      }
    }
    entry={resolution,last,sl,tie};
    if(localHslCache.size>=2)localHslCache.delete(localHslCache.keys().next().value);
    localHslCache.set(resolution,entry);
    return entry;
  }
  function* histograms(frame,resolutions,rows=frame.height){
    const a=axis(frame),encodedMax=a.encodedMax,encode=Q.encode;
    const isByte=frame.data instanceof Uint8ClampedArray||frame.data instanceof Uint8Array;
    const uniqueValid=[];
    if(isByte){
      for(let i=0;i<resolutions.length;i++){
        const r=resolutions[i];
        if(Number.isInteger(r)&&r>=2&&r<=2048&&!uniqueValid.includes(r))uniqueValid.push(r);
      }
    }
    const useLut=isByte&&uniqueValid.length>0&&uniqueValid.length<=2&&
      resolutions.every(r=>Number.isInteger(r)&&r>=2&&r<=2048);
    const lutMap=useLut?new Map(uniqueValid.map(r=>[r,getHslClassifier(r)])):null;
    const sets=resolutions.map(n=>({last:n-1,lut:lutMap?lutMap.get(n):null,bins:Object.fromEntries(['white','r','g','b','h','s','l'].map(k=>[k,new Uint32Array(n)]))}));
    const outside={below:{r:0,g:0,b:0,white:0},above:{r:0,g:0,b:0,white:0},samples:0};
    const d=frame.sceneAnalysis.data,bytes=frame.data,m=S.xyz.dwg[1],m0=m[0],m1=m[1],m2=m[2];
    const below=outside.below,above=outside.above;
    if(useLut&&sets.length===1){
      const {last,lut,bins}=sets[0],{sl,tie}=lut;
      const bR=bins.r,bG=bins.g,bB=bins.b,bW=bins.white,bH=bins.h,bS=bins.s,bL=bins.l;
      for(let y=0;y<frame.height;y+=rows){
        const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
        for(let i=start;i<end;i+=4){
          // The SDR histogram includes transparent samples.
          const R=bytes[i],G=bytes[i+1],B=bytes[i+2];
          const M=R>=G?(R>=B?R:B):(G>=B?G:B);
          const mn=R<=G?(R<=B?R:B):(G<=B?G:B);
          const D=M-mn;
          const slPacked=sl[(M<<8)|mn];
          bS[slPacked>>>16]++;bL[slPacked&0xffff]++;
          if(D===0)bH[0]++;
          else{
            const p=M===R?G-B+(G<B?6*D:0):M===G?B-R+2*D:R-G+4*D;
            const q=6*D,rgb24=(R<<16)|(G<<8)|B;
            bH[(((2*last*p+q)/(2*q))|0)-((tie[rgb24>>>3]>>>(rgb24&7))&1)]++;
          }
          if(d[i+3]<=0)continue;
          outside.samples++;
          const r=d[i],g=d[i+1],b=d[i+2];
          let x=encode(r)/encodedMax;
          if(x<0)below.r++;else if(x>1)above.r++;else bR[Math.round(x*last)]++;
          x=encode(g)/encodedMax;
          if(x<0)below.g++;else if(x>1)above.g++;else bG[Math.round(x*last)]++;
          x=encode(b)/encodedMax;
          if(x<0)below.b++;else if(x>1)above.b++;else bB[Math.round(x*last)]++;
          x=encode(m0*r+m1*g+m2*b)/encodedMax;
          if(x<0)below.white++;else if(x>1)above.white++;else bW[Math.round(x*last)]++;
        }
        yield;
      }
    }else{
      const hsl=new Float64Array(3);
      function add(k,value){
        const x=encode(value)/encodedMax;
        if(x<0){below[k]++;return;}
        if(x>1){above[k]++;return;}
        for(let j=0;j<sets.length;j++)sets[j].bins[k][Math.round(x*sets[j].last)]++;
      }
      for(let y=0;y<frame.height;y+=rows){
        const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
        for(let i=start;i<end;i+=4){
          // The SDR histogram includes transparent samples.
          if(useLut){
            const R=bytes[i],G=bytes[i+1],B=bytes[i+2];
            const M=R>=G?(R>=B?R:B):(G>=B?G:B);
            const mn=R<=G?(R<=B?R:B):(G<=B?G:B);
            const D=M-mn,slIdx=(M<<8)|mn;
            const p=D===0?0:(M===R?G-B+(G<B?6*D:0):M===G?B-R+2*D:R-G+4*D);
            const q=6*D,rgb24=(R<<16)|(G<<8)|B,tb=rgb24>>>3,tbit=rgb24&7;
            for(let j=0;j<sets.length;j++){
              const {last,lut,bins}=sets[j],slPacked=lut.sl[slIdx];
              bins.s[slPacked>>>16]++;bins.l[slPacked&0xffff]++;
              bins.h[D===0?0:(((2*last*p+q)/(2*q))|0)-((lut.tie[tb]>>>tbit)&1)]++;
            }
          }else{
            rgbToHsl(bytes[i]/255,bytes[i+1]/255,bytes[i+2]/255,hsl);
            for(let j=0;j<sets.length;j++){
              const {last,bins}=sets[j];
              bins.h[Math.round(hsl[0]*last)]++;
              bins.s[Math.round(hsl[1]*last)]++;
              bins.l[Math.round(hsl[2]*last)]++;
            }
          }
          if(d[i+3]<=0)continue;
          outside.samples++;
          const r=d[i],g=d[i+1],b=d[i+2];
          add('r',r);add('g',g);add('b',b);add('white',m0*r+m1*g+m2*b);
        }
        yield;
      }
    }
    for(const set of sets){set.bins.analysisAxis={...a,channels:['r','g','b','white'],otherChannels:'encoded-sRGB SDR reference'};set.bins.outside=outside;}return sets.map(s=>s.bins);
  }
  function* waveform(frame,width,height,scale,rows=frame.height){
    const E=root.AdvancedColorEngine,a=axis(frame),encodedMax=a.encodedMax,encode=Q.encode,scopeScale=E.scopeScale;
    const channels=Object.fromEntries(['white','r','g','b'].map(k=>[k,new Uint32Array(width*height)])),outside={below:0,above:0,samples:0};
    const d=frame.sceneAnalysis.data,m=S.xyz.dwg[1],m0=m[0],m1=m[1],m2=m[2];
    const cW=channels.white,cR=channels.r,cG=channels.g,cB=channels.b,hLast=height-1,fw=frame.width;
    const xOffsets=Uint32Array.from({length:fw},(_,x)=>Math.floor(x*width/fw)*height);
    for(let y=0;y<frame.height;y+=rows){
      const yEnd=Math.min(y+rows,frame.height);
      for(let yy=y;yy<yEnd;yy++){
        const rowOff=yy*fw*4;
        for(let px=0,i=rowOff;px<fw;px++,i+=4){
          if(d[i+3]<=0)continue;
          const off=xOffsets[px],r=d[i],g=d[i+1],b=d[i+2];
          outside.samples+=4;
          let q=encode(m0*r+m1*g+m2*b)/encodedMax;
          if(q<0)outside.below++;else if(q>1)outside.above++;else cW[off+Math.round(scopeScale(q,scale)*hLast)]++;
          q=encode(r)/encodedMax;
          if(q<0)outside.below++;else if(q>1)outside.above++;else cR[off+Math.round(scopeScale(q,scale)*hLast)]++;
          q=encode(g)/encodedMax;
          if(q<0)outside.below++;else if(q>1)outside.above++;else cG[off+Math.round(scopeScale(q,scale)*hLast)]++;
          q=encode(b)/encodedMax;
          if(q<0)outside.below++;else if(q>1)outside.above++;else cB[off+Math.round(scopeScale(q,scale)*hLast)]++;
        }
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
    const toLab=createLab(),d=frame.sceneAnalysis.data,bytes=frame.data,m=S.xyz.dwg[1],m0=m[0],m1=m[1],m2=m[2],center=(size-1)/2;
    const cR=colorSums.r,cG=colorSums.g,cB=colorSums.b,scopeScale=E.scopeScale,minL=f(.02);
    for(let y=0;y<frame.height;y+=rows){
      const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
      for(let i=start;i<end;i+=4){
        if(d[i+3]<=0)continue;
        const r=d[i],g=d[i+1],b=d[i+2],lab=toLab(r,g,b),C=hypot(lab[1],lab[2]);
        const h=C?f(Math.atan2(lab[2],lab[1])/tau):0,angle=f(h-Math.floor(h))*360*Math.PI/180;
        const dx=-Math.cos(angle),dy=-Math.sin(angle);
        const chroma=clamp(fraction(C,f(.25*Math.max(Math.abs(lab[0]),minL))));
        const radius=scopeScale(chroma,scale)*center;
        const index=Math.round(center+dy*radius)*size+Math.round(center+dx*radius);
        const weight=Math.max(0,m0*r+m1*g+m2*b);
        count++;bins[index]++;
        cR[index]+=bytes[i];cG[index]+=bytes[i+1];cB[index]+=bytes[i+2];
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
