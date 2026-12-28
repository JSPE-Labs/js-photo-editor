(function(root,factory){const node=typeof module==='object'&&module.exports,api=factory(node?require('./color-engine.js'):root.AdvancedColorEngine,node?require('./scene-color.js'):root.SceneColor,node?require('./scene-work.js'):root.SceneWork,node?require('./scene-lut.js'):root.SceneLut);root.SceneLutDocument=api;if(node)module.exports=api;})(globalThis,function(E,S,W,L){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const marker='# JSPE_LUT_METADATA ',sizes=Object.freeze([17,33,65]);
  const fail=(code,message)=>{throw Object.assign(Error(message),{code});};
  const finiteMetadata=(_key,value)=>{if(typeof value==='number'&&!Number.isFinite(value))fail('SCENE_LUT_INVALID',t('lut.document.nonfinite.error', null, 'LUT 메타데이터에 유한하지 않은 숫자가 있습니다. 제작자에게 유효한 메타데이터로 다시 내보낸 파일을 요청하세요.'));return value;};
  function descriptor(input,output,{provenance={origin:'user-explicit'},min=[0,0,0],max=[1,1,1]}={}){
    const value={schema:L.schema,version:L.version,input:structuredClone(input),output:structuredClone(output),domain:{min:[...min],max:[...max]},domainPolicy:'clamp',interpolation:L.interpolation,provenance:structuredClone(provenance)};L.contract(value);return value;
  }
  function inspect(text){
    if(typeof text!=='string'||new TextEncoder().encode(text).length>L.maxTextBytes)fail('SCENE_LUT_INVALID',t('lut.document.fileSize.error', null, 'LUT 파일은 20MiB 이하만 지원합니다.'));
    const headers=text.split(/\r?\n|\r/).map(line=>line.trimStart()).filter(line=>line.startsWith(marker));if(headers.length>1||headers[0]&&new TextEncoder().encode(headers[0].slice(marker.length)).length>65536)fail('SCENE_LUT_INVALID',t('lut.document.duplicate.error', null, 'LUT 색공간 메타데이터가 중복되거나 너무 큽니다.'));
    let colorContract=null;if(headers.length){try{colorContract=JSON.parse(headers[0].slice(marker.length),finiteMetadata);if(colorContract?.schema===L.schema&&colorContract.version!==L.version)fail('SCENE_LUT_INVALID',t('lut.document.version.error', { version: String(colorContract.version) }, '지원하지 않는 LUT 메타데이터 버전 {version}입니다. 원본을 보존하고 제작자에게 v1 호환 파일을 요청하세요.'));L.contract(colorContract);}catch(error){fail('SCENE_LUT_INVALID',error.message||t('lut.document.metadata.error', null, 'LUT 메타데이터 오류'));}}
    const lut=E.parseCube(text);return {...lut,colorContract};
  }
  function parse(text,{colorContract,filename='import.cube',sha256}={}){
    const value=inspect(text),c=value.colorContract||colorContract;
    if(!c)fail('LUT_PROFILE_REQUIRED',t('lut.document.profileMissing.error', null, '이 .cube에는 색공간 정보가 없습니다. 입출력 프로파일을 명시하세요.'));
    JSON.stringify(c,finiteMetadata); // Also validate caller-supplied fallback metadata.
    if(sha256!==undefined&&!/^[0-9a-f]{64}$/.test(sha256))fail('SCENE_LUT_INVALID',t('lut.document.sourceHash.error', null, 'LUT 원본 해시가 올바르지 않습니다.'));
    if(c.domain&&(JSON.stringify(c.domain.min)!==JSON.stringify(value.min)||JSON.stringify(c.domain.max)!==JSON.stringify(value.max)))fail('SCENE_LUT_INVALID',t('lut.document.domainMismatch.error', null, 'LUT 메타데이터와 DOMAIN_MIN/MAX가 다릅니다.'));
    const lut={...value,colorContract:structuredClone(c),source:{filename,originalText:text,...(sha256?{sha256}:{})}};S.lut.prepare(lut);return lut;
  }
  function serialize(lut){
    S.lut.prepare(lut);const c=structuredClone(lut.colorContract);c.domain={...c.domain,min:lut.min,max:lut.max};
    const metadata=JSON.stringify(c,finiteMetadata);if(new TextEncoder().encode(metadata).length>65536)fail('SCENE_LUT_INVALID',t('lut.document.metadataSize.error', null, 'LUT 메타데이터가 너무 큽니다.'));
    const number=v=>Math.fround(v).toPrecision(9),title=String(lut.title||'JSPE float color work').replace(/["\r\n]/g,' '),lines=[`TITLE "${title}"`,'# Float32 RGB table; red axis changes fastest.',marker+metadata,'# Other apps must be configured with the declared profiles; comments may be ignored.',`LUT_3D_SIZE ${lut.size}`,`DOMAIN_MIN ${lut.min.join(' ')}`,`DOMAIN_MAX ${lut.max.join(' ')}`];
    for(let i=0;i<lut.data.length;i+=3)lines.push([0,1,2].map(k=>number(lut.data[i+k])).join(' '));
    return lines.join('\n')+'\n';
  }

  function hasGrading(settings){
    const s=S.effectiveSettings(settings);
    // A mixer band with zero blend is inactive.
    const mixer=Object.fromEntries(Object.entries(s.colorMixer||{}).filter(([,band])=>band.blend!==0));
    const oklabInput={...s,colorMixer:mixer};
    const scaleSym=Symbol.for('jspe.scene.effectScale');
    if(s[scaleSym])Object.defineProperty(oklabInput,scaleSym,{value:s[scaleSym]});
    return !!(s.exposure||s.lut&&(s.lutMix??1)>0||s.rawProfile&&(s.profileMix??1)>0||
      S.tone.validate(s)||S.balance.validate(s)||S.curves.validate(s)||S.oklab.validate(oklabInput)||S.wheels.validate(s));
  }
  function collectGradingCards(orderedSteps,nameOf){
    const cards=[],steps=[];
    function collect(node,number){
      const name=nameOf(node),s=node.settings;
      let reason='';
      if(node.enabled===false)reason=t('lut.document.disabled.reason', null, '사용 안 함');
      else if(node.type==='raw-delta'||node.type==='film-simulation')reason=node.name||t('lut.document.special.reason', null, '특수 카드');
      else if(s.masks?.length||s.maskScope)reason=t('lut.document.mask.reason', null, '마스크');
      if(!reason){
        for(const [i,child] of (node.operations||[]).entries())collect(child,number+'.'+(i+1));
        // Only pointwise RGB operations can be sampled on a cube lattice.
        const {operations,...single}=node;
        single.settings={...s,crop:null,texture:0,clarity:0,dehaze:0,effects:{...E.editState.effectDefaults}};
        W.assertStep(single);
        if(hasGrading(single.settings))steps.push(structuredClone(single));
        else reason=t('lut.document.unchanged.reason', null, '변경 없음');
      }
      cards.push({number,name,included:!reason,reason,label:reason?t('lut.document.excluded.label', { number, name }, '#{number} {name} · 제외'):t('lut.document.included.label', { number, name }, '#{number} {name} · 포함')});
    }
    orderedSteps.forEach((step,i)=>collect(step,i+1));
    return {cards,steps};
  }
  function exportPlan(work,selected=work.steps.find(s=>s.id===work.activeId),nameOf=s=>s.customName||s.name||t('lut.document.initialCard.label', { id: s.id }, '새 작업 {id}')){
    const index=work.steps.indexOf(selected);
    if(index<0)fail('LUT_BAKE_UNREPRESENTABLE',t('lut.document.missingCard.error', null, '작업을 찾을 수 없습니다.'));
    const {cards,steps}=collectGradingCards(work.steps.slice(index).reverse(),nameOf);
    const title=steps.length?nameOf(steps.at(-1)):'';
    return {cards,steps,title,filename:title?title.replace(/[<>:"/\\|?*]/g,'_')+'.cube':null,message:steps.length?'':t('lut.document.empty.message', null, '색보정 변경값이 있는 카드가 없습니다')};
  }
  function presetExportPlan(preset,nameOf=s=>s.customName||s.name||t('lut.document.initialCard.label', { id: s.id??'' }, '새 작업 {id}')){
    if(!preset||!Array.isArray(preset.items)||!preset.items.length)fail('LUT_BAKE_UNREPRESENTABLE',t('lut.document.missingPreset.error', null, '프리셋을 찾을 수 없습니다.'));
    if(E.processing.modelOf(preset)!==S.model)fail('LUT_BAKE_UNREPRESENTABLE',t('lut.document.presetSceneOnly.error', null, '선형 DWG 프리셋만 직접 .cube LUT로 내보낼 수 있습니다.'));
    const {cards,steps}=collectGradingCards(preset.items,nameOf);
    const title=String(preset.name||'JSPE Preset').trim()||'JSPE Preset';
    return {cards,steps,title,filename:steps.length?title.replace(/[<>:"/\\|?*]/g,'_')+'.cube':null,message:steps.length?'':t('lut.document.presetEmpty.message', null, '이 프리셋에는 LUT로 변환할 색보정 단계가 없습니다.')};
  }
  function assertRepresentable(steps){
    if(!Array.isArray(steps)||!steps.length)fail('LUT_BAKE_UNREPRESENTABLE',t('lut.document.selectCard.error', null, 'LUT로 만들 작업을 선택하세요.'));
    const compiled=typeof W.operationSettings==='function',settings=[];let grouped=false;
    for(const step of steps){
      if(!step||typeof step!=='object')fail('LUT_BAKE_UNREPRESENTABLE',t('lut.document.invalidCard.error', null, '유효한 작업 카드가 필요합니다.'));
      if(compiled){const values=W.operationSettings(step);if(!Array.isArray(values))fail('LUT_BAKE_EVALUATOR',t('lut.document.compiledCard.error', null, 'Scene 카드 컴파일 결과가 올바르지 않습니다.'));settings.push(...values);grouped ||= !!step.operations?.length;}
      else{
        if(Object.hasOwn(step,'enabled'))fail('LUT_BAKE_CARD_STATE_UNSUPPORTED',t('lut.document.compilerRequired.error', null, '작업 사용 여부를 해석하는 Scene 카드 컴파일러가 필요합니다.'));
        if(step.operations?.length)fail('LUT_BAKE_GROUP_UNSUPPORTED',t('lut.document.groupCompiler.error', null, '그룹의 공통 Scene 카드 컴파일러가 필요합니다. 그룹 내용을 제외하지 않습니다.'));
        settings.push(step.settings);
      }
    }
    for(const s of settings){
      if(!s||E.processing.modelOf(s)!==S.model)fail('LUT_BAKE_UNREPRESENTABLE',t('lut.document.processingModel.error', null, '동일한 scene 처리 모델의 색보정만 LUT로 만들 수 있습니다.'));
      if(s.masks?.length||s.maskScope||s.crop||s.texture||s.clarity||s.dehaze||s.effects?.vignetteAmount||s.effects?.grainAmount||s.filmStock)fail('LUT_BAKE_UNREPRESENTABLE',t('lut.document.spatial.error', null, '마스크·자르기·공간 필터는 위치나 주변 픽셀에 의존하므로 단일 RGB LUT로 만들 수 없습니다.'));
      S.assertSettings(s);
    }
    if(!compiled)steps.forEach(step=>W.assertStep(step));return {grouped,settings,compiler:compiled?'SceneWork.operationSettings':'unflagged-single-card'};
  }
  function assertExportable(steps){
    if(Array.isArray(steps)&&!steps.length)fail('LUT_BAKE_EMPTY',t('lut.document.emptySelection.error', null, '색보정 변경값이 있는 카드가 없습니다'));
    const compiled=assertRepresentable(steps);
    if(!compiled.settings.some(hasGrading))fail('LUT_BAKE_EMPTY',t('lut.document.neutralSelection.error', null, '색보정 변경값이 있는 카드가 없습니다'));
    return compiled;
  }
  async function sha256(value){const cryptoApi=typeof module==='object'&&module.exports?require('node:crypto').webcrypto:globalThis.crypto;return [...new Uint8Array(await cryptoApi.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(v=>v.toString(16).padStart(2,'0')).join('');}
  async function bake(steps,{size=33,input,output,frame,source,cameraToDWG,min=[0,0,0],max=[1,1,1],title='JSPE float color work',signal,onProgress=()=>{},checkpoint=()=>new Promise(resolve=>setTimeout(resolve,0))}={}){
    if(signal?.aborted)throw new DOMException(t('lut.document.cancelled.error', null, 'LUT 생성 취소'),'AbortError');
    if(!sizes.includes(size))fail('SCENE_LUT_INVALID',t('lut.document.grid.error', null, '생성 격자는 17³·33³·65³입니다.'));const {settings,compiler}=assertExportable(steps);
    // Keep one transform for the entire lattice, including across async checkpoints.
    const matrix=structuredClone(cameraToDWG??frame?.colorContract?.cameraToDWG??frame?.cameraToDWG??
      source?.colorContract?.cameraToDWG??source?.cameraToDWG);
    const c=descriptor(input,output,{min,max,provenance:{origin:'scene-float-evaluator',model:S.model,coefficientVersion:S.coefficientVersion,recipeSHA256:await sha256(JSON.stringify(steps)),gridOrder:'R-fastest',precision:'f32',compiler,evaluator:typeof W.evaluateColorValues==='function'?'SceneWork.evaluateColorValues':'SceneWork.referenceAsync'}});
    if(min.length!==3||max.length!==3||!min.every((v,i)=>Number.isFinite(v)&&Number.isFinite(max[i])&&v<max[i]))fail('SCENE_LUT_INVALID',t('lut.document.inputDomain.error', null, 'LUT 입력 범위가 올바르지 않습니다.'));
    const count=size**3,data=new Array(count*3),color=E.processing.colorContract(S.model,{sourceId:'lut-grid',sourceGeneration:1,profile:{id:'explicit-lut-grid',version:'1'},decoder:{id:'float-grid',version:'1'},storage:'f32',cameraToDWG:matrix});
    const check=()=>{if(signal?.aborted)throw new DOMException(t('lut.document.interrupted.error', null, 'LUT 생성 취소'),'AbortError');};
    check();onProgress({phase:'bake',completed:0,total:count});check();
    for(let start=0;start<count;start+=2048){
      check();const end=Math.min(count,start+2048),rgba=new Float32Array((end-start)*4);
      for(let n=start;n<end;n++){const r=n%size,g=Math.floor(n/size)%size,b=Math.floor(n/(size*size)),rgb=[r,g,b].map((v,k)=>min[k]+v/(size-1)*(max[k]-min[k]));rgba.set([...S.lut.inputToDwg(rgb,input),1],(n-start)*4);}
      // The exact common evaluator, never an SDR preview or 8-bit surrogate.
      let result;
      if(typeof W.evaluateColorValues==='function'){
        const triples=new Float32Array((end-start)*3);for(let n=0;n<end-start;n++)triples.set(rgba.subarray(n*4,n*4+3),n*3);
        const values=W.evaluateColorValues(triples,settings,{cameraToDWG:matrix});if(!(values instanceof Float32Array)||values.length!==triples.length)fail('LUT_BAKE_EVALUATOR',t('lut.document.batchLayout.error', null, 'Float RGB evaluator returned an incompatible layout'));
        for(let n=0;n<end-start;n++)rgba.set(values.subarray(n*3,n*3+3),n*4);result={data:rgba};
      }else result=await W.referenceAsync({width:end-start,height:1,data:rgba,colorContract:color},settings,{storage:'f32',checkpoint:async()=>check()});
      if(!(result?.data instanceof Float32Array)||result.data.length!==rgba.length)fail('LUT_BAKE_EVALUATOR',t('lut.document.referenceLayout.error', null, 'Float evaluator returned an incompatible RGB layout'));
      for(let n=start;n<end;n++){const at=(n-start)*4,rgb=S.lut.fromDwg(Array.from(result.data.subarray(at,at+3)),output);for(let k=0;k<3;k++){if(!Number.isFinite(rgb[k]))fail('SCENE_LUT_INVALID',t('lut.document.outputOverflow.error', null, 'LUT 출력이 FLOAT32 범위를 넘습니다.'));data[n*3+k]=rgb[k];}}
      check();onProgress({phase:'bake',completed:end,total:count});check();await checkpoint();
    }
    check();const lut={size,title,min:[...min],max:[...max],data,colorContract:c};S.lut.prepare(lut);return lut;
  }
  return {exportPlan,presetExportPlan,hasGrading,get emptyMessage(){return t('lut.document.empty.label', null, '색보정 변경값이 있는 카드가 없습니다');},sizes,marker,descriptor,inspect,parse,serialize,assertRepresentable,assertExportable,bake,sha256};
});
