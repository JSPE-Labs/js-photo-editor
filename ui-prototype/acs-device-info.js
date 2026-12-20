(function(root,factory){const api=factory();root.ACSDeviceInfo=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  'use strict';
  // The explicit platform argument is for an owned host adapter, never UA text.
  // Current web browsers do not expose an exact Apple SoC or a trustworthy SKU.
  function collect(navigatorLike={},platformInfo){
    if(platformInfo&&['mobile','nonmobile'].includes(platformInfo.deviceClass))return {deviceClass:platformInfo.deviceClass,socId:typeof platformInfo.socId==='string'?platformInfo.socId:null,socSource:platformInfo.socSource==='native-platform'?'native-platform':null,evidence:'explicit-platform-report'};
    let ua='',platform='',hintPlatform='',iosAPI=false;try{ua=String(navigatorLike.userAgent||'');platform=String(navigatorLike.platform||'');hintPlatform=String(navigatorLike.userAgentData?.platform||'');iosAPI=typeof navigatorLike.standalone==='boolean';}catch{/* Missing privacy-restricted hints are not hardware evidence. */}
    if(/android/i.test(hintPlatform)||/\bandroid\b/i.test(ua))return {deviceClass:'mobile',socId:null,socSource:null,evidence:'android-platform'};
    if(/^(ios|ipados)$/i.test(hintPlatform)||/iphone|ipad|ipod/i.test(ua+' '+platform)||iosAPI)return {deviceClass:'mobile',socId:null,socSource:null,evidence:iosAPI?'ios-platform-api':'ios-platform'};
    if(/windows/i.test(hintPlatform)||/^win/i.test(platform)&&/windows/i.test(ua))return {deviceClass:'nonmobile',socId:null,socSource:null,evidence:'windows-platform'};
    // Desktop-site can mask Android as Linux and iPad as Macintosh. A missing
    // mobile hint, touch/core counts or viewport cannot prove a chip or class.
    return {deviceClass:'unknown',socId:null,socSource:null,evidence:'platform-not-confirmed'};
  }
  return Object.freeze({collect});
});
