(function(root){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  // Only static markup enters the HTML parser. Keep references to the text
  // and attribute nodes so changing language preserves inputs and listeners.
  function localized(host) {
    return (parts, ...labels) => {
      host.innerHTML = parts.reduce((html, part, i) => html + '{{' + (i - 1) + '}}' + part);
      const bindings = [];
      for (const el of host.querySelectorAll('*')) {
        for (const node of [...el.attributes, ...el.childNodes]) {
          const match = node.nodeValue?.match(/^(\s*)\{\{(\d+)\}\}(\s*)$/);
          if (match) bindings.push(() => { node.nodeValue = match[1] + labels[match[2]]() + match[3]; });
        }
      }
      const refresh = () => bindings.forEach(update => update());
      refresh();
      return refresh;
    };
  }

  const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
  const positions=new WeakMap();
  class CompareView {
    constructor(id,file,read,lookup,paintLegacy){
      this.id=id;this.file=file;this.read=read;this.lookup=lookup;this.paintLegacy=paintLegacy;
      this.generation=0;this.serial=0;
      file ||= {};
      if(!positions.has(file))positions.set(file,{x:.5,y:.5,zoom:1,split:50,mode:'split'});
      this.position=positions.get(file);
      const element=this.element=document.createElement('div');
      element.className='nr-compare';
      this.refreshLabels = localized(element)`
        <div class="nr-empty" role="status"><strong>${() => t('ainr.compare.initial', null, 'AINR 미적용')}</strong><span>${() => this.file?t('ainr.compare.help', null, '\'AINR 적용\'을 누르면 100%·200% 전/후 비교 미리보기가 표시됩니다.'):t('ainr.compare.rawOnly', null, 'RAW 전용 기능')}</span></div>
        <div hidden class="nr-window"  aria-label="${() => t('ainr.compare.viewportAria', null, 'RAW 노이즈 감소 비교')}">
          <canvas data-nr-before aria-label="${() => t('ainr.compare.beforeAria', null, '노이즈 감소 전')}"></canvas>
          <canvas data-nr-after aria-label="${() => t('ainr.compare.afterAria', null, '노이즈 감소 후')}" hidden></canvas>
          <span class="nr-corner">${() => t('ainr.compare.beforeLabel', null, '전')}</span><span class="nr-corner" hidden>${() => t('ainr.compare.afterLabel', null, '후')}</span>
          <div class="nr-divider" tabindex="0" role="slider" aria-label="${() => t('ainr.compare.dividerAria', null, '전후 분할 위치')}" aria-orientation="horizontal" aria-valuemin="0" aria-valuemax="100" hidden></div>
        </div>
        <div class="nr-view-bar">
          <button type="button" data-zoom="1">100%</button><button type="button" data-zoom="2">200%</button>
          <button type="button" data-mode="split">${() => t('ainr.compare.splitLabel', null, '분할')}</button><button type="button" data-mode="flip" title="${() => t('ainr.compare.flipTitle', null, '전후 전환')}">${() => t('ainr.compare.flipLabel', null, '전/후')}</button>
        </div>`;
      this.viewport=element.querySelector('.nr-window');
      this.empty=element.querySelector('.nr-empty');this.emptyHint=this.empty.lastElementChild.textContent;
      this.canvases=[...element.querySelectorAll('canvas')];
      this.labels=element.querySelectorAll('.nr-corner');
      this.divider=element.querySelector('.nr-divider');
      this.bind();this.layout();
      this.observer=new ResizeObserver(([entry])=>{
        if(entry.contentRect.width!==this.width){this.width=entry.contentRect.width;this.update();}
      });
      this.observer.observe(this.element);
      this.unsubscribe=globalThis.JSPEi18n?.onChange?.(() => {
        this.refreshLabels();
        this.refreshStrength();
        this.emptyHint=this.empty.lastElementChild.textContent;
        if (this.element.dataset.state==='error') this.error({message:this.element.dataset.error});
        else if (this.element.dataset.state==='loading') this.loadingLabel(this.read()?.restoring,true);
      });
    }
    bind(){
      const {viewport,position:p,divider}=this;
      for(const button of this.element.querySelectorAll('button')){
        button.dataset.sceneNRControl='true';
        button.onclick=()=>{
          if(button.dataset.zoom){p.zoom=Number(button.dataset.zoom);this.update();}
          else if(button.dataset.mode==='split')p.mode='split';
          else{this.showBefore=p.mode==='flip'&&!this.showBefore;p.mode='flip';}
          this.layout();
        };
      }
      const split=value=>{p.split=clamp(value,0,100);this.layout();};
      divider.onkeydown=e=>{
        const value={ArrowLeft:p.split-1,ArrowRight:p.split+1,Home:0,End:100}[e.key];
        if(value!==undefined){e.preventDefault();e.stopPropagation();split(value);}
      };
      let drag;
      viewport.onpointerdown=e=>{
        if(e.button!==0||drag||!this.source)return;
        const box=viewport.getBoundingClientRect();
        const handle=!divider.hidden&&(e.target===divider||Math.abs(e.clientX-box.left-box.width*p.split/100)<12);
        e.preventDefault();if(handle)divider.focus({preventScroll:true});
        drag={id:e.pointerId,handle,box,x:e.clientX,y:e.clientY,cx:p.x,cy:p.y};
        viewport.setPointerCapture(e.pointerId);viewport.dataset.drag=handle?'split':'pan';
        if(handle)viewport.onpointermove(e);
      };
      viewport.onpointermove=e=>{
        if(!drag||drag.id!==e.pointerId)return;
        if(drag.handle){split((e.clientX-drag.box.left)/drag.box.width*100);return;}
        const {width,height}=this.source,scale=this.density()/p.zoom;
        const dx=Math.min(.5,drag.box.width*scale/width/2),dy=Math.min(.5,drag.box.height*scale/height/2);
        p.x=clamp(drag.cx-(e.clientX-drag.x)*scale/width,dx,1-dx);
        p.y=clamp(drag.cy-(e.clientY-drag.y)*scale/height,dy,1-dy);
        this.update();
      };
      viewport.onlostpointercapture=viewport.onpointercancel=()=>{drag=null;delete viewport.dataset.drag;};
      viewport.ondblclick=e=>{if(e.target!==divider){p.x=p.y=.5;this.update();}};
    }
    layout(){
      const {position:p,paired,divider,labels,canvases}=this,split=paired&&p.mode==='split';
      this.viewport.style.setProperty('--nr-split',p.split+'%');
      divider.setAttribute('aria-valuenow',String(Math.round(p.split)));
      divider.hidden=!split;
      labels[0].hidden=!!paired&&!split&&!this.showBefore;
      canvases[1].hidden=labels[1].hidden=!paired||!split&&this.showBefore;
      canvases[1].style.clipPath=split?'inset(0 0 0 var(--nr-split))':'none';
      for(const button of this.element.querySelectorAll('button')){
        const {zoom,mode}=button.dataset;
        button.disabled=!paired;
        button.setAttribute('aria-pressed',String(zoom?Number(zoom)===p.zoom:mode===p.mode));
      }
    }
    density(){return this.viewport.ownerDocument.defaultView.devicePixelRatio||1;}
    release(){
      this.aux?.provider.dispose();this.aux=null;
    }
    // The editor hands off ownership only after adopting a replacement.
    retain(provider,source,replacement){
      if(!provider||!source||source.id!==this.id||provider.current?.file!==this.file||
        source.processingModel!==replacement.processingModel||!source.sourceDevelop||!source.metrics.retainedBytes||
        !!source.sourceDevelop?.rawDelta===!!replacement.sourceDevelop?.rawDelta||
        SceneSourceWB.key(source.sourceDevelop)!==SceneSourceWB.key(replacement.sourceDevelop))return false;
      this.release();
      this.aux={provider,source,key:this.key(source,source.sourceDevelop?.rawDelta)};
      return true;
    }
    key(source,recipe){
      return JSON.stringify([source.processingModel,SceneSourceWB.key(source.sourceDevelop),recipe?.payload.sha256]);
    }
    select(recipe){
      if(this.disposed||this.recipe?.payload.sha256===recipe?.payload.sha256)return;
      this.recipe=recipe;this.update();
    }
    prepareAux(source,recipe){
      const active=source.sourceDevelop?.rawDelta,key=this.key(source,active?null:recipe);
      if(!active&&!recipe){this.release();return;}
      if(this.aux?.key===key)return;
      this.release();
      const aux=this.aux={key,provider:new RawRegionProvider()};
      const open=async()=>{
        const hit=active?null:await this.lookup(recipe);
        if(this.aux!==aux)return;
        if(!active&&!hit){this.release();return;}
        const {whiteBalance}=SceneSourceWB.normalize(source.sourceDevelop);
        const input=hit?{rawDeltaIdentity:hit.recipe.basis.source,rawDeltaPayload:hit.blob,
          sourceDevelop:{whiteBalance,rawDelta:hit.recipe}}:{sourceDevelop:{whiteBalance}};
        const other=await aux.provider.open({sourceId:this.id,generation:++this.serial,file:this.file,
          processingModel:source.processingModel,storage:'f16',...input});
        if(this.aux!==aux)return;
        if(other.width!==source.width||other.height!==source.height)throw Error(t('ainr.compare.regionError', null, 'RAW 비교 영역이 다릅니다.'));
        aux.source=other;this.update();
      };
      open().catch(error=>{if(this.aux===aux){this.release();this.error(error);}});
    }
    error(error){
      if(error.name==='AbortError')return;
      this.paired=false;this.layout();delete this.element.dataset.payload;this.element.dataset.state='error';this.element.dataset.error=error.message;this.viewport.hidden=true;this.empty.hidden=false;
      this.empty.firstElementChild.firstChild.nodeValue=t('ainr.compare.failed', null, '비교 실패');this.empty.lastElementChild.hidden=false;
      this.empty.lastElementChild.firstChild.nodeValue=error.message;
    }
    refreshStrength(){
      this.labels[1].title=this.strength==null?'':t('ainr.compare.strengthTitle', { strength: this.strength }, 'AINR {strength}%');
    }
    loadingLabel(restoring,active){
      this.empty.firstElementChild.firstChild.nodeValue=restoring?t('ainr.compare.restoring', null, 'RAW 복원 중…'):active?t('ainr.compare.preparing', null, '비교 준비 중…'):t('ainr.compare.empty', null, 'AINR 미적용');
    }
    update(){
      if(this.disposed)return;
      this.generation++;this.abort?.abort();
      // Cached recipes are not evidence of an applied RAW edit.
      const state=this.read(),active=state?.source?.sourceDevelop?.rawDelta;
      const restoring=state?.restoring;
      if(!active||active.payload.sha256!==this.element.dataset.payload){
        this.paired=false;this.layout();this.viewport.hidden=true;this.empty.hidden=false;
        this.element.dataset.state=active||restoring?'loading':'empty';
        this.loadingLabel(restoring,active);
        this.empty.lastElementChild.hidden=!!active||!!restoring;this.empty.lastElementChild.firstChild.nodeValue=this.emptyHint;
        delete this.element.dataset.payload;
        if(!active){this.release();this.dirty=false;return;}
      }
      this.dirty=true;
      if(!this.scheduled&&!this.running)this.scheduled=requestAnimationFrame(()=>this.draw());
    }
    async draw(){
      this.scheduled=0;this.running=true;this.dirty=false;
      const version=this.generation,current=()=>version===this.generation&&this.element.isConnected;
      try{
        const box=this.element.getBoundingClientRect();
        if(!box.width||!box.height||!current()){this.release();return;}
        const state=this.read();if(!state)return;
        const {source,settings,scene,preferences}=state;
        this.source=source;
        const active=source.sourceDevelop?.rawDelta,recipe=active;if(!active)return;
        this.prepareAux(source,recipe);
        const before=active?this.aux?.source:source,after=active?source:this.aux?.source;
        if(!before||!after)return;
        this.viewport.hidden=false;this.viewport.style.visibility=this.paired?'':'hidden';this.empty.hidden=true;
        const p=this.position,scale=this.density()/p.zoom;
        const width=Math.min(source.width,Math.ceil(this.viewport.clientWidth*scale));
        const height=Math.min(source.height,Math.ceil(this.viewport.clientHeight*scale));
        const x=clamp(Math.round(p.x*source.width-width/2),0,source.width-width);
        const y=clamp(Math.round(p.y*source.height-height/2),0,source.height-height);
        const contentRegion={x,y,width,height};
        const halo=settings.reduce((sum,s)=>sum+SceneColor.halo(s),0);
        const region={x:x-halo,y:y-halo,width:width+halo*2,height:height+halo*2};
        const {signal}=this.abort=new AbortController();
        const frames=await Promise.all([before,after].filter(Boolean).map(handle=>
          handle.readRegion(region,region.width,region.height,{contentRegion,signal,background:true})));
        if(!current())return;
        const copies=await this.process({frames,settings,scene,preferences});
        if(!copies||!current())return;
        copies.forEach((copy,index)=>{
          const canvas=this.canvases[index];
          // The last magnified pixel can be clipped at an odd viewport edge.
          // Never stretch the entire crop by a fractional scale to fit it.
          canvas.style.width=width/scale+'px';canvas.style.height=height/scale+'px';
          if(scene)ScenePresentation.paint(canvas,copy);else this.paintLegacy(canvas,copy);
        });
        this.viewport.style.visibility='';this.paired=!!after;this.layout();
        this.strength=after?recipe.strength:null;
        this.refreshStrength();
        delete this.element.dataset.error;
        Object.assign(this.element.dataset,{region:JSON.stringify(contentRegion),zoom:String(p.zoom),
          state:after?'paired':'before',payload:after?recipe.payload.sha256:'',generation:String(version)});
      }catch(error){if(current())this.error(error);}
      finally{this.running=false;if(this.dirty)this.update();}
    }
    process(job){
      const worker=this.worker ||= new Worker('/ainr-compare-worker.js');
      return new Promise((resolve,reject)=>{
        this.finish=resolve;
        worker.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data.copies);
        worker.onerror=worker.onmessageerror=e=>{
          worker.terminate();this.worker=null;reject(Error(e.message||t('ainr.compare.imageError', null, '비교 이미지를 읽지 못했습니다.')));
        };
        worker.postMessage(job,job.frames.map(frame=>frame.data.buffer));
      });
    }
    dispose(){
      this.unsubscribe?.();this.disposed=true;this.generation++;this.observer.disconnect();
      cancelAnimationFrame(this.scheduled);this.abort?.abort();this.release();
      this.worker?.terminate();this.finish?.(null);this.element.remove();
    }
  }
  root.AINRCompareView=CompareView;
})(globalThis);
