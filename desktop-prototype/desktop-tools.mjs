import {mapClientPoint} from './desktop-geometry.mjs';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};

export function installNativeTools(manager, ui, shell, {invoke,openingTimeoutMs=15000}={}) {
  const mainDoc=manager.document, mainView=mainDoc.defaultView, entries=new Map(), byLabel=new Map();
  const geometry=new Map(), placementKey='jspe.desktop.grading.v1';
  const prefs=()=>shell.controller.getPreferences().v5;
  function placement(){
    try{
      const p=prefs(),saved=JSON.parse(mainView.localStorage.getItem(placementKey));
      if(p.rememberGradingWindow&&saved?.placement===p.gradingPlacement&&
        Array.isArray(saved.bounds)&&saved.bounds.length===4&&saved.bounds.every(Number.isSafeInteger)&&
        saved.bounds.every(n=>Math.abs(n)<2147483648)&&saved.bounds[2]>=240&&saved.bounds[3]>=160)return saved;
    }catch{/* Unavailable storage or invalid preferences leave the default position intact. */}
  }
  function remember(entry, floating){
    if(entry?.id!=='advanced'||entries.get(entry.id)!==entry||byLabel.get(entry.label)!==entry)return;
    const rect=geometry.get(entry.label);
    if(!rect||rect.minimized||rect.width<240||rect.height<160)return;
    try{
      const p=prefs();
      if(p.rememberGradingWindow)mainView.localStorage.setItem(placementKey,JSON.stringify({
        placement:p.gradingPlacement,floating,bounds:[rect.x,rect.y,rect.width,rect.height]
      }));
      else mainView.localStorage.removeItem(placementKey);
    }catch{/* Window placement is optional. */}
  }
  function updateGeometry(label,value){
    const entry=byLabel.get(label);
    if(!Number.isSafeInteger(value?.generation)||(value.label&&value.label!==label)||(!entry&&label!=='main')||geometry.get(label)?.generation>=value.generation)return;
    geometry.set(label,value);
    if(entry?.id==='advanced'&&entry.native&&entry.state==='floating'&&!value.minimized){
      clearTimeout(entry.saveTimer);
      if(shuttingDown)remember(entry,!entry.docking);
      else entry.saveTimer=setTimeout(()=>remember(entry,true),150);
    }
  }
  const original={detach:manager.detach.bind(manager),restore:manager.restore.bind(manager),place:manager.place.bind(manager),front:manager.bringToFront.bind(manager),show:manager.showToolWindow.bind(manager),query:manager.query.bind(manager),all:manager.queryAll.bind(manager),request:manager.requestFrame.bind(manager),cancel:manager.cancelFrame.bind(manager)};
  const tools=new Map([['settings',shell.dialog],['library',shell.libraryDialog]]), frameJobs=new Map(); let frameSerial=0, openSerial=0, shuttingDown=false, modalOwner=null;
  const suppressedCloseFocus=new WeakSet(),legacyRestoreFocus=shell.restoreWindowFocus.bind(shell);
  shell.restoreWindowFocus=(frame,opener)=>{if(suppressedCloseFocus.delete(frame))return;const state=entries.get(frame.dataset.toolWindow)?.state;if(state&&state!=='opening')return;legacyRestoreFocus(frame,opener);};
  const action=(label,name,bounds)=>(invoke||mainView.__TAURI__.core.invoke)('desktop_tool_action',{label,action:name,bounds});
  const auxiliaries=manager.auxiliaries;
  manager.startWindowDrag=(frame)=>{
    const entry=[...entries.values()].find(e=>e.doc===frame.ownerDocument&&e.state==='floating');
    if(!entry)return false;
    (invoke||mainView.__TAURI__.core.invoke)('desktop_tool_start_dragging',{label:entry.label}).then(result=>{entry.lastDrag=result;}).catch(report);return true;
  };
  const pointers=new WeakMap(),rootEvents=new mainView.AbortController();
  const trackPointers=(doc,signal)=>{
    const active=new Map();
    pointers.set(doc,active);
    // A curve redraw can replace the hit-tested child while the SVG owns capture.
    for(const type of ['pointerdown','gotpointercapture'])
      doc.addEventListener(type,event=>active.set(event.pointerId,event.target),{capture:true,signal});
    for(const type of ['pointerup','pointercancel','lostpointercapture'])
      doc.addEventListener(type,event=>active.delete(event.pointerId),{capture:true,signal});
    doc.defaultView.addEventListener('focus',()=>{if(!shuttingDown&&documents().some(other=>other!==doc&&other.querySelector(':modal')))focus(null);},{signal});
  };
  const cancelPointers=(doc,within)=>{
    const active=pointers.get(doc);
    if(!active)return;
    for(const [id,target] of [...active]){
      if(!target.isConnected||target.ownerDocument!==doc){active.delete(id);continue;}
      if(within&&!within.contains(target))continue;
      active.delete(id);
      target.dispatchEvent(new mainView.PointerEvent('pointercancel',{pointerId:id,bubbles:true}));
      if(target.hasPointerCapture?.(id))target.releasePointerCapture(id);
    }
  };
  trackPointers(mainDoc,rootEvents.signal);
  const documents=()=>[mainDoc,...[...entries.values()].filter(e=>e.state==='floating'&&!e.popup.closed).map(e=>e.doc)];
  const refresh=()=>{manager.onLayout();ui.refreshCharts();};
  const syncTheme=entry=>{
    for(const name of ['data-theme','data-canvas-bg','data-ui-scale']){
      const value=mainDoc.documentElement.getAttribute(name);
      if(entry.doc.documentElement.getAttribute(name)===value)continue;
      if(value===null)entry.doc.documentElement.removeAttribute(name);
      else entry.doc.documentElement.setAttribute(name,value);
    }
  };
  const themes=new mainView.MutationObserver(()=>{
    for(const entry of entries.values())if(entry.state==='floating')syncStyles(entry);
  });
  themes.observe(mainDoc.documentElement,{attributes:true,attributeFilter:['data-theme','data-canvas-bg','data-ui-scale']});
  const setDisabled=(sheet,disabled)=>{
    if(sheet&&sheet.disabled!==disabled)sheet.disabled=disabled;
  };
  const syncStyles=entry=>{
    syncTheme(entry);
    for(const [source,copy] of entry.styleCopies||[]){
      if(source.tagName==='STYLE'){
        const text=source.textContent;
        if(copy.textContent!==text)copy.textContent=text;
      }
      // Replacing style text can create a fresh sheet.
      setDisabled(copy.sheet,!!source.sheet?.disabled);
    }
    const sheet=entry.hostStyle?.sheet, scaled=entry.hostScaled;
    if(!sheet||!scaled)return;
    const scale=Number(mainDoc.documentElement.dataset.uiScale)||100;
    const css=[...sheet.cssRules].map(rule=>rule.cssText).join('\n');
    if(entry.hostScale!==scale||entry.hostCss!==css){
      entry.scaledCss=mainView.UIScale?mainView.UIScale.scaleCSS(css,scale):css;
      entry.hostScale=scale;
      entry.hostCss=css;
    }
    if(scaled.textContent!==entry.scaledCss)scaled.textContent=entry.scaledCss;
    setDisabled(sheet,scale!==100);
    setDisabled(scaled.sheet,scale===100);
  };
  mainView.addEventListener('resize',()=>{for(const entry of entries.values())if(entry.state==='floating')syncStyles(entry);},{signal:rootEvents.signal});
  const report=error=>{mainDoc.documentElement.dataset.desktopToolError=String(error);console.error('Desktop tool:',error);
    let notice=mainDoc.querySelector('.native-tool-error');if(!notice){notice=mainDoc.createElement('div');notice.className='native-tool-error';notice.setAttribute('role','alert');notice.style.cssText='position:fixed;right:20px;bottom:20px;z-index:102;padding:12px;border:1px solid #666;background:#292929;color:#ddd;font:12px system-ui';mainDoc.body.append(notice);}notice.dataset.i18n='desktop.tools.failure.message';notice.textContent=t('desktop.tools.failure.message', null, '도구 창을 열거나 복구하지 못했습니다. 다시 시도해 주세요.');
  };
  const modalObservers=new Map();
  const syncModality=()=>{
    const docs=documents(), owner=docs.find(doc=>doc.querySelector(':modal'));
    for(const doc of docs)doc.body.inert=!!owner&&doc!==owner;
    if(owner&&owner!==modalOwner&&!shuttingDown)focus(null);
    modalOwner=owner;
  };
  const observeModality=doc=>{const observer=new mainView.MutationObserver(syncModality);observer.observe(doc.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']});modalObservers.set(doc,observer);};
  observeModality(mainDoc);
  const closeTransient=extra=>{ui.closeScopeSettings();for(const doc of new Set([...documents(),extra].filter(Boolean)))for(const popup of doc.querySelectorAll(':popover-open'))popup.hidePopover();};
  const focus=entry=>{
    const owner=documents().find(doc=>doc.querySelector(':modal'));
    const target=owner?[...entries.values()].find(other=>other.doc===owner&&other.state==='floating'):entry;
    if(owner===mainDoc||!target){if(owner||entry===null)action('main','focus').catch(report);return;}
    if(target.label&&target.state==='floating')action(target.label,'focus').catch(report);
  };
  const toolName=id=>id==='settings'
    ? t('desktop.settings.title',null,'설정')
    : t('desktop.library.title',null,'라이브러리');
  const cleanup=entry=>{
    clearTimeout(entry.saveTimer);
    const failures=[];
    for(const stop of [()=>entry.stopLocale?.(),()=>mainView.JSPEi18n?.unregisterDocument(entry.doc),()=>clearTimeout(entry.deadline),()=>entry.opening?.abort(),()=>entry.events?.abort(),()=>manager.releaseWindowChrome(entry.chromeFrame||entry.frame),()=>entry.chromeFrame?.remove(),()=>entry.unbindPanel?.(),()=>entry.unbindSliders?.(),()=>entry.unbindApplication?.(),()=>pointers.delete(entry.doc),()=>modalObservers.get(entry.doc)?.disconnect(),()=>modalObservers.delete(entry.doc),()=>{if(entry.doc?.body)entry.doc.body.inert=false;}])try{stop();}catch(error){failures.push(error);}
    if(failures.length)throw new AggregateError(failures,t('desktop.tools.cleanup.error', null, '도구 창 정리 중 오류가 발생했습니다.'));
  };
  const reclaim=entry=>{for(const node of auxiliaries)if(node.ownerDocument===entry.doc){if(node.open)node.close();if(node.matches(':popover-open'))node.hidePopover();mainDoc.body.append(mainDoc.adoptNode(node));}};
  const finalize=entry=>{
    if(entries.get(entry.id)!==entry)return;
    entries.delete(entry.id);if(entry.label)byLabel.delete(entry.label);entry.state='closed';
    if(entry.label)geometry.delete(entry.label);
    if(entry.reopen&&!shuttingDown)open(entry.id,entry.kind,entry.node,entry.name);
  };
  const closeNative=entry=>{
    entry.state='closing';
    if(entry.nativeGone||!entry.label){finalize(entry);return;}
    action(entry.label,'close').then(result=>{if(result?.closed){entry.nativeGone=true;finalize(entry);}}).catch(error=>{if(entries.get(entry.id)===entry){entry.state='close-failed';report(error);}});
  };
  const openingWait=(entry,promise)=>new Promise((resolve,reject)=>{
    const signal=entry.opening.signal,aborted=()=>reject(signal.reason||Error(t('desktop.tools.cancelled.error', null, '도구 창 열기가 취소됐습니다.')));
    if(signal.aborted){aborted();return;}
    signal.addEventListener('abort',aborted,{once:true});
    Promise.resolve(promise).then(value=>{signal.removeEventListener('abort',aborted);resolve(value);},error=>{signal.removeEventListener('abort',aborted);reject(error);});
  });
  async function inspectPlacement(entry){
    const {label}=entry;
    try{
      const rect=await action(label,'inspect');
      if(entries.get(entry.id)===entry&&byLabel.get(label)===entry&&entry.state==='floating')
        updateGeometry(label,rect);
    }catch{/* A destroyed child can only supply its last published bounds. */}
  }
  async function restore(id,{nativeGone=false,unloading=false}={}) {
    const entry=entries.get(id);if(!entry||entry.state==='restoring'||entry.state==='closed')return;
    entry.nativeGone ||= nativeGone;
    if(entry.state==='closing'){if(entry.nativeGone)finalize(entry);return;}
    // Native close requests and explicit docking arrive before destruction.
    // Window teardown during application exit must keep the last floating state.
    if(entry.state==='floating'&&id==='advanced'&&entry.label&&!unloading&&!nativeGone){
      if(entry.docking)return;
      entry.docking=true;
      entry.inspection=inspectPlacement(entry);
      await entry.inspection;
      if(entries.get(id)!==entry||byLabel.get(entry.label)!==entry||entry.state!=='floating'||shuttingDown)return;
    }
    if(entry.state==='floating')remember(entry,!entry.docking&&(unloading||nativeGone));
    const owner=entry.node.ownerDocument,active=owner.activeElement;
    const wasFocused=owner.hasFocus()&&(owner!==mainDoc||active===owner.body||entry.node.contains(active));entry.cancelled=true;entry.state='restoring';
    let failure;
    try {
      cancelPointers(entry.doc);closeTransient(entry.doc);reclaim(entry);
      if(entry.kind==='panel'&&manager.panels.get(id).floating)original.restore(id);
      else if(entry.kind==='tool'){
        if(entry.node.open){if(entry.node.ownerDocument!==mainDoc)suppressedCloseFocus.add(entry.node);entry.node.close();}
        manager.layer.append(mainDoc.adoptNode(entry.node));entry.node.classList.remove('native-tool-dialog');entry.node.style.cssText=entry.originalStyle;
      }
    }catch(error){failure=error;
      // A layout callback may fail after moving the node. Always finish same-node recovery.
      try{reclaim(entry);if(entry.kind==='panel'){const panel=manager.panels.get(id);panel.slot.replaceChildren(mainDoc.adoptNode(entry.node));panel.floating=null;delete panel.slot.dataset.detached;entry.frame?.remove();}
        else{if(entry.node.open){if(entry.node.ownerDocument!==mainDoc)suppressedCloseFocus.add(entry.node);entry.node.close();}manager.layer.append(mainDoc.adoptNode(entry.node));entry.node.classList.remove('native-tool-dialog');entry.node.style.cssText=entry.originalStyle;}}
      catch(recoveryError){failure=recoveryError;}
    }finally{try{cleanup(entry);}catch(error){failure ||= error;}}
    const recovered=entry.node.ownerDocument===mainDoc&&entry.node.isConnected;
    if(recovered){closeNative(entry);try{manager.layout();refresh();syncModality();}catch(error){failure ||= error;}
      if(wasFocused&&!shuttingDown){
        const opener=entry.kind==='tool'?(entry.id==='settings'?shell.opener:shell.libraryOpener):null;
        const owner=opener?.ownerDocument, target=[...entries.values()].find(other=>other.doc===owner&&other.state==='floating');
        focus(target||null);if(!documents().some(doc=>doc.querySelector(':modal')))opener?.focus({preventScroll:true});
      }
    }else entry.state='recovery';
    if(failure)report(failure);
  }
  async function prepare(entry) {
    try {
      const end=performance.now()+openingTimeoutMs;
      while(entries.get(entry.id)===entry&&entry.state==='opening'){
        if(entry.popup.closed)throw Error(t('desktop.tools.closed.error', null, '도구 창이 닫혔습니다.'));
        if(entry.popup.location.pathname==='/desktop-tool.html'&&entry.popup.document.readyState==='complete'&&entry.label)break;
        if(performance.now()>end)throw Error(t('desktop.tools.timeout.error', null, '도구 창을 열지 못했습니다.'));
        await openingWait(entry,new Promise(resolve=>setTimeout(resolve,30)));
      }
      if(entries.get(entry.id)!==entry||entry.state!=='opening')return;
      const doc=entry.doc=entry.popup.document, view=entry.popup;
      const styles=[];
      for(const source of mainDoc.querySelectorAll('head style,head link[rel="stylesheet"],body style[data-ui-module]')){
        if(source.tagName==='LINK'&&source.href.endsWith('/desktop-titlebar.css'))continue;
        if(source.tagName==='STYLE')themes.observe(source,{childList:true,characterData:true,subtree:true});
        const copy=source.cloneNode(true);
        if(copy.tagName==='LINK')styles.push(new Promise((resolve,reject)=>{copy.addEventListener('load',resolve,{once:true,signal:entry.opening.signal});copy.addEventListener('error',()=>reject(Error(t('desktop.tools.sharedStyle.error', null, '도구 창 스타일을 불러오지 못했습니다.'))),{once:true,signal:entry.opening.signal});}));
        doc.head.append(copy);(entry.styleCopies ||= []).push([source,copy]);
      }
      const hostStyle=doc.createElement('link');hostStyle.rel='stylesheet';hostStyle.href='/desktop-tool.css';
      styles.push(new Promise((resolve,reject)=>{hostStyle.addEventListener('load',resolve,{once:true,signal:entry.opening.signal});hostStyle.addEventListener('error',()=>reject(Error(t('desktop.tools.hostStyle.error', null, '도구 창 스타일을 불러오지 못했습니다.'))),{once:true,signal:entry.opening.signal});}));doc.head.append(hostStyle);
      await openingWait(entry,Promise.all(styles));
      if(entries.get(entry.id)!==entry||entry.state!=='opening')return;
      entry.hostStyle=hostStyle;entry.hostScaled=doc.createElement('style');doc.head.append(entry.hostScaled);syncStyles(entry);
      entry.events=new view.AbortController();const signal=entry.events.signal;
      trackPointers(doc,signal);cancelPointers(entry.node.ownerDocument,entry.node);
      entry.unbindPanel=manager.bindDocument(doc);entry.unbindSliders=ui.attachDocument(doc);
      entry.unbindApplication=manager.bindApplicationDocument?.(doc);
      doc.documentElement.className='native-tool-host';
      if(entry.kind==='panel'){
        original.detach(entry.id);entry.frame=manager.panels.get(entry.id).floating;
        // No await between removing/adopting/appending and switching the registry.
        doc.body.append(doc.adoptNode(entry.frame));entry.frame.classList.add('native-tool-frame');manager.place(entry.frame,entry.frame.getBoundingClientRect());
      }else{
        const frame=entry.chromeFrame=doc.createElement('section');frame.className='native-tool-shell';
        frame.append(manager.createWindowChrome(frame,entry.name,()=>restore(entry.id)),doc.adoptNode(entry.node));doc.body.append(frame);entry.node.classList.add('native-tool-dialog');
      }
      mainView.JSPEi18n?.registerDocument(entry.doc);
      doc.querySelector('title')?.removeAttribute('data-i18n');
      entry.state='floating';
      if(frameRace)joinFrame(frameRace,view);
      const refreshTitle=()=>{
        if(entry.state!=='floating')return;
        entry.name=entry.kind==='tool'?toolName(entry.id):manager.panels.get(entry.id)?.name??entry.name;
        doc.title=t('desktop.tools.window.title', { name: entry.name }, '{name} · JS Photo Editor');
        const frame=entry.chromeFrame;
        if(!frame)return;
        frame.setAttribute('aria-label',t('desktop.tools.window.aria', { name: entry.name }, '{name} 창'));
        frame.querySelector('.panel-window-handle')?.setAttribute('aria-label',t('desktop.tools.move.aria', { name: entry.name }, '{name} 창 이동 · 클릭하면 닫기 표시'));
        frame.querySelector('.panel-window-close')?.setAttribute('aria-label',t('desktop.tools.close.aria', { name: entry.name }, '{name} 창 닫고 편집창으로 복귀'));
      };
      refreshTitle();
      entry.stopLocale=mainView.JSPEi18n?.onChange?.(refreshTitle);
      mainView.JSPEi18n?.ready?.then(refreshTitle);
      observeModality(doc);syncModality();mainView.__DesktopDisplay?.windowChanged(entry.label);
      view.addEventListener('resize',refresh,{signal});
      view.addEventListener('beforeunload',()=>restore(entry.id,{unloading:true}),{signal});
      const watchDpr=()=>{view.matchMedia(`(resolution: ${view.devicePixelRatio}dppx)`).addEventListener('change',()=>{refresh();watchDpr();},{once:true,signal});};watchDpr();
      entry.native=await openingWait(entry,action(entry.label,'ready',entry.id==='advanced'?placement()?.bounds:undefined));updateGeometry(entry.label,entry.native);remember(entry,true);clearTimeout(entry.deadline);entry.opening.abort();
      if(entries.get(entry.id)===entry&&entry.state==='floating'){refresh();if(!documents().some(doc=>doc!==entry.doc&&doc.querySelector(':modal')))entry.frame?.focus({preventScroll:true});focus(entry);}
    }catch(error){if(entries.get(entry.id)===entry){const cancelled=entry.cancelled;restore(entry.id);if(!cancelled)report(error);}}
  }
  function open(id,kind,node,name) {
    const previous=entries.get(id);if(previous){if(previous.docking&&previous.state==='floating')previous.reopen=true;else if(['closing','restoring','close-failed','recovery'].includes(previous.state)){previous.reopen=true;if(previous.state==='close-failed')closeNative(previous);else if(previous.state==='recovery')restore(id);}else focus(previous);return true;}
    delete mainDoc.documentElement.dataset.desktopToolError;mainDoc.querySelector('.native-tool-error')?.remove();
    closeTransient();const bounds=node.getBoundingClientRect();
    const entry={id,kind,node,name,state:'opening',label:null,popup:null,originalStyle:node.style.cssText,opening:new mainView.AbortController()};entries.set(id,entry);
    entry.deadline=setTimeout(()=>entry.opening.abort(Error(t('desktop.tools.deadline.error', null, '도구 창을 여는 시간이 초과됐습니다.'))),openingTimeoutMs);
    const width=Math.max(kind==='tool'?640:360,Math.min(1100,Math.round(bounds.width))),height=Math.max(kind==='tool'?480:280,Math.min(800,Math.round(bounds.height+32)));
    // The old named browsing context can outlive its native Destroyed event.
    entry.popup=mainView.open(`/desktop-tool.html#${id}`,`jspe-tool-${id}-${++openSerial}`,`width=${width},height=${height},left=${Math.round(mainView.screenX+120)},top=${Math.round(mainView.screenY+80)}`);
    if(!entry.popup){cleanup(entry);entries.delete(id);report(Error(t('desktop.tools.blocked.error', null, '도구 창을 열지 못했습니다.')));return false;}
    prepare(entry);return true;
  }
  manager.detach=id=>{const panel=manager.panels.get(id);return panel?open(id,'panel',panel.node,panel.name):false;};
  manager.restore=id=>{if(entries.has(id))restore(id);else original.restore(id);};
  manager.showToolWindow=frame=>{const id=frame.dataset.toolWindow;if(!tools.has(id))return original.show(frame);original.show(frame);open(id,'tool',frame,toolName(id));};
  manager.place=(frame,rect)=>frame.ownerDocument===mainDoc?original.place(frame,rect):Object.assign(frame.style,{left:'0',top:'0',width:'100%',height:'100%'});
  manager.bringToFront=frame=>{if(frame.ownerDocument===mainDoc)return original.front(frame);const entry=[...entries.values()].find(e=>e.doc===frame.ownerDocument);if(entry)focus(entry);};
  manager.query=selector=>{for(const doc of documents()){const found=doc.querySelector(selector);if(found)return found;}return null;};
  manager.queryAll=selector=>[...new Set(documents().flatMap(doc=>[...doc.querySelectorAll(selector)]))];
  manager.pointFor=(event,target)=>{
    const source=event.view||event.target?.ownerDocument?.defaultView||mainView,destination=target?.ownerDocument?.defaultView||mainView;
    if(source===destination)return event;
    const label=view=>view===mainView?'main':[...entries.values()].find(e=>e.popup===view)?.label;
    const aNative=geometry.get(label(source)),bNative=geometry.get(label(destination));
    if(aNative&&bNative){if(aNative.minimized||bNative.minimized||!aNative.innerWidth||!aNative.innerHeight||!bNative.innerWidth||!bNative.innerHeight)return {clientX:NaN,clientY:NaN};return mapClientPoint(event,aNative,bNative,source,destination);}
    const clientOrigin=view=>({x:view.screenX+(view.outerWidth-view.innerWidth)/2,y:view.screenY+view.outerHeight-view.innerHeight-(view.outerWidth-view.innerWidth)/2});
    const a=clientOrigin(source),b=clientOrigin(destination);return {clientX:event.clientX+a.x-b.x,clientY:event.clientY+a.y-b.y};
  };
  let frameRace=null,dispatching=false;
  function stopFrame(race){
    frameRace=null;
    for(const [view,handle] of race.handles)try{view.cancelAnimationFrame(handle);}catch{}
  }
  function joinFrame(race,view){
    try{race.handles.push([view,view.requestAnimationFrame(race.run)]);}
    catch{/* A closing window must not block other documents. */}
  }
  function startFrame(previousTime){
    if(dispatching||frameRace||!frameJobs.size)return;
    const race=frameRace={ids:new Set(frameJobs.keys()),handles:[],run(time){
      if(frameRace!==race)return;
      stopFrame(race);
      // A second document may still deliver the same rendering timestamp.
      if(time===previousTime)return startFrame(previousTime);
      dispatching=true;
      try{
        for(const job of race.ids){
          const fn=frameJobs.get(job);
          if(!frameJobs.delete(job))continue;
          try{fn(time);}catch(error){
            if(mainView.reportError)mainView.reportError(error);
            else console.error(error);
          }
        }
      }finally{
        dispatching=false;
        startFrame(time);
      }
    }};
    for(const doc of documents())joinFrame(race,doc.defaultView);
    if(!race.handles.length)frameRace=null;
  }
  manager.requestFrame=callback=>{
    const id=--frameSerial;
    frameJobs.set(id,callback);
    if(frameRace)frameRace.ids.add(id);
    else startFrame();
    return id;
  };
  manager.cancelFrame=id=>{
    if(id>=0)return original.cancel(id);
    frameJobs.delete(id);
    if(frameRace?.ids.delete(id)&&!frameRace.ids.size)stopFrame(frameRace);
  };
  const originalClamp=shell.clampSettingsPosition;shell.clampSettingsPosition=()=>{if(shell.dialog.ownerDocument===mainDoc)originalClamp();};
  for(const [id,node]of tools)node.addEventListener('close',()=>{if(['opening','floating'].includes(entries.get(id)?.state))restore(id);});
  mainView.__DesktopTools={entries,
    updateGeometry,
    register(label,id){const entry=entries.get(id);if(!entry||entry.state!=='opening'){action(label,'close').catch(report);return;}entry.label=label;byLabel.set(label,entry);},
    requestClose(label){const entry=byLabel.get(label);if(!entry){action(label,'close').catch(report);return;}
      const modal=entry.doc?.querySelector(':modal');if(modal){modal.close();action(label,'cancel-close').catch(report);return;}restore(entry.id);
    },
    childGone(label){const entry=byLabel.get(label);if(entry)restore(entry.id,{nativeGone:true});},
    nativeCloseFailed(label,message){const entry=byLabel.get(label);if(entry){entry.nativeCloseError=message;report(Error(message));}},
    restore,
    get pendingFrames(){return frameJobs.size;},
    get geometryRecords(){return geometry.size;},
  };
  action('main','inspect').then(value=>updateGeometry('main',value)).catch(report);
  mainView.addEventListener('pagehide',()=>{
    shuttingDown=true;
    themes.disconnect();
    rootEvents.abort();
    pointers.delete(mainDoc);
    for(const entry of entries.values()){
      const saving=entry.id==='advanced'&&entry.state==='floating'&&entry.label;
      if(saving)remember(entry,!entry.docking);
      cleanup(entry);
      if(!entry.label)continue;
      const close=()=>action(entry.label,'close').catch(()=>{});
      if(saving)(entry.inspection||inspectPlacement(entry)).then(()=>{
        if(entries.get(entry.id)!==entry||byLabel.get(entry.label)!==entry)return;
        remember(entry,!entry.docking);
        close();
      });
      else close();
    }
    for(const id of frameJobs.keys())manager.cancelFrame(id);
    modalObservers.get(mainDoc)?.disconnect();
  },{once:true});
  // The inline web bootstrap runs before this module. Transfer its restored
  // panel back to its slot before opening the owned OS window.
  const grading=manager.panels.get('advanced');
  const reopen=placement()?.floating??!!grading?.floating;
  if(grading?.floating)original.restore('advanced');
  if(reopen)manager.detach('advanced');
  return mainView.__DesktopTools;
}

if(globalThis.window?.__TAURI__)installNativeTools(window.PanelWindows,colorUI,appShell);
