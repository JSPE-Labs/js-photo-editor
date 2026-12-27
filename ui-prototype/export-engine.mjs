import {archive,assertExportLimits} from './export-codecs.mjs';
import * as settingsModule from './export-settings.js';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
import * as colorModule from './color-engine.js';
import './scene-tone.js';import './scene-balance.js';import './scene-curves.js';import './scene-oklab.js';import './scene-wheels.js';import './scene-film.js';import './scene-effects.js';import './scene-optics.js';import './scene-lut.js';import './raw-default-profile.js';import './scene-color.js';
import './ainr-execution.js';import './raw-delta-work.js';
import './scene-source-wb.js';
import './scene-work.js';
const processing=globalThis.AdvancedColorEngine?.processing || colorModule.default?.processing;
const settingsAPI=globalThis.ExportSettings||settingsModule.default;

// Filter in linear light with associated alpha. Only the final samples are
// quantized. EXR/DNG always carry unbounded float RGBA, even for HALF output.
function transfer(pixels,color){
  if(pixels instanceof Float32Array||pixels===Float32Array)return {max:1,table:null,decode:v=>v,encode:v=>v,alpha:v=>v};
  const max=pixels.BYTES_PER_ELEMENT===2?65535:255;
  const {mode,gamut,referenceWhite}=ExportColor.normalize(color);
  const table=new Float64Array(max+1);
  for(let i=0;i<=max;i++){
    const v=i/max;
    if(mode==='pq'){
      const p=v**(32/2523);
      table[i]=10000/referenceWhite*(Math.max(0,p-3424/4096)/(2413/128-2392/128*p))**(16384/2610);
    }else if(gamut==='rec2020'){
      table[i]=v<.0812428582986315?v/4.5:((v+.09929682680944)/1.09929682680944)**(1/.45);
    }else table[i]=ExportColor.linearize(v);
  }
  const curve=mode==='pq'?v=>ExportColor.pqEncode(v*referenceWhite):gamut==='rec2020'?ExportColor.rec2020Encode:ExportColor.srgbEncode;
  const alpha=v=>Math.round(Math.min(1,Math.max(0,v))*max);
  return {max,table,decode:v=>table[v],encode:v=>alpha(curve(v)),alpha};
}

