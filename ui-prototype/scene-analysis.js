(function(root){
  const Q=root.SceneCurves,S=root.SceneColor;
  const clamp=v=>Math.max(0,Math.min(1,v));
  const f=Math.fround,tau=f(2*Math.PI);
  const srgbToLinear=Float32Array.from({length:256},(_,v)=>{const c=v/255;return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;});
  const okA=[[.4122214708,.5363325363,.0514459929],[.2119034982,.6806995451,.1073969566],[.0883024619,.2817188376,.6299787005]];
  const okB=[[.2104542553,.7936177850,-.0040720468],[1.9779984951,-2.4285922050,.4505937099],[.0259040371,.7827717662,-.8086757660]];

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

  // IEEE-754 top-18-bit LUT for monotone DI bin mapping (zero per-pixel Math.log2).
  // Only caches prefixes where both endpoints [lo, hi] lie on the same side of Lc,
  // stay inside [0, maxLinear], and round to the identical bin.
  function createDiBinLookup(encodedMax,maxLinear,last,scaleFn=null){
    const lookup=new Uint16Array(1<<18),edge=new Float32Array(1),word=new Uint32Array(edge.buffer);
    const join=f(Q.constants.Lc),encode=Q.encode,exact=65535;
    const mapBin=v=>{
      const q=encode(v)/encodedMax;
      return Math.round((scaleFn?scaleFn(q):q)*last);
    };
    function resolve(prefix){
      word[0]=prefix<<13;const lo=edge[0];
      word[0]|=8191;const hi=edge[0];
      if(!Number.isFinite(hi)||lo<0||hi>maxLinear||(lo<=join&&hi>join))return exact;
      const qLo=encode(lo)/encodedMax,qHi=encode(hi)/encodedMax;
      if(qLo<0||qHi>1)return exact;
      const left=Math.round((scaleFn?scaleFn(qLo):qLo)*last);
      const right=Math.round((scaleFn?scaleFn(qHi):qHi)*last);
      return left===right?left+1:exact;
    }
    return {lookup,edge,word,resolve,exact};
  }

  function* histograms(frame,resolutions,rows,options=null){
    if(rows&&typeof rows==='object'){const opts=rows;rows=typeof options==='number'?options:frame.height;options=opts;}
    else if(rows==null){if(typeof options==='number'){rows=options;options=null;}else rows=frame.height;}
    rows=Number.isFinite(rows)&&rows>=1?Math.floor(rows):Math.max(1,frame.height);
    const a=axis(frame),encodedMax=a.encodedMax,maxLinear=a.max,encode=Q.encode;
    const rgbWhiteOnly=options?.channels==='rgb-white';
    const isByte=!rgbWhiteOnly&&(frame.data instanceof Uint8ClampedArray||frame.data instanceof Uint8Array);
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
    const binKeys=rgbWhiteOnly?['white','r','g','b']:['white','r','g','b','h','s','l'];
    const sets=resolutions.map(n=>({last:n-1,lut:lutMap?lutMap.get(n):null,bins:Object.fromEntries(binKeys.map(k=>[k,new Uint32Array(n)]))}));
    const outside={below:{r:0,g:0,b:0,white:0},above:{r:0,g:0,b:0,white:0},samples:0};
    const d=frame.sceneAnalysis.data,bytes=frame.data,m=S.xyz.dwg[1],m0=m[0],m1=m[1],m2=m[2];
    const bits=new Uint32Array(d.buffer,d.byteOffset,d.length);
    const below=outside.below,above=outside.above;

    if(sets.length===1){
      const {last,lut,bins}=sets[0];
      const bR=bins.r,bG=bins.g,bB=bins.b,bW=bins.white;
      const {lookup,edge,word,resolve,exact}=createDiBinLookup(encodedMax,maxLinear,last);
      const countF32=(idx,binArr,chKey)=>{
        const prefix=bits[idx]>>>13;
        if(prefix<262144){
          const slot=lookup[prefix]||(lookup[prefix]=resolve(prefix));
          if(slot!==exact){binArr[slot-1]++;return;}
        }
        const x=encode(d[idx])/encodedMax;
        if(!Number.isFinite(x))return;
        if(x<0)below[chKey]++;else if(x>1)above[chKey]++;else binArr[Math.round(x*last)]++;
      };
      const countY=(yVal)=>{
        if(!Number.isFinite(yVal))return;
        edge[0]=yVal;
        const w=word[0],prefix=w>>>13;
        if(prefix<262144&&((w+1)&8191)>1){
          const slot=lookup[prefix]||(lookup[prefix]=resolve(prefix));
          if(slot!==exact){bW[slot-1]++;return;}
        }
        const x=encode(yVal)/encodedMax;
        if(!Number.isFinite(x))return;
        if(x<0)below.white++;else if(x>1)above.white++;else bW[Math.round(x*last)]++;
      };
      if(rgbWhiteOnly){
        for(let y=0;y<frame.height;y+=rows){
          const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
          for(let i=start;i<end;i+=4){
            const alpha=d[i+3];
            if(!(Number.isFinite(alpha)&&alpha>0))continue;
            outside.samples++;
            countF32(i,bR,'r');countF32(i+1,bG,'g');countF32(i+2,bB,'b');
            countY(m0*d[i]+m1*d[i+1]+m2*d[i+2]);
          }
          yield;
        }
      }else if(useLut){
        const {sl,tie}=lut,bH=bins.h,bS=bins.s,bL=bins.l;
        for(let y=0;y<frame.height;y+=rows){
          const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
          for(let i=start;i<end;i+=4){
            const alpha=d[i+3];
            if(!Number.isFinite(alpha))continue;
            // Encoded-sRGB SDR reference HSL includes finite transparent (alpha <= 0) samples; nonfinite alpha is excluded.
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
            if(alpha<=0)continue;
            outside.samples++;
            countF32(i,bR,'r');countF32(i+1,bG,'g');countF32(i+2,bB,'b');
            countY(m0*d[i]+m1*d[i+1]+m2*d[i+2]);
          }
          yield;
        }
      }else{
        const hsl=new Float64Array(3),bH=bins.h,bS=bins.s,bL=bins.l;
        for(let y=0;y<frame.height;y+=rows){
          const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
          for(let i=start;i<end;i+=4){
            const alpha=d[i+3];
            if(!Number.isFinite(alpha))continue;
            // Encoded-sRGB SDR reference HSL includes finite transparent (alpha <= 0) samples; nonfinite alpha is excluded.
            rgbToHsl(bytes[i]/255,bytes[i+1]/255,bytes[i+2]/255,hsl);
            bH[Math.round(hsl[0]*last)]++;bS[Math.round(hsl[1]*last)]++;bL[Math.round(hsl[2]*last)]++;
            if(alpha<=0)continue;
            outside.samples++;
            countF32(i,bR,'r');countF32(i+1,bG,'g');countF32(i+2,bB,'b');
            countY(m0*d[i]+m1*d[i+1]+m2*d[i+2]);
          }
          yield;
        }
      }
    }else{
      const hsl=new Float64Array(3);
      function add(k,value){
        if(!Number.isFinite(value))return;
        const x=encode(value)/encodedMax;
        if(!Number.isFinite(x))return;
        if(x<0){below[k]++;return;}
        if(x>1){above[k]++;return;}
        for(let j=0;j<sets.length;j++)sets[j].bins[k][Math.round(x*sets[j].last)]++;
      }
      for(let y=0;y<frame.height;y+=rows){
        const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
        for(let i=start;i<end;i+=4){
          const alpha=d[i+3];
          if(!Number.isFinite(alpha))continue;
          if(!rgbWhiteOnly){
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
          }
          if(alpha<=0)continue;
          outside.samples++;
          const r=d[i],g=d[i+1],b=d[i+2];
          add('r',r);add('g',g);add('b',b);add('white',m0*r+m1*g+m2*b);
        }
        yield;
      }
    }
    for(const set of sets){set.bins.analysisAxis={...a,channels:['r','g','b','white'],otherChannels:rgbWhiteOnly?'omitted-rgb-white':'encoded-sRGB SDR reference'};set.bins.outside=outside;}
    return sets.map(s=>s.bins);
  }

  function* waveform(frame,width,height,scale,rows,options=null){
    if(rows&&typeof rows==='object'){const opts=rows;rows=typeof options==='number'?options:frame.height;options=opts;}
    else if(rows==null){if(typeof options==='number'){rows=options;options=null;}else rows=frame.height;}
    rows=Number.isFinite(rows)&&rows>=1?Math.floor(rows):Math.max(1,frame.height);
    const E=root.AdvancedColorEngine,a=axis(frame),encodedMax=a.encodedMax,maxLinear=a.max,encode=Q.encode,scopeScale=E.scopeScale;
    const reqCh=Array.isArray(options?.channels)&&options.channels.length?options.channels:['white','r','g','b'];
    const doW=reqCh.includes('white'),doR=reqCh.includes('r'),doG=reqCh.includes('g'),doB=reqCh.includes('b');
    const channels=Object.fromEntries(['white','r','g','b'].map(k=>[k,new Uint32Array(width*height)])),outside={below:0,above:0,samples:0};
    const d=frame.sceneAnalysis.data,m=S.xyz.dwg[1],m0=m[0],m1=m[1],m2=m[2];
    const bits=new Uint32Array(d.buffer,d.byteOffset,d.length);
    const cW=channels.white,cR=channels.r,cG=channels.g,cB=channels.b,hLast=height-1,fw=frame.width;
    const xOffsets=Uint32Array.from({length:fw},(_,x)=>Math.floor(x*width/fw)*height);
    const {lookup,edge,word,resolve,exact}=createDiBinLookup(encodedMax,maxLinear,hLast,q=>scopeScale(q,scale));
    const activeCount=(doW?1:0)+(doR?1:0)+(doG?1:0)+(doB?1:0);
    const addF32=(idx,off,arr)=>{
      const prefix=bits[idx]>>>13;
      if(prefix<262144){
        const slot=lookup[prefix]||(lookup[prefix]=resolve(prefix));
        if(slot!==exact){arr[off+slot-1]++;return;}
      }
      const q=encode(d[idx])/encodedMax;
      if(!Number.isFinite(q))return;
      if(q<0)outside.below++;else if(q>1)outside.above++;else arr[off+Math.round(scopeScale(q,scale)*hLast)]++;
    };
    const addY=(yVal,off)=>{
      if(!Number.isFinite(yVal))return;
      edge[0]=yVal;
      const w=word[0],prefix=w>>>13;
      if(prefix<262144&&((w+1)&8191)>1){
        const slot=lookup[prefix]||(lookup[prefix]=resolve(prefix));
        if(slot!==exact){cW[off+slot-1]++;return;}
      }
      const q=encode(yVal)/encodedMax;
      if(!Number.isFinite(q))return;
      if(q<0)outside.below++;else if(q>1)outside.above++;else cW[off+Math.round(scopeScale(q,scale)*hLast)]++;
    };
    for(let y=0;y<frame.height;y+=rows){
      const yEnd=Math.min(y+rows,frame.height);
      for(let yy=y;yy<yEnd;yy++){
        const rowOff=yy*fw*4;
        for(let px=0,i=rowOff;px<fw;px++,i+=4){
          const alpha=d[i+3];
          if(!(Number.isFinite(alpha)&&alpha>0))continue;
          const off=xOffsets[px];
          outside.samples+=activeCount;
          if(doW)addY(m0*d[i]+m1*d[i+1]+m2*d[i+2],off);
          if(doR)addF32(i,off,cR);
          if(doG)addF32(i+1,off,cG);
          if(doB)addF32(i+2,off,cB);
        }
      }
      yield;
    }
    return {width,height,scale,channels,analysisAxis:a,outside,bitDepth:32,sourceMaximum:a.max};
  }

  // Single-pass combined HDR histogram (r,g,b,white) + selective-channel HDR waveform using Bit-LUTs.
  function* hdrHistWave(frame,resolution,{columns,levels,scale,channels:waveChannels},rows=frame.height){
    rows=Number.isFinite(rows)&&rows>=1?Math.floor(rows):Math.max(1,frame.height);
    const E=root.AdvancedColorEngine,a=axis(frame),encodedMax=a.encodedMax,maxLinear=a.max,encode=Q.encode,scopeScale=E.scopeScale;
    const hLast=resolution-1,wLast=levels-1,fw=frame.width;
    const hist={r:new Uint32Array(resolution),g:new Uint32Array(resolution),b:new Uint32Array(resolution),white:new Uint32Array(resolution)};
    const histOutside={below:{r:0,g:0,b:0,white:0},above:{r:0,g:0,b:0,white:0},samples:0};
    const reqCh=Array.isArray(waveChannels)&&waveChannels.length?waveChannels:['white','r','g','b'];
    const doW=reqCh.includes('white'),doR=reqCh.includes('r'),doG=reqCh.includes('g'),doB=reqCh.includes('b');
    const activeCount=(doW?1:0)+(doR?1:0)+(doG?1:0)+(doB?1:0);
    const waveCh=Object.fromEntries(['white','r','g','b'].map(k=>[k,new Uint32Array(columns*levels)]));
    const waveOutside={below:0,above:0,samples:0};
    const d=frame.sceneAnalysis.data,m=S.xyz.dwg[1],m0=m[0],m1=m[1],m2=m[2];
    const bits=new Uint32Array(d.buffer,d.byteOffset,d.length);
    const xOffsets=Uint32Array.from({length:fw},(_,x)=>Math.floor(x*columns/fw)*levels);
    const hLut=createDiBinLookup(encodedMax,maxLinear,hLast);
    const wLut=createDiBinLookup(encodedMax,maxLinear,wLast,q=>scopeScale(q,scale));
    const hLookup=hLut.lookup,wLookup=wLut.lookup,hExact=hLut.exact,wExact=wLut.exact;
    const edge=hLut.edge,word=hLut.word;
    const bR=hist.r,bG=hist.g,bB=hist.b,bW=hist.white,below=histOutside.below,above=histOutside.above;
    const cR=waveCh.r,cG=waveCh.g,cB=waveCh.b,cW=waveCh.white;

    const procChannel=(idx,off,hArr,wArr,chKey,doWave)=>{
      const prefix=bits[idx]>>>13;
      if(prefix<262144){
        const hs=hLookup[prefix]||(hLookup[prefix]=hLut.resolve(prefix));
        const ws=doWave?(wLookup[prefix]||(wLookup[prefix]=wLut.resolve(prefix))):0;
        if(hs!==hExact&&(!doWave||ws!==wExact)){
          hArr[hs-1]++;
          if(doWave)wArr[off+ws-1]++;
          return;
        }
      }
      const q=encode(d[idx])/encodedMax;
      if(!Number.isFinite(q))return;
      if(q<0){below[chKey]++;if(doWave)waveOutside.below++;}
      else if(q>1){above[chKey]++;if(doWave)waveOutside.above++;}
      else{
        hArr[Math.round(q*hLast)]++;
        if(doWave)wArr[off+Math.round(scopeScale(q,scale)*wLast)]++;
      }
    };
    const procY=(yVal,off)=>{
      if(!Number.isFinite(yVal))return;
      edge[0]=yVal;
      const w=word[0],prefix=w>>>13;
      if(prefix<262144&&((w+1)&8191)>1){
        const hs=hLookup[prefix]||(hLookup[prefix]=hLut.resolve(prefix));
        const ws=doW?(wLookup[prefix]||(wLookup[prefix]=wLut.resolve(prefix))):0;
        if(hs!==hExact&&(!doW||ws!==wExact)){
          bW[hs-1]++;
          if(doW)cW[off+ws-1]++;
          return;
        }
      }
      const q=encode(yVal)/encodedMax;
      if(!Number.isFinite(q))return;
      if(q<0){below.white++;if(doW)waveOutside.below++;}
      else if(q>1){above.white++;if(doW)waveOutside.above++;}
      else{
        bW[Math.round(q*hLast)]++;
        if(doW)cW[off+Math.round(scopeScale(q,scale)*wLast)]++;
      }
    };

    for(let y=0;y<frame.height;y+=rows){
      const yEnd=Math.min(y+rows,frame.height);
      for(let yy=y;yy<yEnd;yy++){
        const rowOff=yy*fw*4;
        for(let px=0,i=rowOff;px<fw;px++,i+=4){
          const alpha=d[i+3];
          if(!(Number.isFinite(alpha)&&alpha>0))continue;
          const off=xOffsets[px];
          histOutside.samples++;
          waveOutside.samples+=activeCount;
          procChannel(i,off,bR,cR,'r',doR);
          procChannel(i+1,off,bG,cG,'g',doG);
          procChannel(i+2,off,bB,cB,'b',doB);
          procY(m0*d[i]+m1*d[i+1]+m2*d[i+2],off);
        }
      }
      yield;
    }
    hist.analysisAxis={...a,channels:['r','g','b','white'],otherChannels:'omitted-rgb-white'};
    hist.outside=histOutside;
    const wave={width:columns,height:levels,scale,channels:waveCh,analysisAxis:a,outside:waveOutside,bitDepth:32,sourceMaximum:a.max};
    return {hist,wave};
  }

  // Forward half of scene-oklab.js createTransform. Both axes need the
  // same compensated result, so compute it once with scan-local scratch.
  function createLab(){
    const {forward:first,lab:last}=S.oklab.matrices,lab=new Float32Array(3);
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
  function hypot(a,b){const scale=Math.max(Math.abs(a),Math.abs(b));if(!scale)return 0;const x=f(a/scale),y=f(b/scale);return f(scale*f(Math.sqrt(f(f(x*x)+f(y*y)))));}
  function fraction(a,b){if(!a)return 0;return a>=b?f(1/f(1+f(b/a))):f(f(a/b)/f(1+f(a/b)));}

  // Unified Oklab (H, xS) Vectorscope for BOTH Scene HDR (f32 DWG) and Scene SDR (sRGB bytes).
  function* vectorscope(frame,size,scale,rows=frame.height){
    rows=Number.isFinite(rows)&&rows>=1?Math.floor(rows):Math.max(1,frame.height);
    const E=root.AdvancedColorEngine,bins=new Uint32Array(size*size),colorSums=Object.fromEntries(['r','g','b'].map(k=>[k,new Float64Array(size*size)]));let count=0,sumX=0,sumY=0,weightedX=0,weightedY=0,totalWeight=0;
    const bytes=frame.data,center=(size-1)/2,cR=colorSums.r,cG=colorSums.g,cB=colorSums.b,scopeScale=E.scopeScale,minL=f(.02);
    if(frame.sceneAnalysis){
      const toLab=createLab(),d=frame.sceneAnalysis.data,m=S.xyz.dwg[1],m0=m[0],m1=m[1],m2=m[2];
      for(let y=0;y<frame.height;y+=rows){
        const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
        for(let i=start;i<end;i+=4){
          const alpha=d[i+3];
          if(!(Number.isFinite(alpha)&&alpha>0))continue;
          const r=d[i],g=d[i+1],b=d[i+2];
          if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b))continue;
          const lab=toLab(r,g,b),C=hypot(lab[1],lab[2]);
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
      return {size,scale,bins,colorSums,contours:E.scopeContours(bins,size),centroids:{mean:count?{x:sumX/count,y:sumY/count}:null,weighted:totalWeight?{x:weightedX/totalWeight,y:weightedY/totalWeight}:null,count,weight:totalWeight,weighting:'linear-DWG-Y'},analysisAxis:{space:'oklab',label:'HDR · Oklab H / xS',chroma:'C/(C+0.25L)',hdr:true}};
    }
    // Scene-mode SDR Vectorscope: exact linear sRGB -> Oklab (H, xS), matching HDR & vectorNodes 1:1.
    const a00=okA[0][0],a01=okA[0][1],a02=okA[0][2],a10=okA[1][0],a11=okA[1][1],a12=okA[1][2],a20=okA[2][0],a21=okA[2][1],a22=okA[2][2];
    const b00=okB[0][0],b01=okB[0][1],b02=okB[0][2],b10=okB[1][0],b11=okB[1][1],b12=okB[1][2],b20=okB[2][0],b21=okB[2][1],b22=okB[2][2];
    for(let y=0;y<frame.height;y+=rows){
      const start=y*frame.width*4,end=Math.min(y+rows,frame.height)*frame.width*4;
      for(let i=start;i<end;i+=4){
        if(!(bytes[i+3]>0))continue;
        const R=bytes[i],G=bytes[i+1],B=bytes[i+2];
        const rl=srgbToLinear[R],gl=srgbToLinear[G],bl=srgbToLinear[B];
        const l_=Math.cbrt(a00*rl+a01*gl+a02*bl);
        const m_=Math.cbrt(a10*rl+a11*gl+a12*bl);
        const s_=Math.cbrt(a20*rl+a21*gl+a22*bl);
        const L=b00*l_+b01*m_+b02*s_;
        let aVal=0,bVal=0;
        if(!(R===G&&G===B)){
          aVal=b10*l_+b11*m_+b12*s_;
          bVal=b20*l_+b21*m_+b22*s_;
        }
        const C=Math.hypot(aVal,bVal);
        const h=C?((Math.atan2(bVal,aVal)/(2*Math.PI))%1+1)%1:0;
        const angle=h*2*Math.PI;
        const dx=-Math.cos(angle),dy=-Math.sin(angle);
        const denom=0.25*Math.max(Math.abs(L),0.02);
        const chroma=C>0?clamp(C/(C+denom)):0;
        const radius=scopeScale(chroma,scale)*center;
        const index=Math.round(center+dy*radius)*size+Math.round(center+dx*radius);
        const weight=0.2126*rl+0.7152*gl+0.0722*bl;
        count++;bins[index]++;
        cR[index]+=R;cG[index]+=G;cB[index]+=B;
        sumX+=dx*chroma;sumY+=dy*chroma;weightedX+=dx*chroma*weight;weightedY+=dy*chroma*weight;totalWeight+=weight;
      }
      yield;
    }
    return {size,scale,bins,colorSums,contours:E.scopeContours(bins,size),centroids:{mean:count?{x:sumX/count,y:sumY/count}:null,weighted:totalWeight?{x:weightedX/totalWeight,y:weightedY/totalWeight}:null,count,weight:totalWeight,weighting:'linear-srgb-luminance'},analysisAxis:{space:'oklab',label:'SDR · Oklab H / xS',chroma:'C/(C+0.25L)',hdr:false}};
  }
  // One accumulator per scan preserves the exact order of floating-point sums.
  const scans={histograms,waveform,hdrHistWave,vectorscope};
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
  root.SceneAnalysis={axis,scan,histograms:sync(histograms),waveform:sync(waveform),hdrHistWave:sync(hdrHistWave),vectorscope:sync(vectorscope)};
})(globalThis);
