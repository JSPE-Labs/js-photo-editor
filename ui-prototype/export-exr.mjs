import {zlibSync} from './vendor/export-codecs/fflate/esm/browser.js';
import {concat,utf8,u32} from './export-binary.mjs';
import './export-color.js';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
const f32=new Float32Array(1),u32bits=new Uint32Array(f32.buffer);
export function toHalf(value){
  f32[0]=Number.isFinite(value)?Math.max(-65504,Math.min(65504,value)):0;const bits=u32bits[0],sign=(bits>>>16)&0x8000,exp=(bits>>>23)&255,mant=bits&0x7fffff;
  if(exp<102)return sign;
  if(exp<113){const n=(mant|0x800000)/2**(126-exp),floor=Math.floor(n),rest=n-floor;return sign|(floor+(rest>.5||rest===.5&&(floor&1)?1:0));}
  let half=((exp-112)<<10)|(mant>>>13);const rest=mant&8191;if(rest>4096||rest===4096&&(half&1))half++;return sign|Math.min(0x7bff,half);
}
const hostLE=new Uint8Array(Uint16Array.of(1).buffer)[0]===1;
const floats=values=>{const out=new Uint8Array(values.length*4),v=new DataView(out.buffer);values.forEach((n,i)=>v.setFloat32(i*4,n,true));return out;};
function shuffle(bytes,len=bytes.length,out=new Uint8Array(len)){
  let at=0;
  for(let i=0;i<len;i+=2)out[at++]=bytes[i];
  for(let i=1;i<len;i+=2)out[at++]=bytes[i];
  let previous=out[0];
  for(let i=1;i<len;i++){const current=out[i];out[i]=(current-previous+128)&255;previous=current;}
  return out;
}
export function exrRle(bytes){
  const len=bytes.length,out=new Uint8Array(len+Math.ceil(len/127)+4);
  let at=0,pos=0;
  while(at<len){
    let end=at+1;
    while(end<len&&end-at<128&&bytes[end]===bytes[at])end++;
    if(end-at>=3){out[pos++]=end-at-1;out[pos++]=bytes[at];at=end;continue;}
    const start=at;at=end;
    while(at<len&&at-start<127){
      let run=at+1;
      while(run<len&&run-at<3&&bytes[run]===bytes[at])run++;
      if(run-at>=3)break;
      at++;
    }
    out[pos++]=(-(at-start))&255;
    for(let k=start;k<at;k++)out[pos++]=bytes[k];
  }
  return out.slice(0,pos);
}
export function exr(pixels,width,height,options,color){
  if(!(pixels instanceof Float32Array)||pixels.length!==width*height*4)throw Error(t('export.exr.rgbaError', null, 'OpenEXR에는 선형 Float32 RGBA가 필요합니다.'));
  const bits=options.bitDepth;if(![16,32].includes(bits)||!['none','zip','rle'].includes(options.compression))throw Error(t('export.exr.optionsError', null, '지원하는 OpenEXR 비트 심도/압축을 선택하세요.'));
  const channelNames=['A','B','G','R'],channels=[3,2,1,0],pixelType=bits===16?1:2,sampleBytes=bits/8,rows=options.compression==='zip'?16:1,compression={none:0,rle:1,zip:3}[options.compression],parts=[];
  const string=text=>concat([utf8(text),Uint8Array.of(0)]),attribute=(name,type,data)=>concat([string(name),string(type),u32(data.length,true),data]);
  const chlist=concat([...channelNames.map(name=>concat([string(name),u32(pixelType,true),new Uint8Array(4),u32(1,true),u32(1,true)])),Uint8Array.of(0)]),box=concat([u32(0,true),u32(0,true),u32(width-1,true),u32(height-1,true)]);
  const header=concat([u32(20000630,true),u32(2,true),attribute('channels','chlist',chlist),attribute('compression','compression',Uint8Array.of(compression)),attribute('dataWindow','box2i',box),attribute('displayWindow','box2i',box),attribute('lineOrder','lineOrder',Uint8Array.of(0)),attribute('pixelAspectRatio','float',floats([1])),attribute('screenWindowCenter','v2f',floats([0,0])),attribute('screenWindowWidth','float',floats([1])),attribute('chromaticities','chromaticities',floats(ExportColor.spaces[color.gamut].xy)),attribute('whiteLuminance','float',floats([color.referenceWhite])),attribute('comments','string',utf8('Linear RGB; diffuse white = 1.0')),Uint8Array.of(0)]);
  let clippedHalf=0;
  const maxBlockBytes=width*rows*4*sampleBytes;
  const rawScratch=new Uint8Array(maxBlockBytes);
  const rawU16=hostLE&&bits===16?new Uint16Array(rawScratch.buffer):null;
  const rawF32=hostLE&&bits===32?new Float32Array(rawScratch.buffer):null;
  const rawView=hostLE?null:new DataView(rawScratch.buffer);
  const shuffleScratch=options.compression!=='none'?new Uint8Array(maxBlockBytes):null;
  const zLevel=Math.round((options.effort??6)*.9);
  for(let y=0;y<height;y+=rows){
    const count=Math.min(rows,height-y),blockBytes=width*count*4*sampleBytes;
    if(rawU16){
      let at=0;
      for(let row=0;row<count;row++){
        const rowBase=(y+row)*width*4;
        for(let x=0,idx=rowBase;x<width;x++,idx+=4){const v=pixels[idx+3];if(Math.abs(v)>65504)clippedHalf++;rawU16[at++]=toHalf(v);}
        for(let x=0,idx=rowBase;x<width;x++,idx+=4){const v=pixels[idx+2]*pixels[idx+3];if(Math.abs(v)>65504)clippedHalf++;rawU16[at++]=toHalf(v);}
        for(let x=0,idx=rowBase;x<width;x++,idx+=4){const v=pixels[idx+1]*pixels[idx+3];if(Math.abs(v)>65504)clippedHalf++;rawU16[at++]=toHalf(v);}
        for(let x=0,idx=rowBase;x<width;x++,idx+=4){const v=pixels[idx]*pixels[idx+3];if(Math.abs(v)>65504)clippedHalf++;rawU16[at++]=toHalf(v);}
      }
    }else if(rawF32){
      let at=0;
      for(let row=0;row<count;row++){
        const rowBase=(y+row)*width*4;
        for(let x=0,idx=rowBase;x<width;x++,idx+=4)rawF32[at++]=pixels[idx+3];
        for(let x=0,idx=rowBase;x<width;x++,idx+=4)rawF32[at++]=pixels[idx+2]*pixels[idx+3];
        for(let x=0,idx=rowBase;x<width;x++,idx+=4)rawF32[at++]=pixels[idx+1]*pixels[idx+3];
        for(let x=0,idx=rowBase;x<width;x++,idx+=4)rawF32[at++]=pixels[idx]*pixels[idx+3];
      }
    }else{
      let at=0;
      for(let row=0;row<count;row++)for(const channel of channels)for(let x=0;x<width;x++){
        const index=((y+row)*width+x)*4,value=pixels[index+channel]*(channel===3?1:pixels[index+3]);
        if(bits===16){if(Math.abs(value)>65504)clippedHalf++;rawView.setUint16(at,toHalf(value),true);}
        else rawView.setFloat32(at,value,true);
        at+=sampleBytes;
      }
    }
    const rawViewBytes=rawScratch.subarray(0,blockBytes);
    let packed=rawViewBytes;
    if(options.compression!=='none'){
      const transformed=shuffle(rawViewBytes,blockBytes,shuffleScratch).subarray(0,blockBytes);
      const candidate=options.compression==='zip'?zlibSync(transformed,{level:zLevel}):exrRle(transformed);
      if(candidate.length<blockBytes)packed=candidate;
    }
    const part=new Uint8Array(8+packed.length),pv=new DataView(part.buffer);
    pv.setUint32(0,y,true);pv.setUint32(4,packed.length,true);part.set(packed,8);
    parts.push(part);
  }
  const offsets=new Uint8Array(parts.length*8),v=new DataView(offsets.buffer);let offset=header.length+offsets.length;parts.forEach((part,i)=>{v.setBigUint64(i*8,BigInt(offset),true);offset+=part.length;});return {bytes:concat([header,offsets,...parts]),clippedHalf};
}
