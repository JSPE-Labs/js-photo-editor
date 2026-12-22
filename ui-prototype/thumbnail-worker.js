// Background thumbnails never enter the RAW develop/NR pipeline.
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
const limit=32*1024*1024;
async function fetchBlob(url){const response=await fetch(url,{signal:AbortSignal.timeout(4000)});if(!response.ok)throw Error('HTTP '+response.status);if(Number(response.headers.get('content-length'))>limit)throw Error(t('thumb.worker.thumbnailInputExceeds32mib.error', null, 'Thumbnail input exceeds32MiB'));const reader=response.body?.getReader();if(!reader){const blob=await response.blob();if(blob.size>limit)throw Error(t('thumb.worker.thumbnailInputTooLarge.error', null, 'Thumbnail input too large'));return blob;}const chunks=[];let size=0;try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error(t('thumb.worker.streamTooLarge.error', null, 'Thumbnail input too large'));chunks.push(value);}}finally{await reader.cancel().catch(()=>{});}return new Blob(chunks,{type:response.headers.get('content-type')||''});}
async function embedded(file,camera=false){
 let orientation=1;
 const read=async(at,size)=>new Uint8Array(await file.slice(at,Math.min(file.size,at+size)).arrayBuffer()),head=await read(0,16);if(head.length<8)return null;const little=head[0]===73&&head[1]===73,big=head[0]===77&&head[1]===77;if(!little&&!big)return null;const value=new DataView(head.buffer);if(value.getUint16(2,little)!==42)return null;const queue=[value.getUint32(4,little)],seen=new Set();
 while(queue.length&&seen.size<32){const offset=queue.shift();if(seen.has(offset)||offset<8||offset+2>file.size)continue;seen.add(offset);const countBytes=await read(offset,2),count=new DataView(countBytes.buffer).getUint16(0,little);if(count>512)continue;const bytes=await read(offset+2,count*12+4);if(bytes.length!==count*12+4)continue;const view=new DataView(bytes.buffer);let start=0,length=0;
  for(let i=0;i<count;i++){const at=i*12,tag=view.getUint16(at,little),type=view.getUint16(at+2,little),n=view.getUint32(at+4,little),data=view.getUint32(at+8,little);if(camera&&tag===274&&type===3&&n===1&&offset===value.getUint32(4,little))orientation=view.getUint16(at+8,little);
    if(type!==4)continue;if(tag===513&&n===1)start=data;if(tag===514&&n===1)length=data;if([330,34665].includes(tag)&&n>0&&n<=16){if(n===1)queue.push(data);else if(data+n*4<=file.size){const array=await read(data,n*4),v=new DataView(array.buffer);for(let j=0;j<n;j++)queue.push(v.getUint32(j*4,little));}}}
  const next=view.getUint32(count*12,little);if(next)queue.push(next);if(start>0&&length>4&&length<=16*1024*1024&&start+length<=file.size){const blob=file.slice(start,start+length,'image/jpeg'),signature=await read(start,2);if(signature[0]===255&&signature[1]===216)return camera?cameraJPEG(blob,orientation):blob;}
 }
 return null;
}
// Walk the bounded camera preview, including stuffed bytes and restart markers
// inside entropy-coded scans. Segment payloads cannot supply a missing EOI.
function cameraMarkers(bytes){
 const v=new DataView(bytes.buffer);
 if(bytes[0]!==255||bytes[1]!==216)return null;
 let pos=2,frame=false,scan=false,inScan=false,exif=null;
 while(pos<bytes.length){
   if(inScan){
     pos=bytes.indexOf(255,pos);
     if(pos<0)return null;
   }
   if(bytes[pos++]!==255)return null;
   while(bytes[pos]===255)pos++;
   const marker=bytes[pos++];
   if(inScan&&(marker===0||marker>=0xd0&&marker<=0xd7))continue;
   inScan=false;
   if(marker===0xd9)return scan?{exif}:null;
   if(marker===1)continue;
   if(marker<0xc0||marker>=0xd0&&marker<=0xd8||pos+2>bytes.length)return null;
   const length=v.getUint16(pos),end=pos+length;
   if(length<2||end>bytes.length)return null;
   if(marker>=0xc0&&marker<=0xcf&&![0xc4,0xc8,0xcc].includes(marker)){
     if(frame||length<11||length!==8+3*bytes[pos+7])return null;
     const pixels=v.getUint16(pos+3)*v.getUint16(pos+5);
     if(!pixels||pixels>80000000)return null;
     frame=true;
   }else if(marker===0xda){
     if(!frame||length<8||length!==6+2*bytes[pos+2])return null;
     scan=inScan=true;
   }else if(marker===0xe1&&length>=8&&v.getUint32(pos+2)===0x45786966&&v.getUint16(pos+6)===0){
     if(exif)return null;
     exif={pos,end};
   }
   pos=end;
 }
 return null;
}

