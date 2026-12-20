(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;root.DisplayMapping=api;})(globalThis,function(){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const defaults=Object.freeze({version:1,method:'system',uiWhiteNits:203,imageWhiteNits:203,peakNits:1000,blackNits:0,referenceSource:'manual',monitorKey:null,nativeWhiteRaw:null});
  const fail=message=>Object.assign(Error(message),{code:'DISPLAY_MAPPING_INVALID'});
  function normalize(value){
    if(value===undefined)return {...defaults};
    if(!value||value.version!==1||!['system','manual','windows'].includes(value.method))throw fail(t('display.mapping.settingsError', null, '표시 매핑 설정을 읽을 수 없습니다.'));
    const p={...defaults,...value};
    for(const key of ['uiWhiteNits','imageWhiteNits','peakNits'])if(!Number.isFinite(p[key])||p[key]<1||p[key]>10000)throw fail(t('display.mapping.whiteError', null, '백색과 피크는 1~10000 nit로 입력하세요.'));
    if(!Number.isFinite(p.blackNits)||p.blackNits<0||p.blackNits>=p.imageWhiteNits||p.imageWhiteNits>p.peakNits)throw fail(t('display.mapping.orderError', null, '검은 수준 < 이미지 백색 ≤ 피크 순서로 입력하세요.'));
    if(!['manual','visual'].includes(p.referenceSource)||p.monitorKey!==null&&typeof p.monitorKey!=='string')throw fail(t('display.mapping.referenceError', null, '보정 기준을 읽을 수 없습니다.'));
    if(p.nativeWhiteRaw!==null&&(!Number.isInteger(p.nativeWhiteRaw)||p.nativeWhiteRaw<=0||p.nativeWhiteRaw>4294967295))throw fail(t('display.mapping.recordError', null, '보정 기준 백색 기록을 읽을 수 없습니다.'));
    return p;
  }
  function nativeReference(record){
    // DXGI identifies the current output even if DisplayConfig cannot
    // supply a unique SDR white level. Never trust a stale query.
    const hdrSignal=['queried','partial'].includes(record?.state)?record.dxgi?.hdrSignal??null:null;
    const unavailable=reason=>({available:false,reason,monitorKey:null,source:'unavailable',hdrSignal});
    if(!record||!['queried','partial'].includes(record.state)||!record.monitor?.deviceName)return unavailable(t('display.mapping.monitorMissing', null, '현재 모니터 조회값 없음'));
    if(record.targets?.length!==1)return unavailable(record.targets?.length>1?t('display.mapping.duplicateOutput', null, '복제 출력: 단일 기준 미확정'):t('display.mapping.outputMissing', null, '현재 출력 대상 없음'));
    const target=record.targets[0],white=target.sdrWhiteLevel;
    if(target.adapterLuid==null||!Number.isInteger(target.targetId))return unavailable(t('display.mapping.identityMissing', null, '출력 대상 식별 정보 없음'));
    const monitorKey=JSON.stringify([record.monitor.deviceName,target.adapterLuid,target.targetId]);
    if(white?.state!=='queried'||!Number.isInteger(white.raw)||white.raw<=0||white.raw>4294967295)return {...unavailable(t('display.mapping.windowsMissing', null, 'Windows SDR 백색 조회 불가')),monitorKey};
    const nits=white.raw/1000*80;
    if(!Number.isFinite(nits)||nits>10000)return {...unavailable(t('display.mapping.windowsRange', null, 'Windows SDR 백색이 앱 입력 범위를 벗어남')),monitorKey};
    return {available:true,source:'os-reported',monitorKey,nits,raw:white.raw,queriedAtUnixMs:record.queriedAtUnixMs,hdrSignal,peakNits:record.dxgi?.maxLuminanceNits??null,blackNits:record.dxgi?.minLuminanceNits??null};
  }
  function parameters(value={},environment={}){
    const p=normalize(value.mapping),native=nativeReference(environment.native),range=value.previewRange==='sdr'?'sdr':'extended';
    const gain=Number(value.brightness??100)/100;if(!Number.isFinite(gain)||gain<.5||gain>2)throw fail(t('display.mapping.brightnessError', null, '표시 밝기 배율은 50~200%입니다.'));
    let method=p.method,reason='',ui=p.uiWhiteNits;
    if(method==='windows'){
      if(!native.available||native.hdrSignal!==true){method='system';reason=native.reason||t('display.mapping.signalUnknown', null, '현재 HDR 출력 신호 미확인');}
      else ui=native.nits;
    }
    if(method!=='system'&&p.referenceSource==='visual'&&p.monitorKey&&p.monitorKey!==native.monitorKey){method='system';reason=t('display.mapping.monitorChanged', null, '보정한 모니터와 현재 출력이 다름');}
    if(method!=='system'&&p.referenceSource==='visual'&&p.nativeWhiteRaw!==null&&p.nativeWhiteRaw!==native.raw){method='system';reason=t('display.mapping.whiteChanged', null, '시각 보정 이후 Windows SDR 백색이 바뀜');}
    const usePeak=method==='windows'&&p.referenceSource!=='visual'&&Number.isFinite(native.peakNits)&&native.peakNits>ui&&native.peakNits<=10000;
    const peakNits=usePeak?native.peakNits:p.peakNits;
    const renderTransform=value.renderTransform??'filmic';
    if(!['clip','filmic'].includes(renderTransform))throw fail(t('display.mapping.transformError', null, 'Unknown render transform'));
    return {version:1,renderTransform,colorSpace:value.colorSpace??value.displaySpace,requestedMethod:p.method,method,reason,range,gain,uiWhiteNits:ui,white:Math.min(peakNits,p.imageWhiteNits)/ui,peak:peakNits/ui,black:Math.min(p.blackNits,peakNits)/ui,referenceSource:method==='windows'&&p.referenceSource!=='visual'?'os-reported':p.referenceSource,native};
  }
  // Work in the actual linear sink primaries. Intersect the constant-Y
  // ray with the RGB cube and move slightly inside as the excursion grows.
  // With mixed signs near black, ease into a small positive toe instead
  // of discarding the last positive sample. Y is exact above .0015.
  const f=Math.fround;
  const product=(a,b)=>f(f(a)*f(b)),inverse=x=>f(1/x);
  const sRGB=[.212639006,.715168679,.072192315],p3=[.228974564,.691738522,.079286914];
  // Below half the smallest binary16 subnormal there is room to ease
  // into the face without changing representable positive shadow detail.
  const face=2**-25,maxFloat=3.4028234663852886e38;
  function inGamut(rgb,space){
    const min=Math.min(...rgb),max=Math.max(...rgb);
    if(max<=0)return [0,0,0];
    if(min>=face||min===0)return rgb;
    if(max<1e-30)return rgb.map(x=>Math.max(0,x));
    // Scale extreme signed inputs before adding the neutral offset.
    const magnitude=Math.max(max,-min),scale=magnitude>1e30?Math.max(2**32,magnitude/maxFloat*2**32):1;
    const low=f(min/scale),high=f(max/scale);
    const l=space==='display-p3'?p3:sRGB;
    const v=rgb.map(x=>f(x/scale));
    const rg=f(product(v[0],l[0])+product(v[1],l[1]));
    let y=Math.max(0,f(rg+product(v[2],l[2])));
    // Ease the minimum onto the face with zero slope from both sides.
    // Keep neutral shadows and the rest of the positive cube exact.
    let offset;
    if(low>0){
      const width=Math.min(face,f(.125*y));
      if(low>=width)return rgb;
      const t=f(1-f(low*inverse(width)));
      offset=f(f(-low*t)*t);
    }else{
      const toe=Math.min(f(.00075/scale),high,-low);
      if(y<2*toe)y=toe<1e-30?toe:f(toe+f(f(y*y)*inverse(4*toe)));
      const t=f(-low*inverse(f(y-low)));
      offset=f(-low+f(f(-.25*low)*t));
    }
    const k=f(y*inverse(f(y+offset)));
    return v.map(x=>Math.max(0,f(f(x+offset)*k))*scale);
  }
  // Only the peak drives the C1 shoulder and chroma decay. The other
  // channels stay on one straight line as they pass through the knee.
  function peakShoulder(rgb,knee,headroom,hdr){
    const peak=Math.min(maxFloat,f(Math.max(0,...rgb)));
    if(peak<=knee)return rgb;
    // Keep the reciprocal in the normal f32 range for extreme inputs.
    const unit=peak>1e30?2**-32:1,scale=inverse(f(peak*unit));
    if(headroom<=0){
      const gain=f(knee*scale);
      return rgb.map(v=>f(v)>=peak?knee:f(f(v)*unit*gain));
    }
    const over=f(peak-knee),u=Math.min(65536,f(over*inverse(headroom)));
    const denominator=f(f(1+u)+product(product(.14,u),u));
    const out=f(f(knee+headroom)-f(headroom*inverse(denominator)));
    // SDR excess is in display units, HDR excess in units of headroom.
    const t=hdr?u:Math.min(65536,over);
    const keep=inverse(f(1+product(product(hdr?.08:.18,t),t)));
    return rgb.map(v=>{
      if(f(v)>=peak)return out;
      const distance=f(1-f(f(v)*unit*scale));
      return f(out*f(1-f(distance*keep)));
    });
  }
  function map(rgb,p,space=p.colorSpace){
    let linear=rgb;
    if(p.renderTransform==='clip'){
      if(p.range==='sdr')linear=rgb.map(v=>Math.max(0,Math.min(1,v)));
    }else{
      linear=inGamut(rgb,space);
      if(p.range==='sdr')linear=peakShoulder(linear,f(.6),f(.4),false);
    }
    if(p.method==='system'&&p.gain===1)return linear;
    const c=linear.map(v=>product(v,p.gain));
    if(p.method==='system')return c;
    const black=f(p.black),white=f(f(p.white)-black),headroom=f(f(p.peak)-f(p.white));
    if(p.method==='windows'&&p.renderTransform!=='clip'){
      const scaled=c.map(v=>f(v*white));
      return peakShoulder(scaled,white,headroom,true).map(v=>f(v+black));
    }
    const maximum=Math.max(0,...c);
    let scale=white;
    if(maximum>1){
      const x=headroom>0?f(f(f(maximum-1)*white)*f(1/headroom)):0;
      const mapped=headroom>0?f(white+f(headroom*roll(x))):white;
      scale=f(mapped*f(1/maximum));
    }
    return c.map(v=>f(f(v*scale)+black));
  }
  // Evaluate 1-exp(-x) without cancellation near diffuse white. Scale
  // the argument down, then use R(2x)=R(x)*(2-R(x)) six times.
  function roll(x){
    const t=f(Math.min(x,18)/64);
    let r=f(-1/720);
    for(const a of [1/120,-1/24,1/6,-.5,1])r=f(f(a)+f(r*t));
    r=f(t*r);
    for(let i=0;i<6;i++)r=f(r*f(2-r));
    return r;
  }
  // Match the transfer at binary16 rounding boundaries. Factor x=2^e*m
  // and approximate m^(5/12) on [1,2] with a degree-nine polynomial.
  // The small exponent table repeats every 12 stops (gain 32).
  const exponents=Array.from({length:12},(_,i)=>f(2**(5*i/12)));
  const power=[1.184053587,.328903776,-.063953431,.022502052,-.009691204,
    .004631504,-.002324804,.001228995,-.000838505,.000484626].map(f);
  function encode(v){
    const x=Math.abs(f(v));
    if(x<=.0031308)return f(f(12.92)*v);
    const e=Math.floor(Math.log2(x)),n=Math.floor(e/12),t=f(x*2**-e-1.5);
    let y=power[9];
    for(let i=8;i>=0;i--)y=f(power[i]+f(y*t));
    const a=f(y*exponents[e-n*12])*2**(5*n);
    return Math.sign(v)*f(f(f(1.055)*a)-f(.055));
  }
  const transfer=`fn encode(x:f32)->f32{
    let a=abs(x);if(a<=.0031308){return 12.92*x;}
    let e=i32(bitcast<u32>(a)>>23u)-127;
    let n=(e+12)/12-1;
    let t=bitcast<f32>((bitcast<u32>(a)&8388607u)|1065353216u)-1.5;
    let scales=array<f32,12>(${exponents});
    var y=${power[9]}f;
    ${power.slice(0,-1).reverse().map(c=>'y=fma(1.0,y*t,'+c+');').join('\n')}
    let value=ldexp(y*scales[e-n*12],5*n);
    return sign(x)*fma(1.0,1.055*value,-.055);
  }`;
  // pack2x16float permits implementation-dependent rounding. Keep storage
  // checkpoints identical to SceneColor's binary16 round-to-nearest-even.
  const halfStore=`fn halfBits(x:f32)->u32{
    let b=bitcast<u32>(x);let sign=(b>>16u)&32768u;let e=i32((b>>23u)&255u)-127;let m=b&8388607u;
    if(e < -25){return sign;}let shift=u32(select(13,-e-1,e < -14));
    let mantissa=select(m,m|8388608u,e < -14);let q=mantissa>>shift;
    let remainder=mantissa&((1u<<shift)-1u);let halfway=1u<<(shift-1u);
    let rounded=q+select(0u,1u,remainder>halfway||(remainder==halfway&&(q&1u)==1u));
    return sign+select(u32(e+15)<<10u,0u,e < -14)+rounded;
  }fn halfPack(v:vec2f)->u32{return halfBits(v.x)|(halfBits(v.y)<<16u);}`;
  // Some rgba16float targets truncate. Submit exactly representable values
  // after transfer encoding and alpha association, never to unorm surfaces.
  const displayStore=halfStore+`
  fn display_half(v:vec4f)->vec4f{
    let c=clamp(v,vec4f(-65504),vec4f(65504));
    return vec4f(unpack2x16float(halfPack(c.rg)),unpack2x16float(halfPack(c.ba)));
  }`;
  const wgsl=`fn display_roll(x:f32)->f32{
    let t=min(x,18.0)/64.0;
    var r=-1.0f/720.0;
    ${[1/120,-1/24,1/6,-.5,1].map(a=>'r=fma(1.0,r*t,'+a+');').join('\n')}
    r*=t;
    for(var i=0;i<6;i++){r*=2.0-r;}
    return r;
  }
  // Correct the hardware reciprocal estimate with its fused residual.
  // A one-ulp error can otherwise cross a binary16 rounding boundary.
  fn display_inverse(x:f32)->f32{
    let r=1.0/x;
    return fma(r,fma(-x,r,1.0),r);
  }
  fn display_peak_shoulder(c:vec3f,knee:f32,headroom:f32,hdr:bool)->vec3f{
    let peak=min(${maxFloat},max(0.0,max(c.r,max(c.g,c.b))));
    if(peak<=knee){return c;}
    let unit=select(1.0,${2**-32},peak>1e30);
    let scale=display_inverse(peak*unit);
    if(headroom<=0.0){
      return select(c*unit*(knee*scale),vec3f(knee),c>=vec3f(peak));
    }
    let over=peak-knee;
    let u=min(65536.0,over*display_inverse(headroom));
    let denominator=fma(1.0,.14*u*u,1.0+u);
    let outPeak=fma(-1.0,headroom*display_inverse(denominator),knee+headroom);
    let t=select(min(65536.0,over),u,hdr);
    let keep=display_inverse(fma(1.0,select(.18,.08,hdr)*t*t,1.0));
    let distance=fma(vec3f(-1),c*unit*scale,vec3f(1));
    let mapped=outPeak*fma(vec3f(-1),distance*keep,vec3f(1));
    return select(mapped,vec3f(outPeak),c>=vec3f(peak));
  }
  fn display_gamut(rgb:vec3f,p3:bool)->vec3f{
    let bottom=min(rgb.r,min(rgb.g,rgb.b));let top=max(rgb.r,max(rgb.g,rgb.b));
    if(top<=0.0){return vec3f(0);}
    if(bottom>=${face}||bottom==0.0){return rgb;}
    if(top<1e-30){return max(vec3f(0),rgb);}
    let magnitude=max(top,-bottom);
    let scale=select(1.0,4294967296.0,magnitude>1e30);
    let c=rgb/scale;
    let low=min(c.r,min(c.g,c.b));let high=max(c.r,max(c.g,c.b));
    let l=select(vec3f(${sRGB}),vec3f(${p3}),p3);
    let weighted=c*l;
    var y=max(0.0,fma(1.0,fma(1.0,weighted.r,weighted.g),weighted.b));
    var offset:f32;
    if(low>0.0){
      let width=min(${face},.125*y);
      if(low>=width){return rgb;}
      let t=fma(-1.0,low*display_inverse(width),1.0);
      offset=-low*t*t;
    }else{
      let toe=min(.00075/scale,min(high,-low));
      if(y<2.0*toe){
        if(toe<1e-30){y=toe;}else{y=fma(1.0,y*y*display_inverse(4.0*toe),toe);}
      }
      let t=-low*display_inverse(y-low);
      offset=fma(1.0,-.25*low*t,-low);
    }
    return max(vec3f(0),(c+vec3f(offset))*(y*display_inverse(y+offset)))*scale;
  }
  fn map_display(rgb:vec3f, a:vec4f, b:vec4f)->vec3f {
    var c=rgb;
    if(b.z>0.5){
      if(a.y>0.5){c=clamp(c,vec3f(0),vec3f(1));}
    }else{
      c=display_gamut(c,b.w>0.5);
      if(a.y>0.5){c=display_peak_shoulder(c,.6,.4,false);}
    }
    c*=a.x;
    if(a.z<0.5){return c;}
    let w=a.w-b.y;
    if(a.z>1.5&&b.z<0.5){
      let mapped=display_peak_shoulder(c*w,w,b.x-a.w,true);
      return fma(vec3f(1),mapped,vec3f(b.y));
    }
    let m=max(0.0,max(c.r,max(c.g,c.b)));let h=b.x-a.w;var s=w;
    if(m>1.0){var mapped=w;if(h>0.0){mapped=fma(1.0,h*display_roll((m-1.0)*w*(1.0/h)),w);}s=mapped*(1.0/m);}
    return c*s+vec3f(b.y);
  }`;
  function uniform(p,space=p.colorSpace){return [p.gain,p.range==='sdr'?1:0,p.method==='system'?0:p.method==='windows'?2:1,p.white,p.peak,p.black,p.renderTransform==='clip'?1:0,space==='display-p3'?1:0];}
  return {defaults,normalize,nativeReference,parameters,map,encode,transfer,wgsl,uniform,halfStore,displayStore};
});
