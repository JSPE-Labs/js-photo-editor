(function (root, factory) {
  const engine = factory();
  if (typeof module === 'object' && module.exports) module.exports = engine;
  else root.AdvancedColorEngine = engine;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const legacyModel='legacy-encoded-srgb-v1',sceneModel='scene-dwg-v1';
  function modelOf(value) {
    if(value===null || value!==undefined&&typeof value!=='string'&&(typeof value!=='object'||Array.isArray(value))){const error=Error(t('engine.color.modelFormat.error', null, '처리 모델의 형식이 올바르지 않습니다.'));error.code='UNKNOWN_PROCESSING_MODEL';throw error;}
    const model=typeof value==='string'?value:Object.hasOwn(value || {},'processingModel')?value.processingModel:legacyModel;
    if(![legacyModel,sceneModel].includes(model)){const error=Error(t('engine.color.unknownModel.error', { model: String(model) }, '알 수 없는 처리 모델입니다: {model}'));error.code='UNKNOWN_PROCESSING_MODEL';throw error;}return model;
  }
  function assertExecutable(value) {
    if(value?.lut?.colorContract&&modelOf(value)===legacyModel){const error=Error(t('engine.color.lutContract.error', null, '명시적 색공간 LUT는 scene Work에서 사용하세요. 기존 SDR LUT로 자동 재해석하지 않습니다.'));error.code='LUT_COLOR_CONTRACT_REQUIRED';throw error;}
    const model=modelOf(value);if(model!==legacyModel){const error=Error(t('engine.color.unsupportedModel.error', null, '고급 컬러사이언스의 RAW/DWG 원본·보정·표시·출력 연결이 아직 지원되지 않습니다. 기존 Work는 기존 모델로 유지됩니다.'));error.code='PROCESSING_MODEL_UNSUPPORTED';throw error;}
    assertMaskSettings(value);return model;
  }
  function assertMaskNode(mask) {
    if(!mask||typeof mask!=='object'||Array.isArray(mask)||!['group','union','ellipse','linear','brush','u-point','ai-mask'].includes(mask.kind)||mask.version!==undefined&&![1,2].includes(mask.version)||mask.space!==undefined&&mask.space!=='photo-v1'||mask.mode!==undefined&&!['add','subtract'].includes(mask.mode)){
      const error=Error(t('engine.color.maskContract.error', null, '지원하지 않는 마스크 종류·버전·좌표·합성 방식입니다. 원문 마스크는 보존됩니다.'));error.code='MASK_CONTRACT_UNSUPPORTED';throw error;
    }
    if(mask.kind==='u-point'&&(![mask.x,mask.y,mask.radius].every(Number.isFinite)||mask.radius<=0||
      [mask.x,mask.y,mask.feather??.65,mask.lumaTolerance??.15,mask.chromaTolerance??.08].some(v=>!Number.isFinite(v)||v<0||v>1)))throw Error(t('engine.color.invalidUPoint.error', null, 'Invalid U-Point'));
    if(mask.kind==='ai-mask'){
      const shaRe=/^[a-f0-9]{64}$/;
      if(!['subject','person','depth'].includes(mask.aiKind)||typeof mask.modelId!=='string'||!mask.modelId||
        !shaRe.test(mask.modelSha256||'')||!shaRe.test(mask.sourceHash||'')||
        typeof mask.payloadRef!=='string'||!mask.payloadRef.startsWith('ai-mask:')||!shaRe.test(mask.payloadRef.slice(8))||
        !Number.isSafeInteger(mask.mapWidth)||mask.mapWidth<1||!Number.isSafeInteger(mask.mapHeight)||mask.mapHeight<1){
        const error=Error(t('engine.color.maskContract.error', null, '지원하지 않는 마스크 종류·버전·좌표·합성 방식입니다. 원문 마스크는 보존됩니다.'));error.code='MASK_CONTRACT_UNSUPPORTED';throw error;
      }
      if(mask.aiKind==='depth'){
        const dr=mask.depthRange;
        if(!dr||!['near','far','falloff'].every(k=>Number.isFinite(dr[k])&&dr[k]>=0&&dr[k]<=1)){
          const error=Error(t('engine.color.maskContract.error', null, '지원하지 않는 마스크 종류·버전·좌표·합성 방식입니다. 원문 마스크는 보존됩니다.'));error.code='MASK_CONTRACT_UNSUPPORTED';throw error;
        }
      }
    }
    return mask;
  }
  function assertMaskSettings(settings) {
    const ancestors=new Set(),invalid=()=>Object.assign(Error(t('engine.color.maskTree.error', null, '마스크 트리의 형식·순환을 확인하세요. 원문 마스크는 보존됩니다.')),{code:'MASK_CONTRACT_UNSUPPORTED'});
    if(settings?.masks!==undefined&&!Array.isArray(settings.masks))throw invalid();
    const visit=mask=>{assertMaskNode(mask);if(ancestors.has(mask))throw invalid();ancestors.add(mask);for(const key of ['children','items']){if(mask[key]!==undefined&&!Array.isArray(mask[key]))throw invalid();for(const child of mask[key]||[])visit(child);}ancestors.delete(mask);};
    for(const mask of settings?.masks||[])visit(mask);
  }
  function colorContract(model,metadata={}) {
    model=modelOf(model);const scene=model===sceneModel;
    const result={version:1,processingModel:model,primaries:scene?'dwg':'srgb',white:'D65',transfer:scene?'linear':'srgb',rgbScale:scene?1:255,alphaMode:'straight',alphaScale:scene?1:255,storage:'f32',sourceId:null,sourceGeneration:0,profile:null,decoder:null,...metadata};
    const expected=scene?{primaries:'dwg',transfer:'linear',rgbScale:1,alphaScale:1}:{primaries:'srgb',transfer:'srgb',rgbScale:255,alphaScale:255};
    if(result.version!==1||result.processingModel!==model||result.white!=='D65'||result.alphaMode!=='straight'||Object.entries(expected).some(([key,value])=>result[key]!==value)||!['f16','f32',...(!scene?['u8']:[])].includes(result.storage)||!Number.isSafeInteger(result.sourceGeneration)||result.sourceGeneration<0)throw Error(t('engine.color.frameContract.error', null, '색 프레임 계약의 버전·공간·스케일·storage가 일치하지 않습니다.'));
    if(scene&&(!result.sourceId||result.sourceGeneration<1||['profile','decoder'].some(key=>typeof result[key]?.id!=='string'||!result[key].id||typeof result[key]?.version!=='string'||!result[key].version)))throw Error(t('engine.color.frameIdentity.error', null, 'scene 프레임에는 source/generation과 profile·decoder 버전이 필요합니다.'));
    return result;
  }
  function frameColor(value) {
    if(Object.hasOwn(value,'colorContract')&&value.colorContract===null)throw Error(t('engine.color.nullContract.error', null, '색 프레임 계약이 null입니다.'));
    if(value.colorContract){if(value.processingModel!==undefined&&value.processingModel!==value.colorContract.processingModel)throw Error(t('engine.color.frameModel.error', null, 'source/frame 처리 모델이 일치하지 않습니다.'));return colorContract(value.colorContract.processingModel,value.colorContract);}
    const storage=value.data?.BYTES_PER_ELEMENT===1?'u8':value.data?.BYTES_PER_ELEMENT===2?'f16':'f32';
    return colorContract(modelOf(value),{storage,sourceId:value.sourceId ?? value.id ?? null,sourceGeneration:value.sourceGeneration ?? value.generation ?? 0});
  }
  function assertFrame(value) {
    const color=frameColor(value);assertExecutable(color.processingModel);
    if(color.sourceId&&value.sourceId&&color.sourceId!==value.sourceId || color.sourceGeneration && (value.sourceGeneration ?? value.generation)!==undefined && color.sourceGeneration!==(value.sourceGeneration ?? value.generation))throw Error(t('engine.color.sourceIdentity.error', null, 'source/frame identity 또는 generation이 일치하지 않습니다.'));
    if(value.data&&!(value.data instanceof Float32Array || value.data instanceof Uint8Array || value.data instanceof Uint8ClampedArray))throw Error(t('engine.color.bufferType.error', null, '현재 legacy CPU 프레임은 Float32 또는 Uint8만 지원합니다. integer RGB16/half buffer를 scene으로 추론하지 않습니다.'));
    if(value.data&&({u8:1,f16:2,f32:4}[color.storage]!==value.data.BYTES_PER_ELEMENT))throw Error(t('engine.color.bufferSize.error', null, '색 프레임 storage와 실제 buffer가 일치하지 않습니다.'));return color;
  }
  function stampLegacy(frame,metadata={}) {assertFrame(frame);return {...frame,colorContract:colorContract(legacyModel,{...frameColor(frame),...metadata})};}
  function sourceKey(value) {const color=assertFrame(value);return JSON.stringify({...color,producerId:value.sourceId ?? value.id ?? null,producerGeneration:value.sourceGeneration ?? value.generation ?? null,profile:color.profile?[color.profile.id,color.profile.version]:null,decoder:color.decoder?[color.decoder.id,color.decoder.version]:null});}

  // Stored values are independent of the display pipeline. Only the explicit
  // normalizers clamp user input. Validators reject malformed recipe values.
  const wheelDefaults=Object.freeze({low:.4,high:.6,falloff:.5});
  const effectDefaults=Object.freeze({vignetteAmount:0,vignetteMidpoint:50,vignetteFeather:50,grainAmount:0,grainSize:25,grainRoughness:50});
  const filmDefaults=Object.freeze({filmStock:'portra-400',filmOpacity:100,filmGrain:0});
  const opticsDefaults=Object.freeze({lensfun:false,lensId:'',ca:false,purple:0,green:0,vertical:0,horizontal:0,tilt:0,distortion:0,vignetting:0});
  const bounded=(value,min,max,fallback)=>Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;
  function normalizeWheelRange(value={}){
    const low=bounded(value.low,0,.9,.4);
    const high=bounded(value.high,.1,1,.6);
    return {...value,low,high:high-low<.05-Number.EPSILON?low+.05:high,falloff:bounded(value.falloff,0,1,.5)};
  }
  function normalizeEffects(value={}){
    const effects={...value};
    for(const [key,fallback] of Object.entries(effectDefaults))
      effects[key]=bounded(value[key],key==='vignetteAmount'?-100:0,100,fallback);
    return effects;
  }
  function normalizeOptics(value={}){
    const flag=v=>v===true||v===1||v==='true'||v==='1';
    const result={...opticsDefaults,...value,lensfun:flag(value?.lensfun),ca:flag(value?.ca),lensId:typeof value?.lensId==='string'?value.lensId:''};
    for(const key of ['purple','green'])result[key]=bounded(value?.[key],0,100,0);
    for(const key of ['vertical','horizontal','tilt'])result[key]=bounded(value?.[key],-50,50,0);
    for(const key of ['distortion','vignetting'])result[key]=bounded(value?.[key],-100,100,0);
    return result;
  }
  function invalid(field){throw Object.assign(Error(t('engine.color.editValue.error', { field }, '유효하지 않은 편집 값 · {field}')),{code:'WORK_EDIT_INVALID'});}
  function checkObject(value,key){
    if(!value||Object.prototype.toString.call(value)!=='[object Object]')invalid(key);
  }
  function assertWheelRange(value){
    if(value===undefined)return;
    checkObject(value,'wheelRange');
    const {low,high,falloff}=value;
    if(![low,high,falloff].every(Number.isFinite)||low<0||low>.9||high<.1||high>1||high-low<.05-Number.EPSILON||falloff<0||falloff>1)invalid('wheelRange');
  }
  function assertSettings(s){
    assertWheelRange(s.wheelRange);
    if(s.effects!==undefined){
      checkObject(s.effects,'effects');
      const normalized=normalizeEffects(s.effects);
      for(const key of Object.keys(effectDefaults))if(normalized[key]!==s.effects[key])invalid(key);
    }
    if(Object.keys(filmDefaults).some(k=>Object.hasOwn(s,k))){
      if(typeof s.filmStock!=='string'||!s.filmStock.trim()||s.filmStock.length>100)invalid('filmStock');
      for(const key of ['filmOpacity','filmGrain'])if(!Number.isFinite(s[key])||s[key]<0||s[key]>100)invalid(key);
    }
    const extent=s[Symbol.for('jspe.scene.effectScale')]||1;
    if(s.curveWarps!==undefined){
      const Q=globalThis.SceneCurves||(typeof module==='object'&&module.exports?require('./scene-curves.js'):null);
      if(Q?.validateWarps){Q.validateWarps(s.curveWarps,extent);}
      else{
        if(!Array.isArray(s.curveWarps)||s.curveWarps.length>128)invalid('curveWarps');
        const scale=Number.isFinite(extent)&&extent>=1?extent:1;
        const maxAbsA=Math.min(.5,.25*scale)+1e-12,maxBudget=Math.min(2,scale)+1e-9,budget=[0,0,0];
        for(const op of s.curveWarps){
          if(!op||typeof op!=='object'||Array.isArray(op))invalid('curveWarps');
          if(!['shared','r','g','b'].includes(op.target)||!['contrast','lift'].includes(op.kind))invalid('curveWarps');
          if(!Number.isFinite(op.p)||op.p<1/256-1e-12||op.p>255/256+1e-12)invalid('curveWarps');
          if(!Number.isFinite(op.a)||Math.abs(op.a)>maxAbsA)invalid('curveWarps');
          if(op.enabled!==undefined&&typeof op.enabled!=='boolean')invalid('curveWarps');
          if(op.enabled===false)continue;
          const absA=Math.abs(op.a);
          if(op.target==='shared'){budget[0]+=absA;budget[1]+=absA;budget[2]+=absA;}
          else budget[['r','g','b'].indexOf(op.target)]+=absA;
        }
        if(budget.some(v=>v>maxBudget))invalid('curveWarps');
      }
    }
    if(s.curveWarpPrefix!==undefined){
      const Q=globalThis.SceneCurves||(typeof module==='object'&&module.exports?require('./scene-curves.js'):null);
      if(Q?.validateWarpPrefix){Q.validateWarpPrefix(s.curveWarpPrefix);}
      else{
        checkObject(s.curveWarpPrefix,'curveWarpPrefix');
        for(const key of Object.keys(s.curveWarpPrefix)){
          if(!['r','g','b'].includes(key))invalid('curveWarpPrefix');
          const pts=s.curveWarpPrefix[key];
          if(pts===undefined)continue;
          if(!Array.isArray(pts)||pts.length<2||pts.length>32)invalid('curveWarpPrefix');
          for(let i=0;i<pts.length;i++){
            const p=pts[i];
            if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x<0||p.x>1||p.y<0||p.y>1)invalid('curveWarpPrefix');
            if(i&&(p.x-pts[i-1].x<.002-Number.EPSILON||!(p.y>pts[i-1].y)))invalid('curveWarpPrefix');
          }
          if(pts[0].x!==0||pts[0].y!==0||pts.at(-1).x!==1||pts.at(-1).y!==1)invalid('curveWarpPrefix');
        }
      }
    }
    if(s.vectorNodes!==undefined){
      const O=globalThis.SceneColor?.oklab;
      if(O?.validateVectorNodes){O.validateVectorNodes(s.vectorNodes,extent);}
      else{
        if(!Array.isArray(s.vectorNodes)||s.vectorNodes.length>16)invalid('vectorNodes');
        const scale=Number.isFinite(extent)&&extent>=1?extent:1;
        const maxDH=Math.min(.5,.25*scale)+1e-12,maxDS=Math.min(2,1*scale)+1e-12,maxDL=Math.min(6,3*scale)+1e-12;
        for(const n of s.vectorNodes){
          if(!n||typeof n!=='object'||Array.isArray(n))invalid('vectorNodes');
          if(n.id!==undefined&&typeof n.id!=='string')invalid('vectorNodes');
          if(n.enabled!==undefined&&typeof n.enabled!=='boolean')invalid('vectorNodes');
          if(!Number.isFinite(n.h)||n.h<0||n.h>=1)invalid('vectorNodes');
          if(!Number.isFinite(n.s)||n.s<4/29-1e-12||n.s>1-2**-10+1e-12)invalid('vectorNodes');
          const beta=n.beta===undefined?1/12:n.beta,gamma=n.gamma===undefined?.22:n.gamma;
          if(!Number.isFinite(beta)||beta<1/64-1e-12||beta>.25+1e-12)invalid('vectorNodes');
          if(!Number.isFinite(gamma)||gamma<1/64-1e-12||gamma>.5+1e-12)invalid('vectorNodes');
          if(!Number.isFinite(n.dH)||Math.abs(n.dH)>maxDH)invalid('vectorNodes');
          if(!Number.isFinite(n.dS)||Math.abs(n.dS)>maxDS)invalid('vectorNodes');
          if(!Number.isFinite(n.dL)||Math.abs(n.dL)>maxDL)invalid('vectorNodes');
        }
      }
    }
  }
  function assertCardType(step){
    if((step.type==='film-simulation')!==Object.hasOwn(step.settings,'filmStock'))invalid('film-simulation');
  }
  function assertOptics(value){
    if(value===undefined)return;
    checkObject(value,'optics');
    const normalized=normalizeOptics(value);
    for(const key of Object.keys(opticsDefaults))if(value[key]!==undefined&&value[key]!==normalized[key])invalid(key);
  }
  function resetEffects(settings){settings.effects={...settings.effects,...effectDefaults};return settings.effects;}
  const editState=Object.freeze({wheelDefaults,effectDefaults,filmDefaults,opticsDefaults,normalizeWheelRange,normalizeEffects,normalizeOptics,
    assertWheelRange,assertSettings,assertCardType,assertOptics,resetEffects});
  function assertWork(work) {
    assertOptics(work.optics);
    const delta=globalThis.RawDeltaWork,typed=(work.steps||[]).some(function visit(n){return (n.type!==undefined&&n.type!=='film-simulation')||n.rawDelta!==undefined||(n.operations||[]).some(visit);});
    if(typed){if(!delta)throw Object.assign(Error(t('engine.color.missingReader.error', null, 'RAW delta reader가 준비되지 않았습니다.')),{code:'RAW_DELTA_LEGACY_UNSUPPORTED'});delta.assertWork(work);const neutral={...createSettings(),processingModel:legacyModel};for(const card of delta.cards(work)){if(modelOf(card.settings)!==legacyModel)throw Object.assign(Error(t('engine.color.deltaModel.error', null, 'typed RAW 카드의 보정 모델이 legacy Work와 다릅니다.')),{code:'RAW_DELTA_LEGACY_UNSUPPORTED'});if(delta.canonical({wheelRange:wheelDefaults,effects:effectDefaults,...card.settings})!==delta.canonical(neutral))throw Object.assign(Error(t('engine.color.deltaRgb.error', null, '센서 delta 카드에는 RGB 보정을 저장할 수 없습니다.')),{code:'RAW_DELTA_RGB'});}}
    const model=assertExecutable(work),visit=step=>{assertCardType(step);assertSettings(step.settings);if(assertExecutable(step.settings)!==model)throw Error(t('engine.color.cardModel.error', null, 'Work와 카드의 처리 모델이 다릅니다.'));for(const child of step.operations || [])visit(child);};for(const step of work.steps)visit(step);return model;
  }
  function createWork(factory,model=legacyModel) {model=assertExecutable(model);return {processingModel:model,optics:normalizeOptics(),activeId:1,nextId:2,steps:[{id:1,settings:{...factory(),processingModel:model},icons:[]}]};}
  function copyWork(work,target=modelOf(work)) {modelOf(work);target=assertExecutable(target);assertWork(work);if(target!==modelOf(work))throw Error(t('engine.color.copyModel.error', null, '다른 처리 모델로의 보정값 자동 이관은 지원하지 않습니다. 새 Work가 필요합니다.'));return structuredClone(work);}
  const processing={editState,legacyModel,sceneModel,modelOf,assertExecutable,assertMaskNode,colorContract,frameColor,assertFrame,stampLegacy,sourceKey,assertWork,createWork,copyWork,
    status(value){try{const model=assertExecutable(value);return {model,supported:true,reason:''};}catch(error){return {model:typeof value==='string'?value:value?.processingModel,supported:false,reason:error.message,code:error.code};}},
    readPreference(value){if(value===undefined)return true;if(typeof value!=='boolean')throw Error(t('engine.color.preference.error', null, '고급 컬러사이언스 설정은 boolean이어야 합니다.'));return value;},
    clonePreservedWork(work){const model=modelOf(work),visit=step=>{if(modelOf(step.settings)!==model)throw Error(t('engine.color.cloneModel.error', null, 'Work와 카드의 처리 모델이 다릅니다.'));for(const child of step.operations || [])visit(child);};for(const step of work.steps)visit(step);return structuredClone(work);}};
  const scalarKeys = ['brightness', 'temperature', 'tint', 'exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'texture', 'clarity', 'dehaze', 'vibrance', 'saturation'];
  const curveKeys = ['master', 'r', 'g', 'b', 'hh', 'hs', 'hl', 'ls', 'ss', 'sl'];
  const colorMixBands = [
    { id: 'red', get name() { return t('engine.color.red.label', null, '빨강'); }, hue: 0, color: '#e45d5d' }, { id: 'orange', get name() { return t('engine.color.orange.label', null, '주황'); }, hue: 30, color: '#e8a15d' },
    { id: 'yellow', get name() { return t('engine.color.yellow.label', null, '노랑'); }, hue: 60, color: '#d9ce62' }, { id: 'green', get name() { return t('engine.color.green.label', null, '초록'); }, hue: 120, color: '#72bf78' },
    { id: 'aqua', get name() { return t('engine.color.aqua.label', null, '비취'); }, hue: 180, color: '#64c6bc' }, { id: 'blue', get name() { return t('engine.color.blue.label', null, '파랑'); }, hue: 240, color: '#6a93d7' },
    { id: 'purple', get name() { return t('engine.color.purple.label', null, '보라'); }, hue: 270, color: '#a380d5' }, { id: 'magenta', get name() { return t('engine.color.magenta.label', null, '자홍'); }, hue: 300, color: '#ce79b5' },
  ];
  const colorMixById = Object.fromEntries(colorMixBands.map(band => [band.id, band]));
  function defaultColorMix() { return { hue: 0, luminance: 0, saturation: 0, range: 90, blend: 100 }; }
  function createColorMixer() { return Object.fromEntries(colorMixBands.map(band => [band.id, defaultColorMix()])); }
  function colorMixWeight(id, options, h, s, l) {
    const band = colorMixById[id]; if (!band) return 0;
    const distance = Math.abs(((h * 360 - band.hue + 540) % 360) - 180), radius = Math.max(1, Number(options.range ?? 90) / 2);
    return (1 - smooth(radius * .35, radius, distance)) * clamp(Number(options.blend ?? 100) / 100) * smooth(0,.1,s*(1-Math.abs(2*l-1)));
  }
  const wheelNames = { get global() { return t('engine.color.global.label', null, '전체'); }, get shadows() { return t('engine.color.shadows.label', null, '어두운 영역'); }, get mids() { return t('engine.color.mids.label', null, '중간 톤'); }, get highlights() { return t('engine.color.highlights.label', null, '밝은 영역'); }, get black() { return t('engine.color.black.label', null, '극암부'); }, get white() { return t('engine.color.white.label', null, '극명부'); } };
  const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
  const linearSrgb = Float64Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  function defaultCurve(key) { return [{ x: 0, y: ['master', 'r', 'g', 'b'].includes(key) ? 0 : .5 }, { x: 1, y: ['master', 'r', 'g', 'b'].includes(key) ? 1 : .5 }]; }
  function wheel(id) { return { id, hue: 0, strength: 0, blend: 50, balance: 0, r: 0, g: 0, b: 0, brightness: 0 }; }
  function wheelRGB(item) {
    const tint = hslToRgb((item.hue || 0) / 360, .85, .5), strength = item.strength || 0;
    return ['r','g','b'].map((key,i) => Number(item[key] || 0) + (tint[i] - .5) * 2 * strength);
  }
  function wheelPosition(item) {
    const rgb=wheelRGB(item),low=Math.min(...rgb),span=Math.max(...rgb)-low;
    return {hue:span>1e-10?rgbToHsl(...rgb.map(v=>(v-low)/span))[0]*360:(item.hue||0),strength:Math.min(100,span/1.7)};
  }
  function setWheelRGB(item, key, value) {
    const rgb=wheelRGB(item);rgb[['r','g','b'].indexOf(key)]=value;
    Object.assign(item,{r:rgb[0],g:rgb[1],b:rgb[2],strength:0}); item.hue=wheelPosition(item).hue;
  }
  function setWheelTint(item, hue, strength) {
    const rgb=wheelRGB(item),mid=(Math.max(...rgb)+Math.min(...rgb))/2,common=Math.abs(mid)<1e-10?0:mid;
    Object.assign(item,{hue,strength,r:common,g:common,b:common});
  }
  function createSettings() {
    return { wheelRange:{...wheelDefaults}, effects:{...effectDefaults}, ...Object.fromEntries(scalarKeys.map(key => [key, 0])), contrastPivot: 1.055 * .18 ** (1 / 2.4) - .055, curves: Object.fromEntries(curveKeys.map(key => [key, defaultCurve(key)])), wheels: ['global', 'shadows', 'mids', 'highlights'].map(wheel), colorMixer: createColorMixer(), masks: [], crop: null, lut: null };
  }
  function effectiveSettings(settings) {
    const amount = clamp(Number(settings.effectStrength ?? 100), 0, 200) / 100;
    if (amount === 1) return settings;
    const out = { ...settings, effectStrength:100, lutMix:Number(settings.lutMix ?? 1)*amount };
    for (const key of scalarKeys) out[key] = Number(settings[key] || 0)*amount;
    const scene=settings.processingModel==='scene-dwg-v1',keys=scene?Object.keys(settings.curves||{}):curveKeys;
    out.curves = Object.fromEntries(keys.map(key => [key,key==="hhRange"?settings.curves[key]:(settings.curves?.[key] || defaultCurve(key)).map(p => {const neutral=(scene?['master','r','g','b','luma']:['master','r','g','b']).includes(key)?p.x:.5;return {...(scene?p:{}),x:p.x,y:neutral+(p.y-neutral)*amount};})]));
    if (settings.curveWarps) out.curveWarps = settings.curveWarps.map(op => ({ ...op, a: Number(op.a || 0) * amount }));
    if (settings.curveWarpPrefix) {
      if (amount === 0) {
        delete out.curveWarpPrefix;
      } else {
        const Q = globalThis.SceneCurves || (typeof module === 'object' && module.exports ? require('./scene-curves.js') : null);
        if (typeof Q?.scaleWarpPrefix !== 'function') {
          throw Object.assign(Error(t('engine.color.curveRange.error', null, 'SceneCurves.scaleWarpPrefix unavailable')), { code: 'SCENE_CURVE_UNAVAILABLE' });
        }
        const scaled = Q.scaleWarpPrefix(settings.curveWarpPrefix, amount);
        if (scaled) out.curveWarpPrefix = scaled;
        else delete out.curveWarpPrefix;
      }
    }
    if (settings.vectorNodes) out.vectorNodes = settings.vectorNodes.map(n => ({ ...n, dH: Number(n.dH || 0) * amount, dS: Number(n.dS || 0) * amount, dL: Number(n.dL || 0) * amount }));
    out.wheels = (settings.wheels || []).map(w => scene&&w.kind==='linear-dwg-offset-v2'?{...w,rgbOffset:w.rgbOffset.map(v=>v*amount)}:{...w,...Object.fromEntries(['strength','r','g','b','brightness'].map(key => [key,Number(w[key] || 0)*amount]))});
    out.colorMixer = Object.fromEntries(Object.entries(settings.colorMixer || {}).map(([id,w]) => [id,{...w,...Object.fromEntries(['hue','saturation','luminance'].map(key => [key,Number(w[key] || 0)*amount]))}]));
    return out;
  }
  function normalizeStrength(settings) {
    let next;
    try { next = effectiveSettings(settings); }
    catch { return {ok:false,reason:t('engine.color.curveRange.error', null, '커브 환산값이 0..1 범위를 넘습니다. 효과 강도를 낮춰 주세요.')}; }
    const outside=(v,lo,hi)=>!Number.isFinite(v)||v<lo-1e-9||v>hi+1e-9;
    for (const key of scalarKeys) if (outside(Number(next[key] || 0),key==='exposure'?-5:-100,key==='exposure'?5:100)) return {ok:false,reason:t('engine.color.scalarRange.error', { field: key }, '{field} 환산값이 편집 범위를 넘습니다. 효과 강도를 낮춰 주세요.')};
    if (Object.values(next.curves || {}).some(points=>Array.isArray(points)&&points.some(p=>outside(p.y,0,1)))) return {ok:false,reason:t('engine.color.curveRange.error', null, '커브 환산값이 0..1 범위를 넘습니다. 효과 강도를 낮춰 주세요.')};
    if ((next.wheels || []).some(w=>w.kind==='linear-dwg-offset-v2'?w.rgbOffset.some(v=>!Number.isFinite(v)||!Number.isFinite(Math.fround(v))):['strength','r','g','b','brightness'].some(k=>outside(Number(w[k] || 0),k==='strength'?0:-100,100)))) return {ok:false,reason:t('engine.color.wheelRange.error', null, '컬러 휠 환산값이 편집 범위를 넘습니다.')};
    if (Object.values(next.colorMixer || {}).some(w=>['hue','saturation','luminance'].some(k=>outside(Number(w[k] || 0),-100,100)))) return {ok:false,reason:t('engine.color.mixerRange.error', null, '색상 조정 환산값이 편집 범위를 넘습니다.')};
    if ((next.vectorNodes || []).some(n => outside(Number(n.dH || 0), -.25, .25) || outside(Number(n.dS || 0), -1, 1) || outside(Number(n.dL || 0), -3, 3))) return {ok:false,reason:t('engine.color.mixerRange.error', null, '색상 조정 환산값이 편집 범위를 넘습니다.')};
    if (next.curveWarps || next.curveWarpPrefix) {
      const Q = globalThis.SceneCurves || (typeof module === 'object' && module.exports ? require('./scene-curves.js') : null);
      if (!Q?.validateWarpPrefix || !Q?.appendWarp || !Q?.validateWarps || !Q?.rollupWarpsToPrefix || !Q?.evalWarpChannel) {
        return {ok:false,reason:t('engine.color.curveRange.error', null, '커브 환산값이 편집 범위를 넘습니다. 효과 강도를 낮춰 주세요.')};
      }
      if (next.curveWarpPrefix) {
        try { Q.validateWarpPrefix(next.curveWarpPrefix); }
        catch { return {ok:false,reason:t('engine.color.curveRange.error', null, '커브 환산값이 0..1 범위를 넘습니다. 효과 강도를 낮춰 주세요.')}; }
      }
      if (next.curveWarps) {
        for (const op of next.curveWarps) {
          if (outside(Number(op.a || 0), -.25, .25)) return {ok:false,reason:t('engine.color.curveRange.error', null, '커브 환산값이 편집 범위를 넘습니다. 효과 강도를 낮춰 주세요.')};
        }
        try {
          const rawScaledWarps = next.curveWarps;
          const rawScaledPrefix = next.curveWarpPrefix ? structuredClone(next.curveWarpPrefix) : undefined;
          let accWarps = [];
          let accPrefix = rawScaledPrefix ? structuredClone(rawScaledPrefix) : undefined;
          const disabledWarps = [];
          let vanishedActive = false;
          let offGridActive = false;
          let totalRolled = 0;
          for (const op of rawScaledWarps) {
            if (op.enabled === false) {
              const p = Math.min(255 / 256, Math.max(1 / 256, Math.round(op.p * 65536) / 65536));
              let a = Math.min(.25, Math.max(-.25, Math.round(Number(op.a || 0) * 1024) / 1024));
              if (a === 0) a = 0;
              if (accWarps.length < Q.maxWarps) accWarps.push({ target: op.target, kind: op.kind, p, a, enabled: false });
              if (disabledWarps.length < Q.maxWarps) disabledWarps.push({ target: op.target, kind: op.kind, p, a, enabled: false });
              continue;
            }
            const rawA = Number(op.a || 0);
            const quantA = Math.min(.25, Math.max(-.25, Math.round(rawA * 1024) / 1024));
            if (rawA !== 0 && quantA === 0) vanishedActive = true;
            if (rawA !== 0 && Math.abs(rawA - quantA) > 1e-12) offGridActive = true;
            const res = Q.appendWarp(accWarps, accPrefix, op, { coalesceDeltaP: 0 });
            accWarps = res.warps;
            accPrefix = res.prefix;
            totalRolled += res.rolledUp || 0;
          }
          // Eliminate directional rounding asymmetry and half-tick erasure/doubling for ALL
          // amplitudes: whenever any active scaled op falls off the canonical 1/1024 grid
          // or quantization drifts beyond tolerance, fold the exact scaled composed curve
          // symmetrically into curveWarpPrefix.
          const activeRaw = rawScaledWarps.filter(op => op && op.enabled !== false && Number(op.a || 0) !== 0);
          if (activeRaw.length) {
            let needsFold = offGridActive || vanishedActive;
            if (!needsFold) {
              let maxQuantErr = 0;
              const sampleGrid = [];
              for (let i = 1; i < 512; i++) sampleGrid.push(i / 512);
              for (const op of activeRaw) sampleGrid.push(op.p);
              for (const ch of ['r', 'g', 'b']) {
                const chPoints = sampleGrid.slice();
                const prefPts = rawScaledPrefix?.[ch];
                if (Array.isArray(prefPts)) {
                  for (let i = 1; i < prefPts.length - 1; i++) {
                    chPoints.push(prefPts[i].x, .5 * (prefPts[i - 1].x + prefPts[i].x));
                  }
                }
                for (let i = 0; i < chPoints.length; i++) {
                  const u = chPoints[i];
                  const exactY = Q.evalWarpChannel(rawScaledWarps, ch, u, 1, rawScaledPrefix);
                  const quantY = Q.evalWarpChannel(accWarps, ch, u, 1, accPrefix);
                  maxQuantErr = Math.max(maxQuantErr, Math.abs(exactY - quantY));
                }
              }
              if ((totalRolled === 0 && maxQuantErr > 1e-7) || maxQuantErr > 5e-4) needsFold = true;
            }
            if (needsFold) {
              const foldedPrefix = Q.rollupWarpsToPrefix(rawScaledPrefix, rawScaledWarps);
              if (foldedPrefix) Q.validateWarpPrefix(foldedPrefix);
              accWarps = disabledWarps;
              accPrefix = foldedPrefix;
            }
          }
          Q.validateWarps(accWarps, 1);
          if (accPrefix) Q.validateWarpPrefix(accPrefix);
          next.curveWarps = accWarps;
          if (accPrefix) next.curveWarpPrefix = accPrefix;
          else delete next.curveWarpPrefix;
        } catch {
          return {ok:false,reason:t('engine.color.curveRange.error', null, '커브 환산값이 편집 범위를 넘습니다. 효과 강도를 낮춰 주세요.')};
        }
      }
    }
    for (const key of [...scalarKeys,'curves','curveWarps','curveWarpPrefix','vectorNodes','wheels','colorMixer']) {
      if (next[key] !== undefined) settings[key] = next[key];
      else if (key === 'curveWarpPrefix') delete settings.curveWarpPrefix;
    }
    settings.lutMix=Number(next.lutMix ?? 1);settings.effectStrength=100;return {ok:true};
  }
  const maskNames = new Map([['linear','선형'],['ellipse','방사형'],['brush','브러쉬'],['group','마스크'],['sky','하늘']]);
  function createMask(kind,id) {
    if(kind==='sky'||kind==='하늘')return {...createMask('linear',id),name:maskNames.get('sky'),angle:-90,width:.45};
    if(kind==='u-point')return {kind,id,space:'photo-v1',version:2,x:.5,y:.5,radius:.25,lumaTolerance:.15,chromaTolerance:.08,feather:.65,invert:false,children:[]};
    if(kind==='group')return {id,version:2,space:'photo-v1',kind:'group',name:maskNames.get(kind),children:[],inverted:false,opacity:1};
    return {id,version:2,name:maskNames.get(kind) || kind,kind,space:'photo-v1',cx:.5,cy:.5,rx:.35,ry:.35,feather:kind==='linear'?1:.65,angle:0,width:.6,opacity:1,inverted:false,children:[],size:.08,flow:1,strokes:[]};
  }
  function maskDisplayName(mask) {
    if (mask.customName) return mask.customName;
    const i18n = globalThis.JSPEi18n ?? (typeof module === 'object' && module.exports ? require('./i18n.js') : null);
    const {kind,name} = mask;
    if (kind === 'u-point') return name || 'U-Point';
    if (kind === 'ai-mask') {
      const key = ['subject', 'person', 'depth'].includes(mask.aiKind) ? mask.aiKind : 'subject';
      if (key === 'person') return i18n ? i18n.t('mask.default.person', null, '인물') : 'Person';
      if (key === 'depth') return i18n ? i18n.t('mask.default.depth', null, '깊이') : 'Depth';
      return i18n ? i18n.t('mask.default.subject', null, '피사체') : 'Subject';
    }
    // A legacy sky mask is stored as a linear gradient.
    const id = kind === '하늘' || (kind === 'linear' && name === maskNames.get('sky')) ? 'sky' : kind;
    const fallback = maskNames.get(id) ?? kind;
    if (name && name !== fallback) return name;
    if (!i18n) return fallback;
    switch (id) {
      case 'sky': return i18n.t('mask.default.sky', null, fallback);
      case 'group': return i18n.t('mask.default.group', null, fallback);
      case 'linear': return i18n.t('mask.default.linear', null, fallback);
      case 'ellipse': return i18n.t('mask.default.ellipse', null, fallback);
      case 'brush': return i18n.t('mask.default.brush', null, fallback);
      default: return name ?? kind;
    }
  }
  function cloneMask(mask,makeId) {
    const result=structuredClone(mask);
    const visit=node=>{node.id=makeId();for(const child of [...(node.children || []),...(node.items || [])])visit(child);for(const stroke of node.strokes || [])stroke.id=makeId();};visit(result);return result;
  }
  function maskQueue(steps) {
    const result=[];const visit=(node,owner)=>{for(const mask of node.settings.masks || [])result.push({step:owner,settings:node.settings,mask});for(const child of node.operations || [])visit(child,owner);};
    for(const step of steps)visit(step,step);return result;
  }
  function reidentifyMasks(step,makeId) {
    step.settings.masks=(step.settings.masks || []).map(mask=>cloneMask(mask,makeId));
    for(const operation of step.operations || [])reidentifyMasks(operation,makeId);
    return step;
  }
  function maskInPhoto(mask,geometry,input) {
    const result=structuredClone(mask);if(result.space==='photo-v1')return result;
    const aspect=geometry.width/geometry.height,inputAspect=input.width/input.height;
    const convert=node=>{
      const center=photoPoint({x:node.cx,y:node.cy},geometry),angle=(node.angle||0)*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle);
      if(node.kind==='ellipse'){
        const axis=(x,y)=>{const p=photoPoint({x:node.cx+(cos*x-sin*y)/input.width,y:node.cy+(sin*x+cos*y)/input.height},geometry);return [(p.x-center.x)*aspect,p.y-center.y];};
        const u=axis(node.rx*input.width,0),v=axis(0,node.ry*input.height),a=u[0]**2+v[0]**2,b=u[0]*u[1]+v[0]*v[1],c=u[1]**2+v[1]**2,d=Math.hypot(a-c,2*b);
        node.rx=Math.sqrt(Math.max(0,(a+c+d)/2))/aspect;node.ry=Math.sqrt(Math.max(0,(a+c-d)/2));node.angle=Math.atan2(2*b,a-c)*90/Math.PI;
      }else if(node.kind==='linear'){
        const sample=p=>{const q=photoOutput(p,geometry);return ((q.x-node.cx)*inputAspect*cos+(q.y-node.cy)*sin)/(node.width*inputAspect/2);};
        const origin=sample(center),gx=sample({x:center.x+1,y:center.y})-origin,gy=sample({x:center.x,y:center.y+1})-origin,norm=Math.hypot(gx/aspect,gy);
        node.angle=Math.atan2(gy,gx/aspect)*180/Math.PI;node.width=2/(norm*aspect);if(node.version!==2)node.feather=1;
      }
      if(['linear','ellipse'].includes(node.kind)){node.cx=center.x;node.cy=center.y;}
      for(const child of [...(node.children || []),...(node.items || [])])convert(child);
      node.version=2;delete node.space;
    };
    convert(result);result.space='photo-v1';return result;
  }
  function maskGeometry(frame) {return frame.maskGeometry || {width:frame.width,height:frame.height,crops:[]};}
  function photoPoint(point,geometry) {
    const crops=geometry?.crops;
    if(!crops||!crops.length)return point;
    for(let i=crops.length-1;i>=0;i--){const item=crops[i];point=outputToMask(point,item.crop,item.width,item.height);}
    return point;
  }
  function photoOutput(point,geometry) {for(const item of geometry?.crops || [])point=maskToOutput(point,item.crop,item.width,item.height);return point;}
  function maskGeometryChain(width,height,settings) {
    const result=[{width,height,crops:[]}];
    for(const setting of settings){const previous=result.at(-1);result.push(setting.crop?{...previous,crops:[...previous.crops,{crop:setting.crop,width,height}]}:previous);if(setting.crop){width=Math.max(1,Math.round(width*setting.crop.w));height=Math.max(1,Math.round(height*setting.crop.h));}}
    return result;
  }
  function sampleCurve(points, x) {
    if (!points || points.length < 2) return x;
    x = clamp(x);
    let i = 0;
    while (i < points.length - 2 && points[i + 1].x < x) i++;
    const p = points[i], q = points[i + 1];
    const dx = Math.max(1e-6, q.x - p.x), t = clamp((x - p.x) / dx);
    const slope = j => (points[j + 1].y - points[j].y) / Math.max(1e-6, points[j + 1].x - points[j].x);
    const tangent = j => {
      if (j === 0) return slope(0);
      if (j === points.length - 1) return slope(j - 1);
      const a = slope(j - 1), b = slope(j);
      return a * b <= 0 ? 0 : 2 * a * b / (a + b);
    };
    return clamp((2 * t ** 3 - 3 * t * t + 1) * p.y + (t ** 3 - 2 * t * t + t) * dx * tangent(i) + (-2 * t ** 3 + 3 * t * t) * q.y + (t ** 3 - t * t) * dx * tangent(i + 1));
  }
  function rgbToHsl(r, g, b, out = [0, 0, 0]) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
    if (d < 1e-9) { out[0] = 0; out[1] = 0; out[2] = l; return out; }
    const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6;
    out[0] = h; out[1] = d / (1 - Math.abs(2 * l - 1)); out[2] = l; return out;
  }
  function hslToRgb(h, s, l, out = [0, 0, 0]) {
    h = ((h % 1) + 1) % 1; s = clamp(s); l = clamp(l);
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h * 6) % 2 - 1)), m = l - c / 2;
    if (h < 1 / 6) { out[0] = c + m; out[1] = x + m; out[2] = 0 + m; }
    else if (h < 2 / 6) { out[0] = x + m; out[1] = c + m; out[2] = 0 + m; }
    else if (h < 3 / 6) { out[0] = 0 + m; out[1] = c + m; out[2] = x + m; }
    else if (h < 4 / 6) { out[0] = 0 + m; out[1] = x + m; out[2] = c + m; }
    else if (h < 5 / 6) { out[0] = x + m; out[1] = 0 + m; out[2] = c + m; }
    else { out[0] = c + m; out[1] = 0 + m; out[2] = x + m; }
    return out;
  }
  function isNeutral(settings) {
    assertExecutable(settings);
    if (settings.__colorRangePreview || settings.lut && Number(settings.lutMix ?? 1)!==0 || settings.crop) return false;
    if (scalarKeys.some(key => Number(settings[key] || 0) !== 0)) return false;
    if ((settings.wheels || []).some(item => item.blend !== 0 && ['strength','r','g','b','brightness'].some(key => Number(item[key] || 0) !== 0))) return false;
    if (Object.values(settings.colorMixer || {}).some(item => item.blend !== 0 && ['hue','luminance','saturation'].some(key => Number(item[key] || 0) !== 0))) return false;
    if ((settings.curveWarps || []).some(op => op && op.enabled !== false && Number(op.a || 0) !== 0)) return false;
    if (settings.curveWarpPrefix && ['r', 'g', 'b'].some(ch => Array.isArray(settings.curveWarpPrefix[ch]) && settings.curveWarpPrefix[ch].some(p => Math.abs(p.y - p.x) > 1e-9))) return false;
    if ((settings.vectorNodes || []).some(n => n && n.enabled !== false && (Number(n.dH || 0) !== 0 || Number(n.dS || 0) !== 0 || Number(n.dL || 0) !== 0))) return false;
    return curveKeys.every(key => (settings.curves?.[key] || defaultCurve(key)).every(point => Math.abs(point.y - (['master', 'r', 'g', 'b'].includes(key) ? point.x : .5)) < 1e-9));
  }
  function wheelWeight(id, l, balance, range) {
    const x = clamp(l - balance / 500);
    if (id === 'global') return clamp(1 + balance / 100 * (l - .5), .25, 1.75);
    if (id === 'black') return 1 - smooth(0, .22, x);
    if(range&&(range.low!==.4||range.high!==.6||range.falloff!==.5)){
      const r=.005+.195*range.falloff;
      const zone=t=>smooth(Math.max(0,t-r),Math.min(1,t+r),x);
      if(id==='shadows')return 1-zone(range.low);
      if(id==='mids')return zone(range.low)*(1-zone(range.high));
      if(id==='highlights')return zone(range.high);
    }
    if (id === 'shadows') return 1 - smooth(.12, .52, x);
    if (id === 'mids') return smooth(.08, .45, x) * (1 - smooth(.55, .92, x));
    if (id === 'highlights') return smooth(.48, .88, x);
    return smooth(.78, 1, x);
  }
  function localContrast(data, width, height, radius, amount) {
    if (!amount) return data;
    const out = pixelArray(data);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const left = (y * width + clamp(x - radius, 0, width - 1)) * 4;
      const right = (y * width + clamp(x + radius, 0, width - 1)) * 4;
      const top = (clamp(y - radius, 0, height - 1) * width + x) * 4;
      const bottom = (clamp(y + radius, 0, height - 1) * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        // Keep the original reduction order, including its initial zero.
        const mean = (data[i + c] + (0 + data[left + c] + data[right + c] + data[top + c] + data[bottom + c])) / 5;
        out[i + c] = data[i + c] + (data[i + c] - mean) * amount;
      }
    }
    return out;
  }
  function pixelArray(source, values = source) { return source instanceof Float32Array ? new Float32Array(values) : new Uint8ClampedArray(values); }
  function applyColor(frame, settings, inputTap) {
    settings=effectiveSettings(settings);
    if (!inputTap && isNeutral(settings)) return frame;
    const floating = frame.data instanceof Float32Array;
    const outputValue = floating ? value => value : clamp;
    const get = key => Number(settings[key] || 0);
    const luts = Object.fromEntries(curveKeys.map(key => [key, Array.from({ length: 256 }, (_, index) => sampleCurve(settings.curves?.[key] || defaultCurve(key), index / 255))]));
    // Bind each table once; the pixel loop does not need string-key dispatch.
    const sampler = key => {
      const table = luts[key], extended = ['master','r','g','b'].includes(key);
      if (!floating) return value => table[Math.round(clamp(value) * 255)];
      return value => {
        const clipped = clamp(value), index = clipped * 255;
        const a = Math.floor(index), b = Math.min(255, a + 1);
        const result = table[a] + (table[b] - table[a]) * (index - a);
        return extended ? result + value - clipped : result;
      };
    };
    const master = sampler('master'), red = sampler('r'), green = sampler('g'), blue = sampler('b');
    const hh = sampler('hh'), hs = sampler('hs'), hl = sampler('hl'), ls = sampler('ls'), ss = sampler('ss'), sl = sampler('sl');
    const wheels = (settings.wheels || []).filter(item => ['strength','r','g','b','brightness'].some(key => Number(item[key] || 0))).map(item => ({ ...item, rgb: wheelRGB(item), brightness: Number(item.brightness || 0), blendWeight: (item.blend ?? 50) / 100 }));
    const mixer = colorMixBands.filter(band => { const item=settings.colorMixer?.[band.id]; return item && item.blend!==0 && ['hue','luminance','saturation'].some(key=>Number(item[key]||0)!==0); }).map(band => {
      const item = settings.colorMixer[band.id];
      return {id:band.id, options:item, hue:Number(item.hue||0)/600, saturation:Number(item.saturation||0)/100, luminance:Number(item.luminance||0)/200};
    });
    const previewBand = colorMixBands.find(band => band.id === settings.__colorRangePreview);
    const previewOptions = previewBand ? settings.colorMixer?.[previewBand.id] || defaultColorMix() : null;
    const previewTint = previewBand ? hslToRgb(previewBand.hue/360,1,.55) : null;
    const out = inputTap ? frame.data : pixelArray(frame.data, frame.data.length);
    const exposure = 2 ** get('exposure') * (1 + get('brightness') / 100);
    const contrast = Math.max(0, 1 + get('contrast') / 100 + get('dehaze') / 200);
    const redGain = exposure * (1 + get('temperature') * .003) * (1 + get('tint') * .0015);
    const greenGain = exposure * (1 - get('tint') * .003);
    const blueGain = exposure * (1 - get('temperature') * .003) * (1 + get('tint') * .0015);
    const shadows = get('shadows') / 400, highlights = get('highlights') / 400;
    const whites = get('whites') / 500, blacks = get('blacks') / 500, haze = get('dehaze') / 2000;
    const saturation = get('saturation') / 100, vibrance = get('vibrance') / 100;
    // Missing pivot belongs to saved legacy work; retain its encoded 0.5 midpoint.
    // Only contrast moves this offset, leaving the existing dehaze contribution intact.
    const pivotShift = (.5 - clamp(settings.contrastPivot ?? .5)) * get('contrast') / 100;
    const previewMaskGeom = previewBand ? maskGeometry(frame) : null;
    const hslScratch = [0, 0, 0], rgbScratch = [0, 0, 0];
    for (let i = 0; i < out.length; i += 4) {
      let r = frame.data[i] / 255, g = frame.data[i + 1] / 255, b = frame.data[i + 2] / 255;
      r *= redGain;
      g *= greenGain;
      b *= blueGain;
      const y = clamp(.2126 * r + .7152 * g + .0722 * b);
      const tone = shadows * (1 - y) ** 2 + highlights * y ** 2 + whites * y ** 6 + blacks * (1 - y) ** 6 - haze;
      r = outputValue((r + tone - .5) * contrast + .5 + pivotShift); g = outputValue((g + tone - .5) * contrast + .5 + pivotShift); b = outputValue((b + tone - .5) * contrast + .5 + pivotShift);
      // Diagnostics observe the same pre-curve values without an SDR output roundtrip.
      if(inputTap?.key==='master'){inputTap.add(r,g,b,frame.data[i+3]);continue;}
      if(inputTap && ['r','g','b'].includes(inputTap.key)){inputTap.add(master(r),master(g),master(b),frame.data[i+3]);continue;}
      r = red(master(r)); g = green(master(g)); b = blue(master(b));
      // Normalize the extended RGB envelope for bounded HSL tools, then restore it.
      const low = floating ? Math.min(0, r, g, b) : 0, span = floating ? Math.max(1, r, g, b) - low : 1;
      r = (r - low) / span; g = (g - low) / span; b = (b - low) / span;
      let [h, s, l] = rgbToHsl(r, g, b, hslScratch);
      const originalH = h, originalS = s, originalL = l;
      if(inputTap){inputTap.add(originalH,originalS,originalL,frame.data[i+3]);continue;}
      if (previewBand) {
        const spatial = settings.masks?.length ? maskAlpha(settings.masks,(i/4%frame.width+.5)/frame.width,(Math.floor(i/4/frame.width)+.5)/frame.height,frame.width/frame.height,previewMaskGeom) : settings.maskScope ? 0 : 1;
        const alpha = colorMixWeight(previewBand.id,previewOptions,originalH,originalS,originalL) * spatial;
        const strength = alpha ** .65, gray = .2126*r+.7152*g+.0722*b;
        for(let c=0;c<3;c++)out[i+c]=(gray*(1-strength)+previewTint[c]*strength)*255;
        out[i+3]=frame.data[i+3]; continue;
      }
      h += hh(originalH) - .5;
      s *= 1 + saturation + vibrance * (1 - s);
      s *= 2 * hs(originalH) * 2 * ls(originalL) * 2 * ss(originalS);
      l += hl(originalH) - .5;
      l += sl(originalS) - .5;
      if (mixer.length) {
        let hueShift=0,saturationShift=0,lightShift=0;
        for(const band of mixer){const weight=colorMixWeight(band.id,band.options,originalH,originalS,originalL);hueShift+=band.hue*weight;saturationShift+=band.saturation*weight;lightShift+=band.luminance*weight;}
        h+=hueShift;s*=1+saturationShift;l+=lightShift;
      }
      [r, g, b] = hslToRgb(h, s, l, rgbScratch);
      r = r * span + low; g = g * span + low; b = b * span + low;
      for (const item of wheels) {
        const weight = item.blendWeight * wheelWeight(item.id, originalL, item.balance ?? 0,settings.wheelRange) * .35 / 100, brightness = item.brightness;
        r += (item.rgb[0] + brightness) * weight; g += (item.rgb[1] + brightness) * weight; b += (item.rgb[2] + brightness) * weight;
      }
      if(settings.lut&&Number(settings.lutMix ?? 1)!==0){const sampled=sampleLut(settings.lut,r,g,b),mix=Number(settings.lutMix ?? 1);if(mix===1)[r,g,b]=sampled;else{r+=(sampled[0]-r)*mix;g+=(sampled[1]-g)*mix;b+=(sampled[2]-b)*mix;}}
      out[i] = outputValue(r) * 255; out[i + 1] = outputValue(g) * 255; out[i + 2] = outputValue(b) * 255; out[i + 3] = frame.data[i + 3];
    }
    if(inputTap)return frame;
    if(previewBand)return { ...frame, data: out };
    let data = localContrast(out, frame.width, frame.height, 1, get('texture') / 100 * .6);
    data = localContrast(data, frame.width, frame.height, 3, get('clarity') / 100 * .9);
    return { ...frame, data };
  }
  async function curveInputHistogram(frame,settings,key,resolution,{current=()=>true,yieldTask=()=>new Promise(resolve=>setTimeout(resolve,0))}={}) {
    if(!curveKeys.includes(key))throw new RangeError(t('engine.color.unknownLegacyCurve.error', null, 'Unknown legacy curve'));
    const bins=new Float64Array(Math.max(2,Math.min(2048,Math.ceil(resolution)))),tone=['master','r','g','b'].includes(key);
    const channel=tone?['r','g','b'].indexOf(key):{h:0,s:1,l:2}[key[0]];
    let sourcePixels=0,samples=0,below=0,above=0,nonfinite=0;
    const add=value=>{if(!Number.isFinite(value)){nonfinite++;return;}samples++;if(value<0)below++;if(value>1)above++;bins[Math.min(bins.length-1,Math.floor(clamp(value)*bins.length))]++;};
    const tap={key,add:(r,g,b,alpha)=>{if(!(alpha>0))return;sourcePixels++;if(key==='master'){add(r);add(g);add(b);}else add([r,g,b][channel]);}};
    const checkpoint=()=>{if(!current())throw new DOMException(t('engine.color.curveInputChanged.error', null, 'Curve input changed'),'AbortError');};
    for(let start=0;start<frame.data.length;start+=16384){checkpoint();applyColor({...frame,data:frame.data.subarray(start,start+16384)},settings,tap);await yieldTask();}
    checkpoint();return {bins,sourcePixels,samples,below,above,nonfinite,sourceId:frame.colorContract?.sourceId||frame.sourceId||'',space:tone?'legacy-encoded-srgb-input':'legacy-envelope-hsl-input',axis:tone?key:key[0],domain:{min:0,max:1,key:'legacy'}};
  }
  function settingsChain(steps, activeId) {
    const chain = [];
    const append = step => { if(step.type==='raw-delta')return;for (const child of step.operations || []) append(child); chain.push(step.settings); };
    const index = steps.findIndex(step => step.id === activeId);
    if (index < 0) return chain;
    for (const step of steps.slice(index).reverse()) append(step);
    return chain;
  }
  // Legacy frames are signed sRGB in 0..255 units. Cross the transfer and
  // primaries boundary only for the new scene-linear operations.
  const scene=()=>globalThis.SceneColor||require('./scene-color.js');
  const profile={gamut:'srgb',transfer:'srgb',white:'D65',reference:'display-relative'};
  const linear=(d,i)=>scene().lut.inputToDwg([d[i]/255,d[i+1]/255,d[i+2]/255],profile);
  const pinLab=(d,i)=>scene().oklab.toLab(linear(d,i));
  function encodePixel(rgb,d,i){
    const v=scene().lut.fromDwg(rgb,profile);
    for(let c=0;c<3;c++)d[i+c]=v[c]*255;
  }
  const fx={
    prepare(s,...args){return s.effects?.grainAmount||s.effects?.vignetteAmount||s.filmStock?scene().fx.prepare(s,...args):null;},
    pixel(ctx,data,i,x,y){
      const rgb=linear(data,i);scene().fx.pixel(ctx,rgb,0,x,y);encodePixel(rgb,data,i);
    }
  };
  const optics={
    prepare:(...args)=>scene().optics.prepare(...args),
    bounds:(...args)=>scene().optics.bounds(...args),
    row(ctx,input,out,y,...args){
      if(!y){
        ctx.linear={...input,data:new Float32Array(input.data.length)};
        for(let i=0;i<input.data.length;i+=4){
          ctx.linear.data.set(linear(input.data,i),i);
          ctx.linear.data[i+3]=input.data[i+3];
        }
      }
      scene().optics.row(ctx,ctx.linear,out,y,...args);
      for(let i=y*out.width*4;i<(y+1)*out.width*4;i+=4)encodePixel(out.data.subarray(i,i+3),out.data,i);
      if(y===out.height-1)delete ctx.linear;
    }
  };
  function render(base, settingsList) {
    assertFrame(base);for(const setting of settingsList)assertExecutable(setting);
    let frame = { ...base, data: pixelArray(base.data) };
    for (const settings of settingsList) {
      if(settings.optics){
        const ctx=optics.prepare(settings.optics,frame.width,frame.height,frame.metadata);
        const out={...frame,data:new Float32Array(frame.data.length)};
        for(let y=0;y<out.height;y++)optics.row(ctx,frame,out,y);
        frame=out;continue;
      }
      const colored = applyColor(frame, settings);
      if ((settings.masks?.length || settings.maskScope) && !settings.__colorRangePreview) {
        const data = pixelArray(colored.data),refs=new Map(),geometry=maskGeometry(frame);
        for(const pin of pins(settings.masks)){
          const p=pinPoint(pin,geometry,frame);refs.set(pin,pinLab(frame.data,(p.y*frame.width+p.x)*4));
        }
        for (let y = 0; y < frame.height; y++) for (let x = 0; x < frame.width; x++) {
          const alpha = settings.masks?.length ? maskAlpha(settings.masks,(x+.5)/frame.width,(y+.5)/frame.height,frame.width/frame.height,geometry,refs.size?{refs,lab:pinLab(frame.data,(y*frame.width+x)*4)}:null) : 0, i=(y*frame.width+x)*4;
          for (let c = 0; c < 3; c++) data[i + c] = frame.data[i + c] + (colored.data[i + c] - frame.data[i + c]) * alpha;
        }
        frame = { ...frame, data };
      } else frame = colored;
      if (settings.crop) frame = cropFrame(frame, settings.crop);
      const post=fx.prepare(settings,frame.width,frame.height,base.colorContract?.sourceId||base.sourceId||base.id);
      if(post){
        for(let y=0;y<frame.height;y++)for(let x=0;x<frame.width;x++)fx.pixel(post,frame.data,(y*frame.width+x)*4,x,y);
      }
    }
    return frame;
  }
  function ellipseInnerScale(mask) { return 1 - clamp(Number(mask.feather ?? .65)); }
  const brushGrids=new WeakMap();
  function brushGrid(mask,aspect) {
    const cached=brushGrids.get(mask);if(cached&&cached.revision===(mask.revision||0)&&cached.aspect===aspect)return cached.cells;
    const cells=new Map();
    for(const stroke of mask.strokes || [])for(let i=0;i<stroke.points.length;i++){
      const a=stroke.points[Math.max(0,i-1)],b=stroke.points[i],radius=Math.max(.0001,stroke.size/2),dx=(b.x-a.x)*aspect,dy=b.y-a.y;
      const segment={a,b,dx,dy,radius,inner:radius*(1-clamp(stroke.feather ?? .65)),opacity:clamp(stroke.opacity ?? 1)};
      const x0=Math.max(0,Math.floor((Math.min(a.x,b.x)-radius/aspect)*32)),x1=Math.min(31,Math.floor((Math.max(a.x,b.x)+radius/aspect)*32));
      const y0=Math.max(0,Math.floor((Math.min(a.y,b.y)-radius)*32)),y1=Math.min(31,Math.floor((Math.max(a.y,b.y)+radius)*32));
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){const key=y*32+x;let list=cells.get(key);if(!list)cells.set(key,list=[]);list.push(segment);}
    }
    brushGrids.set(mask,{revision:mask.revision||0,aspect,cells});return cells;
  }
  function pins(masks){
    const result=[];
    function visit(m){
      if(m.kind==='u-point')result.push(m);
      for(const child of [...(m.children||[]),...(m.items||[])])visit(child);
    }
    masks?.forEach(visit);return result;
  }
  function pinPoint(m,geometry,size){
    const p=m.space==='photo-v1'?photoOutput(m,geometry):m;
    return {x:clamp(Math.floor(p.x*size.width),0,size.width-1),y:clamp(Math.floor(p.y*size.height),0,size.height-1)};
  }
  const maskTrigCache=new WeakMap();
  function maskTrig(mask,rawAngle){
    let entry=maskTrigCache.get(mask);
    if(entry&&Object.is(entry.raw,rawAngle))return entry;
    const rad=rawAngle*Math.PI/180;
    entry={raw:rawAngle,cos:Math.cos(rad),sin:Math.sin(rad)};
    maskTrigCache.set(mask,entry);
    return entry;
  }
  function maskValue(mask, x, y, aspect = 1, geometry = null, samples=null) {
    if(mask.space==='photo-v1'&&geometry){
      if(geometry.crops&&geometry.crops.length){const p=photoPoint({x,y},geometry);x=p.x;y=p.y;}
      aspect=geometry.width/geometry.height;
    }
    let value;
    if (mask.kind === 'union') {
      value = 0;
      const items = mask.items;
      for (let i = 0; i < items.length; i++) value = Math.max(value, maskValue(items[i], x, y, aspect, null, samples));
    }
    else if(mask.kind==='u-point'){
      const target=samples?.refs.get(mask),lab=samples?.lab;
      const d=Math.hypot((x-mask.x)*aspect,y-mask.y)/mask.radius;
      const feather=mask.feather??.65;
      const radial=feather?1-smooth(1-feather,1,d):Number(d<=1);
      const similarity=(delta,tolerance)=>1-smooth(0,Math.max(1e-6,tolerance),delta);
      value=radial;
      if(target&&lab)value*=similarity(Math.abs(lab[0]-target[0]),mask.lumaTolerance??.15)*
        similarity(Math.hypot(lab[1]-target[1],lab[2]-target[2]),mask.chromaTolerance??.08);
    }
    else if (mask.kind === 'ellipse') {
      const trig = maskTrig(mask, mask.angle || 0), dx = (x - mask.cx) * aspect, dy = y - mask.cy;
      const minimum=mask.version===2?1e-6:.01;
      const distance = Math.hypot((trig.cos * dx + trig.sin * dy) / (Math.max(minimum, mask.rx) * aspect), (-trig.sin * dx + trig.cos * dy) / Math.max(minimum, mask.ry));
      const innerScale = ellipseInnerScale(mask);
      value = innerScale === 1 ? (distance <= 1 ? 1 : 0) : 1 - smooth(innerScale, 1, distance);
    } else if (mask.kind === 'linear') {
      const trig = maskTrig(mask, mask.angle);
      const d=(x-mask.cx)*aspect*trig.cos+(y-mask.cy)*trig.sin,half=mask.width*aspect*Number(mask.version===2?mask.feather ?? 1:1)/2;
      value=half>0?smooth(-half,half,d):Number(d>=0);
    } else if(mask.kind==='ai-mask'){
      const payload=samples?.aiMattes?.get(mask.payloadRef)||globalThis.JspeAIMaskCache?.get?.(mask.payloadRef);
      const aiMaskMod=globalThis.JspeAIMask||(typeof module==='object'&&module.exports?require('./ai-mask.js'):null);
      if(payload?.data&&aiMaskMod){
        value=aiMaskMod.sampleMatteAtPhotoUV(payload.data,payload.width||mask.mapWidth,payload.height||mask.mapHeight,x,y,{
          bitDepth:payload.bitDepth||(mask.aiKind==='depth'?16:8),
          expand:mask.expand??0,feather:mask.feather??0,inverted:false,opacity:1,
          depthRange:mask.aiKind==='depth'?mask.depthRange:null
        });
      }else value=0;
    } else if(mask.kind==='brush') {
      value=0;
      if(x>=0&&x<=1&&y>=0&&y<=1)for(const part of brushGrid(mask,aspect).get(Math.min(31,Math.floor(y*32))*32+Math.min(31,Math.floor(x*32))) || []){
        const {a,dx,dy,radius,inner,opacity}=part,px=(x-a.x)*aspect,py=y-a.y,t=dx*dx+dy*dy?clamp((px*dx+py*dy)/(dx*dx+dy*dy)):0,distance=Math.hypot(px-t*dx,py-t*dy);
        value=Math.max(value,(inner===radius?Number(distance<=radius):1-smooth(inner,radius,distance))*opacity);
      }
    } else value = 0;
    const children = mask.children;
    if (children && children.length) {
      for (let i = 0; i < children.length; i++) {
        const child = children[i], a = maskValue(child, x, y, aspect, null, samples);
        value = child.mode === 'subtract' ? value * (1 - a) : Math.max(value, a);
      }
    }
    return clamp((mask.inverted||mask.invert?1-value:value)*Number(mask.opacity ?? 1));
  }
  function maskAlpha(masks,x,y,aspect=1,geometry=null,samples=null) {
    const len=masks.length;
    if(!len)return 1;
    let best=maskValue(masks[0],x,y,aspect,geometry,samples);
    for(let i=1;i<len;i++)best=Math.max(best,maskValue(masks[i],x,y,aspect,geometry,samples));
    return best;
  }
  // Legacy recipes omit fit and retain their original mapping. Cover scales the
  // image, not the output rectangle. An affine map's extrema are its corners.
  function cropScale(crop, width, height) {
    if (crop?.fit !== 'cover') return 1;
    const a = crop.rotation * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    let scale = 1;
    for (const x of [crop.x, crop.x + crop.w]) for (const y of [crop.y, crop.y + crop.h]) {
      const px = (x - .5 - (crop.offsetX || 0)) * width, py = (y - .5 - (crop.offsetY || 0)) * height;
      scale = Math.max(scale, Math.abs(cos * px + sin * py) * 2 / width, Math.abs(-sin * px + cos * py) * 2 / height);
    }
    return Math.max(scale, Number.isFinite(crop.zoom) ? Math.min(16, crop.zoom) : 1);
  }
  function panCrop(crop, dx, dy, width, height) {
    const scale=cropScale(crop,width,height),angle=crop.rotation*Math.PI/180,cos=Math.cos(angle),sin=Math.sin(angle);
    const xs=[],ys=[];
    for(const x of [crop.x,crop.x+crop.w])for(const y of [crop.y,crop.y+crop.h]){
      const px=(x-.5)*width,py=(y-.5)*height;xs.push(cos*px+sin*py);ys.push(-sin*px+cos*py);
    }
    const tx=((crop.offsetX||0)+dx)*width,ty=((crop.offsetY||0)+dy)*height;
    const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
    const x=clamp(cos*tx+sin*ty,Math.max(...xs)-scale*width/2,Math.min(...xs)+scale*width/2);
    const y=clamp(-sin*tx+cos*ty,Math.max(...ys)-scale*height/2,Math.min(...ys)+scale*height/2);
    return {...crop,zoom:scale,offsetX:(cos*x-sin*y)/width,offsetY:(sin*x+cos*y)/height};
  }
  function maskToOutput(point, crop, width, height) {
    if (!crop) return { ...point };
    const scale = cropScale(crop, width, height), angle = crop.rotation * Math.PI / 180, x = (point.x - .5) * width * scale * (crop.flipX ? -1 : 1), y = (point.y - .5) * height * scale;
    return { x: ((Math.cos(angle) * x - Math.sin(angle) * y) / width + .5 + (crop.offsetX || 0) - crop.x) / crop.w, y: ((Math.sin(angle) * x + Math.cos(angle) * y) / height + .5 + (crop.offsetY || 0) - crop.y) / crop.h };
  }
  function outputToMask(point, crop, width, height) {
    if (!crop) return { ...point };
    const angle = crop.rotation * Math.PI / 180, x = (crop.x + point.x * crop.w - .5 - (crop.offsetX || 0)) * width, y = (crop.y + point.y * crop.h - .5 - (crop.offsetY || 0)) * height;
    const scale = cropScale(crop, width, height);
    return { x: (Math.cos(angle) * x + Math.sin(angle) * y) / (width * scale) * (crop.flipX ? -1 : 1) + .5, y: (-Math.sin(angle) * x + Math.cos(angle) * y) / (height * scale) + .5 };
  }
  function cropFrame(frame, crop) {
    const width = Math.max(1, Math.round(frame.width * crop.w)), height = Math.max(1, Math.round(frame.height * crop.h));
    const data = pixelArray(frame.data, width * height * 4), angle = crop.rotation * Math.PI / 180, scale = cropScale(crop, frame.width, frame.height), cos = Math.cos(angle) / scale, sin = Math.sin(angle) / scale;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const px = (crop.x + (x + .5) / width * crop.w - .5 - (crop.offsetX || 0)) * frame.width, py = (crop.y + (y + .5) / height * crop.h - .5 - (crop.offsetY || 0)) * frame.height;
      const sx = Math.floor((cos * px + sin * py) * (crop.flipX ? -1 : 1) + frame.width / 2), sy = Math.floor(-sin * px + cos * py + frame.height / 2);
      if (sx < 0 || sx >= frame.width || sy < 0 || sy >= frame.height) continue;
      data.set(frame.data.subarray((sy * frame.width + sx) * 4, (sy * frame.width + sx) * 4 + 4), (y * width + x) * 4);
    }
    if(crop.x===0&&crop.y===0&&crop.w===1&&crop.h===1&&!crop.rotation&&!crop.flipX&&!crop.offsetX&&!crop.offsetY)return {...frame,width,height,data};
    const geometry=maskGeometry(frame);
    return {...frame,width,height,data,maskGeometry:{...geometry,crops:[...geometry.crops,{crop:{...crop},width:frame.width,height:frame.height}]}};
  }
  function parseCube(text) {
    let size = 0, title = t('engine.color.importedLut.label', null, '가져온 LUT'), min = [0, 0, 0], max = [1, 1, 1]; const rows = [], seen = new Set(); let dataStarted = false;
    for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n|\r/)) {
      const line = raw.trim(); if (!line || line.startsWith('#')) continue;
      const [key, ...parts] = line.split(/\s+/);
      if (/^[A-Za-z_]/.test(key)) {
        if (seen.has(key) || dataStarted) throw new Error(t('engine.color.headerOrder.error', null, 'LUT 헤더가 중복되거나 데이터 뒤에 있습니다.')); seen.add(key);
        if (key === 'TITLE') { const match = /^TITLE\s+"([^"\r\n]*)"$/.exec(line); if (!match) throw new Error(t('engine.color.titleSyntax.error', null, 'LUT 제목 형식 오류')); title = match[1]; }
        else if (key === 'LUT_3D_SIZE') { size = Number(parts[0]); if (parts.length !== 1 || !Number.isInteger(size) || size < 2 || size > 65) throw new Error(t('engine.color.gridSize.error', null, '시안은 2~65 크기의 3D LUT를 지원합니다.')); }
        else if (key === 'DOMAIN_MIN' || key === 'DOMAIN_MAX') { const values = parts.map(Number); if (values.length !== 3 || !values.every(Number.isFinite)) throw new Error(t('engine.color.domainFormat.error', null, 'LUT 입력 범위 오류')); if (key === 'DOMAIN_MIN') min = values; else max = values; }
        else throw new Error(t('engine.color.unknownHeader.error', null, '지원하지 않는 LUT 헤더입니다. 3D .cube 파일을 사용하세요.'));
      } else {
        dataStarted = true; const values = line.split(/\s+/).map(Number); if (values.length !== 3 || !values.every(Number.isFinite)) throw new Error(t('engine.color.dataFormat.error', null, 'LUT 데이터 오류')); rows.push(...values);
        if (rows.length > 65 ** 3 * 3) throw new Error(t('engine.color.fileSize.error', null, 'LUT 파일이 너무 큽니다.'));
      }
    }
    if (!size || rows.length !== size ** 3 * 3 || min.some((v, i) => v >= max[i])) throw new Error(t('engine.color.dimensionMismatch.error', null, 'LUT 크기, 행 수 또는 입력 범위가 맞지 않습니다.'));
    return { size, title, min, max, data: rows };
  }
  function sampleLut(lut, r, g, b) {
    const pos = [r, g, b].map((v, i) => clamp((v - lut.min[i]) / (lut.max[i] - lut.min[i])) * (lut.size - 1)), lo = pos.map(Math.floor), hi = lo.map(v => Math.min(lut.size - 1, v + 1)), t = pos.map((v, i) => v - lo[i]), result = [0, 0, 0];
    for (let z = 0; z < 2; z++) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      const weight = (x ? t[0] : 1 - t[0]) * (y ? t[1] : 1 - t[1]) * (z ? t[2] : 1 - t[2]), at = ((x ? hi[0] : lo[0]) + lut.size * (y ? hi[1] : lo[1]) + lut.size ** 2 * (z ? hi[2] : lo[2])) * 3;
      for (let c = 0; c < 3; c++) result[c] += lut.data[at + c] * weight;
    }
    return result;
  }
  function operationSettings(step) { return [...(step.operations || []).flatMap(operationSettings), step.settings]; }
  function assertCube(step) {
    const chain = operationSettings(step);
    for(const setting of chain)assertExecutable(setting);
    if (chain.some(s => s.masks?.length || s.maskScope || s.crop || s.texture || s.clarity || s.dehaze || s.filmStock || s.effects?.grainAmount || s.effects?.vignetteAmount)) throw new Error(t('engine.color.bakeUnsupported.error', null, '마스크·자르기·텍스처·부분 대비는 LUT에 담을 수 없습니다. 해당 기능이 없는 색보정 카드를 선택하세요.'));
    if(chain.every(s=>isNeutral(effectiveSettings(s))))throw Object.assign(Error(t('engine.color.bakeEmpty.error', null, '색보정 변경값이 있는 카드가 없습니다')),{code:'LUT_BAKE_EMPTY'});
    return chain;
  }
  function exportCube(step, size = 33) {
    const chain=assertCube(step);
    const data = new Uint8ClampedArray(size ** 3 * 4); let at = 0;
    for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) { data[at++] = r / (size - 1) * 255; data[at++] = g / (size - 1) * 255; data[at++] = b / (size - 1) * 255; data[at++] = 255; }
    const frame = render({ width: size ** 3, height: 1, data }, chain), lines = ['TITLE "REA SDR color work"', '# Sampled from 8-bit SDR preview; 33-point interpolation is approximate.', `LUT_3D_SIZE ${size}`, 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1'];
    for (let i = 0; i < frame.data.length; i += 4) lines.push([0,1,2].map(c => (frame.data[i + c] / 255).toFixed(7)).join(' '));
    return lines.join('\n') + '\n';
  }
  // M6 Exact 2.25 MiB Integer HSL Classifier + Rational-Tie Correction Bitmap.
  // Matches Math.round(rgbToHsl(R/255, G/255, B/255) * last) across all
  // 16,777,216 RGB8 triples with 0 mismatches for any integer resolution in [2..2048].
  const hslClassifierCache = new Map();
  function hslClassifier(resolution) {
    if (!Number.isInteger(resolution) || resolution < 2 || resolution > 2048) return null;
    let entry = hslClassifierCache.get(resolution);
    if (entry) {
      hslClassifierCache.delete(resolution);
      hslClassifierCache.set(resolution, entry);
      return entry;
    }
    const last = resolution - 1;
    const sl = new Uint32Array(65536);
    for (let M = 0; M < 256; M++) {
      const fM = M / 255;
      const row = M << 8;
      for (let m = 0; m <= M; m++) {
        const fm = m / 255, d = fM - fm, l = (fM + fm) / 2;
        const s = d < 1e-9 ? 0 : d / (1 - Math.abs(2 * l - 1));
        sl[row | m] = (Math.round(s * last) << 16) | Math.round(l * last);
      }
    }
    // Only exact half-integer rational hues (2*last*p + q) % (2*q) === 0 can
    // differ by -1 under IEEE-754 float64 evaluation of rgbToHsl(R/255,...).
    const tie = new Uint8Array(1 << 21);
    for (let D = 1; D < 256; D++) {
      const q = 6 * D, twoQ = 12 * D, maxM = 255 - D;
      for (let p = 0; p < q; p++) {
        const num = 2 * last * p + q;
        if (num % twoQ !== 0) continue;
        const intBin = num / twoQ;
        const sec = Math.floor(p / D), rem = p - sec * D;
        for (let m = 0; m <= maxM; m++) {
          const M = m + D;
          let R, G, B;
          if (sec === 0) { R = M; G = m + rem; B = m; }
          else if (sec === 1) { R = M - rem; G = M; B = m; }
          else if (sec === 2) { R = m; G = M; B = m + rem; }
          else if (sec === 3) { R = m; G = M - rem; B = M; }
          else if (sec === 4) { R = m + rem; G = m; B = M; }
          else { R = M; G = m; B = M - rem; }
          const r = R / 255, g = G / 255, b = B / 255;
          const d = M / 255 - m / 255;
          const h = M === R ? ((g - b) / d + (g < b ? 6 : 0)) / 6
            : M === G ? ((b - r) / d + 2) / 6
            : ((r - g) / d + 4) / 6;
          if (Math.round(h * last) !== intBin) {
            const rgb24 = (R << 16) | (G << 8) | B;
            tie[rgb24 >>> 3] |= 1 << (rgb24 & 7);
          }
        }
      }
    }
    const rgb = Uint32Array.from({ length: 256 }, (_, v) => Math.round(v / 255 * last));
    entry = { resolution, last, sl, tie, rgb };
    if (hslClassifierCache.size >= 2) hslClassifierCache.delete(hslClassifierCache.keys().next().value);
    hslClassifierCache.set(resolution, entry);
    return entry;
  }
  Object.defineProperty(hslClassifier, 'cacheSize', { get: () => hslClassifierCache.size });
  function histogram(frame, resolution = 256, options = null) {
    return histograms(frame, [resolution], options)[0];
  }
  // Exact integer weighted SDR white bin: (2126*R + 7152*G + 722*B) / 2 in 0..1275000.
  // Matches WGSL persistentHistShader & waveformShader identically with zero f64/f32 tie drift.
  function sdrWhiteBin(R, G, B, last) {
    return Math.floor(((1063 * R + 3576 * G + 361 * B) * last + 637500) / 1275000);
  }
  function histograms(frame, resolutions, options = null) {
    if(frame.sceneAnalysis)return globalThis.SceneAnalysis.histograms(frame,resolutions,frame.height,options);
    const data = frame.data, len = data.length;
    const isByte = data instanceof Uint8ClampedArray || data instanceof Uint8Array;
    const rgbWhiteOnly = options?.channels === 'rgb-white';
    if (rgbWhiteOnly && isByte && resolutions.length === 1) {
      const resolution = resolutions[0], last = resolution - 1;
      const rgb = Uint32Array.from({ length: 256 }, (_, v) => Math.round(v / 255 * last));
      const bins = { r: new Uint32Array(resolution), g: new Uint32Array(resolution), b: new Uint32Array(resolution), white: new Uint32Array(resolution) };
      const bR = bins.r, bG = bins.g, bB = bins.b, bW = bins.white;
      for (let i = 0; i < len; i += 4) {
        const R = data[i], G = data[i + 1], B = data[i + 2];
        bR[rgb[R]]++; bG[rgb[G]]++; bB[rgb[B]]++;
        bW[sdrWhiteBin(R, G, B, last)]++;
      }
      return [bins];
    }
    if (!rgbWhiteOnly && isByte && resolutions.length === 1) {
      const resolution = resolutions[0], last = resolution - 1;
      const lut = hslClassifier(resolution);
      if (lut) {
        const { sl, tie, rgb } = lut;
        const bins = Object.fromEntries(['white', 'r', 'g', 'b', 'h', 's', 'l'].map(key => [key, new Uint32Array(resolution)]));
        const bR = bins.r, bG = bins.g, bB = bins.b, bW = bins.white, bH = bins.h, bS = bins.s, bL = bins.l;
        for (let i = 0; i < len; i += 4) {
          const R = data[i], G = data[i + 1], B = data[i + 2];
          bR[rgb[R]]++; bG[rgb[G]]++; bB[rgb[B]]++;
          bW[sdrWhiteBin(R, G, B, last)]++;
          const M = R >= G ? (R >= B ? R : B) : (G >= B ? G : B);
          const m = R <= G ? (R <= B ? R : B) : (G <= B ? G : B);
          const D = M - m;
          const slPacked = sl[(M << 8) | m];
          bS[slPacked >>> 16]++;
          bL[slPacked & 0xffff]++;
          if (D === 0) {
            bH[0]++;
          } else {
            const p = M === R ? G - B + (G < B ? 6 * D : 0) : M === G ? B - R + 2 * D : R - G + 4 * D;
            const q = 6 * D;
            const rgb24 = (R << 16) | (G << 8) | B;
            const hBin = (((2 * last * p + q) / (2 * q)) | 0) - ((tie[rgb24 >>> 3] >>> (rgb24 & 7)) & 1);
            bH[hBin]++;
          }
        }
        return [bins];
      }
    }
    const uniqueValid = [];
    if (isByte && !rgbWhiteOnly) {
      for (let i = 0; i < resolutions.length; i++) {
        const r = resolutions[i];
        if (Number.isInteger(r) && r >= 2 && r <= 2048 && !uniqueValid.includes(r)) uniqueValid.push(r);
      }
    }
    // Cap simultaneous LUTs to <= 2 and strictly within integer [2, 2048];
    // fall back to exact scalar classifier for > 2 distinct resolutions or out-of-range sizes.
    const useLut = !rgbWhiteOnly && isByte && uniqueValid.length > 0 && uniqueValid.length <= 2 &&
      resolutions.every(r => Number.isInteger(r) && r >= 2 && r <= 2048);
    const lutMap = useLut ? new Map(uniqueValid.map(r => [r, hslClassifier(r)])) : null;
    const binKeys = rgbWhiteOnly ? ['white', 'r', 'g', 'b'] : ['white', 'r', 'g', 'b', 'h', 's', 'l'];
    const sets = resolutions.map(resolution => ({
      last: resolution - 1,
      lut: lutMap ? lutMap.get(resolution) : null,
      bins: Object.fromEntries(binKeys.map(key => [key, new Uint32Array(resolution)]))
    }));
    const hslScratch = [0, 0, 0];
    for (let i = 0; i < len; i += 4) {
      const R = data[i], G = data[i + 1], B = data[i + 2];
      const white = (.2126 * R + .7152 * G + .0722 * B) / 255;
      if (rgbWhiteOnly) {
        const r = R / 255, g = G / 255, b = B / 255;
        for (const {last, bins} of sets) {
          bins.r[Math.round(r * last)]++; bins.g[Math.round(g * last)]++; bins.b[Math.round(b * last)]++;
          bins.white[isByte ? sdrWhiteBin(R, G, B, last) : Math.round(white * last)]++;
        }
      } else if (useLut) {
        const M = R >= G ? (R >= B ? R : B) : (G >= B ? G : B);
        const m = R <= G ? (R <= B ? R : B) : (G <= B ? G : B);
        const D = M - m, slIdx = (M << 8) | m;
        const p = D === 0 ? 0 : (M === R ? G - B + (G < B ? 6 * D : 0) : M === G ? B - R + 2 * D : R - G + 4 * D);
        const q = 6 * D, rgb24 = (R << 16) | (G << 8) | B;
        const tieByte = rgb24 >>> 3, tieBit = rgb24 & 7;
        for (let j = 0; j < sets.length; j++) {
          const { last, lut, bins } = sets[j];
          bins.r[lut.rgb[R]]++; bins.g[lut.rgb[G]]++; bins.b[lut.rgb[B]]++;
          bins.white[sdrWhiteBin(R, G, B, last)]++;
          const slPacked = lut.sl[slIdx];
          bins.s[slPacked >>> 16]++; bins.l[slPacked & 0xffff]++;
          bins.h[D === 0 ? 0 : (((2 * last * p + q) / (2 * q)) | 0) - ((lut.tie[tieByte] >>> tieBit) & 1)]++;
        }
      } else {
        const r = R / 255, g = G / 255, b = B / 255;
        const [h, s, l] = rgbToHsl(r, g, b, hslScratch);
        for (const {last, bins} of sets) {
          bins.r[Math.round(r * last)]++; bins.g[Math.round(g * last)]++; bins.b[Math.round(b * last)]++;
          bins.white[isByte ? sdrWhiteBin(R, G, B, last) : Math.round(white * last)]++;
          bins.h[Math.round(h * last)]++; bins.s[Math.round(s * last)]++; bins.l[Math.round(l * last)]++;
        }
      }
    }
    return sets.map(set => set.bins);
  }
  // Preserve horizontal image position; every source pixel contributes to each channel.
  function waveform(frame, width = frame.width, height = 256, scale = 'linear', options = null) {
    if(frame.sceneAnalysis)return globalThis.SceneAnalysis.waveform(frame,width,height,scale,frame.height,options);
    const reqCh = Array.isArray(options?.channels) && options.channels.length ? options.channels : ['white', 'r', 'g', 'b'];
    const doW = reqCh.includes('white'), doR = reqCh.includes('r'), doG = reqCh.includes('g'), doB = reqCh.includes('b');
    const channels = Object.fromEntries(['white', 'r', 'g', 'b'].map(key => [key, new Uint32Array(width * height)]));
    const hLast = height - 1;
    const isLinear = !scale || scale === 'linear';
    const level = value => Math.round(scopeScale(value / 255, scale) * hLast);
    const isByte = frame.data instanceof Uint8ClampedArray || frame.data instanceof Uint8Array;
    const rgbLevels = isByte ? Uint32Array.from({length: 256}, (_, value) => level(value)) : null;
    const wLookup = doW && isByte && !isLinear ? Uint16Array.from({length: 255 * 32 + 2}, (_, i) => level(i / 32)) : null;
    const fw = frame.width, fh = frame.height, data = frame.data;
    const xOffsets = Uint32Array.from({length: fw}, (_, x) => Math.floor(x * width / fw) * height);
    const cR = channels.r, cG = channels.g, cB = channels.b, cW = channels.white;
    for (let y = 0, i = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++, i += 4) {
        const offset = xOffsets[x];
        if (doR) cR[offset + (rgbLevels ? rgbLevels[data[i]] : level(data[i]))]++;
        if (doG) cG[offset + (rgbLevels ? rgbLevels[data[i + 1]] : level(data[i + 1]))]++;
        if (doB) cB[offset + (rgbLevels ? rgbLevels[data[i + 2]] : level(data[i + 2]))]++;
        if (doW) {
          if (isByte && isLinear) {
            cW[offset + sdrWhiteBin(data[i], data[i + 1], data[i + 2], hLast)]++;
          } else if (isByte) {
            const wHalf = 1063 * data[i] + 3576 * data[i + 1] + 361 * data[i + 2];
            const at = Math.floor((wHalf / 5000) * 32);
            cW[offset + (wLookup[at] === wLookup[at + 1] ? wLookup[at] : Math.round(scopeScale(wHalf / 1275000, scale) * hLast))]++;
          } else {
            const white = .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2];
            cW[offset + level(white)]++;
          }
        }
      }
    }
    return { width, height, scale, channels, bitDepth: 8, sourceMaximum: 255 };
  }
  function vectorscope(frame, size = 160, scale = 'linear', options = null) {
    const useOklab = Boolean(frame.sceneAnalysis || options?.space === 'oklab' ||
      (frame.analysisOf?.processingModel && frame.analysisOf.processingModel === globalThis.SceneColor?.model));
    if (useOklab && globalThis.SceneAnalysis?.vectorscope) return globalThis.SceneAnalysis.vectorscope(frame, size, scale);
    const bins = new Uint32Array(size * size), colorSums = { r: new Float64Array(size * size), g: new Float64Array(size * size), b: new Float64Array(size * size) };
    let sumX = 0, sumY = 0, weightedX = 0, weightedY = 0, totalWeight = 0;
    for (let i = 0; i < frame.data.length; i += 4) {
      const r = frame.data[i] / 255, g = frame.data[i + 1] / 255, b = frame.data[i + 2] / 255;
      const [h] = rgbToHsl(r, g, b), chroma = Math.max(r, g, b) - Math.min(r, g, b);
      // Relative HSL saturation sends pale/dark reds to full scale; use absolute RGB spread.
      const direction = hueDirection(h * 360), radius = scopeScale(chroma, scale) * (size - 1) / 2;
      const px = direction.x * chroma, py = direction.y * chroma;
      const weight = .2126 * linearSrgb[frame.data[i]] + .7152 * linearSrgb[frame.data[i + 1]] + .0722 * linearSrgb[frame.data[i + 2]];
      sumX += px; sumY += py; weightedX += px * weight; weightedY += py * weight; totalWeight += weight;
      const x = Math.round((size - 1) / 2 + direction.x * radius), y = Math.round((size - 1) / 2 + direction.y * radius);
      const index = y * size + x;
      bins[index]++; colorSums.r[index] += frame.data[i]; colorSums.g[index] += frame.data[i + 1]; colorSums.b[index] += frame.data[i + 2];
    }
    const count = frame.data.length / 4;
    const centroids = { mean: count ? { x: sumX / count, y: sumY / count } : null, weighted: totalWeight > 0 ? { x: weightedX / totalWeight, y: weightedY / totalWeight } : null, count, weight: totalWeight, weighting: 'linear-srgb-luminance' };
    return { size, scale, bins, colorSums, contours: scopeContours(bins, size), centroids };
  }
  function hueDirection(hue) { const angle = hue * Math.PI / 180; return { x: -Math.cos(angle), y: -Math.sin(angle) }; }
  function hueAt(x, y) { return (Math.atan2(-y, -x) * 180 / Math.PI + 360) % 360; }
  function scopeScale(value, scale = false) { const v = clamp(value), log = Math.log1p(9 * v) / Math.log(10); return scale === true || scale === 'log' ? log : scale === 'hybrid' ? (v + log) / 2 : v; }
  function waveformOpacity(count) { return -Math.expm1(-Math.max(0, count) * .006); }
  function waveformMinimumHeight(scale) { return scale === 'log' || scale === true ? 158 : 120; }
  function waveformGeometry(width, height) {
    return {left:42,top:12,width:Math.max(1,width-50),height:Math.max(1,height-30),bottom:height-18};
  }
  // Endpoint concentrations need a long shoulder, including combined channels.
  // Map accumulated light once; per-channel opacity would already have saturated.
  function waveformEndpointColor(density, index, channels, gain = 1) {
    const colors={r:[215,102,102],g:[112,181,138],b:[113,155,210],white:[221,221,221]},rgb=[0,0,0];
    for(const key of channels){const mass=Math.max(0,density[key][index])*gain*.006;for(let k=0;k<3;k++)rgb[k]+=colors[key][k]*mass;}
    const shoulder=1+Math.max(...rgb)/230;return rgb.map(v=>v/shoulder);
  }
  // Separate from waveform density: endpoint-bin sample fractions, not extra points.
  // Integrate counts AND sample capacity when several source columns share a display pixel.
  function waveformBoundaryRaster(wave, sourceWidth, sourceHeight, outputWidth, mode = 'combined') {
    const channels = mode === 'luma' ? ['white'] : mode === 'rgb' ? ['r','g','b'] : ['r','g','b','white'];
    const colors = {r:[215,102,102],g:[112,181,138],b:[113,155,210],white:[221,221,221]};
    const pixels = new Uint8ClampedArray(outputWidth * channels.length * 2 * 4);
    const fractions = new Float32Array(outputWidth * channels.length * 2);
    for (let x = 0; x < outputWidth; x++) {
      const lo = x * wave.width / outputWidth, hi = (x + 1) * wave.width / outputWidth;
      let capacity = 0;
      const sums = new Float64Array(channels.length * 2);
      for (let col = Math.floor(lo); col < Math.ceil(hi); col++) {
        const weight = Math.min(hi,col+1) - Math.max(lo,col);
        capacity += weight * (Math.ceil((col+1)*sourceWidth/wave.width)-Math.ceil(col*sourceWidth/wave.width)) * sourceHeight;
        for (let edge = 0; edge < 2; edge++) for (let k = 0; k < channels.length; k++) {
          sums[edge*channels.length+k] += weight * wave.channels[channels[k]][col*wave.height+(edge===0?wave.height-1:0)];
        }
      }
      for (let row = 0; row < sums.length; row++) {
        const fraction = capacity ? Math.min(1,sums[row]/capacity) : 0, at = (row*outputWidth+x)*4;
        fractions[row*outputWidth+x] = fraction;
        for (let c = 0; c < 3; c++) pixels[at+c] = Math.round(25+(colors[channels[row%channels.length]][c]-25)*fraction);
        pixels[at+3] = 255;
      }
    }
    return {width:outputWidth,height:channels.length*2,channels,pixels,fractions};
  }
  // Integrate sample mass over a fixed normalized plot area, independent of bin resolution.
  function scopeDensity(values, width, height, referenceWidth, referenceHeight, columnMajor = false) {
    const spanX = Math.max(1, width / referenceWidth), spanY = Math.max(1, height / referenceHeight);
    // At unit spans the integral is one cell. Nonnegative safe integer sums
    // make the old prefix sums/subtractions exact, including Float32 rounding.
    if (spanX === 1 && spanY === 1) {
      let sum = 0, exact = true;
      for (let i = 0; i < width * height; i++) {
        const value = values[i]; sum += value;
        if (!Number.isSafeInteger(value) || value < 0 || Object.is(value, -0) || !Number.isSafeInteger(sum)) { exact = false; break; }
      }
      if (exact) {
        const result = new Float32Array(width * height);
        if (!columnMajor) for (let i = 0; i < result.length; i++) result[i] = values[i];
        else for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) result[y * width + x] = values[x * height + y];
        return result;
      }
    }
    const temporary = new Float64Array(width * height), result = new Float32Array(width * height), prefix = new Float64Array(Math.max(width, height) + 1);
    const integral = (position, length) => {
      const at = Math.max(0, Math.min(length, position)), index = Math.floor(at);
      return prefix[index] + (index < length ? (at - index) * (prefix[index + 1] - prefix[index]) : 0);
    };
    for (let y = 0; y < height; y++) {
      prefix[0] = 0;
      for (let x = 0; x < width; x++) prefix[x + 1] = prefix[x] + values[columnMajor ? x * height + y : y * width + x];
      for (let x = 0; x < width; x++) temporary[y * width + x] = integral(x + .5 + spanX / 2, width) - integral(x + .5 - spanX / 2, width);
    }
    for (let x = 0; x < width; x++) {
      prefix[0] = 0;
      for (let y = 0; y < height; y++) prefix[y + 1] = prefix[y] + temporary[y * width + x];
      for (let y = 0; y < height; y++) result[y * width + x] = integral(y + .5 + spanY / 2, height) - integral(y + .5 - spanY / 2, height);
    }
    return result;
  }
  function waveformTicks(units = 'percent', sourceMaximum = 255) {
    const maximum = units === 'data' ? sourceMaximum : units === '1024' ? 1024 : units === '255' ? 255 : 100;
    return Array.from({ length: 5 }, (_, i) => { const value = Math.round(i * maximum / 4); return { value, normalized: value / maximum }; });
  }
  function histogramHeight(value, maximum) { if (maximum <= 0) return 0; const relative = clamp(value / maximum); return .45 * relative + .55 * Math.log1p(9 * relative) / Math.log(10); }
  function scopeColor(scope, index) {
    const count = scope.bins[index]; if (!count) return [0, 0, 0];
    return ['r', 'g', 'b'].map(key => clamp(scope.colorSums[key][index] * .08, 0, 255));
  }
  function scopeContours(bins, size) {
    const side = size + 4, occupied = new Uint8Array(side * side);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (bins[y * size + x]) {
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) occupied[(y + 2 + dy) * side + x + 2 + dx] = 1;
    }
    const edges = new Map(), stride = side + 1;
    const add = (x, y, nx, ny) => { const key = y * stride + x; if (!edges.has(key)) edges.set(key, []); edges.get(key).push(ny * stride + nx); };
    for (let y = 1; y < side - 1; y++) for (let x = 1; x < side - 1; x++) if (occupied[y * side + x]) {
      if (!occupied[(y - 1) * side + x]) add(x, y, x + 1, y);
      if (!occupied[y * side + x + 1]) add(x + 1, y, x + 1, y + 1);
      if (!occupied[(y + 1) * side + x]) add(x + 1, y + 1, x, y + 1);
      if (!occupied[y * side + x - 1]) add(x, y + 1, x, y);
    }
    const paths = [], areas = [];
    while (edges.size) {
      const start = edges.keys().next().value, vertices = []; let key = start;
      do {
        vertices.push({ x: key % stride, y: Math.floor(key / stride) });
        const next = edges.get(key); if (!next?.length) break;
        const end = next.pop(); if (!next.length) edges.delete(key); key = end;
      } while (key !== start);
      const area = vertices.reduce((sum, point, index) => { const next = vertices[(index + 1) % vertices.length]; return sum + point.x * next.y - next.x * point.y; }, 0);
      if (key === start && area > 0) { areas.push(area); paths.push(vertices.map(point => ({ x: (point.x - 2.5) / (size - 1) * 2 - 1, y: (point.y - 2.5) / (size - 1) * 2 - 1 }))); }
    }
    const minimumArea = Math.max(0, ...areas) * .01;
    return paths.filter((_, index) => areas[index] >= minimumArea);
  }
  function fitPreview(width, height, availableWidth, availableHeight) {
    const scale = Math.min(availableWidth / Math.max(1, width), availableHeight / Math.max(1, height));
    return { width: Math.max(1, width * scale), height: Math.max(1, height * scale), mode: availableWidth / Math.max(1, width) <= availableHeight / Math.max(1, height) ? 'width' : 'height' };
  }
  return { fx,optics,pinLab,pins,pinPoint,editState, processing, effectiveSettings, normalizeStrength, createMask, maskDisplayName, cloneMask, maskQueue, reidentifyMasks, maskInPhoto, maskGeometry, photoPoint, photoOutput, maskGeometryChain, colorMixBands, defaultColorMix, createColorMixer, colorMixWeight, scalarKeys, curveKeys, wheelNames, createSettings, defaultCurve, wheel, wheelRGB, wheelPosition, setWheelRGB, setWheelTint, sampleCurve, hslToRgb, isNeutral, settingsChain, render, curveInputHistogram, hslClassifier, histogram, histograms, waveform, vectorscope, hueDirection, hueAt, scopeScale, waveformOpacity, waveformEndpointColor, waveformMinimumHeight, waveformGeometry, waveformBoundaryRaster, scopeDensity, waveformTicks, histogramHeight, scopeColor, scopeContours, fitPreview, maskValue, maskAlpha, ellipseInnerScale, maskToOutput, outputToMask, cropScale, panCrop, cropFrame, parseCube, sampleLut, assertCube, exportCube, operationSettings };
});