// Exact pixel area coverage on reduction, pixel-center interpolation on enlargement.
function axisWeights(input,output){
  const scale=input/output;
  return Array.from({length:output},(_,i)=>{
    if(scale<1){
      const center=Math.max(0,Math.min(input-1,(i+.5)*scale-.5)),lo=Math.floor(center);
      return lo===input-1?[lo,1]:[lo,1-(center-lo),center-lo];
    }
    const start=i*scale,end=Math.min(input,(i+1)*scale),weights=[Math.floor(start)];
    for(let j=weights[0];j<end;j++)weights.push((Math.min(j+1,end)-Math.max(j,start))/scale);
    return weights;
  });
}
function resample(src,w,h,width,height,{max,table,decode,encode,alpha}){
  const dst=new src.constructor(width*height*4),xs=axisWeights(w,width),ys=axisWeights(h,height);
  let to=0;
  for(const wy of ys)for(const wx of xs){
    let r=0,g=0,b=0,a=0;
    if(table){
      for(let y=1;y<wy.length;y++){
        const wyv=wy[y];
        let i=((wy[0]+y-1)*w+wx[0])*4;
        for(let x=1;x<wx.length;x++,i+=4){
          const weight=wyv*wx[x]*src[i+3]/max;
          r+=table[src[i]]*weight;g+=table[src[i+1]]*weight;b+=table[src[i+2]]*weight;a+=weight;
        }
      }
    }else{
      for(let y=1;y<wy.length;y++){
        const wyv=wy[y];
        let i=((wy[0]+y-1)*w+wx[0])*4;
        for(let x=1;x<wx.length;x++,i+=4){
          const weight=wyv*wx[x]*src[i+3]/max;
          r+=src[i]*weight;g+=src[i+1]*weight;b+=src[i+2]*weight;a+=weight;
        }
      }
    }
    if(a>0){dst[to]=encode(r/a);dst[to+1]=encode(g/a);dst[to+2]=encode(b/a);}
    dst[to+3]=alpha(a);to+=4;
  }
  return dst;
}
export function createStreamingResampler(srcW,srcH,dstW,dstH,ArrayType,color){
  if(!Number.isSafeInteger(srcW)||!Number.isSafeInteger(srcH)||!Number.isSafeInteger(dstW)||!Number.isSafeInteger(dstH)||
     srcW<1||srcH<1||dstW<1||dstH<1||dstW>srcW||dstH>srcH||(dstW===srcW&&dstH===srcH))
    throw RangeError('Streaming resampler requires strict downscaling dimensions');
  const {max,table,decode,encode,alpha}=transfer(ArrayType,color);
  const xs=axisWeights(srcW,dstW),ys=axisWeights(srcH,dstH);
  let maxCarryCols=0;
  for(let ox=0;ox<dstW;ox++){
    const wx=xs[ox],xStart=wx[0],xLast=xStart+wx.length-2;
    const t0=xStart>>>8,t1=xLast>>>8;
    if(t1>t0)maxCarryCols=Math.max(maxCarryCols,(t1<<8)-xStart);
  }
  const tileMaxW=Math.min(256,srcW),tileMaxH=Math.min(256,srcH);
  const tileScratch=new ArrayType(tileMaxW*tileMaxH*4);
  const pendingRow=new Float64Array(dstW*4);
  const carry=maxCarryCols>0?new ArrayType(tileMaxH*maxCarryCols*4):null;
  const dst=new ArrayType(dstW*dstH*4);
  let bandOyStart=0,bandOyEnd=0,oxCursor=0,carryOx=-1,carryStartX=0;
  let expectedTx=0,expectedTy=0,finished=false;
  return {
    tileScratch,
    dst,
    width:dstW,
    height:dstH,
    maxCarryCols,
    scratchBytes:tileScratch.byteLength+pendingRow.byteLength+(carry?carry.byteLength:0),
    pushTile(tx,ty,tileW,tileH,tileBuf=tileScratch){
      if(finished)throw Error('Streaming resampler already finished');
      if(tx<0||ty<0||tx>=srcW||ty>=srcH||tileW<=0||tileH<=0)throw RangeError('Tile outside source bounds');
      if(tx!==expectedTx||ty!==expectedTy)throw RangeError(`Unexpected tile order (${tx},${ty}), expected (${expectedTx},${expectedTy})`);
      const expectedTileW=Math.min(256,srcW-tx),expectedTileH=Math.min(256,srcH-ty);
      if(tileW!==expectedTileW||tileH!==expectedTileH)throw RangeError(`Unexpected tile size (${tileW}x${tileH}), expected (${expectedTileW}x${expectedTileH})`);
      const required=tileW*tileH*4;
      if(!ArrayBuffer.isView(tileBuf)||!(tileBuf instanceof ArrayType)||!Number.isSafeInteger(tileBuf.length)||tileBuf.length<required)throw RangeError('Invalid tile buffer');
      if(tx===0){
        if(carryOx!==-1)throw Error('Streaming resampler left unfinished horizontal carry');
        oxCursor=0;
        while(bandOyStart<dstH&&ys[bandOyStart][0]+ys[bandOyStart].length-2<ty)bandOyStart++;
        bandOyEnd=bandOyStart;
        while(bandOyEnd<dstH&&ys[bandOyEnd][0]<ty+tileH)bandOyEnd++;
      }
      const txEnd=tx+tileW,tyEnd=ty+tileH;
      while(oxCursor<dstW){
        const ox=oxCursor,wx=xs[ox],xStart=wx[0],xLast=xStart+wx.length-2;
        if(xStart>=txEnd)break;
        if(xLast>=txEnd){
          if(carryOx!==ox){carryOx=ox;carryStartX=xStart;}
          const copyFrom=xStart>tx?xStart:tx,copyCount=txEnd-copyFrom,carryCol=copyFrom-carryStartX;
          for(let r=0;r<tileH;r++){
            const srcOff=(r*tileW+(copyFrom-tx))*4,dstOff=(r*maxCarryCols+carryCol)*4;
            carry.set(tileBuf.subarray(srcOff,srcOff+copyCount*4),dstOff);
          }
          break;
        }
        const usesCarry=xStart<tx,xLen=wx.length;
        for(let oy=bandOyStart;oy<bandOyEnd;oy++){
          const wy=ys[oy],yStart=wy[0],yLast=yStart+wy.length-2;
          const sy0=yStart>ty?yStart:ty,sy1=yLast<tyEnd-1?yLast:tyEnd-1;
          const straddlesTop=yStart<ty,straddlesBottom=yLast>=tyEnd;
          let r,g,b,a;
          if(straddlesTop){
            const p=ox*4;
            r=pendingRow[p];g=pendingRow[p+1];b=pendingRow[p+2];a=pendingRow[p+3];
          }else{r=0;g=0;b=0;a=0;}
          if(!usesCarry){
            const localX0=xStart-tx;
            if(table){
              for(let sy=sy0;sy<=sy1;sy++){
                const wyv=wy[sy-yStart+1];
                let idx=((sy-ty)*tileW+localX0)*4;
                for(let k=1;k<xLen;k++,idx+=4){
                  const weight=wyv*wx[k]*tileBuf[idx+3]/max;
                  r+=table[tileBuf[idx]]*weight;g+=table[tileBuf[idx+1]]*weight;b+=table[tileBuf[idx+2]]*weight;a+=weight;
                }
              }
            }else{
              for(let sy=sy0;sy<=sy1;sy++){
                const wyv=wy[sy-yStart+1];
                let idx=((sy-ty)*tileW+localX0)*4;
                for(let k=1;k<xLen;k++,idx+=4){
                  const weight=wyv*wx[k]*tileBuf[idx+3]/max;
                  r+=tileBuf[idx]*weight;g+=tileBuf[idx+1]*weight;b+=tileBuf[idx+2]*weight;a+=weight;
                }
              }
            }
          }else{
            const splitK=(tx-xStart)+1;
            if(table){
              for(let sy=sy0;sy<=sy1;sy++){
                const wyv=wy[sy-yStart+1];
                let cIdx=((sy-ty)*maxCarryCols)*4;
                for(let k=1;k<splitK;k++,cIdx+=4){
                  const weight=wyv*wx[k]*carry[cIdx+3]/max;
                  r+=table[carry[cIdx]]*weight;g+=table[carry[cIdx+1]]*weight;b+=table[carry[cIdx+2]]*weight;a+=weight;
                }
                let tIdx=((sy-ty)*tileW)*4;
                for(let k=splitK;k<xLen;k++,tIdx+=4){
                  const weight=wyv*wx[k]*tileBuf[tIdx+3]/max;
                  r+=table[tileBuf[tIdx]]*weight;g+=table[tileBuf[tIdx+1]]*weight;b+=table[tileBuf[tIdx+2]]*weight;a+=weight;
                }
              }
            }else{
              for(let sy=sy0;sy<=sy1;sy++){
                const wyv=wy[sy-yStart+1];
                let cIdx=((sy-ty)*maxCarryCols)*4;
                for(let k=1;k<splitK;k++,cIdx+=4){
                  const weight=wyv*wx[k]*carry[cIdx+3]/max;
                  r+=carry[cIdx]*weight;g+=carry[cIdx+1]*weight;b+=carry[cIdx+2]*weight;a+=weight;
                }
                let tIdx=((sy-ty)*tileW)*4;
                for(let k=splitK;k<xLen;k++,tIdx+=4){
                  const weight=wyv*wx[k]*tileBuf[tIdx+3]/max;
                  r+=tileBuf[tIdx]*weight;g+=tileBuf[tIdx+1]*weight;b+=tileBuf[tIdx+2]*weight;a+=weight;
                }
              }
            }
          }
          if(straddlesBottom){
            const p=ox*4;
            pendingRow[p]=r;pendingRow[p+1]=g;pendingRow[p+2]=b;pendingRow[p+3]=a;
          }else{
            const to=(oy*dstW+ox)*4;
            if(a>0){dst[to]=encode(r/a);dst[to+1]=encode(g/a);dst[to+2]=encode(b/a);}
            dst[to+3]=alpha(a);
          }
        }
        if(usesCarry)carryOx=-1;
        oxCursor++;
      }
      if(txEnd<srcW)expectedTx=txEnd;
      else{expectedTx=0;expectedTy=tyEnd;}
    },
    finish(){
      if(expectedTy!==srcH||expectedTx!==0||carryOx!==-1)throw Error('Streaming resampler incomplete');
      finished=true;
      return dst;
    },
  };
}
export function assertSceneExrHalfRange(pixels){
  if(!(pixels instanceof Float32Array))return;
  for(let i=0;i<pixels.length;i+=4){
    const r=pixels[i],g=pixels[i+1],b=pixels[i+2],a=pixels[i+3];
    if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)||!Number.isFinite(a))
      throw Object.assign(Error(t('scene.export.nonfiniteSceneOutputTransform.error', null, 'Nonfinite scene output transform')),{code:'NONFINITE_SCENE'});
    if(Math.abs(r*a)>65504||Math.abs(g*a)>65504||Math.abs(b*a)>65504)
      throw Object.assign(Error(t('scene.export.halfRange.error', null, '선형 EXR HALF 범위를 넘습니다. FLOAT32를 선택하세요.')),{code:'SCENE_EXR_HALF_RANGE'});
  }
}

