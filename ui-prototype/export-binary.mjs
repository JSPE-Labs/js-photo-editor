export const utf8 = value => new TextEncoder().encode(value);
export const concat = parts => {const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;};
export const u32 = (n,little=false) => {const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,n,little);return b;};
const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
export function crc32(data){let n=0xffffffff;for(const b of data)n=crcTable[(n^b)&255]^(n>>>8);return (n^0xffffffff)>>>0;}
export function pngChunk(type,data){const body=concat([utf8(type),data]);return concat([u32(data.length),body,u32(crc32(body))]);}
export function tag(tag,type,values){
  const list=Array.isArray(values)?values:[values],size={1:1,2:1,3:2,4:4,5:8,7:1,9:4,10:8}[type];
  if(values instanceof Uint8Array)return {tag,type,count:values.length/size,data:values};
  const data=new Uint8Array(list.length*size),v=new DataView(data.buffer);
  list.forEach((n,i)=>{if(type===3)v.setUint16(i*2,n,true);else if(type===4)v.setUint32(i*4,n,true);else data[i]=n;});return {tag,type,count:list.length,data};
}
// Rebuild offsets rather than copying TIFF pointer values or embedded thumbnails.
export function tiffDocument(main,exif=[],gps=[],payload=new Uint8Array()){
  const groups=[main.filter(t=>![34665,34853].includes(t.tag)),exif,gps];
  if(exif.length)groups[0].push(tag(34665,4,0));if(gps.length)groups[0].push(tag(34853,4,0));
  for(const group of groups)group.sort((a,b)=>a.tag-b.tag);
  const offsets=[];let cursor=8;for(const group of groups){offsets.push(group.length?cursor:0);if(group.length)cursor+=2+12*group.length+4;}
  for(const group of groups)for(const entry of group)if(entry.data.length>4)cursor+=(entry.data.length+1)&~1;
  const payloadAt=cursor,out=new Uint8Array(cursor+payload.length),view=new DataView(out.buffer);out.set([73,73,42,0]);view.setUint32(4,8,true);let extra=8+groups.reduce((n,g)=>n+(g.length?2+12*g.length+4:0),0);
  groups.forEach((group,index)=>{if(!group.length)return;const at=offsets[index];view.setUint16(at,group.length,true);group.forEach((e,i)=>{const pos=at+2+i*12;view.setUint16(pos,e.tag,true);view.setUint16(pos+2,e.type,true);view.setUint32(pos+4,e.count,true);
    const data=e.tag===34665?u32(offsets[1],true):e.tag===34853?u32(offsets[2],true):e.tag===273?concat(Array.from({length:e.count},(_,k)=>u32(payloadAt+new DataView(e.data.buffer,e.data.byteOffset).getUint32(k*4,true),true))):e.data;
    if(data.length<=4)out.set(data,pos+8);else{view.setUint32(pos+8,extra,true);out.set(data,extra);extra+=(data.length+1)&~1;}
  });});out.set(payload,payloadAt);return out;
}
