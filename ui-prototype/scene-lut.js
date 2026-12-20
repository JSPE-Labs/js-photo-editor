(function(root,factory){const api=factory();root.SceneLut=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const schema='jspe-rgb-lut',version=1,interpolation='trilinear-f32-v1',maxTextBytes=20*1024*1024;
  const fail=message=>{throw Object.assign(Error(message),{code:'SCENE_LUT_INVALID'});};
  const spaces=Object.freeze(['dwg','srgb','display-p3','rec2020','rec709']);
  const transfers=Object.freeze(['linear','srgb','davinci-intermediate','gamma-2.2','gamma-2.4']);
  function profile(p){
    if(!p||!spaces.includes(p.gamut)||!transfers.includes(p.transfer)||p.white!=='D65'||!['scene-relative','display-relative'].includes(p.reference))fail(t('lut.color.profile.error', null, 'LUT 입출력 색역·D65 백색·전달함수·참조 기준을 명시하세요.'));
    if(p.transfer==='davinci-intermediate'&&p.gamut!=='dwg')fail(t('lut.color.intermediate.error', null, 'DaVinci Intermediate는 DWG 입력/출력에서 사용하세요.'));
    return p;
  }
  function contract(c){
    if(!c||c.schema!==schema||c.version!==version||c.domainPolicy!=='clamp'||c.interpolation!==interpolation||!c.provenance||typeof c.provenance!=='object'||Array.isArray(c.provenance))fail(t('lut.color.contract.error', null, '지원하는 명시적 LUT 색공간 계약이 필요합니다.'));
    profile(c.input);profile(c.output);return c;
  }
  function create(S){
    const matrices={...S.xyz,rec709:S.xyz.srgb,rec2020:[[.6369580483012914,.14461690358620832,.1688809751641721],[.2627002120112671,.6779980715188708,.05930171646986196],[0,.028072693049087428,1.060985057710791]]},cache=new WeakMap(),f=Math.fround;
    const convert=(from,to)=>S.multiply(S.inverse(matrices[to]),matrices[from]);
    function encode(v,p){return p.transfer==='linear'?v:p.transfer==='srgb'?S.encode(v):p.transfer==='davinci-intermediate'?S.curves.encodeDouble(v):Math.sign(v)*Math.abs(v)**(p.transfer==='gamma-2.2'?1/2.2:1/2.4);}
    function decode(v,p){return p.transfer==='linear'?v:p.transfer==='srgb'?S.decode(v):p.transfer==='davinci-intermediate'?S.curves.decodeDouble(v):Math.sign(v)*Math.abs(v)**(p.transfer==='gamma-2.2'?2.2:2.4);}
    const map=(rgb,m)=>m.map(row=>row.reduce((sum,v,i)=>sum+v*rgb[i],0));
    function inputToDwg(rgb,p){profile(p);return map(rgb.map(v=>decode(v,p)),convert(p.gamut,'dwg')).map(f);}
    function fromDwg(rgb,p){profile(p);return map(rgb,convert('dwg',p.gamut)).map(v=>f(encode(v,p)));}
    function prepare(lut){
      if(!lut)return null;if(cache.has(lut))return cache.get(lut);
      const c=contract(lut.colorContract),{size,min,max,data}=lut;
      if(!Number.isInteger(size)||size<2||size>65||!Array.isArray(min)||!Array.isArray(max)||min.length!==3||max.length!==3||!min.every((v,i)=>Number.isFinite(v)&&Number.isFinite(max[i])&&v<max[i])||!Array.isArray(data)||data.length!==size**3*3)fail(t('lut.color.layout.error', null, 'LUT 크기·입력 도메인·RGB 데이터가 올바르지 않습니다.'));
      const table=new Float32Array(data.length),low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
      for(let i=0;i<data.length;i++){const v=f(data[i]);if(typeof data[i]!=='number'||!Number.isFinite(v))fail(t('lut.color.dataRange.error', null, 'LUT 데이터가 유한한 FLOAT32 범위를 넘습니다.'));table[i]=v;low[i%3]=Math.min(low[i%3],v);high[i%3]=Math.max(high[i%3],v);}
      const outputMatrix=convert(c.output.gamut,'dwg'),outputMax=low.map((v,i)=>Math.max(Math.abs(decode(v,c.output)),Math.abs(decode(high[i],c.output))));
      const maximum=Math.max(...outputMatrix.map(row=>row.reduce((sum,v,i)=>sum+Math.abs(v)*outputMax[i],0)));
      if(!Number.isFinite(f(maximum)))fail(t('lut.color.transformRange.error', null, 'LUT 출력 색변환이 FLOAT32 범위를 넘습니다.'));
      // A parsed/restored LUT is immutable. Settings edits replace it; the table
      // is compiled once without rescanning 65^3 entries on every pixel batch.
      const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){for(const item of Object.values(value))freeze(item);Object.freeze(value);}};freeze(lut);
      const p=Object.freeze({lut,table,size,min,max,input:c.input,output:c.output,toInput:convert('dwg',c.input.gamut),fromInput:convert(c.input.gamut,'dwg'),fromOutput:outputMatrix,maximum});cache.set(lut,p);return p;
    }
    const dot=(row,r,g,b)=>0+row[0]*r+row[1]*g+row[2]*b;
    const position=(v,min,max,n)=>Math.max(0,Math.min(1,(v-min)/(max-min)))*n;
    function apply(p,r,g,b,mix=1,extend=false,out=[0,0,0]){
      if(!Number.isFinite(mix)||mix<0||mix>2)fail(t('lut.color.intensity.error', null, 'LUT 강도는 0~2입니다.'));
      if(!mix){out[0]=r;out[1]=g;out[2]=b;return out;}
      const {toInput:m,input,min,max,size,table}=p,n=size-1;
      const u=encode(dot(m[0],r,g,b),input),v=encode(dot(m[1],r,g,b),input),w=encode(dot(m[2],r,g,b),input);
      const px=position(u,min[0],max[0],n),py=position(v,min[1],max[1],n),pz=position(w,min[2],max[2],n);
      const ix=Math.floor(px),iy=Math.floor(py),iz=Math.floor(pz);
      const tx=px-ix,ty=py-iy,tz=pz-iz;
      let a=0,d=0,e=0;
      for(let z=0;z<2;z++)for(let y=0;y<2;y++)for(let x=0;x<2;x++){
        const weight=(x?tx:1-tx)*(y?ty:1-ty)*(z?tz:1-tz);
        const at=(Math.min(n,ix+x)+size*Math.min(n,iy+y)+size*size*Math.min(n,iz+z))*3;
        a+=table[at]*weight;d+=table[at+1]*weight;e+=table[at+2]*weight;
      }
      a=decode(a,p.output);d=decode(d,p.output);e=decode(e,p.output);
      const residual=extend&&(u>max[0]||u<min[0]||v>max[1]||v<min[1]||w>max[2]||w<min[2]);
      let er,eg,eb;
      if(residual){
        er=decode(Math.max(min[0],Math.min(max[0],u)),input);
        eg=decode(Math.max(min[1],Math.min(max[1],v)),input);
        eb=decode(Math.max(min[2],Math.min(max[2],w)),input);
      }
      for(let k=0;k<3;k++){
        const src=k===0?r:k===1?g:b;
        let value=dot(p.fromOutput[k],a,d,e);
        if(residual)value+=src-f(dot(p.fromInput[k],er,eg,eb));
        out[k]=f(mix===1?value:src+(value-src)*mix);
        if(!Number.isFinite(out[k]))fail(t('lut.color.evaluationRange.error', null, 'LUT 평가가 FLOAT32 범위를 넘습니다.'));
      }
      return out;
    }
    function bound(p,maximum,mix=1){const value=Math.abs(1-mix)*maximum+Math.abs(mix)*p.maximum;if(!Number.isFinite(f(value)))fail(t('lut.color.mixRange.error', null, 'LUT 혼합이 FLOAT32 범위를 넘습니다.'));return {maximum:value,method:'lut-float-table-interval-v1'};}
    function restriction(settings){if(settings?.rawProfile?.kind==='cube'||!settings?.lut||Number(settings.lutMix??1)===0||settings.effectStrength===0)return null;const p=prepare(settings.lut);return {kind:'lut-domain-clamp',input:p.input,output:p.output,min:p.min,max:p.max,measured:false};}
    return {prepare,apply,bound,inputToDwg,fromDwg,restriction,profile,contract};
  }
  return {schema,version,interpolation,maxTextBytes,spaces,transfers,profile,contract,create};
});
