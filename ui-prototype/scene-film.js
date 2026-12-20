(function(root){
  'use strict';
  // contrast, saturation, density, red/blue crosstalk, shadow and highlight tints, mono
  const stocks=Object.freeze({
    'portra-400':[.94,.88,1.045,.025,.012, .004,.001,.006, .044,.012,-.038,0],
    'portra-160':[.90,.82,1.02,.04,.02, .005,.004,.003, .02,.008,-.02,0],
    'gold-200':[1.08,1.1,1.05,.048,-.01, .008,.005,.001, .09,.042,-.095,0],
    'ektar-100':[1.16,1.24,.99,-.035,.012, .001,.002,.006, .065,-.02,-.02,0],
    'velvia-50':[1.26,1.34,.945,-.05,-.045, 0,.001,.003, .028,.035,.01,0],
    'provia-100f':[1.13,1.06,.99,-.015,-.01, .001,.002,.004, -.025,.005,.038,0],
    'classic-chrome':[1.09,.7,.97,.06,.08, .003,.009,.013, .04,.008,-.06,0],
    'tri-x-400':[1.27,0,1.03,.035,0, .003,.003,.003, 0,0,0,1],
    'hp5-plus':[1.06,0,1.04,-.025,.015, .009,.009,.009, 0,0,0,1],
    'cinestill-800t':[1.12,.96,.98,.08,-.06, .001,.008,.02, .065,.003,-.04,0]
  });
  function apply(r,g,b,p){
    const y=(.27411851+p[3])*r+(.87363190-p[3]-p[4])*g+(-.14775041+p[4])*b;
    const t=Math.max(y,0)/(Math.max(y,0)+.18),gain=p[2]*(1+p[0]*(2*t-1));
    const cross=p[11],sat=p[1],shadow=(1-t)**2;
    const channel=(v,c)=>gain*(y+sat*(v-y))+p[5+c]*shadow+p[8+c]*t*y;
    return [channel(r+cross*p[3]*(g-r),0),channel(g,1),channel(b+cross*p[4]*(g-b),2)];
  }
  function coefficients(stock){
    const a=stocks[stock];
    if(!Array.isArray(a))throw Error('Unknown film stock: '+stock);
    const p=a.slice();p[0]-=1;p[11]=1-p[11];return p;
  }
  // The CPU does not store intermediate f32 RGB between stock, grain and
  // opacity. Carry the residual through those operations for bright grades.
  const pair=x=>'vec2f('+Math.fround(x)+','+Math.fround(x-Math.fround(x))+')';
  const shader=`
    fn film(rgb:vec3f)->array<vec2f,3>{
      let a=u.stock0;let b=u.stock1;let c=u.stock2;
      let red=dsAdd(${pair(.27411851)},ds(a.w));
      let green=dsAdd(${pair(.87363190)},-dsSum(a.w,b.x));
      let blue=dsAdd(${pair(-.14775041)},ds(b.x));
      let y=dsAdd(dsAdd(dsMul(red,ds(rgb.r)),dsMul(green,ds(rgb.g))),dsMul(blue,ds(rgb.b)));
      var t=ds(0.);
      if(y.x>0.){t=dsDiv(y,dsAdd(y,${pair(.18)}));}
      let gain=dsMul(ds(a.z),dsAdd(ds(1.),dsMul(ds(a.x),dsAdd(2.*t,ds(-1.)))));
      let falloff=dsAdd(ds(1.),-t);
      let shadow=dsMul(falloff,falloff);let highlight=dsMul(t,y);
      let cross=c.w*vec3f(a.w,0.,b.x);
      var channels:array<vec2f,3>;
      for(var k=0u;k<3u;k++){
        let v=dsAdd(ds(rgb[k]),dsMul(ds(cross[k]),dsSum(rgb.g,-rgb[k])));
        let base=dsMul(gain,dsAdd(y,dsMul(ds(a.y),dsAdd(v,-y))));
        channels[k]=dsAdd(dsAdd(base,dsMul(ds(b[k+1u]),shadow)),dsMul(ds(c[k]),highlight));
      }
      return channels;
    }`;
  root.SceneFilm={stocks,coefficients,apply,shader};
  if(typeof module==='object'&&module.exports)module.exports=root.SceneFilm;
})(globalThis);
