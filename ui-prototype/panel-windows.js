(function(root){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const managers = new WeakMap();
  class PanelWindowManager {
    static forDocument(doc) { return managers.get(doc); }
    constructor(doc, onLayout = () => {}) {
      managers.set(doc,this);
      this.document = doc; this.onLayout = onLayout; this.panels = new Map(); this.auxiliaries = new Set(); this.zIndex = 1; this.collapsedSides = { left: false, right: false };
      globalThis.JSPEi18n?.ready?.then(() => this.refreshI18n());
      globalThis.JSPEi18n?.onChange?.(() => this.refreshI18n());
      this.layer = doc.createElement('div'); this.layer.className = 'panel-floating-layer'; doc.body.append(this.layer);
      const style = doc.createElement('style');
      style.textContent = `.panel-floating-layer{position:fixed;inset:0;z-index:100;pointer-events:none}.panel-floating-window{position:absolute;display:flex;flex-direction:column;min-width:min(240px,calc(100vw - 24px));min-height:min(160px,calc(100vh - 24px));overflow:hidden;pointer-events:auto;border:1px solid #626262;border-radius:4px;background:#252525;color:#aaa;box-shadow:0 8px 30px #0008;font:11px system-ui}.panel-floating-window:focus-visible{outline:1px solid #aaa}.panel-window-title{display:flex;align-items:center;flex:0 0 24px;padding:0 4px 0 9px;background:#303030;border-bottom:1px solid #484848;cursor:move;touch-action:none;user-select:none}.panel-window-title span{flex:1}.panel-window-close{display:grid;place-items:center;flex:0 0 22px;width:22px;height:22px;padding:0;border:0;background:transparent;color:#bbb;line-height:1;cursor:pointer}.panel-window-close svg{display:block;pointer-events:none}.panel-window-close:hover{background:#444;color:#fff}.panel-window-content{display:flex;flex:1;min-height:0;min-width:0;overflow:hidden}.panel-window-content>[data-detachable-panel]{flex:1;min-height:0;min-width:0;width:100%;overflow:hidden}.panel-window-content>.stack-section,.panel-window-content>.preset-panel{padding:10px;border:0}.panel-window-content>.histogram-panel{height:100%;padding:8px}.panel-window-content>.navigator-panel{display:grid;place-items:center;padding:10px;container-type:size}.panel-window-content .navigator-preview{width:min(100cqw,calc(100cqh * var(--navigator-aspect,1.5)));max-height:100%}.panel-window-content>.secondary-workspace,.panel-window-content>.scope-region{display:flex;flex-direction:column;border:0}.panel-window-content>.editor-panel{display:flex;flex-direction:column}.panel-window-resize{position:absolute;right:0;bottom:0;width:12px;height:12px;background:linear-gradient(135deg,transparent 55%,#888 57%,transparent 63%,transparent 73%,#888 75%,transparent 81%);cursor:nwse-resize;touch-action:none}`;
      style.textContent += `.panel-tool-window{position:fixed;pointer-events:auto}.panel-tool-window[data-fill-viewport="true"]{inset:0;width:100vw;height:100dvh;max-width:none;max-height:none;margin:0}`;
      style.textContent += `.panel-window-title{position:relative;display:block;flex:0 0 10px;height:10px;padding:0;border:0;background:transparent}.panel-window-handle{position:relative;display:block;width:100%;height:100%;padding:0;border:0;border-radius:0;background:transparent;cursor:move;touch-action:none;user-select:none}.panel-window-handle::before{content:'';position:absolute;inset:0 0 auto;height:100%;background:var(--ui-border-strong,#3b3b3b);pointer-events:none}.panel-window-handle::after{content:'';position:absolute;left:50%;top:50%;width:28px;height:2px;transform:translate(-50%,-50%);border-radius:2px;background:#999;pointer-events:none}.panel-window-handle:focus-visible{outline:1px solid #ddd;outline-offset:-2px}.panel-window-close{position:absolute;z-index:10;left:50%;top:9px;transform:translateX(-50%);width:36px;height:36px;padding:0;border:1px solid #999;border-radius:50%;background:#999;color:#3b3b3b;box-shadow:0 6px 24px rgba(0,0,0,.92),0 2px 8px rgba(0,0,0,.85)}.panel-window-title:has(.panel-window-close:not([hidden])){z-index:12}.panel-window-close:hover{background:#999;color:#3b3b3b}.panel-window-close[hidden]{display:none!important}.panel-window-close:focus-visible{outline:2px solid #ddd;outline-offset:1px}`;
      style.textContent += `
        .panel-floating-window[data-close-above=true]:has(.panel-window-close:not([hidden])) {overflow:visible}
        [data-close-above=true] .panel-window-close {top:auto;bottom:100%}
        [data-floating-panel=advanced][data-close-above=false]:has(.panel-window-close:not([hidden])) .panel-window-content {padding-top:36px}
      `;
      doc.head.append(style); this.bindDocument(doc); this.bindSidebarHandles();
      doc.defaultView.addEventListener('resize',()=>{
        const workspace=this.query('.workspace');
        for(const side of ['left','right']){
          const width=parseFloat(workspace.style.getPropertyValue('--'+side+'-width'));
          if(width&&!this.collapsedSides[side])this.resizeSidebar(side,width);
        }
      });
      doc.defaultView.addEventListener('resize', () => { if (!this.deferFloatingClamp?.()) for (const p of this.panels.values()) if (p.floating) this.place(p.floating, p.floating.getBoundingClientRect()); this.layout(); this.onLayout(); });
    }
    bringToFront(frame) { frame.style.zIndex = ++this.zIndex; }
    registerToolWindow(id, frame, {fillViewport = false} = {}) {
      frame.classList.add('panel-tool-window'); frame.dataset.toolWindow = id; frame.dataset.fillViewport = String(fillViewport);
      frame.setAttribute('aria-modal','false'); this.layer.append(frame);
      frame.addEventListener('pointerdown', () => this.bringToFront(frame));
      frame.addEventListener('focusin', () => this.bringToFront(frame));
      frame.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || frame.ownerDocument.querySelector(':modal, :popover-open:not(.v5-toast)')) return;
        event.preventDefault(); event.stopPropagation(); frame.close();
      });
    }
    showToolWindow(frame) {
      if (!frame.open) frame.show();
      this.bringToFront(frame);
      if (!frame.contains(this.document.activeElement)) frame.querySelector('button:not(:disabled), input:not([type="hidden"]):not(:disabled), select:not(:disabled)')?.focus({preventScroll:true});
    }
    query(selector) { return this.document.querySelector(selector); }
    queryAll(selector) { return [...this.document.querySelectorAll(selector)]; }
    adoptAuxiliary(node, owner) { this.auxiliaries.add(node); owner.ownerDocument.body.append(node); return node; }
    requestFrame(callback) { return this.document.defaultView.requestAnimationFrame(callback); }
    cancelFrame(handle) { this.document.defaultView.cancelAnimationFrame(handle); }
    snapDockSize(value, ctrlKey = false) { return ctrlKey ? value : Math.round(value / 24) * 24; }
    bindDockRail(handle, { begin, toggle, resizeKey }) {
      let pointerCollapsed = false, pointerDragged = false, doubleClickOpened = false;
      handle.addEventListener('click', event => {
        if (event.detail === 0) toggle();
        else if (event.detail === 1) doubleClickOpened = pointerCollapsed || pointerDragged;
      });
      handle.addEventListener('dblclick', event => {
        event.preventDefault(); event.stopPropagation();
        if (!doubleClickOpened && handle.dataset.collapsed !== 'true') toggle();
      });
      handle.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(); }
        else if (resizeKey && event.key.startsWith('Arrow')) { event.preventDefault(); resizeKey(event); }
      });
      handle.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault(); handle.setPointerCapture(event.pointerId);
        const bounds = handle.getBoundingClientRect(), horizontal = handle.getAttribute('aria-orientation') === 'horizontal';
        const collapsed = handle.dataset.collapsed === 'true', shiftedStrip = collapsed && handle.classList.contains('filmstrip-resize');
        const center = horizontal ? bounds.left + (shiftedStrip ? Math.max(24, Math.min(bounds.width - 24, bounds.width / 2 + 72)) : bounds.width / 2) : bounds.top + bounds.height / 2;
        const gripRadius = collapsed ? 32 : 18;
        const onGrip = !horizontal || Math.abs(event.clientX - center) <= gripRadius;
        const x = event.clientX, y = event.clientY, update = begin(event);
        let dragged = false, settled = false;
        pointerCollapsed = handle.dataset.collapsed === 'true'; pointerDragged = false;
        const previousSelection = this.document.body.style.userSelect; this.document.body.style.userSelect = 'none';
        const move = at => {
          if (!dragged && Math.hypot(at.clientX - x, at.clientY - y) < 4) return;
          dragged = true; pointerDragged = true;
          if (!settled) settled = update(at) === false;
        };
        const finish = at => {
          handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', finish); handle.removeEventListener('pointercancel', finish);
          if (handle.hasPointerCapture(at.pointerId)) handle.releasePointerCapture(at.pointerId);
          this.document.body.style.userSelect = previousSelection;
          if (at.type === 'pointerup' && !dragged && onGrip && pointerCollapsed) toggle();
        };
        handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', finish); handle.addEventListener('pointercancel', finish);
      });
    }
    initializeInternalResizing() {
      if (this.internalGroups) return;
      this.leftPanelWeights = new Map(); this.histogramRatio = null;
      this.internalGroups = [
        { key: 'left', axis: 'y', host: this.query('.left-panel'), ids: ['navigator','stack','presets'] },
        { key: 'right', axis: 'y', host: this.query('.right-panel'), ids: ['histogram','editor'] },
        { key: 'bottom', axis: 'x', host: this.query('.bottom-drawer-content'), ids: ['advanced','scopes'] },
      ];
      for (const group of this.internalGroups) {
        group.handles = group.ids.slice(1).map((_, index) => {
          const handle = this.document.createElement('div'); handle.className = 'docked-boundary'; handle.dataset.boundary = `${group.key}-${index}`; handle.dataset.axis = group.axis;
          handle.setAttribute('role','separator'); handle.setAttribute('aria-orientation',group.axis === 'x' ? 'vertical' : 'horizontal'); handle.tabIndex = 0;
          group.host.append(handle);
          const begin = () => {
            const pair = handle.pair; if (!pair || handle.hidden) return null;
            const attached = group.ids.map(id => this.panels.get(id)).filter(panel => !panel.floating);
            const sizes = new Map(attached.map(panel => [panel.id, panel.node.getBoundingClientRect()[group.axis === 'x' ? 'width' : 'height']]));
            return { pair, sizes, first: sizes.get(pair[0].id), total: sizes.get(pair[0].id) + sizes.get(pair[1].id) };
          };
          const resize = (start, value, ctrlKey) => {
            if (!start || start.pair.some(panel => panel.floating)) return;
            const minimum = Math.min(group.axis === 'x' ? 120 : 60, start.total / 2);
            const first = Math.max(minimum, Math.min(start.total - minimum, this.snapDockSize(value, ctrlKey))), second = start.total - first;
            if (group.key === 'left') {
              for (const [id, size] of start.sizes) this.leftPanelWeights.set(id, size);
              this.leftPanelWeights.set(start.pair[0].id, first); this.leftPanelWeights.set(start.pair[1].id, second);
              group.host.dataset.innerResized = 'true';
            } else if (group.key === 'right') this.histogramRatio = first / start.total;
            else group.host.style.gridTemplateColumns = `minmax(0,${first}fr) minmax(0,${second}fr)`;
            this.layout(); this.onLayout();
          };
          handle.addEventListener('pointerdown', event => {
            if (event.button !== 0) return; const start = begin(); if (!start) return;
            event.preventDefault(); handle.setPointerCapture(event.pointerId);
            const origin = group.axis === 'x' ? event.clientX : event.clientY, previous = this.document.body.style.userSelect; this.document.body.style.userSelect = 'none';
            const move = at => resize(start, start.first + (group.axis === 'x' ? at.clientX : at.clientY) - origin, at.ctrlKey);
            const finish = () => { handle.removeEventListener('pointermove',move); handle.removeEventListener('pointerup',finish); handle.removeEventListener('pointercancel',finish); this.document.body.style.userSelect = previous; };
            handle.addEventListener('pointermove',move); handle.addEventListener('pointerup',finish); handle.addEventListener('pointercancel',finish);
          });
          handle.addEventListener('keydown', event => {
            const keys = group.axis === 'x' ? ['ArrowLeft','ArrowRight'] : ['ArrowUp','ArrowDown']; if (!keys.includes(event.key)) return;
            event.preventDefault(); const start = begin(); if (start) resize(start, start.first + (event.key === keys[0] ? -1 : 1) * (event.ctrlKey ? 1 : 24), event.ctrlKey);
          });
          return handle;
        });
      }
      this.internalObserver = new root.ResizeObserver(() => { this.applyHistogramRatio(); this.positionInternalBoundaries(); });
      for (const group of this.internalGroups) { this.internalObserver.observe(group.host); for (const id of group.ids) this.internalObserver.observe(this.panels.get(id).node); }
      this.layout();
    }
    applyHistogramRatio() {
      if (this.histogramRatio === null || this.histogramRatio === undefined) return;
      const histogram = this.panels.get('histogram'), editor = this.panels.get('editor');
      if (histogram.floating || editor.floating) return;
      const available = this.query('.right-panel').clientHeight, minimum = Math.min(60,available/2);
      const height = Math.max(minimum,Math.min(available-minimum,available*this.histogramRatio));
      if (height > 0) histogram.node.style.flex = `0 0 ${height}px`;
    }
    positionInternalBoundaries() {
      for (const group of this.internalGroups || []) {
        const attached = group.ids.map(id => this.panels.get(id)).filter(panel => !panel.floating), bounds = group.host.getBoundingClientRect();
        group.handles.forEach((handle, index) => {
          const first = attached[index], second = attached[index + 1]; handle.pair = second ? [first,second] : null;
          handle.hidden = !second || bounds.width < 1 || bounds.height < 1; if (handle.hidden) return;
          const a = first.node.getBoundingClientRect(), b = second.node.getBoundingClientRect(), size = group.axis === 'x' ? a.width : a.height, total = size + (group.axis === 'x' ? b.width : b.height);
          Object.assign(handle.style, group.axis === 'x' ? { left:`${b.left-bounds.left-3}px`,top:'0px',width:'6px',height:`${bounds.height}px` } : { left:'0px',top:`${b.top-bounds.top-(group.key==='right'?6:3)}px`,width:`${bounds.width}px`,height:'6px' });
          handle.setAttribute('aria-label',t('panel.boundary.aria', { first: first.name, second: second.name }, '{first}·{second} 영역 크기 조절')); handle.setAttribute('aria-valuenow',String(Math.round(size))); handle.setAttribute('aria-valuemin',String(Math.min(group.axis === 'x' ? 120 : 60,total/2))); handle.setAttribute('aria-valuemax',String(Math.round(total-Math.min(group.axis === 'x' ? 120 : 60,total/2))));
        });
      }
    }
    toggleSidebar(side) {
      if (this.document.querySelector('.workspace').dataset[`${side}Detached`] === 'true') return;
      if (this.collapsedSides[side]) this.query('.workspace').style.removeProperty(`--${side}-width`);
      this.collapsedSides[side] = !this.collapsedSides[side]; this.layout(); this.onLayout();
    }
    resizeSidebar(side, width) {
      const workspace = this.document.querySelector('.workspace');
      if (workspace.dataset[`${side}Detached`] === 'true' || width <= 0) return;
      this.collapsedSides[side] = false;
      const other=this.document.querySelector(side==='left'?'.right-panel':'.left-panel');
      // Reserve both separator tracks and the compact command row at the current UI scale.
      const available=workspace.clientWidth-other.offsetWidth-root.UIScale.pixels(10+352);
      workspace.style.setProperty(`--${side}-width`, `${Math.max(100,Math.min(workspace.clientWidth*.4,available,width))}px`);
      this.layout(); this.onLayout();
    }
    bindSidebarHandles() {
      for (const side of ['left','right']) {
        const handle = this.document.querySelector(`.${side}-resize`);
        this.bindDockRail(handle, {
          toggle: () => this.toggleSidebar(side),
          begin: event => {
            if (this.query('.workspace').dataset[`${side}Detached`] === 'true') return () => {};
            const x = event.clientX, width = this.query(`.${side}-panel`).getBoundingClientRect().width, collapsed = this.collapsedSides[side];
            return at => {
              const value = width + (side === 'left' ? at.clientX - x : x - at.clientX);
              if (!collapsed && value <= 76) { this.collapsedSides[side] = true; this.layout(); this.onLayout(); return false; }
              this.resizeSidebar(side, this.snapDockSize(value, at.ctrlKey));
            };
          },
        });
        handle.addEventListener('keydown',event=>{
          if(['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();const width=this.document.querySelector(`.${side}-panel`).getBoundingClientRect().width,delta=(event.key==='ArrowRight'?1:-1)*(side==='left'?1:-1)*10;this.resizeSidebar(side,width+delta);}
        });
      }
    }
    panelName(id, fallback) {
      switch (id) {
        case 'navigator': return t('panel.navigator.name', null, '미리보기');
        case 'stack': return t('panel.stack.name', null, '작업스택');
        case 'presets': return t('panel.presets.name', null, '프리셋');
        case 'advanced': return t('panel.advanced.name', null, '컬러 그레이딩');
        case 'scopes': return t('panel.scopes.name', null, '스코프');
        case 'histogram': return t('panel.histogram.name', null, '히스토그램');
        case 'editor': return t('panel.editor.name', null, '편집탭');
        default: return typeof fallback === 'function' ? fallback() : fallback;
      }
    }
    refreshI18n() {
      for (const panel of this.panels.values()) {
        if (!panel.floating) continue;
        panel.floating.refreshI18n();
      }
      this.layout();
    }
    register(id, name, node, group) {
      const slot = this.document.createElement('div'); slot.className = 'panel-slot'; slot.dataset.panelSlot = id;
      node.before(slot); slot.append(node); node.dataset.detachablePanel = id;
      const manager = this;
      this.panels.set(id, { id, get name(){return manager.panelName(id, name);}, node, group, slot, floating: null }); this.layout();
    }
    bindDocument(doc) {
      this.documentBindings ||= new WeakMap();
      if (this.documentBindings.has(doc)) return this.documentBindings.get(doc);
      const events = new doc.defaultView.AbortController(), options = { capture: true, signal: events.signal };
      const entry = event => this.panels.get(event.target.closest?.('[data-detachable-panel]')?.dataset.detachablePanel);
      doc.addEventListener('pointerdown', event => { if (event.ctrlKey && entry(event)) event.stopPropagation(); }, options);
      for (const type of ['mousedown', 'click']) doc.addEventListener(type, event => { if (event.ctrlKey && entry(event)) { event.preventDefault(); event.stopPropagation(); } }, options);
      doc.addEventListener('dblclick', event => { const panel = entry(event); if (!event.ctrlKey || !panel) return; event.preventDefault(); event.stopPropagation(); this.detach(panel.id); }, options);
      const cleanup = () => { events.abort(); this.documentBindings.delete(doc); };
      this.documentBindings.set(doc, cleanup); return cleanup;
    }
    place(frame, rect) {
      const view = this.document.defaultView, maxWidth = Math.max(1, view.innerWidth - 24), maxHeight = Math.max(1, view.innerHeight - 24);
      const width = Math.max(Math.min(240, maxWidth), Math.min(maxWidth, rect.width)), height = Math.max(Math.min(160, maxHeight), Math.min(maxHeight, rect.height));
      const left = Math.max(12, Math.min(view.innerWidth - width - 12, rect.left)), top = Math.max(12, Math.min(view.innerHeight - height - 12, rect.top));
      Object.assign(frame.style, { width: `${width}px`, height: `${height}px`, left: `${left}px`, top: `${top}px` });
    }
    createWindowChrome(frame, name, onClose) {
      this.windowChrome ||= new WeakMap();
      const doc=frame.ownerDocument, events=new doc.defaultView.AbortController(), options={signal:events.signal};
      const title=doc.createElement('header');title.className='panel-window-title';
      const handle=doc.createElement('button');handle.type='button';handle.className='panel-window-handle';
      handle.setAttribute('aria-label',t('panel.move.aria', { name }, '{name} 창 이동 · 클릭하면 닫기 표시'));handle.setAttribute('aria-expanded','false');
      const close=doc.createElement('button');close.type='button';close.className='panel-window-close';close.hidden=true;
      close.innerHTML='<svg width="16.8" height="16.8" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="m3 3 8 8m0-8-8 8"/></svg>';
      close.setAttribute('aria-label',t('panel.close.aria', { name }, '{name} 창 닫고 편집창으로 복귀'));title.append(handle,close);
      let timer=null,timerView=null,generation=0,createdAt=0,outsideAt=0,hovered=false,drag=null,pointerClick=false;
      const clearTimer=()=>{if(timer!==null)timerView.clearTimeout(timer);timer=null;};
      const hide=(returnFocus=false)=>{
        generation++;clearTimer();
        if(returnFocus&&frame.ownerDocument.hasFocus()&&frame.ownerDocument.activeElement===close&&frame.isConnected)handle.focus({preventScroll:true});
        close.hidden=true;handle.setAttribute('aria-expanded','false');
      };
      const schedule=()=>{
        clearTimer();if(close.hidden||hovered)return;
        const current=generation,now=timerView.performance.now(),delay=Math.max(createdAt+2000-now,outsideAt+500-now,0);
        timer=timerView.setTimeout(()=>{timer=null;if(current!==generation||close.hidden)return;if(title.matches(':hover')){hovered=true;return;}const at=timerView.performance.now();if(at-createdAt>=2000&&at-outsideAt>=500)hide(true);else schedule();},delay);
      };
      const show=keyboard=>{
        hide();close.hidden=false;handle.setAttribute('aria-expanded','true');
        frame.dataset.closeAbove=String(frame.dataset.floatingPanel==='advanced'&&title.getBoundingClientRect().top>=close.offsetHeight);
        timerView=frame.ownerDocument.defaultView;createdAt=timerView.performance.now();outsideAt=createdAt;hovered=title.matches(':hover');schedule();
        if(keyboard)close.focus({preventScroll:true});
      };
      title.addEventListener('pointerenter',()=>{if(close.hidden)return;hovered=true;clearTimer();},options);
      title.addEventListener('pointerleave',()=>{if(close.hidden)return;hovered=false;outsideAt=timerView.performance.now();schedule();},options);
      const finish=event=>{
        if(!drag||drag.id!==event.pointerId)return;
        const ended=drag;drag=null;
        pointerClick=event.type==='pointerup'&&!ended.dragged;
        if(handle.hasPointerCapture(event.pointerId))handle.releasePointerCapture(event.pointerId);
        if(pointerClick)show(false);
      };
      handle.addEventListener('pointerdown',event=>{
        if(event.button!==0||event.isPrimary===false||drag)return;
        event.preventDefault();pointerClick=false;drag={id:event.pointerId,x:event.clientX,y:event.clientY,bounds:frame.getBoundingClientRect(),dragged:false};
        handle.setPointerCapture(event.pointerId);
      },options);
      handle.addEventListener('pointermove',event=>{
        if(!drag||drag.id!==event.pointerId)return;
        const current=drag,dx=event.clientX-current.x,dy=event.clientY-current.y;
        if(!current.dragged){
          if(Math.hypot(dx,dy)<4)return;
          current.dragged=true;
          if(this.startWindowDrag?.(frame,event)===true){finish(event);return;}
        }
        this.place(frame,{...current.bounds.toJSON(),left:current.bounds.left+dx,top:current.bounds.top+dy});
      },options);
      for(const type of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(type,finish,options);
      // Keyboard and accessibility click activation must not rely on a pointer gesture.
      handle.addEventListener('click',event=>{if(event.detail===0)show(true);},options);
      handle.addEventListener('dblclick',event=>{if(event.button===0&&pointerClick){event.preventDefault();event.stopPropagation();hide();onClose();}},options);
      close.addEventListener('click',event=>{event.stopPropagation();hide();onClose();},options);
      frame.addEventListener('keydown',event=>{
        if(title.contains(event.target)&&event.key==='Escape'&&!close.hidden){event.preventDefault();event.stopPropagation();hide(true);}
      },{capture:true,signal:events.signal});
      this.windowChrome.set(frame,()=>{
        hide();events.abort();
        if(drag&&handle.hasPointerCapture(drag.id))handle.releasePointerCapture(drag.id);drag=null;
      });
      return title;
    }
    releaseWindowChrome(frame) { this.windowChrome?.get(frame)?.();this.windowChrome?.delete(frame); }
    bindDrag(handle, frame, resize) {
      handle.addEventListener('pointerdown', event => {
        if (event.button !== 0 || event.target.closest('.panel-window-close')) return;
        event.preventDefault(); handle.setPointerCapture(event.pointerId);
        const start = frame.getBoundingClientRect(), x = event.clientX, y = event.clientY;
        const move = at => { const dx = at.clientX - x, dy = at.clientY - y; this.place(frame, { left: resize ? start.left : start.left + dx, top: resize ? start.top : start.top + dy, width: start.width + (resize ? dx : 0), height: start.height + (resize ? dy : 0) }); if (resize) this.onLayout(); };
        const finish = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', finish); handle.removeEventListener('pointercancel', finish); };
        handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', finish); handle.addEventListener('pointercancel', finish);
      });
    }
    detach(id) {
      const panel = this.panels.get(id); if (!panel) return false;
      if (panel.floating) { this.bringToFront(panel.floating); panel.floating.focus({ preventScroll: true }); return true; }
      const doc = this.document, bounds = panel.node.getBoundingClientRect(), frame = doc.createElement('section');
      frame.className = 'panel-floating-window'; frame.dataset.floatingPanel = id; frame.setAttribute('aria-label', t('panel.window.aria', { name: panel.name }, '{name} 창')); frame.tabIndex = -1; this.bringToFront(frame);
      const title = this.createWindowChrome(frame,panel.name,()=>this.restore(id));
      const content = doc.createElement('div'); content.className = 'panel-window-content';
      const resize = doc.createElement('div'); resize.className = 'panel-window-resize'; resize.setAttribute('role', 'separator'); resize.setAttribute('aria-label', t('panel.resize.aria', { name: panel.name }, '{name} 창 크기 조절')); resize.setAttribute('aria-orientation','vertical');
      const bottom=[...this.panels.values()].filter(p=>p.group==='bottom');
      if(panel.group==='bottom'&&bottom.every(p=>!p.floating)){
        for(const item of bottom)item.sharedBounds=item.node.getBoundingClientRect();
      }
      const initial=panel.group==='bottom'&&panel.sharedBounds?.width?panel.sharedBounds:bounds;
      frame.append(title, content, resize); this.layer.append(frame);
      frame.addEventListener('pointerdown', () => this.bringToFront(frame)); this.bindDrag(resize, frame, true);
      frame.addEventListener('focusin', () => this.bringToFront(frame));
      panel.floating = frame;
      const placeholder = doc.createElement('div'); placeholder.className = 'panel-detached-label'; placeholder.textContent = t('panel.detached.label', { name: panel.name }, '{name} - 창모드로 분리됨');
      placeholder.tabIndex = 0; placeholder.setAttribute('role', 'button'); placeholder.title = t('panel.restore.title', null, '더블클릭: 원래 위치로 복귀');
      placeholder.addEventListener('dblclick', event => { event.preventDefault(); event.stopPropagation(); this.restore(id); });
      placeholder.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); this.restore(id); } });
      panel.slot.append(placeholder); panel.slot.dataset.detached = 'true'; content.append(panel.node);
      frame.refreshI18n = () => {
        const name = panel.name;
        frame.setAttribute('aria-label', t('panel.window.aria', { name: panel.name }, '{name} 창'));
        title.querySelector('.panel-window-handle').setAttribute('aria-label', t('panel.move.aria', { name }, '{name} 창 이동 · 클릭하면 닫기 표시'));
        title.querySelector('.panel-window-close').setAttribute('aria-label', t('panel.close.aria', { name }, '{name} 창 닫고 편집창으로 복귀'));
        resize.setAttribute('aria-label', t('panel.resize.aria', { name: panel.name }, '{name} 창 크기 조절'));
        placeholder.textContent = t('panel.detached.label', { name: panel.name }, '{name} - 창모드로 분리됨');
        placeholder.title = t('panel.restore.title', null, '더블클릭: 원래 위치로 복귀');
      };
      this.layout();
      const drawer=panel.group==='bottom'&&doc.querySelector('.bottom-drawer');
      const maxBottom=drawer?drawer.getBoundingClientRect().top-6:doc.defaultView.innerHeight;
      const height=Math.min(maxBottom-12,Math.max(220,bounds.height+26));
      this.place(frame,{left:initial.left+12,top:Math.min(bounds.top+12,maxBottom-height),width:drawer?initial.width:Math.max(320,initial.width),height});
      if(drawer&&bottom.every(p=>p.floating)){
        const pair=bottom.slice().sort((a,b)=>a.sharedBounds.left-b.sharedBounds.left);
        const total=pair.reduce((w,p)=>w+p.floating.getBoundingClientRect().width,0);
        const available=doc.defaultView.innerWidth-24;
        const gap=Math.min(8,Math.max(0,available-total));
        let left=Math.max(12,Math.min(pair[0].sharedBounds.left,12+available-total-gap));
        let edge=maxBottom;
        for(const item of pair){
          const rect=item.floating.getBoundingClientRect();
          this.place(item.floating,{left,top:edge-rect.height,width:rect.width,height:Math.min(rect.height,maxBottom-12)});
          if(total<=available)left+=rect.width+gap;
          else edge-=rect.height+6;
        }
      }
      this.onLayout(); frame.focus({ preventScroll: true }); return true;
    }
    restore(id) {
      const panel = this.panels.get(id); if (!panel?.floating) return;
      const frame = panel.floating;this.releaseWindowChrome(frame);panel.floating = null; panel.slot.replaceChildren(panel.node); delete panel.slot.dataset.detached; frame.remove(); this.layout(); this.onLayout();
    }
    layout() {
      const workspace = this.document.querySelector('.workspace');
      for (const side of ['left', 'right']) {
        const panels = [...this.panels.values()].filter(p => p.group === side), all = panels.length > 0 && panels.every(p => p.floating);
        const host = this.document.querySelector(`.${side}-panel`); if (!host) continue;
        const collapsed = all || this.collapsedSides[side];
        host.dataset.allDetached = String(all); host.dataset.collapsed = String(this.collapsedSides[side]); workspace.dataset[`${side}Detached`] = String(all);
        if (collapsed) workspace.style.setProperty(`--${side}-effective`, '0px'); else workspace.style.removeProperty(`--${side}-effective`);
        const handle = this.document.querySelector(`.${side}-resize`); handle.dataset.collapsed = String(collapsed); handle.setAttribute('aria-expanded',String(!collapsed)); if (collapsed && !all) handle.title = side === 'right' ? t('panel.restoreRight.title', null, '오른쪽 작업공간 크기 복구') : t('panel.restoreLeft.title', null, '왼쪽 작업공간 크기 복구'); else handle.removeAttribute('title');
        if (side === 'left') {
          if (this.leftPanelWeights?.size) { host.style.gridTemplateRows = panels.map(p => p.floating ? '16px' : `minmax(0,${this.leftPanelWeights.get(p.id) || 100}fr)`).join(' '); host.style.gap = panels.some(p => p.floating) ? '4px' : '10px'; }
          else if (panels.some(p => p.floating)) { const attached = panels.filter(p => !p.floating); host.style.gridTemplateRows = panels.map(p => p.floating ? '16px' : p.id === 'navigator' && attached.length > 1 ? 'auto' : 'minmax(0,1fr)').join(' '); host.style.gap = '4px'; }
          else { host.style.removeProperty('grid-template-rows'); host.style.removeProperty('gap'); }
        } else { const histogram = panels.find(p => p.id === 'histogram'); if (histogram) histogram.node.style.flex = panels.some(p => p.floating) && !histogram.floating ? '1' : ''; }
      }
      const bottom = [...this.panels.values()].filter(p => p.group === 'bottom'), count = bottom.filter(p => p.floating).length;
      const host = this.document.querySelector('.bottom-drawer-content'); if (host) host.dataset.detachedCount = String(count);
      this.document.querySelector('.bottom-drawer')?.classList.toggle('all-bottom-detached', bottom.length === 2 && count === 2);
      this.applyHistogramRatio(); this.positionInternalBoundaries();
    }
    pointFor(event) { return event; }
  }
  root.PanelWindowManager = PanelWindowManager;
})(typeof globalThis === 'object' ? globalThis : this);
