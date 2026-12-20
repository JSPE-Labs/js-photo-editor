(function(root){
  'use strict';
  const F=typeof module==='object'&&module.exports?require('./scene-film.js'):root.SceneFilm;
  const f=Math.fround;
  function seed(id){
    let h=2166136261;
    for(const c of String(id))h=Math.imul(h^c.charCodeAt(0),16777619);
    return h>>>0;
  }
  function hash(x,y,s){
    let h=Math.imul(x,0x9e3779b9)^Math.imul(y,0x85ebca6b)^s;
    h=Math.imul(h^(h>>>16),0x7feb352d);
    h=Math.imul(h^(h>>>15),0x846ca68b);
    return ((h^(h>>>16))>>>8)/8388608-1;
  }
  const smooth=t=>t*t*(3-2*t);
  function noise(x,y,s){
    const i=Math.floor(x),j=Math.floor(y),a=smooth(x-i),b=smooth(y-j);
    return (1-b)*((1-a)*hash(i,j,s)+a*hash(i+1,j,s))+b*((1-a)*hash(i,j+1,s)+a*hash(i+1,j+1,s));
  }
  const active=s=>!!(s.effects?.grainAmount||s.effects?.vignetteAmount||s.filmStock&&s.filmOpacity!==0);
  // Uniform layout shared with the compute pass. Reference grid is fixed in
  // long-edge units. Never use the current tile size or display zoom as seed.
  function prepare(s,width,height,id){
    if(!active(s))return null;
    const e=s.effects||{},scale=3200/(1+(e.grainSize??25)*.07),mid=(e.vignetteMidpoint??50)/100;
    const feather=.025+.57*(e.vignetteFeather??50)/100;
    const p=new Float32Array(24);
    new Uint32Array(p.buffer).set([width,height,seed(id)]);
    p[3]=1/Math.max(width,height);
    p.set([(e.vignetteAmount||0)/100,mid-feather,mid+feather,(e.grainAmount||0)/100,
      scale,(e.grainRoughness??50)/100,s.filmStock?(s.filmOpacity??100)/100:0,(s.filmGrain||0)/100],4);
    if(p[10])p.set(F.coefficients(s.filmStock),12);
    return {p,width,height,seed:new Uint32Array(p.buffer)[2],stock:p.subarray(12)};
  }
  function pixel(ctx,data,i,x,y){
    const {p,width,height,seed:s,stock}=ctx;
    const u=f((x+.5)/width),v=f((y+.5)/height);
    const gx=f((x+.5)*p[3]),gy=f((y+.5)*p[3]);
    function grain(r,g,b,amount,scale,rough){
      if(!amount)return 0;
      const a=f(gx*scale),b0=f(gy*scale),n=noise(a,b0,s)*(1-rough*.5)+noise(a*2,b0*2,s^12345)*rough*.5;
      const l=Math.max(0,.27411851*r+.87363190*g-.14775041*b);
      return n*amount*.085*(.72*l/((l+.18)*(l+.18)));
    }
    let r=data[i],g=data[i+1],b=data[i+2];
    if(p[10]){
      const c=F.apply(r,g,b,stock),n=grain(c[0],c[1],c[2],p[11],1600,.65);
      r+=(c[0]+n-r)*p[10];g+=(c[1]+n-g)*p[10];b+=(c[2]+n-b)*p[10];
    }
    const t=(Math.hypot(u-.5,v-.5)*Math.SQRT2-p[5])/(p[6]-p[5]);
    const k=2**(p[4]*smooth(Math.min(1,Math.max(0,t)))*2);
    const n=grain(r*k,g*k,b*k,p[7],p[8],p[9]);
    data[i]=r*k+n;data[i+1]=g*k+n;data[i+2]=b*k+n;
  }
  const pair=x=>'vec2f('+f(x)+','+f(x-f(x))+')';
  const shader=`
  struct Effects{size:vec4u,v:vec4f,g:vec4f,stock0:vec4f,stock1:vec4f,stock2:vec4f};
  @group(0) @binding(2) var<uniform> u:Effects;
  ${F.shader}
  fn h(p:vec2u,s:u32)->f32{
    var a=(p.x*0x9e3779b9u)^(p.y*0x85ebca6bu)^s;
    a=(a^(a>>16u))*0x7feb352du;a=(a^(a>>15u))*0x846ca68bu;
    return f32((a^(a>>16u))>>8u)/8388608.-1.;
  }
  // The reference rounds the normalized coordinates but keeps the
  // vignette multiplier and additive grain together until the RGB store.
  fn ease(t:vec2f)->vec2f{return dsMul(dsMul(t,t),dsAdd(ds(3.),-2.*t));}
  fn fade(a:vec2f,b:vec2f,t:vec2f)->vec2f{return dsAdd(a,dsMul(dsAdd(b,-a),t));}
  fn grainNoise(p:vec2f,s:u32)->vec2f{
    let i=vec2u(p);let t=ease(ds(fract(p.x)));
    let a=fade(ds(h(i,s)),ds(h(i+vec2u(1,0),s)),t);
    let b=fade(ds(h(i+vec2u(0,1),s)),ds(h(i+vec2u(1),s)),t);
    return fade(a,b,ease(ds(fract(p.y))));
  }
  fn vignette(xy:vec2f)->vec2f{
    if(u.v.x==0.){return ds(1.);}
    let x=dsSum(dsDiv(ds(xy.x),ds(f32(u.size.x))).x,-.5);
    let y=dsSum(dsDiv(ds(xy.y),ds(f32(u.size.y))).x,-.5);
    let r2=2.*dsAdd(dsMul(x,x),dsMul(y,y));
    let r=sqrt(r2.x);
    var distance=ds(r);
    if(r!=0.){distance=dsSum(r,(fma(-r,r,r2.x)+r2.y)/(2.*r));}
    let t=dsDiv(dsAdd(distance,ds(-u.v.y)),dsSum(u.v.z,-u.v.y));
    if(t.x<=0.){return ds(1.);}
    return dsExp2(dsMul(ds(2.*u.v.x),ease(select(t,ds(1.),t.x>=1.))));
  }
  fn grain(rgb:array<vec2f,3>,at:vec2f,amount:f32,blend:vec2f)->vec2f{
    if(amount==0.){return ds(0.);}
    let l=dsAdd(dsAdd(dsMul(rgb[0],${pair(.27411851)}),dsMul(rgb[1],${pair(.87363190)})),dsMul(rgb[2],${pair(-.14775041)}));
    if(l.x<=0.){return ds(0.);}
    let z=fade(grainNoise(at,u.size.z),grainNoise(at*2.,u.size.z^12345u),blend);
    let white=dsAdd(l,${pair(.18)});
    let gain=dsDiv(dsMul(l,${pair(.085*.72)}),dsMul(white,white));
    return dsMul(dsMul(z,ds(amount)),gain);
  }
  fn finish(inputColor:vec3f,i:u32)->vec3f{
    let xy=vec2f(vec2u(i%u.size.x,i/u.size.x))+vec2f(.5);
    let p=xy*bitcast<f32>(u.size.w);
    var rgb=array(ds(inputColor.r),ds(inputColor.g),ds(inputColor.b));
    if(u.g.z>0.){
      let stock=film(inputColor);
      let n=grain(stock,p*1600.,u.g.w,${pair(.65*.5)});
      for(var c=0u;c<3u;c++){rgb[c]=fade(rgb[c],dsAdd(stock[c],n),ds(u.g.z));}
    }
    let k=vignette(xy);
    for(var c=0u;c<3u;c++){rgb[c]=dsMul(rgb[c],k);}
    let n=grain(rgb,p*u.g.x,u.v.w,ds(u.g.y*.5));
    return vec3f(dsAdd(rgb[0],n).x,dsAdd(rgb[1],n).x,dsAdd(rgb[2],n).x);
  }`;
  root.SceneEffects={active,prepare,pixel,seed,shader};
  if(typeof module==='object'&&module.exports)module.exports=root.SceneEffects;
})(globalThis);
