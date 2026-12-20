(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./raw-nr-profiles.js'):root.RawNRProfiles);root.WebNRMixedProfile=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(profiles){
 'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
 const restriction=null;
 function assert(camera,recipe){
  const p=profiles.resolve(profiles,camera);
  if(recipe?.id!==p.id||recipe.iso!==p.iso||recipe.version!==undefined&&recipe.version!==1||
     !['a','b'].every(k=>Array.isArray(recipe[k])&&recipe[k].length===4&&recipe[k].every(v=>v===p[k])))
    throw Object.assign(Error(t('webnr.profile.mismatch', null, '사진의 노이즈 프로필과 처리 요청이 일치하지 않습니다.')),{code:'NR_PROFILE_UNSUPPORTED'});
  return p;
 }
 return Object.freeze({restriction,assert});
});
