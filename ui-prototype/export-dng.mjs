import {zlibSync} from './vendor/export-codecs/fflate/esm/browser.js';
import {tag,utf8} from './export-binary.mjs';
import './export-color.js';

const software='JS Photo Editor';
const align=n=>Math.ceil(n/4)*4;
const ascii=(id,value)=>tag(id,2,utf8(value+'\0'));
function rationals(id,type,values,scale=1){
  const bytes=new Uint8Array(values.length*8),view=new DataView(bytes.buffer);
  values.forEach((value,i)=>{
    view.setInt32(i*8,Math.round(value*scale),true);
    view.setInt32(i*8+4,scale,true);
  });
  return tag(id,type,bytes);
}

function cameraField(metadata,id){
  const field=metadata.main?.find(entry=>entry.tag===id&&entry.type===2);
  const value=field?new TextDecoder().decode(field.data.subarray(0,256)).split('\0')[0]:'';
  return value.replace(/[^\x20-\x7e]/g,'').trim()||software;
}

// Lay out the directory first so uncompressed pixels can go straight into
// the final file. Offsets refer to the TIFF header, including strip padding.
function directory(tags,counts){
  tags.sort((a,b)=>a.tag-b.tag);
  let cursor=align(8+2+12*tags.length+4);
  for(const entry of tags)if(entry.data.length>4){
    entry.offset=cursor;
    cursor+=align(entry.data.length);
  }
  const offsets=counts.map(count=>{
    const start=cursor;
    cursor+=align(count);
    return start;
  });
  if(cursor>0xffffffff)throw Error('DNG exceeds classic TIFF size');
  const out=new Uint8Array(cursor),view=new DataView(out.buffer);
  out.set([73,73,42,0,8,0,0,0]);
  view.setUint16(8,tags.length,true);
  tags.forEach((entry,i)=>{
    const pos=10+i*12;
    view.setUint16(pos,entry.tag,true);
    view.setUint16(pos+2,entry.type,true);
    view.setUint32(pos+4,entry.count,true);
    if(entry.offset)view.setUint32(pos+8,entry.offset,true);
    out.set(entry.tag===273?tag(273,4,offsets).data:entry.data,entry.offset??pos+8);
  });
  return {out,offsets};
}

