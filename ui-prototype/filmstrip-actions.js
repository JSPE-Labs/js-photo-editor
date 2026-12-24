(function(root) {
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const escapeUI = text => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  class FilmstripActions {
    constructor(host, controller) {
      this.host=host; this.controller=controller; this.selected=new Set();
      this.menu=document.createElement('div'); this.menu.className='filmstrip-actions-menu'; this.menu.setAttribute('popover','auto'); this.menu.setAttribute('role','menu'); this.menu.setAttribute('aria-label',t('filmstrip.menu.aria', null, '선택 사진 작업'));
      this.menu.innerHTML=`<p class="current-photo"></p><button type="button" role="menuitem" data-batch-action="copy" data-i18n="filmstrip.copy.label">${escapeUI(t('filmstrip.copy.label', null, '가상 사본 만들기'))}</button><button type="button" role="menuitem" data-batch-action="export-photo" data-i18n="filmstrip.exportPhoto.label">${escapeUI(t('filmstrip.exportPhoto.label', null, '이 사진 내보내기…'))}</button><p class="filmstrip-selection-summary" role="presentation"></p><button type="button" role="menuitem" data-batch-action="collection" data-i18n="filmstrip.collection.label">${escapeUI(t('filmstrip.collection.label', null, '컬렉션에 추가…'))}</button><button type="button" role="menuitem" data-batch-action="export" data-i18n="filmstrip.export.label">${escapeUI(t('filmstrip.export.label', null, '일괄 내보내기…'))}</button>`;
      this.menu.querySelector('[data-batch-action="copy"]').onclick=()=>{this.closeMenu();V5Library.copy(this.contextPhotoId);};
      document.body.append(this.menu);
      this.menu.querySelector('[data-batch-action="collection"]').addEventListener('click',()=>{const ids=this.ids();this.closeMenu();this.openCollection(ids);});
      this.menu.querySelector('[data-batch-action="export"]').addEventListener('click',()=>{const ids=this.ids();this.closeMenu();if(ids.length)this.controller.exportPhotos(ids,this.opener);});
      this.menu.querySelector('[data-batch-action="export-photo"]').addEventListener('click',()=>{const id=this.contextPhotoId;this.closeMenu();if(id&&this.controller.getPhotos().some(photo=>photo.id===id))this.controller.exportPhotos([id],this.opener);});
      this.menu.addEventListener('keydown',event=>{
        const buttons=[...this.menu.querySelectorAll('button')],at=buttons.indexOf(document.activeElement);
        if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();buttons[event.key==='Home'?0:event.key==='End'?buttons.length-1:(at+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();}
        if(event.key==='Escape'){event.preventDefault();this.closeMenu();this.opener?.focus({preventScroll:true});}
      });
      host.addEventListener('contextmenu',event=>{event.preventDefault();this.openMenu(event.target,event.clientX,event.clientY);});
      host.addEventListener('keydown',event=>{if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){event.preventDefault();const r=event.target.getBoundingClientRect();this.openMenu(event.target,r.left,r.bottom);}});
      host.addEventListener('scroll',()=>this.closeMenu(),{passive:true});
      root.addEventListener('resize',()=>this.closeMenu());
      for(const sample of host.querySelectorAll('.sample'))this.attach(sample);
      this.createCollectionDialog();
      globalThis.JSPEi18n?.ready?.then(() => this.refreshI18n());
      globalThis.JSPEi18n?.onChange?.(() => this.refreshI18n());
    }
    refreshI18n() {
      this.menu.setAttribute('aria-label',t('filmstrip.menu.aria', null, '선택 사진 작업'));
      for(const el of [this.menu,this.dialog])globalThis.JSPEi18n?.applyDOM?.(el);
      for(const sample of this.host.querySelectorAll('.sample')){
        const checkbox=sample.parentElement.querySelector('.filmstrip-photo-check');
        if(checkbox)checkbox.setAttribute('aria-label',t('filmstrip.check.aria', { label: sample.dataset.label }, '{label} 일괄 작업 선택'));
      }
      this.syncOutside();
      this.refreshMenu();
      const ids=this.collectionIds,createNew=this.createNew;
      this.dialog.querySelector('.batch-collection-target').parentElement.firstChild.data=t('filmstrip.target.label', null, '컬렉션');
      this.dialog.querySelector('.batch-collection-name-label').firstChild.data=t('filmstrip.newName.label', null, '새 컬렉션 이름');
      if(ids){
        this.dialog.querySelector('h2').textContent=createNew?t('filmstrip.newCollection.heading', null, '새 컬렉션'):t('filmstrip.addCollection.heading', null, '컬렉션에 추가');
        this.dialog.querySelector('[type=submit]').textContent=createNew?t('filmstrip.create.label', null, '만들기'):t('filmstrip.submit.label', null, '추가');
        const create=this.dialog.querySelector('option[value="new"]');
        if(create)create.textContent=t('filmstrip.collection.new', null, '새 컬렉션…');
        this.dialog.querySelector('.collection-target-count').textContent=t('filmstrip.collection.count', { count: ids.length }, '선택한 사진 {count}장');
      }
      V5Library.refreshI18n();
    }
    ids(){const known=new Set(this.controller.getPhotos().map(photo=>photo.id));return [...this.selected].filter(id=>known.has(id));}
    attach(sample) {
      if(sample.parentElement.classList.contains('filmstrip-item'))return;
      const item=document.createElement('div');item.className='filmstrip-item';item.dataset.photoKey=sample.dataset.photoKey;item.hidden=sample.hidden;sample.before(item);item.append(sample);
      const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.className='filmstrip-photo-check';checkbox.setAttribute('aria-label',t('filmstrip.check.aria', { label: sample.dataset.label }, '{label} 일괄 작업 선택'));checkbox.checked=this.selected.has(sample.dataset.photoKey);
      checkbox.addEventListener('change',()=>{if(checkbox.checked)this.selected.add(sample.dataset.photoKey);else this.selected.delete(sample.dataset.photoKey);item.dataset.batchSelected=String(checkbox.checked);});
      const corner=document.createElement('label');corner.className='check-corner';
      corner.onclick=e=>e.stopPropagation();corner.append(checkbox);item.append(corner);
      checkbox.addEventListener('change',()=>this.syncOutside());
      item.dataset.batchSelected=String(checkbox.checked);
    }
    syncOutside(){
      const outside=[...this.host.querySelectorAll('.filmstrip-item[hidden]')].filter(el=>this.selected.has(el.dataset.photoKey));
      if(!this.chip){
        this.chip=V5Workshop.button('',null,'outside-checks');
        this.host.parentElement.querySelector('.filmstrip-source-bar')?.append(this.chip);
      }
      this.chip.hidden=!outside.length;this.chip.textContent=t('filmstrip.outside.label', { count: outside.length }, '범위 밖 체크 {count}장 해제');
      this.chip.onclick=()=>{
        const toggle=checked=>{
          for(const item of outside){
            const box=item.querySelector('input');
            if(item.isConnected&&box.checked!==checked){box.checked=checked;box.dispatchEvent(new Event('change'));}
          }
        };
        toggle(false);V5Workshop.toast(t('filmstrip.outside.toast', null, '범위 밖 체크 해제'),t('filmstrip.outside.undo', null, '되돌리기'),()=>toggle(true));
      };
    }
    closeMenu(){if(this.menu.matches(':popover-open'))this.menu.hidePopover();}
    refreshMenu(){
      const photo=this.controller.getPhotos().find(p=>p.id===this.contextPhotoId),count=this.ids().length;
      this.menu.querySelector('.current-photo').textContent=t('filmstrip.current.label', { filename: photo?.filename || t('filmstrip.current.empty', null, '없음') }, '현재 사진 ({filename})');
      this.menu.querySelector('.filmstrip-selection-summary').textContent=t('filmstrip.selection.count', { count }, '체크된 사진 ({count}장)');
      for(const b of this.menu.querySelectorAll('button'))b.disabled=['copy','export-photo'].includes(b.dataset.batchAction)?!photo:!count;
    }
    openMenu(target,x,y) {
      if(target.closest('.filmstrip-load-more'))return;
      const item=target.closest('.filmstrip-item');this.opener=item?.querySelector('.sample')||this.host;
      this.contextPhotoId=item?.dataset.photoKey||null;
      this.refreshMenu();




      this.menu.showPopover();const r=this.menu.getBoundingClientRect();
      this.menu.style.left=`${Math.max(8,Math.min(x,root.innerWidth-r.width-8))}px`;this.menu.style.top=`${Math.max(8,Math.min(y,root.innerHeight-r.height-8))}px`;
      this.menu.querySelector('button:not(:disabled)')?.focus({preventScroll:true});
    }
    createCollectionDialog() {
      this.dialog=document.createElement('dialog');this.dialog.className='filmstrip-collection-dialog';this.dialog.setAttribute('aria-labelledby','filmstrip-collection-title');
      this.dialog.innerHTML=`<form><header><h2 id="filmstrip-collection-title">${escapeUI(t('filmstrip.collection.heading', null, '컬렉션에 추가'))}</h2><button type="button" class="collection-close" data-i18n-aria="filmstrip.collectionClose.aria" aria-label="${escapeUI(t('filmstrip.collectionClose.aria', null, '컬렉션 추가 닫기'))}">×</button></header><p class="collection-target-count"></p><p data-i18n="filmstrip.collection.note">${escapeUI(t('filmstrip.collection.note', null, '이 브라우저의 카탈로그에 저장합니다.'))}</p><label>${escapeUI(t('filmstrip.target.label', null, '컬렉션'))}<select class="batch-collection-target" data-i18n-aria="filmstrip.target.aria" aria-label="${escapeUI(t('filmstrip.target.aria', null, '추가할 컬렉션'))}"></select></label><label class="batch-collection-name-label">${escapeUI(t('filmstrip.newName.label', null, '새 컬렉션 이름'))}<input class="batch-collection-name" data-i18n-aria="filmstrip.newName.aria" aria-label="${escapeUI(t('filmstrip.newName.aria', null, '새 컬렉션 이름'))}" maxlength="100"></label><p class="collection-add-error" role="alert" hidden></p><footer><button type="button" class="collection-cancel" data-i18n="filmstrip.cancel.label">${escapeUI(t('filmstrip.cancel.label', null, '취소'))}</button><button type="submit">${escapeUI(t('filmstrip.add.label', null, '추가'))}</button></footer></form>`;
      document.body.append(this.dialog);
      const select=this.dialog.querySelector('select'),name=this.dialog.querySelector('input');
      select.addEventListener('change',()=>{this.dialog.querySelector('.batch-collection-name-label').hidden=select.value!=='new';name.required=select.value==='new';if(name.required)name.focus();});
      for(const button of this.dialog.querySelectorAll('.collection-close,.collection-cancel'))button.addEventListener('click',()=>this.dialog.close());
      this.dialog.addEventListener('close',()=>this.opener?.focus({preventScroll:true}));
      this.dialog.querySelector('form').addEventListener('submit',async event=>{
        event.preventDefault();const error=this.dialog.querySelector('.collection-add-error');error.hidden=true;
        if(select.value==='new'&&!name.value.trim()){error.textContent=t('filmstrip.collection.required', null, '컬렉션 이름을 입력하세요.');error.hidden=false;name.focus();return;}
        try{await this.controller.addToCollection(this.collectionIds,select.value==='new'?null:select.value,name.value.trim());this.dialog.close();}
        catch(reason){error.textContent=reason.message||t('filmstrip.collection.error', null, '컬렉션에 추가하지 못했습니다.');error.hidden=false;}
      });
    }
    openCollection(ids,createNew=false) {
      if(!ids.length&&!createNew)return;
      this.collectionIds=[...ids];this.createNew=createNew;
      this.dialog.querySelector('h2').textContent=createNew?t('filmstrip.newCollection.heading', null, '새 컬렉션'):t('filmstrip.addCollection.heading', null, '컬렉션에 추가');
      this.dialog.querySelector('[type=submit]').textContent=createNew?t('filmstrip.create.label', null, '만들기'):t('filmstrip.submit.label', null, '추가');
      const select=this.dialog.querySelector('select');select.replaceChildren();
      select.closest('label').hidden=createNew;
      for(const source of this.controller.getSources().filter(source=>source.type==='collection')){const option=document.createElement('option');option.value=source.id;option.textContent=source.name;select.append(option);}
      const create=document.createElement('option');create.value='new';create.textContent=t('filmstrip.collection.new', null, '새 컬렉션…');select.append(create);
      if(createNew)select.value='new';
      this.dialog.querySelector('.collection-target-count').textContent=t('filmstrip.collection.count', { count: ids.length }, '선택한 사진 {count}장');
      const name=this.dialog.querySelector('input');name.value='';name.required=select.value==='new';this.dialog.querySelector('.batch-collection-name-label').hidden=!name.required;this.dialog.querySelector('.collection-add-error').hidden=true;
      this.dialog.showModal();(name.required?name:select).focus();
    }
  }
  FilmstripActions.translate = t;
  root.FilmstripActions=FilmstripActions;
})(globalThis);

