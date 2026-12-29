// WebGPU compute shared-memory atomicAdd analysis shaders & runner:
//   1. Curve Input Histograms (master, r, g, b, luma in DI + Oklab h, xL, xS)
//   2. Persistent Histogram (r, g, b, white in 1 compute pass, SDR & HDR)
//   3. Waveform & RGB Parade (channel-masked, SDR & HDR)
//   4. Unified Oklab Vectorscope (Scene SDR & HDR)
//
// Obeys WebGPU TDR guardrails: <= 8 dispatches/submit, workgroup storage <= 16 KiB,
// explicit buffer lifecycle & budget accounting, seamless CPU fallback.
(function(root){
  'use strict';

  const declRead = (storage, binding, name) =>
    `@group(0) @binding(${binding}) var<storage,read> ${name}:array<${storage === 'f16' ? 'vec2u' : 'vec4f'}>;`;
  const readPx = (storage, name, idx) =>
    storage === 'f16'
      ? `vec4f(unpack2x16float(${name}[${idx}].x),unpack2x16float(${name}[${idx}].y))`
      : `${name}[${idx}]`;

  const cvEncodeWgsl = () => {
    const c = root.SceneCurves.constants;
    return `
      const CV_A:f32=${Math.fround(c.A)};
      const CV_B:f32=${Math.fround(c.B)};
      const CV_C:f32=${Math.fround(c.C)};
      const CV_M:f32=${Math.fround(c.M)};
      const CV_LC:f32=${Math.fround(c.Lc)};
      const CV_DELTA:f32=${Math.fround(c.delta)};
      fn cvEncode(x:f32)->f32{
        if(x<=CV_LC){return CV_M*x;}
        return CV_C*(cvLog2(x+CV_A)+CV_B)+CV_DELTA;
      }
      fn isNonFinite(v:f32)->bool{return (bitcast<u32>(v)&0x7f800000u)==0x7f800000u;}
      fn isValidAlpha(a:f32)->bool{return !isNonFinite(a)&&a>0.0&&a==a&&abs(a)<=3.4028234e38;}
    `;
  };

  const sdrWhiteWgsl = `
    fn sdrWhiteHalfNum(rgb8:vec3f)->u32{
      let r=u32(clamp(rgb8.r,0.0,255.0));
      let g=u32(clamp(rgb8.g,0.0,255.0));
      let b=u32(clamp(rgb8.b,0.0,255.0));
      return 1063u*r+3576u*g+361u*b;
    }
    fn sdrWhiteBin(rgb8:vec3f,last:u32)->u32{
      let num=sdrWhiteHalfNum(rgb8);
      return min(last,(num*last+637500u)/1275000u);
    }
  `;

  const scopeScaleWgsl = `
    fn scopeScale(value:f32,mode:u32)->f32{
      let v=clamp(value,0.0,1.0);
      if(mode==0u){return v;}
      let lg=log(1.0+9.0*v)*0.4342944819032518;
      if(mode==1u){return lg;}
      return 0.5*(v+lg);
    }
  `;

  const displayColorWgsl = () => `
    ${root.DisplayMapping.wgsl}
    ${root.DisplayMapping.transfer}
    fn display_row(r:vec3f,v:vec3f)->f32{
      if(v.r==v.g&&v.g==v.b){return v.g;}
      let p=r*v;return fma(1.0,fma(1.0,p.r,p.g),p.b);
    }
    fn toSrgbBytes(rgb:vec3f,rRow:vec3f,gRow:vec3f,bRow:vec3f,mapA:vec4f,mapB:vec4f)->vec3f{
      var linear=vec3f(display_row(rRow,rgb),display_row(gRow,rgb),display_row(bRow,rgb));
      linear=clamp(map_display(linear,mapA,mapB),vec3f(0.0),vec3f(1.0));
      let enc=vec3f(encode(linear.r),encode(linear.g),encode(linear.b));
      return floor(clamp(enc,vec3f(0.0),vec3f(1.0))*255.0+0.5);
    }
    fn srgbByteToLinear(c:f32)->f32{
      let s=c*(1.0/255.0);
      if(s<=0.04045){return s*(1.0/12.92);}
      return pow((s+0.055)*(1.0/1.055),2.4);
    }
  `;

  // -------------------------------------------------------------------------
  // 1A. Tone/DI Curve Input Histogram (master, r, g, b, luma)
  // -------------------------------------------------------------------------
  function curveToneShader(storage) {
    return `
      ${root.SceneCurveMath}
      ${cvEncodeWgsl()}
      ${declRead(storage, 0, 'source')}
      @group(0) @binding(1) var<storage,read_write> outBins:array<atomic<u32>>;
      struct U{width:u32,height:u32,resolution:u32,mode:u32,domainMin:f32,domainMax:f32,pad0:u32,pad1:u32};
      @group(0) @binding(2) var<uniform> u:U;
      var<workgroup> localBins:array<atomic<u32>,2048>;
      var<workgroup> localMeta:array<atomic<u32>,4>;
      fn addVal(val:f32,res:u32,dMin:f32,dMax:f32,invSpan:f32,lastF:f32){
        if(isNonFinite(val)){atomicAdd(&localMeta[3u],1u);return;}
        if(val<dMin){atomicAdd(&localMeta[1u],1u);return;}
        if(val>dMax){atomicAdd(&localMeta[2u],1u);return;}
        let bin=min(res-1u,u32(floor(((val-dMin)*invSpan)*lastF+0.5)));
        atomicAdd(&localBins[bin],1u);
      }
      fn addCh(raw:f32,res:u32,dMin:f32,dMax:f32,invSpan:f32,lastF:f32){
        if(isNonFinite(raw)){atomicAdd(&localMeta[3u],1u);return;}
        addVal(cvEncode(raw),res,dMin,dMax,invSpan,lastF);
      }
      @compute @workgroup_size(16,16)
      fn main(@builtin(global_invocation_id) gid:vec3u,@builtin(local_invocation_id) lid:vec3u){
        let tid=lid.y*16u+lid.x;
        let res=u.resolution;
        for(var b=tid;b<res;b+=256u){atomicStore(&localBins[b],0u);}
        if(tid<4u){atomicStore(&localMeta[tid],0u);}
        workgroupBarrier();
        if(gid.x<u.width&&gid.y<u.height){
          let v=${readPx(storage, 'source', 'gid.y*u.width+gid.x')};
          if(isValidAlpha(v.a)){
            atomicAdd(&localMeta[0u],1u);
            let dMin=u.domainMin;let dMax=u.domainMax;
            let invSpan=1.0/(dMax-dMin);let lastF=f32(res-1u);
            if(u.mode==0u){
              addCh(v.r,res,dMin,dMax,invSpan,lastF);
              addCh(v.g,res,dMin,dMax,invSpan,lastF);
              addCh(v.b,res,dMin,dMax,invSpan,lastF);
            }else if(u.mode==1u){
              addCh(v.r,res,dMin,dMax,invSpan,lastF);
            }else if(u.mode==2u){
              addCh(v.g,res,dMin,dMax,invSpan,lastF);
            }else if(u.mode==3u){
              addCh(v.b,res,dMin,dMax,invSpan,lastF);
            }else{
              if(isNonFinite(v.r)||isNonFinite(v.g)||isNonFinite(v.b)){
                atomicAdd(&localMeta[3u],1u);
              }else{
                let y=(f32(0.27411851)*v.r+f32(0.87363190)*v.g)+f32(-0.14775041)*v.b;
                addCh(y,res,dMin,dMax,invSpan,lastF);
              }
            }
          }
        }
        workgroupBarrier();
        for(var b=tid;b<res;b+=256u){
          let c=atomicLoad(&localBins[b]);
          if(c!=0u){atomicAdd(&outBins[b],c);}
        }
        if(tid<4u){
          let m=atomicLoad(&localMeta[tid]);
          if(m!=0u){atomicAdd(&outBins[res+tid],m);}
        }
      }
    `;
  }

  // -------------------------------------------------------------------------
  // 1B. Oklab Curve Input Histogram (mode: 5=h, 6=xL, 7=xS)
  // -------------------------------------------------------------------------
  function curveOklabShader(storage) {
    return `
      ${root.SceneOklabShaders}
      fn isNonFinite(v:f32)->bool{return (bitcast<u32>(v)&0x7f800000u)==0x7f800000u;}
      fn isValidAlpha(a:f32)->bool{return !isNonFinite(a)&&a>0.0&&a==a&&abs(a)<=3.4028234e38;}
      ${declRead(storage, 0, 'source')}
      @group(0) @binding(1) var<storage,read_write> outBins:array<atomic<u32>>;
      struct U{width:u32,height:u32,resolution:u32,mode:u32,domainMin:f32,domainMax:f32,pad0:u32,pad1:u32};
      @group(0) @binding(2) var<uniform> u:U;
      var<workgroup> localBins:array<atomic<u32>,2048>;
      var<workgroup> localMeta:array<atomic<u32>,4>;
      @compute @workgroup_size(16,16)
      fn main(@builtin(global_invocation_id) gid:vec3u,@builtin(local_invocation_id) lid:vec3u){
        let tid=lid.y*16u+lid.x;
        let res=u.resolution;
        for(var b=tid;b<res;b+=256u){atomicStore(&localBins[b],0u);}
        if(tid<4u){atomicStore(&localMeta[tid],0u);}
        workgroupBarrier();
        if(gid.x<u.width&&gid.y<u.height){
          let v=${readPx(storage, 'source', 'gid.y*u.width+gid.x')};
          if(isValidAlpha(v.a)){
            atomicAdd(&localMeta[0u],1u);
            if(isNonFinite(v.r)||isNonFinite(v.g)||isNonFinite(v.b)){
              atomicAdd(&localMeta[3u],1u);
            }else{
              let lab=okToLab(v.rgb);
              var val:f32=0.0;
              if(u.mode==6u){
                val=okFraction(abs(lab.x),0.5646216173286172);
              }else{
                let C=okHypot(lab.y,lab.z);
                if(u.mode==7u){val=okFraction(C,0.25*max(abs(lab.x),0.02));}
                else{val=select(0.0,okHue(lab.z,lab.y),C!=0.0);}
              }
              if(isNonFinite(val)){
                atomicAdd(&localMeta[3u],1u);
              }else{
                if(val<u.domainMin){atomicAdd(&localMeta[1u],1u);}
                else if(val>u.domainMax){atomicAdd(&localMeta[2u],1u);}
                let view=clamp((val-u.domainMin)/(u.domainMax-u.domainMin),0.0,1.0);
                let bin=min(res-1u,u32(floor(view*f32(res-1u)+0.5)));
                atomicAdd(&localBins[bin],1u);
              }
            }
          }
        }
        workgroupBarrier();
        for(var b=tid;b<res;b+=256u){
          let c=atomicLoad(&localBins[b]);
          if(c!=0u){atomicAdd(&outBins[b],c);}
        }
        if(tid<4u){
          let m=atomicLoad(&localMeta[tid]);
          if(m!=0u){atomicAdd(&outBins[res+tid],m);}
        }
      }
    `;
  }

  // -------------------------------------------------------------------------
  // 2. Persistent Histogram (r, g, b, white in 1 compute pass — SDR & HDR)
  // -------------------------------------------------------------------------
  function persistentHistShader(storage) {
    return `
      ${root.SceneCurveMath}
      ${cvEncodeWgsl()}
      ${displayColorWgsl()}
      ${sdrWhiteWgsl}
      ${declRead(storage, 0, 'source')}
      @group(0) @binding(1) var<storage,read_write> outBins:array<atomic<u32>>;
      struct U{
        rRow:vec4f,gRow:vec4f,bRow:vec4f,
        mapA:vec4f,mapB:vec4f,
        width:u32,height:u32,resolution:u32,hdr:u32,
        encodedMax:f32,pad0:u32,pad1:u32,pad2:u32,
      };
      @group(0) @binding(2) var<uniform> u:U;
      const LOCAL_MAX:u32=1008u;
      var<workgroup> localBins:array<atomic<u32>,4032>;
      var<workgroup> localMeta:array<atomic<u32>,12>;
      fn addHist(ch:u32,bin:u32,res:u32,useLocal:bool){
        if(useLocal){atomicAdd(&localBins[ch*res+bin],1u);}
        else{atomicAdd(&outBins[ch*res+bin],1u);}
      }
      fn addHdrCh(ch:u32,v:f32,res:u32,invMax:f32,lastF:f32,useLocal:bool){
        if(isNonFinite(v)){return;}
        let x=cvEncode(v)*invMax;
        if(isNonFinite(x)){return;}
        if(x<0.0){atomicAdd(&localMeta[ch],1u);return;}
        if(x>1.0){atomicAdd(&localMeta[4u+ch],1u);return;}
        let bin=min(res-1u,u32(floor(x*lastF+0.5)));
        addHist(ch,bin,res,useLocal);
      }
      @compute @workgroup_size(16,16)
      fn main(@builtin(global_invocation_id) gid:vec3u,@builtin(local_invocation_id) lid:vec3u){
        let tid=lid.y*16u+lid.x;
        let res=u.resolution;
        let useLocal=res<=LOCAL_MAX;
        if(useLocal){
          let total=res*4u;
          for(var b=tid;b<total;b+=256u){atomicStore(&localBins[b],0u);}
        }
        if(tid<12u){atomicStore(&localMeta[tid],0u);}
        workgroupBarrier();
        if(gid.x<u.width&&gid.y<u.height){
          let v=${readPx(storage, 'source', 'gid.y*u.width+gid.x')};
          let lastF=f32(res-1u);
          if(u.hdr!=0u){
            if(isValidAlpha(v.a)){
              atomicAdd(&localMeta[8u],1u);
              let invMax=1.0/u.encodedMax;
              addHdrCh(0u,v.r,res,invMax,lastF,useLocal);
              addHdrCh(1u,v.g,res,invMax,lastF,useLocal);
              addHdrCh(2u,v.b,res,invMax,lastF,useLocal);
              if(!isNonFinite(v.r)&&!isNonFinite(v.g)&&!isNonFinite(v.b)){
                let y=0.27411851*v.r+0.87363190*v.g-0.14775041*v.b;
                addHdrCh(3u,y,res,invMax,lastF,useLocal);
              }
            }
          }else{
            let rgb8=toSrgbBytes(v.rgb,u.rRow.xyz,u.gRow.xyz,u.bRow.xyz,u.mapA,u.mapB);
            let scale=lastF*(1.0/255.0);
            addHist(0u,min(res-1u,u32(floor(rgb8.r*scale+0.5))),res,useLocal);
            addHist(1u,min(res-1u,u32(floor(rgb8.g*scale+0.5))),res,useLocal);
            addHist(2u,min(res-1u,u32(floor(rgb8.b*scale+0.5))),res,useLocal);
            addHist(3u,sdrWhiteBin(rgb8,res-1u),res,useLocal);
          }
        }
        workgroupBarrier();
        if(useLocal){
          let total=res*4u;
          for(var b=tid;b<total;b+=256u){
            let c=atomicLoad(&localBins[b]);
            if(c!=0u){atomicAdd(&outBins[b],c);}
          }
        }
        if(tid<12u){
          let m=atomicLoad(&localMeta[tid]);
          if(m!=0u){atomicAdd(&outBins[res*4u+tid],m);}
        }
      }
    `;
  }

  // -------------------------------------------------------------------------
  // 3. Waveform & RGB Parade (SDR & HDR, selective channelMask)
  // -------------------------------------------------------------------------
  function waveformShader(storage) {
    return `
      ${root.SceneCurveMath}
      ${cvEncodeWgsl()}
      ${displayColorWgsl()}
      ${sdrWhiteWgsl}
      ${scopeScaleWgsl}
      ${declRead(storage, 0, 'source')}
      @group(0) @binding(1) var<storage,read_write> outWave:array<atomic<u32>>;
      struct U{
        rRow:vec4f,gRow:vec4f,bRow:vec4f,
        mapA:vec4f,mapB:vec4f,
        width:u32,height:u32,columns:u32,levels:u32,
        hdr:u32,scaleMode:u32,channelMask:u32,stride:u32,
        encodedMax:f32,pad0:u32,pad1:u32,pad2:u32,
      };
      @group(0) @binding(2) var<uniform> u:U;
      var<workgroup> localMeta:array<atomic<u32>,3>;
      fn addHdrWave(chIdx:u32,v:f32,colOff:u32,invMax:f32,hLastF:f32){
        if(isNonFinite(v)){return;}
        let q=cvEncode(v)*invMax;
        if(isNonFinite(q)){return;}
        if(q<0.0){atomicAdd(&localMeta[0u],1u);return;}
        if(q>1.0){atomicAdd(&localMeta[1u],1u);return;}
        let row=min(u.levels-1u,u32(floor(scopeScale(q,u.scaleMode)*hLastF+0.5)));
        atomicAdd(&outWave[chIdx*u.stride+colOff+row],1u);
      }
      @compute @workgroup_size(16,16)
      fn main(@builtin(global_invocation_id) gid:vec3u,@builtin(local_invocation_id) lid:vec3u){
        let tid=lid.y*16u+lid.x;
        if(tid<3u){atomicStore(&localMeta[tid],0u);}
        workgroupBarrier();
        if(gid.x<u.width&&gid.y<u.height){
          let v=${readPx(storage, 'source', 'gid.y*u.width+gid.x')};
          let col=min(u.columns-1u,(gid.x*u.columns)/u.width);
          let colOff=col*u.levels;
          let hLastF=f32(u.levels-1u);
          let mask=u.channelMask;
          if(u.hdr!=0u){
            if(isValidAlpha(v.a)){
              let activeCount=((mask&1u))+((mask>>1u)&1u)+((mask>>2u)&1u)+((mask>>3u)&1u);
              atomicAdd(&localMeta[2u],activeCount);
              let invMax=1.0/u.encodedMax;
              if((mask&1u)!=0u){addHdrWave(0u,v.r,colOff,invMax,hLastF);}
              if((mask&2u)!=0u){addHdrWave(1u,v.g,colOff,invMax,hLastF);}
              if((mask&4u)!=0u){addHdrWave(2u,v.b,colOff,invMax,hLastF);}
              if((mask&8u)!=0u&&!isNonFinite(v.r)&&!isNonFinite(v.g)&&!isNonFinite(v.b)){
                let y=0.27411851*v.r+0.87363190*v.g-0.14775041*v.b;
                addHdrWave(3u,y,colOff,invMax,hLastF);
              }
            }
          }else{
            let rgb8=toSrgbBytes(v.rgb,u.rRow.xyz,u.gRow.xyz,u.bRow.xyz,u.mapA,u.mapB);
            if((mask&1u)!=0u){
              let row=min(u.levels-1u,u32(floor(scopeScale(rgb8.r*(1.0/255.0),u.scaleMode)*hLastF+0.5)));
              atomicAdd(&outWave[colOff+row],1u);
            }
            if((mask&2u)!=0u){
              let row=min(u.levels-1u,u32(floor(scopeScale(rgb8.g*(1.0/255.0),u.scaleMode)*hLastF+0.5)));
              atomicAdd(&outWave[u.stride+colOff+row],1u);
            }
            if((mask&4u)!=0u){
              let row=min(u.levels-1u,u32(floor(scopeScale(rgb8.b*(1.0/255.0),u.scaleMode)*hLastF+0.5)));
              atomicAdd(&outWave[2u*u.stride+colOff+row],1u);
            }
            if((mask&8u)!=0u){
              var row:u32;
              if(u.scaleMode==0u){
                row=sdrWhiteBin(rgb8,u.levels-1u);
              }else{
                let wNorm=f32(sdrWhiteHalfNum(rgb8))*(1.0/1275000.0);
                row=min(u.levels-1u,u32(floor(scopeScale(wNorm,u.scaleMode)*hLastF+0.5)));
              }
              atomicAdd(&outWave[3u*u.stride+colOff+row],1u);
            }
          }
        }
        workgroupBarrier();
        if(tid<3u&&u.hdr!=0u){
          let m=atomicLoad(&localMeta[tid]);
          if(m!=0u){atomicAdd(&outWave[4u*u.stride+tid],m);}
        }
      }
    `;
  }

  // -------------------------------------------------------------------------
  // 4. Unified Oklab Vectorscope (Scene SDR & HDR)
  // -------------------------------------------------------------------------
  function vectorscopeShader(storage) {
    return `
      ${root.SceneOklabShaders}
      fn isNonFinite(v:f32)->bool{return (bitcast<u32>(v)&0x7f800000u)==0x7f800000u;}
      fn isValidAlpha(a:f32)->bool{return !isNonFinite(a)&&a>0.0&&a==a&&abs(a)<=3.4028234e38;}
      ${displayColorWgsl()}
      ${scopeScaleWgsl}
      ${declRead(storage, 0, 'source')}
      @group(0) @binding(1) var<storage,read_write> outVec:array<atomic<u32>>;
      struct U{
        rRow:vec4f,gRow:vec4f,bRow:vec4f,
        mapA:vec4f,mapB:vec4f,
        width:u32,height:u32,size:u32,hdr:u32,
        scaleMode:u32,wgCountX:u32,pad0:u32,pad1:u32,
      };
      @group(0) @binding(2) var<uniform> u:U;
      @group(0) @binding(3) var<storage,read_write> outCentroids:array<vec4f>;
      var<workgroup> wgA:array<vec4f,256>;
      var<workgroup> wgB:array<vec2f,256>;
      fn srgbLinToOklab(rgb:vec3f)->vec3f{
        let l_=okRoot(0.4122214708*rgb.r+0.5363325363*rgb.g+0.0514459929*rgb.b);
        let m_=okRoot(0.2119034982*rgb.r+0.6806995451*rgb.g+0.1073969566*rgb.b);
        let s_=okRoot(0.0883024619*rgb.r+0.2817188376*rgb.g+0.6299787005*rgb.b);
        return vec3f(
          0.2104542553*l_+0.7936177850*m_-0.0040720468*s_,
          1.9779984951*l_-2.4285922050*m_+0.4505937099*s_,
          0.0259040371*l_+0.7827717662*m_-0.8086757660*s_
        );
      }
      @compute @workgroup_size(16,16)
      fn main(@builtin(global_invocation_id) gid:vec3u,@builtin(local_invocation_id) lid:vec3u,@builtin(workgroup_id) wgid:vec3u){
        let tid=lid.y*16u+lid.x;
        var aSum=vec4f(0.0);
        var bSum=vec2f(0.0);
        if(gid.x<u.width&&gid.y<u.height){
          let v=${readPx(storage, 'source', 'gid.y*u.width+gid.x')};
          let finiteRgb=!isNonFinite(v.r)&&!isNonFinite(v.g)&&!isNonFinite(v.b);
          if(isValidAlpha(v.a)&&(u.hdr==0u||finiteRgb)){
            let rgb8=toSrgbBytes(v.rgb,u.rRow.xyz,u.gRow.xyz,u.bRow.xyz,u.mapA,u.mapB);
            var lab:vec3f;
            var weight:f32;
            if(u.hdr!=0u){
              lab=okToLab(v.rgb);
              weight=max(0.0,0.27411851*v.r+0.87363190*v.g-0.14775041*v.b);
            }else{
              let lin=vec3f(srgbByteToLinear(rgb8.r),srgbByteToLinear(rgb8.g),srgbByteToLinear(rgb8.b));
              lab=srgbLinToOklab(lin);
              if(rgb8.r==rgb8.g&&rgb8.g==rgb8.b){
                lab=vec3f(lab.x,0.0,0.0);
              }
              weight=max(0.0,0.2126*lin.r+0.7152*lin.g+0.0722*lin.b);
            }
            let C=okHypot(lab.y,lab.z);
            let h=select(0.0,okHue(lab.z,lab.y),C!=0.0);
            let dir=okDirection(h*6.283185307179586);
            let dx=-dir.x;let dy=-dir.y;
            let chroma=clamp(okFraction(C,0.25*max(abs(lab.x),0.02)),0.0,1.0);
            let center=f32(u.size-1u)*0.5;
            let rad=scopeScale(chroma,u.scaleMode)*center;
            let ix=min(u.size-1u,u32(floor(clamp(center+dx*rad,0.0,f32(u.size-1u))+0.5)));
            let iy=min(u.size-1u,u32(floor(clamp(center+dy*rad,0.0,f32(u.size-1u))+0.5)));
            let cell=iy*u.size+ix;
            let stride=u.size*u.size;
            atomicAdd(&outVec[cell],1u);
            atomicAdd(&outVec[stride+cell],u32(rgb8.r));
            atomicAdd(&outVec[2u*stride+cell],u32(rgb8.g));
            atomicAdd(&outVec[3u*stride+cell],u32(rgb8.b));
            let px=dx*chroma;let py=dy*chroma;
            aSum=vec4f(px,py,px*weight,py*weight);
            bSum=vec2f(weight,1.0);
          }
        }
        wgA[tid]=aSum;wgB[tid]=bSum;
        workgroupBarrier();
        for(var s=128u;s>0u;s>>=1u){
          if(tid<s){wgA[tid]+=wgA[tid+s];wgB[tid]+=wgB[tid+s];}
          workgroupBarrier();
        }
        if(tid==0u){
          let idx=(wgid.y*u.wgCountX+wgid.x)*2u;
          outCentroids[idx]=wgA[0];
          outCentroids[idx+1u]=vec4f(wgB[0],0.0,0.0);
        }
      }
    `;
  }

  function scaleModeCode(scale) {
    return scale === true || scale === 'log' ? 1 : scale === 'hybrid' ? 2 : 0;
  }
  function curveModeCode(key) {
    if (key === 'master') return 0;
    if (key === 'r') return 1;
    if (key === 'g') return 2;
    if (key === 'b') return 3;
    if (key === 'luma') return 4;
    if (key === 'hh' || key === 'hs' || key === 'hl' || key === 'h') return 5;
    if (key === 'ls' || key === 'l') return 6;
    if (key === 'ss' || key === 'sl' || key === 's') return 7;
    return -1;
  }

  // Attach GPU analysis compute methods cleanly onto SceneGpu.prototype when SceneGpu loads
  function install(SceneGpu) {
    if (!SceneGpu || SceneGpu.prototype._gpuAnalysisInstalled) return;
    SceneGpu.prototype._gpuAnalysisInstalled = true;

    SceneGpu.prototype.analysisComputePipeline = function(kind, storage) {
      const key = `gpu-analysis:${kind}:${storage}`;
      return this.pipeline(key, async () => {
        const code = kind === 'curve-tone' ? curveToneShader(storage)
          : kind === 'curve-oklab' ? curveOklabShader(storage)
          : kind === 'hist' ? persistentHistShader(storage)
          : kind === 'wave' ? waveformShader(storage)
          : vectorscopeShader(storage);
        const module = await this.shader(code);
        return this.device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: 'main' } });
      });
    };

    SceneGpu.prototype.ensureAnalysisOkData = function() {
      if (this.analysisOkDataBuf && this.buffers.has(this.analysisOkDataBuf)) return this.analysisOkDataBuf;
      const prepared = root.SceneColor.oklab.prepare({}, { selection: true });
      const buf = this.buffer(7424, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST);
      this.device.queue.writeBuffer(buf, 0, prepared.packed);
      this.analysisOkDataBuf = buf;
      return buf;
    };

    SceneGpu.prototype.makeDisplayUniformData = function(effective) {
      const P = root.ScenePresentation;
      const sdrPrefs = {
        ...effective,
        displaySpace: 'srgb', displayProfile: null, colorSpace: 'srgb', mode: 'sdr',
        mappingParameters: root.DisplayMapping.parameters({
          brightness: 100,
          previewRange: effective.previewRange,
          renderTransform: effective.mappingParameters?.renderTransform,
        }),
      };
      const m = P.matrix(sdrPrefs);
      const mapU = root.DisplayMapping.uniform(sdrPrefs.mappingParameters, 'srgb');
      return { m, mapU };
    };

    const VECTORSCOPE_U32_SAFE_MAX_PIXELS = 16843009; // floor(0xffffffff / 255)
    const SCOPE_MEM_BUDGET_BYTES = 64 * 1024 * 1024;  // 64 MiB cumulative scope admission budget

    // GPU-computed Scene Analysis (Persistent Histogram + Waveform/Parade + Oklab Vectorscope)
    // Directly consumes job.output in VRAM with tiny binned readback (~8KB..2MB instead of 27-61MB!).
    SceneGpu.prototype.analyzeRequestsGpu = async function(job, requests, current = () => true) {
      // P2-1: Observe job.done rejection synchronously at entry so early descriptor rejections never leave it unhandled.
      if (job?.done) Promise.resolve(job.done).catch(() => {});
      if (!Array.isArray(requests) || !requests.length) return null;

      // S1-P1-1 / S1-P1-2: Snapshot & validate ALL request descriptors synchronously BEFORE any await,
      // and enforce a single unified scope-key registry across waveform & vectorscope requests.
      const histReqs = [];
      const waveReqs = [];
      const vecReqs = [];
      const seenScopeKeys = new Map();
      for (const r of requests) {
        if (!r || typeof r !== 'object') return null;
        if (r.kind === 'hist') {
          const channels = r.channels;
          const resolution = r.resolution;
          if (channels !== 'rgb-white') return null; // Legacy HSL hist falls back to CPU
          if (!Number.isInteger(resolution) || resolution < 2 || resolution > 2048) return null;
          histReqs.push(Object.freeze({ kind: 'hist', resolution, channels }));
        } else if (r.kind === 'wave') {
          const key = r.key;
          const columns = r.columns;
          const levels = r.levels;
          const scale = r.scale;
          const mode = r.mode;
          const gain = r.gain === undefined ? 1 : r.gain;
          if (typeof key !== 'string' || !key || !Number.isInteger(columns) || columns < 1 || !Number.isInteger(levels) || levels < 2 || levels > 2048) return null;
          if (typeof gain !== 'number' || !Number.isFinite(gain) || gain < 0) return null;
          const desc = Object.freeze({ kind: 'wave', key, columns, levels, scale, mode, gain });
          const prev = seenScopeKeys.get(key);
          if (prev) {
            if (prev.kind !== 'wave' || prev.columns !== columns || prev.levels !== levels || prev.scale !== scale || prev.mode !== mode || prev.gain !== gain) return null;
          } else {
            seenScopeKeys.set(key, desc);
            waveReqs.push(desc);
          }
        } else if (r.kind === 'vector') {
          const key = r.key;
          const resolution = r.resolution;
          const scale = r.scale;
          const space = r.space;
          if (typeof key !== 'string' || !key || !Number.isInteger(resolution) || resolution < 2 || resolution > 2048) return null;
          const desc = Object.freeze({ kind: 'vector', key, resolution, scale, space });
          const prev = seenScopeKeys.get(key);
          if (prev) {
            if (prev.kind !== 'vector' || prev.resolution !== resolution || prev.scale !== scale || prev.space !== space) return null;
          } else {
            seenScopeKeys.set(key, desc);
            vecReqs.push(desc);
          }
        } else {
          return null; // Unknown scope kind -> CPU fallback
        }
      }

      if (job.done) {
        try { await job.done; }
        catch (error) { if (this.failed || this.deviceFailed) throw error; return null; }
      }
      const W = root.SceneWork, S = root.SceneColor, Q = root.SceneCurves, E = root.AdvancedColorEngine;
      const valid = () => current() && !this.failed && !this.deviceFailed && !this.disposed &&
        job.overlayBand < 0 && this.slots.get(job.slot) === job.state &&
        job.state.revision === job.revision && W.matchesFrame(job.state.identity, job.state.frame) &&
        this.buffers.has(job.output);
      if (!valid()) return null;

      const hdr = job.effective.previewRange === 'extended';
      const { width, height } = job.frame;
      if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) return null;
      const pixelCount = width * height;
      const wgX = Math.ceil(width / 16), wgY = Math.ceil(height / 16);
      const maxWg = this.device?.limits?.maxComputeWorkgroupsPerDimension || 65535;
      if (wgX > maxWg || wgY > maxWg) return null;

      // Non-scene HSL vectorscope stays on CPU; prevent 32-bit atomic RGB sum overflow on frames > 16,843,009 pixels
      if (vecReqs.length > 0 && (pixelCount > VECTORSCOPE_U32_SAFE_MAX_PIXELS || vecReqs.some(v => !(hdr || v.space === 'oklab')))) return null;
      // S1-P2-5: Prevent WGSL u32 overflow in (gid.x * u.columns) / u.width
      if (waveReqs.some(w => (width - 1) * w.columns > 0xffffffff)) return null;

      const uniqueHistRes = [...new Set(histReqs.map(r => r.resolution))];

      // S1-P1-1: Enforce cumulative 64 MiB scope memory admission budget (GPU outputs + uniforms + shared buffers + readback + CPU sums/density/raster) BEFORE allocating!
      let scopeBudgetBytes = 0;
      let totalGpuBytes = 0;
      let totalHostBytes = 0;
      for (const res of uniqueHistRes) {
        const outBytes = (res * 4 + 12) * 4;
        // GPU outBuf + staging + host readback copy + 112B uniform + CPU r/g/b/white bins (res * 16B)
        scopeBudgetBytes += outBytes * 3 + 112 + res * 16;
        totalGpuBytes += outBytes + 112;
        totalHostBytes += outBytes + res * 16;
      }
      for (const wReq of waveReqs) {
        const stride = wReq.columns * wReq.levels;
        const outBytes = (stride * 4 + 4) * 4;
        // GPU outBuf + readback + 128B uniform + CPU channels (16B) + density (16B) + raster (4B)
        scopeBudgetBytes += outBytes * 3 + 128 + stride * 36;
        totalGpuBytes += outBytes + 128;
        totalHostBytes += outBytes + stride * 36;
      }
      const wgTotal = wgX * wgY;
      for (const vReq of vecReqs) {
        const stride = vReq.resolution * vReq.resolution;
        const outBytes = stride * 4 * 4;
        const centBytes = wgTotal * 2 * 16;
        // GPU outBuf + readback + centroids + 112B uniform + CPU bins (4B) + colorSums (24B) + density (12B) + raster (4B)
        scopeBudgetBytes += outBytes * 3 + centBytes * 3 + 112 + stride * 44;
        totalGpuBytes += outBytes + centBytes + 112;
        totalHostBytes += outBytes + centBytes + stride * 44;
      }
      if (vecReqs.length > 0 && !this.analysisOkDataBuf) {
        const okDataBytes = S.oklab.prepare({}).packed.byteLength || 7424;
        scopeBudgetBytes += okDataBytes;
        totalGpuBytes += okDataBytes;
      }
      if (scopeBudgetBytes > SCOPE_MEM_BUDGET_BYTES) return null;

      // M-06: Hold explicit analysis lease on job.slot across async awaits & GPU execution
      const lease = { slot: job.slot, canvases: [], arrays: [], analysis: true };
      this.uses.add(lease);

      const tempBuffers = [];
      const readPromises = [];
      const allocTemp = (bytes, usage) => {
        const b = this.buffer(bytes, usage);
        tempBuffers.push(b);
        return b;
      };

      try {
        if (!this.fits(totalGpuBytes, totalHostBytes)) {
          this.evictIdle(job.slot);
          await this.drain();
          if (!valid() || !this.fits(totalGpuBytes, totalHostBytes)) return null;
        }

        // Ensure Oklab probe passed if we will run GPU Oklab vectorscope
        if (vecReqs.length > 0) {
          await this.ensureOklab();
          if (!this.oklabProbe?.supported || !valid()) return null;
        }

        const storage = job.storage;
        const pipePromises = [];
        if (uniqueHistRes.length) pipePromises.push(this.analysisComputePipeline('hist', storage));
        if (waveReqs.length) pipePromises.push(this.analysisComputePipeline('wave', storage));
        if (vecReqs.length) pipePromises.push(this.analysisComputePipeline('vector', storage));
        const pipes = await Promise.all(pipePromises);
        if (!valid()) return null;
        let pIdx = 0;
        const histPipe = uniqueHistRes.length ? pipes[pIdx++] : null;
        const wavePipe = waveReqs.length ? pipes[pIdx++] : null;
        const vecPipe = vecReqs.length ? pipes[pIdx++] : null;

        const sdrWhite = job.effective.analysisReferenceWhite || 1;
        const hdrMaxMultiplier = job.effective.hdrMaxMultiplier ?? Q.decodeDouble(1);
        const maximum = sdrWhite * hdrMaxMultiplier;
        const encodedMax = Q.encode(maximum);
        const { m, mapU } = this.makeDisplayUniformData(job.effective);

        // M-05: Enforce <= 8 dispatches per command-buffer submit!
        const maxDispatches = 8;
        let encoder = this.device.createCommandEncoder();
        let batchDispatches = 0;
        const flushBatch = () => {
          if (!batchDispatches) return;
          if (batchDispatches > this.stats.maxDispatchesPerSubmit) this.stats.maxDispatchesPerSubmit = batchDispatches;
          this.device.queue.submit([encoder.finish()]);
          this.stats.submissions++;
          encoder = this.device.createCommandEncoder();
          batchDispatches = 0;
        };
        const reads = [];

        // 1. Persistent Histograms
        for (const res of uniqueHistRes) {
          if (batchDispatches >= maxDispatches) flushBatch();
          const outBytes = (res * 4 + 12) * 4;
          const outBuf = allocTemp(outBytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
          const uBuf = allocTemp(112, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
          encoder.clearBuffer(outBuf, 0, outBytes);
          const ab = new ArrayBuffer(112), f32 = new Float32Array(ab), u32 = new Uint32Array(ab);
          f32.set(m[0], 0); f32.set(m[1], 4); f32.set(m[2], 8);
          f32.set(mapU, 12);
          u32[20] = width; u32[21] = height; u32[22] = res; u32[23] = hdr ? 1 : 0;
          f32[24] = encodedMax;
          this.device.queue.writeBuffer(uBuf, 0, ab);
          const pass = encoder.beginComputePass();
          pass.setPipeline(histPipe);
          pass.setBindGroup(0, this.device.createBindGroup({
            layout: histPipe.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: job.output } },
              { binding: 1, resource: { buffer: outBuf } },
              { binding: 2, resource: { buffer: uBuf } },
            ],
          }));
          pass.dispatchWorkgroups(wgX, wgY);
          pass.end();
          batchDispatches++;
          reads.push({ kind: 'hist', res, buf: outBuf, bytes: outBytes });
        }

        // 2. All distinct Waveform / RGB Parade requests
        for (const waveReq of waveReqs) {
          if (batchDispatches >= maxDispatches) flushBatch();
          const { columns, levels, scale, mode } = waveReq;
          const stride = columns * levels;
          const mask = mode === 'parade' || mode === 'rgb' ? 7 : mode === 'luma' ? 8 : 15;
          const outBytes = (stride * 4 + 4) * 4;
          const outBuf = allocTemp(outBytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
          const uBuf = allocTemp(128, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
          encoder.clearBuffer(outBuf, 0, outBytes);
          const ab = new ArrayBuffer(128), f32 = new Float32Array(ab), u32 = new Uint32Array(ab);
          f32.set(m[0], 0); f32.set(m[1], 4); f32.set(m[2], 8);
          f32.set(mapU, 12);
          u32[20] = width; u32[21] = height; u32[22] = columns; u32[23] = levels;
          u32[24] = hdr ? 1 : 0; u32[25] = scaleModeCode(scale); u32[26] = mask; u32[27] = stride;
          f32[28] = encodedMax;
          this.device.queue.writeBuffer(uBuf, 0, ab);
          const pass = encoder.beginComputePass();
          pass.setPipeline(wavePipe);
          pass.setBindGroup(0, this.device.createBindGroup({
            layout: wavePipe.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: job.output } },
              { binding: 1, resource: { buffer: outBuf } },
              { binding: 2, resource: { buffer: uBuf } },
            ],
          }));
          pass.dispatchWorkgroups(wgX, wgY);
          pass.end();
          batchDispatches++;
          reads.push({ kind: 'wave', req: waveReq, buf: outBuf, bytes: outBytes, stride });
        }

        // 3. All distinct Unified Oklab Vectorscope requests (Scene SDR & HDR)
        for (const vecReq of vecReqs) {
          if (batchDispatches >= maxDispatches) flushBatch();
          const { resolution: size, scale } = vecReq;
          const stride = size * size;
          const outBytes = stride * 4 * 4;
          const centBytes = wgTotal * 2 * 16;
          const outBuf = allocTemp(outBytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
          const centBuf = allocTemp(centBytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC);
          const uBuf = allocTemp(112, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
          const okBuf = this.ensureAnalysisOkData();
          encoder.clearBuffer(outBuf, 0, outBytes);
          const ab = new ArrayBuffer(112), f32 = new Float32Array(ab), u32 = new Uint32Array(ab);
          f32.set(m[0], 0); f32.set(m[1], 4); f32.set(m[2], 8);
          f32.set(mapU, 12);
          u32[20] = width; u32[21] = height; u32[22] = size; u32[23] = hdr ? 1 : 0;
          u32[24] = scaleModeCode(scale); u32[25] = wgX;
          this.device.queue.writeBuffer(uBuf, 0, ab);
          const pass = encoder.beginComputePass();
          pass.setPipeline(vecPipe);
          pass.setBindGroup(0, this.device.createBindGroup({
            layout: vecPipe.getBindGroupLayout(0),
            entries: [
              { binding: 0, resource: { buffer: job.output } },
              { binding: 1, resource: { buffer: outBuf } },
              { binding: 2, resource: { buffer: uBuf } },
              { binding: 3, resource: { buffer: centBuf } },
              { binding: 4, resource: { buffer: okBuf } },
            ],
          }));
          pass.dispatchWorkgroups(wgX, wgY);
          pass.end();
          batchDispatches++;
          reads.push({ kind: 'vector', req: vecReq, buf: outBuf, bytes: outBytes, centBuf, centBytes, stride, wgTotal });
        }

        if (batchDispatches > 0) flushBatch();

        // M-09 / S1-P2-1: Launch ALL main & centroid readbacks together and attach rejection handlers immediately
        // so a rejecting centroid read while mainP is pending can NEVER trigger unhandledrejection!
        const readTasks = reads.map(r => {
          const mainP = this.read(r.buf, r.bytes);
          mainP.catch(() => {});
          readPromises.push(mainP);
          const extraP = r.centBuf ? this.read(r.centBuf, r.centBytes) : null;
          if (extraP) {
            extraP.catch(() => {});
            readPromises.push(extraP);
          }
          return { ...r, mainP, extraP };
        });
        const readBuffers = await Promise.all(readTasks.map(async r => {
          const [main, extra] = r.extraP ? await Promise.all([r.mainP, r.extraP]) : [await r.mainP, null];
          return { ...r, main, extra };
        }));
        if (!valid()) return null;

        const hdrMeta = hdr ? { data: new Float32Array(0), sdrWhite, hdrMaxMultiplier, maximum, gpuOnly: true } : null;
        const fakeFrame = { width, height, data: new Uint8ClampedArray(0), ...(hdrMeta ? { sceneAnalysis: hdrMeta } : {}) };
        const hdrAxis = hdr ? root.SceneAnalysis.axis(fakeFrame) : null;
        const analysisOf = hdr
          ? { processingModel: S.model, sourceKey: job.frame.sourceKey, colorSpace: 'srgb', transfer: 'srgb', mode: 'hdr-tools', brightness: 100, workingSpace: 'scene-linear-dwg', displayMapping: 'excluded' }
          : { processingModel: S.model, sourceKey: job.frame.sourceKey, colorSpace: 'srgb', transfer: 'srgb', mode: 'sdr', brightness: 100, workingSpace: 'srgb', displayMapping: 'excluded' };

        const prepared = { hist: {}, scopes: {} };
        const PA = root.PreviewAnalysis;

        for (const r of readBuffers) {
          if (!valid()) return null;
          if (r.kind === 'hist') {
            const u = new Uint32Array(r.main);
            const res = r.res;
            const bins = {
              r: u.slice(0, res),
              g: u.slice(res, res * 2),
              b: u.slice(res * 2, res * 3),
              white: u.slice(res * 3, res * 4),
            };
            if (hdr) {
              const mOff = res * 4;
              bins.analysisAxis = { ...hdrAxis, channels: ['r', 'g', 'b', 'white'], otherChannels: 'omitted-rgb-white' };
              bins.outside = {
                below: { r: u[mOff], g: u[mOff + 1], b: u[mOff + 2], white: u[mOff + 3] },
                above: { r: u[mOff + 4], g: u[mOff + 5], b: u[mOff + 6], white: u[mOff + 7] },
                samples: u[mOff + 8],
              };
            }
            prepared.hist[res] = bins;
          } else if (r.kind === 'wave') {
            const u = new Uint32Array(r.main);
            const { stride, req } = r;
            const channels = {
              r: u.slice(0, stride),
              g: u.slice(stride, stride * 2),
              b: u.slice(stride * 2, stride * 3),
              white: u.slice(stride * 3, stride * 4),
            };
            const wave = {
              width: req.columns, height: req.levels, scale: req.scale, channels,
              ...(hdr ? {
                analysisAxis: hdrAxis,
                outside: { below: u[stride * 4], above: u[stride * 4 + 1], samples: u[stride * 4 + 2] },
                bitDepth: 32, sourceMaximum: hdrAxis.max,
              } : { bitDepth: 8, sourceMaximum: 255 }),
            };
            const rasterized = await PA.rasterizeWave(E, wave, fakeFrame, req, () => !valid(), async () => {});
            if (!rasterized || !valid()) return null;
            prepared.scopes[req.key] = rasterized;
          } else if (r.kind === 'vector') {
            const u = new Uint32Array(r.main);
            const c = new Float32Array(r.extra);
            const { stride, req, wgTotal: wgt } = r;
            const size = req.resolution;
            const bins = u.slice(0, stride);
            const colorSums = {
              r: Float64Array.from(u.subarray(stride, stride * 2)),
              g: Float64Array.from(u.subarray(stride * 2, stride * 3)),
              b: Float64Array.from(u.subarray(stride * 3, stride * 4)),
            };
            let sumX = 0, sumY = 0, weightedX = 0, weightedY = 0, totalWeight = 0, count = 0;
            for (let i = 0; i < wgt; i++) {
              const o = i * 8;
              sumX += c[o]; sumY += c[o + 1];
              weightedX += c[o + 2]; weightedY += c[o + 3];
              totalWeight += c[o + 4]; count += c[o + 5];
            }
            const vector = {
              size, scale: req.scale, bins, colorSums,
              contours: E.scopeContours(bins, size),
              centroids: {
                mean: count ? { x: sumX / count, y: sumY / count } : null,
                weighted: totalWeight ? { x: weightedX / totalWeight, y: weightedY / totalWeight } : null,
                count: Math.round(count),
                weight: totalWeight,
                weighting: hdr ? 'linear-DWG-Y' : 'linear-srgb-luminance',
              },
              analysisAxis: {
                space: 'oklab',
                label: hdr ? 'HDR · Oklab H / xS' : 'SDR · Oklab H / xS',
                chroma: 'C/(C+0.25L)',
                hdr,
              },
            };
            prepared.scopes[req.key] = PA.rasterizeVector(E, vector, size);
          }
        }

        // M-11 / S1-P1-2: Verify 100% request key coverage with kind, dimension, and non-empty raster outputs!
        for (const res of uniqueHistRes) {
          const h = prepared.hist[res];
          if (!h || h.r?.length !== res || h.g?.length !== res || h.b?.length !== res || h.white?.length !== res) return null;
        }
        for (const wReq of waveReqs) {
          const sc = prepared.scopes[wReq.key];
          if (!sc || sc.width !== wReq.columns || sc.height !== wReq.levels || !(sc.rasterPixels instanceof Uint8ClampedArray) || sc.rasterPixels.length !== wReq.columns * wReq.levels * 4) return null;
        }
        for (const vReq of vecReqs) {
          const sc = prepared.scopes[vReq.key];
          if (!sc || sc.size !== vReq.resolution || !(sc.rasterPixels instanceof Uint8ClampedArray) || sc.rasterPixels.length !== vReq.resolution * vReq.resolution * 4) return null;
        }

        return {
          width, height,
          data: new Uint8ClampedArray(0),
          gpuOnly: true,
          prepared,
          ...(hdrMeta ? { sceneAnalysis: hdrMeta } : {}),
          analysisOf,
        };
      } catch (error) {
        this.lastAnalysisError = String(error?.stack || error?.message || error);
        if (this.failed || this.deviceFailed) return null;
        return null;
      } finally {
        if (readPromises.length) await Promise.allSettled(readPromises);
        if (tempBuffers.length) this.retire(tempBuffers);
        this.uses.delete(lease);
      }
    };

    // GPU-computed Curve Input Histograms (1 or batch of axes on the same upstream chain!)
    // Reuses resident 'fit' GPU source buffer when base matches -> ZERO 27-61MB upload or readback!
    SceneGpu.prototype.computeCurveHistograms = async function(base, chain, specs, options = {}) {
      const { current = () => true, neutral = false, indices = null } = options;
      const S = root.SceneColor, W = root.SceneWork;
      if (!Array.isArray(specs) || !specs.length || this.failed || this.deviceFailed || this.disposed) return null;
      // M-07: Fall back to CPU whenever options carries crop gather indices!
      if (indices) return null;

      // S1-P0-1 / S1-P2-6 / S1-P2-7: Snapshot EVERY spec into an immutable plain object BEFORE any await,
      // validate integer resolution in [2, 2048], validate float32 domain endpoints/span/reciprocal, and reject duplicate keys.
      const snapSpecs = [];
      const seenKeys = new Set();
      for (const sp of specs) {
        if (!sp || typeof sp !== 'object' || sp.indices) return null;
        const key = sp.key;
        const mode = curveModeCode(key);
        const resolution = sp.resolution;
        const dom = sp.domain;
        if (mode < 0 || seenKeys.has(key)) return null;
        if (!Number.isInteger(resolution) || resolution < 2 || resolution > 2048) return null;
        if (!dom || typeof dom !== 'object') return null;
        const rawMin = dom.min, rawMax = dom.max;
        if (!Number.isFinite(rawMin) || !Number.isFinite(rawMax) || rawMax <= rawMin) return null;
        const min = Math.fround(rawMin);
        const max = Math.fround(rawMax);
        const span = Math.fround(max - min);
        const invSpan = Math.fround(1 / span);
        if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min || !Number.isFinite(span) || span <= 0 || !Number.isFinite(invSpan) || invSpan <= 0) return null;
        seenKeys.add(key);
        snapSpecs.push(Object.freeze({ key, mode, resolution, domain: Object.freeze({ min, max }) }));
      }

      const snapChain = neutral ? [] : (Array.isArray(chain) ? chain.slice() : null);
      if (!snapChain) return null;
      // Check if upstream chain is GPU-eligible (no spatial/mask/crop/post/CPU-required)
      if (!neutral && snapChain.some(s => S.requiresCpu(s) || S.hasPost(s) || s.masks?.length)) return null;
      if (!await this.ready(false)) return null;
      if (!current() || this.failed || this.deviceFailed || this.disposed) return null;

      const needsOklab = snapSpecs.some(sp => sp.mode >= 5) ||
        (!neutral && snapChain.some(s => S.oklab.prepare(s)));
      if (needsOklab) {
        await this.ensureOklab();
        if (!this.oklabProbe?.supported || !current()) return null;
      }

      const { width, height } = base;
      const wgX = Math.ceil(width / 16), wgY = Math.ceil(height / 16);
      const maxWg = this.device?.limits?.maxComputeWorkgroupsPerDimension || 65535;
      if (wgX > maxWg || wgY > maxWg) return null;

      // M-06: Hold explicit analysis lease on source slot ('fit' or 'curve-input') across awaits & execution!
      const lease = { slot: null, canvases: [], arrays: [], analysis: true };
      this.uses.add(lease);
      const tempBuffers = [];
      const readPromises = [];
      const allocTemp = (bytes, usage) => {
        const b = this.buffer(bytes, usage);
        tempBuffers.push(b);
        return b;
      };

      try {
        // Determine GPU source buffer: reuse fit slot's source if base matches!
        let srcBuffer = null, srcStorage = 'f32', tempJob = null;
        const fitState = this.slots.get('fit');
        const fitMatches = fitState && fitState.frame === base && W.matchesFrame(fitState.identity, base) &&
          this.buffers.has(fitState.source) && fitState.resources.includes(fitState.source);

        if (neutral && fitMatches) {
          lease.slot = 'fit';
          srcBuffer = fitState.source;
          srcStorage = fitState.inputStorage;
        } else {
          // Render upstream chain into dedicated 'curve-input' slot (f32)
          try {
            tempJob = await this.render(base, snapChain, {
              slot: 'curve-input',
              storage: 'f32',
              canvases: [],
              current,
            });
            if (tempJob?.done) Promise.resolve(tempJob.done).catch(() => {});
            if (!tempJob || !current()) return null;
            // Acquire lease on 'curve-input' immediately before tempJob.done releases render's lease
            lease.slot = tempJob.slot;
            await tempJob.done;
            if (!current()) return null;
            srcBuffer = tempJob.output;
            srcStorage = tempJob.storage;
          } catch {
            return null;
          }
        }

        const sourceStillValid = () => {
          if (!current() || this.failed || this.deviceFailed || this.disposed) return false;
          if (!srcBuffer || !this.buffers.has(srcBuffer)) return false;
          if (tempJob) {
            return this.slots.get(tempJob.slot) === tempJob.state &&
              tempJob.state.revision === tempJob.revision &&
              W.matchesFrame(tempJob.state.identity, tempJob.state.frame) &&
              tempJob.state.resources.includes(srcBuffer);
          }
          return this.slots.get('fit') === fitState &&
            fitState.frame === base &&
            W.matchesFrame(fitState.identity, base) &&
            fitState.resources.includes(srcBuffer);
        };
        if (!sourceStillValid()) return null;

        const hasTone = snapSpecs.some(sp => sp.mode < 5);
        const hasOklab = snapSpecs.some(sp => sp.mode >= 5);
        const [tonePipe, oklabPipe] = await Promise.all([
          hasTone ? this.analysisComputePipeline('curve-tone', srcStorage) : null,
          hasOklab ? this.analysisComputePipeline('curve-oklab', srcStorage) : null,
        ]);
        // M-06: Re-validate tempJob/fit slot, revision, frame identity & buffer membership post-await!
        if (!sourceStillValid()) return null;

        const okBuf = hasOklab ? this.ensureAnalysisOkData() : null;
        const reads = [];
        let encoder = this.device.createCommandEncoder();
        let dispatchesInBatch = 0;
        const maxDispatches = 8;

        for (const sp of snapSpecs) {
          const mode = sp.mode;
          if (dispatchesInBatch >= maxDispatches) {
            if (dispatchesInBatch > this.stats.maxDispatchesPerSubmit) this.stats.maxDispatchesPerSubmit = dispatchesInBatch;
            this.device.queue.submit([encoder.finish()]);
            this.stats.submissions++;
            encoder = this.device.createCommandEncoder();
            dispatchesInBatch = 0;
          }
          const res = sp.resolution;
          const outBytes = (res + 4) * 4;
          const outBuf = allocTemp(outBytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST);
          const uBuf = allocTemp(32, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
          encoder.clearBuffer(outBuf, 0, outBytes);
          const ab = new ArrayBuffer(32), u32 = new Uint32Array(ab), f32 = new Float32Array(ab);
          u32[0] = width; u32[1] = height; u32[2] = res; u32[3] = mode;
          f32[4] = sp.domain.min; f32[5] = sp.domain.max;
          this.device.queue.writeBuffer(uBuf, 0, ab);

          const isOk = mode >= 5;
          const pipe = isOk ? oklabPipe : tonePipe;
          const entries = [
            { binding: 0, resource: { buffer: srcBuffer } },
            { binding: 1, resource: { buffer: outBuf } },
            { binding: 2, resource: { buffer: uBuf } },
          ];
          if (isOk) entries.push({ binding: 4, resource: { buffer: okBuf } });

          const pass = encoder.beginComputePass();
          pass.setPipeline(pipe);
          pass.setBindGroup(0, this.device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries }));
          pass.dispatchWorkgroups(wgX, wgY);
          pass.end();
          dispatchesInBatch++;
          reads.push({ spec: sp, mode, outBuf, outBytes });
        }

        if (dispatchesInBatch > 0) {
          if (dispatchesInBatch > this.stats.maxDispatchesPerSubmit) this.stats.maxDispatchesPerSubmit = dispatchesInBatch;
          this.device.queue.submit([encoder.finish()]);
          this.stats.submissions++;
        }

        // M-09: Launch all readbacks together & settle all before retiring buffers
        const readTasks = reads.map(r => {
          const p = this.read(r.outBuf, r.outBytes);
          p.catch(() => {});
          readPromises.push(p);
          return { ...r, p };
        });
        const rawResults = await Promise.all(readTasks.map(async r => ({
          ...r,
          data: new Uint32Array(await r.p),
        })));
        if (!current()) return null;

        const out = new Map();
        for (const r of rawResults) {
          const res = r.spec.resolution;
          const u = r.data;
          const bins = u.slice(0, res);
          const sourcePixels = u[res];
          const below = u[res + 1];
          const above = u[res + 2];
          const nonfinite = u[res + 3];
          const samples = r.mode === 0 ? sourcePixels * 3 - nonfinite : sourcePixels - nonfinite;
          out.set(r.spec.key, { bins, sourcePixels, samples, below, above, nonfinite });
        }
        return out;
      } catch {
        return null;
      } finally {
        if (readPromises.length) await Promise.allSettled(readPromises);
        if (tempBuffers.length) this.retire(tempBuffers);
        this.uses.delete(lease);
      }
    };
  }

  root.SceneGpuAnalysis = { install, curveModeCode, scaleModeCode };
  if (root.SceneGpu) install(root.SceneGpu);
})(globalThis);
