(function(root,factory){const api=factory();root.SceneCurves=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const model='scene-di-rgb-luma-curves-v1',keys=Object.freeze(['master','r','g','b','luma']),f=Math.fround;
  const A=.0075,B=7,C=.07329248,M=10.44426855,Lc=.00262409,Uc=M*Lc,delta=Uc-C*(Math.log2(Lc+A)+B);
  const constants=Object.freeze({A,B,C,M,Lc,Uc,delta}),cache=new Map(),curveCache=new Map(),rangeCache=new WeakMap();
  const fail=message=>{throw Object.assign(Error(message),{code:'SCENE_CURVE_INVALID'});};
  const identity=()=>[{x:0,y:0},{x:1,y:1}],isIdentity=points=>points.every(p=>p.x===p.y);
  function validatePoints(points,key,extent=1){
    if(!Array.isArray(points)||points.length<2||points.length>32)fail(t('scene.curves.points.error', null, '커브 점은 2~32개입니다.'));
    for(let i=0;i<points.length;i++){const p=points[i];if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x<0||p.x>1||p.y<1-extent||p.y>extent)fail(t('scene.curves.coordinates.error', null, '커브 좌표는 유한한 0~1 값이어야 합니다.'));
      if(i&&(p.x-points[i-1].x<.002-Number.EPSILON||key==='luma'&&p.y<points[i-1].y))fail(t('scene.curves.spacing.error', null, '점 간격은 0.002 이상이며 밝기 커브는 감소할 수 없습니다.'));}
    if(points[0].x!==0||points.at(-1).x!==1)fail(t('scene.curves.endpoints.error', null, '커브 양끝 x는 0과 1입니다.'));
    return !isIdentity(points);
  }
  function validate(s){
    if(s.curveModel!==undefined&&s.curveModel!==model)fail(t('scene.curves.unknownSceneCurveModel.error', null, 'Unknown scene curve model'));
    if(s.curves!==undefined&&(!s.curves||typeof s.curves!=='object'||Array.isArray(s.curves)))fail(t('scene.curves.invalidCurves.error', null, 'Invalid curves'));
    let active=false;for(const key of keys)active=validatePoints(s.curves?.[key]===undefined?identity():s.curves[key],key,s[Symbol.for('jspe.scene.effectScale')]||1)||active;
    return active;
  }
  function remember(map,key,value){if(map.size>=64)map.delete(map.keys().next().value);map.set(key,value);return value;}
  function cached(map,key){if(!map.has(key))return;const value=map.get(key);map.delete(key);map.set(key,value);return value;}
  function prepareCurve(points=identity(),key='master',{periodic=false,extent=1}={}){
    validatePoints(points,key,extent);if(periodic&&points[0].y!==points.at(-1).y)fail(t('scene.curves.hueCurveEndpointsMustMatch.error', null, 'Hue curve endpoints must match'));const id=JSON.stringify([periodic,points]),hit=cached(curveCache,id);if(hit)return hit;
    const h=points.slice(1).map((p,i)=>p.x-points[i].x),d=h.map((v,i)=>(points[i+1].y-points[i].y)/v),m=[d[0]];
    for(let i=1;i<d.length;i++){const a=d[i-1],b=d[i],w1=2*h[i]+h[i-1],w2=h[i]+2*h[i-1];m.push(!a||!b||a*b<=0?0:(w1+w2)/(w1/a+w2/b));}m.push(d.at(-1));
    if(periodic){const a=d.at(-1),b=d[0],w1=2*h[0]+h.at(-1),w2=h[0]+2*h.at(-1),t=!a||!b||a*b<=0?0:(w1+w2)/(w1/a+w2/b);m[0]=t;m[m.length-1]=t;}
    const segments=h.map((width,i)=>Object.freeze({x:f(points[i].x),h:f(width),c:Object.freeze([2*points[i].y-2*points[i+1].y+width*(m[i]+m[i+1]),-3*points[i].y+3*points[i+1].y-width*(2*m[i]+m[i+1]),width*m[i],points[i].y].map(f))}));
    return remember(curveCache,id,Object.freeze({identity:isIdentity(points),segments:Object.freeze(segments),first:f(points[0].y),last:f(points.at(-1).y),left:f(m[0]),right:f(m.at(-1))}));
  }
  function prepare(s){
    if(!validate(s))return null;
    const id=JSON.stringify(keys.map(k=>s.curves?.[k]??identity())),hit=cached(cache,id);if(hit)return hit;
    const curves=keys.map(k=>prepareCurve(s.curves?.[k],k,{extent:s[Symbol.for('jspe.scene.effectScale')]||1})),packed=new Float32Array(5*64*4);
    curves.forEach((q,k)=>{const off=k*256;packed.set([q.segments.length,q.first,q.last,q.identity?0:1],off);packed.set([q.left,q.right,0,0],off+4);
      q.segments.forEach((s,i)=>{packed.set([s.x,s.h,s.c[0],s.c[1]],off+8+i*8);packed.set([s.c[2],s.c[3],0,0],off+12+i*8);});});
    return remember(cache,id,Object.freeze({model,curves:Object.freeze(curves),packed}));
  }
  const encodeDouble=x=>x<=Lc?M*x:C*(Math.log2(x+A)+B)+delta;
  const decodeDouble=u=>u<=Uc?u/M:2**((u-delta)/C-B)-A;
  // Stable expm1(x)/x, including the analytic limit at zero.
  function expRatio(x){if(Math.abs(x)<.01)return f(1+f(x*f(.5+f(x*f(1/6+f(x*f(1/24+f(x/120))))))));return f(f(Math.exp(x)-1)/x);}
  function encode(x){return x<=f(Lc)?f(f(M)*x):f(f(f(C)*f(f(Math.log2(f(x+f(A))))+B))+f(delta));}
  function decode(u){if(u<=f(Uc))return f(u/f(M));const x=f(f(u-f(Uc))*f(Math.LN2/C));return Math.abs(x)<.01?f(f(Lc)+f(f(Lc+A)*f(x*expRatio(x)))):f(2**f(f(f(u-f(delta))/f(C))-B)-f(A));}
  function sample(q,u){
    if(q.identity)return u;if(u<=0)return f(q.first+f(q.left*u));if(u>=1)return f(q.last+f(q.right*f(u-1)));
    let i=0;while(i<q.segments.length-1&&u>q.segments[i+1].x)i++;
    const s=q.segments[i],v=f(f(u-s.x)/s.h),c=s.c;return f(f(f(f(f(c[0]*v)+c[1])*v)+c[2])*v+c[3]);
  }
  // (Q(u)-Q(0))/u without cancellation in the first segment.
  function qRatio(q,u){
    if(u<=0)return q.left;const s=q.segments[0];if(u<=s.h){const v=f(u/s.h),c=s.c;return f(f(c[2]+f(v*f(c[1]+f(v*c[0]))))/s.h);}
    return f(f(sample(q,u)-q.first)/u);
  }
  function decodeRatio(a,du){
    const cut=f(Uc),m=f(M),k=f(Math.LN2/C);
    if(du===0)return a<=cut?f(1/m):f(f(decode(a)+f(A))*k);
    const end=f(a+du);
    if(a<=cut&&end<=cut)return f(1/m);
    if(a>=cut&&end>=cut){const x=f(du*k);return f(f(f(decode(a)+f(A))*k)*expRatio(x));}
    // Split at the continuous toe/log join. No epsilon denominator.
    const first=f(cut-a),second=f(du-first);
    if(a<cut){const x=f(second*k),difference=f(f(first/m)+f(f(Lc+A)*f(x*expRatio(x))));return f(difference/du);}
    const x=f(first*k),difference=f(f(f(decode(a)+f(A))*f(x*expRatio(x)))+f(second/m));return f(difference/du);
  }
  function lumaGain(q,y){const u=encode(y),qr=qRatio(q,u),er=y<=f(Lc)?f(M):f(u/y),du=f(u*qr);return f(f(decodeRatio(q.first,du)*qr)*er);}
  function apply(prepared,r,g,b){
    const [master,red,green,blue,luma]=prepared.curves;
    let rgb=[r,g,b].map((v,i)=>master.identity&&prepared.curves[i+1].identity?v:decode(sample(prepared.curves[i+1],sample(master,encode(v)))));
    if(!luma.identity){const y=f(f(f(f(.27411851)*rgb[0])+f(f(.87363190)*rgb[1]))+f(f(-.14775041)*rgb[2])),gain=lumaGain(luma,y),black=decode(luma.first);rgb=rgb.map(v=>f(f(v*gain)+black));}
    if(!rgb.every(Number.isFinite))throw Object.assign(Error(t('scene.curves.sceneCurvesExceedF32.error', null, 'Scene curves exceed f32')),{code:'SCENE_RANGE'});return rgb;
  }
  function roots(a,b,c){if(a===0)return b===0?[]:[-c/b];const disc=b*b-4*a*c;if(disc<0)return [];const q=-.5*(b+Math.sign(b||1)*Math.sqrt(disc));return q===0?[-b/(2*a)]:[q/a,c/q];}
  const poly=(c,v)=>((c[0]*v+c[1])*v+c[2])*v+c[3],derivative=(c,v)=>(3*c[0]*v+2*c[1])*v+c[2];
  function interval(q,low,high){
    if(q.identity)return {low,high,slope:1};
    const values=[],slopes=[];
    if(low<=0){values.push(q.first+q.left*low,q.first+q.left*Math.min(0,high));slopes.push(Math.abs(q.left));}
    if(high>=1){values.push(q.last+q.right*(Math.max(1,low)-1),q.last+q.right*(high-1));slopes.push(Math.abs(q.right));}
    for(const s of q.segments){const l=Math.max(0,(low-s.x)/s.h),h=Math.min(1,(high-s.x)/s.h);if(h<l)continue;
      for(const v of [l,h,...roots(3*s.c[0],2*s.c[1],s.c[2]).filter(v=>v>=l&&v<=h)])values.push(poly(s.c,v));
      const extremum=s.c[0]===0?[]:[-s.c[1]/(3*s.c[0])];for(const v of [l,h,...extremum.filter(v=>v>=l&&v<=h)])slopes.push(Math.abs(derivative(s.c,v)/s.h));}
    return {low:Math.min(...values),high:Math.max(...values),slope:Math.max(...slopes)};
  }
  function finiteInterval(range){if(!Number.isFinite(range.low)||!Number.isFinite(range.high)||Math.max(Math.abs(range.low),Math.abs(range.high))>3.4028234663852886e38)throw Object.assign(Error(t('scene.curves.curveIntermediateExceedsF32.error', null, 'Curve intermediate exceeds f32')),{code:'SCENE_RANGE'});return range;}
  function bound(p,maximum){
    const old=rangeCache.get(p);if(old?.has(maximum))return old.get(maximum);
    let max=maximum;const input=finiteInterval({low:encodeDouble(-max),high:encodeDouble(max)}),master=finiteInterval(interval(p.curves[0],input.low,input.high));
    if(p.curves.slice(0,4).some(q=>!q.identity))max=Math.max(...p.curves.slice(1,4).map(q=>{const range=finiteInterval(interval(q,master.low,master.high));return Math.max(Math.abs(decodeDouble(range.low)),Math.abs(decodeDouble(range.high)));}));
    const luma=p.curves[4];let gain=1;
    if(!luma.identity){const ymax=max*1.29550082*(1+2**-20),domain=finiteInterval({low:encodeDouble(-ymax),high:encodeDouble(ymax)}),range=finiteInterval(interval(luma,domain.low,domain.high));
      const inverseSlope=range.high<=Uc?1/M:Math.max(1/M,(decodeDouble(range.high)+A)*Math.LN2/C);
      gain=M*range.slope*inverseSlope;max=max*gain+Math.abs(decodeDouble(luma.first));}
    max=max*1.001+2e-6;
    if(!Number.isFinite(max)||max>3.4028234663852886e38)throw Object.assign(Error(t('scene.curves.curveIntervalBoundExceedsF32.error', null, 'Curve interval bound exceeds f32')),{code:'SCENE_RANGE'});
    const result=Object.freeze({maximum:max,gain,method:'hermite-interval-derivative-v1'}),map=old||new Map();if(map.size>=8)map.delete(map.keys().next().value);map.set(maximum,result);rangeCache.set(p,map);return result;
  }
  function inputValues(key,r,g,b){
    if(key==='master')return [r,g,b].map(encode);
    if(['r','g','b'].includes(key))return [encode([r,g,b][['r','g','b'].indexOf(key)])];
    if(key==='luma')return [encode(f(f(f(f(.27411851)*r)+f(f(.87363190)*g))+f(f(-.14775041)*b)))];
    fail(t('scene.curves.unknownCurveInputAxis.error', null, 'Unknown curve input axis'));
  }
  return {model,keys,constants,identity,isIdentity,validate,validatePoints,prepareCurve,prepare,encode,decode,encodeDouble,decodeDouble,sample,qRatio,decodeRatio,lumaGain,apply,interval,bound,inputValues};
});