const V5Library=(()=>{
  const t = globalThis.FilmstripActions.translate;
  const {button,toast,dialog,node,deferred}=typeof V5Workshop==='undefined'?{}:V5Workshop;
  const lookup=id=>samplePhotos.find(p=>p.id===id);
  const copyName=photo=>v5Prefs.virtualCopySuffix.replace('{n}',photo.copyIndex);
  async function copy(id){
    try{
      await catalogReady;
      await catalogStore.queue;
      if(imageWork.has(id)){queueWorkSave(id);await flushWorkSaves();}
      const record=await catalogStore.createVirtualCopy(id);
      const tile=thumbnailManager.rows.get(record.assetId)?.node;
      if(!tile)throw Error(t('filmstrip.copy.error', null, '사본을 열려면 카탈로그를 다시 불러오세요.'));
      thumbnailManager.prioritize(record.assetId);
      tile.scrollIntoView({block:'nearest',inline:'nearest'});
      if(appShell.libraryDialog.open){
        appShell.showLibrarySource(appShell.libraryDialog.querySelector('.library-source-select').value);
        appShell.libraryVisible.find(e=>e.id===record.assetId)?.card?.scrollIntoView({block:'nearest'});
      }
      toast(t('filmstrip.copy.created', { name: copyName(record) }, '{name} 생성됨'),t('filmstrip.copy.open', null, '사본 열기'),()=>{
        appShell.libraryDialog.close();if(tile.hidden)selectLibrarySource('all');tile.click();
      });
    }catch(e){toast(e.message);}
  }
  let view,current;
  let refreshCompare, refreshToolbar;
  const marks={pass:'pass',reject:'fail',unmark:'unmarked'};
  async function mark(id,action){
    if(!id||!catalogStore.document)return;
    const change=Object.hasOwn(marks,action)?{review:marks[action]}:/^[0-5]$/.test(action)?{rating:Number(action)}:null;
    if(!change)return;
    try{await catalogStore.patch(id,change);paintMarks();}
    catch(e){toast(e.message);}
  }
  function paintMarks(){
    for(const el of view?.querySelectorAll('article')||[]){
      const state=catalogStore.get(el.dataset.id);
      el.dataset.current=String(current===el.dataset.id);
      el.querySelectorAll('[data-mark]').forEach(btn=>{
        const action=btn.dataset.mark;
        const on=marks[action]?state.review===marks[action]:+action<=state.rating;
        if(!marks[action])btn.textContent=on?'★':'☆';
        btn.setAttribute('aria-pressed',String(on));
      });
    }
  }
  function key(event,action,rating){
    const compareOpen=view?.open,shell=appShell;
    if(!compareOpen&&!shell.libraryDialog.open)return false;
    if(!compareOpen&&event.key==='Escape'){
      const menu=shell.libraryDialog.querySelector('.library-card-menu:popover-open');
      if(menu){menu.hidePopover();menu.origin.focus({preventScroll:true});}
      else shell.libraryDialog.close();
      return true;
    }
    if(!compareOpen&&action==='library'){shell.libraryDialog.close();return true;}
    if(!compareOpen&&shell.libraryBrowseMode!=='catalog')return false;
    const eligible=entry=>shell.librarySelected.has(entry.id);
    const id=compareOpen?current:shell.libraryVisible.find(entry=>entry.id===shell.libraryAnchor&&eligible(entry))?.id
      ??shell.libraryVisible.find(eligible)?.id;
    if(!compareOpen&&action==='compare'){compare();return true;}
    if(!compareOpen&&action==='copy'&&id){copy(id);return true;}
    if(id&&(rating!==null||Object.hasOwn(marks,action))){mark(id,rating??action);return true;}
    return false;
  }
  function compare(){
    if(view?.open)return;
    const shell=appShell,inLibrary=shell.libraryDialog.open;
    const visible=inLibrary?shell.libraryVisible.map(e=>e.id):[...filmstrip.querySelectorAll('.sample:not([hidden])')].map(e=>e.dataset.photoKey);
    let ids=visible.filter(id=>inLibrary?shell.librarySelected.has(id):filmstripActions.selected.has(id));
    const checked=ids.length;
    if(ids.length<2){
      const start=Math.max(0,visible.indexOf(ids[0]||selectedSample?.dataset.photoKey));
      ids=[...new Set([...ids,...visible.slice(start),...visible])];
    }
    ids=ids.filter(lookup).slice(0,4);
    if(ids.length<2){toast(t('filmstrip.compare.minimum', null, '비교할 사진을 두 장 이상 선택하세요.'));return;}
    current=ids[0];view=dialog('multi-compare',t('filmstrip.compare.aria', null, '동기화 다중 비교'));
    const header=node('header','',t('filmstrip.compare.heading', null, '다중 비교')),grid=node('div','compare-grid'),status=node('output');
    let zoom=1,x=0,y=0,drag;
    function update(){
      const edge=(zoom-1)*50;
      x=Math.max(-edge,Math.min(edge,x));y=Math.max(-edge,Math.min(edge,y));
      grid.style.setProperty('--transform','translate('+x+'%,'+y+'%) scale('+zoom+')');
      status.value=Math.round(zoom*100)+'%';
    }
    const scale=factor=>{zoom=Math.max(1,Math.min(12,zoom*factor));update();};
    if(checked===1)header.append(node('small','',t('filmstrip.compare.filled', { count: ids.length-1 }, '체크 1장 + 인접 {count}장 자동 채움')));
    header.append(status,button('−',()=>scale(.8)),button('＋',()=>scale(1.25)),button(t('filmstrip.fit.label', null, '맞춤'),()=>scale(0)),button(t('filmstrip.close.label', null, '닫기'),()=>view.close()));
    view.append(header,grid);
    for(const id of ids){
      const photo=lookup(id),cell=node('article'),viewport=node('div','compare-photo'),img=node('img'),tools=node('footer');
      cell.dataset.id=id;
      img.draggable=false;img.alt=photo.filename;
      const row=thumbnailManager.rows.get(id);
      // Keep the active RAW source and edit generation intact. Prefer the graded
      // thumbnail for independent copies, then replace pending tiles on decode.
      const source=thumbnailWork(photo);
      const full=gallerySources.get(id)?.url||photo.url;
      if(!source&&full&&!photo.rawUrl)img.src=full;
      else if(row?.url)img.src=row.url;
      else if(photo.thumbnail||full)img.src=photo.thumbnail||full;
      if(row&&!row.url){
        const loaded=()=>{if(row.url&&img.isConnected)img.src=row.url;};
        row.img.addEventListener('load',loaded);
        view.addEventListener('close',()=>row.img.removeEventListener('load',loaded),{once:true});
        thumbnailManager.queue.request(id,{priority:100});
      }
      viewport.append(img);
      cell.onpointerdown=()=>{current=id;paintMarks();};
      viewport.onpointerdown=e=>{viewport.setPointerCapture(e.pointerId);drag={clientX:e.clientX,clientY:e.clientY,x,y};};
      viewport.onlostpointercapture=()=>drag=null;
      viewport.onpointermove=e=>{
        if(!drag||!viewport.hasPointerCapture(e.pointerId))return;
        x=drag.x+100*(e.clientX-drag.clientX)/viewport.clientWidth;
        y=drag.y+100*(e.clientY-drag.clientY)/viewport.clientHeight;update();
      };
      viewport.onwheel=e=>{e.preventDefault();scale(Math.exp(-e.deltaY*.002));};
      for(const action of ['1','2','3','4','5','pass','reject','unmark']){
        const b=button(({pass:'P',reject:'X',unmark:'U'})[action]||'☆',()=>{current=id;mark(id,action);});
        b.dataset.mark=action;b.title=({pass:t('filmstrip.pass.title', null, 'pass'),reject:t('filmstrip.reject.title', null, 'fail'),unmark:t('filmstrip.unmark.title', null, 'unmarked')})[action]||t('filmstrip.rating.title', { count: Number(action) }, '{count}점');tools.append(b);
      }
      cell.append(node('span','',photo.filename+(photo.isVirtualCopy?' · '+copyName(photo):'')),viewport,tools);grid.append(cell);
    }
    refreshCompare=()=>{
      if(!view?.open)return;
      view.setAttribute('aria-label',t('filmstrip.compare.aria', null, '동기화 다중 비교'));
      header.firstChild.data=t('filmstrip.compare.heading', null, '다중 비교');
      if(checked===1)header.querySelector('small').textContent=t('filmstrip.compare.filled', { count: ids.length-1 }, '체크 1장 + 인접 {count}장 자동 채움');
      header.lastChild.previousSibling.textContent=t('filmstrip.fit.label', null, '맞춤');
      header.lastChild.textContent=t('filmstrip.close.label', null, '닫기');
      for(const b of grid.querySelectorAll('[data-mark]')){
        const action=b.dataset.mark;
        b.title=({pass:t('filmstrip.pass.title', null, 'pass'),reject:t('filmstrip.reject.title', null, 'fail'),unmark:t('filmstrip.unmark.title', null, 'unmarked')})[action]||t('filmstrip.rating.title', { count: Number(action) }, '{count}점');
      }
    };
    view.addEventListener('close',()=>{refreshCompare=null;},{once:true});
    update();paintMarks();view.showModal();
  }
  function mount(){
    const toolbar=appShell.libraryDialog.querySelector('.library-file-toolbar');
    appShell.libraryDialog.addEventListener('close',()=>{
      for(const menu of appShell.libraryDialog.querySelectorAll('.library-card-menu'))menu.remove();
    });
    const compareButton=button('',compare);
    const cullButton=button(t('filmstrip.cull.label', null, 'AI 선별'),()=>{
      if(globalThis.JspeAIWorkspaceUI?.openCullingDialog)globalThis.JspeAIWorkspaceUI.openCullingDialog(cullButton);
      else toast(V5Workshop.deferredTitle());
    });
    cullButton.dataset.aiAction='cull';
    toolbar.append(compareButton,cullButton);
    refreshToolbar=()=>{
      compareButton.textContent=t('filmstrip.compare.label', null, '다중 비교');
      cullButton.textContent=t('filmstrip.cull.label', null, 'AI 선별');
    };
    refreshToolbar();
    appShell.libraryDialog.querySelector('.library-file-grid').addEventListener('contextmenu',event=>{
      const card=event.target.closest('[data-catalog-photo-id]');if(!card)return;
      event.preventDefault();
      const menu=node('div','v5-menu');menu.popover='auto';
      menu.append(button(t('filmstrip.cardCopy.label', null, '가상 사본 만들기'),()=>{menu.hidePopover();copy(card.dataset.catalogPhotoId);}));
      menu.ontoggle=()=>{if(!menu.matches(':popover-open'))menu.remove();};
      menu.classList.add('library-card-menu');menu.origin=card;
      appShell.libraryDialog.append(menu);V5Workshop.popover(card,menu);
    });
    filmstripActions.syncOutside();
  }
  return {refreshI18n(){refreshToolbar?.();refreshCompare?.();},copy,copyName,key,mark,compare,mount};
})();
