(function(root,factory){const api=factory();root.SceneTone=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const model='scene-tone-anchors-v1',keys=['contrast','brightness','highlights','shadows','whites','blacks'];
  const anchors=Object.freeze([-16,-6,-3,-1,0,1,2,3.5,6,16]),Y=Object.freeze([.27411851,.87363190,-.14775041]),f=Math.fround;
  const defaultPivot=1.055*.18**(1/2.4)-.055,decode=q=>q<=.04045?q/12.92:((q+.055)/1.055)**2.4;
  const cache=new Map();
  const boundsCache=new WeakMap();
  const fail=message=>{throw Object.assign(Error(message),{code:'SCENE_TONE_INVALID'});};
  function validate(s){
    if(s.toneModel!==undefined&&s.toneModel!==model)fail(t('scene.tone.model.error', null, '지원하지 않는 scene toneModel입니다.'));
    for(const key of keys){const value=s[key]===undefined?0:s[key];if(!Number.isFinite(value)||Math.abs(value)>100*(s[Symbol.for('jspe.scene.effectScale')]||1))fail(t('scene.tone.range.error', { field: key }, 'scene {field} 범위는 -100..100입니다.'));}
    const q=s.contrastPivot===undefined?defaultPivot:s.contrastPivot;if(!Number.isFinite(q)||q<.02||q>1)fail(t('scene.tone.pivot.error', null, 'scene 피벗 범위는 0.02..1입니다.'));
    return keys.some(k=>(s[k]??0)!==0);
  }
  const polynomial=(a,u)=>((a[0]*u+a[1])*u+a[2])*u+a[3];
  const derivative=(a,u)=>(3*a[0]*u+2*a[1])*u+a[2];
  function roots(a,b,c){if(Math.abs(a)<1e-14)return Math.abs(b)<1e-14?[]:[-c/b];const d=b*b-4*a*c;if(d<0)return [];const q=-.5*(b+Math.sign(b||1)*Math.sqrt(d));return q===0?[-b/(2*a)]:[q/a,c/q];}
  function evaluateH(t,z){
    if(z<=-16||z>=16)return {value:z,slope:1};
    let i=0;while(z>anchors[i+1])i++;const h=anchors[i+1]-anchors[i],u=(z-anchors[i])/h,a=t.coefficients[i];
    return {value:polynomial(a,u),slope:derivative(a,u)/h};
  }
  function prepare(s){
    if(!validate(s))return null;
    const key=JSON.stringify([...keys.map(k=>s[k]??0),s.contrastPivot??defaultPivot]);if(cache.has(key)){const saved=cache.get(key);cache.delete(key);cache.set(key,saved);return saved;}
    const b=(s.brightness??0)/100,k=(s.blacks??0)/100,sh=(s.shadows??0)/100,hi=(s.highlights??0)/100,w=(s.whites??0)/100;
    // Interpolate independent nonnegative response functions. Sharing
    // slopes between the *combined* heights leaks a neighbouring control
    // into zero-weight spans. Here each term has its own end tangents.
    const offsets=[0,1.5*k+.12*sh,.49*k+.75*sh+.34*b,.30*sh+.93*b,b,
      .95*b+.46*hi,.86*b+1.10*hi+.065*w,.68*b+1.60*hi+.45*w,.33*b+1.70*hi+1.25*w,0];
    const tangent=[0,0,-.32*k+.17*b,-.30*sh+.11*b,0,
      -.07*b+.60*hi,-.10*b+.5*hi+.12*w,-.14*b+.10*hi+.31*w,-.09*b,0];
    const h=anchors.slice(1).map((x,i)=>x-anchors[i]);
    // Effect strength can extrapolate sliders to 200%. Limit the combined
    // displacement only if its quadratic derivative would fold the curve.
    let scale=1;
    for(let i=0;i<h.length;i++){
      const d=(offsets[i+1]-offsets[i])/h[i],l=tangent[i],r=tangent[i+1];
      const a=3*(l+r-2*d),b=2*(3*d-2*l-r);
      const u=a>0?Math.max(0,Math.min(1,-b/(2*a))):0;
      scale=Math.min(scale,.98/Math.max(.98,-l,-r,-((a*u+b)*u+l)));
    }
    const z=anchors.map((x,i)=>x+scale*offsets[i]),m=tangent.map(v=>1+scale*v);
    const coefficients=h.map((width,i)=>[2*z[i]-2*z[i+1]+width*(m[i]+m[i+1]),-3*z[i]+3*z[i+1]-width*(2*m[i]+m[i+1]),width*m[i],z[i]].map(f));
    for(let i=0;i<9;i++){const a=coefficients[i],points=[0,1,...roots(0,6*a[0],2*a[1]).filter(u=>u>0&&u<1)];if(points.some(u=>derivative(a,u)<=0))fail(t('scene.tone.toneInterpolationLostMonotonicity.error', null, 'Tone interpolation lost monotonicity'));}
    const tone={model,pivot:f(decode(s.contrastPivot??defaultPivot)),contrast:f(2**((s.contrast??0)/200)),coefficients};
    const atToe=evaluateH(tone,-16*tone.contrast);tone.logPivot=f(Math.log2(tone.pivot));tone.threshold=f(tone.pivot*2**-16);tone.toeGain=f(2**(atToe.value+16));tone.toeSlope=f(tone.contrast*atToe.slope);
    const a=3*(tone.toeSlope-1),bt=2*(1-tone.toeSlope),points=[0,1,...roots(0,2*a,bt).filter(u=>u>0&&u<1)];
    if(points.some(u=>(a*u+bt)*u+1<=0)||![tone.toeGain,tone.threshold,tone.toeSlope].every(Number.isFinite))fail(t('scene.tone.toneToeIsNotFiniteAndMonotone.error', null, 'Tone toe is not finite and monotone'));
    coefficients.forEach(Object.freeze);Object.freeze(coefficients);Object.freeze(tone);if(cache.size>=64)cache.delete(cache.keys().next().value);cache.set(key,tone);return tone;
  }
  // Shader log2/exp2 accuracy varies by adapter. Reduce to one octave
  // and evaluate the same short series on both paths. The log argument
  // (m-1)/(m+1) is at most 1/3, the exp argument at most ln(2)/2.
  const logs=Array.from({length:8},(_,i)=>f(2*Math.LOG2E/(2*i+1)));
  const exps=[1];
  for(let i=1;i<=8;i++)exps.push(exps[i-1]*Math.LN2/i);
  const Y0=f(Y[0]),Y1=f(Y[1]),Y2=f(Y[2]);
  const l0=logs[0],l1=logs[1],l2=logs[2],l3=logs[3],l4=logs[4],l5=logs[5],l6=logs[6],l7=logs[7];
  const e0=f(exps[0]),e1=f(exps[1]),e2=f(exps[2]),e3=f(exps[3]),e4=f(exps[4]),e5=f(exps[5]),e6=f(exps[6]),e7=f(exps[7]),e8=f(exps[8]);
  const [a0,a1,a2,a3,a4,a5,a6,a7,a8,a9]=anchors;
  const spans=Object.freeze(anchors.slice(1).map((x,i)=>f(x-anchors[i])));
  const _tf32=new Float32Array(1),_tu32=new Uint32Array(_tf32.buffer);
  const POW2=new Float64Array(256);
  for(let i=0;i<256;i++)POW2[i]=2**(i-128);
  function logExposure(a){
    let e,m;
    _tf32[0]=a;
    if(_tf32[0]===a){
      const b=_tu32[0],expBits=b>>>23;
      if(expBits>0&&expBits<255){
        e=expBits-127;
        _tu32[0]=(b&0x7fffff)|0x3f800000;
        m=_tf32[0];
      }else{e=Math.floor(Math.log2(a));m=a*2**-e;}
    }else{e=Math.floor(Math.log2(a));m=a*2**-e;}
    const t=f((m-1)/f(m+1)),x=f(t*t);
    let y=l7;
    y=f(f(y*x)+l6);y=f(f(y*x)+l5);y=f(f(y*x)+l4);y=f(f(y*x)+l3);
    y=f(f(y*x)+l2);y=f(f(y*x)+l1);y=f(f(y*x)+l0);
    return f(e+f(t*y));
  }
  function expGain(x){
    const e=Math.floor(x+.5),d=f(x-e);
    let y=e8;
    y=f(f(y*d)+e7);y=f(f(y*d)+e6);y=f(f(y*d)+e5);y=f(f(y*d)+e4);
    y=f(f(y*d)+e3);y=f(f(y*d)+e2);y=f(f(y*d)+e1);y=f(f(y*d)+e0);
    return f((e>=-128&&e<=127?POW2[e+128]:2**e)*y);
  }
  function shaderSeries(c){
    return c.slice(0,-1).reverse().reduce((y,k)=>'fma(1.0,'+y+'*x,'+f(k)+')',String(f(c[c.length-1]))+'f');
  }
  const shaderMath=`
    fn toneLog(a:f32)->f32{
      let e=i32(bitcast<u32>(a)>>23u)-127;
      let m=bitcast<f32>((bitcast<u32>(a)&8388607u)|1065353216u);
      let t=(m-1.0)/(m+1.0);let x=t*t;
      return fma(1.0,t*${shaderSeries(logs)},f32(e));
    }
    fn toneExp(a:f32)->f32{
      let e=floor(a+.5);let x=a-e;
      return ldexp(${shaderSeries(exps)},i32(e));
    }`;
  // Same f32 checkpoints as the GPU tone block; no half cast inside the block.
  function gain(t,y){
    const a=Math.abs(y);if(a<t.threshold){const u=f(a/t.threshold),k=f(t.toeSlope-1);return f(t.toeGain*f(1+f(f(-k)*u)+f(f(k*u)*u)));}
    const e=f(logExposure(a)-t.logPivot),z=f(t.contrast*e);let hz=z;
    if(z>a0&&z<a9){
      const i=z<=a4?(z<=a2?(z<=a1?0:1):(z<=a3?2:3)):(z<=a6?(z<=a5?4:5):(z<=a7?6:(z<=a8?7:8)));
      const u=f(f(z-anchors[i])/spans[i]),c=t.coefficients[i];
      let v=f(f(c[0]*u)+c[1]);v=f(f(v*u)+c[2]);hz=f(f(v*u)+c[3]);
    }
    // exp2(H-e) avoids overflowing an intermediate exp2(H) that later cancels.
    return expGain(f(hz-e));
  }
  function applyTo(t,r,g,b,out,offset=0){
    const y=f(f(f(Y0*r)+f(Y1*g))+f(Y2*b)),scale=gain(t,y);
    out[offset]=f(r*scale);out[offset+1]=f(g*scale);out[offset+2]=f(b*scale);
    return out;
  }
  function apply(t,r,g,b){
    const y=f(f(f(Y0*r)+f(Y1*g))+f(Y2*b)),scale=gain(t,y);
    return [f(r*scale),f(g*scale),f(b*scale)];
  }
  function bound(tone,maximum){
    if(!tone||maximum===0)return {gain:1,maximum,method:'identity'};
    const cached=boundsCache.get(tone);if(cached?.has(maximum))return cached.get(maximum);
    const ymax=maximum*Y.reduce((s,v)=>s+Math.abs(v),0)*(1+2**-20);
    if(!Number.isFinite(ymax)||ymax>3.4028234663852886e38)throw Object.assign(Error(t('scene.tone.toneLuminanceBoundExceedsF32.error', null, 'Tone luminance bound exceeds f32')),{code:'SCENE_RANGE'});
    const u=Math.min(1,ymax/tone.threshold),k=tone.toeSlope-1,toe=x=>tone.toeGain*(1-k*x+k*x*x);
    let largest=Math.max(toe(0),toe(u),...(u>.5?[toe(.5)]:[]));
    if(ymax>=tone.threshold){
      const low=-16,high=Math.log2(ymax/tone.pivot),c=tone.contrast,at=e=>2**(evaluateH(tone,c*e).value-e);
      largest=Math.max(largest,at(low),at(high));
      for(let i=0;i<9;i++){
        const left=Math.max(low,anchors[i]/c),right=Math.min(high,anchors[i+1]/c);if(right<left)continue;
        const h=anchors[i+1]-anchors[i],a=tone.coefficients[i],ul=(c*left-anchors[i])/h,ur=(c*right-anchors[i])/h;
        const candidates=[ul,ur,...roots(3*a[0],2*a[1],a[2]-h/c).filter(u=>u>=ul&&u<=ur)];
        for(const u of candidates)largest=Math.max(largest,2**(polynomial(a,u)-(anchors[i]+h*u)/c));
      }
      // Extrapolated regions are affine in log-gain; their endpoints suffice.
      for(const e of [-16/c,16/c])if(e>=low&&e<=high)largest=Math.max(largest,at(e));
    }
    // Reserve for f32 log/exp/polynomial rounding, not a sampled safety claim.
    const upper=largest*1.001,result=maximum*upper;
    if(!Number.isFinite(result)||result>3.4028234663852886e38)throw Object.assign(Error(t('scene.tone.toneRgbBoundExceedsF32.error', null, 'Tone RGB bound exceeds f32')),{code:'SCENE_RANGE'});
    const value=Object.freeze({gain:upper,maximum:result,method:'cubic-stationary-endpoints-toe-v1'}),entries=cached||new Map();if(entries.size>=8)entries.delete(entries.keys().next().value);entries.set(maximum,value);boundsCache.set(tone,entries);return value;
  }
  return {model,keys,anchors,Y,shaderMath,defaultPivot,validate,prepare,evaluateH,gain,apply,applyTo,bound,roots};
});
