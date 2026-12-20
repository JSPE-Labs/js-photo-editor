(function(root){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const node=typeof module==='object'&&module.exports;
  const invalid=message=>{throw Error(message);};
  const finite=(v,limit=1e6)=>Number.isFinite(v)&&Math.abs(v)<=limit;
  const styles={Standard:[1.55,.24,.32,.14],Vivid:[1.65,.32,.30,.28],Neutral:[1.20,.10,.22,.04]};
  const defaults={mode:'A',style:'Standard',stack:false,profiles:[],lrId:null,lutId:null};
  const keys={Exposure2012:'exposure',Contrast2012:'contrast',Highlights2012:'highlights',
    Shadows2012:'shadows',Whites2012:'whites',Blacks2012:'blacks',Clarity2012:'clarity',Vibrance:'vibrance',Saturation:'saturation'};

  function checkCurve(points){
    if(!Array.isArray(points)||points.length<2||points.length>65536||
      points.some(([x,y],i)=>!finite(x,1)||x<0||!finite(y,16)||i&&x<=points[i-1][0]))
      invalid(t('raw.profile.curveOrder.error', null, '톤 커브의 좌표와 순서를 확인하세요.'));
    return points;
  }
  function parseXmp(xml){
    if(typeof xml!=='string'||/<!DOCTYPE/i.test(xml))invalid(t('raw.profile.xmpFormat.error', null, 'XMP 형식을 확인하세요.'));
    if(root.DOMParser&&new DOMParser().parseFromString(xml,'application/xml').querySelector('parsererror'))invalid(t('raw.profile.xmpXml.error', null, 'XMP XML을 읽을 수 없습니다.'));
    const clean=s=>s.replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').trim();
    const element=key=>xml.match(new RegExp('<crs:'+key+'\\b[^>]*>([\\s\\S]*?)</crs:'+key+'>'))?.[1];
    const field=key=>{
      const value=xml.match(new RegExp('\\bcrs:'+key+'\\s*=\\s*(["\\x27])(.*?)\\1'))?.[2]||element(key);
      if(value!=null)return clean(value.match(/<rdf:li\b[^>]*>([\s\S]*?)<\/rdf:li>/)?.[1]??value);
    };
    const name=field('Name')||field('Look')||'',adjustments={};
    for(const [key,setting] of Object.entries(keys)){
      const v=field(key);if(v==null)continue;
      if(!v||!finite(Number(v),setting==='exposure'?20:100))invalid(t('raw.profile.xmpValue.error', { field: key }, '잘못된 XMP 값 · {field}'));
      adjustments[setting]=Number(v);
    }
    const text=element('ToneCurvePV2012')??field('ToneCurvePV2012');
    let curve;
    if(text!=null){
      const numbers=clean(text).split(/[\s,;]+/).map(Number);
      curve=checkCurve(Array.from({length:Math.ceil(numbers.length/2)},(_,i)=>[numbers[2*i]/255,numbers[2*i+1]/255]));
    }
    if(!curve&&!Object.keys(adjustments).length)invalid(t('raw.profile.xmpEmpty.error', null, '이 XMP에 적용할 수 있는 보정 값이나 톤 커브가 없습니다.'));
    return {kind:'xmp',name,adjustments,...(curve?{curve}:{})};
  }

  // Camera profiles use TIFF IFD0, with either TIFF 42 or the standalone DCP signature.
  function parseDcp(bytes){
    const view=ArrayBuffer.isView(bytes)?new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength):new DataView(bytes);
    const le=view.getUint16(0)===0x4949;
    const u16=i=>view.getUint16(i,le),u32=i=>view.getUint32(i,le),i32=i=>view.getInt32(i,le);
    if((!le&&u16(0)!==0x4d4d)||![42,0x4352].includes(u16(2)))invalid(t('raw.profile.dcpHeader.error', null, 'DCP 헤더를 확인하세요.'));
    const ifd=u32(4),count=u16(ifd),tags=new Map();
    if(ifd<8||ifd+2+count*12>view.byteLength)invalid(t('raw.profile.dcpDirectory.error', null, 'DCP 디렉터리 오류'));
    for(let i=0;i<count;i++){const at=ifd+2+12*i;tags.set(u16(at),at);}
    function read(tag){
      const at=tags.get(tag);if(at==null)return;
      const type=u16(at+2),n=u32(at+4),stride=({1:1,2:1,3:2,4:4,5:8,9:4,10:8,11:4,12:8})[type];
      const offset=n*stride>4?u32(at+8):at+8;
      if(!stride||!n||n>2000000||offset+n*stride>view.byteLength)invalid(t('raw.profile.dcpLength.error', { tag }, 'DCP 태그 길이 오류 · {tag}'));
      if(type===2)return new TextDecoder().decode(new Uint8Array(view.buffer,view.byteOffset+offset,n)).split('\0')[0];
      const get=({1:i=>view.getUint8(i),3:u16,4:u32,5:i=>u32(i)/u32(i+4),9:i32,10:i=>i32(i)/i32(i+4),
        11:i=>view.getFloat32(i,le),12:i=>view.getFloat64(i,le)})[type];
      const data=Array.from({length:n},(_,i)=>get(offset+i*stride));
      if(!data.every(x=>finite(x)))invalid(t('raw.profile.dcpNumber.error', { tag }, 'DCP 수치 오류 · {tag}'));
      return data;
    }
    const p={kind:'dcp',name:read(50936)||'',adjustments:{exposure:read(51109)?.[0]??0}};
    if(!finite(p.adjustments.exposure,20)||typeof p.name!=='string')invalid(t('raw.profile.dcpMetadata.error', null, 'DCP 이름 또는 기본 노출 오류'));
    const pairs=read(50940);
    if(pairs)p.curve=checkCurve(Array.from({length:Math.ceil(pairs.length/2)},(_,i)=>pairs.slice(i*2,i*2+2)));
    // DWG is D65. Prefer the daylight calibration of a dual-illuminant profile.
    for(const [key,tag] of [['matrix1',50721],['matrix2',50722]]){
      const m=read(tag);if(!m)continue;
      if(m.length!==9)invalid(t('raw.profile.dcpMatrixRequired.error', null, 'RGB DCP 색상 행렬이 필요합니다.'));
      p[key]=[m.slice(0,3),m.slice(3,6),m.slice(6)];
    }
    for(const [key,tag] of [['hue1',50938],['hue2',50939],['look',50982]]){
      const data=read(tag);if(!data)continue;
      const dims=read(key==='look'?50981:50937),encoding=read(key==='look'?51108:51107)?.[0]||0;
      checkTable({dims,data,encoding});p[key]={dims,data,encoding};
    }
    validate(p);
    if(!p.curve&&!p.matrix1&&!p.matrix2&&!p.look&&!p.hue1&&!p.hue2&&!tags.has(51109))invalid(t('raw.profile.dcpEmpty.error', null, '사용 가능한 DCP 데이터가 없습니다.'));
    return p;
  }
  function checkTable({dims,data,encoding}){
    if(dims?.length!==3||!dims.every(n=>Number.isInteger(n)&&n>0)||dims[1]<2||![0,1].includes(encoding)||
      !Array.isArray(data)||data.length!==3*dims[0]*dims[1]*dims[2]||!data.every(x=>finite(x,3600)))invalid(t('raw.profile.dcpTable.error', null, 'DCP 색상표 오류'));
  }
  function parseCube(text,filename){
    const doc=node?require('./scene-lut-document.js'):root.SceneLutDocument;
    const input={gamut:'srgb',transfer:'srgb',white:'D65',reference:'display-relative'};
    const {min,max}=doc.inspect(text);
    const lut=doc.parse(text,{filename,colorContract:doc.descriptor(input,input,{min,max,provenance:{origin:'raw-default-srgb'}})});
    return {kind:'cube',name:lut.title||filename,lut};
  }

  function settings(config,asset){
    const {mode,style}=config;
    if(mode==='C')return {processingModel:'scene-dwg-v1'};
    if(mode==='B'&&config.presetId){
      if(!asset||asset.id!==config.presetId||asset.processingModel!=='scene-dwg-v1')invalid(t('raw.profile.presetModel.error', null, '선형 DWG 프리셋을 선택하세요.'));
      return structuredClone(asset.items[0].settings);
    }
    // Preserve the old unlinked profile for callers replaying pre-link recipes.
    if(mode==='A'||mode==='B'){
      const [exposure,contrast,roll,vibrance]=mode==='B'?[1.6,.12,.25,.18]:styles[style];
      return {processingModel:'scene-dwg-v1',exposure,rawProfile:{kind:'look',name:mode==='B'?t('raw.profile.legacyB.label', null, '안 B'):style,contrast,roll,vibrance}};
    }
    if(!asset)invalid(t('raw.profile.fileRequired.error', null, '먼저 프로필 파일을 선택하세요.'));
    const {adjustments,lut,...rawProfile}=asset;
    return {processingModel:'scene-dwg-v1',...adjustments,rawProfile,...(lut?{lut}:{})};
  }

  const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
  const dot=(v,r,g,b)=>v[0]*r+v[1]*g+v[2]*b;
  function matrices(S){
    const to=S.multiply([[.4122214708,.5363325363,.0514459929],[.2119034982,.6806995451,.1073969566],
      [.0883024619,.2817188376,.6299787005]],S.matrix('dwg','srgb'));
    return {to,from:S.inverse(to)};
  }
  function lookKernel(p,S){
    const {to,from}=matrices(S),Y=S.xyz.dwg[1],k=p.roll*3;
    return (r,g,b)=>{
      const y=dot(Y,r,g,b);if(y<=.00001)return [r,g,b];
      let t=y*(1+p.contrast*(y-.18)/(y+.18));
      if(t>.55&&k>0)t=.55+Math.log1p((t-.55)*k)/k;
      const gain=t/y;r*=gain;g*=gain;b*=gain;
      if(!p.vibrance||t>=2.2)return [r,g,b];
      let l=Math.cbrt(dot(to[0],r,g,b)),m=Math.cbrt(dot(to[1],r,g,b)),s=Math.cbrt(dot(to[2],r,g,b));
      const L=.2104542553*l+.793617785*m-.0040720468*s;
      const boost=p.vibrance*(1-smooth(.65,2.2,t))*(1-.65*smooth(.10,.45,Math.hypot(l-L,m-L,s-L)/Math.max(L,.001)));
      l=(l+(l-L)*boost)**3;m=(m+(m-L)*boost)**3;s=(s+(s-L)*boost)**3;
      return [dot(from[0],l,m,s),dot(from[1],l,m,s),dot(from[2],l,m,s)];
    };
  }
  function shader(S){
    const {to,from}=matrices(S);
    const mat=m=>'mat3x3f('+m.map((_,i)=>'vec3f('+m.map(r=>r[i].toPrecision(12)).join(',')+')').join(',')+')';
    return `
    fn develop(rgb:vec3f,contrast:f32,roll:f32,vibrance:f32)->vec3f{
      let y=dot(rgb,vec3f(${S.xyz.dwg[1]}));
      if(y<=.00001){return rgb;}
      var t=y*(1.0+contrast*(y-.18)/(y+.18));
      let k=roll*3.0;
      if(t>.55 && k>0){t=.55+log(1.0+(t-.55)*k)/k;}
      let lit=rgb*(t/y);
      if(vibrance==0 || t>=2.2){return lit;}
      let cones=${mat(to)}*lit;
      let q=sign(cones)*pow(abs(cones),vec3f(1.0/3.0));
      let L=dot(q,vec3f(.2104542553,.793617785,-.0040720468));
      let delta=q-vec3f(L);
      let protect=(1.0-smoothstep(.65,2.2,t))*(1.0-.65*smoothstep(.10,.45,length(delta)/max(L,.001)));
      let boosted=q+delta*(vibrance*protect);
      return ${mat(from)}*(boosted*boosted*boosted);
    }`;
  }

  // Shape-preserving cubic Hermite. Continue the end tangent with a positive
  // minimum slope so a horizontal last segment cannot flatten extended white.
  function curveKernel(points){
    const slopes=points.slice(1).map(([x,y],i)=>(y-points[i][1])/(x-points[i][0]));
    const d=points.map((_,i)=>{
      const a=slopes[i-1],b=slopes[i];
      return i===0?b:i===slopes.length?Math.max(.25,a):a*b>0?2*a*b/(a+b):0;
    });
    return x=>{
      let i=0,j=points.length-1;
      if(x<=points[0][0])return points[0][1]+(x-points[0][0])*d[0];
      if(x>=points[j][0])return points[j][1]+(x-points[j][0])*d[j];
      while(j-i>1){const mid=(i+j)>>1;if(x<points[mid][0])j=mid;else i=mid;}
      const h=points[j][0]-points[i][0],t=(x-points[i][0])/h;
      return points[i][1]+(points[j][1]-points[i][1])*t*t*(3-2*t)+h*t*(1-t)*((1-t)*d[i]-t*d[j]);
    };
  }

  // DCP tables are value-major with saturation as the fastest axis.
  function hsv(rgb,{data,dims:[H,S,V],encoding},color){
    const [r,g,b]=rgb,max=Math.max(r,g,b),min=Math.min(r,g,b),span=max-min;
    if(max<=0)return rgb;
    let h=span===0?0:((max===r?(g-b)/span:max===g?2+(b-r)/span:4+(r-g)/span)+6)%6;
    const sat=span/max,x=h*H/6,y=Math.min(sat,1)*(S-1),z=Math.min(1,encoding?color.encode(max):max)*(V-1);
    const ix=Math.floor(x),iy=Math.floor(y),iz=Math.floor(z);
    let hue=0,scale=0,value=0;
    for(let k=0;k<2;k++)for(let j=0;j<2;j++)for(let i=0;i<2;i++){
      const weight=(i?x-ix:1-x+ix)*(j?y-iy:1-y+iy)*(k?z-iz:1-z+iz);
      if(!weight)continue;
      const n=((iz+k)*H*S+((ix+i)%H)*S+iy+j)*3;
      hue+=weight*data[n];scale+=weight*data[n+1];value+=weight*data[n+2];
    }
    h=((h+hue/60)%6+6)%6;
    const v=encoding?color.decode(color.encode(max)*value):max*value,c=v*sat*scale;
    const channel=n=>v-c*Math.max(0,Math.min(1,(h+n)%6,4-(h+n)%6));
    return [channel(5),channel(3),channel(1)];
  }
  function validate(p){
    if(!['look','xmp','dcp','cube'].includes(p.kind))invalid(t('raw.profile.unknownKind.error', null, '지원하지 않는 RAW 프로필입니다.'));
    if(p.kind==='look'&&(!finite(p.contrast,.6)||!finite(p.vibrance,.8)||!finite(p.roll,1)||p.roll<0))invalid(t('raw.profile.lookRange.error', null, '프로필 보정 범위 오류'));
    if(p.curve)checkCurve(p.curve);
    for(const table of [p.hue1,p.hue2,p.look])if(table)checkTable(table);
    for(const m of [p.matrix1,p.matrix2]){
      if(!m)continue;
      if(!Array.isArray(m)||m.length!==3||!m.every(row=>Array.isArray(row)&&row.length===3&&row.every(x=>finite(x,100))))invalid(t('raw.profile.matrixShape.error', null, 'DCP 행렬 오류'));
      const [[a,b,c],[d,e,f],[g,h,i]]=m;
      if(Math.abs(a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g))<1e-10)invalid(t('raw.profile.singularMatrix.error', null, 'DCP 행렬을 역변환할 수 없습니다.'));
    }
  }
  function prepare(p,S,cameraToDWG,mix=1){
    if(!p||p.kind==='cube'||mix===0)return null;
    const curve=p.curve&&curveKernel(p.curve),look=p.kind==='look'&&lookKernel(p,S);
    let convert,toRGB,fromRGB;
    const m=p.matrix2||p.matrix1,hue=p.hue2||p.hue1;
    if(m&&cameraToDWG){
      // Recover white-balanced camera values, then invert the white-normalized
      // XYZ -> camera calibration. Never treat DWG channels as sensor samples.
      const cam=S.multiply(m,S.xyz.dwg).map(row=>row.map(x=>x/row.reduce((a,b)=>a+b,0)));
      convert=S.multiply(S.inverse(cam),S.inverse(cameraToDWG));
      if(!convert.flat().every(x=>finite(x,100)))invalid(t('raw.profile.singularTransform.error', null, 'DCP 색상 행렬을 역변환할 수 없습니다.'));
    }
    if(hue||p.look){
      // D65-adapted linear ProPhoto primaries.
      const xyz=[[.755603,.112785,.082068],[.268338,.71510,.016562],[.00391,-.01292,1.09807]];
      toRGB=S.multiply(S.inverse(xyz),S.xyz.dwg);fromRGB=S.inverse(toRGB);
    }
    return (r,g,b)=>{
      let rgb=look?look(r,g,b):[r,g,b];
      if(convert)rgb=S.transform(rgb,convert);
      if(toRGB){
        rgb=S.transform(rgb,toRGB);
        if(hue)rgb=hsv(rgb,hue,S);
        if(p.look)rgb=hsv(rgb,p.look,S);
        rgb=S.transform(rgb,fromRGB);
      }
      if(curve){
        const y=dot(S.xyz.dwg[1],...rgb);
        if(y>1e-7){const gain=curve(y)/y;rgb=rgb.map(v=>v*gain);}
      }
      return mix===1?rgb:rgb.map((v,i)=>[r,g,b][i]*(1-mix)+v*mix);
    };
  }

  // A saved Work owns its settings. Deleting a library item cannot invalidate it.
  function contains(step){
    return !!(step.defaultProfile||step.settings?.rawProfile||step.operations?.some(contains));
  }
  function requiresCard(preset){
    return preset.items.length!==1||preset.items.some(step=>step.operations?.length||step.type||step.enabled===false);
  }
  function candidate(work,config,asset,blank){
    const next={...work,steps:work.steps.filter(step=>!step.defaultProfile),rawBase:null};
    const value=settings(config,asset);
    if(config.mode==='B'&&config.presetId&&(config.stack||requiresCard(asset))){
      const previous=work.steps.find(step=>step.defaultProfile);
      const id=previous?.id??next.nextId++,items=structuredClone(asset.items);
      const card=requiresCard(asset)?{operations:items,settings:blank()}:items[0];
      next.steps.push({...card,id,name:asset.name,defaultProfile:true,icons:[]});
    }else if(config.stack){
      const previous=work.steps.find(step=>step.defaultProfile);
      const id=previous?.id??next.nextId++;
      next.steps.push({id,name:t('raw.profile.card.label', null, '프로필'),defaultProfile:true,settings:{...blank(),...value},icons:[]});
    }else if(config.mode!=='C')next.rawBase=value;
    if(!next.steps.some(s=>!s.defaultProfile))next.steps.unshift({id:next.nextId++,name:t('raw.profile.initialCard.label', null, '새 작업 1'),settings:blank(),icons:[]});
    if(!next.steps.some(s=>s.id===next.activeId)||!work.editIntent?.userModified)next.activeId=next.steps[0].id;
    return next;
  }
  function pristine(work,blank){
    const intent=work.editIntent;
    if(intent?.version!==1||intent.origin!=='automatic-default'||intent.userModified!==false)return false;
    const ordinary=work.steps.filter(step=>!step.defaultProfile);
    return ordinary.length===1&&ordinary[0].id===1&&!ordinary[0].operations?.length&&ordinary[0].enabled!==false&&
      JSON.stringify(ordinary[0].settings)===JSON.stringify(blank());
  }
  const selection=mode=>mode==='lr'?'lrId':mode==='lut'?'lutId':null;
  function library(storage,schema,presets=()=>[]){
    const key='rawDefaultProfile',assets=new Map();
    let config=schema.readLocalStorage(storage,key,key,structuredClone(defaults)),database;
    async function store(method,id,value){
      database??=new Promise((resolve,reject)=>{
        const request=indexedDB.open('jspe-raw-profiles',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('assets');
        request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
      });
      const db=await database;
      return new Promise((resolve,reject)=>{
        const tx=db.transaction('assets',method==='get'?'readonly':'readwrite'),table=tx.objectStore('assets');
        const request=method==='put'?table.put(value,id):table[method](id);
        tx.oncomplete=()=>resolve(request.result);tx.onabort=()=>reject(tx.error);
      });
    }
    function save(patch){
      config=schema.writeLocalStorage(storage,key,key,{...config,...patch});
    }
    const ready=Promise.all(config.profiles.map(async({id})=>{
      try{const asset=await store('get',id);if(asset)assets.set(id,asset);}catch{/* Keep settings readable when the file store is unavailable. */}
    }));
    async function add(file){
      if(file.size>20*1024*1024)invalid(t('raw.profile.fileSize.error', null, '20 MiB 이하의 파일을 선택하세요.'));
      const ext=file.name.split('.').pop().toLowerCase(),mode=ext==='cube'?'lut':'lr';
      const asset=ext==='cube'?parseCube(await file.text(),file.name):ext==='dcp'?parseDcp(await file.arrayBuffer()):
        ext==='xmp'?parseXmp(await file.text()):invalid(t('raw.profile.fileType.error', null, 'DCP, XMP 또는 CUBE 파일을 선택하세요.'));
      asset.name||=file.name;
      root.SceneWork.assertSetting(settings({mode},asset));
      const id=crypto.randomUUID(),entry={id,mode,name:asset.name,filename:file.name};
      await store('put',id,asset);
      try{save({profiles:[...config.profiles,entry],mode,[selection(mode)]:id});}
      catch(error){await store('delete',id);throw error;}
      assets.set(id,asset);
    }
    async function remove(){
      const field=selection(config.mode),id=config[field],profiles=config.profiles.filter(item=>item.id!==id);
      const next=profiles.find(item=>item.mode===config.mode);
      save({profiles,[field]:next?.id||null,...(!next?{mode:'A'}:{})});
      assets.delete(id);await store('delete',id);
    }
    return {ready,add,remove,save,get config(){return config;},
      get presets(){return presets().filter(p=>p.processingModel==='scene-dwg-v1'&&p.items.length);},
      get asset(){return config.mode==='B'?this.presets.find(p=>p.id===config.presetId):assets.get(config[selection(config.mode)]);},
      get available(){return config.mode==='B'?!!this.asset:!selection(config.mode)||!!this.asset;}};
  }

  function bind(page,lib,controller){
    const el=name=>page.querySelector('[data-raw="'+name+'"]');
    const mode=el('mode'),style=el('style'),stack=el('stack'),list=el('list'),file=el('file'),message=el('status');
    function refresh(){
      const config=lib.config,field=selection(config.mode);
      mode.value=config.mode;style.value=config.style;stack.checked=config.stack;
      el('styles').hidden=config.mode!=='A';el('imports').hidden=!field;
      const linked=config.mode==='B',preset=el('preset');
      el('presets').hidden=!linked;
      preset.replaceChildren(new Option(t('raw.profile.preset.placeholder', null, '프리셋 선택…'),''));
      for(const item of lib.presets)preset.add(new Option(item.name,item.id));
      preset.value=linked&&lib.asset?config.presetId:'';
      preset.disabled=preset.length===1;
      stack.disabled=linked&&!!lib.asset&&requiresCard(lib.asset);
      if(stack.disabled)stack.checked=true;
      el('lutNote').hidden=config.mode!=='lut';
      file.accept=config.mode==='lut'?'.cube':'.dcp,.xmp';
      list.replaceChildren();
      for(const entry of config.profiles.filter(x=>x.mode===config.mode)){
        list.add(new Option(entry.name===entry.filename?entry.name:entry.name+' · '+entry.filename,entry.id));
      }
      if(!list.length)list.add(new Option(t('raw.profile.files.empty', null, '저장된 파일 없음'),''));
      list.value=config[field]||'';list.disabled=el('delete').disabled=!config[field];
      el('apply').disabled=!lib.available||!controller.canApply();
      el('detail').textContent=stack.checked?t('raw.profile.stack.description', null, '새 작업 1 아래에 편집할 수 있는 프로필 카드를 만듭니다.'):t('raw.profile.base.description', null, '작업스택 아래에서 적용합니다. 새 작업 1은 보정 값 0으로 시작합니다.');
      if(stack.disabled)el('detail').textContent=t('raw.profile.preset.description', null, '처리 순서를 유지하기 위해 프리셋을 프로필 카드로 적용합니다.');
      message.textContent=linked&&!lib.available?(preset.disabled?t('raw.profile.preset.empty', null, '선형 DWG 사진에서 프리셋을 먼저 저장하세요.'):t('raw.profile.preset.hint', null, '연결할 선형 DWG 프리셋을 선택하세요. 선택 전에는 적용하지 않습니다.')):
        field&&!lib.available?t('raw.profile.import.hint', null, '파일을 가져오면 기본값으로 저장됩니다.'):'';
    }
    async function run(operation,force=false){
      try{
        await operation();refresh();
        if(lib.available&&controller.canApply())message.textContent=controller.apply(force);
      }catch(error){refresh();message.textContent=error.message;}
    }
    mode.onchange=()=>run(()=>lib.save({mode:mode.value}));
    el('preset').onchange=()=>run(()=>lib.save({presetId:el('preset').value||null}));
    style.onchange=()=>run(()=>lib.save({style:style.value}));
    stack.onchange=()=>run(()=>lib.save({stack:stack.checked}));
    list.onchange=()=>run(()=>lib.save({[selection(mode.value)]:list.value}));
    el('import').onclick=()=>{file.value='';file.click();};
    file.onchange=()=>{if(file.files.length)run(()=>lib.add(file.files[0]));};
    el('delete').onclick=()=>run(()=>lib.remove());
    el('apply').onclick=()=>run(()=>{},true);
    lib.ready.then(refresh);
    return refresh;
  }
  const api={parseDcp,parseXmp,parseCube,settings,defaults,validate,prepare,shader,library,bind,candidate,pristine,contains};
  if(node)module.exports=api;
  root.RawDefaultProfile=api;
})(globalThis);