export function dng(pixels,width,height,{bitDepth,compression,effort=6},color,metadata={}){
  if(!(pixels instanceof Float32Array)||!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||
     width<1||height<1||width*height*4!==pixels.length)throw Error('Expected linear Float32 RGBA');
  if(ExportColor.validate(color,'dng',bitDepth).length||!['none','deflate'].includes(compression)||
     !Number.isInteger(effort)||effort<0||effort>10)throw Error('Invalid Linear DNG options');

  const floating=bitDepth===32,compressed=compression==='deflate',size=bitDepth/8;
  const predictor3=floating&&compressed;
  const rows=Math.min(16,height),stride=width*3*size,counts=[],strips=[];
  const hostLE=new Uint8Array(Uint16Array.of(1).buffer)[0]===1;
  const bits=new Uint32Array(pixels.buffer,pixels.byteOffset,pixels.length);
  function writeRGB(target,offset,y,rowCount){
    const length=rowCount*stride,pixelCount=rowCount*width;
    let src=y*width*4;
    if(floating&&hostLE&&((target.byteOffset+offset)&3)===0){
      const dst=new Uint32Array(target.buffer,target.byteOffset+offset,length>>>2);
      for(let p=0,at=0;p<pixelCount;p++,src+=4,at+=3){
        const v0=bits[src],v1=bits[src+1],v2=bits[src+2];
        if((v0&0x7f800000)===0x7f800000||(v1&0x7f800000)===0x7f800000||(v2&0x7f800000)===0x7f800000)throw Error('Nonfinite DNG pixel');
        dst[at]=v0;dst[at+1]=v1;dst[at+2]=v2;
      }
      return;
    }
    if(!floating&&hostLE&&((target.byteOffset+offset)&1)===0){
      const dst=new Uint16Array(target.buffer,target.byteOffset+offset,length>>>1);
      for(let p=0,at=0;p<pixelCount;p++,src+=4,at+=3){
        const r=pixels[src],g=pixels[src+1],b=pixels[src+2];
        if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b))throw Error('Nonfinite DNG pixel');
        dst[at]=Math.round((r<=0?0:r>=1?1:r)*65535);
        dst[at+1]=Math.round((g<=0?0:g>=1?1:g)*65535);
        dst[at+2]=Math.round((b<=0?0:b>=1?1:b)*65535);
      }
      return;
    }
    const view=new DataView(target.buffer,target.byteOffset+offset,length);
    for(let at=0;at<length;src++){
      if((src&3)===3)continue;
      const value=pixels[src];
      if(!Number.isFinite(value))throw Error('Nonfinite DNG pixel');
      if(floating)view.setFloat32(at,value,true);
      else view.setUint16(at,Math.round(Math.max(0,Math.min(1,value))*65535),true);
      at+=size;
    }
  }
  // TIFF Technical Note 3 / DNG 1.4 Predictor 3: big-endian byte-plane split
  // per row followed by horizontal byte differencing with stride = SamplesPerPixel (3).
  function writePredictor3(out,yStart,rowCount){
    const samplesPerRow=width*3,s2=samplesPerRow*2,s3=samplesPerRow*3;
    for(let r=0;r<rowCount;r++){
      let src=(yStart+r)*width*4;
      const rowOff=r*stride;
      const p0=rowOff,p1=rowOff+samplesPerRow,p2=rowOff+s2,p3=rowOff+s3;
      for(let x=0,idx=0;x<width;x++,src+=4,idx+=3){
        const v0=bits[src],v1=bits[src+1],v2=bits[src+2];
        if((v0&0x7f800000)===0x7f800000||(v1&0x7f800000)===0x7f800000||(v2&0x7f800000)===0x7f800000)throw Error('Nonfinite DNG pixel');
        out[p0+idx]=v0>>>24;out[p1+idx]=(v0>>>16)&255;out[p2+idx]=(v0>>>8)&255;out[p3+idx]=v0&255;
        out[p0+idx+1]=v1>>>24;out[p1+idx+1]=(v1>>>16)&255;out[p2+idx+1]=(v1>>>8)&255;out[p3+idx+1]=v1&255;
        out[p0+idx+2]=v2>>>24;out[p1+idx+2]=(v2>>>16)&255;out[p2+idx+2]=(v2>>>8)&255;out[p3+idx+2]=v2&255;
      }
      for(let i=stride-1;i>=3;i--)out[rowOff+i]=(out[rowOff+i]-out[rowOff+i-3])&0xff;
    }
  }
  const scratch=compressed?new Uint8Array(rows*stride):null;
  const zLevel=Math.round(effort*.9);
  for(let y=0;y<height;y+=rows){
    const rowCount=Math.min(rows,height-y),length=rowCount*stride;
    if(compressed){
      if(predictor3)writePredictor3(scratch,y,rowCount);
      else writeRGB(scratch,0,y,rowCount);
      const strip=zlibSync(scratch.subarray(0,length),{level:zLevel});
      strips.push(strip);
      counts.push(strip.length);
    }else counts.push(length);
  }

  const gamut=ExportColor.normalize(color).gamut;
  const forward=ExportColor.multiply(ExportColor.adaptation,ExportColor.spaces[gamut].xyz);
  const rgb=n=>[n,n,n];
  const tags=[
    tag(254,4,0),tag(256,4,width),tag(257,4,height),tag(258,3,rgb(bitDepth)),
    tag(259,3,compressed?8:1),tag(262,3,34892),
    ascii(271,cameraField(metadata,271)),ascii(272,cameraField(metadata,272)),
    tag(273,4,counts.map(()=>0)),tag(274,3,1),tag(277,3,3),tag(278,4,rows),tag(279,4,counts),
    tag(284,3,1),ascii(305,software),...(predictor3?[tag(317,3,3)]:[]),tag(339,3,rgb(floating?3:1)),
    tag(50706,1,[1,4,0,0]),tag(50707,1,[1,(floating||compressed)?4:1,0,0]),
    ascii(50708,software+' Linear '+ExportColor.spaces[gamut].name),
    tag(50714,4,rgb(0)),tag(50717,4,rgb(floating?1:65535)),
    rationals(50721,10,ExportColor.inverse(forward).flat(),100000000),
    rationals(50728,5,rgb(1)),rationals(50730,10,[0]), // BaselineExposure
    tag(50778,3,21),rationals(50964,10,forward.flat(),100000000),
  ];
  const {out,offsets}=directory(tags,counts);
  offsets.forEach((offset,i)=>{
    if(compressed)out.set(strips[i],offset);
    else writeRGB(out,offset,i*rows,Math.min(rows,height-i*rows));
  });
  return out;
}
