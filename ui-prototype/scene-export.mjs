import './scene-tone.js';import './scene-balance.js';import './scene-curves.js';import './scene-oklab.js';import './scene-wheels.js';import './scene-film.js';import './scene-effects.js';import './scene-optics.js';import './scene-lut.js';import './raw-default-profile.js';import './scene-color.js';
import './ainr-execution.js';import './raw-delta-work.js';
import './scene-source-wb.js';
import './scene-work.js';
import './scene-gamut-map.js';
import './export-color.js';
import './preview-cache.js';import * as geometryModule from './viewport-preview.js';import * as tilesModule from './viewport-tiles.js';
import {exportLimitsFor,assertExportLimits} from './export-codecs.mjs';
import {createStreamingResampler,assertSceneExrHalfRange} from './export-engine.mjs';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
const geometry=globalThis.ViewportPreview||geometryModule.default,tiles=globalThis.ViewportTiles||tilesModule.default;

// Certified monotonic 8-bit sRGB / Rec.2020 quantization tables (16,384 buckets).
// Because 16384 = 2^14, v * 16384 is exact in IEEE-754 double. Assuming monotonic JS
// `**` evaluation on [0, 1], a bucket stores 0..255 iff both endpoints map to the
// identical 8-bit code and the bucket does not cross the piecewise seam; boundary
// buckets store -1 and fall back to the direct transfer formula.
const CERT_BINS=16384;
function buildCertified8BitTable(encodeFn,seam){
  const lut=new Int16Array(CERT_BINS+1);
  const code=v=>Math.round(Math.fround(encodeFn(v))*255);
  const seamBin=Math.floor(seam*CERT_BINS);
  for(let i=0;i<CERT_BINS;i++){
    if(i===seamBin){lut[i]=-1;continue;}
    const lo=code(i/CERT_BINS),hi=code((i+1)/CERT_BINS);
    lut[i]=lo===hi?lo:-1;
  }
  lut[CERT_BINS]=255;
  return lut;
}
const TRANSFERS=Object.freeze({
  srgb:Object.freeze({encode:ExportColor.srgbEncode,seam:.0031308,cert8:buildCertified8BitTable(ExportColor.srgbEncode,.0031308)}),
  rec2020:Object.freeze({encode:ExportColor.rec2020Encode,seam:.018053968510807,cert8:buildCertified8BitTable(ExportColor.rec2020Encode,.018053968510807)}),
});
const transferForGamut=gamut=>gamut==='rec2020'?TRANSFERS.rec2020:TRANSFERS.srgb;
// Input is signed linear DWG, never the legacy encoded-sRGB x255 contract.
export function sceneConverter(color={mode:'sdr',gamut:'srgb'},bits,{scenePolicy='clip',mappingVersion,format}={}){
  const target=ExportColor.normalize(color),linear=target.mode==='linear',errors=ExportColor.validate(color,format??(linear?'exr':'png'),bits);
  if(errors.length||!['sdr','linear'].includes(target.mode)||!(linear?[16,32]:[8,16]).includes(bits))throw Error(errors[0]||t('scene.export.format.error', null, 'Scene output requires SDR PNG8/16 or linear EXR/DNG16/32'));
  const matrix=ExportColor.multiply(ExportColor.inverse(ExportColor.spaces[target.gamut].xyz),SceneColor.xyz.dwg);
  const maximum=2**bits-1;
  if(!(linear?['preserve']:['clip','map']).includes(scenePolicy)||scenePolicy==='map'&&mappingVersion!==SceneGamutMap.version||scenePolicy!=='map'&&mappingVersion!==undefined)throw Object.assign(Error(t('scene.export.mappingPolicy.error', null, 'Unknown scene output mapping policy/version')),{code:'SCENE_EXPORT_UNSUPPORTED'});
  const mapper=scenePolicy==='map'?SceneGamutMap.create(SceneGamutMap.prepare({target:target.gamut,matrix,mappingVersion})):null,mapped=mapper?new Float64Array(4):null;
  const m00=matrix[0][0],m01=matrix[0][1],m02=matrix[0][2];
  const m10=matrix[1][0],m11=matrix[1][1],m12=matrix[1][2];
  const m20=matrix[2][0],m21=matrix[2][1],m22=matrix[2][2];
  const checkExrHalf=linear&&format!=='dng'&&bits===16;
  const {encode:encodeVal,cert8:gamutCert8}=transferForGamut(target.gamut);
  const cert8=!linear&&bits===8?gamutCert8:null;
  return (data,at,pixels,to)=>{
    const r=data[at],g=data[at+1],b=data[at+2],alpha=data[at+3];
    if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)||!Number.isFinite(alpha)||alpha<0||alpha>1)throw Object.assign(Error(t('scene.export.invalidSceneRgbAlpha.error', null, 'Invalid scene RGB/alpha')),{code:'NONFINITE_SCENE'});
    let v0,v1,v2;
    if(mapper){
      const d0=m00*r+m01*g+m02*b,d1=m10*r+m11*g+m12*b,d2=m20*r+m21*g+m22*b;
      if(d0>=0&&d0<=1&&d1>=0&&d1<=1&&d2>=0&&d2<=1){v0=d0;v1=d1;v2=d2;}
      else{mapper.apply(data,at,mapped,0);v0=mapped[0];v1=mapped[1];v2=mapped[2];}
    }else{
      v0=m00*r+m01*g+m02*b;v1=m10*r+m11*g+m12*b;v2=m20*r+m21*g+m22*b;
    }
    if(!Number.isFinite(v0)||!Number.isFinite(v1)||!Number.isFinite(v2))throw Object.assign(Error(t('scene.export.nonfiniteSceneOutputTransform.error', null, 'Nonfinite scene output transform')),{code:'NONFINITE_SCENE'});
    if(linear){
      const s0=Math.fround(v0),s1=Math.fround(v1),s2=Math.fround(v2);
      if(!Number.isFinite(s0)||!Number.isFinite(s1)||!Number.isFinite(s2))throw Object.assign(Error(t('scene.export.linearRange.error', null, '선형 RGB 결과가 FLOAT32 범위를 넘습니다.')),{code:'SCENE_EXR_RANGE'});
      // The existing EXR encoder applies alpha once; range-check its final value.
      if(checkExrHalf&&(Math.abs(s0*alpha)>65504||Math.abs(s1*alpha)>65504||Math.abs(s2*alpha)>65504))throw Object.assign(Error(t('scene.export.halfRange.error', null, '선형 EXR HALF 범위를 넘습니다. FLOAT32를 선택하세요.')),{code:'SCENE_EXR_HALF_RANGE'});
      pixels[to]=s0;pixels[to+1]=s1;pixels[to+2]=s2;pixels[to+3]=alpha;
    }else if(cert8){
      const c0=v0<0?0:v0>1?1:v0,c1=v1<0?0:v1>1?1:v1,c2=v2<0?0:v2>1?1:v2;
      const q0=cert8[(c0*CERT_BINS)|0],q1=cert8[(c1*CERT_BINS)|0],q2=cert8[(c2*CERT_BINS)|0];
      pixels[to]=q0>=0?q0:Math.round(Math.fround(encodeVal(c0))*255);
      pixels[to+1]=q1>=0?q1:Math.round(Math.fround(encodeVal(c1))*255);
      pixels[to+2]=q2>=0?q2:Math.round(Math.fround(encodeVal(c2))*255);
      pixels[to+3]=Math.round(alpha*255);
    }else{
      // Match the existing f32 sRGB presentation checkpoint before quantization.
      const c0=v0<0?0:v0>1?1:v0,c1=v1<0?0:v1>1?1:v1,c2=v2<0?0:v2>1?1:v2;
      pixels[to]=Math.round(Math.fround(encodeVal(c0))*maximum);
      pixels[to+1]=Math.round(Math.fround(encodeVal(c1))*maximum);
      pixels[to+2]=Math.round(Math.fround(encodeVal(c2))*maximum);
      pixels[to+3]=Math.round(alpha*maximum);
    }
  };
}

