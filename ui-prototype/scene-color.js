(function(root,factory){
  const E=typeof module==='object'&&module.exports?require('./color-engine.js'):root.AdvancedColorEngine;
  const T=typeof module==='object'&&module.exports?require('./scene-tone.js'):root.SceneTone;
  const B=typeof module==='object'&&module.exports?require('./scene-balance.js'):root.SceneBalance;
  const Q=typeof module==='object'&&module.exports?require('./scene-curves.js'):root.SceneCurves;
  const O=typeof module==='object'&&module.exports?require('./scene-oklab.js'):root.SceneOklab;
  const Wheels=typeof module==='object'&&module.exports?require('./scene-wheels.js'):root.SceneWheels;
  const L=typeof module==='object'&&module.exports?require('./scene-lut.js'):root.SceneLut;
  if(typeof module==='object'&&module.exports){require('./scene-effects.js');require('./scene-optics.js');}
  const api=factory(E,T,B,Q,O,Wheels,L);root.SceneColor=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(globalThis,function(E,T,Balance,Q,Oklab,Wheels,L){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const fx=globalThis.SceneEffects,optics=globalThis.SceneOptics;
  const hasPost=s=>!!fx?.active(s);
  const needsFloat=s=>hasPost(s)||!!s.optics||!!E.pins(s.masks).length;
  const needsFrame=s=>requiresCpu(s)||hasPost(s);
  const model='scene-dwg-v1',coefficientVersion='dwg-d65-official-20261020-v1';
  const xyz={dwg:[[.70062239,.14877482,.10105872],[.27411851,.87363190,-.14775041],[-.09896291,-.13789533,1.32591599]],
    srgb:[[.41239079926595934,.357584339383878,.1804807884018343],[.21263900587151027,.715168678767756,.07219231536073371],[.01933081871559185,.11919477979462598,.9505321522496607]],
    'display-p3':[[.4865709486482162,.26566769316909306,.1982172852343625],[.2289745640697488,.6917385218365064,.079286914093745],[0,.04511338185890264,1.043944368900976]],
    rec2020:[[.6369580483012914,.14461690358620832,.1688809751641721],[.2627002120112671,.6779980715188708,.05930171646986196],[0,.028072693049087428,1.060985057710791]]};
  const fail=(code,message)=>Object.assign(Error(message),{code});
  function inverse(m){const [a,b,c]=m[0],[d,e,f]=m[1],[g,h,i]=m[2],det=a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);return [[e*i-f*h,c*h-b*i,b*f-c*e],[f*g-d*i,a*i-c*g,c*d-a*f],[d*h-e*g,b*g-a*h,a*e-b*d]].map(r=>r.map(v=>v/det));}
  const multiply=(a,b)=>a.map(row=>b[0].map((_,j)=>row.reduce((sum,v,k)=>sum+v*b[k][j],0)));
  function matrix(from,to){if(!xyz[from]||!xyz[to])throw fail('UNSUPPORTED_COLOR_SPACE',t('scene.color.expectedDwgSrgbOrDisplayP3.error', null, 'Expected DWG, sRGB or Display P3'));return multiply(inverse(xyz[to]),xyz[from]);}
  function transform(rgb,m){return m.map(row=>row.reduce((s,v,i)=>s+v*rgb[i],0));}
  const B=Balance.create({dwg:xyz.dwg,inverse,multiply,transform});
  const encode=v=>Math.sign(v)*(Math.abs(v)<=.0031308?12.92*Math.abs(v):1.055*Math.abs(v)**(1/2.4)-.055);
  const decode=v=>Math.sign(v)*(Math.abs(v)<=.04045?Math.abs(v)/12.92:((Math.abs(v)+.055)/1.055)**2.4);
  const O=Oklab.create({matrix,inverse,multiply,decode,curves:Q,wheels:Wheels});
  const f32=Math.fround;
  // Explicit binary16 round-to-nearest-even; Uint16 here is storage, never RAW.
  const roundEven=v=>{const n=Math.floor(v),d=v-n;return n+(d>.5||(d===.5&&(n&1))?1:0);};
  function toHalf(value){
    if(!Number.isFinite(value)||Math.abs(value)>65504)throw fail('HALF_RANGE',t('scene.color.valueNeedsF32Storage.error', null, 'Value needs f32 storage'));
    const sign=value<0||Object.is(value,-0)?0x8000:0,a=Math.abs(value);
    if(a<2**-14)return sign|roundEven(a*2**24);
    let exponent=Math.floor(Math.log2(a)),mantissa=roundEven((a/2**exponent-1)*1024);
    if(mantissa===1024){mantissa=0;exponent++;}return sign|((exponent+15)<<10)|mantissa;
  }
  function fromHalf(value){const sign=value&0x8000?-1:1,e=(value>>10)&31,m=value&1023;if(e===31)throw fail('NONFINITE_SCENE',t('scene.color.nonFiniteHalfValue.error', null, 'Non-finite half value'));return sign*(e?2**(e-15)*(1+m/1024):m*2**-24);}

  function store(data,storage='f16'){
    if(!(data instanceof Float32Array)||!['f16','f32'].includes(storage))throw fail('INVALID_SCENE_STORAGE',t('scene.color.expectedFloat32InputAndF16F32Policy.error', null, 'Expected Float32 input and f16/f32 policy'));
    const out=storage==='f16'?new Uint16Array(data.length):null;
    // Native binary16 stores implement the same round-to-nearest-even rule.
    const native=out&&typeof Float16Array==='function'?new Float16Array(out.buffer):null;
    const bits=out&&!native?new Uint32Array(data.buffer,data.byteOffset,data.length):null;
    let min=Infinity,max=-Infinity,negative=0,aboveOne=0;
    for(let i=0;i<data.length;i++){
      const v=data[i];
      if(!Number.isFinite(v))throw fail('NONFINITE_SCENE',t('scene.color.sceneContainsNanInfinity.error', null, 'Scene contains NaN/Infinity'));
      min=Math.min(min,v);max=Math.max(max,v);
      negative+=v<0;aboveOne+=v>1;
      if(bits){
        const b=bits[i],sign=(b>>>16)&0x8000,e=((b>>>23)&255)-127,m=b&0x7fffff;
        if(e < -25){out[i]=sign;continue;}
        const shift=e < -14 ? -e-1 : 13,mantissa=e < -14 ? m|0x800000 : m;
        const q=mantissa>>>shift,remainder=mantissa&((1<<shift)-1),half=1<<(shift-1);
        const rounded=q+(remainder>half||remainder===half&&(q&1)?1:0);
        out[i]=sign+(e < -14 ? 0 : (e+15)<<10)+rounded;
      }
    }
    const range={samples:data.length,min,max,negative,aboveOne},wide=data.length>0&&(min < -65504||max>65504);
    if(!out||wide)return {data,storage:'f32',storageReason:wide?'half-range-promotion':'requested-f32',range};
    if(native)native.set(data);
    return {data:out,storage:'f16',storageReason:'binary16-rne',range};
  }
  function assertFrame(frame){
    const c=E.processing.frameColor(frame);
    if(c.processingModel!==model)throw fail('SCENE_CONTRACT_REQUIRED',t('scene.color.sceneOperationRequiresADwgSource.error', null, 'Scene operation requires a DWG source'));
    if(!(frame.data instanceof (c.storage==='f16'?Uint16Array:Float32Array))||!['f16','f32'].includes(c.storage)||!Number.isSafeInteger(frame.width)||!Number.isSafeInteger(frame.height)||frame.width<1||frame.height<1||frame.data.length!==frame.width*frame.height*4)throw fail('INVALID_SCENE_FRAME',t('scene.color.sceneRgbaLayoutStorageMismatch.error', null, 'Scene RGBA layout/storage mismatch'));
    if((frame.sourceId!==undefined&&frame.sourceId!==c.sourceId)||((frame.sourceGeneration??frame.generation)!==undefined&&(frame.sourceGeneration??frame.generation)!==c.sourceGeneration))throw fail('STALE_SOURCE',t('scene.color.sceneIdentityMismatch.error', null, 'Scene identity mismatch'));
    sourceDevelopFingerprint(c);sourceStageKey(c);return c;
  }
  function sourceDevelopFingerprint(color){
    if(color.sourceDevelop===undefined&&color.sourceDevelopKey===undefined)return null;
    const WB=typeof module==='object'&&module.exports?require('./scene-source-wb.js'):globalThis.SceneSourceWB;
    if(!WB)throw fail('SCENE_SOURCE_DEVELOP_UNSUPPORTED',t('scene.color.sourceWbModuleIsRequired.error', null, 'Source WB module is required'));
    const value=WB.normalize(color.sourceDevelop),key=value.whiteBalance.mode==='camera-gains'?WB.key(value):undefined;
    if(color.sourceDevelopKey!==key)throw fail('SCENE_SOURCE_DEVELOP_UNSUPPORTED',t('scene.color.sourceWbFingerprintMismatch.error', null, 'Source WB fingerprint mismatch'));return key;
  }
  function sourceStageKey(c){
    if(!Object.hasOwn(c,'sourceStage'))return null;
    const s=c.sourceStage,keys=['version','inputVersion','normalizationVersion','sourceId','sourceGeneration','sourceHash','sensorSha256','normalizedSha256','nrFingerprint'];
    if(!s||Object.keys(s).length!==keys.length||keys.some(k=>!Object.hasOwn(s,k))||s.version!=='scene-normalized-bayer-stage-v1'||s.inputVersion!=='normalized-bayer-f32-v1'||s.normalizationVersion!=='sensor-clip-rgbg-sigma3.1-v1'||s.sourceId!==c.sourceId||s.sourceGeneration!==c.sourceGeneration||['sourceHash','sensorSha256','normalizedSha256'].some(k=>!/^[a-f0-9]{64}$/.test(s[k]))||typeof s.nrFingerprint!=='string'||s.nrFingerprint.length>8192)throw fail('SCENE_SOURCE_STAGE_INVALID',t('scene.color.sourceStage.error', null, 'Unknown or mismatched normalized source stage'));
    let fp;try{fp=JSON.parse(s.nrFingerprint);}catch{throw fail('SCENE_SOURCE_STAGE_INVALID',t('scene.color.invalidNrStageFingerprint.error', null, 'Invalid NR stage fingerprint'));}
    if(!Array.isArray(fp)||fp.length!==21||fp[0]!=='raw-nr-contract-v1'||fp[1]!==s.sourceId||fp[2]!==s.sourceGeneration||fp[3]!==s.sourceHash||fp[18]!==s.normalizationVersion)throw fail('SCENE_SOURCE_STAGE_INVALID',t('scene.color.nrSourceStageIdentityMismatch.error', null, 'NR/source stage identity mismatch'));
    return JSON.stringify(keys.map(k=>s[k]));
  }
  // The persisted Work profile pins camera/decoder compatibility. Version
  // the developed pixels independently so old RAW caches cannot be reused.
  const rawRecoveryVersion='sensor-opposed-highlight-v7';
  function sourceKey(color){const c=E.processing.colorContract(model,color),key=sourceDevelopFingerprint(c),stage=sourceStageKey(c);return JSON.stringify([c.processingModel,c.sourceId,c.sourceGeneration,c.profile.id,c.profile.version,c.decoder.id,c.decoder.version,c.storage,c.storagePolicy??c.storage,coefficientVersion,...(c.decoder.id==='libraw-scene-unpack'?[rawRecoveryVersion]:[]),...(key?[key]:[]),...(stage?[stage]:[])]);}
  const at=(frame,i)=>frame.colorContract.storage==='f16'?fromHalf(frame.data[i]):frame.data[i];
  const spatialKeys=Object.freeze(['texture','clarity','dehaze']);
  const effectScale=Symbol.for('jspe.scene.effectScale');
  const raw=()=>typeof module==='object'&&module.exports?require('./raw-default-profile.js'):globalThis.RawDefaultProfile;
  const profileSpace={xyz,matrix,multiply,inverse,transform,encode,decode};
  const lut=L.create({xyz,inverse,multiply,encode,decode,curves:Q});
  const prepareIoLut=lut.prepare,applyLut=lut.apply;
  function prepareLut(value){
    const domain=value?.colorContract?.domain;
    if(domain&&(JSON.stringify(domain.min)!==JSON.stringify(value.min)||JSON.stringify(domain.max)!==JSON.stringify(value.max)))throw fail('SCENE_LUT_CONTRACT',t('scene.color.lutDomain.error', null, 'LUT metadata domain differs from the executable table domain'));
    return prepareIoLut(value);
  }
  lut.prepare=prepareLut;
  // Compiled settings are ephemeral. Saved settings retain their original
  // values and strength; this is parameter scaling, not output interpolation.
  function effectiveSettings(s){
    const strength=s.effectStrength??100;if(!Number.isFinite(strength)||strength<0||strength>200)throw fail('SCENE_STRENGTH_INVALID',t('scene.color.strength.error', null, '효과 강도는 0~200%입니다.'));
    const amount=strength/100;if(amount===1)return s;
    const out={...s,effectStrength:100,lutMix:(s.lutMix??1)*amount};
    for(const key of E.scalarKeys)out[key]=(s[key]??0)*amount;
    if(s.curves)out.curves=Object.fromEntries(Object.entries(s.curves).map(([key,points])=>[key,key==="hhRange"?points:points.map(p=>{const neutral=Q.keys.includes(key)?p.x:.5;return {...p,y:neutral+(p.y-neutral)*amount};})]));
    if(s.curveWarps)out.curveWarps=s.curveWarps.map(op=>({...op,a:op.a*amount}));
    if(s.curveWarpPrefix){const scaled=Q.scaleWarpPrefix(s.curveWarpPrefix,amount);if(scaled)out.curveWarpPrefix=scaled;else delete out.curveWarpPrefix;}
    if(s.vectorNodes)out.vectorNodes=s.vectorNodes.map(n=>({...n,dH:n.dH*amount,dS:n.dS*amount,dL:n.dL*amount}));
    if(s.wheels)out.wheels=s.wheels.map(w=>w.kind==='linear-dwg-offset-v2'?{...w,rgbOffset:w.rgbOffset.map(v=>v*amount)}:{...w,...Object.fromEntries(['strength','r','g','b','brightness'].map(k=>[k,(w[k]??0)*amount]))});
    if(s.colorMixer)out.colorMixer=Object.fromEntries(Object.entries(s.colorMixer).map(([key,b])=>[key,{...b,...Object.fromEntries(['hue','saturation','luminance'].map(k=>[k,(b[k]??0)*amount]))}]));
    Object.defineProperty(out,effectScale,{value:Math.max(1,amount)});return out;
  }
  function validateFrameOperations(s){
    for(const key of spatialKeys)if(s[key]!==undefined&&(!Number.isFinite(s[key])||Math.abs(s[key])>100*(s[effectScale]||1)))throw fail('SCENE_SPATIAL_INVALID',t('scene.color.spatialField.error', { field: key }, 'Invalid {field}'));
    if(s.effectStrength!==undefined&&(!Number.isFinite(s.effectStrength)||s.effectStrength<0||s.effectStrength>200))throw fail('SCENE_STRENGTH_INVALID',t('scene.color.frameStrength.error', null, '효과 강도는 0~200%입니다.'));
    if(s.lutMix!==undefined&&(!Number.isFinite(s.lutMix)||s.lutMix<0||s.lutMix>2))throw fail('SCENE_LUT_INVALID',t('scene.color.invalidLutMix.error', null, 'Invalid LUT mix'));
    if(s.masks!==undefined&&!Array.isArray(s.masks))throw fail('SCENE_MASK_INVALID',t('scene.color.masksMustBeAnArray.error', null, 'Masks must be an array'));
    let nodes=0;const visit=(m,depth=0)=>{
      if(!m||depth>32||++nodes>4096||!['group','union','ellipse','linear','brush','u-point','ai-mask'].includes(m.kind))throw fail('SCENE_MASK_INVALID',t('scene.color.invalidMaskTree.error', null, 'Invalid mask tree'));
      if(m.space!==undefined&&m.space!=='photo-v1')throw fail('SCENE_MASK_INVALID',t('scene.color.unknownMaskCoordinates.error', null, 'Unknown mask coordinates'));
      E.processing.assertMaskNode(m);
      for(const k of ['cx','cy','rx','ry','angle','width','feather','opacity','size','flow'])if(m[k]!==undefined&&!Number.isFinite(m[k]))throw fail('SCENE_MASK_INVALID',t('scene.color.nonfiniteMask.error', { field: k }, 'Nonfinite mask {field}'));
      for(const k of ['children','items','strokes'])if(m[k]!==undefined&&!Array.isArray(m[k]))throw fail('SCENE_MASK_INVALID',t('scene.color.invalidMask.error', { field: k }, 'Invalid mask {field}'));
      if(m.kind==='ellipse'&&![m.cx,m.cy,m.rx,m.ry].every(Number.isFinite)||m.kind==='linear'&&![m.cx,m.cy,m.width,m.angle].every(Number.isFinite))throw fail('SCENE_MASK_INVALID',t('scene.color.missingMaskGeometry.error', null, 'Missing mask geometry'));
      for(const stroke of m.strokes||[]){if(!Number.isFinite(stroke.size)||stroke.size<=0||!Array.isArray(stroke.points)||stroke.points.some(p=>!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)))throw fail('SCENE_MASK_INVALID',t('scene.color.invalidBrushStroke.error', null, 'Invalid brush stroke'));}
      for(const child of [...(m.children||[]),...(m.items||[])])visit(child,depth+1);
    };for(const m of s.masks||[])visit(m);
    if(s.maskScope!==undefined&&typeof s.maskScope!=='boolean')throw fail('SCENE_MASK_INVALID',t('scene.color.invalidMaskScope.error', null, 'Invalid mask scope'));
    if(s.crop){const c=s.crop;if(![c.x,c.y,c.w,c.h,c.rotation].every(Number.isFinite)||c.w<=0||c.h<=0||c.w>1||c.h>1||c.x<0||c.y<0||c.x+c.w>1+1e-9||c.y+c.h>1+1e-9||c.flipX!==undefined&&typeof c.flipX!=='boolean'||c.offsetX!==undefined&&!Number.isFinite(c.offsetX)||c.offsetY!==undefined&&!Number.isFinite(c.offsetY)||c.fit!==undefined&&!['cover'].includes(c.fit)||c.zoom!==undefined&&(!Number.isFinite(c.zoom)||c.zoom<1||c.zoom>16))throw fail('SCENE_CROP_INVALID',t('scene.color.invalidCropRectangleRotation.error', null, 'Invalid crop rectangle/rotation'));}
  }
  function requiresCpu(s){
    if(s.rawProfile&&(s.rawProfile.kind!=='look'||s.profileMix!==undefined||T.prepare(s)||B.prepare(s)||Q.prepare(s)||O.prepare(s)))return true;
    return !!s.optics||spatialKeys.some(k=>!!s[k])||!!(s.masks?.length||s.maskScope||s.crop||s.lut||s.effectStrength!==undefined&&s.effectStrength!==100);}
  function halo(s){return (s.texture?1:0)+(s.clarity?3:0)+(s.dehaze?12:0);}
  function cropMapper(crop,width,height,outWidth,outHeight){
    const angle=crop.rotation*Math.PI/180,scale=E.cropScale(crop,width,height);
    const cos=Math.cos(angle)/scale,sin=Math.sin(angle)/scale;
    return (x,y)=>{
      const px=(crop.x+(x+.5)/outWidth*crop.w-.5-(crop.offsetX||0))*width;
      const py=(crop.y+(y+.5)/outHeight*crop.h-.5-(crop.offsetY||0))*height;
      return {x:Math.floor((cos*px+sin*py)*(crop.flipX?-1:1)+width/2),y:Math.floor(-sin*px+cos*py+height/2)};
    };
  }
  function cropSample(crop,width,height,outWidth,outHeight,x,y){
    return cropMapper(crop,width,height,outWidth,outHeight)(x,y);
  }
  function assertSettings(settings){
    if(E.processing.modelOf(settings)!==model)throw fail('SCENE_CONTRACT_REQUIRED',t('scene.color.sceneSettingsRequireTheExplicitModel.error', null, 'Scene settings require the explicit model'));
    E.editState.assertSettings(settings);
    T.validate(settings);B.validate(settings);Q.validate(settings);O.validate(settings);Wheels.validate(settings);
    if(settings.curves)for(const [key,points]of Object.entries(settings.curves))if(key!=="hhRange"&&!Q.keys.includes(key)&&!O.keys.includes(key)&&(!E.curveKeys.includes(key)||JSON.stringify(points)!==JSON.stringify(E.defaultCurve(key))))throw fail('SCENE_TOOL_UNSUPPORTED',t('scene.color.sceneCurveNotSupported.error', { field: key }, 'Scene curve not supported: {field}'));
    validateFrameOperations(settings);
    if(settings.lut)prepareLut(settings.lut);
    if(settings.rawProfile)raw().validate(settings.rawProfile);
    if(settings.profileMix!==undefined&&(!Number.isFinite(settings.profileMix)||settings.profileMix<0||settings.profileMix>1))throw fail('SCENE_PROFILE_INVALID',t('scene.color.profileStrength.error', null, '프로필 강도 오류'));
    const neutral=E.createSettings(),keys=Object.keys(settings);
    for(const key of keys){if(key==='processingModel'||key==='exposure'||key==='wheels'||key==='wheelModel'||key==='oklabModel'||key==='saturation'||key==='vibrance'||key==='colorMixer'||key==='curves'||key==='curveModel'||key==='curveWarps'||key==='curveWarpPrefix'||key==='vectorNodes'||key==='toneModel'||key==='balanceModel'||B.keys.includes(key)||key==='contrastPivot'||T.keys.includes(key))continue;
      if(spatialKeys.includes(key)||['optics','effects','wheelRange','filmStock','filmOpacity','filmGrain','masks','maskScope','crop','effectStrength','lutMix','lut','rawProfile','profileMix'].includes(key))continue;
      if(!Object.hasOwn(neutral,key)||JSON.stringify(settings[key])!==JSON.stringify(neutral[key]))throw fail('SCENE_TOOL_UNSUPPORTED',t('scene.color.sceneToolNotImplemented.error', { field: key }, 'Scene tool not implemented: {field}'));}
    if(!Number.isFinite(settings.exposure??0))throw fail('NONFINITE_SCENE',t('scene.color.exposureMustBeFinite.error', null, 'Exposure must be finite'));
    if(settings.effectStrength!==undefined&&settings.effectStrength!==100){const effective=effectiveSettings(settings);assertSettings(effective);T.prepare(effective);B.prepare(effective);Q.prepare(effective);O.prepare(effective);Wheels.prepare(effective);}
  }
  const toneY0=f32(T.Y[0]),toneY1=f32(T.Y[1]),toneY2=f32(T.Y[2]);
  function evaluateColor(frame,settings={processingModel:model,exposure:0},{storage=frame.colorContract?.storage||'f32',selectionBand=-1}={}){
    const color=assertFrame(frame);assertSettings(settings);const gain=f32(2**(settings.exposure??0)),tone=T.prepare(settings),balance=B.prepare(settings),curves=Q.prepare(settings),oklab=O.prepare(settings,{selection:selectionBand>=0});
    if(!Number.isInteger(selectionBand)||selectionBand < -1||selectionBand>7)throw fail('SCENE_OKLAB_INVALID',t('scene.color.invalidSelectionBand.error', null, 'Invalid selection band'));
    if(!Number.isFinite(gain)||gain===0)throw fail('SCENE_RANGE',t('scene.color.exposureGainOutsideF32Range.error', null, 'Exposure gain outside f32 range'));
    if(!['f16','f32'].includes(storage))throw fail('INVALID_SCENE_STORAGE',t('scene.color.expectedFloat32InputAndF16F32Policy.error', null, 'Expected Float32 input and f16/f32 policy'));
    const src=frame.data,len=src.length,isHalf=color.storage==='f16',data=new Float32Array(len);
    const kernel=oklab?O.createCpuKernel(oklab,{selectionBand}):null;
    const bm=balance?.matrix;
    const bm00=bm?bm[0][0]:0,bm01=bm?bm[0][1]:0,bm02=bm?bm[0][2]:0;
    const bm10=bm?bm[1][0]:0,bm11=bm?bm[1][1]:0,bm12=bm?bm[1][2]:0;
    const bm20=bm?bm[2][0]:0,bm21=bm?bm[2][1]:0,bm22=bm?bm[2][2]:0;
    const applyGain=gain!==1;
    const wantF32=storage==='f32';
    let min=Infinity,max=-Infinity,negative=0,aboveOne=0;
    for(let i=0;i<len;i+=4){
      let r=isHalf?fromHalf(src[i]):src[i],g=isHalf?fromHalf(src[i+1]):src[i+1],b=isHalf?fromHalf(src[i+2]):src[i+2];
      const a=isHalf?fromHalf(src[i+3]):src[i+3];
      if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)||!Number.isFinite(a)||a<0||a>1)throw fail('NONFINITE_SCENE',t('scene.color.invalidSceneValueAlpha.error', null, 'Invalid scene value/alpha'));
      if(bm){
        const nr=f32(f32(f32(bm00*r)+f32(bm01*g))+f32(bm02*b));
        const ng=f32(f32(f32(bm10*r)+f32(bm11*g))+f32(bm12*b));
        const nb=f32(f32(f32(bm20*r)+f32(bm21*g))+f32(bm22*b));
        r=f32(nr*gain);g=f32(ng*gain);b=f32(nb*gain);
      }else if(applyGain){
        r=f32(r*gain);g=f32(g*gain);b=f32(b*gain);
      }
      if(tone){
        const y=f32(f32(f32(toneY0*r)+f32(toneY1*g))+f32(toneY2*b)),sc=T.gain(tone,y);
        r=f32(r*sc);g=f32(g*sc);b=f32(b*sc);
      }
      if(curves){const rgb=Q.apply(curves,r,g,b);r=rgb[0];g=rgb[1];b=rgb[2];}
      if(kernel)kernel.apply(r,g,b,data,i);
      else{data[i]=r;data[i+1]=g;data[i+2]=b;}
      data[i+3]=a;
      if(wantF32){
        const o0=data[i],o1=data[i+1],o2=data[i+2];
        if(!Number.isFinite(o0)||!Number.isFinite(o1)||!Number.isFinite(o2))throw fail('NONFINITE_SCENE',t('scene.color.sceneContainsNanInfinity.error', null, 'Scene contains NaN/Infinity'));
        min=Math.min(min,Math.min(Math.min(o0,o1),Math.min(o2,a)));
        max=Math.max(max,Math.max(Math.max(o0,o1),Math.max(o2,a)));
        if(o0<0)negative++;if(o0>1)aboveOne++;
        if(o1<0)negative++;if(o1>1)aboveOne++;
        if(o2<0)negative++;if(o2>1)aboveOne++;
        if(a<0)negative++;if(a>1)aboveOne++;
      }
    }
    const result=wantF32
      ?{data,storage:'f32',storageReason:len>0&&(min<-65504||max>65504)?'half-range-promotion':'requested-f32',range:{samples:len,min,max,negative,aboveOne}}
      :store(data,storage);
    return {...frame,...result,colorContract:{...color,storage:result.storage},computePrecision:'f32',operation:oklab?O.model:curves?Q.model:balance?B.model:tone?T.model:'neutral-exposure-v1'};
  }
  // Preview-only card preparation. Range execution writes directly into the
  // job output; its caller owns whole-frame precision planning and storage.
  function prepareCpuCard(settings,{selectionBand=-1,cameraToDWG}={}){
    assertSettings(settings);
    settings=effectiveSettings(settings);
    if(!Number.isInteger(selectionBand)||selectionBand < -1||selectionBand>7)throw fail('SCENE_OKLAB_INVALID',t('scene.color.prepareCpuCardInvalidSelectionBand.error', null, 'Invalid selection band'));
    const gain=f32(2**(settings.exposure??0)),tone=T.prepare(settings),balance=B.prepare(settings),curves=Q.prepare(settings),oklab=O.prepare(settings,{selection:selectionBand>=0});
    if(!Number.isFinite(gain)||gain===0)throw fail('SCENE_RANGE',t('scene.color.cpuGainRange.error', null, 'Exposure gain outside f32 range'));
    const profile=settings.rawProfile&&raw().prepare(settings.rawProfile,profileSpace,cameraToDWG,settings.profileMix??1);
    const preparedLut=prepareLut(settings.lut);
    const neutral=gain===1&&!balance&&!tone&&!curves&&!oklab&&!preparedLut&&!profile;
    return Object.freeze({profile,extend:settings.rawProfile?.kind==='cube',gain,tone,balance,curves,oklab,lut:preparedLut,lutMix:settings.lutMix??1,selectionBand,neutral,operation:oklab?O.model:curves?Q.model:balance?B.model:tone?T.model:'neutral-exposure-v1'});
  }
  function isNeutralCpuCard(prepared){
    return Boolean(prepared?.neutral);
  }
  function createCpuRange(prepared,inputStorage,profileResidual){
    const {gain,tone,balance,curves,oklab,lut,lutMix,selectionBand}=prepared,hasProfile=Boolean(prepared.profile),kernel=oklab?O.createCpuKernel(oklab,{selectionBand}):null;
    const lutScratch=lut?[0,0,0]:null,isHalf=inputStorage==='f16',applyGain=gain!==1;
    const bm=balance?.matrix;
    const bm00=bm?bm[0][0]:0,bm01=bm?bm[0][1]:0,bm02=bm?bm[0][2]:0;
    const bm10=bm?bm[1][0]:0,bm11=bm?bm[1][1]:0,bm12=bm?bm[1][2]:0;
    const bm20=bm?bm[2][0]:0,bm21=bm?bm[2][1]:0,bm22=bm?bm[2][2]:0;
    return function applyRange(input,output,start,end){
      for(let i=start;i<end;i+=4){
        let r=isHalf?fromHalf(input[i]):input[i],g=isHalf?fromHalf(input[i+1]):input[i+1],b=isHalf?fromHalf(input[i+2]):input[i+2];
        const alpha=isHalf?fromHalf(input[i+3]):input[i+3];
        if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)||!Number.isFinite(alpha)||alpha<0||alpha>1)throw fail('NONFINITE_SCENE',t('scene.color.createCpuRangeInvalidSceneValueAlpha.error', null, 'Invalid scene value/alpha'));
        if(lut){const rgb=applyLut(lut,r,g,b,lutMix,prepared.extend,lutScratch);r=rgb[0];g=rgb[1];b=rgb[2];}
        if(bm){
          const nr=f32(f32(f32(bm00*r)+f32(bm01*g))+f32(bm02*b));
          const ng=f32(f32(f32(bm10*r)+f32(bm11*g))+f32(bm12*b));
          const nb=f32(f32(f32(bm20*r)+f32(bm21*g))+f32(bm22*b));
          r=nr;g=ng;b=nb;
        }
        if(applyGain){r=f32(r*gain);g=f32(g*gain);b=f32(b*gain);}
        if(hasProfile){
          [r,g,b]=prepared.profile(r,g,b);
          if(profileResidual){
            profileResidual[i]=r-f32(r);profileResidual[i+1]=g-f32(g);profileResidual[i+2]=b-f32(b);
          }
        }
        if(tone){
          const y=f32(f32(f32(toneY0*r)+f32(toneY1*g))+f32(toneY2*b)),sc=T.gain(tone,y);
          r=f32(r*sc);g=f32(g*sc);b=f32(b*sc);
        }
        if(curves){const rgb=Q.apply(curves,r,g,b);r=rgb[0];g=rgb[1];b=rgb[2];}
        if(kernel)kernel.apply(r,g,b,output,i);else{output[i]=r;output[i+1]=g;output[i+2]=b;}
        output[i+3]=alpha;
      }
    };
  }
  // Both the reference and preview worker sample pins in the pre-card image.
  function maskSampler(frame,settings){
    const geometry=E.maskGeometry(frame),w=frame.width,h=frame.height;
    const refs=new Map(),lab=i=>O.toLab([at(frame,i),at(frame,i+1),at(frame,i+2)]);
    for(const pin of E.pins(settings.masks)){
      const p=E.pinPoint(pin,geometry,frame);refs.set(pin,lab((p.y*w+p.x)*4));
    }
    return (x,y)=>settings.masks?.length?E.maskAlpha(settings.masks,(x+.5)/w,(y+.5)/h,w/h,geometry,refs.size?{refs,lab:lab((y*w+x)*4)}:null):0;
  }
  const spatialStages=Object.freeze([['texture',1,.6],['clarity',3,.9],['dehaze',12,1.2]].map(Object.freeze));
  // Shared row-yielding CPU card: point colour, spatial detail, mask, geometry.
  // Spatial detail uses symmetric log1p coordinates around scene zero. DI's
  // negative linear toe would amplify signed edges asymmetrically here.
  function* evaluationSteps(frame,settings,{storage=frame.colorContract?.storage||'f32',selectionBand=-1,profileResidual}={}){
    const color=assertFrame(frame);assertSettings(settings);
    settings=effectiveSettings(settings);
    if(settings.optics){
      const w=frame.width,h=frame.height,ctx=optics.prepare(settings.optics,w,h,frame.metadata);
      const input=color.storage==='f16'?{...frame,data:Float32Array.from(frame.data,fromHalf)}:frame;
      const output={width:w,height:h,data:new Float32Array(frame.data.length)};
      for(let y=0;y<h;y++){optics.row(ctx,input,output,y);yield;}
      const stored=store(output.data,storage);
      return {...frame,...stored,colorContract:{...color,storage:stored.storage}};
    }
    const count=frame.data.length,data=new Float32Array(count),prepared=prepareCpuCard(settings,{selectionBand,cameraToDWG:color.cameraToDWG}),apply=createCpuRange(prepared,color.storage,profileResidual);
    for(let i=0;i<count;i+=8192){apply(frame.data,data,i,Math.min(count,i+8192));yield;}
    let result={...frame,data,colorContract:{...color,storage:'f32'}};
    if(selectionBand<0){
      for(const [key,radius,scale]of spatialStages){
        const amount=(settings[key]??0)/100*scale;if(!amount)continue;
        const input=result.data,encoded=new Float32Array(count),output=new Float32Array(count),w=frame.width,h=frame.height;
        for(let y=0;y<h;y++){for(let x=0;x<w;x++){const i=(y*w+x)*4;for(let c=0;c<3;c++){const v=input[i+c];encoded[i+c]=Math.sign(v)*Math.log2(1+Math.abs(v)/.18);}encoded[i+3]=input[i+3];}yield;}
        for(let y=0;y<h;y++){
          for(let x=0;x<w;x++){const i=(y*w+x)*4,left=(y*w+Math.max(0,x-radius))*4,right=(y*w+Math.min(w-1,x+radius))*4,top=(Math.max(0,y-radius)*w+x)*4,bottom=(Math.min(h-1,y+radius)*w+x)*4;
            for(let c=0;c<3;c++){const v=encoded[i+c],mean=(v+encoded[left+c]+encoded[right+c]+encoded[top+c]+encoded[bottom+c])/5,q=f32(v+(v-mean)*amount);output[i+c]=v===mean?input[i+c]:Math.sign(q)*.18*Math.expm1(Math.abs(q)*Math.LN2);}
            output[i+3]=input[i+3];
          }yield;
        }result={...result,data:output};
      }
    }
    if(settings.masks?.length||settings.maskScope){const sample=maskSampler(frame,settings),w=frame.width,h=frame.height;
      for(let y=0;y<h;y++){for(let x=0;x<w;x++){const i=(y*w+x)*4,a=sample(x,y);
        for(let c=0;c<3;c++)result.data[i+c]=selectionBand>=0?result.data[i+c]*a:at(frame,i+c)+(result.data[i+c]-at(frame,i+c))*a;
      }yield;}
    }
    if(settings.crop){const c=settings.crop,w=Math.max(1,Math.round(frame.width*c.w)),h=Math.max(1,Math.round(frame.height*c.h)),output=new Float32Array(w*h*4);
      const map=cropMapper(c,frame.width,frame.height,w,h);
      for(let y=0;y<h;y++){
        for(let x=0;x<w;x++){
          const {x:sx,y:sy}=map(x,y);
          if(sx<0||sy<0||sx>=frame.width||sy>=frame.height)continue;
          const from=(sy*frame.width+sx)*4,to=(y*w+x)*4;
          for(let k=0;k<4;k++)output[to+k]=result.data[from+k];
        }
        yield;
      }
      const geometry=E.maskGeometry(frame);result={...result,width:w,height:h,data:output,maskGeometry:{...geometry,crops:[...geometry.crops,{crop:{...c},width:frame.width,height:frame.height}]}};
    }
    if(selectionBand<0&&hasPost(settings)){
      const {width,height,data}=result,ctx=fx.prepare(settings,width,height,color.sourceId);
      for(let y=0;y<height;y++){
        for(let x=0;x<width;x++)fx.pixel(ctx,data,(y*width+x)*4,x,y);
        yield;
      }
    }
    const stored=store(result.data,storage);return {...result,...stored,colorContract:{...color,storage:stored.storage},computePrecision:'f32',operation:'scene-frame-operations-v1'};
  }
  function evaluate(frame,settings={processingModel:model,exposure:0},options={}){
    if(!settings.rawProfile&&!needsFrame(settings))return evaluateColor(frame,settings,options);
    const iterator=evaluationSteps(frame,settings,options);for(;;){const step=iterator.next();if(step.done)return step.value;}
  }
  async function evaluateAsync(frame,settings,options={}){
    const iterator=evaluationSteps(frame,settings,options);for(;;){await options.checkpoint?.();const step=iterator.next();if(step.done)return step.value;}
  }
  function presentation(frame,{colorSpace='srgb',mode='extended',displayMatrix,displayMapper,displayEncode=encode}={}){
    assertFrame(frame);if(!['srgb','display-p3'].includes(colorSpace)||!['extended','sdr'].includes(mode))throw fail('SCENE_PRESENTATION_UNSUPPORTED',t('scene.color.displayConversion.error', null, 'Explicit sRGB/P3 extended or SDR conversion required'));
    if(displayMatrix&&(!Array.isArray(displayMatrix)||displayMatrix.length!==3||!displayMatrix.every(row=>Array.isArray(row)&&row.length===3&&row.every(Number.isFinite))))throw fail('SCENE_PRESENTATION_UNSUPPORTED',t('scene.color.invalidDisplayOnlyRgbMatrix.error', null, 'Invalid display-only RGB matrix'));
    const m=displayMatrix||matrix('dwg',colorSpace),data=new Float32Array(frame.data.length);
    for(let i=0;i<data.length;i+=4){
      const v=[at(frame,i),at(frame,i+1),at(frame,i+2)];
      // The D65 sink matrices preserve the neutral axis. Keep it exact
      // even when individual row coefficients round to opposite sides.
      const row=r=>f32(f32(f32(f32(r[0])*v[0])+f32(f32(r[1])*v[1]))+f32(f32(r[2])*v[2]));
      const neutral=v[0]===v[1]&&v[1]===v[2];
      const rgb=displayMapper?displayMapper(neutral?v:m.map(row)):transform(v,m);
      for(let k=0;k<3;k++){if(!Number.isFinite(rgb[k]))throw fail('NONFINITE_SCENE',t('scene.color.nonfinitePresentation.error', null, 'Nonfinite presentation'));data[i+k]=displayEncode(mode==='sdr'?Math.max(0,Math.min(1,rgb[k])):rgb[k]);if(!Number.isFinite(data[i+k]))throw fail('SCENE_RANGE',t('scene.color.presentationExceedsF32.error', null, 'Presentation exceeds f32'));}const a=at(frame,i+3);if(!Number.isFinite(a)||a<0||a>1)throw fail('NONFINITE_SCENE',t('scene.color.invalidSceneAlpha.error', null, 'Invalid scene alpha'));data[i+3]=a;}
    // This is a display copy with a different contract, not a relabelled scene.
    return {width:frame.width,height:frame.height,data,processingModel:'display-copy-v1',presentation:{version:1,sourceKey:frame.sourceKey||sourceKey(frame.colorContract),coefficientVersion,colorSpace,transfer:'srgb-signed',rgbScale:1,alphaMode:'straight',alphaScale:1,mode}};
  }
  return {model,rawRecoveryVersion,lut,tone:T,balance:B,curves:Q,oklab:O,wheels:Wheels,coefficientVersion,xyz,inverse,multiply,matrix,transform,encode,decode,toHalf,fromHalf,store,assertFrame,assertSettings,sourceKey,evaluate,evaluateAsync,fx,optics,hasPost,needsFloat,needsFrame,requiresCpu,halo,cropMapper,cropSample,maskSampler,spatialStages,spatialKeys,effectiveSettings,prepareLut,applyLut,prepareCpuCard,isNeutralCpuCard,createCpuRange,presentation,
    capabilities:Object.freeze({model,operations:['neutral','exposure',...T.keys,...B.keys,...spatialKeys,'masks','maskScope','crop','lut','lutMix','effectStrength','saturation','vibrance','colorMixer','wheels','wheelRange','curves','curveWarps','curveWarpPrefix','vectorNodes','hhRange','effects','film-simulation','optics','u-point','contrastPivot','presentation-srgb','presentation-display-p3'],publicWork:false})};
});
