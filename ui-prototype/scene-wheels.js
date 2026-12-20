(function(root,factory){const api=factory(typeof module==='object'&&module.exports?require('./color-engine.js'):root.AdvancedColorEngine);root.SceneWheels=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(E){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const model='scene-oklab-wheels-v1',rgbModel='scene-linear-dwg-rgb-wheels-v2',rgbKind='linear-dwg-offset-v2',ids=Object.freeze(['global','shadows','mids','highlights','black','white']),f=Math.fround,cache=new Map();
  const studioModel='scene-oklab-wheels-v2',studioKind='oklab-v2';
  const isStudio=(w,current)=>w.kind===studioKind||(w.kind===undefined&&current===studioModel);
  const fail=message=>{throw Object.assign(Error(message),{code:'SCENE_WHEEL_INVALID'});};
  const defaults=id=>({id,hue:0,strength:0,blend:50,balance:0,brightness:0,r:0,g:0,b:0});
  const isRGB=w=>w?.kind===rgbKind;
  // Blend can mute a saved adjustment without making the wheel fresh.
  const hasLabEdit=w=>!isRGB(w)&&(w.strength!==0||(w.brightness??0)!==0);
  const neutral=w=>(w.blend??50)===0||(isRGB(w)?w.rgbOffset.every(v=>v===0):!hasLabEdit(w));
  function requiredModel(wheels,current){
    if(current===rgbModel||wheels.some(isRGB))return rgbModel;
    if(current===studioModel)return studioModel;
    if(!wheels.some(w=>w.kind===studioKind))return model;
    // The existing mixed container keeps untagged v1 edits intact. Rewriting
    // siblings here would split the first drag across two history entries.
    return wheels.some(w=>w.kind===undefined&&hasLabEdit(w))?rgbModel:studioModel;
  }
  function validate(s,{requireModel=true}={}){
    if(s.wheelRange!==undefined)E.editState.assertWheelRange(s.wheelRange);
    if(s.wheelModel!==undefined&&![model,studioModel,rgbModel].includes(s.wheelModel))fail(t('scene.wheels.unknownSceneWheelModel.error', null, 'Unknown scene wheel model'));
    const wheels=s.wheels===undefined?[]:s.wheels;
    if(!Array.isArray(wheels)||wheels.length>6)fail(t('scene.wheels.wheelCount.error', null, 'Scene wheels require 0..6 entries'));
    const seen=new Set();let active=false;
    for(const w of wheels){
      if(!w||typeof w!=='object'||!ids.includes(w.id)||seen.has(w.id))fail(t('scene.wheels.unknownOrDuplicateWheelId.error', null, 'Unknown or duplicate wheel ID'));seen.add(w.id);
      if(w.kind!==undefined&&!['oklab-v1',studioKind,rgbKind].includes(w.kind))fail(t('scene.wheels.unknownWheelKind.error', null, 'Unknown wheel kind'));
      if(requireModel&&w.kind===studioKind&&s.wheelModel===model)fail(t('scene.wheels.studioWheelsRequireAV2WheelModel.error', null, 'Studio wheels require a v2 wheel model'));
      if(isRGB(w)){
        if(s.wheelModel!==rgbModel&&requireModel)fail(t('scene.wheels.rgbModel.error', null, 'RGB offsets require explicit v2 wheel model'));
        for(const key of Object.keys(w))if(!['id','kind','rgbOffset','blend','balance'].includes(key))fail(t('scene.wheels.unknownRgbWheelField.error', null, 'Unknown RGB wheel field'));
        if(!Array.isArray(w.rgbOffset)||w.rgbOffset.length!==3||!w.rgbOffset.every(v=>Number.isFinite(v)&&Number.isFinite(f(v))))throw Object.assign(Error(t('scene.wheels.rgbWheelOffsetExceedsF32.error', null, 'RGB wheel offset exceeds f32')),{code:'SCENE_RANGE'});
        for(const [key,low,high,value]of [['blend',0,100,w.blend??50],['balance',-100,100,w.balance??0]])if(!Number.isFinite(value)||value<low||value>high)fail(t('scene.wheels.invalidRgbWheel.error', { field: key }, 'Invalid RGB wheel {field}'));
        active ||= !neutral(w);continue;
      }
      for(const key of Object.keys(w))if(!['id','kind','hue','strength','blend','balance','brightness','r','g','b'].includes(key))fail(t('scene.wheels.unknownWheelField.error', null, 'Unknown wheel field'));
      for(const [key,low,high,fallback]of [['hue',0,360,undefined],['strength',0,100,undefined],['blend',0,100,50],['balance',-100,100,0],['brightness',-100,100,0]]){
        const value=w[key]===undefined?fallback:w[key],extent=['strength','brightness'].includes(key)?s[Symbol.for('jspe.scene.effectScale')]||1:1;if(!Number.isFinite(value)||value<low*extent||value>high*extent)fail(t('scene.wheels.invalidWheel.error', { field: key }, 'Invalid wheel {field}'));
      }
      for(const key of ['r','g','b'])if(w[key]!==undefined&&w[key]!==0)fail(t('scene.wheels.sceneWheelRgbFieldsMustRemainZero.error', null, 'Scene wheel RGB fields must remain zero'));
      active ||= !neutral(w);
    }
    if(active&&requireModel&&s.wheelModel===undefined)fail(t('scene.wheels.activeModel.error', null, 'Nonneutral scene wheels require wheelModel'));
    return active;
  }
  const threshold=e=>{const t=2**(e/3);return f(t/(1+t));};
  function prepare(s){
    if(!validate(s))return null;
    const entries=ids.flatMap((id,index)=>{const w=s.wheels.find(w=>w.id===id);if(!w||neutral(w))return [];
      const balance=f((w.balance??0)/100),shift=2*(w.balance??0)/100,hue=((w.hue??0)%360)*Math.PI/180,strength=(w.strength??0)/100;
      // Preserve historical exposure thresholds exactly for the unedited range.
      const range=s.wheelRange;
      let edges={global:[],shadows:[-3,0],mids:[-4,-1,1,4],highlights:[0,3],black:[-8,-4],white:[4,8]}[id].map(e=>threshold(e+shift));
      if(range && index>=1 && index<=3 && (range.low!==.4||range.high!==.6||range.falloff!==.5)){
        const transition=center=>{
          const radius=.005+.195*range.falloff,ratio=2**(shift/3);
          return [center-radius,center+radius].map(v=>{
            const x=Math.min(1,Math.max(0,v));
            return f(x*ratio/(1-x+x*ratio));
          });
        };
        const low=transition(range.low),high=transition(range.high);
        edges=index===1?low:index===2?[...low,...high]:high;
      }
      if(isRGB(w))return [{id,index,kind:rgbKind,rgb:Object.freeze(w.rgbOffset.map(f)),blend:f((w.blend??50)/100),balance,edges:Object.freeze(edges)}];
      return [{id,index,...(isStudio(w,s.wheelModel)?{kind:studioKind}:{}),tx:strength?f(strength*Math.cos(hue)):0,ty:strength?f(strength*Math.sin(hue)):0,brightness:f((w.brightness??0)/100),blend:f((w.blend??50)/100),balance,edges:Object.freeze(edges)}];
    });
    const activeModel=requiredModel(s.wheels,s.wheelModel),key=activeModel+'|'+JSON.stringify(entries);if(cache.has(key)){const value=cache.get(key);cache.delete(key);cache.set(key,value);return value;}
    const packed=new Float32Array(6*12);
    // options.y is the per-wheel operation in the existing three-vec4 layout.
    for(const w of entries){
      const off=w.index*12;
      packed.set(isRGB(w)?[...w.rgb,w.blend]:[w.tx,w.ty,w.brightness,w.blend],off);
      packed.set(w.edges,off+4);packed[off+8]=w.balance;
      packed[off+9]=isRGB(w)?1:w.kind===studioKind?2:0;
    }
    const lab=entries.filter(w=>!isRGB(w)),rgb=entries.filter(isRGB);
    const maxWeight=w=>(w.index===0?1+.5*Math.abs(w.balance):1)*w.blend;
    const rgbBound=[0,1,2].map(c=>rgb.reduce((sum,w)=>sum+maxWeight(w)*Math.abs(w.rgb[c]),0));
    if(rgbBound.some(v=>!Number.isFinite(v)||v>3.4028234663852886e38))throw Object.assign(Error(t('scene.wheels.rgbWheelSumExceedsF32.error', null, 'RGB wheel sum exceeds f32')),{code:'SCENE_RANGE'});
    let emax=0,vmax=0,studioVmax=0;
    for(const w of lab){
      const max=maxWeight(w),tint=max*Math.hypot(w.tx,w.ty);
      emax+=max*Math.max(0,w.brightness)*(w.kind===studioKind?4:1);
      if(w.kind===studioKind)studioVmax+=2*tint;else vmax+=tint;
    }
    const value=Object.freeze({model:activeModel,key,entries:Object.freeze(entries.map(Object.freeze)),packed,emax,vmax,studioVmax,
      ...(rgb.length?{hasRGB:true,hasLegacy:lab.length>0,rgbMaximum:Math.max(...rgbBound)}:{})});
    if(cache.size>=64)cache.delete(cache.keys().next().value);cache.set(key,value);return value;
  }
  function smooth(a,b,x){const t=f(Math.max(0,Math.min(1,f(f(x-a)/f(b-a)))));return f(f(t*t)*f(3-f(2*t)));}
  function weight(w,x){
    const [a,b,c,d]=w.edges;let value;
    if(w.index===0)value=f(1+f(f(.5*w.balance)*f(f(2*x)-1)));
    else if(w.index===1||w.index===4)value=f(1-smooth(a,b,x));
    else if(w.index===2)value=f(smooth(a,b,x)*f(1-smooth(c,d,x)));
    else value=smooth(a,b,x);
    return f(value*w.blend);
  }
  function weights(p,x){const out=Array(6).fill(0);if(p)for(const w of p.entries)out[w.index]=weight(w,x);return out;}
  // Preview reuses its Lab scratch. Both CPU paths evaluate tint at the
  // incoming lightness, before the combined wheel exposure is applied.
  function applyTo(p,x,L,a,b,out){
    let exposure=0,va=0,vb=0,sa=0,sb=0;
    for(const w of p.entries){
      if(w.kind===rgbKind)continue;
      const value=weight(w,x);
      if(w.kind===studioKind){
        const effective=f(value*2);
        exposure=f(exposure+f(2*effective*w.brightness));
        sa=f(sa+f(effective*w.tx));sb=f(sb+f(effective*w.ty));
      }else{
        exposure=f(exposure+f(value*w.brightness));
        va=f(va+f(value*w.tx));vb=f(vb+f(value*w.ty));
      }
    }
    const light=Math.abs(L),scale=f(f(.08)*light);
    let da=f(scale*va),db=f(scale*vb);
    if(sa!==0||sb!==0){
      const studio=f(f(.26)*f(light/f(light+f(.18))));
      da=f(da+f(studio*sa));db=f(db+f(studio*sb));
    }
    out[0]=f(L*f(2**f(exposure/3)));out[1]=f(a+da);out[2]=f(b+db);
    return out;
  }
  function apply(p,x,lab){return applyTo(p,x,lab[0],lab[1],lab[2],[]);}
  function addRGB(p,x,rgb,out=rgb,offset=0,inputOffset=0){let dr=0,dg=0,db=0;for(const w of p.entries){if(w.kind!==rgbKind)continue;const value=weight(w,x);dr=f(dr+f(value*w.rgb[0]));dg=f(dg+f(value*w.rgb[1]));db=f(db+f(value*w.rgb[2]));}const delta=[dr,dg,db];for(let c=0;c<3;c++){out[offset+c]=f(rgb[inputOffset+c]+delta[c]);if(!Number.isFinite(out[offset+c]))throw Object.assign(Error(t('scene.wheels.rgbWheelOutputExceedsF32.error', null, 'RGB wheel output exceeds f32')),{code:'SCENE_RANGE'});}return out;}
  function bound(p,L,C){
    const light=L*2**(p.emax/3),chroma=C+.08*L*p.vmax+.26*p.studioVmax;
    if(!Number.isFinite(light)||!Number.isFinite(chroma)||Math.max(light,chroma)>3.4028234663852886e38)throw Object.assign(Error(t('scene.wheels.wheelRangeExceedsF32.error', null, 'Wheel range exceeds f32')),{code:'SCENE_RANGE'});
    return {L:light,C:chroma,emax:p.emax,vmax:p.vmax+p.studioVmax};
  }
  // RGB views derive from a single linear DWG offset.
  function position(w){if(!isRGB(w))return {hue:w.hue%360,strength:w.strength};const d=w.rgbOffset,b=(d[0]+d[1]+d[2])/3,a=(2*d[0]-d[1]-d[2])/Math.sqrt(6),v=(d[1]-d[2])/Math.sqrt(2);return {hue:(Math.atan2(v,a)*180/Math.PI+360)%360,strength:100*Math.hypot(a,v),brightness:100*b};}
  function display(w,current){return isRGB(w)?{...w,...position(w)}:w.kind===undefined&&current===studioModel?{...w,kind:studioKind}:w;}
  function rgbValues(w,O,current){
    if(isRGB(w))return w.rgbOffset.map(d=>50*(d+1));
    if(w.strength===0&&(w.brightness??0)===0)return [50,50,50];
    // The 18% grey readout uses unit effective weight for each model.
    const studio=isStudio(w,current),lab=O.toLab([.18,.18,.18]),h=w.hue*Math.PI/180;
    const p={entries:[{index:0,kind:studio?studioKind:undefined,tx:f(w.strength/100*Math.cos(h)),ty:f(w.strength/100*Math.sin(h)),
      brightness:f((w.brightness??0)/100),blend:studio ? .5 : 1,balance:0,edges:[]}]};
    return O.fromLab(apply(p,.5,lab)).map(v=>50+50*(v-.18));
  }
  function fromRGB(w,values){if(!Array.isArray(values)||values.length!==3||!values.every(Number.isFinite))fail(t('scene.wheels.rgbControlsMustBeFinite.error', null, 'RGB controls must be finite'));const d=values.map(v=>(v-50)/50);if(!d.every(v=>Number.isFinite(f(v))))throw Object.assign(Error(t('scene.wheels.fromRGBRgbWheelOffsetExceedsF32.error', null, 'RGB wheel offset exceeds f32')),{code:'SCENE_RANGE'});return {id:w.id,kind:rgbKind,rgbOffset:d,blend:w.blend??50,balance:w.balance??0};}
  function fromOklabRGB(w,values,O,current){
    if(isRGB(w)||!Array.isArray(values)||values.length!==3||!values.every(Number.isFinite))fail(t('scene.wheels.invalidOklabRgbControls.error', null, 'Invalid Oklab RGB controls'));
    const studio=isStudio(w,current),[L0,a0,b0]=O.toLab([.18,.18,.18]);
    const [L,a,b]=O.toLab(values.map(v=>.18+(v-50)/50));
    if(!(L>0)||![L,a,b].every(Number.isFinite))fail(t('scene.wheels.lightness.error', null, 'Oklab 휠의 명도 범위를 벗어났습니다.'));
    // Invert applyTo at unit effective weight. Tint uses incoming L, and
    // studio exposure is twice the normalized brightness at this weight.
    const da=a-a0,db=b-b0,scale=studio ? .26*L0/(L0+.18) : .08*L0;
    const strength=100*Math.hypot(da,db)/scale,brightness=(studio?150:300)*Math.log2(L/L0);
    // Tolerate f32 round-off at the rim. Reject unrepresentable edits
    // instead of silently changing the other two channels.
    if(strength>100.001||Math.abs(brightness)>100.001)fail(t('scene.wheels.strength.error', null, 'Oklab 휠의 강도 또는 밝기 범위를 벗어났습니다.'));
    return {...w,kind:studio?studioKind:'oklab-v1',hue:strength?(Math.atan2(db,da)*180/Math.PI+360)%360:w.hue,
      strength:Math.min(100,strength),brightness:Math.max(-100,Math.min(100,brightness))};
  }
  function reset(w){const next=defaults(w.id);if(isRGB(w))next.kind=studioKind;for(const key of Object.keys(w))delete w[key];Object.assign(w,next);}
  function setBrightness(w,value){if(!isRGB(w)){w.brightness=value;return;}if(!Number.isFinite(value))fail(t('scene.wheels.invalidRgbWheelBrightness.error', null, 'Invalid RGB wheel brightness'));const b=w.rgbOffset.reduce((a,v)=>a+v,0)/3,next=value/100;w.rgbOffset=w.rgbOffset.map(v=>v-b+next);}
  function components(w){if(w.strength===0)return {a:0,b:0};const h=w.hue%360,cardinal={0:[1,0],90:[0,1],180:[-1,0],270:[0,-1]}[h];if(cardinal)return {a:w.strength*cardinal[0],b:w.strength*cardinal[1]};const angle=h*Math.PI/180;return {a:w.strength*Math.cos(angle),b:w.strength*Math.sin(angle)};}
  function setTint(w,hue,strength){if(isRGB(w)){if(!Number.isFinite(hue)||!Number.isFinite(strength)||strength<0)fail(t('scene.wheels.invalidRgbTint.error', null, 'Invalid RGB tint'));const mean=w.rgbOffset.reduce((a,v)=>a+v,0)/3,h=hue*Math.PI/180,a=strength/100*Math.cos(h),v=strength/100*Math.sin(h);w.rgbOffset=[mean+2*a/Math.sqrt(6),mean-a/Math.sqrt(6)+v/Math.sqrt(2),mean-a/Math.sqrt(6)-v/Math.sqrt(2)];if(!w.rgbOffset.every(x=>Number.isFinite(f(x))))throw Object.assign(Error(t('scene.wheels.rgbTintExceedsF32.error', null, 'RGB tint exceeds f32')),{code:'SCENE_RANGE'});return;}if(!Number.isFinite(hue)||!Number.isFinite(strength)||strength<0||strength>100)fail(t('scene.wheels.invalidWheelTint.error', null, 'Invalid wheel tint'));w.hue=((hue%360)+360)%360;w.strength=strength;}
  function componentLimit(w,key){if(!['a','b'].includes(key))fail(t('scene.wheels.invalidWheelComponent.error', null, 'Invalid wheel component'));const other=components(w)[key==='a'?'b':'a'];return Math.sqrt(Math.max(0,10000-other*other));}
  function setComponent(w,key,value){
    const maximum=componentLimit(w,key);if(!Number.isFinite(value)||Math.abs(value)>maximum)return false;
    const v=components(w);v[key]=value;const strength=Math.hypot(v.a,v.b);if(strength>100+1e-12)return false;
    if(strength>0)w.hue=((Math.atan2(v.b,v.a)*180/Math.PI)%360+360)%360;w.strength=Math.min(100,strength);return true;
  }
  return {normalizeWheelRange:value=>E.editState.normalizeWheelRange(value),model,studioModel,studioKind,rgbModel,rgbKind,isRGB,hasLabEdit,requiredModel,ids,defaults,neutral,validate,prepare,threshold,weight,weights,apply,applyTo,addRGB,bound,position,display,rgbValues,fromRGB,fromOklabRGB,reset,setBrightness,components,setTint,componentLimit,setComponent};
});
