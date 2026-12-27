(function(root,factory){
  const node=typeof module==='object'&&module.exports;
  const api=factory(node?require('./color-engine.js'):root.AdvancedColorEngine,node?require('./scene-color.js'):root.SceneColor,node?require('./scene-source-wb.js'):root.SceneSourceWB,node?require('./raw-delta-work.js'):root.RawDeltaWork);
  root.SceneWork=api;if(node)module.exports=api;
})(globalThis,function(E,S,WB,Delta){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const model=S.model,fail=(code,message)=>Object.assign(Error(message),{code});
  const isScene=value=>value!=null&&E.processing.modelOf(value)===model;
  function assertSetting(settings){
    S.assertSettings(settings);
    const gain=Math.fround(2**(settings.exposure??0));
    if(!Number.isFinite(gain)||gain===0)throw fail('SCENE_RANGE',t('scene.work.exposureRange.error', null, '노출 계수가 유효한 f32 범위를 넘습니다.'));
    return settings;
  }
  function assertStep(step,state={seen:new Set(),count:0},depth=0){
    if(!step||typeof step!=='object'||state.seen.has(step)||depth>32||++state.count>64||step.operations!==undefined&&!Array.isArray(step.operations))throw fail('SCENE_WORK_INVALID',t('scene.work.treeLimit.error', null, 'scene 작업 트리는 순환 없이 깊이32·연산64개 이내여야 합니다.'));
    if(step.enabled!==undefined&&typeof step.enabled!=='boolean')throw fail('SCENE_WORK_INVALID',t('scene.work.enabledType.error', null, '작업 사용 여부는 boolean이어야 합니다.'));
    state.seen.add(step);assertSetting(step.settings);E.editState.assertCardType(step);if(step.type==='ai-healing'){const heal=globalThis.JspeAIHealing||(typeof module==='object'&&module.exports?require('./ai-healing.js'):null);if(heal)heal.assertHealingCard(step);}if(step.type===Delta.type){Delta.assertRecipe(step.rawDelta);const neutral={...E.createSettings(),processingModel:model};if(Delta.canonical({wheelRange:E.editState.wheelDefaults,effects:E.editState.effectDefaults,...step.settings})!==Delta.canonical(neutral))throw fail('RAW_DELTA_RGB',t('scene.work.deltaRgb.error', null, '센서 delta 카드에는 RGB 보정을 저장할 수 없습니다.'));}for(const child of step.operations||[])assertStep(child,state,depth+1);return step;
  }
  function assertWork(work){
    if(!isScene(work)||!Array.isArray(work.steps)||!work.steps.length||work.steps.length>64)throw fail('SCENE_WORK_INVALID',t('scene.work.cardCount.error', null, 'scene Work는 기본 톤 카드 1~64개를 사용합니다.'));
    E.editState.assertOptics(work.optics);
    WB.normalize(work.sourceDevelop);
    if(work.rawBase)assertSetting(work.rawBase);
    const ids=new Set(),state={seen:new Set(),count:0};for(const step of work.steps){assertStep(step,state);if(!Number.isSafeInteger(step.id)||ids.has(step.id))throw fail('SCENE_WORK_INVALID',t('scene.work.cardId.error', null, '카드 ID가 없거나 중복됩니다.'));ids.add(step.id);}
    // Validate tree shape and depth before traversing nested delta cards.
    Delta.assertWork(work);
    if(!ids.has(work.activeId)||!Number.isSafeInteger(work.nextId)||work.nextId<=Math.max(...ids))throw fail('SCENE_WORK_INVALID',t('scene.work.selection.error', null, '선택 카드와 다음 ID가 유효하지 않습니다.'));
    return model;
  }
  function create(){return {processingModel:model,optics:E.editState.normalizeOptics(),activeId:1,nextId:2,steps:[{id:1,settings:{...E.createSettings(),processingModel:model},icons:[]}]};}
  // Stack order is newest first. Keep the editor selection on the live Work.
  function previewWork(work,previewFinalOutput=false){
    return previewFinalOutput===true?{...work,activeId:work.steps[0].id}:work;
  }
  function previewChain(work,previewFinalOutput=false){
    const view=previewWork(work,previewFinalOutput);
    if(isScene(view))return chain(view);
    const cards=E.settingsChain(view.steps,view.activeId);
    if(S.optics?.active(view.optics))cards.unshift({processingModel:E.processing.legacyModel,optics:E.editState.normalizeOptics(view.optics)});
    return cards;
  }
  function filmCandidate(work,values={}){
    const validate=isScene(work)?assertWork:E.processing.assertWork;
    validate(work);
    const settings={...E.createSettings(),processingModel:E.processing.modelOf(work),...E.editState.filmDefaults};
    for(const key of Object.keys(E.editState.filmDefaults))if(values[key]!==undefined)settings[key]=values[key];
    const card={id:work.nextId,type:'film-simulation',name:t('scene.work.film.label', null, '필름 시뮬레이션'),settings,icons:[]};
    const steps=work.steps.slice();
    steps.splice(steps.findIndex(step=>step.id===work.activeId),0,card);
    const candidate={...work,steps,activeId:card.id,nextId:card.id+1};
    validate(candidate);
    return candidate;
  }
  function trace(work){
    assertWork(work);const result=[],index=work.steps.findIndex(step=>step.id===work.activeId);
    const visit=(node,step,path,enabled)=>{enabled=enabled&&node.enabled!==false;for(let i=0;i<(node.operations||[]).length;i++)visit(node.operations[i],step,[...path,i],enabled);result.push({step,node,settings:node.settings,path,enabled});};
    for(const step of work.steps.slice(index).reverse())visit(step,step,[],true);return result;
  }
  function chain(work){
    const cards=trace(work).filter(item=>item.enabled&&item.node.type!==Delta.type).map(item=>item.settings);
    if(S.optics?.active(work.optics))cards.unshift({processingModel:model,optics:E.editState.normalizeOptics(work.optics)});
    if(work.rawBase)cards.unshift(work.rawBase);
    return cards;
  }
  function operationSettings(step){assertStep(step);if(Delta.has({steps:[step]}))throw fail('RAW_DELTA_RGB',t('scene.work.deltaConversion.error', null, 'RAW delta는 RGB 연산이나 LUT로 변환할 수 없습니다.'));const result=[],visit=node=>{if(node.enabled===false)return;for(const child of node.operations||[])visit(child);if(node.type!==Delta.type)result.push(node.settings);};visit(step);return result;}
  function enabledCandidate(work,id,enabled){assertWork(work);if(typeof enabled!=='boolean'||!work.steps.some(s=>s.id===id))throw fail('SCENE_WORK_INVALID',t('scene.work.toggle.error', null, '사용 여부 또는 작업 ID가 올바르지 않습니다.'));const next={...work,steps:work.steps.map(s=>s.id===id?{...s,enabled}:s)};assertWork(next);return next;}
  function mergeCandidate(work,sourceId,targetId){
    assertWork(work);if(Delta.has({steps:work.steps.filter(s=>[sourceId,targetId].includes(s.id))}))throw fail('RAW_DELTA_STACK',t('scene.work.deltaMerge.error', null, 'RAW delta는 RGB 작업과 합칠 수 없습니다.'));const a=work.steps.findIndex(s=>s.id===sourceId),b=work.steps.findIndex(s=>s.id===targetId);
    if(a<0||b<0||Math.abs(a-b)!==1)throw fail('SCENE_WORK_INVALID',t('scene.work.adjacentMerge.error', null, '바로 이웃한 두 작업만 합칠 수 있습니다.'));
    const index=Math.min(a,b),[upper,lower]=work.steps.slice(index,index+2),merged={id:work.nextId,name:t('scene.work.merged.label', { id: work.nextId }, '합친 작업 {id}'),settings:create().steps[0].settings,icons:[],operations:structuredClone([lower,upper]),editKinds:[...new Set([...(lower.editKinds||[]),...(upper.editKinds||[])])]};
    const steps=[...work.steps];steps.splice(index,2,merged);const next={...work,steps,activeId:merged.id,nextId:work.nextId+1};assertWork(next);return next;
  }
  function splitCandidate(work,id){
    assertWork(work);const index=work.steps.findIndex(s=>s.id===id),parent=work.steps[index];if(!parent?.operations?.length)throw fail('SCENE_WORK_INVALID',t('scene.work.split.error', null, '분리할 합친 작업이 없습니다.'));
    let nextId=work.nextId;const own=structuredClone(parent);delete own.operations;const children=structuredClone(parent.operations).reverse().map(step=>({...step,id:nextId++})),steps=[...work.steps];steps.splice(index,1,own,...children);
    const next={...work,steps,activeId:own.id,nextId};assertWork(next);return next;
  }
  function assertChain(settings){if(!Array.isArray(settings)||settings.length>64+Number(!!settings[0]?.rawProfile)+Number(!!settings[settings[0]?.rawProfile?1:0]?.optics))throw fail('SCENE_WORK_INVALID',t('scene.work.chain.error', null, '유효한 scene 카드 체인이 필요합니다.'));settings.forEach(assertSetting);return settings;}
  function assertSource(source){if(!['raw','jpeg'].includes(source?.kind)||!source.id||!source.file?.size||typeof source.file.arrayBuffer!=='function')throw fail('SCENE_SOURCE_UNSUPPORTED',t('scene.work.source.error', null, 'scene Work는 원본 RAW 또는 일반 이미지 File이 필요합니다.'));}
  function assertExport(snapshot,request){
    if(!isScene(snapshot))throw fail('SCENE_WORK_INVALID',t('scene.work.snapshot.error', null, 'scene snapshot이 필요합니다.'));assertChain(snapshot.settings);assertSource(snapshot.source);
    WB.normalize(snapshot.source.sourceDevelop);const delta=snapshot.source.sourceDevelop?.rawDelta;
    if(delta){Delta.assertSource({steps:[{type:Delta.type,rawDelta:delta}]},{kind:snapshot.source.kind,identity:snapshot.source.rawDeltaIdentity});if(snapshot.source.rawDeltaPayload?.size!==delta.payload.byteLength)throw fail('RAW_DELTA_MISSING',t('scene.work.deltaMissing.error', null, '내보내기 snapshot의 RAW delta payload가 없습니다.'));}
    if(snapshot.recipe&&Delta.canonical(Delta.effective(snapshot.recipe))!==Delta.canonical(delta||null))throw fail('RAW_DELTA_SNAPSHOT',t('scene.work.deltaMismatch.error', null, '내보내기 Work와 원본 delta 참조가 다릅니다.'));
    assertExportRequest(request);
  }
  function assertExportRequest(request){
    if(request?.format==='exr'){
      if(![16,32].includes(request.options?.bitDepth)||!['none','zip','rle'].includes(request.options?.compression)||request.color?.mode!=='linear'||!['srgb','display-p3','rec2020'].includes(request.color?.gamut)||request.scenePolicy!=='preserve'||request.mappingVersion!==undefined||request.metadata?.icc!==false)
        throw fail('SCENE_EXPORT_UNSUPPORTED',t('scene.work.exrFormat.error', null, 'scene EXR은 선형 보존 · 16/32bit · none/ZIP/RLE · ICC 제외만 지원합니다.'));
      return;
    }
    const format=request?.format,o=request?.options,depth=['jpeg','webp'].includes(format)?8:o?.bitDepth;
    if(!['jpeg','png','tiff','webp'].includes(format)||!o||(['jpeg','webp'].includes(format)&&o.bitDepth!==undefined&&o.bitDepth!==8)||format==='jpeg'&&(!Number.isInteger(o.quality)||o.quality<1||o.quality>100)||format==='webp'&&typeof o.lossless!=='boolean'||![8,16].includes(depth)||format==='tiff'&&!['none','lzw','deflate'].includes(o?.compression)||request.color?.mode!=='sdr'||!['srgb','display-p3','rec2020'].includes(request.color?.gamut)||!['clip','map'].includes(request.scenePolicy)||request.metadata?.icc!==true||request.scenePolicy==='map'&&request.mappingVersion!=='scene-sdr-oklch-local-minde-v1'||request.scenePolicy==='clip'&&request.mappingVersion!==undefined)
      throw fail('SCENE_EXPORT_UNSUPPORTED',t('scene.work.outputFormat.error', null, 'scene 출력은 sRGB·Display P3·Rec.2020 JPEG/WebP8·PNG/TIFF8/16 · 명시적 Clip 또는 지원 버전의 SDR Map · ICC 포함만 지원합니다.'));
  }
  // Fast collision-free structural key preserving -0 vs +0, TypedArray bytes,
  // own jspe.scene.effectScale symbols, sparse arrays, Map/Set/ArrayBuffer,
  // and circular references without relying on shallow Object.isFrozen memoization.
  const effectScaleSym=Symbol.for('jspe.scene.effectScale');
  function hashBytes(bytes){
    let h1=0x811c9dc5,h2=0x9e3779b9;
    for(let i=0;i<bytes.length;i++){
      const b=bytes[i];
      h1=Math.imul(h1^b,0x01000193);
      h2=Math.imul(h2^(b+(i&0xff)),0x85ebca6b);
      h2=(h2<<13)|(h2>>>19);
    }
    h1=Math.imul(h1^(h1>>>16),0x85ebca6b);
    h1=Math.imul(h1^(h1>>>13),0xc2b2ae35);
    h1=(h1^(h1>>>16))>>>0;
    h2=Math.imul(h2^(h2>>>16),0xc2b2ae35);
    h2=Math.imul(h2^(h2>>>13),0x27d4eb2d);
    h2=(h2^(h2>>>16))>>>0;
    return h1.toString(16).padStart(8,'0')+h2.toString(16).padStart(8,'0');
  }
  function appendStructuralKey(parts,val,seen,depth){
    if(val===undefined){parts.push('u');return;}
    if(val===null){parts.push('n');return;}
    const kind=typeof val;
    if(kind==='number'){parts.push(Object.is(val,-0)?'d-0':'d'+val);return;}
    if(kind==='boolean'){parts.push(val?'T':'F');return;}
    if(kind==='string'){parts.push('s'+val.length+':'+val);return;}
    if(kind==='bigint'){parts.push('I'+val.toString());return;}
    if(kind==='symbol'){parts.push('Y'+String(val.description??''));return;}
    if(kind==='function'){parts.push('fn');return;}
    if(ArrayBuffer.isView(val)){
      const bytes=new Uint8Array(val.buffer,val.byteOffset,val.byteLength);
      parts.push('v'+val.constructor.name+':'+val.byteLength+':'+hashBytes(bytes));
      return;
    }
    if(val instanceof ArrayBuffer||(typeof SharedArrayBuffer==='function'&&val instanceof SharedArrayBuffer)){
      const bytes=new Uint8Array(val);
      parts.push('B'+val.byteLength+':'+hashBytes(bytes));
      return;
    }
    if(seen.has(val)){parts.push('@cycle:'+seen.get(val));return;}
    seen.set(val,depth);
    try{
      if(Array.isArray(val)){
        parts.push('['+val.length+':');
        for(let i=0;i<val.length;i++){
          if(i)parts.push(',');
          if(!Object.hasOwn(val,i))parts.push('~');
          else appendStructuralKey(parts,val[i],seen,depth+1);
        }
        parts.push(']');
        return;
      }
      if(val instanceof Map){
        parts.push('M'+val.size+'{');
        for(const [mk,mv] of val){
          appendStructuralKey(parts,mk,seen,depth+1);
          parts.push('=>');
          appendStructuralKey(parts,mv,seen,depth+1);
          parts.push(';');
        }
        parts.push('}');
        return;
      }
      if(val instanceof Set){
        parts.push('S'+val.size+'{');
        for(const sv of val){
          appendStructuralKey(parts,sv,seen,depth+1);
          parts.push(';');
        }
        parts.push('}');
        return;
      }
      if(val instanceof Date){parts.push('D'+val.getTime());return;}
      if(val instanceof RegExp){parts.push('R'+val.source.length+':'+val.source+'/'+val.flags);return;}
      const keys=Object.keys(val);
      parts.push('{');
      for(let i=0;i<keys.length;i++){
        const k=keys[i];
        parts.push(k.length+':'+k+'=');
        appendStructuralKey(parts,val[k],seen,depth+1);
        parts.push(';');
      }
      if(Object.hasOwn(val,effectScaleSym)){
        parts.push('#effectScale=');
        appendStructuralKey(parts,val[effectScaleSym],seen,depth+1);
        parts.push(';');
      }
      parts.push('}');
    }finally{
      seen.delete(val);
    }
  }
  function structuralKey(val){
    if(val===undefined)return 'u';
    if(val===null)return 'n';
    const parts=[];
    appendStructuralKey(parts,val,new Map(),0);
    return parts.join('');
  }
  // Plan precision without scanning pixels on every slider event. Exposure is a uniform gain.
  function frameKey(frame){return S.sourceKey(S.assertFrame(frame))+'|'+(frame.sourceKey||'');}
  // Snapshot the bytes and grid at admission. A wrapper can be reused with
  // a different view or mutated crop metadata without changing its generation.
  // In-place writes to the same view still require a new source generation.
  function frameSnapshot(frame){
    return {sourceKey:frameKey(frame),frameDataRef:frame.data,byteLength:frame.data.byteLength,
      width:frame.width,height:frame.height,maskGeometrySnapshot:structuralKey(frame.maskGeometry??null)};
  }
  function matchesFrame(snapshot,frame){
    return !!snapshot&&snapshot.frameDataRef===frame.data&&snapshot.byteLength===frame.data.byteLength&&
      snapshot.width===frame.width&&snapshot.height===frame.height&&snapshot.sourceKey===frameKey(frame)&&
      snapshot.maskGeometrySnapshot===structuralKey(frame.maskGeometry??null);
  }
  function describe(frame){
    const color=S.assertFrame(frame);let maximum=0;
    for(let i=0;i<frame.data.length;i++){const v=color.storage==='f16'?S.fromHalf(frame.data[i]):frame.data[i];if(!Number.isFinite(v)||i%4===3&&(v<0||v>1))throw fail('NONFINITE_SCENE',t('scene.work.invalidPixel.error', null, 'scene 값/alpha가 유효하지 않습니다.'));if(i%4!==3)maximum=Math.max(maximum,Math.abs(v));}
    return {maximum,color,sourceKey:frameKey(frame)};
  }
  function plan(description,settings,{storage='f16'}={}){
    assertChain(settings);if(!['f16','f32'].includes(storage))throw fail('INVALID_SCENE_STORAGE',t('scene.work.unknownScenePrecisionPolicy.error', null, 'Unknown scene precision policy'));
    if(settings.some(S.requiresCpu))throw fail('SCENE_CPU_REQUIRED',t('scene.work.cpu.reason', null, '공간·마스크·기하·LUT 카드는 공통 float CPU evaluator로 처리합니다.'));
    // Post cards use a second f32 pass before the next card's range bound.
    // The CPU reference runs these through the same full-frame path as crops.
    if(settings.some(S.hasPost)){
      let maximum=description.maximum;
      const steps=[],inputMaxima=[];
      for(const setting of settings){
        const {filmStock,filmOpacity,filmGrain,effects,...base}=setting;
        const extent=Symbol.for('jspe.scene.effectScale');
        if(setting[extent])Object.defineProperty(base,extent,{value:setting[extent]});
        const card=plan({...description,maximum},[base],{storage:'f32'});
        steps.push(...card.steps);inputMaxima.push(maximum);
        maximum=card.maximum;
        if(S.hasPost(setting)){
          steps.push({post:setting,input:'f32',output:'f32',gain:1});
          inputMaxima.push(maximum);maximum=32*maximum+1;
        }
      }
      return {steps,inputMaxima,maximum,inputStorage:'f32',outputStorage:'f32',policy:'scene-effects-f32-v1'};
    }
    let maximum=description.maximum,current=storage==='f16'&&maximum<=65504?'f16':'f32';
    if(current==='f16')maximum=S.fromHalf(S.toHalf(maximum));
    const inputStorage=current,steps=[],inputMaxima=[];
    for(const setting of settings){
      inputMaxima.push(maximum);
      const fullGain=Math.fround(2**(setting.exposure??0));
      const tone=S.tone.prepare(setting),balance=S.balance.prepare(setting),curves=S.curves.prepare(setting),oklab=S.oklab.prepare(setting);
      if(setting.rawProfile){
        // Preserve f32 through the signed LMS conversion and highlight shoulder.
        maximum=Math.fround(maximum*fullGain*128);
        if(!Number.isFinite(maximum))throw fail('SCENE_RANGE',t('scene.work.rawProfileExceedsF32.error', null, 'RAW profile exceeds f32'));
        steps.push({input:current,output:'f32',gain:fullGain,rawProfile:setting.rawProfile,setting,halfArithmetic:false});
        current='f32';continue;
      }
      if(oklab){
        const inputMax=balance?S.balance.bound(balance,maximum).maximum:maximum,exposureMax=Math.fround(inputMax*fullGain);
        if(!Number.isFinite(exposureMax))throw fail('SCENE_RANGE',t('scene.work.oklabInputExceedsF32.error', null, 'Oklab input exceeds f32'));
        const toneMax=tone?S.tone.bound(tone,exposureMax).maximum:exposureMax,curveMax=curves?S.curves.bound(curves,toneMax).maximum:toneMax,range=S.oklab.bound(oklab,curveMax),next=storage==='f16'&&range.maximum<=65504?'f16':'f32';
        steps.push({input:current,output:next,gain:fullGain,halfArithmetic:false,balance,tone,curves,oklab,setting,range});
        maximum=next==='f16'?S.fromHalf(S.toHalf(range.maximum)):range.maximum;current=next;continue;
      }
      if(curves){
        const inputMax=balance?S.balance.bound(balance,maximum).maximum:maximum,exposureMax=Math.fround(inputMax*fullGain);
        if(!Number.isFinite(exposureMax))throw fail('SCENE_RANGE',t('scene.work.curveInputExceedsF32.error', null, 'Curve input exceeds f32'));
        const toneMax=tone?S.tone.bound(tone,exposureMax).maximum:exposureMax,range=S.curves.bound(curves,toneMax),next=storage==='f16'&&range.maximum<=65504?'f16':'f32';
        steps.push({input:current,output:next,gain:fullGain,halfArithmetic:false,balance,tone,curves,setting,range});
        maximum=next==='f16'?S.fromHalf(S.toHalf(range.maximum)):range.maximum;current=next;continue;
      }
      if(balance){
        const balanced=S.balance.bound(balance,maximum),exposureMax=Math.fround(balanced.maximum*fullGain);
        if(!Number.isFinite(exposureMax))throw fail('SCENE_RANGE',t('scene.work.balanceExposureExceedsF32.error', null, 'Balance/exposure exceeds f32'));
        const range=tone?S.tone.bound(tone,exposureMax):{maximum:exposureMax},next=storage==='f16'&&range.maximum<=65504?'f16':'f32';
        steps.push({input:current,output:next,gain:fullGain,halfArithmetic:false,balance,tone,setting,range});
        maximum=next==='f16'?S.fromHalf(S.toHalf(range.maximum)):range.maximum;current=next;continue;
      }
      if(tone){
        const exposureMax=Math.fround(maximum*fullGain),range=S.tone.bound(tone,exposureMax),next=storage==='f16'&&range.maximum<=65504?'f16':'f32';
        steps.push({input:current,output:next,gain:fullGain,halfArithmetic:false,tone,setting,range});
        maximum=next==='f16'?S.fromHalf(S.toHalf(range.maximum)):range.maximum;current=next;continue;
      }
      const halfGain=fullGain>=2**-14&&fullGain<=65504?S.fromHalf(S.toHalf(fullGain)):null;
      let gain=storage==='f16'&&current==='f16'&&halfGain!==null?halfGain:fullGain;
      let nextMax=Math.fround(maximum*gain),next=storage==='f16'&&nextMax<=65504&&Math.fround(maximum*fullGain)<=65504?'f16':'f32';
      if(next==='f32'){gain=fullGain;nextMax=Math.fround(maximum*gain);}
      if(!Number.isFinite(nextMax))throw fail('SCENE_RANGE',t('scene.work.exposureOverflow.error', null, 'scene 노출 결과가 f32 범위를 넘습니다.'));
      steps.push({input:current,output:next,gain,halfArithmetic:current==='f16'&&next==='f16'&&halfGain!==null});
      maximum=next==='f16'?S.fromHalf(S.toHalf(nextMax)):nextMax;current=next;
    }
    return {inputStorage,outputStorage:current,steps,inputMaxima,maximum,policy:steps.some(s=>s.lut)?'scene-lut-before-color-card-checkpoints-v1':steps.some(s=>s.oklab?.wheel)?'scene-oklab-wheel-card-checkpoints-v1':steps.some(s=>s.oklab)?'scene-oklab-card-checkpoints-v1':steps.some(s=>s.curves)?'scene-di-curve-card-checkpoints-v1':steps.some(s=>s.balance)?'scene-cat16-card-checkpoints-v1':steps.some(s=>s.tone)?'scene-tone-card-checkpoints-v1':'exposure-half-checkpoints-v1'};
  }
  function reference(frame,settings,options){
    assertChain(settings);
    if(settings.some(S.needsFrame)){
      const storage=settings.some(S.needsFloat)?'f32':options?.storage||'f16';let result=reference(frame,[],{...options,storage});
      for(let i=0;i<settings.length;){if(S.needsFrame(settings[i])){result=S.evaluate(result,settings[i],{...options,storage,selectionBand:i===settings.length-1?options?.selectionBand??-1:-1});i++;}
        else{let end=i+1;while(end<settings.length&&!S.needsFrame(settings[end]))end++;result=reference(result,settings.slice(i,end),{...options,storage,selectionBand:end===settings.length?options?.selectionBand??-1:-1});i=end;}}
      return {...result,precisionPolicy:{policy:'scene-frame-card-checkpoints-v1',outputStorage:result.colorContract.storage}};
    }
    const trace=options?.trace||(()=>{});trace('reference-start');const description=describe(frame);trace('source-scan');const policy=plan(description,settings,options);trace('reference-plan');const initial=frame.colorContract.storage==='f16'?Float32Array.from(frame.data,S.fromHalf):frame.data;
    let stored=S.store(initial,policy.inputStorage),result={...frame,...stored,colorContract:{...frame.colorContract,storage:stored.storage}};
    trace('source-convert');for(let i=0;i<policy.steps.length;i++){trace('card-start',i);const step=policy.steps[i],selectionBand=i===policy.steps.length-1?options?.selectionBand??-1:-1;
      // log2 of the already-rounded gain keeps the phase2 evaluator's scalar equation.
      result=S.evaluate(result,selectionBand>=0?settings[i]:step.rawProfile||step.oklab||step.curves||step.tone||step.balance?step.setting:{processingModel:model,exposure:Math.log2(step.gain)},{storage:selectionBand>=0?'f32':step.output,selectionBand});trace('card-end',i);
    }
    return {...result,precisionPolicy:policy};
  }
  // Preview-only pointwise evaluator. Decide precision for the whole frame and
  // store once per card; independently rounding each chunk would change a
  // frame that needs global f32 promotion. Export keeps the sync reference.
  async function referenceAsync(frame,settings,{storage='f16',selectionBand=-1,checkpoint=async()=>{},trace=()=>{},chunkPixels=2048}={}){
    assertChain(settings);
    if(settings.some(S.needsFloat))storage='f32';
    if(settings.some(S.needsFrame)){
      let result=await referenceAsync(frame,[],{storage,checkpoint,trace,chunkPixels});
      for(let i=0;i<settings.length;){if(S.needsFrame(settings[i])){trace('card-start',i);result=await S.evaluateAsync(result,settings[i],{storage,selectionBand:i===settings.length-1?selectionBand:-1,checkpoint});trace('card-end',i);i++;}
        else{let end=i+1;while(end<settings.length&&!S.needsFrame(settings[end]))end++;result=await referenceAsync(result,settings.slice(i,end),{storage,selectionBand:end===settings.length?selectionBand:-1,checkpoint,trace,chunkPixels});i=end;}}
      return {...result,precisionPolicy:{policy:'scene-frame-card-checkpoints-v1',outputStorage:result.colorContract.storage}};
    }
    const color=S.assertFrame(frame),length=frame.data.length,stride=chunkPixels*4;
    if(!Number.isSafeInteger(chunkPixels)||chunkPixels<1)throw Error(t('scene.work.invalidSceneChunkSize.error', null, 'Invalid scene chunk size'));
    trace('reference-start');let maximum=0;
    for(let start=0;start<length;start+=stride){
      for(let i=start;i<Math.min(length,start+stride);i++){const v=color.storage==='f16'?S.fromHalf(frame.data[i]):frame.data[i];if(!Number.isFinite(v)||i%4===3&&(v<0||v>1))throw fail('NONFINITE_SCENE',t('scene.work.invalidSceneValueAlpha.error', null, 'Invalid scene value/alpha'));if(i%4!==3)maximum=Math.max(maximum,Math.abs(v));}
      await checkpoint();
    }
    trace('source-scan');const policy=plan({maximum,color,sourceKey:frameKey(frame)},settings,{storage});trace('reference-plan');
    async function store(data,requested){
      let wide=false;const range={samples:data.length,min:Infinity,max:-Infinity,negative:0,aboveOne:0};
      for(let start=0;start<length;start+=stride){
        for(let i=start;i<Math.min(length,start+stride);i++){const v=data[i];if(!Number.isFinite(v))throw fail('NONFINITE_SCENE',t('scene.work.sceneContainsNanInfinity.error', null, 'Scene contains NaN/Infinity'));if(Math.abs(v)>65504)wide=true;range.min=Math.min(range.min,v);range.max=Math.max(range.max,v);if(v<0)range.negative++;if(v>1)range.aboveOne++;}
        await checkpoint();
      }
      if(requested==='f32'||wide)return {data,storage:'f32',storageReason:wide?'half-range-promotion':'requested-f32',range};
      const packed=new Uint16Array(length);
      for(let start=0;start<length;start+=stride){packed.set(S.store(data.subarray(start,Math.min(length,start+stride)),'f16').data,start);await checkpoint();}
      return {data:packed,storage:'f16',storageReason:'binary16-rne',range};
    }
    let initial=frame.data;
    if(color.storage==='f16'){initial=new Float32Array(length);for(let start=0;start<length;start+=stride){for(let i=start;i<Math.min(length,start+stride);i++)initial[i]=S.fromHalf(frame.data[i]);await checkpoint();}}
    let stored=await store(initial,policy.inputStorage),result={...frame,...stored,colorContract:{...color,storage:stored.storage}};
    trace('source-convert');
    for(let i=0;i<policy.steps.length;i++){
      const step=policy.steps[i],band=i===policy.steps.length-1?selectionBand:-1,setting=band>=0?settings[i]:step.rawProfile||step.oklab||step.curves||step.tone||step.balance?step.setting:{processingModel:model,exposure:Math.log2(step.gain)};
      const data=new Float32Array(length),prepared=S.prepareCpuCard(setting,{selectionBand:band}),applyRange=S.createCpuRange(prepared,result.colorContract.storage);trace('card-start',i);
      for(let start=0;start<length;start+=stride){
        const end=Math.min(length,start+stride);
        applyRange(result.data,data,start,end);await checkpoint();
      }
      trace('card-evaluate',i);stored=await store(data,band>=0?'f32':step.output);
      result={...result,...stored,width:frame.width,height:frame.height,colorContract:{...color,storage:stored.storage},computePrecision:'f32',operation:prepared.operation};trace('card-end',i);
    }
    return {...result,precisionPolicy:policy};
  }
  // Keep the split in evaluator order. A spatial filter reads the graded
  // neighbours. Only earlier cards and the pre-tone RAW input are invariant.
  function hybridPlan(frame,settings,deviceGeneration=0){
    // The profile's shoulder and signed cube roots have JS-double checkpoints.
    // Retain their exact f32 result, including for an otherwise clean RAW.
    const last=settings.findLastIndex(s=>s.rawProfile||S.requiresCpu(s));
    if(last<0)return null;
    const split=last===settings.length-1,card=settings[last];
    if(split&&(card.lut||card.optics))return null;
    const prefix=settings.slice(0,split?last:last+1);
    const tail=settings.slice(prefix.length);
    const fixed={prefix};
    const spatial=[];
    if(split){
      const grade=S.effectiveSettings(card);
      // The worker cannot clone the strength symbol. The RAW look also feeds
      // the unrounded profile result directly into DI curves on the CPU.
      if(grade.rawProfile&&(Math.abs(grade.temperature??0)>100||Math.abs(grade.tint??0)>100||
        S.curves.prepare(grade)))return null;
      // Keep the non-enumerable strength extent for validation of >100% edits.
      const live={...grade};
      const extent=Symbol.for('jspe.scene.effectScale');
      if(grade[extent])Object.defineProperty(live,extent,{value:grade[extent]});
      if(grade.rawProfile){
        fixed.develop={processingModel:model,rawProfile:grade.rawProfile,profileMix:grade.profileMix,
          exposure:grade.exposure,temperature:grade.temperature,tint:grade.tint};
        for(const k of ['rawProfile','profileMix','exposure','temperature','tint'])delete live[k];
      }
      if(grade.masks?.length||grade.maskScope)fixed.mask={masks:grade.masks,maskScope:grade.maskScope};
      if(grade.crop)fixed.crop=grade.crop;
      for(const [key,radius,scale] of S.spatialStages){
        if(grade[key])spatial.push({radius,amount:grade[key]/100*scale});
        delete live[key];
      }
      delete live.masks;delete live.maskScope;delete live.crop;
      tail[0]=live;
    }
    const maskGeomKey=structuralKey(frame.maskGeometry);
    const gridKey=frameKey(frame)+'|'+frame.colorContract.sourceGeneration+'|'+
      frame.colorContract.storage+'|'+deviceGeneration+'|'+frame.width+'x'+frame.height+'|'+maskGeomKey;
    // Masks sample the input before this card's profile. Crop indices depend
    // only on geometry, including the crop history of earlier cards.
    const prior=prefix.length?gridKey+'\x1e'+structuralKey(prefix):gridKey+'\x1e';
    const profileKey=fixed.develop?structuralKey(fixed.develop):'u';
    const maskKey=fixed.mask?maskGeomKey+'\x1e'+structuralKey(fixed.mask):maskGeomKey+'\x1eu';
    let prefixCropKey='';
    for(let i=0;i<prefix.length;i++){
      if(prefix[i].crop)prefixCropKey+=structuralKey(prefix[i].crop)+',';
    }
    const cropKey=gridKey+'\x1e'+prefixCropKey+'\x1e'+(fixed.crop?structuralKey(fixed.crop):'u');
    const keys={prior,profile:profileKey,mask:maskKey,crop:cropKey};
    const key=prior+'\x1f'+profileKey+'\x1f'+maskKey+'\x1f'+cropKey;
    // A single spatial grade over an existing f32 source needs no worker
    // checkpoint. Axis-aligned ROI trim crops also skip the worker trip when
    // bounded to viewport detail ROI size (<= 4,194,304 px / 16 MiB Uint32Array).
    const trimW=fixed.crop?Math.max(1,Math.round(frame.width*fixed.crop.w)):0;
    const trimH=fixed.crop?Math.max(1,Math.round(frame.height*fixed.crop.h)):0;
    const simpleTrim=!!(fixed.crop&&!fixed.crop.rotation&&!fixed.crop.flipX&&
      !fixed.crop.offsetX&&!fixed.crop.offsetY&&fixed.crop.fit!=='cover'&&
      trimW*trimH<=4194304);
    const borrow=frame.colorContract.storage==='f32'&&!prefix.length&&
      !fixed.develop&&!fixed.mask&&((!fixed.crop&&spatial.length>0)||simpleTrim);
    return {key,keys,fixed,tail,spatial,borrow,simpleTrim};
  }
  async function prepareHybrid(source,{prefix,develop,mask,crop,reuse={},deviceGeneration},checkpoint,trace,memo){
    const options={storage:'f32',checkpoint,trace};
    // One bounded worker checkpoint. A new source token owns a fresh memo.
    const prior=memo?.prior;
    const prefixSig=prefix.length?structuralKey(prefix):'';
    const hit=prior&&prior.deviceGeneration===deviceGeneration&&prior.length<=prefix.length&&
      prior.signature===(prior.length===prefix.length?prefixSig:structuralKey(prefix.slice(0,prior.length)));
    const pre=hit&&prior.length===prefix.length?prior.frame:
      await referenceAsync(hit?prior.frame:source,hit?prefix.slice(prior.length):prefix,options);
    if(memo)memo.prior={deviceGeneration,length:prefix.length,signature:prefixSig,frame:pre};
    const {width:w,height:h}=pre,out={};
    if(!reuse.profile){
      const residual=develop?new Float32Array(pre.data.length):null;
      const frame=develop?await S.evaluateAsync(pre,develop,{...options,profileResidual:residual}):pre;
      out.residual=residual;
      out.frame={...frame,data:frame.data===source.data||memo&&frame===pre?frame.data.slice():frame.data};
      delete out.frame.precisionPolicy;
      out.description=describe(out.frame);
      out.identity=frameSnapshot(out.frame);
    }
    if(mask&&!reuse.mask){
      const sample=S.maskSampler(pre,mask);
      out.alpha=new Float32Array(w*h*2);
      for(let y=0;y<h;y++){
        for(let x=0;x<w;x++){
          const i=(y*w+x)*2,a=sample(x,y);
          out.alpha[i]=a;
          if(a!==0&&a!==1)out.alpha[i+1]=a-out.alpha[i];
        }
        await checkpoint();
      }
    }
    if(mask&&develop&&!reuse.original){
      out.original=memo||pre.data===source.data?pre.data.slice():pre.data;
      out.originalMaximum=describe(pre).maximum;
    }
    if(crop&&!reuse.crop){
      const width=Math.max(1,Math.round(w*crop.w)),height=Math.max(1,Math.round(h*crop.h));
      const geometry=E.maskGeometry(pre);
      out.size={width,height,maskGeometry:{...geometry,crops:[...geometry.crops,{crop,width:w,height:h}]}};
      out.indices=new Uint32Array(width*height);
      const map=S.cropMapper(crop,w,h,width,height);
      for(let y=0;y<height;y++){
        for(let x=0;x<width;x++){
          const p=map(x,y);
          out.indices[y*width+x]=p.x>=0&&p.x<w&&p.y>=0&&p.y<h?p.y*w+p.x:0xffffffff;
        }
        await checkpoint();
      }
    }
    return out;
  }
  // Drafts borrow no full-size working buffers. Keep the original signed
  // samples and color contract, and apply optics on this same grid throughout
  // a gesture. Full-resolution rendering never consumes the draft.
  function draftFrame(base,optics=false,edge=optics?192:288){
    S.assertFrame(base);
    const scale=Math.min(1,edge/Math.max(base.width,base.height));
    const width=Math.max(1,Math.round(base.width*scale)),height=Math.max(1,Math.round(base.height*scale));
    const data=new base.data.constructor(width*height*4);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const src=(Math.floor((y+.5)*base.height/height)*base.width+Math.floor((x+.5)*base.width/width))*4;
      for(let c=0;c<4;c++)data[(y*width+x)*4+c]=base.data[src+c];
    }
    return {...base,width,height,data,sourceKey:frameKey(base)+'|draft|'+width+'x'+height};
  }
  async function evaluateDraft(source,settings,options){
    assertChain(settings);
    const index=settings.findIndex(s=>s.optics);
    if(index<1||Math.max(source.frame.width,source.frame.height)>288)
      return referenceAsync(source.frame,settings,options);
    const prefix=settings.slice(0,index),key=JSON.stringify(prefix);
    if(source.draft?.key!==key){
      const frame=await referenceAsync(source.frame,prefix,options);
      source.draft={key,frame};
    }
    return referenceAsync(source.draft.frame,settings.slice(index),options);
  }
  function evaluateColorValues(values,settings,{cameraToDWG}={}){
    assertChain(settings);
    if(!(values instanceof Float32Array)||values.length%3||!values.every(Number.isFinite))throw fail('SCENE_LUT_INPUT',t('scene.work.expectedFiniteFloatRgbTriples.error', null, 'Expected finite float RGB triples'));
    if(settings.some(s=>S.hasPost(s)||s.optics||s.masks?.length||s.maskScope||s.crop||S.spatialKeys.some(k=>s[k])))throw fail('SCENE_LUT_SPATIAL',t('scene.work.lutSpatial.error', null, '위치·마스크·자르기·공간 연산은 3D RGB LUT로 표현할 수 없습니다.'));
    let data=new Float32Array(values.length/3*4);for(let i=0,j=0;i<values.length;i+=3,j+=4){data.set(values.subarray(i,i+3),j);data[j+3]=1;}
    for(const setting of settings){
      const p=setting.rawProfile;
      if(p?.kind==='dcp'&&(p.matrix2||p.matrix1)&&setting.profileMix!==0&&
        (!Array.isArray(cameraToDWG)||cameraToDWG.length!==3||!cameraToDWG.every(row=>Array.isArray(row)&&row.length===3&&row.every(Number.isFinite))))
        throw fail('LUT_BAKE_CAMERA_MATRIX_REQUIRED',t('scene.work.cameraMatrix.error', null, 'DCP 행렬을 LUT에 적용하려면 원본 RAW의 카메라 색 변환(cameraToDWG)이 필요합니다.'));
      const output=new Float32Array(data.length);
      S.createCpuRange(S.prepareCpuCard(setting,{cameraToDWG}),'f32')(data,output,0,data.length);
      if(!output.every(Number.isFinite))throw fail('SCENE_RANGE',t('scene.work.lutEvaluationExceedsF32.error', null, 'LUT evaluation exceeds f32'));
      data=output;
    }
    const result=new Float32Array(values.length);for(let i=0,j=0;i<result.length;i+=3,j+=4)result.set(data.subarray(j,j+3),i);return result;
  }
  // Adapter for the existing stage/tile scheduler. Its geometry and masks are
  // evaluated in full-stage coordinates; only colour/spatial work sees a tile.
  function tileEngine(source,{singleUse=false}={}){
    const color=E.processing.colorContract(model,source.colorContract);
    const stamp=frame=>({...frame,colorContract:{...color,storage:'f32'}});
    const key=S.sourceKey(color);
    return {nativeGrid:true,singleUse,processing:{sourceKey(current){if(S.sourceKey(current.colorContract)!==key)throw fail('STALE_SOURCE',t('scene.work.tileSourceMismatch.error', null, 'Scene tile adapter belongs to a different source'));return key;},assertExecutable:assertSetting},stampSource(frame){S.assertFrame(frame);if(frame.colorContract.storage!=='f32')throw fail('SCENE_TILE_PRECISION',t('scene.work.tilesRequireF32Source.error', null, 'Tiles require f32 source'));return frame;},
      pins:E.pins,pinPoint:E.pinPoint,pinLab:(data,i)=>S.oklab.toLab([data[i],data[i+1],data[i+2]]),
      isNeutral:()=>false,fx:S.fx,optics:S.optics,halo:S.halo,cropScale:E.cropScale,maskAlpha:E.maskAlpha,
      maskGeometryChain(w,h,settings){
        const grids=E.maskGeometryChain(w,h,settings),initial=source.maskGeometry;
        return initial?grids.map(grid=>({...initial,crops:[...initial.crops,...grid.crops]})):grids;
      },
      render(frame,settings){let result=stamp(frame);for(const setting of settings)result=S.evaluate(result,setting,{storage:'f32'});return result;}};
  }
  function sourcePoint(width,height,settings,point){
    assertChain(settings);if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||!Number.isFinite(point?.x)||!Number.isFinite(point?.y)||point.x<0||point.x>=1||point.y<0||point.y>=1)throw fail('SCENE_PICK_COORDINATE',t('scene.work.coordinates.error', null, '사진 안의 좌표가 필요합니다.'));
    const sizes=[{width,height}];for(const s of settings){const p=sizes.at(-1);sizes.push(s.crop?{width:Math.max(1,Math.round(p.width*s.crop.w)),height:Math.max(1,Math.round(p.height*s.crop.h))}:p);}
    let p={x:Math.floor(point.x*sizes.at(-1).width),y:Math.floor(point.y*sizes.at(-1).height)};
    for(let i=settings.length-1;i>=0;i--){
      const {crop,optics}=settings[i],a=sizes[i],b=sizes[i+1];
      if(crop){
        p=S.cropSample(crop,a.width,a.height,b.width,b.height,p.x,p.y);
        if(p.x<0||p.y<0||p.x>=a.width||p.y>=a.height)throw fail('SCENE_PICK_COORDINATE',t('scene.work.transparent.error', null, '회전 후 투명한 경계에는 원본 표본이 없습니다.'));
      }
      if(S.optics.active(optics)){
        // map() maps output pixel centres to input indices. Green is the
        // reference channel even when the other two have TCA offsets.
        const {xs,ys}=S.optics.prepare(optics,a.width,a.height).map(p.x,p.y);
        p={x:Math.max(0,Math.min(a.width-1,Math.round(xs[1]))),y:Math.max(0,Math.min(a.height-1,Math.round(ys[1])))};
      }
    }
    return p;
  }
  const tileBudget=24*1024*1024;
  async function renderRegion(source,settings,request,{renderer,cancelled=()=>false,file=source.file}={}){
    assertChain(settings);
    if(settings.some(s=>s.optics?.lensfun))await S.optics.resolve(settings,file,source.metadata);
    const node=typeof module==='object'&&module.exports,G=node?require('./viewport-preview.js'):globalThis.ViewportPreview,T=node?require('./viewport-tiles.js'):globalThis.ViewportTiles;
    if(!G||!T)throw fail('SCENE_REGION_DEPENDENCY',t('scene.work.viewportModules.error', null, 'Viewport geometry/tile modules are required'));
    // For a pointwise chain ending in spatial detail, restrict the tile
    // cache to exactly the visible native pixels plus their dependency halo.
    // Position-dependent operations and shared renderers keep the full grid.
    const r=request.region,halo=settings.length&&S.halo(settings.at(-1));
    if(!renderer&&halo&&request.pixelExact&&request.width===r.width&&request.height===r.height&&
        settings.every((s,i)=>!s.optics&&!s.crop&&!s.masks?.length&&!s.maskScope&&!S.hasPost(s)&&
          (i===settings.length-1||!S.halo(s)))){
      const full=source,x=Math.max(0,r.x-halo),y=Math.max(0,r.y-halo);
      const width=Math.min(source.width,r.x+r.width+halo)-x,height=Math.min(source.height,r.y+r.height+halo)-y;
      source={id:full.id,generation:full.generation,colorContract:full.colorContract,width,height,
        readRegion:(box,w,h)=>full.readRegion({...box,x:x+box.x,y:y+box.y},w,h)};
      request={...request,region:{...r,x:r.x-x,y:r.y-y}};
    }
    // Keep even a very wide, single-pixel downsample footprint bounded.
    const stride=Math.ceil(request.region.width/request.width)+2;
    const tileSize=Math.max(1,Math.min(256,Math.floor(tileBudget/(16*stride))));
    const own=!renderer;renderer ||= new T.TileRenderer(tileEngine(source,{singleUse:true}),G,{budget:tileBudget,tileSize});
    try{const result=await renderer.render(source,settings,request,cancelled);return {...result,colorContract:{...source.colorContract,storage:'f32'},sourceKey:S.sourceKey(source.colorContract),operation:'scene-original-grid-region-v1'};}finally{if(own)renderer.clear();}
  }
  class FrameGate {
    begin(photoId,stepId,previewFinalOutput,renderVersion){
      if(this.expected&&renderVersion<=this.expected.renderVersion)throw Error(t('scene.work.renderVersionMustIncrease.error', null, 'Render version must increase'));
      this.expected=Object.freeze({photoId,stepId,previewFinalOutput:!!previewFinalOutput,renderVersion});
      return this.expected;
    }
    accepts(stamp){
      return !!this.expected&&!!stamp&&Object.keys(this.expected).every(k=>this.expected[k]===stamp[k]);
    }
  }
  class MergePreview {
    generation=0;
    cancel(){this.generation++;this.controller?.abort();this.state='cancelled';}
    async run(load,before,after,{current=()=>true,progress=()=>{},resolve=async()=>{},timeout=30000}={}){
      this.cancel();
      const generation=this.generation,controller=this.controller=new AbortController();
      const valid=()=>generation===this.generation&&current()&&!controller.signal.aborted;
      const check=()=>{if(!valid())throw new DOMException(t('scene.work.previewSuperseded.error', null, 'Preview superseded'),'AbortError');};
      let last=performance.now(),timer;
      const checkpoint=async()=>{
        check();
        if(performance.now()-last>=8){await new Promise(r=>setTimeout(r,0));last=performance.now();check();}
      };
      const render=async()=>{
        this.state='loading';progress(0);
        const base=await load(controller.signal);check();
        const ratio=Math.min(1,480/Math.max(base.width,base.height));
        const width=Math.max(1,Math.round(base.width*ratio)),height=Math.max(1,Math.round(base.height*ratio));
        const data=new base.data.constructor(width*height*4);
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
          const i=(Math.floor(y/ratio)*base.width+Math.floor(x/ratio))*4;
          data.set(base.data.subarray(i,i+4),(y*width+x)*4);
        }
        const source={...base,width,height,data},output=[];
        for(const settings of [before,after]){
          await resolve(settings);check();this.state='rendering';progress(output.length ? .65 : .25);
          await new Promise(r=>setTimeout(r,0));check();
          output.push(isScene(base.colorContract)?await referenceAsync(source,settings,{storage:'f32',checkpoint}):E.render(source,settings));
          check();
        }
        this.state='ready';progress(1);return output;
      };
      try{
        return await Promise.race([render(),new Promise((_,reject)=>{
          controller.signal.addEventListener('abort',()=>reject(new DOMException(t('scene.work.cancelled.error', null, 'Cancelled'),'AbortError')),{once:true});
          timer=setTimeout(()=>reject(Error(t('scene.work.previewTimeout.error', null, '미리보기 시간 초과'))),timeout);
        })]);
      }catch(error){
        if(generation===this.generation){this.state=error.name==='AbortError'?'cancelled':'error';controller.abort();}
        throw error;
      }finally{clearTimeout(timer);}
    }
  }
  return {FrameGate,MergePreview,previewWork,previewChain,filmCandidate,normalizeOptics:E.editState.normalizeOptics,model,sourceWB:WB,isScene,assertSetting,assertStep,assertWork,assertChain,assertSource,assertExport,assertExportRequest,create,chain,trace,operationSettings,enabledCandidate,mergeCandidate,splitCandidate,structuralKey,frameKey,frameSnapshot,matchesFrame,describe,plan,reference,referenceAsync,hybridPlan,prepareHybrid,draftFrame,evaluateDraft,evaluateColorValues,tileEngine,tileBudget,sourcePoint,renderRegion,
    capabilities:Object.freeze({get operations(){return [...new Set([...S.capabilities.operations,'groups','enabled'])];},preview:true,export:['srgb','display-p3','rec2020'].flatMap(gamut=>[...['jpeg','webp'].flatMap(format=>['clip','map'].map(policy=>`${format}-${gamut}-${policy}-8`)),...['clip','map'].flatMap(policy=>[8,16].flatMap(bits=>['none','lzw','deflate'].map(compression=>`tiff-${gamut}-${policy}-${bits}-${compression}`))),...['clip','map'].flatMap(policy=>[8,16].map(bits=>`png-${gamut}-${policy}-${bits}`)),...[16,32].flatMap(bits=>['none','zip','rle'].map(compression=>`exr-${gamut}-preserve-${bits}-${compression}`))]),copyExistingWork:true})};
});
