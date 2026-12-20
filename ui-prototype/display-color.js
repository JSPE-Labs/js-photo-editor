(function(root,factory){const api=factory();root.DisplayColor=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const fail=message=>{throw Object.assign(Error(message),{code:'DISPLAY_COLOR_UNSUPPORTED'});},D65=[.3127/.329,1,(1-.3127-.329)/.329],D50=[.3457/.3585,1,(1-.3457-.3585)/.3585];
  const multiply=(a,b)=>a.map(row=>b[0].map((_,j)=>row.reduce((sum,v,k)=>sum+v*b[k][j],0))),apply=(m,v)=>m.map(row=>row.reduce((sum,k,i)=>sum+k*v[i],0));
  function inverse(m){const [a,b,c]=m[0],[d,e,f]=m[1],[g,h,i]=m[2],det=a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);if(!Number.isFinite(det)||Math.abs(det)<1e-12)fail(t('display.color.matrixError', null, '색 행렬이 특이하거나 유효하지 않습니다.'));return [[e*i-f*h,c*h-b*i,b*f-c*e],[f*g-d*i,a*i-c*g,c*d-a*f],[d*h-e*g,b*g-a*h,a*e-b*d]].map(row=>row.map(v=>v/det));}
  const bradford=[[.8951,.2664,-.1614],[-.7502,1.7135,.0367],[.0389,-.0685,1.0296]],identity=[[1,0,0],[0,1,0],[0,0,1]];
  function adapt(from,to){const a=apply(bradford,from),b=apply(bradford,to);return multiply(multiply(inverse(bradford),b.map((v,i)=>b.map((_,j)=>i===j?v/a[i]:0))),bradford);}
  function primaries(xy,white){const m=[0,1,2].map(k=>xy.map(([x,y])=>k===0?x/y:k===1?1:(1-x-y)/y)),scales=apply(inverse(m),white);return m.map(row=>row.map((v,i)=>v*scales[i]));}
  const definitions={
    srgb:{name:'sRGB',xy:[[.64,.33],[.30,.60],[.15,.06]],white:D65,whiteName:'D65',transfer:'srgb'},
    'display-p3':{name:'Display P3',xy:[[.68,.32],[.265,.69],[.15,.06]],white:D65,whiteName:'D65',transfer:'srgb'},
    rec2020:{name:'Rec.2020',xy:[[.708,.292],[.170,.797],[.131,.046]],white:D65,whiteName:'D65',transfer:'bt2020'},
    'a98-rgb':{name:'Adobe RGB (1998)',xy:[[.64,.33],[.21,.71],[.15,.06]],white:D65,whiteName:'D65',transfer:'gamma563/256'},
    'prophoto-rgb':{name:'ProPhoto RGB',xy:[[.7347,.2653],[.1596,.8404],[.0366,.0001]],white:D50,whiteName:'D50',transfer:'prophoto-1.8'}
  };
  const spaces=Object.freeze(Object.fromEntries(Object.entries(definitions).map(([id,d])=>[id,Object.freeze({...d,id,reference:'display-relative',matrix:primaries(d.xy,d.white),toXYZD65:multiply(adapt(d.white,D65),primaries(d.xy,d.white))})])));
  const selections=Object.freeze(['auto',...Object.keys(spaces),'icc']);
  function finite(v){if(!Number.isFinite(v))fail(t('display.color.rangeError', null, '색 변환 결과가 유한 범위를 벗어났습니다.'));return v;}
  function curveDecode(v,c){const x=Math.abs(v),s=Math.sign(v);if(c.kind==='gamma')return finite(s*x**c.gamma);const [g,a,b,k,d,e=0,f=0]=c.parameters;return finite(s*(x>=d?(a*x+b)**g+e:k*x+f));}
  function curveEncode(v,c){const x=Math.abs(v),s=Math.sign(v);if(c.kind==='gamma')return finite(s*x**(1/c.gamma));const [g,a,b,k,d,e=0,f=0]=c.parameters,threshold=k*d+f;return finite(s*(x>=threshold?((x-e)**(1/g)-b)/a:(x-f)/k));}
  function validateCurve(c){
    if(c?.kind==='gamma'&&Number.isFinite(c.gamma)&&c.gamma>0&&c.gamma<=10)return;
    if(c?.kind!=='parametric'||!Array.isArray(c.parameters)||c.parameters.length!==7||!c.parameters.every(Number.isFinite))fail(t('display.color.transferError', null, '지원하지 않는 ICC 전달함수입니다.'));
    const [g,a,b,k,d,e,f]=c.parameters;if(g<=0||g>10||a<=0||k<=0||d<0||d>1||a*d+b<0||Math.abs(f)>1e-5||Math.abs((a*d+b)**g+e-(k*d+f))>3e-4||Math.abs(curveDecode(1,c)-1)>.03)fail(t('display.color.gammaError', null, 'ICC 전달함수는 연속·단조·검정0의 gamma/parametric만 지원합니다.'));
  }
  function descriptor(value){
    if(value?.version!==1||!Array.isArray(value.matrixPCS)||value.matrixPCS.length!==3||!value.matrixPCS.every(r=>Array.isArray(r)&&r.length===3&&r.every(Number.isFinite))||!Array.isArray(value.curves)||value.curves.length!==3||!Array.isArray(value.whitePCS)||value.whitePCS.length!==3||!value.whitePCS.every(Number.isFinite))fail(t('display.color.descriptorError', null, 'ICC 참조 descriptor가 올바르지 않습니다.'));
    inverse(value.matrixPCS);value.curves.forEach(validateCurve);if(Math.abs(value.whitePCS[0]-.9642)>.005||Math.abs(value.whitePCS[1]-1)>.005||Math.abs(value.whitePCS[2]-.8249)>.005)fail(t('display.color.pcsError', null, 'ICC PCS는 D50 XYZ만 지원합니다.'));
    if(apply(value.matrixPCS,[1,1,1]).some((v,i)=>Math.abs(v-value.whitePCS[i])>.05))fail(t('display.color.whiteError', null, 'ICC matrix colorant의 기준 흰색이 PCS D50과 맞지 않습니다.'));
    return value;
  }
  function normalize(value={}){
    const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);let displaySpace;
    if(own(value,'displaySpace'))displaySpace=value.displaySpace;else displaySpace=value.gamut==='srgb'?'srgb':value.gamut==='native'?'auto':'display-p3';
    if(!selections.includes(displaySpace))fail(t('display.color.referenceError', null, '알 수 없는 표시 참조 색공간입니다. 저장값을 덮어쓰지 않습니다.'));
    const displayProfile=value.displayProfile==null?null:structuredClone(descriptor(value.displayProfile));if(displaySpace==='icc'&&!displayProfile)fail(t('display.color.profileError', null, '지원되는 RGB matrix/TRC ICC 참조를 먼저 선택하세요.'));
    return {displaySpace,displayProfile};
  }
  function target(value){const p=normalize(value);if(p.displaySpace==='icc'){const d=descriptor(p.displayProfile);return {id:'icc',name:d.name||t('display.color.iccLabel', null, 'ICC 참조'),whiteName:'PCS D50',reference:'display-relative',transfer:'ICC matrix/TRC odd-signed extension',toXYZD65:multiply(adapt(d.whitePCS,D65),d.matrixPCS),curves:d.curves,profile:d};}return spaces[p.displaySpace==='auto'?'display-p3':p.displaySpace];}
  function channel(v,space,encode,index=0){
    if(space.id==='icc')return encode?curveEncode(v,space.curves[index]):curveDecode(v,space.curves[index]);
    const s=Math.sign(v),x=Math.abs(v);let y;
    if(space.transfer==='srgb')y=encode?(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055):(x<=.04045?x/12.92:((x+.055)/1.055)**2.4);
    else if(space.transfer==='bt2020')y=encode?(x<.018053968510807?4.5*x:1.09929682680944*x**.45-.09929682680944):(x<.081242858298635?x/4.5:((x+.09929682680944)/1.09929682680944)**(1/.45));
    else if(space.transfer==='prophoto-1.8')y=encode?(x<1/512?16*x:x**(1/1.8)):(x<16/512?x/16:x**1.8);
    else y=x**(encode?256/563:563/256);return finite(s*y);
  }
  function converter(from,to){const a=typeof from==='string'?spaces[from]:from,b=typeof to==='string'?spaces[to]:to;if(!a||!b)fail(t('display.color.inputError', null, '색 변환 입력/공간을 확인하세요.'));const m=multiply(inverse(b.toXYZD65),a.toXYZD65);return rgb=>{if(rgb.length!==3||!rgb.every(Number.isFinite))fail(t('display.color.rgbError', null, '유한 RGB가 필요합니다.'));return apply(m,rgb.map((v,i)=>channel(v,a,false,i))).map((v,i)=>channel(v,b,true,i));};}
  function convert(rgb,from,to){return converter(from,to)(rgb);}
  function surface(value={},environment=globalThis){const p=normalize(value),media=!!environment.matchMedia?.('(color-gamut: p3)').matches,selected=p.displaySpace,desired=selected==='srgb'?'srgb':selected==='auto'?(media?'display-p3':'srgb'):'display-p3';return {...p,selectedSpace:selected,colorSpace:desired,referenceSpace:selected==='auto'?spaces[desired].name:target(p).name,monitorP3Media:media,monitorICC:'browser/OS-managed; not web-readable',nativeReferenceSurface:['srgb','display-p3','auto'].includes(selected),bridge:selected==='icc'?'ICC reference → verified Canvas → browser/OS monitor':selected==='auto'?'legacy automatic':target(p).name+' → verified Canvas → browser/OS monitor'};}
  function matrix(value,sourceToXYZD65,actualSpace){const selected=target(value),sink=spaces[actualSpace];if(!sink||!['srgb','display-p3'].includes(actualSpace))fail(t('display.color.canvasError', null, '실제 Canvas sRGB/Display P3 표면만 지원합니다.'));return multiply(multiply(inverse(sink.toXYZD65),selected.toXYZD65),multiply(inverse(selected.toXYZD65),sourceToXYZD65));}
  function surfaceConverter(value,actualSpace){const m=matrix(value,spaces.srgb.toXYZD65,actualSpace),sink=spaces[actualSpace];if(actualSpace==='srgb')return rgb=>Array.from(rgb);return rgb=>apply(m,rgb.map(v=>channel(v,spaces.srgb,false))).map(v=>channel(v,sink,true));}
  function rgbToSurface(rgb,value,actualSpace){return surfaceConverter(value,actualSpace)(rgb);}
  function parseICC(bytes,name='ICC reference'){
    if(!(bytes instanceof Uint8Array)||bytes.length<132||bytes.length>262144)fail(t('display.color.sizeError', null, 'ICC 참조는 256KiB 이하 RGB matrix/TRC 파일만 지원합니다.'));
    const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),sig=o=>String.fromCharCode(...bytes.subarray(o,o+4)),fixed=o=>v.getInt32(o)/65536;
    if(v.getUint32(0)!==bytes.length||sig(36)!=='acsp'||sig(16)!=='RGB '||sig(20)!=='XYZ '||![2,4].includes(bytes[8])||!['mntr','scnr','spac'].includes(sig(12)))fail(t('display.color.versionError', null, 'RGB/XYZ PCS의 ICC v2/v4 matrix 참조만 지원합니다.'));
    const n=v.getUint32(128);if(n>128||132+n*12>bytes.length)fail(t('display.color.listError', null, 'ICC tag 목록이 올바르지 않습니다.'));const tags=new Map();
    for(let i=0;i<n;i++){const at=132+i*12,key=sig(at),offset=v.getUint32(at+4),length=v.getUint32(at+8);if(tags.has(key)||offset%4||offset<132+n*12||length<8||offset+length>bytes.length)fail(t('display.color.tagError', null, 'ICC tag 범위/중복 오류'));tags.set(key,{offset,length});}
    if([...tags.keys()].some(k=>/^(A2B|B2A|D2B|B2D)/.test(k)))fail(t('display.color.lutError', null, 'LUT/다차원 ICC는 참조 변환을 지원하지 않습니다.'));
    const xyz=tag=>{const entry=tags.get(tag);if(!entry||entry.length<20||sig(entry.offset)!=='XYZ ')fail(t('display.color.xyzError', null, 'ICC XYZ colorant가 없습니다.'));return [0,1,2].map(i=>fixed(entry.offset+8+i*4));};
    const curves=['rTRC','gTRC','bTRC'].map(tag=>{const entry=tags.get(tag);if(!entry||entry.length<12)fail(t('display.color.trcError', null, 'ICC TRC가 없습니다.'));const type=sig(entry.offset);let c;
      if(type==='curv'){const count=v.getUint32(entry.offset+8);if(count===0)c={kind:'gamma',gamma:1};else if(count===1&&entry.length>=14)c={kind:'gamma',gamma:v.getUint16(entry.offset+12)/256};else fail(t('display.color.sampleError', null, '샘플 TRC ICC는 현재 signed 참조를 지원하지 않습니다.'));}
      else if(type==='para'){const kind=v.getUint16(entry.offset+8);if(kind===0&&entry.length>=16)c={kind:'gamma',gamma:fixed(entry.offset+12)};else if([3,4].includes(kind)&&entry.length>=12+(kind===3?5:7)*4){const a=Array.from({length:kind===3?5:7},(_,i)=>fixed(entry.offset+12+i*4));c={kind:'parametric',parameters:[...a,...(kind===3?[0,0]:[])]};}else fail(t('display.color.curveError', null, '이 ICC parametric TRC 타입은 지원하지 않습니다.'));}else fail(t('display.color.unknownError', null, '알 수 없는 ICC TRC'));validateCurve(c);return c;});
    const columns=['rXYZ','gXYZ','bXYZ'].map(xyz),profile={version:1,name:String(name).slice(0,200),iccVersion:bytes[8],deviceClass:sig(12),byteLength:bytes.length,whitePCS:[fixed(68),fixed(72),fixed(76)],whiteTag:xyz('wtpt'),matrixPCS:[0,1,2].map(i=>columns.map(c=>c[i])),curves,tags:[...tags.keys()],reference:'display-relative',signedPolicy:'odd-symmetric-gamma-parametric-v1',application:'reference-coordinates-only; browser/OS owns monitor profile'};return structuredClone(descriptor(profile));
  }
  return {spaces,selections,D65,D50,identity,multiply,inverse,apply,adapt,primaries,normalize,target,surface,matrix,surfaceConverter,rgbToSurface,converter,convert,channel,parseICC,descriptor,curveDecode,curveEncode};
});
