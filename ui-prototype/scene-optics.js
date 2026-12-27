(function(root){
  'use strict';
  const node=typeof module==='object'&&module.exports;
  let database,pending;
  async function load(){
    if(database)return database;
    if(node)return database=require('./lensfun-db.json');
    pending ||= fetch('/lensfun-db.json').then(r=>{
      if(!r.ok)throw Error('Lensfun '+r.status);
      return r.json();
    }).then(db=>database=db).finally(()=>pending=null);
    return pending;
  }
  const active=o=>!!(o&&(o.lensfun||o.ca||o.purple||o.green||o.distortion||o.vignetting||o.vertical||o.horizontal||o.tilt));
  const norm=s=>String(s||'').toLowerCase().replace(/f\s*\/\s*/g,'f').replace(/[^a-z0-9.]/g,'');
  const tokens=s=>String(s||'').toLowerCase().match(/[a-z]+|\d+(?:\.\d+)?/g)||[];
  const idOf=row=>row[0]+'|'+row[1]+'|'+row[2].join(',')+'|'+row[3];
  const brands=new WeakMap();
  const makerKey=name=>name.trim().toLowerCase().replace(/^carl\s+zeiss\b/,'zeiss').match(/^[\p{L}\d]+/u)?.[0];
  function lensBrand(name,db){
    // Only explicit lens brands constrain auto matching. A mount prefix like
    // "E" carries no manufacturer information about a third-party lens.
    if(!brands.has(db)){
      const known=new Set(['canon','sony','nikon','fujifilm','sigma','tamron']);
      for(const [maker] of db.lenses)known.add(makerKey(maker));
      brands.set(db,known);
    }
    const words=String(name).toLowerCase().replace(/\bnikkor\b/,'nikon').replace(/\bfujinon\b/,'fujifilm').match(/[\p{L}\d]+/gu)||[];
    return words.find(word=>brands.get(db).has(word));
  }
  const cleanText=s=>typeof s==='string'?s.replace(/\0/g,'').trim().replace(/\s+/g,' '):'';
  const firstText=(...vals)=>{
    for(const v of vals){
      const s=cleanText(v);
      if(s)return s;
    }
    return '';
  };
  const firstPositive=(...vals)=>{
    for(const v of vals){
      if(v===null||v===undefined||v==='')continue;
      const n=Number(v);
      if(Number.isFinite(n)&&n>0)return n;
    }
    return 0;
  };
  function normalizeMeta(meta={}){
    if(!meta||typeof meta!=='object')return {make:'',model:'',lensModel:'',focalLength:0,aperture:0,cropFactor:0};
    const make=firstText(meta.make,meta.Make,meta.camera_make,meta.normalized_make);
    const model=firstText(meta.cameraModel,meta.model,meta.Model,meta.camera_model,meta.normalized_model);
    const lensModel=firstText(meta.lensModel,meta.LensModel,meta.lens_model,
      typeof meta.lens==='string'?meta.lens:undefined,meta.lens?.Lens,meta.lens?.makernotes?.Lens);
    const focalLength=firstPositive(meta.focalLength,meta.FocalLength,meta.focal_len);
    const aperture=firstPositive(meta.aperture,meta.FNumber);
    const cropFactor=firstPositive(meta.cropFactor);
    return {make,model,lensModel,focalLength,aperture,cropFactor};
  }
  function match(meta={},db=database,lensId=''){
    if(!db)return null;
    const m=normalizeMeta(meta);
    const camera=norm(m.model),make=norm(m.make);
    const body=camera&&db.cameras.find(([mk,n])=>(!make||make.includes(norm(mk))||norm(mk).includes(make))&&
      (norm(n)===camera||norm(mk+n)===camera||norm(n)===make+camera));
    const name=m.lensModel,q=norm(name),words=new Set(tokens(name));
    if(!lensId&&!q)return null;
    const focal=m.focalLength,crop=m.cropFactor||body?.[3];
    const mm=s=>s.match(/(\d+(?:\.\d+)?(?:-\d+(?:\.\d+)?)?)\s*mm/i)?.[1];
    const target=mm(name),brand=lensId?null:lensBrand(name,db);
    let best=null,score=0;
    for(const row of db.lenses){
      const [maker,model,mounts,factor,d,t,v]=row;
      if(lensId){
        if(idOf(row)!==lensId&&norm(model)!==norm(lensId))continue;
      }else{
        if(body&&!mounts.includes(body[2]))continue;
        if(target&&target!==mm(model))continue;
        if(brand&&brand!==makerKey(maker))continue;
        if(!target&&norm(model)!==q&&norm(maker+model)!==q)continue;
      }
      const keys=new Set(tokens(maker+' '+model));
      const hits=[...words].filter(w=>keys.has(w)).length;
      const similarity=2*hits/(words.size+keys.size);
      if(!lensId&&similarity<.45)continue;
      const fs=[...d,...t,...v].map(a=>a[0]);
      const rank=1+similarity+(q===norm(model)||q===norm(maker+model)?2:0)
        -(crop ? .12*Math.abs(Math.log(crop/factor)):0)-(focal&&(focal<Math.min(...fs)-1||focal>Math.max(...fs)+1) ? .25:0);
      if(rank>score){score=rank;best={id:idOf(row),maker,model,mounts,crop:crop||factor,row};}
    }
    return best;
  }
  function interpolate(rows,x){
    if(!rows.length)return null;
    const b=rows.findIndex(r=>r[0]>=x);
    if(b<1)return (b===0?rows[0]:rows.at(-1)).slice(1);
    const left=rows[b-1],right=rows[b],f=(x-left[0])/(right[0]-left[0]);
    if(typeof left[1]==='string'&&left[1]!==right[1])return (f<.5?left:right).slice(1);
    return left.slice(1).map((a,i)=>typeof a==='string'?a:a+(right[i+1]-a)*f);
  }
  function profile(found,meta={}){
    if(!found)return null;
    const m=normalizeMeta(meta);
    const [,,,crop,d,t,v,aspect]=found.row,focal=m.focalLength,aperture=m.aperture;
    const groups=new Map();
    for(const [f,...row] of v){if(!groups.has(f))groups.set(f,[]);groups.get(f).push(row);}
    const pa=Array.from(groups,([f,rows])=>[f,...interpolate(rows,aperture)]);
    return {id:found.id,ratio:crop/found.crop,aspect,d:interpolate(d,focal),t:interpolate(t,focal),v:interpolate(pa,focal)};
  }
  const MAX_TIFF_SCAN=32*1024*1024;
  const MAX_CR3_MOOV_BYTES=4*1024*1024;
  function parseTiffExif(bytes,base=0){
    if(base+8>bytes.byteLength)return {};
    const v=new DataView(bytes.buffer,bytes.byteOffset+base,bytes.byteLength-base);
    const bom=v.getUint16(0,false),le=bom===0x4949;
    if(!le&&bom!==0x4d4d)return {};
    const magic=v.getUint16(2,le);
    // Standard TIFF (42), Panasonic RW2 (0x0055), Olympus/OM ORF (0x4F52 / 0x5352).
    if(magic!==42&&magic!==0x0055&&magic!==0x4f52&&magic!==0x5352)return {};
    const u=i=>v.getUint32(i,le),h=i=>v.getUint16(i,le);
    let needEnd=0;
    const noteNeed=end=>{
      if(Number.isSafeInteger(end)&&end>v.byteLength&&end<=MAX_TIFF_SCAN&&end>needEnd)needEnd=end;
    };
    function tag(offset,key,expectedType){
      if(!offset)return;
      if(offset+2>v.byteLength){
        if(offset<MAX_TIFF_SCAN)noteNeed(Math.min(MAX_TIFF_SCAN,offset+256*1024));
        return;
      }
      const n=Math.min(h(offset),1024);
      const ifdEnd=offset+2+n*12;
      if(ifdEnd>v.byteLength)noteNeed(ifdEnd);
      for(let j=0;j<n;j++){
        const i=offset+2+j*12;
        if(i+12>v.byteLength)break;
        if(h(i)!==key)continue;
        const type=h(i+2),size=u(i+4),p=u(i+8);
        if(expectedType&&type!==expectedType)continue;
        if(type===3&&size===1)return h(i+8);
        if(type===4&&size===1)return p;
        if(type===5&&size>=1){
          if(p+8>v.byteLength){noteNeed(p+8);return;}
          const den=u(p+4);return den?u(p)/den:undefined;
        }
        if(type===2&&size>0&&size<=256){
          const a=size<=4?i+8:p;
          if(a+size>v.byteLength){noteNeed(a+size);return;}
          return cleanText(new TextDecoder().decode(bytes.subarray(base+a,base+a+size)));
        }
      }
    }
    const main=u(4);
    if(!main)return {};
    if(main+2>v.byteLength){
      if(main<MAX_TIFF_SCAN)noteNeed(Math.min(MAX_TIFF_SCAN,main+256*1024));
      return needEnd?{_needEnd:base+needEnd}:{};
    }
    const sub=tag(main,34665,4);
    if(sub&&sub+2>v.byteLength&&sub<MAX_TIFF_SCAN)noteNeed(Math.min(MAX_TIFF_SCAN,sub+256*1024));
    const make=tag(main,271,2),model=tag(main,272,2);
    const lensModel=tag(sub,42036,2)||tag(main,42036,2);
    const aperture=tag(sub,33437,5)??tag(main,33437,5);
    const focalLength=tag(sub,37386,5)??tag(main,37386,5);
    return {
      ...(make?{make}:{}),
      ...(model?{model}:{}),
      ...(lensModel?{lensModel}:{}),
      ...(Number.isFinite(aperture)&&aperture>0?{aperture}:{}),
      ...(Number.isFinite(focalLength)&&focalLength>0?{focalLength}:{}),
      ...(needEnd?{_needEnd:base+needEnd}:{}),
    };
  }
  function parseJpegExif(bytes){
    if(bytes.byteLength<4||bytes[0]!==0xff||bytes[1]!==0xd8)return {};
    let i=2;
    while(i<bytes.byteLength){
      if(bytes[i]!==0xff)break;
      while(i<bytes.byteLength&&bytes[i]===0xff)i++;
      if(i>=bytes.byteLength)break;
      const marker=bytes[i++];
      if(marker===0x00||marker===0xd9||marker===0xda)break;
      if(marker===0x01||(marker>=0xd0&&marker<=0xd8))continue;
      if(i+2>bytes.byteLength)break;
      const len=(bytes[i]<<8)|bytes[i+1];
      if(len<2)break;
      const end=i+len;
      if(end>bytes.byteLength)break;
      if(marker===0xe1&&len>=16){
        const payload=i+2;
        if(bytes[payload]===0x45&&bytes[payload+1]===0x78&&bytes[payload+2]===0x69&&
           bytes[payload+3]===0x66&&bytes[payload+4]===0x00&&bytes[payload+5]===0x00){
          const parsed=parseTiffExif(bytes.subarray(payload+6,end),0);
          delete parsed._needEnd;
          return parsed;
        }
      }
      i=end;
    }
    return {};
  }
  const CR3_CANON_UUID=[0x85,0xc0,0xb6,0x87,0x82,0x0f,0x11,0xe0,0x81,0x11,0xf4,0xce,0x46,0x2b,0x6a,0x48];
  function isCr3Ftyp(bytes){
    if(bytes.byteLength<16)return false;
    const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const size=dv.getUint32(0,false);
    if(size<16||size>bytes.byteLength||size>4096)return false;
    if(bytes[4]!==0x66||bytes[5]!==0x74||bytes[6]!==0x79||bytes[7]!==0x70)return false;
    const isCrx=off=>bytes[off]===0x63&&bytes[off+1]===0x72&&bytes[off+2]===0x78&&bytes[off+3]===0x20;
    if(isCrx(8))return true;
    for(let off=16;off+4<=size;off+=4)if(isCrx(off))return true;
    return false;
  }
  function parseCr3Exif(bytes){
    const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const merged={};
    let steps=0;
    const walk=(start,end)=>{
      let pos=start;
      while(pos+8<=end&&++steps<=128){
        let size=dv.getUint32(pos,false),hdr=8;
        if(size===1&&pos+16<=end){
          const hi=dv.getUint32(pos+8,false),lo=dv.getUint32(pos+12,false);
          size=hi*4294967296+lo;hdr=16;
        }else if(size===0){
          size=end-pos;
        }
        if(!Number.isSafeInteger(size)||size<hdr)break;
        const type=String.fromCharCode(bytes[pos+4],bytes[pos+5],bytes[pos+6],bytes[pos+7]);
        const boxEnd=Math.min(pos+size,end);
        if(type==='moov'){
          walk(pos+hdr,boxEnd);
        }else if(type==='uuid'&&pos+hdr+16<=boxEnd){
          let matchUuid=true;
          for(let k=0;k<16;k++)if(bytes[pos+hdr+k]!==CR3_CANON_UUID[k]){matchUuid=false;break;}
          if(matchUuid)walk(pos+hdr+16,boxEnd);
        }else if((type==='CMT1'||type==='CMT2')&&pos+size<=end){
          const parsed=parseTiffExif(bytes.subarray(pos+hdr,pos+size),0);
          for(const [k,val] of Object.entries(parsed))if(val&&k!=='_needEnd')merged[k]=val;
        }
        if(pos+size>end)break;
        pos+=size;
      }
    };
    walk(0,bytes.byteLength);
    return merged;
  }
  async function readCr3Exif(file,initialBytes){
    const fileSize=file.size||initialBytes.byteLength;
    let pos=0,steps=0;
    while(pos+8<=fileSize&&++steps<=128){
      const hdrEnd=Math.min(fileSize,pos+16);
      const hdrBytes=hdrEnd<=initialBytes.byteLength
        ? initialBytes.subarray(pos,hdrEnd)
        : new Uint8Array(await file.slice(pos,hdrEnd).arrayBuffer());
      if(hdrBytes.byteLength<8)break;
      const dv=new DataView(hdrBytes.buffer,hdrBytes.byteOffset,hdrBytes.byteLength);
      let size=dv.getUint32(0,false),hdr=8;
      if(size===1){
        if(hdrBytes.byteLength<16)break;
        const hi=dv.getUint32(8,false),lo=dv.getUint32(12,false);
        size=hi*4294967296+lo;hdr=16;
      }else if(size===0){
        size=fileSize-pos;
      }
      if(!Number.isSafeInteger(size)||size<hdr||pos+size>fileSize)break;
      const type=String.fromCharCode(hdrBytes[4],hdrBytes[5],hdrBytes[6],hdrBytes[7]);
      if(type==='moov'){
        const readEnd=pos+Math.min(size,MAX_CR3_MOOV_BYTES);
        const moovBytes=readEnd<=initialBytes.byteLength
          ? initialBytes.subarray(pos,readEnd)
          : new Uint8Array(await file.slice(pos,readEnd).arrayBuffer());
        return parseCr3Exif(moovBytes);
      }
      pos+=size;
    }
    return {};
  }
  // EXIF extraction across JPEG, TIFF/DNG/ARW/CR2/NEF/PEF/3FR/FFF, RW2, ORF, RAF, and CR3.
  async function exif(file){
    if(!file?.slice)return {};
    try{
      const initialSize=Math.min(file.size||512*1024,512*1024);
      const bytes=new Uint8Array(await file.slice(0,initialSize).arrayBuffer());
      if(bytes.byteLength<12)return {};
      // 1. JPEG APP1 Exif
      if(bytes[0]===0xff&&bytes[1]===0xd8)return parseJpegExif(bytes);
      // 2. Fujifilm RAF ("FUJIFILMCCD-RAW ") -> embedded JPEG preview EXIF
      if(bytes.byteLength>=92&&String.fromCharCode(...bytes.subarray(0,16))==='FUJIFILMCCD-RAW '){
        const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
        const jpgOff=dv.getUint32(84,false),jpgLen=dv.getUint32(88,false);
        if(jpgOff>=92&&jpgLen>=12&&jpgOff<file.size){
          const end=Math.min(file.size,jpgOff+Math.min(jpgLen,256*1024));
          const jpg=end<=bytes.byteLength?bytes.subarray(jpgOff,end):new Uint8Array(await file.slice(jpgOff,end).arrayBuffer());
          return parseJpegExif(jpg);
        }
        return {};
      }
      // 3. Canon CR3 (valid ISOBMFF ftyp with 'crx ' brand -> file-relative moov -> Canon uuid -> CMT1/CMT2)
      if(isCr3Ftyp(bytes)){
        return await readCr3Exif(file,bytes);
      }
      // 4. TIFF-based containers (ARW, CR2, NEF, DNG, PEF, 3FR, FFF, RW2, ORF)
      const parsed=parseTiffExif(bytes,0);
      if(parsed._needEnd&&parsed._needEnd>bytes.byteLength&&(file.size||0)>bytes.byteLength){
        // Hasselblad FFF and similar files can place IFD0, ExifIFD, or values beyond 512 KiB (bounded at 32 MiB).
        const widerEnd=Math.min(file.size,MAX_TIFF_SCAN,parsed._needEnd);
        if(widerEnd>bytes.byteLength){
          const wider=new Uint8Array(await file.slice(0,widerEnd).arrayBuffer());
          const res=parseTiffExif(wider,0);
          delete res._needEnd;
          return res;
        }
      }
      delete parsed._needEnd;
      return parsed;
    }catch{return {};}
  }
  // A File is immutable. Keep one EXIF read per selected file, even when
  // successive pointer inputs arrive before the first read completes.
  const fileExif=new WeakMap();
  function readExif(file){
    if(!file?.slice)return {};
    if(!fileExif.has(file))fileExif.set(file,exif(file).catch(error=>{fileExif.delete(file);throw error;}));
    return fileExif.get(file);
  }
  const files=new WeakMap(),resolving=new WeakMap(),derived=new WeakMap();
  let nextFile=0,lastMatch;
  const sameBinding=(a,b)=>a&&Object.keys(b).every(k=>a[k]===b[k]);
  function binding(file,lensId,meta){
    if(file&&!files.has(file))files.set(file,++nextFile);
    const m=normalizeMeta(meta);
    return {fileKey:files.get(file)??null,lensId:lensId||'',make:m.make,
      model:m.model,lens:m.lensModel,
      focal:m.focalLength,aperture:m.aperture,crop:m.cropFactor};
  }
  async function resolve(settings,file,metadata,{hosted=false}={}){
    // One request owns the whole chain before the first file read. An older
    // continuation must never claim a later card from a newer invocation.
    const request={},pending=[];
    for(const s of settings){
      const o=s.optics;
      if(!o)continue;
      resolving.set(s,request);
      // Only a result produced here (including a failed match) is derived.
      // Keep that distinction across structuredClone and worker transfers.
      if(o.profile!==undefined&&!o.profileSource)continue;
      if(o.profile!==undefined&&o.profileSource){
        const replaced=derived.has(o.profileSource)&&derived.get(o.profileSource)!==o.profile;
        if(replaced||o.profileSource.signature!==JSON.stringify(o.profile)){
          const {profileSource,...pinned}=o;
          s.optics=pinned;continue;
        }
        if(!derived.has(o.profileSource))derived.set(o.profileSource,o.profile);
      }
      if(!o.lensfun){
        if(o.profileSource){
          const {profile,profileSource,...manual}=o;
          s.optics=manual;
        }
        continue;
      }
      pending.push({s,o,lensId:o.lensId,pin:o.profile,source:o.profileSource,bindingKey:JSON.stringify(o.profileSource)});
    }
    if(!pending.length)return settings;
    const input=binding(file,'',metadata??{});
    const [db,info]=await Promise.all([load(),readExif(file)]);
    const baseMeta=normalizeMeta(metadata),exifMeta=normalizeMeta(info);
    const meta={
      make:exifMeta.make||baseMeta.make,
      model:exifMeta.model||baseMeta.model,
      lensModel:exifMeta.lensModel||baseMeta.lensModel,
      focalLength:exifMeta.focalLength||baseMeta.focalLength,
      aperture:exifMeta.aperture||baseMeta.aperture,
      cropFactor:baseMeta.cropFactor||exifMeta.cropFactor,
    };
    const unchanged=sameBinding(input,binding(file,'',metadata??{}));
    for(const {s,o,lensId,pin,source,bindingKey} of pending){
      if(resolving.get(s)!==request||s.optics!==o||o.profileSource!==source||
        JSON.stringify(source)!==bindingKey)continue;
      // A new object (even with identical coefficients) or an in-place edit
      // is an explicit pin. Drop derived provenance before cloning for export.
      if(o.profile!==pin||pin!==undefined&&source.signature!==JSON.stringify(pin)){
        if(source){
          const {profileSource,...pinned}=o;
          s.optics=pinned;
        }
        continue;
      }
      if(!unchanged||!o.lensfun||o.lensId!==lensId)continue;
      // A hosted, already-developed region can have only a frozen render
      // recipe. Its output metadata carrier provides no new lens identity.
      const hasMeta=!!(meta.make||meta.model||meta.lensModel||meta.focalLength||meta.aperture||meta.cropFactor);
      if(hosted&&metadata===undefined&&!hasMeta&&o.profile!==undefined&&
        o.profileSource?.lensId===(o.lensId||''))continue;
      const profileSource=binding(file,o.lensId,meta);
      if(o.profile!==undefined&&sameBinding(o.profileSource,profileSource))continue;
      // Each render gets a fresh recipe. Only reuse the match and coefficients
      // when the File and every input to ranking/interpolation are unchanged.
      if(!sameBinding(lastMatch?.key,profileSource))
        lastMatch={key:profileSource,value:profile(match(meta,db,o.lensId),meta)};
      const value=structuredClone(lastMatch.value);
      const nextSource={...profileSource,signature:JSON.stringify(value)};
      derived.set(nextSource,value);
      s.optics={...o,profile:value,profileSource:nextSource};
    }
    return settings;
  }
  const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  function distortion(d,r){
    if(!d)return 1;
    const [model,a,b,c]=d;
    if(model==='poly3')return 1+a*(r*r-1);
    if(model==='poly5')return 1+r*r*(a+b*r*r);
    return 1+a*(r*r*r-1)+b*(r*r-1)+c*(r-1);
  }
  function tca(t,r,c){
    if(!t||c===1)return 1;
    if(t[0]==='linear')return t[c===0?1:2];
    const i=c===0?1:4;
    return t[i]*r*r+t[i+1]*r+t[i+2];
  }
  function vignette(v,r){
    const q=r*r;
    return v?1/clamp(1+q*(v[0]+q*(v[1]+v[2]*q)),.1,10):1;
  }
  function prepare(o,w,h,meta={}){
    const stale=o.profileSource&&o.profileSource.lensId!==(o.lensId||'');
    const p=o.lensfun?(o.profile===undefined||stale?profile(match(meta,database,o.lensId),meta):o.profile):null;
    const theta=(o.tilt||0)*Math.PI/180,c=Math.cos(theta),s=Math.sin(theta);
    const matrix=[c,s*h/w,0,-s*w/h,c,0,(o.horizontal||0)*.006,(o.vertical||0)*.006,1];
    const m0=matrix[0],m1=matrix[1],m3=matrix[3],m4=matrix[4],m6=matrix[6],m7=matrix[7];
    const pd=p?.d||null,pt=p?.t||null,pv=p?.v||null;
    const distCoef=(o.distortion||0)*.002,vigCoef=(o.vignetting||0)*.01;
    const hasDist=!!(pd||distCoef),hasTca=!!pt,hasVig=!!(pv||vigCoef);
    const hasNonAffine=!!(pd||pt||distCoef||m6||m7);
    const hasDefringe=!!(o.ca||o.purple||o.green);
    const diagonal=Math.hypot(w,h),ratio=p?.ratio||1,radial=Math.hypot(p?.aspect||1.5,1);
    const halfW=w/2,halfH=h/2;
    let fit=1;
    // Keep public map() results independent. Synchronous inner loops borrow
    // one coordinate block per prepared warp, even across successive tiles.
    const scratch={xs:[0,0,0],ys:[0,0,0],gain:1};
    function map(x,y,out={xs:[0,0,0],ys:[0,0,0]}){
      const a=((2*x+1)/w-1)*fit,b=((2*y+1)/h-1)*fit,z=1+m6*a+m7*b;
      const dx=(m0*a+m1*b)/z,dy=(m3*a+m4*b)/z;
      const r=Math.hypot(dx*w,dy*h)/diagonal,q=r*ratio*radial;
      const scale=hasDist?distortion(pd,q)*(1+distCoef*r*r):1;
      const xs=out.xs,ys=out.ys;
      if(hasTca){
        const sx=dx*scale,sy=dy*scale;
        const f0=tca(pt,q,0),f2=tca(pt,q,2);
        xs[0]=(1+sx*f0)*halfW-.5;ys[0]=(1+sy*f0)*halfH-.5;
        xs[1]=(1+sx)*halfW-.5;ys[1]=(1+sy)*halfH-.5;
        xs[2]=(1+sx*f2)*halfW-.5;ys[2]=(1+sy*f2)*halfH-.5;
      }else{
        const gx=(1+dx*scale)*halfW-.5,gy=(1+dy*scale)*halfH-.5;
        xs[0]=gx;xs[1]=gx;xs[2]=gx;
        ys[0]=gy;ys[1]=gy;ys[2]=gy;
      }
      out.gain=hasVig?vignette(pv,r*ratio*scale)*2**(vigCoef*r*r):1;
      return out;
    }
    // Bound all three channels on all four edges. The inverse mapping keeps
    // the output dimensions stable, including when the viewport is zoomed.
    for(let pass=0;pass<16;pass++){
      let extent=1;
      for(let i=0;i<=64;i++)for(const side of [0,1])for(const flip of [0,1]){
        const m=map((flip?side:i/64)*w-.5,(flip?i/64:side)*h-.5,scratch);
        for(let k=0;k<3;k++)extent=Math.max(extent,Math.abs((2*m.xs[k]+1)/w-1),Math.abs((2*m.ys[k]+1)/h-1));
      }
      if(extent<=1.000001)break;
      fit*=Math.max(.75,1/extent)*.9999;
    }
    return {map,matrix,fit,w,h,o,scratch,hasTca,hasNonAffine,hasDefringe};
  }
  function defringe(rgb,edge,o){
    const [r,g,b]=rgb,mean=(r+g+b)/3;
    const purple=Math.max(0,Math.min(r,b)-g),green=Math.max(0,g-Math.max(r,b));
    const strength=clamp((o.ca ? .65:0)+(purple?(o.purple||0):(o.green||0))/100,0,1);
    const a=strength*clamp(edge/(.025+Math.abs(mean)),0,1)*clamp((purple+green)/(.02+Math.abs(mean)*.35),0,1);
    return rgb.map(v=>v+(mean-v)*a);
  }
  function bounds(ctx,box){
    const x0=box.x,y0=box.y,bw=box.width,bh=box.height;
    const x1=x0+bw-1,y1=y0+bh-1;
    const scratch=ctx.scratch,map=ctx.map;
    let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
    const visit=(x,y)=>{
      const m=map(x,y,scratch),xs=m.xs,ys=m.ys;
      const a0=xs[0],a1=xs[1],a2=xs[2],b0=ys[0],b1=ys[1],b2=ys[2];
      if(a0<l)l=a0;if(a1<l)l=a1;if(a2<l)l=a2;
      if(a0>r)r=a0;if(a1>r)r=a1;if(a2>r)r=a2;
      if(b0<t)t=b0;if(b1<t)t=b1;if(b2<t)t=b2;
      if(b0>b)b=b0;if(b1>b)b=b1;if(b2>b)b=b2;
    };
    if(bw*bh<=256){
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)visit(x,y);
    }else{
      // Sample every pixel on all four perimeter edges (2*(w+h)-4 calls).
      for(let x=x0;x<=x1;x++){visit(x,y0);if(y1>y0)visit(x,y1);}
      for(let y=y0+1;y<y1;y++){visit(x0,y);if(x1>x0)visit(x1,y);}
      if(ctx.hasNonAffine!==false||ctx.hasTca!==false){
        // Coarse interior grid (anchored at box edges) + discrete second-difference
        // curvature safety margin across all 3 channels whenever TCA is active.
        const step=Math.max(1,Math.min(16,Math.floor(Math.min(bw,bh)/4)));
        const cols=[x0];
        for(let x=x0+step;x<x1;x+=step)cols.push(x);
        if(x1>x0)cols.push(x1);
        const rows=[y0];
        for(let y=y0+step;y<y1;y+=step)rows.push(y);
        if(y1>y0)rows.push(y1);
        const nCols=cols.length,nRows=rows.length;
        let maxD2X=0,maxD2Y=0;
        const multiChan=ctx.hasTca!==false;
        const chCount=multiChan?3:1;
        if(nCols>0&&nRows>0){
          const prevRowX=new Float64Array(nCols*chCount),prevRowY=new Float64Array(nCols*chCount);
          const prev2RowX=new Float64Array(nCols*chCount),prev2RowY=new Float64Array(nCols*chCount);
          const p1x=new Float64Array(chCount),p2x=new Float64Array(chCount);
          const p1y=new Float64Array(chCount),p2y=new Float64Array(chCount);
          for(let ri=0;ri<nRows;ri++){
            const y=rows[ri];
            for(let ci=0;ci<nCols;ci++){
              visit(cols[ci],y);
              const base=ci*chCount;
              for(let k=0;k<chCount;k++){
                const ch=multiChan?k:1;
                const cx=scratch.xs[ch],cy=scratch.ys[ch];
                if(ci>=2){
                  const d2x=Math.abs(cx-2*p1x[k]+p2x[k]),d2y=Math.abs(cy-2*p1y[k]+p2y[k]);
                  if(d2x>maxD2X)maxD2X=d2x;if(d2y>maxD2Y)maxD2Y=d2y;
                }
                p2x[k]=p1x[k];p1x[k]=cx;p2y[k]=p1y[k];p1y[k]=cy;
                if(ri>=2){
                  const idx=base+k;
                  const d2x=Math.abs(cx-2*prevRowX[idx]+prev2RowX[idx]);
                  const d2y=Math.abs(cy-2*prevRowY[idx]+prev2RowY[idx]);
                  if(d2x>maxD2X)maxD2X=d2x;if(d2y>maxD2Y)maxD2Y=d2y;
                }
                const idx=base+k;
                prev2RowX[idx]=prevRowX[idx];prevRowX[idx]=cx;
                prev2RowY[idx]=prevRowY[idx];prevRowY[idx]=cy;
              }
            }
          }
        }
        const padX=multiChan?Math.ceil(maxD2X*.5)+2:Math.ceil(maxD2X*.25)+1;
        const padY=multiChan?Math.ceil(maxD2Y*.5)+2:Math.ceil(maxD2Y*.25)+1;
        l-=padX;r+=padX;t-=padY;b+=padY;
      }
    }
    const x=clamp(Math.floor(l)-1,0,ctx.w-1),y=clamp(Math.floor(t)-1,0,ctx.h-1);
    return {x,y,width:clamp(Math.ceil(r)+2,x+1,ctx.w)-x,height:clamp(Math.ceil(b)+2,y+1,ctx.h)-y};
  }
  function row(ctx,input,out,y,x0=0,y0=0,left=0,top=0){
    const w=input.width,h=input.height,wm1=w-1,hm1=h-1,d=input.data;
    const od=out.data,outW=out.width,rowBase=y*outW*4;
    const o=ctx.o,scratch=ctx.scratch,map=ctx.map;
    const hasDefringe=ctx.hasDefringe!==undefined?ctx.hasDefringe:!!(o.ca||o.purple||o.green);
    const hasTca=ctx.hasTca!==undefined?ctx.hasTca:true;
    const caBase=o.ca?.65:0,purpleAmt=(o.purple||0)/100,greenAmt=(o.green||0)/100;
    const srcY=y+y0;
    function sampleChan(sx,sy,k){
      const i=Math.floor(sx),j=Math.floor(sy),a=sx-i,b=sy-j,ia=1-a,ib=1-b;
      const i0=i<0?0:i>wm1?wm1:i,i1=i+1<0?0:i+1>wm1?wm1:i+1;
      const j0=(j<0?0:j>hm1?hm1:j)*w,j1=(j+1<0?0:j+1>hm1?hm1:j+1)*w;
      const p=(j0+i0)*4,q=(j0+i1)*4,r=(j1+i0)*4,s=(j1+i1)*4;
      const ap=d[p+3],aq=d[q+3],ar=d[r+3],as=d[s+3];
      if(k===3)return (ap*ia+aq*a)*ib+(ar*ia+as*a)*b;
      // TCA can give each channel a different footprint. Associate and
      // divide by its own coverage, keeping constant-alpha arithmetic exact.
      if(ap===aq&&ap===ar&&ap===as)return ap?(d[p+k]*ia+d[q+k]*a)*ib+(d[r+k]*ia+d[s+k]*a)*b:0;
      const alpha=(ap*ia+aq*a)*ib+(ar*ia+as*a)*b;
      return alpha>0?((d[p+k]*ap*ia+d[q+k]*aq*a)*ib+(d[r+k]*ar*ia+d[s+k]*as*a)*b)/alpha:0;
    }
    const lumaAt=(cx,cy)=>{
      const ix=cx<0?0:cx>wm1?wm1:cx,iy=cy<0?0:cy>hm1?hm1:cy;
      const idx=(iy*w+ix)*4;
      return .25*d[idx]+.65*d[idx+1]+.1*d[idx+2];
    };
    for(let x=0;x<outW;x++){
      const m=map(x+x0,srcY,scratch),at=rowBase+x*4;
      const xs=m.xs,ys=m.ys;
      const gx=xs[1]-left,gy=ys[1]-top;
      let alpha,r0,g0,b0;
      if(!hasTca||(xs[0]===xs[1]&&xs[2]===xs[1]&&ys[0]===ys[1]&&ys[2]===ys[1])){
        const i=Math.floor(gx),j=Math.floor(gy),a=gx-i,b=gy-j,ia=1-a,ib=1-b;
        const i0=i<0?0:i>wm1?wm1:i,i1=i+1<0?0:i+1>wm1?wm1:i+1;
        const j0=(j<0?0:j>hm1?hm1:j)*w,j1=(j+1<0?0:j+1>hm1?hm1:j+1)*w;
        const p=(j0+i0)*4,q=(j0+i1)*4,r=(j1+i0)*4,s=(j1+i1)*4;
        const ap=d[p+3],aq=d[q+3],ar=d[r+3],as=d[s+3];
        alpha=(ap*ia+aq*a)*ib+(ar*ia+as*a)*b;
        if(alpha===0){od[at]=0;od[at+1]=0;od[at+2]=0;od[at+3]=0;continue;}
        if(ap===aq&&ap===ar&&ap===as){
          if(ap){
            r0=(d[p]*ia+d[q]*a)*ib+(d[r]*ia+d[s]*a)*b;
            g0=(d[p+1]*ia+d[q+1]*a)*ib+(d[r+1]*ia+d[s+1]*a)*b;
            b0=(d[p+2]*ia+d[q+2]*a)*ib+(d[r+2]*ia+d[s+2]*a)*b;
          }else{r0=0;g0=0;b0=0;}
        }else if(alpha>0){
          r0=((d[p]*ap*ia+d[q]*aq*a)*ib+(d[r]*ar*ia+d[s]*as*a)*b)/alpha;
          g0=((d[p+1]*ap*ia+d[q+1]*aq*a)*ib+(d[r+1]*ar*ia+d[s+1]*as*a)*b)/alpha;
          b0=((d[p+2]*ap*ia+d[q+2]*aq*a)*ib+(d[r+2]*ar*ia+d[s+2]*as*a)*b)/alpha;
        }else{r0=0;g0=0;b0=0;}
      }else{
        alpha=sampleChan(gx,gy,3);
        if(alpha===0){od[at]=0;od[at+1]=0;od[at+2]=0;od[at+3]=0;continue;}
        r0=sampleChan(xs[0]-left,ys[0]-top,0);
        g0=sampleChan(gx,gy,1);
        b0=sampleChan(xs[2]-left,ys[2]-top,2);
      }
      if(hasDefringe){
        const ci=Math.round(xs[1])-left,cj=Math.round(ys[1])-top;
        const e0=lumaAt(ci,cj),e1=lumaAt(ci-1,cj),e2=lumaAt(ci+1,cj),e3=lumaAt(ci,cj-1),e4=lumaAt(ci,cj+1);
        let mn=e0,mx=e0;
        if(e1<mn)mn=e1;if(e1>mx)mx=e1;
        if(e2<mn)mn=e2;if(e2>mx)mx=e2;
        if(e3<mn)mn=e3;if(e3>mx)mx=e3;
        if(e4<mn)mn=e4;if(e4>mx)mx=e4;
        const edge=mx-mn,mean=(r0+g0+b0)/3,absMean=Math.abs(mean);
        const minRB=r0<b0?r0:b0,maxRB=r0>b0?r0:b0;
        const purple=minRB-g0>0?minRB-g0:0,green=g0-maxRB>0?g0-maxRB:0;
        const sRaw=caBase+(purple?purpleAmt:greenAmt);
        const strength=sRaw<0?0:sRaw>1?1:sRaw;
        const eNorm=edge/(.025+absMean),eClamped=eNorm<0?0:eNorm>1?1:eNorm;
        const cNorm=(purple+green)/(.02+absMean*.35),cClamped=cNorm<0?0:cNorm>1?1:cNorm;
        const amt=strength*eClamped*cClamped;
        r0=r0+(mean-r0)*amt;
        g0=g0+(mean-g0)*amt;
        b0=b0+(mean-b0)*amt;
      }
      const gain=m.gain;
      od[at]=r0*gain;od[at+1]=g0*gain;od[at+2]=b0*gain;od[at+3]=alpha;
    }
  }
  root.SceneOptics={load,active,match,idOf,interpolate,profile,resolve,exif,normalizeMeta,distortion,tca,vignette,prepare,defringe,bounds,row};
  if(node)module.exports=root.SceneOptics;
})(globalThis);
