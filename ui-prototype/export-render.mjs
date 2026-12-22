import {limits} from './export-codecs.mjs';
import './export-color.js';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
export async function renderPixels(source,settings,{engine,geometry,TileRenderer,bits=8,color,progress=()=>{},cancelled=()=>false}){
  engine.processing.assertFrame(source);
  const renderer=new TileRenderer(engine,geometry,{budget:24*1024*1024});
  try{
    const plan=renderer.compilePlan(source,settings),{width,height}=plan;
    if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width*height>limits.maxPixels||width>limits.maxAxis||height>limits.maxAxis)throw Error(t('export.render.sizeError', null, '출력 제한은 40MP, 한 변 16384px입니다.'));
    const normalized=ExportColor.normalize(color),pixels=normalized.mode==='linear'?new Float32Array(width*height*4):bits===16?new Uint16Array(width*height*4):new Uint8Array(width*height*4),convert=ExportColor.converter(normalized,bits);
    let processed=0;
    for(let y=0;y<height;y+=256)for(let x=0;x<width;x+=256){
      if(cancelled())throw new DOMException(t('export.render.cancelled', null, '내보내기를 취소했습니다.'),'AbortError');
      const rows=Math.min(256,height-y),columns=Math.min(256,width-x);
      const frame=await renderer.renderPrepared(plan,{region:{x,y,width:columns,height:rows},width:columns,height:rows},cancelled);
      for(let row=0;row<rows;row++){
        const from=row*columns*4,to=((y+row)*width+x)*4;
        for(let i=0;i<columns*4;i+=4)convert(frame.data[from+i],frame.data[from+i+1],frame.data[from+i+2],frame.data[from+i+3],pixels,to+i);
      }
      processed+=columns*rows;progress(processed/(width*height));
    }
    return {pixels,width,height,bits};
  }finally{renderer.dispose();}
}
