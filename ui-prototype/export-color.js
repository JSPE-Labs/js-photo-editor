(function(root,factory){const api=factory();root.ExportColor=api;if(typeof module==='object'&&module.exports)module.exports=api;})(globalThis,function(){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const spaces={
    srgb:{name:'sRGB',xy:[.64,.33,.30,.60,.15,.06,.3127,.3290],xyz:[[.41239079926595934,.357584339383878,.1804807884018343],[.21263900587151027,.715168678767756,.07219231536073371],[.01933081871559185,.11919477979462598,.9505321522496607]]},
    'display-p3':{name:'Display P3',xy:[.68,.32,.265,.69,.15,.06,.3127,.3290],xyz:[[.4865709486482162,.26566769316909306,.1982172852343625],[.2289745640697488,.6917385218365064,.079286914093745],[0,.04511338185890264,1.043944368900976]]},
    rec2020:{name:'Rec.2020',xy:[.708,.292,.170,.797,.131,.046,.3127,.3290],xyz:[[.6369580483012914,.14461690358620832,.1688809751641721],[.2627002120112671,.6779980715188708,.05930171646986196],[0,.028072693049087428,1.060985057710791]]},
  };
  const clamp=n=>Math.max(0,Math.min(1,n));
  function normalize(value){return {mode:value?.mode??'sdr',gamut:value?.gamut??'srgb',referenceWhite:value?.referenceWhite??203};}
  function validate(value,format,bits,fields){const report=(field,message)=>{fields?.push(field);errors.push(message);};const c=normalize(value),errors=[];if(value!==undefined&&(!value||typeof value!=='object'||Array.isArray(value)))report('colorMode',t('export.color.settingsError', null, '출력 색상 설정이 올바르지 않습니다.'));if(!['sdr','pq','linear'].includes(c.mode)||!Object.hasOwn(spaces,c.gamut))report('colorMode',t('export.color.modeError', null, '지원하는 출력 색상 모드를 선택하세요.'));if(!Number.isFinite(c.referenceWhite)||c.referenceWhite<80||c.referenceWhite>500)report('referenceWhite',t('export.color.whiteError', null, 'HDR 기준 백색은80~500nit입니다.'));if(c.mode==='pq'&&(format!=='png'||bits!==16||c.gamut!=='rec2020'))report('colorMode',t('export.color.pqError', null, 'PQ HDR은 Rec.2020 PNG16bit로 출력합니다.'));if(c.mode==='linear'&&(!['exr','dng'].includes(format)||![16,32].includes(bits)))report('colorMode',t('export.color.linearError', null, '선형 출력은 OpenEXR 또는 DNG 16/32bit를 선택하세요.'));if(format==='dng'&&c.mode!=='linear')report('colorMode',t('export.color.dngError', null, 'DNG는 선형 출력을 사용하세요.'));if(format==='exr'&&c.mode!=='linear')report('colorMode',t('export.color.exrError', null, 'OpenEXR은 선형 HDR 출력을 사용하세요.'));return errors;}
  function multiply(a,b){return a.map(row=>b[0].map((_,col)=>row.reduce((sum,n,k)=>sum+n*b[k][col],0)));}
  function inverse(m){const [a,b,c]=m[0],[d,e,f]=m[1],[g,h,i]=m[2],det=a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);return [[e*i-f*h,c*h-b*i,b*f-c*e],[f*g-d*i,a*i-c*g,c*d-a*f],[d*h-e*g,b*g-a*h,a*e-b*d]].map(row=>row.map(n=>n/det));}
  const matrices=Object.fromEntries(Object.keys(spaces).map(key=>[key,key==='srgb'?[[1,0,0],[0,1,0],[0,0,1]]:multiply(inverse(spaces[key].xyz),spaces.srgb.xyz)]));
  function linearize(v){const a=Math.abs(v);return Math.sign(v)*(a<=.04045?a/12.92:((a+.055)/1.055)**2.4);}
  function srgbEncode(v){return v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055;}
  function rec2020Encode(v){return v<.018053968510807?4.5*v:1.09929682680944*v**.45-.09929682680944;}
  function pqEncode(nits){const y=(Math.max(0,Math.min(10000,nits))/10000)**(2610/16384);return ((3424/4096+(2413/128)*y)/(1+(2392/128)*y))**(2523/32);}
  function converter(value,bits){
    const c=normalize(value),m=matrices[c.gamut];if(!m||!['sdr','pq','linear'].includes(c.mode))throw Error(t('export.color.spaceError', null, '출력 색 공간이 올바르지 않습니다.'));const max=bits===16?65535:255,factor=bits===16?257:1,encode=c.gamut==='rec2020'?rec2020Encode:srgbEncode,finite=n=>Number.isFinite(n)?n:0;
    if(c.mode==='sdr'&&c.gamut==='srgb')return (r,g,b,a,out,i)=>{out[i]=Math.round(Math.max(0,Math.min(255,finite(r)))*factor);out[i+1]=Math.round(Math.max(0,Math.min(255,finite(g)))*factor);out[i+2]=Math.round(Math.max(0,Math.min(255,finite(b)))*factor);out[i+3]=Math.round(Math.max(0,Math.min(255,finite(a)))*factor);};
    const output=c.mode==='linear'?v=>{const n=finite(v);if(Math.abs(n)>3.4028234663852886e38)throw Error(t('export.color.overflowError', null, '선형 HDR 결과가 FLOAT32 범위를 초과했습니다.'));return n;}:c.mode==='pq'?v=>Math.round(pqEncode(finite(v)*c.referenceWhite)*max):v=>Math.round(clamp(encode(clamp(finite(v))))*max);
    return (r,g,b,a,out,i)=>{const x=linearize(r/255),y=linearize(g/255),z=linearize(b/255);
      out[i]=output(m[0][0]*x+m[0][1]*y+m[0][2]*z);out[i+1]=output(m[1][0]*x+m[1][1]*y+m[1][2]*z);out[i+2]=output(m[2][0]*x+m[2][1]*y+m[2][2]*z);out[i+3]=c.mode==='linear'?clamp(finite(a)/255):Math.round(clamp(finite(a)/255)*max);
    };
  }
  const adaptation=[[1.0479297925449969,.022946870601609652,-.05019226628920524],[.02962780877005599,.9904344267538799,-.017073799063418826],[-.009243058152591178,.015055144896577895,.7518742814281371]];
  function profile(gamut){
    if(!Object.hasOwn(spaces,gamut))throw Error(t('export.color.gamutError', null, '알 수 없는 ICC 색역'));
    const ascii=text=>Uint8Array.from(text,c=>c.charCodeAt(0)),join=parts=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;},fixed=n=>{const b=new Uint8Array(4);new DataView(b.buffer).setInt32(0,Math.round(n*65536));return b;};
    const xyz=v=>join([ascii('XYZ '),new Uint8Array(4),...v.map(fixed)]),mluc=text=>{const out=new Uint8Array(28+text.length*2),v=new DataView(out.buffer);out.set(ascii('mluc'));v.setUint32(8,1);v.setUint32(12,12);out.set(ascii('enUS'),16);v.setUint32(20,text.length*2);v.setUint32(24,28);[...text].forEach((c,i)=>v.setUint16(28+i*2,c.charCodeAt(0)));return out;};
    const pcs=multiply(adaptation,spaces[gamut].xyz);
    const params=gamut==='rec2020'?[1/.45,1/1.09929682680944,.09929682680944/1.09929682680944,1/4.5,.081242858298635,0,0]:[2.4,1/1.055,.055/1.055,1/12.92,.04045,0,0];
    const trc=join([ascii('para'),new Uint8Array(4),Uint8Array.of(0,4,0,0),...params.map(fixed)]);
    const tags=[['desc',mluc(spaces[gamut].name+' output')],['cprt',mluc('Generated by JS Photo Editor')],['wtpt',xyz([.9642,1,.8249])],['chad',join([ascii('sf32'),new Uint8Array(4),...adaptation.flat().map(fixed)])],...['r','g','b'].map((k,col)=>[k+'XYZ',xyz(pcs.map(row=>row[col]))]),...['r','g','b'].map(k=>[k+'TRC',trc])];
    let size=132+tags.length*12;for(const [,data]of tags)size+=(data.length+3)&~3;const out=new Uint8Array(size),v=new DataView(out.buffer);v.setUint32(0,size);out.set(ascii('JSPE'),4);v.setUint32(8,0x04300000);out.set(ascii('mntrRGB XYZ '),12);[2026,10,19,0,0,0].forEach((n,i)=>v.setUint16(24+i*2,n));out.set(ascii('acspMSFT'),36);v.setUint32(64,1);out.set(join([fixed(.9642),fixed(1),fixed(.8249)]),68);out.set(ascii('JSPE'),80);v.setUint32(128,tags.length);let at=132+tags.length*12;tags.forEach(([name,data],i)=>{const pos=132+i*12;out.set(ascii(name),pos);v.setUint32(pos+4,at);v.setUint32(pos+8,data.length);out.set(data,at);at+=(data.length+3)&~3;});return out;
  }
  return {spaces,adaptation,normalize,validate,multiply,inverse,matrices,linearize,srgbEncode,rec2020Encode,pqEncode,converter,profile};
});
