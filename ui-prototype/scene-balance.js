(function(root,factory){
  const api=factory();root.SceneBalance=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(globalThis,function(){
  'use strict';
  const model='scene-cat16-relative-v1',keys=Object.freeze(['temperature','tint']);
  const cat=[[.401288,.650173,-.051461],[-.250268,1.204414,.045854],[-.002079,.048952,.953127]];
  const x0=.3127,y0=.3290,d0=-2*x0+12*y0+3,u0=4*x0/d0,v0=9*y0/d0;
  const white=Object.freeze([x0/y0,1,(1-x0-y0)/y0]),f=Math.fround;
  const fail=message=>Object.assign(Error(message),{code:'SCENE_BALANCE_INVALID'});
  function validate(settings){
    if(settings.balanceModel!==undefined&&settings.balanceModel!==model)throw fail('Unknown scene balance model');
    for(const key of keys)if(settings[key]!==undefined&&(!Number.isFinite(settings[key])||Math.abs(settings[key])>100*(settings[Symbol.for('jspe.scene.effectScale')]||1)))throw fail('Invalid '+key);
    return !!(settings.temperature||settings.tint);
  }
  // Inject fixed colour-space math once; this module never imports SceneColor.
  function create({dwg,inverse,multiply,transform}){
    const invCat=inverse(cat),invDwg=inverse(dwg),cones=transform(white,cat),cache=new Map();
    function prepare(settings){
      if(!validate(settings))return null;
      const temperature=settings.temperature??0,tint=settings.tint??0,key=temperature+':'+tint;
      if(cache.has(key)){const value=cache.get(key);cache.delete(key);cache.set(key,value);return value;}
      const u=u0+.015*temperature/100+.0125*tint/100,v=v0+.025*temperature/100-.0075*tint/100,d=6*u-16*v+12;
      const x=9*u/d,y=4*v/d,target=[x/y,1,(1-x-y)/y],ratios=transform(target,cat).map((v,i)=>v/cones[i]);
      if(!(d>0&&y>0&&x>0&&x+y<1)||!target.every(Number.isFinite)||!ratios.every(v=>Number.isFinite(v)&&v>0))throw fail('Invalid target white/cone ratio');
      const xyz=multiply(invCat,cat.map((row,i)=>row.map(v=>v*ratios[i])));
      const matrix=multiply(multiply(invDwg,xyz),dwg).map(row=>Object.freeze(row.map(f)));
      const norm=Math.max(...matrix.map(row=>row.reduce((n,v)=>n+Math.abs(v),0)));
      const value=Object.freeze({model,matrix:Object.freeze(matrix),norm,target:Object.freeze(target),ratios:Object.freeze(ratios)});
      if(cache.size>=64)cache.delete(cache.keys().next().value);cache.set(key,value);return value;
    }
    // prepare() maps D65 to a target. To undo a measured illuminant, the
    // target must use the reciprocal cone gains, up to a common Y scale.
    function correctionTarget(xyz){
      const measured=transform(xyz,cat);
      if(!measured.every(v=>v>0&&Number.isFinite(v)))return null;
      return transform(cones.map((v,i)=>v*v/measured[i]),invCat);
    }
    return {model,keys,white,validate,prepare,apply,bound,correctionTarget};
  }
  function apply(balance,r,g,b){
    return balance.matrix.map(row=>f(f(f(row[0]*r)+f(row[1]*g))+f(row[2]*b)));
  }
  function bound(balance,maximum){
    if(!Number.isFinite(maximum)||maximum<0)throw fail('Invalid input maximum');
    // Covers three f32 products and two adds, including coefficient quantization.
    const result=maximum*balance.norm*(1+2**-20);
    if(!Number.isFinite(result)||result>3.4028234663852886e38)throw Object.assign(Error('Balance RGB bound exceeds f32'),{code:'SCENE_RANGE'});
    return {maximum:result,norm:balance.norm,method:'matrix-infinity-norm-v1'};
  }
  return {create};
});
