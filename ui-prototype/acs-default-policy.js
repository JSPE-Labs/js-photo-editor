(function(root,factory){const api=factory();root.ACSDefaultPolicy=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const appleM=Object.freeze(['M1','M1 Pro','M1 Max','M1 Ultra','M2','M2 Pro','M2 Max','M2 Ultra','M3','M3 Pro','M3 Max','M3 Ultra','M4','M4 Pro','M4 Max','M5','M5 Pro','M5 Max','M5 Ultra','M6']);
  const appleA=Object.freeze(['A18','A18 Pro','A19','A19 Pro','A20 Pro']);
  const snapdragon=Object.freeze({
    '8-gen-1':['Snapdragon 8 Gen 1','Snapdragon 8+ Gen 1'],
    '8-gen-2':['Snapdragon 8 Gen 2','Snapdragon 8 Gen 2 for Galaxy'],
    '8-gen-3':['Snapdragon 8 Gen 3','Snapdragon 8 Gen 3 for Galaxy'],
    '8-elite':['Snapdragon 8 Elite','Snapdragon 8 Elite for Galaxy'],
    '8-elite-gen-5':['Snapdragon 8 Elite Gen 5'],
    '8-elite-gen-6':['Snapdragon 8 Elite Gen 6','Snapdragon 8 Elite Extreme Gen 6']
  });
  const cutoffOrder=Object.freeze(['8-gen-2','8-gen-3','8-elite','8-elite-gen-5','8-elite-gen-6']);
  const defaultOptions=Object.freeze({snapdragonMinimum:'8-gen-2'});
  const normalize=value=>typeof value==='string'?value.trim().toLowerCase().replace(/\s+/g,' '):'';
  const ids=new Map();
  for(const name of [...appleM,...appleA]){const id='apple-'+name.toLowerCase().replaceAll(' ','-');for(const alias of [id,'Apple '+name])ids.set(normalize(alias),{id,vendor:'apple',name});}
  for(const [cutoff,names]of Object.entries(snapdragon))for(const name of names){const id='qualcomm-'+name.toLowerCase().replaceAll(' ','-');for(const alias of [id,name,'Qualcomm '+name])ids.set(normalize(alias),{id,vendor:'qualcomm',name,cutoff});}
  const deniedNames=['Snapdragon 8s Gen 3','Snapdragon 8s Gen 4','Snapdragon 7+ Gen 3','Apple A17 Pro','Apple A16','Apple A16 Bionic','Apple A15','Apple A15 Bionic','Apple A14','Apple A14 Bionic'];
  const denied=new Set(deniedNames.flatMap(name=>[normalize(name),normalize(name.startsWith('Apple ')?'apple-'+name.slice(6).toLowerCase().replaceAll(' ','-'):'qualcomm-'+name.toLowerCase().replaceAll(' ','-'))]));
  function options(value=defaultOptions){const minimum=value?.snapdragonMinimum??defaultOptions.snapdragonMinimum;if(!cutoffOrder.includes(minimum))throw Error(t('engine.acs.unknownAcsSnapdragonCutoff.error', null, 'Unknown ACS Snapdragon cutoff'));return {snapdragonMinimum:minimum};}
  function eligibility(device,{snapdragonMinimum=defaultOptions.snapdragonMinimum}={}){
    const selected=options({snapdragonMinimum});
    if(device?.deviceClass!=='mobile')return {eligible:true,reason:device?.deviceClass==='nonmobile'?'nonmobile-existing-default':'unresolved-device-existing-default',socId:null};
    if(device.socSource!=='native-platform'||!normalize(device.socId))return {eligible:false,reason:'mobile-soc-unconfirmed',socId:null};
    const soc=ids.get(normalize(device.socId));if(!soc)return {eligible:false,reason:'mobile-soc-not-allowlisted',socId:null};
    const allowed=soc.vendor==='apple'||cutoffOrder.indexOf(soc.cutoff)>=cutoffOrder.indexOf(selected.snapdragonMinimum);
    return {eligible:allowed,reason:allowed?'mobile-verified-allowlist':'mobile-below-cutoff',socId:soc.id};
  }
  function automatic(device,policy=defaultOptions,baseDefault=true){
    if(typeof baseDefault!=='boolean')throw Error(t('engine.acs.acsBaseDefaultMustBeBoolean.error', null, 'ACS base default must be boolean'));const result=eligibility(device,policy);
    return {enabled:result.eligible?baseDefault:false,reason:result.reason,socId:result.socId};
  }
  function ainrEligibility(device,policy=defaultOptions){
    if(device?.deviceClass!=='mobile')return {eligible:true,hardwareVerdict:device?.deviceClass==='nonmobile'?'GREEN':'UNKNOWN',reason:device?.deviceClass==='nonmobile'?'nonmobile-existing-default':'unresolved-device-existing-default'};
    const confirmed=device.socSource==='native-platform'&&normalize(device.socId);
    if(!confirmed)return {eligible:true,hardwareVerdict:'UNKNOWN',reason:'mobile-soc-unconfirmed'};
    const current=eligibility(device,policy);
    if(current.eligible)return {...current,hardwareVerdict:'GREEN'};
    const name=normalize(device.socId);
    const otherFamily=/^(?:mediatek[ -]+dimensity|samsung[ -]+exynos|exynos|(?:qualcomm[ -]+)?snapdragon[ -]+(?:[467][+s]?|8s)(?:[ -]|$))/.test(name);
    const olderApple=/^apple[ -]a(?:[4-9]|1[0-7])(?:[ -]|[xz]\b|pro\b|$)/.test(name),olderSnap=/^(?:qualcomm[ -])?snapdragon[ -][24678][0-9]{2}(?:[a-z+ -]|$)/.test(name);
    const below=current.reason==='mobile-below-cutoff'||denied.has(name)||otherFamily||olderApple||olderSnap;
    return {eligible:!below,hardwareVerdict:below?'RED':'UNKNOWN',reason:below?'mobile-below-cutoff':'mobile-soc-unconfirmed'};
  }
  function resolvePreference(document,device,policy=defaultOptions,baseDefault=true){
    const present=!!document&&Object.hasOwn(document,'advancedColorScience'),value=present?document.advancedColorScience:undefined,stored=typeof value==='boolean';
    if(stored)return {enabled:value,origin:'stored',storedPresent:true,storedValue:value,reason:'stored-boolean'};
    const auto=automatic(device,policy,baseDefault);return {enabled:auto.enabled,origin:'automatic',storedPresent:present,storedValue:present?structuredClone(value):undefined,reason:auto.reason};
  }
  function savedFields(state){return state.storedPresent&&state.storedValue!==undefined?{advancedColorScience:structuredClone(state.storedValue)}:{};}
  function preparePreference(state,preferences,intent={}){
    if(intent.advancedColorScienceChanged===false||!Object.hasOwn(preferences,'advancedColorScience')||preferences.advancedColorScience===undefined)return {state,enabled:state.enabled,fields:savedFields(state)};
    const value=preferences.advancedColorScience;if(typeof value!=='boolean')throw Error(t('engine.acs.preference.error', null, '고급 컬러사이언스 설정은 boolean이어야 합니다.'));
    const next={...state,enabled:value,origin:'user',storedPresent:true,storedValue:value,reason:'explicit-user-choice'};return {state:next,enabled:value,fields:savedFields(next)};
  }
  return Object.freeze({defaultOptions,options,eligibility,ainrEligibility,automatic,resolvePreference,savedFields,preparePreference});
});
