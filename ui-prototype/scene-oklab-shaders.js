(function(root){
  // High + residual pairs keep the final f32 rounding independent of the
  // driver's native atan2/sin/cos approximations. No f64 feature is needed.
  const pair=x=>'vec2f('+Math.fround(x)+','+Math.fround(x-Math.fround(x))+')';
  const series=(values,x)=>values.reduceRight((p,c)=>'dsAdd('+pair(c)+',dsMul('+x+','+p+'))','vec2f(0)');
  const factorial=n=>n<2?1:n*factorial(n-1);
  const coeff=(n,fn)=>Array.from({length:n},(_,i)=>fn(i));
  const pairs=`
  fn ds(x:f32)->vec2f{return vec2f(x,0);}
  fn dsSum(a:f32,b:f32)->vec2f{let h=a+b;let t=h-a;return vec2f(h,(a-(h-t))+(b-t));}
  fn dsAdd(a:vec2f,b:vec2f)->vec2f{let ab=dsSum(a.x,b.x);return dsSum(ab.x,ab.y+(a.y+b.y));}
  fn dsMul(a:vec2f,b:vec2f)->vec2f{
    let h=a.x*b.x;return dsSum(h,fma(a.x,b.x,-h)+fma(a.x,b.y,a.y*b.x));
  }
  fn dsDiv(a:vec2f,b:vec2f)->vec2f{
    let h=a.x/b.x;return dsSum(h,(fma(-h,b.x,a.x)+fma(-h,b.y,a.y))/b.x);
  }`;
  // Range reduction confines the series to |t| <= .172 (log) and
  // |x| <= ln(2)/2 (exp). Round only at the CPU's encoded and output stores.
  root.SceneDetailMath=`${pairs}
    fn dsExp2(x:vec2f)->vec2f{
      let n=round(x.x);let r=dsMul(dsAdd(x,ds(-n)),${pair(Math.LN2)});
      let p=${series(coeff(13,i=>1/factorial(i)),'r')};
      return ldexp(p,vec2i(i32(n)));
    }
    fn detailLog(x:f32)->f32{
      let a=dsAdd(ds(1.),dsMul(ds(abs(x)),${pair(1/.18)}));
      let split=frexp(a.x);let n=split.exp-select(1,0,split.fract>.70710678);
      let m=ldexp(a,vec2i(-n));
      let t=dsDiv(dsAdd(m,ds(-1.)),dsAdd(m,ds(1.)));
      let t2=dsMul(t,t);
      let v=dsMul(t,${series(coeff(9,i=>2/Math.LN2/(2*i+1)),'t2')});
      // Keep the direction of a discarded residual if the low sum rounds
      // to exactly half an ULP of the result (round to odd before adding).
      let h=dsSum(f32(n),v.x);let l=dsSum(h.y,v.y);
      let bits=bitcast<i32>(l.x);
      let step=select(-1,1,(l.x>0.)==(l.y>0.));
      let odd=select(l.x,bitcast<f32>(bits+step),l.y!=0.&&(bits&1)==0);
      return sign(x)*(h.x+odd);
    }
    fn detailExp(x:f32)->f32{
      let e=dsAdd(dsExp2(ds(abs(x))),ds(-1.));
      return sign(x)*dsMul(e,${pair(.18)}).x;
    }`;
  // The leading terms need a residual to round at the CPU checkpoints.
  // On the reduced intervals the remaining tail contributes < 2e-7, so
  // plain f32 Horner steps suffice there and keep shader compilation small.
  function polynomial(values,x,split){
    const tail=values.slice(split).reduceRight((p,c)=>`fma(${x}.x,${p},${Math.fround(c)})`);
    return values.slice(0,split).reduceRight((p,c)=>`cvMad(${x},${p},${pair(c)})`,`ds(${tail})`);
  }
  root.SceneCurveMath=`${pairs}
    fn cvMad(x:vec2f,a:vec2f,b:vec2f)->vec2f{
      let p=x.x*a.x;
      let e=fma(x.x,a.x,-p)+fma(x.x,a.y,fma(x.y,a.x,b.y));
      let s=b.x+p;
      return vec2f(s,((b.x-s)+p)+e);
    }
    fn cvExp2(x:f32)->vec2f{
      let n=round(x);let r=ds(x-n);
      let p=${polynomial(coeff(13,i=>Math.LN2**i/factorial(i)),'r',7)};
      return ldexp(dsSum(p.x,p.y),vec2i(i32(n)));
    }
    fn cvLog2(x:f32)->f32{
      let split=frexp(x);let n=split.exp-select(1,0,split.fract>.70710678);
      let m=ldexp(x,-n);
      let t=dsDiv(ds(m-1.),dsSum(m,1.));let t2=dsMul(t,t);
      let p=${polynomial(coeff(9,i=>2/Math.LN2/(2*i+1)),'t2',5)};
      return dsAdd(ds(f32(n)),dsMul(t,p)).x;
    }`;
  root.SceneOklabShaders=`
  ${root.SceneCurveMath}
  fn okHue(y:f32,x:f32)->f32{
    // Reduce to within pi/8 of the nearest octant before the atan series.
    let a=abs(x);let b=abs(y);
    let small=min(a,b);let large=max(a,b);
    let shifted=small>large*.41421356;
    var t:vec2f;
    if(shifted){t=dsDiv(dsSum(small,-large),dsSum(small,large));}
    else{t=dsDiv(ds(small),ds(large));}
    let t2=dsMul(t,t);
    var h=dsMul(t,${series(coeff(16,i=>(-1)**i/(2*i+1)),'t2')});
    if(shifted){h=dsAdd(${pair(Math.PI/4)},h);}
    if(b>a){h=dsAdd(${pair(Math.PI/2)},-h);}
    if(x<0.){h=dsAdd(${pair(Math.PI)},-h);}
    let turns=dsMul(h,${pair(1/Math.fround(2*Math.PI))}).x;
    return fract(select(turns,-turns,y<0.));
  }
  fn okDirection(angle:f32)->vec2f{
    let quadrant=round(angle*.63661977237);
    let t=dsAdd(ds(angle),dsMul(ds(-quadrant),${pair(Math.PI/2)}));
    let t2=dsMul(t,t);
    let c=${series(coeff(8,i=>(-1)**i/factorial(2*i)),'t2')}.x;
    let s=dsMul(t,${series(coeff(8,i=>(-1)**i/factorial(2*i+1)),'t2')}).x;
    switch(u32(i32(quadrant))&3u){
      case 1u:{return vec2f(-s,c);}case 2u:{return vec2f(-c,-s);}
      case 3u:{return vec2f(s,-c);}default:{return vec2f(c,s);}
    }
  }
  @group(0) @binding(4) var<storage,read> okData:array<vec4f>;
  fn okRoot(v:f32)->f32{return sign(v)*pow(abs(v),1.0/3.0);}
  fn okTwoSum(a:f32,b:f32)->vec2f{let hi=a+b;let v=hi-a;return vec2f(hi,(a-(hi-v))+(b-v));}
  fn okPreciseDot(row:vec3f,v:vec3f)->vec2f{
    let p=row*v;let e=fma(row,v,-p);let ab=okTwoSum(p.x,p.y);let abc=okTwoSum(ab.x,p.z);
    let low=(((e.x+e.y)+e.z)+ab.y)+abc.y;return okTwoSum(abc.x,low);
  }
  fn okPreciseRoot(pair:vec2f)->vec2f{
    if(pair.x==0){return vec2f(okRoot(pair.y),0);}
    let approx=okRoot(pair.x);let sq=approx*approx;
    let root=approx+(fma(-sq,approx,pair.x)-fma(approx,approx,-sq)*approx)/(3.*sq);
    let square=root*root;let squareError=fma(root,root,-square);let cube=square*root;
    let cubeError=fma(square,root,-cube)+squareError*root;let residual=(pair.x-cube)+(pair.y-cubeError);
    return vec2f(root,okDiv(residual,3.0*square));
  }
  fn okToLab(rgb:vec3f)->vec3f{return okToLabPair(rgb,vec3f(0.));}
  fn okToLabPair(rgb:vec3f,residual:vec3f)->vec3f{
    var high:vec3f;var low:vec3f;
    for(var i=0u;i<3u;i++){let row=okData[1u+i].xyz;var sum=okPreciseDot(row,rgb);
      if(any(residual!=vec3f(0.))){sum=dsAdd(sum,okPreciseDot(row,residual));}
      let pair=okPreciseRoot(sum);high[i]=pair.x;low[i]=pair.y;}
    var lab:vec3f;for(var i=0u;i<3u;i++){let row=okData[4u+i].xyz;let sum=okPreciseDot(row,high);let correction=fma(row.x,low.x,fma(row.y,low.y,row.z*low.z));lab[i]=sum.x+(sum.y+correction);}return lab;
  }
  fn okPreciseCube(pair:vec2f)->vec2f{
    let hi=pair.x;let lo=pair.y;let square=hi*hi;let squareError=fma(hi,hi,-square);let cube=square*hi;let cubeError=fma(square,hi,-cube)+squareError*hi;
    let correction=(3.0*square)*lo+((3.0*hi)*(lo*lo)+(lo*lo)*lo);return okTwoSum(cube,cubeError+correction);
  }
  fn okFromLab(lab:vec3f)->vec3f{
    var high:vec3f;var low:vec3f;for(var i=0u;i<3u;i++){let pair=okPreciseCube(okPreciseDot(okData[7u+i].xyz,lab));high[i]=pair.x;low[i]=pair.y;}
    var rgb:vec3f;for(var i=0u;i<3u;i++){let row=okData[10u+i].xyz;let sum=okPreciseDot(row,high);let correction=fma(row.x,low.x,fma(row.y,low.y,row.z*low.z));rgb[i]=sum.x+(sum.y+correction);}return rgb;
  }
  fn okDiv(a:f32,b:f32)->f32{return dsDiv(ds(a),ds(b)).x;}
  fn okHypot(a:f32,b:f32)->f32{
    let scale=max(abs(a),abs(b));if(scale==0){return 0;}
    let x=okDiv(min(abs(a),abs(b)),scale);
    let n=fma(1.,x*x,1.);let r=sqrt(n);
    return scale*(r+fma(-r,r,n)/(2.*r));
  }
  fn okFraction(a:f32,b:f32)->f32{if(a==0){return 0;}if(a>=b){return okDiv(1.,1.+okDiv(b,a));}let t=okDiv(a,b);return okDiv(t,1.+t);}
  fn okSmooth(a:f32,b:f32,x:f32)->f32{let t=clamp(okDiv(x-a,b-a),0.0,1.0);return t*t*(3.0-2.0*t);}
  fn okCoordinates(L:f32,C:f32)->vec3f{
    let radius=max(abs(L),.02);var gate=0.0;if(C!=0){let delta=dsAdd(ds(okDiv(C,radius)),${pair(-.01)}).x;
      let t=clamp(dsMul(ds(delta),${pair(1/Math.fround(.04-.01))}).x,0.,1.);
      gate=t*t*(3.-2.*t);}
    return vec3f(okFraction(C,.25*radius),okFraction(abs(L),.5646216173286172),gate);
  }
  fn okCurve(k:u32,u:f32)->f32{
    let start=29u+k*64u;let head=okData[start];let slopes=okData[start+1u];
    if(u<=0){return head.y+slopes.x*u;}if(u>=1){return head.z+slopes.y*(u-1.0);}
    var i=0u;while(i+1u<u32(head.x)&&u>okData[start+2u+(i+1u)*2u].x){i++;}
    let a=okData[start+2u+i*2u];let b=okData[start+3u+i*2u];let v=okDiv(u-a.x,a.y);
    // SceneCurves.sample rounds the first two products separately and
    // performs the final multiply-add before its last Math.fround.
    let p=a.z*v+a.w;
    let q=p*v+b.x;
    return clamp(fma(q,v,b.y),0.0,1.0);
  }
  struct OkStage{lch:vec3f,ab:vec2f,dh:f32,wheelX:f32,inputGate:f32};
  fn okStage(rgb:vec3f)->OkStage{return okStageFlags(okToLab(rgb),1023u);}
  fn okStageFlags(lab:vec3f,flags:u32)->OkStage{
    let C=okHypot(lab.y,lab.z);var h=0.0;if(C!=0){h=okHue(lab.z,lab.y);}
    let c=okCoordinates(lab.x,C);let settings=okData[0];
    var dh=0.;
    if((flags&1u)!=0u){dh=c.z*(okCurve(0u,h)-.5)/okData[29].w;}
    var global=1.0;if((flags&128u)!=0u){global=(1.0+settings.x)*(1.0+settings.y*(1.0-c.x));}
    var gain=1.;var de=0.;
    if((flags&2u)!=0u){gain=1.+2.*c.z*(okCurve(1u,h)-.5);}
    if((flags&4u)!=0u){de=2.*c.z*(okCurve(2u,h)-.5);}
    if((flags&8u)!=0u){gain*=2.*okCurve(3u,c.y);}
    if((flags&16u)!=0u){gain*=2.*okCurve(4u,c.x);}
    if((flags&32u)!=0u){de+=2.*(okCurve(5u,c.x)-.5);}
    var light=lab.x;
    if(de!=0.){
      let third=${pair(1/3)};
      light*=cvExp2(fma(de,third.x,de*third.y)).x;
    }
    return OkStage(vec3f(light,C*global*gain,fract(h+dh)),lab.yz*global*gain,dh,c.y,c.z);
  }
  fn okWheels(lab:vec3f,x:f32)->vec3f{
    var sums=vec3f(0);var studio=vec2f(0);
    for(var i=0u;i<6u;i++){
      let params=okData[413u+i*3u];let options=okData[415u+i*3u];
      if(params.w==0||options.y==1.0){continue;}let edges=okData[414u+i*3u];let balance=options.x;var weight=0.0;
      if(i==0u){weight=1.0+.5*balance*(2.0*x-1.0);}else if(i==1u||i==4u){weight=1.0-okSmooth(edges.x,edges.y,x);}else if(i==2u){weight=okSmooth(edges.x,edges.y,x)*(1.0-okSmooth(edges.z,edges.w,x));}else{weight=okSmooth(edges.x,edges.y,x);}
      weight*=params.w;
      if(options.y==2.0){
        let effective=2.0*weight;
        sums.x+=2.0*effective*params.z;
        studio+=effective*params.xy;
      }else{sums+=weight*vec3f(params.z,params.x,params.y);}
    }
    let light=abs(lab.x);
    var tint=.08*light*sums.yz;
    if(any(studio!=vec2f(0))){tint+=.26*(light/(light+.18))*studio;}
    return vec3f(lab.x*exp2(sums.x/3.0),lab.yz+tint);
  }
  fn okHasRGB()->bool{for(var i=0u;i<6u;i++){if(okData[413u+i*3u].w!=0.0&&okData[415u+i*3u].y==1.0){return true;}}return false;}
  fn okRGBOffsets(x:f32)->vec3f{
    var delta=vec3f(0);for(var i=0u;i<6u;i++){
      let params=okData[413u+i*3u];let options=okData[415u+i*3u];if(params.w==0||options.y!=1.0){continue;}let edges=okData[414u+i*3u];var weight=0.0;
      if(i==0u){weight=1.0+.5*options.x*(2.0*x-1.0);}else if(i==1u||i==4u){weight=1.0-okSmooth(edges.x,edges.y,x);}else if(i==2u){weight=okSmooth(edges.x,edges.y,x)*(1.0-okSmooth(edges.z,edges.w,x));}else{weight=okSmooth(edges.x,edges.y,x);}
      delta+=(weight*params.w)*params.xyz;
    }return delta;
  }
  fn okVectorNodes(lab:vec3f)->vec3f{
    let count=u32(okData[431u].x);
    if(count==0u){return lab;}
    let C=okHypot(lab.y,lab.z);
    if(C==0.0){return lab;}
    let rho=max(abs(lab.x),.02);
    let xS=okFraction(C,.25*rho);
    let minXS=${Math.fround(4/29)};
    if(xS<minXS){return lab;}
    let G=okSmooth(minXS,${Math.fround(8/29)},xS);
    if(G==0.0){return lab;}
    let h=okHue(lab.z,lab.y);
    var sumK=0.0;var sumH=0.0;var sumS=0.0;var sumL=0.0;
    for(var i=0u;i<count;i++){
      let p0=okData[432u+i*2u];
      let p1=okData[433u+i*2u];
      let d=abs(h-p0.x);
      let dh=min(d,1.0-d);
      let th=dh*p0.z;
      let ts=abs(xS-p0.y)*p0.w;
      var ph=0.0;if(th<1.0){let qh=1.0-th*th;ph=qh*qh;}
      var ps=0.0;if(ts<1.0){let qs=1.0-ts*ts;ps=qs*qs;}
      let K=ph*ps;
      sumK+=K;sumH+=K*p1.x;sumS+=K*p1.y;sumL+=K*p1.z;
    }
    if(sumK==0.0){return lab;}
    let scaleW=okDiv(G,max(1.0,sumK));
    let theta=clamp(sumH*scaleW,-1.0,1.0);
    let sigma=clamp(sumS*scaleW,-8.0,3.0);
    let e=clamp(sumL*scaleW,-6.0,6.0);
    let e6=okDiv(e,6.0);
    let psi=clamp((e6*e6)*okSmooth(0.25,0.75,xS),0.0,1.0);
    let e3=okDiv(e,3.0);
    let lGain=clamp(cvExp2(e3).x,0.25,4.0);
    let cGain=clamp(cvExp2((e3+sigma)-psi).x,0.00390625,16.0);
    let Lout=lab.x*lGain;
    var ab:vec2f;
    if(theta==0.0){
      ab=lab.yz*cGain;
    }else{
      let dir=okDirection(theta*6.283185307179586);
      let cosT=clamp(dir.x,-1.0,1.0);
      let sinT=clamp(dir.y,-1.0,1.0);
      let ra=(lab.y*cosT)-(lab.z*sinT);
      let rb=(lab.y*sinT)+(lab.z*cosT);
      ab=vec2f(ra*cGain,rb*cGain);
    }
    return vec3f(Lout,ab);
  }
  fn okApply(rgb:vec3f,overlay:f32)->vec3f{return okApplyFlags(rgb,overlay,1023u);}
  fn okApplyFlags(rgb:vec3f,overlay:f32,flags:u32)->vec3f{return okApplyLab(rgb,okToLab(rgb),overlay,flags);}
  fn okApplyLab(rgb:vec3f,inputLab:vec3f,overlay:f32,flags:u32)->vec3f{
    let wheels=(flags&256u)!=0u&&okData[0].w>0.0;
    if(wheels&&okData[0].z==0.0&&overlay<0.0){var legacy=false;for(var i=0u;i<6u;i++){if(okData[413u+i*3u].w!=0.0&&okData[415u+i*3u].y!=1.0){legacy=true;}}if(!legacy){return rgb+okRGBOffsets(okFraction(abs(inputLab.x),.5646216173286172));}}
    let prepared=okStageFlags(inputLab,flags);let stage=prepared.lch;
    var adjustments=vec3f(0);
    if(overlay>=0.0||(flags&64u)!=0u){
      let coords=okCoordinates(stage.x,stage.y);var weights:array<f32,8>;var total=0.0;
      for(var i=0u;i<8u;i++){
        let band=okData[13u+i*2u];let options=okData[14u+i*2u];let d=abs(stage.z*360.0-band.x);let distance=min(d,360.0-d);
        weights[i]=options.y*(1.0-okSmooth(.35*options.x,options.x,distance))*select(coords.z,prepared.inputGate,okData[0].x == -1.0);total+=weights[i];
      }
      let denominator=max(1.0,total);
      if(overlay>=0.0){return vec3f(weights[u32(overlay)]/denominator);}
      for(var i=0u;i<8u;i++){adjustments+=weights[i]*okData[13u+i*2u].yzw;}
      adjustments/=denominator;
    }
    let h=fract(stage.z+adjustments.x/6.0);let C=stage.y*(1.0+adjustments.y);let L=stage.x*exp2(adjustments.z/3.0);
    let angle=h*6.283185307179586;var ab=prepared.ab*(1.0+adjustments.y);
    if(prepared.dh!=0.0||adjustments.x!=0.0){ab=C*okDirection(angle);}
    var lab=vec3f(L,ab);if(wheels){lab=okWheels(lab,prepared.wheelX);}if((flags&512u)!=0u&&!(okData[0].x == -1.0 && okData[0].w == 0.0)){lab=okVectorNodes(lab);}var result=okFromLab(lab);if(wheels&&okHasRGB()){result+=okRGBOffsets(prepared.wheelX);}
    if(okData[0].x == -1.0 && okData[0].w == 0.0){return result.ggg;}
    return result;
  }`;
})(globalThis);