function createBatchConverter(color={mode:'sdr',gamut:'srgb'},bits,{scenePolicy='clip',mappingVersion,format}={}){
  const target=ExportColor.normalize(color),linear=target.mode==='linear',errors=ExportColor.validate(color,format??(linear?'exr':'png'),bits);
  if(errors.length||!['sdr','linear'].includes(target.mode)||!(linear?[16,32]:[8,16]).includes(bits))throw Error(errors[0]||t('scene.export.format.error', null, 'Scene output requires SDR PNG8/16 or linear EXR/DNG16/32'));
  const matrix=ExportColor.multiply(ExportColor.inverse(ExportColor.spaces[target.gamut].xyz),SceneColor.xyz.dwg);
  const maximum=2**bits-1;
  if(!(linear?['preserve']:['clip','map']).includes(scenePolicy)||scenePolicy==='map'&&mappingVersion!==SceneGamutMap.version||scenePolicy!=='map'&&mappingVersion!==undefined)throw Object.assign(Error(t('scene.export.mappingPolicy.error', null, 'Unknown scene output mapping policy/version')),{code:'SCENE_EXPORT_UNSUPPORTED'});
  const mapper=scenePolicy==='map'?SceneGamutMap.create(SceneGamutMap.prepare({target:target.gamut,matrix,mappingVersion})):null,mapped=mapper?new Float64Array(4):null;
  const m00=matrix[0][0],m01=matrix[0][1],m02=matrix[0][2];
  const m10=matrix[1][0],m11=matrix[1][1],m12=matrix[1][2];
  const m20=matrix[2][0],m21=matrix[2][1],m22=matrix[2][2];
  const checkExrHalf=linear&&format!=='dng'&&bits===16;
  const f32=Math.fround;
  if(linear){
    return function convertLinearRect(data,srcStridePx,srcX,srcY,cols,rows,pixels,dstBasePx,dstStridePx){
      let opaque=true;
      for(let row=0;row<rows;row++){
        let at=((srcY+row)*srcStridePx+srcX)*4,to=(dstBasePx+row*dstStridePx)*4;
        const end=at+cols*4;
        for(;at<end;at+=4,to+=4){
          const r=data[at],g=data[at+1],b=data[at+2],alpha=data[at+3];
          if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)||!Number.isFinite(alpha)||alpha<0||alpha>1)throw Object.assign(Error(t('scene.export.invalidSceneRgbAlpha.error', null, 'Invalid scene RGB/alpha')),{code:'NONFINITE_SCENE'});
          if(alpha!==1)opaque=false;
          const v0=m00*r+m01*g+m02*b,v1=m10*r+m11*g+m12*b,v2=m20*r+m21*g+m22*b;
          if(!Number.isFinite(v0)||!Number.isFinite(v1)||!Number.isFinite(v2))throw Object.assign(Error(t('scene.export.nonfiniteSceneOutputTransform.error', null, 'Nonfinite scene output transform')),{code:'NONFINITE_SCENE'});
          const s0=f32(v0),s1=f32(v1),s2=f32(v2);
          if(!Number.isFinite(s0)||!Number.isFinite(s1)||!Number.isFinite(s2))throw Object.assign(Error(t('scene.export.linearRange.error', null, '선형 RGB 결과가 FLOAT32 범위를 넘습니다.')),{code:'SCENE_EXR_RANGE'});
          if(checkExrHalf&&(Math.abs(s0*alpha)>65504||Math.abs(s1*alpha)>65504||Math.abs(s2*alpha)>65504))throw Object.assign(Error(t('scene.export.halfRange.error', null, '선형 EXR HALF 범위를 넘습니다. FLOAT32를 선택하세요.')),{code:'SCENE_EXR_HALF_RANGE'});
          pixels[to]=s0;pixels[to+1]=s1;pixels[to+2]=s2;pixels[to+3]=alpha;
        }
      }
      return opaque;
    };
  }
  const {encode:encodeVal,cert8}=transferForGamut(target.gamut);
  if(bits===8){
    return function convertSdr8Rect(data,srcStridePx,srcX,srcY,cols,rows,pixels,dstBasePx,dstStridePx){
      let opaque=true;
      for(let row=0;row<rows;row++){
        let at=((srcY+row)*srcStridePx+srcX)*4,to=(dstBasePx+row*dstStridePx)*4;
        const end=at+cols*4;
        for(;at<end;at+=4,to+=4){
          const r=data[at],g=data[at+1],b=data[at+2],alpha=data[at+3];
          if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)||!Number.isFinite(alpha)||alpha<0||alpha>1)throw Object.assign(Error(t('scene.export.invalidSceneRgbAlpha.error', null, 'Invalid scene RGB/alpha')),{code:'NONFINITE_SCENE'});
          if(alpha!==1)opaque=false;
          let v0=m00*r+m01*g+m02*b,v1=m10*r+m11*g+m12*b,v2=m20*r+m21*g+m22*b;
          if(mapper){
            if(!(v0>=0&&v0<=1&&v1>=0&&v1<=1&&v2>=0&&v2<=1)){
              mapper.apply(data,at,mapped,0);v0=mapped[0];v1=mapped[1];v2=mapped[2];
              if(!Number.isFinite(v0)||!Number.isFinite(v1)||!Number.isFinite(v2))throw Object.assign(Error(t('scene.export.nonfiniteSceneOutputTransform.error', null, 'Nonfinite scene output transform')),{code:'NONFINITE_SCENE'});
            }
          }else if(!Number.isFinite(v0)||!Number.isFinite(v1)||!Number.isFinite(v2)){
            throw Object.assign(Error(t('scene.export.nonfiniteSceneOutputTransform.error', null, 'Nonfinite scene output transform')),{code:'NONFINITE_SCENE'});
          }
          const c0=v0<0?0:v0>1?1:v0,c1=v1<0?0:v1>1?1:v1,c2=v2<0?0:v2>1?1:v2;
          const q0=cert8[(c0*CERT_BINS)|0],q1=cert8[(c1*CERT_BINS)|0],q2=cert8[(c2*CERT_BINS)|0];
          pixels[to]=q0>=0?q0:Math.round(f32(encodeVal(c0))*255);
          pixels[to+1]=q1>=0?q1:Math.round(f32(encodeVal(c1))*255);
          pixels[to+2]=q2>=0?q2:Math.round(f32(encodeVal(c2))*255);
          pixels[to+3]=alpha===1?255:Math.round(alpha*255);
        }
      }
      return opaque;
    };
  }
  return function convertSdrRect(data,srcStridePx,srcX,srcY,cols,rows,pixels,dstBasePx,dstStridePx){
    let opaque=true;
    for(let row=0;row<rows;row++){
      let at=((srcY+row)*srcStridePx+srcX)*4,to=(dstBasePx+row*dstStridePx)*4;
      const end=at+cols*4;
      for(;at<end;at+=4,to+=4){
        const r=data[at],g=data[at+1],b=data[at+2],alpha=data[at+3];
        if(!Number.isFinite(r)||!Number.isFinite(g)||!Number.isFinite(b)||!Number.isFinite(alpha)||alpha<0||alpha>1)throw Object.assign(Error(t('scene.export.invalidSceneRgbAlpha.error', null, 'Invalid scene RGB/alpha')),{code:'NONFINITE_SCENE'});
        if(alpha!==1)opaque=false;
        let v0=m00*r+m01*g+m02*b,v1=m10*r+m11*g+m12*b,v2=m20*r+m21*g+m22*b;
        if(mapper){
          if(!(v0>=0&&v0<=1&&v1>=0&&v1<=1&&v2>=0&&v2<=1)){
            mapper.apply(data,at,mapped,0);v0=mapped[0];v1=mapped[1];v2=mapped[2];
            if(!Number.isFinite(v0)||!Number.isFinite(v1)||!Number.isFinite(v2))throw Object.assign(Error(t('scene.export.nonfiniteSceneOutputTransform.error', null, 'Nonfinite scene output transform')),{code:'NONFINITE_SCENE'});
          }
        }else{
          if(!Number.isFinite(v0)||!Number.isFinite(v1)||!Number.isFinite(v2))throw Object.assign(Error(t('scene.export.nonfiniteSceneOutputTransform.error', null, 'Nonfinite scene output transform')),{code:'NONFINITE_SCENE'});
        }
        const c0=v0<0?0:v0>1?1:v0,c1=v1<0?0:v1>1?1:v1,c2=v2<0?0:v2>1?1:v2;
        pixels[to]=Math.round(f32(encodeVal(c0))*maximum);
        pixels[to+1]=Math.round(f32(encodeVal(c1))*maximum);
        pixels[to+2]=Math.round(f32(encodeVal(c2))*maximum);
        pixels[to+3]=Math.round(alpha*maximum);
      }
    }
    return opaque;
  };
}

