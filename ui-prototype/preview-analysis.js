(function(root) {
  // The persistent SDR histogram displays RGB and luma only. Share its
  // full-resolution scan with the waveform, retaining the engine's bin rounding.
  function rgbWave(engine, frame, resolution, {columns, levels, scale}) {
    const bins = size => ({r:new Uint32Array(size),g:new Uint32Array(size),b:new Uint32Array(size),white:new Uint32Array(size)});
    const hist = bins(resolution), channels = bins(columns * levels);
    const rgb = Uint32Array.from({length:256}, (_,v) => Math.round(v / 255 * (resolution - 1)));
    const level = v => Math.round(engine.scopeScale(v / 255, scale) * (levels - 1));
    const wave = Uint32Array.from({length:256}, (_,v) => level(v));
    // The level function is monotone. Reuse the value only where both
    // ends round to the same bin, evaluating boundary pixels exactly.
    const lookup = Uint16Array.from({length:255*32+2}, (_,i) => level(i/32));
    const histLast = resolution - 1;
    const histLookup = Uint16Array.from({length:255*32+2}, (_,i) => Math.round((i / 32) / 255 * histLast));
    const {width,height,data} = frame;
    const offsets = Uint32Array.from({length:width}, (_,x) => Math.floor(x * columns / width) * levels);
    const hR = hist.r, hG = hist.g, hB = hist.b, hW = hist.white;
    const cR = channels.r, cG = channels.g, cB = channels.b, cW = channels.white;
    for (let y=0, i=0; y<height; y++) for (let x=0; x<width; x++, i+=4) {
      const r=data[i], g=data[i+1], b=data[i+2], white=.2126*r+.7152*g+.0722*b, offset=offsets[x];
      const at = Math.floor(white * 32);
      hR[rgb[r]]++; hG[rgb[g]]++; hB[rgb[b]]++;
      hW[histLookup[at] === histLookup[at+1] ? histLookup[at] : Math.round(white / 255 * histLast)]++;
      cR[offset+wave[r]]++; cG[offset+wave[g]]++; cB[offset+wave[b]]++;
      cW[offset + (lookup[at] === lookup[at+1] ? lookup[at] : level(white))]++;
    }
    frame.prepared.hist[resolution] = hist;
    return {width:columns,height:levels,scale,channels,bitDepth:8,sourceMaximum:255};
  }
  async function prepare(engine, frame, requests, cancelled = () => false, checkpoint) {
    if(cancelled())return null;
    let last=performance.now();
    checkpoint ||= async()=>{
      if(performance.now()-last<6)return;
      await new Promise(resolve=>setTimeout(resolve,0));
      last=performance.now();
    };
    const analysisData = (frame.owned === true && frame.data instanceof Uint8ClampedArray) ? frame.data : new Uint8ClampedArray(frame.data);
    const analysis = {width:frame.width, height:frame.height, data:analysisData, prepared:{hist:{},scopes:{}},...(frame.sceneAnalysis?{sceneAnalysis:frame.sceneAnalysis}:{}),analysisOf:frame.analysisOf};
    const scan=(kind,...args)=>root.SceneAnalysis.scan(kind,analysis,args,cancelled,checkpoint);
    const resolutions = [...new Set(requests.filter(r=>r.kind==='hist').map(r=>r.resolution))];
    let remainingBytes = 64 * 1024 * 1024;
    const preparedKinds=new Set();
    const waveRequest = requests.find(r=>r.kind!=='hist');
    const combine = !frame.sceneAnalysis && resolutions.length===1 && requests.every(r=>r.kind!=='hist'||r.channels==='rgb-white')
      && waveRequest?.kind==='wave' && waveRequest.columns*waveRequest.levels*80 <= remainingBytes;
    const combinedWave = combine && rgbWave(engine, analysis, resolutions[0], waveRequest);
    if(resolutions.length && !combinedWave) {
      const bins=frame.sceneAnalysis?await scan('histograms',resolutions):engine.histograms(analysis,resolutions);
      if(!bins||cancelled())return null;
      resolutions.forEach((r,i)=>{analysis.prepared.hist[r]=bins[i];});
    }
    for(const request of requests) {
      if(cancelled())return null;
      const cells = request.kind==='wave' ? request.columns*request.levels : request.kind==='vector' ? request.resolution**2 : 0;
      // Bound precomputation; an uncached large/new chart keeps its exact UI fallback.
      if(!cells||cells*80>remainingBytes||preparedKinds.has(request.kind))continue;
      preparedKinds.add(request.kind);
      remainingBytes -= cells*80;
      if(request.kind==='wave') {
        const {columns,levels,scale,mode,gain=1}=request, wave=(request===waveRequest && combinedWave) || (frame.sceneAnalysis?await scan('waveform',columns,levels,scale):engine.waveform(analysis,columns,levels,scale));
        if(!wave||cancelled())return null;
        wave.density=Object.fromEntries(Object.entries(wave.channels).map(([key,values])=>[key,engine.scopeDensity(values,columns,levels,Math.min(frame.width,512),256,true)]));
        const colors={white:[221,221,221],r:[215,102,102],g:[112,181,138],b:[113,155,210]};
        const pixels=new Uint8ClampedArray(columns*levels*4);
        const edgeThreshold=Math.max(1,levels/256)/2;
        if(mode==='parade'){
          const sep=columns>=12?2:0,avail=columns-2*sep;
          const w0=Math.floor(avail/3),gStart=w0+sep,w1=Math.floor((avail-w0)/2),bStart=gStart+w1+sep,w2=columns-bStart;
          const panes=[
            {key:'r',start:0,width:w0,color:colors.r},
            {key:'g',start:gStart,width:w1,color:colors.g},
            {key:'b',start:bStart,width:w2,color:colors.b},
          ];
          for(let y=0;y<levels;y++){
            if(frame.sceneAnalysis&&y%16===0){await checkpoint();if(cancelled())return null;}
            const rowOff=(levels-1-y)*columns,isEdge=Math.min(y,levels-1-y)<=edgeThreshold;
            for(let p=0;p<3;p++){
              const {key,start,width,color}=panes[p],dens=wave.density[key];
              for(let lx=0;lx<width;lx++){
                const x=start+lx,at=(y*columns+x)*4;
                const lo=Math.floor(lx*columns/width),hi=Math.max(lo+1,Math.min(columns,Math.floor((lx+1)*columns/width)));
                let sum=0;for(let sx=lo;sx<hi;sx++)sum+=dens[rowOff+sx];
                const d=sum/(hi-lo);
                let r=0,g=0,b=0;
                if(d>0){
                  if(isEdge){
                    const mass=d*gain*.006;
                    r=color[0]*mass;g=color[1]*mass;b=color[2]*mass;
                    const shoulder=1+Math.max(r,g,b)/230;
                    r/=shoulder;g/=shoulder;b/=shoulder;
                  }else{
                    const intensity=engine.waveformOpacity(d*gain);
                    r=color[0]*intensity;g=color[1]*intensity;b=color[2]*intensity;
                  }
                }
                pixels[at]=r;pixels[at+1]=g;pixels[at+2]=b;pixels[at+3]=255;
              }
            }
            if(sep){
              for(let s=0;s<sep;s++){
                for(const sx of [w0+s,gStart+w1+s]){
                  const at=(y*columns+sx)*4;
                  pixels[at]=44;pixels[at+1]=44;pixels[at+2]=44;pixels[at+3]=255;
                }
              }
            }
          }
          wave.rasterPixels=pixels;wave.rasterMode='parade';analysis.prepared.scopes[request.key]=wave;
        }else{
          const channels=mode==='luma'?['white']:mode==='rgb'?['r','g','b']:['r','g','b','white'];
          for(let y=0;y<levels;y++){
            if(frame.sceneAnalysis&&y%16===0){await checkpoint();if(cancelled())return null;}
            for(let x=0;x<columns;x++) {
              const at=(y*columns+x)*4,source=(levels-1-y)*columns+x;let r=0,g=0,b=0;
              for(const key of channels){const density=wave.density[key][source];if(!density)continue;const intensity=engine.waveformOpacity(density*gain),color=colors[key];r+=color[0]*intensity;g+=color[1]*intensity;b+=color[2]*intensity;}
              if(Math.min(y,levels-1-y)<=edgeThreshold)[r,g,b]=engine.waveformEndpointColor(wave.density,source,channels,gain);
              pixels[at]=r;pixels[at+1]=g;pixels[at+2]=b;pixels[at+3]=255;
            }
          }
          wave.rasterPixels=pixels;wave.rasterMode=channels.join(',');analysis.prepared.scopes[request.key]=wave;
        }
      } else if(request.kind==='vector') {
        const {resolution,scale}=request,vector=frame.sceneAnalysis?await scan('vectorscope',resolution,scale):engine.vectorscope(analysis,resolution,scale);
        if(!vector||cancelled())return null;
        const density=Object.fromEntries(['r','g','b'].map(key=>[key,engine.scopeDensity(vector.colorSums[key],resolution,resolution,256,256)]));
        const pixels=new Uint8ClampedArray(resolution*resolution*4);
        for(let i=0;i<resolution*resolution;i++){pixels[i*4]=density.r[i]*.08;pixels[i*4+1]=density.g[i]*.08;pixels[i*4+2]=density.b[i]*.08;pixels[i*4+3]=255;}
        vector.rasterPixels=pixels;analysis.prepared.scopes[request.key]=vector;
      }
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    return cancelled()?null:analysis;
  }
  function transfers(value, buffers=new Set()) {
    if(ArrayBuffer.isView(value))buffers.add(value.buffer);
    else if(value && typeof value==='object')for(const child of Object.values(value))transfers(child,buffers);
    return [...buffers];
  }
  root.PreviewAnalysis={prepare,transfers};
  if(typeof module==='object'&&module.exports)module.exports=root.PreviewAnalysis;
})(typeof globalThis==='object'?globalThis:this);