function orientExif(blob,bytes,{pos,end},orientation){
 const start=pos+8,size=end-start;
 if(size<8)return null;
 const tiff=new DataView(bytes.buffer,start,size),order=tiff.getUint16(0),le=order===0x4949;
 if((!le&&order!==0x4d4d)||tiff.getUint16(2,le)!==42)return null;
 const ifd=tiff.getUint32(4,le);
 if(ifd<8||ifd+2>size)return null;
 const count=tiff.getUint16(ifd,le),first=ifd+2,tail=first+12*count;
 if(tail+4>size)return null;
 function writeTag(view,at){
   view.setUint16(at,0x112,le);
   view.setUint16(at+2,3,le);
   view.setUint32(at+4,1,le);
   view.setUint16(at+8,orientation,le);
   view.setUint16(at+10,0,le);
 }
 let insert=tail;
 for(let at=first;at<tail;at+=12){
   const tag=tiff.getUint16(at,le);
   if(tag>0x112&&insert===tail)insert=at;
   if(tag!==0x112)continue;
   const value=tiff.getUint16(at+8,le);
   if(tiff.getUint16(at+2,le)===3&&tiff.getUint32(at+4,le)===1&&value>=1&&value<=8)return blob;
   writeTag(tiff,at);
   return new Blob([bytes],{type:'image/jpeg'});
 }
 // Relocate only IFD0 to a word boundary. Data, sub-IFDs and MakerNotes
 // retain their TIFF-relative offsets, including the next-IFD pointer.
 const offset=size+(size%2),length=8+offset+2+12*(count+1)+4;
 if(length>65535)return null;
 const segment=new Uint8Array(length),view=new DataView(segment.buffer);
 segment.set(bytes.subarray(pos,end));
 view.setUint16(0,length);
 view.setUint32(12,offset,le);
 view.setUint16(8+offset,count+1,le);
 const entries=10+offset,at=entries+insert-first;
 segment.set(bytes.subarray(start+first,start+insert),entries);
 writeTag(view,at);
 segment.set(bytes.subarray(start+insert,start+tail+4),at+12);
 return new Blob([blob.slice(0,pos),segment,blob.slice(end)],{type:'image/jpeg'});
}