// Compute bounded horizontal band width aligned to 256px tile boundaries so
// 100MP–1GP exports batch source reads without exceeding RawRegionProvider or RAM budgets.
export function chooseExportBandWidth(width,bandH,runtimeBudgetBytes,activeCards=0,requireTileAlignment=false){
  const memGiB=Number(globalThis.navigator?.deviceMemory)||4;
  const buffers=1+Math.min(Math.max(0,activeCards|0),2);
  const bytesPerPixel=16*buffers;
  const maxBandBytes=memGiB<=4?48*1024*1024:192*1024*1024;
  let budgetBytes=maxBandBytes;
  if(Number.isFinite(runtimeBudgetBytes)&&runtimeBudgetBytes>0){
    budgetBytes=Math.min(budgetBytes,Math.floor(runtimeBudgetBytes*0.5));
  }
  const maxBandPixels=Math.min(4_194_304,Math.floor(budgetBytes/bytesPerPixel));
  const rawW=Math.floor(maxBandPixels/Math.max(1,bandH));
  let maxBandW;
  if(rawW>=256){
    maxBandW=Math.min(16384,Math.floor(rawW/256)*256);
  }else if(requireTileAlignment){
    maxBandW=256;
  }else{
    maxBandW=Math.max(1,rawW);
  }
  return width<=maxBandW?width:maxBandW;
}

