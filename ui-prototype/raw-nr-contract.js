(function(root,factory){const api=factory(root);root.RawNRContract=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(root){
  'use strict';
  const version='raw-nr-contract-v1',normalizationVersion='sensor-clip-rgbg-sigma3.1-v1',paddingVersion='sensor-odd-reflect101-packed-symmetric4-v1',tilingVersion='whole-packet-v1';
  const modelId='nonlocal-matchfilter/rawnoise_25_15_9nbr',weightHash='b31bc8e21022389b0b209a9d1e6649485ed4dacc552b7ea04612df5f7515fcf2',channels=Object.freeze(['R','G1','B','G2']);
  const fail=(code,message)=>Object.assign(Error(message),{code});
  function reflect(i,n){if(!Number.isSafeInteger(i)||!Number.isSafeInteger(n)||n<2)throw fail('NR_PADDING','Reflect requires integer coordinates and axis length >=2');const period=2*(n-1),j=((i%period)+period)%period;return j<n?j:period-j;}
  function padding(height,width){const y=(4-height%4)%4,x=(4-width%4)%4,p={left:Math.floor(x/2),right:x-Math.floor(x/2),top:Math.floor(y/2),bottom:y-Math.floor(y/2)};if(![height,width].every(n=>Number.isSafeInteger(n)&&n>0)||p.left>=width||p.right>=width||p.top>=height||p.bottom>=height)throw fail('NR_PADDING','Official symmetric reflect padding is undefined for this shape');return p;}
  function profileFor(catalog,camera){
    const profiles=typeof module==='object'&&module.exports?require('./raw-nr-profiles.js'):root.RawNRProfiles;
    return profiles.resolve(catalog??profiles,camera);
  }
  function describe(input){
    const {rawWidth,rawHeight,stride,active,cfa,black,white}=input;
    if(input.format!=='sensor-bayer-u16-v1'||input.wbApplied!==false||!(input.data instanceof Uint16Array)||![rawWidth,rawHeight,stride,active?.x,active?.y,active?.width,active?.height].every(Number.isSafeInteger)||stride<rawWidth||rawWidth<2||rawHeight<2||input.data.length!==stride*rawHeight||active.x<0||active.y<0||active.width<3||active.height<3||active.x+active.width>rawWidth||active.y+active.height>rawHeight)throw fail('NR_SENSOR_LAYOUT','Expected immutable native u16 sensor with explicit active area and no WB');
    if(cfa?.originSpace!=='sensor'||![cfa.originX,cfa.originY].every(Number.isSafeInteger)||!Array.isArray(cfa.pattern)||cfa.pattern.length!==4||channels.some(c=>cfa.pattern.filter(x=>x===c).length!==1))throw fail('NR_CFA_UNSUPPORTED','Explicit native R/G1/B/G2 phase is required');
    const r=cfa.pattern.indexOf('R'),b=cfa.pattern.indexOf('B');if((r^3)!==b||(cfa.pattern.indexOf('G1')>>1)!==(r>>1)||(cfa.pattern.indexOf('G2')>>1)!==(b>>1))throw fail('NR_CFA_UNSUPPORTED','Bayer diagonal and Gr/Gb labels must agree');
    if(!Array.isArray(black)||!Array.isArray(white)||black.length!==4||white.length!==4||!black.every((v,i)=>Number.isFinite(v)&&v>=0&&Number.isFinite(white[i])&&white[i]>v&&white[i]<=65535))throw fail('NR_LEVELS','Explicit RGBG black/white levels required');
    if(typeof input.sourceId!=='string'||!input.sourceId||!Number.isSafeInteger(input.sensorGeneration)||input.sensorGeneration<1||!/^[a-f0-9]{64}$/.test(input.sourceHash||''))throw fail('NR_IDENTITY','Immutable sensor identity/generation/hash required');
    const parity=v=>(v%2+2)%2,localPattern=Array.from({length:4},(_,i)=>cfa.pattern[parity(active.y+(i>>1)-cfa.originY)*2+parity(active.x+(i&1)-cfa.originX)]);
    const packedWidth=Math.ceil(active.width/2),packedHeight=Math.ceil(active.height/2);
    return Object.freeze({active:Object.freeze({x:active.x,y:active.y,width:active.width,height:active.height}),rawWidth,rawHeight,stride,cfa:Object.freeze({originSpace:cfa.originSpace,originX:cfa.originX,originY:cfa.originY,pattern:Object.freeze(cfa.pattern.slice())}),localPattern:Object.freeze(localPattern),black:Object.freeze(black.slice()),white:Object.freeze(white.slice()),packedWidth,packedHeight,modelPadding:Object.freeze(padding(packedHeight,packedWidth)),nativePadding:Object.freeze({right:active.width%2,bottom:active.height%2}),normalizationVersion,paddingVersion});
  }
  function prepare(input,request={enabled:false},catalog,{byteBudget}={}){
    if(!request||typeof request!=='object'||request.version!==undefined&&request.version!==version||request.enabled!==undefined&&typeof request.enabled!=='boolean')throw fail('NR_RECIPE','Unknown or malformed NR request');
    if(request.enabled===false||request.strength===0)return Object.freeze({bypass:true,source:input});
    if(request.version!==version||!Number.isFinite(request.strength)||request.strength<=0||request.strength>200||request.modelId!==undefined&&request.modelId!==modelId||request.weightHash!==undefined&&request.weightHash!==weightHash)throw fail('NR_RECIPE','Unknown or invalid active NR recipe');
    if(request.tilingVersion!==undefined&&request.tilingVersion!==tilingVersion)throw fail('NR_TILING_UNSUPPORTED','A validated tiled assembly contract is not available');
    const d=describe(input),profile=profileFor(catalog,input.camera),pixels=d.packedWidth*d.packedHeight,bytes=pixels*8*4;
    if(!Number.isSafeInteger(byteBudget)||byteBudget<bytes||!Number.isSafeInteger(bytes))throw fail('NR_BUDGET','Caller must reserve the packed tensor byte budget');
    const data=new Float32Array(pixels*8),scale=3.1*(request.strength/100),rawAt=(x,y)=>input.data[(d.active.y+y)*d.stride+d.active.x+x];
    for(let y=0;y<d.packedHeight;y++)for(let x=0;x<d.packedWidth;x++)for(let phase=0;phase<4;phase++){
      const localX=x*2+(phase&1),localY=y*2+(phase>>1),sx=localX<d.active.width?localX:reflect(localX,d.active.width),sy=localY<d.active.height?localY:reflect(localY,d.active.height),c=channels.indexOf(d.localPattern[phase]),i=y*d.packedWidth+x;
      const q=Math.fround((rawAt(sx,sy)-d.black[c])/(d.white[c]-d.black[c]));if(!Number.isFinite(q))throw fail('NR_SIGNAL','Normalized input exceeds finite f32');
      const signal=Math.max(0,Math.min(1,q)),variance=profile.a*signal+profile.b;if(!Number.isFinite(variance)||variance<0)throw fail('NR_SIGMA','Invalid variance; no epsilon/noise-floor substitution');
      const sigma=Math.fround(scale*Math.sqrt(variance));if(!Number.isFinite(sigma))throw fail('NR_SIGMA','Sigma exceeds finite f32');data[c*pixels+i]=signal;data[(c+4)*pixels+i]=sigma;
    }
    const recipe=Object.freeze({version,modelId,weightHash,strength:request.strength,noiseProfileId:profile.id,noiseProfileVersion:profile.version,normalizationVersion,paddingVersion,tilingVersion});
    const fingerprint=JSON.stringify([version,input.sourceId,input.sensorGeneration,input.sourceHash,d.active,d.cfa,d.black,d.white,profile.id,profile.version,profile.make,profile.model,profile.iso,profile.a,profile.b,request.strength,modelId,weightHash,normalizationVersion,paddingVersion,tilingVersion]);
    return Object.freeze({bypass:false,data,shape:Object.freeze([1,8,d.packedHeight,d.packedWidth]),descriptor:d,recipe,profile,fingerprint,domain:'normalized-pre-wb-rgbg-signal-sigma'});
  }
  function pad(packet,{byteBudget}={}){
    if(packet.bypass)throw fail('NR_BYPASS','Bypass must not enter padding');
    if(!Array.isArray(packet.shape)||packet.shape.length!==4||!packet.shape.every(x=>Number.isSafeInteger(x)&&x>0)||packet.shape[0]!==1||packet.shape[1]!==8||!(packet.data instanceof Float32Array)||packet.data.length!==packet.shape.reduce((a,b)=>a*b,1))throw fail('NR_PADDING','Invalid packed NCHW8 input');
    const [n,c,h,w]=packet.shape,p=packet.descriptor.modelPadding,expected=padding(h,w);if(['left','right','top','bottom'].some(k=>p[k]!==expected[k]))throw fail('NR_PADDING','Padding plan mismatch');const oh=h+p.top+p.bottom,ow=w+p.left+p.right,bytes=n*c*oh*ow*4;if(!Number.isSafeInteger(byteBudget)||!Number.isSafeInteger(bytes)||byteBudget<bytes)throw fail('NR_BUDGET','Padded tensor budget missing');
    const data=new Float32Array(n*c*oh*ow);for(let channel=0;channel<n*c;channel++)for(let y=0;y<oh;y++)for(let x=0;x<ow;x++)data[(channel*oh+y)*ow+x]=packet.data[(channel*h+reflect(y-p.top,h))*w+reflect(x-p.left,w)];return {data,shape:[n,c,oh,ow],padding:{...p},version:paddingVersion};
  }
  function unpack(packet,output){
    if(packet.bypass)throw fail('NR_BYPASS','Bypass must not enter unpack');const d=packet.descriptor,p=output.padding==='present'?d.modelPadding:{left:0,right:0,top:0,bottom:0},h=d.packedHeight+p.top+p.bottom,w=d.packedWidth+p.left+p.right;
    if(output.format!=='normalized-rgbg-f32-v1'||output.nrFingerprint!==packet.fingerprint||!['present','removed'].includes(output.padding)||JSON.stringify(output.shape)!==JSON.stringify([1,4,h,w])||!(output.data instanceof Float32Array)||output.data.length!==4*h*w||!output.data.every(Number.isFinite))throw fail('NR_OUTPUT','Matching fingerprint, finite RAW4 output and explicit padding disposition required');
    const data=new Float32Array(d.active.width*d.active.height),range={samples:data.length,min:Infinity,max:-Infinity,belowZero:0,aboveOne:0};
    for(let y=0;y<d.active.height;y++)for(let x=0;x<d.active.width;x++){const c=channels.indexOf(d.localPattern[(y&1)*2+(x&1)]),v=output.data[(c*h+(y>>1)+p.top)*w+(x>>1)+p.left];data[y*d.active.width+x]=v;range.min=Math.min(range.min,v);range.max=Math.max(range.max,v);range.belowZero+=v<0;range.aboveOne+=v>1;}
    return {format:'normalized-bayer-f32-v1',data,width:d.active.width,height:d.active.height,stride:d.active.width,cfa:{pattern:d.localPattern.slice(),originSpace:'active',originX:0,originY:0},sensorOffset:{x:d.active.x,y:d.active.y},normalization:{version:normalizationVersion,inputUnits:'sensor-code',outputUnits:'normalized-linear-sensor',black:d.black.slice(),white:d.white.slice(),blackSubtracted:true,whiteScaled:true,wbApplied:false},nrFingerprint:packet.fingerprint,range};
  }
  return Object.freeze({version,modelId,weightHash,normalizationVersion,paddingVersion,tilingVersion,channels,reflect,padding,profileFor,describe,prepare,pad,unpack});
});
