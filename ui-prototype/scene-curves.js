(function(root,factory){const api=factory();root.SceneCurves=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const model='scene-di-rgb-luma-curves-v1',keys=Object.freeze(['master','r','g','b','luma']),f=Math.fround;
  const maxWarps=128,rollupBatchSize=32,warpTargets=Object.freeze(['shared','r','g','b']),warpKinds=Object.freeze(['contrast','lift']),prefixChannels=Object.freeze(['r','g','b']);
  const warpMinP=1/256,warpMaxP=255/256;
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
  function validateWarps(warps,extent=1){
    if(warps===undefined)return false;
    if(!Array.isArray(warps)||warps.length>maxWarps)fail(t('scene.curves.invalidWarps.error', null, 'Invalid curve warps'));
    const scale=Number.isFinite(extent)&&extent>=1?extent:1;
    const maxAbsA=Math.min(.5,.25*scale)+1e-12,maxBudget=Math.min(2,scale)+1e-9;
    const budget=[0,0,0];let active=false;
    for(let i=0;i<warps.length;i++){
      const op=warps[i];
      if(!op||typeof op!=='object'||Array.isArray(op))fail(t('scene.curves.invalidWarps.error', null, 'Invalid curve warps'));
      const targetCode=warpTargets.indexOf(op.target),kindCode=warpKinds.indexOf(op.kind);
      if(targetCode<0||kindCode<0)fail(t('scene.curves.invalidWarps.error', null, 'Invalid curve warps'));
      if(!Number.isFinite(op.p)||op.p<warpMinP-1e-12||op.p>warpMaxP+1e-12)fail(t('scene.curves.invalidWarps.error', null, 'Invalid curve warps'));
      if(!Number.isFinite(op.a)||Math.abs(op.a)>maxAbsA)fail(t('scene.curves.invalidWarps.error', null, 'Invalid curve warps'));
      if(op.enabled!==undefined&&typeof op.enabled!=='boolean')fail(t('scene.curves.invalidWarps.error', null, 'Invalid curve warps'));
      if(op.enabled===false)continue;
      const absA=Math.abs(op.a);
      if(targetCode===0){budget[0]+=absA;budget[1]+=absA;budget[2]+=absA;}
      else budget[targetCode-1]+=absA;
      if(op.a!==0)active=true;
    }
    if(budget[0]>maxBudget||budget[1]>maxBudget||budget[2]>maxBudget)fail(t('scene.curves.warpBudget.error', null, 'Curve warp strength budget exceeded'));
    return active;
  }
  function normalizeWarps(warps){
    if(warps===undefined||warps===null)return [];
    if(!Array.isArray(warps)||warps.length>maxWarps)fail(t('scene.curves.invalidWarps.error', null, 'Invalid curve warps'));
    validateWarps(warps,1);
    const rawA=[];
    const normalized=warps.map(op=>{
      const p=Math.min(warpMaxP,Math.max(warpMinP,Math.round(op.p*65536)/65536));
      let a=Math.min(.25,Math.max(-.25,Math.round(op.a*1024)/1024));
      if(a===0)a=0;
      rawA.push(op.a);
      return op.enabled!==undefined?{target:op.target,kind:op.kind,p,a,enabled:Boolean(op.enabled)}:{target:op.target,kind:op.kind,p,a};
    });
    // Budget-aware quantization: if 1/1024 rounding nudges any channel slightly over 1024/1024,
    // nudge the op(s) rounded furthest away from zero back by 1/1024 toward zero.
    const budgetTicks=()=>{
      const b=[0,0,0];
      for(let i=0;i<normalized.length;i++){
        const op=normalized[i];
        if(op.enabled===false)continue;
        const ticks=Math.round(Math.abs(op.a)*1024);
        if(op.target==='shared'){b[0]+=ticks;b[1]+=ticks;b[2]+=ticks;}
        else if(op.target==='r')b[0]+=ticks;
        else if(op.target==='g')b[1]+=ticks;
        else if(op.target==='b')b[2]+=ticks;
      }
      return b;
    };
    const chNames=['r','g','b'];
    for(let guard=0;guard<normalized.length*2+8;guard++){
      const b=budgetTicks();
      const overIdx=b.findIndex(v=>v>1024);
      if(overIdx<0)break;
      const ch=chNames[overIdx];
      let bestIdx=-1,bestExcess=-Infinity;
      for(let i=0;i<normalized.length;i++){
        const op=normalized[i];
        if(op.enabled===false||op.a===0)continue;
        if(op.target!=='shared'&&op.target!==ch)continue;
        const excess=Math.abs(op.a)-Math.abs(rawA[i]);
        if(excess>bestExcess){bestExcess=excess;bestIdx=i;}
      }
      if(bestIdx<0)break;
      const op=normalized[bestIdx];
      const nextTicks=Math.max(0,Math.round(Math.abs(op.a)*1024)-1);
      op.a=nextTicks===0?0:(op.a<0?-nextTicks/1024:nextTicks/1024);
    }
    validateWarps(normalized,1);
    return normalized;
  }
  function validateWarpPrefix(prefix){
    if(prefix===undefined)return false;
    if(!prefix||typeof prefix!=='object'||Array.isArray(prefix))fail(t('scene.curves.invalidWarpPrefix.error', null, 'Invalid curve warp prefix'));
    for(const key of Object.keys(prefix))if(!prefixChannels.includes(key))fail(t('scene.curves.invalidWarpPrefix.error', null, 'Invalid curve warp prefix'));
    let active=false;
    for(const ch of prefixChannels){
      const pts=prefix[ch];
      if(pts===undefined)continue;
      const nonId=validatePoints(pts,'luma',1);
      if(pts[0].y!==0||pts.at(-1).y!==1)fail(t('scene.curves.invalidWarpPrefix.error', null, 'Invalid curve warp prefix'));
      for(let i=1;i<pts.length;i++){
        if(!(pts[i].y>pts[i-1].y))fail(t('scene.curves.invalidWarpPrefix.error', null, 'Invalid curve warp prefix'));
      }
      if(nonId)active=true;
    }
    return active;
  }
  function normalizeWarpPrefix(prefix){
    if(prefix===undefined||prefix===null)return undefined;
    validateWarpPrefix(prefix);
    const out={};let any=false;
    for(const ch of prefixChannels){
      const pts=prefix[ch];
      if(pts===undefined||isIdentity(pts))continue;
      out[ch]=pts.map(p=>({x:p.x,y:p.y}));
      any=true;
    }
    return any?out:undefined;
  }
  function scaleWarpPrefix(prefix,amount){
    if(prefix===undefined||prefix===null)return undefined;
    validateWarpPrefix(prefix);
    const s=Number.isFinite(amount)?Math.max(0,Math.min(2,amount)):1;
    if(s===0)return undefined;
    if(s===1)return prefix;
    const out={};let any=false;
    for(const ch of prefixChannels){
      const pts=prefix[ch];
      if(!pts||isIdentity(pts))continue;
      let scaled;
      if(s<1){
        let prevY=0;
        scaled=pts.map((p,i)=>{
          if(i===0)return {x:0,y:0};
          if(i===pts.length-1)return {x:1,y:1};
          const minStep=(p.x-pts[i-1].x)*1e-6;
          const maxY=1-(1-p.x)*1e-6;
          const y=Math.min(maxY,Math.max(prevY+minStep,p.x+s*(p.y-p.x)));
          prevY=y;
          return {x:p.x,y};
        });
      }else{
        const tAmt=s-1,P=prepareCurve(pts,'luma');
        let prevY=0;
        scaled=pts.map((p,i)=>{
          if(i===0)return {x:0,y:0};
          if(i===pts.length-1)return {x:1,y:1};
          const minStep=(p.x-pts[i-1].x)*1e-6;
          const maxY=1-(1-p.x)*1e-6;
          const pp=Math.max(0,Math.min(1,sample(P,f(p.y))));
          const y=Math.min(maxY,Math.max(prevY+minStep,(1-tAmt)*p.y+tAmt*pp));
          prevY=y;
          return {x:p.x,y};
        });
      }
      if(!isIdentity(scaled)){out[ch]=scaled;any=true;}
    }
    return any?out:undefined;
  }
  function validate(s){
    if(s.curveModel!==undefined&&s.curveModel!==model)fail(t('scene.curves.unknownSceneCurveModel.error', null, 'Unknown scene curve model'));
    if(s.curves!==undefined&&(!s.curves||typeof s.curves!=='object'||Array.isArray(s.curves)))fail(t('scene.curves.invalidCurves.error', null, 'Invalid curves'));
    const extent=s[Symbol.for('jspe.scene.effectScale')]||1;
    let active=false;for(const key of keys)active=validatePoints(s.curves?.[key]===undefined?identity():s.curves[key],key,extent)||active;
    active=validateWarps(s.curveWarps,extent)||active;
    active=validateWarpPrefix(s.curveWarpPrefix)||active;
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
    const activeWarps=[];let warpMask=0;
    for(const op of s.curveWarps||[]){
      if(op.enabled===false||op.a===0)continue;
      const targetCode=warpTargets.indexOf(op.target),kindCode=warpKinds.indexOf(op.kind);
      const p=f(op.p),k=f(op.a);
      if(k===0)continue;
      warpMask|=targetCode===0?7:(1<<(targetCode-1));
      activeWarps.push(Object.freeze({target:op.target,targetCode,kind:op.kind,kindCode,p,k}));
    }
    const id=JSON.stringify([keys.map(k=>s.curves?.[k]??identity()),prefixChannels.map(ch=>s.curveWarpPrefix?.[ch]??null),activeWarps]),hit=cached(cache,id);if(hit)return hit;
    const curves=keys.map(k=>prepareCurve(s.curves?.[k],k,{extent:s[Symbol.for('jspe.scene.effectScale')]||1})),packed=new Float32Array(641*4);
    const packCurve=(q,slot)=>{const off=slot*256;packed.set([q.segments.length,q.first,q.last,q.identity?0:1],off);packed.set([q.left,q.right,0,0],off+4);
      q.segments.forEach((seg,i)=>{packed.set([seg.x,seg.h,seg.c[0],seg.c[1]],off+8+i*8);packed.set([seg.c[2],seg.c[3],0,0],off+12+i*8);});};
    curves.forEach((q,k)=>packCurve(q,k));
    const warpPrefix=[null,null,null];let prefixMask=0;
    for(let k=0;k<3;k++){
      const pts=s.curveWarpPrefix?.[prefixChannels[k]];
      if(!pts)continue;
      const q=prepareCurve(pts,'luma',{extent:1});
      if(!q.identity){warpPrefix[k]=q;prefixMask|=(1<<k);packCurve(q,5+k);}
    }
    packed.set([activeWarps.length,warpMask,prefixMask,0],512*4);
    activeWarps.forEach((w,i)=>{packed.set([w.targetCode,w.kindCode,w.p,w.k],(513+i)*4);});
    return remember(cache,id,Object.freeze({model,curves:Object.freeze(curves),warpPrefix:Object.freeze(warpPrefix),prefixMask,warps:Object.freeze(activeWarps),warpMask,packed}));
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
  function applyWarpOp(kindCode,p,k,u){
    if(kindCode===0){
      const d=u<p?p:f(1-p),t=f(Math.abs(f(u-p))/d),omt=f(1-t);
      return Math.max(0,Math.min(1,f(u+f(f(k*f(u-p))*f(omt*omt)))));
    }
    const d=Math.min(p,f(1-p),f(.125)),lo=f(p-d),hi=f(p+d);
    if(!(u>lo&&u<hi))return u;
    const s=f(Math.min(f(u-lo),f(hi-u))/d),q=f(s*f(2-s));
    return Math.max(0,Math.min(1,f(u+f(f(f(k*d)*f(.5))*f(q*q)))));
  }
  function apply(prepared,r,g,b){
    const [master,red,green,blue,luma]=prepared.curves;
    let rgb=[r,g,b].map((v,i)=>master.identity&&prepared.curves[i+1].identity?v:decode(sample(prepared.curves[i+1],sample(master,encode(v)))));
    if(!luma.identity){const y=f(f(f(f(.27411851)*rgb[0])+f(f(.87363190)*rgb[1]))+f(f(-.14775041)*rgb[2])),gain=lumaGain(luma,y),black=decode(luma.first);rgb=rgb.map(v=>f(f(v*gain)+black));}
    const combinedMask=(prepared.warpMask||0)|(prepared.prefixMask||0);
    if(combinedMask){
      const warps=prepared.warps,wMask=prepared.warpMask||0,prefix=prepared.warpPrefix,pMask=prepared.prefixMask||0;
      for(let k=0;k<3;k++){
        const bit=1<<k;
        if(!(combinedMask&bit))continue;
        const u0=encode(rgb[k]);
        if(u0>0&&u0<1){
          let u=u0;
          if(pMask&bit)u=Math.max(0,Math.min(1,sample(prefix[k],u)));
          if(warps&&warps.length&&(wMask&bit)){
            const chCode=k+1;
            for(let w=0;w<warps.length;w++){
              const op=warps[w];
              if(op.targetCode!==0&&op.targetCode!==chCode)continue;
              u=applyWarpOp(op.kindCode,op.p,op.k,u);
            }
          }
          rgb[k]=decode(u);
        }
      }
    }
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
    if(p.warps?.length||p.prefixMask)max=Math.max(max,decodeDouble(1));
    max=max*1.001+2e-6;
    if(!Number.isFinite(max)||max>3.4028234663852886e38)throw Object.assign(Error(t('scene.curves.curveIntervalBoundExceedsF32.error', null, 'Curve interval bound exceeds f32')),{code:'SCENE_RANGE'});
    const result=Object.freeze({maximum:max,gain,method:'hermite-interval-derivative-v1'}),map=old||new Map();if(map.size>=8)map.delete(map.keys().next().value);map.set(maximum,result);rangeCache.set(p,map);return result;
  }
  function evalPrefixCh(prefix,ch,u){
    if(!prefix||u<=0||u>=1)return u;
    const uf=f(u);
    if(ch==='shared'||ch==='master'){
      const pr=prefix.r?Math.max(0,Math.min(1,sample(prepareCurve(prefix.r,'luma'),uf))):uf;
      const pg=prefix.g?Math.max(0,Math.min(1,sample(prepareCurve(prefix.g,'luma'),uf))):uf;
      const pb=prefix.b?Math.max(0,Math.min(1,sample(prepareCurve(prefix.b,'luma'),uf))):uf;
      if(pr===pg&&pg===pb)return pr;
      return f(Math.max(0,Math.min(1,(pr+pg+pb)/3)));
    }
    if(!prefix[ch])return uf;
    return Math.max(0,Math.min(1,sample(prepareCurve(prefix[ch],'luma'),uf)));
  }
  function evalWarpSingleChannel(warps,ch,u,s,scaledPrefix){
    const chCode=warpTargets.indexOf(ch);
    let cur=scaledPrefix&&scaledPrefix[ch]?Math.max(0,Math.min(1,sample(prepareCurve(scaledPrefix[ch],'luma'),f(u)))):f(u);
    if(warps&&warps.length){
      for(let i=0;i<warps.length;i++){
        const op=warps[i];
        if(!op||op.enabled===false||!op.a)continue;
        const targetCode=warpTargets.indexOf(op.target),kindCode=warpKinds.indexOf(op.kind);
        if(targetCode<0||kindCode<0)continue;
        if(targetCode!==0&&targetCode!==chCode)continue;
        const k=f(op.a*s);if(k===0)continue;
        cur=applyWarpOp(kindCode,f(op.p),k,cur);
      }
    }
    return cur;
  }
  function evalWarpChannel(warps,channel,u,strength=1,prefix=null){
    if(!Number.isFinite(u))fail(t('scene.curves.coordinates.error', null, '커브 좌표는 유한한 0~1 값이어야 합니다.'));
    const ch=channel==='master'?'shared':channel,chCode=warpTargets.indexOf(ch);
    if(chCode<0)fail(t('scene.curves.unknownCurveInputAxis.error', null, 'Unknown curve input axis'));
    const s=Number.isFinite(strength)?Math.max(0,Math.min(2,strength)):1;
    if(u<=0||u>=1||s===0)return u;
    const hasWarps=Array.isArray(warps)&&warps.length>0;
    const scaledPrefix=prefix?(s===1?prefix:scaleWarpPrefix(prefix,s)):null;
    const hasPref=Boolean(scaledPrefix&&(scaledPrefix.r||scaledPrefix.g||scaledPrefix.b));
    if(!hasWarps&&!hasPref)return u;
    if(ch==='shared'){
      const pr=evalWarpSingleChannel(warps,'r',u,s,scaledPrefix);
      const pg=evalWarpSingleChannel(warps,'g',u,s,scaledPrefix);
      const pb=evalWarpSingleChannel(warps,'b',u,s,scaledPrefix);
      if(pr===pg&&pg===pb)return pr;
      return f(Math.max(0,Math.min(1,(pr+pg+pb)/3)));
    }
    return evalWarpSingleChannel(warps,ch,u,s,scaledPrefix);
  }
  function invertMonotone(fn,targetY){
    if(!(targetY>0))return 0;
    if(!(targetY<1))return 1;
    let lo=0,hi=1;
    for(let iter=0;iter<52;iter++){
      const mid=.5*(lo+hi);
      if(fn(mid)<targetY)lo=mid;
      else hi=mid;
    }
    return .5*(lo+hi);
  }
  function collectWarpInputCandidatesScaled(ch,scaledPrefix,ops,strength=1){
    const s=Number.isFinite(strength)?Math.max(0,Math.min(2,strength)):1;
    if(s===0||!Array.isArray(ops)||!ops.length)return [];
    const listCh=ch==='shared'
      ?((ops.some(op=>op&&op.enabled!==false&&op.a&&op.target!=='shared')||(scaledPrefix&&(scaledPrefix.r!==scaledPrefix.g||scaledPrefix.g!==scaledPrefix.b)))?prefixChannels:['r'])
      :[ch];
    const out=[];
    for(const c of listCh){
      const prefPts=scaledPrefix?.[c];
      const prefQ=prefPts&&!isIdentity(prefPts)?prepareCurve(prefPts,'luma'):null;
      const chCode=warpTargets.indexOf(c);
      const prior=[];
      for(const op of ops){
        if(!op||op.enabled===false||!op.a)continue;
        const targetCode=warpTargets.indexOf(op.target),kindCode=warpKinds.indexOf(op.kind);
        if(targetCode<0||kindCode<0||(targetCode!==0&&targetCode!==chCode))continue;
        const k=f(op.a*s);
        if(k===0)continue;
        const hasBefore=Boolean(prefQ||prior.length);
        const evalBefore=x=>{
          let u=prefQ?Math.max(0,Math.min(1,sample(prefQ,f(x)))):f(x);
          for(let i=0;i<prior.length;i++)u=applyWarpOp(prior[i].kindCode,prior[i].p,prior[i].k,u);
          return u;
        };
        const mapY=y=>hasBefore?invertMonotone(evalBefore,y):y;
        const p=op.p;
        if(op.kind==='lift'){
          const d=Math.min(p,1-p,.125);
          out.push(
            {x:mapY(p),prio:3},
            {x:mapY(p-d),prio:2},{x:mapY(p+d),prio:2},
            {x:mapY(p-.5*d),prio:1},{x:mapY(p+.5*d),prio:1}
          );
        }else{
          out.push(
            {x:mapY(p),prio:3},
            {x:mapY(p/3),prio:1},{x:mapY(p+(1-p)*(2/3)),prio:1}
          );
        }
        prior.push({kindCode,p:f(p),k});
      }
    }
    return out;
  }
  function collectWarpInputCandidates(warps,channel='shared',strength=1,prefix=null){
    const ch=channel==='master'?'shared':channel;
    if(!warpTargets.includes(ch))fail(t('scene.curves.unknownCurveInputAxis.error', null, 'Unknown curve input axis'));
    const s=Number.isFinite(strength)?Math.max(0,Math.min(2,strength)):1;
    if(s===0)return [];
    const scaledPrefix=prefix?(s===1?prefix:scaleWarpPrefix(prefix,s)):null;
    const out=collectWarpInputCandidatesScaled(ch,scaledPrefix,warps,s);
    if(scaledPrefix){
      const channels=ch==='shared'?prefixChannels:[ch];
      for(const c of channels){
        const pts=scaledPrefix[c];
        if(!pts||isIdentity(pts))continue;
        for(let i=1;i<pts.length-1;i++)out.push({x:pts[i].x,prio:2});
      }
    }
    return out;
  }
  function selectAdaptiveKnots(existingPts,ops,evalFn,maxKnots,requireExactCount=false,mappedCandidates=null){
    const minGap=0.00201;
    const candidates=[{x:0,prio:4},{x:1,prio:4}];
    if(Array.isArray(existingPts)){
      for(let i=1;i<existingPts.length-1;i++)candidates.push({x:existingPts[i].x,prio:2});
    }
    if(Array.isArray(mappedCandidates)){
      for(const c of mappedCandidates)candidates.push(c);
    }else{
      for(const op of ops||[]){
        if(!op||op.enabled===false||!op.a)continue;
        const p=op.p;
        if(op.kind==='lift'){
          const d=Math.min(p,1-p,.125);
          candidates.push({x:p,prio:3},{x:p-d,prio:2},{x:p+d,prio:2},{x:p-.5*d,prio:1},{x:p+.5*d,prio:1});
        }else{
          candidates.push({x:p,prio:3},{x:p/3,prio:1},{x:p+(1-p)*(2/3),prio:1});
        }
      }
    }
    const uniformN=Math.max(2,maxKnots);
    for(let i=1;i<uniformN-1;i++)candidates.push({x:i/(uniformN-1),prio:0});
    candidates.sort((a,b)=>a.x-b.x||b.prio-a.prio);
    const dedup=[];
    for(const c of candidates){
      if(!Number.isFinite(c.x)||c.x<0||c.x>1)continue;
      if(c.x>0&&c.x<minGap)continue;
      if(c.x<1&&1-c.x<minGap)continue;
      if(!dedup.length){dedup.push({x:c.x,prio:c.prio,y:0});continue;}
      const prev=dedup[dedup.length-1];
      if(c.x-prev.x<minGap){
        if(c.prio>prev.prio)dedup[dedup.length-1]={x:c.x,prio:c.prio,y:0};
      }else{
        dedup.push({x:c.x,prio:c.prio,y:0});
      }
    }
    if(dedup[0].x!==0)dedup.unshift({x:0,prio:4,y:0});
    if(dedup[dedup.length-1].x!==1)dedup.push({x:1,prio:4,y:1});
    for(let i=0;i<dedup.length;i++){
      dedup[i].y=i===0?0:i===dedup.length-1?1:evalFn(dedup[i].x);
    }
    while(dedup.length>maxKnots){
      let bestIdx=-1,bestErr=Infinity,bestPrio=Infinity;
      for(let i=1;i<dedup.length-1;i++){
        const prev=dedup[i-1],cur=dedup[i],next=dedup[i+1];
        const t=(cur.x-prev.x)/(next.x-prev.x);
        const chordY=prev.y+t*(next.y-prev.y);
        const err=Math.abs(cur.y-chordY);
        if(err<bestErr-1e-12||(Math.abs(err-bestErr)<=1e-12&&cur.prio<bestPrio)){
          bestErr=err;bestPrio=cur.prio;bestIdx=i;
        }
      }
      if(bestIdx<0)break;
      dedup.splice(bestIdx,1);
    }
    if(requireExactCount){
      while(dedup.length<maxKnots){
        let bestIdx=-1,bestDx=0;
        for(let i=0;i<dedup.length-1;i++){
          const dx=dedup[i+1].x-dedup[i].x;
          if(dx>=2*minGap&&dx>bestDx){bestDx=dx;bestIdx=i;}
        }
        if(bestIdx<0)break;
        const mid=.5*(dedup[bestIdx].x+dedup[bestIdx+1].x);
        dedup.splice(bestIdx+1,0,{x:mid,prio:0,y:evalFn(mid)});
      }
    }
    return dedup;
  }
  function rollupWarpsToPrefix(existingPrefix,batchWarps){
    if(existingPrefix!==undefined&&existingPrefix!==null)validateWarpPrefix(existingPrefix);
    const list=Array.isArray(batchWarps)?batchWarps:[];
    const hasActiveBatch=list.some(op=>op&&op.enabled!==false&&op.a!==0);
    if(!hasActiveBatch)return normalizeWarpPrefix(existingPrefix);
    const maxKnots=32;
    const out={};let any=false;
    for(const ch of prefixChannels){
      const existingPts=existingPrefix?.[ch];
      const hasExisting=Boolean(existingPts&&!isIdentity(existingPts));
      const chOps=list.filter(op=>op&&op.enabled!==false&&op.a!==0&&(op.target==='shared'||op.target===ch));
      if(!chOps.length){
        if(hasExisting){
          out[ch]=existingPts.map(p=>({x:p.x,y:p.y}));
          any=true;
        }
        continue;
      }
      const evalComposed=x=>{
        if(x<=0)return 0;
        if(x>=1)return 1;
        const baseU=hasExisting?evalPrefixCh(existingPrefix,ch,x):x;
        return evalWarpSingleChannel(list,ch,baseU,1,null);
      };
      const mappedCandidates=collectWarpInputCandidatesScaled(ch,hasExisting?existingPrefix:null,list,1);
      const knots=selectAdaptiveKnots(hasExisting?existingPts:null,chOps,evalComposed,maxKnots,true,mappedCandidates);
      const N=knots.length,intervals=N-1;
      const dx=new Float64Array(intervals),loB=new Float64Array(intervals),hiB=new Float64Array(intervals),rawDy=new Float64Array(intervals);
      let needsProj=false,minLam=-Infinity,maxLam=Infinity;
      let loLam=Infinity,hiLam=-Infinity;
      for(let i=0;i<intervals;i++){
        const dxi=knots[i+1].x-knots[i].x;
        dx[i]=dxi;loB[i]=dxi/16;hiB[i]=dxi*16;
        const dyi=knots[i+1].y-knots[i].y;
        rawDy[i]=dyi;
        if(!(dyi>=loB[i]&&dyi<=hiB[i]&&dyi>0))needsProj=true;
        loLam=Math.min(loLam,loB[i]-dyi);
        hiLam=Math.max(hiLam,hiB[i]-dyi);
      }
      const y=new Float64Array(N);
      y[0]=0;y[intervals]=1;
      if(!needsProj){
        for(let i=1;i<intervals;i++)y[i]=knots[i].y;
      }else{
        minLam=loLam-1;maxLam=hiLam+1;
        for(let iter=0;iter<64;iter++){
          const mid=.5*(minLam+maxLam);
          let sum=0;
          for(let i=0;i<intervals;i++)sum+=Math.max(loB[i],Math.min(hiB[i],rawDy[i]+mid));
          if(sum<1)minLam=mid;else maxLam=mid;
        }
        const lam=.5*(minLam+maxLam);
        const dy=new Float64Array(intervals);
        let sum=0;
        for(let i=0;i<intervals;i++){
          dy[i]=Math.max(loB[i],Math.min(hiB[i],rawDy[i]+lam));
          sum+=dy[i];
        }
        let rem=1-sum;
        if(Math.abs(rem)>0){
          for(let pass=0;pass<3&&Math.abs(rem)>1e-16;pass++){
            let slack=0;
            for(let i=0;i<intervals;i++)slack+=rem>0?hiB[i]-dy[i]:dy[i]-loB[i];
            if(!(slack>0))break;
            const take=Math.min(1,Math.abs(rem)/slack)*Math.sign(rem);
            for(let i=0;i<intervals;i++){
              const s=rem>0?hiB[i]-dy[i]:dy[i]-loB[i];
              const delta=s*take;
              dy[i]+=delta;
              rem-=delta;
            }
          }
        }
        let acc=0;
        for(let i=0;i<intervals-1;i++){
          acc+=dy[i];
          y[i+1]=Math.max(y[i]+loB[i]*1e-3,Math.min(1-(1-knots[i+1].x)*1e-6,acc));
        }
      }
      let maxDiff=0;
      for(let i=1;i<intervals;i++)maxDiff=Math.max(maxDiff,Math.abs(y[i]-knots[i].x));
      for(const c of mappedCandidates)maxDiff=Math.max(maxDiff,Math.abs(evalComposed(c.x)-c.x));
      for(const op of chOps)maxDiff=Math.max(maxDiff,Math.abs(evalComposed(op.p)-op.p));
      if(maxDiff<=1e-7)continue;
      const pts=Array.from({length:N},(_,i)=>({x:i===0?0:i===intervals?1:knots[i].x,y:i===0?0:i===intervals?1:y[i]}));
      validatePoints(pts,'luma',1);
      for(let i=1;i<pts.length;i++)if(!(pts[i].y>pts[i-1].y))fail(t('scene.curves.invalidWarpPrefix.error', null, 'Invalid curve warp prefix'));
      out[ch]=pts;any=true;
    }
    return any?out:undefined;
  }
  function wouldExceedWarpBudget(list,candidateOp){
    const budget=[0,0,0];
    const add=op=>{
      if(!op||op.enabled===false)return;
      const absA=Math.abs(op.a||0);
      if(op.target==='shared'){budget[0]+=absA;budget[1]+=absA;budget[2]+=absA;}
      else if(op.target==='r')budget[0]+=absA;
      else if(op.target==='g')budget[1]+=absA;
      else if(op.target==='b')budget[2]+=absA;
    };
    for(let i=0;i<list.length;i++)add(list[i]);
    if(candidateOp)add(candidateOp);
    return budget[0]>1+1e-9||budget[1]>1+1e-9||budget[2]>1+1e-9;
  }
  function warpSupportRadius(kind,p){
    return kind==='lift'?Math.min(p,1-p,.125):Math.min(p,1-p);
  }
  function appendWarp(warps,prefix,op,{coalesceDeltaP=.01}={}){
    if(!op||typeof op!=='object'||Array.isArray(op))fail(t('scene.curves.invalidWarps.error', null, 'Invalid curve warps'));
    if(!warpTargets.includes(op.target)||!warpKinds.includes(op.kind)||!Number.isFinite(op.p)||!Number.isFinite(op.a))fail(t('scene.curves.invalidWarps.error', null, 'Invalid curve warps'));
    let nextWarps=normalizeWarps(warps||[]);
    let nextPrefix=normalizeWarpPrefix(prefix);
    const p=Math.min(warpMaxP,Math.max(warpMinP,Math.round(op.p*65536)/65536));
    let a=Math.min(.25,Math.max(-.25,Math.round(op.a*1024)/1024));
    if(a===0)a=0;
    const normOp=op.enabled!==undefined?{target:op.target,kind:op.kind,p,a,enabled:Boolean(op.enabled)}:{target:op.target,kind:op.kind,p,a};
    if(normOp.a===0){
      return {warps:nextWarps,prefix:nextPrefix,rolledUp:0};
    }
    const last=nextWarps[nextWarps.length-1];
    const effCoalesce=last&&coalesceDeltaP>0?Math.min(coalesceDeltaP,.25*Math.min(warpSupportRadius(last.kind,last.p),warpSupportRadius(normOp.kind,normOp.p))):0;
    if(last&&last.enabled!==false&&normOp.enabled!==false&&last.target===normOp.target&&last.kind===normOp.kind&&effCoalesce>0&&Math.abs(last.p-normOp.p)<=effCoalesce){
      const nextA=Math.round((last.a+normOp.a)*1024)/1024;
      if(Math.abs(nextA)<=.25+1e-12){
        const withoutLast=nextWarps.slice(0,-1);
        if(!wouldExceedWarpBudget(withoutLast,{...last,a:nextA})){
          if(nextA===0)nextWarps.pop();
          else nextWarps[nextWarps.length-1]={...last,a:nextA===0?0:nextA};
          validateWarps(nextWarps,1);
          validateWarpPrefix(nextPrefix);
          return {warps:nextWarps,prefix:nextPrefix,rolledUp:0};
        }
      }
    }
    let rolledUp=0;
    while((nextWarps.length>=maxWarps||wouldExceedWarpBudget(nextWarps,normOp))&&nextWarps.length>0){
      const batchCount=nextWarps.length>=maxWarps?Math.min(rollupBatchSize,nextWarps.length):Math.max(1,Math.min(rollupBatchSize,Math.ceil(nextWarps.length/2)));
      nextPrefix=rollupWarpsToPrefix(nextPrefix,nextWarps.slice(0,batchCount));
      nextWarps=nextWarps.slice(batchCount);
      rolledUp+=batchCount;
    }
    nextWarps.push(normOp);
    validateWarps(nextWarps,1);
    validateWarpPrefix(nextPrefix);
    return {warps:nextWarps,prefix:nextPrefix,rolledUp};
  }
  function sampleSlope(q,u){
    if(q.identity)return 1;
    if(u<=0)return q.left;
    if(u>=1)return q.right;
    let i=0;while(i<q.segments.length-1&&u>q.segments[i+1].x)i++;
    const seg=q.segments[i],v=(u-seg.x)/seg.h;
    return derivative(seg.c,v)/seg.h;
  }
  function summarizeWarps(warps,strength=1,prefix=null){
    const s=Number.isFinite(strength)?Math.max(0,Math.min(2,strength)):1;
    const byChannel={shared:0,r:0,g:0,b:0};
    const activeOps=[];
    let effectiveContrast=0,pivotWeight=0,pivotSum=0;
    for(const op of warps||[]){
      if(!op||op.enabled===false)continue;
      if(Object.hasOwn(byChannel,op.target))byChannel[op.target]++;
      const k=op.a*s;
      if(op.kind==='contrast'&&op.target==='shared'){
        effectiveContrast+=k;
        const w=Math.abs(k);pivotWeight+=w;pivotSum+=w*op.p;
      }
      if(k!==0)activeOps.push({targetCode:warpTargets.indexOf(op.target),kindCode:warpKinds.indexOf(op.kind),p:op.p,k});
    }
    const effectivePivot=pivotWeight>0?pivotSum/pivotWeight:.5;
    const hasPrefix=Boolean(prefix&&prefixChannels.some(ch=>Array.isArray(prefix[ch])&&!isIdentity(prefix[ch])));
    const scaledPrefix=hasPrefix&&s>0?scaleWarpPrefix(prefix,s):null;
    const prefCurves=scaledPrefix?prefixChannels.map(ch=>scaledPrefix[ch]?prepareCurve(scaledPrefix[ch],'luma'):null):[null,null,null];
    const hasActivePrefix=prefCurves.some(q=>q&&!q.identity);
    let minSlope=1,maxSlope=1;
    if(s>0&&(activeOps.length||hasActivePrefix)){
      minSlope=Infinity;maxSlope=-Infinity;
      const samplePoints=[0,1];
      for(let i=1;i<512;i++)samplePoints.push(i/512);
      const invSqrt3=1/Math.sqrt(3);
      for(const op of activeOps){
        samplePoints.push(op.p);
        if(op.kindCode===1){
          const d=Math.min(op.p,1-op.p,.125);
          samplePoints.push(
            Math.max(0,op.p-d*invSqrt3),Math.min(1,op.p+d*invSqrt3),
            Math.max(0,op.p-d),Math.min(1,op.p+d)
          );
        }else{
          samplePoints.push(op.p/3,op.p+(1-op.p)*(2/3));
        }
      }
      if(scaledPrefix){
        for(const ch of prefixChannels){
          const pts=scaledPrefix[ch];
          if(!pts)continue;
          for(let i=0;i<pts.length;i++){
            samplePoints.push(pts[i].x);
            if(i>0)samplePoints.push(.5*(pts[i-1].x+pts[i].x));
          }
        }
      }
      for(let chIdx=0;chIdx<3;chIdx++){
        const chCode=chIdx+1,pq=prefCurves[chIdx];
        for(let j=0;j<samplePoints.length;j++){
          let u=samplePoints[j],slope=1;
          if(pq&&!pq.identity){
            slope*=sampleSlope(pq,u);
            u=Math.max(0,Math.min(1,sample(pq,f(u))));
          }
          for(let i=0;i<activeOps.length;i++){
            const op=activeOps[i];
            if(op.targetCode!==0&&op.targetCode!==chCode)continue;
            const p=op.p,k=op.k;
            if(op.kindCode===0){
              const d=u<p?p:1-p,t=Math.abs(u-p)/d,omt=1-t;
              slope*=1+k*omt*(1-3*t);
              u=Math.max(0,Math.min(1,u+k*(u-p)*omt*omt));
            }else{
              const d=Math.min(p,1-p,.125),t=(u-p)/d,q=Math.max(0,1-t*t);
              slope*=Math.abs(t)>=1?1:1-2*k*t*q;
              u=Math.max(0,Math.min(1,u+.5*k*d*q*q));
            }
          }
          if(slope<minSlope)minSlope=slope;
          if(slope>maxSlope)maxSlope=slope;
        }
      }
    }
    return {count:(warps||[]).length,hasPrefix,hasActivePrefix,byChannel,effectiveContrast,effectivePivot,maxSlope,minSlope};
  }
  function bakeWarpsToPoints(warps,channel='shared',strength=1,knotCount=17,prefix=null){
    const count=Math.max(2,Math.min(32,Math.round(knotCount)));
    const s=Number.isFinite(strength)?Math.max(0,Math.min(2,strength)):1;
    const ch=channel==='master'?'shared':channel;
    const scaledPrefix=prefix&&s>0?(s===1?prefix:scaleWarpPrefix(prefix,s)):null;
    const relevantOps=(warps||[]).filter(op=>op&&op.enabled!==false&&op.a!==0&&(ch==='shared'||op.target==='shared'||op.target===ch));
    const existingPts=scaledPrefix?(ch==='shared'?(scaledPrefix.r||scaledPrefix.g||scaledPrefix.b):scaledPrefix[ch]):null;
    const evalFn=x=>evalWarpChannel(warps,ch,x,s,prefix);
    const mappedCandidates=collectWarpInputCandidatesScaled(ch,scaledPrefix,warps,s);
    if(ch==='shared'&&scaledPrefix){
      for(const c of prefixChannels){
        const pts=scaledPrefix[c];
        if(!pts||pts===existingPts)continue;
        for(let i=1;i<pts.length-1;i++)mappedCandidates.push({x:pts[i].x,prio:2});
      }
    }
    const knots=selectAdaptiveKnots(existingPts,relevantOps,evalFn,count,true,mappedCandidates);
    const points=[];let prevY=0;
    for(let i=0;i<knots.length;i++){
      if(i===0){points.push({x:0,y:0});continue;}
      if(i===knots.length-1){points.push({x:1,y:1});continue;}
      const y=Math.max(prevY,Math.min(1,knots[i].y));
      prevY=y;
      points.push({x:knots[i].x,y});
    }
    validatePoints(points,'luma',1);
    return points;
  }
  function waveformYToPivot(q,{hdr=false,maxLinear=1}={}){
    if(!Number.isFinite(q))fail(t('scene.curves.coordinates.error', null, '커브 좌표는 유한한 0~1 값이어야 합니다.'));
    const qc=Math.max(0,Math.min(1,q));
    let raw;
    if(hdr){
      raw=qc*encodeDouble(Math.max(1e-6,Number.isFinite(maxLinear)?maxLinear:1));
    }else{
      const lin=qc<=.04045?qc/12.92:((qc+.055)/1.055)**2.4;
      raw=encodeDouble(lin);
    }
    return Math.min(warpMaxP,Math.max(warpMinP,Math.round(raw*65536)/65536));
  }
  function inputValues(key,r,g,b){
    if(key==='master')return [r,g,b].map(encode);
    if(['r','g','b'].includes(key))return [encode([r,g,b][['r','g','b'].indexOf(key)])];
    if(key==='luma')return [encode(f(f(f(f(.27411851)*r)+f(f(.87363190)*g))+f(f(-.14775041)*b)))];
    fail(t('scene.curves.unknownCurveInputAxis.error', null, 'Unknown curve input axis'));
  }
  return {model,keys,maxWarps,rollupBatchSize,warpTargets,warpKinds,constants,identity,isIdentity,validate,validatePoints,validateWarps,normalizeWarps,validateWarpPrefix,normalizeWarpPrefix,scaleWarpPrefix,rollupWarpsToPrefix,appendWarp,prepareCurve,prepare,encode,decode,encodeDouble,decodeDouble,sample,qRatio,decodeRatio,lumaGain,apply,interval,bound,inputValues,evalWarpChannel,collectWarpInputCandidates,summarizeWarps,bakeWarpsToPoints,waveformYToPivot};
});
