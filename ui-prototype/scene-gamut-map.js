(function(root,factory){
  const S=typeof module==='object'&&module.exports?require('./scene-color.js'):root.SceneColor;
  const api=factory(S);root.SceneGamutMap=api;if(typeof module==='object'&&module.exports)module.exports=api;
})(globalThis,function(S){
  'use strict';
  const version='scene-sdr-oklch-local-minde-v1',JND=.02,epsilon=.0001,maxIterations=64;
  const fail=(code,message)=>Object.assign(Error(message),{code});
  const inside=v=>v.every(x=>x>=0&&x<=1);
  function finite(v){if(!v.every(Number.isFinite))throw fail('SCENE_MAP_RANGE','Nonfinite gamut mapping intermediate');return v;}
  function prepare({target,matrix,mappingVersion=version}={}){
    if(mappingVersion!==version)throw fail('SCENE_MAP_VERSION','Unknown SDR mapping version');
    if(!['srgb','display-p3','rec2020'].includes(target))throw fail('SCENE_MAP_TARGET','Unsupported SDR mapping target');
    if(!Array.isArray(matrix)||matrix.length!==3||matrix.some(r=>!Array.isArray(r)||r.length!==3||!r.every(Number.isFinite)))throw fail('SCENE_MAP_TARGET','Expected finite DWG to target matrix');
    const forward=matrix.map(r=>Object.freeze(r.slice())),back=S.inverse(forward);
    back.forEach(finite);
    return Object.freeze({target,mappingVersion,matrix:Object.freeze(forward),inverse:Object.freeze(back.map(Object.freeze))});
  }
  // A mapper belongs to one output job. Target matrices come from the encoder;
  // its TRC, quantization and ICC remain outside this linear-light operation.
  function create(prepared){
    const p=prepare(prepared);
    const m00=p.matrix[0][0],m01=p.matrix[0][1],m02=p.matrix[0][2];
    const m10=p.matrix[1][0],m11=p.matrix[1][1],m12=p.matrix[1][2];
    const m20=p.matrix[2][0],m21=p.matrix[2][1],m22=p.matrix[2][2];
    const i00=p.inverse[0][0],i01=p.inverse[0][1],i02=p.inverse[0][2];
    const i10=p.inverse[1][0],i11=p.inverse[1][1],i12=p.inverse[1][2];
    const i20=p.inverse[2][0],i21=p.inverse[2][1],i22=p.inverse[2][2];
    const {toLabInto,fromLabInto}=typeof S.oklab?.createLabTransforms==='function'
      ? S.oklab.createLabTransforms()
      : {
          toLabInto(r,g,b,out,offset=0){
            const v=S.oklab.toLab([r,g,b]);
            out[offset]=v[0];out[offset+1]=v[1];out[offset+2]=v[2];
          },
          fromLabInto(L,a,b,out,offset=0){
            const v=S.oklab.fromLab([L,a,b]);
            out[offset]=v[0];out[offset+1]=v[1];out[offset+2]=v[2];
          },
        };
    const lab=new Float32Array(3),other=new Float32Array(3),dwg=new Float32Array(3);
    function errorOf(cL,cA,cB,c0,c1,c2){
      const w0=i00*c0+i01*c1+i02*c2,w1=i10*c0+i11*c1+i12*c2,w2=i20*c0+i21*c1+i22*c2;
      if(!Number.isFinite(w0)||!Number.isFinite(w1)||!Number.isFinite(w2))throw fail('SCENE_MAP_RANGE','Nonfinite gamut mapping intermediate');
      toLabInto(w0,w1,w2,other,0);
      const o0=other[0],o1=other[1],o2=other[2];
      if(!Number.isFinite(o0)||!Number.isFinite(o1)||!Number.isFinite(o2))throw fail('SCENE_MAP_RANGE','Nonfinite gamut mapping intermediate');
      return Math.hypot(o0-cL,o1-cA,o2-cB);
    }
    function apply(input,at,output,to,trace){
      const r=input[at],g=input[at+1],b=input[at+2],alpha=input[at+3];
      if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)||!Number.isFinite(alpha)||alpha<0||alpha>1)throw fail('NONFINITE_SCENE','Invalid scene RGB/alpha');
      let d0=m00*r+m01*g+m02*b,d1=m10*r+m11*g+m12*b,d2=m20*r+m21*g+m22*b;
      // Product bypass precedes Oklab conversion, preserving exact Clip input.
      if(d0>=0&&d0<=1&&d1>=0&&d1<=1&&d2>=0&&d2<=1){
        output[to]=d0;output[to+1]=d1;output[to+2]=d2;output[to+3]=alpha;
        if(trace)trace({reason:'in-gamut',iterations:0});
        return output;
      }
      if(!Number.isFinite(d0)||!Number.isFinite(d1)||!Number.isFinite(d2))throw fail('SCENE_MAP_RANGE','Nonfinite gamut mapping intermediate');
      toLabInto(r,g,b,lab,0);
      const L=lab[0],la=lab[1],lb=lab[2];
      if(!Number.isFinite(L)||!Number.isFinite(la)||!Number.isFinite(lb))throw fail('SCENE_MAP_RANGE','Nonfinite gamut mapping intermediate');
      if(L>=1){output[to]=1;output[to+1]=1;output[to+2]=1;output[to+3]=alpha;if(trace)trace({reason:'white',iterations:0});return output;}
      if(L<=0){output[to]=0;output[to+1]=0;output[to+2]=0;output[to+3]=alpha;if(trace)trace({reason:'black',iterations:0});return output;}
      const C=Math.hypot(la,lb),ua=C?la/C:0,ub=C?lb/C:0;
      let curA=la,curB=lb;
      fromLabInto(L,curA,curB,dwg,0);
      let s0=dwg[0],s1=dwg[1],s2=dwg[2];
      if(!Number.isFinite(s0)||!Number.isFinite(s1)||!Number.isFinite(s2))throw fail('SCENE_MAP_RANGE','Nonfinite gamut mapping intermediate');
      d0=m00*s0+m01*s1+m02*s2;d1=m10*s0+m11*s1+m12*s2;d2=m20*s0+m21*s1+m22*s2;
      if(!Number.isFinite(d0)||!Number.isFinite(d1)||!Number.isFinite(d2))throw fail('SCENE_MAP_RANGE','Nonfinite gamut mapping intermediate');
      let c0=d0<0?0:d0>1?1:d0,c1=d1<0?0:d1>1?1:d1,c2=d2<0?0:d2>1?1:d2;
      let E=errorOf(L,curA,curB,c0,c1,c2);
      if(trace)trace({iteration:0,L,C,a:curA,b:curB,E,minInGamut:true});
      if(E<JND){output[to]=c0;output[to+1]=c1;output[to+2]=c2;output[to+3]=alpha;if(trace)trace({reason:'initial-jnd',iterations:0});return output;}
      let min=0,max=C,minInGamut=true,iterations=0;
      while(max-min>epsilon){
        if(iterations>=maxIterations)throw fail('SCENE_MAP_CONVERGENCE','SDR mapping exceeded iteration limit');
        const chroma=(min+max)/2;
        if(chroma===min||chroma===max)throw fail('SCENE_MAP_CONVERGENCE','SDR mapping midpoint stagnated');
        iterations++;curA=chroma*ua;curB=chroma*ub;
        fromLabInto(L,curA,curB,dwg,0);
        s0=dwg[0];s1=dwg[1];s2=dwg[2];
        if(!Number.isFinite(s0)||!Number.isFinite(s1)||!Number.isFinite(s2))throw fail('SCENE_MAP_RANGE','Nonfinite gamut mapping intermediate');
        d0=m00*s0+m01*s1+m02*s2;d1=m10*s0+m11*s1+m12*s2;d2=m20*s0+m21*s1+m22*s2;
        if(!Number.isFinite(d0)||!Number.isFinite(d1)||!Number.isFinite(d2))throw fail('SCENE_MAP_RANGE','Nonfinite gamut mapping intermediate');
        if(minInGamut&&d0>=0&&d0<=1&&d1>=0&&d1<=1&&d2>=0&&d2<=1){min=chroma;if(trace)trace({iteration:iterations,L,C:chroma,inGamut:true,min,max,minInGamut});continue;}
        c0=d0<0?0:d0>1?1:d0;c1=d1<0?0:d1>1?1:d1;c2=d2<0?0:d2>1?1:d2;
        E=errorOf(L,curA,curB,c0,c1,c2);
        if(trace)trace({iteration:iterations,L,C:chroma,a:curA,b:curB,E,min,max,minInGamut});
        if(E<JND){
          if(JND-E<epsilon){output[to]=c0;output[to+1]=c1;output[to+2]=c2;output[to+3]=alpha;if(trace)trace({reason:'jnd',iterations});return output;}
          minInGamut=false;min=chroma;
        }else max=chroma;
      }
      output[to]=c0;output[to+1]=c1;output[to+2]=c2;output[to+3]=alpha;
      if(trace)trace({reason:'chroma-epsilon',iterations});
      return output;
    }
    return Object.freeze({apply,mappingVersion:version,target:p.target});
  }
  return Object.freeze({version,JND,epsilon,maxIterations,prepare,create});
});
