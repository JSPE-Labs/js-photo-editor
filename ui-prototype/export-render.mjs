import {exportLimitsFor,assertExportLimits} from './export-codecs.mjs';
import {createStreamingResampler} from './export-engine.mjs';
import './export-color.js';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
export async function renderPixels(source,settings,{engine,geometry,TileRenderer,format='png',bits=8,color,target,resampleMode='streaming',runtimeBudgetBytes,progress=()=>{},cancelled=()=>false}){
  engine.processing.assertFrame(source);
  const renderer=new TileRenderer(engine,geometry,{budget:24*1024*1024});
  try{
    const plan=renderer.compilePlan(source,settings),{width,height}=plan;
    const normalized=ExportColor.normalize(color);
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1){
      assertExportLimits({width,height,format,bits,colorMode:normalized.mode,runtimeBudgetBytes});
    }
    const streamDown=Array.isArray(target)&&target.length===2&&resampleMode!=='reference'&&
      Number.isSafeInteger(target[0])&&Number.isSafeInteger(target[1])&&target[0]>=1&&target[1]>=1&&
      target[0]<=width&&target[1]<=height&&(target[0]<width||target[1]<height)&&
      exportLimitsFor({width:target[0],height:target[1],format,bits,colorMode:normalized.mode,runtimeBudgetBytes}).ok;
    assertExportLimits({width:streamDown?target[0]:width,height:streamDown?target[1]:height,format,bits,colorMode:normalized.mode,runtimeBudgetBytes});
    const ArrayType=normalized.mode==='linear'?Float32Array:bits===16?Uint16Array:Uint8Array,convert=ExportColor.converter(normalized,bits);
    const resampler=streamDown?createStreamingResampler(width,height,target[0],target[1],ArrayType,normalized):null;
    const pixels=resampler?null:new ArrayType(width*height*4);
    let processed=0;
    for(let y=0;y<height;y+=256)for(let x=0;x<width;x+=256){
      if(cancelled())throw new DOMException(t('export.render.cancelled', null, '내보내기를 취소했습니다.'),'AbortError');
      const rows=Math.min(256,height-y),columns=Math.min(256,width-x);
      const frame=await renderer.renderPrepared(plan,{region:{x,y,width:columns,height:rows},width:columns,height:rows},cancelled);
      if(resampler){
        const scratch=resampler.tileScratch;
        for(let row=0;row<rows;row++){
          const from=row*columns*4;
          for(let i=0;i<columns*4;i+=4)convert(frame.data[from+i],frame.data[from+i+1],frame.data[from+i+2],frame.data[from+i+3],scratch,from+i);
        }
        resampler.pushTile(x,y,columns,rows,scratch);
      }else{
        for(let row=0;row<rows;row++){
          const from=row*columns*4,to=((y+row)*width+x)*4;
          for(let i=0;i<columns*4;i+=4)convert(frame.data[from+i],frame.data[from+i+1],frame.data[from+i+2],frame.data[from+i+3],pixels,to+i);
        }
      }
      processed+=columns*rows;progress(processed/(width*height));
    }
    if(resampler)return {pixels:resampler.finish(),width:target[0],height:target[1],bits};
    return {pixels,width,height,bits};
  }finally{renderer.dispose();}
}
