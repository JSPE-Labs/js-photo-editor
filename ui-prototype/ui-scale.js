(function(root){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const stops=Object.freeze([75,80,90,100,110,125,150,175,200]);
  class UIScale {
    static normalize(value=100){const number=Number(value);if(!Number.isInteger(number)||number<75||number>200||number%5)throw Error(t('scale.value.error', null, 'UI 배율은 75~200% 사이의 5% 단위로 지정하세요.'));return number;}
    static fromPreferences(value){if(value===undefined)return 100;if(!value||typeof value!=='object'||Array.isArray(value))throw Error(t('scale.preferences.error', null, 'UI 배율 설정을 읽을 수 없습니다.'));return UIScale.normalize(value.scale);}
    static next(value,direction){const current=UIScale.normalize(value);return direction>0?stops.find(v=>v>current)??200:[...stops].reverse().find(v=>v<current)??75;}
    static pixels(value){return value*(UIScale.factor||1);}
    static scaleCSS(text,scale){const factor=UIScale.normalize(scale)/100;return text.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|url\([^)]*\))|(-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)px\b/gi,(match,quoted,number,offset)=>quoted||/[\w-]/.test(text[offset-1]||'')?match:`${Math.round(Number(number)*factor*10000)/10000}px`);}
    constructor(controller){
      this.controller=controller;this.sources=new Map();this.scale=100;
      this.style=document.createElement('style');this.style.dataset.uiScaleSheet='true';document.head.append(this.style);
      this.status=document.createElement('div');this.status.className='ui-scale-status';this.status.setAttribute('role','status');this.status.hidden=true;document.body.append(this.status);
      this.apply(controller.initialScale??100);
      this.bindDocument(document);
    }
    bindDocument(doc){
      this.documentBindings ||= new WeakMap();
      if(this.documentBindings.has(doc))return this.documentBindings.get(doc);
      const events=new doc.defaultView.AbortController(),controller=this.controller;
      doc.addEventListener('keydown',event=>{
        if(!event.ctrlKey||event.altKey||event.metaKey)return;
        const direction=['+','='].includes(event.key)||event.code==='NumpadAdd'?1:event.key==='-'||event.code==='NumpadSubtract'?-1:0;
        if(!direction)return;event.preventDefault();event.stopImmediatePropagation();
        const next=UIScale.next(this.scale,direction);if(next===this.scale){this.notice(`UI ${this.scale}%`);return;}
        try{controller.commit(next);this.notice(t('scale.notice.label', { percent: this.scale }, 'UI {percent}%'));}catch(error){this.notice(error.message||t('scale.save.error', null, 'UI 배율을 저장하지 못했습니다.'),true);}
      },{capture:true,signal:events.signal});
      doc.addEventListener('wheel',event=>{if(event.ctrlKey)event.preventDefault();},{capture:true,passive:false,signal:events.signal});
      const cleanup=()=>{events.abort();this.documentBindings.delete(doc);};this.documentBindings.set(doc,cleanup);return cleanup;
    }
    notice(text,failed=false){const error=this.controller.query?.('.app-settings[open] > .settings-error')||document.querySelector('.app-settings[open] > .settings-error');if(failed&&error){error.textContent=text;error.hidden=false;return;}clearTimeout(this.timer);this.status.textContent=text;this.status.hidden=false;this.timer=setTimeout(()=>{this.status.hidden=true;},1600);}
    apply(value){
      const next=UIScale.normalize(value),previous=this.scale;
      if(next!==previous)for(const menu of document.querySelectorAll(':popover-open'))menu.hidePopover();
      for(const sheet of document.styleSheets){if(sheet.ownerNode===this.style||this.sources.has(sheet))continue;try{this.sources.set(sheet,{text:[...sheet.cssRules].map(rule=>rule.cssText).join('\n'),disabled:sheet.disabled});}catch{ /* Cross-origin/extension styles are not app-owned. */ }}
      if(next!==previous)this.controller.beforeChange?.(next,previous);
      if(next===100){for(const [sheet,source]of this.sources)sheet.disabled=source.disabled;this.style.sheet.disabled=true;}
      else{this.style.textContent=[...this.sources.values()].filter(source=>!source.disabled).map(source=>UIScale.scaleCSS(source.text,next)).join('\n');this.style.sheet.disabled=false;for(const [sheet]of this.sources)sheet.disabled=true;}
      this.scale=next;UIScale.factor=next/100;document.documentElement.dataset.uiScale=String(next);
      const field=this.controller.query?.('[name="uiScale"]')||document.querySelector('[name="uiScale"]');if(field){field.value=String(next);field.dispatchEvent(new Event('input',{bubbles:true}));}
      if(next!==previous)this.controller.onChange?.(next,previous);
    }
  }
  UIScale.factor=1;UIScale.stops=stops;root.UIScale=UIScale;
})(globalThis);
