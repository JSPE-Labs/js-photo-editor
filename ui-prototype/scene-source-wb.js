(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./raw-delta-work.js'):root.RawDeltaWork);root.SceneSourceWB=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(Delta){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const version='scene-camera-wb-v1',asShot=Object.freeze({version,mode:'as-shot'});
  const fail=(code,message)=>Object.assign(Error(message),{code});
  function normalize(sourceDevelop){
    if(sourceDevelop===undefined)return {whiteBalance:{...asShot}};
    if(!sourceDevelop||typeof sourceDevelop!=='object'||Array.isArray(sourceDevelop)||Object.keys(sourceDevelop).some(k=>!['whiteBalance','rawDelta'].includes(k)))throw fail('SCENE_SOURCE_DEVELOP_UNSUPPORTED',t('scene.whiteBalance.settings.error', null, '지원하지 않는 원본 현상 설정입니다.'));
    if(sourceDevelop.rawDelta!==undefined)Delta.assertRecipe(sourceDevelop.rawDelta);const delta=sourceDevelop.rawDelta?{rawDelta:structuredClone(sourceDevelop.rawDelta)}:{};const wb=sourceDevelop.whiteBalance;if(wb===undefined)return {whiteBalance:{...asShot},...delta};
    if(!wb||typeof wb!=='object'||Array.isArray(wb)||wb.version!==version||!['as-shot','camera-gains'].includes(wb.mode)||Object.keys(wb).some(k=>!['version','mode','gains'].includes(k)))throw fail('SCENE_SOURCE_WB_UNSUPPORTED',t('scene.whiteBalance.mode.error', null, '지원하지 않는 원본 화이트밸런스 버전/방식입니다.'));
    if(wb.mode==='as-shot'){if(wb.gains!==undefined)throw fail('SCENE_SOURCE_WB_INVALID',t('scene.whiteBalance.asShot.error', null, '촬영값 모드에는 수동 게인을 넣을 수 없습니다.'));return {whiteBalance:{...asShot},...delta};}
    const g=wb.gains;if(!Array.isArray(g)||g.length!==3||!g.every(v=>Number.isFinite(v)&&v>0))throw fail('SCENE_SOURCE_WB_INVALID',t('scene.whiteBalance.positive.error', null, 'R/G/B 게인은 유한한 양수여야 합니다.'));
    const r=g[0]/g[1],b=g[2]/g[1];if(![r,b].every(v=>Number.isFinite(v)&&v>=1/16&&v<=16))throw fail('SCENE_SOURCE_WB_INVALID',t('scene.whiteBalance.range.error', null, 'G=1 기준 R/B 게인 범위는 1/16~16입니다.'));
    return {whiteBalance:{version,mode:wb.mode,gains:[r,1,b]},...delta};
  }
  function key(value){const wb=normalize(value).whiteBalance;return JSON.stringify([version,wb.mode,...(wb.gains||[])]);}
  function gains(value){const wb=normalize(value).whiteBalance;if(wb.mode==='as-shot')return null;const [r,g,b]=wb.gains,min=Math.min(r,g,b);return [r/min,g/min,b/min,g/min];}
  function region(width,height,point){
    if(![width,height,point?.x,point?.y].every(Number.isSafeInteger)||width<16||height<16||point.x<0||point.x>=width||point.y<0||point.y>=height)throw fail('SCENE_WB_PICK_ROI',t('scene.whiteBalance.coordinates.error', null, '원본 안의 유효한 중립점 좌표가 필요합니다.'));
    return {x:Math.max(0,Math.min(Math.floor((width-16)/2)*2,Math.floor((point.x-8)/2)*2)),y:Math.max(0,Math.min(Math.floor((height-16)/2)*2,Math.floor((point.y-8)/2)*2)),width:16,height:16};
  }
  function viewPoint(x,y,rect,width,height){if(!Number.isFinite(x)||!Number.isFinite(y)||!(rect?.width>0&&rect?.height>0)||x<rect.left||y<rect.top||x>=rect.left+rect.width||y>=rect.top+rect.height)throw fail('SCENE_WB_PICK_ROI',t('scene.whiteBalance.inside.error', null, '사진 안에서 중립점을 선택하세요.'));return {x:Math.floor((x-rect.left)/rect.width*width),y:Math.floor((y-rect.top)/rect.height*height)};}
  function pick(packet,profile,point,inverse){
    // Validate display-space coordinates BEFORE orientation inversion (exact inverse of copyStripe for flips 0..7).
    const flip=profile?.flip||0,swap=flip>=4;
    const displayW=swap?profile?.height:profile?.width,displayH=swap?profile?.width:profile?.height;
    if(!Number.isSafeInteger(displayW)||!Number.isSafeInteger(displayH)||displayW<16||displayH<16||
       !Number.isSafeInteger(point?.x)||!Number.isSafeInteger(point?.y)||
       point.x<0||point.x>=displayW||point.y<0||point.y>=displayH)
      throw fail('SCENE_WB_PICK_ROI',t('scene.whiteBalance.coordinates.error', null, '원본 안의 유효한 중립점 좌표가 필요합니다.'));
    if(flip){
      const {width:w,height:h}=profile,{x,y}=point;
      if(swap)point={x:(flip&1)?w-1-y:y,y:(flip&2)?h-1-x:x};
      else point={x:(flip&1)?w-1-x:x,y:(flip&2)?h-1-y:y};
    }
    const roi=region(profile.width,profile.height,point),matrix=inverse(profile.cameraToDWG),neutral=matrix.map(row=>row[0]+row[1]+row[2]);
    if(!neutral.every(v=>Number.isFinite(v)&&v>0))throw fail('SCENE_WB_PICK_UNSUPPORTED',t('scene.whiteBalance.profile.error', null, '이 카메라 profile에서는 중립점 선택을 지원하지 않습니다.'));
    const samples=[[],[],[]];
    const isRgb=packet?.linearRgb===true||profile?.linearRgb===true;
    if(isRgb){
      if(packet?.linearRgb!==true||packet.colors!==3||!(packet.data instanceof Uint16Array)||
         packet.data.length!==packet.raw_width*packet.raw_height*3)
        throw fail('SCENE_WB_PICK_UNSUPPORTED',t('scene.whiteBalance.profile.error', null, '이 카메라 profile에서는 중립점 선택을 지원하지 않습니다.'));
      for(let y=roi.y;y<roi.y+16;y++)for(let x=roi.x;x<roi.x+16;x++){
        const base=((y+profile.active.top)*profile.active.rawWidth+x+profile.active.left)*3;
        const qr=(packet.data[base]-profile.black[0])/(profile.white[0]-profile.black[0]);
        const qg=(packet.data[base+1]-profile.black[1])/(profile.white[1]-profile.black[1]);
        const qb=(packet.data[base+2]-profile.black[2])/(profile.white[2]-profile.black[2]);
        if(Number.isFinite(qr)&&qr>=1/4096&&qr<=.98&&
           Number.isFinite(qg)&&qg>=1/4096&&qg<=.98&&
           Number.isFinite(qb)&&qb>=1/4096&&qb<=.98){
          samples[0].push(qr);samples[1].push(qg);samples[2].push(qb);
        }
      }
    }else{
      for(let y=roi.y;y<roi.y+16;y++)for(let x=roi.x;x<roi.x+16;x++){
        const code=(profile.filters>>>((((y<<1)&14)+(x&1))<<1))&3,c=code===3?1:code;
        const value=packet.data[(y+profile.active.top)*profile.active.rawWidth+x+profile.active.left],q=(value-profile.black[c])/(profile.white[c]-profile.black[c]);
        if(Number.isFinite(q)&&q>=1/4096&&q<=.98)samples[c].push(q);
      }
    }
    if(samples.some(v=>v.length<16))throw fail('SCENE_WB_PICK_SAMPLES',t('scene.whiteBalance.sample.error', null, '중립점의 유효한 R/G/B 표본이 부족합니다. 검정·포화 영역을 피하세요.'));
    const median=samples.map(values=>{values.sort((a,b)=>a-b);const n=values.length;return n%2?values[(n-1)/2]:(values[n/2-1]+values[n/2])/2;});
    const sourceDevelop=normalize({whiteBalance:{version,mode:'camera-gains',gains:neutral.map((n,i)=>n/median[i])}});
    return {sourceDevelop,region:roi,counts:samples.map(v=>v.length),median,neutral,policy:version};
  }
  return Object.freeze({version,normalize,key,gains,region,viewPoint,pick});
});
