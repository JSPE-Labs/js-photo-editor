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
const floats=values=>{const out=new Uint8Array(values.length*4),v=new DataView(out.buffer);values.forEach((n,i)=>v.setFloat32(i*4,n,true));return out;};
function shuffle(bytes){const out=new Uint8Array(bytes.length);let at=0;for(let i=0;i<bytes.length;i+=2)out[at++]=bytes[i];for(let i=1;i<bytes.length;i+=2)out[at++]=bytes[i];let previous=out[0];for(let i=1;i<out.length;i++){const current=out[i];out[i]=(current-previous+128)&255;previous=current;}return out;}
export function exrRle(bytes){const out=[];let at=0;while(at<bytes.length){let end=at+1;while(end<bytes.length&&end-at<128&&bytes[end]===bytes[at])end++;if(end-at>=3){out.push(end-at-1,bytes[at]);at=end;continue;}const start=at;at=end;while(at<bytes.length&&at-start<127){let run=at+1;while(run<bytes.length&&run-at<3&&bytes[run]===bytes[at])run++;if(run-at>=3)break;at++;}out.push((-(at-start))&255,...bytes.subarray(start,at));}return Uint8Array.from(out);}
export function exr(pixels,width,height,options,color){
  if(!(pixels instanceof Float32Array)||pixels.length!==width*height*4)throw Error(t('export.exr.rgbaError', null, 'OpenEXR에는 선형 Float32 RGBA가 필요합니다.'));
  const bits=options.bitDepth;if(![16,32].includes(bits)||!['none','zip','rle'].includes(options.compression))throw Error(t('export.exr.optionsError', null, '지원하는 OpenEXR 비트 심도/압축을 선택하세요.'));
  const channelNames=['A','B','G','R'],channels=[3,2,1,0],pixelType=bits===16?1:2,sampleBytes=bits/8,rows=options.compression==='zip'?16:1,compression={none:0,rle:1,zip:3}[options.compression],parts=[];
  const string=text=>concat([utf8(text),Uint8Array.of(0)]),attribute=(name,type,data)=>concat([string(name),string(type),u32(data.length,true),data]);
  const chlist=concat([...channelNames.map(name=>concat([string(name),u32(pixelType,true),new Uint8Array(4),u32(1,true),u32(1,true)])),Uint8Array.of(0)]),box=concat([u32(0,true),u32(0,true),u32(width-1,true),u32(height-1,true)]);
  const header=concat([u32(20000630,true),u32(2,true),attribute('channels','chlist',chlist),attribute('compression','compression',Uint8Array.of(compression)),attribute('dataWindow','box2i',box),attribute('displayWindow','box2i',box),attribute('lineOrder','lineOrder',Uint8Array.of(0)),attribute('pixelAspectRatio','float',floats([1])),attribute('screenWindowCenter','v2f',floats([0,0])),attribute('screenWindowWidth','float',floats([1])),attribute('chromaticities','chromaticities',floats(ExportColor.spaces[color.gamut].xy)),attribute('whiteLuminance','float',floats([color.referenceWhite])),attribute('comments','string',utf8('Linear RGB; diffuse white = 1.0')),Uint8Array.of(0)]);
  let clippedHalf=0;
  for(let y=0;y<height;y+=rows){const count=Math.min(rows,height-y),raw=new Uint8Array(width*count*4*sampleBytes),v=new DataView(raw.buffer);let at=0;
    for(let row=0;row<count;row++)for(const channel of channels)for(let x=0;x<width;x++){const index=((y+row)*width+x)*4,value=pixels[index+channel]*(channel===3?1:pixels[index+3]);if(bits===16){if(Math.abs(value)>65504)clippedHalf++;v.setUint16(at,toHalf(value),true);}else v.setFloat32(at,value,true);at+=sampleBytes;}
    let packed=raw;if(options.compression!=='none'){const transformed=shuffle(raw),candidate=options.compression==='zip'?zlibSync(transformed,{level:Math.round((options.effort??6)*.9)}):exrRle(transformed);if(candidate.length<raw.length)packed=candidate;}
    parts.push(concat([u32(y,true),u32(packed.length,true),packed]));
  }
  const offsets=new Uint8Array(parts.length*8),v=new DataView(offsets.buffer);let offset=header.length+offsets.length;parts.forEach((part,i)=>{v.setBigUint64(i*8,BigInt(offset),true);offset+=part.length;});return {bytes:concat([header,offsets,...parts]),clippedHalf};
}
