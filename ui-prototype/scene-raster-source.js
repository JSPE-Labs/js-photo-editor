(function(root,factory){const node=typeof module==='object'&&module.exports;const api=factory(root,node?require('./color-engine.js'):root.AdvancedColorEngine,node?require('./scene-color.js'):root.SceneColor,node?require('./raw-frame.js'):root.RawFrame);root.SceneRasterSource=api;if(node)module.exports=api;})(globalThis,function(root,E,S,Region){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const version='browser-icc-f16-dwg-v1',maxBytes=256*1024*1024,maxPixels=250000000,profileLimit=4*1024*1024;
  const failure=(code,message)=>Object.assign(Error(message),{code}),abort=()=>new DOMException(t('scene.raster.abort.error', null, '이미지 원본 읽기를 취소했습니다.'),'AbortError');
  const check=signal=>{if(signal?.aborted)throw abort();},matrix=S.matrix('srgb','dwg');
  const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
  const crc=bytes=>{let n=0xffffffff;for(const value of bytes)n=crcTable[(n^value)&255]^(n>>>8);return (n^0xffffffff)>>>0;};
  function convert(encoded,range){
    const out=new Float32Array(encoded.length);
    for(let i=0;i<out.length;i+=4){if(range)for(let c=0;c<3;c++){range.min=Math.min(range.min,Number(encoded[i+c]));range.max=Math.max(range.max,Number(encoded[i+c]));}const a=Number(encoded[i+3]),r=S.decode(Number(encoded[i])),g=S.decode(Number(encoded[i+1])),b=S.decode(Number(encoded[i+2]));if(![r,g,b,a].every(Number.isFinite)||a<0||a>1)throw failure('SCENE_RASTER_NONFINITE',t('scene.raster.pixel.error', null, '이미지 RGB/alpha가 유효하지 않습니다.'));for(let c=0;c<3;c++){const row=matrix[c];out[i+c]=row[0]*r+row[1]*g+row[2]*b;if(!Number.isFinite(out[i+c]))throw failure('SCENE_RASTER_RANGE',t('scene.raster.colorRange.error', null, '이미지 색 변환이 FLOAT32 범위를 넘습니다.'));}out[i+3]=a;}return out;
  }
  function orientation(tiff){try{const v=new DataView(tiff.buffer,tiff.byteOffset,tiff.byteLength),little=tiff[0]===73;if(![73,77].includes(tiff[0])||v.getUint16(2,little)!==42)return 1;const at=v.getUint32(4,little),n=v.getUint16(at,little);if(n>2048)return 1;for(let i=0;i<n;i++){const p=at+2+i*12;if(v.getUint16(p,little)===274){const x=v.getUint16(p+8,little);if(x>=1&&x<=8)return x;}}}catch{}return 1;}
  async function inflateProfile(bytes){if(typeof root.DecompressionStream!=='function')throw failure('SCENE_RASTER_PROFILE_UNSUPPORTED',t('scene.raster.iccCompression.error', null, 'ICC 압축 해제를 지원하지 않습니다.'));const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader(),parts=[];let size=0;try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>profileLimit)throw failure('SCENE_RASTER_PROFILE_LIMIT',t('scene.raster.iccSize.error', null, 'ICC 프로파일은 4MiB 이하만 지원합니다.'));parts.push(value);}}finally{await reader.cancel().catch(()=>{});}const out=new Uint8Array(size);let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;}
  async function describe(blob){
    const bytes=new Uint8Array(await blob.slice(0,profileLimit).arrayBuffer()),text=(at,n)=>String.fromCharCode(...bytes.subarray(at,at+n)),view=new DataView(bytes.buffer);let format,sourceBitDepth,icc=null,exifOrientation=1,parts=[],count=0;
    if(bytes[0]===255&&bytes[1]===216){format='JPEG';let p=2;while(p+4<=bytes.length&&bytes[p]===255){const marker=bytes[p+1];if(marker===218||marker===217)break;const size=view.getUint16(p+2);if(size<2||p+size+2>bytes.length)throw failure('SCENE_RASTER_METADATA',t('scene.raster.jpegMetadata.error', null, 'JPEG 메타데이터가 잘렸거나 너무 큽니다.'));if(marker===225&&text(p+4,6)==='Exif\0\0')exifOrientation=orientation(bytes.subarray(p+10,p+size+2));if(marker===226&&text(p+4,12)==='ICC_PROFILE\0'){const seq=bytes[p+16],total=bytes[p+17];if(!seq||!total||parts[seq-1]||count&&count!==total)throw failure('SCENE_RASTER_METADATA',t('scene.raster.jpegChunk.error', null, 'JPEG ICC 조각이 올바르지 않습니다.'));count=total;parts[seq-1]=bytes.slice(p+18,p+size+2);}if([192,193,194].includes(marker))sourceBitDepth=bytes[p+4];if([192,193,194].includes(marker)&&bytes[p+9]===4)throw failure('SCENE_RASTER_PROFILE_UNSUPPORTED',t('scene.raster.cmyk.error', null, 'scene CMYK JPEG 입력은 아직 지원하지 않습니다.'));p+=size+2;}if(count){if(parts.length!==count||Array.from({length:count},(_,i)=>parts[i]).some(p=>!p))throw failure('SCENE_RASTER_METADATA',t('scene.raster.missingChunk.error', null, 'JPEG ICC 조각이 누락됐습니다.'));icc=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const part of parts){icc.set(part,at);at+=part.length;}}}
    else if(text(1,3)==='PNG'){format='PNG';sourceBitDepth=bytes[24];let p=8;while(p+12<=bytes.length){const size=view.getUint32(p),type=text(p+4,4);if(type==='IDAT')break;if(p+12+size>bytes.length)throw failure('SCENE_RASTER_METADATA',t('scene.raster.pngSize.error', null, 'PNG 메타데이터가 너무 큽니다.'));if(['iCCP','eXIf','sRGB','cHRM','gAMA'].includes(type)&&crc(bytes.subarray(p+4,p+8+size))!==view.getUint32(p+8+size))throw failure('SCENE_RASTER_METADATA',t('scene.raster.pngCrc.error', null, 'PNG 색상/방향 메타데이터 CRC가 다릅니다.'));if(type==='eXIf')exifOrientation=orientation(bytes.subarray(p+8,p+8+size));if(type==='iCCP'){if(icc)throw failure('SCENE_RASTER_METADATA',t('scene.raster.duplicateIcc.error', null, 'PNG ICC가 중복됐습니다.'));const end=bytes.indexOf(0,p+8);if(end<0||end+2>p+8+size||bytes[end+1]!==0)throw failure('SCENE_RASTER_METADATA',t('scene.raster.pngHeader.error', null, 'PNG ICC 헤더가 올바르지 않습니다.'));icc=await inflateProfile(bytes.subarray(end+2,p+8+size));}p+=size+12;}}
    else if(text(0,4)==='RIFF'&&text(8,4)==='WEBP'){format='WebP';let p=12;while(p+8<=bytes.length){const size=view.getUint32(p+4,true),type=text(p,4);if(type==='ICCP'){if(p+8+size>bytes.length)throw failure('SCENE_RASTER_METADATA',t('scene.raster.webpIcc.error', null, 'WebP ICC가 잘렸습니다.'));icc=bytes.slice(p+8,p+8+size);}if(type==='EXIF')exifOrientation=orientation(bytes.subarray(p+8,p+8+size));p+=8+size+(size&1);}}
    else if(text(0,3)==='GIF')format='GIF';else if(text(0,2)==='BM')format='BMP';else if(text(4,4)==='ftyp'&&/avif|avis/.test(text(8,24)))format='AVIF';else throw failure('SCENE_RASTER_FORMAT_UNSUPPORTED',t('scene.raster.format.error', null, '이 일반 이미지 형식의 scene 입력은 지원하지 않습니다.'));
    if(icc){if(icc.length<128||icc.length>profileLimit||String.fromCharCode(...icc.subarray(36,40))!=='acsp'||!['RGB ','GRAY'].includes(String.fromCharCode(...icc.subarray(16,20))))throw failure('SCENE_RASTER_PROFILE_UNSUPPORTED',t('scene.raster.iccSpace.error', null, 'RGB/회색 ICC 프로파일만 지원합니다.'));if(new DataView(icc.buffer,icc.byteOffset,icc.byteLength).getUint32(0)!==icc.length)throw failure('SCENE_RASTER_METADATA',t('scene.raster.iccLength.error', null, 'ICC 선언 길이가 원문과 다릅니다.'));}
    const sourceSha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),v=>v.toString(16).padStart(2,'0')).join('');
    let iccTags;
    if(icc){
      const v=new DataView(icc.buffer,icc.byteOffset,icc.byteLength);if(icc.length<132||![2,4].includes(icc[8]))throw failure('SCENE_RASTER_PROFILE_UNSUPPORTED',t('scene.raster.iccVersion.error', null, 'ICC v2/v4만 지원합니다.'));const n=v.getUint32(128);if(n>2048||132+n*12>icc.length)throw failure('SCENE_RASTER_METADATA',t('scene.raster.tagTable.error', null, 'ICC 태그 목록이 잘렸습니다.'));iccTags={};
      for(let i=0;i<n;i++){const at=132+i*12,name=String.fromCharCode(...icc.subarray(at,at+4)),offset=v.getUint32(at+4),length=v.getUint32(at+8);if(offset<132+n*12||length<8||offset+length>icc.length)throw failure('SCENE_RASTER_METADATA',t('scene.raster.tagRange.error', null, 'ICC 태그 범위가 올바르지 않습니다.'));iccTags[name]=String.fromCharCode(...icc.subarray(offset,offset+4));}
      const space=String.fromCharCode(...icc.subarray(16,20)),needed=space==='RGB '?['rXYZ','gXYZ','bXYZ','rTRC','gTRC','bTRC']:['kTRC'];if(needed.some(k=>!iccTags[k])||Object.keys(iccTags).some(k=>/^[AB]2[AB]/.test(k))||String.fromCharCode(...icc.subarray(20,24))!=='XYZ ')throw failure('SCENE_RASTER_PROFILE_UNSUPPORTED',t('scene.raster.matrixProfile.error', null, '이 scene 입력은 matrix/TRC ICC 프로파일만 지원합니다.'));
      for(let i=0;i<n;i++){const at=132+i*12,name=String.fromCharCode(...icc.subarray(at,at+4)),offset=v.getUint32(at+4),length=v.getUint32(at+8);if(!needed.includes(name))continue;const type=iccTags[name];if(name.endsWith('XYZ')){if(type!=='XYZ '||length<20)throw failure('SCENE_RASTER_METADATA',t('scene.raster.xyz.error', null, 'ICC XYZ 태그가 올바르지 않습니다.'));}else if(type==='para'){if(length<16)throw failure('SCENE_RASTER_METADATA',t('scene.raster.trcLength.error', null, 'ICC TRC가 잘렸습니다.'));const kind=v.getUint16(offset+8),parameters=[1,3,4,5,7][kind];if(!parameters||length<12+parameters*4||v.getInt32(offset+12)<=0)throw failure('SCENE_RASTER_METADATA',t('scene.raster.trcParameter.error', null, 'ICC TRC 매개변수가 올바르지 않습니다.'));}else if(type==='curv'){if(length<12||v.getUint32(offset+8)>65536||12+v.getUint32(offset+8)*2>length)throw failure('SCENE_RASTER_METADATA',t('scene.raster.trcTable.error', null, 'ICC TRC 테이블이 올바르지 않습니다.'));}else throw failure('SCENE_RASTER_PROFILE_UNSUPPORTED',t('scene.raster.trcType.error', null, '지원하지 않는 ICC TRC 타입입니다.'));}
    }
    const digest=icc?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',icc)),v=>v.toString(16).padStart(2,'0')).join(''):null;
    return {format,sourceBitDepth:sourceBitDepth||(['GIF','BMP','WebP'].includes(format)?8:null),sourceInterpretation:'browser rendered image, not RAW radiance or HDR gain-map reconstruction',sourceSha256,exifOrientation,iccBytes:icc?.length||0,iccSha256:digest,iccTags,inputProfile:icc?'embedded-icc-browser-managed':'container/default-browser-managed',inputPrecision:'float16 color-managed readback',hiddenRgbAtZeroAlpha:'not preserved by browser canvas'};
  }
  const interval=(a,b,limit)=>({a,b,first:Math.max(0,Math.min(limit-1,Math.floor(a))),last:Math.max(0,Math.min(limit-1,Math.ceil(b)-1))}),coverage=(span,i,limit)=>Math.max(0,(i===limit-1?span.b:Math.min(span.b,i+1))-(i===0?span.a:Math.max(span.a,i)));
  async function sample(source,region,width,height,{signal,contentRegion}={}){
    if(!Region){await import('./raw-frame.js');Region=root.RawFrame;}
    check(signal);
    const geometry=Region.validateRegion(source.width,source.height,region,width,height,contentRegion);
    const sx=region.width/width,sy=region.height/height,data=new Float32Array(width*height*4);
    const inBounds=region.x>=0&&region.y>=0&&region.x+region.width<=source.width&&region.y+region.height<=source.height;
    // Canvas filters encoded pixels. Keep linear, associated-alpha area sampling
    // for small sources and the edge-clamping path for out-of-bounds requests.
    if(source.readRegionFast&&inBounds&&(sx>1||sy>1)&&source.width*source.height>Region.MAX_OUTPUT_PIXELS){
      await source.readRegionFast(region,width,height,data,signal);
    }else{
      await sampleBands(source,region,width,height,data,sx,sy,signal);
    }
    check(signal);if(source.disposed)throw abort();
    const frame={width,height,data,colorContract:source.colorContract,sourceKey:source.sourceKey,sourceStorage:'f32',originalWidth:source.width,originalHeight:source.height,...geometry};S.assertFrame(frame);for(let i=0;i<data.length;i++)if(!Number.isFinite(data[i])||i%4===3&&(data[i]<0||data[i]>1))throw failure('SCENE_RASTER_NONFINITE',t('scene.raster.resample.error', null, '리샘플링 결과가 유효하지 않습니다.'));return frame;
  }
  async function sampleBands(source,region,width,height,data,sx,sy,signal){
    const xs=Array.from({length:width},(_,x)=>interval(region.x+x*sx,region.x+(x+1)*sx,source.width)),firstX=xs[0].first,readWidth=xs.at(-1).last-firstX+1,cache=new Map(),exact=sx===1&&sy===1&&Number.isInteger(region.x)&&Number.isInteger(region.y);let deadline=performance.now()+8;
    const band=async y=>{const start=Math.floor(y/64)*64;if(!cache.has(start)){check(signal);if(source.disposed)throw abort();const rows=Math.min(64,source.height-start),pixels=await source.readBand(firstX,start,readWidth,rows);cache.set(start,pixels);if(cache.size>2)cache.delete(cache.keys().next().value);}return {data:cache.get(start),start};};
    for(let y=0;y<height;y++){
      const yy=interval(region.y+y*sy,region.y+(y+1)*sy,source.height),sums=new Float64Array(width*4);
      for(let iy=yy.first;iy<=yy.last;iy++){
        const block=await band(iy),row=(iy-block.start)*readWidth*4,wy=coverage(yy,iy,source.height)/sy;
        for(let x=0;x<width;x++){const xx=xs[x],to=x*4;if(exact){const at=row+(xx.first-firstX)*4;data.set(block.data.subarray(at,at+4),(y*width+x)*4);continue;}for(let ix=xx.first;ix<=xx.last;ix++){const at=row+(ix-firstX)*4,weight=wy*coverage(xx,ix,source.width)/sx,a=block.data[at+3];for(let c=0;c<3;c++)sums[to+c]+=block.data[at+c]*a*weight;sums[to+3]+=a*weight;}}
      }
      if(!exact)for(let x=0;x<width;x++){const at=x*4,to=(y*width+x)*4,a=sums[at+3];for(let c=0;c<3;c++)data[to+c]=a?sums[at+c]/a:0;data[to+3]=a;}
      check(signal);if(source.disposed)throw abort();if(performance.now()>=deadline){await new Promise(r=>setTimeout(r,0));deadline=performance.now()+8;}
    }
  }
  async function fileFor(descriptor,{signal}={}){check(signal);let file=descriptor.file;if(!file){if(typeof descriptor.url!=='string'||!descriptor.url)throw failure('SCENE_RASTER_SOURCE',t('scene.raster.fileRequired.error', null, '원본 파일이 필요합니다.'));const response=await fetch(descriptor.url,{signal});if(!response.ok)throw failure('SCENE_RASTER_SOURCE',t('scene.raster.read.error', null, '이미지 원본을 읽지 못했습니다.'));file=new File([await response.blob()],descriptor.filename||'original-image');}if(!file.size||file.size>maxBytes||typeof file.arrayBuffer!=='function')throw failure('SCENE_RASTER_SOURCE',t('scene.raster.fileSize.error', null, '이미지 원본은 256MiB 이하만 지원합니다.'));return file;}
  async function open(descriptor,{signal}={}){
    const {id=descriptor.sourceId,generation=1}=descriptor;if(!id||!Number.isSafeInteger(generation)||generation<1)throw failure('SCENE_RASTER_SOURCE',t('scene.raster.identity.error', null, '원본 ID/세대가 필요합니다.'));const wb=root.SceneSourceWB||root.SceneWork?.sourceWB,sourceDevelop=wb?wb.normalize(descriptor.sourceDevelop):undefined;if(descriptor.sourceDevelop&&!wb||sourceDevelop?.whiteBalance.mode==='camera-gains')throw failure('SCENE_RASTER_WB_UNSUPPORTED',t('scene.raster.rawWhiteBalance.error', null, '일반 이미지에는 RAW 카메라 WB 현상을 적용할 수 없습니다.'));const file=await fileFor(descriptor,{signal}),metadata=await describe(file);check(signal);
    const bitmap=await createImageBitmap(file,{imageOrientation:'from-image',premultiplyAlpha:'none',colorSpaceConversion:'default'});let canvas;
    try{
      check(signal);
      const {width,height}=bitmap;
      if(width*height>maxPixels)throw failure('SCENE_RASTER_BUDGET',t('scene.raster.dimensions.error', null, '이미지 원본은 250MP 이하만 지원합니다.'));
      canvas=new OffscreenCanvas(Math.min(width,4096),Math.min(height,256));
      const context=canvas.getContext('2d',{colorSpace:'srgb',colorType:'float16',toneMapping:{mode:'extended'},willReadFrequently:true});
      const attrs=context?.getContextAttributes(),readback={colorSpace:'srgb',pixelFormat:'rgba-float16'};
      if(attrs?.colorSpace!=='srgb'||attrs?.colorType!=='float16'||context.getImageData(0,0,1,1,readback).data.BYTES_PER_ELEMENT!==2)
        throw failure('SCENE_RASTER_FLOAT_UNSUPPORTED',t('scene.raster.floatRead.error', null, 'scene 이미지 입력에는 extended-sRGB Float16 읽기가 필요합니다.'));
      context.globalCompositeOperation='copy';
      context.imageSmoothingQuality='medium';
      const colorContract=E.processing.colorContract(S.model,{sourceId:id,sourceGeneration:generation,storage:'f32',profile:{id:metadata.iccSha256?'icc:'+metadata.iccSha256:'native-container:'+metadata.format+':'+metadata.sourceSha256,version},decoder:{id:'browser-icc-to-linear-dwg',version:version+':'+(root.navigator?.userAgent||'unknown-browser')}});
      const metrics={retainedBytes:width*height*4+canvas.width*canvas.height*8,
        retainedBytesScope:'estimated RGBA8 bitmap plus Float16 scratch canvas, excluding transient buffers and browser caches',
        tileWidth:canvas.width,tileHeight:canvas.height,sampleCount:0,readbackPixels:0,encodedReadbackRange:{min:Infinity,max:-Infinity}};
      function readTile(x,y,sw,sh,dw,dh){
        context.drawImage(bitmap,x,y,sw,sh,0,0,dw,dh);
        const {data}=context.getImageData(0,0,dw,dh,readback);
        if(data.BYTES_PER_ELEMENT!==2)throw failure('SCENE_RASTER_FLOAT_UNSUPPORTED',t('scene.raster.precision.error', null, '원본 Float16 읽기 정밀도가 바뀌었습니다.'));
        metrics.readbackPixels+=dw*dh;
        return convert(data,metrics.encodedReadbackRange);
      }
      function readStrip(region,w,h,out,y,rows){
        const sx=region.width/w,sy=region.height/h;
        for(let x=0;x<w;x+=canvas.width){
          const cols=Math.min(canvas.width,w-x);
          const tile=readTile(region.x+x*sx,region.y+y*sy,cols*sx,rows*sy,cols,rows);
          if(cols===w)out.set(tile,y*w*4);
          else for(let row=0;row<rows;row++)out.set(tile.subarray(row*cols*4,(row+1)*cols*4),((y+row)*w+x)*4);
        }
      }
      const source={id,generation,processingModel:S.model,width,height,file,sourceDevelop,
        metadata:{...metadata,width,height,orientationApplied:'createImageBitmap from-image once'},colorContract,metrics,sourceKey:S.sourceKey(colorContract),disposed:false,
        readBand(x,y,w,h){
          if(source.disposed)throw abort();
          if(w<=canvas.width&&h<=canvas.height)return readTile(x,y,w,h,w,h);
          const out=new Float32Array(w*h*4),region={x,y,width:w,height:h};
          for(let row=0;row<h;row+=canvas.height)readStrip(region,w,h,out,row,Math.min(canvas.height,h-row));
          return out;
        },
        async readRegionFast(region,w,h,out,signal){
          // Bound conversion work between cancellation points even for wide panoramas.
          const rows=Math.min(canvas.height,Math.max(1,Math.floor(131072/w)));
          for(let y=0;y<h;y+=rows){
            check(signal);if(source.disposed)throw abort();
            readStrip(region,w,h,out,y,Math.min(rows,h-y));
            if(y+rows<h)await new Promise(r=>setTimeout(r,0));
          }
        },
        async readRegion(region,w,h,options={}){if(this.disposed)throw abort();metrics.sampleCount++;const result=await sample(source,region,w,h,options);metrics.lastOutputBytes=result.data.byteLength;return result;},
        dispose(){if(this.disposed)return;this.disposed=true;bitmap.close();canvas.width=canvas.height=1;metrics.retainedBytes=0;}
      };
      return source;
    }catch(error){bitmap.close();if(canvas)canvas.width=canvas.height=1;throw error;}
  }
  return {version,maxBytes,maxPixels,convert,describe,orientation,sample,fileFor,open};
});
