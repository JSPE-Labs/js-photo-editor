(function (root) {
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const escapeUI = text => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const E = root.AdvancedColorEngine;
  const queryUI = selector => root.PanelWindows ? root.PanelWindows.query(selector) : document.querySelector(selector);
  const NS = 'http://www.w3.org/2000/svg';
  const sceneChannels=()=>[['master',t('curves.master.label', null, 'RGB 전체'),'white'],['r','R','r'],['g','G','g'],['b','B','b'],['luma',t('curves.luma.label', null, '밝기'),'white']];
  const cropDefaults = { x: 0, y: 0, w: 1, h: 1, rotation: 0, ratio: 'free' };
  function cropAspect(crop, aspect) {
    if (!(crop.locked ?? (crop.ratio !== 'free'))) return null;
    if (crop.lockRatio > 0) return crop.lockRatio / aspect;
    let desired = crop.ratio === 'original' ? aspect : Number(crop.ratio);
    if (crop.portrait && desired > 1) desired = 1 / desired;
    return desired > 0 ? desired / aspect : crop.w / crop.h;
  }
  const cropAngle = angle => ((angle + 180) % 360 + 360) % 360 - 180;
  function cropDragRect(start, handle, dx, dy, aspect) {
    const clamp=(v,min,max)=>Math.max(min,Math.min(max,v)),result={...start};
    if(handle==='move'){result.x=clamp(start.x+dx,0,1-start.w);result.y=clamp(start.y+dy,0,1-start.h);return result;}
    const west=handle.includes('w'),east=handle.includes('e'),north=handle.includes('n'),south=handle.includes('s');
    const ratio=cropAspect(start,aspect);
    if(!ratio){const left=west?clamp(start.x+dx,0,start.x+start.w-.05):start.x,top=north?clamp(start.y+dy,0,start.y+start.h-.05):start.y,right=east?clamp(start.x+start.w+dx,left+.05,1):start.x+start.w,bottom=south?clamp(start.y+start.h+dy,top+.05,1):start.y+start.h;return {...result,x:left,y:top,w:right-left,h:bottom-top};}
    const anchorX=west?start.x+start.w:start.x,anchorY=north?start.y+start.h:start.y,cx=start.x+start.w/2,cy=start.y+start.h/2;
    let width,maxWidth;
    if((west||east)&&(north||south)){
      width=Math.abs(dx)>=Math.abs(dy*ratio)?start.w+(west?-dx:dx):(start.h+(north?-dy:dy))*ratio;
      maxWidth=Math.min(west?anchorX:1-anchorX,(north?anchorY:1-anchorY)*ratio);
    }else if(west||east){width=start.w+(west?-dx:dx);maxWidth=Math.min(west?anchorX:1-anchorX,2*Math.min(cy,1-cy)*ratio);}
    else{width=(start.h+(north?-dy:dy))*ratio;maxWidth=Math.min((north?anchorY:1-anchorY)*ratio,2*Math.min(cx,1-cx));}
    result.w=clamp(width,Math.min(maxWidth,Math.max(.05,.05*ratio)),maxWidth);result.h=result.w/ratio;
    result.x=west?anchorX-result.w:east?anchorX:cx-result.w/2;result.y=north?anchorY-result.h:south?anchorY:cy-result.h/2;
    return result;
  }
  const advanced = () => [
    ['hh', t('curves.hh.title', null, 'Hue → Hue'), 'h'], ['hs', t('curves.hs.title', null, 'Hue → Saturation'), 'h'], ['hl', t('curves.hl.title', null, 'Hue → Luminance'), 'h'],
    ['ls', t('curves.ls.title', null, 'Luminance → Saturation'), 'l'], ['ss', t('curves.ss.title', null, 'Saturation → Saturation'), 's'], ['sl', t('curves.sl.title', null, 'Saturation → Luminance'), 's'],
  ];
  const colors = { white: '#ddd', master: '#ddd', r: '#d76666', g: '#70b58a', b: '#719bd2', h: '#a7a7a7', s: '#aaa', l: '#aaa' };
  const scopeRGB = { white: [221,221,221], r: [215,102,102], g: [112,181,138], b: [113,155,210] };
  function scopeRaster(width, height, fill) {
    const canvas = root.document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d'), pixels = context.createImageData(width, height); fill(pixels.data); context.putImageData(pixels, 0, 0);
    return canvas;
  }
  function strokeScopeGrid(context, dpr, path) {
    context.beginPath(); path();
    context.strokeStyle = '#090909'; context.globalAlpha = .5; context.lineWidth = 3 / dpr; context.stroke();
    context.strokeStyle = '#929292'; context.globalAlpha = .62; context.lineWidth = 1 / dpr; context.stroke();
    context.globalAlpha = 1;
  }
  function histogramProfiles(series) {
    const smoothed = series.map(values => {
      const last = values.length - 1;
      // Keep the display kernel radius at two 8-bit code steps as the chart grows.
      const spread = Math.max(2, Math.ceil(2 * last / 255));
      return Array.from(values, (_, i) => {
        let sum = 0;
        for (let d = -spread; d <= spread; d++) {
          // Reflect at the endpoints; clamping duplicates black/white peaks as the kernel grows.
          const reflected = Math.abs(i + d) % (2 * last), at = reflected > last ? 2 * last - reflected : reflected;
          sum += values[at] * (spread + 1 - Math.abs(d));
        }
        return sum / (spread + 1) ** 2;
      });
    });
    const maximum = Math.max(0, ...smoothed.flat());
    const profiles = smoothed.map(values => values.map(value => E.histogramHeight(value, maximum)));
    const envelope = profiles[0].map((_, i) => Math.max(...profiles.map(values => values[i])));
    const heightAt = (value, gain) => gain * value / (1 + gain * value);
    const areaAt = gain => envelope.reduce((sum, value, i) => sum + heightAt(value, gain) * (i === 0 || i === envelope.length - 1 ? .5 : 1), 0) / Math.max(1, envelope.length - 1);
    // Keep real empty ranges and a 5% headroom when a narrow distribution cannot fill half.
    let low = 0, high = 19;
    if (areaAt(high) > .5) for (let i = 0; i < 48; i++) {
      const mid = (low + high) / 2;
      if (areaAt(mid) < .5) low = mid; else high = mid;
    }
    return profiles.map(values => values.map(value => heightAt(value, high)));
  }
  function histogramPath(values, width, height, pad = 0, profile) {
    if (!values) return '';
    const heights = profile || histogramProfiles([values])[0], last = heights.length - 1;
    return `M${pad},${height - pad}` + heights.map((value, i) => `L${pad + i / Math.max(1, last) * (width - pad * 2)},${height - pad - value * (height - pad * 2)}`).join('') + `L${width - pad},${height - pad}Z`;
  }
  const editingGestures = new Set();
  function bindPointer(element, enabled, begin, end) {
    element.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !enabled()) return;
      event.preventDefault();
      if(!element.hasAttribute('tabindex'))element.setAttribute('tabindex','-1');
      element.focus({preventScroll:true});
      element.setPointerCapture(event.pointerId);
      const move = begin(event);
      const onMove = moveEvent => { if (moveEvent?.pointerId !== undefined && moveEvent.pointerId !== event.pointerId) return; move(moveEvent); };
      let finished = false;
      const finish = endEvent => { if (finished) return; if (endEvent?.pointerId !== undefined && endEvent.pointerId !== event.pointerId) return; finished = true; editingGestures.delete(finish); element.removeEventListener('pointermove', onMove); element.removeEventListener('pointerup', finish); element.removeEventListener('pointercancel', finish); element.removeEventListener('lostpointercapture', finish); if(element.hasPointerCapture(event.pointerId))element.releasePointerCapture(event.pointerId); end?.(endEvent, event.pointerId); };
      editingGestures.add(finish);
      element.addEventListener('pointermove', onMove); element.addEventListener('pointerup', finish); element.addEventListener('pointercancel', finish);
      element.addEventListener('lostpointercapture',finish);
      move(event);
    });
  }
  // Keep edits synchronous with pointer samples. Only the disk and numeric
  // presentation are coalesced, on the window that currently owns the disk.
  function bindWheelPointer(disk,enabled,edit,sync){
    let owner,events,observer,bounds,raf,lastFields,dirty,active;
    const resetBounds=()=>{bounds=null;};
    function disconnect(){
      events?.abort();observer?.disconnect();
      if(raf!=null)owner.cancelAnimationFrame(raf);
      raf=null;
    }
    function watch(){
      disconnect();resetBounds();
      owner=disk.ownerDocument.defaultView;
      events=new owner.AbortController();
      const options={signal:events.signal,capture:true,passive:true};
      for(const target of [owner,owner.visualViewport]){
        target?.addEventListener('resize',resetBounds,options);
        target?.addEventListener('scroll',resetBounds,options);
      }
      observer=new owner.ResizeObserver(resetBounds);
      for(const el of [disk,disk.parentElement,disk.closest('.wheel-editor')])if(el)observer.observe(el);
      disk.ownerDocument.addEventListener('focusin',flush,options);
    }
    function flush(){
      if(raf!=null)owner.cancelAnimationFrame(raf);
      raf=null;dirty=false;
      if(disk.isConnected)sync(true);
    }
    function paint(time){
      raf=null;
      if(!active||!disk.isConnected)return;
      if(owner!==disk.ownerDocument.defaultView)watch();
      const fields=time-lastFields>=80;
      if(dirty||fields)sync(fields);
      dirty=false;
      if(fields)lastFields=time;
      else raf=owner.requestAnimationFrame(paint);
    }
    function queue(){
      if(!active){flush();return;}
      dirty=true;
      if(raf==null)raf=owner.requestAnimationFrame(paint);
    }
    bindPointer(disk,enabled,downEvent=>{
      active=true;lastFields=-Infinity;watch();
      let snap2D=null,prevRawX=0,prevRawY=0,prevWidth=0,downHandled=false;
      const helper=root.DragSnapHelper;
      const captureR=helper?.DEFAULTS?.captureRadius??4;
      return event=>{
        if(owner!==disk.ownerDocument.defaultView)watch();
        bounds ||= disk.getBoundingClientRect();
        if(!bounds.width||!bounds.height)return;
        const maxRadius=bounds.width*0.45;
        const rawX=event.clientX-bounds.left-bounds.width/2,rawY=event.clientY-bounds.top-bounds.height/2;
        const ts=Number.isFinite(event.timeStamp)&&event.timeStamp>0?event.timeStamp:(owner?.performance?.now?.()??performance.now());
        if(!downHandled||event===downEvent){
          downHandled=true;prevWidth=bounds.width;
          const initDist=Math.hypot(rawX,rawY);
          const initX=initDist<=captureR?0:rawX,initY=initDist<=captureR?0:rawY;
          prevRawX=initX;prevRawY=initY;
          if(helper?.createZeroSnap2D){
            snap2D=helper.createZeroSnap2D({initialX:initX,initialY:initY,maxRadius,timestamp:ts});
            Promise.resolve(edit(snap2D.x,snap2D.y,Math.hypot(snap2D.x,snap2D.y),bounds.width)).then(queue);
          }else{
            Promise.resolve(edit(initX,initY,Math.hypot(initX,initY),bounds.width)).then(queue);
          }
          return;
        }
        if(prevWidth>0&&bounds.width!==prevWidth){
          const scale=bounds.width/prevWidth;
          prevRawX*=scale;prevRawY*=scale;
          snap2D?.rebaseRadius?.(maxRadius,scale);
          prevWidth=bounds.width;
        }
        const ddx=rawX-prevRawX,ddy=rawY-prevRawY;
        prevRawX=rawX;prevRawY=rawY;
        if(snap2D){
          const out=snap2D.step(ddx,ddy,ts);
          Promise.resolve(edit(out.x,out.y,Math.hypot(out.x,out.y),bounds.width)).then(queue);
        }else{
          Promise.resolve(edit(rawX,rawY,Math.hypot(rawX,rawY),bounds.width)).then(queue);
        }
      };
    },()=>{active=false;disconnect();flush();});
  }
  const sliderDocuments = new WeakMap();
  let sliderResizeObserver;
  function sliderValue(position, min, max, exposure) {
    position = Math.max(0, Math.min(1, position));
    if (!exposure) return min + (max - min) * position;
    const t = position * 2 - 1;
    return min + (max - min) * (.45 * t + .55 * t * Math.abs(t) + 1) / 2;
  }
  function sliderPosition(value, min, max, exposure) {
    const target = Math.max(0, Math.min(1, (value - min) / (max - min)));
    if (!exposure || target === 0 || target === 1 || target === .5) return target;
    // Rationalized quadratic inverse avoids cancellation near the center.
    const y = 2 * target - 1;
    return .5 + y / (.45 + Math.sqrt(.45 ** 2 + 4 * .55 * Math.abs(y)));
  }
  const sliderLayoutCache = new WeakMap();
  function sliderThumbSize(input) {
    return parseFloat(input.ownerDocument.defaultView.getComputedStyle(input).getPropertyValue('--range-thumb-size')) || 8;
  }
  function refreshSlider(input, boundsHint = null) {
    const dpr=input.ownerDocument.defaultView.devicePixelRatio||1,scale=root.UIScale?.factor||1;
    let cache = sliderLayoutCache.get(input);
    if (!cache) { cache = { width: 0, thumb: 0, dpr: 0, scale: 0, trackHeight: '', offset: '', valueText: '' }; sliderLayoutCache.set(input, cache); }
    const trackHeight = Math.max(1,Math.round(2*scale*dpr))/dpr+'px';
    if (cache.trackHeight !== trackHeight) {
      cache.trackHeight = trackHeight;
      input.style.setProperty('--range-track-height', trackHeight);
    }
    if (input.dataset.setting !== 'exposure') return;
    let width = boundsHint?.width > 0 ? boundsHint.width : cache.width;
    let thumb = boundsHint?.thumb > 0 ? boundsHint.thumb : cache.thumb;
    if (!(width > 0 && thumb > 0 && cache.dpr === dpr && cache.scale === scale)) {
      width = boundsHint?.width > 0 ? boundsHint.width : input.getBoundingClientRect().width;
      thumb = boundsHint?.thumb > 0 ? boundsHint.thumb : sliderThumbSize(input);
      if (width > 0) { cache.width = width; cache.thumb = thumb; cache.dpr = dpr; cache.scale = scale; }
    }
    const min = Number(input.min), max = Number(input.max), value = Number(input.value);
    const offset = (sliderPosition(value,min,max,true) - (value-min)/(max-min)) * Math.max(0, width - thumb);
    const offsetStr = `${offset}px`;
    if (cache.offset !== offsetStr) {
      cache.offset = offsetStr;
      input.style.setProperty('--range-thumb-offset', offsetStr);
    }
    const valueText = `${Number(value.toFixed(6))} EV`;
    if (cache.valueText !== valueText) {
      cache.valueText = valueText;
      input.setAttribute('aria-valuetext', valueText);
    }
  }
  function configureSlider(input) {
    if (!input.dataset.normalStep) input.dataset.normalStep = String(Number(input.step) || 1);
    input.dataset.fineStep = String(Number(input.dataset.normalStep) / 4); input.step = 'any';
    if (!input.dataset.sliderObserved && root.ResizeObserver) {
      if (!sliderResizeObserver) sliderResizeObserver = new root.ResizeObserver(entries => {
        for (const entry of entries) {
          if (entry.target.isConnected) {
            const cache = sliderLayoutCache.get(entry.target);
            if (cache) { cache.width = entry.contentRect?.width || 0; cache.thumb = 0; }
            refreshSlider(entry.target);
          } else sliderResizeObserver.unobserve(entry.target);
        }
      });
      sliderResizeObserver.observe(input); input.dataset.sliderObserved = 'true';
    }
    refreshSlider(input);
  }
  const numericDocuments=new WeakMap();
  function installNumericInputs(doc,boundary){
    if(numericDocuments.has(doc)){const entry=numericDocuments.get(doc);if(boundary)entry.boundary=boundary;return entry.cleanup;}
    const view=doc.defaultView,events=new view.AbortController(),signal=events.signal,entry={boundary};let active=null,timer=null;
    const style=doc.createElement('style');style.dataset.numericUi='true';style.textContent=`input[type=number]{appearance:textfield;-moz-appearance:textfield}input[type=number]::-webkit-inner-spin-button,input[type=number]::-webkit-outer-spin-button{appearance:none;-webkit-appearance:none;margin:0}:root button:is(.ui-reset,.value-reset,.group-reset,.settings-reset,.shortcut-default,.curve-reset,[data-source-wb-action=reset]){border:0;border-radius:0;background:transparent;color:#aaa;padding:0 2px;font-family:var(--editor-control-font-family,system-ui);font-size:var(--editor-control-font-size,10px);font-weight:var(--editor-control-font-weight,400);line-height:var(--editor-control-line-height,normal);cursor:pointer}:root button:is(.ui-reset,.value-reset,.group-reset,.settings-reset,.shortcut-default,.curve-reset,[data-source-wb-action=reset]):hover:not(:disabled){background:transparent;color:#eee}:root button:is(.ui-reset,.value-reset,.group-reset,.settings-reset,.shortcut-default,.curve-reset,[data-source-wb-action=reset]):focus-visible{outline:1px solid #aaa;outline-offset:2px}:root button:is(.ui-reset,.value-reset,.group-reset,.settings-reset,.shortcut-default,.curve-reset,[data-source-wb-action=reset]):disabled{opacity:.35;cursor:default}`;doc.head.append(style);
    doc.addEventListener('keydown',event=>{
      const input=eligible(event.target);
      if(input&&event.key==='Enter'&&!event.isComposing){
        event.preventDefault();input.blur();entry.boundary?.();
      }
    },{signal});
    const eligible=target=>target?.matches?.('input[type=number],input[data-numeric=true]')&&!target.disabled&&!target.readOnly&&!target.matches(':disabled')&&target.getAttribute('aria-disabled')!=='true'?target:null;
    const read=input=>typeof input.numericValueProvider==='function'?input.numericValueProvider():Number(input.value);
    const emit=(input,type)=>input.dispatchEvent(new view.Event(type,{bubbles:true}));
    const finish=cancel=>{if(!active)return;clearTimeout(timer);const s=active;active=null;if(s.started){if(s.input.isConnected&&eligible(s.input)){s.input.value=String(cancel?s.before:s.value);if(cancel)emit(s.input,'input');emit(s.input,'change');s.input.numericFormat?.();}delete s.input.dataset.numericGesture;entry.boundary?.();}};
    doc.addEventListener('wheel',event=>{
      const input=eligible(event.target);
      if(doc.querySelector('.app-settings[open]')&&!event.target.closest('.app-settings')&&event.target.matches('input[type=range],input[type=number],input[data-numeric=true]')){
        event.stopImmediatePropagation();
        if(event.target===doc.activeElement)event.preventDefault();
        return;
      }
      if(!input||input!==doc.activeElement||event.ctrlKey||event.metaKey||event.altKey)return;
      const delta=event.deltaY||(event.shiftKey?event.deltaX:0);if(!delta||Math.abs(event.deltaX)>Math.abs(delta)&&!event.shiftKey)return;
      if(!input.value.trim()||!Number.isFinite(Number(input.value)))return;
      const value=read(input);if(!Number.isFinite(value))return;
      const step=Number(input.dataset.numberStep||input.getAttribute('step'))>0?Number(input.dataset.numberStep||input.getAttribute('step')):1,min=input.getAttribute('min')!==null&&input.min!==''?Number(input.min):-Infinity,max=input.getAttribute('max')!==null&&input.max!==''?Number(input.max):Infinity;
      if(delta<0&&value>=max||delta>0&&value<=min){finish(false);return;}
      if(active?.input!==input){finish(false);active={input,before:value,value,remainder:0,started:false};}
      const factor=event.deltaMode===1?1/3:event.deltaMode===2?1:1/100;active.remainder-=delta*factor;
      const steps=Math.trunc(active.remainder+Math.sign(active.remainder)*1e-9);event.preventDefault();event.stopPropagation();clearTimeout(timer);
      if(steps){active.remainder-=steps;const next=Math.max(min,Math.min(max,active.value+steps*step*(event.shiftKey?v5Prefs.shiftSensitivity:1)));if(next!==active.value){if(!active.started){entry.boundary?.();active.started=true;input.dataset.numericGesture='true';}active.value=next;input.value=String(next);emit(input,'input');}}
      timer=view.setTimeout(()=>finish(false),240);
    },{capture:true,passive:false,signal});
    doc.addEventListener('keydown',event=>{if(event.key==='Escape'&&active?.started&&(active.input===doc.activeElement||active.input.matches(':hover'))){event.preventDefault();event.stopPropagation();finish(true);}},{capture:true,signal});
    doc.addEventListener('pointerdown',event=>{if(active&&event.target!==active.input)finish(false);},{capture:true,signal});
    doc.addEventListener('focusout',event=>{if(active?.input===event.target)finish(false);},{capture:true,signal});
    entry.cleanup=()=>{finish(false);clearTimeout(timer);events.abort();style.remove();numericDocuments.delete(doc);};numericDocuments.set(doc,entry);return entry.cleanup;
  }
  function installSliderInputs(doc,controller) {
    const boundary = controller.numericGestureBoundary;
    const numericCleanup=installNumericInputs(doc,boundary);
    if (sliderDocuments.has(doc)) return sliderDocuments.get(doc);
    const events = new doc.defaultView.AbortController(), signal = events.signal, finishers = new Set();
    const rangeGestures=new WeakMap();
    const range = event => event.target?.matches?.('input[type="range"]:not([name="uiScale"],[name="hdrPeakStops"])') && !event.target.disabled ? event.target : null;
    const formatVal = (input, value) => String(Number(Math.max(Number(input.min || 0),Math.min(Number(input.max || 100),value)).toFixed(8)));
    const set = (input,value) => {
      input.value = formatVal(input, value);
      input.dispatchEvent(new Event('input',{bubbles:true}));
    };
    doc.addEventListener('input', event => {
      const input=range(event);
      if(input){const g=rangeGestures.get(input);controller.analysisInput?.(input,undefined,g);refreshSlider(input,g);}
    },{capture:true,signal});
    doc.addEventListener('change', event => controller.analysisCommit?.(event.target),{capture:true,signal});
    // Curves and wheel disks use pointer capture directly instead of a range.
    const chartTarget = event => event.target.closest?.('.editable-curve,.wheel-disk');
    doc.addEventListener('pointerdown', event => {
      const chart=chartTarget(event);
      if(chart && event.button===0)controller.analysisInput?.(chart,event.pointerId);
    },{capture:true,signal});
    doc.addEventListener('pointermove', event => {
      const chart=chartTarget(event);
      if(chart?.hasPointerCapture(event.pointerId))controller.analysisInput?.(chart,event.pointerId);
    },{capture:true,signal});
    for(const type of ['pointerup','pointercancel','lostpointercapture'])doc.addEventListener(type, event => {
      controller.analysisCommit?.(chartTarget(event) || event.target,event.pointerId);
    },{capture:true,signal});
    // Touch range dragging has its own native default after pointerdown.
    // Keep the shared pointer mapping as the sole source of values.
    doc.addEventListener('touchstart', event => { if(range(event)) event.preventDefault(); },{capture:true,passive:false,signal});
    doc.addEventListener('pointerdown', event => {
      const input=range(event); if(!input || event.button!==0)return;
      rangeGestures.get(input)?.finish?.({type:'cancel-external'});
      event.preventDefault(); configureSlider(input); input.focus({preventScroll:true});
      const min=Number(input.min || 0),max=Number(input.max || 100),exposure=input.dataset.setting==='exposure';
      const view=doc.defaultView;
      const gestureState={width:0,thumb:0,pendingValue:null,pointerId:event.pointerId,ownerToken:controller.getEditingKey?.() ?? null,finish:null};
      let layoutDirty=false;
      const markLayoutDirty=()=>{layoutDirty=true;};
      const resizeObs=view?.ResizeObserver ? new view.ResizeObserver(markLayoutDirty) : (root.ResizeObserver ? new root.ResizeObserver(markLayoutDirty) : null);
      resizeObs?.observe(input);
      view?.addEventListener('resize',markLayoutDirty,{passive:true});
      const measureTrack=()=>{
        const b=input.getBoundingClientRect(),th=sliderThumbSize(input);
        gestureState.width=b.width;gestureState.thumb=th;layoutDirty=false;
        return {bounds:b,thumb:th,width:Math.max(1,b.width-th)};
      };
      let {bounds,thumb,width}=measureTrack();
      rangeGestures.set(input,gestureState);
      let position=sliderPosition(Number(input.value),min,max,exposure),lastX=event.clientX;
      let lastCommittedValue=input.value,hadCommit=false;
      const rawDefault=input.dataset.defaultValue;
      const v0=rawDefault!==undefined&&rawDefault!==''&&Number.isFinite(Number(rawDefault))?Number(rawDefault):(min<=0&&max>=0?0:null);
      const hasSnap=v0!==null&&v0>=min&&v0<=max&&!!root.DragSnapHelper;
      const p0=hasSnap?sliderPosition(v0,min,max,exposure):0;
      const snap=hasSnap?root.DragSnapHelper.createZeroSnap({initialU:(position-p0)*width,minU:-p0*width,maxU:(1-p0)*width,timestamp:event.timeStamp}):null;
      const clicked=Math.max(0,Math.min(1,(event.clientX-bounds.left-thumb/2)/width));
      if(!event.shiftKey && Math.abs(clicked-position)*width>thumb){
        position=clicked;
        set(input,sliderValue(position,min,max,exposure));
        lastCommittedValue=input.value;
        position=sliderPosition(Number(input.value),min,max,exposure);
        hadCommit=true;
        snap?.reset((position-p0)*width,event.timeStamp,{minU:-p0*width,maxU:(1-p0)*width});
      }
      input.setPointerCapture(event.pointerId);
      let moveRaf=0,moveDirty=false,finished=false;
      const ownerMatches=()=>gestureState.ownerToken===null || (controller.getEditingKey?.() ?? null)===gestureState.ownerToken;
      const cancelMove=(validOwner)=>{
        if(moveRaf){view.cancelAnimationFrame(moveRaf);moveRaf=0;}
        moveDirty=false;
        gestureState.pendingValue=null;
        if(validOwner && input.value!==lastCommittedValue){
          input.value=lastCommittedValue;
          refreshSlider(input,gestureState);
        }
      };
      const flushMove=()=>{
        if(moveRaf){view.cancelAnimationFrame(moveRaf);moveRaf=0;}
        if(!moveDirty)return;
        moveDirty=false;
        const pending=gestureState.pendingValue;
        gestureState.pendingValue=null;
        if(pending===null || !ownerMatches())return;
        input.value=pending;
        lastCommittedValue=pending;
        hadCommit=true;
        input.dispatchEvent(new Event('input',{bubbles:true}));
      };
      const applyPointerDelta=at=>{
        if(layoutDirty){
          const prevW=width;
          ({bounds,thumb,width}=measureTrack());
          if(snap&&prevW>0)snap.rebaseBounds(-p0*width,(1-p0)*width,width/prevW);
        }
        const samples=typeof at.getCoalescedEvents==='function'?at.getCoalescedEvents():null;
        const list=samples&&samples.length?samples:[at];
        let snappedNeutral=false;
        for(let i=0;i<list.length;i++){
          const ev=list[i];
          const sens=ev.shiftKey ? v5Prefs.shiftSensitivity : 1;
          const dx=(ev.clientX-lastX)*sens;
          lastX=ev.clientX;
          if(snap){
            const res=snap.step(dx,ev.timeStamp);
            position=Math.max(0,Math.min(1,p0+res.u/width));
            snappedNeutral=res.snapped||res.atZero;
          }else{
            position=Math.max(0,Math.min(1,position+dx/width));
          }
        }
        const nextVal=snappedNeutral?formatVal(input,v0):formatVal(input,sliderValue(position,min,max,exposure));
        gestureState.pendingValue=nextVal;
        input.value=nextVal;
        moveDirty=true;
      };
      const move=at=>{
        if(finished)return;
        if(at.pointerId!==undefined && at.pointerId!==gestureState.pointerId)return;
        if(!ownerMatches()){finish({type:'cancel-external'});return;}
        applyPointerDelta(at);
        if(!moveRaf)moveRaf=view.requestAnimationFrame(flushMove);
      };
      const finish=endEvent=>{
        if(finished)return;
        if(endEvent && endEvent.pointerId!==undefined && endEvent.pointerId!==gestureState.pointerId && endEvent.type!=='cancel-external' && endEvent.type!=='keyboard-flush')return;
        finished=true;
        const validOwner=ownerMatches();
        if(endEvent && endEvent.type==='pointerup' && validOwner && typeof endEvent.clientX==='number' && endEvent.clientX!==lastX){
          applyPointerDelta(endEvent);
        }
        const shouldFlush=validOwner && !!endEvent && (endEvent.type==='pointerup' || endEvent.type==='lostpointercapture' || endEvent.type==='keyboard-flush');
        if(shouldFlush)flushMove();
        else cancelMove(validOwner);
        resizeObs?.disconnect();
        view?.removeEventListener('resize',markLayoutDirty);
        editingGestures.delete(finish);
        finishers.delete(finish);
        if(rangeGestures.get(input)===gestureState)rangeGestures.delete(input);
        input.removeEventListener('pointermove',move);input.removeEventListener('pointerup',finish);input.removeEventListener('pointercancel',finish);
        input.removeEventListener('lostpointercapture',finish);
        if(input.hasPointerCapture?.(gestureState.pointerId))input.releasePointerCapture(gestureState.pointerId);
        if(validOwner && (shouldFlush || hadCommit))input.dispatchEvent(new Event('change',{bubbles:true}));
      };
      gestureState.finish=finish;
      finishers.add(finish);
      editingGestures.add(finish);
      input.addEventListener('pointermove',move);input.addEventListener('pointerup',finish);input.addEventListener('pointercancel',finish);
      input.addEventListener('lostpointercapture',finish);
    },{capture:true,signal});
    doc.addEventListener('keydown', event => {
      const input=range(event),direction={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1,PageDown:-10,PageUp:10}[event.key];
      if(!input || !direction)return;
      if(event.altKey){event.preventDefault();return;}
      rangeGestures.get(input)?.finish?.({type:'keyboard-flush'});
      event.preventDefault();configureSlider(input);
      set(input,Number(input.value)+direction*Number(input.dataset.normalStep)*(event.shiftKey ? v5Prefs.shiftSensitivity : 1));
    },{capture:true,signal});
    doc.addEventListener('wheel', event => {
      const input=range(event),delta=event.deltaY||event.deltaX;
      if(!input || !event.shiftKey || !delta)return;
      rangeGestures.get(input)?.finish?.({type:'keyboard-flush'});
      event.preventDefault();event.stopPropagation();configureSlider(input);
      set(input,Number(input.value)-Math.sign(delta)*Number(input.dataset.fineStep));
    },{capture:true,passive:false,signal});
    const cleanup = () => { for (const finish of [...finishers]) finish(); numericCleanup();events.abort(); sliderDocuments.delete(doc); };
    sliderDocuments.set(doc,cleanup); return cleanup;
  }
  class AdvancedColorUI {
    clearWheelCumulative() {
      if (this.wheelRolledUpOps) this.wheelRolledUpOps.clear();
      this.wheelCumulativeStateSig = null;
      this.wheelCumulativeOwner = null;
    }
    cancelEditingGestures() { this.clearWheelCumulative(); this.flushWheelGesture(); for(const finish of [...editingGestures])finish(); }
    constructor(controller) {
      if(root.document?.addEventListener)installSliderInputs(root.document,controller);
      this.controller = controller;
      this.channel = 'master'; this.advanced = 'hh'; this.activeWheel = 'global';
      this.colorMixView = 'color'; this.colorMixBand = 'red'; this.colorMixElement = 'hue'; this.colorMixPreview = false;
      this.bottomTool = 'curves'; this.wheelLocation = 'right'; this.scopes = [{ type: 'waveform', mode: 'combined', scale: 'hybrid', units: 'percent' }]; this.skinGuide = true;
      this.frame = null; this.maskSerial = 0; this.activeBrushPointerId = null;
      this.showMaskOverlay = true;
      this.bins = Object.fromEntries(['white', 'r', 'g', 'b', 'h', 's', 'l'].map(key => [key, new Uint32Array(256)]));
      this.plots = [];
      this.histogramCache = new Map(); this.scopeCache = new WeakMap();
      this.histogramBound = new WeakSet(); this.histogramHover = null; this.histogramDrag = null; this.lastHistogramAxis = null;
      this.scopeInteraction = new WeakMap(); this.scopeFocusDocs = new WeakSet();
      this.activeScopeDrag = null; this.scopeEditRevision = 0;
      this.wheelGesture = null; this.wheelRolledUpOps = new Map(); this.wheelCumulativeStateSig = null; this.wheelCumulativeOwner = null; this.activeVectorNodeId = null; this.vectorPinSerial = 0; this.vectorGradCache = new Map();
      this.pivotContrastOpen = null;
      globalThis.JSPEi18n?.ready?.then(() => this.refreshI18n());
      globalThis.JSPEi18n?.onChange?.(() => this.refreshI18n());
    }
    refreshI18n() {
      if(!root.document)return;
      // The editor's locale listener runs renderTools(true) after this listener.
      // Keep disclosure state and any in-progress numeric draft across that render.
      const right=queryUI('.right-content');
      const panes=[right,this.workspacePane].filter(Boolean);
      const restore=panes.map(pane=>{
        const expanded=Array.from(pane.querySelectorAll('details'),el=>el.open);
        const focused=pane.ownerDocument.activeElement;
        const index=[...pane.querySelectorAll('input[type=number]')].indexOf(focused);
        const value=index<0?null:focused.value;
        return ()=>{
          pane.querySelectorAll('details').forEach((el,i)=>{if(i<expanded.length)el.open=expanded[i];});
          const input=index<0?null:pane.querySelectorAll('input[type=number]')[index];
          if(input && !focused.isConnected){input.focus({preventScroll:true});input.value=value;}
        };
      });
      if(typeof renderTools!=='function'){
        if(right?.querySelector('.color-mixer'))this.mountColor(right);
        if(this.maskHost?.isConnected)this.mountMask(this.maskHost);
        const crop=right?.querySelector('.crop-section');
        if(crop)this.mountCrop(crop);
        if(this.bottomHost)this.mountBottom(this.bottomHost);
      }
      this.scopePane?.querySelector('select')?.setAttribute('aria-label',t('scopes.first.aria', null, '첫 스코프 종류'));
      this.mainMaskLayer?.setAttribute('aria-label',t('controls.maskLayer.aria', null, '중앙 미리보기 마스크 편집'));
      if(this.cropEditor){
        this.cropEditor.setAttribute('aria-label',this.cropEditor.dataset.previewFailed?t('controls.cropError.aria', null, '자르기 미리보기를 표시할 수 없습니다.'):t('controls.cropEditor.aria', null, '중앙 이미지 자르기 편집'));
        this.cropEditor.querySelector('.crop-touch-controls').setAttribute('aria-label',t('controls.cropTools.aria', null, '자르기 도구'));
        this.cropRatioMenu.setAttribute('aria-label',t('controls.ratioMenu.aria', null, '자르기 종횡비'));
        this.cropRatioMenu.querySelector('[data-crop-ratio="free"]').textContent=t('controls.ratio.free', null, '자유');
        this.cropRatioMenu.querySelector('[data-crop-ratio="original"]').textContent=t('controls.ratio.original', null, '원본');
        this.syncCropTouchControls({...cropDefaults,...this.controller.getSettings().crop});
        this.drawCropEditor();
      }
      queueMicrotask(()=>{
        for(const apply of restore)apply();
        V5Workshop.refreshI18n();
        if(this.bottomHost)this.refreshCharts();
      });
    }
    ensureWaveformSpace(card, surface) {
      const minimum=E.waveformMinimumHeight(card.dataset.scale);
      if(surface.style)surface.style.minHeight=minimum+'px';
      if(card.style){
        const style=card.ownerDocument.defaultView.getComputedStyle(card);
        const edges=['paddingTop','paddingBottom','borderTopWidth','borderBottomWidth'].reduce((sum,key)=>sum+(parseFloat(style[key])||0),0);
        const header=card.querySelector('header');
        card.style.minHeight=(minimum+edges+(header?header.getBoundingClientRect().height:0))+'px';
      }
    }
    sourceLevels() {
      const bits=Number(this.controller.getSourceBitDepth?.());
      const bitDepth=Number.isInteger(bits)&&bits>0&&bits<=32?bits:null;
      return {bitDepth,maximum:bitDepth?2**bitDepth-1:255,analysisBitDepth:8};
    }
    attachDocument(doc) { return installSliderInputs(doc,this.controller); }
    observeChart(element) {
      if (!this.chartObserver) {
        const schedule = () => { clearTimeout(this.chartTimer); this.chartTimer = setTimeout(() => this.refreshCharts(), 80); };
        this.chartObserver = new ResizeObserver(schedule);
        root.addEventListener('resize', schedule);
      }
      this.chartObserver.observe(element);
    }
    refreshCharts() {
      this.analysisRequests = new Map();
      this.drawHistogram();
      this.plots = this.plots.filter(plot => { if (plot.svg.isConnected) return true; plot.sceneHistogramPending?.owner?.abort();plot.sceneHistogramPending=null; this.chartObserver?.unobserve(plot.svg); return false; });
      for (const plot of this.plots) this.drawPlot(plot);
      this.drawScopes();
      this.syncPivotContrastUI();
    }
    histogramFor(resolution) {
      resolution = Math.max(2, Math.min(2048, Math.ceil(resolution)));
      this.rememberAnalysis(`hist:${resolution}`, {kind:'hist', resolution, channels:'rgb-white'});
      if (!this.frame) return this.bins;
      if(!this.histogramCache.has(resolution)&&this.frame.gpuOnly){
        this.controller.refreshAnalysis?.();
        return null;
      }
      if(!this.histogramCache.has(resolution)&&this.frame.sceneAnalysis){
        const frame=this.frame;
        if(this.pendingHistogram?.frame!==frame||this.pendingHistogram.resolution!==resolution){
          const pending=this.pendingHistogram={frame,resolution};
          const stale=()=>pending!==this.pendingHistogram||this.frame!==frame||
            frame.stamp&&this.frameGate&&!this.frameGate.accepts(frame.stamp);
          root.SceneAnalysis.scan('histograms',frame,[[resolution],{channels:'rgb-white'}],stale).then(result=>{
            if(!result||stale())return;
            if(this.histogramCache.size>=4)this.histogramCache.delete(this.histogramCache.keys().next().value);
            this.histogramCache.set(resolution,result[0]);this.drawHistogram();
          }).catch(error=>{if(!stale())console.error('HDR histogram failed',error);}).finally(()=>{if(this.pendingHistogram===pending)this.pendingHistogram=null;});
        }
        return null;
      }
      if (!this.histogramCache.has(resolution)) {
        if (this.histogramCache.size >= 4) this.histogramCache.delete(this.histogramCache.keys().next().value);
        this.histogramCache.set(resolution, E.histogram(this.frame, resolution, { channels: 'rgb-white' }));
      }
      return this.histogramCache.get(resolution);
    }
    rememberAnalysis(key, request) {
      this.analysisRequests ||= new Map();
      this.analysisRequests.delete(key); this.analysisRequests.set(key, {...request, key});
      while(this.analysisRequests.size > 16) this.analysisRequests.delete(this.analysisRequests.keys().next().value);
    }
    isElementVisible(el) {
      if (!el || !el.isConnected) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return false;
      const cs = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
      return !cs || (cs.visibility !== 'hidden' && cs.display !== 'none');
    }
    analysisPlan(width) {
      // The previous pixels have been cleared on a photo switch, but the
      // visible scope geometry still belongs to the next analysis request.
      const svg = queryUI('.persistent-histogram');
      if (this.isElementVisible(svg) && svg.clientWidth > 0 && svg.clientHeight > 0) {
        const res = Math.max(2, Math.min(2048, Math.ceil(svg.clientWidth * (svg.ownerDocument.defaultView.devicePixelRatio || 1))));
        this.rememberAnalysis(`hist:${res}`, {kind:'hist', resolution:res, channels:'rgb-white'});
      } else if (this.analysisRequests) {
        for (const [k, req] of this.analysisRequests) if (req.kind === 'hist') this.analysisRequests.delete(k);
      }
      if(width>0)this.drawScopes(width,true);
      return [...(this.analysisRequests?.values() || [])];
    }
    setHistogram(bins) {
      this.bins = bins;
      this.refreshCharts();
    }
    drawHistogram() {
      const svg = queryUI('.persistent-histogram');
      if (!svg) return;
      this.tagFrame(svg,this.frame?.stamp);
      this.observeChart(svg);
      const width = svg.clientWidth, height = svg.clientHeight;
      if (!width || !height) return;
      if (this.frame?.skipped) { this.controller.refreshAnalysis?.(); return; }
      const bins = this.histogramFor(width * (svg.ownerDocument.defaultView.devicePixelRatio || 1));
      if(!bins)return;
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      svg.dataset.binCount = String(bins.white.length); svg.dataset.sourcePixels = String(this.frame ? this.frame.width * this.frame.height : 0);
      svg.dataset.scale = 'partial-log';const axis=bins.analysisAxis,label=axis?axis.label:t('scopes.histogram.reference', null, 'SDR · sRGB 표시 참조'),outside=bins.outside?t('scopes.histogram.outside', { below: ['r','g','b'].reduce((n,k)=>n+bins.outside.below[k],0), above: ['r','g','b'].reduce((n,k)=>n+bins.outside.above[k],0) }, ' · 범위 밖 RGB ↓{below} ↑{above}'):'';svg.dataset.analysisSpace=axis?.space||'srgb';svg.dataset.analysisRange=axis?'hdr':'sdr';svg.setAttribute('aria-label',t('scopes.histogram.aria', { label, outside }, '{label} · RGB와 Y 분포 · 부분 로그 빈도{outside}'));
      const channels = ['r', 'g', 'b', 'white'], profiles = histogramProfiles(channels.map(key => bins[key]));
      let zone='',markers='';
      if(axis?.ticks){
        const boundary=axis.sdrBoundaryX*width;
        zone=`<rect x="${boundary}" width="${width-boundary}" height="${height}" fill="rgba(255,255,255,0.04)"/>`;
        markers=`<line data-sdr-white x1="${boundary}" x2="${boundary}" y2="${height}" stroke="#fff" stroke-opacity=".48" shape-rendering="crispEdges"/>`;
        for(const [i,tick] of axis.ticks.entries()){
          const x=tick.x*width,edge=tick.x===1;
          // Stagger the fractional endpoint when it sits beside a whole stop.
          const compact=edge&&!Number.isInteger(tick.stop)&&i>0&&x-axis.ticks[i-1].x*width<32;
          markers+=`<line x1="${x}" x2="${x}" y1="13" y2="${height}" stroke="#fff" stroke-opacity=".2" shape-rendering="crispEdges"/>
            <text data-hdr-stop="${tick.stop}" x="${x}" dx="-2" y="${compact?22:10}" text-anchor="end" fill="#eee" font-size="10" stroke="#202020" stroke-width="2" paint-order="stroke">+${tick.stop}</text>`;
        }
      }
      this.lastHistogramAxis = axis || null;
      this.bindHistogramInteraction(svg);
      svg.innerHTML = zone+channels.map((key, i) => `<path data-channel="${key}" d="${histogramPath(bins[key], width, height, axis?0:2, profiles[i])}" fill="${colors[key]}" fill-opacity="${key === 'white' ? '.58' : '.32'}" stroke="${colors[key]}" stroke-opacity=".7" stroke-width=".6"/>`).join('')+markers+`<g class="histogram-interactive-overlay" pointer-events="none"></g>`;
      this.renderHistogramOverlay(svg);
    }
    tonalZoneSpec(key) {
      const specs = {
        blacks: { key: 'blacks', min: -100, max: 100, exposure: false, label: t('develop.blacks.label', null, '검정 계열') },
        shadows: { key: 'shadows', min: -100, max: 100, exposure: false, label: t('develop.shadows.label', null, '어두운 영역') },
        exposure: { key: 'exposure', min: -5, max: 5, exposure: true, label: t('develop.exposure.label', null, '노출') },
        highlights: { key: 'highlights', min: -100, max: 100, exposure: false, label: t('develop.highlights.label', null, '밝은 영역') },
        whites: { key: 'whites', min: -100, max: 100, exposure: false, label: t('develop.whites.label', null, '흰색 계열') },
      };
      return specs[key];
    }
    histogramZones(axis) {
      const b = axis?.sdrBoundaryX > 0 && axis.sdrBoundaryX < 1 ? axis.sdrBoundaryX : 1;
      return [
        { ...this.tonalZoneSpec('blacks'), x0: 0, x1: 0.18 * b },
        { ...this.tonalZoneSpec('shadows'), x0: 0.18 * b, x1: 0.38 * b },
        { ...this.tonalZoneSpec('exposure'), x0: 0.38 * b, x1: 0.62 * b },
        { ...this.tonalZoneSpec('highlights'), x0: 0.62 * b, x1: 0.82 * b },
        { ...this.tonalZoneSpec('whites'), x0: 0.82 * b, x1: 1.0 },
      ];
    }
    waveformZones() {
      return [
        { ...this.tonalZoneSpec('blacks'), y0: 0, y1: 0.18 },
        { ...this.tonalZoneSpec('shadows'), y0: 0.18, y1: 0.38 },
        { ...this.tonalZoneSpec('exposure'), y0: 0.38, y1: 0.62 },
        { ...this.tonalZoneSpec('highlights'), y0: 0.62, y1: 0.82 },
        { ...this.tonalZoneSpec('whites'), y0: 0.82, y1: 1.0 },
      ];
    }
    formatZoneReadout(key, value) {
      const spec = this.tonalZoneSpec(key);
      const v = Number(value) || 0;
      const sign = v > 0 ? '+' : '';
      const formatted = spec?.exposure ? `${sign}${Number(v.toFixed(2))}` : `${sign}${Math.round(v * 10) / 10}`;
      return `${spec?.label || key} ${formatted}`;
    }
    syncBasicSliderDOM(key, value) {
      const range = queryUI(`.right-content input[type="range"][data-setting="${key}"]`);
      if (!range) return;
      range.value = String(value);
      refreshSlider(range);
      const label = range.closest('label');
      const output = label?.querySelector('output');
      if (output && !output.hidden) this.setRangeOutput(output, value);
      const numeric = label?.querySelector(`input[type="number"][data-setting="${key}"]`);
      numeric?.numericSync?.(value);
    }
    invScopeScale(y, scale) {
      return root.DragSnapHelper ? root.DragSnapHelper.inverseScopeScale(y, scale) : Math.max(0, Math.min(1, y));
    }
    hasWarpPrefix(prefix) {
      return Boolean(prefix && (prefix.r || prefix.g || prefix.b));
    }
    warpPrefixHasRgbSplit(prefix) {
      if (!this.hasWarpPrefix(prefix)) return false;
      const { r, g, b } = prefix;
      if (!r || !g || !b || r.length !== g.length || r.length !== b.length) return true;
      for (let i = 0; i < r.length; i++) {
        if (Math.abs(r[i].x - g[i].x) > 1e-7 || Math.abs(r[i].y - g[i].y) > 1e-7 ||
            Math.abs(r[i].x - b[i].x) > 1e-7 || Math.abs(r[i].y - b[i].y) > 1e-7) return true;
      }
      return false;
    }
    remainingWarpBudget(warps, target, excludeIndex = -1) {
      const used = [0, 0, 0];
      const list = warps || [];
      for (let i = 0; i < list.length; i++) {
        if (i === excludeIndex) continue;
        const op = list[i];
        if (!op || op.enabled === false) continue;
        const a = Math.abs(op.a || 0);
        if (op.target === 'shared') { used[0] += a; used[1] += a; used[2] += a; }
        else if (op.target === 'r') used[0] += a;
        else if (op.target === 'g') used[1] += a;
        else if (op.target === 'b') used[2] += a;
      }
      const rem = target === 'shared' ? 1 - Math.max(used[0], used[1], used[2])
        : target === 'r' ? 1 - used[0] : target === 'g' ? 1 - used[1] : 1 - used[2];
      return Math.max(0, Math.min(0.25, Math.floor(rem * 1024 + 1e-9) / 1024));
    }
    hasActiveScopeDrag() {
      return Boolean(this.histogramDrag || this.activeScopeDrag);
    }
    flushWheelGesture() {
      if (!this.wheelGesture) return;
      const cur = this.wheelGesture;
      clearTimeout(cur.timer);
      this.wheelGesture = null;
      if (cur.target) this.controller.analysisCommit?.(cur.target);
      this.controller.numericGestureBoundary?.();
    }
    wheelGestureFor(kind, key, target = null) {
      const owner = this.controller.getEditingKey?.() ?? null;
      if (this.wheelGesture && (this.wheelGesture.kind !== kind || this.wheelGesture.key !== key || this.wheelGesture.owner !== owner)) {
        this.flushWheelGesture();
      }
      if (!this.wheelGesture) {
        this.controller.numericGestureBoundary?.();
        this.wheelGesture = { kind, key, owner, target, token: {}, timer: 0 };
      } else if (target) {
        this.wheelGesture.target = target;
      }
      if (target) this.controller.analysisInput?.(target);
      const cur = this.wheelGesture;
      clearTimeout(cur.timer);
      cur.timer = setTimeout(() => {
        if (this.wheelGesture === cur) this.flushWheelGesture();
      }, 240);
      return cur.token;
    }
    renderHistogramOverlay(svg) {
      const layer = svg?.querySelector('.histogram-interactive-overlay');
      if (!layer) return;
      const active = this.histogramDrag ? this.histogramDrag.zone : this.histogramHover;
      if (!active || !this.controller.hasSelection()) {
        layer.replaceChildren();
        delete svg.dataset.activeZone;
        return;
      }
      const width = svg.clientWidth || 300, height = svg.clientHeight || 80;
      const x0 = active.x0 * width, x1 = active.x1 * width, w = Math.max(1, x1 - x0);
      const val = Number(this.controller.getSettings()?.[active.key] ?? 0);
      const text = this.formatZoneReadout(active.key, val);
      const dragging = !!this.histogramDrag;
      const pillW = Math.min(width - 8, Math.max(56, text.length * 6.5 + 12));
      const pillX = Math.max(4, Math.min(width - pillW - 4, x0 + w / 2 - pillW / 2));
      svg.dataset.activeZone = active.key;
      layer.innerHTML =
        `<rect class="histogram-zone-highlight" x="${x0}" y="0" width="${w}" height="${height}" fill="rgba(255,255,255,${dragging ? 0.14 : 0.08})"/>` +
        `<line x1="${x0}" x2="${x0}" y1="0" y2="${height}" stroke="rgba(255,255,255,0.22)" stroke-width="1" shape-rendering="crispEdges"/>` +
        `<line x1="${x1}" x2="${x1}" y1="0" y2="${height}" stroke="rgba(255,255,255,0.22)" stroke-width="1" shape-rendering="crispEdges"/>` +
        `<rect x="${pillX}" y="4" width="${pillW}" height="15" rx="3" fill="rgba(16,18,22,0.82)" stroke="rgba(255,255,255,0.24)" stroke-width="0.75"/>` +
        `<text class="histogram-zone-label" x="${pillX + pillW / 2}" y="14.5" text-anchor="middle" fill="#eef2f8" font-size="9.5" font-family="system-ui,sans-serif">${escapeUI(text)}</text>`;
    }
    bindHistogramInteraction(svg) {
      if (this.histogramBound.has(svg)) return;
      this.histogramBound.add(svg);
      const zoneAt = clientX => {
        const rect = svg.getBoundingClientRect();
        if (!rect.width) return null;
        const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
        const zones = this.histogramZones(this.lastHistogramAxis);
        return zones.find(z => nx >= z.x0 && nx <= z.x1) || zones[zones.length - 1];
      };
      svg.addEventListener('pointermove', event => {
        if (this.histogramDrag || !this.controller.hasSelection()) return;
        const z = zoneAt(event.clientX);
        if (z?.key !== this.histogramHover?.key || z?.x0 !== this.histogramHover?.x0) {
          this.histogramHover = z;
          this.renderHistogramOverlay(svg);
        }
      });
      svg.addEventListener('pointerleave', () => {
        if (this.histogramDrag) return;
        if (this.histogramHover) {
          this.histogramHover = null;
          this.renderHistogramOverlay(svg);
        }
      });
      svg.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !this.controller.hasSelection() || this.hasActiveScopeDrag()) return;
        const rect = svg.getBoundingClientRect();
        if (!rect.width) return;
        const zone = zoneAt(event.clientX);
        if (!zone) return;
        event.preventDefault();
        if (!svg.hasAttribute('tabindex')) svg.setAttribute('tabindex', '-1');
        svg.focus({ preventScroll: true });
        svg.setPointerCapture(event.pointerId);
        this.flushWheelGesture();
        const doc = svg.ownerDocument;
        const owner = this.controller.getEditingKey?.();
        const beforeValue = Number(this.controller.getSettings()?.[zone.key] ?? 0);
        const width = Math.max(80, rect.width);
        let position = sliderPosition(beforeValue, zone.min, zone.max, zone.exposure);
        const p0 = sliderPosition(0, zone.min, zone.max, zone.exposure);
        const snap = root.DragSnapHelper?.createZeroSnap({ initialU: (position - p0) * width, minU: -p0 * width, maxU: (1 - p0) * width, timestamp: event.timeStamp }) || null;
        const gesture = {};
        let lastX = event.clientX, finished = false, mutated = false;
        let dragRevision = ++this.scopeEditRevision;
        this.controller.numericGestureBoundary?.();
        this.controller.analysisInput?.(svg, event.pointerId);
        const drag = this.histogramDrag = { zone, pointerId: event.pointerId, beforeValue, gesture };
        this.renderHistogramOverlay(svg);
        const applyVal = (val, force = false) => {
          const clamped = Number(Math.max(zone.min, Math.min(zone.max, val)).toFixed(6));
          if (!force && Object.is(clamped, Number(this.controller.getSettings()?.[zone.key] ?? 0))) return;
          mutated = true;
          dragRevision = ++this.scopeEditRevision;
          this.controller.setScalar(zone.key, clamped, {
            label: t('develop.numeric.history', { label: zone.label, value: AdvancedColorUI.formatValue(clamped) }, '{label} {value}'),
            gesture,
          });
          this.syncBasicSliderDOM(zone.key, clamped);
          this.renderHistogramOverlay(svg);
        };
        const onMove = moveEvent => {
          if (finished || moveEvent.pointerId !== event.pointerId) return;
          if ((this.controller.getEditingKey?.() ?? null) !== owner) { finish(moveEvent, true); return; }
          const samples = typeof moveEvent.getCoalescedEvents === 'function' ? moveEvent.getCoalescedEvents() : null;
          const list = samples && samples.length ? samples : [moveEvent];
          let snappedNeutral = false;
          for (let i = 0; i < list.length; i++) {
            const ev = list[i];
            const sens = ev.shiftKey ? v5Prefs.shiftSensitivity : 1;
            const dx = (ev.clientX - lastX) * sens;
            lastX = ev.clientX;
            if (snap) {
              const res = snap.step(dx, ev.timeStamp);
              position = Math.max(0, Math.min(1, p0 + res.u / width));
              snappedNeutral = res.snapped || res.atZero;
            } else {
              position = Math.max(0, Math.min(1, position + dx / width));
            }
          }
          const nextVal = snappedNeutral ? 0 : sliderValue(position, zone.min, zone.max, zone.exposure);
          applyVal(nextVal);
        };
        const onKey = keyEvent => {
          if (keyEvent.key === 'Escape' && !finished) {
            keyEvent.preventDefault();
            keyEvent.stopPropagation();
            finish(keyEvent, true);
          }
        };
        const finish = (endEvent, cancel = false) => {
          if (finished) return;
          if (endEvent?.pointerId !== undefined && endEvent.pointerId !== event.pointerId) return;
          finished = true;
          editingGestures.delete(cancelFn);
          svg.removeEventListener('pointermove', onMove);
          svg.removeEventListener('pointerup', onEnd);
          svg.removeEventListener('pointercancel', onCancel);
          svg.removeEventListener('lostpointercapture', onEnd);
          doc.removeEventListener('keydown', onKey, true);
          if (svg.hasPointerCapture?.(event.pointerId)) svg.releasePointerCapture(event.pointerId);
          if (cancel && mutated && (this.controller.getEditingKey?.() ?? null) === owner && this.scopeEditRevision === dragRevision) {
            applyVal(beforeValue, true);
          }
          if (this.histogramDrag === drag) this.histogramDrag = null;
          this.controller.analysisCommit?.(svg, event.pointerId);
          this.controller.numericGestureBoundary?.();
          this.renderHistogramOverlay(svg);
        };
        const onEnd = e => {
          if (e?.pointerId !== undefined && e.pointerId !== event.pointerId) return;
          if (e?.type === 'pointerup' && (this.controller.getEditingKey?.() ?? null) === owner) onMove(e);
          finish(e, false);
        };
        const onCancel = e => finish(e, true);
        const cancelFn = () => finish(null, true);
        editingGestures.add(cancelFn);
        svg.addEventListener('pointermove', onMove);
        svg.addEventListener('pointerup', onEnd);
        svg.addEventListener('pointercancel', onCancel);
        svg.addEventListener('lostpointercapture', onEnd);
        doc.addEventListener('keydown', onKey, true);
      });
    }
    mountPivotContrast(host) {
      if (!host) return;
      host.replaceChildren();
      if (!this.controller.isScene?.()) return;
      const details = document.createElement('details');
      details.className = 'pivot-contrast-panel';
      const curSettings = this.controller.getSettings();
      const warps = curSettings?.curveWarps || [];
      const hasPrefix = this.hasWarpPrefix(curSettings?.curveWarpPrefix);
      details.open = this.pivotContrastOpen !== null ? this.pivotContrastOpen : (warps.length > 0 || hasPrefix);
      details.addEventListener('toggle', () => { this.pivotContrastOpen = details.open; });
      details.innerHTML =
        `<summary><span>${escapeUI(t('curves.pivotContrast.heading', null, '피벗 대비'))}</span><span class="pivot-contrast-count"></span></summary>` +
        `<div class="pivot-contrast-body">` +
          `<svg class="pivot-contrast-preview" viewBox="0 0 180 68" role="img" aria-label="${escapeUI(t('curves.pivotContrast.previewAria', null, '피벗 대비 합성 커브 미리보기'))}"></svg>` +
          `<div class="pivot-contrast-stats">` +
            `<div class="pivot-contrast-stat"><span>${escapeUI(t('curves.pivotContrast.contrast', null, '실효 대비'))}</span><strong data-warp-stat="contrast">0</strong></div>` +
            `<div class="pivot-contrast-stat"><span>${escapeUI(t('curves.pivotContrast.pivot', null, '실효 피벗'))}</span><strong data-warp-stat="pivot">0.50</strong></div>` +
            `<div class="pivot-contrast-stat"><span>${escapeUI(t('curves.pivotContrast.ops', null, '연산 수'))}</span><strong data-warp-stat="count">0</strong></div>` +
          `</div>` +
          `<div class="pivot-contrast-actions">` +
            `<button type="button" class="pivot-contrast-bake" data-scene-curve-control="true">${escapeUI(t('curves.pivotContrast.bake', null, '커브에 굽기'))}</button>` +
            `<button type="button" class="pivot-contrast-reset" data-scene-curve-control="true">${escapeUI(t('curves.pivotContrast.reset', null, '초기화'))}</button>` +
          `</div>` +
          `<div class="pivot-contrast-ops"></div>` +
        `</div>`;
      details.querySelector('.pivot-contrast-bake').addEventListener('click', () => this.bakeCurveWarps());
      details.querySelector('.pivot-contrast-reset').addEventListener('click', () => {
        this.cancelEditingGestures();
        this.scopeEditRevision++;
        this.controller.numericGestureBoundary?.();
        this.controller.edit(s => { s.curveWarps = []; delete s.curveWarpPrefix; }, { label: t('curves.pivotContrast.resetHistory', null, '피벗 대비 초기화') });
        this.refreshCharts();
      });
      host.append(details);
      this.syncPivotContrastUI();
    }
    bakeCurveWarps() {
      if (!this.controller.isScene?.()) return;
      this.cancelEditingGestures();
      const settings = this.controller.getSettings();
      const warps = settings?.curveWarps || [];
      const prefix = settings?.curveWarpPrefix || null;
      const activeWarps = warps.filter(w => w && w.enabled !== false && w.a !== 0);
      const hasEffectivePrefix = this.hasWarpPrefix(prefix);
      if (!activeWarps.length && !hasEffectivePrefix) return;
      const strength = Math.max(0, Math.min(2, (settings.effectStrength ?? 100) / 100));
      const Q = root.SceneCurves;
      const hasChannelOps = activeWarps.some(w => w.target !== 'shared') || this.warpPrefixHasRgbSplit(prefix);
      const MAX_BAKE_ERR = 0.005;
      const bakeChannel = (existingPoints, warpCh) => {
        const curveKey = warpCh === 'shared' ? 'master' : warpCh;
        const isId = !existingPoints || Q.isIdentity(existingPoints);
        const prepared = isId ? null : Q.prepareCurve(existingPoints, curveKey);
        const evalComposed = x => {
          const mid = isId ? x : Math.max(0, Math.min(1, Q.sample(prepared, x)));
          return Math.max(0, Math.min(1, Q.evalWarpChannel(warps, warpCh, mid, strength, prefix)));
        };
        const warpInputs = Q.collectWarpInputCandidates(warps, warpCh, strength, prefix);
        const checkXs = [];
        const measureError = candidatePts => {
          Q.validatePoints(candidatePts, curveKey, 1);
          const bakedPrepared = Q.prepareCurve(candidatePts, curveKey);
          let maxErr = 0, worstX = -1;
          const probe = x => {
            if (!Number.isFinite(x) || x < 0 || x > 1) return;
            const err = Math.abs(evalComposed(x) - Q.sample(bakedPrepared, x));
            if (err > maxErr) { maxErr = err; worstX = x; }
          };
          for (const x of checkXs) probe(x);
          for (let i = 0; i < 256; i++) probe(i / 255);
          return { maxErr, worstX };
        };
        if (isId) {
          for (const c of warpInputs) {
            if (Number.isFinite(c.x)) checkXs.push(c.x);
          }
          if (prefix) {
            const prefChs = warpCh === 'shared' ? ['r', 'g', 'b'] : [warpCh];
            for (const c of prefChs) {
              for (const pt of prefix[c] || []) checkXs.push(pt.x);
            }
          }
          let pts = Q.bakeWarpsToPoints(warps, warpCh, strength, 17, prefix);
          let cur = measureError(pts);
          if (cur.maxErr > MAX_BAKE_ERR) {
            const densePts = Q.bakeWarpsToPoints(warps, warpCh, strength, 32, prefix);
            const dense = measureError(densePts);
            if (dense.maxErr < cur.maxErr) { pts = densePts; cur = dense; }
          }
          return cur.maxErr > MAX_BAKE_ERR ? { ok: false, maxErr: cur.maxErr } : { ok: true, pts, maxErr: cur.maxErr };
        }
        const minGap = 0.00201;
        const accepted = existingPoints.map((pt, i) => ({
          x: pt.x,
          y: evalComposed(pt.x),
          prio: (i === 0 || i === existingPoints.length - 1) ? 5 : 4,
          existing: true,
        }));
        for (let i = 0; i < existingPoints.length; i++) {
          checkXs.push(existingPoints[i].x);
          if (i > 0) checkXs.push(0.5 * (existingPoints[i - 1].x + existingPoints[i].x));
        }
        const generated = [];
        // Each PCHIP segment of `prepared` is monotone on [x_i, x_{i+1}], so bisecting
        // every bracketing segment locates all preimages even for nonmonotonic curves.
        const invertExistingAll = targetY => {
          if (!Number.isFinite(targetY)) return [];
          const xs = [];
          for (let i = 0; i < existingPoints.length - 1; i++) {
            const x0 = existingPoints[i].x, x1 = existingPoints[i + 1].x;
            const y0 = existingPoints[i].y, y1 = existingPoints[i + 1].y;
            if (y0 === y1) continue;
            const loY = Math.min(y0, y1), hiY = Math.max(y0, y1);
            if (targetY < loY - 1e-12 || targetY > hiY + 1e-12) continue;
            if (targetY <= loY) { xs.push(y0 < y1 ? x0 : x1); continue; }
            if (targetY >= hiY) { xs.push(y0 < y1 ? x1 : x0); continue; }
            const inc = y1 > y0;
            let lo = x0, hi = x1;
            for (let iter = 0; iter < 52; iter++) {
              const mid = 0.5 * (lo + hi);
              const val = Q.sample(prepared, mid);
              if (inc ? (val < targetY) : (val > targetY)) lo = mid;
              else hi = mid;
            }
            xs.push(0.5 * (lo + hi));
          }
          return xs;
        };
        for (const c of warpInputs) {
          for (const x of invertExistingAll(c.x)) {
            checkXs.push(x);
            generated.push({ x, prio: c.prio });
          }
        }
        for (let i = 1; i < 16; i++) generated.push({ x: i / 16, prio: 0 });
        generated.sort((a, b) => b.prio - a.prio || a.x - b.x);
        const canInsertAt = (arr, x) => {
          if (!Number.isFinite(x) || x < minGap || x > 1 - minGap) return -1;
          let lo = 0, hi = arr.length;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (arr[mid].x < x) lo = mid + 1;
            else hi = mid;
          }
          const left = arr[lo - 1], right = arr[lo];
          if (left && x - left.x < minGap) return -1;
          if (right && right.x - x < minGap) return -1;
          return lo;
        };
        for (const c of generated) {
          const idx = canInsertAt(accepted, c.x);
          if (idx >= 0) accepted.splice(idx, 0, { x: c.x, y: evalComposed(c.x), prio: c.prio, existing: false });
        }
        const pruneOne = (arr, protectX = -1) => {
          let bestIdx = -1, bestScore = Infinity, bestPrio = Infinity;
          for (let i = 1; i < arr.length - 1; i++) {
            if (arr[i].x === protectX) continue;
            const cur = arr[i];
            const prev = arr[i - 1], next = arr[i + 1];
            const tPos = (cur.x - prev.x) / (next.x - prev.x);
            const err = Math.abs(cur.y - (prev.y + tPos * (next.y - prev.y)));
            const score = cur.existing ? err * 1.05 : err;
            if (score < bestScore - 1e-12 || (Math.abs(score - bestScore) <= 1e-12 && cur.prio < bestPrio)) {
              bestScore = score; bestPrio = cur.prio; bestIdx = i;
            }
          }
          if (bestIdx >= 0) arr.splice(bestIdx, 1);
        };
        const maxKnots = 32;
        while (accepted.length > maxKnots) pruneOne(accepted);
        let pts = accepted.map(pt => ({ x: pt.x, y: pt.y }));
        let cur = measureError(pts);
        for (let iter = 0; iter < 16 && cur.maxErr > MAX_BAKE_ERR; iter++) {
          const idx = canInsertAt(accepted, cur.worstX);
          if (idx < 0) break;
          const next = accepted.slice();
          next.splice(idx, 0, { x: cur.worstX, y: evalComposed(cur.worstX), prio: 4, existing: false });
          if (next.length > maxKnots) pruneOne(next, cur.worstX);
          const candPts = next.map(pt => ({ x: pt.x, y: pt.y }));
          const cand = measureError(candPts);
          if (cand.maxErr < cur.maxErr - 1e-6) {
            accepted.splice(0, accepted.length, ...next);
            pts = candPts;
            cur = cand;
          } else break;
        }
        return cur.maxErr > MAX_BAKE_ERR ? { ok: false, maxErr: cur.maxErr } : { ok: true, pts, maxErr: cur.maxErr };
      };
      const refuseBake = () => {
        if (typeof V5Workshop !== 'undefined' && V5Workshop?.toast) {
          V5Workshop.toast(t('curves.pivotContrast.bakePrecisionError', null, '현재 커브가 너무 복잡해 피벗 대비를 32개 점으로 손실 없이 굽지 못했습니다. 피벗 대비 상태는 그대로 유지됩니다.'));
        }
        return false;
      };
      const bakedCurves = {};
      if (hasChannelOps) {
        for (const ch of ['r', 'g', 'b']) {
          const chAffected = activeWarps.some(w => w.target === 'shared' || w.target === ch) ||
            Boolean(prefix?.[ch] && !Q.isIdentity(prefix[ch]));
          if (!chAffected) continue;
          const res = bakeChannel(settings.curves?.[ch], ch);
          if (!res.ok) return refuseBake();
          bakedCurves[ch] = res.pts;
        }
      } else {
        const res = bakeChannel(settings.curves?.master, 'shared');
        if (!res.ok) return refuseBake();
        bakedCurves.master = res.pts;
      }
      this.scopeEditRevision++;
      this.controller.numericGestureBoundary?.();
      this.controller.edit(s => {
        s.curves ||= {};
        for (const [ch, pts] of Object.entries(bakedCurves)) s.curves[ch] = pts;
        s.curveWarps = [];
        delete s.curveWarpPrefix;
      }, { label: t('curves.pivotContrast.bakeHistory', null, '피벗 대비 커브에 굽기') });
      this.refreshCharts();
      return true;
    }
    syncPivotContrastUI() {
      const panel = queryUI('.right-content .pivot-contrast-panel');
      if (!panel || !this.controller.isScene?.()) return;
      const settings = this.controller.getSettings();
      const warps = settings?.curveWarps || [];
      const prefix = settings?.curveWarpPrefix || null;
      const strength = Math.max(0, Math.min(2, (settings?.effectStrength ?? 100) / 100));
      const Q = root.SceneCurves;
      const summary = Q.summarizeWarps(warps, strength, prefix);
      const hasPrefix = Boolean(summary.hasPrefix);
      const hasOps = warps.length > 0 || hasPrefix;
      const hasEffectiveOps = warps.some(w => w && w.enabled !== false && w.a !== 0) || hasPrefix;
      if (this.pivotContrastOpen === null && hasOps && !panel.open) panel.open = true;
      const countText = hasPrefix
        ? (warps.length > 0 ? t('curves.pivotContrast.countWithBase', { count: warps.length }, '{count} + 기저') : t('curves.pivotContrast.baseOnly', null, '기저'))
        : String(warps.length);
      panel.querySelector('.pivot-contrast-count').textContent = countText;
      const sign = summary.effectiveContrast > 0 ? '+' : '';
      panel.querySelector('[data-warp-stat="contrast"]').textContent = summary.effectiveContrast === 0 ? '0' : `${sign}${Number(summary.effectiveContrast.toFixed(3))}`;
      panel.querySelector('[data-warp-stat="pivot"]').textContent = Number(summary.effectivePivot.toFixed(2)).toFixed(2);
      panel.querySelector('[data-warp-stat="count"]').textContent = countText;
      panel.querySelector('.pivot-contrast-bake').disabled = !hasEffectiveOps || !this.controller.hasSelection();
      panel.querySelector('.pivot-contrast-reset').disabled = !hasOps || !this.controller.hasSelection();
      const svg = panel.querySelector('.pivot-contrast-preview');
      const W = 180, H = 68, pad = 6, pw = W - 2 * pad, ph = H - 2 * pad;
      const hasRgb = warps.some(w => w && w.enabled !== false && w.target !== 'shared') || this.warpPrefixHasRgbSplit(prefix);
      const channels = hasRgb ? [['r', '#d76666'], ['g', '#70b58a'], ['b', '#719bd2']] : [['shared', '#e5eaf0']];
      const curvePath = ch => Array.from({ length: 65 }, (_, i) => {
        const u = i / 64, y = Q.evalWarpChannel(warps, ch, u, strength, prefix);
        return `${i ? 'L' : 'M'}${(pad + u * pw).toFixed(2)},${(H - pad - y * ph).toFixed(2)}`;
      }).join('');
      const pivotMarks = warps.filter(w => w && w.enabled !== false).slice(-12).map(w => {
        const px = pad + w.p * pw, py = H - pad - Q.evalWarpChannel(warps, w.target === 'shared' ? 'shared' : w.target, w.p, strength, prefix) * ph;
        const c = w.target === 'r' ? '#e57b7b' : w.target === 'g' ? '#7fd19d' : w.target === 'b' ? '#7fb0ea' : '#fff';
        return `<circle cx="${px.toFixed(2)}" cy="${py.toFixed(2)}" r="2" fill="${c}" fill-opacity="0.85"/>`;
      }).join('');
      svg.innerHTML =
        `<line x1="${pad}" y1="${H - pad}" x2="${W - pad}" y2="${pad}" stroke="#444" stroke-width="0.8" stroke-dasharray="2 2"/>` +
        channels.map(([ch, stroke]) => `<path data-warp-channel="${ch}" d="${curvePath(ch)}" fill="none" stroke="${stroke}" stroke-width="1.4"/>`).join('') +
        pivotMarks;
      const list = panel.querySelector('.pivot-contrast-ops');
      const prevScrollTop = list.scrollTop;
      const activeEl = list.ownerDocument.activeElement;
      const focusState = activeEl && list.contains(activeEl) && activeEl.dataset.opIndex !== undefined
        ? { idx: Number(activeEl.dataset.opIndex), role: activeEl.dataset.opRole || 'toggle' }
        : null;
      list.replaceChildren();
      if (!hasOps) {
        const empty = document.createElement('p');
        empty.className = 'pivot-contrast-empty';
        empty.textContent = t('curves.pivotContrast.empty', null, '웨이브폼·퍼레이드 클릭 후 스크롤로 피벗 대비를 추가하세요.');
        list.append(empty);
        return;
      }
      if (hasPrefix) {
        const baseRow = document.createElement('div');
        baseRow.className = 'pivot-contrast-base';
        baseRow.textContent = t('curves.pivotContrast.baseNotice', null, '기저 스플라인 · 이전 피벗 연산 병합됨');
        list.append(baseRow);
      }
      const targetNames = { shared: 'RGB', r: 'R', g: 'G', b: 'B' };
      const kindNames = {
        contrast: t('curves.pivotContrast.kindContrast', null, '대비'),
        lift: t('curves.pivotContrast.kindLift', null, '리프트'),
      };
      warps.forEach((op, idx) => {
        const row = document.createElement('div');
        row.className = 'pivot-contrast-op';
        row.dataset.enabled = String(op.enabled !== false);
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = op.enabled !== false;
        cb.dataset.opIndex = String(idx);
        cb.dataset.opRole = 'toggle';
        cb.setAttribute('aria-label', t('curves.pivotContrast.toggleAria', { index: idx + 1 }, '{index}번 피벗 연산 켜기/끄기'));
        cb.addEventListener('change', () => {
          this.cancelEditingGestures();
          this.scopeEditRevision++;
          this.controller.numericGestureBoundary?.();
          this.controller.edit(s => { if (s.curveWarps?.[idx]) s.curveWarps[idx].enabled = cb.checked; });
          this.refreshCharts();
        });
        const ch = document.createElement('span');
        ch.className = 'pivot-contrast-op-ch';
        ch.dataset.target = op.target;
        ch.textContent = targetNames[op.target] || op.target;
        const meta = document.createElement('span');
        meta.className = 'pivot-contrast-op-meta';
        const sgn = op.a > 0 ? '+' : '';
        meta.textContent = `${kindNames[op.kind] || op.kind} · p ${op.p.toFixed(2)} · ${sgn}${Number(op.a.toFixed(3))}`;
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'pivot-contrast-op-del';
        del.textContent = '×';
        del.dataset.opIndex = String(idx);
        del.dataset.opRole = 'del';
        del.setAttribute('aria-label', t('curves.pivotContrast.deleteAria', { index: idx + 1 }, '{index}번 피벗 연산 삭제'));
        del.addEventListener('click', () => {
          this.cancelEditingGestures();
          this.scopeEditRevision++;
          this.controller.numericGestureBoundary?.();
          this.controller.edit(s => { s.curveWarps?.splice(idx, 1); });
          this.refreshCharts();
        });
        row.append(cb, ch, meta, del);
        list.append(row);
      });
      list.scrollTop = prevScrollTop;
      if (focusState && warps.length > 0) {
        const clampedIdx = Math.max(0, Math.min(warps.length - 1, focusState.idx));
        const targetEl = list.querySelector(`[data-op-index="${clampedIdx}"][data-op-role="${focusState.role}"]`)
          || list.querySelector(`[data-op-index="${clampedIdx}"]`);
        targetEl?.focus({ preventScroll: true });
      }
    }
    mountColor(host) {
      host.innerHTML = `<section class="color-mixer"></section><section class="standard-curves"><h3>${escapeUI(t('curves.tone.heading', null, '톤 커브'))}</h3><div class="curve-channels" role="group" aria-label="${escapeUI(t('curves.channels.aria', null, '톤 커브 채널'))}"></div><div class="standard-curve-host"></div><div class="pivot-contrast-host"></div></section><section class="wheel-section"><h3>${escapeUI(t('curves.wheels.heading', null, '컬러 휠'))}</h3><div class="wheel-grid"></div><div class="wheel-additions"></div><div class="wheel-adjustments"></div></section>`;
      this.mountColorMixer(host.querySelector('.color-mixer'));
      const scene=this.controller.isScene?.();if(scene&&!root.SceneCurves.keys.includes(this.channel))this.channel='master';
      const buttons = host.querySelector('.curve-channels');
      const graph = host.querySelector('.standard-curve-host');
      const mount = () => { graph.replaceChildren(); this.createPlot(graph, this.channel, this.channel === 'master' ? 'white' : this.channel, false); };
      for (const [key, label] of (scene?sceneChannels():[['master', t('curves.all.label', null, '전체')], ['r', 'R'], ['g', 'G'], ['b', 'B']])) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = label; button.setAttribute('aria-label', t('curves.channel.aria', { label }, '{label} 톤 커브')); button.setAttribute('aria-pressed', String(key === this.channel));
        button.dataset.sceneCurveControl=String(!!scene);button.disabled=scene&&!this.controller.canEditCurve(key);
        button.addEventListener('click', () => { if(scene&&!this.controller.canEditCurve(key))return;this.channel = key; for (const item of buttons.children) item.setAttribute('aria-pressed', String(item === button)); mount(); });
        buttons.append(button);
      }
      const sendCurve = document.createElement('button'); sendCurve.className = 'workspace-send'; sendCurve.textContent = t('curves.send.label', null, '하단에서 커브 편집 ↙');
      sendCurve.dataset.sceneCurveControl=String(!!scene);
      sendCurve.addEventListener('click', () => this.openBottom('curves')); graph.after(sendCurve);
      mount(); this.mountPivotContrast(host.querySelector('.pivot-contrast-host')); this.mountWheelPanel(host.querySelector('.wheel-section'), 'right');
    }
    mountColorMixer(host) {
      host.innerHTML = `<h3>${escapeUI(t('mixer.panel.heading', null, '색상 혼합'))}<button class="group-reset" type="button" aria-label="${escapeUI(t('mixer.reset.aria', null, '8색 혼합 기본값'))}">↺</button></h3><div class="color-mix-colors" role="group" aria-label="${escapeUI(t('mixer.colors.aria', null, '8색 선택'))}"></div><div class="color-mix-elements" role="group" aria-label="${escapeUI(t('mixer.elements.aria', null, '색상 조절 요소'))}"></div><div class="color-mix-fields"></div><button type="button" class="color-mix-preview">${escapeUI(t('mixer.preview.label', null, '미리보기'))}</button>`;
      const scene=this.controller.isScene?.();
      const elements = [['hue',t('mixer.hue.label', null, '색조')],['luminance',t('mixer.luminance.label', null, '밝기')],['saturation',t('mixer.saturation.label', null, '채도')]], redraw=()=>this.mountColorMixer(host);
      for(const band of E.colorMixBands){
        const button=document.createElement('button');button.type='button';button.dataset.colorBand=band.id;button.style.setProperty('--band-color',band.color);button.title=band.name;button.setAttribute('aria-label',t('mixer.band.aria', { band: band.name }, '{band} 색상 조절'));button.setAttribute('aria-pressed',String(this.colorMixView==='color'&&this.colorMixBand===band.id));
        const swatch=document.createElement('span');swatch.className='color-mix-swatch';button.append(swatch);
        button.addEventListener('click',()=>{this.colorMixView='color';this.colorMixBand=band.id;redraw();});host.querySelector('.color-mix-colors').append(button);
      }
      for(const [key,name]of elements){
        const button=document.createElement('button');button.type='button';button.dataset.colorElement=key;button.textContent=name;button.setAttribute('aria-label',t('mixer.element.aria', { element: name }, '8색 {element} 조절'));button.setAttribute('aria-pressed',String(this.colorMixView==='element'&&this.colorMixElement===key));
        button.addEventListener('click',()=>{this.colorMixView='element';this.colorMixElement=key;this.colorMixPreview=false;redraw();});host.querySelector('.color-mix-elements').append(button);
      }
      const fields=host.querySelector('.color-mix-fields'),selected=E.colorMixBands.find(b=>b.id===this.colorMixBand);
      const add=(band,key,label,min,max,aria)=>{
        const defaults=E.defaultColorMix(),item=this.controller.getSettings().colorMixer?.[band.id]||defaults;
        this.rangeField(fields,label,item[key]??defaults[key],min,max,1,value=>{this.controller.edit(settings=>{settings.colorMixer ||= E.createColorMixer();settings.colorMixer[band.id] ||= E.defaultColorMix();settings.colorMixer[band.id][key]=value;});this.refreshColorMixPreview();},defaults[key],aria);
        fields.lastElementChild.dataset.colorBand=band.id;fields.lastElementChild.dataset.colorProperty=key;fields.lastElementChild.style.setProperty('--band-color',band.color);
      };
      if(this.colorMixView==='color'){
        for(const [key,name]of elements)add(selected,key,({hue:t('mixer.hueSlider.label', null, '색조'),luminance:t('mixer.luminanceSlider.label', null, '밝기'),saturation:t('mixer.saturationSlider.label', null, '채도')})[key],-100,100,t('mixer.slider.aria', { band: selected.name, element: name }, '{band} {element}'));
        add(selected,'range',t('mixer.range.label', null, '범위 (°)'),15,180,t('mixer.range.aria', { band: selected.name }, '{band} 범위'));add(selected,'blend',t('mixer.blend.label', null, '혼합'),0,100,t('mixer.blend.aria', { band: selected.name }, '{band} 혼합'));
      }else for(const band of E.colorMixBands)add(band,this.colorMixElement,band.name,-100,100,t('mixer.bandSlider.aria', { band: band.name, element: elements.find(e=>e[0]===this.colorMixElement)[1] }, '{band} {element}'));
      host.dataset.view=this.colorMixView;
      const preview=host.querySelector('.color-mix-preview');preview.disabled=this.colorMixView!=='color'||!(scene?this.controller.canEditColorMix?.():this.controller.hasSelection());preview.setAttribute('aria-label',t('mixer.preview.aria', { band: selected.name }, '{band} 영향 범위 미리보기'));preview.setAttribute('aria-pressed',String(this.colorMixPreview));
      preview.addEventListener('click',()=>{this.colorMixPreview=!this.colorMixPreview;preview.setAttribute('aria-pressed',String(this.colorMixPreview));this.refreshColorMixPreview();});
      const reset=host.querySelector('.group-reset');reset.disabled=!(scene?this.controller.canEditColorMix?.():this.controller.hasSelection());reset.addEventListener('click',()=>{this.controller.edit(settings=>settings.colorMixer=E.createColorMixer());redraw();});
      if(scene){host.dataset.selectionSpace='oklab';host.querySelector('h3').firstChild.textContent=t('mixer.oklab.heading', null, 'Oklab 8색 혼합');for(const control of host.querySelectorAll('button,input')){control.dataset.sceneColorControl='true';if(control!==preview)control.disabled=!this.controller.canEditColorMix?.();}host.removeAttribute('title');}
      this.refreshColorMixPreview();
    }
    async refreshColorMixPreview() {
      const image=queryUI('#live-image'),host=queryUI('.color-mixer'),generation=this.colorMixPreviewGeneration=(this.colorMixPreviewGeneration||0)+1;
      if(this.controller.isScene?.()){
        image?.querySelector('.color-range-preview')?.remove();this.colorRangeRenderer?.dispose();this.colorRangeRenderer=null;this.colorRangeOverlayActive=false;
        if(!image||!host||!this.colorMixPreview||this.colorMixView!=='color'||!this.controller.canEditColorMix?.()){if(this.sceneSelectionActive){this.sceneSelectionActive=false;this.controller.resumeSceneDetail?.();}return;}this.sceneSelectionActive=true;
        const band=this.colorMixBand,current=()=>generation===this.colorMixPreviewGeneration&&this.colorMixPreview&&this.colorMixBand===band&&this.controller.isScene?.();
        try{const canvas=await this.controller.renderSceneSelection?.(band,current);if(!canvas||!current())return;canvas.className='color-range-preview';canvas.dataset.band=band;canvas.dataset.selectionSpace='oklab';canvas.setAttribute('role','img');canvas.setAttribute('aria-label',t('mixer.selection.aria', { band }, '{band} Oklab 선택 가중치'));image.append(canvas);}catch(error){if(current())host.querySelector('.color-mix-preview').title=t('mixer.selection.title', { message: error.message }, '영향 미리보기를 표시할 수 없습니다: {message}');}return;
      }
      if(!this.colorMixPreview||this.colorMixView!=='color'||!host||!this.controller.hasSelection()){
        const restoreMask=this.colorRangeOverlayActive;this.colorRangeOverlayActive=false;
        image?.querySelector('.color-range-preview')?.remove();this.colorRangeRenderer?.dispose();this.colorRangeRenderer=null;
        if(!host)this.colorMixPreview=false;if(restoreMask)this.drawMainMask();return;
      }
      const source=this.maskFrame;if(!image||!source)return;
      if(!this.colorRangeOverlayActive){this.colorRangeOverlayActive=true;this.drawMainMask();}
      const settings=structuredClone(this.controller.getSettings());settings.__colorRangePreview=this.colorMixBand;
      const button=host.querySelector('.color-mix-preview');button.setAttribute('aria-busy','true');
      try{
        if(root.PreviewRenderer)this.colorRangeRenderer ||= new root.PreviewRenderer(E);
        const result=this.colorRangeRenderer?await this.colorRangeRenderer.render(source,[settings]):{frame:E.render(source,[settings])};
        if(!result||generation!==this.colorMixPreviewGeneration||!this.colorMixPreview)return;
        let canvas=image.querySelector('.color-range-preview');if(!canvas){canvas=document.createElement('canvas');canvas.className='color-range-preview';image.append(canvas);}
        const frame=result.frame;canvas.width=frame.width;canvas.height=frame.height;canvas.dataset.band=this.colorMixBand;
        canvas.setAttribute('role','img');canvas.setAttribute('aria-label',t('mixer.previewImage.aria', { band: E.colorMixBands.find(b=>b.id===this.colorMixBand).name }, '{band} 영향 범위 미리보기'));
        const context=canvas.getContext('2d'),pixels=context.createImageData(frame.width,frame.height);pixels.data.set(frame.data);context.putImageData(pixels,0,0);
      }catch(error){image.querySelector('.color-range-preview')?.remove();this.colorRangeOverlayActive=false;this.drawMainMask();button.title=t('mixer.previewError.title', null, '미리보기를 표시할 수 없습니다.');}
      finally{if(generation===this.colorMixPreviewGeneration)button.removeAttribute('aria-busy');}
    }
    mountBottom(host) {
      this.bottomHost = host;
      if(this.bottomTool==='mask')this.bottomTool='curves';
      queryUI('.bottom-drawer').classList.toggle('has-wheels',this.bottomTool==='wheels');
      if (!this.workspacePane) {
        host.innerHTML = `<section class="secondary-workspace" data-i18n-aria="scopes.grading.aria" aria-label="${escapeUI(t('scopes.grading.aria', null, '컬러 그레이딩'))}"><nav class="secondary-tabs" data-i18n-aria="scopes.tools.aria" aria-label="${escapeUI(t('scopes.tools.aria', null, '하단 작업 도구'))}"></nav><div class="secondary-tool"></div></section><aside class="scope-region" data-i18n-aria="scopes.region.aria" aria-label="${escapeUI(t('scopes.region.aria', null, '분석 스코프'))}"><header><span>${escapeUI(t('scopes.panel.heading', null, '스코프'))}</span><select aria-label="${escapeUI(t('scopes.addType.aria', null, '추가할 스코프'))}"><option value="waveform-luma" data-i18n="scopes.type.luma">${escapeUI(t('scopes.type.luma', null, '밝기 웨이브폼'))}</option><option value="waveform" data-i18n="scopes.type.combined">${escapeUI(t('scopes.type.combined', null, 'RGB+밝기 웨이브폼'))}</option><option value="waveform-rgb" data-i18n="scopes.type.rgb">${escapeUI(t('scopes.type.rgb', null, 'RGB 웨이브폼'))}</option><option value="waveform-parade" data-i18n="scopes.type.parade">${escapeUI(t('scopes.type.parade', null, 'RGB 퍼레이드'))}</option><option value="vectorscope" selected data-i18n="scopes.type.vector">${escapeUI(t('scopes.type.vector', null, '벡터스코프'))}</option></select><button type="button" data-i18n-aria="scopes.add.aria" aria-label="${escapeUI(t('scopes.add.aria', null, '스코프 추가'))}">＋</button></header><div class="scope-list"></div></aside>`;
        this.workspacePane = host.querySelector('.secondary-workspace'); this.scopePane = host.querySelector('.scope-region');
        const picker=this.scopePane.querySelector('select');
        picker.setAttribute('aria-label',t('scopes.first.aria', null, '첫 스코프 종류'));
        const makeScope=value=>value==='vectorscope'
          ? {type:value,scale:'hybrid',zoom2x:false}
          : {type:'waveform',scale:'hybrid',units:'percent',mode:value.split('-')[1]||'combined'};
        picker.onchange=()=>{this.scopes[0]=makeScope(picker.value);this.mountScopes();};
        picker.nextElementSibling.onclick=()=>{
          this.scopes.push(makeScope(this.scopes[0]?.type==='waveform'?'vectorscope':'waveform'));
          this.mountScopes();
        };
      }
      const tabs = this.workspacePane.querySelector('.secondary-tabs'); tabs.replaceChildren();
      for (const [key, label] of [['curves', t('controls.curves.tab', null, '커브')], ['wheels', t('controls.wheels.tab', null, '컬러 휠')]]) {
        const button = document.createElement('button'); button.textContent = label; button.type = 'button'; button.setAttribute('aria-pressed', String(this.bottomTool === key));
        button.addEventListener('click', () => { this.bottomTool = key; if (key === 'wheels') this.wheelLocation = 'bottom'; this.refreshWheelRight(); this.mountBottom(host); }); tabs.append(button);
      }
      if (this.bottomTool === 'wheels') {
        const back = document.createElement('button'); back.textContent = t('controls.return.label', null, '오른쪽으로 ↗'); back.className = 'secondary-return';
        back.title=t('controls.return.title', null, '하단 휠을 유지하고 오른쪽 색상 탭의 컬러 휠로 이동');
        back.onclick=()=>{
          queryUI('[data-tool="color"]').click();
          const section=queryUI('.right-content .wheel-section');
          if(section){section.tabIndex=-1;section.focus({preventScroll:true});section.scrollIntoView({block:'nearest'});}
        };
        const range=document.createElement('button');range.textContent=t('controls.range.label', null, '밝기 범위');range.className='wheel-range-toggle';
        range.setAttribute('aria-pressed',String(!!this.showWheelRange));
        range.onclick=()=>{this.showWheelRange=!this.showWheelRange;this.mountBottom(host);};
        const summary=document.createElement('span');summary.className='wheel-summary';
        tabs.append(range,summary,back);
      }
      const tool = this.workspacePane.querySelector('.secondary-tool'); tool.replaceChildren(); tool.className = 'secondary-tool';
      if (this.bottomTool === 'curves') this.mountCurves(tool);
      else if (this.bottomTool === 'wheels') { tool.classList.add('bottom-wheels'); tool.innerHTML = '<section class="wheel-section"></section>'; this.mountWheelPanel(tool.firstElementChild, 'bottom'); }
      else this.mountCurves(tool);
      this.mountScopes();
      this.drawMainMask();
    }
    openBottom(tool) {
      if(tool==='mask'){this.controller.openMaskPanel?.();return;}
      if (document.body.dataset.mobileWorkspace === 'true' && this.mobileOpenBottom) { this.mobileOpenBottom(tool); return; }
      if(tool==='mask')this.finishCropEditing();
      this.bottomTool = tool;
      if (tool === 'wheels') this.wheelLocation = 'bottom';
      const drawer = queryUI('.bottom-drawer'); drawer.dataset.open = 'true';
      const toggle = drawer.querySelector('.bottom-toggle'); toggle.setAttribute('aria-expanded', 'true'); toggle.setAttribute('aria-label', t('controls.bottom.aria', null, '하단 바 접기'));
      this.refreshWheelRight(); if (this.bottomHost) this.mountBottom(this.bottomHost);
    }
    refreshWheelRight() {
      const host = queryUI('.right-content .wheel-section');
      if (host) this.mountWheelPanel(host, 'right');
    }
    mountCurves(host) {
      host.innerHTML = `<div class="advanced-curve-heading"><div class="advanced-curve-tabs" role="group" aria-label="${escapeUI(t('curves.advanced.aria', null, '고급 커브 종류'))}"></div></div><div class="advanced-curve-host"></div>`;
      const tabs = host.querySelector('.advanced-curve-tabs'), graph = host.querySelector('.advanced-curve-host');
      const scene=this.controller.isScene?.(), choices=scene?[...sceneChannels(),...advanced()]:advanced();
      if(document.body.dataset.mobileWorkspace!=='true'&&this.workspacePane?.contains(host)){
        this.workspacePane.querySelector('.secondary-tabs').append(tabs);
        host.firstElementChild.remove();
      }
      if(!choices.some(item=>item[0]===this.advanced))this.advanced=choices[0][0];
      const mount = () => { const item = choices.find(item => item[0] === this.advanced); graph.replaceChildren(); this.createPlot(graph, item[0], item[2], true); };
      for (const [key, label] of choices) {
        const button = document.createElement('button'); button.type='button';button.title=key==='master'?t('curves.master.title', null, 'RGB 전체'):key==='luma'?t('curves.luma.title', null, '밝기'):label;
        button.textContent=({master:'RGB',hh:'H→H',hs:'H→C',hl:'H→L',ls:'L→C',ss:'C→C',sl:'C→L'})[key]||(key==='luma'?t('curves.advancedLuma.label', null, '밝기'):label);
        button.dataset.curveChannel=key;button.setAttribute('aria-pressed', String(key === this.advanced));
        button.dataset.sceneCurveControl=String(!!scene);button.disabled=scene&&!this.controller.canEditCurve(key);
        button.addEventListener('click', () => { if(scene&&!this.controller.canEditCurve(key))return;this.advanced = key; for (const item of tabs.children) item.setAttribute('aria-pressed', String(item === button)); mount(); }); tabs.append(button);
      }
      mount();
    }
    maskEntries() { return this.controller.getMaskEntries?.() || (this.controller.getSettings().masks || []).map(mask=>({mask,settings:this.controller.getSettings()})); }
    maskParent() { return this.maskEntries().find(entry=>this.selectedMasks?.has(entry.mask.id)); }
    currentMask() { const parent=this.maskParent()?.mask;return (parent?.children || []).find(child=>child.id===this.selectedChild) || parent; }
    editMask(mutate) {
      const parent=this.maskParent();if(!parent)return;
      const edit=root=>mutate((root.children || []).find(child=>child.id===this.selectedChild) || root);
      if(this.controller.editMask)this.controller.editMask(parent.mask.id,edit);else this.controller.edit(settings=>edit(settings.masks.find(mask=>mask.id===parent.mask.id)));
      this.refreshMaskThumbnails();
    }
    maskCoordinates() {
      const parent=this.maskParent(),frame=this.maskFrame || this.frame,info=this.controller.getMaskGeometry?.(parent?.mask.id);
      if(info){const photo=parent?.mask.space==='photo-v1',basis=photo?{width:info.after.width,height:info.after.height,crops:[]}:info.before;
        return {width:photo?info.after.width:info.input.width,height:photo?info.after.height:info.input.height,
          toOutput:p=>E.photoOutput(E.photoPoint(p,basis),info.after),fromOutput:p=>E.photoOutput(E.photoPoint(p,info.after),basis)};}
      return {width:frame?.width||1,height:frame?.height||1,toOutput:p=>E.maskToOutput(p,this.controller.getSettings().crop,frame?.width||1,frame?.height||1),fromOutput:p=>E.outputToMask(p,this.controller.getSettings().crop,frame?.width||1,frame?.height||1)};
    }
    canEditMasks(){return this.controller.canEditMasks?.() ?? this.controller.hasSelection();}
    mountMask(host) {
      this.maskHost=host;
      const entries=this.maskEntries();this.selectedMasks ||= new Set();
      const owns=entry=>!entry.step||entry.step.id===this.controller.getActiveStepId?.();
      if(!entries.some(entry=>owns(entry)&&this.selectedMasks.has(entry.mask.id))){const first=entries.find(owns);this.selectedMasks=new Set(first?[first.mask.id]:[]);this.selectedChild=null;}
      if(this.selectedChild&&!this.maskParent()?.mask.children?.some(child=>child.id===this.selectedChild))this.selectedChild=null;
      host.innerHTML=`<div class="mask-toolbar"><button type="button" class="mask-add">${escapeUI(t('controls.maskAdd.label', null, '＋ 새 마스크'))}</button><p class="mask-message" role="status"></p></div><div class="mask-queue" aria-label="${escapeUI(t('controls.maskQueue.aria', null, '사진 전체 마스크 큐'))}"></div><div class="mask-actions"></div><div class="mask-parameters"></div>`;
      host.querySelector('.mask-add').disabled=!this.canEditMasks();
      const tools=V5Workshop.maskTools(kind=>this.controller.createMask(kind));
      host.querySelector('.mask-toolbar').after(tools);
      host.querySelector('.mask-add').addEventListener('click',()=>{this.finishCropEditing();this.controller.createMask?.();});
      const queue=host.querySelector('.mask-queue');
      for(const entry of entries){
        const row=document.createElement('div');row.className='mask-queue-item';row.dataset.maskId=entry.mask.id;
        const button=document.createElement('button');button.type='button';button.className='mask-entry';button.setAttribute('aria-pressed',String(this.selectedMasks.has(entry.mask.id)&&!this.selectedChild));
        const icon=document.createElement('canvas');icon.className='mask-alpha-thumbnail';icon.dataset.maskId=entry.mask.id;icon.setAttribute('aria-label',t('controls.maskPreview.aria', { name: E.maskDisplayName(entry.mask) }, '{name} 적용 범위'));
        const name=document.createElement('span');name.textContent=E.maskDisplayName(entry.mask)+(entry.mask.inverted?t('controls.mask.inverted', null, ' · 반전'):'')+(entry.step?t('controls.mask.step', { step: entry.step.id }, ' · 작업 {step}'):'');button.append(icon,name);
        button.addEventListener('click',()=>this.selectMask(entry.mask.id));const heading=document.createElement('div');heading.className='mask-queue-heading';heading.append(button);for(const mode of ['add','subtract'])this.mountSubmaskMenu(heading,entry,mode);row.append(heading);
        for(const child of entry.mask.children || []){const sub=document.createElement('button');sub.type='button';sub.className='mask-child';sub.dataset.childId=child.id;sub.textContent=(child.mode==='subtract'?'− ':'＋ ')+E.maskDisplayName(child)+(child.inverted?t('controls.child.inverted', null, ' · 반전'):'');sub.setAttribute('aria-pressed',String(this.selectedMasks.has(entry.mask.id)&&this.selectedChild===child.id));sub.addEventListener('click',()=>this.selectMask(entry.mask.id,child.id));row.append(sub);}
        queue.append(row);
      }
      if(!entries.length)queue.textContent=t('controls.mask.empty', null, '새 마스크를 만든 뒤 ＋/−로 영역을 추가하세요.');
      const parent=this.maskParent(),mask=this.currentMask(),actions=host.querySelector('.mask-actions');
      const action=(label,key,run)=>{const button=document.createElement('button');button.type='button';button.className=key;button.textContent=label;button.disabled=!mask;button.addEventListener('click',run);actions.append(button);};
      action(t('controls.duplicate.label', null, '복제'),'mask-duplicate',()=>this.controller.duplicateMask?.(parent.mask.id,false));
      action(t('controls.invertCopy.label', null, '반전 복제'),'mask-invert-copy',()=>this.controller.duplicateMask?.(parent.mask.id,true));
      action(this.selectedChild?t('controls.invertChild.label', null, '이 마스크 반전'):t('controls.invert.label', null, '전체 마스크 반전'),'mask-invert',()=>{this.editMask(target=>target.inverted=!target.inverted);this.mountMask(host);this.drawMainMask();});
      action(this.selectedChild?t('controls.deleteChild.label', null, '서브마스크 삭제'):t('controls.deleteMask.label', null, '마스크 삭제'),'mask-remove',()=>{if(this.selectedChild){this.controller.editMask?.(parent.mask.id,root=>root.children=root.children.filter(child=>child.id!==this.selectedChild));this.selectedChild=null;}else this.controller.removeMask?.(parent.mask.id);this.mountMask(host);this.drawMainMask();});
      const params=host.querySelector('.mask-parameters');
      const overlay=document.createElement('label');overlay.className='mask-overlay-toggle';const toggle=document.createElement('input');toggle.type='checkbox';toggle.checked=this.showMaskOverlay;toggle.setAttribute('aria-label',t('controls.overlay.aria', null, '빨간 마스크 범위 표시'));toggle.addEventListener('change',()=>{this.showMaskOverlay=toggle.checked;this.drawMainMask();});overlay.append(toggle,t('controls.overlay.label', null, '빨간 범위 표시'));params.append(overlay);
      if(mask){
        const title=document.createElement('h4');title.textContent=this.selectedChild?t('controls.child.heading', { name: E.maskDisplayName(mask) }, '서브마스크 · {name}'):E.maskDisplayName(mask);params.append(title);
        const fields=mask.kind==='linear'?[['cx',[t('controls.linearX.label', null, '가로 위치'), t('controls.linearX.aria', null, '가로 위치')],0,1,.5],['cy',[t('controls.linearY.label', null, '세로 위치'), t('controls.linearY.aria', null, '세로 위치')],0,1,.5],['angle',[t('controls.linearAngle.label', null, '각도'), t('controls.linearAngle.aria', null, '각도')],-180,180,0],['width',[t('controls.linearWidth.label', null, '전환 폭'), t('controls.linearWidth.aria', null, '전환 폭')],.01,1.5,.6],['feather',[t('controls.linearFeather.label', null, '페더'), t('controls.linearFeather.aria', null, '페더')],0,1,1]]:mask.kind==='ellipse'?[['cx',[t('controls.ellipseX.label', null, '가로 위치'), t('controls.ellipseX.aria', null, '가로 위치')],0,1,.5],['cy',[t('controls.ellipseY.label', null, '세로 위치'), t('controls.ellipseY.aria', null, '세로 위치')],0,1,.5],['angle',[t('controls.ellipseAngle.label', null, '각도'), t('controls.ellipseAngle.aria', null, '각도')],-180,180,0],['rx',[t('controls.ellipseRadiusX.label', null, '가로 반경'), t('controls.ellipseRadiusX.aria', null, '가로 반경')],.01,1,.35],['ry',[t('controls.ellipseRadiusY.label', null, '세로 반경'), t('controls.ellipseRadiusY.aria', null, '세로 반경')],.01,1,.35],['feather',[t('controls.ellipseFeather.label', null, '페더'), t('controls.ellipseFeather.aria', null, '페더')],0,1,.65]]:mask.kind==='brush'?[['size',[t('controls.brushSize.label', null, '브러쉬 크기'), t('controls.brushSize.aria', null, '브러쉬 크기')],.005,1,.08],['feather',[t('controls.brushFeather.label', null, '브러쉬 페더'), t('controls.brushFeather.aria', null, '브러쉬 페더')],0,1,.65],['flow',[t('controls.brushFlow.label', null, '브러쉬 강도'), t('controls.brushFlow.aria', null, '브러쉬 강도')],0,1,1]]:[];
        if(mask.kind==='u-point')fields.push(['radius',[t('controls.pinRadius.label', null, '반경'), t('controls.pinRadius.aria', null, '반경')],.01,1,.25],['lumaTolerance',[t('controls.pinLuma.label', null, '밝기 허용'), t('controls.pinLuma.aria', null, '밝기 허용')],0,1,.15],['chromaTolerance',[t('controls.pinChroma.label', null, '채도 허용'), t('controls.pinChroma.aria', null, '채도 허용')],0,1,.08],['feather',[t('controls.pinFeather.label', null, '페더'), t('controls.pinFeather.aria', null, '페더')],0,1,.65]);
        fields.push(['opacity',[t('controls.maskOpacity.label', null, '마스크 강도'), t('controls.maskOpacity.aria', null, '마스크 강도')],0,1,1]);
        for(const [key,[label,aria],min,max,def]of fields){this.rangeField(params,label,mask[key]??def,Math.min(min,mask[key]??def),Math.max(max,mask[key]??def),key==='angle'?1:.01,value=>{this.editMask(target=>{target[key]=value;target.revision=(target.revision||0)+1;});this.drawMainMask();},def,aria);const input=params.lastElementChild.querySelector('input');input.dataset.maskField=key;input.disabled=!this.canEditMasks();}
        const note=document.createElement('p');note.className='tool-note';note.textContent=mask.kind==='group'?t('controls.group.note', null, '오른쪽 ＋로 영역을 추가하고 −로 제외할 영역을 추가합니다.'):mask.kind==='brush'?t('controls.brush.note', null, '라이브뷰에서 드래그해 그립니다. 크기·페더·강도는 새 획에 적용됩니다.'):t('controls.mask.note', null, '라이브뷰의 제어점으로 범위를 조절합니다.');params.append(note);
      }
      this.refreshMaskThumbnails();this.drawMainMask();
    }
    mountSubmaskMenu(host,entry,mode) {
      const adding=mode==='add',button=document.createElement('button'),menu=document.createElement('div');
      button.type='button';button.className='mask-sub-'+mode;button.textContent=adding?'＋':'−';button.setAttribute('aria-label',!adding?t('controls.subtractArea.aria', { name: E.maskDisplayName(entry.mask) }, '{name} 서브마스크 빼기'):t('controls.addArea.aria', { name: E.maskDisplayName(entry.mask) }, '{name} 서브마스크 더하기'));button.title=adding?t('controls.addArea.title', null, '＋ 영역 더하기'):t('controls.subtractArea.title', null, '− 영역 빼기');button.setAttribute('aria-haspopup','menu');button.setAttribute('aria-expanded','false');
      menu.id='sub-menu-'+this.newMaskId();menu.className='mask-sub-menu';menu.setAttribute('popover','auto');menu.setAttribute('role','menu');menu.setAttribute('aria-label',!adding?t('controls.subtractMenu.aria', { name: E.maskDisplayName(entry.mask) }, '{name} 서브마스크 빼기'):t('controls.addMenu.aria', { name: E.maskDisplayName(entry.mask) }, '{name} 서브마스크 더하기'));
      const title=document.createElement('span');title.className='mask-sub-menu-title';title.textContent=adding?t('controls.addArea.heading', null, '＋ 영역 더하기'):t('controls.subtractArea.heading', null, '− 영역 빼기');menu.append(title);
      for(const [kind,label]of [['linear',t('controls.linear.label', null, '선형')],['sky',t('controls.sky.label', null, '하늘')],['ellipse',t('controls.ellipse.label', null, '방사형')],['brush',t('controls.brush.label', null, '브러쉬')],['u-point','U-Point']]){
        const option=document.createElement('button');option.type='button';option.setAttribute('role','menuitem');option.dataset.kind=kind;option.textContent=label;
        option.addEventListener('click',()=>{
          menu.hidePopover();this.cancelEditingGestures();this.finishCropEditing();
          const child=E.createMask(kind,this.newMaskId());if(kind==='u-point')child.name='U-Point';child.mode=mode;delete child.space;
          this.controller.editMask?.(entry.mask.id,parent=>(parent.children ||= []).push(child));this.selectMask(entry.mask.id,child.id);
        });menu.append(option);
      }
      for(const [aiKind,label] of [['subject',t('controls.subSubject.label', null, '피사체')],['person',t('controls.subPeople.label', null, '인물')],['depth',t('controls.subDepth.label', null, '깊이')]]){
        const option=document.createElement('button');option.type='button';option.setAttribute('role','menuitem');option.dataset.aiKind=aiKind;option.textContent=label;
        option.addEventListener('click',()=>{
          menu.hidePopover();
          if(globalThis.JspeAIWorkspaceUI?.openMaskNotice)globalThis.JspeAIWorkspaceUI.openMaskNotice(aiKind,button,entry.mask.id,mode);
          else V5Workshop.toast(V5Workshop.deferredTitle());
        });
        menu.append(option);
      };
      host.append(button,menu);
      button.addEventListener('click',()=>V5Workshop.popover(button,menu));
      menu.addEventListener('toggle',()=>button.setAttribute('aria-expanded',String(menu.matches(':popover-open'))));
      menu.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();menu.hidePopover();button.focus();}else if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();const options=[...menu.querySelectorAll('button:not(:disabled)')],index=options.indexOf(menu.ownerDocument.activeElement);options[event.key==='Home'?0:event.key==='End'?options.length-1:(index+(event.key==='ArrowDown'?1:options.length-1))%options.length]?.focus();}});
      host.append(button,menu);
    }
    newMaskId() {return 'mask-'+crypto.randomUUID();}
    selectMask(id,childId=null) {
      this.cancelEditingGestures();this.finishCropEditing();this.selectedMasks=new Set([id]);this.selectedChild=childId;
      if(this.controller.selectMask)this.controller.selectMask(id);else if(this.maskHost)this.mountMask(this.maskHost);
      this.drawMainMask();
    }
    maskPreview(mask,info){
      const pins=E.pins([mask]),photo=mask.space==='photo-v1';
      if(!pins.length)return null;
      const scene=this.controller.isScene?.(),base=this.photoFrame;
      let frame=this.maskFrame;
      if(scene&&base?.data){
        const prefix=info?.prefix||[],key=JSON.stringify(prefix);
        // The display buffer is tone mapped. Evaluate only preceding cards on a
        // bounded linear draft and reuse it across tolerance and pin gestures.
        if(this.pinDraft?.base!==base||this.pinDraft.key!==key){
          const draft=SceneWork.draftFrame(base);
          this.pinDraft={base,key,frame:prefix.length?SceneWork.reference(draft,prefix,{storage:'f32'}):draft};
        }
        frame=this.pinDraft.frame;
      }
      if(!frame?.data)return null;
      const geometry=info?.before||E.maskGeometry(frame),refs=new Map();
      const sample=(x,y)=>{
        const i=(y*frame.width+x)*4;
        if(!scene)return E.pinLab(frame.data,i);
        const read=j=>frame.colorContract.storage==='f16'?SceneColor.fromHalf(frame.data[j]):frame.data[j];
        return SceneColor.oklab.toLab([read(i),read(i+1),read(i+2)]);
      };
      const at=point=>{
        const p=photo?E.photoOutput(point,geometry):point;
        const {x,y}=E.pinPoint(p,geometry,frame);
        return sample(x,y);
      };
      for(const pin of pins)refs.set(pin,at({x:pin.x,y:pin.y}));
      return point=>({refs,lab:at(point)});
    }
    refreshMaskThumbnails() {
      const entries=this.maskEntries(),frame=this.photoFrame || this.maskFrame || this.frame,aspect=frame?frame.width/frame.height:1;
      for(const canvas of this.maskHost?.querySelectorAll('.mask-alpha-thumbnail') || []){
        const entry=entries.find(entry=>entry.mask.id===canvas.dataset.maskId);if(!entry)continue;
        canvas.width=64;canvas.height=Math.max(1,Math.round(64/aspect));const context=canvas.getContext('2d'),pixels=context.createImageData(canvas.width,canvas.height),info=this.controller.getMaskGeometry?.(entry.mask.id);
        const samples=this.maskPreview(entry.mask,info);
        for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){let point={x:(x+.5)/canvas.width,y:(y+.5)/canvas.height};if(entry.mask.space!=='photo-v1'&&info)point=E.photoOutput(point,info.before);const alpha=E.maskValue(entry.mask,point.x,point.y,entry.mask.space==='photo-v1'?aspect:info?info.input.width/info.input.height:aspect,null,samples?.(point)),i=(y*canvas.width+x)*4;pixels.data.set([255,255,255,Math.round(alpha*255)],i);}
        context.putImageData(pixels,0,0);
      }
    }
    decorateRange(input, defaultValue, resetValue) {
      const field = input.closest('label'), name = field.querySelector(':scope > span');
      input.step = String((Number(input.step) || 1) / 10);
      configureSlider(input); input.dataset.defaultValue = String(defaultValue);
      const slot = document.createElement('span'); slot.className = 'range-slot'; input.before(slot); slot.append(input);
      const center = document.createElement('span'); center.className = 'range-center'; center.setAttribute('aria-hidden', 'true'); center.title = t('controls.center.title', { value: (Number(input.min) + Number(input.max)) / 2 }, '중앙값 {value}'); slot.append(center);
      name.classList.add('control-name');const text=document.createElement('span');text.className='control-label';text.textContent=name.textContent;name.replaceChildren(text);
      const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'value-reset'; reset.textContent = '↺'; reset.disabled = input.disabled;
      reset.setAttribute('aria-label', t('controls.default.aria', { label: input.getAttribute('aria-label') }, '{label} 기본값')); reset.title = t('controls.default.title', { defaultValue }, '기본값 {defaultValue}');
      reset.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); if (!input.disabled) resetValue(defaultValue); }); name.append(reset);
    }
    static formatValue(value,wheel=false) {
      const number=Number(value);
      if (!Number.isFinite(number)) return '—';
      if(wheel&&Math.abs(number)<1e-4)return '0';
      const rounded=Number(number.toPrecision(3)),text=String(rounded),scientific=rounded.toExponential().replace('e+','e');
      return text.length>7&&scientific.length<text.length?scientific:text;
    }
    static bindNumberDisplay(input,get) {
      const exact=()=>get?get():input.numericExactValue;
      input.numericFormat=(value=exact())=>{
        if(!Number.isFinite(value))return;
        const title=String(value);
        if(input.title!==title)input.title=title;
        if(input!==input.ownerDocument.activeElement){
          const text=AdvancedColorUI.formatValue(value,input.dataset.sceneWheelControl==='true'||input.closest('.wheel-section'));
          if(input.value!==text)input.value=text;
        }
      };
      input.numericSync=value=>{if(value!==undefined)input.numericExactValue=value;input.numericFormat(value);};
      input.numericValueProvider=()=>input===input.ownerDocument.activeElement?Number(input.value):exact();
      input.addEventListener('focus',()=>{const value=exact();if(Number.isFinite(value)){input.value=String(input.dataset.sceneWheelControl==='true'?Number(value.toFixed(3)):value);input.select();}});
      input.addEventListener('blur',()=>input.numericFormat());
      input.numericFormat();return input.numericSync;
    }
    setRangeOutput(output,value) {
      const text=AdvancedColorUI.formatValue(value,output.closest('.wheel-section'));
      if(output.textContent!==text)output.textContent=text;
      if(output.title!==String(value))output.title=String(value);
      if(output.dataset.longNumber!==String(text.length>6))output.dataset.longNumber=String(text.length>6);
    }
    refreshRange(input) { refreshSlider(input); }
    rangeField(host, label, value, min, max, step, update, defaultValue = 0, ariaLabel = label) {
      const field = document.createElement('label'); field.className = 'compact-control';
      const name = document.createElement('span'); name.textContent = label;
      const input = document.createElement('input'); input.type = 'range'; Object.assign(input, { min, max, step }); input.setAttribute('aria-label', ariaLabel); input.disabled = !this.controller.hasSelection();
      const output = document.createElement('output');
      let pending;
      const flush=()=>{
        if(pending){pending.owner.cancelAnimationFrame(pending.id);pending=null;}
        this.setRangeOutput(output,input.value);
        if(input.dataset.optics)field.querySelector('input[type=number]')?.numericSync(Number(input.value));
      };
      const commit = value => {
        if(Number(input.value)!==value)input.value=value;
        if(input.dataset.optics){
          const owner=input.ownerDocument.defaultView;
          if(pending&&pending.owner!==owner)flush();
          pending ||= {owner,id:owner.requestAnimationFrame(flush)};
        }else this.setRangeOutput(output,input.value);
        update(value);
      };
      input.addEventListener('change',()=>{if(pending)flush();});
      field.addEventListener('focusin',()=>{if(pending)flush();});
      input.addEventListener('input', () => commit(Number(input.value))); field.append(name, input, output); host.append(field);
      this.decorateRange(input, defaultValue, commit); input.value = value; this.setRangeOutput(output,input.value);
      if(host.closest('.v5-controls')||this.controller.isScene?.()&&host.closest('.color-mixer,.wheel-section,.bottom-wheel-card')){const numeric=document.createElement('input');numeric.type='number';numeric.min=min;numeric.max=max;numeric.step='any';numeric.className='scene-tone-number';numeric.dataset.numberStep=String(step);numeric.setAttribute('aria-label',t('controls.number.aria', { label: ariaLabel }, '{label} 수치'));output.hidden=true;field.append(numeric);AdvancedColorUI.bindNumberDisplay(numeric);numeric.numericSync(value);input.addEventListener('input',()=>{if(!input.dataset.optics)numeric.numericSync(Number(input.value));});numeric.addEventListener('change',()=>{const v=Number(numeric.value);if(numeric.value.trim()===''||!Number.isFinite(v)||v<min||v>max){numeric.numericSync(Number(input.value));return;}commit(v);numeric.numericSync(Number(input.value));});}
    }
    drawMaskFrame() { this.refreshMaskThumbnails();this.drawMainMask(); }
    ensureMainMaskLayer() {
      if (this.mainMaskLayer) return this.mainMaskLayer;
      const image = queryUI('.live-image'), layer = document.createElementNS(NS, 'svg');
      layer.classList.add('main-mask-layer'); layer.setAttribute('role', 'group'); layer.setAttribute('aria-label', t('controls.maskLayer.aria', null, '중앙 미리보기 마스크 편집'));
      image.append(layer); this.mainMaskLayer = layer;
      new ResizeObserver(() => this.drawMainMask()).observe(image);
      layer.addEventListener('pointerdown', event => {
        const brush=this.currentMask();
        if(event.button===0&&brush?.kind==='brush'&&this.maskHost?.isConnected&&this.canEditMasks()){if(this.activeBrushPointerId!=null)return;this.activeBrushPointerId=event.pointerId;try{
          event.preventDefault();event.stopPropagation();layer.setAttribute('tabindex','-1');layer.focus({preventScroll:true});layer.setPointerCapture(event.pointerId);
          const coordinates=this.maskCoordinates(),position=at=>{const r=layer.getBoundingClientRect();this._activeMaskRect=r;const p=coordinates.fromOutput({x:(at.clientX-r.left)/Math.max(1,r.width),y:(at.clientY-r.top)/Math.max(1,r.height)});return {x:Math.max(0,Math.min(1,p.x)),y:Math.max(0,Math.min(1,p.y))};};
          const points=[position(event)],stroke={id:this.newMaskId(),points,size:brush.size,feather:brush.feather,opacity:brush.flow};
          const total=(brush.strokes || []).reduce((n,item)=>n+item.points.length,0);
          if(total>=4096||(brush.strokes || []).length>=128){if(this.activeBrushPointerId===event.pointerId)this.activeBrushPointerId=null;this._activeMaskRect=null;if(layer.hasPointerCapture(event.pointerId))layer.releasePointerCapture(event.pointerId);this.maskHost.querySelector('.mask-message').textContent=t('controls.brush.limit', null, '마스크당 128획·4096점을 넘을 수 없습니다.');return;}
          let finished=false;
          const draw=at=>{if(at?.pointerId!==undefined&&at.pointerId!==event.pointerId)return;const point=position(at),last=points.at(-1);if(points.length>=512||total+points.length>=4096||Math.hypot(point.x-last.x,point.y-last.y)<.001)return;points.push(point);this.drawBrushDraft=stroke;this.maskDraftPaint ||= requestAnimationFrame(()=>{this.maskDraftPaint=0;if(this.drawBrushDraft)this.drawMainMask();});};
          // Commit one vector stroke per gesture, never clone a source frame per move.
          this.drawBrushDraft=stroke;this.drawMainMask();
          const finish=endEvent=>{if(finished)return;if(endEvent?.pointerId!==undefined&&endEvent.pointerId!==event.pointerId)return;finished=true;if(endEvent?.type==='pointerup'&&typeof endEvent.clientX==='number')draw(endEvent);if(this.activeBrushPointerId===event.pointerId)this.activeBrushPointerId=null;this._activeMaskRect=null;layer.removeEventListener('pointermove',draw);for(const type of ['pointerup','pointercancel','lostpointercapture'])layer.removeEventListener(type,finish);editingGestures.delete(finish);if(this.drawBrushDraft===stroke)this.drawBrushDraft=null;if(layer.hasPointerCapture(event.pointerId))layer.releasePointerCapture(event.pointerId);this.editMask(mask=>{(mask.strokes ||= []).push(stroke);mask.revision=(mask.revision||0)+1;});this.drawMainMask();};
          editingGestures.add(finish);layer.addEventListener('pointermove',draw);for(const type of ['pointerup','pointercancel','lostpointercapture'])layer.addEventListener(type,finish);return;}catch(err){if(this.activeBrushPointerId===event.pointerId)this.activeBrushPointerId=null;this._activeMaskRect=null;if(layer.hasPointerCapture(event.pointerId))layer.releasePointerCapture(event.pointerId);throw err;}
        }
        const target = event.target.hasAttribute('data-pin-hit')?layer.querySelector('[data-handle=pin]'):event.target.closest('[data-handle]');
        if (event.button !== 0 || !target || !this.canEditMasks()) return;
        const current = this.currentMask();
        if (!current || current.kind === 'union') return;
        event.preventDefault(); event.stopPropagation(); target.focus({preventScroll:true}); layer.setPointerCapture(event.pointerId);
        const maskView=layer.ownerDocument.defaultView;
        let cachedRect=null,rectFrameValid=false,rectRaf=0;
        const resetRect=()=>{rectFrameValid=false;cachedRect=null;this._activeMaskRect=null;};
        const readRect=(force=false)=>{
          if(force||!rectFrameValid||!cachedRect||!(cachedRect.width>0&&cachedRect.height>0)){
            cachedRect=layer.getBoundingClientRect();
            this._activeMaskRect=cachedRect;
            rectFrameValid=true;
            if(!rectRaf&&maskView?.requestAnimationFrame){
              rectRaf=maskView.requestAnimationFrame(()=>{rectRaf=0;rectFrameValid=false;this._activeMaskRect=null;});
            }
          }
          return cachedRect;
        };
        readRect(true);
        maskView?.addEventListener('resize',resetRect,{passive:true});
        maskView?.addEventListener('scroll',resetRect,{capture:true,passive:true});
        const start=structuredClone(current),handle=target.dataset.handle,coordinates=this.maskCoordinates(),width=coordinates.width,height=coordinates.height;
        const position=(move,force=false)=>{const bounds=readRect(force);return coordinates.fromOutput({x:(move.clientX-bounds.left)/Math.max(1,bounds.width),y:(move.clientY-bounds.top)/Math.max(1,bounds.height)});};
        const origin = position(event,true), startDx = (origin.x - start.cx) * width, startDy = (origin.y - start.cy) * height, startDistance = Math.max(1, Math.hypot(startDx, startDy));
        const applyHandleMove = (at, force = false) => {
          const point = position(at, force), dx = (point.x - start.cx) * width, dy = (point.y - start.cy) * height, angle = (start.angle || 0) * Math.PI / 180;
          const localX = Math.cos(angle) * dx + Math.sin(angle) * dy, localY = -Math.sin(angle) * dx + Math.cos(angle) * dy;
          this.editMask(mask => {
            if (!mask || mask.id!==start.id) return;
            if(handle==='pin'){
              mask.x=Math.max(0,Math.min(1,start.x+point.x-origin.x));mask.y=Math.max(0,Math.min(1,start.y+point.y-origin.y));return;
            }
            if (handle === 'move') { mask.cx = Math.max(0, Math.min(1, start.cx + point.x - origin.x)); mask.cy = Math.max(0, Math.min(1, start.cy + point.y - origin.y)); }
            else if (handle === 'rotate') mask.angle = Math.round((((start.angle || 0) + (Math.atan2(dy, dx) - Math.atan2(startDy, startDx)) * 180 / Math.PI) % 360 + 540) % 360 - 180);
            else if (handle === 'feather') {
              const initialX = Math.cos(angle) * startDx + Math.sin(angle) * startDy, initialY = -Math.sin(angle) * startDx + Math.cos(angle) * startDy;
              const initialDistance = Math.hypot(initialX / (start.rx * width), initialY / (start.ry * height)), distance = Math.hypot(localX / (start.rx * width), localY / (start.ry * height));
              mask.feather = Math.max(0, Math.min(1, (start.feather ?? .65) + initialDistance - distance));
            }
            else if (mask.kind === 'linear') mask.width = Math.max(.05, Math.min(1.5, Math.abs(localX) * 2 / width));
            else if (handle === 'size') { const scale = Math.max(Math.max(.03 / start.rx, .03 / start.ry), Math.min(Math.min(.8 / start.rx, .8 / start.ry), Math.hypot(dx, dy) / startDistance)); mask.rx = start.rx * scale; mask.ry = start.ry * scale; }
            else if (handle === 'radius-x') mask.rx = Math.max(.03, Math.min(.8, Math.abs(localX) / width));
            else if (handle === 'eccentricity') mask.ry = Math.max(.03, Math.min(.8, Math.abs(localY) / height));
          });
          this.drawMaskFrame(); this.syncMaskParameters();
        };
        const move = at => applyHandleMove(at, false);
        let handleFinished = false;
        const finish = endEvent => { if (handleFinished) return; handleFinished = true; if (endEvent?.type === 'pointerup' && typeof endEvent.clientX === 'number') applyHandleMove(endEvent, true); if(rectRaf){maskView?.cancelAnimationFrame(rectRaf);rectRaf=0;} maskView?.removeEventListener('resize',resetRect); maskView?.removeEventListener('scroll',resetRect,{capture:true}); this._activeMaskRect=null; editingGestures.delete(finish); layer.removeEventListener('pointermove', move); layer.removeEventListener('pointerup', finish); layer.removeEventListener('pointercancel', finish); layer.removeEventListener('lostpointercapture',finish); if(layer.hasPointerCapture(event.pointerId))layer.releasePointerCapture(event.pointerId); };
        editingGestures.add(finish);
        layer.addEventListener('pointermove', move); layer.addEventListener('pointerup', finish); layer.addEventListener('pointercancel', finish);
        layer.addEventListener('lostpointercapture',finish);
      });
      return layer;
    }
    syncMaskParameters() {
      const selected = this.currentMask() ? [this.currentMask()] : [];
      if (selected?.length !== 1) return;
      const mask = selected[0];
      for (const input of this.maskHost?.querySelectorAll('.mask-parameters input') || []) {
        const value=mask[input.dataset.maskField];if(value===undefined)continue;input.value=value;this.refreshRange(input);this.setRangeOutput(input.closest('label').querySelector('output'),value);
      }
      const note = this.maskHost?.querySelector('.mask-eccentricity');
      if (note) { const frame = this.maskFrame || this.frame, a = mask.rx * frame.width, b = mask.ry * frame.height; note.textContent = t('controls.ellipse.eccentricity', { value: Math.sqrt(1 - (Math.min(a, b) / Math.max(a, b)) ** 2).toFixed(2) }, '이심률 {value}'); }
    }
    drawMainMask() {
      const layer = this.ensureMainMaskLayer(), image = layer.parentElement, settings = this.controller.getSettings(), source = this.maskFrame || this.frame;
      const selected=this.currentMask()?[this.currentMask()]:[],parent=this.maskParent()?.mask;
      const visible=this.maskHost?.isConnected&&this.canEditMasks()&&selected.length&&this.frame&&source&&!this.cropEditing;
      layer.hidden = !visible; layer.toggleAttribute('hidden', !visible); image.setAttribute('role', visible ? 'group' : 'img');
      if (!visible) { layer.replaceChildren(); return; }
      const coordinates=this.maskCoordinates(),w=this.frame.width,h=this.frame.height,sw=coordinates.width,sh=coordinates.height;
      layer.setAttribute('viewBox', `0 0 ${w} ${h}`); layer.setAttribute('preserveAspectRatio', 'none');
      const scale = Math.max(.1, (this._activeMaskRect?.width || image.getBoundingClientRect().width) / w), r = 6 / scale;
      const project=point=>{const output=coordinates.toOutput(point);return {x:output.x*w,y:output.y*h};};
      const parts = [];
      if (this.showMaskOverlay && !this.colorRangeOverlayActive) {
        const canvas=document.createElement('canvas');canvas.width=Math.min(384,w);canvas.height=Math.max(1,Math.round(h*canvas.width/w));const context=canvas.getContext('2d'),pixels=context.createImageData(canvas.width,canvas.height);
        let overlay=parent;
        if(this.drawBrushDraft){const target=this.currentMask(),draft={...target,strokes:[...(target.strokes || []),this.drawBrushDraft],revision:(target.revision||0)+1};overlay=target===parent?draft:{...parent,children:parent.children.map(child=>child.id===target.id?draft:child)};}
        const samples=this.maskPreview(overlay,this.controller.getMaskGeometry?.(overlay.id));
        for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
          const point=coordinates.fromOutput({x:(x+.5)/canvas.width,y:(y+.5)/canvas.height}),i=(y*canvas.width+x)*4;
          pixels.data[i]=238;pixels.data[i+1]=55;pixels.data[i+2]=55;pixels.data[i+3]=E.maskValue(overlay,point.x,point.y,sw/sh,null,samples?.(point))*92;
        }
        context.putImageData(pixels, 0, 0); parts.push(`<image class="main-mask-tint" width="${w}" height="${h}" href="${canvas.toDataURL()}"/>`);
      }
      const handle = (key, point, label, square = false) => {
        const p = project(point), attributes = `class="mask-handle" data-handle="${key}" role="button" tabindex="0" aria-label="${escapeUI(label)}" fill="#eee" stroke="#202020" stroke-width="1.5" vector-effect="non-scaling-stroke"`;
        parts.push(square ? `<rect ${attributes} x="${p.x - r}" y="${p.y - r}" width="${r * 2}" height="${r * 2}"><title>${label}</title></rect>` : `<circle ${attributes} cx="${p.x}" cy="${p.y}" r="${r}"><title>${label}</title></circle>`);
      };
      const path = points => points.map((point, index) => { const p = project(point); return `${index ? 'L' : 'M'}${p.x},${p.y}`; }).join('');
      for (const mask of selected) {
        if(mask.kind==='u-point'){
          const ring=Array.from({length:65},(_,i)=>({x:mask.x+Math.cos(i*Math.PI/32)*mask.radius,y:mask.y+Math.sin(i*Math.PI/32)*mask.radius*sw/sh}));
          parts.push('<path d="'+path(ring)+'" fill="none" stroke="white" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>');
          const p=project(mask);
          let hit=14/scale;
          for(const other of E.pins(this.maskEntries().map(entry=>entry.mask))){
            if(other===mask)continue;
            const q=project(other);
            hit=Math.min(hit,Math.hypot(q.x-p.x,q.y-p.y)/2);
          }
          if(hit>r)parts.push(`<circle data-pin-hit cx="${p.x}" cy="${p.y}" r="${hit}" fill="transparent" pointer-events="all" cursor="grab" aria-hidden="true"/>`);
          handle('pin',mask,t('controls.pin.aria', null, 'U-Point 위치 이동'));continue;
        }
        if (mask.kind === 'union') continue;
        const angle = (mask.angle || 0) * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
        const world = (x, y) => ({ x: mask.cx + (cos * x - sin * y) / sw, y: mask.cy + (sin * x + cos * y) / sh });
        if (mask.kind === 'ellipse') {
          const innerScale = E.ellipseInnerScale(mask);
          for (const [ring, factor] of [['outer', 1], ['inner', innerScale]]) {
            const points = Array.from({ length: 81 }, (_, i) => world(Math.cos(i / 80 * Math.PI * 2) * mask.rx * sw * factor, Math.sin(i / 80 * Math.PI * 2) * mask.ry * sh * factor));
            if (selected.length === 1) parts.push(`<path class="mask-ring-hit" data-handle="${ring === 'outer' ? 'size' : 'feather'}" d="${path(points)}Z" fill="none" stroke="transparent" stroke-width="10" vector-effect="non-scaling-stroke" aria-hidden="true"/>`);
            const interaction = selected.length === 1 ? `data-handle="${ring === 'outer' ? 'size' : 'feather'}" role="button" tabindex="0" aria-label="${ring === 'outer' ? escapeUI(t('controls.outer.aria', null, '바깥 타원 크기 조절')) : escapeUI(t('controls.inner.aria', null, '안쪽 타원 페더 조절'))}"` : '';
            parts.push(`<path class="mask-boundary mask-ring" data-ellipse-ring="${ring}" data-inner-scale="${innerScale}" ${interaction} d="${path(points)}Z" fill="none" stroke="${ring === 'outer' ? '#eee' : '#c8c8c8'}" stroke-width="1" stroke-dasharray="${ring === 'outer' ? '5 3' : '2 2'}" vector-effect="non-scaling-stroke"><title>${ring === 'outer' ? escapeUI(t('controls.outer.title', null, '바깥 타원 · 전체 크기')) : escapeUI(t('controls.inner.title', null, '안쪽 타원 · 페더 전이 시작'))}</title></path>`);
          }
          if (selected.length === 1) {
            const edge = world(0, -mask.ry * sh), rotation = world(0, -mask.ry * sh - 30 / scale);
            parts.push(`<path d="${path([edge, rotation])}" stroke="#ddd" stroke-width="1" vector-effect="non-scaling-stroke"/>`);
            handle('move', { x: mask.cx, y: mask.cy }, t('controls.ellipseMove.aria', null, '마스크 위치 이동'));
            handle('size', world(mask.rx * sw / Math.SQRT2, mask.ry * sh / Math.SQRT2), t('controls.ellipseSize.aria', null, '마스크 전체 크기 조절'), true);
            handle('radius-x', world(mask.rx * sw, 0), t('controls.ellipseRadius.aria', null, '타원 가로 반경 조절'));
            handle('eccentricity', world(0, mask.ry * sh), t('controls.eccentricity.aria', null, '타원 이심률 조절'), true);
            handle('rotate', rotation, t('controls.ellipseRotate.aria', null, '마스크 회전'));
            const innerPoint = world(-mask.rx * sw * innerScale / Math.SQRT2, -mask.ry * sh * innerScale / Math.SQRT2), center = project({ x: mask.cx, y: mask.cy }), innerProjected = project(innerPoint);
            let featherHandle = innerPoint;
            if (Math.hypot(innerProjected.x - center.x, innerProjected.y - center.y) * scale < 20) {
              featherHandle = world(-20 / scale, -20 / scale);
              parts.push(`<path d="${path([innerPoint, featherHandle])}" stroke="#bbb" stroke-width="1" vector-effect="non-scaling-stroke"/>`);
            }
            handle('feather', featherHandle, t('controls.feather.aria', null, '안쪽 페더 간격 조절'), true);
          }
        } else if(mask.kind==='linear') {
          const half = mask.width * sw / 2, reach = Math.hypot(sw, sh) * 2;
          const sign=mask.inverted?-1:1,unit=1/scale;
          const arrow=[world(0,-20*unit),world(sign*20*unit,-20*unit),world(sign*14*unit,-26*unit),world(sign*20*unit,-20*unit),world(sign*14*unit,-14*unit)];
          for(const stroke of ['#111','#fff'])parts.push(`<path pointer-events="none" d="${path(arrow)}" fill="none" stroke="${stroke}" stroke-width="${stroke==='#111'?4:2}" vector-effect="non-scaling-stroke"/>`);
          for (const offset of [-half, 0, half]) parts.push(`<path class="mask-boundary" d="${path([world(offset, -reach), world(offset, reach)])}" fill="none" stroke="#eee" stroke-width="1" stroke-dasharray="${offset ? '4 3' : 'none'}" vector-effect="non-scaling-stroke"/>`);
          if (selected.length === 1) { handle('move', world(0, 0), t('controls.linearMove.aria', null, '마스크 위치 이동')); handle('size', world(half, 0), t('controls.linearSize.aria', null, '마스크 전체 크기 조절'), true); handle('rotate', world(half + 30 / scale, 0), t('controls.linearRotate.aria', null, '마스크 회전')); }
        }
      }
      layer.innerHTML=parts.join('');layer.classList.toggle('brush-editing',selected[0]?.kind==='brush');layer.dataset.overlayVisible=String(this.showMaskOverlay);this.syncMaskParameters();
    }
    mountMaskPanel(host) {
      host.innerHTML=`<section class="tool-group right-mask-workspace" aria-label="${escapeUI(t('controls.mask.aria', null, '마스킹'))}"></section>`;
      this.mountMask(host.querySelector('.right-mask-workspace'));
    }
    mountCropTouchControls(editor) {
      const controls=document.createElement('div');controls.className='crop-touch-controls';controls.setAttribute('role','toolbar');controls.setAttribute('aria-label',t('controls.cropTools.aria', null, '자르기 도구'));
      const icon=paths=>`<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
      controls.innerHTML=`<button type="button" data-crop-action="ratio" data-i18n-aria="controls.ratio.aria" aria-label="${escapeUI(t('controls.ratio.aria', null, '자르기 종횡비 설정'))}" aria-haspopup="menu" aria-expanded="false">${escapeUI(t('controls.ratio.label', null, '비율 ▾'))}</button>`+
        `<button type="button" data-crop-action="lock" data-i18n-aria="controls.lock.aria" aria-label="${escapeUI(t('controls.lock.aria', null, '자르기 화면비 잠금'))}" aria-pressed="false"></button>`+
        `<button type="button" data-crop-action="turn" data-i18n-aria="controls.turn.aria" aria-label="${escapeUI(t('controls.turn.aria', null, '오른쪽으로 90도 회전'))}">`+icon(`<path d="M20 9V3m0 6h-6M20 9a8 8 0 1 0 0 7"/>`)+`</button>`+
        `<button type="button" data-crop-action="flip" data-i18n-aria="controls.flip.aria" aria-label="${escapeUI(t('controls.flip.aria', null, '자르기 좌우 반전'))}" aria-pressed="false">`+icon(`<path d="M12 3v18" stroke-dasharray="2 3"/><path d="M9 5 3 19h6V5Zm6 0 6 14h-6V5Z"/>`)+`</button>`;
      editor.append(controls);
      controls.querySelector('[data-crop-action="lock"]').addEventListener('click',()=>this.toggleCropLock());
      controls.querySelector('[data-crop-action="turn"]').addEventListener('click',()=>this.editCrop(c=>({...c,rotation:cropAngle(c.rotation+90)})));
      controls.querySelector('[data-crop-action="flip"]').addEventListener('click',()=>this.flipCropHorizontal());
      controls.addEventListener('click',event=>{
        if(event.detail>0&&event.target.closest('[data-crop-action="turn"],[data-crop-action="flip"]'))editor.focus({preventScroll:true});
      });
      const ratio=controls.querySelector('[data-crop-action="ratio"]'),menu=document.createElement('div');menu.className='crop-ratio-menu';menu.setAttribute('popover','auto');menu.setAttribute('role','menu');menu.setAttribute('aria-label',t('controls.ratioMenu.aria', null, '자르기 종횡비'));
      menu.id='crop-ratio-menu';ratio.setAttribute('aria-controls',menu.id);document.body.append(menu);this.cropRatioMenu=menu;
      for(const [value,label] of [['free',t('controls.ratio.free', null, '자유')],['original',t('controls.ratio.original', null, '원본')],['1','1:1'],['1.5','3:2'],['0.6666666667','2:3'],['1.3333333333','4:3'],['0.75','3:4'],['1.7777777778','16:9'],['0.5625','9:16']]){
        const choice=document.createElement('button');choice.type='button';choice.dataset.cropRatio=value;choice.textContent=label;choice.setAttribute('role','menuitemradio');choice.setAttribute('aria-checked','false');
        choice.addEventListener('click',()=>{this.setCropRatio(value,false);menu.hidePopover();ratio.focus({preventScroll:true});});menu.append(choice);
      }
      ratio.addEventListener('click',()=>{
        if(menu.matches(':popover-open')){menu.hidePopover();return;}
        menu.showPopover();const r=ratio.getBoundingClientRect();menu.style.left=`${Math.max(8,Math.min(r.right-menu.offsetWidth,innerWidth-menu.offsetWidth-8))}px`;menu.style.top=`${Math.max(8,Math.min(r.bottom+4,innerHeight-menu.offsetHeight-8))}px`;
        (menu.querySelector('[aria-checked="true"]')||menu.firstElementChild).focus({preventScroll:true});
      });
      menu.addEventListener('toggle',()=>ratio.setAttribute('aria-expanded',String(menu.matches(':popover-open'))));
      menu.addEventListener('keydown',event=>{
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();menu.hidePopover();ratio.focus({preventScroll:true});return;}
        const buttons=[...menu.children],at=buttons.indexOf(document.activeElement);let target;
        if(event.key==='ArrowDown')target=buttons[(at+1)%buttons.length];if(event.key==='ArrowUp')target=buttons[(at+buttons.length-1)%buttons.length];if(event.key==='Home')target=buttons[0];if(event.key==='End')target=buttons.at(-1);
        if(target){event.preventDefault();target.focus();}
      });
      this.syncCropTouchControls({...cropDefaults,...this.controller.getSettings().crop});
    }
    syncCropTouchControls(crop) {
      const controls=this.cropEditor?.querySelector('.crop-touch-controls');if(!controls)return;
      const locked=crop.locked??(crop.ratio!=='free'),lock=controls.querySelector('[data-crop-action="lock"]');
      lock.setAttribute('aria-pressed',String(locked));lock.innerHTML=`<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="2"/><path d="${locked?'M8 10V7a4 4 0 0 1 8 0v3':'M8 10V7a4 4 0 0 1 8 0'}"/><path d="M12 14v3"/></svg>`;
      controls.querySelector('[data-crop-action="flip"]').setAttribute('aria-pressed',String(!!crop.flipX));
      const choice=[...(this.cropRatioMenu?.children||[])].find(n=>n.dataset.cropRatio===crop.ratio);
      controls.querySelector('[data-crop-action="ratio"]').textContent=(choice?.textContent||t('controls.ratio.fallback', null, '비율'))+' ▾';
      for(const button of this.cropRatioMenu?.children||[])button.setAttribute('aria-checked',String(button===choice));
    }
    bindCropPinch(editor) {
      const points=new Map();let pinch=null,swallowing=false;
      const finish=cancel=>{
        if(!pinch)return;
        const entry=pinch;pinch=null;swallowing=points.size>0;
        this.cropGestureCleanup=null;this.cropGestureCancel=null;this.cropDragging=false;this.cropRotating=false;this.cropPinchActive=false;
        if(cancel&&entry.key===this.controller.getEditingKey?.())this.controller.edit(settings=>settings.crop=structuredClone(entry.original),{deferPreview:true});
        for(const id of points.keys())if(editor.hasPointerCapture(id))editor.releasePointerCapture(id);
        this.syncCropControls();this.drawCropEditor();
      };
      editor.addEventListener('touchstart',event=>{if(event.touches.length>1)event.preventDefault();},{passive:false});
      editor.addEventListener('pointerdown',event=>{
        if(document.body.dataset.mobileWorkspace!=='true'||event.pointerType!=='touch'||!this.cropFullFrame)return;
        if(!points.size)swallowing=false;
        points.set(event.pointerId,{x:event.clientX,y:event.clientY,blocked:!!event.target.closest('button')});
        if(points.size<2)return;
        event.preventDefault();event.stopPropagation();
        if(swallowing)return;
        if(points.size>2){finish(true);swallowing=true;return;}
        this.cropGestureCancel?.();
        const pair=[...points.values()];if(pair.some(p=>p.blocked)){swallowing=true;return;}
        const distance=Math.hypot(pair[0].x-pair[1].x,pair[0].y-pair[1].y);if(distance<1)return;
        const original=structuredClone(this.controller.getSettings().crop),crop={...cropDefaults,...original},frame=this.cropFullFrame;
        pinch={original,key:this.cropEditingKey,distance,scale:E.cropScale(crop,frame.width,frame.height)};
        this.cropDragging=true;this.cropRotating=false;this.cropPinchActive=true;
        this.cropGestureCleanup=()=>finish(false);this.cropGestureCancel=()=>finish(true);
        for(const id of points.keys())editor.setPointerCapture(id);
      },true);
      editor.addEventListener('pointermove',event=>{
        const point=points.get(event.pointerId);if(!point)return;
        point.x=event.clientX;point.y=event.clientY;
        if(!pinch&&!swallowing)return;
        event.preventDefault();event.stopPropagation();if(!pinch)return;
        const pair=[...points.values()],distance=Math.hypot(pair[0].x-pair[1].x,pair[0].y-pair[1].y),frame=this.cropFullFrame;
        const minimum=E.cropScale({...cropDefaults,...pinch.original,zoom:1,fit:'cover'},frame.width,frame.height);
        const zoom=Math.max(minimum,Math.min(Math.max(16,minimum),pinch.scale*distance/pinch.distance));
        this.editCrop(c=>({...c,zoom}));
      },true);
      const end=event=>{
        if(!points.has(event.pointerId))return;
        points.delete(event.pointerId);
        if(pinch||swallowing){event.stopPropagation();if(pinch)finish(event.type==='pointercancel');}
        if(!points.size)swallowing=false;
      };
      editor.addEventListener('pointerup',end,true);editor.addEventListener('pointercancel',end,true);
      editor.addEventListener('lostpointercapture',event=>{if(event.target===editor&&pinch)finish(true);},true);
    }
    bindCropBlankRotation(editor) {
      editor.addEventListener('pointerdown',event=>{
        if(document.body.dataset.mobileWorkspace!=='true')return;
        if(event.isPrimary===false){this.cropGestureCancel?.();return;}
        if(event.button!==0||this.cropDragging||!this.cropFullFrame||event.target.closest('button'))return;
        const layer=editor.querySelector('.crop-editor-border'),r=layer.getBoundingClientRect(),original=structuredClone(this.controller.getSettings().crop),c={...cropDefaults,...original};
        const center={x:r.x+(c.x+c.w/2)*r.width,y:r.y+(c.y+c.h/2)*r.height};
        if(event.clientX>=r.x+c.x*r.width&&event.clientX<=r.x+(c.x+c.w)*r.width&&event.clientY>=r.y+c.y*r.height&&event.clientY<=r.y+(c.y+c.h)*r.height)return;
        if(Math.hypot(event.clientX-center.x,event.clientY-center.y)<16)return;
        event.preventDefault();event.stopPropagation();editor.setPointerCapture(event.pointerId);this.cropDragging=true;this.cropRotating=true;this.drawCropEditor();
        const key=this.cropEditingKey,angle=at=>Math.atan2(at.clientY-center.y,at.clientX-center.x)*180/Math.PI;let previous=angle(event),rotation=c.rotation;
        const move=at=>{if(at.pointerId!==event.pointerId)return;const current=angle(at);rotation=cropAngle(rotation+cropAngle(current-previous)*.5);previous=current;this.editCrop(c=>({...c,rotation}));};
        const finish=at=>{
          if(at.pointerId!==event.pointerId)return;
          editor.removeEventListener('pointermove',move);editor.removeEventListener('pointerup',finish);editor.removeEventListener('pointercancel',finish);editor.removeEventListener('lostpointercapture',finish);
          this.cropGestureCleanup=null;this.cropGestureCancel=null;this.cropDragging=false;this.cropRotating=false;
          if(editor.hasPointerCapture(event.pointerId))editor.releasePointerCapture(event.pointerId);
          if(at.type!=='pointerup'&&key===this.controller.getEditingKey?.())this.controller.edit(settings=>settings.crop=structuredClone(original),{deferPreview:true});
          this.syncCropControls();this.drawCropEditor();
        };
        this.cropGestureCleanup=()=>finish({pointerId:event.pointerId,type:'pointerup'});this.cropGestureCancel=()=>finish({pointerId:event.pointerId,type:'pointercancel'});
        editor.addEventListener('pointermove',move);editor.addEventListener('pointerup',finish);editor.addEventListener('pointercancel',finish);editor.addEventListener('lostpointercapture',finish);
      });
    }
    setCropRatio(value, portrait) {
      this.editCrop(c=>{
        c={...c,ratio:value,locked:value!=='free'}; delete c.lockRatio;
        if(portrait!==undefined)c.portrait=portrait;
        const r=c.ratio==='free'?null:cropAspect({...c,locked:true},this.cropAspectRatio());
        if(r){c.w=Math.min(.9,.9*r);c.h=c.w/r;c.x=(1-c.w)/2;c.y=(1-c.h)/2;}
        return c;
      });
    }
    toggleCropLock() {
      this.editCrop(c=>({...c,locked:!(c.locked??(c.ratio!=='free')),lockRatio:c.w*this.cropAspectRatio()/c.h}));
    }
    flipCropHorizontal() {
      // Reflect the displayed orientation: R(-angle) F = F R(angle).
      this.editCrop(c=>({...c,x:Math.max(0,1-c.x-c.w),...(c.offsetX!==undefined?{offsetX:-c.offsetX}:{}),flipX:!c.flipX,rotation:cropAngle(-c.rotation)}));
    }
    mountCrop(host) {
      host.innerHTML = `<h3>${escapeUI(t('controls.crop.heading', null, '자르기 · 회전'))} <button type="button" class="group-reset" aria-label="${escapeUI(t('controls.cropReset.aria', null, '자르기 · 회전 기본값'))}">↺</button></h3><button type="button" class="tool-action crop-image-edit">${escapeUI(t('controls.cropEdit.label', null, '이미지에서 조절'))}</button><div class="crop-fields"></div>`;
      const disabled=!this.controller.hasSelection(), crop={...cropDefaults,...this.controller.getSettings().crop};
      const editImage=host.querySelector('.crop-image-edit');editImage.disabled=disabled;editImage.addEventListener('click',()=>{this.beginCropEditing();this.cropEditor?.focus({preventScroll:true});});
      const reset=()=>{this.editCrop(()=>null);this.mountCrop(host);};
      host.querySelector('.group-reset').disabled=disabled;host.querySelector('.group-reset').addEventListener('click',reset);
      const fields=host.querySelector('.crop-fields'),ratio=document.createElement('select');ratio.setAttribute('aria-label',t('controls.cropRatio.aria', null, '자르기 종횡비'));ratio.disabled=disabled;
      for(const [value,label] of [['free',t('controls.cropRatio.free', null, '자유')],['original',t('controls.cropRatio.original', null, '원본')],['1','1:1'],['1.5','3:2'],['1.3333333333','4:3'],['1.7777777778','16:9'],['0.6666666667','2:3']]){const option=document.createElement('option');option.value=value;option.textContent=label;ratio.append(option);}ratio.value=crop.ratio;fields.append(ratio);
      const setPreset=c=>{delete c.lockRatio;const r=c.ratio==='free'?null:cropAspect({...c,locked:true},this.cropAspectRatio());if(r){c.w=Math.min(.9,.9*r);c.h=c.w/r;c.x=(1-c.w)/2;c.y=(1-c.h)/2;}return c;};
      ratio.addEventListener('change',()=>{const value=ratio.value;this.editCrop(c=>setPreset({...c,ratio:value,locked:value!=='free'}));this.mountCrop(host);});
      const portrait=document.createElement('label');portrait.className='crop-portrait';portrait.innerHTML=`<input type="checkbox" aria-label="${escapeUI(t('controls.cropPortrait.aria', null, '자르기 세로모드'))}">${escapeUI(t('controls.cropPortrait.label', null, '세로모드'))}`;const portraitInput=portrait.querySelector('input');portraitInput.checked=!!crop.portrait;portraitInput.disabled=disabled;
      portraitInput.addEventListener('change',()=>{const checked=portraitInput.checked;this.editCrop(c=>setPreset({...c,portrait:checked}));this.mountCrop(host);});fields.append(portrait);
      for(const [key,[label,aria],min,max,step] of [['x',[t('controls.cropX.label', null, '자르기 X'), t('controls.cropX.aria', null, '자르기 X')],0,.95,.01],['y',[t('controls.cropY.label', null, '자르기 Y'), t('controls.cropY.aria', null, '자르기 Y')],0,.95,.01],['w',[t('controls.cropWidth.label', null, '자르기 너비'), t('controls.cropWidth.aria', null, '자르기 너비')],.05,1,.01],['h',[t('controls.cropHeight.label', null, '자르기 높이'), t('controls.cropHeight.aria', null, '자르기 높이')],.05,1,.01],['rotation',[t('controls.cropRotation.label', null, '회전'), t('controls.cropRotation.aria', null, '회전')],-180,180,.5]]){
        if(key==='h'){
          const lock=document.createElement('button');lock.type='button';lock.className='crop-size-lock';lock.setAttribute('aria-label',t('controls.cropLock.aria', null, '자르기 화면비 잠금'));lock.disabled=disabled;
          lock.addEventListener('click',()=>this.toggleCropLock());fields.append(lock);
        }
        this.rangeField(fields,label,crop[key],min,max,step,value=>this.editCrop(c=>{
          const r=cropAspect(c,this.cropAspectRatio());c[key]=value;
          if(r&&['w','h'].includes(key)){if(key==='w')c.h=c.w/r;else c.w=c.h*r;const scale=Math.min(1,1/c.w,1/c.h);c.w*=scale;c.h*=scale;}
          c.x=Math.max(0,Math.min(1-c.w,c.x));c.y=Math.max(0,Math.min(1-c.h,c.y));return c;
        }),['w','h'].includes(key)?1:0,aria);
        fields.lastElementChild.querySelector('input[type=range]').dataset.cropField=key;
      }
      const turn=document.createElement('button');turn.className='tool-action';turn.textContent=t('controls.cropTurn.label', null, '90° 회전');turn.disabled=disabled;turn.addEventListener('click',()=>this.editCrop(c=>({...c,rotation:cropAngle(c.rotation+90)})));fields.append(turn);
      const flip=document.createElement('button');flip.type='button';flip.className='tool-action crop-flip-horizontal';flip.textContent=t('controls.cropFlip.label', null, '좌우 반전');flip.disabled=disabled;flip.setAttribute('aria-label',t('controls.cropFlip.aria', null, '자르기 좌우 반전'));flip.addEventListener('click',()=>this.flipCropHorizontal());fields.append(flip);
      for(const control of [turn,flip])control.addEventListener('click',event=>{
        if(event.detail>0)this.cropEditor?.focus({preventScroll:true});
      });
      const resetButton=document.createElement('button');resetButton.className='tool-action ui-reset';resetButton.textContent=t('controls.cropReset.label', null, '자르기 초기화');resetButton.disabled=disabled;resetButton.addEventListener('click',reset);fields.append(resetButton);
      this.syncCropControls();
    }
    cropAspectRatio() { return this.cropFullFrame ? this.cropFullFrame.width/this.cropFullFrame.height : this.inputAspect||1.5; }
    editCrop(change) {
      this.beginCropEditing();
      this.controller.edit(settings=>{const next=change({...cropDefaults,...settings.crop});settings.crop=next?{...next,fit:'cover'}:null;},{deferPreview:true});
      this.syncCropControls();this.drawCropEditor();
    }
    syncCropEditing() {
      const visible=this.controller.hasSelection()&&!!queryUI('.right-content .crop-section');
      if(this.cropEditing&&(!visible||this.cropEditingKey!==this.controller.getEditingKey?.()))this.finishCropEditing();
    }
    beginCropEditing() {
      if(!this.controller.hasSelection())return;
      const key=this.controller.getEditingKey?.();
      if(this.cropEditing&&this.cropEditingKey===key){this.drawCropEditor();return;}
      if(this.cropEditing)this.finishCropEditing();
      this.cropEditing=true;this.cropEditingKey=key;this.cropEntry=structuredClone(this.controller.getSettings().crop);this.controller.prepareCropEditing?.();
      const view=queryUI('.live-view'),editor=document.createElement('div');editor.className='main-crop-editor';editor.tabIndex=-1;editor.setAttribute('role','group');editor.setAttribute('aria-label',t('controls.cropEditor.aria', null, '중앙 이미지 자르기 편집'));
      editor.innerHTML=`<div class="crop-editor-stage"><canvas class="crop-editor-image"></canvas><svg class="crop-editor-border" viewBox="0 0 1 1" preserveAspectRatio="none" role="group" data-i18n-aria="controls.border.aria" aria-label="${escapeUI(t('controls.border.aria', null, '자르기 테두리'))}" tabindex="0"></svg></div><div class="crop-editor-toolbar"><span data-i18n="controls.crop.guide">${escapeUI(t('controls.crop.guide', null, 'Enter 완료 · Esc 취소 · Shift 미세 회전'))}</span><button type="button" class="crop-editor-cancel" data-i18n="controls.cropCancel.label">${escapeUI(t('controls.cropCancel.label', null, '취소'))}</button><button type="button" class="crop-editor-done" data-i18n="controls.cropDone.label">${escapeUI(t('controls.cropDone.label', null, '완료'))}</button></div>`;
      view.dataset.cropEditing='true';view.append(editor);this.cropEditor=editor;view.scrollLeft=0;view.scrollTop=0;
      this.mountCropTouchControls(editor); this.bindCropPinch(editor); this.bindCropBlankRotation(editor);
      editor.querySelector('.crop-editor-cancel').addEventListener('click',()=>this.finishCropEditing(true));editor.querySelector('.crop-editor-done').addEventListener('click',()=>this.finishCropEditing());
      editor.addEventListener('wheel',event=>{
        if(!event.ctrlKey&&!this.cropDragging)return;
        event.preventDefault();event.stopPropagation();
        if(!event.ctrlKey||this.cropDragging||!this.cropFullFrame)return;
        const c={...cropDefaults,...this.controller.getSettings().crop,fit:'cover'},frame=this.cropFullFrame;
        const minimum=E.cropScale({...c,zoom:1},frame.width,frame.height),current=E.cropScale(c,frame.width,frame.height);
        const unit=event.deltaMode===1?16:event.deltaMode===2?editor.clientHeight:1;
        const zoom=Math.max(minimum,Math.min(Math.max(16,minimum),current*Math.exp(-event.deltaY*unit*.002)));
        if(Math.abs(zoom-current)>1e-12)this.editCrop(crop=>({...crop,zoom}));
      },{passive:false});
      const layer=editor.querySelector('svg');
      layer.addEventListener('pointerdown',event=>{
        const target=event.target.closest('[data-crop-handle]');if(event.button!==0||!target||!this.cropFullFrame||this.cropDragging)return;
        if(document.body.dataset.mobileWorkspace==='true'&&target.dataset.cropHandle==='move'){
          const hit=target.getBoundingClientRect();
          // Touch target adjustment can select the move rect from outside its bounds.
          if(event.clientX<hit.left||event.clientX>hit.right||event.clientY<hit.top||event.clientY>hit.bottom)return;
        }
        event.preventDefault();event.stopPropagation();target.focus({preventScroll:true});layer.setPointerCapture(event.pointerId);this.cropDragging=true;
        const original=structuredClone(this.controller.getSettings().crop),start={...cropDefaults,...original},rect=layer.getBoundingClientRect(),x=event.clientX,y=event.clientY,handle=target.dataset.cropHandle,aspect=this.cropAspectRatio();
        this.cropRotating=handle.startsWith('rotate-');this.drawCropEditor();
        const center={x:rect.x+(start.x+start.w/2)*rect.width,y:rect.y+(start.y+start.h/2)*rect.height};
        const pointerAngle=at=>Math.atan2(at.clientY-center.y,at.clientX-center.x)*180/Math.PI;
        let previous=pointerAngle(event),rotation=start.rotation;
        const move=at=>{
          if(at.pointerId!==event.pointerId)return;
          if(handle.startsWith('rotate-')){const angle=pointerAngle(at);rotation=cropAngle(rotation+cropAngle(angle-previous)*(at.shiftKey ? 1/8 : 1));previous=angle;this.editCrop(c=>({...c,rotation}));}
          else if(handle==='move')this.editCrop(()=>E.panCrop(start,(at.clientX-x)/rect.width,(at.clientY-y)/rect.height,this.cropFullFrame.width,this.cropFullFrame.height));
          else this.applyCropRect(cropDragRect(start,handle,(at.clientX-x)/rect.width,(at.clientY-y)/rect.height,aspect));
        };
        const finish=at=>{
          if(at.pointerId!==event.pointerId)return;
          layer.removeEventListener('pointermove',move);layer.removeEventListener('pointerup',finish);layer.removeEventListener('pointercancel',finish);layer.removeEventListener('lostpointercapture',finish);this.cropGestureCleanup=null;this.cropGestureCancel=null;this.cropDragging=false;this.cropRotating=false;
          if(layer.hasPointerCapture(event.pointerId))layer.releasePointerCapture(event.pointerId);
          if(at.type!=='pointerup'){this.controller.edit(settings=>settings.crop=structuredClone(original),{deferPreview:true});this.syncCropControls();this.drawCropEditor();}
          else this.drawCropEditor();
        };
        this.cropGestureCleanup=()=>finish({pointerId:event.pointerId,type:'pointerup'});this.cropGestureCancel=()=>finish({pointerId:event.pointerId,type:'pointercancel'});
        layer.addEventListener('pointermove',move);layer.addEventListener('pointerup',finish);layer.addEventListener('pointercancel',finish);layer.addEventListener('lostpointercapture',finish);
      });
      layer.addEventListener('keydown',event=>{
        const handle=event.target.closest('[data-crop-handle]')?.dataset.cropHandle||'move',direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];if(!direction||!this.cropFullFrame)return;
        event.preventDefault();event.stopPropagation();
        if(handle.startsWith('rotate-')){this.editCrop(c=>({...c,rotation:cropAngle(c.rotation+(direction[0]||direction[1])*(event.shiftKey ? 1/8 : 1))}));return;}
        const step=event.shiftKey?v5Prefs.shiftSensitivity:1;
        if(handle==='move')this.editCrop(c=>E.panCrop(c,direction[0]*step/this.cropFullFrame.width,direction[1]*step/this.cropFullFrame.height,this.cropFullFrame.width,this.cropFullFrame.height));
        else this.applyCropRect(cropDragRect({...cropDefaults,...this.controller.getSettings().crop},handle,direction[0]*step/this.cropFullFrame.width,direction[1]*step/this.cropFullFrame.height,this.cropAspectRatio()));
      });
      editor.addEventListener('keydown',event=>{if(event.key!=='Enter'||event.defaultPrevented||event.target.closest('button'))return;event.preventDefault();event.stopPropagation();this.finishCropEditing();});
      this.cropEscape=event=>{
        if(event.key!=='Escape'||event.defaultPrevented||event.isComposing||document.querySelector('dialog:modal,dialog[open],[popover]:popover-open:not(.v5-toast)'))return;
        event.preventDefault();event.stopPropagation();this.finishCropEditing(true);
      };
      document.addEventListener('keydown',this.cropEscape);
      this.cropObserver=new ResizeObserver(()=>this.drawCropEditor());this.cropObserver.observe(view);this.refreshCropEditor();this.syncCropControls();
    }
    finishCropEditing(cancel=false) {
      if(!this.cropEditing)return;
      document.removeEventListener('keydown',this.cropEscape);
      const same=this.cropEditingKey===this.controller.getEditingKey?.(),entry=this.cropEntry;
      this.cropGestureCleanup?.();this.cropEditing=false;this.cropDragging=false;this.cropRotating=false;this.cropRenderGeneration=(this.cropRenderGeneration||0)+1;this.cropSnapshotPending=false;
      this.cropRenderer?.dispose();this.cropRenderer=null;this.cropObserver?.disconnect();
      const canvas=this.cropEditor?.querySelector('canvas');if(canvas){canvas.width=0;canvas.height=0;}
      this.cropRatioMenu?.remove();this.cropRatioMenu=null;
      this.cropEditor?.remove();this.cropEditor=null;this.cropFullFrame=null;this.cropEntry=null;
      queryUI('.live-view').removeAttribute('data-crop-editing');
      if(cancel&&same)this.controller.edit(settings=>settings.crop=structuredClone(entry),{deferPreview:true});
      if(same)this.controller.commitCropPreview?.(entry,cropDefaults);
      const host=queryUI('.crop-section');if(host)this.mountCrop(host);
      if(same)this.controller.restoreCropView?.();
    }
    applyCropRect(rect) { this.editCrop(()=>({...rect})); }
    syncCropControls() {
      const host=queryUI('.crop-section');if(!host)return;const crop={...cropDefaults,...this.controller.getSettings().crop};

      for(const input of host.querySelectorAll('input[type="range"]')){const key=input.dataset.cropField;input.value=crop[key];const output=input.closest('label').querySelector('output');if(output)this.setRangeOutput(output,crop[key]);}
      const flip=host.querySelector('.crop-flip-horizontal');if(flip)flip.setAttribute('aria-pressed',String(!!crop.flipX));
      this.syncCropTouchControls(crop);
      host.querySelector('select').value=crop.ratio;host.querySelector('.crop-image-edit').setAttribute('aria-pressed',String(!!this.cropEditing));
      const lock=host.querySelector('.crop-size-lock'),locked=crop.locked??(crop.ratio!=='free');lock.setAttribute('aria-pressed',String(locked));lock.textContent=locked?'🔒':'🔓';lock.title=locked?t('controls.unlock.title', null, '화면비 잠금 해제'):t('controls.lock.title', null, '현재 화면비 잠금');host.querySelector('.crop-portrait input').checked=!!crop.portrait;
    }
    async refreshCropEditor(invalidate=false) {
      if(!this.cropEditing)return;
      if(invalidate){this.cropFullFrame=null;this.cropSnapshotPending=false;}
      this.drawCropEditor();if(this.cropFullFrame||this.cropSnapshotPending)return;
      const generation=this.cropRenderGeneration=(this.cropRenderGeneration||0)+1,key=this.cropEditingKey;this.cropSnapshotPending=true;
      this.cropEditor.setAttribute('aria-busy','true');
      try{
        this.cropRenderer ||= new root.PreviewRenderer(E);
        const result=await this.controller.renderCropSnapshot(this.cropRenderer);
        if(!result||!this.cropEditing||generation!==this.cropRenderGeneration||key!==this.controller.getEditingKey?.())return;
        this.cropFullFrame=result.frame;const canvas=this.cropEditor.querySelector('canvas');
        this.controller.paintFrame(canvas,result.frame);delete this.cropEditor.dataset.previewFailed;this.cropEditor.setAttribute('aria-label',t('controls.cropEditor.aria', null, '중앙 이미지 자르기 편집'));this.cropEditor.removeAttribute('aria-busy');this.drawCropEditor();
      }catch(error){if(this.cropEditor&&generation===this.cropRenderGeneration){this.cropEditor.dataset.previewFailed='true';this.cropEditor.setAttribute('aria-label',t('controls.cropError.aria', null, '자르기 미리보기를 표시할 수 없습니다.'));this.cropEditor.removeAttribute('aria-busy');}}
      finally{if(generation===this.cropRenderGeneration)this.cropSnapshotPending=false;}
    }
    drawCropEditor() {
      if(!this.cropEditing||!this.cropEditor||!this.cropFullFrame)return;
      const frame=this.cropFullFrame,view=queryUI('.live-view'),stage=this.cropEditor.querySelector('.crop-editor-stage'),toolbar=this.cropEditor.querySelector('.crop-editor-toolbar'),mobile=document.body.dataset.mobileWorkspace==='true';
      const top=mobile?this.cropEditor.querySelector('.crop-touch-controls').offsetHeight+36:40;
      const availableWidth=Math.max(1,view.clientWidth-(mobile?64:80)),availableHeight=Math.max(1,view.clientHeight-(mobile?top+32:toolbar.offsetHeight+92));
      const width=Math.min(availableWidth,availableHeight*frame.width/frame.height),height=width*frame.height/frame.width;
      stage.style.width=`${width}px`;stage.style.height=`${height}px`;stage.style.top=`${top+(availableHeight-height)/2}px`;
      const c={...cropDefaults,...this.controller.getSettings().crop},right=c.x+c.w,bottom=c.y+c.h,layer=stage.querySelector('svg'),hitSize=mobile?44:18,gripSize=mobile?12:9;
      layer.setAttribute('viewBox',`0 0 ${width} ${height}`);
      const canvas=stage.querySelector('canvas');canvas.style.transform=`translate(${(c.offsetX||0)*width}px,${(c.offsetY||0)*height}px) rotate(${c.rotation}deg) scale(${E.cropScale(c,frame.width,frame.height)}) scaleX(${c.flipX?-1:1})`;canvas.dataset.rotation=String(c.rotation);
      const points=[['nw',c.x,c.y,t('controls.crop.nw', null, '왼쪽 위')],['n',c.x+c.w/2,c.y,t('controls.crop.n', null, '위쪽')],['ne',right,c.y,t('controls.crop.ne', null, '오른쪽 위')],['e',right,c.y+c.h/2,t('controls.crop.e', null, '오른쪽')],['se',right,bottom,t('controls.crop.se', null, '오른쪽 아래')],['s',c.x+c.w/2,bottom,t('controls.crop.s', null, '아래쪽')],['sw',c.x,bottom,t('controls.crop.sw', null, '왼쪽 아래')],['w',c.x,c.y+c.h/2,t('controls.crop.w', null, '왼쪽')]];
      const rotations=[['rotate-n',c.x+c.w/2,c.y-25/height,t('controls.rotate.n', null, '위쪽')],['rotate-e',right+25/width,c.y+c.h/2,t('controls.rotate.e', null, '오른쪽')],['rotate-s',c.x+c.w/2,bottom+25/height,t('controls.rotate.s', null, '아래쪽')],['rotate-w',c.x-25/width,c.y+c.h/2,t('controls.rotate.w', null, '왼쪽')]];
      if(!layer.children.length)layer.innerHTML=`<path class="crop-outside" fill-rule="evenodd"/><rect class="crop-move" data-crop-handle="move" role="button" tabindex="0" aria-label="${escapeUI(t('controls.move.aria', null, '배경 사진 이동'))}"/><path class="crop-grid"/><rect class="crop-outline"/>`+points.map(([handle,x,y,name])=>`<g data-crop-handle="${handle}" role="button" tabindex="0" aria-label="${escapeUI(t('controls.cropHandle.aria', { name }, '{name} 자르기 조절'))}"><rect class="crop-hit"/><rect class="crop-grip"/></g>`).join('')+rotations.map(([handle,x,y,name])=>`<g data-crop-handle="${handle}" role="button" tabindex="0" aria-label="${escapeUI(t('controls.rotateHandle.aria', { name }, '{name} 회전 핸들'))}"><rect class="crop-hit"/><ellipse class="crop-rotate-grip"/></g>`).join('');
      const locale=globalThis.JSPEi18n?.getLocale?.();
      if(locale && layer.dataset.locale!==locale){
        layer.dataset.locale=locale;
        layer.querySelector('[data-crop-handle="move"]').setAttribute('aria-label',t('controls.move.aria', null, '배경 사진 이동'));
        for(const [handle,,,name] of [...points,...rotations]){
          const label=handle.startsWith('rotate-')?t('controls.rotateHandle.aria', { name }, '{name} 회전 핸들'):t('controls.cropHandle.aria', { name }, '{name} 자르기 조절');
          layer.querySelector('[data-crop-handle="'+handle+'"]').setAttribute('aria-label',label);
        }
      }
      const attrs=(element,values)=>{for(const [key,value] of Object.entries(values))element.setAttribute(key,String(value));};
      let fineGrid=layer.querySelector('.crop-fine-grid');
      if(!fineGrid){fineGrid=document.createElementNS(NS,'path');fineGrid.classList.add('crop-fine-grid');layer.querySelector('.crop-grid').before(fineGrid);}
      fineGrid.style.display=this.cropRotating?'':'none';
      if(this.cropRotating)fineGrid.setAttribute('d',Array.from({length:26},(_,i)=>i+1).filter(i=>i%9).map(i=>`M${(c.x+c.w*i/27)*width} ${c.y*height}V${bottom*height}M${c.x*width} ${(c.y+c.h*i/27)*height}H${right*width}`).join(''));
      // Shade outside the crop across the live view, without clipping the image.
      layer.querySelector('.crop-outside').setAttribute('d',`M${-view.clientWidth} ${-view.clientHeight}H${2*view.clientWidth}V${2*view.clientHeight}H${-view.clientWidth}Z M${c.x*width} ${c.y*height}V${bottom*height}H${right*width}V${c.y*height}Z`);
      for(const selector of ['.crop-move','.crop-outline'])attrs(layer.querySelector(selector),{x:c.x*width,y:c.y*height,width:c.w*width,height:c.h*height});
      layer.querySelector('.crop-grid').setAttribute('d',[1,2].map(i=>`M${(c.x+c.w*i/3)*width} ${c.y*height}V${bottom*height}M${c.x*width} ${(c.y+c.h*i/3)*height}H${right*width}`).join(''));
      for(const [handle,x,y] of [...points,...rotations]){const g=layer.querySelector(`[data-crop-handle="${handle}"]`);attrs(g.querySelector('.crop-hit'),{x:x*width-hitSize/2,y:y*height-hitSize/2,width:hitSize,height:hitSize});if(handle.startsWith('rotate-'))attrs(g.querySelector('ellipse'),{cx:x*width,cy:y*height,rx:7,ry:7});else attrs(g.querySelector('.crop-grip'),{x:x*width-gripSize/2,y:y*height-gripSize/2,width:gripSize,height:gripSize});}
      layer.dataset.crop=JSON.stringify(c);layer.dataset.sourceWidth=String(frame.width);layer.dataset.sourceHeight=String(frame.height);this.controller.updatePreviewInfo?.();
    }
    beginFrame(stamp,clear=false){
      this.pendingHistogram=null;
      this.frameGate ||= new root.SceneWork.FrameGate();
      this.frameGate.begin(stamp.photoId,stamp.stepId,stamp.previewFinalOutput,stamp.renderVersion);
      if(!clear)return;
      this.frame=null;this.maskFrame=null;this.photoFrame=null;this.pinDraft=null;
      this.histogramCache.clear();this.scopeCache=new WeakMap();this.scopeFrame=null;this.scopeResults?.clear();
      for(const bins of Object.values(this.bins))bins?.fill?.(0);
      for(const plot of this.plots)this.clearCurveHistogram(plot);
      const svg=queryUI('.persistent-histogram');
      svg?.replaceChildren();
      const pane=this.scopePane||this.bottomHost;
      for(const canvas of [...(pane?.querySelectorAll('.scope-card canvas')||[]),this.mobileScopeCard?.querySelector('canvas')]){
        if(canvas){canvas.width=canvas.width;this.tagFrame(canvas,stamp,true);}
      }
      for(const el of [svg,pane])if(el)this.tagFrame(el,stamp,true);
      const title=pane?.querySelector(':scope > header > span');
      if(title)title.textContent=t('scopes.loading.label', null, '스코프 · 불러오는 중');
    }
    tagFrame(el,stamp,busy=false){
      if(!el||!stamp)return;
      const ds=el.dataset;
      for(const k in stamp){
        const v=String(stamp[k]);
        if(ds[k]!==v)ds[k]=v;
      }
      const nextBusy=String(busy);
      if(el.getAttribute('aria-busy')!==nextBusy)el.setAttribute('aria-busy',nextBusy);
    }
    setFrame(frame,stamp=frame?.stamp) {
      if(this.frameGate&&(!this.frameGate.accepts(stamp)||frame?.stamp&&!this.frameGate.accepts(frame.stamp)))return false;
      this.pendingHistogram=null;
      this.frame = stamp?{...frame,stamp}:frame;
      this.scopeFrame=null;this.scopeResults?.clear();
      this.scopeCache=new WeakMap();
      this.tagFrame(this.scopePane,stamp);
      if(stamp)for(const canvas of this.scopePane?.querySelectorAll('.scope-card canvas')||[])this.tagFrame(canvas,stamp);
      this.histogramCache.clear();
      for(const [resolution,bins] of Object.entries(frame.prepared?.hist || {})) this.histogramCache.set(Number(resolution),bins);
      this.refreshCharts(); this.drawMaskFrame(); this.refreshColorMixPreview();
      this.refreshCropEditor();this.controller.syncOverlays?.();return true;
    }
    mountScopes() {
      this.closeScopeSettings();
      this.flushWheelGesture();
      const primary=this.scopes[0], picker=this.scopePane.querySelector('select');
      picker.value=!primary?'':primary.type==='vectorscope'?'vectorscope':['luma','rgb','parade'].includes(primary.mode)?'waveform-'+primary.mode:'waveform';
      picker.nextElementSibling.disabled=this.scopes.length>=4;
      const list = this.scopePane.querySelector('.scope-list');
      const emptyLabel=list.querySelector(':scope > .empty-state-label');
      for (const canvas of list.querySelectorAll('canvas')) {
        this.scopeInteraction.get(canvas)?.cancelDrag?.();
        this.chartObserver?.unobserve(canvas);
      }
      list.replaceChildren();
      this.scopes.forEach((scope, index) => {
        const type = scope.type, isParade = type === 'waveform' && scope.mode === 'parade';
        const name = isParade ? t('scopes.parade.name', null, 'RGB 퍼레이드') : type === 'waveform' ? t('scopes.waveform.name', null, '웨이브폼') : t('scopes.vector.name', null, '벡터스코프');
        const heading = isParade ? t('scopes.paradeCard.heading', null, 'RGB 퍼레이드') : type === 'waveform' ? t('scopes.waveCard.heading', null, '웨이브폼') : t('scopes.vectorCard.heading', null, '벡터스코프 · H / C');
        const card = document.createElement('section'); card.className = 'scope-card'; card.dataset.scope = type;
        card.dataset.scale = scope.scale;
        card.dataset.mode = scope.mode || 'combined';
        card.dataset.units = scope.units || 'percent';
        const pinBarMarkup = type === 'vectorscope' ? `<div class="vector-pin-bar" hidden><span class="vector-pin-bar-values"></span><button type="button" class="vector-pin-reset" aria-label="${escapeUI(t('scopes.vector.pinResetAria', null, '활성 핀 초기화'))}" title="${escapeUI(t('scopes.vector.pinResetTitle', null, '핀 보정값 초기화'))}">↺</button><button type="button" class="vector-pin-delete" aria-label="${escapeUI(t('scopes.vector.pinDeleteAria', null, '활성 핀 삭제'))}" title="${escapeUI(t('scopes.vector.pinDeleteTitle', null, '핀 삭제'))}">×</button></div>` : '';
        card.innerHTML = `<header><span>${escapeUI(heading)}</span><button type="button" class="scope-settings" aria-label="${escapeUI(t('scopes.settings.aria', { index: index + 1, name }, '{index}번 {name} 설정'))}" aria-haspopup="menu" aria-expanded="false">${escapeUI(t('scopes.settings.label', null, '설정'))}</button><button type="button" class="scope-remove" aria-label="${escapeUI(t('scopes.remove.aria', { index: index + 1 }, '{index}번 스코프 제거'))}">×</button></header><canvas tabindex="0" role="img" aria-label="${escapeUI(type === 'waveform' ? (isParade ? t('scopes.parade.aria', null, 'RGB 채널별 퍼레이드 분포') : t('scopes.waveCard.aria', null, '이미지 가로 위치별 RGB와 밝기')) : t('scopes.vectorCard.aria', null, '색조와 RGB 크로마 분포'))}"></canvas>${pinBarMarkup}`;
        card.querySelector('.scope-remove').addEventListener('click', () => { this.scopes.splice(index, 1); this.mountScopes(); });
        card.querySelector('.scope-settings').addEventListener('click', event => this.openScopeSettings(event.currentTarget, scope, card, index));
        card.tabIndex=0;
        const context=event=>{if(event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))return;if(event.defaultPrevented)return;event.preventDefault();event.stopPropagation();const rect=card.getBoundingClientRect();this.openScopeSettings(card.querySelector('.scope-settings'),scope,card,index,{x:event.type==='contextmenu'?event.clientX:rect.left+8,y:event.type==='contextmenu'?event.clientY:rect.bottom});};
        card.addEventListener('contextmenu',context);card.addEventListener('keydown',event=>{if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)context(event);});
        if (type === 'vectorscope') {
          card.dataset.centroid = scope.centroid || 'both'; card.dataset.outline = String(scope.outline !== false); card.dataset.zoom2x = String(!!scope.zoom2x);
          card.querySelector('.vector-pin-reset').addEventListener('click', () => this.resetActiveVectorPin());
          card.querySelector('.vector-pin-delete').addEventListener('click', () => this.deleteActiveVectorPin());
        }
        list.append(card);
        const canvas = card.querySelector('canvas');
        this.bindScopeCanvas(card, canvas, scope);
        this.observeChart(canvas);
      });
      if (!this.scopes.length) list.innerHTML = `<p class="scope-empty">${escapeUI(t('scopes.empty.note', null, '＋ 버튼으로 스코프를 추가하세요.'))}</p>`;
      // A chart switch does not change photo selection. Preserve the existing
      // label instead of relaying out the image and every empty-state host.
      if(emptyLabel)list.append(emptyLabel);
      this.drawScopes();
      if(!emptyLabel)this.controller.refreshEmptyStates?.();
    }
    closeScopeSettings(restoreFocus = false) {
      const menu = this.scopeSettingsMenu; if (!menu) return;
      menu.events.abort(); menu.main.remove(); menu.sub.remove(); menu.trigger.setAttribute('aria-expanded', 'false'); menu.trigger.removeAttribute('aria-controls');
      this.scopeSettingsMenu = null; if (restoreFocus && menu.trigger.isConnected) menu.trigger.focus({ preventScroll: true });
    }
    openScopeSettings(trigger, scope, card, index, point) {
      const doc = trigger.ownerDocument, view = doc.defaultView;
      for(const menu of doc.querySelectorAll('[popover]:popover-open:not(.scope-settings-menu,.v5-toast)'))menu.hidePopover();
      const same = this.scopeSettingsMenu?.trigger === trigger; this.closeScopeSettings(); if (same && !point) return;
      const name = scope.type === 'waveform' ? t('scopes.waveform.menuName', null, '웨이브폼') : t('scopes.vector.menuName', null, '벡터스코프'), prefix = t('scopes.menu.prefix', { index: index + 1, name }, '{index}번 {name}');
      const scaleOptions = [['linear',t('scopes.scale.linear', null, '선형')],['hybrid',t('scopes.scale.hybrid', null, '중간 · 선형+로그')],['log',t('scopes.scale.log', null, '로그')]], toggles = [[true,t('scopes.toggle.on', null, '켜기')],[false,t('scopes.toggle.off', null, '끄기')]];
      const fields = scope.type === 'waveform' ? [
        ['mode',t('scopes.mode.label', null, '종류'),[['luma',t('scopes.mode.luma', null, '밝기')],['combined',t('scopes.mode.combined', null, 'RGB+밝기')],['rgb','RGB'],['parade',t('scopes.mode.parade', null, 'RGB 퍼레이드')]],'combined'],
        ['units',t('scopes.units.label', null, '세로축 단위'),[['data',t('scopes.units.data', null, '실제 데이터 레벨')],['percent','0~100'],['1024','0~1024'],['255','0~255']],'percent'],
        ['scale',t('scopes.waveScale.label', null, '스케일'),scaleOptions,'hybrid'],
      ] : [
        ['scale',t('scopes.vectorScale.label', null, '스케일'),scaleOptions,'hybrid'],['zoom2x',t('scopes.zoom.label', null, '2배 확대'),toggles,false],
        ['centroid',t('scopes.centroid.label', null, '중심 표시'),[['none',t('scopes.centroid.none', null, '중심 없음')],['mean',t('scopes.centroid.mean', null, '무게중심')],['weighted',t('scopes.centroid.weighted', null, '가중무게중심')],['both',t('scopes.centroid.both', null, '둘 다')]],'both'],
        ['outline',t('scopes.outline.label', null, '윤곽선'),toggles,true],['skinGuide',t('scopes.skin.label', null, '피부색 가이드'),toggles,true],
      ];
      const main = doc.createElement('div'), sub = doc.createElement('div'), events = new view.AbortController();
      const id = `scope-settings-${this.scopeMenuSerial = (this.scopeMenuSerial || 0) + 1}`;
      for (const [node, suffix] of [[main,'menu'],[sub,'choices']]) { node.id = `${id}-${suffix}`; node.className = `scope-settings-menu scope-settings-${suffix}`; node.setAttribute('popover','manual'); node.setAttribute('role','menu'); doc.body.append(node); }
      main.setAttribute('aria-label', t('scopes.menu.aria', { prefix }, '{prefix} 설정')); trigger.setAttribute('aria-expanded','true'); trigger.setAttribute('aria-controls',main.id);
      this.scopeSettingsMenu = { trigger, main, sub, events };
      const valueOf = field => field[0] === 'skinGuide' ? this.skinGuide : scope[field[0]] ?? field[3];
      const place = (node, anchor, beside) => {
        const r = anchor.getBoundingClientRect(), width = node.offsetWidth, height = node.offsetHeight, gap = 3;
        const edge = beside ? main.getBoundingClientRect() : r;
        const left = beside ? (edge.right + gap + width <= view.innerWidth - 8 ? edge.right + gap : edge.left - width - gap) : r.right - width;
        const top = beside ? r.top : (r.bottom + gap + height <= view.innerHeight - 8 ? r.bottom + gap : r.top - height - gap);
        node.style.left = `${Math.max(8, Math.min(view.innerWidth-width-8,left))}px`; node.style.top = `${Math.max(8, Math.min(view.innerHeight-height-8,top))}px`;
      };
      const update = () => fields.forEach(field => { const button = main.querySelector(`[data-scope-option="${field[0]}"]`); button.querySelector('.scope-setting-value').textContent = field[2].find(([value])=>value===valueOf(field))?.[1] || ''; });
      const openSub = (field, button, focus) => {
        for (const item of main.querySelectorAll('button')) item.setAttribute('aria-expanded', String(item === button));
        sub.replaceChildren(); sub.setAttribute('aria-label', t('scopes.optionMenu.aria', { prefix, option: field[1] }, '{prefix} {option}'));
        for (const [value,label] of field[2]) {
          const choice = document.createElement('button'); choice.type = 'button'; choice.textContent = label; choice.setAttribute('role','menuitemradio'); choice.setAttribute('aria-checked',String(value===valueOf(field))); choice.dataset.value = String(value);
          choice.addEventListener('click', () => {
            if (field[0] === 'skinGuide') this.skinGuide = value; else { scope[field[0]] = value; card.dataset[field[0]] = String(value); if (field[0] === 'mode' && scope.type === 'waveform') { const span = card.querySelector('header > span'); if (span) span.textContent = value === 'parade' ? t('scopes.paradeCard.heading', null, 'RGB 퍼레이드') : t('scopes.waveCard.heading', null, '웨이브폼'); const picker = this.scopePane?.querySelector('select'); if (picker && index === 0) picker.value = ['luma','rgb','parade'].includes(value) ? 'waveform-' + value : 'waveform'; } }
            for (const item of sub.querySelectorAll('button')) item.setAttribute('aria-checked',String(item === choice)); update(); this.drawScopes(); this.closeScopeSettings(true);
          }); sub.append(choice);
        }
        if (!sub.matches(':popover-open')) sub.showPopover(); place(sub,button,true);
        if (focus) (sub.querySelector('[aria-checked="true"]') || sub.firstElementChild).focus();
      };
      for (const field of fields) {
        const button = document.createElement('button'); button.type = 'button'; button.dataset.scopeOption = field[0]; button.setAttribute('role','menuitem'); button.setAttribute('aria-label',t('scopes.option.aria', { option: field[1] }, '{option}')); button.setAttribute('aria-haspopup','menu'); button.setAttribute('aria-expanded','false'); button.setAttribute('aria-controls',sub.id);
        button.innerHTML = `<span>${escapeUI(field[1])}</span><span class="scope-setting-value"></span><span aria-hidden="true">›</span>`;
        button.addEventListener('click',()=>openSub(field,button,true)); button.addEventListener('pointerenter',event=>{if(event.pointerType!=='touch')openSub(field,button,false);});
        button.addEventListener('keydown',event=>{if(event.key==='ArrowRight'){event.preventDefault();openSub(field,button,true);}}); main.append(button);
      }
      const detach=doc.createElement('button');detach.type='button';detach.textContent=t('scopes.detach.label', null, '이 영역을 창모드로 분리');detach.setAttribute('role','menuitem');detach.addEventListener('click',()=>{this.closeScopeSettings();globalThis.PanelWindows?.detach('scopes');});main.append(detach);
      update(); main.showPopover(); place(main,trigger,false);if(point){main.style.left=`${Math.max(8,Math.min(point.x,view.innerWidth-main.offsetWidth-8))}px`;main.style.top=`${Math.max(8,Math.min(point.y,view.innerHeight-main.offsetHeight-8))}px`;}main.firstElementChild.focus({preventScroll:true});
      for (const node of [main,sub]) node.addEventListener('keydown',event=>{
        const buttons = [...node.querySelectorAll('button')], at = buttons.indexOf(doc.activeElement); let target;
        if(event.key==='ArrowDown')target=buttons[(at+1)%buttons.length]; if(event.key==='ArrowUp')target=buttons[(at+buttons.length-1)%buttons.length]; if(event.key==='Home')target=buttons[0]; if(event.key==='End')target=buttons.at(-1);
        if(target){event.preventDefault();target.focus();}
        if(event.key==='ArrowLeft'&&node===sub){event.preventDefault();sub.hidePopover();const owner=main.querySelector('[aria-expanded="true"]');owner?.setAttribute('aria-expanded','false');owner?.focus();}
      });
      doc.addEventListener('pointerdown',event=>{if(!main.contains(event.target)&&!sub.contains(event.target)&&!trigger.contains(event.target))this.closeScopeSettings();},{signal:events.signal});
      doc.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();this.closeScopeSettings(true);}else if(event.key==='Tab')this.closeScopeSettings(true);},{capture:true,signal:events.signal});
      view.addEventListener('resize',()=>this.closeScopeSettings(),{signal:events.signal});
      doc.addEventListener('scroll',event=>{if(!main.contains(event.target)&&!sub.contains(event.target))this.closeScopeSettings();},{capture:true,signal:events.signal});
    }
    drawScopes(frameWidth=this.frame?.width||512,planOnly=!this.frame,target=null) {
      if(this.gpuPreview&&!planOnly)this.gpuPreview.onRefresh();
      if (!this.bottomHost) return;
      if (!planOnly && this.frame?.skipped) {
        const hasVisible = [...(this.scopePane || this.bottomHost).querySelectorAll('.scope-card canvas')].some(c => this.isElementVisible(c));
        if (hasVisible) { this.controller.refreshAnalysis?.(); return; }
      }
      if(!target)for(const [key,request] of this.analysisRequests||[])if(request.kind!=='hist')this.analysisRequests.delete(key);
      // The upper mobile display has its own model and 2D canvas, including during GPU preview.
      const cards = this.gpuPreview ? [] : [...(this.scopePane || this.bottomHost).querySelectorAll('.scope-card')];
      if (document.body.dataset.mobileWorkspace === 'true' && ['waveform','vectorscope'].includes(document.body.dataset.mobileScope)) cards.push(this.mobileScopeCard);
      for (const card of cards.filter(Boolean)) {
        const canvas = card.querySelector('canvas'), context = canvas.getContext('2d'), type = card.dataset.scope, scale = card.dataset.scale;
        if(target&&canvas!==target)continue;
        if(type==='waveform')this.ensureWaveformSpace(card,canvas);
        const rect = canvas.getBoundingClientRect(), w = rect.width, h = rect.height, dpr = canvas.ownerDocument.defaultView.devicePixelRatio || 1;
        if (w < 2 || h < 2) continue;
        const pixelWidth=Math.ceil(w*dpr),pixelHeight=Math.ceil(h*dpr);
        const sx=pixelWidth/w,sy=pixelHeight/h;
        const startDrawing=()=>{
          this.tagFrame(canvas,this.frame.stamp);
          canvas.width=pixelWidth;canvas.height=pixelHeight;
          context.setTransform(sx,0,0,sy,0,0);
          context.fillStyle='#191919';context.fillRect(0,0,w,h);context.strokeStyle='#353535';context.lineWidth=.6;
        };
        // Canvas nodes are replaced by mountScopes. Keep the two results with
        // their immutable frame, sharing the worker's 64 MiB / 80 B cell budget.
        const cached = (key, calculate) => {
          const frame=this.frame,hdr=frame.sceneAnalysis;
          const axis=JSON.stringify([frame.stamp,hdr?'HDR':'SDR',hdr?.maximum,hdr?.sdrWhite,hdr?.hdrMaxMultiplier]);
          if(this.scopeFrame!==frame||this.scopeAxis!==axis){
            this.scopeResults=new Map();
            this.scopeCache=new WeakMap();
            if(this.scopeFrame!==frame){
              for(const [k,data] of Object.entries(frame.prepared?.scopes||{}))
                this.scopeResults.set(k,{data,bytes:80*(data.width||data.size)*(data.height||data.size)});
              // Transfer ownership. Evicted worker arrays must not stay pinned.
              if(frame.prepared)frame.prepared.scopes={};
            }
            this.scopeFrame=frame;this.scopeAxis=axis;
          }
          const results=this.scopeResults;
          let data=results.get(key)?.data;
          if(!data&&frame.gpuOnly){
            this.controller.refreshAnalysis?.();
            return null;
          }
          // Newly mounted or resized HDR charts can miss the worker plan.
          // Do not block input or clear the last image during a cold scan.
          if(!data&&hdr){
            const prior=canvas.scopeScan;
            if(prior?.key===key&&prior.frame===frame&&prior.axis===axis){
              if(!prior.result)return null;
              data=calculate(prior.result);
            }else{
              const pending=canvas.scopeScan={key,frame,axis};
              const stale=()=>canvas.scopeScan!==pending||!canvas.isConnected||this.frame!==frame||
                this.scopeAxis!==axis||frame.stamp&&this.frameGate&&!this.frameGate.accepts(frame.stamp);
              const req=this.analysisRequests.get(key);
              const wave=req.kind==='wave';
              const args=wave?[req.columns,req.levels,req.scale]:[req.resolution,req.scale];
              root.SceneAnalysis.scan(wave?'waveform':'vectorscope',frame,args,stale).then(result=>{
                if(!result||stale())return;
                pending.result=result;this.drawScopes(frame.width,false,canvas);
              }).catch(error=>{if(!stale())console.error('HDR scope failed',error);}).finally(()=>{if(canvas.scopeScan===pending)canvas.scopeScan=null;});
              return null;
            }
          }
          canvas.scopeScan=null;
          data ||= calculate();
          startDrawing();
          if(data.rasterPixels&&!data.raster){
            data.raster=scopeRaster(data.width||data.size,data.height||data.size,pixels=>pixels.set(data.rasterPixels));
            delete data.rasterPixels;
          }
          const bytes=80*(data.width||data.size)*(data.height||data.size);
          const kind=key.split(':')[0];
          for(const k of results.keys())if(k.startsWith(kind+':'))results.delete(k);
          if(bytes<=64*1024*1024)results.set(key,{data,bytes});
          while(results.size>2||[...results.values()].reduce((sum,e)=>sum+e.bytes,0)>64*1024*1024)
            results.delete(results.keys().next().value);
          this.scopeCache.set(canvas,{frame,key,get data(){return results.get(key)?.data;}});
          return data;
        };
        if (type === 'waveform') {
          const layout = E.waveformGeometry(w,h);
          const plotLeft = layout.left, plotWidth = layout.width, plotHeight = layout.height, plotBottom = layout.bottom;
          const plotLeftPixel = Math.round(plotLeft * sx), plotRightPixel = Math.round((plotLeft + plotWidth) * sx), plotPixels = Math.max(1, plotRightPixel - plotLeftPixel);
          const referenceWidth = Math.min(frameWidth,512), referenceHeight = 256;
          const mobile = canvas.ownerDocument.body?.dataset?.mobileWorkspace === 'true';
          const columns = mobile ? Math.max(1,Math.min(frameWidth,Math.ceil(plotWidth/2))) : Math.max(1, Math.min(frameWidth, 2048, Math.max(referenceWidth,plotPixels)));
          const levels = mobile ? Math.max(2,Math.ceil(plotHeight/2)) : Math.max(referenceHeight, Math.min(2048, Math.ceil(plotHeight * sy)));
          const gain = mobile ? 1.8*Math.min(1,columns/referenceWidth)*Math.min(1,levels/referenceHeight) : 1;
          const key = `wave:${columns}:${levels}:${scale}`+`:${card.dataset.mode}:${gain}`;
          this.rememberAnalysis(key, {kind:'wave',columns,levels,scale,mode:card.dataset.mode,gain});
          if(planOnly)continue;
          const st = this.scopeInteraction.get(canvas);
          const owner = this.controller.getEditingKey?.() ?? null;
          const waveHdr = Boolean(this.frame?.sceneAnalysis);
          let wave = cached(key, scanned => {
            const wave = scanned||E.waveform(this.frame, columns, levels, scale);
            wave.density = Object.fromEntries(Object.entries(wave.channels).map(([key, values]) => [key,E.scopeDensity(values,columns,levels,referenceWidth,referenceHeight,true)]));
            return wave;
          });
          if (wave) {
            if (st) st.lastWaveFallback = { owner, scale, mode: card.dataset.mode, hdr: waveHdr, wave };
          } else if (this.frame?.gpuOnly && st?.lastWaveFallback && st.lastWaveFallback.owner === owner && st.lastWaveFallback.scale === scale && st.lastWaveFallback.mode === card.dataset.mode && st.lastWaveFallback.hdr === waveHdr) {
            wave = st.lastWaveFallback.wave;
            startDrawing();
          }
          if(!wave)continue;
          const sourceLevels=this.sourceLevels();
          const requestedUnits = card.dataset.units || 'percent';
          const useHdrLinear = Boolean(wave.analysisAxis && requestedUnits === 'data');
          const units = useHdrLinear ? 'linear-dwg-di' : requestedUnits;
          const ticks = useHdrLinear
            ? [0, .18, 1, 4, 16, wave.analysisAxis.max]
                .filter((v, i, a) => v <= wave.analysisAxis.max && a.indexOf(v) === i)
                .map(v => ({ value: Number(v.toPrecision(3)), normalized: root.SceneCurves.encode(v) / wave.analysisAxis.encodedMax }))
            : E.waveformTicks(requestedUnits, sourceLevels.maximum);
          const isParade = card.dataset.mode === 'parade';
          context.globalCompositeOperation = 'lighter';
          const channels = isParade ? ['r', 'g', 'b'] : card.dataset.mode === 'luma' ? ['white'] : card.dataset.mode === 'rgb' ? ['r', 'g', 'b'] : ['r', 'g', 'b', 'white'];
          const mode = isParade ? 'parade' : channels.join(',');
          if (wave.rasterMode !== mode) {
            wave.rasterMode = mode;
            if (isParade) {
              const edgeThreshold = Math.max(1, levels / referenceHeight) / 2;
              const sep = columns >= 12 ? 2 : 0, avail = columns - 2 * sep;
              const w0 = Math.floor(avail / 3), gStart = w0 + sep, w1 = Math.floor((avail - w0) / 2), bStart = gStart + w1 + sep, w2 = columns - bStart;
              const panes = [
                { key: 'r', start: 0, width: w0, color: scopeRGB.r },
                { key: 'g', start: gStart, width: w1, color: scopeRGB.g },
                { key: 'b', start: bStart, width: w2, color: scopeRGB.b },
              ];
              wave.raster = scopeRaster(columns, levels, pixels => {
                for (let y = 0; y < levels; y++) {
                  const rowOff = (levels - 1 - y) * columns, isEdge = Math.min(y, levels - 1 - y) <= edgeThreshold;
                  for (let p = 0; p < 3; p++) {
                    const { key: ck, start, width: pw, color } = panes[p], dens = wave.density[ck];
                    for (let lx = 0; lx < pw; lx++) {
                      const x = start + lx, at = (y * columns + x) * 4;
                      const lo = Math.floor(lx * columns / pw), hi = Math.max(lo + 1, Math.min(columns, Math.floor((lx + 1) * columns / pw)));
                      let sum = 0; for (let sxCol = lo; sxCol < hi; sxCol++) sum += dens[rowOff + sxCol];
                      const d = sum / (hi - lo);
                      let r = 0, g = 0, b = 0;
                      if (d > 0) {
                        if (isEdge) {
                          const mass = d * gain * .006;
                          r = color[0] * mass; g = color[1] * mass; b = color[2] * mass;
                          const shoulder = 1 + Math.max(r, g, b) / 230;
                          r /= shoulder; g /= shoulder; b /= shoulder;
                        } else {
                          const intensity = E.waveformOpacity(d * gain);
                          r = color[0] * intensity; g = color[1] * intensity; b = color[2] * intensity;
                        }
                      }
                      pixels[at] = r; pixels[at + 1] = g; pixels[at + 2] = b; pixels[at + 3] = 255;
                    }
                  }
                  if (sep) {
                    for (let s = 0; s < sep; s++) {
                      for (const sxCol of [w0 + s, gStart + w1 + s]) {
                        const at = (y * columns + sxCol) * 4;
                        pixels[at] = 44; pixels[at + 1] = 44; pixels[at + 2] = 44; pixels[at + 3] = 255;
                      }
                    }
                  }
                }
              });
            } else {
              wave.raster = scopeRaster(columns,levels,pixels => {
                for (let y=0;y<levels;y++) for (let x=0;x<columns;x++) {
                  const at=(y*columns+x)*4, source=(levels-1-y)*columns+x; let r=0,g=0,b=0;
                  for (const key of channels) { const intensity=E.waveformOpacity(wave.density[key][source]*gain), color=scopeRGB[key]; r+=color[0]*intensity;g+=color[1]*intensity;b+=color[2]*intensity; }
                  if(Math.min(y,levels-1-y)<=Math.max(1,levels/referenceHeight)/2)[r,g,b]=E.waveformEndpointColor(wave.density,source,channels,gain);
                  pixels[at]=r;pixels[at+1]=g;pixels[at+2]=b;pixels[at+3]=255;
                }
              });
            }
          }
          context.imageSmoothingEnabled = !mobile; context.imageSmoothingQuality = 'high';
          context.drawImage(wave.raster,plotLeftPixel/sx,plotBottom-plotHeight,plotPixels/sx,plotHeight);
          context.globalCompositeOperation = 'source-over'; context.globalAlpha = 1;
          strokeScopeGrid(context,dpr,() => {
            for (const tick of ticks) { const y = plotBottom - E.scopeScale(tick.normalized,scale)*plotHeight; context.moveTo(plotLeft,y);context.lineTo(w-8,y); }
            if (isParade) {
              for (let i = 0; i <= 3; i++) { const x = plotLeft + plotWidth * i / 3; context.moveTo(x, plotBottom - plotHeight); context.lineTo(x, plotBottom); }
            } else {
              for (let i=0;i<=4;i++) { const x=plotLeft+plotWidth*i/4;context.moveTo(x,plotBottom-plotHeight);context.lineTo(x,plotBottom); }
            }
          });
          if (isParade) {
            const tags = [['R', '#e57b7b', 0], ['G', '#7fd19d', 1], ['B', '#7fb0ea', 2]];
            context.font = '600 9.5px system-ui, sans-serif';
            for (const [lbl, col, idx] of tags) {
              const tx = plotLeft + (plotWidth * idx) / 3 + 5, ty = plotBottom - plotHeight + 11;
              context.fillStyle = 'rgba(16,18,22,0.72)';
              context.fillRect(tx - 3, ty - 9, 13, 12);
              context.fillStyle = col;
              context.fillText(lbl, tx, ty);
            }
          }
          if (st) {
            st.lastWave = wave;
            st.lastLayout = { left: plotLeft, width: plotWidth, height: plotHeight, bottom: plotBottom, top: plotBottom - plotHeight, w, h, scale };
            this.drawWaveformOverlay(context, canvas, card, st);
            this.drawScopeGestureHint(context, canvas, st, 'waveform', w, h);
          }
          context.fillStyle='#aaa';context.font='9px system-ui';
          let previous=-Infinity;
          for(const tick of (useHdrLinear?[...ticks].sort((a,b)=>b.normalized-a.normalized):ticks)){
            const y=plotBottom-E.scopeScale(tick.normalized,scale)*plotHeight+3;
            if(useHdrLinear&&y-previous<11)continue;
            context.fillText(String(tick.value),2,y);
            previous=y;
          }
          canvas.dataset.boundaryMode='endpoint-density';
          canvas.dataset.boundaryPresentation='value-axis';canvas.dataset.plotTop='12';canvas.dataset.plotBottom=String(plotBottom);delete canvas.dataset.boundaryTop;
          canvas.dataset.gridMode='foreground-dual'; canvas.dataset.horizontalGridLines=String(ticks.length); canvas.dataset.verticalGridLines=isParade?'4':'5';
          canvas.dataset.densityMode = 'additive'; canvas.dataset.sampleGain = mobile?String(.006*gain):'.006';
          canvas.dataset.grainCssPixels = mobile?'2':'adaptive'; canvas.dataset.displayGain = mobile?'1.8':'1';
          canvas.dataset.densityReferenceWidth = String(referenceWidth); canvas.dataset.densityReferenceHeight = String(referenceHeight);
          canvas.dataset.parade = String(isParade);
          canvas.dataset.channels = channels.join(','); canvas.setAttribute('aria-label', isParade ? t('scopes.parade.aria', null, 'RGB 채널별 퍼레이드 분포') : card.dataset.mode === 'luma' ? t('scopes.luma.aria', null, '이미지 가로 위치별 밝기') : card.dataset.mode === 'rgb' ? t('scopes.rgb.aria', null, '이미지 가로 위치별 RGB') : t('scopes.combined.aria', null, '이미지 가로 위치별 RGB와 밝기'));
          canvas.dataset.axisUnit = units; canvas.dataset.axisMaximum = String(ticks.at(-1).value);
          canvas.dataset.sourceBitDepth = sourceLevels.bitDepth===null?'':String(sourceLevels.bitDepth);
          canvas.dataset.analysisBitDepth = String(wave.bitDepth);
          canvas.removeAttribute?.('title');
          if(wave.analysisAxis){context.fillText(t('scopes.outside.label', { below: wave.outside.below, above: wave.outside.above }, 'DWG · DI · 밖 ↓{below} ↑{above}'),plotLeft,9);}
          canvas.dataset.analysisWidth = String(wave.width); canvas.dataset.analysisHeight = String(wave.height);
        } else {
          const cx = w / 2, cy = h / 2, radius = Math.max(1, Math.min(w / 2 - 36, h / 2 - 24));
          const magnification = card.dataset.zoom2x === 'true' ? 2 : 1;
          const resolution = Math.max(256, Math.min(2048, Math.ceil(radius * 2 * dpr * magnification)));
          const sceneVector = Boolean(this.controller.isScene?.());
          const vectorSpace = sceneVector ? 'oklab' : 'hsl';
          const vecKey = `vector:${resolution}:${scale}:${vectorSpace}`;
          this.rememberAnalysis(vecKey, {kind:'vector',resolution,scale,space:vectorSpace});
          if(planOnly)continue;
          this.syncVectorPinBar(card);
          const st = this.scopeInteraction.get(canvas);
          const owner = this.controller.getEditingKey?.() ?? null;
          const vectorHdr = this.frame?.sceneAnalysis;
          const vectorHdrKey = JSON.stringify([Boolean(vectorHdr), vectorHdr?.maximum ?? null, vectorHdr?.hdrMaxMultiplier ?? null]);
          let vector = cached(vecKey, scanned => {
            const vector=scanned||E.vectorscope(this.frame,resolution,scale,{space:vectorSpace});
            const density=Object.fromEntries(['r','g','b'].map(key=>[key,E.scopeDensity(vector.colorSums[key],resolution,resolution,256,256)]));
            vector.raster=scopeRaster(resolution,resolution,pixels=>{for(let i=0;i<resolution*resolution;i++){pixels[i*4]=density.r[i]*.08;pixels[i*4+1]=density.g[i]*.08;pixels[i*4+2]=density.b[i]*.08;pixels[i*4+3]=255;}});
            return vector;
          });
          if (vector) {
            if (st) st.lastVectorFallback = { owner, scale, space: vectorSpace, hdrKey: vectorHdrKey, vector };
          } else if (this.frame?.gpuOnly && st?.lastVectorFallback && st.lastVectorFallback.owner === owner && st.lastVectorFallback.scale === scale && st.lastVectorFallback.space === vectorSpace && st.lastVectorFallback.hdrKey === vectorHdrKey) {
            vector = st.lastVectorFallback.vector;
            startDrawing();
          } else if (st?.lastVectorFallback && st.lastVectorFallback.hdrKey !== vectorHdrKey) {
            st.lastVectorFallback = null;
          }
          if(!vector)continue;
          const isOklabVector = Boolean(vector.analysisAxis?.space === 'oklab' || vector.analysisAxis);
          const isHdrVector = Boolean(vector.analysisAxis && vector.analysisAxis.hdr !== false && this.frame.sceneAnalysis);
          const geom = { cx, cy, radius, magnification, scale, dpr, w, h, hdr: isHdrVector, oklab: isOklabVector };
          if (st) st.lastVectorGeom = geom;
          const labels = ['R', 'Y', 'G', 'C', 'B', 'M'];
          labels.forEach((label, i) => { const rgb=[[1,0,0],[1,1,0],[0,1,0],[0,1,1],[0,0,1],[1,0,1]][i],hue=isOklabVector?root.SceneColor.oklab.inputCoordinates(root.SceneColor.transform(rgb,root.SceneColor.matrix('srgb','dwg'))).h*360:i*60,direction = E.hueDirection(hue); context.fillStyle = ['#ce6666','#c9be6a','#71b779','#68b8c1','#778fca','#b77db5'][i]; context.font = '10px system-ui'; context.fillText(label, cx + direction.x * (radius + 8) - 3, cy + direction.y * (radius + 8) + 3); });
          context.fillStyle = '#8a8a8a'; context.font = '9px system-ui';
          context.fillText('0°', cx - radius - 30, cy + 3); context.fillText('90°', cx - 9, cy - radius - 7); context.fillText('180°', cx + radius + 18, cy + 3); context.fillText('270°', cx - 10, cy + radius + 15);
          canvas.setAttribute('aria-label', t('scopes.vector.aria', null, '색조와 RGB 크로마 분포 · 0도 왼쪽 · 90도 위쪽'));
          canvas.dataset.radiusMetric = isOklabVector?'oklab-xS':'rgb-chroma'; canvas.dataset.radiusMaximum = '1';
          const { size, contours } = vector;
          context.save();
          context.beginPath(); context.arc(cx, cy, radius, 0, Math.PI * 2); context.clip();
          const activePin = this.getActiveVectorPin();
          const vectorBoosted = Boolean(st?.drag?.kind === 'vector-pin' || (st?.rangeHighlightUntil > performance.now()));
          if (activePin && this.controller.isScene?.()) {
            const gradCanvas = this.getVectorPinGradient(activePin, geom, vectorBoosted);
            if (gradCanvas) {
              context.globalCompositeOperation = 'source-over';
              context.drawImage(gradCanvas, cx - radius, cy - radius, radius * 2, radius * 2);
            }
          }
          const project = (point, mapped = false) => { const distance = Math.hypot(point.x, point.y), length = (mapped ? distance : E.scopeScale(distance, scale)) * radius * magnification; return { x: cx + (distance ? point.x / distance * length : 0), y: cy + (distance ? point.y / distance * length : 0) }; };
          context.globalCompositeOperation = 'lighter';
          context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
          context.drawImage(vector.raster,cx-radius*magnification,cy-radius*magnification,radius*2*magnification,radius*2*magnification);
          context.globalCompositeOperation='source-over';
          strokeScopeGrid(context,dpr,() => {
            for (const ratio of [.25,.5,.75,1]) { const r=radius*E.scopeScale(ratio,scale);context.moveTo(cx+r,cy);context.arc(cx,cy,r,0,Math.PI*2); }
            context.moveTo(cx-radius,cy);context.lineTo(cx+radius,cy);context.moveTo(cx,cy-radius);context.lineTo(cx,cy+radius);
          });
          if (this.skinGuide) {
            const skinHue = isOklabVector ? 49 : 25;
            const direction = E.hueDirection(skinHue);
            canvas.dataset.skinGuideHue = String(skinHue);
            context.strokeStyle='#a78c72';context.lineWidth=1/dpr;context.setLineDash([3,3]);context.beginPath();context.moveTo(cx,cy);context.lineTo(cx+direction.x*radius,cy+direction.y*radius);context.stroke();context.setLineDash([]);
          } else {
            delete canvas.dataset.skinGuideHue;
          }
          canvas.dataset.gridMode='foreground-dual';
          context.globalCompositeOperation = 'source-over'; context.strokeStyle = '#c5d0d9'; context.globalAlpha = .78; context.lineWidth = .8;
          const outlineVisible = card.dataset.outline !== 'false';
          if (outlineVisible) for (const contour of contours) { context.beginPath(); contour.forEach((vertex, i) => { const point = project(vertex, true); if (i) context.lineTo(point.x, point.y); else context.moveTo(point.x, point.y); }); context.closePath(); context.stroke(); }
          context.globalAlpha = 1;
          const centerMode = card.dataset.centroid || 'both', centers = vector.centroids; let markerCount = 0;
          const marker = (point, weighted) => {
            if (!point) return; const p = project(point); markerCount++;
            context.beginPath();
            if (weighted) { context.moveTo(p.x, p.y - 4.5); context.lineTo(p.x + 4.5, p.y); context.lineTo(p.x, p.y + 4.5); context.lineTo(p.x - 4.5, p.y); context.closePath(); }
            else { context.moveTo(p.x - 6, p.y); context.lineTo(p.x + 6, p.y); context.moveTo(p.x, p.y - 6); context.lineTo(p.x, p.y + 6); }
            context.strokeStyle = '#101010'; context.lineWidth = 4; context.stroke(); context.strokeStyle = weighted ? '#f0b66a' : '#f4f4f4'; context.lineWidth = 1.5; context.stroke();
          };
          if (centerMode === 'mean' || centerMode === 'both') marker(centers.mean, false);
          if (centerMode === 'weighted' || centerMode === 'both') marker(centers.weighted, true);
          if (this.controller.isScene?.()) this.drawVectorPins(context, geom, vectorBoosted);
          context.restore();
          if (st) this.drawScopeGestureHint(context, canvas, st, 'vectorscope', w, h);
          this.syncVectorPinBar(card);
          canvas.dataset.magnification = String(magnification);
          canvas.dataset.densityReferenceWidth = canvas.dataset.densityReferenceHeight = '256';
          canvas.setAttribute('aria-label', isHdrVector ? t('scopes.hdrVector.aria', { magnification }, 'HDR Oklab 색조와 xS 분포 · 0도 왼쪽 · 90도 위쪽 · {magnification}배 확대') : isOklabVector ? t('scopes.sdrOklabVector.aria', { magnification }, 'SDR Oklab 색조와 xS 분포 · 0도 왼쪽 · 90도 위쪽 · {magnification}배 확대') : t('scopes.sdrVector.aria', { magnification }, 'SDR 색조와 RGB 크로마 분포 · 0도 왼쪽 · 90도 위쪽 · {magnification}배 확대'));
          canvas.removeAttribute?.('title');
          if (isOklabVector) { context.fillStyle='#aaa'; context.fillText(vector.analysisAxis?.label || (isHdrVector ? 'HDR · Oklab H / xS' : 'SDR · Oklab H / xS'), 8, 11); }
          canvas.dataset.colorMode = 'source-rgb-additive'; canvas.dataset.contourCount = String(outlineVisible ? contours.length : 0); canvas.dataset.availableContourCount = String(contours.length); canvas.dataset.outlineVisible = String(outlineVisible);
          canvas.dataset.centroidMode = centerMode; canvas.dataset.centroidCount = String(markerCount); canvas.dataset.centroidWeighting = centers.weighting;
          canvas.dataset.meanX = String(centers.mean?.x ?? ''); canvas.dataset.meanY = String(centers.mean?.y ?? ''); canvas.dataset.weightedX = String(centers.weighted?.x ?? ''); canvas.dataset.weightedY = String(centers.weighted?.y ?? '');
          canvas.dataset.analysisWidth = canvas.dataset.analysisHeight = String(size);
        }
        canvas.dataset.sourcePixels = String(this.frame.width * this.frame.height);
        canvas.dataset.scale = card.dataset.scale;canvas.dataset.analysisSpace=this.frame.sceneAnalysis?'scene-linear-dwg':'srgb';canvas.dataset.analysisRange=this.frame.sceneAnalysis?'hdr':'sdr';
      }
    }
    getActiveVectorPin() {
      const nodes = this.controller.getSettings()?.vectorNodes || [];
      if (!nodes.length) return null;
      return nodes.find(n => n.id === this.activeVectorNodeId) || null;
    }
    vectorToScreen(h, s, geom) {
      const dir = E.hueDirection(h * 360);
      const r = E.scopeScale(Math.max(0, Math.min(1, s)), geom.scale) * geom.radius * geom.magnification;
      return { x: geom.cx + dir.x * r, y: geom.cy + dir.y * r };
    }
    screenToVector(px, py, geom) {
      const dx = px - geom.cx, dy = py - geom.cy;
      const dist = Math.hypot(dx, dy);
      const h = ((Math.atan2(-dy, -dx) / (Math.PI * 2)) % 1 + 1) % 1;
      const scaledR = Math.max(0, Math.min(1, dist / Math.max(1, geom.radius * geom.magnification)));
      const xS = this.invScopeScale(scaledR, geom.scale);
      return { h, xS, dist, inside: dist <= geom.radius };
    }
    vectorDestination(pin) {
      const logit2 = x => Math.log2(x / (1 - x));
      const invLogit2 = z => 1 / (1 + Math.pow(2, -z));
      const eps = 1 / 1024;
      const s0 = Math.max(eps, Math.min(1 - eps, pin.s));
      const hDest = (((pin.h + (pin.dH || 0)) % 1) + 1) % 1;
      const sDest = Math.max(eps, Math.min(1 - eps, invLogit2(logit2(s0) + (pin.dS || 0))));
      return { h: hDest, s: sDest };
    }
    getVectorPinGradient(pin, geom, boosted = false) {
      const beta = pin.beta ?? (1 / 12), gamma = pin.gamma ?? 0.22;
      const key = `${pin.h.toFixed(5)}:${pin.s.toFixed(5)}:${beta.toFixed(5)}:${gamma.toFixed(5)}:${geom.scale}:${geom.magnification}:${boosted ? 1 : 0}`;
      if (this.vectorGradCache.has(key)) {
        const hit = this.vectorGradCache.get(key);
        this.vectorGradCache.delete(key);
        this.vectorGradCache.set(key, hit);
        return hit;
      }
      const size = 128, half = size / 2;
      const canvas = root.document.createElement('canvas');
      canvas.width = size; canvas.height = size;
      const ctx = canvas.getContext('2d');
      const img = ctx.createImageData(size, size);
      const peakAlpha = boosted ? 0.72 : 0.52;
      for (let iy = 0; iy < size; iy++) {
        const v = (iy + 0.5) / half - 1;
        for (let ix = 0; ix < size; ix++) {
          const u = (ix + 0.5) / half - 1;
          const dist = Math.hypot(u, v);
          if (dist > 1) continue;
          const h = ((Math.atan2(-v, -u) / (Math.PI * 2)) % 1 + 1) % 1;
          const xS = this.invScopeScale(Math.min(1, dist / geom.magnification), geom.scale);
          const d = Math.abs(h - pin.h), dh = Math.min(d, 1 - d);
          const th = dh / beta, ts = Math.abs(xS - pin.s) / gamma;
          if (th >= 1 || ts >= 1) continue;
          const qh = 1 - th * th, qs = 1 - ts * ts;
          const K = (qh * qh) * (qs * qs);
          if (K <= 1e-4) continue;
          const at = (iy * size + ix) * 4;
          img.data[at] = 255;
          img.data[at + 1] = 64;
          img.data[at + 2] = 72;
          img.data[at + 3] = Math.round(255 * Math.min(1, peakAlpha * Math.pow(K, 0.85)));
        }
      }
      ctx.putImageData(img, 0, 0);
      if (this.vectorGradCache.size >= 8) this.vectorGradCache.delete(this.vectorGradCache.keys().next().value);
      this.vectorGradCache.set(key, canvas);
      return canvas;
    }
    drawVectorPins(context, geom, boosted = false) {
      const nodes = this.controller.getSettings()?.vectorNodes || [];
      if (!nodes.length) return;
      const activeId = this.activeVectorNodeId;
      const activePin = nodes.find(n => n.id === activeId);
      if (activePin) {
        const beta = activePin.beta ?? (1 / 12), gamma = activePin.gamma ?? 0.22;
        const sMin = Math.max(0, activePin.s - gamma), sMax = Math.min(1, activePin.s + gamma);
        const rMin = E.scopeScale(sMin, geom.scale) * geom.radius * geom.magnification;
        const rMax = E.scopeScale(sMax, geom.scale) * geom.radius * geom.magnification;
        context.save();
        context.beginPath();
        if (beta >= 0.5 - 1e-6) {
          context.arc(geom.cx, geom.cy, rMax, 0, Math.PI * 2);
          if (rMin > 0.5) {
            context.moveTo(geom.cx + rMin, geom.cy);
            context.arc(geom.cx, geom.cy, rMin, 0, Math.PI * 2);
          }
        } else {
          const hStart = activePin.h - beta, hEnd = activePin.h + beta;
          const steps = Math.max(40, Math.round(beta * 144));
          for (let i = 0; i <= steps; i++) {
            const h = hStart + (hEnd - hStart) * (i / steps);
            const dir = E.hueDirection(h * 360);
            const x = geom.cx + dir.x * rMax, y = geom.cy + dir.y * rMax;
            if (i === 0) context.moveTo(x, y); else context.lineTo(x, y);
          }
          if (rMin > 0.5) {
            for (let i = steps; i >= 0; i--) {
              const h = hStart + (hEnd - hStart) * (i / steps);
              const dir = E.hueDirection(h * 360);
              context.lineTo(geom.cx + dir.x * rMin, geom.cy + dir.y * rMin);
            }
          } else {
            context.lineTo(geom.cx, geom.cy);
          }
          context.closePath();
        }
        context.setLineDash([3, 3]);
        context.strokeStyle = boosted ? 'rgba(255, 118, 118, 0.85)' : 'rgba(255, 110, 110, 0.65)';
        context.lineWidth = 1;
        context.stroke();
        context.setLineDash([]);
        context.restore();
      }
      // Draw inactive pins first: small (±3.5px), thin (1px), faint crosshair (+)
      for (const pin of nodes) {
        if (pin.id === activeId) continue;
        const p = this.vectorToScreen(pin.h, pin.s, geom);
        const arm = 3.5;
        context.save();
        context.lineCap = 'butt';
        context.beginPath();
        context.moveTo(p.x - arm, p.y); context.lineTo(p.x + arm, p.y);
        context.moveTo(p.x, p.y - arm); context.lineTo(p.x, p.y + arm);
        context.strokeStyle = 'rgba(0, 0, 0, 0.35)';
        context.lineWidth = 2.2;
        context.stroke();
        context.strokeStyle = 'rgba(225, 230, 238, 0.42)';
        context.lineWidth = 1;
        context.stroke();
        context.restore();
      }
      // Draw active pin last: small (±4.5px), medium-weight (1.75px), crisp dark-core crosshair (+) + tether
      if (activePin) {
        const p = this.vectorToScreen(activePin.h, activePin.s, geom);
        const hasOffset = Math.abs(activePin.dH || 0) > 1e-6 || Math.abs(activePin.dS || 0) > 1e-6;
        if (hasOffset) {
          const dest = this.vectorDestination(activePin);
          const dp = this.vectorToScreen(dest.h, dest.s, geom);
          context.save();
          context.beginPath();
          context.moveTo(p.x, p.y);
          context.lineTo(dp.x, dp.y);
          context.strokeStyle = 'rgba(0, 0, 0, 0.45)';
          context.lineWidth = 2.2;
          context.stroke();
          context.strokeStyle = 'rgba(255, 255, 255, 0.72)';
          context.lineWidth = 1;
          context.stroke();
          context.beginPath();
          context.arc(dp.x, dp.y, 3.2, 0, Math.PI * 2);
          context.strokeStyle = 'rgba(17, 19, 24, 0.82)';
          context.lineWidth = 2.6;
          context.stroke();
          context.strokeStyle = '#ffffff';
          context.lineWidth = 1.3;
          context.stroke();
          context.restore();
        }
        const arm = 4.5;
        const px = Math.round(p.x), py = Math.round(p.y);
        context.save();
        context.lineCap = 'butt';
        context.beginPath();
        context.moveTo(px - (arm + 0.9), py); context.lineTo(px + (arm + 0.9), py);
        context.moveTo(px, py - (arm + 0.9)); context.lineTo(px, py + (arm + 0.9));
        context.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        context.lineWidth = 3.6;
        context.stroke();
        context.beginPath();
        context.moveTo(px - arm, py); context.lineTo(px + arm, py);
        context.moveTo(px, py - arm); context.lineTo(px, py + arm);
        context.strokeStyle = '#080808';
        context.lineWidth = 1.8;
        context.stroke();
        context.restore();
      }
    }
    syncVectorPinBar(card) {
      const bar = card?.querySelector('.vector-pin-bar');
      if (!bar) return;
      const pin = this.controller.isScene?.() ? this.getActiveVectorPin() : null;
      bar.hidden = !pin;
      if (!pin) return;
      const hDeg = Math.round((pin.dH || 0) * 360);
      const sVal = Number((pin.dS || 0).toFixed(2));
      const lVal = Number((pin.dL || 0).toFixed(2));
      const betaDeg = Math.round((pin.beta ?? (1 / 12)) * 360);
      const fmt = (v, unit = '') => `${v > 0 ? '+' : ''}${v}${unit}`;
      bar.querySelector('.vector-pin-bar-values').textContent = `H ${fmt(hDeg, '°')} · S ${fmt(sVal)} · L ${fmt(lVal, ' EV')} · ±${betaDeg}°`;
    }
    scheduleScopeOverlayClear(canvas, st) {
      clearTimeout(st.overlayClearTimer);
      st.overlayClearTimer = 0;
      const now = performance.now();
      let earliest = Infinity;
      const consider = ts => {
        if (Number.isFinite(ts) && ts > now && ts < earliest) earliest = ts;
      };
      consider(st.pivotIndicator?.expires);
      consider(st.rangeHighlightUntil);
      consider(st.gestureHintUntil);
      if (!Number.isFinite(earliest)) {
        st.overlayClearTarget = 0;
        return;
      }
      st.overlayClearTarget = earliest;
      const delay = Math.max(16, Math.ceil(earliest - now) + 24);
      st.overlayClearTimer = setTimeout(() => {
        st.overlayClearTimer = 0;
        st.overlayClearTarget = 0;
        if (this.frame && canvas.isConnected) this.drawScopes(this.frame.width, false, canvas);
        if (canvas.isConnected) this.scheduleScopeOverlayClear(canvas, st);
      }, delay);
    }
    triggerScopeGestureHint(canvas, st, now = performance.now()) {
      st.gestureHintUntil = now + 1800;
      this.scheduleScopeOverlayClear(canvas, st);
    }
    drawScopeGestureHint(context, canvas, st, scopeType, w, h) {
      const visible = Boolean(
        this.controller.isScene?.() &&
        this.controller.hasSelection() &&
        (st?.drag || (st?.gestureHintUntil > performance.now()))
      );
      canvas.dataset.gestureHintVisible = String(visible);
      if (!visible) return;
      const text = scopeType === 'vectorscope'
        ? t('scopes.vector.gestureHint', null, '드래그: 색·채도 · 휠: 범위 · Alt+휠: 밝기')
        : t('scopes.waveform.gestureHint', null, '드래그: 리프트 · 휠: 피벗 대비 · Shift: 미세');
      context.save();
      context.font = '9.5px system-ui, sans-serif';
      const padX = 7, pillH = 17, margin = 6, r = 4;
      const textW = Math.ceil(context.measureText(text).width);
      const pillW = Math.min(Math.max(24, w - margin * 2), textW + padX * 2);
      const x = Math.max(margin, w - pillW - margin);
      const y = Math.max(margin, h - pillH - margin);
      context.beginPath();
      context.moveTo(x + r, y);
      context.lineTo(x + pillW - r, y);
      context.quadraticCurveTo(x + pillW, y, x + pillW, y + r);
      context.lineTo(x + pillW, y + pillH - r);
      context.quadraticCurveTo(x + pillW, y + pillH, x + pillW - r, y + pillH);
      context.lineTo(x + r, y + pillH);
      context.quadraticCurveTo(x, y + pillH, x, y + pillH - r);
      context.lineTo(x, y + r);
      context.quadraticCurveTo(x, y, x + r, y);
      context.closePath();
      context.fillStyle = 'rgba(16, 18, 22, 0.82)';
      context.fill();
      context.strokeStyle = 'rgba(255, 255, 255, 0.18)';
      context.lineWidth = 1;
      context.stroke();
      context.clip();
      context.fillStyle = '#dde4ee';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(text, x + pillW / 2, y + pillH / 2 + 0.5);
      context.restore();
    }
    resetActiveVectorPin() {
      const id = this.activeVectorNodeId;
      if (!id || !this.controller.isScene?.()) return;
      this.cancelEditingGestures();
      this.scopeEditRevision++;
      this.controller.numericGestureBoundary?.();
      this.controller.edit(s => {
        const node = s.vectorNodes?.find(n => n.id === id);
        if (node) { node.dH = 0; node.dS = 0; node.dL = 0; }
      }, { label: t('scopes.vector.pinResetHistory', null, '벡터스코프 핀 초기화') });
      this.drawScopes();
    }
    deleteActiveVectorPin(targetId = this.activeVectorNodeId) {
      if (!targetId || !this.controller.isScene?.()) return;
      this.cancelEditingGestures();
      this.scopeEditRevision++;
      this.controller.numericGestureBoundary?.();
      this.controller.edit(s => {
        if (!Array.isArray(s.vectorNodes)) return;
        s.vectorNodes = s.vectorNodes.filter(n => n.id !== targetId);
      }, { label: t('scopes.vector.pinDeleteHistory', null, '벡터스코프 핀 삭제') });
      if (this.activeVectorNodeId === targetId) {
        const remaining = this.controller.getSettings()?.vectorNodes || [];
        this.activeVectorNodeId = remaining.length ? remaining[remaining.length - 1].id : null;
      }
      this.drawScopes();
    }
    drawWaveformOverlay(context, canvas, card, st) {
      const layout = st.lastLayout;
      if (!layout || !this.controller.hasSelection()) return;
      const isParade = card.dataset.mode === 'parade';
      context.save();
      if (st.drag) {
        if (st.drag.kind === 'basic') {
          const z = st.drag.zone;
          const yTop = layout.bottom - z.y1 * layout.height;
          const yBot = layout.bottom - z.y0 * layout.height;
          context.fillStyle = 'rgba(255, 255, 255, 0.11)';
          context.fillRect(layout.left, yTop, layout.width, yBot - yTop);
          const val = Number(this.controller.getSettings()?.[z.key] ?? 0);
          const badge = this.formatZoneReadout(z.key, val);
          this.drawScopeBadge(context, layout.left + layout.width / 2, Math.max(layout.top + 4, yTop + 4), badge);
        } else if (st.drag.kind === 'pivot-lift') {
          const py = st.drag.pivotY;
          const sgn = st.drag.a > 0 ? '+' : '';
          if (st.drag.ch) {
            const idx = ['r', 'g', 'b'].indexOf(st.drag.ch);
            const colW = layout.width / 3, colX = layout.left + colW * idx;
            const colTint = st.drag.ch === 'r' ? 'rgba(215,102,102,0.14)' : st.drag.ch === 'g' ? 'rgba(112,181,138,0.14)' : 'rgba(113,155,210,0.14)';
            context.fillStyle = colTint;
            context.fillRect(colX, layout.top, colW, layout.height);
            context.setLineDash([3, 3]);
            context.strokeStyle = st.drag.ch === 'r' ? '#e57b7b' : st.drag.ch === 'g' ? '#7fd19d' : '#7fb0ea';
            context.lineWidth = 1;
            context.beginPath(); context.moveTo(colX, py); context.lineTo(colX + colW, py); context.stroke();
            context.setLineDash([]);
            this.drawScopeBadge(context, colX + colW / 2, layout.top + 4, `${st.drag.ch.toUpperCase()} ${t('curves.pivotContrast.kindLift', null, '리프트')} ${sgn}${Number(st.drag.a.toFixed(3))}`);
          } else {
            context.setLineDash([4, 3]);
            context.strokeStyle = 'rgba(220, 232, 248, 0.85)';
            context.lineWidth = 1;
            context.beginPath(); context.moveTo(layout.left, py); context.lineTo(layout.left + layout.width, py); context.stroke();
            context.setLineDash([]);
            this.drawScopeBadge(context, layout.left + layout.width / 2, layout.top + 4, `RGB ${t('curves.pivotContrast.kindLift', null, '리프트')} ${sgn}${Number(st.drag.a.toFixed(3))}`);
          }
        }
      } else if (st.hover) {
        if (!isParade && st.hover.zone) {
          const z = st.hover.zone;
          const yTop = layout.bottom - z.y1 * layout.height;
          const yBot = layout.bottom - z.y0 * layout.height;
          context.fillStyle = 'rgba(255, 255, 255, 0.06)';
          context.fillRect(layout.left, yTop, layout.width, yBot - yTop);
          const val = Number(this.controller.getSettings()?.[z.key] ?? 0);
          this.drawScopeBadge(context, layout.left + layout.width - 48, layout.top + 4, this.formatZoneReadout(z.key, val));
        } else if (!isParade && this.controller.isScene?.() && Number.isFinite(st.hover.y) && !st.pivotIndicator) {
          context.setLineDash([4, 3]);
          context.strokeStyle = 'rgba(220, 232, 248, 0.32)';
          context.lineWidth = 1;
          context.beginPath(); context.moveTo(layout.left, st.hover.y); context.lineTo(layout.left + layout.width, st.hover.y); context.stroke();
          context.setLineDash([]);
        } else if (isParade && st.hover.ch) {
          const idx = ['r', 'g', 'b'].indexOf(st.hover.ch);
          const colW = layout.width / 3, colX = layout.left + colW * idx;
          context.fillStyle = 'rgba(255, 255, 255, 0.05)';
          context.fillRect(colX, layout.top, colW, layout.height);
        }
      }
      if (st.pivotIndicator && (canvas === canvas.ownerDocument.activeElement || st.pivotIndicator.expires > performance.now())) {
        const pi = st.pivotIndicator;
        const x0 = pi.ch ? layout.left + (layout.width / 3) * ['r', 'g', 'b'].indexOf(pi.ch) : layout.left;
        const x1 = pi.ch ? x0 + layout.width / 3 : layout.left + layout.width;
        context.setLineDash([4, 3]);
        context.strokeStyle = pi.ch === 'r' ? '#e57b7b' : pi.ch === 'g' ? '#7fd19d' : pi.ch === 'b' ? '#7fb0ea' : 'rgba(220, 232, 248, 0.78)';
        context.lineWidth = 1;
        context.beginPath(); context.moveTo(x0, pi.y); context.lineTo(x1, pi.y); context.stroke();
        context.setLineDash([]);
        if (pi.label) this.drawScopeBadge(context, (x0 + x1) / 2, Math.max(layout.top + 3, pi.y - 18), pi.label);
      }
      context.restore();
    }
    drawScopeBadge(context, cx, y, text) {
      context.save();
      context.font = '9.5px system-ui, sans-serif';
      const tw = context.measureText(text).width + 10;
      const bx = Math.max(4, Math.min(context.canvas.clientWidth - tw - 4, cx - tw / 2));
      context.fillStyle = 'rgba(16, 18, 22, 0.84)';
      context.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      context.lineWidth = 0.75;
      context.fillRect(bx, y, tw, 15);
      context.strokeRect(bx, y, tw, 15);
      context.fillStyle = '#eef2f8';
      context.textAlign = 'center';
      context.fillText(text, bx + tw / 2, y + 10.5);
      context.restore();
    }
    ensureScopeFocusGuards(doc) {
      if (this.scopeFocusDocs.has(doc)) return;
      this.scopeFocusDocs.add(doc);
      doc.addEventListener('pointerdown', event => {
        const active = doc.activeElement;
        if (active?.matches?.('.scope-card canvas') && !active.contains(event.target)) {
          active.blur();
        }
      }, true);
    }
    bindScopeCanvas(card, canvas, scope) {
      const doc = canvas.ownerDocument;
      this.ensureScopeFocusGuards(doc);
      const st = { hover: null, drag: null, pivotIndicator: null, lastWave: null, lastLayout: null, lastVectorGeom: null, gestureHintUntil: 0, rangeHighlightUntil: 0, overlayClearTimer: 0, overlayClearTarget: 0 };
      this.scopeInteraction.set(canvas, st);
      const redrawThis = () => { if (this.frame && canvas.isConnected) this.drawScopes(this.frame.width, false, canvas); };
      canvas.addEventListener('focus', () => {
        canvas.dataset.wheelActive = 'true';
        redrawThis();
      });
      canvas.addEventListener('blur', () => {
        delete canvas.dataset.wheelActive;
        st.pivotIndicator = null;
        st.gestureHintUntil = 0;
        st.rangeHighlightUntil = 0;
        clearTimeout(st.overlayClearTimer);
        st.overlayClearTimer = 0;
        st.overlayClearTarget = 0;
        this.flushWheelGesture();
        redrawThis();
      });
      canvas.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !st.drag) {
          event.preventDefault();
          event.stopPropagation();
          canvas.blur();
        }
      });
      if (scope.type === 'waveform') {
        const wavePoint = (clientX, clientY) => {
          const rect = canvas.getBoundingClientRect();
          const layout = st.lastLayout || E.waveformGeometry(rect.width, rect.height);
          const lx = clientX - rect.left, ly = clientY - rect.top;
          const inside = lx >= layout.left && lx <= layout.left + layout.width && ly >= layout.top && ly <= layout.bottom;
          const yNorm = Math.max(0, Math.min(1, (layout.bottom - ly) / Math.max(1, layout.height)));
          const xNorm = Math.max(0, Math.min(1, (lx - layout.left) / Math.max(1, layout.width)));
          const ch = xNorm < 1 / 3 ? 'r' : xNorm < 2 / 3 ? 'g' : 'b';
          const zones = this.waveformZones();
          const zone = zones.find(z => yNorm >= z.y0 && yNorm <= z.y1) || zones[zones.length - 1];
          return { lx, ly, inside, yNorm, xNorm, ch, zone, layout };
        };
        canvas.addEventListener('pointermove', event => {
          if (st.drag || !this.controller.hasSelection()) return;
          const pt = wavePoint(event.clientX, event.clientY);
          const isParade = card.dataset.mode === 'parade';
          if (!pt.inside) {
            if (st.hover || st.pivotIndicator) { st.hover = null; st.pivotIndicator = null; redrawThis(); }
            return;
          }
          const focused = canvas === doc.activeElement;
          const isScene = Boolean(this.controller.isScene?.());
          st.hover = isParade ? { ch: pt.ch, y: pt.ly } : isScene ? { y: pt.ly } : { zone: pt.zone, y: pt.ly };
          if (focused && isScene) {
            const qLin = this.invScopeScale(pt.yNorm, card.dataset.scale);
            const p = root.SceneCurves.waveformYToPivot(qLin, { hdr: !!st.lastWave?.analysisAxis, maxLinear: st.lastWave?.analysisAxis?.max || 1 });
            const nextCh = isParade ? pt.ch : null;
            const prev = st.pivotIndicator;
            const keepLabel = !!prev && prev.label && prev.expires > performance.now() && prev.ch === nextCh && Math.abs(prev.p - p) < 0.01;
            st.pivotIndicator = keepLabel
              ? { ...prev, y: pt.ly }
              : { y: pt.ly, ch: nextCh, p, label: null, expires: 0 };
          } else if (st.pivotIndicator && st.pivotIndicator.expires <= performance.now()) {
            st.pivotIndicator = null;
          }
          redrawThis();
        });
        canvas.addEventListener('pointerleave', () => {
          if (st.drag) return;
          if (st.hover || st.pivotIndicator) { st.hover = null; st.pivotIndicator = null; redrawThis(); }
        });
        canvas.addEventListener('pointerdown', event => {
          if (event.button !== 0) return;
          canvas.focus({ preventScroll: true });
          canvas.dataset.wheelActive = 'true';
          if (!this.controller.hasSelection() || st.drag || this.hasActiveScopeDrag()) return;
          const pt = wavePoint(event.clientX, event.clientY);
          if (!pt.inside) { redrawThis(); return; }
          const isParade = card.dataset.mode === 'parade';
          const isScene = Boolean(this.controller.isScene?.());
          if (isParade && !isScene) { redrawThis(); return; }
          event.preventDefault();
          this.flushWheelGesture();
          canvas.setPointerCapture(event.pointerId);
          const owner = this.controller.getEditingKey?.();
          const gesture = {};
          this.controller.numericGestureBoundary?.();
          this.controller.analysisInput?.(canvas, event.pointerId);
          if (!isScene) {
            const zone = pt.zone;
            const beforeValue = Number(this.controller.getSettings()?.[zone.key] ?? 0);
            const height = Math.max(80, pt.layout.height);
            let position = sliderPosition(beforeValue, zone.min, zone.max, zone.exposure);
            const p0 = sliderPosition(0, zone.min, zone.max, zone.exposure);
            const snap = root.DragSnapHelper?.createZeroSnap({ initialU: (position - p0) * height, minU: -p0 * height, maxU: (1 - p0) * height, timestamp: event.timeStamp }) || null;
            let lastY = event.clientY, finished = false, mutated = false;
            let dragRevision = ++this.scopeEditRevision;
            st.drag = { kind: 'basic', zone, pointerId: event.pointerId };
            this.activeScopeDrag = st.drag;
            redrawThis();
            const applyVal = (val, force = false) => {
              const clamped = Number(Math.max(zone.min, Math.min(zone.max, val)).toFixed(6));
              if (!force && Object.is(clamped, Number(this.controller.getSettings()?.[zone.key] ?? 0))) return;
              mutated = true;
              dragRevision = ++this.scopeEditRevision;
              this.controller.setScalar(zone.key, clamped, {
                label: t('develop.numeric.history', { label: zone.label, value: AdvancedColorUI.formatValue(clamped) }, '{label} {value}'),
                gesture,
              });
              this.syncBasicSliderDOM(zone.key, clamped);
              redrawThis();
            };
            const onMove = moveEvent => {
              if (finished || moveEvent.pointerId !== event.pointerId) return;
              if ((this.controller.getEditingKey?.() ?? null) !== owner) { finish(moveEvent, true); return; }
              const samples = typeof moveEvent.getCoalescedEvents === 'function' ? moveEvent.getCoalescedEvents() : null;
              const list = samples && samples.length ? samples : [moveEvent];
              let snappedNeutral = false;
              for (let i = 0; i < list.length; i++) {
                const ev = list[i];
                const sens = ev.shiftKey ? v5Prefs.shiftSensitivity : 1;
                const dy = -(ev.clientY - lastY) * sens;
                lastY = ev.clientY;
                if (snap) {
                  const res = snap.step(dy, ev.timeStamp);
                  position = Math.max(0, Math.min(1, p0 + res.u / height));
                  snappedNeutral = res.snapped || res.atZero;
                } else {
                  position = Math.max(0, Math.min(1, position + dy / height));
                }
              }
              const nextVal = snappedNeutral ? 0 : sliderValue(position, zone.min, zone.max, zone.exposure);
              applyVal(nextVal);
            };
            const onKey = keyEvent => {
              if (keyEvent.key === 'Escape' && !finished) { keyEvent.preventDefault(); keyEvent.stopPropagation(); finish(keyEvent, true); }
            };
            const finish = (endEvent, cancel = false) => {
              if (finished) return;
              if (endEvent?.pointerId !== undefined && endEvent.pointerId !== event.pointerId) return;
              finished = true;
              st.cancelDrag = null;
              editingGestures.delete(cancelFn);
              canvas.removeEventListener('pointermove', onMove);
              canvas.removeEventListener('pointerup', onEnd);
              canvas.removeEventListener('pointercancel', onCancel);
              canvas.removeEventListener('lostpointercapture', onEnd);
              doc.removeEventListener('keydown', onKey, true);
              if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
              if (cancel && mutated && (this.controller.getEditingKey?.() ?? null) === owner && this.scopeEditRevision === dragRevision) applyVal(beforeValue, true);
              if (this.activeScopeDrag === st.drag) this.activeScopeDrag = null;
              st.drag = null;
              this.controller.analysisCommit?.(canvas, event.pointerId);
              this.controller.numericGestureBoundary?.();
              redrawThis();
            };
            const onEnd = e => {
              if (e?.pointerId !== undefined && e.pointerId !== event.pointerId) return;
              if (e?.type === 'pointerup' && (this.controller.getEditingKey?.() ?? null) === owner) onMove(e);
              finish(e, false);
            };
            const onCancel = e => finish(e, true), cancelFn = () => finish(null, true);
            st.cancelDrag = cancelFn;
            editingGestures.add(cancelFn);
            canvas.addEventListener('pointermove', onMove);
            canvas.addEventListener('pointerup', onEnd);
            canvas.addEventListener('pointercancel', onCancel);
            canvas.addEventListener('lostpointercapture', onEnd);
            doc.addEventListener('keydown', onKey, true);
          } else {
            // Scene Waveform & RGB Parade unified vertical drag -> localized pivot lift warp op (lazy rollup only when non-zero drag needs capacity/budget)
            const Q = root.SceneCurves;
            const target = isParade ? pt.ch : 'shared';
            const qLin = this.invScopeScale(pt.yNorm, card.dataset.scale);
            const pivot = Q.waveformYToPivot(qLin, { hdr: !!st.lastWave?.analysisAxis, maxLinear: st.lastWave?.analysisAxis?.max || 1 });
            const curSettings = this.controller.getSettings();
            const beforeWarps = structuredClone(curSettings?.curveWarps || []);
            const beforePrefix = curSettings?.curveWarpPrefix ? structuredClone(curSettings.curveWarpPrefix) : undefined;
            const lastOp = beforeWarps[beforeWarps.length - 1];
            const effCoalesce = lastOp
              ? Math.min(0.01, 0.25 * Math.min(Math.min(lastOp.p, 1 - lastOp.p, 0.125), Math.min(pivot, 1 - pivot, 0.125)))
              : 0;
            const reuse = !!lastOp && lastOp.enabled !== false && lastOp.target === target && lastOp.kind === 'lift' && Math.abs(lastOp.p - pivot) <= effCoalesce;
            const activeP = reuse ? lastOp.p : pivot;
            const startA = reuse ? lastOp.a : 0;
            const cleanBaseWarps = reuse ? beforeWarps.slice(0, -1) : beforeWarps;
            const cleanBasePrefix = beforePrefix;
            const maxAbsA = 0.25;
            const pxPerUnit = Math.max(120, pt.layout.height * 2);
            const snap = root.DragSnapHelper?.createZeroSnap({ initialU: startA * pxPerUnit, minU: -maxAbsA * pxPerUnit, maxU: maxAbsA * pxPerUnit, timestamp: event.timeStamp }) || null;
            let lastY = event.clientY, currentA = startA, finished = false, mutated = false;
            let dragRevision = ++this.scopeEditRevision;
            st.drag = { kind: 'pivot-lift', target, ch: isParade ? pt.ch : null, p: activeP, pivotY: pt.ly, a: currentA, pointerId: event.pointerId };
            this.activeScopeDrag = st.drag;
            redrawThis();
            const commitA = (aVal, force = false) => {
              const qA = Math.max(-maxAbsA, Math.min(maxAbsA, Math.round(aVal * 1024) / 1024));
              if (!force && qA === currentA) return;
              currentA = qA;
              st.drag.a = qA;
              mutated = true;
              dragRevision = ++this.scopeEditRevision;
              let nextState;
              if (qA === startA) {
                nextState = { warps: structuredClone(beforeWarps), prefix: beforePrefix ? structuredClone(beforePrefix) : undefined };
              } else if (qA === 0) {
                nextState = { warps: structuredClone(cleanBaseWarps), prefix: cleanBasePrefix ? structuredClone(cleanBasePrefix) : undefined };
              } else {
                nextState = Q.appendWarp(cleanBaseWarps, cleanBasePrefix, { target, kind: 'lift', p: activeP, a: qA }, { coalesceDeltaP: 0 });
              }
              this.controller.edit(s => {
                s.curveWarps = nextState.warps;
                if (nextState.prefix) s.curveWarpPrefix = nextState.prefix;
                else delete s.curveWarpPrefix;
              }, {
                label: isParade ? t('scopes.parade.liftHistory', { channel: target.toUpperCase() }, '{channel} 퍼레이드 리프트') : t('scopes.waveform.liftHistory', null, '웨이브폼 리프트'),
                gesture,
              });
              this.syncPivotContrastUI();
              for (const plot of this.plots) if (['master', 'r', 'g', 'b'].includes(plot.key)) this.drawPlot(plot);
              redrawThis();
            };
            const onMove = moveEvent => {
              if (finished || moveEvent.pointerId !== event.pointerId) return;
              if ((this.controller.getEditingKey?.() ?? null) !== owner) { finish(moveEvent, true); return; }
              const samples = typeof moveEvent.getCoalescedEvents === 'function' ? moveEvent.getCoalescedEvents() : null;
              const list = samples && samples.length ? samples : [moveEvent];
              let nextA = currentA, snappedNeutral = false;
              for (let i = 0; i < list.length; i++) {
                const ev = list[i];
                const sens = ev.shiftKey ? v5Prefs.shiftSensitivity : 1;
                const dy = -(ev.clientY - lastY) * sens;
                lastY = ev.clientY;
                if (snap) {
                  const res = snap.step(dy, ev.timeStamp);
                  nextA = res.u / pxPerUnit;
                  snappedNeutral = res.snapped || res.atZero;
                } else {
                  nextA = Math.max(-maxAbsA, Math.min(maxAbsA, nextA + dy / pxPerUnit));
                }
              }
              commitA(snappedNeutral ? 0 : nextA);
            };
            const onKey = keyEvent => {
              if (keyEvent.key === 'Escape' && !finished) { keyEvent.preventDefault(); keyEvent.stopPropagation(); finish(keyEvent, true); }
            };
            const finish = (endEvent, cancel = false) => {
              if (finished) return;
              if (endEvent?.pointerId !== undefined && endEvent.pointerId !== event.pointerId) return;
              finished = true;
              st.cancelDrag = null;
              editingGestures.delete(cancelFn);
              canvas.removeEventListener('pointermove', onMove);
              canvas.removeEventListener('pointerup', onEnd);
              canvas.removeEventListener('pointercancel', onCancel);
              canvas.removeEventListener('lostpointercapture', onEnd);
              doc.removeEventListener('keydown', onKey, true);
              if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
              if (cancel && mutated && (this.controller.getEditingKey?.() ?? null) === owner && this.scopeEditRevision === dragRevision) {
                dragRevision = ++this.scopeEditRevision;
                this.controller.edit(s => {
                  s.curveWarps = structuredClone(beforeWarps);
                  if (beforePrefix) s.curveWarpPrefix = structuredClone(beforePrefix);
                  else delete s.curveWarpPrefix;
                }, { gesture });
                this.syncPivotContrastUI();
                for (const plot of this.plots) if (['master', 'r', 'g', 'b'].includes(plot.key)) this.drawPlot(plot);
              }
              if (this.activeScopeDrag === st.drag) this.activeScopeDrag = null;
              st.drag = null;
              this.controller.analysisCommit?.(canvas, event.pointerId);
              this.controller.numericGestureBoundary?.();
              redrawThis();
            };
            const onEnd = e => {
              if (e?.pointerId !== undefined && e.pointerId !== event.pointerId) return;
              if (e?.type === 'pointerup' && (this.controller.getEditingKey?.() ?? null) === owner) onMove(e);
              finish(e, false);
            };
            const onCancel = e => finish(e, true), cancelFn = () => finish(null, true);
            st.cancelDrag = cancelFn;
            editingGestures.add(cancelFn);
            canvas.addEventListener('pointermove', onMove);
            canvas.addEventListener('pointerup', onEnd);
            canvas.addEventListener('pointercancel', onCancel);
            canvas.addEventListener('lostpointercapture', onEnd);
            doc.addEventListener('keydown', onKey, true);
          }
        });
        canvas.addEventListener('wheel', event => {
          if (canvas !== doc.activeElement || event.ctrlKey || event.metaKey || event.altKey) return;
          const delta = event.deltaY;
          if (!delta) return;
          if (this.hasActiveScopeDrag() || !this.controller.isScene?.() || !this.controller.hasSelection()) return;
          const pt = wavePoint(event.clientX, event.clientY);
          if (!pt.inside) return;
          event.preventDefault();
          event.stopPropagation();
          const isParade = card.dataset.mode === 'parade';
          const target = isParade ? pt.ch : 'shared';
          const Q = root.SceneCurves;
          const qLin = this.invScopeScale(pt.yNorm, card.dataset.scale);
          const pivot = Q.waveformYToPivot(qLin, { hdr: !!st.lastWave?.analysisAxis, maxLinear: st.lastWave?.analysisAxis?.max || 1 });
          // Locked convention: Scroll Down (deltaY > 0) = Contrast UP, Scroll Up (deltaY < 0) = Contrast DOWN
          const step = Math.sign(delta) * (event.shiftKey ? 16 : 64) / 1024;
          const curSettings = this.controller.getSettings();
          const beforeWarps = curSettings?.curveWarps || [];
          const beforePrefix = curSettings?.curveWarpPrefix || null;
          const beforeStateSig = JSON.stringify([beforeWarps, beforePrefix]);
          const appended = Q.appendWarp(
            beforeWarps,
            curSettings?.curveWarpPrefix,
            { target, kind: 'contrast', p: pivot, a: step },
            { coalesceDeltaP: 0.01 }
          );
          const canceledOp = appended.rolledUp === 0 && appended.warps.length < beforeWarps.length ? beforeWarps[beforeWarps.length - 1] : null;
          const latest = appended.warps[appended.warps.length - 1];
          const sameLatest = !canceledOp && !!latest && latest.enabled !== false && latest.target === target && latest.kind === 'contrast' && Math.abs(latest.p - pivot) < 0.01;
          const activeP = canceledOp ? (canceledOp.p ?? pivot) : (sameLatest ? latest.p : pivot);
          const owner = this.controller.getEditingKey?.() ?? null;
          if (this.wheelCumulativeOwner !== owner || this.wheelCumulativeStateSig !== beforeStateSig) {
            this.clearWheelCumulative();
            this.wheelCumulativeOwner = owner;
          }
          // S2-P1-06 / P1-3: Record exact rolled-up contrast ops folded into curveWarpPrefix, coalescing
          // only exact (target, p) identities so distinct pivots never collide or get evicted.
          if (appended.rolledUp > 0) {
            const rolledSlice = beforeWarps.slice(0, appended.rolledUp);
            for (let i = 0; i < rolledSlice.length; i++) {
              const op = rolledSlice[i];
              if (!op || op.enabled === false || op.kind !== 'contrast') continue;
              const opP = Math.min(0.98, Math.max(0.02, Math.round(op.p * 65536) / 65536));
              const k = `${op.target}|${opP}`;
              const prev = this.wheelRolledUpOps.get(k);
              const nextA = Math.round(((prev ? prev.a : 0) + op.a) * 1024) / 1024;
              if (nextA === 0) this.wheelRolledUpOps.delete(k);
              else this.wheelRolledUpOps.set(k, { target: op.target, p: opP, a: nextA });
            }
          }
          let totalA = 0;
          for (const op of this.wheelRolledUpOps.values()) {
            if (op.target === target && Math.abs(op.p - activeP) < 0.01) totalA += op.a;
          }
          for (let i = 0; i < appended.warps.length; i++) {
            const op = appended.warps[i];
            if (op && op.enabled !== false && op.target === target && op.kind === 'contrast' && Math.abs(op.p - activeP) < 0.01) {
              totalA += op.a;
            }
          }
          const shownA = Math.round(totalA * 1024) / 1024 || 0;
          const gesture = this.wheelGestureFor('warp', `${target}:${Math.round(activeP * 100)}`, canvas);
          this.scopeEditRevision++;
          this.controller.edit(s => {
            s.curveWarps = appended.warps;
            if (appended.prefix) s.curveWarpPrefix = appended.prefix;
            else delete s.curveWarpPrefix;
          }, {
            label: target === 'shared' ? t('curves.pivotContrast.heading', null, '피벗 대비') : t('scopes.parade.contrastHistory', { channel: target.toUpperCase() }, '{channel} 피벗 대비'),
            gesture,
          });
          const afterSettings = this.controller.getSettings();
          this.wheelCumulativeStateSig = JSON.stringify([afterSettings?.curveWarps || [], afterSettings?.curveWarpPrefix || null]);
          const now = performance.now();
          this.triggerScopeGestureHint(canvas, st, now);
          const sgn = shownA > 0 ? '+' : '';
          st.pivotIndicator = {
            y: pt.ly,
            ch: isParade ? target : null,
            p: activeP,
            label: `${isParade ? target.toUpperCase() + ' ' : ''}p ${activeP.toFixed(2)} · ${sgn}${Number(shownA.toFixed(3))}`,
            expires: now + 900,
          };
          this.scheduleScopeOverlayClear(canvas, st);
          this.syncPivotContrastUI();
          for (const plot of this.plots) if (['master', 'r', 'g', 'b'].includes(plot.key)) this.drawPlot(plot);
          redrawThis();
        }, { passive: false });
      } else {
        // Vectorscope interactions: click/create/select, drag dH/dS, focused wheel dL, right-click delete, dblclick reset
        const hitPin = (px, py, geom) => {
          if (Math.hypot(px - geom.cx, py - geom.cy) > geom.radius) return null;
          const nodes = this.controller.getSettings()?.vectorNodes || [];
          const activeId = this.activeVectorNodeId;
          let bestSrc = null, bestSrcDist = 12;
          let bestDst = null, bestDstDist = 12;
          for (const pin of nodes) {
            const sp = this.vectorToScreen(pin.h, pin.s, geom);
            if (Math.hypot(sp.x - geom.cx, sp.y - geom.cy) <= geom.radius + 6) {
              const dSrc = Math.hypot(px - sp.x, py - sp.y);
              if (dSrc <= bestSrcDist) { bestSrcDist = dSrc; bestSrc = pin; }
            }
            if (pin.id === activeId && (Math.abs(pin.dH || 0) > 1e-6 || Math.abs(pin.dS || 0) > 1e-6)) {
              const dest = this.vectorDestination(pin);
              const dp = this.vectorToScreen(dest.h, dest.s, geom);
              if (Math.hypot(dp.x - geom.cx, dp.y - geom.cy) <= geom.radius + 6) {
                const dDst = Math.hypot(px - dp.x, py - dp.y);
                if (dDst <= bestDstDist) { bestDstDist = dDst; bestDst = pin; }
              }
            }
          }
          if (bestSrc && bestDst) {
            if (Math.abs(bestSrcDist - bestDstDist) <= 1e-6) return bestSrc;
            return bestSrcDist < bestDstDist ? bestSrc : bestDst;
          }
          return bestSrc || bestDst;
        };
        const getGeom = (r = canvas.getBoundingClientRect()) => {
          const scale = card.dataset.scale || 'hybrid';
          const magnification = card.dataset.zoom2x === 'true' ? 2 : 1;
          if (st.lastVectorGeom && Math.abs(st.lastVectorGeom.w - r.width) < 0.5 && Math.abs(st.lastVectorGeom.h - r.height) < 0.5 && st.lastVectorGeom.scale === scale && st.lastVectorGeom.magnification === magnification) {
            return { ...st.lastVectorGeom, left: r.left, top: r.top };
          }
          return { cx: r.width / 2, cy: r.height / 2, radius: Math.max(1, Math.min(r.width / 2 - 36, r.height / 2 - 24)), magnification, scale, dpr: canvas.ownerDocument.defaultView.devicePixelRatio || 1, w: r.width, h: r.height, left: r.left, top: r.top };
        };
        canvas.addEventListener('contextmenu', event => {
          if (this.hasActiveScopeDrag() || !this.controller.isScene?.() || !this.controller.hasSelection()) return;
          const rect = canvas.getBoundingClientRect();
          const pin = hitPin(event.clientX - rect.left, event.clientY - rect.top, getGeom(rect));
          if (!pin) return;
          event.preventDefault();
          event.stopPropagation();
          this.deleteActiveVectorPin(pin.id);
        });
        canvas.addEventListener('dblclick', event => {
          if (this.hasActiveScopeDrag() || !this.controller.isScene?.() || !this.controller.hasSelection()) return;
          const rect = canvas.getBoundingClientRect();
          const pin = hitPin(event.clientX - rect.left, event.clientY - rect.top, getGeom(rect));
          if (!pin) return;
          event.preventDefault();
          this.activeVectorNodeId = pin.id;
          this.resetActiveVectorPin();
        });
        canvas.addEventListener('pointerdown', event => {
          if (event.button !== 0) return;
          canvas.focus({ preventScroll: true });
          canvas.dataset.wheelActive = 'true';
          if (!this.controller.isScene?.() || !this.controller.hasSelection() || st.drag || this.hasActiveScopeDrag()) return;
          const rect = canvas.getBoundingClientRect();
          const geom = getGeom(rect);
          const px = event.clientX - rect.left, py = event.clientY - rect.top;
          const vec = this.screenToVector(px, py, geom);
          const minS = 4 / 29, maxS = 1 - 1 / 1024;
          const beforeNodes = structuredClone(this.controller.getSettings()?.vectorNodes || []);
          const beforeActiveId = this.activeVectorNodeId;
          let pin = hitPin(px, py, geom);
          let created = false;
          const gesture = {};
          this.flushWheelGesture();
          this.controller.numericGestureBoundary?.();
          if (!pin) {
            if (!vec.inside || vec.xS < minS) {
              this.activeVectorNodeId = null;
              redrawThis();
              return;
            }
            if (beforeNodes.length >= (root.SceneColor?.oklab?.maxVectorNodes || 16)) {
              V5Workshop.toast(t('scopes.vector.maxPins', null, '벡터스코프 핀은 최대 16개까지 추가할 수 있습니다.'));
              return;
            }
            pin = {
              id: `vpin-${++this.vectorPinSerial}-${Date.now().toString(36)}`,
              h: vec.h,
              s: Math.max(minS, Math.min(maxS, vec.xS)),
              beta: 1 / 12,
              gamma: 0.22,
              dH: 0,
              dS: 0,
              dL: 0,
              enabled: true,
            };
            created = true;
            this.activeVectorNodeId = pin.id;
            this.controller.edit(s => {
              s.vectorNodes = [...beforeNodes, structuredClone(pin)];
            }, { label: t('scopes.vector.pinAddHistory', null, '벡터스코프 핀 추가'), gesture });
          } else {
            this.activeVectorNodeId = pin.id;
          }
          event.preventDefault();
          canvas.setPointerCapture(event.pointerId);
          this.controller.analysisInput?.(canvas, event.pointerId);
          const owner = this.controller.getEditingKey?.();
          const pinId = pin.id;
          const logit2 = x => Math.log2(x / (1 - x));
          const eps = 1 / 1024;
          const logitFromScreen = (x, y, g) => logit2(Math.max(eps, Math.min(1 - eps, this.screenToVector(x, y, g).xS)));
          let lastGeom = geom;
          const initDest = this.vectorDestination(pin);
          const initDp = this.vectorToScreen(initDest.h, initDest.s, geom);
          let virtX = initDp.x, virtY = initDp.y;
          let prevLogitS = logitFromScreen(virtX, virtY, geom);
          let prevClientX = event.clientX, prevClientY = event.clientY;
          let curDH = pin.dH || 0, curDS = pin.dS || 0;
          let crossedCenter = false;
          let finished = false, mutated = created;
          let dragRevision = ++this.scopeEditRevision;
          st.drag = { kind: 'vector-pin', pinId, pointerId: event.pointerId };
          this.activeScopeDrag = st.drag;
          redrawThis();
          const onMove = moveEvent => {
            if (finished || moveEvent.pointerId !== event.pointerId) return;
            if ((this.controller.getEditingKey?.() ?? null) !== owner) { finish(moveEvent, true); return; }
            const r = canvas.getBoundingClientRect();
            const curGeom = getGeom(r);
            if (curGeom.left !== lastGeom.left || curGeom.top !== lastGeom.top || curGeom.cx !== lastGeom.cx || curGeom.cy !== lastGeom.cy || curGeom.radius !== lastGeom.radius || curGeom.magnification !== lastGeom.magnification || curGeom.scale !== lastGeom.scale) {
              const curDest = this.vectorDestination({ ...pin, dH: curDH, dS: curDS });
              const rebasedDp = this.vectorToScreen(curDest.h, curDest.s, curGeom);
              virtX = rebasedDp.x;
              virtY = rebasedDp.y;
              prevLogitS = logitFromScreen(virtX, virtY, curGeom);
              lastGeom = curGeom;
            }
            const sens = moveEvent.shiftKey ? v5Prefs.shiftSensitivity : 1;
            const dx = (moveEvent.clientX - prevClientX) * sens;
            const dy = (moveEvent.clientY - prevClientY) * sens;
            prevClientX = moveEvent.clientX;
            prevClientY = moveEvent.clientY;
            if (dx === 0 && dy === 0) return;
            virtX += dx;
            virtY += dy;
            const targetVec = this.screenToVector(virtX, virtY, curGeom);
            // M-04: Accumulate radial dS incrementally from previous projected logit coordinate
            // so upper-boundary pins (s = 1023/1024, dS = +2.5) never collapse dS on tangential drag!
            const nextLogitS = logit2(Math.max(eps, Math.min(1 - eps, targetVec.xS)));
            const rawDS = curDS + (nextLogitS - prevLogitS);
            const nextDS = Math.max(-4, Math.min(2.5, rawDS));
            const clampedUpperDS = rawDS > 2.5;
            const clampedLowerDS = rawDS < -4;
            let nextDH = curDH;
            let clampedDH = false;
            if (targetVec.xS < 0.04) {
              crossedCenter = true;
            } else {
              const rawDiff = targetVec.h - (pin.h + curDH);
              let diffH = ((rawDiff % 1) + 1.5) % 1 - 0.5;
              if (Math.abs(Math.abs(diffH) - 0.5) < 1e-6) {
                const posDH = curDH + 0.5;
                const negDH = curDH - 0.5;
                const posIn = posDH >= -0.5 - 1e-9 && posDH <= 0.5 + 1e-9;
                const negIn = negDH >= -0.5 - 1e-9 && negDH <= 0.5 + 1e-9;
                if (posIn && !negIn) diffH = 0.5;
                else if (negIn && !posIn) diffH = -0.5;
                else diffH = Math.abs(posDH) < Math.abs(negDH) ? 0.5 : -0.5;
              }
              let rawDH = curDH + diffH;
              if ((rawDH < -0.5 || rawDH > 0.5) && (crossedCenter || Math.abs(diffH) > 0.45)) {
                const altDH = rawDH + (diffH < 0 ? 1 : -1);
                if (altDH >= -0.5 - 1e-9 && altDH <= 0.5 + 1e-9) rawDH = altDH;
              }
              crossedCenter = false;
              nextDH = Math.max(-0.5, Math.min(0.5, rawDH));
              clampedDH = Math.abs(nextDH - rawDH) > 1e-9;
            }
            // M-19 + smooth origin crossing: rebase virtual coordinates on upper saturation clamp,
            // hue ±180° clamp, or outer radius overflow; on lower saturation floor (-4), let virt
            // pass freely through the center disc toward the opposite hue while anchoring prevLogitS.
            if (clampedUpperDS || clampedDH || targetVec.dist > curGeom.radius * curGeom.magnification) {
              const clampedDest = this.vectorDestination({ ...pin, dH: nextDH, dS: nextDS });
              const clampedDp = this.vectorToScreen(clampedDest.h, clampedDest.s, curGeom);
              virtX = clampedDp.x;
              virtY = clampedDp.y;
              prevLogitS = logitFromScreen(virtX, virtY, curGeom);
            } else if (clampedLowerDS) {
              const floorDest = this.vectorDestination({ ...pin, dH: nextDH, dS: nextDS });
              prevLogitS = logit2(Math.max(eps, Math.min(1 - eps, floorDest.s)));
            } else {
              prevLogitS = nextLogitS;
            }
            if (nextDH === curDH && nextDS === curDS) return;
            curDH = nextDH; curDS = nextDS;
            mutated = true;
            dragRevision = ++this.scopeEditRevision;
            this.controller.edit(s => {
              const target = s.vectorNodes?.find(n => n.id === pinId);
              if (target) { target.dH = curDH; target.dS = curDS; }
            }, { label: t('scopes.vector.pinEditHistory', null, '벡터스코프 핀 조정'), gesture });
            redrawThis();
          };
          const onKey = keyEvent => {
            if (keyEvent.key === 'Escape' && !finished) { keyEvent.preventDefault(); keyEvent.stopPropagation(); finish(keyEvent, true); }
          };
          const finish = (endEvent, cancel = false) => {
            if (finished) return;
            if (endEvent?.pointerId !== undefined && endEvent.pointerId !== event.pointerId) return;
            finished = true;
            st.cancelDrag = null;
            editingGestures.delete(cancelFn);
            canvas.removeEventListener('pointermove', onMove);
            canvas.removeEventListener('pointerup', onEnd);
            canvas.removeEventListener('pointercancel', onCancel);
            canvas.removeEventListener('lostpointercapture', onEnd);
            doc.removeEventListener('keydown', onKey, true);
            if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
            if (cancel && mutated && (this.controller.getEditingKey?.() ?? null) === owner && this.scopeEditRevision === dragRevision) {
              dragRevision = ++this.scopeEditRevision;
              this.controller.edit(s => { s.vectorNodes = structuredClone(beforeNodes); }, { gesture });
              if (created) this.activeVectorNodeId = beforeActiveId && beforeNodes.some(n => n.id === beforeActiveId) ? beforeActiveId : null;
            }
            if (this.activeScopeDrag === st.drag) this.activeScopeDrag = null;
            st.drag = null;
            this.controller.analysisCommit?.(canvas, event.pointerId);
            this.controller.numericGestureBoundary?.();
            redrawThis();
          };
          const onEnd = e => {
            if (e?.pointerId !== undefined && e.pointerId !== event.pointerId) return;
            if (e?.type === 'pointerup' && (this.controller.getEditingKey?.() ?? null) === owner) onMove(e);
            finish(e, false);
          };
          const onCancel = e => finish(e, true), cancelFn = () => finish(null, true);
          st.cancelDrag = cancelFn;
          editingGestures.add(cancelFn);
          canvas.addEventListener('pointermove', onMove);
          canvas.addEventListener('pointerup', onEnd);
          canvas.addEventListener('pointercancel', onCancel);
          canvas.addEventListener('lostpointercapture', onEnd);
          doc.addEventListener('keydown', onKey, true);
        });
        canvas.addEventListener('wheel', event => {
          if (canvas !== doc.activeElement || event.ctrlKey || event.metaKey) return;
          const delta = event.deltaY;
          if (!delta) return;
          if (this.hasActiveScopeDrag() || !this.controller.isScene?.() || !this.controller.hasSelection()) return;
          const pin = this.getActiveVectorPin();
          if (!pin) return;
          const rect = canvas.getBoundingClientRect();
          const vec = this.screenToVector(event.clientX - rect.left, event.clientY - rect.top, getGeom(rect));
          if (!vec.inside) return;
          event.preventDefault();
          event.stopPropagation();
          const now = performance.now();
          this.triggerScopeGestureHint(canvas, st, now);
          if (event.altKey) {
            // Alt + Scroll: Lightness dL (Scroll Up deltaY < 0 = brighter, Scroll Down deltaY > 0 = darker)
            const step = -Math.sign(delta) * (event.shiftKey ? 0.0375 : 0.15);
            const nextDL = Number(Math.max(-3, Math.min(3, (pin.dL || 0) + step)).toFixed(4));
            if (nextDL === (pin.dL || 0)) { redrawThis(); return; }
            const gesture = this.wheelGestureFor('vector-dL', pin.id, canvas);
            this.scopeEditRevision++;
            this.controller.edit(s => {
              const target = s.vectorNodes?.find(n => n.id === pin.id);
              if (target) target.dL = nextDL;
            }, { label: t('scopes.vector.pinLightnessHistory', null, '벡터스코프 핀 명도'), gesture });
            redrawThis();
            return;
          }
          // Default Scroll (!event.altKey): Influence Range (beta & gamma proportionally)
          // Scroll Up (deltaY < 0) = Widen range, Scroll Down (deltaY > 0) = Narrow range
          const stepFactor = event.shiftKey ? 1.04 : 1.15;
          const factor = delta < 0 ? stepFactor : 1 / stepFactor;
          const curBeta = pin.beta ?? (1 / 12);
          const curGamma = pin.gamma ?? 0.22;
          const round4 = v => Math.round(v * 10000) / 10000;
          const nextBeta = Math.max(1 / 36, Math.min(0.5, round4(curBeta * factor)));
          const nextGamma = Math.max(0.06, Math.min(0.85, round4(curGamma * factor)));
          st.rangeHighlightUntil = now + 1800;
          this.scheduleScopeOverlayClear(canvas, st);
          if (nextBeta === curBeta && nextGamma === curGamma) { redrawThis(); return; }
          const gesture = this.wheelGestureFor('vector-range', pin.id, canvas);
          this.scopeEditRevision++;
          this.controller.edit(s => {
            const target = s.vectorNodes?.find(n => n.id === pin.id);
            if (target) { target.beta = nextBeta; target.gamma = nextGamma; }
          }, { label: t('scopes.vector.pinRangeHistory', null, '벡터스코프 핀 범위'), gesture });
          redrawThis();
        }, { passive: false });
      }
    }
    curveDomain(key){return this.controller.getSceneCurveDomain?.(key)||root.SceneCurveAxis.domain(key);}
    createPlot(host, key, histogram, wide) {
      const svg = document.createElementNS(NS, 'svg');
      svg.classList.add('editable-curve'); svg.setAttribute('viewBox', `0 0 ${wide ? 1000 : 200} ${wide ? 120 : 200}`); svg.setAttribute('preserveAspectRatio', wide ? 'none' : 'xMidYMid meet'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', wide ? t('curves.advancedPlot.aria', { key }, '고급 커브 {key}') : t('curves.tonePlot.aria', { key }, '톤 커브 {key}'));
      const plot = { svg, key, histogram, wide, width: wide ? 1000 : 200, height: wide ? 120 : 200, pad: wide ? 12 : 8, activePointerId: null };
      host.append(svg); this.plots.push(plot); this.observeChart(svg); this.drawPlot(plot);
      const position = (event,bounds=svg.getBoundingClientRect()) => { return { x: Math.max(0, Math.min(1, ((event.clientX - bounds.left) / bounds.width * plot.width - plot.pad) / (plot.width - 2 * plot.pad))), y: Math.max(0, Math.min(1, 1 - ((event.clientY - bounds.top) / bounds.height * plot.height - plot.pad) / (plot.height - 2 * plot.pad))) }; };
      if(this.controller.isScene?.()){
        const advancedCurve=root.SceneColor.oklab.keys.includes(key),defaultPoints=()=>advancedCurve?root.SceneColor.oklab.flat():root.SceneCurves.identity();
        const supported=()=>this.controller.canEditCurve?.(key),clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
        const advancedAxisDesc = advancedCurve ? (key[0]==='h'?t('curves.hue.label', null, 'Oklab hue · 0–360°'):key==='ls'?'Oklab xL · 18% ≈ .5':t('curves.chroma.label', null, 'Oklab xS · chroma selection')) : '';
        svg.dataset.sceneCurveKey=key;svg.setAttribute('aria-label',wide?t('curves.bottomScene.aria', { key }, '하단 scene 커브 {key}'):t('curves.scene.aria', { key }, 'scene 커브 {key}'));svg.setAttribute('aria-description',advancedCurve?`${advancedAxisDesc} · ${t('curves.advanced.description', null, 'Oklab 선택 좌표 · 점 간격 0.002 이상 · 최대32점 · Hue 양끝은 연결됩니다.')}`:t('curves.scene.description', null, '선형 DWG 입력·출력 · 표시 영역을 바꿔도 DI 편집값은 유지됩니다. · 최대32점 · 밝기 커브는 비감소'));
        const reset=document.createElement('button');reset.type='button';reset.textContent=t('curves.reset.label', null, '기본값');reset.dataset.sceneCurveControl='true';reset.setAttribute('aria-label',t('curves.reset.aria', { key }, '{key} 커브 기본값'));reset.disabled=!supported();reset.addEventListener('click',()=>{if(!supported())return;this.controller.edit(s=>{s.curves ||= {};s.curves[key]=defaultPoints();if(key==='hh')s.curves.hhRange=180;});this.refreshCharts();});reset.className='curve-reset ui-reset';const resetHost=wide?(document.body.dataset.mobileWorkspace==='true'?host.parentElement.querySelector('.advanced-curve-heading'):this.workspacePane?.querySelector('.secondary-tabs')):host.closest('.standard-curves')?.querySelector('h3');(resetHost||host).querySelector('.curve-reset')?.remove();(resetHost||host).append(reset);
        let curveCleanup=null,applyFinalCurve=null;
        bindPointer(svg,()=>supported()&&plot.activePointerId==null,event=>{if(plot.activePointerId!=null)return ()=>{};plot.activePointerId=event.pointerId;
          const axis=key==='hh'&&root.SceneColor.oklab.hueAxis;
          let previousY=event.clientY;
          let selected=-1;const owner=this.controller.getEditingKey?.(),domain=this.curveDomain(key),span=domain.max-domain.min;
          const curvePosition=(e,bounds)=>{const at=position(e,bounds);return {x:clamp(root.SceneCurveAxis.fromView(at.x,domain),0,1),y:axis?clamp(.5+axis.degrees(at.y)/360,0,1):clamp(root.SceneCurveAxis.fromView(at.y,domain),0,1)};};
          const curveView=svg.ownerDocument.defaultView;
          let dragBounds=null,boundsValid=false,boundsRaf=0;
          const resetBounds=()=>{boundsValid=false;dragBounds=null;};
          const readBounds=(force=false)=>{
            if(force||!boundsValid||!dragBounds||!(dragBounds.width>0&&dragBounds.height>0)){
              dragBounds=svg.getBoundingClientRect();
              boundsValid=true;
              if(!boundsRaf&&curveView?.requestAnimationFrame){
                boundsRaf=curveView.requestAnimationFrame(()=>{boundsRaf=0;boundsValid=false;});
              }
            }
            return dragBounds;
          };
          curveView?.addEventListener('resize',resetBounds,{passive:true});
          curveView?.addEventListener('scroll',resetBounds,{capture:true,passive:true});
          curveCleanup=()=>{if(boundsRaf){curveView?.cancelAnimationFrame(boundsRaf);boundsRaf=0;}curveView?.removeEventListener('resize',resetBounds);curveView?.removeEventListener('scroll',resetBounds,{capture:true});};
          const initialBounds=readBounds(true);
          let initialPointY=0.5;
          this.controller.edit(settings=>{settings.curves ||= {};if(axis)axis.upgrade(settings.curves);const points=settings.curves[key] ||= defaultPoints(),bounds=initialBounds,at=curvePosition(event,bounds);
            selected=points.findIndex(p=>root.SceneCurveAxis.inside(p,domain)&&Math.hypot((p.x-at.x)/span*bounds.width,(axis?axis.project((p.y-.5)*360)-position(event,bounds).y:(p.y-at.y)/span)*bounds.height)<12);
            if(selected<0&&points.length<32){const right=points.findIndex(p=>p.x>at.x);if(right<1||points[right].x-points[right-1].x<.004)return;
              // A hidden monotone neighbour may leave no editable y in this view.
              const low=key==='luma'?Math.max(domain.min,points[right-1].y):domain.min,high=key==='luma'?Math.min(domain.max,points[right].y):domain.max;if(low>high)return;
              const x=clamp(at.x,points[right-1].x+.002,points[right].x-.002);
              let y=key==='luma'?clamp(at.y,low,high):at.y;
              if(advancedCurve){
                const existingCurve=root.SceneColor.oklab.curve(points,key);
                const curveY=root.SceneColor.oklab.sample(existingCurve,x);
                if(Math.abs(curveY-0.5)<(root.DragSnapHelper?.DEFAULTS?.neutralCurveEps??0.004))y=0.5;
              }
              points.splice(right,0,{x,y});selected=right;}
            if(selected>=0)initialPointY=points[selected].y;
          },{curveOnly:true});plot.activePoint=selected;plot.dragging=true;this.drawPlot(plot);
          const calcPlotHeightPx=b=>Math.max(1,b.height*(plot.height-2*plot.pad)/plot.height);
          let plotHeightPx=calcPlotHeightPx(initialBounds);
          const initProjY=axis?axis.project((initialPointY-.5)*360):initialPointY;
          const curveSnap=(advancedCurve&&selected>=0&&root.DragSnapHelper)?root.DragSnapHelper.createZeroSnap({initialU:(initProjY-0.5)*plotHeightPx,minU:-0.5*plotHeightPx,maxU:0.5*plotHeightPx,timestamp:event.timeStamp}):null;
          const downX=event.clientX,downY=event.clientY;
          let lastAppliedX=downX,lastAppliedY=downY,moved=false;
          const applyMove=(move,force=false)=>{if(!supported()||this.controller.getEditingKey?.()!==owner||this.curveDomain(key).key!==domain.key||selected<0)return;const bounds=readBounds(force),at=curvePosition(move,bounds);this.controller.edit(settings=>{const points=settings.curves[key],point=points?.[selected];if(!point)return;point.x=selected===0?0:selected===points.length-1?1:clamp(at.x,points[selected-1].x+.002,points[selected+1].x-.002);
            if(curveSnap){
              const nextH=calcPlotHeightPx(bounds);
              if(nextH!==plotHeightPx){curveSnap.rebaseBounds(-0.5*nextH,0.5*nextH,nextH/plotHeightPx);plotHeightPx=nextH;}
              const samples=typeof move.getCoalescedEvents==='function'?move.getCoalescedEvents():null;
              const list=samples&&samples.length?samples:[move];
              let res=null;
              for(let i=0;i<list.length;i++){
                const ev=list[i];
                const sens=ev.shiftKey?v5Prefs.shiftSensitivity:1;
                const rawDy=-(ev.clientY-previousY)*sens;
                previousY=ev.clientY;
                const curDeg=axis?axis.degrees(clamp(0.5+curveSnap.u/plotHeightPx,0,1)):0;
                const effDy=axis?rawDy/(1+0.35*Math.abs(curDeg)/180):rawDy;
                res=curveSnap.step(effDy,ev.timeStamp);
              }
              if(res){
                if(res.snapped||res.atZero)point.y=0.5;
                else if(axis)point.y=clamp(0.5+axis.degrees(clamp(0.5+res.u/plotHeightPx,0,1))/360,0,1);
                else point.y=clamp(0.5+res.u/plotHeightPx,0,1);
              }
            }else{
              if(axis){
                const dy=(previousY-move.clientY)/calcPlotHeightPx(bounds);
                previousY=move.clientY;
                at.y=clamp(.5+axis.drag((point.y-.5)*360,dy)/360,0,1);
              }
              point.y=key==='luma'?clamp(at.y,points[selected-1]?.y??0,points[selected+1]?.y??1):at.y;
            }
            if(advancedCurve&&key[0]==='h'&&(selected===0||selected===points.length-1))points[selected===0?points.length-1:0].y=point.y;},{curveOnly:true});lastAppliedX=move.clientX;lastAppliedY=move.clientY;this.drawPlot(plot,true);};
          applyFinalCurve=endEvent=>{
            if(endEvent?.type==='pointerup'&&typeof endEvent.clientX==='number'){
              const releaseDiffers=endEvent.clientX!==downX||endEvent.clientY!==downY;
              const movedFromLast=endEvent.clientX!==lastAppliedX||endEvent.clientY!==lastAppliedY;
              if((moved&&movedFromLast)||(!moved&&releaseDiffers))applyMove(endEvent,true);
            }
          };
          return move=>{
            if(move===event||move?.type==='pointerdown')return;
            if(!moved&&move.clientX===downX&&move.clientY===downY)return;
            moved=true;
            applyMove(move,false);
          };
        },(endEvent,pointerId)=>{if(plot.activePointerId!==pointerId)return;applyFinalCurve?.(endEvent);applyFinalCurve=null;curveCleanup?.();curveCleanup=null;plot.dragging=false;plot.activePointerId=null;if(svg.isConnected)this.drawPlot(plot);});
        svg.addEventListener('contextmenu',event=>{event.preventDefault();if(!supported())return;const circle=event.target.closest('circle[data-point]'),index=Number(circle?.dataset.point),points=this.controller.getSettings().curves?.[key];if(!circle||!points||index===0||index===points.length-1)return;this.controller.edit(s=>{if(key==="hh")root.SceneColor.oklab.hueAxis.upgrade(s.curves);s.curves[key].splice(index,1);});this.refreshCharts();});return;
      }
      bindPointer(svg, () => this.controller.hasSelection() && plot.activePointerId == null, event => { if (plot.activePointerId != null) return () => {}; plot.activePointerId = event.pointerId;
        let point = null;
        this.controller.edit(settings => {
          const points = settings.curves[key] ||= E.defaultCurve(key), at = position(event), bounds = svg.getBoundingClientRect();
          point = points.find(item => Math.hypot((item.x - at.x) * bounds.width, (item.y - at.y) * bounds.height) < 9);
          if (!point) { point = { x: Math.max(.002, Math.min(.998, at.x)), y: at.y }; points.push(point); points.sort((a, b) => a.x - b.x); }
        });
        return move => {
          const at = position(move);
          this.controller.edit(settings => {
            const points = settings.curves[key], index = points.indexOf(point);
            if (index < 0) return;
            point.x = index === 0 ? 0 : index === points.length - 1 ? 1 : Math.max(points[index - 1].x + .002, Math.min(points[index + 1].x - .002, at.x));
            point.y = at.y;
            if (['hh', 'hs', 'hl'].includes(key) && (index === 0 || index === points.length - 1)) points[index === 0 ? points.length - 1 : 0].y = at.y;
          });
          this.drawPlot(plot);
        };
      }, (_endEvent, pointerId) => { if (plot.activePointerId === pointerId) plot.activePointerId = null; });
      svg.addEventListener('contextmenu', event => {
        event.preventDefault();
        const circle = event.target.closest('circle[data-point]');
        if (!circle || !this.controller.hasSelection()) return;
        const index = Number(circle.dataset.point), points = this.controller.getSettings().curves[key];
        if (index === 0 || index === points.length - 1) return;
        this.controller.edit(settings => settings.curves[key].splice(index, 1)); this.drawPlot(plot);
      });
    }
    curveHistogramContext(key, token) {
      return this.controller.getCurveHistogramContext?.(key) || {curveKey:key,token};
    }
    sameCurveHistogramContext(a,b) {
      return !!a && !!b && ['photoId','work','stepId','curveKey','axisKey','processingModel','sourceToken','token'].every(key=>a[key]===b[key]);
    }
    clearCurveHistogram(plot) {
      plot.sceneHistogramData=null;plot.sceneHistogramContext=null;plot.sceneHistogramStamp=null;
      plot.sceneHistogramPending?.owner?.abort();plot.sceneHistogramPending=null;plot.sceneHistogramSettled=null;
      plot._skipHistogramRequestOnce=false;
      plot.svg.dataset.histogramPending='false';plot.svg.dataset.histogramState='empty';
      delete plot.svg.dataset.histogramError;delete plot.svg.dataset.histogramDataStamp;
    }
    curveHistogramState(plot,state,error) {
      plot.svg.dataset.histogramState=state;
      plot.svg.dataset.histogramPending=String(state.startsWith('pending-'));
      if(error)plot.svg.dataset.histogramError=String(error.message||error);
      else delete plot.svg.dataset.histogramError;
    }
    sceneCurveBinsFor(plot,resolution){
      if(!this.controller.hasSelection()||(!this.controller.getCurveHistogram&&!this.controller.getSceneCurveHistogram)){this.clearCurveHistogram(plot);return null;}
      resolution=Math.max(2,Math.min(2048,Math.ceil(resolution)));
      const token=this.controller.getCurveHistogramVersion(plot.key),stamp=token+':'+plot.key+':'+resolution;
      const context=this.curveHistogramContext(plot.key,token);
      if(!this.sameCurveHistogramContext(context,plot.sceneHistogramContext)){
        this.clearCurveHistogram(plot);plot.sceneHistogramContext={...context};
      }
      if(this.controller.analysisPending?.())return plot.sceneHistogramData;
      if(plot.sceneHistogramStamp===stamp){plot.sceneHistogramPending?.owner?.abort();plot.sceneHistogramPending=null;this.curveHistogramState(plot,'ready');return plot.sceneHistogramData;}
      // Synchronous pre-warmed / cached hit (0ms tab switch, zero pending flash!).
      const prewarmed=this.controller.peekSceneCurveHistogram?.(plot.key,resolution);
      if(prewarmed){
        plot.sceneHistogramPending?.owner?.abort();plot.sceneHistogramPending=null;
        plot.sceneHistogramData=prewarmed;plot.sceneHistogramStamp=stamp;plot.sceneHistogramSettled=stamp;
        plot.svg.dataset.histogramDataStamp=stamp;this.curveHistogramState(plot,'ready');
        return plot.sceneHistogramData;
      }
      if(plot.sceneHistogramSettled===stamp&&!plot.sceneHistogramPending)return plot.sceneHistogramData;
      if(plot._skipHistogramRequestOnce){plot._skipHistogramRequestOnce=false;return plot.sceneHistogramData;}
      if(plot.sceneHistogramPending?.stamp!==stamp){
        plot.sceneHistogramPending?.owner?.abort();
        const request={stamp,context:{...context},owner:new AbortController()};plot.sceneHistogramPending=request;
        const suffix=()=>plot.sceneHistogramData?'retained':'empty';
        this.curveHistogramState(plot,'pending-'+suffix());
        const finish=(result,error)=>{
          if(plot.sceneHistogramPending!==request)return;
          plot.sceneHistogramPending=null;plot.svg.dataset.histogramPending='false';
          // A removed node may return later. Do not leave a permanently pending stamp.
          if(!plot.svg.isConnected)return;
          const currentToken=this.controller.getCurveHistogramVersion(plot.key);
          if(!this.controller.hasSelection() || currentToken!==token || !this.sameCurveHistogramContext(request.context,this.curveHistogramContext(plot.key,currentToken))){this.drawPlot(plot);return;}
          if(!error && (!result?.bins || result.bins.length<2 || result.bins.length>2048 || !Array.from(result.bins).every(v=>Number.isFinite(v)&&v>=0)))error=new Error(t('curves.histogram.error', null, '히스토그램 계산 결과를 사용할 수 없습니다.'));
          let skipOnce=false;
          if(error){
            // M-13: Never mark superseded/aborted requests as settled so subsequent redraws always retry cleanly.
            if(error.name!=='AbortError')plot.sceneHistogramSettled=stamp;
            else skipOnce=true;
            this.curveHistogramState(plot,(error.name==='AbortError'?'aborted-':'error-')+suffix(),error);
          }else{
            plot.sceneHistogramSettled=stamp;
            plot.sceneHistogramData=result;plot.sceneHistogramStamp=stamp;
            plot.svg.dataset.histogramDataStamp=stamp;this.curveHistogramState(plot,'ready');
          }
          if(skipOnce){
            // S2-P2-NEW-01: Scope retry suppression strictly to this immediate redraw so analysisPending/early returns never leak the flag.
            plot._skipHistogramRequestOnce=true;
            try{this.drawPlot(plot);}finally{plot._skipHistogramRequestOnce=false;}
          }else{
            this.drawPlot(plot);
          }
        };
        try{Promise.resolve((this.controller.getCurveHistogram||this.controller.getSceneCurveHistogram)(plot.key,resolution,request.owner.signal)).then(result=>finish(result),error=>finish(null,error));}
        catch(error){finish(null,error);}
      }
      return plot.sceneHistogramData;
    }
    sceneCurveBackground(plot){
      this.sceneCurveBackgrounds ||= new Map();let url=this.sceneCurveBackgrounds.get(plot.key);
      if(!url){
        const canvas=plot.svg.ownerDocument.createElement('canvas');canvas.width=128;canvas.height=64;
        const ctx=canvas.getContext('2d'),image=ctx.createImageData(128,64),profile={gamut:'srgb',transfer:'srgb',white:'D65',reference:'display-relative'},grey=Math.cbrt(.18);
        for(let y=0;y<64;y++)for(let x=0;x<128;x++){
          const u=(x+.5)/128,v=1-(y+.5)/64,key=plot.key;let L=.65,C=.12,h=key[0]==='h'?u:.82;
          if(key[0]==='l'){L=grey*u/(1-u);C=.2*L;}
          if(key[0]==='s')C=.25*L*u/(1-u);
          if(key==='hh'){const dim=1-.22*(2*v-1)**2;L*=dim;C*=dim;}
          if(['hs','ls','ss'].includes(key))C*=2*v;
          if(['hl','sl'].includes(key))L*=2**((2*v-1)/3);
          const rgb=root.SceneColor.lut.fromDwg(root.SceneColor.oklab.fromLab([L,C*Math.cos(h*Math.PI*2),C*Math.sin(h*Math.PI*2)]),profile),at=(y*128+x)*4;
          for(let c=0;c<3;c++)image.data[at+c]=Math.round(255*Math.max(0,Math.min(1,rgb[c])));image.data[at+3]=255;
        }
        ctx.putImageData(image,0,0);url=canvas.toDataURL();this.sceneCurveBackgrounds.set(plot.key,url);
      }
      return `<image class="curve-background" aria-hidden="true" pointer-events="none" x="${plot.pad}" y="${plot.pad}" width="${plot.width-2*plot.pad}" height="${plot.height-2*plot.pad}" opacity=".24" preserveAspectRatio="none" href="${url}"/>`;
    }
    drawPlot(plot,move=false) {
      // The ResizeObserver and the final redraw remeasure the viewport.
      // Avoid forcing layout just after the edit changed the surrounding UI.
      const measuredWidth = move?plot.width:plot.svg.clientWidth, measuredHeight = move?plot.height:plot.svg.clientHeight;
      if (!measuredWidth || !measuredHeight) return;
      plot.width = measuredWidth; plot.height = measuredHeight;
      const { svg, key, histogram, width, height, pad } = plot;
      const box=`0 0 ${width} ${height}`;
      if(svg.getAttribute('viewBox')!==box)svg.setAttribute('viewBox',box);
      const dpr = svg.ownerDocument.defaultView.devicePixelRatio || 1;
      const scene=this.controller.isScene?.();if(scene&&![...root.SceneCurves.keys,...root.SceneColor.oklab.keys].includes(key)){svg.replaceChildren();return;}

      const fullSamples = Math.max(2, Math.min(2048, Math.ceil(Math.max(1, width - pad * 2) * dpr)));
      const samples=plot.dragging?Math.min(256,fullSamples):fullSamples;
      const advancedCurve=scene&&root.SceneColor.oklab.keys.includes(key);
      const domain=scene?this.curveDomain(key):{min:0,max:1,key:'legacy',tone:false};
      const project=v=>(v-domain.min)/(domain.max-domain.min),unproject=v=>domain.min+v*(domain.max-domain.min);
      const sceneHistogram=this.sceneCurveBinsFor(plot,Math.max(2,width-pad*2)*dpr),curveBins=sceneHistogram?.bins;
      const curves=this.controller.getSettings().curves;
      const points = curves?.[key] || (scene?(advancedCurve?root.SceneColor.oklab.flat():root.SceneCurves.identity()):E.defaultCurve(key));
      const prepared=scene?(advancedCurve?root.SceneColor.oklab.curve(points,key):root.SceneCurves.prepareCurve(points,key)):null,sampler=scene?u=>advancedCurve?root.SceneColor.oklab.sample(prepared,u):root.SceneCurves.sample(prepared,u):u=>E.sampleCurve(points,u);
      const axis=scene&&key==='hh'&&root.SceneColor.oklab.hueAxis;
      const degreeSpan=curves?.hhRange===180?360:120;
      const degrees=y=>(y-.5)*degreeSpan;
      const projectY=axis?y=>axis.project(degrees(y)):project;
      const path = Array.from({ length: samples + 1 }, (_, i) => `${i ? 'L' : 'M'}${pad + i / samples * (width - pad * 2)},${height - pad - projectY(sampler(unproject(i / samples))) * (height - pad * 2)}`).join('');
      const visible=points.map((point,index)=>({point,index})).filter(({point})=>!domain.tone||point.x>=domain.min&&point.x<=domain.max&&point.y>=domain.min&&point.y<=domain.max);
      const boundary=domain.tone&&domain.max<1&&points.length<32&&!points.some(p=>Math.abs(p.x-domain.max)<.002)?{x:domain.max,y:sampler(domain.max)}:null;
      const showBoundary=!!boundary&&boundary.y>=domain.min&&boundary.y<=domain.max;
      const layout=[key,box,dpr,pad,plot.wide,domain.key,histogram,svg.dataset.histogramState,points.length,!!boundary,...visible.map(v=>v.index)].join('|');
      const cache=plot.geometry;
      if(plot.dragging&&cache?.layout===layout&&cache.histogram===sceneHistogram&&cache.line.parentNode===svg&&(!boundary||cache.boundary)){
        cache.line.setAttribute('d',path);
        visible.forEach(({point},i)=>{
          cache.points[i].setAttribute('cx',pad+project(point.x)*(width-2*pad));
          cache.points[i].setAttribute('cy',height-pad-projectY(point.y)*(height-2*pad));
        });
        if(boundary){
          cache.boundary.style.display=showBoundary?'':'none';
          if(showBoundary)cache.boundary.setAttribute('cy',height-pad-project(boundary.y)*(height-2*pad));
        }
        if(+svg.dataset.curveSamples!==samples+1)svg.dataset.curveSamples=String(samples+1);
        return;
      }
      svg.dataset.binCount = String(curveBins?.length||0); svg.dataset.curveSamples = String(samples + 1); svg.dataset.sourcePixels = String(sceneHistogram?.sourcePixels||0);
      {svg.dataset.histogramSource=sceneHistogram?.sourceId||'';svg.dataset.histogramSpace=sceneHistogram?.space||(scene?'scene-linear-dwg-input':'');svg.dataset.histogramAxis=sceneHistogram?.axis||'';svg.dataset.histogramDomain=sceneHistogram?.domain?.key||'';svg.dataset.histogramSamples=String(sceneHistogram?.samples||0);svg.dataset.histogramBelow=String(sceneHistogram?.below||0);svg.dataset.histogramAbove=String(sceneHistogram?.above||0);}
      const domainColors = histogram === 'h' ? ['#d85a5a', '#d9cf63', '#72b879', '#64bdc9', '#6d88c5', '#ba72b5', '#d85a5a'] : histogram === 's' ? ['#888', '#ba72b5'] : ['#171717', '#ddd'];
      const domainBar = plot.wide&&!advancedCurve ? `<defs><linearGradient id="curve-domain-${histogram}">${domainColors.map((color, index) => `<stop offset="${index / (domainColors.length - 1) * 100}%" stop-color="${color}"/>`).join('')}</linearGradient></defs><rect x="${pad}" y="${height - 5}" width="${width - pad * 2}" height="3" fill="url(#curve-domain-${histogram})"/>` : '';
      let curveBackground = '';
      if (['r','g','b','master','luma'].includes(key) || !scene&&plot.wide&&['h','s','l'].includes(histogram)) {
        plot.gradientId ||= `curve-background-${this.plotSerial = (this.plotSerial || 0) + 1}`;
        const id=plot.gradientId, palette={r:['#316569','#202020','#713f3f'],g:['#6a3965','#202020','#386846'],b:['#75672d','#202020','#3b4e78']}[key]||['#171717','#292929','#aaa'];
        // Above the identity diagonal adds the channel; below it adds its complement.
        const gradient=plot.wide&&!scene&&!['master','r','g','b'].includes(key) ? `<linearGradient id="${id}">${domainColors.map((color,index)=>`<stop offset="${index/(domainColors.length-1)*100}%" stop-color="${color}"/>`).join('')}</linearGradient>` : `<linearGradient id="${id}" x1="100%" y1="100%" x2="0%" y2="0%">${palette.map((color,index)=>`<stop offset="${index*50}%" stop-color="${color}"/>`).join('')}</linearGradient>`;
        curveBackground=`<defs>${gradient}</defs><rect class="curve-background" pointer-events="none" aria-hidden="true" x="${pad}" y="${pad}" width="${width-2*pad}" height="${height-2*pad}" fill="url(#${id})" fill-opacity="${plot.wide ? .22 : 1}"/>`;
      }
      if(scene&&advancedCurve)curveBackground=this.sceneCurveBackground(plot);
      const distribution=curveBins?`<path class="curve-histogram" d="${histogramPath(curveBins,width,height,pad)}" fill="${colors[histogram]||(scene?'#aaa':'#999')}" fill-opacity="${scene?.26:.23}"/>`:'';
      plot.clipId ||= `curve-clip-${this.plotSerial=(this.plotSerial||0)+1}`;
      const boundaryHandle=boundary&&(showBoundary||plot.dragging)?`<circle style="display:${showBoundary?'inline':'none'}" data-axis-boundary="true" cx="${width-pad}" cy="${height-pad-project(boundary.y)*(height-2*pad)}" r="${plot.wide?4:3}" fill="#252525" stroke="#ddd" stroke-width="1"><title>${escapeUI(t('curves.boundary.title', null, '표시 경계 · 끌어서 제어점 추가'))}</title></circle>`:'';
      const outside=domain.tone&&sceneHistogram&&(sceneHistogram.below||sceneHistogram.above)?t('curves.domain.outside', { below: sceneHistogram.below, above: sceneHistogram.above }, ' · 범위 밖 ↓{below} ↑{above}'):'';
      const hueTicks='';
      const skinGuideMarkup = (advancedCurve && ['hh', 'hs', 'hl'].includes(key)) ? (() => {
        const innerW = width - 2 * pad, innerH = height - 2 * pad;
        const x44 = pad + (44 / 360) * innerW, x54 = pad + (54 / 360) * innerW, x49 = pad + (49 / 360) * innerW;
        return `<rect class="curve-skin-band" pointer-events="none" x="${x44.toFixed(2)}" y="${pad}" width="${(x54 - x44).toFixed(2)}" height="${innerH}" fill="rgba(218, 172, 134, 0.14)"/>` +
          `<line class="curve-skin-guide" data-skin-hue="49" pointer-events="none" x1="${x49.toFixed(2)}" x2="${x49.toFixed(2)}" y1="${pad}" y2="${height - pad}" stroke="#d4a67e" stroke-opacity="0.76" stroke-width="1" stroke-dasharray="3 3"/>`;
      })() : '';
      const neutralLineMarkup = advancedCurve ? (() => {
        const yMid = Math.round(height - pad - 0.5 * (height - 2 * pad)) + 0.5;
        return `<line class="curve-neutral-line" pointer-events="none" x1="${pad}" x2="${width - pad}" y1="${yMid}" y2="${yMid}" stroke="#d8dde6" stroke-opacity="0.34" stroke-width="1" shape-rendering="crispEdges"/>`;
      })() : '';
      const curSettings = this.controller.getSettings();
      const activeWarps = scene && !advancedCurve && ['master', 'r', 'g', 'b'].includes(key) ? (curSettings.curveWarps || []) : [];
      const activePrefix = scene && !advancedCurve && ['master', 'r', 'g', 'b'].includes(key) ? (curSettings.curveWarpPrefix || null) : null;
      const hasChannelPrefix = key === 'master'
        ? (this.hasWarpPrefix(activePrefix) && !this.warpPrefixHasRgbSplit(activePrefix))
        : Boolean(activePrefix?.[key]);
      const hasChannelWarp = hasChannelPrefix || activeWarps.some(w => w && w.enabled !== false && (w.target === 'shared' || w.target === key || (key === 'master' && w.target === 'shared')));
      const warpOverlayMarkup = hasChannelWarp ? (() => {
        const strength = Math.max(0, Math.min(2, (curSettings.effectStrength ?? 100) / 100));
        const wPath = Array.from({ length: 129 }, (_, i) => {
          const u = unproject(i / 128);
          const y = root.SceneCurves.evalWarpChannel(activeWarps, key === 'master' ? 'shared' : key, Math.max(0, Math.min(1, sampler(u))), strength, activePrefix);
          return `${i ? 'L' : 'M'}${pad + (i / 128) * (width - pad * 2)},${height - pad - project(y) * (height - pad * 2)}`;
        }).join('');
        return `<path class="curve-warp-overlay" ${domain.tone?`clip-path="url(#${plot.clipId})"`:''} d="${wPath}" fill="none" stroke="#9ec5ff" stroke-opacity="0.75" stroke-width="1.2" stroke-dasharray="3 2" vector-effect="non-scaling-stroke" pointer-events="none"/>`;
      })() : '';
      const axisLabels=domain.tone?`<text x="${width-pad}" y="${height-1}" text-anchor="end" fill="#aaa" font-size="9">${escapeUI(t('curves.input.label', { maximum: Number(domain.linearMaximum.toPrecision(4)) }, '입력 {maximum}'))}</text><text x="${pad}" y="${height-1}" fill="#aaa" font-size="9">${escapeUI(t('curves.output.label', null, '0 · 출력 ↑'))}</text>`:'';
      const histogramState=svg.dataset.histogramState||'',retained=histogramState.endsWith('-retained');
      const histogramStatus=(histogramState.startsWith('pending-')||histogramState.startsWith('error-')||histogramState.startsWith('aborted-'))
        ? `<text class="curve-histogram-status" pointer-events="none" x="${pad}" y="${pad+21}" fill="#ddd" font-size="9">${histogramState.startsWith('pending-')?escapeUI(t('curves.histogram.pending', null, '계산 중')):histogramState.startsWith('aborted-')?escapeUI(t('curves.histogram.cancelled', null, '계산 취소')):escapeUI(t('curves.histogram.failed', null, '계산 실패'))}${retained?escapeUI(t('curves.histogram.previous', null, ' · 이전 분포 표시')):''}</text>`:'';
      svg.innerHTML = `<defs><clipPath id="${plot.clipId}"><rect x="${pad}" y="${pad}" width="${width-2*pad}" height="${height-2*pad}"/></clipPath></defs>`+curveBackground + distribution + skinGuideMarkup + neutralLineMarkup + (scene&&!advancedCurve?`<text x="${pad}" y="${pad+9}" fill="#aaa" font-size="9">${escapeUI(root.SceneCurveAxis.label(key,domain)+outside)}</text>`:'') +
        (axis?[]:[1, 2, 3]).map(i => `<path d="M${pad + i / 4 * (width - 2 * pad)} ${pad}V${height - pad}M${pad} ${pad + i / 4 * (height - 2 * pad)}H${width - pad}" fill="none" stroke="${curveBackground ? '#aaa' : '#383838'}" stroke-opacity="${curveBackground ? .24 : 1}" stroke-width=".6"/>`).join('') +
        warpOverlayMarkup +
        `<path class="curve-line" ${domain.tone?`clip-path="url(#${plot.clipId})"`:''} d="${path}" fill="none" stroke="${colors[key] || '#ddd'}" stroke-width="${plot.wide ? 1.8 : 1.4}" vector-effect="non-scaling-stroke"/>` +
        visible.map(({point,index}) => `<circle data-point="${index}" cx="${pad + project(point.x) * (width - 2 * pad)}" cy="${height - pad - projectY(point.y) * (height - 2 * pad)}" r="${plot.wide ? 4 : 3}" fill="#ddd" stroke="#222" stroke-width="1" vector-effect="non-scaling-stroke"/>`).join('') + boundaryHandle+hueTicks+axisLabels+domainBar+histogramStatus;
      plot.geometry={layout,histogram:sceneHistogram,line:svg.querySelector('.curve-line'),
        points:svg.querySelectorAll('circle[data-point]'),boundary:svg.querySelector('[data-axis-boundary]')};
      svg.dataset.pointCount = String(points.length);svg.dataset.visiblePointCount=String(visible.length);svg.dataset.offscreenPoints=String(points.length-visible.length);svg.dataset.domainMin=String(domain.min);svg.dataset.domainMax=String(domain.max);svg.dataset.curveViewKey=domain.key;svg.dataset.toolHdr=String(!!domain.hdr);svg.dataset.curveModel=scene?(advancedCurve?root.SceneColor.oklab.model:root.SceneCurves.model):'legacy';svg.dataset.inputAxis=scene?(advancedCurve?'oklab':'di'):'legacy';
    }
    canEditWheels(){return this.controller.isScene?.()?!!this.controller.canEditWheels?.():this.controller.hasSelection();}
    wheelPosition(wheel){return this.controller.isScene?.()?root.SceneColor.wheels.position(wheel):E.wheelPosition(wheel);}
    sceneWheelNumber(id){
      const s=this.controller.getSettings(),w=s.wheels.find(item=>item.id===id);
      const W=root.SceneColor.wheels;
      // An untagged fresh wheel starts in studio mode, just like the first drag.
      return w&&W.display(w,w.kind===undefined&&!W.hasLabEdit(w)?W.studioModel:s.wheelModel);
    }
    editWheel(id,change){
      return this.controller.edit(s=>{
        const wheel=s.wheels.find(w=>w.id===id);
        if(!this.controller.isScene?.())return change(wheel);
        const W=root.SceneColor.wheels;
        const fresh=!W.isRGB(wheel)&&!W.hasLabEdit(wheel);
        const result=change(wheel);
        if(fresh&&wheel.kind===undefined&&W.hasLabEdit(wheel))wheel.kind=W.studioKind;
        if(W.isRGB(wheel)&&s.wheelModel===W.studioModel){
          // Imported v2 cards may use the card default without per-wheel tags.
          for(const w of s.wheels)if(w.kind===undefined&&W.hasLabEdit(w))w.kind=W.studioKind;
        }
        if(wheel.kind===W.studioKind||W.isRGB(wheel))s.wheelModel=W.requiredModel(s.wheels,s.wheelModel);
        return result;
      });
    }
    setWheelTint(wheel,hue,strength){if(this.controller.isScene?.())root.SceneColor.wheels.setTint(wheel,hue,strength);else E.setWheelTint(wheel,hue,strength);}
    wheelDisplay(wheel){return this.controller.isScene?.()?root.SceneColor.wheels.display(wheel):wheel;}
    resetWheel(wheel){if(this.controller.isScene?.())root.SceneColor.wheels.reset(wheel);else Object.assign(wheel,E.wheel(wheel.id));}
    setWheelValue(wheel,key,value){if(this.controller.isScene?.()&&key==='brightness')root.SceneColor.wheels.setBrightness(wheel,value);else wheel[key]=value;}
    syncSceneWheelRanges(host){if(!this.controller.isScene?.())return;const wheel=this.controller.getSettings().wheels.find(w=>w.id===this.activeWheel);if(!wheel)return;for(const input of host.querySelectorAll('input[data-wheel-setting]')){const value=this.wheelDisplay(wheel)[input.dataset.wheelSetting]??E.wheel(this.activeWheel)[input.dataset.wheelSetting];if(input.type==='number')input.numericSync?.(value);else if(input!==input.ownerDocument.activeElement)input.value=value;const output=input.closest('.compact-control')?.querySelector('output');if(output)this.setRangeOutput(output,value);if(input.type==='range')this.refreshRange(input);}}
    enableSceneWheels(host){if(this.controller.isScene?.())for(const control of host.querySelectorAll('button,input')){control.dataset.sceneWheelControl='true';control.disabled=!this.canEditWheels();}}
    emptySceneWheels(host,redraw){if(!this.controller.isScene?.()||this.controller.getSettings().wheels?.length)return false;host.replaceChildren();const button=document.createElement('button');button.textContent=t('wheels.empty.label', null, '기본 컬러 휠 추가');button.dataset.sceneWheelControl='true';button.disabled=!this.canEditWheels();button.addEventListener('click',()=>{this.controller.edit(s=>s.wheels=['global','shadows','mids','highlights'].map(E.wheel));redraw();});host.append(button);return true;}
    mountWheelPanel(host, location) {
      if(location==='bottom'){
        host.innerHTML='<div class="wheel-editor"></div>';
        this.mountAllWheels(host.firstElementChild);this.enableSceneWheels(host);return;
      }
      host.innerHTML=`<div class="wheel-section-heading"><h3>${escapeUI(t('wheels.panel.heading', null, '컬러 휠'))}</h3><button class="workspace-send">${escapeUI(t('wheels.send.label', null, '하단에서 열기 ↙'))}</button></div><div class="wheel-editor"></div>`;
      host.querySelector('button').onclick=()=>this.openBottom('wheels');
      host.querySelector('.wheel-editor').innerHTML = `<div class="wheel-selectors" role="group" aria-label="${escapeUI(t('wheels.regions.aria', null, '컬러 휠 영역'))}"></div><div class="single-wheel-body"><div class="wheel-stage"></div><div class="wheel-adjustments"></div></div><div class="wheel-additions"></div>`;
      this.mountWheels(host); this.enableSceneWheels(host);
    }
    syncWheelSummary(){
      const summary=this.workspacePane?.querySelector('.wheel-summary');
      if(!summary)return;
      const wheels=this.controller.getSettings().wheels;
      const wheel=wheels.find(w=>w.id===this.activeWheel)||wheels[0];
      if(!wheel)return;
      const space=this.controller.isScene?.()?(root.SceneColor.wheels.isRGB(wheel)?t('wheels.linear.label', null, '선형 DWG'):'Oklab'):'RGB';
      const blend=wheel.blend??50;
      const params={wheel:E.wheelNames[wheel.id], space, percent:Number(blend.toFixed(1))};
      summary.textContent=blend===0?t('wheels.summaryOff.label', params, '{wheel} · {space} · 혼합 {percent}% (꺼짐)'):t('wheels.summary.label', params, '{wheel} · {space} · 혼합 {percent}%');
      summary.title=blend===0?t('wheels.summaryOff.title', params, '{wheel} · {space} · 혼합 {percent}% (꺼짐)'):t('wheels.summary.title', params, '{wheel} · {space} · 혼합 {percent}%');
    }
    mountAllWheels(host) {
      if(this.emptySceneWheels(host,()=>this.mountAllWheels(host)))return;
      host.replaceChildren(); const settings=this.controller.getSettings(),grid=document.createElement('div');grid.className='bottom-wheel-grid';host.append(grid);
      const redraw=()=>{this.mountAllWheels(host);this.refreshWheelRight();};
      for(const id of ['global','black','shadows','mids','highlights','white']) {
        if(!settings.wheels.some(item=>item.id===id))continue;
        const card=document.createElement('section');card.className='bottom-wheel-card';card.dataset.wheel=id;
        const heading=document.createElement('header'),title=document.createElement('h3');title.textContent=E.wheelNames[id];heading.append(title);
        const off=document.createElement('small');off.textContent=t('wheels.off.label', null, '꺼짐');title.append(off);
        const activate=()=>{
          if(this.activeWheel===id)return;
          this.activeWheel=id;
          this.syncWheelSummary();
          const right=queryUI('.right-content .wheel-section');
          if(right?.querySelector('.wheel-disk'))this.mountWheels(right);
        };
        card.addEventListener('focusin',activate);card.addEventListener('pointerdown',activate,true);
        const reset=document.createElement('button');reset.type='button';reset.className='group-reset';reset.textContent='↺';reset.setAttribute('aria-label',t('wheels.cardReset.aria', { wheel: E.wheelNames[id] }, '{wheel} 휠 기본값'));reset.disabled=!this.canEditWheels();
        reset.addEventListener('click',()=>{Promise.resolve(this.controller.edit(s=>this.resetWheel(s.wheels.find(w=>w.id===id)))).then(redraw);});heading.append(reset);card.append(heading);
        const disk=document.createElement('div');disk.className='wheel-disk';disk.dataset.wheel=id;disk.tabIndex=0;disk.setAttribute('role','button');disk.setAttribute('aria-label',t('wheels.cardDisk.aria', { wheel: E.wheelNames[id] }, '{wheel} 컬러 휠'));
        const knob=document.createElement('span');knob.className='wheel-knob';disk.append(knob);const stage=document.createElement('div');stage.className='wheel-stage';stage.append(disk);card.append(stage);if(this.controller.isScene?.())root.SceneWheelUI.style(disk,settings.wheels.find(w=>w.id===disk.dataset.wheel)||settings.wheels.find(w=>w.id===this.activeWheel));
        const numbers=document.createElement('div');numbers.className='bottom-wheel-rgb';card.append(numbers);const fields=new Map();
        const current=()=>this.controller.getSettings().wheels.find(w=>w.id===id);let syncAB=()=>{};
        const syncLocal=(fieldsDue=true)=>{
          const item=current();if(!item)return;
          const position=this.wheelPosition(item),direction=E.hueDirection(position.hue),rgb=this.controller.isScene?.()?null:E.wheelRGB(item);
          knob.style.left=`${50+direction.x*Math.min(100,position.strength)*.45}%`;knob.style.top=`${50+direction.y*Math.min(100,position.strength)*.45}%`;
          if(!fieldsDue)return;
          off.hidden=item.blend!==0;
          if(id===this.activeWheel)this.syncWheelSummary();
          if(this.controller.isScene?.())root.SceneWheelUI.style(disk,item);
          syncAB();
          for(const [key,input]of fields){const value=['r','g','b'].includes(key)?rgb[['r','g','b'].indexOf(key)]:['hue','strength'].includes(key)?position[key]:this.wheelDisplay(item)[key]??E.wheel(id)[key];
            if(input.type==='number')input.numericSync?.(value);else if(input!==input.ownerDocument.activeElement)input.value=value;
            const output=input.closest('.compact-control')?.querySelector('output');if(output)this.setRangeOutput(output,value);const number=input.closest('.compact-control')?.querySelector('input[type=number]');if(number)number.numericSync?.(value);}
        };
        // A peer flush is local only, so the two editors cannot echo updates.
        const sync=(fieldsDue=true)=>{
          syncLocal(fieldsDue);
          if(!this.controller.isScene?.()||!card.isConnected)return;
          const right=queryUI('.right-content .wheel-section .wheel-disk');
          if(!right||this.activeWheel!==id)return;
          if(right.dataset.wheel===id)right.syncWheel?.(fieldsDue);
          else this.mountWheels(right.closest('.wheel-section'));
        };
        if(this.controller.isScene?.())syncAB=root.SceneWheelUI.numbers(numbers,{get:()=>this.sceneWheelNumber(id),edit:fn=>this.editWheel(id,fn),changed:sync,label:E.wheelNames[id],enabled:()=>this.canEditWheels()});
        else for(const key of ['r','g','b']) {
          const label=document.createElement('label');label.dataset.channel=key;label.append(key.toUpperCase());const input=document.createElement('input');input.type='number';input.step='.1';input.setAttribute('aria-label',t('wheels.channel.aria', { wheel: E.wheelNames[id], label: key.toUpperCase() }, '{wheel} {label}'));input.disabled=!this.canEditWheels();fields.set(key,input);
          input.addEventListener('input',()=>{const value=input.valueAsNumber;if(!Number.isFinite(value))return;this.activeWheel=id;this.controller.edit(s=>E.setWheelRGB(s.wheels.find(w=>w.id===id),key,value));sync();});
          AdvancedColorUI.bindNumberDisplay(input,()=>E.wheelRGB(current())[['r','g','b'].indexOf(key)]);label.append(input);numbers.append(label);
        }
        const addRange=(container,key,label,min,max,step)=>{
          const item=current(),position=this.wheelPosition(item),value=['hue','strength'].includes(key)?position[key]:this.wheelDisplay(item)[key]??E.wheel(id)[key];
          this.rangeField(container,label,value,min,max,step,value=>{this.activeWheel=id;Promise.resolve(this.editWheel(id,wheel=>{const p=this.wheelPosition(wheel);if(key==='hue'||key==='strength')this.setWheelTint(wheel,key==='hue'?value:p.hue,key==='strength'?value:p.strength);else this.setWheelValue(wheel,key,value);})).then(sync);},E.wheel(id)[key],t('wheels.cardSlider.aria', { wheel: E.wheelNames[id], label }, '{wheel} {label}'));
          fields.set(key,container.lastElementChild.querySelector('input'));
        };
        addRange(card,'brightness','Y',-100,100,.1);
        const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent=t('wheels.details.label', null, '세부 조정');details.append(summary);card.append(details);
        for(const [key,label,min,max]of [['hue',t('wheels.cardHue.label', null, '색조'),0,360],['strength',t('wheels.cardStrength.label', null, '강도'),0,100],['blend',t('wheels.cardBlend.label', null, '혼합'),0,100],['balance',t('wheels.cardBalance.label', null, '균형'),-100,100]])addRange(details,key,label,min,max,1);
        const tint=(hue,strength)=>{this.activeWheel=id;return this.editWheel(id,wheel=>this.setWheelTint(wheel,hue,strength));};
        const setTint=(hue,strength)=>Promise.resolve(tint(hue,strength)).then(()=>sync());
        bindWheelPointer(disk,()=>this.canEditWheels(),(dx,dy,distance,width)=>
          tint(distance>1?E.hueAt(dx,dy):this.wheelPosition(current()).hue,Math.round(Math.min(100,distance/(width*.45)*100))),sync);
        disk.addEventListener('keydown',event=>{if(!this.canEditWheels())return;const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[event.key];if(!delta)return;event.preventDefault();const p=this.wheelPosition(current());setTint((p.hue+delta[0]+360)%360,Math.max(0,this.controller.isScene?.()&&root.SceneColor.wheels.isRGB(current())?p.strength+delta[1]:Math.min(100,p.strength+delta[1])));});
        if(['black','white'].includes(id)){const remove=document.createElement('button');remove.type='button';remove.className='wheel-card-remove';remove.textContent=t('wheels.cardRemove.label', null, '제거');remove.setAttribute('aria-label',t('wheels.cardRemove.aria', { wheel: E.wheelNames[id] }, '{wheel} 휠 제거'));remove.disabled=!this.canEditWheels();remove.addEventListener('click',()=>{Promise.resolve(this.controller.edit(s=>{s.wheels=s.wheels.filter(w=>w.id!==id);})).then(redraw);});heading.append(remove);}
        card.syncWheel=syncLocal;grid.append(card);syncLocal();this.enableSceneWheels(card);
      }
      this.syncWheelSummary();
      if(this.showWheelRange)V5Workshop.wheelRange(host,this);
      const additions=document.createElement('div');additions.className='wheel-additions';host.append(additions);
      for(const id of ['black','white'])if(!settings.wheels.some(w=>w.id===id)){const add=document.createElement('button');add.type='button';add.textContent=t('wheels.cardAdd.label', { wheel: E.wheelNames[id] }, '＋ {wheel}');add.setAttribute('aria-label',t('wheels.cardAdd.aria', { wheel: E.wheelNames[id] }, '{wheel} 휠 추가'));add.disabled=!this.canEditWheels();add.addEventListener('click',()=>{Promise.resolve(this.controller.edit(s=>{if(s.wheels.length<6&&!s.wheels.some(w=>w.id===id))s.wheels.push(E.wheel(id));})).then(redraw);});additions.append(add);}
    }
    mountWheels(host) {
      if(this.emptySceneWheels(host,()=>this.mountWheelPanel(host,'right')))return;
      const selectors = host.querySelector('.wheel-selectors'), additions = host.querySelector('.wheel-additions'), controls = host.querySelector('.wheel-adjustments'), stage = host.querySelector('.wheel-stage');
      const settings = this.controller.getSettings();
      if (!settings.wheels.some(item => item.id === this.activeWheel)) this.activeWheel = 'global';
      selectors.replaceChildren(); additions.replaceChildren(); stage.replaceChildren();
      const redraw = () => {
        this.mountWheels(host);
        const bottom=this.workspacePane?.querySelector('.bottom-wheels .wheel-editor');
        if(bottom)this.mountAllWheels(bottom);
      };
      for (const id of ['global', 'black', 'shadows', 'mids', 'highlights', 'white']) {
        const item = settings.wheels.find(wheel => wheel.id === id); if (!item) continue;
        const button = document.createElement('button'); button.type = 'button'; button.className = `wheel-selector wheel-selector-${id}`; button.dataset.wheel = id;
        button.innerHTML = `<span class="wheel-selector-dot"></span><span>${escapeUI(E.wheelNames[id])}</span>`;
        button.setAttribute('aria-label', t('wheels.selector.aria', { wheel: E.wheelNames[id] }, '{wheel} 휠 조절')); button.setAttribute('aria-pressed', String(id === this.activeWheel));
        button.addEventListener('click', () => { this.activeWheel = id; redraw(); }); selectors.append(button);
      }
      const item = settings.wheels.find(wheel => wheel.id === this.activeWheel);
      const disk = document.createElement('div'); disk.className = 'wheel-disk'; disk.dataset.wheel = item.id; disk.setAttribute('role', 'button'); disk.setAttribute('aria-label', t('wheels.disk.aria', { wheel: E.wheelNames[item.id] }, '{wheel} 컬러 휠')); disk.tabIndex = 0;
      const knob = document.createElement('span'); knob.className = 'wheel-knob'; disk.append(knob); stage.append(disk);if(this.controller.isScene?.())root.SceneWheelUI.style(disk,settings.wheels.find(w=>w.id===disk.dataset.wheel)||settings.wheels.find(w=>w.id===this.activeWheel));
      disk.syncWheel = (fieldsDue=true) => {
        const current = this.wheelPosition(this.controller.getSettings().wheels.find(wheel => wheel.id === this.activeWheel)), direction = E.hueDirection(current.hue);
        knob.style.left = `${50 + direction.x * Math.min(100,current.strength) * .45}%`; knob.style.top = `${50 + direction.y * Math.min(100,current.strength) * .45}%`;if(!fieldsDue)return;
        this.wheelNumberSync?.();this.syncSceneWheelRanges(controls);if(this.controller.isScene?.())root.SceneWheelUI.style(disk,this.controller.getSettings().wheels.find(w=>w.id===this.activeWheel));
      };
      const position = (fieldsDue=true) => {
        this.workspacePane?.querySelector('.bottom-wheel-card[data-wheel="'+this.activeWheel+'"]')?.syncWheel?.(fieldsDue);
        disk.syncWheel(fieldsDue);
      };
      bindWheelPointer(disk,()=>this.canEditWheels(),(dx,dy,distance,width)=>this.editWheel(this.activeWheel,wheel=>{
        this.setWheelTint(wheel,distance>1?Math.round(E.hueAt(dx,dy))%360:this.wheelPosition(wheel).hue,Math.round(Math.min(100,distance/(width*.45)*100)));
      }),fieldsDue=>{
        position(fieldsDue);
        if(fieldsDue&&!this.controller.isScene?.())this.wheelControls(controls,host,position);
        if(fieldsDue)this.enableSceneWheels(host);
      });
      disk.addEventListener('keydown', event => {
        const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key]; if (!delta) return; event.preventDefault();
        Promise.resolve(this.editWheel(this.activeWheel,wheel=>{const p=this.wheelPosition(wheel),strength=p.strength+delta[1];this.setWheelTint(wheel,(p.hue+delta[0]+360)%360,Math.max(0,this.controller.isScene?.()&&root.SceneColor.wheels.isRGB(wheel)?strength:Math.min(100,strength))); })).then(()=>{position();if(!this.controller.isScene?.())this.wheelControls(controls,host,position);});
      });
      if (['black', 'white'].includes(item.id)) {
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'wheel-remove'; remove.textContent = t('wheels.remove.label', null, '선택 휠 제거'); remove.setAttribute('aria-label', t('wheels.remove.aria', { wheel: E.wheelNames[item.id] }, '{wheel} 휠 제거')); remove.addEventListener('click', () => { Promise.resolve(this.controller.edit(current => { current.wheels = current.wheels.filter(wheel => wheel.id !== item.id); })).then(redraw); }); additions.append(remove);
      }
      for (const id of ['black', 'white']) if (!settings.wheels.some(wheel => wheel.id === id)) {
        const add = document.createElement('button'); add.type = 'button'; add.textContent = t('wheels.add.label', { wheel: E.wheelNames[id] }, '＋ {wheel}'); add.disabled = !this.canEditWheels(); add.setAttribute('aria-label', t('wheels.add.aria', { wheel: E.wheelNames[id] }, '{wheel} 휠 추가'));
        add.addEventListener('click', () => { Promise.resolve(this.controller.edit(current => { if (current.wheels.length < 6 && !current.wheels.some(wheel => wheel.id === id)) current.wheels.push(E.wheel(id)); })).then(()=>{this.activeWheel=id;redraw();}); }); additions.append(add);
      }
      this.wheelControls(controls, host, position);position();
    }
    wheelControls(controls, host, updateKnobs) {
      const selected = this.controller.getSettings().wheels.find(item => item.id === this.activeWheel);
      controls.replaceChildren();this.wheelNumberSync=null;
      const title = document.createElement('h3'); title.textContent = E.wheelNames[this.activeWheel]; controls.append(title);
      const reset = document.createElement('button'); reset.type = 'button'; reset.className = 'group-reset'; reset.textContent = '↺'; reset.setAttribute('aria-label', t('wheels.reset.aria', { wheel: E.wheelNames[this.activeWheel] }, '{wheel} 휠 기본값')); reset.disabled = !this.canEditWheels(); title.append(reset);
      reset.addEventListener('click', () => { Promise.resolve(this.controller.edit(settings => this.resetWheel(settings.wheels.find(item => item.id === this.activeWheel)))).then(()=>{updateKnobs();this.wheelControls(controls,host,updateKnobs);}); });
      if(this.controller.isScene?.()){const numbers=document.createElement('div');controls.append(numbers);this.wheelNumberSync=root.SceneWheelUI.numbers(numbers,{get:()=>this.sceneWheelNumber(this.activeWheel),edit:fn=>this.editWheel(this.activeWheel,fn),changed:updateKnobs,label:E.wheelNames[this.activeWheel],enabled:()=>this.canEditWheels()});}
      for (const [key, label, min, max] of [['hue', t('wheels.hue.label', null, '색조'), 0, 360], ['strength', t('wheels.strength.label', null, '강도'), 0, 100], ['brightness',t('wheels.brightness.label', null, '밝기'),-100,100], ['blend', t('wheels.blend.label', null, '혼합'), 0, 100], ['balance', t('wheels.balance.label', null, '균형'), -100, 100]]) {
        const p=this.wheelPosition(selected);
        this.rangeField(controls, label, key==='hue'||key==='strength'?p[key]:this.wheelDisplay(selected)[key]??E.wheel(this.activeWheel)[key], min, max, 1, value => { Promise.resolve(this.editWheel(this.activeWheel,wheel=>{const position=this.wheelPosition(wheel);if(key==='hue'||key==='strength')this.setWheelTint(wheel,key==='hue'?value:position.hue,key==='strength'?value:position.strength);else this.setWheelValue(wheel,key,value); })).then(updateKnobs); }, E.wheel(this.activeWheel)[key], t('wheels.slider.aria', { wheel: E.wheelNames[this.activeWheel], label }, '{wheel} {label}'));
        if(this.controller.isScene?.())for(const input of controls.lastElementChild.querySelectorAll('input'))input.dataset.wheelSetting=key;
      }
      this.enableSceneWheels(controls);
    }
  }
  root.AdvancedColorUI = AdvancedColorUI;
  AdvancedColorUI.escapeUI = escapeUI;
  AdvancedColorUI.translate = t;
})(typeof globalThis === 'object' ? globalThis : this);

/* Editor commands share the same Work, history and render entry points as the panels. */
const V5Workshop=(()=>{
  const escapeUI = globalThis.AdvancedColorUI?.escapeUI;
  const t = globalThis.AdvancedColorUI?.translate;
  const pending=()=>t('controls.deferred.message', null, '아직 준비중인 기능입니다.');
  const deferredTitle=()=>t('controls.deferred.title', null, '아직 준비중인 기능입니다.');
  const node=(tag,cls='',text='')=>{const el=document.createElement(tag);el.className=cls;el.textContent=text;return el;};
  const button=(text,onclick,cls='v5-button')=>{
    const el=node('button',cls,text);el.type='button';el.onclick=onclick;return el;
  };
  const target=()=>({work:currentWork(),photoId:selectedSample.dataset.photoKey});
  const refresh=()=>{renderStack();renderTools();applyCurrentSettings();};
  let notice,timer,bar,context,inspector,split,clip,originalFrame;
  function toast(message,action,run){
    notice ||= node('div','v5-toast');
    notice.popover='manual';notice.setAttribute('role','status');
    if(!notice.isConnected)document.body.append(notice);
    notice.textContent=message;
    if(run)notice.append(button(action,()=>{notice.hidePopover();run();}));
    if(!notice.matches(':popover-open'))notice.showPopover();
    clearTimeout(timer);timer=setTimeout(()=>notice.hidePopover(),v5Prefs.undoToastMs||3000);
  }
  function deferred(...labels){
    const group=node('div','v5-deferred');
    for(const label of labels){
      const item=button(label,()=>toast(pending()));item.title=deferredTitle();item.dataset.deferred=label;
      group.append(item);
    }
    return group;
  }
  function popover(anchor,menu){
    if(menu.matches(':popover-open')){menu.hidePopover();return;}
    menu.showPopover();
    const r=anchor.getBoundingClientRect(),view=anchor.ownerDocument.defaultView;
    const top=r.bottom+menu.offsetHeight+8>view.innerHeight?r.top-menu.offsetHeight-4:r.bottom+4;
    menu.style.left=Math.max(6,Math.min(r.left,view.innerWidth-menu.offsetWidth-6))+'px';
    menu.style.top=Math.max(6,Math.min(top,view.innerHeight-menu.offsetHeight-6))+'px';
    menu.querySelector('button')?.focus({preventScroll:true});
  }
  function dialog(cls,label){
    const el=node('dialog','v5-dialog '+cls);el.setAttribute('aria-label',label);
    el.onclick=e=>{if(e.target!==el)return;const r=el.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)el.close();};
    el.onclose=()=>el.remove();document.body.append(el);return el;
  }
  function addEdit(){addWorkStep();renderTools();applyCurrentSettings();}
  function addFilm(){
    try{settingsHistory.addFilm(target());queryUI('[data-tool=basic]').click();renderStack();rightContent.scrollTop=0;}
    catch(error){toast(error.message);}
  }
  function addMenu(anchor){
    if(!selectedSample)return;
    const menu=node('div','v5-menu');menu.popover='auto';menu.setAttribute('role','menu');
    menu.append(button(t('controls.newWork.label', null, '새 작업'),addEdit),
      button(t('controls.addFilm.label', null, '필름 시뮬레이션'),addFilm),button(t('controls.addStyle.label', null, '스타일 추출 · LUT'),()=>{rightContent.scrollTop=0;openStyleTransfer();}),
      button(t('controls.addHealing.label', null, 'AI 복구 (힐링 스팟)'),()=>globalThis.JspeAIWorkspaceUI?.openHealingDialog?.(anchor)),
      button(t('controls.addUpscale.label', null, 'AI 업스케일링'),()=>globalThis.JspeAIWorkspaceUI?.openUpscaleDialog?.(anchor)));
    menu.addEventListener('click',()=>menu.hidePopover());
    menu.ontoggle=()=>{if(!menu.matches(':popover-open'))menu.remove();};
    anchor.ownerDocument.body.append(menu);popover(anchor,menu);
  }
  function maskTools(create){
    const tools=node('div','v5-mask-tools');
    tools.append(button(t('controls.skyTool.label', null, '하늘'),()=>create('sky')),button('U-Point',()=>create('u-point')),
      button(t('controls.subject.label', null, '피사체'),e=>globalThis.JspeAIWorkspaceUI?.openMaskNotice?.('subject',e.currentTarget)),
      button(t('controls.people.label', null, '인물'),e=>globalThis.JspeAIWorkspaceUI?.openMaskNotice?.('person',e.currentTarget)),
      button(t('controls.depth.label', null, '깊이'),e=>globalThis.JspeAIWorkspaceUI?.openMaskNotice?.('depth',e.currentTarget)));
    return tools;
  }
  function section(title,reset){
    const group=node('section','tool-group v5-controls'),heading=node('h3','',title);
    if(reset)heading.append(button('↺',reset,'group-reset'));
    group.append(heading);return group;
  }
  function rebuild(){
    const y=rightContent.scrollTop;renderTools(true);rightContent.scrollTop=y;
  }
  function fields(group,values,defaults,rows,edit,ui=colorUI){
    for(const [key,[name,aria],min=0,max=100,step=1] of rows){
      ui.rangeField(group,name,values[key]??defaults[key],min,max,step,value=>edit(key,value),defaults[key],aria);
      group.lastElementChild.dataset.field=key;
    }
  }
  function effects(settings){
    const defaults=ColorEngine.editState.effectDefaults;
    const clear=rows=>{
      settingsHistory.boundary();
      colorUI.controller.edit(s=>{for(const [key] of rows)s.effects[key]=defaults[key];},{label:t('controls.effects.reset', null, '효과 초기화')});
      rebuild();
    };
    const vignette=[['vignetteAmount',[t('controls.vignetteAmount.label', null, '주변부 밝기'), t('controls.vignetteAmount.aria', null, '주변부 밝기')],-100],['vignetteMidpoint',[t('controls.vignetteMidpoint.label', null, '중심점'), t('controls.vignetteMidpoint.aria', null, '중심점')]],['vignetteFeather',[t('controls.vignetteFeather.label', null, '부드러움'), t('controls.vignetteFeather.aria', null, '부드러움')]]];
    const grain=[['grainAmount',[t('controls.grainAmount.label', null, '그레인 강도'), t('controls.grainAmount.aria', null, '그레인 강도')]],['grainSize',[t('controls.grainSize.label', null, '그레인 크기'), t('controls.grainSize.aria', null, '그레인 크기')]],['grainRoughness',[t('controls.grainRoughness.label', null, '거칠기'), t('controls.grainRoughness.aria', null, '거칠기')]]];
    const group=section(t('controls.effects.heading', null, '효과'),()=>clear([...vignette,...grain]));
    for(const [title,rows] of [[t('controls.vignette.heading', null, '주변부 밝기 (비네팅)'),vignette],[t('controls.grain.heading', null, '필름 그레인'),grain]]){
      const h=node('h4','',title);h.append(button('↺',()=>clear(rows),'group-reset'));group.append(h);
      fields(group,settings.effects,defaults,rows,(key,value)=>colorUI.controller.edit(s=>s.effects[key]=value,{label:(key==='grainRoughness'?t('controls.grainRoughness.history', null, '그레인 거칠기'):rows.find(row=>row[0]===key)[1][0])+' '+AdvancedColorUI.formatValue(value)}));
    }
    return group;
  }
  function film(settings){
    const group=section(t('controls.film.heading', null, '필름 시뮬레이션')),select=node('select');select.setAttribute('aria-label',t('controls.stock.aria', null, '필름 스톡'));
    for(const id of Object.keys(SceneFilm.stocks)){
      const label=id.replaceAll('-',' ').replace(/\b[a-z]/g,c=>c.toUpperCase());
      select.add(new Option(label,id));
    }
    select.value=settings.filmStock;
    select.onchange=()=>colorUI.controller.edit(s=>s.filmStock=select.value,{label:t('controls.film.history', { stock: select.selectedOptions[0].text }, '필름 · {stock}')});
    group.append(select);
    fields(group,settings,ColorEngine.editState.filmDefaults,[['filmOpacity',[t('controls.filmOpacity.label', null, '불투명도'), t('controls.filmOpacity.aria', null, '불투명도')]],['filmGrain',[t('controls.filmGrain.label', null, '시뮬레이션 입자'), t('controls.filmGrain.aria', null, '시뮬레이션 입자')]]],
      (key,value)=>colorUI.controller.edit(s=>s[key]=value,{label:key==='filmGrain'?t('controls.filmGrain.history', { value }, '시뮬레이션 입자 {value}'):t('controls.filmOpacity.history', { value }, '불투명도 {value}')}));
    return group;
  }
  function optics(host,work){
    const o=SceneWork.normalizeOptics(work.optics),defaults=ColorEngine.editState.opticsDefaults;
    const perspective=node('details','v5-controls'),lens=section(t('controls.optics.heading', null, '광학 보정'));
    perspective.open=true;perspective.append(node('summary','',t('controls.perspective.heading', null, '원근 보정')));
    host.append(perspective,lens);
    const change=patch=>{
      const range=analysisGesture?.target;
      const dragging=range?.dataset.optics&&Object.hasOwn(patch,range.dataset.optics);
      const group=dragging?(analysisGesture.opticsGroup ||= {}):null;
      if(!settingsHistory.changeOptics(target(),patch,group))return;
      applyCurrentSettings(!!dragging);
    };
    const field=(key,value)=>change({[key]:value});
    fields(perspective,o,defaults,[['vertical',[t('controls.vertical.label', null, '수직'), t('controls.vertical.aria', null, '수직')],-50,50,.1],['horizontal',[t('controls.horizontal.label', null, '수평'), t('controls.horizontal.aria', null, '수평')],-50,50,.1],['tilt',[t('controls.tilt.label', null, '기울기'), t('controls.tilt.aria', null, '기울기')],-50,50,.1]],field);
    perspective.append(button(t('controls.perspective.reset', null, '원근 초기화'),()=>{change({vertical:0,horizontal:0,tilt:0});rebuild();}));
    const check=(key,name)=>{
      const label=node('label'),input=node('input');input.type='checkbox';input.dataset.optics=key;input.checked=o[key];
      input.onchange=()=>{change({[key]:input.checked});rebuild();};
      label.append(input,name);lens.append(label);
    };
    check('lensfun',t('controls.lensfun.label', null, '광학 보정 · Lensfun'));
    if(o.lensfun){
      const badge=node('small','lens-match',t('controls.lens.pending', null, '렌즈 확인 중…'));lens.append(badge);
      resolveOptics(target().photoId,[{optics:o}]).then(([s])=>{
        if(!badge.isConnected||s.optics.profile===undefined)return;
        badge.textContent=s.optics.profile?.id.split('|')[1]||t('controls.lens.missing', null, '일치하는 렌즈 없음 · 수동 조절');
      }).catch(e=>{if(badge.isConnected)badge.textContent=e.message;});
    }
    fields(lens,o,defaults,[['distortion',[t('controls.distortion.label', null, '왜곡'), t('controls.distortion.aria', null, '왜곡')],-100],['vignetting',[t('controls.vignetting.label', null, '비네팅'), t('controls.vignetting.aria', null, '비네팅')],-100]],field);
    check('ca',t('controls.ca.label', null, '색수차 · 프린지 제거'));
    fields(lens,o,defaults,[['purple',[t('controls.purple.label', null, '보라'), t('controls.purple.aria', null, '보라')]],['green',[t('controls.green.label', null, '초록'), t('controls.green.aria', null, '초록')]]],field);
    for(const group of [perspective,lens])for(const input of group.querySelectorAll('input[type=range]')){
      input.dataset.optics=input.closest('[data-field]').dataset.field;
    }
  }
  function tools(tool,host,work){
    if(tool==='ai'){
      const link=button(t('controls.performance.label', null, '성능 · AI · 캐시 설정 열기 ↗'),()=>appShell.openSettings('performance'),'tool-action');
      const healBtn=button(t('controls.healing.label', null, 'AI 복구 (힐링 스팟)'),()=>globalThis.JspeAIWorkspaceUI?.openHealingDialog?.(healBtn),'tool-action');
      const upBtn=button(t('controls.upscale.label', null, 'AI 업스케일링'),()=>globalThis.JspeAIWorkspaceUI?.openUpscaleDialog?.(upBtn),'tool-action');
      const cullBtn=button(t('filmstrip.cull.label', null, 'AI 선별'),()=>globalThis.JspeAIWorkspaceUI?.openCullingDialog(cullBtn),'tool-action');
      const maskBtn=button(t('ai.mask.heading', null, 'AI 마스크'),()=>globalThis.JspeAIWorkspaceUI?.openMaskNotice('subject',maskBtn),'tool-action');
      const actions={cull:cullBtn,mask:maskBtn,heal:healBtn,upscale:upBtn};
      for(const [key,action] of Object.entries(actions))action.dataset.aiPanel=key;
      host.append(link,...Object.values(actions));return;
    }
    if(!work||!colorUI.controller.hasSelection())return;
    const step=work.steps.find(s=>s.id===work.activeId);
    if(tool==='basic'){
      if(step.type==='film-simulation')host.prepend(film(step.settings));
      host.append(effects(step.settings));
    }
    if(tool==='crop')optics(host,work);
  }
  function wheelRange(host,ui){
    const group=node('div','wheel-range v5-controls'),header=node('header','',t('controls.wheelRange.heading', null, '밝기 범위')),zones=node('div','zone-bar');
    host.append(group);group.append(header,zones);
    const values=()=>ui.controller.getSettings().wheelRange;
    const sync=()=>{
      for(const [key,value] of Object.entries(values())){
        const field=group.querySelector('[data-field="'+key+'"]');if(!field)continue;
        const range=field.querySelector('input[type=range]');range.value=Math.round(value*100);
        field.querySelector('input[type=number]')?.numericSync(+range.value);
        ui.refreshRange(range);ui.setRangeOutput(field.querySelector('output'),range.value);
        zones.style.setProperty('--'+key,range.value+'%');
      }
    };
    const commit=range=>{ui.controller.edit(s=>s.wheelRange=range,{label:t('controls.wheelRange.history', null, '휠 밝기 범위')});queueMicrotask(sync);};
    header.append(button('↺',()=>commit({...ColorEngine.editState.wheelDefaults}),'group-reset'));
    fields(group,{}, {low:40,high:60,falloff:50},[['low',[t('controls.low.label', null, '어두운 범위'), t('controls.low.aria', null, '어두운 범위')],0,90],['high',[t('controls.high.label', null, '밝은 범위'), t('controls.high.aria', null, '밝은 범위')],10],['falloff',[t('controls.falloff.label', null, '부드러움'), t('controls.falloff.aria', null, '부드러움')]]],(key,value)=>{
      const next={...values(),[key]:value/100};
      if(key==='high')next.low=Math.min(next.low,next.high-.05);
      commit(ColorEngine.editState.normalizeWheelRange(next));
    },ui);sync();
  }

  function snapshots(){
    const {photoId}=target(),owner=catalogStore.assetId(photoId);
    if(!owner)throw Error(t('controls.snapshot.error', null, '사진을 카탈로그에 등록한 뒤 스냅샷을 저장하세요.'));
    const key='jspe-snapshots-v1:'+owner,stored=localStorage.getItem(key);
    const doc=stored?JSON.parse(stored):null;
    // Older documents kept the session ID inside the asset-keyed entry.
    if(doc&&doc.photoId!==owner&&(catalogStore.assetId(doc.photoId)===owner||
      catalogStore.work(photoId)?.source.photoId===doc.photoId))doc.photoId=owner;
    const stack=new SettingsHistory.Snapshots(owner,doc??undefined);
    // History addresses the open editor by session ID. Only persist the stable owner.
    stack.document.photoId=photoId;
    return {stack,save:()=>localStorage.setItem(key,JSON.stringify({...stack.document,photoId:owner}))};
  }
  function snapshot(name){
    try{const {stack,save}=snapshots();stack.create(currentWork(),name);save();toast(t('controls.snapshot.success', null, '스냅샷 저장됨'));return true;}
    catch(error){toast(error.message);return false;}
  }
  function historyLabel(entry){
    if(entry.label)return entry.label;
    if(entry.kind==='source-develop')return t('controls.history.raw', null, 'RAW 화이트 밸런스');
    if(entry.kind==='structure'){
      const delta=entry.after.steps.length-entry.before.steps.length;
      return entry.snapshot?t('controls.history.snapshot', null, '스냅샷 적용'):delta>0?t('controls.history.add', null, '작업 추가'):delta<0?t('controls.history.remove', null, '작업 삭제·합치기'):t('controls.history.change', null, '작업 구성 변경');
    }
    const names={brightness:t('controls.history.brightness', null, '밝기'),wheels:t('controls.history.wheels', null, '컬러 휠'),wheelRange:t('controls.history.wheelRange', null, '밝기 범위'),curves:t('controls.history.curves', null, '커브'),curveWarps:t('controls.history.curveWarps', null, '피벗 대비'),curveWarpPrefix:t('controls.history.curveWarpPrefix', null, '피벗 대비 기저'),vectorNodes:t('controls.history.vectorNodes', null, '벡터스코프 핀'),masks:t('controls.history.masks', null, '마스킹'),
      colorMixer:t('controls.history.mixer', null, '색상 혼합'),rawProfile:t('controls.history.profile', null, 'RAW 프로필'),profileMix:t('controls.history.profileMix', null, '프로필 강도'),effectStrength:t('controls.history.strength', null, '효과 강도'),
      lutMix:t('controls.history.lut', null, 'LUT 혼합'),maskScope:t('controls.history.scope', null, '마스크 범위'),effects:t('controls.history.effects', null, '효과')};
    const {path,after}=entry.patches[0],key=path[0];
    const label=names[key]||basicControls.find(([k])=>k===key)?.[1]||t('controls.history.color', null, '색상 보정');
    return label+(typeof after==='number'?' '+AdvancedColorUI.formatValue(after):'');
  }
  function refreshHistory(){
    if(inspector?.matches(':popover-open'))inspector.refreshHistory();
  }
  function viewAnchor(action){
    const item=bar.querySelector('[data-view="'+action+'"]');
    return item.getClientRects().length?item:bar.querySelector('.view-more');
  }
  function history(){
    if(inspector?.matches(':popover-open')){inspector.hidePopover();return;}
    const panel=inspector=node('section','v5-inspector v5-dialog');panel.popover='auto';
    panel.setAttribute('aria-label',t('controls.history.aria', null, '편집 이력 및 스냅샷'));
    const tabs=node('header'),list=node('div','v5-list'),form=node('form');
    form.innerHTML=`<input data-i18n-aria="controls.snapshot.aria" aria-label="${escapeUI(t('controls.snapshot.aria', null, '스냅샷 이름'))}" data-i18n-placeholder="controls.snapshot.placeholder" placeholder="${escapeUI(t('controls.snapshot.placeholder', null, '스냅샷 이름'))}" maxlength="80"><button data-i18n="controls.snapshot.save">${escapeUI(t('controls.snapshot.save', null, '스냅샷 저장'))}</button>`;
    const input=form.firstChild;
    panel.append(tabs,list,form);document.body.append(panel);
    const {photoId}=target();
    let jumping=false;
    function paint(saved){
      list.replaceChildren();form.hidden=!saved;
      tabs.children[0].setAttribute('aria-pressed',String(!saved));tabs.children[1].setAttribute('aria-pressed',String(saved));
      if(!saved){
        settingsHistory.prune();
        const past=settingsHistory.entries,future=settingsHistory.sourceRedos;
        const active=past.findLast(e=>e.photoId===photoId);
        const jump=(steps,forward)=>{
          if(steps.some(e=>e.photoId!==photoId||e.kind==='source-develop')||sourceWBJob||rawDeltaJob||rawExportLock||colorUI.drawBrushDraft){
            toast(t('controls.history.skip', null, '다른 사진이나 RAW 처리 단계를 건너뛸 수 없습니다. 한 단계씩 실행 취소하거나 다시 실행하세요.'));return;
          }
          const top=()=> (forward?settingsHistory.sourceRedos:settingsHistory.entries).at(-1);
          jumping=true;
          try{
            for(const step of steps){
              if(top()!==step){toast(t('controls.history.changed', null, '이력이 변경되었습니다. 현재 단계에서 다시 선택하세요.'));break;}
              if(forward)redo();else undo();
              if(top()===step){toast(t('controls.history.blocked', null, '현재 작업 상태에서는 이 단계로 이동할 수 없습니다.'));break;}
            }
          }finally{jumping=false;paint(false);}
        };
        function append(entry,index,forward){
          const row=button(historyLabel(entry),()=>{
            const steps=forward?future.slice(index):past.slice(index+1);
            jump(steps.reverse(),forward);
          },'history-step');
          row.setAttribute('aria-current',String(entry===active));
          row.dataset.pending=String(forward);list.append(row);
        }
        future.forEach((entry,i)=>{if(entry.photoId===photoId)append(entry,i,true);});
        for(let i=past.length-1;i>=0;i--)if(past[i].photoId===photoId)append(past[i],i,false);
        if(!active){
          const start=node('p','history-step',list.childElementCount?t('controls.history.start', null, '첫 변경 전'):t('controls.history.empty', null, '편집 이력이 없습니다.'));
          start.setAttribute('aria-current','true');list.append(start);
        }
        list.querySelector('[aria-current=true]')?.scrollIntoView({block:'nearest'});
        return;
      }
      try{
        const {stack,save}=snapshots();
        const change=fn=>()=>{try{fn();save();paint(true);}catch(e){toast(e.message);}};
        for(const item of stack.snapshots){
          const row=node('div','snapshot-row');
          row.append(node('span','',item.name),button(t('controls.snapshot.apply', null, '적용'),async()=>{
            try{
              await window.JspeAIWorkspaceUI?.restoreMattes(item.work);
              const current=target();
              if(current.photoId!==photoId)return;
              stack.apply(item.id,settingsHistory,current);
              refresh();panel.hidePopover();
            }catch(e){toast(e.message);}
          }),button(t('controls.snapshot.delete', null, '삭제'),change(()=>stack.delete(item.id))));
          list.append(row);
        }
        if(stack.deletedSnapshots.length){
          const actions=node('footer');
          actions.append(button(t('controls.snapshot.undo', null, '삭제 되돌리기'),change(()=>stack.restore())),
            button(t('controls.snapshot.restore', { count: stack.deletedSnapshots.length }, '모두 복원 ({count})'),change(()=>stack.restoreAll())));
          list.append(actions);
        }
      }catch(e){list.textContent=e.message;}
    }
    form.onsubmit=e=>{e.preventDefault();if(snapshot(input.value)){input.value='';paint(true);}};
    tabs.append(button(t('controls.history.tab', null, '편집 이력'),()=>paint(false)),button(t('controls.snapshots.tab', null, '스냅샷'),()=>paint(true)),button('×',()=>panel.hidePopover()));
    panel.ontoggle=()=>{if(!panel.matches(':popover-open'))panel.remove();};
    panel.refreshHistory=()=>{if(!jumping&&form.hidden)paint(false);};
    panel.refreshI18n=()=>{
      panel.setAttribute('aria-label',t('controls.history.aria', null, '편집 이력 및 스냅샷'));
      tabs.children[0].textContent=t('controls.history.tab', null, '편집 이력');
      tabs.children[1].textContent=t('controls.snapshots.tab', null, '스냅샷');
      if(!jumping)paint(!form.hidden);
    };
    panel.dataset.photo=photoId;paint(false);popover(viewAnchor('history'),panel);
  }

  // Keep view-only overlays separate from the pipeline's output and analysis canvases.
  function clearOverlays(){
    split=clip=originalFrame=null;liveImage.querySelectorAll('.v5-overlay').forEach(el=>el.remove());
  }
  function splitView(){
    if(split){split.remove();split=null;sync();return;}
    if(previewOriginal)toggleOriginalView();
    const overlay=split=node('div','v5-overlay split-view');
    const slider=node('input');slider.type='range';slider.step='.1';slider.setAttribute('aria-label',t('controls.split.aria', null, '원본 분할선'));
    slider.oninput=()=>overlay.style.setProperty('--split',slider.value+'%');slider.value=50;slider.oninput();
    const strip=node('div','split-divider');
    strip.onpointerdown=event=>{
      if(event.button!==0)return;
      event.preventDefault();event.stopPropagation();strip.setPointerCapture(event.pointerId);
    };
    strip.onpointermove=event=>{
      if(!strip.hasPointerCapture(event.pointerId))return;
      const rect=overlay.getBoundingClientRect();
      slider.value=100*(event.clientX-rect.left)/rect.width;slider.oninput();
    };
    overlay.append(slider,strip);liveImage.append(overlay);sync();
  }
  async function drawSplit(overlay,sample){
    const version=previewVersion,selection=photoSelection;
    if(rawExportLock||previewOriginal||Number(liveImage.dataset.imageVersion)!==version){
      overlay.request=null;overlay.cropKey=null;overlay.hidden=true;return;
    }
    const view=previewWorkFor(sample),crops=previewSettingsChain(view).filter(s=>s.crop).map(s=>s.crop);
    const id=sample.dataset.photoKey,develop=rawSourceDevelop(view,id);
    const source=retainedRaw,preview=liveImage.querySelector(':scope > canvas:not(.detail-preview)');
    const roi=detailInfo?.version===version&&liveImage.dataset.detailStatus==='ready'&&
      liveImage.dataset.detailBackend!=='base-frame'?detailInfo.request:null;
    const key=JSON.stringify([id,selection,version,crops,rawGeneration,source?.sourceKey,source?.generation,
      develop&&SceneSourceWB.key(develop),develop&&RawDeltaWork.key(develop),
      preview?.width,preview?.height,roi?.region,roi?.width,roi?.height,devicePixelRatio]);
    if(overlay.cropKey===key)return;
    overlay.cropKey=key;
    const request=overlay.request={};
    const current=()=>overlay===split&&overlay.request===request&&sample===selectedSample&&
      selection===photoSelection&&version===previewVersion&&!rawExportLock&&!previewOriginal&&source===retainedRaw;
    const cropChain=crops.map(crop=>({processingModel:SceneWork.model,crop}));
    try{
      let frame=await loadBaseFrame(sample,view);
      if(!current())return;
      if(crops.length&&isSceneWork(view)){
        frame=await SceneWork.referenceAsync(frame,cropChain,{storage:'f32'});
      }else for(const crop of crops)frame=ColorEngine.cropFrame(frame,crop);
      if(!current())return;
      const base=frameCanvas(frame);
      overlay.querySelectorAll('canvas,.split-region').forEach(el=>el.remove());
      overlay.prepend(base);overlay.hidden=false;
      if(!roi)return;
      // Match the edited tile in output coordinates, including native crop
      // sampling. Clip the wrapper in photo space rather than tile space.
      const original=isSceneWork(view)
        ?await SceneWork.renderRegion(source,cropChain,roi,{cancelled:()=>!current()})
        :await detailClient?.render(crops.map(crop=>({...ColorEngine.createSettings(),crop})),roi,getDisplayPreferences());
      if(!original||!current())return;
      const tile=frameCanvas(original),p=roi.placement,layer=node('div','split-region');
      Object.assign(tile.style,{left:p.left*100+'%',top:p.top*100+'%',width:p.width*100+'%',height:p.height*100+'%',
        imageRendering:roi.pixelExact?'pixelated':'auto'});
      layer.append(tile);base.after(layer);
    }catch(e){if(current()){split.remove();split=null;toast(e.message);sync();}}
  }
  function drawClip(){
    if(!clip||!colorUI.frame?.data||originalFrame===colorUI.frame)return;
    const {width,height,data}=originalFrame=colorUI.frame;
    clip.width=width;clip.height=height;
    const ctx=clip.getContext('2d'),map=ctx.createImageData(width,height);
    const unit=data.BYTES_PER_ELEMENT===1?255:1;
    const lo=unit*v5Prefs.shadowClipPercent/100,hi=unit*v5Prefs.highlightClipPercent/100;
    for(let i=0;i<data.length;i+=4){
      if(Math.max(data[i],data[i+1],data[i+2])>=hi)map.data[i]=255;
      else if(Math.max(data[i],data[i+1],data[i+2])<=lo)map.data[i+2]=255;
      else continue;
      map.data[i+3]=190;
    }
    ctx.putImageData(map,0,0);
  }
  let infoPanel;
  function toggleInfo(){
    if(infoPanel?.matches(':popover-open')){infoPanel.hidePopover();return;}
    const anchor=viewAnchor('info'),id=selectedSample.dataset.photoKey;
    const photo=samplePhotos.find(p=>p.id===id),meta=rawSources.get(id)?.metadata||photo.exif||{};
    const panel=infoPanel=node('section','v5-dialog photo-info-panel');
    panel.popover='manual';panel.setAttribute('aria-label',t('controls.photo.aria', null, '사진 정보'));panel.dataset.photo=id;
    const header=node('header','',photo.filename);
    const close=button('×',()=>panel.hidePopover());close.setAttribute('aria-label',t('controls.photoClose.aria', null, '사진 정보 닫기'));header.append(close);
    const data=previewInfo.dataset;
    panel.append(header,node('p','',[data.format,data.originalWidth&&data.originalWidth+' × '+data.originalHeight,
      data.bitDepth&&data.bitDepth+'bit',data.zoom&&t('controls.photo.zoom', { zoom: Number(Number(data.zoom).toFixed(1)) }, '확대 {zoom}%'),photo.isVirtualCopy&&V5Library.copyName(photo)].filter(Boolean).join(' · ')));
    const details=node('p');panel.append(details);
    let currentExif;
    const describe=exif=>{
      currentExif=exif;
      const focal=exif.focalLength||meta.focal_len,aperture=exif.aperture||meta.aperture;
      details.textContent=[exif.make||meta.camera_make,exif.model||meta.camera_model||meta.model,
        exif.lensModel||meta.lens_model,meta.iso_speed&&'ISO '+meta.iso_speed,
        aperture&&'f/'+aperture,meta.shutter&&t('controls.photo.shutter', { seconds: meta.shutter }, '{seconds}초'),focal&&focal+'mm'].filter(Boolean).join(' · ')||t('controls.photo.empty', null, '촬영 정보 없음');
    };
    describe(meta);
    panel.refreshI18n=()=>{
      panel.setAttribute('aria-label',t('controls.photo.aria', null, '사진 정보'));
      close.setAttribute('aria-label',t('controls.photoClose.aria', null, '사진 정보 닫기'));
      header.nextElementSibling.textContent=[data.format,data.originalWidth&&data.originalWidth+' × '+data.originalHeight,
      data.bitDepth&&data.bitDepth+'bit',data.zoom&&t('controls.photo.zoom', { zoom: Number(Number(data.zoom).toFixed(1)) }, '확대 {zoom}%'),photo.isVirtualCopy&&V5Library.copyName(photo)].filter(Boolean).join(' · ');
      describe(currentExif);
    };
    const file=rawSources.get(id)?.file||gallerySources.get(id)?.file;
    if(file)SceneOptics.exif(file).then(exif=>{if(panel.isConnected)describe(exif);}).catch(()=>{});
    const escape=e=>{if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();panel.hidePopover();}};
    panel.ontoggle=()=>{
      if(panel.matches(':popover-open'))return;
      document.removeEventListener('keydown',escape,true);panel.remove();
      if(infoPanel===panel)anchor.setAttribute('aria-expanded','false');
    };
    document.addEventListener('keydown',escape,true);
    document.body.append(panel);popover(anchor,panel);anchor.setAttribute('aria-expanded','true');
  }
  function sync(){
    if(!bar)return;
    if(infoPanel?.matches(':popover-open')&&infoPanel.dataset.photo!==selectedSample?.dataset.photoKey)infoPanel.hidePopover();
    const id=selectedSample?.dataset.photoKey;
    if(inspector?.matches(':popover-open')&&inspector.dataset.photo!==id)inspector.hidePopover();
    if(bar.dataset.id!==id){clearOverlays();bar.dataset.id=id||'';}
    if(!id)return;
    const work=imageWork.get(id);if(!work)return;
    const n=work.steps.length;
    const position={current:n-work.steps.findIndex(s=>s.id===work.activeId),total:n};
    context.textContent=previewFinalOutput?t('controls.final.position', position, '편집 {current}/{total} · 최종 미리보기'):t('controls.current.position', position, '편집 {current}/{total} · 현재 단계');
    liveView.dataset.pannable=String(zoomWidth!==null&&(liveView.scrollWidth>liveView.clientWidth||liveView.scrollHeight>liveView.clientHeight));
    for(const [name,state] of Object.entries({final:previewFinalOutput,toggleOriginal:previewOriginal,split:!!split,clip:!!clip,fit:zoomWidth===null,actual:Math.abs(Number(previewInfo.dataset.zoom)-100)<.1})){
      bar.querySelector('[data-view="'+name+'"]').setAttribute('aria-pressed',String(state));
    }
    if(split&&!split.isConnected)liveImage.append(split);
    if(split)void drawSplit(split,selectedSample);
    if(clip&&!clip.isConnected)liveImage.append(clip);
    drawClip();
  }
  const redos=[];
  function undo(){
    const entry=settingsHistory.peekUndo();
    if(entry?.patches&&redos.length>=settingsHistory.limit)redos.shift();
    const edits=entry?.patches&&entry.step.editKinds;
    if(undoSettings()&&entry?.patches)redos.push({entry,edits,previous:settingsHistory.peekUndo()});
  }
  function redo(){
    colorUI.cancelEditingGestures();
    const item=redos.at(-1);
    if(!item||item.previous!==settingsHistory.peekUndo()||!settingsHistory.valid(item.entry)){
      if(settingsHistory.peekSourceRedo()){
        const entry=settingsHistory.peekSourceRedo();
        if(selectedSample?.dataset.photoKey===entry.photoId)applySourceWhiteBalance(entry.after,{history:{kind:'redo',entry}});
        else settingsHistory.redoSource();
      }else liveViewActions.controller.redoRawDelta();
      return;
    }
    redos.pop();
    const {entry,edits}=item,settings=entry.settingsTarget||entry.step.settings;
    settingsHistory.boundary();
    const {patches,metadataBefore,signature,at,...target}=entry;
    settingsHistory.change(target,()=>{
      for(const patch of entry.patches){
        const parent=patch.path.slice(0,-1).reduce((o,k)=>o[k],settings),key=patch.path.at(-1);
        if(patch.after===undefined)delete parent[key];else parent[key]=structuredClone(patch.after);
      }
    });
    if(redos.at(-1)?.previous===entry)redos.at(-1).previous=settingsHistory.peekUndo();
    if(edits)entry.step.editKinds=edits;
    if(selectedSample?.dataset.photoKey===entry.photoId){
      const top=rightContent.scrollTop;
      refresh();rightContent.scrollTop=top;
    }
  }
  function run(name){
    const shell=appShell;
    if(name==='palette')return commandPalette.toggle();
    if(name==='library')return shell.libraryDialog.open?shell.libraryDialog.close():shell.openLibrary(liveView);
    if(name==='compare')return V5Library.compare();
    if(name==='export')return shell.exportUI.open('manager',liveView);
    if(name==='grading')return panelWindows.panels.get('advanced').floating?panelWindows.restore('advanced'):panelWindows.detach('advanced');
    if(name==='hdr')return shell.controller.commands.toggleHdrTools();
    if(name==='switchTool')return colorUI.openBottom(colorUI.bottomTool==='curves'?'wheels':'curves');
    if(name==='focus'){if(workspace.classList.toggle('focus-view'))toast(t('controls.focus.hint', null, 'Tab 키로 패널 복원'));applyZoom();return;}
    if(name.startsWith('tool'))return queryUI('[data-tool="'+name.slice(4).toLowerCase()+'"]')?.click();
    if(!selectedSample)return;
    const {work,photoId}=target();
    if(mergeSourceId!==null&&name!=='merge')return;
    switch(name){
      case 'info':toggleInfo();break;
      case 'undo':undo();break;
      case 'redo':redo();break;
      case 'original':case 'toggleOriginal':
        if(split&&name==='toggleOriginal'){split.remove();split=null;} toggleOriginalView();break;
      case 'final':if(previewOriginal)resetOriginalView();setPreviewFinalOutput(!previewFinalOutput);break;
      case 'fit':case 'actual':case 'double':case 'zoom':{
        const photo=samplePhotos.find(p=>p.id===photoId);
        if(name==='fit'||name==='zoom'&&zoomWidth!==null){zoomWidth=null;applyZoom();}
        else zoomPreview(referenceSize(photo).width*(name==='double'?2:1)/devicePixelRatio/liveImage.getBoundingClientRect().width);
        break;
      }
      case 'split':splitView();break;
      case 'clip':
        if(clip){clip.remove();clip=originalFrame=null;}
        else {clip=node('canvas','v5-overlay clipping');liveImage.append(clip);}break;
      case 'crop':
        if(colorUI.cropEditing)colorUI.finishCropEditing();
        else {queryUI('[data-tool=crop]').click();queryUI('.crop-image-edit')?.click();}break;
      case 'rename':stackList.querySelector('[data-active=true] .stack-rename')?.click();break;
      case 'previousStep':case 'nextStep':{
        const row=stackList.querySelector('[data-active=true]');
        (name==='previousStep'?row?.previousElementSibling:row?.nextElementSibling)?.querySelector('.stack-step')?.click();break;
      }
      case 'merge':mergeStepButton.click();break;
      case 'snapshot':snapshot();break;
      case 'history':history();break;
      case 'batch':selectedSample.parentElement.querySelector('.filmstrip-photo-check').click();break;
      case 'copy':V5Library.copy(photoId);break;
      default:V5Library.mark(photoId,name);
    }
    sync();
  }
  const viewItems=()=>[['final',t('controls.viewFinal.label', null, '최종 보기')],['info',t('controls.viewInfo.label', null, '정보'),true],['fit',t('controls.viewFit.label', null, '맞춤'),true],['actual','100%'],['toggleOriginal',t('controls.viewOriginal.label', null, '원본'),true],['split',t('controls.viewSplit.label', null, '스플릿')],['clip',t('controls.viewClip.label', null, '클리핑'),true],['undo','↶',true],['redo','↷'],['history',t('controls.viewHistory.label', null, '이력')],['palette',CommandPalette.formatShortcut(shortcutPreferences.palette)||t('controls.palette.heading')]];
  const viewTitle=(key,label)=>({final:t('controls.viewFinal.title', null, '최종 보기'),info:t('controls.viewInfo.title', null, '정보'),fit:t('controls.viewFit.title', null, '맞춤'),toggleOriginal:t('controls.viewOriginal.title', null, '원본'),split:t('controls.viewSplit.title', null, '스플릿'),clip:t('controls.viewClip.title', null, '클리핑'),history:t('controls.viewHistory.title', null, '이력'),undo:t('controls.viewUndo.title', null, '실행 취소'),redo:t('controls.viewRedo.title', null, '다시 실행'),palette:t('controls.viewPalette.title', null, '명령 팔레트')})[key]||label;
  function refreshI18n(){
    if(!bar)return;
    for(const [key,label] of viewItems()){
      const item=bar.querySelector('[data-view="'+key+'"]');
      item.textContent=label;
      item.title=viewTitle(key,label);
    }
    bar.querySelector('.view-more').setAttribute('aria-label',t('controls.overflow.aria', null, '보기 도구 더보기'));
    if(split)split.querySelector('input')?.setAttribute('aria-label',t('controls.split.aria', null, '원본 분할선'));
    if(inspector?.isConnected)inspector.refreshI18n();
    if(infoPanel?.isConnected)infoPanel.refreshI18n();
    sync();
  }
  function mount(){
    bar=previewInfo.querySelector('.preview-info-details');
    context=node('span','edit-position');bar.append(context);
    for(const [key,label,divider] of viewItems()){
      const item=button(label,event=>{
        run(key);
        if(event.detail>0&&['split','clip','final','toggleOriginal'].includes(key))liveView.focus({preventScroll:true});
      },'view-action');
      item.dataset.view=key;item.title=viewTitle(key,label);
      if(divider)bar.append(node('i','view-divider'));bar.append(item);
    }
    const overflow=button('…',()=>{
      const menu=node('div','v5-menu view-more-menu');menu.popover='auto';
      for(const item of bar.querySelectorAll('[data-view]')){
        if(item.getClientRects().length)continue;
        const action=button(item.title,event=>{
          menu.hidePopover();run(item.dataset.view);
          if(event.detail>0&&['final','toggleOriginal','clip'].includes(item.dataset.view))liveView.focus({preventScroll:true});
        });
        if(item.hasAttribute('aria-pressed'))action.setAttribute('aria-pressed',item.getAttribute('aria-pressed'));
        menu.append(action);
      }
      menu.ontoggle=()=>{if(!menu.matches(':popover-open'))menu.remove();};
      document.body.append(menu);popover(overflow,menu);
    },'view-action view-more');
    overflow.setAttribute('aria-label',t('controls.overflow.aria', null, '보기 도구 더보기'));bar.append(overflow);
    new ResizeObserver(()=>{
      overflow.hidden=!!bar.querySelector('[data-view=info]').getClientRects().length;
    }).observe(bar);
    workBar.addEventListener('toggle',()=>{
      if(!workBar.open)return;
      const r=workBar.querySelector('summary').getBoundingClientRect(),menu=workBar.querySelector('.work-storage-actions');
      menu.style.left=Math.min(innerWidth-menu.offsetWidth-6,r.left)+'px';menu.style.top=r.bottom+3+'px';
    });
    rightContent.addEventListener('scroll',()=>rightContent.querySelectorAll('.mask-sub-menu:popover-open').forEach(menu=>menu.hidePopover()));
    document.addEventListener('contextmenu',()=>{
      colorUI.closeScopeSettings();appShell.closeMenus();closeStackContextMenu();
      for(const menu of document.querySelectorAll('[popover]:popover-open:not(.v5-toast)'))menu.hidePopover();
    },true);
    document.addEventListener('beforetoggle',e=>{
      if(e.newState==='open'&&e.target.matches('[popover]:not(.scope-settings-menu,.v5-toast)'))colorUI.closeScopeSettings();
    },true);
    sync();
  }
  return {deferredTitle,refreshI18n,node,button,toast,dialog,deferred,popover,maskTools,tools,addMenu,addEdit,addFilm,wheelRange,snapshot,run,sync,mount,redos,refreshHistory};
})();
