(function(root,factory){const node=typeof module==='object'&&module.exports,S=node?require('./scene-color.js'):root.SceneColor,W=node?require('./scene-source-wb.js'):root.SceneSourceWB;const api=factory(S,W);root.SceneRawProfile=api;if(node)module.exports=api;})(globalThis,function(S,W){
  // Persisted Work profile IDs are pinned by work-profile-compatibility.js.
  // The active developer version is reported separately in metadata.
  const profileVersion='sony-ilce6600-float-ahd-local-highlight-v6';
  // Single full-plane Uint16Array sensor capability ceiling (250 MP).
  // 300MP–1GP sensors/panoramas require tiled decoding beyond a single full-plane Uint16Array.
  const LIMITS=Object.freeze({
    maxDirectSensorPixels:250_000_000,
    maxRetainedLinearRgbBytes:512*1024*1024,
  });
  const unsupported=reason=>{throw Object.assign(Error('Scene RAW unsupported: '+reason),{code:'SCENE_RAW_UNSUPPORTED'});};
  const det3=m=>m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1])-m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0])+m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]);
  function cfa(filters,x,y){const c=(filters>>>((((y<<1)&14)+(x&1))<<1))&3;return c===3?1:c;}
  function isBayerFilters(filters){
    if(!Number.isInteger(filters)||filters<=1000||filters>0xffffffff)return false;
    const f=filters>>>0;
    const phase=[0,1,2,3].map(i=>cfa(f,i&1,i>>1)),red=phase.indexOf(0);
    if(red<0||phase.indexOf(2)!==(red^3)||phase.filter(c=>c===1).length!==2)return false;
    for(let y=0;y<8;y++)for(let x=0;x<2;x++)if(cfa(f,x,y)!==cfa(f,x,y%2))return false;
    return true;
  }
  function isNativeBayer(meta,{requireGeometry=false,requirePitch=false,requireExplicitFlip=false}={}){
    if(!meta||typeof meta!=='object')return false;
    const explicitFlip=requireExplicitFlip||requireGeometry;
    const flip=explicitFlip?meta.flip:(meta.flip??0);
    if(!Number.isInteger(flip)||flip<0||flip>7)return false;
    if(meta.colors!==3||meta.is_foveon||meta.bridge)return false;
    if(!isBayerFilters(meta.filters))return false;
    const rw=meta.raw_width,rh=meta.raw_height,w=meta.width,h=meta.height;
    if(requireGeometry||rw!==undefined||rh!==undefined||w!==undefined||h!==undefined){
      if(![rw,rh,w,h].every(Number.isSafeInteger)||rw<16||rh<16||w<16||h<16||rw*rh>LIMITS.maxDirectSensorPixels)return false;
      const left=meta.left_margin??0,top=meta.top_margin??0;
      if(![left,top].every(Number.isSafeInteger)||left<0||top<0)return false;
      const fitsDirect=left+w<=rw&&top+h<=rh;
      const fitsSwapped=!requireGeometry&&flip>=4&&left+h<=rw&&top+w<=rh;
      if(!fitsDirect&&!fitsSwapped)return false;
    }
    if(requirePitch){
      if(meta.raw_pitch!==rw*2)return false;
    }else if(meta.raw_pitch&&meta.raw_pitch!==rw*2){
      return false;
    }
    return true;
  }
  // The bundled wrapper omits NoiseProfile. Inspect only bounded TIFF IFDs
  // and their SubIFDs for DNG tag 51041 (DOUBLE pairs in color-plane order).
  function noiseTag(bytes){
    if(bytes.byteLength<8)return;
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),le=view.getUint16(0)===0x4949;
    const u16=i=>view.getUint16(i,le),u32=i=>view.getUint32(i,le);
    if((!le&&u16(0)!==0x4d4d)||u16(2)!==42)return;
    const offsets=[u32(4)],seen=new Set();
    while(offsets.length&&seen.size<32){
      const pos=offsets.pop();
      if(!pos||seen.has(pos)||pos+2>bytes.length)continue;
      seen.add(pos);
      const end=pos+2+12*u16(pos);
      if(end+4>bytes.length)continue;
      offsets.push(u32(end));
      for(let i=pos+2;i<end;i+=12){
        const tag=u16(i),type=u16(i+2),count=u32(i+4),start=u32(i+8);
        if(tag===51041&&type===12&&[2,6,8].includes(count)&&start+8*count<=bytes.length)
          return Array.from({length:count},(_,j)=>view.getFloat64(start+j*8,le));
        if(tag===330&&[4,13].includes(type)&&count<=32&&offsets.length<64){
          if(count===1)offsets.push(start);
          else if(start+4*count<=bytes.length)for(let j=0;j<count;j++)offsets.push(u32(start+4*j));
        }
      }
    }
  }
  // Work identities use upright dimensions. Transform the mosaic and its
  // active rectangle together so sensor packing and delta replay agree.
  function orient(packet,metadata){
    const flip=metadata.flip??0;
    if(!flip||flip===3)return {packet,metadata};
    const p=prepare(packet,metadata),swap=flip>=4;
    const {raw_width:rw,raw_height:rh,left_margin:left,top_margin:top,width:w,height:h}=packet;
    const raw_width=swap?rh:rw,raw_height=swap?rw:rh;
    const mx=flip&1?rw-w-left:left,my=flip&2?rh-h-top:top;
    const geometry={raw_width,raw_height,width:swap?h:w,height:swap?w:h,left_margin:swap?my:mx,top_margin:swap?mx:my};
    const data=new Uint16Array(packet.data.length);
    for(let y=0;y<rh;y++){
      const dy=flip&2?rh-1-y:y;
      let dst=(swap?dy:dy*rw)+(flip&1?(rw-1)*(swap?rh:1):0);
      const step=(flip&1?-1:1)*(swap?rh:1);
      for(let x=0;x<rw;x++,dst+=step)data[dst]=packet.data[y*rw+x];
    }
    let filters=0;
    for(let y=0;y<8;y++)for(let x=0;x<2;x++){
      const sx=swap?y:x,sy=swap?x:y;
      filters|=cfa(p.filters,flip&1?w-1-sx:sx,flip&2?h-1-sy:sy)<<(4*y+2*x);
    }
    const black=p.black.slice(),white=p.white.slice(),mul=asShot(metadata.color_data);
    if(swap){
      [black[1],black[3]]=[black[3],black[1]];
      [white[1],white[3]]=[white[3],white[1]];
      if(mul[3])[mul[1],mul[3]]=[mul[3],mul[1]];
    }
    return {packet:{...geometry,data},metadata:{...metadata,...geometry,raw_pitch:raw_width*2,
      flip:0,filters:filters>>>0,color_data:{...metadata.color_data,black:0,cblack:black,cam_mul:mul,...(white.some(v=>v!==white[0])?{maximum:white}:{})}}};
  }
  function unpack(raw,bytes,{forDelta=true}={}){
    const preMeta=raw.metadata(true);
    const xtrans=preMeta?.filters===9,linear=preMeta?.filters===0&&preMeta?.colors===3&&!preMeta?.is_foveon;
    if(!xtrans&&!linear){
      const packet=raw.rawImageData();
      const metadata=raw.metadata(true);
      metadata.asShotWb=asShot(metadata.color_data);
      if(metadata.dng_version)metadata.dngNoiseProfile??=metadata.color_data?.dngNoiseProfile??noiseTag(bytes);
      // Regular development already rotates quarter turns after demosaicing.
      // Keep that path bit-exact unless an upright delta is being produced/replayed.
      if(!forDelta&&[5,6].includes(metadata.flip))return {packet,metadata};
      return orient(packet,metadata);
    }
    // Skip wasted rawImageData() for X-Trans (filters===9) and LinearRaw (filters===0).
    // Ask LibRaw 0.22.1 (Markesteijn 3-pass for X-Trans, direct unpack for LJPEG LinearRaw)
    // for 16-bit linear camera RGB without WB, rotation, tone curve or auto brightness.
    preMeta.asShotWb=asShot(preMeta.color_data);
    if(preMeta.dng_version)preMeta.dngNoiseProfile??=preMeta.color_data?.dngNoiseProfile??noiseTag(bytes);
    if(typeof raw.imageData!=='function')unsupported('linear RGB decoder unavailable');
    raw.open(bytes,{outputBps:16,outputColor:0,userFlip:0,userQual:3,gamm:[1,1,0,0,0,0],
      userMul:[1,1,1,1],noAutoBright:1,adjustMaximumThr:0,useCameraWb:0,useAutoWb:0});
    const rgb=raw.imageData();
    const w=rgb?.width,h=rgb?.height;
    if(!(rgb?.data instanceof Uint16Array)||!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<16||h<16||w*h>LIMITS.maxDirectSensorPixels||rgb.data.length!==w*h*3)unsupported('expected 16-bit linear RGB');
    const geometry={width:w,height:h,raw_width:w,raw_height:h,left_margin:0,top_margin:0};
    if(!forDelta){
      // Direct 3-channel linear camera RGB -> DWG path (no fake RGGB re-mosaic or 2nd demosaic).
      const bridge=xtrans?'xtrans-linear-rgb-v2':'linear-raw-rgb-v2';
      const inputContract=xtrans?'xtrans-markesteijn3-cam-rgb16-v2':(preMeta.dng_version?'linear-dng-ljpeg-cam-rgb16-v2':'linear-raw-cam-rgb16-v2');
      const packet={...geometry,colors:3,linearRgb:true,data:rgb.data};
      const metadata={...preMeta,...geometry,raw_pitch:w*6,flip:preMeta.flip??0,filters:preMeta.filters,colors:3,
        bridge,inputContract,
        color_data:{...preMeta.color_data,black:0,cblack:[],maximum:65535,raw_bps:preMeta.color_data?.raw_bps||16}};
      return {packet,metadata};
    }
    // AINR delta generation/replay requires a 2x2 Bayer basis.
    const data=new Uint16Array(w*h);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=y*w+x;
      data[i]=rgb.data[3*i+(x&1)+(y&1)];
    }
    const packet={...geometry,data};
    return orient(packet,{...preMeta,...geometry,raw_pitch:2*w,filters:0x94949494,colors:3,
      bridge:xtrans?'xtrans-linear-rgb-rggb-v1':preMeta.dng_version?'linear-dng-rggb-v1':'linear-raw-rggb-v1',
      color_data:{...preMeta.color_data,black:0,cblack:[],maximum:65535,raw_bps:16}});
  }
  const positive=v=>Number.isFinite(v)&&v>0;
  function asShot(c){
    for(const values of [c?.cam_mul,c?.pre_mul]){
      if(values?.length>=3&&[values[0],values[1],values[2]].every(positive))
        return [values[0],values[1],values[2],positive(values[3])?values[3]:0];
    }
    return [1,1,1,1];
  }
  const slug=v=>String(v||'unknown').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'unknown';
  function prepareLinearRgb(packet,meta,{sourceDevelop}={}){
    const sourceWB=W.normalize(sourceDevelop),flip=meta.flip??0;
    if(meta.colors!==3||!Number.isInteger(flip)||flip<0||flip>7||meta.is_foveon)unsupported('colors / orientation');
    const w=packet?.width,h=packet?.height,swap=flip>=4;
    const dimensions=(meta.width===w&&meta.height===h)||(swap&&meta.width===h&&meta.height===w);
    if(!(packet?.data instanceof Uint16Array)||packet.colors!==3||![w,h,packet.raw_width,packet.raw_height,packet.left_margin,packet.top_margin].every(Number.isSafeInteger)||w<16||h<16||w*h>LIMITS.maxDirectSensorPixels||packet.left_margin<0||packet.top_margin<0||packet.left_margin+w>packet.raw_width||packet.top_margin+h>packet.raw_height||packet.data.length!==packet.raw_width*packet.raw_height*3||!dimensions)unsupported('linear RGB packet geometry');
    const c=meta.color_data||{};
    const black=[0,0,0,0],white=[65535,65535,65535,65535];
    const mul=asShot(c),rgbMul=mul.slice(0,3);
    if(!rgbMul.every(positive))unsupported('white balance gains');
    const minimum=Math.min(...rgbMul);
    const asShotGains=[rgbMul[0]/minimum,rgbMul[1]/minimum,rgbMul[2]/minimum,rgbMul[1]/minimum];
    if(!asShotGains.slice(0,3).every(v=>Number.isFinite(v)&&v>0&&v<=1024))unsupported('white balance gains');
    const manual=W.gains(sourceWB);
    if(manual&&!manual.slice(0,3).every(v=>Number.isFinite(v)&&v>0&&v<=1024))unsupported('white balance gains');
    const wb=manual||asShotGains;
    const camera=c.rgb_cam?.map(r=>Array.from(r).slice(0,3));
    if(!camera||camera.length!==3||camera.some(r=>r.length!==3||!r.every(Number.isFinite))||
       camera.every(row=>row.every(v=>v===0))||Math.abs(det3(camera))<1e-9)unsupported('camera matrix');
    const cameraToDWG=S.multiply(S.matrix('srgb','dwg'),camera),cameraXYZ=S.multiply(S.xyz.srgb,camera),whiteD65=[.9504559270516717,1,1.0890577507598784];
    const labMatrix=cameraXYZ.map((r,i)=>r.map(v=>v/whiteD65[i]));
    const name=slug(meta.camera_make)+'-'+slug(meta.camera_model);
    const bridge=meta.bridge||(meta.filters===9?'xtrans-linear-rgb-v2':'linear-raw-rgb-v2');
    const profile={id:name+'-rgb-cam',version:bridge};
    const normalization={black:'libraw-subtracted-once',white:'libraw-u16-fullscale',wb:manual?'source-camera-gains/min-positive':'cam_mul/min-positive',wbMinimum:manual?Math.min(...sourceWB.whiteBalance.gains):minimum,coefficientVersion:S.coefficientVersion,bridge,...(meta.inputContract?{inputContract:meta.inputContract}:{})};
    return {width:w,height:h,...(flip?{flip}:{}),filters:meta.filters>>>0,linearRgb:true,black,white,wb,camera,cameraToDWG,labMatrix,profile,normalization,active:{left:packet.left_margin,top:packet.top_margin,rawWidth:packet.raw_width}};
  }
  function prepare(packet,meta,{sourceDevelop}={}){
    if(packet?.linearRgb)return prepareLinearRgb(packet,meta,{sourceDevelop});
    const sourceWB=W.normalize(sourceDevelop),flip=meta.flip??0;
    if(meta.colors!==3||!Number.isInteger(flip)||flip<0||flip>7||meta.is_foveon)unsupported('colors / orientation');
    const w=packet?.width,h=packet?.height,swap=flip>=4;
    const dimensions=(meta.width===w&&meta.height===h)||(swap&&meta.width===h&&meta.height===w);
    if(!(packet?.data instanceof Uint16Array)||![w,h,packet.raw_width,packet.raw_height,packet.left_margin,packet.top_margin].every(Number.isSafeInteger)||w<16||h<16||w*h>LIMITS.maxDirectSensorPixels||packet.left_margin<0||packet.top_margin<0||packet.left_margin+w>packet.raw_width||packet.top_margin+h>packet.raw_height||packet.data.length!==packet.raw_width*packet.raw_height||meta.raw_pitch!==packet.raw_width*2||!dimensions)unsupported('packet stride / active margins / dimensions');
    if(['raw_width','raw_height','left_margin','top_margin'].some(k=>meta[k]!==packet[k]))unsupported('packet and metadata geometry mismatch');
    const filters=meta.filters>>>0;if(filters<=1000)unsupported('CFA requires a linear RGB bridge');
    const phase=[0,1,2,3].map(i=>cfa(filters,i&1,i>>1)),red=phase.indexOf(0);
    if(red<0||phase.indexOf(2)!==(red^3)||phase.filter(c=>c===1).length!==2)unsupported('non-Bayer CFA');
    for(let y=0;y<8;y++)for(let x=0;x<2;x++)if(cfa(filters,x,y)!==cfa(filters,x,y%2))unsupported('CFA periodicity');
    phase[red^2]=3; // Green on the blue row is G2, including when filters encodes both as 1.
    const c=meta.color_data||{},cb=c.cblack||[],rows=cb[4]??0,cols=cb[5]??0;
    const black=[0,1,2,3].map(i=>(c.black??0)+(cb.length>=4?cb[i]:0));
    if(rows||cols){
      if(![1,2].includes(rows)||![1,2].includes(cols)||cb.length<6+rows*cols)unsupported('black pattern');
      phase.forEach((channel,i)=>black[channel]+=cb[6+((i>>1)%rows)*cols+(i&1)%cols]);
    }
    if(!black.every(v=>Number.isSafeInteger(v)&&v>=0))unsupported('black levels');
    const usable=v=>Number.isSafeInteger(v)&&v>Math.max(...black)&&v<=65535;
    const linear=typeof c.linear_max==='number'?c.linear_max:Array.from(c.linear_max||[]).find(usable);
    const maximum=usable(c.maximum)?c.maximum:usable(c.maximum?.[0])?c.maximum[0]:usable(linear)?linear:0;
    const bits=c.raw_bps||Math.max(8,Math.ceil(Math.log2(maximum+1)));
    if(!Number.isInteger(bits)||bits<8||bits>16||(!c.raw_bps&&!maximum))unsupported('source bit depth');
    const levels=usable(c.maximum)?null:c.maximum?.length?c.maximum:c.linear_max;
    const white=levels?.length>=3&&[0,1,2].every(i=>usable(levels[i]))
      ?[levels[0],levels[1],levels[2],usable(levels[3])?levels[3]:levels[1]]
      :Array(4).fill(maximum||2**bits-1);
    if(!usable(white[0]))unsupported('white level');
    const mul=asShot(c);if(!mul[3])mul[3]=mul[1];
    const minimum=Math.min(...mul),manual=W.gains(sourceWB),wb=manual||mul.map(v=>v/minimum);
    let camera=c.rgb_cam?.map(r=>Array.from(r).slice(0,3));
    if(camera&&(camera.length!==3||camera.some(r=>r.length!==3||!r.every(Number.isFinite))))unsupported('camera matrix');
    if(!camera||camera.every(row=>row.every(v=>v===0)))camera=[[1,0,0],[0,1,0],[0,0,1]];
    const cameraToDWG=S.multiply(S.matrix('srgb','dwg'),camera),cameraXYZ=S.multiply(S.xyz.srgb,camera),whiteD65=[.9504559270516717,1,1.0890577507598784];
    const labMatrix=cameraXYZ.map((r,i)=>r.map(v=>v/whiteD65[i]));
    const name=slug(meta.camera_make)+'-'+slug(meta.camera_model),sony=name==='sony-ilce-6600';
    const profile={id:sony?'sony-ilce6600-rgb-cam':name+'-rgb-cam',version:sony?profileVersion:'float-ahd-local-highlight-v7'};
    const normalization={black:rows?'global-plus-channel-plus-pattern':'global-plus-channel-once',white:usable(c.maximum)||usable(c.maximum?.[0])?'metadata.maximum':maximum?'metadata.linear_max':'bit-depth',wb:manual?'source-camera-gains/min-positive':'cam_mul/min-positive',wbMinimum:manual?Math.min(...sourceWB.whiteBalance.gains):minimum,coefficientVersion:S.coefficientVersion};
    if(meta.bridge)normalization.bridge=meta.bridge;
    return {width:w,height:h,...(flip?{flip}:{}),filters,black,white,wb,camera,cameraToDWG,labMatrix,profile,normalization,active:{left:packet.left_margin,top:packet.top_margin,rawWidth:packet.raw_width}};
  }
  function packActive(packet,profile){
    const w=profile.width,h=profile.height,count=w*h;
    if(profile.active.left===0&&profile.active.top===0&&profile.active.rawWidth===w&&
       (count&1)===0&&packet.data.length>=count&&(packet.data.byteOffset&3)===0){
      return packet.data.length===count?packet.data:packet.data.subarray(0,count);
    }
    const out=new Uint16Array(Math.ceil(count/2)*2);
    for(let y=0;y<h;y++){const offset=(y+profile.active.top)*profile.active.rawWidth+profile.active.left;out.set(packet.data.subarray(offset,offset+w),y*w);}
    return out;
  }
  // Legacy CPU reference API for diagnostics. Production uses the two GPU passes.
  function highlightBand(p){
    return 2**(Math.ceil(Math.log2(p.white[0]+1))-5);
  }
  function recover(packet,p,options={}){
    const result=recoverHighlights(packet,p,options);
    // The RGB shader addresses both greens as channel 1. Apply the exact
    // difference in its additive f32 plane, leaving the stored sensor intact.
    const {black,white,wb,width:w,height:h}=p;
    const gain=wb[3]/wb[1],normalized=packet.normalized;
    if(gain===1&&(normalized||black[3]===black[1]&&white[3]===white[1]))return result;
    // On asymmetric G2 sensors the plane also carries calibration, which
    // must not be zeroed by a highlight-only replay.
    result.tiles=null;
    // The mixed calibration plane no longer represents missing signal alone.
    result.missingGreen=null;
    const correction=result.correction??=new Float32Array(w*h);
    const phase=[0,1,2,3].find(i=>cfa(p.filters,i&1,i>>1)===0)^2;
    for(let y=phase>>1;y<h;y+=2){
      options.check?.();
      const row=(p.active.top+y)*p.active.rawWidth+p.active.left;
      for(let x=phase&1;x<w;x+=2){
        const i=y*w+x,v=packet.data[row+x];
        const shader=normalized?normalized[i]:(v-black[1])/(white[1]-black[1]);
        const signal=normalized?normalized[i]:(v-black[3])/(white[3]-black[3]);
        correction[i]=(signal+correction[i])*gain-shader;
      }
    }
    return result;
  }
  function smooth(lo,hi,v){
    const t=Math.max(0,Math.min(1,(v-lo)/(hi-lo)));
    return t*t*(3-2*t);
  }
  // A shoulder sample needs supporting evidence of actual clipping. The
  // second threshold also prevents isolated bright texture from losing colour.
  const clipStart=.965,clipFull=.997,clipEvidence=.996;
  function recoverHighlights(packet,p,{check=()=>{}}={}){
    const {width:w,height:h,white,black,wb,filters}=p,raw=packet.data;
    const stride=p.active.rawWidth,offset=p.active.top*stride+p.active.left;
    const stats={version:S.rawRecoveryVersion,pixels:w*h,candidates:0,nearWhite:0,adjustedSamples:0,workingBytes:0};
    const phase=[0,1,2,3].map(i=>cfa(filters,i&1,i>>1));
    phase[phase.indexOf(0)^2]=3;
    const span=white.map((v,c)=>v-black[c]),band=highlightBand(p);
    const threshold=Math.min(...white.map((v,c)=>Math.min(v-band,black[c]+clipStart*span[c]))),peak=Math.max(...wb);
    const channel=(x,y)=>phase[2*(y&1)+(x&1)];
    const signal=(x,y,c)=>(raw[offset+y*stride+x]-black[c])/span[c];
    const measured=q=>q>=clipFull?1:q+(1-q)*smooth(clipStart,clipFull,q);
    const sum=[0,0,0],count=[0,0,0],border=[0,0,0],mass=[0,0,0],first=[0,0,0];
    function opposed(x,y,c){
      sum.fill(0);count.fill(0);
      for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++){
        for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++){
          const k=channel(u,v),j=k===3?1:k;
          if(j===c)continue;
          sum[j]+=Math.max(0,measured(signal(u,v,k)))*wb[k];count[j]++;
        }
      }
      const a=c===0?1:0,b=c===2?1:2;
      return ((Math.cbrt(sum[a]/count[a])+Math.cbrt(sum[b]/count[b]))*.5)**3;
    }
    // Accumulate unclipped neighbours along the one-site mask dilation.
    let correction=null;
    for(let y=0;y<h;y++){
      if(!(y&31))check();
      for(let x=0,row=offset+y*stride;x<w;x++){
        if(raw[row+x]<threshold)continue;
        const k=channel(x,y),q=signal(x,y,k);
        if(raw[row+x]>=white[k]-band)stats.nearWhite++;
        if(q<clipEvidence)continue;
        stats.candidates++;
        // A lower-gain colour clipping first alongside green is evidence
        // against interpreting the WB gain difference as scene chroma.
        if(k===0||k===2){
          opposed(x,y,k);
          const other=2-k;
          if(sum[1]/count[1]>.99*wb[1]&&sum[other]/count[other]<.95*wb[other])first[k]++;
        }
        for(let v=Math.max(0,y-1);v<=Math.min(h-1,y+1);v++){
          for(let u=Math.max(0,x-1);u<=Math.min(w-1,x+1);u++){
            const j=channel(u,v),z=signal(u,v,j);
            if(z<=.2||z>=clipStart)continue;
            const c=j===3?1:j;
            // Weight by contact length with the clipped region.
            border[c]+=z*wb[j]-opposed(u,v,c);mass[c]++;
          }
        }
      }
    }
    if(!stats.candidates)return {correction,stats};
    const chroma=border.map((v,i)=>Math.max(-.025,Math.min(.025,v/(mass[i]||1))));
    stats.borderChroma=chroma;
    const donor=wb[0]>wb[2]?0:2,weak=2-donor;
    const neutral=smooth(.95,.99,first[weak]/(first[0]+first[2]+16));
    correction=new Float32Array(w*h);
    function confidence(x,y,q){
      let high=q;
      for(let v=Math.max(0,y-2);v<=Math.min(h-1,y+2)&&high<clipFull;v++)
        for(let u=Math.max(0,x-2);u<=Math.min(w-1,x+2);u++)
          high=Math.max(high,signal(u,v,channel(u,v)));
      return smooth(clipEvidence,clipFull,high);
    }
    for(let y=0;y<h;y++){
      if(!(y&31))check();
      for(let x=0,row=offset+y*stride;x<w;x++){
        if(raw[row+x]<threshold)continue;
        const k=channel(x,y),q=signal(x,y,k);
        if(q<=clipStart)continue;
        const c=k===3?1:k,ref=opposed(x,y,c),gain=wb[k];
        let estimate=Math.min(peak,ref+chroma[c]);
        if(neutral&&c!==donor){
          const support=c===1?smooth(.8,1,sum[weak]/count[weak]/wb[weak]):1;
          estimate+=neutral*support*Math.max(0,Math.min(peak,sum[donor]/count[donor])-estimate);
        }
        correction[y*w+x]=Math.max(0,estimate/gain-measured(q))*smooth(clipStart,clipFull,q)*confidence(x,y,q);
      }
    }
    // Average only the missing signal, never the measured mosaic. Both
    // green phases share a symmetric footprint. Delay writes by its radius
    // so the result is independent of traversal and GPU stripe boundaries.
    const kernel=[1,3,5,7,9,11,12,13,12,11,9,7,5,3,1],radius=7;
    const rows=new Float32Array(w*(radius+1));
    // AHD can propagate a correction farther than the sensor gate. Mark
    // only the blocks which need an uncorrected direction decision nearby.
    const columns=Math.ceil(w/16),tiles=new Uint8Array(columns*Math.ceil(h/8));
    stats.workingBytes=rows.byteLength+tiles.byteLength;
    for(let y=0;y<h+radius;y++){
      if(!(y&31))check();
      const line=(y%(radius+1))*w;
      if(y<h)for(let x=0;x<w;x++){
        const i=y*w+x;
        rows[line+x]=0;
        if(raw[offset+y*stride+x]<threshold)continue;
        const k=channel(x,y),q=signal(x,y,k);
        if(q<=clipStart)continue;
        const support=confidence(x,y,q);
        if(!support)continue;
        let delta=measured(q)-q;
        if(correction[i]>0){
          let total=0,n=0;
          for(let v=Math.max(0,y-radius);v<=Math.min(h-1,y+radius);v++){
            for(let u=Math.max(0,x-radius);u<=Math.min(w-1,x+radius);u++){
              const j=channel(u,v);
              if(j!==k&&!(j%2&&k%2))continue;
              // The centre contributes, so the positive support is never empty.
              // An intact neighbour has no estimate of the missing signal.
              const lift=correction[v*w+u];
              if(lift<=0)continue;
              const weight=kernel[v-y+radius]*kernel[u-x+radius];
              total+=weight*lift*wb[j];n+=weight;
            }
          }
          let lift=total/n;
          if(k%2){
            // At a warm edge the interior can have much more blue than
            // the local donors. Do not borrow that excess as green.
            // Allow some averaging where the same green phase is on
            // the shoulder throughout, tapering to the local estimate
            // when any of the four neighbours leaves the shoulder.
            let floor=q;
            if(x>=2)floor=Math.min(floor,signal(x-2,y,k));
            if(x+2<w)floor=Math.min(floor,signal(x+2,y,k));
            if(y>=2)floor=Math.min(floor,signal(x,y-2,k));
            if(y+2<h)floor=Math.min(floor,signal(x,y+2,k));
            lift=Math.min(lift,wb[k]*(correction[i]+.12*smooth(.7,.95,floor)*smooth(0,.3,correction[i])));
            // Similar R/B donors constrain a neutral light more tightly
            // than the frame-wide border colour. Keep the local estimate
            // from falling below that light on a curved bokeh edge.
            const ref=opposed(x,y,1),red=sum[0]/count[0],blue=sum[2]/count[2];
            const agreement=smooth(.6,.9,Math.min(red,blue)/Math.max(red,blue));
            lift+=agreement*Math.max(0,ref-measured(q)*wb[k]-lift);
          }
          delta+=Math.min(peak/wb[k]-measured(q),lift/wb[k])*smooth(clipStart,clipFull,q);
        }
        rows[line+x]=delta*support;
        if(delta){stats.adjustedSamples++;tiles[(y>>3)*columns+(x>>4)]=1;}
      }
      if(y>=radius){
        const start=((y-radius)%(radius+1))*w;
        correction.set(rows.subarray(start,start+w),(y-radius)*w);
      }
    }
    // Where both greens clipped below the two WB-adjusted colour samples,
    // averaging the missing signal across a bright edge can underestimate
    // green. Measure that shortfall against the local opposing pair.
    const red=phase.indexOf(0);
    function missingGreen(x,y){
      if((x|1)>=w||(y|1)>=h)return 0;
      const rx=(x&~1)+(red&1),ry=(y&~1)+(red>>1),bx=rx^1,by=ry^1;
      const r=signal(rx,ry,0),b=signal(bx,by,2),g1=signal(bx,ry,1),g2=signal(rx,by,3);
      const green=Math.max(g1*wb[1],g2*wb[3]),other=Math.min(r*wb[0],b*wb[2]);
      if(green>=other)return 0;
      const recovered=Math.min((g1+correction[ry*w+bx])*wb[1],(g2+correction[by*w+rx])*wb[3]);
      const expected=(measured(r)*wb[0]+measured(b)*wb[2])*.5;
      return smooth(.7,.96,Math.min(r,b,g1,g2))*smooth(0,.1,other-green)*smooth(.025,.08,expected-recovered);
    }
    return {correction,stats,tiles,missingGreen,confidence};
  }
  // Move along the green axis at constant Y and constant linear sRGB R-B.
  // A white-point threshold must never set the colour of the disc.
  const toRGB=S.matrix('dwg','srgb'),greenAxis=S.matrix('srgb','dwg').map(row=>row[1]-S.xyz.srgb[1][1]);
  function finishHighlights(packet,p,{stats,tiles,missingGreen,confidence},rgba,top,rows){
    if(!stats.candidates)return;
    const {width:w,height:h}=p,columns=Math.ceil(w/16);
    const [dr,dg,db]=greenAxis;
    // Expand the sparse recovery tiles to include the 5x5 sensor gate.
    for(let y0=top;y0<top+rows;y0=(y0|7)+1)for(let x0=0;x0<w;x0+=16){
      const endY=Math.min(top+rows,(y0|7)+1),endX=Math.min(w,x0+16);
      if(tiles){
        let hit=false;
        for(let v=Math.max(0,y0-2)>>3;v<=Math.min(h-1,endY+1)>>3&&!hit;v++)
          for(let u=Math.max(0,x0-2)>>4;u<=Math.min(w-1,endX+1)>>4;u++)
            if(tiles[v*columns+u]){hit=true;break;}
        if(!hit)continue;
      }
      for(let y=y0;y<endY;y++)for(let x=x0;x<endX;x++){
        const support=confidence(x,y,0);
        if(!support)continue;
        const j=((y-top)*w+x)*4,r=rgba[j],g=rgba[j+1],b=rgba[j+2];
        const [R,G,B]=S.transform([r,g,b],toRGB);
        // Residual magenta can appear on either side of the DWG matrix.
        let lift=Math.max(0,Math.min(R,B)-G,Math.min((r-g)/(dg-dr),(b-g)/(dg-db)));
        // Complete the sensor estimate only for a measured green deficit.
        // The projection enforces G >= 0.9 * mean(R,B) at full support.
        if(missingGreen&&g<.45*(r+b))
          lift=Math.max(lift,missingGreen(x,y)*(.45*(r+b)-g)/(dg-.45*(dr+db)));
        if(lift<=0)continue;
        lift*=support;
        rgba[j]+=dr*lift;rgba[j+1]+=dg*lift;rgba[j+2]+=db*lift;
      }
    }
  }
  return {LIMITS,unpack,asShot,prepare,prepareLinearRgb,packActive,cfa,isBayerFilters,isNativeBayer,profileVersion,recover,finishHighlights};
});
