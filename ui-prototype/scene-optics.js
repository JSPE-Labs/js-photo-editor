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
  function match(meta={},db=database,lensId=''){
    if(!db)return null;
    const camera=norm(meta.cameraModel||meta.model||meta.Model),make=norm(meta.make||meta.Make);
    const body=camera&&db.cameras.find(([m,n])=>(!make||make.includes(norm(m))||norm(m).includes(make))&&
      (norm(n)===camera||norm(m+n)===camera||norm(n)===make+camera));
    const name=meta.lensModel||meta.LensModel||meta.lens||'',q=norm(name),words=new Set(tokens(name));
    if(!lensId&&!q)return null;
    const focal=+meta.focalLength||+meta.FocalLength||0,crop=+meta.cropFactor||body?.[3];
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
    const [,,,crop,d,t,v,aspect]=found.row,focal=Number(meta.focalLength||meta.FocalLength)||0,aperture=Number(meta.aperture||meta.FNumber)||0;
    const groups=new Map();
    for(const [f,...row] of v){if(!groups.has(f))groups.set(f,[]);groups.get(f).push(row);}
    const pa=Array.from(groups,([f,rows])=>[f,...interpolate(rows,aperture)]);
    return {id:found.id,ratio:crop/found.crop,aspect,d:interpolate(d,focal),t:interpolate(t,focal),v:interpolate(pa,focal)};
  }
  // TIFF IFD0 + Exif IFD in an ARW or JPEG APP1. Ignore malformed/absent tags.
  async function exif(file){
    if(!file?.slice)return {};
    const bytes=new Uint8Array(await file.slice(0,512*1024).arrayBuffer());
    try{
      let base=0;
      if(bytes[0]===255&&bytes[1]===216){
        let i=2;
        while(i+10<bytes.length&&bytes[i]===255){
          if(bytes[i+1]===225&&String.fromCharCode(...bytes.slice(i+4,i+8))==='Exif'){base=i+10;break;}
          i+=2+bytes[i+2]*256+bytes[i+3];
        }
      }
      const v=new DataView(bytes.buffer,base),le=v.getUint16(0)===0x4949;
      const u=i=>v.getUint32(i,le),h=i=>v.getUint16(i,le);
      if(h(2)!==42)return {};
      function tag(offset,key){
        if(!offset||offset+2>v.byteLength)return;
        const n=Math.min(h(offset),1024);
        for(let j=0;j<n;j++){
          const i=offset+2+j*12;
          if(i+12>v.byteLength||h(i)!==key)continue;
          const type=h(i+2),size=u(i+4),p=u(i+8);
          if(type===4)return p;
          if(type===5&&p+8<=v.byteLength)return u(p)/u(p+4);
          if(type===2&&size>0&&size<=256){
            const a=base+(size<=4?i+8:p);
            return new TextDecoder().decode(bytes.subarray(a,a+size-1)).trim();
          }
        }
      }
      const main=u(4),sub=tag(main,34665);
      return {make:tag(main,271),model:tag(main,272),lensModel:tag(sub,42036),aperture:tag(sub,33437),focalLength:tag(sub,37386)};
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
    return {fileKey:files.get(file)??null,lensId:lensId||'',make:meta.make||meta.Make||'',
      model:meta.cameraModel||meta.model||meta.Model||'',lens:meta.lensModel||meta.LensModel||meta.lens||'',
      focal:+meta.focalLength||+meta.FocalLength||0,aperture:+meta.aperture||+meta.FNumber||0,crop:+meta.cropFactor||0};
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
    const meta={...metadata,...Object.fromEntries(Object.entries(info).filter(([,v])=>v))};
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
      if(hosted&&metadata===undefined&&!Object.keys(meta).length&&o.profile!==undefined&&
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
    const diagonal=Math.hypot(w,h),ratio=p?.ratio||1,radial=Math.hypot(p?.aspect||1.5,1);
    let fit=1;
    // Keep public map() results independent. Synchronous inner loops borrow
    // one coordinate block per prepared warp, even across successive tiles.
    const scratch={xs:[0,0,0],ys:[0,0,0],gain:1};
    function map(x,y,out={xs:[],ys:[]}){
      const a=((2*x+1)/w-1)*fit,b=((2*y+1)/h-1)*fit,z=1+matrix[6]*a+matrix[7]*b;
      const dx=(matrix[0]*a+matrix[1]*b)/z,dy=(matrix[3]*a+matrix[4]*b)/z;
      const r=Math.hypot(dx*w,dy*h)/diagonal,q=r*ratio*radial;
      const scale=distortion(p?.d,q)*(1+(o.distortion||0)*.002*r*r);
      for(let k=0;k<3;k++){
        const factor=tca(p?.t,q,k);
        out.xs[k]=(1+dx*scale*factor)*w/2-.5;
        out.ys[k]=(1+dy*scale*factor)*h/2-.5;
      }
      out.gain=vignette(p?.v,r*ratio*scale)*2**((o.vignetting||0)*.01*r*r);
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
    return {map,matrix,fit,w,h,o,scratch};
  }
  function defringe(rgb,edge,o){
    const [r,g,b]=rgb,mean=(r+g+b)/3;
    const purple=Math.max(0,Math.min(r,b)-g),green=Math.max(0,g-Math.max(r,b));
    const strength=clamp((o.ca ? .65:0)+(purple?(o.purple||0):(o.green||0))/100,0,1);
    const a=strength*clamp(edge/(.025+Math.abs(mean)),0,1)*clamp((purple+green)/(.02+Math.abs(mean)*.35),0,1);
    return rgb.map(v=>v+(mean-v)*a);
  }
  function bounds(ctx,box){
    let l=Infinity,t=Infinity,r=-Infinity,b=-Infinity;
    for(let y=box.y;y<box.y+box.height;y++)for(let x=box.x;x<box.x+box.width;x++){
      const m=ctx.map(x,y,ctx.scratch);
      l=Math.min(l,...m.xs);r=Math.max(r,...m.xs);t=Math.min(t,...m.ys);b=Math.max(b,...m.ys);
    }
    const x=clamp(Math.floor(l)-1,0,ctx.w-1),y=clamp(Math.floor(t)-1,0,ctx.h-1);
    return {x,y,width:clamp(Math.ceil(r)+2,x+1,ctx.w)-x,height:clamp(Math.ceil(b)+2,y+1,ctx.h)-y};
  }
  function row(ctx,input,out,y,x0=0,y0=0,left=0,top=0){
    const w=input.width,h=input.height,d=input.data;
    const index=(x,y)=>(clamp(y,0,h-1)*w+clamp(x,0,w-1))*4;
    const read=(x,y,k)=>d[index(x,y)+k];
    function sample(x,y,k){
      const i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j;
      const p=index(i,j),q=index(i+1,j),r=index(i,j+1),s=index(i+1,j+1);
      const blend=(u,v,w,z)=>(u*(1-a)+v*a)*(1-b)+(w*(1-a)+z*a)*b;
      const ap=d[p+3],aq=d[q+3],ar=d[r+3],as=d[s+3];
      if(k===3)return blend(ap,aq,ar,as);
      // TCA can give each channel a different footprint. Associate and
      // divide by its own coverage, keeping constant-alpha arithmetic exact.
      if(ap===aq&&ap===ar&&ap===as)return ap?blend(d[p+k],d[q+k],d[r+k],d[s+k]):0;
      const alpha=blend(ap,aq,ar,as);
      return alpha>0?blend(d[p+k]*ap,d[q+k]*aq,d[r+k]*ar,d[s+k]*as)/alpha:0;
    }
    for(let x=0;x<out.width;x++){
      const m=ctx.map(x+x0,y+y0,ctx.scratch),at=(y*out.width+x)*4;
      const alpha=sample(m.xs[1]-left,m.ys[1]-top,3);
      if(alpha===0){out.data.fill(0,at,at+4);continue;}
      let rgb=[0,1,2].map(k=>sample(m.xs[k]-left,m.ys[k]-top,k));
      if(ctx.o.ca||ctx.o.purple||ctx.o.green){
        const i=Math.round(m.xs[1])-left,j=Math.round(m.ys[1])-top;
        const l=(x,y)=>.25*read(x,y,0)+.65*read(x,y,1)+.1*read(x,y,2);
        const values=[l(i,j),l(i-1,j),l(i+1,j),l(i,j-1),l(i,j+1)];
        rgb=defringe(rgb,Math.max(...values)-Math.min(...values),ctx.o);
      }
      for(let k=0;k<3;k++)out.data[at+k]=rgb[k]*m.gain;
      out.data[at+3]=alpha;
    }
  }
  root.SceneOptics={load,active,match,idOf,interpolate,profile,resolve,exif,distortion,tca,vignette,prepare,defringe,bounds,row};
  if(node)module.exports=root.SceneOptics;
})(globalThis);