// Five columns per glyph, low bit at the top. The headless mask integrates
// fractional cell coverage so a subpixel stroke still contributes to the result.
const glyphs={
  A:[126,9,9,9,126],B:[127,73,73,73,54],C:[62,65,65,65,34],D:[127,65,65,34,28],
  E:[127,73,73,73,65],F:[127,9,9,9,1],G:[62,65,73,73,58],H:[127,8,8,8,127],
  I:[65,65,127,65,65],J:[32,64,65,63,1],K:[127,8,20,34,65],L:[127,64,64,64,64],
  M:[127,2,12,2,127],N:[127,4,8,16,127],O:[62,65,65,65,62],P:[127,9,9,9,6],
  Q:[62,65,81,33,94],R:[127,9,25,41,70],S:[38,73,73,73,50],T:[1,1,127,1,1],
  U:[63,64,64,64,63],V:[31,32,64,32,31],W:[63,64,56,64,63],X:[99,20,8,20,99],
  Y:[3,4,120,4,3],Z:[97,81,73,69,67],'©':[62,65,93,85,62],' ':[0,0,0,0,0],
  0:[62,81,73,69,62],1:[0,66,127,64,0],2:[66,97,81,73,70],3:[34,65,73,73,54],
  4:[24,20,18,127,16],5:[39,69,69,69,57],6:[62,73,73,73,50],7:[1,113,9,5,3],
  8:[54,73,73,73,54],9:[38,73,73,73,62],'.':[0,64,0,0,0],'-':[8,8,8,8,8]
};
function bitmapMask(text,size,limit){
  const chars=Array.from(text),units=chars.length*6-1;
  const width=Math.min(limit,Math.ceil(units*size/7)),height=size;
  const mask=new Float32Array(width*height),sx=width/units,sy=height/7;
  chars.forEach((ch,index)=>{
    const glyph=glyphs[ch.toUpperCase()]||[127,65,73,65,127];
    for(let col=0;col<5;col++)for(let row=0;row<7;row++){
      if(!(glyph[col]&(1<<row)))continue;
      const l=(index*6+col)*sx,t=row*sy,r=Math.min(width,l+sx),b=Math.min(height,t+sy);
      for(let y=Math.floor(t);y<b;y++)for(let x=Math.floor(l);x<r;x++)
        mask[y*width+x]+=(Math.min(r,x+1)-Math.max(l,x))*(Math.min(b,y+1)-Math.max(t,y));
    }
  });
  return {width,height,mask};
}
function textMask(text,size,limit){
  const canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(1,1):globalThis.document?.createElement('canvas');
  const ctx=canvas?.getContext('2d');
  if(!ctx)return bitmapMask(text,size,limit);
  const font='500 '+size+'px sans-serif';
  ctx.font=font;
  const width=canvas.width=Math.min(limit,Math.ceil(ctx.measureText(text).width)+2);
  const height=canvas.height=Math.ceil(size*1.5);
  ctx.font=font;ctx.textBaseline='middle';ctx.textAlign='center';
  ctx.fillText(text,width/2,height/2,Math.max(1,width-2));
  const data=ctx.getImageData(0,0,width,height).data,mask=new Float32Array(width*height);
  for(let i=0;i<mask.length;i++)mask[i]=data[i*4+3]/255;
  return {width,height,mask};
}
function watermark({pixels,width,height},s,{max,decode,encode,alpha}){
  const short=Math.min(width,height),size=Math.max(1,Math.round(short*s.watermarkSize/100));
  const pad=Math.floor(short*.025),pos=s.watermarkPosition,center=pos==='center';
  const stamp=textMask(s.watermarkText.trim(),size,Math.max(1,Math.floor(width*(center?1:.5))-2*pad));
  const left=center?Math.floor((width-stamp.width)/2):pos.endsWith('left')?pad:width-pad-stamp.width;
  const top=center?Math.floor((height-stamp.height)/2):pos.startsWith('top')?pad:height-pad-stamp.height;
  for(let y=0;y<stamp.height;y++)for(let x=0;x<stamp.width;x++){
    const a=Math.min(1,stamp.mask[y*stamp.width+x])*s.watermarkOpacity/100;
    if(!a||top+y<0||top+y>=height)continue;
    const i=((top+y)*width+left+x)*4,base=(1-a)*pixels[i+3]/max;
    // White is 1.0 in working light, i.e. reference white in PQ, not 10000 nits.
    for(let c=i;c<i+3;c++)pixels[c]=encode((a+decode(pixels[c])*base)/(a+base));
    pixels[i+3]=alpha(a+base);
  }
}
export function finishRaster(output,request,target=settingsAPI.dimensions(output.width,output.height,request)){
  const [width,height]=target,s=settingsAPI.outputOptions(request);
  const resize=width!==output.width||height!==output.height;
  const checkExrHalf=request?.format==='exr'&&(request.options?.bitDepth??output.bits)===16&&(request.scenePolicy==='preserve'||output.opaque!==undefined);
  if(!resize&&!s.watermarkEnabled){
    if(checkExrHalf)assertSceneExrHalfRange(output.pixels);
    return output;
  }
  const bits=['jpeg','webp'].includes(request.format)?8:(request.options?.bitDepth??output.bits??8);
  assertExportLimits({width,height,format:request.format||'png',bits,colorMode:request.color?.mode||'sdr',streaming:Boolean(request.streaming),runtimeBudgetBytes:request.runtimeBudgetBytes});
  const channels=transfer(output.pixels,request.color);
  if(resize){
    output.pixels=resample(output.pixels,output.width,output.height,width,height,channels);
    output.width=width;output.height=height;
  }
  if(s.watermarkEnabled&&s.watermarkText.trim())watermark(output,s,channels);
  if(checkExrHalf)assertSceneExrHalfRange(output.pixels);
  return output;
}
export function safeName(name){const clean=name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/[. ]+$/g,'');return clean||'photo';}
export function uniqueName(name,used){name=safeName(name);const dot=name.lastIndexOf('.'),base=dot>0?name.slice(0,dot):name,ext=dot>0?name.slice(dot):'';let out=name,n=1;while(used.has(out.toLocaleLowerCase('en-US')))out=`${base} (${n++})${ext}`;used.add(out.toLocaleLowerCase('en-US'));return out;}
const sourceAbort=()=>new DOMException(t('export.engine.sourceCancelled', null, '원본 출력이 취소됐습니다.'),'AbortError');
const sourceError=error=>({message:String(error.message||error),name:error.name||'Error',code:error.code,maxOutputPixels:error.maxOutputPixels});
// Native custom-protocol workers cannot load nested workers on every host.
// Keep the original provider/sampler and transfer its existing region frames.
export function verifyLegacyNRSource(descriptor,source,model){
  if((model??processing.legacyModel)!==processing.legacyModel||descriptor.sourceDevelop===undefined)return;
  const actual=source?.colorContract?.rawNRConsumer;
  if(source.processingModel!==processing.legacyModel||source.colorContract?.rawDeltaKey!==RawDeltaWork.key(descriptor.sourceDevelop)||actual?.id!=='legacy-normalized-bayer-srgb16-v1'||actual.version!==1||descriptor.legacyNRConsumer&&RawDeltaWork.canonical(descriptor.legacyNRConsumer)!==RawDeltaWork.canonical(actual))throw Object.assign(Error(t('export.engine.versionError', null, '내보내기 원본의 legacy NR 처리 버전/결과가 snapshot과 다릅니다.')),{code:'WORK_SOURCE_VERSION'});
}
export async function hostRawSource(snapshot,{signal,onError=()=>{}}={}){
  if(typeof globalThis.RawRegionProvider!=='function')throw Error(t('export.engine.hostError', null, 'RAW 원본 host가 연결되지 않았습니다.'));
  const provider=new globalThis.RawRegionProvider({allowIdleReuse:false}),reads=new Map();let source,port,closed=false,hostRegionTransferBytes=0;
  const dispose=()=>{if(closed)return;closed=true;for(const control of reads.values())control.abort();reads.clear();provider.dispose();port?.close();signal?.removeEventListener('abort',dispose);};
  if(signal?.aborted){dispose();throw sourceAbort();}signal?.addEventListener('abort',dispose,{once:true});
  try{
    const descriptor=snapshot.source,scene=snapshot.processingModel==='scene-dwg-v1';
    const forceCpu=globalThis.v5Prefs?.webGPU===false;
    let hasAdapter=false;
    if(!forceCpu&&globalThis.navigator?.gpu?.requestAdapter){
      try{hasAdapter=Boolean(await Promise.race([globalThis.navigator.gpu.requestAdapter({powerPreference:'high-performance'}),new Promise(r=>setTimeout(()=>r(null),2000))]));}catch{hasAdapter=false;}
    }
    const cpuExport=forceCpu||!hasAdapter;
    source=await provider.open({sourceId:descriptor.id,generation:1,file:descriptor.file,processingModel:snapshot.processingModel,storage:scene?'f32':'f16',...(scene&&!descriptor.sourceDevelop?.rawDelta&&cpuExport?{retentionPolicy:'exact-bayer-on-demand'}:{}),...(cpuExport?{forceCpu:true}:{}),...(scene||descriptor.sourceDevelop!==undefined?{sourceDevelop:descriptor.sourceDevelop,rawDeltaPayload:descriptor.rawDeltaPayload,rawDeltaIdentity:descriptor.rawDeltaIdentity}:{})},{signal});
    if(closed||signal?.aborted){source.dispose?.();throw sourceAbort();}
    verifyLegacyNRSource(descriptor,source,snapshot.processingModel);
    const channel=new MessageChannel();port=channel.port1;
    port.onmessage=async({data})=>{
      if(closed)return;
      if(data.type==='release'){dispose();return;}
      if(data.type==='cancel'){reads.get(data.id)?.abort();return;}
      if(data.type!=='read'||!Number.isSafeInteger(data.id)||reads.has(data.id))return;
      const control=new AbortController();reads.set(data.id,control);
      try{const frame=await source.readRegion(data.region,data.width,data.height,{...data.options,signal:control.signal});if(!closed){hostRegionTransferBytes+=frame.data.byteLength;port.postMessage({type:'region',id:data.id,frame,metrics:{...source.metrics,rawSourceOwner:'window',hostRegionTransferBytes}},[frame.data.buffer]);}}
      catch(error){if(!closed)port.postMessage({type:'error',id:data.id,error:sourceError(error)});}
      finally{reads.delete(data.id);}
    };
    port.onmessageerror=()=>{dispose();onError(Error(t('export.engine.channelError', null, 'RAW 원본 채널을 읽지 못했습니다.')));};
    const packet={version:1,source:{id:source.id,sourceId:source.sourceId,generation:source.generation,width:source.width,height:source.height,originalWidth:source.originalWidth,originalHeight:source.originalHeight,metadata:source.metadata,processingModel:source.processingModel,colorContract:source.colorContract,sourceKey:source.sourceKey,sourceDevelop:source.sourceDevelop,metrics:{...source.metrics,rawSourceOwner:'window',hostRegionTransferBytes}}};
    return {packet,port:channel.port2,dispose};
  }catch(error){dispose();throw error;}
}
export function connectSourcePort(packet,port){
  if(packet?.version!==1||!port||!Number.isSafeInteger(packet.source?.width)||!Number.isSafeInteger(packet.source?.height)||packet.source.width<1||packet.source.height<1){port?.close?.();throw Error(t('export.engine.dimensionsError', null, '원본 출력 채널 버전/치수가 유효하지 않습니다.'));}
  const pending=new Map(),metrics={...packet.source.metrics};let serial=0,closed=false;
  const settle=(id,error,value)=>{const job=pending.get(id);if(!job)return;pending.delete(id);job.signal?.removeEventListener('abort',job.abort);error?job.reject(error):job.resolve(value);};
  const dispose=()=>{if(closed)return;closed=true;for(const id of [...pending.keys()])settle(id,sourceAbort());try{port.postMessage({type:'release'});}finally{port.close();}};
  port.onmessage=({data})=>{if(closed)return;if(data.type==='region'){Object.assign(metrics,data.metrics);settle(data.id,null,data.frame);}else if(data.type==='error')settle(data.id,Object.assign(Error(data.error.message),data.error));};
  port.onmessageerror=()=>{for(const id of [...pending.keys()])settle(id,Error(t('export.engine.responseError', null, '원본 출력 응답을 읽지 못했습니다.')));dispose();};
  return {...packet.source,metrics,readRegion(region,width,height,{signal,requestId,contentRegion}={}){
    if(closed)return Promise.reject(sourceAbort());if(signal?.aborted)return Promise.reject(sourceAbort());
    const id=++serial;return new Promise((resolve,reject)=>{const abort=()=>{try{port.postMessage({type:'cancel',id});}catch{}settle(id,sourceAbort());};pending.set(id,{resolve,reject,signal,abort});signal?.addEventListener('abort',abort,{once:true});try{port.postMessage({type:'read',id,region,width,height,options:{requestId,contentRegion}});}catch(error){settle(id,error);}});
  },dispose};
}
// SceneWork knows the shared linear float render contract as EXR. Validate
// DNG options separately and keep the real codec request for the worker.
export function assertSceneExport(request,snapshot){
  let render=request;
  if(request.format==='dng'){
    const options=request.options;
    if(![16,32].includes(options?.bitDepth)||!['none','deflate'].includes(options?.compression)||
       ExportColor.validate(request.color,'dng',options.bitDepth).length)
      throw Object.assign(Error(t('export.engine.dngError', null, 'DNG는 선형 16/32bit와 압축 안 함 또는 Deflate를 지원합니다.')),{code:'SCENE_EXPORT_UNSUPPORTED'});
    render={...request,format:'exr',options:{bitDepth:32,compression:'none'}};
  }
  if(snapshot)SceneWork.assertExport(snapshot,render);
  else SceneWork.assertExportRequest(render);
}
export function renderFile(snapshot,request,{signal,progress=()=>{}}={}){
  try{if(SceneWork.isScene(snapshot))assertSceneExport(request,snapshot);else{processing.assertExecutable(snapshot);for(const setting of snapshot.settings)processing.assertExecutable(setting);if(snapshot.source)processing.assertFrame(snapshot.source);}}catch(error){return Promise.reject(error);}
  return new Promise((resolve,reject)=>{if(signal?.aborted){reject(new DOMException(t('export.engine.startCancelled', null, '내보내기를 취소했습니다.'),'AbortError'));return;}let worker,lease,finished=false;const timer=setTimeout(()=>finish(Error(t('export.engine.timeoutError', null, '내보내기 처리 시간이 10분을 초과했습니다.'))),600000);
    const abort=()=>finish(new DOMException(t('export.engine.runCancelled', null, '내보내기를 취소했습니다.'),'AbortError')),finish=(error,result)=>{if(finished)return;finished=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);worker?.terminate();lease?.dispose();error?reject(error):resolve(result);};
    signal?.addEventListener('abort',abort,{once:true});
    (async()=>{try{
      if(snapshot.source?.kind==='raw'&&globalThis.PhotoExportPlatform?.rawSourceOwner==='window'){progress(t('export.engine.rawPhase', null, 'RAW 원본 현상'),0);lease=await hostRawSource(snapshot,{signal,onError:error=>finish(error)});if(finished){lease.dispose();return;}}
      worker=new Worker('/export-worker.mjs',{type:'module'});worker.onmessage=({data})=>{if(data.type==='progress')progress(data.phase,data.value);else if(data.type==='error')finish(Object.assign(Error(data.message),{name:data.name,code:data.code}));else if(data.type==='result')finish(null,data);};worker.onerror=e=>{e.preventDefault();finish(Error(e.message||t('export.engine.workerError', null, '내보내기 Worker 오류')));};worker.onmessageerror=()=>finish(Error(t('export.engine.resultError', null, '내보내기 결과를 읽지 못했습니다.')));
      const message={source:snapshot.source,aiMattes:snapshot.aiMattes,settings:snapshot.settings,processingModel:snapshot.processingModel,request,forceCpu:globalThis.v5Prefs?.webGPU===false,...(lease?{hostedSource:lease.packet,sourcePort:lease.port}:{})};
      if(!message.aiMattes)globalThis.JspeAIWorkspaceUI?.attachMattes(message);
      worker.postMessage(message,lease?[lease.port]:[]);
    }catch(error){finish(error);}})();
  });
}
export async function saveToFolder(folder,name,bytes,signal){
  if(signal?.aborted)throw new DOMException(t('export.engine.folderCancelled', null, '내보내기를 취소했습니다.'),'AbortError');const used=new Set();for await(const key of folder.keys())used.add(key.toLocaleLowerCase('en-US'));const filename=uniqueName(name,used),handle=await folder.getFileHandle(filename,{create:true});let writer;
  try{writer=await handle.createWritable();if(signal?.aborted)throw new DOMException(t('export.engine.writeCancelled', null, '내보내기를 취소했습니다.'),'AbortError');await writer.write(bytes);if(signal?.aborted)throw new DOMException(t('export.engine.closeCancelled', null, '내보내기를 취소했습니다.'),'AbortError');await writer.close();const file=await handle.getFile();if(file.size!==bytes.length)throw Error(t('export.engine.savedSizeError', null, '저장한 파일 크기가 내보내기 결과와 다릅니다.'));return filename;}
  catch(error){try{await writer?.abort();}catch{}try{await folder.removeEntry(filename);}catch(cleanup){error.message+=t('export.engine.cleanupError', { message: cleanup.message }, ' · 미완성 파일 정리 실패: {message}');}throw error;}
}
export function download(files){const bytes=files.length===1?files[0].bytes:archive(files),name=files.length===1?files[0].name:'JS-photo-editor-export.zip',mime=files.length===1?files[0].mime:'application/zip',url=URL.createObjectURL(new Blob([bytes],{type:mime})),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);return {name,bytes:bytes.length};}
globalThis.PhotoExportEngine={assertSceneExport,renderFile,saveToFolder,download,uniqueName,supportedFormats:['jpeg','png','tiff','webp','exr','dng']};
if(typeof window==='object')window.dispatchEvent(new Event('photo-export-ready'));
