(function(root) {
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const escapeUI = text => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const schema = root.StorageSchema ?? (typeof module === 'object' && module.exports && typeof require === 'function' ? require('./storage-schema.js') : undefined);
  const defaultShortcuts=schema?.defaultKeymap;
  function chord(event){
    const code=event.code;
    let key=event.key===' '?'Space':event.key;
    if(/^Key[A-Z]$/.test(code))key=code.slice(3);
    else if(/^Digit[0-9]$/.test(code))key=code.slice(5);
    else if(key.length===1)key=key.toUpperCase();
    return (event.ctrlKey||event.metaKey?'Ctrl+':'')+(event.shiftKey?'Shift+':'')+(event.altKey?'Alt+':'')+key;
  }
  class LiveViewActions {
    constructor(host,controller,shortcuts=defaultShortcuts) {
      this.host=host;this.controller=controller;this.shortcuts=LiveViewActions.normalizeShortcuts(shortcuts);
      this.menu=document.createElement('div');this.menu.className='app-dropdown live-view-menu';this.menu.setAttribute('popover','auto');this.menu.setAttribute('role','menu');this.menu.setAttribute('aria-label',t('menu.liveView.aria', null, '라이브뷰 작업'));
      this.menu.innerHTML=`<button type="button" role="menuitem" data-live-action="export" data-i18n="menu.liveExport.label">${escapeUI(t('menu.liveExport.label', null, '이 사진 내보내기…'))}</button><button type="button" role="menuitemcheckbox" data-live-action="original"><span data-i18n="menu.original.label">${escapeUI(t('menu.original.label', null, '원본 보기'))}</span><kbd></kbd></button>`;
      document.body.append(this.menu);
      this.original=this.menu.querySelector('[data-live-action="original"]');
      this.menu.querySelector('[data-live-action="export"]').addEventListener('click',()=>{this.close();const id=controller.getSelectedId();if(id)controller.exportPhoto(id,host);});
      this.original.addEventListener('click',()=>{this.close();if(controller.getSelectedId())controller.toggleOriginal();});
      host.tabIndex=0;
      host.addEventListener('contextmenu',event=>{event.preventDefault();this.open(event.clientX,event.clientY);});
      host.addEventListener('keydown',event=>{if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){event.preventDefault();const r=host.getBoundingClientRect();this.open(r.left+12,r.top+12);}});
      this.menu.addEventListener('keydown',event=>{
        const buttons=[...this.menu.querySelectorAll('button:not(:disabled)')],at=buttons.indexOf(document.activeElement);
        if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:(at+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();}
        if(event.key==='Escape'){event.preventDefault();this.close();host.focus({preventScroll:true});}
      });
      this.bindDocument(document);
      root.addEventListener('resize',()=>this.close());
      this.setShortcuts(this.shortcuts);
      globalThis.JSPEi18n?.ready?.then(() => this.refreshI18n());
      globalThis.JSPEi18n?.onChange?.(() => this.refreshI18n());
    }
    refreshI18n(){
      this.menu.setAttribute('aria-label',t('menu.liveView.aria', null, '라이브뷰 작업'));
      globalThis.JSPEi18n?.applyDOM?.(this.menu);
      this.setShortcuts(this.shortcuts);
    }
    bindDocument(doc) {
      this.documentBindings ||= new WeakMap();
      if(this.documentBindings.has(doc))return this.documentBindings.get(doc);
      const events=new doc.defaultView.AbortController(),controller=this.controller;
      let held=null;
      const release=()=>{if(held&&controller.isOriginal()&&held.id===controller.getSelectedId())controller.toggleOriginal();held=null;};
      doc.defaultView.addEventListener('blur',release,{signal:events.signal});
      doc.addEventListener('keyup',e=>{if(held&&held.code===e.code)release();},{capture:true,signal:events.signal});
      doc.addEventListener('keydown',event=>{
        if(event.defaultPrevented||event.isComposing||event.keyCode===229)return;
        const key=chord(event),action=Object.keys(defaultShortcuts).find(k=>this.shortcuts[k]===key);
        const rating=/^[0-5]$/.test(key)?Number(key):null;
        const consume=()=>{event.preventDefault();event.stopImmediatePropagation();};
        const modal=doc.querySelector(':modal');
        const typing=event.target.closest?.('textarea,select,input:not([type=range]):not([type=checkbox]):not([type=radio]),[contenteditable]:not([contenteditable=false]),[role=textbox]');
        const inPalette=modal?.matches('.v5-command');
        if(action==='palette'&&(inPalette ? !typing||event.ctrlKey||event.metaKey||event.altKey : !modal&&!controller.hasModal?.()&&!typing)){
          consume();
          if(!event.repeat){this.close();V5Workshop.run(action);}
          return;
        }
        if(event.key==='Escape'&&modal?.matches('.v5-dialog')){consume();modal.close();return;}
        if(modal&&!modal.matches('.multi-compare')||!modal&&controller.hasModal?.())return;
        if(typing)return;
        if(!modal&&doc.querySelector('dialog[open]:not(.library-manager)'))return;
        if(V5Library.key(event,action,rating)){consume();return;}
        if(doc.querySelector('dialog[open]'))return;
        if(event.key==='Escape'&&mergeSourceId!==null){consume();cancelMerge();return;}
        if(!action&&rating===null)return;
        if(doc.querySelector('[role=menu]:popover-open')||colorUI.cropEditing&&action!=='crop')return;
        if(key==='Space'&&event.target.closest?.('button,input'))return;
        if(key==='Tab'&&event.target.closest?.('.crop-section,.preview-info-details'))return;
        consume();if(event.repeat)return;
        this.close();
        if(action==='original'){
          if(!controller.getSelectedId()||controller.isOriginal())return;
          held={id:controller.getSelectedId(),code:event.code};
        }
        V5Workshop.run(action??String(rating));
      },{capture:true,signal:events.signal});
      const cleanup=()=>{release();events.abort();this.documentBindings.delete(doc);};this.documentBindings.set(doc,cleanup);return cleanup;
    }
    static chord=chord;
    static normalizeShortcuts(value={}) {return schema.normalizeKeymap(value);}
    setShortcuts(value) {
      this.shortcuts=LiveViewActions.normalizeShortcuts(value);
      const palette=root.document?.querySelector('[data-view=palette]');
      if(palette && root.CommandPalette)palette.textContent=root.CommandPalette.formatShortcut(this.shortcuts.palette)||t('controls.palette.heading');
      const key=this.shortcuts.toggleOriginal,label=key?key==='Space'?'Space':key.toUpperCase():t('menu.original.unassigned', null, '지정 안 함');
      this.original.querySelector('kbd').textContent=key?label:'—';this.original.setAttribute('aria-label',t('menu.original.aria', { shortcut: label }, '원본 보기 ({shortcut})'));
      if(key)this.original.setAttribute('aria-keyshortcuts',label);else this.original.removeAttribute('aria-keyshortcuts');
      if(this.helpValue)this.helpValue.textContent=label;
    }
    close(){if(this.menu.matches(':popover-open'))this.menu.hidePopover();}
    open(x,y){
      for(const button of this.menu.querySelectorAll('button'))button.disabled=!this.controller.getSelectedId();
      this.original.setAttribute('aria-checked',String(this.controller.isOriginal()));
      this.menu.showPopover();const r=this.menu.getBoundingClientRect();this.menu.style.left=`${Math.max(8,Math.min(x,innerWidth-r.width-8))}px`;this.menu.style.top=`${Math.max(8,Math.min(y,innerHeight-r.height-8))}px`;
      this.menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
    }
  }
  root.LiveViewActions=LiveViewActions;root.LiveViewShortcuts=defaultShortcuts;
})(globalThis);