async function cameraJPEG(blob,orientation){
 if(blob.size>16*1024*1024)return null;
 const bytes=new Uint8Array(await blob.arrayBuffer()),markers=cameraMarkers(bytes);
 if(!markers)return null;
 if(!Number.isInteger(orientation)||orientation<1||orientation>8)return blob;
 if(markers.exif)return orientExif(blob,bytes,markers.exif,orientation);
 if(orientation===1)return blob;
 const exif=new Uint8Array([255,216,255,225,0,34,69,120,105,102,0,0,
   73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,orientation,0,0,0,0,0,0,0]);
 return new Blob([exif,blob.slice(2)],{type:'image/jpeg'});
}
async function dimensions(blob,spec){const bytes=new Uint8Array(await blob.slice(0,1024*1024).arrayBuffer()),v=new DataView(bytes.buffer);if(bytes[0]===255&&bytes[1]===216){let at=2;while(at+4<bytes.length){if(bytes[at++]!==255)continue;const marker=bytes[at++];if(marker===0xd8||marker===0xd9||marker===0x01||marker>=0xd0&&marker<=0xd7)continue;const length=v.getUint16(at);if(length<2)break;if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&at+7<bytes.length)return {height:v.getUint16(at+3),width:v.getUint16(at+5)};at+=length;}}if(bytes.length>=24&&bytes[0]===137&&bytes[1]===80)return {width:v.getUint32(16),height:v.getUint32(20)};if(bytes.length>=10&&bytes[0]===71&&bytes[1]===73)return {width:v.getUint16(6,true),height:v.getUint16(8,true)};return {width:spec.width,height:spec.height};}
async function resize(blob,spec){const size=await dimensions(blob,spec);if(!Number.isSafeInteger(size.width)||!Number.isSafeInteger(size.height)||size.width<1||size.height<1||size.width*size.height>80000000)throw Error(t('thumb.worker.invalidThumbnailDimensions.error', null, 'Invalid thumbnail dimensions'));const scale=Math.min(1,240/Math.max(size.width,size.height)),width=Math.max(1,Math.round(size.width*scale)),height=Math.max(1,Math.round(size.height*scale)),bitmap=await createImageBitmap(blob,{resizeWidth:width,resizeHeight:height,resizeQuality:'low',imageOrientation:'from-image'});try{const canvas=new OffscreenCanvas(bitmap.width,bitmap.height);canvas.getContext('2d',{colorSpace:'srgb'}).drawImage(bitmap,0,0);if(spec.work){
    if(!self.PhotoThumbnails)importScripts('/color-engine.js','/scene-tone.js','/scene-balance.js','/scene-curves.js','/scene-oklab.js','/scene-wheels.js','/scene-lut.js','/scene-film.js','/scene-effects.js','/scene-optics.js','/scene-color.js','/raw-default-profile.js','/ainr-execution.js','/raw-delta-work.js','/scene-source-wb.js','/scene-work.js','/display-mapping.js','/display-color.js','/scene-presentation.js','/thumbnail-pipeline.js');
    const input=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
    const frame=await PhotoThumbnails.grade(input,spec);
    canvas.width=frame.width;canvas.height=frame.height;
    canvas.getContext('2d').putImageData(new ImageData(frame.data,frame.width,frame.height),0,0);
  }
  return {blob:await canvas.convertToBlob({type:'image/jpeg',quality:.78}),width:canvas.width,height:canvas.height};}finally{bitmap.close();}}
self.onmessage=async({data:spec})=>{const failures=[];try{
 if(spec.kind==='camera-preview'){self.postMessage({blob:await embedded(spec.file,true)});return;}
 for(const url of spec.candidates||[]){try{const result=await resize(await fetchBlob(url),spec);self.postMessage({...result,origin:'preview-or-companion'});return;}catch(error){failures.push(error.message);}}
 let file=spec.file;if(!file&&spec.rawURL)try{file=await fetchBlob(spec.rawURL);}catch(error){throw Object.assign(Error(t('thumb.worker.read.error', { message: error.message }, '원본을 읽을 수 없습니다: {message}')),{code:'THUMBNAIL_OFFLINE'});}
 if(file){const blob=spec.kind==='raw'?await embedded(file):file;if(!blob)throw Object.assign(Error(t('thumb.worker.embedded.error', null, '내장 JPEG 미리보기가 없습니다. 동반 JPG를 연결하세요.')),{code:'THUMBNAIL_UNAVAILABLE'});self.postMessage({...await resize(blob,spec),origin:spec.kind==='raw'?'embedded-jpeg':'scaled-original'});return;}
 throw Object.assign(Error(failures.join('; ')||t('thumb.worker.offline.error', null, '원본이 연결되지 않았습니다.')),{code:'THUMBNAIL_OFFLINE'});
 }catch(error){self.postMessage({error:{message:error.message,code:error.code||'THUMBNAIL_FAILED'}});}};
