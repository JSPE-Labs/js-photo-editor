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
    const p=prepare(prepared),source=[0,0,0],direct=[0,0,0],current=[0,0,0],clipped=[0,0,0];
    function transform(rgb,m,out){for(let k=0;k<3;k++)out[k]=m[k][0]*rgb[0]+m[k][1]*rgb[1]+m[k][2]*rgb[2];return finite(out);}
    function clip(rgb){for(let k=0;k<3;k++)clipped[k]=Math.max(0,Math.min(1,rgb[k]));}
    function error(lab){const dwg=transform(clipped,p.inverse,source),other=finite(S.oklab.toLab(dwg));return Math.hypot(other[0]-lab[0],other[1]-lab[1],other[2]-lab[2]);}
    function finish(rgb,alpha,output,to,trace,reason,iterations){for(let k=0;k<3;k++)output[to+k]=rgb[k];output[to+3]=alpha;if(trace)trace({reason,iterations});return output;}
    function apply(input,at,output,to,trace){
      const r=input[at],g=input[at+1],b=input[at+2],alpha=input[at+3];
      if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)||!Number.isFinite(alpha)||alpha<0||alpha>1)throw fail('NONFINITE_SCENE','Invalid scene RGB/alpha');
      source[0]=r;source[1]=g;source[2]=b;transform(source,p.matrix,direct);
      // Product bypass precedes Oklab conversion, preserving exact Clip input.
      if(inside(direct))return finish(direct,alpha,output,to,trace,'in-gamut',0);
      const lab=finite(S.oklab.toLab(source)),L=lab[0],C=Math.hypot(lab[1],lab[2]);
      if(L>=1){clipped.fill(1);return finish(clipped,alpha,output,to,trace,'white',0);}
      if(L<=0){clipped.fill(0);return finish(clipped,alpha,output,to,trace,'black',0);}
      const ua=C?lab[1]/C:0,ub=C?lab[2]/C:0;
      current[0]=L;current[1]=lab[1];current[2]=lab[2];
      transform(finite(S.oklab.fromLab(current)),p.matrix,direct);clip(direct);
      let E=error(current);
      if(trace)trace({iteration:0,L,C,a:current[1],b:current[2],E,minInGamut:true});
      if(E<JND)return finish(clipped,alpha,output,to,trace,'initial-jnd',0);
      let min=0,max=C,minInGamut=true,iterations=0;
      while(max-min>epsilon){
        if(iterations>=maxIterations)throw fail('SCENE_MAP_CONVERGENCE','SDR mapping exceeded iteration limit');
        const chroma=(min+max)/2;
        if(chroma===min||chroma===max)throw fail('SCENE_MAP_CONVERGENCE','SDR mapping midpoint stagnated');
        iterations++;current[1]=chroma*ua;current[2]=chroma*ub;
        transform(finite(S.oklab.fromLab(current)),p.matrix,direct);
        if(minInGamut&&inside(direct)){min=chroma;if(trace)trace({iteration:iterations,L,C:chroma,inGamut:true,min,max,minInGamut});continue;}
        clip(direct);E=error(current);
        if(trace)trace({iteration:iterations,L,C:chroma,a:current[1],b:current[2],E,min,max,minInGamut});
        if(E<JND){
          if(JND-E<epsilon)return finish(clipped,alpha,output,to,trace,'jnd',iterations);
          minInGamut=false;min=chroma;
        }else max=chroma;
      }
      return finish(clipped,alpha,output,to,trace,'chroma-epsilon',iterations);
    }
    return Object.freeze({apply,mappingVersion:version,target:p.target});
  }
  return Object.freeze({version,JND,epsilon,maxIterations,prepare,create});
});