// Export owns an independently developed f32 source. Preview storage and
// display preferences never enter this original-resolution path.
export async function renderScenePixels(source,settings,{bits,color,format,file=source.file,scenePolicy='clip',mappingVersion,target,resampleMode='streaming',runtimeBudgetBytes,progress=()=>{},cancelled=()=>false}){
  SceneWork.assertChain(settings);
  const generation=source.generation;
  await SceneOptics.resolve(settings,file,source.metadata,{hosted:!source.file});
  if(source.colorContract?.processingModel!==SceneColor.model||source.colorContract.storage!=='f32')throw Error(t('scene.export.sourcePrecision.error', null, 'Scene export requires a newly developed f32 source'));
  const complex=settings.some(SceneColor.needsFrame),renderer=complex?new tiles.TileRenderer(SceneWork.tileEngine(source),geometry,{budget:24*1024*1024}):null;
  try{
    const plan=renderer?.compilePlan(source,settings);
    const {width,height}=plan??geometry.dimensions(source.width,source.height,settings).at(-1);
    const linear=color?.mode==='linear';
    const effectiveFormat=format??(linear?'exr':'png');
    const colorMode=color?.mode||'sdr';
    if(!(linear?[16,32]:[8,16]).includes(bits))throw Error(t('scene.export.limits.error', null, 'Scene 출력은 8/16bit SDR 또는 16/32bit 선형 EXR/DNG를 지원합니다.'));
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1){
      assertExportLimits({width,height,format:effectiveFormat,bits,colorMode,runtimeBudgetBytes});
    }
    const streamDown=Array.isArray(target)&&target.length===2&&resampleMode!=='reference'&&
      Number.isSafeInteger(target[0])&&Number.isSafeInteger(target[1])&&target[0]>=1&&target[1]>=1&&
      target[0]<=width&&target[1]<=height&&(target[0]<width||target[1]<height)&&
      exportLimitsFor({width:target[0],height:target[1],format:effectiveFormat,bits,colorMode,runtimeBudgetBytes}).ok;
    assertExportLimits({width:streamDown?target[0]:width,height:streamDown?target[1]:height,format:effectiveFormat,bits,colorMode,runtimeBudgetBytes});
    const ArrayType=linear?Float32Array:bits===16?Uint16Array:Uint8Array;
    const convertRect=createBatchConverter(color,bits,{scenePolicy,mappingVersion,format});
    const resampler=streamDown?createStreamingResampler(width,height,target[0],target[1],ArrayType,color):null;
    const pixels=resampler?null:new ArrayType(width*height*4);
    let processed=0,opaque=true;
    if(renderer){
      for(let y=0;y<height;y+=256)for(let x=0;x<width;x+=256){
        const columns=Math.min(256,width-x),rows=Math.min(256,height-y);
        if(cancelled())throw new DOMException(t('scene.export.abort.error', null, '내보내기를 취소했습니다.'),'AbortError');
        let frame=await renderer.renderPrepared(plan,{region:{x,y,width:columns,height:rows},width:columns,height:rows},cancelled);
        frame={...frame,colorContract:{...source.colorContract,storage:'f32'}};
        SceneColor.assertFrame(frame);
        if(frame.colorContract.storage!=='f32'||frame.width!==columns||frame.height!==rows)throw Error(t('scene.export.regionLayout.error', null, 'Scene export region layout/precision changed'));
        if(resampler){
          const scratch=resampler.tileScratch;
          if(!convertRect(frame.data,columns,0,0,columns,rows,scratch,0,columns))opaque=false;
          resampler.pushTile(x,y,columns,rows,scratch);
        }else{
          if(!convertRect(frame.data,columns,0,0,columns,rows,pixels,y*width+x,width))opaque=false;
        }
        processed+=columns*rows;progress(processed/(width*height));
      }
    }else{
      // Compile pointwise edit cards once for the entire export job.
      const compiled=[];
      for(const setting of settings){
        const card=SceneColor.prepareCpuCard(setting,{selectionBand:-1,cameraToDWG:source.colorContract.cameraToDWG});
        if(!SceneColor.isNeutralCpuCard(card)){
          compiled.push(SceneColor.createCpuRange(card,'f32'));
        }
      }
      const abortError=()=>new DOMException(t('scene.export.abort.error', null, '내보내기를 취소했습니다.'),'AbortError');
      const SLICE_FLOATS=262144*4;
      let lastYield=performance.now();
      const maybeYield=async()=>{
        if(cancelled())throw abortError();
        const now=performance.now();
        if(now-lastYield>=24){
          await new Promise(r=>setTimeout(r,0));
          lastYield=performance.now();
          if(cancelled())throw abortError();
        }
      };
      const bandH=Math.min(256,height),bandW=chooseExportBandWidth(width,bandH,runtimeBudgetBytes,compiled.length,Boolean(resampler));
      const scratchLen=bandW*bandH*4;
      const evalA=compiled.length>0?new Float32Array(scratchLen):null;
      const evalB=compiled.length>1?new Float32Array(scratchLen):null;
      for(let y=0;y<height;y+=256){
        const rows=Math.min(256,height-y);
        for(let bx=0;bx<width;bx+=bandW){
          const cols=Math.min(bandW,width-bx);
          if(cancelled())throw abortError();
          const frame=await source.readRegion({x:bx,y,width:cols,height:rows},cols,rows);
          if(cancelled())throw abortError();
          if(source.generation!==generation)throw Object.assign(Error('Export source changed'),{code:'STALE_SOURCE'});
          SceneColor.assertFrame(frame);
          if(frame.colorContract.storage!=='f32'||frame.width!==cols||frame.height!==rows)throw Error(t('scene.export.regionLayout.error', null, 'Scene export region layout/precision changed'));
          const count=cols*rows*4;
          let buf=frame.data;
          for(let c=0;c<compiled.length;c++){
            if(cancelled())throw abortError();
            const dst=c%2===0?evalA:evalB;
            for(let off=0;off<count;off+=SLICE_FLOATS){
              const end=Math.min(count,off+SLICE_FLOATS);
              compiled[c](buf,dst,off,end);
              if(end<count||c+1<compiled.length)await maybeYield();
              else if(cancelled())throw abortError();
            }
            buf=dst;
          }
          if(resampler){
            const scratch=resampler.tileScratch;
            for(let tx=bx;tx<bx+cols;tx+=256){
              if(cancelled())throw abortError();
              const tw=Math.min(256,bx+cols-tx);
              if(!convertRect(buf,cols,tx-bx,0,tw,rows,scratch,0,tw))opaque=false;
              resampler.pushTile(tx,y,tw,rows,scratch);
              if(tx+256<bx+cols)await maybeYield();
            }
          }else{
            const sliceRows=Math.max(1,Math.floor(262144/cols));
            for(let sy=0;sy<rows;sy+=sliceRows){
              if(cancelled())throw abortError();
              const sr=Math.min(sliceRows,rows-sy);
              if(!convertRect(buf,cols,0,sy,cols,sr,pixels,(y+sy)*width+bx,width))opaque=false;
              if(sy+sliceRows<rows)await maybeYield();
            }
          }
          processed+=cols*rows;progress(processed/(width*height));
        }
      }
    }
    if(resampler){
      const outPixels=resampler.finish();
      if(format==='exr'&&bits===16)assertSceneExrHalfRange(outPixels);
      return {pixels:outPixels,width:target[0],height:target[1],bits,opaque};
    }
    return {pixels,width,height,bits,opaque};
  }finally{renderer?.dispose();}
}
