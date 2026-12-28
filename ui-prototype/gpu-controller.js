(function(root){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
class GpuController {
  constructor(engine,ui,refresh){
    this.engine=engine;this.ui=ui;this.refresh=refresh;this.backend=new JSPhotoGpuPreview(engine,()=>{this.deactivate();refresh();});
    this.live=document.createElement('canvas');this.nav=document.createElement('canvas');this.entries=new Map();
    this.active=false;this.suppressRefresh=false;this.reason='';this.onRefresh=()=>{if(this.active&&!this.suppressRefresh)refresh();};
  }
  check(base,settings,activeTool){
    if(settings.some(s=>s.optics||root.SceneEffects?.active(s)||s.masks?.length||s.wheelRange&&(s.wheelRange.low!==.4||s.wheelRange.high!==.6||s.wheelRange.falloff!==.5)))return t('engine.gpu.sharedFrameEvaluation.reason', null, 'Shared frame evaluation');
    if(activeTool!=='basic'||this.ui.bottomTool!=='curves')return t('engine.gpu.editingToolRequiresCpuFrame.reason', null, 'editing tool requires CPU frame');
    const reason=this.backend.supports(base,settings);if(reason)return reason;
    if(this.ui.scopes.some(s=>s.type!=='waveform'))return t('engine.gpu.vectorscopeUsesWorker.reason', null, 'vectorscope uses Worker');
    if(this.ui.scopes.some(s=>s.mode==='parade'))return t('engine.gpu.paradeUsesWorker.reason', null, 'parade uses Worker');
    if(this.ui.scopes.length>3)return t('engine.gpu.moreThanThreeWaveformPanels.reason', null, 'more than three waveform panels');
    for(const card of (this.ui.scopePane||document).querySelectorAll('.scope-card')){
      if(card.dataset.mode==='parade')return t('engine.gpu.paradeUsesWorker.reason', null, 'parade uses Worker');
      const dpr=card.ownerDocument.defaultView.devicePixelRatio||1;
      const target=this.entries.get(card)?.host||card.querySelector('canvas');
      this.ui.ensureWaveformSpace?.(card,target);
      target.style.minHeight=this.engine.waveformMinimumHeight(card.dataset.scale)+'px';
      const rect=target.getBoundingClientRect();
      if(rect.height>0&&Math.ceil(this.engine.waveformGeometry(rect.width,rect.height).height*Math.ceil(rect.height*dpr)/rect.height)>256)return t('engine.gpu.tallWaveformUsesAdaptiveWorkerGrid.reason', null, 'tall waveform uses adaptive Worker grid');
    }
    return null;
  }
  scopes(base){
    const cards=[...(this.ui.scopePane||document).querySelectorAll('.scope-card')];
    for(const [card,entry]of this.entries)if(!cards.includes(card)||!entry.host.isConnected){this.release(entry);this.entries.delete(card);}
    const result=[];
    for(const card of cards){
      let e=this.entries.get(card);
      const bounds=(e?.host||card.querySelector('canvas')).getBoundingClientRect();
      if(bounds.width<=0||bounds.height<=0)continue;
      if(!e){const original=card.querySelector('canvas'),rect=original.getBoundingClientRect();const host=document.createElement('div');host.style.cssText='position:relative;flex:1;min-height:0;min-width:0;width:100%;overflow:hidden';host.style.height=rect.height+'px';const canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;';const overlay=document.createElementNS('http://www.w3.org/2000/svg','svg');overlay.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';host.append(canvas,overlay);original.replaceWith(host);e={original,host,canvas,overlay};this.entries.set(card,e);this.ui.observeChart(host);}
      e.host.style.minHeight=this.engine.waveformMinimumHeight(card.dataset.scale)+'px';
      this.ui.ensureWaveformSpace?.(card,e.host);
      const rect=e.host.getBoundingClientRect(),w=Math.max(1,Math.round(rect.width)),h=Math.max(1,Math.round(rect.height)),scale=card.dataset.scale||'hybrid',mode=card.dataset.mode||'combined';
      const sourceLevels=this.ui.sourceLevels?.()||{bitDepth:null,maximum:255};
      const ticks=this.engine.waveformTicks(card.dataset.units||'percent',sourceLevels.maximum);e.overlay.setAttribute('viewBox',`0 0 ${w} ${h}`);
      const layout=this.engine.waveformGeometry(w,h);
      const lines=ticks.map(t=>{const y=layout.bottom-this.engine.scopeScale(t.normalized,scale)*layout.height;return `M42 ${y}H${w-8}`;}).concat(Array.from({length:5},(_,i)=>`M${42+(w-50)*i/4} 12V${layout.bottom}`)).join(' ');
      e.overlay.innerHTML=`<path d="${lines}" stroke="#090909" stroke-opacity=".5" stroke-width="3" fill="none"/><path d="${lines}" stroke="#929292" stroke-opacity=".62" stroke-width="1" fill="none"/>`+ticks.map(t=>`<text x="2" y="${layout.bottom+3-this.engine.scopeScale(t.normalized,scale)*layout.height}" fill="#aaa" font-size="9" font-family="system-ui">${t.value}</text>`).join('');
      e.canvas.dataset.boundaryMode='endpoint-density';
      e.canvas.dataset.boundaryPresentation='value-axis';e.canvas.dataset.plotTop='12';e.canvas.dataset.plotBottom=String(layout.bottom);delete e.canvas.dataset.boundaryTop;
      Object.assign(e.canvas.dataset,{renderBackend:'webgpu',sourceBitDepth:sourceLevels.bitDepth===null?'':String(sourceLevels.bitDepth),analysisBitDepth:'8',axisUnit:card.dataset.units||'percent',axisMaximum:String(ticks.at(-1).value)});
      e.canvas.title=card.dataset.units==='data'?(sourceLevels.bitDepth?t('engine.gpu.depth.title', { bits: sourceLevels.bitDepth }, '원본 {bits}bit 범위로 환산 · 집계 8bit · 센서 원시값 아님'):t('engine.gpu.unknownDepth.title', null, '원본 비트 심도 미확인 · 집계 범위 0–255 표시')):'';
      e.canvas.title+=t('engine.gpu.density.title', null, ' 0/100 위치의 밝기는 해당 분석 빈의 표본 밀도입니다. 센서 원본 클리핑 판정이 아닙니다.');
      e.canvas.setAttribute('aria-label',t('engine.gpu.waveform.aria', null, '이미지 가로 위치별 RGB와 밝기'));
      const dpr=card.ownerDocument.defaultView.devicePixelRatio||1,sx=Math.ceil(rect.width*dpr)/Math.max(1,rect.width),columns=Math.max(1,Math.min(base.width,2048,Math.max(Math.min(base.width,512),Math.round((rect.width-8)*sx)-Math.round(42*sx))));
      result.push({canvas:e.canvas,width:Math.ceil(rect.width*dpr),height:Math.ceil(rect.height*dpr),cssWidth:w,cssHeight:h,columns,scale,mode});
    }
    return result;
  }
  release(entry){this.ui.chartObserver?.unobserve(entry.host);entry.host.replaceWith(entry.original);const resource=this.backend.waves.get(entry.canvas);if(resource){this.backend.waves.delete(entry.canvas);this.backend.device.queue.onSubmittedWorkDone().catch(()=>{}).then(()=>{resource.context.unconfigure();resource.counts.destroy();resource.uniform.destroy();});}}
  deactivate(){this.active=false;this.ui.gpuPreview=null;for(const entry of this.entries.values())this.release(entry);this.entries.clear();}
  async render(base,settings,{deferScopes=false,activeTool,liveImage,navigatorImage,preferences,hdr,current}){
    const reason=root.DisplayColor?.surface(preferences).colorSpace!=='srgb'?t('engine.gpu.gamut.reason', null, '요청 색역은 공통 float 표시 경로를 사용합니다.'):this.check(base,settings,activeTool);if(reason){this.reason=reason;this.deactivate();return null;}
    if(!await this.backend.ready()){this.reason=this.backend.reason;this.deactivate();return null;}
    if(!current())return {stale:true};
    this.active=true;this.ui.gpuPreview=this;
    liveImage.style.filter='none';navigatorImage.style.filter='none';
    if(!this.live.isConnected){const previous=liveImage.querySelector(':scope > canvas, :scope > img, :scope > svg:not(.main-mask-layer)');if(previous)previous.replaceWith(this.live);else liveImage.prepend(this.live);}
    if(!this.nav.isConnected)navigatorImage.replaceChildren(this.nav);
    navigatorImage.parentElement.style.aspectRatio=`${base.width} / ${base.height}`;
    navigatorImage.parentElement.style.setProperty('--navigator-aspect',base.width/base.height);
    try{
      const job=await this.backend.submit(base,settings,{canvases:[this.live,this.nav],waves:deferScopes?[]:this.scopes(base),preferences,hdr,current});
      if(!job)return {stale:true};await job.done;if(!current())return {stale:true};
      this.reason='';
      for(const canvas of [this.live,this.nav])Object.assign(canvas.dataset,{outputPrecision:hdr?'float16':'8bit',sourcePrecision:'extended-float',decodeColorSpace:base.decodeColorSpace||'unknown',renderBackend:'webgpu',toneMapping:hdr?'extended':'standard',osHdrActive:'unknown'});
      return job;
    }catch(error){this.reason=String(error.message||error);this.backend.failed=true;this.deactivate();return null;}
  }
  updateAuxiliary(input,frame,deferredScopes=false,stamp){
    if(!this.active)return;
    // Keep the last GPU waveform visible during input. At idle the worker
    // supplies both charts together, so restore the ordinary scope canvases.
    if(deferredScopes)this.deactivate();
    this.suppressRefresh=true;try{this.ui.inputAspect=input.width/input.height;this.ui.maskFrame=input;this.ui.setFrame(frame,stamp);}finally{this.suppressRefresh=false;}}
}
root.JSPhotoGpuController=GpuController;
})(globalThis);
