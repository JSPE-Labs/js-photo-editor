(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./scene-curves.js'):root.SceneCurves);root.SceneCurveAxis=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(Q){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const defaultHdrMaxMultiplier=16;
  function preferences(value){
    if(value===undefined)return {version:1,hdr:false,referenceWhite:1};
    if(!value||value.version!==1||typeof value.hdr!=='boolean'||!Number.isFinite(value.referenceWhite)||value.referenceWhite<.5||value.referenceWhite>2)throw Error(t('scene.axis.preferences.error', null, 'HDR 도구 표시 설정을 읽을 수 없습니다.'));
    if(value.hdrExplicit!==undefined&&typeof value.hdrExplicit!=='boolean')throw Error(t('scene.axis.invalidHdrChoice.error', null, 'Invalid HDR choice'));
    const m=value.hdrMaxMultiplier;
    if(m!=null&&(!Number.isFinite(m)||m<1.5||m>100))throw Error(t('scene.axis.multiplier.error', null, 'HDR 최대 밝기는 SDR의 1.5~100배입니다.'));
    return {...value,version:1,hdr:value.hdr,referenceWhite:value.referenceWhite};
  }
  // v1 used to save false even when the user never touched the switch.
  // Preserve an old opt-in, and keep automatic changes out of user intent.
  function forDisplay(value,mode,capable){
    const view=preferences(value);
    const hdrExplicit=view.hdrExplicit??view.hdr;
    const hdr=hdrExplicit?view.hdr:capable&&(mode==='auto'||mode==='hdr');
    return {...view,hdr,hdrExplicit};
  }
  function domain(key,value){
    if(!Q.keys.includes(key))return {min:0,max:1,key:'unit:'+key,tone:false};
    const p=preferences(value),referenceWhite=p.hdr?p.referenceWhite:1,white=Q.encode(referenceWhite);
    const linearMaximum=p.hdr?(p.hdrMaxMultiplier??Q.decodeDouble(1))*referenceWhite:1;
    const maximum=p.hdr&&p.hdrMaxMultiplier==null&&referenceWhite===1?1:Q.encode(linearMaximum);
    return {min:0,max:maximum,white,key:JSON.stringify([key,p.hdr,referenceWhite,linearMaximum]),tone:true,hdr:p.hdr,referenceWhite,linearMaximum};
  }
  const toView=(value,d)=>(value-d.min)/(d.max-d.min);
  const fromView=(value,d)=>d.min+value*(d.max-d.min);
  const inside=(point,d)=>point.x>=d.min&&point.x<=d.max&&point.y>=d.min&&point.y<=d.max;
  function label(key,d){const channel={master:t('scene.axis.master.label', null, 'RGB 전체'),r:'R',g:'G',b:'B',luma:t('scene.axis.luma.label', null, '밝기 Y')}[key];return t('scene.axis.scale.label', { range: d.hdr?'HDR':'SDR', channel, white: Number(d.referenceWhite.toPrecision(4)) }, '{range} · DWG {channel} · DI 간격 · 흰색 {white}');}
  return {defaultHdrMaxMultiplier,preferences,forDisplay,domain,toView,fromView,inside,label};
});
