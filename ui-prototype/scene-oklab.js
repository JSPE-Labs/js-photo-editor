(function(root,factory){const api=factory();root.SceneOklab=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  'use strict';
  const model='scene-oklab-color-v1',keys=Object.freeze(['hh','hs','hl','ls','ss','sl']);
  const bands=Object.freeze(['red','orange','yellow','green','aqua','blue','purple','magenta']);
  const maxVectorNodes=16,minVectorS=4/29,maxVectorS=1-2**-10,defaultBeta=1/12,defaultGamma=.22;
  const A=[[.4122214708,.5363325363,.0514459929],[.2119034982,.6806995451,.1073969566],[.0883024619,.2817188376,.6299787005]];
  const B=[[.2104542553,.7936177850,-.0040720468],[1.9779984951,-2.4285922050,.4505937099],[.0259040371,.7827717662,-.8086757660]];
  const f=Math.fround,tau=f(2*Math.PI),grey=f(Math.cbrt(.18)),limit=3.4028234663852886e38;
  const flat=()=>[{x:0,y:.5},{x:1,y:.5}],neutral=points=>points.every(p=>p.y===.5);
  const fail=message=>{throw Object.assign(Error(message),{code:'SCENE_OKLAB_INVALID'});};
  const wrap=x=>f(x-Math.floor(x));
  // Float32 inputs have exact products in JS double; round after each fused add.
  const dot=(row,v)=>f(row[0]*v[0]+f(row[1]*v[1]+f(row[2]*v[2])));
    function twoSum(a,b){const hi=f(a+b),v=f(hi-a);return [hi,f(f(a-f(hi-v))+f(b-v))];}
  function preciseDot(row,v){
    const p=row.map((a,i)=>f(a*v[i])),e=row.map((a,i)=>f(a*v[i]-p[i]));
    const ab=twoSum(p[0],p[1]),abc=twoSum(ab[0],p[2]);
    const low=f(f(f(f(e[0]+e[1])+e[2])+ab[1])+abc[1]);return twoSum(abc[0],low);
  }
  function preciseRoot(pair){
    const [hi,lo]=pair;if(hi===0)return [f(Math.cbrt(lo)),0];
    const root=f(Math.cbrt(hi)),square=f(root*root),squareError=f(root*root-square),cube=f(square*root);
    const cubeError=f(f(square*root-cube)+f(squareError*root)),residual=f(f(hi-cube)+f(lo-cubeError));
    return [root,f(residual/f(3*square))];
  }
  function preciseCube(pair){
    const [hi,lo]=pair,square=f(hi*hi),squareError=f(hi*hi-square),cube=f(square*hi),cubeError=f(f(square*hi-cube)+f(squareError*hi));
    const correction=f(f(f(3*square)*lo)+f(f(f(3*hi)*f(lo*lo))+f(f(lo*lo)*lo)));
    return twoSum(cube,f(cubeError+correction));
  }
  function hypot(a,b){const scale=Math.max(Math.abs(a),Math.abs(b));if(!scale)return 0;const x=f(a/scale),y=f(b/scale);return f(scale*f(Math.sqrt(f(f(x*x)+f(y*y)))));}
  function fraction(a,b){if(!a)return 0;return a>=b?f(1/f(1+f(b/a))):f(f(a/b)/f(1+f(a/b)));}
  function smooth(a,b,x){const t=f(Math.max(0,Math.min(1,f(f(x-a)/f(b-a)))));return f(f(t*t)*f(3-f(2*t)));}
  function coordinates(L,C,h){const radius=Math.max(Math.abs(L),f(.02));return {L,C,h:C?wrap(h):0,xS:fraction(C,f(.25*radius)),xL:fraction(Math.abs(L),grey),G:C?smooth(.01,.04,f(C/radius)):0};}
  function create({matrix,inverse,multiply,decode,curves:Q,wheels:Wheel}){
    const forward=multiply(A,matrix('dwg','srgb')).map(r=>r.map(f)),labMatrix=B.map(r=>r.map(f)),inverseLab=inverse(B).map(r=>r.map(f)),back=inverse(multiply(A,matrix('dwg','srgb'))).map(r=>r.map(f));
    const F00=forward[0][0],F01=forward[0][1],F02=forward[0][2],F10=forward[1][0],F11=forward[1][1],F12=forward[1][2],F20=forward[2][0],F21=forward[2][1],F22=forward[2][2];
    const L00=labMatrix[0][0],L01=labMatrix[0][1],L02=labMatrix[0][2],L10=labMatrix[1][0],L11=labMatrix[1][1],L12=labMatrix[1][2],L20=labMatrix[2][0],L21=labMatrix[2][1],L22=labMatrix[2][2];
    const I00=inverseLab[0][0],I01=inverseLab[0][1],I02=inverseLab[0][2],I10=inverseLab[1][0],I11=inverseLab[1][1],I12=inverseLab[1][2],I20=inverseLab[2][0],I21=inverseLab[2][1],I22=inverseLab[2][2];
    const K00=back[0][0],K01=back[0][1],K02=back[0][2],K10=back[1][0],K11=back[1][1],K12=back[1][2],K20=back[2][0],K21=back[2][1],K22=back[2][2];
    const f02=f(.02);
    // Zero-allocation compensated f32 transforms bit-identical to toLab/fromLab.
    // Every intermediate uses only local variables so calls are re-entrant and job-safe.
    function toLabInto(x,y,z,out,offset=0){
      let p0,p1,p2,e0,e1,e2,abHi,abV,abLo,abcHi,abcV,abcLo,low,hi,v,lo;
      let h0,l0,h1,l1,h2,l2;
      // Row 0 of forward -> preciseRoot
      p0=f(F00*x);p1=f(F01*y);p2=f(F02*z);
      e0=f(F00*x-p0);e1=f(F01*y-p1);e2=f(F02*z-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      if(hi===0){h0=f(Math.cbrt(lo));l0=0;}
      else{const r=f(Math.cbrt(hi)),sq=f(r*r),sqE=f(r*r-sq),cb=f(sq*r),cbE=f(f(sq*r-cb)+f(sqE*r)),res=f(f(hi-cb)+f(lo-cbE));h0=r;l0=f(res/f(3*sq));}
      // Row 1 of forward -> preciseRoot
      p0=f(F10*x);p1=f(F11*y);p2=f(F12*z);
      e0=f(F10*x-p0);e1=f(F11*y-p1);e2=f(F12*z-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      if(hi===0){h1=f(Math.cbrt(lo));l1=0;}
      else{const r=f(Math.cbrt(hi)),sq=f(r*r),sqE=f(r*r-sq),cb=f(sq*r),cbE=f(f(sq*r-cb)+f(sqE*r)),res=f(f(hi-cb)+f(lo-cbE));h1=r;l1=f(res/f(3*sq));}
      // Row 2 of forward -> preciseRoot
      p0=f(F20*x);p1=f(F21*y);p2=f(F22*z);
      e0=f(F20*x-p0);e1=f(F21*y-p1);e2=f(F22*z-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      if(hi===0){h2=f(Math.cbrt(lo));l2=0;}
      else{const r=f(Math.cbrt(hi)),sq=f(r*r),sqE=f(r*r-sq),cb=f(sq*r),cbE=f(f(sq*r-cb)+f(sqE*r)),res=f(f(hi-cb)+f(lo-cbE));h2=r;l2=f(res/f(3*sq));}
      // Row 0 of labMatrix
      p0=f(L00*h0);p1=f(L01*h1);p2=f(L02*h2);
      e0=f(L00*h0-p0);e1=f(L01*h1-p1);e2=f(L02*h2-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      out[offset]=f(hi+f(lo+f(L00*l0+f(L01*l1+f(L02*l2)))));
      // Row 1 of labMatrix
      p0=f(L10*h0);p1=f(L11*h1);p2=f(L12*h2);
      e0=f(L10*h0-p0);e1=f(L11*h1-p1);e2=f(L12*h2-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      out[offset+1]=f(hi+f(lo+f(L10*l0+f(L11*l1+f(L12*l2)))));
      // Row 2 of labMatrix
      p0=f(L20*h0);p1=f(L21*h1);p2=f(L22*h2);
      e0=f(L20*h0-p0);e1=f(L21*h1-p1);e2=f(L22*h2-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      out[offset+2]=f(hi+f(lo+f(L20*l0+f(L21*l1+f(L22*l2)))));
      return out;
    }
    function fromLabInto(x,y,z,out,offset=0){
      let p0,p1,p2,e0,e1,e2,abHi,abV,abLo,abcHi,abcV,abcLo,low,hi,v,lo;
      let h0,l0,h1,l1,h2,l2;
      // Row 0 of inverseLab -> preciseCube
      p0=f(I00*x);p1=f(I01*y);p2=f(I02*z);
      e0=f(I00*x-p0);e1=f(I01*y-p1);e2=f(I02*z-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      {const sq=f(hi*hi),sqE=f(hi*hi-sq),cb=f(sq*hi),cbE=f(f(sq*hi-cb)+f(sqE*hi)),corr=f(f(f(3*sq)*lo)+f(f(f(3*hi)*f(lo*lo))+f(f(lo*lo)*lo))),cl=f(cbE+corr),ch=f(cb+cl),cv=f(ch-cb);h0=ch;l0=f(f(cb-f(ch-cv))+f(cl-cv));}
      // Row 1 of inverseLab -> preciseCube
      p0=f(I10*x);p1=f(I11*y);p2=f(I12*z);
      e0=f(I10*x-p0);e1=f(I11*y-p1);e2=f(I12*z-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      {const sq=f(hi*hi),sqE=f(hi*hi-sq),cb=f(sq*hi),cbE=f(f(sq*hi-cb)+f(sqE*hi)),corr=f(f(f(3*sq)*lo)+f(f(f(3*hi)*f(lo*lo))+f(f(lo*lo)*lo))),cl=f(cbE+corr),ch=f(cb+cl),cv=f(ch-cb);h1=ch;l1=f(f(cb-f(ch-cv))+f(cl-cv));}
      // Row 2 of inverseLab -> preciseCube
      p0=f(I20*x);p1=f(I21*y);p2=f(I22*z);
      e0=f(I20*x-p0);e1=f(I21*y-p1);e2=f(I22*z-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      {const sq=f(hi*hi),sqE=f(hi*hi-sq),cb=f(sq*hi),cbE=f(f(sq*hi-cb)+f(sqE*hi)),corr=f(f(f(3*sq)*lo)+f(f(f(3*hi)*f(lo*lo))+f(f(lo*lo)*lo))),cl=f(cbE+corr),ch=f(cb+cl),cv=f(ch-cb);h2=ch;l2=f(f(cb-f(ch-cv))+f(cl-cv));}
      // Row 0 of back
      p0=f(K00*h0);p1=f(K01*h1);p2=f(K02*h2);
      e0=f(K00*h0-p0);e1=f(K01*h1-p1);e2=f(K02*h2-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      out[offset]=f(hi+f(lo+f(K00*l0+f(K01*l1+f(K02*l2)))));
      // Row 1 of back
      p0=f(K10*h0);p1=f(K11*h1);p2=f(K12*h2);
      e0=f(K10*h0-p0);e1=f(K11*h1-p1);e2=f(K12*h2-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      out[offset+1]=f(hi+f(lo+f(K10*l0+f(K11*l1+f(K12*l2)))));
      // Row 2 of back
      p0=f(K20*h0);p1=f(K21*h1);p2=f(K22*h2);
      e0=f(K20*h0-p0);e1=f(K21*h1-p1);e2=f(K22*h2-p2);
      abHi=f(p0+p1);abV=f(abHi-p0);abLo=f(f(p0-f(abHi-abV))+f(p1-abV));
      abcHi=f(abHi+p2);abcV=f(abcHi-abHi);abcLo=f(f(abHi-f(abcHi-abcV))+f(p2-abcV));
      low=f(f(f(f(e0+e1)+e2)+abLo)+abcLo);
      hi=f(abcHi+low);v=f(hi-abcHi);lo=f(f(abcHi-f(hi-v))+f(low-v));
      out[offset+2]=f(hi+f(lo+f(K20*l0+f(K21*l1+f(K22*l2)))));
      return out;
    }
    const createLabTransforms=()=>({toLabInto,fromLabInto});
    const swatches=[[1,0,0],[1,.5,0],[1,1,0],[0,1,0],[0,1,1],[0,0,1],[.5,0,1],[1,0,1]];
    const anchors=Object.freeze(swatches.map(rgb=>{const lms=A.map(row=>row.reduce((n,v,i)=>n+v*decode(rgb[i]),0)).map(Math.cbrt),lab=B.map(row=>row.reduce((n,v,i)=>n+v*lms[i],0));return f(((Math.atan2(lab[2],lab[1])*180/Math.PI)%360+360)%360);}));
    const cache=new Map(),boundsCache=new WeakMap();
    function validateVectorNodes(nodes,extent=1){
      if(nodes===undefined)return false;
      if(!Array.isArray(nodes)||nodes.length>maxVectorNodes)fail('Invalid vector nodes');
      const scale=Number.isFinite(extent)&&extent>=1?extent:1;
      const maxDH=.5*scale+1e-12,minDS=-4*scale-1e-12,maxDS=2.5*scale+1e-12,maxDL=Math.min(6,3*scale)+1e-12;
      let active=false;
      for(let i=0;i<nodes.length;i++){
        const n=nodes[i];
        if(!n||typeof n!=='object'||Array.isArray(n))fail('Invalid vector node');
        if(n.id!==undefined&&typeof n.id!=='string')fail('Invalid vector node id');
        if(n.enabled!==undefined&&typeof n.enabled!=='boolean')fail('Invalid vector node enabled');
        if(!Number.isFinite(n.h)||n.h<0||n.h>=1)fail('Invalid vector node hue');
        if(!Number.isFinite(n.s)||n.s<minVectorS-1e-12||n.s>maxVectorS+1e-12)fail('Invalid vector node saturation');
        const beta=n.beta===undefined?defaultBeta:n.beta,gamma=n.gamma===undefined?defaultGamma:n.gamma;
        if(!Number.isFinite(beta)||beta<1/64-1e-12||beta>.5+1e-12)fail('Invalid vector node beta');
        if(!Number.isFinite(gamma)||gamma<1/64-1e-12||gamma>.85+1e-12)fail('Invalid vector node gamma');
        if(!Number.isFinite(n.dH)||Math.abs(n.dH)>maxDH)fail('Invalid vector node dH');
        if(!Number.isFinite(n.dS)||n.dS<minDS||n.dS>maxDS)fail('Invalid vector node dS');
        if(!Number.isFinite(n.dL)||Math.abs(n.dL)>maxDL)fail('Invalid vector node dL');
        if(n.enabled!==false&&(n.dH!==0||n.dS!==0||n.dL!==0))active=true;
      }
      return active;
    }
    function validate(s){
      if(s.oklabModel!==undefined&&s.oklabModel!==model)fail('Unknown Oklab model');
      const extent=s[Symbol.for('jspe.scene.effectScale')]||1;
      for(const key of ['saturation','vibrance'])if(s[key]!==undefined&&(!Number.isFinite(s[key])||Math.abs(s[key])>100*extent))fail('Invalid '+key);
      if(s.curves!==undefined&&(!s.curves||typeof s.curves!=='object'||Array.isArray(s.curves)))fail('Invalid curves');
      if(s.curves?.hhRange!==undefined&&![60,180].includes(s.curves.hhRange))fail('Invalid hue range');
      let active=!!(s.saturation||s.vibrance);
      for(const key of keys){const points=s.curves?.[key]===undefined?flat():s.curves[key];Q.validatePoints(points,key,extent);if(key[0]==='h'&&points[0].y!==points.at(-1).y)fail('Hue curve endpoints must match');active ||= !neutral(points);}
      if(s.colorMixer!==undefined&&(!s.colorMixer||typeof s.colorMixer!=='object'||Array.isArray(s.colorMixer)))fail('Invalid mixer');
      for(const key of Object.keys(s.colorMixer||{}))if(!bands.includes(key))fail('Unknown mixer band');
      for(const key of bands){const band=s.colorMixer?.[key]===undefined?{}:s.colorMixer[key];if(!band||typeof band!=='object'||Array.isArray(band))fail('Invalid mixer band');
        for(const name of Object.keys(band))if(!['hue','saturation','luminance','range','blend'].includes(name))fail('Unknown mixer parameter');
        for(const name of ['hue','saturation','luminance']){const v=band[name]===undefined?0:band[name];if(!Number.isFinite(v)||Math.abs(v)>100*extent)fail('Invalid mixer '+name);active ||= v!==0;}
        for(const [name,low,high,fallback]of [['range',15,180,90],['blend',0,100,100]]){const v=band[name]===undefined?fallback:band[name];if(!Number.isFinite(v)||v<low||v>high)fail('Invalid mixer '+name);}
      }
      active = validateVectorNodes(s.vectorNodes,extent) || active;
      return active;
    }
    function prepare(s,{selection=false}={}){
      const active=validate(s),wheel=Wheel.prepare(s);if(!active&&!selection&&!wheel)return null;
      const values=bands.map((key,i)=>{const b=s.colorMixer?.[key]||{};return [anchors[i],f((b.hue??0)/100),f((b.saturation??0)/100),f((b.luminance??0)/100),f((b.range??90)/2),f((b.blend??100)/100)];});
      const vectorNodes=[];
      for(const n of s.vectorNodes||[]){
        if(n.enabled===false)continue;
        const dH=f(n.dH),dS=f(n.dS),dL=f(n.dL);
        if(dH===0&&dS===0&&dL===0)continue;
        const beta=n.beta===undefined?defaultBeta:n.beta,gamma=n.gamma===undefined?defaultGamma:n.gamma;
        vectorNodes.push(Object.freeze({h:f(n.h),s:f(n.s),invBeta:f(1/beta),invGamma:f(1/gamma),dH,dS,dL}));
      }
      const hasVector=vectorNodes.length>0;
      const points=keys.map(k=>s.curves?.[k]??flat()),id=JSON.stringify([s.saturation??0,s.vibrance??0,values,points,s.curves?.hhRange,vectorNodes])+(wheel?'|'+wheel.key:'');
      if(cache.has(id)){const hit=cache.get(id);cache.delete(id);cache.set(id,hit);return hit;}
      const prepared=points.map((p,i)=>Q.prepareCurve(p,keys[i],{periodic:i<3,extent:s[Symbol.for('jspe.scene.effectScale')]||1})),packed=new Float32Array((hasVector?464:wheel?431:413)*4);
      packed.set([f((s.saturation??0)/100),f((s.vibrance??0)/100),active?1:0,wheel?1:0]);
      [forward,labMatrix,inverseLab,back].forEach((m,k)=>m.forEach((row,i)=>packed.set(row,(1+k*3+i)*4)));
      values.forEach((v,i)=>{packed.set(v.slice(0,4),(13+i*2)*4);packed.set(v.slice(4),(14+i*2)*4);});
      prepared.forEach((q,k)=>{const off=(29+k*64)*4;packed.set([q.segments.length,q.first,q.last,0],off);packed.set([q.left,q.right,0,0],off+4);q.segments.forEach((seg,i)=>{packed.set([seg.x,seg.h,seg.c[0],seg.c[1]],off+8+i*8);packed.set([seg.c[2],seg.c[3],0,0],off+12+i*8);});});
      const hhDivisor=s.curves?.hhRange===180?1:3;
      packed[29*4+3]=hhDivisor;
      if(wheel)packed.set(wheel.packed,413*4);
      if(hasVector){
        packed.set([vectorNodes.length,0,0,0],431*4);
        vectorNodes.forEach((n,i)=>{
          packed.set([n.h,n.s,n.invBeta,n.invGamma],(432+i*2)*4);
          packed.set([n.dH,n.dS,n.dL,0],(433+i*2)*4);
        });
      }
      const curveMask=points.reduce((mask,p,i)=>neutral(p)?mask:mask|(1<<i),0);
      const hasMixer=values.some(v=>v[1]||v[2]||v[3]);
      const flags=curveMask|(hasMixer?64:0)|(packed[0]||packed[1]?128:0)|(wheel?256:0)|(hasVector?512:0);
      const value=Object.freeze({model,hhDivisor,active,flags,...(wheel?{wheel}:{}),...(hasVector?{vectorNodes:Object.freeze(vectorNodes)}:{}),saturation:f((s.saturation??0)/100),vibrance:f((s.vibrance??0)/100),curves:Object.freeze(prepared),bands:Object.freeze(values.map(Object.freeze)),packed});
      if(cache.size>=64)cache.delete(cache.keys().next().value);cache.set(id,value);return value;
    }
    function toLab(rgb){const pairs=forward.map(row=>preciseRoot(preciseDot(row,rgb))),high=pairs.map(p=>p[0]),low=pairs.map(p=>p[1]);return labMatrix.map(row=>{const sum=preciseDot(row,high);return f(sum[0]+f(sum[1]+dot(row,low)));});}
    function fromLab(lab){const pairs=inverseLab.map(row=>preciseCube(preciseDot(row,lab))),high=pairs.map(p=>p[0]),low=pairs.map(p=>p[1]);return back.map(row=>{const sum=preciseDot(row,high);return f(sum[0]+f(sum[1]+dot(row,low)));});}
    function inputCoordinates(rgb){const lab=toLab(rgb),C=hypot(lab[1],lab[2]);return coordinates(lab[0],C,C?f(Math.atan2(lab[2],lab[1])/tau):0);}
    // Selection curves are mathematically bounded by their 0..1 controls.
    // Constrain only interpolation roundoff, never scene RGB or LMS.
    const sample=(q,u)=>Math.max(0,Math.min(1,Q.sample(q,u)));
    function stage(p,rgb){
      const lab=toLab(rgb),C=hypot(lab[1],lab[2]),c=coordinates(lab[0],C,C?f(Math.atan2(lab[2],lab[1])/tau):0);
      const q=p.curves.map((curve,i)=>p.flags&(1<<i)?sample(curve,i<3?c.h:i===3?c.xL:c.xS):.5);
      const dh=f(f(c.G*f(q[0]-.5))/p.hhDivisor),global=f(f(1+p.saturation)*f(1+f(p.vibrance*f(1-c.xS))));
      const gain=f(f(f(1+f(f(2*c.G)*f(q[1]-.5)))*f(2*q[3]))*f(2*q[4]));
      const de=f(f(f(2*c.G)*f(q[2]-.5))+f(2*f(q[5]-.5)));
      return {...coordinates(f(c.L*f(2**f(de/3))),f(f(c.C*global)*gain),wrap(f(c.h+dh))),
        // Retain input hue selection for the luminance mixer at full desaturation.
        ...(p.saturation===-1?{h:wrap(f(c.h+dh)),G:c.G}:{}),a:f(f(lab[1]*global)*gain),b:f(f(lab[2]*global)*gain),dh,...(p.wheel?{wheelX:c.xL}:{})};
    }
    function weightData(p,c){
      const raw=p.bands.map(v=>{let distance=Math.abs(f(f(c.h*360)-v[0]));distance=Math.min(distance,f(360-distance));return f(f(v[5]*f(1-smooth(f(.35*v[4]),v[4],distance)))*c.G);});
      const sum=raw.reduce((n,v)=>f(n+v),0),den=Math.max(1,sum);return {raw,den,alpha:raw.map(v=>f(v/den))};
    }
    const weights=(p,c)=>weightData(p,c).alpha;
    function selection(p,r,g,b){const input=stage(p,[r,g,b]);return {input,...weightData(p,input)};}
    function applyVectorNodesTo(nodes,L,a,b,out){
      const C=hypot(a,b),rho=Math.max(Math.abs(L),f02);
      if(C===0){out[0]=L;out[1]=a;out[2]=b;return out;}
      const xS=fraction(C,f(f(.25)*rho));
      const minXS=f(minVectorS);
      if(xS<minXS){out[0]=L;out[1]=a;out[2]=b;return out;}
      const G=smooth(minXS,f(2*minVectorS),xS);
      if(G===0){out[0]=L;out[1]=a;out[2]=b;return out;}
      const h=wrap(f(Math.atan2(b,a)/tau));
      let sumK=0,sumH=0,sumS=0,sumL=0;
      for(let i=0;i<nodes.length;i++){
        const n=nodes[i];
        const d=Math.abs(f(h-n.h)),dh=Math.min(d,f(1-d));
        const th=f(dh*n.invBeta),ts=f(Math.abs(f(xS-n.s))*n.invGamma);
        let ph=0,ps=0;
        if(th<1){const qh=f(1-f(th*th));ph=f(qh*qh);}
        if(ts<1){const qs=f(1-f(ts*ts));ps=f(qs*qs);}
        const K=f(ph*ps);
        sumK=f(sumK+K);sumH=f(sumH+f(K*n.dH));sumS=f(sumS+f(K*n.dS));sumL=f(sumL+f(K*n.dL));
      }
      if(sumK===0){out[0]=L;out[1]=a;out[2]=b;return out;}
      const scaleW=f(G/Math.max(1,sumK));
      const theta=Math.max(f(-1),Math.min(f(1),f(sumH*scaleW)));
      const sigma=Math.max(f(-8),Math.min(f(3),f(sumS*scaleW)));
      const e=Math.max(f(-6),Math.min(f(6),f(sumL*scaleW)));
      const e6=f(e/6),psi=Math.max(0,Math.min(1,f(f(e6*e6)*smooth(f(.25),f(.75),xS))));
      const e3=f(e/3),lGain=Math.max(f(.25),Math.min(f(4),f(2**e3)));
      const cGain=Math.max(f(1/256),Math.min(f(16),f(2**f(f(e3+sigma)-psi))));
      out[0]=f(L*lGain);
      if(theta===0){
        out[1]=f(a*cGain);out[2]=f(b*cGain);
      }else{
        const angle=f(theta*tau),cosT=Math.max(-1,Math.min(1,f(Math.cos(angle)))),sinT=Math.max(-1,Math.min(1,f(Math.sin(angle))));
        const ra=f(f(a*cosT)-f(b*sinT)),rb=f(f(a*sinT)+f(b*cosT));
        out[1]=f(ra*cGain);out[2]=f(rb*cGain);
      }
      return out;
    }
    function apply(p,r,g,b){
      const {input:c,raw,den}=selection(p,r,g,b);let h=0,s=0,l=0;raw.forEach((a,i)=>{h=f(h+f(a*p.bands[i][1]));s=f(s+f(a*p.bands[i][2]));l=f(l+f(a*p.bands[i][3]));});h=f(h/den);s=f(s/den);l=f(l/den);
      const hue=wrap(f(c.h+f(h/6))),chroma=f(c.C*f(1+s)),light=f(c.L*f(2**f(l/3))),angle=f(hue*tau);
      const ab=c.dh===0&&h===0?[f(c.a*f(1+s)),f(c.b*f(1+s))]:[f(chroma*f(Math.cos(angle))),f(chroma*f(Math.sin(angle)))];
      let lab=p.wheel?Wheel.apply(p.wheel,c.wheelX,[light,...ab]):[light,...ab];
      if(p.vectorNodes&&!(p.saturation===-1&&!p.wheel))lab=applyVectorNodesTo(p.vectorNodes,lab[0],lab[1],lab[2],[0,0,0]);
      const result=!p.active&&p.wheel?.hasRGB&&!p.wheel.hasLegacy?[r,g,b].map(f):fromLab(lab);if(p.wheel?.hasRGB)Wheel.addRGB(p.wheel,c.wheelX,result);
      // D65 matrix roundoff must not turn a monochrome edit into one-code tints.
      if(p.saturation===-1&&!p.wheel)result[0]=result[2]=result[1];
      if(!result.every(Number.isFinite))throw Object.assign(Error('Oklab output exceeds f32'),{code:'SCENE_RANGE'});return result;
    }
    // Preview jobs own this scratch. The cached prepared recipe never owns
    // mutable pixel state; the synchronous/export oracle above stays unchanged.
    function createTransform(){
      const pairs=new Float32Array(6),pair=new Float32Array(2);
      function sum(a,b){
        const hi=f(a+b),v=f(hi-a);pair[0]=hi;pair[1]=f(f(a-f(hi-v))+f(b-v));
      }
      function compensated(row,x,y,z){
        const p0=f(row[0]*x),p1=f(row[1]*y),p2=f(row[2]*z);
        const e0=f(row[0]*x-p0),e1=f(row[1]*y-p1),e2=f(row[2]*z-p2);
        sum(p0,p1);const ab=pair[0],abLow=pair[1];sum(ab,p2);
        const hi=pair[0],low=f(f(f(f(e0+e1)+e2)+abLow)+pair[1]);sum(hi,low);
      }
      function transform(first,last,x,y,z,cube,out,offset){
        for(let k=0;k<3;k++){
          compensated(first[k],x,y,z);const hi=pair[0],lo=pair[1];
          if(cube){
            const square=f(hi*hi),squareError=f(hi*hi-square),v=f(square*hi),error=f(f(square*hi-v)+f(squareError*hi));
            const correction=f(f(f(3*square)*lo)+f(f(f(3*hi)*f(lo*lo))+f(f(lo*lo)*lo)));
            sum(v,f(error+correction));pairs[k]=pair[0];pairs[k+3]=pair[1];
          }else if(hi===0){pairs[k]=f(Math.cbrt(lo));pairs[k+3]=0;}
          else{
            const root=f(Math.cbrt(hi)),square=f(root*root),squareError=f(root*root-square),v=f(square*root);
            const error=f(f(square*root-v)+f(squareError*root)),residual=f(f(hi-v)+f(lo-error));
            pairs[k]=root;pairs[k+3]=f(residual/f(3*square));
          }
        }
        for(let k=0;k<3;k++){
          const row=last[k];compensated(row,pairs[0],pairs[1],pairs[2]);
          const low=f(row[0]*pairs[3]+f(row[1]*pairs[4]+f(row[2]*pairs[5])));
          out[offset+k]=f(pair[0]+f(pair[1]+low));
        }
      }
      return {transform,scratchBytes:pairs.byteLength+pair.byteLength};
    }
    // Identical compensated f32 transform to inputCoordinates, with reusable
    // scratch and only the selected coordinate computed per pixel.
    function createInputAxis(axis){
      const lab=new Float32Array(3);
      return (r,g,b)=>{
        toLabInto(r,g,b,lab,0);
        if(axis==='l')return fraction(Math.abs(lab[0]),grey);
        const C=hypot(lab[1],lab[2]);
        if(axis==='s')return fraction(C,f(.25*Math.max(Math.abs(lab[0]),f02)));
        return C?wrap(f(Math.atan2(lab[2],lab[1])/tau)):0;
      };
    }
    function createCpuKernel(p,{selectionBand=-1}={}){
      const lab=new Float32Array(3);
      // Fast specialization when only global saturation/vibrance are active
      // (no curves, color mixer, wheels, or selectionBand). Preserves exact
      // f32 rounding checkpoints and signed-zero / monochrome equalization.
      if(p.active&&p.flags===128&&!p.wheel&&selectionBand<0){
        const sat=p.saturation,vib=p.vibrance,mono=sat===-1,onePlusSat=f(1+sat),hasVib=vib!==0;
        function applyGlobalChroma(r,g,b,out,offset=0){
          toLabInto(r,g,b,lab,0);
          const L=lab[0],a=lab[1],bLab=lab[2];
          let global=onePlusSat;
          if(hasVib){
            const C=hypot(a,bLab),radius=Math.max(Math.abs(L),f02),xS=fraction(C,f(.25*radius));
            global=f(onePlusSat*f(1+f(vib*f(1-xS))));
          }
          fromLabInto(L,f(a*global),f(bLab*global),out,offset);
          if(mono)out[offset]=out[offset+2]=out[offset+1];
          if(!Number.isFinite(out[offset])||!Number.isFinite(out[offset+1])||!Number.isFinite(out[offset+2]))throw Object.assign(Error('Oklab output exceeds f32'),{code:'SCENE_RANGE'});
        }
        return Object.freeze({apply:applyGlobalChroma,wheelOnly:false,scratchBytes:lab.byteLength});
      }
      const raw=new Float32Array(8);
      const wheelOnly=!p.active&&selectionBand<0, mixer=selectionBand>=0||!!(p.flags&64);
      const hasC0=!!(p.flags&1),hasC1=!!(p.flags&2),hasC2=!!(p.flags&4),hasC3=!!(p.flags&8),hasC4=!!(p.flags&16),hasC5=!!(p.flags&32);
      const curves=p.curves;
      const c0=hasC0?curves[0]:null,c1=hasC1?curves[1]:null,c2=hasC2?curves[2]:null,c3=hasC3?curves[3]:null,c4=hasC4?curves[4]:null,c5=hasC5?curves[5]:null;
      function apply(r,g,b,out,offset=0){
        toLabInto(r,g,b,lab,0);
        let L=lab[0],a=lab[1],bLab=lab[2];const wheelX=fraction(Math.abs(L),grey);
        if(!wheelOnly){
          let C=hypot(a,bLab),h=C?wrap(f(Math.atan2(bLab,a)/tau)):0;
          const radius=Math.max(Math.abs(L),f02),xS=fraction(C,f(.25*radius)),G=C?smooth(.01,.04,f(C/radius)):0;
          const q0=hasC0?sample(c0,h):.5,q1=hasC1?sample(c1,h):.5,q2=hasC2?sample(c2,h):.5;
          const q3=hasC3?sample(c3,wheelX):.5,q4=hasC4?sample(c4,xS):.5,q5=hasC5?sample(c5,xS):.5;
          const dh=f(f(G*f(q0-.5))/p.hhDivisor),global=f(f(1+p.saturation)*f(1+f(p.vibrance*f(1-xS))));
          const gain=f(f(f(1+f(f(2*G)*f(q1-.5)))*f(2*q3))*f(2*q4));
          const de=f(f(f(2*G)*f(q2-.5))+f(2*f(q5-.5)));
          L=f(L*f(2**f(de/3)));C=f(f(C*global)*gain);
          a=f(f(a*global)*gain);bLab=f(f(bLab*global)*gain);
          h=C||p.saturation===-1?wrap(wrap(f(h+dh))):0;
          let hueDelta=0,satDelta=0,lightDelta=0;
          if(mixer){
            const nextRadius=Math.max(Math.abs(L),f02),nextG=p.saturation===-1?G:C?smooth(.01,.04,f(C/nextRadius)):0;
            let total=0;
            for(let k=0;k<8;k++){
              const v=p.bands[k];let distance=Math.abs(f(f(h*360)-v[0]));distance=Math.min(distance,f(360-distance));
              raw[k]=f(f(v[5]*f(1-smooth(f(.35*v[4]),v[4],distance)))*nextG);total=f(total+raw[k]);
            }
            const den=Math.max(1,total);
            if(selectionBand>=0){const alpha=f(raw[selectionBand]/den);out[offset]=alpha;out[offset+1]=alpha;out[offset+2]=alpha;return;}
            for(let k=0;k<8;k++){hueDelta=f(hueDelta+f(raw[k]*p.bands[k][1]));satDelta=f(satDelta+f(raw[k]*p.bands[k][2]));lightDelta=f(lightDelta+f(raw[k]*p.bands[k][3]));}
            hueDelta=f(hueDelta/den);satDelta=f(satDelta/den);lightDelta=f(lightDelta/den);
          }
          const hue=wrap(f(h+f(hueDelta/6))),chroma=f(C*f(1+satDelta)),angle=f(hue*tau);
          L=f(L*f(2**f(lightDelta/3)));
          if(dh===0&&hueDelta===0){a=f(a*f(1+satDelta));bLab=f(bLab*f(1+satDelta));}
          else{a=f(chroma*f(Math.cos(angle)));bLab=f(chroma*f(Math.sin(angle)));}
        }
        if(p.wheel){
          Wheel.applyTo(p.wheel,wheelX,L,a,bLab,lab);
          L=lab[0];a=lab[1];bLab=lab[2];
        }
        if(p.vectorNodes&&!(p.saturation===-1&&!p.wheel)){
          applyVectorNodesTo(p.vectorNodes,L,a,bLab,lab);
          L=lab[0];a=lab[1];bLab=lab[2];
        }
        if(wheelOnly&&p.wheel?.hasRGB&&!p.wheel.hasLegacy){out[offset]=r;out[offset+1]=g;out[offset+2]=b;}else fromLabInto(L,a,bLab,out,offset);if(p.wheel?.hasRGB)Wheel.addRGB(p.wheel,wheelX,out,out,offset,offset);
        if(p.saturation===-1&&!p.wheel)out[offset]=out[offset+2]=out[offset+1];
        if(!Number.isFinite(out[offset])||!Number.isFinite(out[offset+1])||!Number.isFinite(out[offset+2]))throw Object.assign(Error('Oklab output exceeds f32'),{code:'SCENE_RANGE'});
      }
      return Object.freeze({apply,wheelOnly,scratchBytes:lab.byteLength+raw.byteLength});
    }
    const finite=v=>{if(!Number.isFinite(v)||v>limit)throw Object.assign(Error('Oklab bound exceeds f32'),{code:'SCENE_RANGE'});return v;};
    function bound(p,maximum){
      const cached=boundsCache.get(p);if(cached?.has(maximum))return cached.get(maximum);if(!p.active&&p.wheel?.hasRGB&&!p.wheel.hasLegacy)return Object.freeze({maximum:finite((maximum+p.wheel.rgbMaximum)*(1+2**-20)),method:'linear-dwg-offset-analytic-v2'});
      const rowBound=(m,v)=>m.map(row=>finite(row.reduce((sum,a,i)=>sum+Math.abs(a)*v[i],0)*(1+2**-20)));
      const lms=rowBound(forward,[maximum,maximum,maximum]).map(v=>Math.cbrt(v)),lab=rowBound(labMatrix,lms),chroma=finite(Math.hypot(lab[1],lab[2]));
      const range=p.curves.map(q=>Q.interval(q,0,1)),global=Math.abs(1+p.saturation)*Math.max(1,Math.abs(1+p.vibrance));
      const curveGain=Math.max(1,2*Math.max(0,range[1].high))*Math.max(0,2*range[3].high)*Math.max(0,2*range[4].high);
      const mixerGain=Math.max(1,...p.bands.map(b=>Math.abs(1+b[2])));let cmax=finite(Math.max(0,chroma*global*curveGain*mixerGain));
      const de=Math.max(0,2*(range[2].high-.5))+2*(range[5].high-.5)+Math.max(0,...p.bands.map(b=>b[3])),lmax=finite(Math.max(0,lab[0])*2**(de/3));
      const levels=p.wheel?Wheel.bound(p.wheel,lmax,cmax):null;let finalL=Math.max(0,levels?levels.L:lmax); if(levels)cmax=Math.max(0,levels.C);
      let vecLGain=1,vecCGain=1;
      if(p.vectorNodes?.length){
        finite(cmax*Math.SQRT2);
        finite(cmax+.25*Math.max(finalL,.02));
        let eMax=0,sMax=0;
        for(const n of p.vectorNodes){
          if(n.dL>eMax)eMax=n.dL;
          if(n.dS>sMax)sMax=n.dS;
        }
        const eCap=Math.min(6,eMax),sCap=Math.min(3,sMax);
        vecLGain=Math.min(4,2**(eCap/3));
        vecCGain=Math.min(16,2**Math.min(4,eCap/3+sCap));
        finalL=finite(Math.max(0,finalL*vecLGain*(1+2**-20)));
        cmax=finite(Math.max(0,cmax*vecCGain*(1+2**-20)));
      }
      const cube=rowBound(inverseLab,[finalL,cmax,cmax]).map(v=>finite(v*v*v)),out=rowBound(back,cube),result=Object.freeze({maximum:finite(Math.max(...out)*1.001+2e-6+(p.wheel?.rgbMaximum||0)),method:p.vectorNodes?.length?(p.wheel?'oklab-wheels-vector-analytic-gains-v1':'oklab-vector-analytic-gains-v1'):p.wheel?'oklab-wheels-analytic-gains-v1':'oklab-absolute-matrix-analytic-gains-v1',chromaGain:global*curveGain*mixerGain*vecCGain,lightnessGain:2**(de/3)*(levels?2**(levels.emax/3):1)*vecLGain,...(levels?{wheelBound:levels}:{})});
      const map=cached||new Map();if(map.size>=8)map.delete(map.keys().next().value);map.set(maximum,result);boundsCache.set(p,map);return result;
    }
    // Only the plot uses this scale. Recipes and shader coefficients stay in degrees.
    const rawHue=d=>d/Math.sqrt(1+.7*Math.log1p(d/15)),raw180=rawHue(180);
    const hueAxis=Object.freeze({
      ticks:[-180,-120,-60,-30,-15,0,15,30,60,120,180],
      project:deg=>.5+.5*Math.sign(deg)*rawHue(Math.min(180,Math.abs(deg)))/raw180,
      degrees(y){
        const signed=2*Math.max(0,Math.min(1,y))-1,target=Math.abs(signed)*raw180;
        let d=target;
        for(let i=0;i<6;i++){
          const q=1+.7*Math.log1p(d/15);
          // Newton step for d/sqrt(q) - target, cancelling the common sqrt(q).
          d-=(d-target*Math.sqrt(q))/(1-.35*d/((15+d)*q));
        }
        return Math.sign(signed)*Math.min(180,d);
      },
      drag(deg,dy){
        const y=this.project(deg)+dy/(1+.35*Math.abs(deg)/180);
        return this.degrees(Math.min(1,Math.max(0,y)));
      },
      upgrade(curves){
        if(curves.hhRange!==180){
          for(const p of curves.hh||[])p.y=.5+(p.y-.5)/3;
          curves.hhRange=180;
        }
      }
    });
    function curve(points,key){if(!keys.includes(key))fail('Unknown Oklab curve');return Q.prepareCurve(points??flat(),key,{periodic:key[0]==='h'});}
    return {hueAxis,model,keys,bands,anchors,maxVectorNodes,flat,neutral,validate,validateVectorNodes,prepare,apply,createCpuKernel,bound,toLab,fromLab,toLabInto,fromLabInto,createLabTransforms,coordinates,inputCoordinates,createInputAxis,stage,weights,selection,curve,sample,matrices:{forward,lab:labMatrix,inverseLab,back}};
  }
  return {create};
});
