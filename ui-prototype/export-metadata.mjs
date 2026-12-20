import {concat,utf8,u32,tag,tiffDocument} from './export-binary.mjs';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
const mainTags=new Set([270,271,272,282,283,296,306,315,33432]);
const exifTags=new Set([33434,33437,34850,34855,34864,34865,34866,34867,36864,36867,36868,36880,36881,36882,37121,37377,37378,37379,37380,37381,37382,37383,37384,37385,37386,37510,37520,37521,37522,40960,41483,41486,41487,41488,41492,41493,41495,41728,41729,41985,41986,41987,41988,41989,41990,41991,41992,41993,41994,41996,42016,42032,42033,42034,42035,42036,42037]);
function readTiff(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),little=bytes[0]===73;
  if(bytes.length<8||!([73,77].includes(bytes[0]))||view.getUint16(2,little)!==42)throw Error(t('export.metadata.headerError', null, '지원하지 않는 EXIF/TIFF 헤더'));
  const sizes={1:1,2:1,3:2,4:4,5:8,7:1,9:4,10:8},pointers={};
  function read(offset,allow){const entries=[];if(!offset)return entries;if(offset+2>bytes.length)throw Error(t('export.metadata.exifError', null, '잘린 EXIF'));const count=view.getUint16(offset,little);if(count>2048||offset+2+count*12+4>bytes.length)throw Error(t('export.metadata.listError', null, '잘린 EXIF 목록'));for(let i=0;i<count;i++){
    const at=offset+2+i*12,id=view.getUint16(at,little),type=view.getUint16(at+2,little),n=view.getUint32(at+4,little),size=sizes[type];
    if([34665,34853].includes(id)){pointers[id]=view.getUint32(at+8,little);continue;}
    if(!size||!allow(id)||n*size>1024*1024)continue;
    const start=n*size<=4?at+8:view.getUint32(at+8,little);if(start+n*size>bytes.length)throw Error(t('export.metadata.valueError', null, '잘린 EXIF 값'));const data=bytes.slice(start,start+n*size);
    if(!little&&![1,2,7].includes(type)){const step=type===3?2:4;for(let p=0;p<data.length;p+=step)data.subarray(p,p+step).reverse();}entries.push({tag:id,type,count:n,data});
  }return entries;}
  const main=read(view.getUint32(4,little),id=>mainTags.has(id)),exif=read(pointers[34665],id=>exifTags.has(id)),gps=read(pointers[34853],id=>id<=31);return {main,exif,gps};
}
export function extractMetadata(bytes){
  const result={main:[],exif:[],gps:[],xmp:null,iptc:null,warnings:[]};
  try{
    if(bytes[0]===0xff&&bytes[1]===0xd8){let pos=2;while(pos+4<=bytes.length){if(bytes[pos]!==255)break;const marker=bytes[pos+1];if(marker===0xda||marker===0xd9)break;const size=bytes[pos+2]*256+bytes[pos+3];if(size<2||pos+2+size>bytes.length)throw Error(t('export.metadata.truncatedError', null, '잘린 JPEG 메타데이터'));const data=bytes.slice(pos+4,pos+2+size),head=new TextDecoder().decode(data.subarray(0,35));
      if(marker===0xe1&&head.startsWith('Exif\0\0'))Object.assign(result,readTiff(data.subarray(6)));
      if(marker===0xe1&&head.startsWith('http://ns.adobe.com/xap/1.0/\0'))result.xmp=data.subarray(29);
      if(marker===0xed&&head.startsWith('Photoshop 3.0\0'))result.iptc=data;
      pos+=size+2;
    }}else if([73,77].includes(bytes[0]))Object.assign(result,readTiff(bytes));
  }catch(error){result.warnings.push(t('export.metadata.readWarning', { message: error.message }, '일부 원본 메타데이터를 읽지 못했습니다: {message}'));}
  return result;
}
export function outputMetadata(source,policy,width,height,color={mode:'sdr',gamut:'srgb'}){
  const warnings=[...source.warnings],main=policy.exif?source.main.filter(e=>![282,283,296].includes(e.tag)):[],exif=policy.exif?[...source.exif]:[],gps=policy.gps?[...source.gps]:[];
  // Output pixels have already been oriented and converted to the selected output color contract.
  const colorCode=color.mode==='sdr'&&color.gamut==='srgb'?1:65535;
  if(policy.exif||gps.length){main.push(tag(274,3,1));exif.push(tag(40961,3,colorCode),tag(40962,4,width),tag(40963,4,height));}
  let xmp=policy.xmp?source.xmp:null,iptc=policy.iptc?source.iptc:null;
  if(!policy.gps&&(xmp||iptc)){warnings.push(t('export.metadata.gpsWarning', null, 'GPS 제외 시 위치 정보가 포함될 수 있는 XMP·IPTC 원문도 제외했습니다.'));xmp=iptc=null;}
  if(xmp){
    let text=new TextDecoder().decode(xmp);
    for(const [key,value] of [['tiff:Orientation',1],['tiff:ImageWidth',width],['tiff:ImageLength',height],
      ['exif:PixelXDimension',width],['exif:PixelYDimension',height],['exif:ColorSpace',colorCode],
      ['photoshop:ICCProfile',color.mode==='pq'?'Rec.2100 PQ':color.gamut]]){
      text=text.replace(new RegExp(`(<${key}\\s*>)[^<]*(</${key}\\s*>)`,'g'),(_,a,b)=>a+value+b)
        .replace(new RegExp(`(\\s${key}\\s*=\\s*)(["'])[^"']*\\2`,'g'),(_,prefix,quote)=>prefix+quote+value+quote);
    }
    xmp=utf8(text);
  }
  return {main,exif,gps,xmp,iptc,warnings,exifBytes:main.length||exif.length||gps.length?tiffDocument(main,exif,gps):null};
}
export function jpegMetadata(encoded,metadata,icc){
  if(encoded.length<4||encoded[0]!==255||encoded[1]!==216)throw Error(t('export.metadata.jpegError', null, 'JPEG 인코더가 유효한 파일을 반환하지 않았습니다.'));
  const parts=[encoded.subarray(0,2)],app=(marker,data)=>{if(data.length>65533)throw Error(t('export.metadata.blockError', null, 'JPEG 메타데이터 블록이 너무 큽니다.'));parts.push(Uint8Array.of(255,marker,(data.length+2)>>8,(data.length+2)&255),data);};
  if(metadata.exifBytes)app(0xe1,concat([utf8('Exif\0\0'),metadata.exifBytes]));if(metadata.xmp)app(0xe1,concat([utf8('http://ns.adobe.com/xap/1.0/\0'),metadata.xmp]));if(metadata.iptc)app(0xed,metadata.iptc);
  if(icc)app(0xe2,concat([utf8('ICC_PROFILE\0'),Uint8Array.of(1,1),icc]));parts.push(encoded.subarray(2));return concat(parts);
}
export function webpMetadata(encoded,metadata,icc,width,height){
  if(encoded.length<20||new TextDecoder().decode(encoded.subarray(0,4))!=='RIFF'||new TextDecoder().decode(encoded.subarray(8,12))!=='WEBP')throw Error(t('export.metadata.webpError', null, 'WebP 인코더가 유효한 파일을 반환하지 않았습니다.'));
  const chunks=[];for(let at=12;at+8<=encoded.length;){const size=new DataView(encoded.buffer,encoded.byteOffset+at+4,4).getUint32(0,true),name=new TextDecoder().decode(encoded.subarray(at,at+4));if(!['VP8X','EXIF','XMP ','ICCP'].includes(name))chunks.push(encoded.slice(at,at+8+size+(size&1)));at+=8+size+(size&1);}
  const alpha=chunks.some(c=>new TextDecoder().decode(c.subarray(0,4))==='ALPH'||new TextDecoder().decode(c.subarray(0,4))==='VP8L'&&c[12]&16);
  const chunk=(name,data)=>concat([utf8(name),u32(data.length,true),data,...(data.length&1?[Uint8Array.of(0)]:[])]),vp8x=new Uint8Array(10);vp8x[0]=(icc?32:0)|(metadata.exifBytes?8:0)|(metadata.xmp?4:0)|(alpha?16:0);
  for(let k=0;k<3;k++){vp8x[4+k]=(width-1)>>(8*k)&255;vp8x[7+k]=(height-1)>>(8*k)&255;}
  const body=[utf8('WEBP'),chunk('VP8X',vp8x),...(icc?[chunk('ICCP',icc)]:[]),...chunks,...(metadata.exifBytes?[chunk('EXIF',metadata.exifBytes)]:[]),...(metadata.xmp?[chunk('XMP ',metadata.xmp)]:[])];
  if(metadata.iptc)metadata.warnings.push(t('export.metadata.iptcWarning', null, 'WebP 컨테이너는 IPTC 원문을 지원하지 않아 제외했습니다.'));const data=concat(body);return concat([utf8('RIFF'),u32(data.length,true),data]);
}
