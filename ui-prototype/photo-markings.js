(function(root){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const escapeUI = text => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  class PhotoMarkingUI {
    static badge(mark) {
      const badge=document.createElement('span');
      badge.className='photo-marking-badge';
      badge.hidden=!mark||mark.review==='unmarked'&&mark.rating===0&&!mark.tags.length;
      if(!mark)return badge;
      const aria=[],title=[];
      if(mark.review!=='unmarked'){
        const review=document.createElement('span'),pass=mark.review==='pass';
        review.dataset.review=mark.review;
        review.textContent=pass?t('marking.badgePass.label', null, 'Pass'):t('marking.badgeFail.label', null, 'Fail');
        badge.append(review);
        aria.push(pass?t('marking.badgePass.aria', null, 'Pass'):t('marking.badgeFail.aria', null, 'Fail'));
        title.push(pass?t('marking.badgePass.title', null, 'Pass'):t('marking.badgeFail.title', null, 'Fail'));
      }
      const rating=document.createElement('span'),count=mark.rating;
      rating.textContent=count+'★';badge.append(rating);
      aria.push(t('marking.badgeRating.aria', { count }, '별점 {count}점'));
      title.push(t('marking.badgeRating.title', { count }, '별점 {count}점'));
      if(mark.tags.length){
        const tags=document.createElement('span'),names=mark.tags.map(tag=>tag.name).join(', ');
        tags.className='photo-marking-tags';tags.textContent=names;badge.append(tags);
        aria.push(t('marking.badgeTags.aria', { names }, '태그 {names}'));
        title.push(t('marking.badgeTags.title', { names }, '태그 {names}'));
      }
      badge.setAttribute('aria-label',aria.join(' · '));badge.title=title.join(' · ');
      badge.refreshI18n=()=>badge.replaceWith(PhotoMarkingUI.badge(mark));
      return badge;
    }
    constructor(bar,store,getCurrent){
      this.bar=bar;this.store=store;this.getCurrent=getCurrent;this.busy=false;
      this.slot=document.createElement('div');this.slot.className='photo-marking-host';this.trigger=document.createElement('button');this.trigger.type='button';this.trigger.className='photo-marking-trigger';this.trigger.textContent=t('marking.trigger.label', null, '마킹');this.trigger.setAttribute('aria-haspopup','dialog');this.trigger.setAttribute('aria-label',t('marking.trigger.aria', null, '현재 사진 마킹'));this.slot.append(this.trigger);bar.insertBefore(this.slot,bar.lastElementChild);
      this.controls=document.createElement('div');this.controls.className='photo-marking-controls';this.controls.setAttribute('role','group');this.controls.setAttribute('aria-label',t('marking.controls.aria', null, '현재 사진 마킹'));
      this.controls.innerHTML=`<div class="photo-review" role="group" data-i18n-aria="marking.review.aria" aria-label="${escapeUI(t('marking.review.aria', null, '사진 판정'))}"><button type="button" data-review="pass" data-i18n-aria="marking.pass.aria" aria-label="${escapeUI(t('marking.pass.aria', null, 'Pass'))}" data-i18n="marking.pass.label">${escapeUI(t('marking.pass.label', null, 'Pass'))}</button><button type="button" data-review="fail" data-i18n-aria="marking.fail.aria" aria-label="${escapeUI(t('marking.fail.aria', null, 'Fail'))}" data-i18n="marking.fail.label">${escapeUI(t('marking.fail.label', null, 'Fail'))}</button></div><div class="photo-rating" role="radiogroup" data-i18n-aria="marking.ratings.aria" aria-label="${escapeUI(t('marking.ratings.aria', null, '사진 별점'))}"></div><div class="photo-tag-chips" data-i18n-aria="marking.tags.aria" aria-label="${escapeUI(t('marking.tags.aria', null, '현재 사진 태그'))}"></div><form class="photo-tag-form"><input data-i18n-aria="marking.tag.aria" aria-label="${escapeUI(t('marking.tag.aria', null, '태그 추가'))}" data-i18n-placeholder="marking.tag.placeholder" placeholder="${escapeUI(t('marking.tag.placeholder', null, '태그 추가'))}" maxlength="100" list="photo-known-tags"><datalist id="photo-known-tags"></datalist><button type="submit" data-i18n-aria="marking.addTag.aria" aria-label="${escapeUI(t('marking.addTag.aria', null, '태그 추가하기'))}">＋</button></form><span class="photo-marking-status" role="status"></span><button type="button" class="photo-marking-retry" hidden data-i18n="marking.retry.label">${escapeUI(t('marking.retry.label', null, '재시도'))}</button><button type="button" class="photo-catalog-copy" hidden data-i18n="marking.copy.label">${escapeUI(t('marking.copy.label', null, '카탈로그 사본 저장'))}</button>`;
      this.slot.append(this.controls);
      for(const button of this.controls.querySelectorAll('[data-review]'))button.addEventListener('click',()=>{const photo=this.getCurrent();if(!photo)return;const value=this.store.get(photo.id).review;this.perform(()=>store.patch(photo.id,{review:value===button.dataset.review?'unmarked':button.dataset.review}));});
      const ratings=this.controls.querySelector('.photo-rating');for(let n=0;n<=5;n++){const button=document.createElement('button');button.type='button';button.dataset.rating=n;button.setAttribute('role','radio');button.setAttribute('aria-label',t('marking.rating.aria', { count: n }, '별점 {count}점'));button.textContent=n===0?'0':'☆';button.addEventListener('click',()=>{const photo=this.getCurrent();if(photo)this.perform(()=>store.patch(photo.id,{rating:n}));});button.addEventListener('keydown',event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?5:Math.max(0,Math.min(5,n+(event.key==='ArrowRight'?1:-1)));const target=ratings.querySelector(`[data-rating="${next}"]`);target.click();target.focus({preventScroll:true});});ratings.append(button);}
      const form=this.controls.querySelector('form'),input=form.querySelector('input');form.addEventListener('submit',event=>{event.preventDefault();const photo=this.getCurrent(),name=input.value.trim();if(!photo||!name)return;this.perform(async()=>{await store.addTag(photo.id,name);input.value='';});});
      this.controls.querySelector('.photo-marking-retry').addEventListener('click',()=>this.perform(()=>store.retry()));
      const copy=this.controls.querySelector('.photo-catalog-copy');copy.title=t('marking.copy.title', null, '카탈로그·편집 참조 정보 사본입니다. 사진 원본·NR 결과 데이터·프리셋은 포함하지 않습니다. 원본 파일은 별도 보관하고 필요할 때 다시 연결하세요.');copy.setAttribute('aria-description',t('marking.copy.description', null, '카탈로그·편집 참조 정보 사본입니다. 사진 원본·NR 결과 데이터·프리셋은 포함하지 않습니다. 원본 파일은 별도 보관하고 필요할 때 다시 연결하세요.'));
      copy.addEventListener('click',()=>{const url=URL.createObjectURL(new Blob([store.exportText()],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='jspe-catalog.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
      this.trigger.addEventListener('click',()=>{if(this.controls.matches(':popover-open'))this.controls.hidePopover();else{this.controls.showPopover();const r=this.trigger.getBoundingClientRect(),c=this.controls.getBoundingClientRect();this.controls.style.left=`${Math.max(8,Math.min(innerWidth-c.width-8,r.left))}px`;this.controls.style.top=`${Math.max(8,Math.min(innerHeight-c.height-8,r.bottom+4))}px`;this.controls.querySelector('button:not(:disabled)')?.focus({preventScroll:true});}});
      this.unsubscribe=store.subscribe(()=>this.refresh());this.observer=new ResizeObserver(()=>this.layout());this.observer.observe(bar);this.layout();this.refresh();
      globalThis.JSPEi18n?.ready?.then(() => this.refreshI18n());
      globalThis.JSPEi18n?.onChange?.(() => this.refreshI18n());
    }
    refreshI18n(){
      this.trigger.textContent=t('marking.trigger.label', null, '마킹');
      this.trigger.setAttribute('aria-label',t('marking.trigger.aria', null, '현재 사진 마킹'));
      this.controls.setAttribute('aria-label',t('marking.controls.aria', null, '현재 사진 마킹'));
      globalThis.JSPEi18n?.applyDOM?.(this.controls);
      const copy=this.controls.querySelector('.photo-catalog-copy');copy.title=t('marking.copy.title', null, '카탈로그·편집 참조 정보 사본입니다. 사진 원본·NR 결과 데이터·프리셋은 포함하지 않습니다. 원본 파일은 별도 보관하고 필요할 때 다시 연결하세요.');copy.setAttribute('aria-description',t('marking.copy.description', null, '카탈로그·편집 참조 정보 사본입니다. 사진 원본·NR 결과 데이터·프리셋은 포함하지 않습니다. 원본 파일은 별도 보관하고 필요할 때 다시 연결하세요.'));
      for(const button of this.controls.querySelectorAll('[data-rating]')){
        const n=Number(button.dataset.rating);
        button.setAttribute('aria-label',t('marking.rating.aria', { count: n }, '별점 {count}점'));
      }
      for(const badge of document.querySelectorAll('.photo-marking-badge'))badge.refreshI18n?.();
      this.refresh();
    }
    async perform(action){if(this.busy)return;const focused=document.activeElement;this.busy=true;this.refresh();try{await action();this.localError=null;}catch(error){this.localError=error.message;}finally{this.busy=false;this.refresh();if(this.controls.contains(focused)&&document.activeElement===document.body)focused.focus({preventScroll:true});}}
    layout(){const compact=this.bar.clientWidth<980;if(compact===this.compact)return;this.compact=compact;this.slot.classList.toggle('compact',compact);this.trigger.hidden=!compact;if(this.controls.matches(':popover-open'))this.controls.hidePopover();if(compact){this.controls.setAttribute('popover','auto');document.body.append(this.controls);}else{this.controls.removeAttribute('popover');this.controls.style.left=this.controls.style.top='';this.slot.append(this.controls);}}
    refresh(){
      const photo=this.getCurrent(),ready=!!this.store.document,mark=ready&&photo?this.store.get(photo.id):{review:'unmarked',rating:0,tags:[]},disabled=!photo||!ready||this.busy||this.store.readOnly||!!this.store.pending;
      if(this.photoId!==photo?.id){this.controls.querySelector('input').value='';this.localError=null;this.photoId=photo?.id;}
      this.trigger.disabled=!photo&&!this.store.error;this.trigger.title=photo?photo.filename:t('marking.empty.title', null, '사진을 먼저 여세요.');
      for(const input of this.controls.querySelectorAll('input,button'))input.disabled=disabled;
      for(const button of this.controls.querySelectorAll('[data-review]'))button.setAttribute('aria-pressed',String(mark.review===button.dataset.review));
      for(const button of this.controls.querySelectorAll('[data-rating]')){const n=Number(button.dataset.rating);button.textContent=n===0?'0':n<=mark.rating?'★':'☆';button.dataset.filled=String(n>0&&n<=mark.rating);button.setAttribute('aria-checked',String(n===mark.rating));button.tabIndex=n===mark.rating?0:-1;}
      const tags=this.controls.querySelector('.photo-tag-chips');tags.replaceChildren();for(const tag of mark.tags){const button=document.createElement('button');button.type='button';button.textContent=tag.name+' ×';button.title=t('marking.removeTag.title', { name: tag.name }, '{name} 태그 제거');button.setAttribute('aria-label',t('marking.removeTag.aria', { name: tag.name }, '{name} 태그 제거'));button.disabled=disabled;button.addEventListener('click',()=>this.perform(()=>this.store.removeTag(photo.id,tag.tagId)));tags.append(button);}
      const known=this.controls.querySelector('datalist');known.replaceChildren();for(const tag of this.store.document?.tags||[]){const option=document.createElement('option');option.value=tag.name;known.append(option);}
      const error=this.store.error?.message||this.localError,status=this.controls.querySelector('.photo-marking-status');status.textContent=error||(this.store.pending?t('marking.save.pending', null, '저장 중…'):'');status.title=error||'';
      const retry=this.controls.querySelector('.photo-marking-retry');retry.hidden=!this.store.error||!this.store.pending;retry.disabled=this.busy;
      const copy=this.controls.querySelector('.photo-catalog-copy');copy.hidden=!this.store.error;copy.disabled=!ready;
    }
  }
  root.PhotoMarkingUI=PhotoMarkingUI;
})(globalThis);
