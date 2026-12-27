(function(root, factory) {
  const equal = typeof module === 'object' && module.exports ? require('./preview-cache.js').equal : root.PreviewCache.equal;
  const api = factory(equal, typeof module === 'object' && module.exports ? require('./color-engine.js') : root.AdvancedColorEngine);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ViewportTiles = api;
})(globalThis, function(equal, color) {
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  // An optics tile runs only the warp kernel. Accept sparse warp cards and
  // serialized neutral defaults, but never silently discard a second operation.
  function assertOpticsStage(setting, engine) {
    color.editState.assertOptics(setting.optics);
    if (!['prepare','bounds','row'].every(key => typeof engine.optics?.[key] === 'function'))
      throw Object.assign(Error('Tile engine lacks optics support'), {code:'OPTICS_UNSUPPORTED'});
    const neutral = color.createSettings();
    for (const [key,value] of Object.entries(setting)) {
      if (key === 'processingModel' || key === 'optics' || value === undefined) continue;
      if (!equal(value,neutral[key]))
        throw Object.assign(Error('Use a separate card for optics and ' + key), {code:'MIXED_OPTICS_CARD'});
    }
  }
  function freezeRecipe(value) {
    // Typed LUT storage belongs to the private clone. Nonempty views cannot
    // be frozen. Never walk the evaluator contexts (e.g. optics scratch).
    if(!value || typeof value!=='object' || ArrayBuffer.isView(value) || Object.isFrozen(value))return;
    Object.freeze(value);
    for(const child of Object.values(value))freezeRecipe(child);
  }
  function exportSnapshot(settings) {
    // SceneLut.prepare freezes the validated table and caches its evaluator
    // by object identity. Keep that identity while isolating mutable LUTs.
    const shared=new Map();
    const snapshot=structuredClone(settings.map((setting,i)=>{
      const lut=setting.lut;
      if(!lut?.colorContract || !Array.isArray(lut.data) ||
         ![lut,lut.data,lut.min,lut.max,lut.colorContract,lut.colorContract.input,lut.colorContract.output].every(Object.isFrozen))
        return setting;
      shared.set(i,lut);
      return {...setting,lut:null};
    }));
    for(const [i,lut] of shared)snapshot[i].lut=lut;
    return snapshot;
  }
  class TileRenderer {
    #plan = null;
    constructor(engine, geometry, {tileSize = 256, budget = 64 * 1024 * 1024} = {}) {
      this.engine = engine; this.geometry = geometry; this.tileSize = tileSize; this.budget = budget;
      this.cache = new Map(); this.bytes = 0;this.lastSettings=[];this.stageIds=[];this.nextVersion=0;this.visibleKeys=new Set();this.speculativeKeys=new Set();
    }
    clear() { this.#plan=null;this.cache.clear(); this.bytes = 0;this.lastSettings=[];this.stageIds=[];this.visibleKeys.clear();this.speculativeKeys.clear(); }
    dispose() { this.clear(); this.colorKey=null; this.engine=null; }
    remember(key, frame, protectedKeys = new Set(), budget = this.budget, speculative = false) {
      this.cache.set(key, frame); this.bytes += frame.data.byteLength;
      if(speculative)this.speculativeKeys.add(key);else this.speculativeKeys.delete(key);
      while (this.bytes > budget && this.cache.size) {
        let oldest;
        for(const candidate of this.cache.keys()){
          if(protectedKeys.has(candidate))continue;
          oldest??=candidate;
          if(!this.speculativeKeys.size)break;
          if(this.speculativeKeys.has(candidate)){oldest=candidate;break;}
        }
        if(oldest===undefined)break;
        this.bytes -= this.cache.get(oldest).data.byteLength; this.cache.delete(oldest);this.speculativeKeys.delete(oldest);
      }
      return frame;
    }
    #validateSource(source,settings) {
      const colorKey=this.engine.processing.sourceKey(source);
      for(const setting of settings){
        this.engine.processing.assertExecutable(setting);
        if(setting.optics !== undefined)assertOpticsStage(setting,this.engine);
      }
      return colorKey;
    }
    #validateRequest(request) {
      if(!Number.isSafeInteger(request.width)||!Number.isSafeInteger(request.height)||request.width<1||request.height<1)throw Error(t('viewport.tiles.invalidViewportOutputDimensions.error', null, 'Invalid viewport output dimensions'));
      if(request.width*request.height>8388608){const error=Error(t('viewport.tiles.budget.error', null, '미리보기 출력 예산을 초과했습니다. 설정에서 미리보기 해상도를 낮춰 주세요.'));error.code='OUTPUT_BUDGET';throw error;}
    }
    // Export callers resolve lens profiles before compilation. Only the
    // opaque dimensions handle escapes, so disposal also releases the LUT.
    compilePlan(source, settings) {
      const snapshot=exportSnapshot(settings);
      const colorKey=this.#validateSource(source,snapshot);
      freezeRecipe(snapshot);
      this.clear();
      const stages=this.#prepare(source,snapshot,colorKey,{level:1,exporting:true});
      const handle=Object.freeze({...stages.native});
      const {id,generation,width,height}=source;
      this.#plan=Object.freeze({...stages,handle,id,generation,width,height,colorKey});
      return handle;
    }
    #assertCurrent(plan) {
      const {source}=plan;
      if(source.id!==plan.id || source.generation!==plan.generation || source.width!==plan.width ||
         source.height!==plan.height || plan.engine.processing.sourceKey(source)!==plan.colorKey)
        throw Object.assign(Error('Export source changed'),{code:'STALE_SOURCE'});
    }
    async renderPrepared(handle, request, cancelled = () => false) {
      const plan=this.#plan;
      if(!plan || plan.handle!==handle)throw Object.assign(Error('Invalid or expired export plan'),{code:'INVALID_EXPORT_PLAN'});
      this.#assertCurrent(plan);
      this.#validateRequest(request);
      const {x,y,width,height}=request.region;
      if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||x<0||y<0||width!==request.width||height!==request.height||
         x+width>handle.width||y+height>handle.height)throw new RangeError('Expected a native export region');
      return this.#renderRegion(plan,request,cancelled,false,performance.now());
    }
    async render(source, settings, request, cancelled = () => false, prefetch = false) {
      const colorKey=this.#validateSource(source,settings);
      this.#validateRequest(request);
      const started=performance.now();
      const requestedScale = Math.max(request.width / request.region.width, request.height / request.region.height);
      const level = this.engine.nativeGrid?1:Math.min(1, 2 ** Math.ceil(Math.log2(requestedScale)));
      const stages=this.#prepare(source,settings,colorKey,{level,prefetch});
      return this.#renderRegion(stages,request,cancelled,prefetch,started);
    }
    #prepare(source,settings,colorKey,{level,prefetch=false,exporting=false}) {
      const nativeSizes = this.geometry.dimensions(source.width, source.height, settings), native = nativeSizes.at(-1);
      const sizes = exporting?nativeSizes:this.geometry.dimensions(Math.max(1, Math.round(source.width * level)), Math.max(1, Math.round(source.height * level)), settings);
      const maskSpaces = this.engine.maskGeometryChain(sizes[0].width,sizes[0].height,settings);
      if(this.colorKey!==colorKey){this.colorKey=colorKey;this.colorEpoch=(this.colorEpoch || 0)+1;}
      const sourceKey=String(source.id)+':'+(source.generation||0)+':c'+this.colorEpoch+':'+sizes[0].width+'x'+sizes[0].height;
      let common=0;
      if(!exporting)while(common<settings.length&&common<this.lastSettings.length&&equal(settings[common],this.lastSettings[common]))common++;
      const stageIds=this.stageIds.slice(0,common);
      while(stageIds.length<settings.length)stageIds.push(++this.nextVersion);
      if(!exporting){
        this.stageIds=stageIds;
        if(common<settings.length||settings.length!==this.lastSettings.length){
          this.lastSettings=[...this.lastSettings.slice(0,common),...structuredClone(settings.slice(common))];
        }
      }
      const prefixes=[sourceKey+':input',...stageIds.map(id=>sourceKey+':'+id)];
      const tileSize = this.tileSize, engine = this.engine;
      const optics=settings.map((s,i)=>{
        if(!s.optics)return null;
        const ctx=engine.optics.prepare(s.optics,sizes[i].width,sizes[i].height,source.metadata);
        if(!ctx)throw Object.assign(Error('Invalid optics context'),{code:'INVALID_OPTICS_CONTEXT'});
        return ctx;
      });
      const effects=settings.map((s,i)=>engine.fx?.prepare(s,sizes[i+1].width,sizes[i+1].height,source.colorContract?.sourceId||source.id));
      // In a disposable native ROI the final tiles are consumed once, and
      // a pointwise first stage maps 1:1 to its source tiles. Keep the LRU
      // for the intermediate halo dependencies shared by adjacent outputs.
      const singleUse=engine.singleUse&&!prefetch;
      const pointInput=singleUse&&settings.length&&!optics[0]&&!settings[0].crop&&
        !engine.halo(settings[0])&&!engine.pins(settings[0].masks).length;
      const cropTransforms = settings.map((s, i) => {
        const crop = s.crop;
        if (!crop) return null;
        const input = sizes[i], output = sizes[i + 1], a = crop.rotation * Math.PI / 180;
        const scale = engine.cropScale(crop, input.width, input.height);
        const cos = Math.cos(a), sin = Math.sin(a);
        return {
          inW: input.width, inH: input.height, halfInW: input.width / 2, halfInH: input.height / 2,
          outW: output.width, outH: output.height,
          cx0: crop.x, cy0: crop.y, cw: crop.w, ch: crop.h,
          offX: crop.offsetX || 0, offY: crop.offsetY || 0,
          cosOverScale: cos / scale, sinOverScale: sin / scale, negSinOverScale: -sin / scale,
          flipX: crop.flipX ? -1 : 1,
        };
      });
      const map = (x, y, stage) => {
        const ct = cropTransforms[stage - 1];
        if (!ct) return {x, y};
        const px = (ct.cx0 + (x + .5) / ct.outW * ct.cw - .5 - ct.offX) * ct.inW;
        const py = (ct.cy0 + (y + .5) / ct.outH * ct.ch - .5 - ct.offY) * ct.inH;
        return {
          x: Math.floor((ct.cosOverScale * px + ct.sinOverScale * py) * ct.flipX + ct.halfInW),
          y: Math.floor(ct.negSinOverScale * px + ct.cosOverScale * py + ct.halfInH),
        };
      };
      return {source,settings,native,level,sizes,maskSpaces,prefixes,tileSize,engine,optics,effects,singleUse,pointInput,cropTransforms,map};
    }
    async #renderRegion(plan,request,cancelled,prefetch,started) {
      const {source,settings,native,level,sizes,maskSpaces,prefixes,tileSize,engine,effects,singleUse,pointInput,cropTransforms,map}=plan;
      // The legacy row adapter temporarily attaches its linear input to ctx.
      const optics=plan.handle&&!engine.nativeGrid?plan.optics.map(ctx=>ctx&&{...ctx}):plan.optics;
      const stats = {computed:0, reused:0, sourceReads:0, finalTiles:0};
      // Speculation may replace older speculative work, never foreground history.
      const usedKeys=new Set(), protectedKeys=prefetch?new Set([...this.cache.keys()].filter(key=>!this.speculativeKeys.has(key))):new Set();
      const bytesFor=keys=>[...keys].reduce((sum,key)=>sum+(this.cache.get(key)?.data.byteLength||0),0);
      const visibleBytes=bytesFor(this.visibleKeys),protectedBytes=bytesFor(protectedKeys);
      const cacheLimit=prefetch?Math.min(this.budget,protectedBytes+16*1024*1024):this.budget;
      let lastYield = started;
      const check = () => {
        if(plan.handle && this.#plan!==plan)throw Object.assign(Error('Expired export plan'),{code:'INVALID_EXPORT_PLAN'});
        if(cancelled()){
          if(plan.handle)throw new DOMException(t('export.render.cancelled', null, '내보내기를 취소했습니다.'),'AbortError');
          throw new Error(t('viewport.tiles.viewportRequestSuperseded.error', null, 'Viewport request superseded'));
        }
      };
      const references=new Map();
      const r=request.region,nativeCopy=level===1&&request.width===r.width&&request.height===r.height;
      const rect = async (stage, box) => {
        check();
        const result = {width:box.width, height:box.height, data:new Float32Array(box.width * box.height * 4)};
        const first=Math.floor(box.x/tileSize),last=Math.floor((box.x+box.width-1)/tileSize);
        const bottom=Math.floor((box.y+box.height-1)/tileSize);
        for(let ty=Math.floor(box.y/tileSize);ty<=bottom;ty++){
          for(let tx=first;tx<=last;tx++){
            const frame = await tile(stage, tx, ty), x = Math.max(box.x, tx * tileSize), y = Math.max(box.y, ty * tileSize);
            if(stage===settings.length)stats.finalTiles++;
            const endX = Math.min(box.x + box.width, tx * tileSize + frame.width), endY = Math.min(box.y + box.height, ty * tileSize + frame.height);
            for (let row = y; row < endY; row++) {
              const start = ((row - ty * tileSize) * frame.width + x - tx * tileSize) * 4;
              result.data.set(frame.data.subarray(start, start + (endX - x) * 4), ((row - box.y) * box.width + x - box.x) * 4);
            }
          }
        }
        return result;
      };
      const tile = async (stage, tx, ty) => {
        check();
        if(stage>0 && !optics[stage-1]&&!effects[stage-1]&&!settings[stage-1].crop && engine.isNeutral(settings[stage-1]))return tile(stage-1,tx,ty);
        const key = prefixes[stage] + ':' + tx + ',' + ty;
        usedKeys.add(key);
        const hit=this.cache.get(key);
        if (hit) {
          if(!prefetch)this.speculativeKeys.delete(key);
          stats.reused++; this.cache.delete(key); this.cache.set(key, hit); return hit;
        }
        const size = sizes[stage], x = tx * tileSize, y = ty * tileSize;
        const width = Math.min(tileSize, size.width - x), height = Math.min(tileSize, size.height - y);
        let output;
        if (stage === 0) {
          stats.sourceReads++;
          output = await source.readRegion({x:x * source.width / size.width, y:y * source.height / size.height,
            width:width * source.width / size.width, height:height * source.height / size.height}, width, height);
          if(plan.handle)this.#assertCurrent(plan); // Do not cache a stale asynchronous read.
          output=engine.stampSource?engine.stampSource(output,source):engine.processing.stampLegacy(output,{...engine.processing.frameColor(source),storage:output.data.BYTES_PER_ELEMENT===4?'f32':output.data.BYTES_PER_ELEMENT===2?'f16':'u8'});
        } else if(optics[stage-1]){
          const ctx=optics[stage-1],box=engine.optics.bounds(ctx,{x,y,width,height});
          const input=await rect(stage-1,box);
          output={width,height,data:new Float32Array(width*height*4)};
          for(let row=0;row<height;row++)engine.optics.row(ctx,input,output,row,x,y,box.x,box.y);
        } else {
          const inputSize = sizes[stage - 1], setting = settings[stage - 1];
          const corners = [[x,y], [x+width-1,y], [x,y+height-1], [x+width-1,y+height-1]].map(([cx,cy]) => map(cx,cy,stage));
          // Texture then clarity has a combined support radius of four samples.
          const halo = engine.halo?engine.halo(setting):(setting.texture ? 1 : 0) + (setting.clarity ? 3 : 0);
          const left = Math.max(0, Math.min(...corners.map(p => p.x)) - halo), top = Math.max(0, Math.min(...corners.map(p => p.y)) - halo);
          const right = Math.min(inputSize.width, Math.max(...corners.map(p => p.x)) + halo + 1), bottom = Math.min(inputSize.height, Math.max(...corners.map(p => p.y)) + halo + 1);
          output = {width, height, data:new Float32Array(width * height * 4)};
          if (right > left && bottom > top) {
            const input = await rect(stage - 1, {x:left,y:top,width:right-left,height:bottom-top});
            const {effects:omit,filmStock,filmOpacity,filmGrain,...base}=setting;
            const colored = engine.render(input, [{...base,masks:[],maskScope:false,crop:null}]);
            const pins=engine.pins?.(setting.masks);
            if(pins?.length&&!references.has(stage)){
              const refs=new Map();
              for(const pin of pins){
                const pos=engine.pinPoint(pin,maskSpaces[stage-1],inputSize);
                const sample=await rect(stage-1,{...pos,width:1,height:1});
                refs.set(pin,engine.pinLab(sample.data,0));
              }
              references.set(stage,refs);
            }
            const refs=references.get(stage);
            if(engine.nativeGrid&&!setting.crop&&!setting.maskScope&&!setting.masks?.length){
              // An unmasked spatial tile only needs the center of its halo.
              for(let row=0;row<height;row++){
                const start=((y+row-top)*input.width+x-left)*4;
                output.data.set(colored.data.subarray(start,start+width*4),row*width*4);
              }
            }else{
              const ct = cropTransforms[stage - 1];
              const inW = inputSize.width, inH = inputSize.height, aspect = inW / inH;
              const maskSpace = maskSpaces[stage - 1], masks = setting.masks || [];
              const emptyScope = setting.maskScope && !masks.length;
              const fxStage = !engine.nativeGrid ? effects[stage - 1] : null;
              const inpW = input.width, inpData = input.data, colData = colored.data, outData = output.data;
              const sampleCtx = refs ? {refs, lab: null} : null;
              for (let row = 0; row < height; row++) {
                const gy = y + row, rowOutBase = row * width;
                const py = ct ? (ct.cy0 + (gy + .5) / ct.outH * ct.ch - .5 - ct.offY) * ct.inH : 0;
                for (let col = 0; col < width; col++) {
                  let sx, sy;
                  if (ct) {
                    const px = (ct.cx0 + (x + col + .5) / ct.outW * ct.cw - .5 - ct.offX) * ct.inW;
                    sx = Math.floor((ct.cosOverScale * px + ct.sinOverScale * py) * ct.flipX + ct.halfInW);
                    sy = Math.floor(ct.negSinOverScale * px + ct.cosOverScale * py + ct.halfInH);
                  } else {
                    sx = x + col; sy = gy;
                  }
                  if (sx < 0 || sy < 0 || sx >= inW || sy >= inH) continue;
                  const i = ((sy - top) * inpW + sx - left) * 4, out = (rowOutBase + col) * 4;
                  if (sampleCtx) sampleCtx.lab = engine.pinLab(inpData, i);
                  const alpha = emptyScope ? 0 : engine.maskAlpha(masks, (sx + .5) / inW, (sy + .5) / inH, aspect, maskSpace, sampleCtx);
                  if (alpha === 1) {
                    outData[out] = colData[i]; outData[out + 1] = colData[i + 1]; outData[out + 2] = colData[i + 2];
                  } else {
                    outData[out] = inpData[i] + (colData[i] - inpData[i]) * alpha;
                    outData[out + 1] = inpData[i + 1] + (colData[i + 1] - inpData[i + 1]) * alpha;
                    outData[out + 2] = inpData[i + 2] + (colData[i + 2] - inpData[i + 2]) * alpha;
                  }
                  outData[out + 3] = inpData[i + 3];
                  if (fxStage) engine.fx.pixel(fxStage, outData, out, x + col, gy);
                }
              }
            }
          }
          // Scene post runs on the entire cropped grid. Transparent sites can
          // contribute RGB to a subsequent spatial filter, even on empty tiles.
          if(engine.nativeGrid&&effects[stage-1]){
            for(let row=0;row<height;row++)for(let col=0;col<width;col++)
              engine.fx.pixel(effects[stage-1],output.data,(row*width+col)*4,x+col,y+row);
          }
        }
        stats.computed++; check();
        if(!(singleUse&&stage===settings.length||pointInput&&stage===0))
          this.remember(key, output, protectedKeys, cacheLimit, prefetch);
        // Let a newer input cancel between tiles, including neutral edits.
        if (performance.now() - lastYield >= 8) { await new Promise(resolve => setTimeout(resolve, 0)); lastYield = performance.now(); }
        check();
        return output;
      };
      const outputSize = sizes.at(-1);
      const box = {x:Math.max(0, Math.floor(r.x / native.width * outputSize.width)), y:Math.max(0, Math.floor(r.y / native.height * outputSize.height))};
      box.width = Math.min(outputSize.width - box.x, Math.ceil((r.x+r.width) / native.width * outputSize.width) - box.x);
      box.height = Math.min(outputSize.height - box.y, Math.ceil((r.y+r.height) / native.height * outputSize.height) - box.y);
      if(prefetch) {
        const margin=request.prefetchRegion;
        let prepared=0,limited=false;
        if(margin) {
          const startX=Math.max(0,Math.floor(margin.x/native.width*outputSize.width/tileSize));
          const endX=Math.min(Math.ceil(outputSize.width/tileSize)-1,Math.ceil((margin.x+margin.width)/native.width*outputSize.width/tileSize)-1);
          // Classify neighbours with integer tolerance without changing sample footprints.
          const visibleLeft=Math.floor((r.x/native.width*outputSize.width+1e-8)/tileSize);
          const visibleRight=Math.floor((Math.ceil((r.x+r.width)/native.width*outputSize.width-1e-8)-1)/tileSize);
          const top=Math.floor((r.y/native.height*outputSize.height+1e-8)/tileSize);
          const bottom=Math.floor((Math.ceil((r.y+r.height)/native.height*outputSize.height-1e-8)-1)/tileSize),candidates=[];
          for(let tx=startX;tx<=endX;tx++)if(tx<visibleLeft||tx>visibleRight)for(let ty=top;ty<=bottom;ty++)candidates.push({tx,ty,distance:Math.min(Math.abs(tx-visibleLeft),Math.abs(tx-visibleRight))});
          candidates.sort((a,b)=>a.distance-b.distance||Math.abs(a.ty-(top+bottom)/2)-Math.abs(b.ty-(top+bottom)/2)||a.tx-b.tx);
          let stage=settings.length;
          while(stage>0&&!optics[stage-1]&&!effects[stage-1]&&!settings[stage-1].crop&&engine.isNeutral(settings[stage-1]))stage--;
          const activeStages=1+settings.filter(setting=>setting.crop||!engine.isNeutral(setting)).length;
          for(const {tx,ty}of candidates) {
            check();
            const key=prefixes[stage]+':'+tx+','+ty;
            if(!this.cache.has(key)) {
              const pinnedBytes=bytesFor(protectedKeys);
              // Leave room for dependencies; speculation cannot evict visible work.
              if(cacheLimit-pinnedBytes<tileSize*tileSize*16*activeStages){limited=true;break;}
            }
            await tile(settings.length,tx,ty);
            if(!this.cache.has(key)){limited=true;break;}
            protectedKeys.add(key);prepared++;
          }
          stats.requestedTiles=candidates.length;
        }
        return {stats:{...stats,preparedTiles:prepared,limited,visibleBytes,protectedBytes,speculativeBytes:bytesFor(this.speculativeKeys),speculativeBudget:16*1024*1024,cacheBytes:this.bytes,cacheBudget:this.budget,level,elapsedMs:performance.now()-started}};
      }
      if (nativeCopy) {
        // rect walks tile intersections and copies their complete row spans.
        // Use it directly as the result so an evicted halo is never rebuilt
        // just to copy the next scanline of the same final tile.
        const result = await rect(settings.length,r);
        check();
        if(plan.handle)this.#assertCurrent(plan);
        else this.visibleKeys=usedKeys;
        return {...result,stats:{...stats,cacheBytes:this.bytes,cacheBudget:this.budget,level,elapsedMs:performance.now()-started}};
      }
      // Resizing retains the original per-sample accumulation order.
      const result = {width:request.width, height:request.height, data:new Float32Array(request.width * request.height * 4)};
      if(engine.nativeGrid){
        // Walk each final tile once. For a footprint split by a vertical
        // tile edge, save only its left columns. Accumulate the entire row
        // together when its right edge arrives. This preserves the original
        // y-then-x summation and every Float32Array rounding at the seams.
        const xAt=i=>(r.x+i*r.width/result.width)/native.width*outputSize.width;
        const yAt=i=>(r.y+i*r.height/result.height)/native.height*outputSize.height;
        const stride=Math.min(box.width,Math.ceil(r.width/result.width)+2);
        const carry=new Float32Array(stride*Math.min(box.height,tileSize)*4);
        let firstY=0;
        for(let ty=Math.floor(box.y/tileSize);ty*tileSize<box.y+box.height;ty++){
          const top=Math.max(ty*tileSize,box.y),bottom=Math.min((ty+1)*tileSize,box.y+box.height);
          while(firstY<result.height&&yAt(firstY+1)<=top)firstY++;
          let lastY=firstY;
          while(lastY<result.height&&yAt(lastY)<bottom)lastY++;
          let firstX=0;
          for(let tx=Math.floor(box.x/tileSize);tx*tileSize<box.x+box.width;tx++){
            const frame=await tile(settings.length,tx,ty),left=tx*tileSize,right=left+frame.width;
            stats.finalTiles++;
            let lastX=firstX;
            while(lastX<result.width&&Math.min(outputSize.width,Math.ceil(xAt(lastX+1)))<=right)lastX++;
            for(let oy=firstY;oy<lastY;oy++){
              check();
              const startY=yAt(oy),endY=yAt(oy+1);
              const sy=Math.max(top,Math.floor(startY)),ey=Math.min(bottom,Math.ceil(endY));
              for(let ox=firstX;ox<lastX;ox++){
                const startX=xAt(ox),endX=xAt(ox+1),area=(endX-startX)*(endY-startY);
                const sx=Math.floor(startX),ex=Math.min(outputSize.width,Math.ceil(endX)),out=(oy*result.width+ox)*4;
                for(let yy=sy;yy<ey;yy++)for(let xx=sx;xx<ex;xx++){
                  const weight=(Math.min(endX,xx+1)-Math.max(startX,xx))*(Math.min(endY,yy+1)-Math.max(startY,yy))/area;
                  const pixels=xx<left?carry:frame.data;
                  const at=4*(xx<left?(yy-top)*stride+xx-sx:(yy-ty*tileSize)*frame.width+xx-left);
                  for(let c=0;c<4;c++)result.data[out+c]+=pixels[at+c]*weight;
                }
                // A footprint can span tile rows. Clamp only its final f32 alpha.
                if(endY<=bottom||bottom===box.y+box.height)
                  result.data[out+3]=Math.max(0,Math.min(1,result.data[out+3]));
              }
            }
            firstX=lastX;
            if(firstX<result.width){
              const start=Math.floor(xAt(firstX)),col=Math.max(start,left);
              if(col<right)for(let y=top;y<bottom;y++){
                const at=((y-ty*tileSize)*frame.width+col-left)*4;
                carry.set(frame.data.subarray(at,at+(right-col)*4),((y-top)*stride+col-start)*4);
              }
            }
          }
        }
        check();this.visibleKeys=usedKeys;
        return {...result,stats:{...stats,cacheBytes:this.bytes,cacheBudget:this.budget,level,elapsedMs:performance.now()-started}};
      }
      for (let oy = 0; oy < result.height; oy++) {
        check();
        const startY = (r.y + oy * r.height / result.height) / native.height * outputSize.height;
        const endY = (r.y + (oy+1) * r.height / result.height) / native.height * outputSize.height;
        const sy = Math.floor(startY), ey = Math.min(outputSize.height, Math.ceil(endY));
        const stripe = await rect(settings.length, {x:box.x, y:sy, width:box.width, height:Math.max(1,ey-sy)});
        for (let ox = 0; ox < result.width; ox++) {
          const startX = (r.x + ox * r.width / result.width) / native.width * outputSize.width;
          const endX = (r.x + (ox+1) * r.width / result.width) / native.width * outputSize.width;
          const area = (endX-startX)*(endY-startY), out = (oy*result.width+ox)*4;
          for(let yy=sy;yy<ey;yy++) for(let xx=Math.floor(startX);xx<Math.min(outputSize.width,Math.ceil(endX));xx++) {
            const weight = (Math.min(endX,xx+1)-Math.max(startX,xx))*(Math.min(endY,yy+1)-Math.max(startY,yy))/area;
            const at=((yy-sy)*stripe.width+xx-box.x)*4;
            for(let c=0;c<4;c++)result.data[out+c]+=stripe.data[at+c]*weight;
          }
        }
      }
      this.visibleKeys=usedKeys;
      return {...result, stats:{...stats, cacheBytes:this.bytes, cacheBudget:this.budget, level, elapsedMs:performance.now()-started}};
    }
  }
  return {TileRenderer};
});
