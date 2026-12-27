(function(root) {
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const escapeUI = text => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const libraryColors = {
    get red(){return t('library.color.red', null, '빨강');},
    get yellow(){return t('library.color.yellow', null, '노랑');},
    get green(){return t('library.color.green', null, '초록');},
    get blue(){return t('library.color.blue', null, '파랑');},
    get purple(){return t('library.color.purple', null, '보라');},
  };
  const filterColors = () => ({red: t('library.filterColor.red', null, '빨강'), yellow: t('library.filterColor.yellow', null, '노랑'), green: t('library.filterColor.green', null, '초록'), blue: t('library.filterColor.blue', null, '파랑'), purple: t('library.filterColor.purple', null, '보라')});
  const batchColors = () => ({red: t('library.batchColor.red', null, '빨강'), yellow: t('library.batchColor.yellow', null, '노랑'), green: t('library.batchColor.green', null, '초록'), blue: t('library.batchColor.blue', null, '파랑'), purple: t('library.batchColor.purple', null, '보라'), '': t('library.batchColor.clear', null, '해제')});
  const libraryNames = new Intl.Collator('ko',{numeric:true,sensitivity:'base'});
  // Text sharing a parent with an input, icon or link must keep its siblings.
  function bindInlineText(host, messages) {
    const walker = host.ownerDocument.createTreeWalker(host, 4);
    const bindings = [];
    for (let node; (node = walker.nextNode());) {
      const template = node.data;
      if (!template.includes('{{')) continue;
      bindings.push(() => {
        node.data = template.replace(/\{\{([\w.]+)\}\}/g, (token, key) => messages[key]?.() ?? token);
      });
    }
    const refresh = () => bindings.forEach(update => update());
    refresh();
    return refresh;
  }
  function libraryFileSize(bytes) {
    const mb=(bytes/1048576).toFixed(1);
    return bytes>0 && mb==='0.0' ? '< 0.1 MB' : mb+' MB';
  }
  function libraryFile(file) {
    const relative = file.webkitRelativePath || '';
    return {file,path:relative.slice(0,Math.max(0,relative.lastIndexOf('/')))};
  }
  async function libraryDrop(transfer) {
    // Capture every handle while the drag data store is still readable.
    const items = [...transfer.items].filter(item=>item.kind==='file').map(item=>({
      entry:item.webkitGetAsEntry?.(), file:item.getAsFile()
    }));
    if (!items.some(item=>item.entry)) return [...transfer.files].map(libraryFile);
    const files = [];
    async function visit(entry,path) {
      if (entry.isFile) {
        const file = await new Promise((resolve,reject)=>entry.file(resolve,reject));
        files.push({file,path});
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        for (;;) {
          const batch = await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));
          if (!batch.length) break;
          for (const child of batch) await visit(child,[path,entry.name].filter(Boolean).join('/'));
        }
      }
    }
    for (const {entry,file} of items) {
      if (entry) await visit(entry,'');
      else if (file) files.push(libraryFile(file));
    }
    return files;
  }
  function openHomepage(page) {
    const updates = page === "updates";
    if (root.__TAURI__?.core?.invoke) {
      root.__TAURI__.core.invoke('desktop_open_homepage', {updates}).catch(error => console.error(error));
      return;
    }
    let target = '/';
    if (!location.pathname.startsWith('/editor/')) {
      target = 'https://jspe.app/';
      const value = root.JSPE_HOMEPAGE_URL;
      if (value && URL.canParse(value)) {
        const url = new URL(value);
        if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) target = url.href;
      }
    }
    if (updates) target = new URL('/updates.html', new URL(target, location.href)).href;
    root.open(target, '_blank', 'noopener,noreferrer');
  }
  function showReleaseHistory(page) {
    const content = page.querySelector('.about-history');
    if (content.childElementCount) return;
    const element = (tag, text) => {
      const el = page.ownerDocument.createElement(tag);
      if (text) el.textContent = text;
      return el;
    };
    const data = root.PhotoChangelog;
    if (!data || data.releases[0]?.label !== root.PhotoProductVersion?.label) {
      content.append(element('p', t('settings.history.error', null, '이 버전의 업데이트 이력을 불러오지 못했습니다.')));
      content.firstChild.dataset.i18n='settings.history.error';
      return;
    }
    for (const [name, version] of Object.entries(data.components))
      page.querySelector('.about-components').append(element('span', name + ' ' + version));
    const {releases} = data;
    const jump = element('select');
    jump.setAttribute('aria-label', t('settings.jump.aria', null, '버전 바로가기'));
    jump.add(new Option(t('settings.jump.placeholder', null, '버전 선택'), ''));
    const details = element('details');
    details.open = true;
    details.append(element('summary', t('settings.history.summary', { count: releases.length, latest: releases[0].version, oldest: releases.at(-1).version }, '업데이트 이력 {count}개 (v{latest} ~ v{oldest})')));
    const viewport = element('div');
    viewport.className = 'about-releases';
    viewport.tabIndex = 0;
    viewport.setAttribute('role', 'region');
    viewport.setAttribute('aria-label', t('settings.history.aria', null, '업데이트 이력'));
    for (const {version, title, date, intro, sections} of releases) {
      jump.add(new Option('v' + version, version));
      const entry = element('article');
      entry.append(element('h3', 'v' + version + ' : ' + title), element('small', date));
      if (intro) entry.append(element('p', intro));
      for (const {title, items} of sections) {
        if (title) entry.append(element('h4', title));
        const list = element('ul');
        for (const item of items) {
          const li = element('li');
          item.split(/(\*\*[^*]+\*\*)/).forEach((part, i) =>
            li.append(i % 2 ? element('strong', part.slice(2, -2)) : part));
          list.append(li);
        }
        entry.append(list);
      }
      viewport.append(entry);
    }
    details.append(viewport);
    jump.onchange = () => {
      if (!jump.value) return;
      details.open = true;
      const entry = viewport.children[jump.selectedIndex - 1];
      viewport.scrollTop = entry.offsetTop;
      viewport.focus({preventScroll:true});
      jump.value = '';
    };
    content.append(jump, details);
    content.refreshI18n=()=>{
      jump.setAttribute('aria-label', t('settings.jump.aria', null, '버전 바로가기'));
      jump.options[0].textContent=t('settings.jump.placeholder', null, '버전 선택');
      details.querySelector('summary').textContent=t('settings.history.summary', { count: releases.length, latest: releases[0].version, oldest: releases.at(-1).version }, '업데이트 이력 {count}개 (v{latest} ~ v{oldest})');
      viewport.setAttribute('aria-label', t('settings.history.aria', null, '업데이트 이력'));
    };
  }
  class AppShell {
    constructor(main, controller, windows = root.PanelWindowManager.forDocument(main.ownerDocument)) {
      this.controller = controller; this.windows = windows; this.menus = new Map();
      this.bar = document.createElement('header'); this.bar.className = 'app-menu-bar'; this.bar.setAttribute('role', 'menubar'); this.bar.setAttribute('aria-label', t('menu.bar.aria', null, '앱 메뉴'));
      const home = document.createElement('button');
      home.type = 'button';
      home.dataset.homeLink = '';
      home.setAttribute('role', 'menuitem');
      home.setAttribute('aria-label', t('menu.brand.aria', null, 'JS Photo Editor 홈페이지'));
      home.title = t('menu.brand.title', null, 'JS Photo Editor 홈페이지');
      const mark = document.createElement('img');
      mark.className = 'app-brand-mark';
      mark.src = '/branding/js-photo-editor-final.svg';
      mark.alt = '';
      home.append(mark);
      home.addEventListener('click', openHomepage);
      this.bar.append(home);
      this.homepageItem = {get label(){return t('menu.home.label', null, '공식 홈페이지');},get aria(){return t('menu.home.aria', null, '공식 홈페이지');}, action:'open-homepage', run:openHomepage};
      const definitions = [
        ['file',() => t('menu.file.label', null, '파일'), [{get label(){return t('menu.quick.label', null, '빠른 내보내기');},get aria(){return t('menu.quick.aria', null, '빠른 내보내기');},exportView:'quick',photo:true},
          {get label(){return t('menu.export.label', null, '다음 설정으로 내보내기…');},get aria(){return t('menu.export.aria', null, '다음 설정으로 내보내기…');},exportView:'settings'},
          {get label(){return t('menu.manager.label', null, '내보내기 매니저…');},get aria(){return t('menu.manager.aria', null, '내보내기 매니저…');},exportView:'manager'},
          {get label(){return t('menu.dng.label', null, 'RAW (DNG)로 저장…');},get aria(){return t('menu.dng.aria', null, 'RAW (DNG)로 저장…');},exportView:'dng',photo:true},
          {separator:true},
          {get label(){return t('menu.importLut.label', null, 'LUT 불러오기…');},get aria(){return t('menu.importLut.aria', null, 'LUT 불러오기…');},command:'importLut',photo:true},
          {get label(){return t('menu.exportLut.label', null, '작업 LUT 내보내기…');},get aria(){return t('menu.exportLut.aria', null, '작업 LUT 내보내기…');},command:'exportLut',photo:true}]],
        ['view',() => t('menu.view.label', null, '보기'), [{get label(){return t('menu.fit.label', null, '전체 맞춤');},get aria(){return t('menu.fit.aria', null, '전체 맞춤');},command:'fit',photo:true},
          {separator:true},
          {get label(){return t('menu.left.label', null, '왼쪽 패널');},get aria(){return t('menu.left.aria', null, '왼쪽 패널');},command:'toggleLeft',check:'leftVisible',available:'leftAvailable'},
          {get label(){return t('menu.right.label', null, '오른쪽 패널');},get aria(){return t('menu.right.aria', null, '오른쪽 패널');},command:'toggleRight',check:'rightVisible',available:'rightAvailable'},
          {get label(){return t('menu.grading.label', null, '컬러 그레이딩 창 분리 / 복귀');},get aria(){return t('menu.grading.aria', null, '컬러 그레이딩 창 분리 / 복귀');},command:'grading'},
          {get label(){return t('menu.bottom.label', null, '하단 작업창');},get aria(){return t('menu.bottom.aria', null, '하단 작업창');},command:'toggleBottom',check:'bottomVisible',available:'bottomAvailable'},
          {separator:true},
          {get label(){return t('menu.hdr.label', null, 'HDR 모드');},get aria(){return t('menu.hdr.aria', null, 'HDR 모드');},command:'toggleHdrTools',check:'hdrTools',available:'curveViewAvailable'},
          {get label(){return t('menu.hdrSettings.label', null, 'HDR 설정…');},get aria(){return t('menu.hdrSettings.aria', null, 'HDR 설정…');},page:'hdr-tools'},
          {separator:true},
          {get label(){return t('menu.display.label', null, '화면 색역 조정…');},get aria(){return t('menu.display.aria', null, '화면 색역 조정…');},page:'display'}]],
        ['info',() => t('menu.info.label', null, '정보'), [this.homepageItem,{get label(){return t('menu.support.label', null, '웹 지원 확인…');},get aria(){return t('menu.support.aria', null, '웹 지원 확인…');},run:opener=>this.controller.openWebSupport?.(opener)},
          {get label(){return t('menu.shortcuts.label', null, '조작 안내…');},get aria(){return t('menu.shortcuts.aria', null, '조작 안내…');},page:'shortcuts'},
          {get label(){return t('menu.about.label', null, '프로그램 정보…');},get aria(){return t('menu.about.aria', null, '프로그램 정보…');},page:'about'}]],
      ];
      definitions.splice(1,0,['edit',() => t('menu.edit.label', null, '편집'),[{get label(){return t('menu.undo.label', null, '설정 되돌리기');},get aria(){return t('menu.undo.aria', null, '설정 되돌리기');},command:'undoSettings',shortcut:'Ctrl+Z'},
          {separator:true},
          {get label(){return t('menu.style.label', null, '레퍼런스 스타일 가져오기 (영상·이미지)…');},get aria(){return t('menu.style.aria', null, '레퍼런스 스타일 가져오기 (영상·이미지)…');},command:'openStyleTransfer'}]]);
      for (const [key, label, items] of definitions) this.createMenu(key, label, items);
      const library = document.createElement('button'); library.type = 'button'; library.textContent = t('menu.library.label', null, '라이브러리'); library.className = 'app-menu-trigger'; library.setAttribute('role', 'menuitem'); library.setAttribute('aria-haspopup', 'dialog'); library.dataset.menu = 'library';
      library.addEventListener('click', () => this.openLibrary(library)); this.bar.append(library);
      this.workQueue=new root.PhotoWorkQueue();this.workQueueUI=new root.PhotoWorkQueueUI(this.workQueue,windows);
      const queueButton=document.createElement('button');queueButton.type='button';queueButton.textContent=t('menu.queue.label', null, '작업큐');queueButton.className='app-menu-trigger';queueButton.setAttribute('role','menuitem');queueButton.setAttribute('aria-haspopup','dialog');queueButton.dataset.menu='work-queue';queueButton.addEventListener('click',()=>this.workQueueUI.open(queueButton));this.bar.append(queueButton);
      const settings = document.createElement('button'); settings.type = 'button'; settings.textContent = t('menu.settings.label', null, '설정'); settings.className = 'app-menu-trigger'; settings.setAttribute('role', 'menuitem'); settings.setAttribute('aria-haspopup', 'dialog'); settings.dataset.appSettings = 'general';
      settings.addEventListener('click', () => this.openSettings('general', settings)); this.bar.append(settings);
      main.before(this.bar);
      this.topButtons = Array.from(this.bar.querySelectorAll(':scope > button')); this.topButtons.forEach((button, i) => button.tabIndex = i ? -1 : 0);
      this.bar.addEventListener('focusin', event => { if (this.topButtons.includes(event.target)) for (const button of this.topButtons) button.tabIndex = button === event.target ? 0 : -1; });
      this.bar.addEventListener('keydown', event => {
        const index = this.topButtons.indexOf(event.target); if (index < 0) return;
        if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
          event.preventDefault(); this.closeMenus();
          this.topButtons[event.key === 'Home' ? 0 : event.key === 'End' ? this.topButtons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + this.topButtons.length) % this.topButtons.length].focus();
        } else if (event.key === 'ArrowDown' && event.target.hasAttribute('popovertarget')) { event.preventDefault(); if (!this.menus.get(event.target.dataset.menu).menu.matches(':popover-open')) event.target.click(); }
      });
      this.createSettings();
      this.createLibrary();
      this.createSourceBar(main.querySelector('.filmstrip-dock'));
      if(root.PhotoExportUI)this.exportUI=new root.PhotoExportUI({
        workQueue:this.workQueue,
        openWorkQueue:()=>this.workQueueUI.open(queueButton),
        getPhotos:()=>this.controller.getPhotos(),
        thumbnail:id=>this.controller.stripThumbnail?.(id),
        getSelectedId:()=>document.querySelector('.sample[aria-pressed="true"]')?.dataset.photoKey,
        getVisibleIds:()=>Array.from(document.querySelectorAll('.filmstrip .sample:not([hidden])'),photo=>photo.dataset.photoKey),
        snapshotPhotos:ids=>this.controller.snapshotExport(ids),
        saveExportDefaults:patch=>{
          const prefs=this.controller.getPreferences();
          this.controller.savePreferences({...prefs,v5:{...prefs.v5,...patch}},{advancedColorScienceChanged:false});
          return this.controller.getPreferences().v5;
        },
        getProcessingModel:id=>this.controller.getProcessingModel?.(id),
        suspendRaw:()=>this.controller.suspendRawForExport(),
      });
      this.refreshMenuBar=()=>{
        this.bar.setAttribute('aria-label', t('menu.bar.aria', null, '앱 메뉴'));
        home.setAttribute('aria-label', t('menu.brand.aria', null, 'JS Photo Editor 홈페이지'));
        home.title = t('menu.brand.title', null, 'JS Photo Editor 홈페이지');
        library.textContent = t('menu.library.label', null, '라이브러리');
        queueButton.textContent=t('menu.queue.label', null, '작업큐');
        settings.textContent = t('menu.settings.label', null, '설정');
        for(const menu of this.menus.values())menu.refreshI18n();
      };
      globalThis.JSPEi18n?.ready?.then(() => this.refreshI18n());
      globalThis.JSPEi18n?.onChange?.(() => this.refreshI18n());
    }
    refreshI18n() {
      this.refreshMenuBar();
      this.dialogText();
      this.libraryDialogText();
      this.settingsEditor.refreshI18n();
      this.dialog.querySelector('.about-history').refreshI18n?.();
      const key=this.dialog.dataset.page;
      this.dialog.querySelector('.settings-cancel').textContent=key==='preedit'?t('settings.preedit.close', null, '닫기'):t('settings.footer.cancel', null, '취소');
      if(this.dialog.open){
        this.refreshStatus();
        this.refreshProcessingStatus();
        this.refreshBrightnessText?.();
        if(key==='performance'){this.settingsEditor.stats();root.dispatchEvent?.(new CustomEvent('jspe:settings-performance-opened'));}
      }
      this.sourceBar.setAttribute('aria-label',t('filmstrip.sourceBar.aria', null, '필름 스트립 표시 범위'));
      this.fillSources(this.sourceBar.querySelector('select'));
      this.syncSources();
      const colors=filterColors(),batch=batchColors();
      for(const option of this.libraryDialog.querySelectorAll('.library-color-filter option'))if(option.value)option.textContent=colors[option.value];
      for(const button of this.libraryDialog.querySelectorAll('[data-library-rating]')){
        const n=Number(button.dataset.libraryRating);
        button.setAttribute('aria-label',t('library.batchRating.aria', { count: n }, '별점 {count}점'));
      }
      for(const button of this.libraryDialog.querySelectorAll('[data-library-color]')){
        const name=batch[button.dataset.libraryColor];
        button.setAttribute('aria-label',t('library.batchColor.aria', { name }, '색상 라벨 {name}'));
        button.title=t('library.batchColor.title', { name }, '{name}');
      }
      this.localeRevision=(this.localeRevision||0)+1;
      if(this.libraryDialog.open){
        const find=this.libraryFind,grid=find('.library-file-grid'),top=grid.scrollTop;
        const source=find('.library-source-select'),value=source.value;
        this.refreshLibrarySources();
        source.value=value;
        this.markLibraryFolders();
        if(this.libraryBrowseMode==='external')this.refreshExternalOrigin?.();
        if(['drive','photos'].includes(this.libraryBrowseMode))this.refreshCloudOrigin?.();
        this.updateLibraryDestination();
        this.renderLibraryFiles();
        grid.scrollTop=top;
      }
    }
    enqueueLut({filename,snapshot,produce,unavailable,description}){
      const item={snapshot:{...snapshot,filename},state:'queued'},job=this.workQueue.add('lut-export',null,[item],t('menu.lut.job', { filename }, 'LUT 추출 · {filename}'));job.description=description;
      if(unavailable||!produce){job.unavailable=unavailable||t('menu.lut.unavailable', null, 'LUT를 만들 수 없습니다.');item.state='unavailable';this.workQueue.notify(job);}
      else this.workQueue.runTask(job,produce,async(output,signal)=>{if(signal.aborted)throw new DOMException(t('menu.lut.cancelled', null, '작업을 취소했습니다.'),'AbortError');if(typeof output?.text!=='string'||!output.text.trim())throw Error(t('menu.lut.empty', null, 'LUT 생성 결과가 비어 있습니다.'));if(!root.PhotoExportEngine)throw Error(t('menu.lut.unconnected', null, '파일 내보내기 모듈이 아직 연결되지 않았습니다.'));root.PhotoExportEngine.download([{name:filename,bytes:new TextEncoder().encode(output.text),mime:'text/plain'}]);});
      this.workQueueUI.open();return job;
    }
    fillSources(select) {
      const active = select.matches('.library-source-select') && this.libraryDialog.open && select.value;
      select.replaceChildren();
      for (const type of ['all','collection','folder']) {
        const group = document.createElement('optgroup'); group.label = {all:t('filmstrip.group.library', null, '라이브러리'),collection:t('filmstrip.group.collection', null, '컬렉션'),folder:t('filmstrip.group.folder', null, '폴더')}[type];
        for (const source of this.controller.getSources().filter(source => source.type === type)) {
          const option = document.createElement('option'); option.value = source.id; option.textContent = t('filmstrip.source.count', { name: source.name, count: source.photoIds.length }, '{name} · {count}장'); group.append(option);
        }
        if (group.children.length) select.append(group);
      }
      select.value = active || this.controller.getSelectedSource();
    }
    createSourceBar(dock) {
      this.sourceBar = document.createElement('div'); this.sourceBar.className = 'filmstrip-source-bar'; this.sourceBar.setAttribute('role','group'); this.sourceBar.setAttribute('aria-label',t('filmstrip.sourceBar.aria', null, '필름 스트립 표시 범위'));
      this.sourceBar.innerHTML = `<select data-i18n-aria="filmstrip.sources.aria" aria-label="${escapeUI(t('filmstrip.sources.aria', null, '필름 스트립 컬렉션·폴더'))}"></select><span class="filmstrip-source-count" aria-live="polite"></span><button type="button" data-i18n-aria="filmstrip.manage.aria" aria-label="${escapeUI(t('filmstrip.manage.aria', null, '표시 범위 라이브러리 관리'))}" data-i18n="filmstrip.manage.label">${escapeUI(t('filmstrip.manage.label', null, '라이브러리 관리'))}</button>`;
      dock.prepend(this.sourceBar); this.fillSources(this.sourceBar.querySelector('select'));
      this.sourceBar.querySelector('select').addEventListener('change', event => this.controller.selectSource(event.target.value));
      this.sourceBar.querySelector('button').addEventListener('click', event => this.openLibrary(event.currentTarget));
      this.syncSources();
    }
    syncSources() {
      const id = this.controller.getSelectedSource(), source = this.controller.getSources().find(item => item.id === id);
      this.sourceBar.querySelector('select').value = id;
      if (!this.libraryDialog.open) this.libraryDialog.querySelector('.library-source-select').value = id;
      const count=this.controller.filteredCount?.();
      const select=this.sourceBar.querySelector('select');
      select.querySelector('[data-subset]')?.remove();
      if(count!=null){
        const option=new Option(t('filmstrip.filter.count', { name: source.name, count }, '{name} · 필터 {count}장'),'',true,true);
        option.dataset.subset='';option.disabled=true;select.prepend(option);select.value='';
      }
      this.sourceBar.querySelector('.filmstrip-source-count').textContent = count==null?t('filmstrip.source.total', { count: source.photoIds.length }, '{count}장'):t('filmstrip.source.filtered', { visible: count, count: source.photoIds.length }, '필터 {visible}/{count}장');
    }
    createLibrary() {
      this.libraryDialog = document.createElement('dialog'); this.libraryDialog.className = 'library-manager'; this.libraryDialog.setAttribute('aria-labelledby','library-manager-title');
      this.libraryDialog.innerHTML = `<header class="settings-heading"><h1 id="library-manager-title" data-i18n="library.dialog.heading">${escapeUI(t('library.dialog.heading', null, '라이브러리'))}</h1><p class="library-manager-summary"></p>
        <div class="library-direct">
          <button type="button" data-library-direct="files" data-i18n="library.directFiles.label">${escapeUI(t('library.directFiles.label', null, '사진 바로 가져오기'))}</button>
          <button type="button" data-library-direct="folder" data-i18n="library.directFolder.label">${escapeUI(t('library.directFolder.label', null, '폴더 바로 가져오기'))}</button>

        </div><button type="button" class="settings-close" data-i18n-aria="library.close.aria" aria-label="${escapeUI(t('library.close.aria', null, '라이브러리 관리자 닫기'))}"><svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="m3 3 8 8m0-8-8 8"/></svg></button></header>
        <div class="library-manager-body">
          <aside class="library-origins" data-i18n-aria="library.origins.aria" aria-label="${escapeUI(t('library.origins.aria', null, '사진 출처'))}">
            <section><h2 data-i18n="library.catalog.heading">${escapeUI(t('library.catalog.heading', null, '카탈로그'))}</h2>
              <nav class="library-folder-list" data-i18n-aria="library.folders.aria" aria-label="${escapeUI(t('library.folders.aria', null, '라이브러리 폴더'))}"></nav>
              <button type="button" class="library-restore" hidden></button>
              <button type="button" data-library-direct="lightroom" data-library-lightroom data-i18n="library.lightroom.label">${escapeUI(t('library.lightroom.label', null, 'Lightroom 카탈로그 가져오기…'))}</button>
            </section>
            <section><h2 data-i18n="library.devices.heading">${escapeUI(t('library.devices.heading', null, 'SD 카드 · 이동식 장치'))}</h2>
              <div class="library-devices"></div>
              <button type="button" data-library-browse="sd">{{library.sd.label}} <span class="library-dcim-count" hidden></span></button>
              <button type="button" class="library-refresh-devices" data-i18n="library.refreshDevices.label">${escapeUI(t('library.refreshDevices.label', null, '장치 새로고침'))}</button>
              <h3 data-i18n="library.external.heading">${escapeUI(t('library.external.heading', null, '외부 폴더 미리보기'))}</h3>
              <div class="library-browse-actions"><button type="button" data-library-browse="files" data-i18n="library.browseFiles.label">${escapeUI(t('library.browseFiles.label', null, '사진 파일…'))}</button><button type="button" data-library-browse="folder" data-i18n="library.browseFolder.label">${escapeUI(t('library.browseFolder.label', null, '폴더…'))}</button></div>
              <nav class="library-external-folders" data-i18n-aria="library.external.aria" aria-label="${escapeUI(t('library.external.aria', null, '선택한 원본 폴더'))}" hidden></nav>
            </section>
            <section><h2 data-i18n="library.cloud.heading">${escapeUI(t('library.cloud.heading', null, '클라우드 · Google'))}</h2>
              <button type="button" data-library-cloud="drive">{{library.drive.label}} <small></small></button>
              <button type="button" data-library-cloud="photos">{{library.photos.label}} <small></small></button>
              <button type="button" class="library-google-settings" data-i18n="library.googleSettings.label">${escapeUI(t('library.googleSettings.label', null, 'Google 연결 설정'))}</button>
            </section>
            <p class="library-local-note" data-i18n="library.local.note">${escapeUI(t('library.local.note', null, '목록과 편집 내용은 브라우저에 저장됩니다. 원본을 다시 연결하려면 같은 파일을 가져오세요.'))}</p>
          </aside>
          <section class="library-browser" data-i18n-aria="library.browser.aria" aria-label="${escapeUI(t('library.browser.aria', null, '라이브러리 사진 탐색'))}">
            <header class="library-browser-heading">
              <select class="library-source-select" data-i18n-aria="library.source.aria" aria-label="${escapeUI(t('library.source.aria', null, '라이브러리 표시 컬렉션·폴더'))}"></select>
              <span class="library-current-origin"></span>

              <div class="library-search-box"><input type="search" class="library-search" data-i18n-aria="library.search.aria" aria-label="${escapeUI(t('library.search.aria', null, '사진 파일 이름·태그 검색'))}" data-i18n-placeholder="library.search.placeholder" placeholder="${escapeUI(t('library.search.placeholder', null, '파일 이름·태그 검색'))}"><button type="button" class="library-clear" data-i18n-aria="library.clear.aria" aria-label="${escapeUI(t('library.clear.aria', null, '검색어 지우기'))}" hidden>×</button></div>
              <select class="library-sort" data-i18n-aria="library.sort.aria" aria-label="${escapeUI(t('library.sort.aria', null, '사진 정렬'))}">
                <option value="added" data-i18n="library.sort.added">${escapeUI(t('library.sort.added', null, '추가순'))}</option><option value="asc" data-i18n="library.sort.ascending">${escapeUI(t('library.sort.ascending', null, '이름순 A → Z'))}</option><option value="desc" data-i18n="library.sort.descending">${escapeUI(t('library.sort.descending', null, '이름순 Z → A'))}</option><option value="rating" data-i18n="library.sort.rating">${escapeUI(t('library.sort.rating', null, '별점 높은순'))}</option><option value="pass" data-i18n="library.sort.pass">${escapeUI(t('library.sort.pass', null, '채택 우선'))}</option>
              </select>
            </header>
            <p class="library-browser-error" role="status" hidden></p>
            <section class="library-google-setup" hidden>
              <h2 data-i18n="library.google.heading">${escapeUI(t('library.google.heading', null, 'Google 계정 연결'))}</h2>
              <p data-i18n="library.google.setup">${escapeUI(t('library.google.setup', null, 'Google Cloud에서 Drive API와 Photos Picker API를 켜고 웹 앱용 OAuth 클라이언트를 만드세요.'))}</p>
              <p data-i18n="library.google.origin">${escapeUI(t('library.google.origin', null, '승인된 JavaScript 원본 및 리디렉션 URI'))}</p><code></code>
              <p data-i18n="library.google.permissions">${escapeUI(t('library.google.permissions', null, '연결할 때 드라이브 파일 접근과 포토 선택을 허용하세요.'))}</p>
              <input type="text" class="library-google-id" autocomplete="off" data-i18n-aria="library.clientId.aria" aria-label="${escapeUI(t('library.clientId.aria', null, 'Google OAuth 클라이언트 ID'))}" data-i18n-placeholder="library.clientId.placeholder" placeholder="${escapeUI(t('library.clientId.placeholder', null, '클라이언트 ID · …apps.googleusercontent.com'))}">
              <button type="button" class="library-google-connect" data-i18n="library.connect.label">${escapeUI(t('library.connect.label', null, 'Google 계정 연결'))}</button>
              <button type="button" class="library-google-disconnect" data-i18n="library.disconnect.label">${escapeUI(t('library.disconnect.label', null, '연결 해제'))}</button>
            </section>
            <div class="library-cloud-nav" hidden>
              <nav class="library-breadcrumb" data-i18n-aria="library.breadcrumb.aria" aria-label="${escapeUI(t('library.breadcrumb.aria', null, 'Google 드라이브 경로'))}"></nav>
              <button type="button" class="library-photos-picker" data-i18n="library.photosPicker.label">${escapeUI(t('library.photosPicker.label', null, 'Google 포토에서 사진 선택'))}</button>
              <div class="library-cloud-folders"></div>
              <button type="button" class="library-cloud-more" hidden data-i18n="library.more.label">${escapeUI(t('library.more.label', null, '더 보기'))}</button>
            </div>
            <div class="library-filters" role="group" data-i18n-aria="library.filters.aria" aria-label="${escapeUI(t('library.filters.aria', null, '사진 필터'))}">
              <button type="button" data-library-filter="all" data-i18n="library.filter.all">${escapeUI(t('library.filter.all', null, '전체'))}</button>
              <button type="button" data-library-filter="pass" data-i18n="library.filter.pass">${escapeUI(t('library.filter.pass', null, '채택 P'))}</button>
              <button type="button" data-library-filter="fail" data-i18n="library.filter.fail">${escapeUI(t('library.filter.fail', null, '제외 X'))}</button>
              <select class="library-rating-filter" data-i18n-aria="library.ratingFilter.aria" aria-label="${escapeUI(t('library.ratingFilter.aria', null, '최소 별점'))}"><option value="0" data-i18n="library.ratingFilter.label">${escapeUI(t('library.ratingFilter.label', null, '별점'))}</option>${[1,2,3,4,5].map(n=>`<option value="${n}">★ ${n}+</option>`).join('')}</select>
              <select class="library-color-filter" data-i18n-aria="library.colorFilter.aria" aria-label="${escapeUI(t('library.colorFilter.aria', null, '색상 라벨 필터'))}"><option value="" data-i18n="library.colorFilter.label">${escapeUI(t('library.colorFilter.label', null, '색상 라벨'))}</option>${Object.entries(filterColors()).map(([key,name])=>`<option value="${key}">${escapeUI(name)}</option>`).join('')}</select>
              <button type="button" data-library-filter="raw">RAW</button>
              <button type="button" data-library-filter="edited" data-i18n="library.filter.edited">${escapeUI(t('library.filter.edited', null, '편집됨'))}</button>
              <button type="button" class="library-reset" data-i18n="library.reset.label">${escapeUI(t('library.reset.label', null, '필터 초기화'))}</button>
            </div>
            <div class="library-file-toolbar">
              <input type="checkbox" class="library-select-all" data-i18n-aria="library.selectAll.aria" aria-label="${escapeUI(t('library.selectAll.aria', null, '전체 선택'))}">
              <button type="button" class="library-select-visible" data-i18n="library.selectVisible.label">${escapeUI(t('library.selectVisible.label', null, '모두 선택'))}</button>
              <button type="button" class="library-deselect" data-i18n="library.deselect.label">${escapeUI(t('library.deselect.label', null, '선택 해제'))}</button>
              <button type="button" class="library-new-collection" data-i18n="library.newCollection.label">${escapeUI(t('library.newCollection.label', null, '새 컬렉션…'))}</button>
              <span class="library-visible-count" aria-live="polite"></span>
              <label class="library-size">{{library.zoom.small}}<input class="library-zoom" type="range" min="130" max="320" value="190" data-i18n-aria="library.zoom.aria" aria-label="${escapeUI(t('library.zoom.aria', null, '썸네일 크기'))}">{{library.zoom.large}}</label>
            </div>
            <div class="library-file-toolbar library-companions"><label><input type="checkbox" class="library-jpeg-thumbnails" checked> {{library.jpegThumbnails.label}}</label></div>
            <div class="library-batch" role="group" data-i18n-aria="library.batch.aria" aria-label="${escapeUI(t('library.batch.aria', null, '선택한 사진 일괄 작업'))}" hidden>
              <strong class="library-batch-count"></strong>
              <div>${[0,1,2,3,4,5].map(n=>`<button type="button" data-library-rating="${n}" aria-label="${escapeUI(t('library.batchRating.aria', { count: n }, '별점 {count}점'))}">★${n}</button>`).join('')}</div>
              <div><button type="button" data-library-review="pass" data-i18n="library.review.pass">${escapeUI(t('library.review.pass', null, '채택 P'))}</button><button type="button" data-library-review="fail" data-i18n="library.review.fail">${escapeUI(t('library.review.fail', null, '제외 X'))}</button><button type="button" data-library-review="unmarked" data-i18n="library.review.clear">${escapeUI(t('library.review.clear', null, '해제 U'))}</button></div>
              <div>${Object.entries(batchColors()).map(([key,name])=>`<button type="button" data-library-color="${key}" aria-label="${escapeUI(t('library.batchColor.aria', { name }, '색상 라벨 {name}'))}" title="${escapeUI(t('library.batchColor.title', { name }, '{name}'))}">${key?'●':'×'}</button>`).join('')}</div>
              <button type="button" class="library-remove" data-i18n="library.remove.label">${escapeUI(t('library.remove.label', null, '목록에서 제거'))}</button>
            </div>
            <div class="library-file-grid"></div>
            <div class="library-empty-files" hidden><strong></strong><p></p><button type="button"></button></div>
          </section>
          <aside class="library-destination" data-i18n-aria="library.destination.aria" aria-label="${escapeUI(t('library.destination.aria', null, '가져올 저장 위치'))}" hidden>
            <h2 data-i18n="library.import.heading">${escapeUI(t('library.import.heading', null, '가져오기'))}</h2>
            <select class="library-import-mode" data-i18n-aria="library.importMode.aria" aria-label="${escapeUI(t('library.importMode.aria', null, '가져오기 방식'))}"><option value="add" data-i18n="library.importMode.add">${escapeUI(t('library.importMode.add', null, '현재 위치에서 추가'))}</option><option value="copy" data-i18n="library.importMode.copy">${escapeUI(t('library.importMode.copy', null, '대상 폴더로 복사 후 추가'))}</option></select>
            <div class="library-copy-options" hidden>
              <button type="button" class="library-destination-choose" data-i18n="library.chooseFolder.label">${escapeUI(t('library.chooseFolder.label', null, '복사 저장 폴더 선택…'))}</button>
              <label class="library-subfolder-label">{{library.subfolder.label}}<input type="text" class="library-subfolder" data-i18n-placeholder="library.subfolder.placeholder" placeholder="${escapeUI(t('library.subfolder.placeholder', null, '선택 사항'))}"></label>
              <label><input type="checkbox" class="library-by-date" checked> {{library.byDate.label}}</label>
              <label><input type="checkbox" class="library-skip-duplicates" checked> {{library.skipDuplicates.label}}</label>
              <output class="library-target-path"></output>
            </div>
            <p class="library-source-policy"></p>
            <button type="button" class="library-import-submit" data-i18n="library.import.label">${escapeUI(t('library.import.label', null, '가져오기'))}</button>
            <progress class="library-progress" hidden></progress>
          </aside>
        </div><footer class="settings-footer library-import-footer"><span class="library-selection-summary" aria-live="polite"></span><span class="library-help" data-i18n="library.help.note">${escapeUI(t('library.help.note', null, '사진·폴더를 끌어 놓아 가져오기　·　Ctrl/⌘로 추가 선택　·　Shift로 범위 선택　·　두 번 클릭하여 편집'))}</span><button type="button" class="library-manager-close" data-i18n="library.return.label">${escapeUI(t('library.return.label', null, '편집 화면으로'))}</button><button type="button" class="library-source-apply" data-i18n="library.sourceApply.label">${escapeUI(t('library.sourceApply.label', null, '필름 스트립에 표시'))}</button><button type="button" class="library-raw-open" disabled>${escapeUI(t('library.openRaw.label', null, '선택 RAW 편집'))}</button><button type="button" class="library-cloud-open" hidden data-i18n="library.cloudOpen.label">${escapeUI(t('library.cloudOpen.label', null, '편집기로 열기'))}</button><button type="button" class="library-cloud-import" hidden data-i18n="library.cloudImport.label">${escapeUI(t('library.cloudImport.label', null, '라이브러리에 가져오기'))}</button></footer>
        <div class="library-drop" hidden data-i18n="library.drop.label">${escapeUI(t('library.drop.label', null, '여기에 사진·폴더를 놓아 바로 가져오기'))}</div>
        <div class="library-toast" role="status" hidden></div>
        <input type="file" multiple class="library-direct-files" accept=".jpg,.jpeg,.png,.webp,.bmp,.gif,.avif,.arw,.cr2,.cr3,.nef,.nrw,.raf,.orf,.rw2,.dng,.pef,.srw,.raw,.3fr,.fff,.iiq,.rwl,.kdc,.mos" hidden>
        <input type="file" multiple webkitdirectory class="library-direct-folder" hidden>
        <input type="file" class="library-files-input" multiple accept="image/*,.arw,.cr2,.cr3,.nef,.nrw,.raf,.orf,.rw2,.dng,.pef,.srw,.raw,.3fr,.fff,.iiq,.rwl,.kdc,.mos" hidden><input type="file" class="library-folder-input" multiple webkitdirectory hidden><input type="file" class="library-sd-input" multiple webkitdirectory hidden>`;
      this.libraryDialogText = bindInlineText(this.libraryDialog, {
        'library.sd.label': () => t('library.sd.label', null, 'SD 카드 열기…'),
        'library.drive.label': () => t('library.drive.label', null, 'Google 드라이브'),
        'library.photos.label': () => t('library.photos.label', null, 'Google 포토'),
        'library.zoom.small': () => t('library.zoom.small', null, '작게'),
        'library.zoom.large': () => t('library.zoom.large', null, '크게'),
        'library.jpegThumbnails.label': () => t('library.jpegThumbnails.label', null, '같은 폴더·파일명의 JPG를 RAW 썸네일로 사용'),
        'library.subfolder.label': () => t('library.subfolder.label', null, '하위 폴더'),
        'library.byDate.label': () => t('library.byDate.label', null, '수정일별 폴더 (YYYY-MM-DD · UTC)'),
        'library.skipDuplicates.label': () => t('library.skipDuplicates.label', null, '이름과 크기가 같은 파일 건너뛰기')
      });
      this.windows.registerToolWindow('library',this.libraryDialog,{fillViewport:true});
      if (root.LightroomImportUI && this.controller.lightroom) this.lightroomUI=new root.LightroomImportUI(this.controller.lightroom,this.windows);
      this.sd=this.controller.sdCard;
      this.google=this.controller.googleDrive;
      this.libraryEntries = []; this.libraryVisible = []; this.librarySelected = new Set(); this.libraryObjectURLs = [];
      const find = selector => this.libraryDialog.querySelector(selector);
      this.bindLibraryTools(find);
      this.bindLibrarySources(find);
      find('.library-source-select').addEventListener('change', event => this.showLibrarySource(event.target.value));
      find('.library-raw-open').addEventListener('click', async () => {
        const entries=this.libraryVisible.filter(entry=>this.librarySelected.has(entry.id)&&entry.file&&root.RawImport.isRaw(entry.filename));
        if(!entries.length || this.rawBusy)return;
        this.rawBusy=true; this.updateLibrarySelection();
        const status=find('.library-browser-error');status.hidden=false;status.textContent=t('library.raw.pending', null, '필름 스트립에 추가 중…');
        try { await this.controller.importRaws(entries, {jpegThumbnails:find('.library-jpeg-thumbnails').checked}); status.textContent=t('library.raw.opened', null, 'RAW 미리보기를 열었습니다. 이번 세션에만 유지됩니다.');this.libraryDialog.close(); }
        catch(error){status.textContent=t('library.raw.error', { message: error.message }, 'RAW를 열지 못했습니다: {message}');}
        finally {this.rawBusy=false;this.updateLibrarySelection();}
      });
      find('.library-search').addEventListener('input', () => this.renderLibraryFiles());
      find('.library-select-all').addEventListener('change', event => {
        for (const entry of this.libraryVisible) {
          if (event.target.checked) this.librarySelected.add(entry.id); else this.librarySelected.delete(entry.id);
        }
        this.updateLibrarySelection();
      });
      find('.library-import-mode').addEventListener('change', () => this.updateLibraryDestination());
      find('.library-subfolder').addEventListener('input', () => this.updateLibraryDestination());
      find('.library-by-date').onchange=()=>this.updateLibraryDestination();
      this.libraryDialog.querySelector('.library-source-apply').addEventListener('click', () => {
        if (this.libraryBrowseMode!=='catalog') return;
        const sort=find('.library-sort').value;
        const filtered=!!(this.libraryFilters.size||find('.library-rating-filter').selectedIndex||
          find('.library-color-filter').selectedIndex||find('.library-search').value.trim());
        this.controller.selectSource(find('.library-source-select').value,false,{
          sort,ids:filtered?new Set(this.libraryVisible.map(entry=>entry.id)):null
        });
        this.libraryDialog.close();
      });
      for (const button of this.libraryDialog.querySelectorAll('.settings-close, .library-manager-close')) button.addEventListener('click', () => this.libraryDialog.close());
      this.libraryDialog.addEventListener('close', () => this.restoreWindowFocus(this.libraryDialog,this.libraryOpener));
    }
    bindLibraryTools(find) {
      const dialog = this.libraryDialog, grid = find('.library-file-grid'), zoom = find('.library-zoom');
      this.libraryFilters = new Set();
      // Keep an existing gridSize key in place. New installations use gridZoom.
      let viewKey='jspe.library.gridZoom';
      try {
        if(localStorage.getItem(viewKey)===null&&localStorage.getItem('jspe.library.gridSize')!==null)viewKey='jspe.library.gridSize';
        const view=root.StorageSchema.readLocalStorage(localStorage,viewKey,'library-view',{});
        zoom.value=view.gridZoom??zoom.value;
      } catch {}
      const resize = () => grid.style.setProperty('--library-size',zoom.value+'px');
      resize();
      zoom.addEventListener('input',()=>{
        resize();
        try { root.StorageSchema.writeLocalStorage(localStorage,viewKey,'library-view',{gridZoom:Number(zoom.value)}); }
        catch(error){ console.warn('Library view was not saved',error.code||error.name); }
      });
      for (const kind of ['files','folder']) {
        const input = find('.library-direct-'+kind);
        find(`[data-library-direct="${kind}"]`).onclick = () => { input.value=''; input.click(); };
        input.onchange = () => {
          if (input.files.length) this.directImport([...input.files].map(libraryFile));
          input.value='';
        };
      }
      const lightroom = find('[data-library-direct="lightroom"]');
      lightroom.hidden = !this.lightroomUI;
      lightroom.onclick = () => this.lightroomUI.open().catch(error=>this.libraryToast(error.message));
      const drop = find('.library-drop');
      for (const type of ['dragenter','dragover']) dialog.addEventListener(type,event=>{
        if (!event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = this.libraryBusy ? 'none' : 'copy';
        drop.hidden = !!this.libraryBusy;
      });
      dialog.ondragleave = event => { if (!dialog.contains(event.relatedTarget)) drop.hidden=true; };
      dialog.ondrop = event => {
        event.preventDefault();
        drop.hidden=true;
        if (!this.libraryBusy && !this.rawBusy && event.dataTransfer) this.directImport(libraryDrop(event.dataTransfer));
      };
      dialog.addEventListener('close',()=>{drop.hidden=true; find('.library-toast').hidden=true;});
      find('.library-clear').onclick = () => {
        const search=find('.library-search');
        search.value=''; search.focus(); this.renderLibraryFiles();
      };
      find('.library-reset').onclick = () => { this.resetLibraryFilters(); this.renderLibraryFiles(); };
      find('.library-empty-files button').onclick = () => {
        if (this.libraryEntries.length) find('.library-reset').click();
        else find('[data-library-direct="files"]').click();
      };
      for (const button of dialog.querySelectorAll('[data-library-filter]')) button.onclick = () => {
        const key=button.dataset.libraryFilter, filters=this.libraryFilters;
        if (key==='all') this.resetLibraryFilters();
        else if (filters.has(key)) filters.delete(key);
        else {
          if (key==='pass'||key==='fail') filters.delete(key==='pass'?'fail':'pass');
          filters.add(key);
        }
        this.renderLibraryFiles();
      };
      for (const select of dialog.querySelectorAll('.library-filters select,.library-sort')) select.onchange=()=>this.renderLibraryFiles();
      find('.library-select-visible').onclick=()=>{
        this.librarySelected=new Set(this.libraryVisible.map(entry=>entry.id));
        this.updateLibrarySelection();
      };
      find('.library-deselect').onclick=()=>{
        this.librarySelected.clear(); this.libraryAnchor=null; this.updateLibrarySelection();
      };
      find('.library-new-collection').onclick=()=>{
        this.controller.newCollection(this.libraryVisible.filter(entry=>this.librarySelected.has(entry.id)).map(entry=>entry.id));
      };
      find('.library-batch').onclick = event => {
        const button = event.target.closest('button');
        if (!button) return;
        const {libraryRating,libraryReview,libraryColor} = button.dataset;
        const ids = this.libraryVisible.filter(entry=>this.librarySelected.has(entry.id)).map(entry=>entry.id);
        if (!ids.length) return;
        if (button.matches('.library-remove')) {
          if (root.confirm(t('library.remove.confirm', { count: ids.length }, '선택한 {count}장을 라이브러리와 필름 스트립에서 제거할까요? 원본과 편집 내용은 유지됩니다.')))
            this.changeLibrary(()=>this.controller.removeLibraryPhotos(ids),t('library.remove.success', { count: ids.length }, '{count}장 제거됨'));
          return;
        }
        const patch = libraryReview ? {review:libraryReview} : libraryRating!==undefined ? {rating:Number(libraryRating)} : {colorLabel:libraryColor};
        this.changeLibrary(()=>this.controller.libraryMark(ids,patch));
      };
      find('.library-restore').onclick=()=>this.changeLibrary(()=>this.controller.restoreLibraryPhotos(),t('library.restore.success', null, '제거한 사진을 복원했습니다.'));
    }
    libraryToast(message,hold=false) {
      const toast=this.libraryDialog.querySelector('.library-toast');
      clearTimeout(this.toastTimer);
      toast.textContent=message; toast.hidden=false;
      if (!hold) this.toastTimer=setTimeout(()=>{toast.hidden=true;},4200);
    }
    async changeLibrary(action,message) {
      if (this.libraryBusy) return;
      this.libraryBusy=true;
      try {
        await action();
        if (message) {
          this.refreshLibrarySources();
          this.showLibrarySource('all');
          this.libraryToast(message);
        }
      } catch (error) { this.libraryToast(error.message); }
      finally { this.libraryBusy=false; }
    }
    async directImport(files,{open=false}={}) {
      if (this.libraryBusy || this.rawBusy) return;
      this.libraryBusy=true;
      const dialog=this.libraryDialog;
      let summary='';
      dialog.setAttribute('aria-busy','true');
      this.updateLibrarySelection();
      this.libraryToast(t('library.verify.pending', null, '사진 확인 중…'),true);
      try {
        const prepared=await (typeof files==='function' ? files() : files);
        const report=Array.isArray(prepared)?{files:prepared}:prepared;
        summary=(report.copied?t('library.prepare.copied', { count: report.copied }, ' · 복사 {count}장'):'')+(report.skipped?t('library.prepare.duplicate', { count: report.skipped }, ' · 중복 {count}장'):'')+
          (report.failed?t('library.prepare.failed', { count: report.failed, message: report.error }, ' · 실패 {count}장 · {message}'):'');
        if (!report.files.length) {this.libraryToast(t('library.import.none', { count: 0, summary }, '가져옴 {count}장{summary}'));return;}
        const {first,count,rawCount,skipped,duplicates}=await this.controller.importLibraryFiles(report.files,
          (done,total)=>this.libraryToast(t('library.verify.progress', { done, total }, '사진 확인 중 · {done} / {total}'),true));
        this.refreshLibrarySources();
        this.showLibrarySource('all');
        this.librarySelected=new Set([first]); this.libraryAnchor=first;
        this.updateLibrarySelection();
        dialog.querySelector(`[data-catalog-photo-id="${CSS.escape(first)}"]`)?.scrollIntoView({block:'nearest'});
        this.libraryToast(t('library.import.summary', { count, raw: rawCount, images: count-rawCount }, '{count}장 가져옴 · RAW {raw} / 이미지 {images}')+
          (duplicates?t('library.import.duplicate', { count: duplicates }, ' · 중복 {count}장'):'')+(skipped?t('library.import.skipped', { count: skipped }, ' · 건너뜀 {count}장'):'')+summary);
        if (open) dialog.close();
      } catch (error) {
        if (this.cloudView && !this.google.connected()) this.showCloud(this.libraryBrowseMode);
        this.libraryToast((error.message||String(error))+summary);
      }
      finally {
        this.libraryBusy=false;
        dialog.removeAttribute('aria-busy');
        dialog.querySelector('.library-progress').hidden=true;
        this.updateLibrarySelection();
      }
    }
    resetLibraryFilters() {
      this.libraryFilters.clear();
      this.libraryAnchor=null;
      this.libraryDialog.querySelector('.library-search').value='';
      for (const select of this.libraryDialog.querySelectorAll('.library-filters select')) select.selectedIndex=0;
    }
    showLibrarySource(id) {
      const source = this.controller.getSources().find(item => item.id === id); if (!source) return;
      this.libraryBrowseMode = 'catalog'; this.libraryFolder = null;
      this.scanRequest=null;
      this.resetLibraryFilters();
      this.libraryDialog.querySelector('.library-source-select').value = id;
      const ids = new Set(source.photoIds);
      this.libraryEntries = this.controller.getPhotos().filter(photo => ids.has(photo.id)).map(photo => ({ ...photo, path: photo.folder, get detail(){return photo.rawIdentity && photo.url.startsWith('data:image/svg') ? t('library.raw.preview', null, 'RAW · 선택하면 미리보기 생성') : `${photo.width} × ${photo.height}`; } }));
      this.librarySelected = new Set(id==='all' ? [] : this.libraryEntries.map(entry => entry.id));
      this.libraryDialog.querySelector('.library-current-origin').textContent = '';
      this.libraryDialog.querySelector('.library-source-apply').disabled = false;
      this.markLibraryFolders(); this.renderLibraryFiles();
    }
    markLibraryFolders() {
      for (const button of this.libraryDialog.querySelectorAll('[data-library-source]')) button.setAttribute('aria-pressed', String(this.libraryBrowseMode === 'catalog' && button.dataset.librarySource === this.libraryDialog.querySelector('.library-source-select').value));
      for (const button of this.libraryDialog.querySelectorAll('[data-library-folder]')) button.setAttribute('aria-pressed', String(this.libraryBrowseMode === 'external' && button.dataset.libraryFolder === (this.libraryFolder || '')));
    }
    bindLibrarySources(find) {
      const dialog=this.libraryDialog;
      this.libraryFind=find;
      // Serialize native reads and retain only a small preview per visible card.
      let pending=Promise.resolve();
      this.deviceObserver=new IntersectionObserver(changes=>{
        for (const {target,isIntersecting} of changes) {
          if (!isIntersecting) continue;
          this.deviceObserver.unobserve(target);
          pending=pending.then(async()=>{
            const entry=this.libraryExternalEntries.find(e=>e.card===target);
            if (!entry) return;
            if (!target.offsetWidth) {this.deviceObserver.observe(target);return;}
            const file=await this.sd.readFile(entry);
            const bitmap=await createImageBitmap(file,{resizeWidth:420,resizeQuality:'medium'});
            try {
              if (!this.libraryExternalEntries.includes(entry)) return;
              const canvas=document.createElement('canvas');
              canvas.width=bitmap.width;canvas.height=bitmap.height;
              canvas.getContext('2d').drawImage(bitmap,0,0);
              const img=new Image();
              img.alt='';img.src=canvas.toDataURL('image/jpeg',0.82);
              target.querySelector('.library-photo-preview').replaceChildren(img);
            } finally {bitmap.close();}
          }).catch(()=>{}); // A disconnected device keeps its format badge.
        }
      });
      const selected=()=>this.libraryVisible.filter(entry=>this.librarySelected.has(entry.id));
      const report=error=>{if(error.name!=='AbortError') this.libraryToast(error.message||String(error));};
      find('.library-refresh-devices').onclick=()=>this.refreshDevices();
      for (const kind of ['files','folder','sd']) {
        const input=find('.library-'+kind+'-input');
        const fallback=()=>{ input.value=''; input.click(); };
        find('[data-library-browse="'+kind+'"]').onclick=async()=>{
          if (kind!=='sd' || (!this.sd.desktop && !root.showDirectoryPicker)) return fallback();
          try {
            const source=await this.sd.pickDirectory();
            if (source) await this.browseCard(source);
          } catch (error) {
            if (error.name==='SecurityError'||error.name==='NotAllowedError') fallback();
            else report(error);
          }
        };
        input.onchange=()=>{ if (input.files.length) this.loadLibraryFiles([...input.files],kind); };
      }
      find('.library-destination-choose').onclick=async()=>{
        try {
          const destination=await this.sd.pickDirectory(true,!!this.libraryEntries[0]?.sourceRoot);
          if (!destination) return;
          if (this.cardHandle?.resolve && await this.cardHandle.resolve(destination)!==null) throw Error(t('library.folder.error', null, '원본 밖의 대상 폴더를 선택하세요.'));
          this.libraryDestination=destination;
          this.updateLibraryDestination();
        } catch (error) { report(error); }
      };
      find('.library-import-submit').onclick=()=>this.directImport(()=>this.sd.importFiles(selected(),{
        mode:find('.library-import-mode').value,destination:this.libraryDestination,
        subfolder:find('.library-subfolder').value,organizeByDate:find('.library-by-date').checked,
        skipDuplicates:find('.library-skip-duplicates').checked,
        progress:(done,total)=>{
          const progress=find('.library-progress');
          progress.hidden=false;progress.max=total;progress.value=done;
          this.libraryToast(t('library.import.progress', { done, total }, '가져오는 중 · {done} / {total}'),true);
        }
      }));

      for (const button of dialog.querySelectorAll('[data-library-cloud]')) button.onclick=()=>this.showCloud(button.dataset.libraryCloud);
      const current=()=>this.libraryBrowseMode==='photos'?'photos':'drive';
      find('.library-google-settings').onclick=()=>this.showCloud(current(),{setup:true});
      find('.library-google-disconnect').onclick=()=>{
        this.google.disconnect();
        this.showCloud(current());
      };
      find('.library-google-connect').onclick=async event=>{
        if(this.cloudPopupBlocked())return;
        const button=event.currentTarget, view=this.cloudView;
        button.disabled=true;
        try {
          await this.google.connect({clientId:find('.library-google-id').value,flow:this.google.config.flow});
          if (view===this.cloudView) this.showCloud(current());
        } catch (error) {report(error);}
        finally {button.disabled=false;}
      };
      find('.library-photos-picker').onclick=()=>this.showCloud('photos',{pick:true});
      for (const button of dialog.querySelectorAll('.library-cloud-open,.library-cloud-import')) button.onclick=()=>{
        const photos=current()==='photos', entries=selected();
        this.directImport(async()=>{
          const files=[];
          for (const {remote,path} of entries) {
            this.libraryToast(t('library.download.progress', { current: files.length+1, total: entries.length }, '다운로드 중 · {current} / {total}'),true);
            const file=photos ? await this.google.downloadPhoto(remote) :
              await this.google.downloadFile(remote.id,remote.name,remote.mimeType);
            files.push({file,path});
          }
          return files;
        },{open:button.matches('.library-cloud-open')});
      };
      dialog.addEventListener('close',()=>{this.scanRequest=null;this.leaveCloud();});
    }
    async refreshDevices() {
      const find=this.libraryFind, list=find('.library-devices');
      if (!this.sd.desktop) {
        if (this.cardHandle) return this.browseCard(this.cardHandle);
        find('[data-library-browse="sd"]').click();
        return;
      }
      try {
        const cards=await this.sd.listCards();
        list.replaceChildren();
        if (!cards.length) list.textContent=t('library.devices.empty', null, '감지된 이동식 장치 없음');
        for (const card of cards) {
          const button=document.createElement('button');
          button.textContent=[card.label,card.root,card.hasDcim?'DCIM':''].filter(Boolean).join(' · ');
          button.onclick=()=>this.browseCard(card.root,button);
          list.append(button);
        }
      } catch (error) {list.textContent=error.message||String(error);}
    }
    async browseCard(source,button) {
      const request=this.scanRequest={};
      this.libraryToast(t('library.scan.pending', null, '사진을 찾는 중…'),true);
      try {
        const rows=await this.sd.scanCard(source);
        if (this.scanRequest!==request) return;
        this.loadLibraryFiles(rows.map(row=>row.file).filter(Boolean),'sd',rows,source);
        if (button) {
          button.dataset.cardBaseLabel ??= button.textContent;
          const params={label:button.dataset.cardBaseLabel,count:rows.length};
          button.dataset.i18n='library.card.count';
          button.dataset.i18nParams=JSON.stringify(params);
          button.textContent=t('library.card.count', params, '{label} · {count}장');
        }
        this.libraryToast(t('library.scan.count', { count: rows.length }, '사진 {count}장 찾음'));
      } catch (error) {this.libraryToast(error.message||String(error));}
    }
    loadLibraryFiles(files,kind,rows=this.sd.fromFiles(files,kind==='sd'),source=null) {
      this.scanRequest=null;
      this.deviceObserver.disconnect();
      this.cardHandle=typeof source==='object'?source:null;
      this.libraryDestination=null;
      for (const url of this.libraryObjectURLs) URL.revokeObjectURL(url);
      this.libraryObjectURLs=[];
      const find=this.libraryFind, companions=root.RawImport.companionIndex(files);
      this.libraryExternalEntries=rows.map((row,index)=>{
        const {file,filename,size,folder}=row;
        const thumbnail=file && /\.(jpe?g|png|webp|gif|avif|bmp)$/i.test(filename) ? URL.createObjectURL(file) : null;
        if (thumbnail) this.libraryObjectURLs.push(thumbnail);
        return {...row,id:'external-'+index,path:folder,thumbnail,companionFile:file&&root.RawImport.companionFor(file,companions),
          detail:libraryFileSize(size)};
      });
      const rootName=source?.name || source || files[0]?.webkitRelativePath?.split('/')[0] || t('library.origin.fallback', null, '선택한 파일');
      const origin=()=>(kind==='sd'?t('library.origin.sd', null, 'SD 카드'):t('library.origin.external', null, '외부 폴더'))+' / '+rootName;
      const badge=find('.library-dcim-count');
      badge.hidden=kind!=='sd';
      badge.textContent=(rows.some(row=>/(^|\/)DCIM\//i.test(row.relativePath))?'DCIM ':'')+t('library.sd.count', { count: rows.length }, '{count}장');
      this.refreshExternalOrigin=()=>{find('.library-current-origin').textContent=origin();badge.textContent=(rows.some(row=>/(^|\/)DCIM\//i.test(row.relativePath))?'DCIM ':'')+t('library.sd.count', { count: rows.length }, '{count}장');};
      this.applyImportDefaults();
      const folders=find('.library-external-folders');
      folders.hidden=false;folders.replaceChildren();
      const show=path=>{
        this.resetLibraryFilters();
        this.libraryBrowseMode='external';
        this.libraryFolder=path||null;
        this.libraryEntries=this.libraryExternalEntries;
        if (['rating','pass'].includes(find('.library-sort').value)) find('.library-sort').selectedIndex=0;
        this.librarySelected=new Set(this.visibleLibraryFiles().map(e=>e.id));
        find('.library-current-origin').textContent=origin();
        this.markLibraryFolders();this.updateLibraryDestination();this.renderLibraryFiles();
      };
      for (const path of ['',...new Set(rows.map(row=>row.folder).filter(Boolean))]) {
        const button=document.createElement('button');
        button.dataset.libraryFolder=path;
        button.textContent=path||rootName;
        button.onclick=()=>show(path);
        folders.append(button);
      }
      show('');
      if (!rows.length) this.libraryToast(t('library.import.empty', null, '가져올 사진을 찾지 못했습니다.'));
    }
    leaveCloud() {
      if (!this.cloudView) return;
      this.libraryFind('.library-toast').hidden=true;
      this.cloudView.abort();
      this.cloudView=null;
      this.cloudObserver?.disconnect();
      for (const url of this.cloudURLs) URL.revokeObjectURL(url);
      this.cloudURLs=[];
    }
    cloudPopupBlocked(){
      if(!this.sd.desktop)return false;
      this.libraryToast(t('library.google.desktop', null, 'Windows 데스크톱에서는 Google 로그인 팝업을 열 수 없습니다. 웹 브라우저에서 연결하거나 사진을 내려받아 파일로 가져오세요.'),true);
      return true;
    }
    async showCloud(mode,{setup=false,trail=[{id:'root',name:t('library.drive.root', null, '내 드라이브')}],pick=false}={}) {
      if(this.cloudPopupBlocked())return;
      this.scanRequest=null;
      this.leaveCloud();
      const view=this.cloudView=new AbortController(), find=this.libraryFind;
      const photos=mode==='photos', title=photos?t('library.photos.heading', null, 'Google 포토'):t('library.drive.heading', null, 'Google 드라이브');
      const folders=find('.library-cloud-folders'), crumbs=find('.library-breadcrumb'), more=find('.library-cloud-more');
      this.cloudURLs=[];
      this.googleSetup=setup||!this.google.connected();
      this.libraryBrowseMode=mode;
      this.libraryFolder=null;
      this.librarySelected=new Set();
      this.libraryEntries=[];
      this.resetLibraryFilters();
      find('.library-sort').selectedIndex=0;
      find('.library-current-origin').textContent=title;
      this.refreshCloudOrigin=()=>{find('.library-current-origin').textContent=photos?t('library.photos.heading', null, 'Google 포토'):t('library.drive.heading', null, 'Google 드라이브');};
      find('.library-google-id').value=this.google.config.clientId||'';
      find('.library-google-setup code').textContent=location.origin+'\n'+location.origin+'/google-oauth-callback';
      find('.library-google-disconnect').hidden=!this.google.connected();
      folders.replaceChildren();crumbs.replaceChildren();more.hidden=true;
      find('.library-toast').hidden=true;
      this.markLibraryFolders();
      this.renderLibraryFiles();
      if (this.googleSetup || (photos&&!pick)) return;
      this.cloudObserver=new IntersectionObserver(entries=>{
        for (const {target,isIntersecting} of entries) {
          if (!isIntersecting || view.signal.aborted) continue;
          this.cloudObserver.unobserve(target);
          const item=this.libraryEntries.find(e=>e.card===target);
          if (!item) continue;
          this.google.thumbnail(item.remote,view.signal).then(blob=>{
            if (!blob || view.signal.aborted) return;
            const img=new Image();
            img.alt='';img.src=URL.createObjectURL(blob);
            this.cloudURLs.push(img.src);
            img.onload=()=>target.querySelector('.library-photo-preview').replaceChildren(img);
          }).catch(()=>{}); // Private thumbnails may be unavailable. Keep the format badge.
        }
      });
      const navigate=(parent,item,path)=>{
        const button=document.createElement('button');
        button.textContent=item.name;
        button.onclick=()=>this.showCloud('drive',{trail:path});
        parent.append(button);
      };
      if (!photos) trail.forEach((item,index)=>navigate(crumbs,item,trail.slice(0,index+1)));
      const load=async pageToken=>{
        more.hidden=true;
        this.libraryToast(photos?t('library.photos.prompt', null, 'Google 포토에서 사진을 선택하세요.'):t('library.folder.pending', null, '폴더를 여는 중…'),true);
        try {
          const page=photos ? {files:await this.google.pickPhotos(view.signal)} :
            await this.google.listFiles({folderId:trail.at(-1).id,pageToken});
          if (view.signal.aborted) return;
          for (const item of page.folders||[]) navigate(folders,item,[...trail,item]);
          for (const remote of page.files) this.libraryEntries.push({
            remote,id:remote.id,filename:remote.name,path:photos?title:[title,...trail.slice(1).map(item=>item.name)].join('/'),
            detail:remote.size?libraryFileSize(remote.size):title
          });
          more.hidden=!page.nextPageToken;
          more.onclick=()=>load(page.nextPageToken);
          find('.library-toast').hidden=true;
          if (!folders.childElementCount && !this.libraryEntries.length && more.hidden) this.libraryToast(t('library.cloud.empty', null, '표시할 사진이 없습니다.'));
          this.renderLibraryFiles();
        } catch (error) {
          if (view.signal.aborted) return;
          if (!this.google.connected()) this.showCloud(mode);
          this.libraryToast(error.message);
        }
      };
      await load();
    }
    visibleLibraryFiles() {
      const dialog=this.libraryDialog, filters=this.libraryFilters;
      const search=dialog.querySelector('.library-search').value.trim().normalize().toLocaleLowerCase();
      const rating=Number(dialog.querySelector('.library-rating-filter').value);
      const color=dialog.querySelector('.library-color-filter').value, sort=dialog.querySelector('.library-sort').value;
      const catalog=this.libraryBrowseMode==='catalog';
      const entries=this.libraryEntries.filter(entry=>{
        if (this.libraryFolder && entry.path!==this.libraryFolder && !entry.path.startsWith(this.libraryFolder+'/')) return false;
        if(catalog)entry.mark=this.controller.getMarking?.(entry.id);
        if(search&&![entry.filename,...(entry.mark?.tags||[]).map(tag=>tag.name)]
          .some(value=>value.normalize().toLocaleLowerCase().includes(search)))return false;
        if (!catalog) return !filters.has('raw') || root.RawImport?.isRaw(entry.filename);
        entry.info=this.controller.libraryInfo?.(entry)||{};
        entry.raw=root.RawImport?.isRaw(entry.filename);
        return (!filters.has('raw')||entry.raw) && (!filters.has('edited')||entry.info.edited) &&
          (!filters.has('pass')||entry.mark?.review==='pass') && (!filters.has('fail')||entry.mark?.review==='fail') &&
          (!rating||entry.mark?.rating>=rating) && (!color||entry.mark?.colorLabel===color);
      });
      return this.sortPhotos(entries,sort);
    }
    sortPhotos(entries,sort){
      if (sort==='asc'||sort==='desc') entries.sort((a,b)=>libraryNames.compare(a.filename,b.filename)*(sort==='asc'?1:-1));
      if (sort==='rating') entries.sort((a,b)=>(b.mark?.rating||0)-(a.mark?.rating||0));
      if (sort==='pass') entries.sort((a,b)=>Number(b.mark?.review==='pass')-Number(a.mark?.review==='pass'));
      return entries;
    }
    selectLibraryCard(event,entry) {
      const toggle=event.ctrlKey||event.metaKey, selected=this.librarySelected;
      const start=this.libraryVisible.findIndex(item=>item.id===this.libraryAnchor);
      if (event.shiftKey && start>=0) {
        if (!toggle) selected.clear();
        const end=this.libraryVisible.indexOf(entry);
        for (let i=Math.min(start,end);i<=Math.max(start,end);i++) selected.add(this.libraryVisible[i].id);
      } else {
        if (!toggle) selected.clear();
        if (selected.has(entry.id)) selected.delete(entry.id); else selected.add(entry.id);
        this.libraryAnchor=selected.has(entry.id)?entry.id:null;
      }
      this.updateLibrarySelection();
    }
    libraryCard(entry) {
      const catalog=this.libraryBrowseMode==='catalog';
      // A catalog click replaces the selection. Only the checkbox toggles it.
      const card=document.createElement(catalog?'div':'label');
      card.className='library-photo';
      card.title=[entry.path,entry.filename].filter(Boolean).join(' / ');
      const check=document.createElement('input');
      check.type='checkbox';
      check.setAttribute('aria-label',t('library.check.aria', { filename: entry.filename }, '선택 {filename}'));
      check.addEventListener('change',()=>{
        if (check.checked) this.librarySelected.add(entry.id); else this.librarySelected.delete(entry.id);
        if(check.checked)this.libraryAnchor=entry.id;
        else if(this.libraryAnchor===entry.id)this.libraryAnchor=null;
        this.updateLibrarySelection();
      });
      const preview=document.createElement('span'), name=document.createElement('span'), detail=document.createElement('small');
      preview.className='library-photo-preview';
      const thumbnail=entry.info?.thumbnail||entry.thumbnail, format=entry.filename.split('.').pop().toUpperCase();
      if (thumbnail) {
        const img=document.createElement('img');
        img.alt=''; img.loading='lazy'; img.decoding='async'; img.draggable=false; img.src=thumbnail;
        img.onerror=()=>{ preview.textContent=format; };
        preview.append(img);
      } else preview.textContent=format;
      name.className='library-photo-name'; name.textContent=entry.filename;
      detail.textContent=entry.detail;
      card.append(check,preview,name,detail);
      if (!catalog) {
        const badge=document.createElement('span');
        badge.className='library-format'; badge.textContent=format; card.append(badge);
        if (entry.remote && (entry.remote.thumbnailLink || entry.remote.baseUrl)) this.cloudObserver.observe(card);
        if (entry.sourceRoot && /\.(jpe?g|png|webp|gif|avif|bmp)$/i.test(entry.filename)) this.deviceObserver.observe(card);
        return card;
      }
      card.dataset.catalogPhotoId=entry.id;card.tabIndex=-1;
        card.title=t('library.card.title', { path: card.title }, '{path} · 두 번 클릭하여 편집');
      const badge=document.createElement('span');
      badge.className='library-format';
      badge.textContent=[entry.isVirtualCopy?V5Library.copyName(entry):'',entry.raw?'RAW':format==='JPEG'?'JPG':format,entry.info.ainr?'AINR':entry.info.edited?t('library.card.edited', null, '편집됨'):''].filter(Boolean).join(' · ');
      if (entry.info.missing) detail.textContent=t('library.card.missing', null, '원본 다시 가져오기');
      card.append(badge);
      if (root.PhotoMarkingUI) {
        const marking=root.PhotoMarkingUI.badge(entry.mark);
        if (entry.mark?.colorLabel && libraryColors[entry.mark.colorLabel]) {
          card.dataset.libraryColor=entry.mark.colorLabel;
          detail.textContent+=' · '+libraryColors[entry.mark.colorLabel];
        }
        card.append(marking);
      }
      const edit=()=>{
        if (entry.info.missing) {
          this.libraryToast(t('library.card.reconnect', null, '사진 바로 가져오기로 같은 원본을 다시 연결하세요.'));
          return;
        }
        this.controller.editLibraryPhoto(entry.id,this.libraryDialog.querySelector('.library-source-select').value);
        this.libraryDialog.close();
      };
      card.onclick=event=>{ if (event.target!==check) this.selectLibraryCard(event,entry); };
      card.ondblclick=event=>{ if (event.target!==check) edit(); };
      check.onkeydown=event=>{ if (event.key==='Enter') {event.preventDefault();edit();} };
      return card;
    }
    renderLibraryFiles() {
      const dialog=this.libraryDialog, grid=dialog.querySelector('.library-file-grid');
      const catalog=this.libraryBrowseMode==='catalog', entries=this.libraryVisible=this.visibleLibraryFiles();
      dialog.dataset.browse=this.libraryBrowseMode;
      const external=this.libraryBrowseMode==='external', cloud=!external&&!catalog;
      dialog.querySelector('.library-destination').hidden=!external;
      dialog.querySelector('.library-source-apply').hidden=!catalog;
      dialog.querySelector('.library-companions').hidden=!external || !this.libraryEntries.some(e=>e.file&&root.RawImport.isRaw(e.filename));
      dialog.querySelector('.library-google-setup').hidden=!cloud||!this.googleSetup;
      dialog.querySelector('.library-cloud-nav').hidden=!cloud||this.googleSetup;
      dialog.querySelector('.library-photos-picker').hidden=this.libraryBrowseMode!=='photos';
      dialog.querySelector('.library-breadcrumb').hidden=this.libraryBrowseMode!=='drive';
      for (const button of dialog.querySelectorAll('[data-library-cloud]')) {
        button.setAttribute('aria-pressed',String(button.dataset.libraryCloud===this.libraryBrowseMode));
        button.querySelector('small').textContent=this.google.connected()?t('library.cloud.connected', null, '연결됨'):t('library.cloud.disconnected', null, '연결 필요');
        button.dataset.connected=String(this.google.connected());
      }
      for (const item of dialog.querySelectorAll('.library-sort option:is([value=rating],[value=pass]),.library-filters select,[data-library-filter]:not([data-library-filter=all],[data-library-filter=raw])')) item.hidden=!catalog;
      if (!cloud) this.leaveCloud();
      dialog.querySelector('.library-source-select').hidden=!catalog;
      dialog.querySelector('.library-clear').hidden=!dialog.querySelector('.library-search').value;
      const filtered=this.libraryFilters.size || dialog.querySelector('.library-rating-filter').selectedIndex || dialog.querySelector('.library-color-filter').selectedIndex;
      for (const button of dialog.querySelectorAll('[data-library-filter]')) {
        const key=button.dataset.libraryFilter;
        button.setAttribute('aria-pressed',String(key==='all'?!filtered:this.libraryFilters.has(key)));
      }
      const cards=[];
      for (const entry of entries) {
        const mark=entry.mark,info=entry.info;
        let tagsKey='';
        if(mark?.tags?.length)for(let ti=0;ti<mark.tags.length;ti++){const tn=String(mark.tags[ti]?.name??'');tagsKey+=`${tn.length}:${tn},`;}
        const state=(mark?`${mark.review||''}|${mark.rating||0}|${mark.colorLabel||''}|${tagsKey}`:'')+'\x1f'+
          (info?`${info.thumbnail||''}|${info.edited?1:0}|${info.ainr?1:0}|${info.missing?1:0}`:'')+'\x1f'+this.localeRevision;
        if (!entry.card || entry.cardState!==state) {
          entry.card=this.libraryCard(entry);
          entry.cardState=state;
        }
        cards.push(entry.card);
      }
      if (cards.length!==grid.children.length || cards.some((card,i)=>grid.children[i]!==card)) {
        const fragment=document.createDocumentFragment();
        for (const card of cards) fragment.append(card);
        grid.replaceChildren(fragment);
      }
      const empty=dialog.querySelector('.library-empty-files');
      empty.hidden=entries.length>0 || (!catalog && !this.libraryEntries.length);
      grid.hidden=!catalog&&!this.libraryEntries.length;
      if (empty.hidden) grid.scrollTop=0;
      else {
        const reset=!!this.libraryEntries.length;
        empty.querySelector('strong').textContent=reset?t('library.filtered.heading', null, '조건에 맞는 사진이 없습니다'):t('library.empty.heading', null, '첫 사진을 가져오세요');
        empty.querySelector('p').textContent=reset?t('library.filtered.note', null, '파일 이름이나 필터를 바꿔 보세요.'):t('library.empty.note', null, '사진이나 폴더를 이곳에 놓아도 됩니다.');
        empty.querySelector('button').textContent=reset?t('library.filtered.action', null, '필터 초기화'):t('library.empty.action', null, '사진 바로 가져오기');
      }
      this.updateLibrarySelection();
    }
    updateLibrarySelection() {
      const rawCount=this.libraryVisible.filter(entry=>this.librarySelected.has(entry.id)&&entry.file&&root.RawImport?.isRaw(entry.filename)).length;
      this.libraryDialog.querySelector('.library-raw-open').hidden=!rawCount;
      this.libraryDialog.querySelector('.library-raw-open').disabled = !!this.rawBusy || this.libraryBrowseMode !== 'external' || !rawCount;
      this.libraryDialog.querySelector('.library-raw-open').textContent = rawCount ? t('library.raw.count', { count: rawCount }, '선택 RAW {count}장 추가') : t('library.raw.add', null, '선택 RAW 추가');

      const visible = this.libraryVisible, count = visible.filter(entry => this.librarySelected.has(entry.id)).length, all = this.libraryDialog.querySelector('.library-select-all');
      all.checked = visible.length > 0 && count === visible.length; all.indeterminate = count > 0 && count < visible.length; all.disabled = !visible.length;
      for (const entry of visible) entry.card.firstElementChild.checked=this.librarySelected.has(entry.id);
      this.libraryDialog.querySelector('.library-visible-count').textContent=t('library.visible.count', { visible: visible.length, count: this.libraryEntries.length }, '표시 {visible} / 전체 {count}장');
      this.libraryDialog.querySelector('.library-select-visible').disabled=!visible.length;
      this.libraryDialog.querySelector('.library-deselect').disabled=!this.librarySelected.size;
      this.libraryDialog.querySelector('.library-new-collection').hidden=this.libraryBrowseMode!=='catalog';
      this.libraryDialog.querySelector('.library-batch').hidden=this.libraryBrowseMode!=='catalog'||!count;
      this.libraryDialog.querySelector('.library-batch-count').textContent=t('library.batch.count', { count }, '{count}장 선택됨');
      const cloud=['drive','photos'].includes(this.libraryBrowseMode);
      for (const button of this.libraryDialog.querySelectorAll('.library-cloud-open,.library-cloud-import')) {
        button.hidden=!cloud || this.googleSetup;
        button.disabled=!!this.libraryBusy || !count || (button.matches('.library-cloud-open') && count!==1);
      }
      this.libraryDialog.querySelector('.library-import-submit').disabled=!count||!!this.libraryBusy;
      const hiddenCount=this.librarySelected.size-count;
      this.libraryDialog.querySelector('.library-selection-summary').textContent = t('library.selection.count', { count: this.librarySelected.size, total: this.libraryEntries.length }, '{count}개 선택 / {total}개 파일')+
        (hiddenCount ? t('library.selection.hidden', { count: hiddenCount }, ' · 숨긴 {count}장 작업 제외') : '');
    }
    refreshMarkings() {
      if (!this.libraryDialog.open || this.libraryBrowseMode!=='catalog') return;
      const grid=this.libraryDialog.querySelector('.library-file-grid'), top=grid.scrollTop;
      this.renderLibraryFiles();
      grid.scrollTop=top;
    }
    applyImportDefaults(){
      const prefs=this.controller.getPreferences().v5;
      this.libraryFind('.library-import-mode').value=prefs.importMode==='copy'?'copy':'add';
      this.libraryFind('.library-skip-duplicates').checked=prefs.duplicatePolicy==='skip';
    }
    updateLibraryDestination() {
      const find=this.libraryFind, copy=find('.library-import-mode').value==='copy';
      const name=this.libraryDestination?.name||this.libraryDestination;
      find('.library-copy-options').hidden=!copy;
      find('.library-target-path').textContent=name ?
        [name,find('.library-subfolder').value.trim(),find('.library-by-date').checked?'YYYY-MM-DD':''].filter(Boolean).join(' / ') : '';
      find('.library-source-policy').textContent=copy ?
        t('library.copy.policy', null, '이름이 겹치면 번호를 붙여 복사합니다.') :
        find('.library-dcim-count').hidden ? t('library.original.policy', null, '원본을 옮기면 다시 연결해야 합니다.') : t('library.card.policy', null, '카드를 분리하면 원본을 다시 연결해야 합니다.');
    }
    openLibrary(opener,{browseSources=false}={}) {
      if (!browseSources && document.body.dataset.mobileWorkspace === 'true' && this.openMobileGallery) { this.openMobileGallery(); return; }
      this.closeMenus(); this.libraryOpener = opener;
      this.applyImportDefaults();
      this.refreshLibrarySources();
      if (this.libraryBrowseMode !== 'external') this.showLibrarySource(this.controller.getSelectedSource());
      else { this.markLibraryFolders(); this.renderLibraryFiles(); }
      this.updateLibraryDestination();
      this.windows.showToolWindow(this.libraryDialog);
      if (this.sd.desktop) this.refreshDevices();
    }
    refreshLibrarySources() {
      const restore=this.libraryDialog.querySelector('.library-restore'), count=this.controller.removedCount?.()||0;
      restore.hidden=!count;
      restore.textContent=t('library.restore.count', { count }, '제거한 사진 {count}장 복원');
      const state = this.controller.getState();
      this.libraryDialog.querySelector('.library-manager-summary').textContent = t('library.manager.summary', { count: state.photoCount }, '현재 라이브러리 · 사진 {count}장');
      this.fillSources(this.libraryDialog.querySelector('.library-source-select'));
      const folders = this.libraryDialog.querySelector('.library-folder-list'); folders.replaceChildren();
      for (const source of this.controller.getSources()) {
        const button = document.createElement('button'); button.type = 'button'; button.dataset.librarySource = source.id; button.textContent = `${source.type === 'folder' ? '▸ ' : ''}${source.name}`;
        const count = document.createElement('span'); count.textContent = source.photoIds.length; button.append(count); button.addEventListener('click', () => this.showLibrarySource(source.id)); folders.append(button);
      }
    }
    createMenu(key, getLabel, definitions) {
      const label=typeof getLabel==='function'?getLabel():getLabel;
      const trigger = document.createElement('button'); trigger.type = 'button'; trigger.className = 'app-menu-trigger'; trigger.textContent = label; trigger.dataset.menu = key;
      trigger.setAttribute('role','menuitem'); trigger.setAttribute('aria-haspopup','menu'); trigger.setAttribute('aria-expanded','false'); trigger.setAttribute('popovertarget', `app-menu-${key}`);
      const menu = document.createElement('div'); menu.id = `app-menu-${key}`; menu.className = 'app-dropdown'; menu.setAttribute('popover','auto'); menu.setAttribute('role','menu'); menu.setAttribute('aria-label',t('menu.dropdown.aria', { label }, '{label} 메뉴'));
      const populate = event => {
        if (event.newState !== 'open') return;
        const state = this.controller.getState(); menu.replaceChildren();
        for (const definition of definitions) {
          if (definition.separator) { const separator = document.createElement('div'); separator.setAttribute('role','separator'); menu.append(separator); continue; }
          const button = document.createElement('button'); button.type = 'button'; button.textContent = definition.label; button.setAttribute('aria-label', definition.aria ?? definition.label);
          if(definition.exportView==='quick'&&document.querySelector('.filmstrip-photo-check:checked')){
            button.textContent=t('menu.quickSingle.label', { count: 1 }, '빠른 내보내기 (현재 사진 {count}장)');
            button.setAttribute('aria-label',t('menu.quickSingle.aria', { count: 1 }, '빠른 내보내기 (현재 사진 {count}장)'));
          }
          button.setAttribute('role', definition.check ? 'menuitemcheckbox' : 'menuitem');
          if (definition.action) button.dataset.action = definition.action;
          if(definition.command)button.dataset.command=definition.command;
          if(definition.shortcut){const key=document.createElement('kbd');key.textContent=definition.shortcut;button.append(key);button.setAttribute('aria-keyshortcuts','Control+Z');}
          if (definition.check) button.setAttribute('aria-checked', String(!!state[definition.check]));
          button.disabled = !!(definition.photo && !state.hasPhoto || definition.available && !state[definition.available] || definition.exportView && !this.exportUI);
          if(definition.command==='undoSettings')button.disabled=!this.controller.canUndoSettings?.();
          button.addEventListener('click', () => { this.closeMenus(); if(definition.command==='undoSettings')this.controller.undoSettings?.(); else if (definition.exportView) this.exportUI.open(definition.exportView,trigger); else if (definition.page) this.openSettings(definition.page, trigger); else if (definition.run) definition.run(trigger); else this.controller.commands[definition.command](); }); menu.append(button);
        }
        const rect = trigger.getBoundingClientRect(),margin=root.UIScale?.pixels(8)||8,width=parseFloat(getComputedStyle(menu).width)||232; menu.style.left = `${Math.max(margin, Math.min(rect.left, innerWidth - width - margin))}px`; menu.style.top = `${rect.bottom + (root.UIScale?.pixels(2)||2)}px`;
      };
      menu.addEventListener('beforetoggle', populate);
      const refreshI18n=()=>{
        const label=typeof getLabel==='function'?getLabel():getLabel;
        trigger.textContent=label;
        menu.setAttribute('aria-label',t('menu.dropdown.aria', { label }, '{label} 메뉴'));
        if(menu.matches(':popover-open')){
          const index=[...menu.children].indexOf(document.activeElement);
          populate({newState:'open'});
          menu.children[index]?.focus({preventScroll:true});
        }
      };
      menu.addEventListener('toggle', event => { trigger.setAttribute('aria-expanded', String(event.newState === 'open')); if (event.newState === 'open') menu.querySelector('button:not(:disabled)')?.focus(); });
      menu.addEventListener('keydown', event => {
        const buttons = Array.from(menu.querySelectorAll('button:not(:disabled)')), index = buttons.indexOf(document.activeElement);
        if (['ArrowDown','ArrowUp','Home','End'].includes(event.key)) { event.preventDefault(); buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus(); }
        else if (['ArrowLeft','ArrowRight'].includes(event.key) && this.topButtons.includes(trigger)) { event.preventDefault(); const i = this.topButtons.indexOf(trigger), next = this.topButtons[(i + (event.key === 'ArrowRight' ? 1 : -1) + this.topButtons.length) % this.topButtons.length]; this.closeMenus(); next.focus(); if (next.hasAttribute('popovertarget')) next.click(); }
      });
      document.body.append(menu); this.bar.append(trigger); this.menus.set(key,{trigger,menu,refreshI18n});
    }
    closeMenus() { for (const { menu } of this.menus.values()) if (menu.matches(':popover-open')) menu.hidePopover(); }
    refreshUndoState() { const button=this.menus.get('edit')?.menu.querySelector('[data-command="undoSettings"]');if(button){const next=!this.controller.canUndoSettings?.();if(button.disabled!==next)button.disabled=next;} }
    createSettings() {
      this.dialog = document.createElement('dialog'); this.dialog.className = 'app-settings'; this.dialog.setAttribute('aria-labelledby','app-settings-title');
      this.dialog.innerHTML = `<header class="settings-heading"><h1 id="app-settings-title" data-i18n="settings.dialog.heading">${escapeUI(t('settings.dialog.heading', null, '설정'))}</h1><button type="button" class="settings-close" data-i18n-aria="settings.close.aria" aria-label="${escapeUI(t('settings.close.aria', null, '설정 닫기'))}"><svg width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><path d="m3 3 8 8m0-8-8 8"/></svg></button></header>
        <div class="settings-layout"><nav class="settings-nav" role="tablist" data-i18n-aria="settings.pages.aria" aria-label="${escapeUI(t('settings.pages.aria', null, '설정 페이지'))}" aria-orientation="vertical"></nav><div class="settings-pages">
          <section id="settings-page-general" class="settings-page" role="tabpanel"><h2>${escapeUI(t('settings.general.heading', null, '일반'))}</h2><div class="settings-group"><label class="settings-field"><span data-i18n="settings.preview.label">${escapeUI(t('settings.preview.label', null, '미리보기 해상도'))}</span><select name="previewRatio" data-i18n-aria="settings.preview.aria" aria-label="${escapeUI(t('settings.preview.aria', null, '미리보기 해상도'))}"><option value="1" data-i18n="settings.preview.original">${escapeUI(t('settings.preview.original', null, '원본 크기'))}</option><option value="0.5">1/2</option><option value="0.3333333333333333">1/3</option><option value="0.25">1/4</option></select></label><p class="settings-note" data-i18n="settings.preview.note">${escapeUI(t('settings.preview.note', null, '확대하면 보이는 영역을 원본 해상도로 불러옵니다.'))}</p></div><div class="settings-group"><label class="settings-field"><span data-i18n="settings.language.label">${escapeUI(t('settings.language.label', null, '언어'))}</span><select name="uiLocale">
            <option value="auto" data-i18n="settings.language.auto">${escapeUI(t('settings.language.auto', null, '자동 감지 (시스템 언어)'))}</option>
            <option value="ko" lang="ko">한국어</option><option value="en" lang="en">English</option><option value="ja" lang="ja">日本語</option><option value="zh-Hans" lang="zh-Hans">简体中文</option><option value="zh-Hant" lang="zh-Hant">繁體中文</option>
          </select></label><label class="settings-field"><span data-i18n="settings.scale.label">${escapeUI(t('settings.scale.label', null, 'UI 배율'))}</span><span class="settings-brightness"><input id="settings-ui-scale" type="range" name="uiScale" min="75" max="200" step="5" value="100" data-i18n-aria="settings.scale.aria" aria-label="${escapeUI(t('settings.scale.aria', null, 'UI 배율'))}"><output class="ui-scale-value" for="settings-ui-scale">100%</output></span></label><p class="settings-note" data-i18n="settings.scale.note">${escapeUI(t('settings.scale.note', null, '현재 브라우저 크기를 100%로 사용합니다. Ctrl + 플러스·마이너스로도 조절할 수 있습니다.'))}</p></div><div class="settings-group advanced-color-settings"><label class="settings-field"><span data-i18n="settings.advanced.label">${escapeUI(t('settings.advanced.label', null, '고급 컬러사이언스 사용'))}</span><input type="checkbox" name="advancedColorScience" data-i18n-aria="settings.advanced.aria" aria-label="${escapeUI(t('settings.advanced.aria', null, '고급 컬러사이언스 사용'))}"></label><div class="settings-note advanced-color-status" role="status"></div><button type="button" class="advanced-new-work" data-i18n="settings.newWork.label">${escapeUI(t('settings.newWork.label', null, '고급 보정 스택 만들기'))}</button><button type="button" class="advanced-copy-work" data-i18n="settings.copyWork.label">${escapeUI(t('settings.copyWork.label', null, '현재 스택 복사 후 전환'))}</button></div><div class="settings-home"><button type="button" data-settings-route="display">${escapeUI(t('settings.displayLink.label', null, '화면 색역 조정'))} <span data-i18n="settings.displayLink.note">${escapeUI(t('settings.displayLink.note', null, 'HDR 출력 · 색영역 · 기준 밝기'))}</span></button><button type="button" data-settings-route="library">${escapeUI(t('settings.libraryLink.label', null, '라이브러리'))} <span data-i18n="settings.libraryLink.note">${escapeUI(t('settings.libraryLink.note', null, '사진과 프리셋'))}</span></button><button type="button" data-settings-route="shortcuts">${escapeUI(t('settings.shortcutsLink.label', null, '조작 안내'))} <span data-i18n="settings.shortcutsLink.note">${escapeUI(t('settings.shortcutsLink.note', null, '확대 · 패널 · 작업 스택'))}</span></button></div></section>
          <section id="settings-page-hdr-tools" class="settings-page" role="tabpanel" hidden><h2 data-i18n="settings.hdr.heading">${escapeUI(t('settings.hdr.heading', null, 'HDR 도구'))}</h2><div class="settings-group">
            <label class="settings-field"><span data-i18n="settings.hdr.label">${escapeUI(t('settings.hdr.label', null, 'HDR 모드'))}</span><input name="curveHdrMode" type="checkbox" data-i18n-aria="settings.hdr.aria" aria-label="${escapeUI(t('settings.hdr.aria', null, 'HDR 도구 모드'))}"></label>
            <label class="settings-field"><span data-i18n="settings.maxBrightness.label">${escapeUI(t('settings.maxBrightness.label', null, '최대 밝기 (SDR 대비)'))}</span><span><input name="hdrMaxMultiplier" type="number" min="1.5" max="100" step="0.5" data-i18n-aria="settings.maxBrightness.aria" aria-label="${escapeUI(t('settings.maxBrightness.aria', null, 'HDR 최대 밝기 (SDR 대비)'))}"> ×</span></label>
            <label class="settings-field"><span data-i18n="settings.referenceWhite.label">${escapeUI(t('settings.referenceWhite.label', null, 'HDR 기준 밝기'))}</span><span><input name="curveReferenceWhite" type="number" min="50" max="200" step="any" value="100" data-i18n-aria="settings.referenceWhite.aria" aria-label="${escapeUI(t('settings.referenceWhite.aria', null, 'HDR 도구 기준 밝기'))}"> %</span></label>
            <p class="settings-note" data-i18n="settings.hdr.note">${escapeUI(t('settings.hdr.note', null, '미리보기·히스토그램·톤 커브에만 적용됩니다. 2배는 +1스톱입니다.'))}</p>
            <p class="settings-note">${escapeUI(t('settings.hdr.hint', null, '화면의 최대 밝기(nit)는 설정 → 화면에서 조절하세요.'))}</p>
          </div></section>
          <section id="settings-page-display" class="settings-page" role="tabpanel" hidden><h2>${escapeUI(t('settings.display.heading', null, '화면 색역 조정'))}</h2><div class="settings-group">
            <label class="settings-field"><span data-i18n="settings.mode.label">${escapeUI(t('settings.mode.label', null, '출력 모드'))}</span><select data-i18n-aria="settings.mode.aria" aria-label="${escapeUI(t('settings.mode.aria', null, '화면 출력 모드'))}" name="mode"><option value="auto" data-i18n="settings.mode.auto">${escapeUI(t('settings.mode.auto', null, '자동'))}</option><option value="hdr" data-i18n="settings.mode.hdr">${escapeUI(t('settings.mode.hdr', null, 'HDR 요청'))}</option><option value="sdr">SDR</option></select></label>
            <label class="settings-field"><span data-i18n="settings.gamut.label">${escapeUI(t('settings.gamut.label', null, '사진 색영역'))}</span><select data-i18n-aria="settings.gamut.aria" aria-label="${escapeUI(t('settings.gamut.aria', null, '사진 색영역'))}" name="gamut"><option value="native" data-i18n="settings.gamut.native">${escapeUI(t('settings.gamut.native', null, '원본 색영역 유지'))}</option><option value="srgb" data-i18n="settings.gamut.srgb">${escapeUI(t('settings.gamut.srgb', null, 'sRGB로 제한'))}</option></select></label>
            <label class="settings-field"><span data-i18n="settings.space.label">${escapeUI(t('settings.space.label', null, '표시 참조 색공간'))}</span><select name="displaySpace" data-i18n-aria="settings.space.aria" aria-label="${escapeUI(t('settings.space.aria', null, '표시 참조 색공간'))}"><option value="display-p3" selected>Display P3</option><option value="srgb">sRGB</option><option value="auto" data-i18n="settings.space.auto">${escapeUI(t('settings.space.auto', null, '자동 (기존 선택 유지)'))}</option><option value="rec2020" data-i18n="settings.space.rec2020">${escapeUI(t('settings.space.rec2020', null, 'Rec.2020 참조'))}</option><option value="a98-rgb" data-i18n="settings.space.adobe">${escapeUI(t('settings.space.adobe', null, 'Adobe RGB (1998) 참조'))}</option><option value="prophoto-rgb" data-i18n="settings.space.prophoto">${escapeUI(t('settings.space.prophoto', null, 'ProPhoto RGB 참조'))}</option><option value="icc" data-i18n="settings.space.icc">${escapeUI(t('settings.space.icc', null, 'ICC matrix/TRC 참조'))}</option></select></label>
            <div class="settings-field"><span data-i18n="settings.profile.label">${escapeUI(t('settings.profile.label', null, 'ICC 참조'))}</span><span><button type="button" class="display-profile-load" data-i18n="settings.profile.load">${escapeUI(t('settings.profile.load', null, '불러오기…'))}</button><button type="button" class="display-profile-clear" data-i18n="settings.profile.clear">${escapeUI(t('settings.profile.clear', null, '지우기'))}</button><input type="file" class="display-profile-file" accept=".icc,.icm" hidden></span></div>
            <p class="settings-note display-profile-info"></p><p class="settings-note display-space-status" role="status"></p><p class="settings-note" data-i18n="settings.profile.note">${escapeUI(t('settings.profile.note', null, '참조 색공간과 ICC는 미리보기에만 적용됩니다.'))}</p>
            <label class="settings-field"><span data-i18n="settings.brightness.label">${escapeUI(t('settings.brightness.label', null, '미리보기 기준 밝기'))}</span><span class="settings-brightness"><input type="range" name="brightness" min="50" max="200" step="any" data-normal-step="5" value="100" data-i18n-aria="settings.brightness.aria" aria-label="${escapeUI(t('settings.brightness.aria', null, '미리보기 기준 밝기'))}" aria-describedby="brightness-reference brightness-metrics"><output>100%</output></span></label>
            <p id="brightness-reference" class="settings-note"><strong>100% = 0 EV</strong> {{settings.brightness.reference}}</p>
            <div class="brightness-reference-buttons" data-i18n-aria="settings.quickBrightness.aria" aria-label="${escapeUI(t('settings.quickBrightness.aria', null, '기준 밝기 빠른 선택'))}"><button type="button" data-brightness-reference="50">50% <span data-i18n="settings.quickBrightness.half">${escapeUI(t('settings.quickBrightness.half', null, '½배 · −1 EV'))}</span></button><button type="button" data-brightness-reference="100">100% <span data-i18n="settings.quickBrightness.standard">${escapeUI(t('settings.quickBrightness.standard', null, '기준 · 0 EV'))}</span></button><button type="button" data-brightness-reference="200">200% <span data-i18n="settings.quickBrightness.double">${escapeUI(t('settings.quickBrightness.double', null, '2배 · +1 EV'))}</span></button></div>
            <output id="brightness-metrics" class="brightness-metrics"></output>
            <div class="brightness-comparison" role="group" data-i18n-aria="settings.samples.aria" aria-label="${escapeUI(t('settings.samples.aria', null, '기준 밝기 비교 샘플'))}"><figure><figcaption data-i18n="settings.reference.caption">${escapeUI(t('settings.reference.caption', null, '100% 기준'))}</figcaption><canvas class="brightness-reference-canvas" role="img" data-i18n-aria="settings.reference.aria" aria-label="${escapeUI(t('settings.reference.aria', null, '100% 기준 회색 계조와 색상 샘플'))}"></canvas></figure><figure><figcaption class="brightness-draft-caption">${escapeUI(t('settings.draft.caption', null, '현재 설정 100%'))}</figcaption><canvas class="brightness-draft-canvas" role="img" data-i18n-aria="settings.draft.aria" aria-label="${escapeUI(t('settings.draft.aria', null, '현재 설정의 회색 계조와 색상 샘플'))}"></canvas></figure></div>
            <p class="settings-note brightness-sample-note" data-i18n="settings.samples.note">${escapeUI(t('settings.samples.note', null, '윗줄은 회색 계조, 아랫줄은 2% 암부, 18% 회색, 100% 백색과 RGB입니다.'))}</p>
            <p class="settings-note" data-i18n="settings.apply.note">${escapeUI(t('settings.apply.note', null, '사진에는 ‘적용’을 누른 뒤 반영됩니다.'))}</p></div>
            <div class="settings-group display-diagnostic"></div>
            <dl class="display-status"></dl><p class="settings-note" data-i18n="settings.mode.note">${escapeUI(t('settings.mode.note', null, '자동은 HDR 지원 환경에서 HDR 출력을 요청합니다. 실제 출력은 브라우저·운영체제·디스플레이 설정에 따릅니다. OS의 HDR 활성 상태는 브라우저에서 직접 확인할 수 없습니다.'))}</p>
          </section>
          <section id="settings-page-preedit" class="settings-page" role="tabpanel" hidden>
            <h2>${escapeUI(t('settings.preedit.heading', null, '기본 사전편집'))}</h2>
            <p class="settings-note" data-i18n="settings.preedit.note">${escapeUI(t('settings.preedit.note', null, '편집 전인 선형 DWG RAW 사진에 적용하며, 변경 사항은 바로 저장됩니다.'))}</p>
            <div class="settings-group">
              <label class="settings-field"><span data-i18n="settings.profileMode.label">${escapeUI(t('settings.profileMode.label', null, '기본 프로필 방식'))}</span>
                <select data-raw="mode">
                  <option value="A" data-i18n="settings.profileMode.default">${escapeUI(t('settings.profileMode.default', null, '안 A · 기본 프로필'))}</option>
                  <option value="B" data-i18n="settings.profileMode.preset">${escapeUI(t('settings.profileMode.preset', null, '안 B · 편집 프리셋 기본값'))}</option>
                  <option value="C" data-i18n="settings.profileMode.linear">${escapeUI(t('settings.profileMode.linear', null, '안 C · 순수 선형 (없음)'))}</option>
                  <option value="lr" data-i18n="settings.profileMode.lightroom">${escapeUI(t('settings.profileMode.lightroom', null, 'Lightroom 프로필 (.dcp / .xmp)'))}</option>
                  <option value="lut" data-i18n="settings.profileMode.lut">${escapeUI(t('settings.profileMode.lut', null, 'LUT 기본값 (.cube)'))}</option>
                </select>
              </label>
              <label data-raw="presets" class="settings-field" hidden><span data-i18n="settings.preset.label">${escapeUI(t('settings.preset.label', null, '연결 프리셋'))}</span><select data-raw="preset"></select></label>
              <label data-raw="styles" class="settings-field"><span data-i18n="settings.style.label">${escapeUI(t('settings.style.label', null, '스타일'))}</span>
                <select data-raw="style"><option value="Standard" data-i18n="settings.style.standard">${escapeUI(t('settings.style.standard', null, 'Standard'))}</option><option value="Vivid" data-i18n="settings.style.vivid">${escapeUI(t('settings.style.vivid', null, 'Vivid'))}</option><option value="Neutral" data-i18n="settings.style.neutral">${escapeUI(t('settings.style.neutral', null, 'Neutral'))}</option></select>
              </label>
              <div data-raw="imports" hidden>
                <label class="settings-field"><span data-i18n="settings.savedFiles.label">${escapeUI(t('settings.savedFiles.label', null, '저장된 파일'))}</span><select data-raw="list"></select></label>
                <input type="file" data-raw="file" hidden>
                <div class="settings-inline-actions">
                  <button type="button" data-raw="import" data-i18n="settings.import.label">${escapeUI(t('settings.import.label', null, '파일 가져오기…'))}</button>
                  <button type="button" data-raw="delete" data-i18n="settings.delete.label">${escapeUI(t('settings.delete.label', null, '삭제'))}</button>
                </div>
                <p class="settings-note" data-raw="lutNote" data-i18n="settings.lut.note">${escapeUI(t('settings.lut.note', null, '색공간 정보가 없는 LUT는 입출력에 sRGB를 사용합니다.'))}</p>
              </div>
            </div>
            <label class="raw-stack-option"><input type="checkbox" data-raw="stack">{{settings.stack.label}}</label>
            <p data-raw="detail" class="settings-note"></p>
            <div class="settings-inline-actions"><button type="button" data-raw="apply" data-i18n="settings.applyRaw.label">${escapeUI(t('settings.applyRaw.label', null, '현재 RAW에 바로 적용'))}</button></div>
            <p data-raw="status" class="settings-note" role="status"></p>
          </section>
          <section id="settings-page-library" class="settings-page" role="tabpanel" hidden><h2>${escapeUI(t('settings.library.heading', null, '라이브러리'))}</h2><dl class="library-status"></dl><div class="settings-inline-actions"><button type="button" data-library-action="focusPhotos" data-i18n="settings.focusPhotos.label">${escapeUI(t('settings.focusPhotos.label', null, '사진 목록으로 이동'))}</button><button type="button" data-library-action="focusPresets" data-i18n="settings.focusPresets.label">${escapeUI(t('settings.focusPresets.label', null, '프리셋으로 이동'))}</button></div></section>
          <section id="settings-page-performance" class="settings-page" role="tabpanel" hidden><h2>${escapeUI(t('settings.performance.heading', null, '성능 · AI · 캐시'))}</h2></section>
          <section id="settings-page-shortcuts" class="settings-page" role="tabpanel" hidden><h2>${escapeUI(t('settings.shortcuts.heading', null, '단축키 · 조작 안내'))}</h2></section>
          <section id="settings-page-about" class="settings-page" role="tabpanel" hidden><div class="about-brand"><img src="/branding/js-photo-editor-final.svg" data-i18n-alt="settings.logo.alt" alt="${escapeUI(t('settings.logo.alt', null, 'JS Photo Editor 공식 로고'))}"><div><h2>JS Photo Editor</h2><p class="settings-note" data-product-version>${escapeUI(root.PhotoProductVersion?.label || t('settings.version.missing', null, '버전 정보 없음'))}</p></div><button class="about-updates" type="button" data-i18n="settings.updates.label">${escapeUI(t('settings.updates.label', null, '웹에서 업데이트 정보 보기 ↗'))}</button></div>
            <div class="about-components" data-i18n-aria="settings.components.aria" aria-label="${escapeUI(t('settings.components.aria', null, '구성 요소 버전'))}"></div>
            <div class="about-history"></div>
            <details style="margin-top:18px;border-top:1px solid #444;padding-top:14px;font-size:12px;line-height:1.65;color:#ccc;overflow-wrap:anywhere;user-select:text">
              <summary style="cursor:pointer;font-weight:600;color:#eee;font-size:13px" data-i18n="settings.licenses.heading">${escapeUI(t('settings.licenses.heading', null, '오픈소스 라이선스 및 연구 인용'))}</summary>
              <p>JS Photo Editor · <a href="https://www.gnu.org/licenses/gpl-3.0.html" target="_blank" rel="noopener noreferrer" style="color:#a7d3ff">GNU GPL-3.0-or-later</a></p>
              <div style="padding:12px 14px;background:#ffffff08">
                <strong>AINR · MIA-UIB/nonlocal-matchfilter</strong><br>
                {{settings.licenses.weights}}<br>
                Copyright (c) 2026 Marco Sánchez Beeckman
                <p style="margin:10px 0 0">Marco Sánchez-Beeckman and Antoni Buades<br>
                <cite>Learned nonlocal feature matching and filtering for RAW image denoising</cite><br>
                <strong>Neural Networks</strong> (2027), Vol. 206, 109833<br>
                <a href="https://doi.org/10.1016/j.neunet.2026.109833" target="_blank" rel="noopener noreferrer" style="color:#a7d3ff">DOI 10.1016/j.neunet.2026.109833</a></p>
                <details style="margin-top:8px"><summary style="cursor:pointer" data-i18n="settings.licenses.mit">${escapeUI(t('settings.licenses.mit', null, 'MIT License 원문'))}</summary><p>Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:</p><p>The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.</p><p>THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.</p></details>
              </div>
              <p><strong><span data-i18n="settings.licenses.ai">${escapeUI(t('settings.licenses.ai', null, '온디바이스 AI'))}</span></strong> · <a href="/notices/ai-models/PROVENANCE.md" target="_blank" rel="noopener" data-i18n="settings.licenses.aiProvenance">${escapeUI(t('settings.licenses.aiProvenance', null, '모델별 출처·고지'))}</a> · <a href="/notices/ai-models/THIRD-PARTY-LICENSES.txt" target="_blank" rel="noopener" data-i18n="settings.licenses.aiFullTexts">${escapeUI(t('settings.licenses.aiFullTexts', null, '제3자 AI 라이선스 원문'))}</a><br><span data-i18n="settings.licenses.delivery">${escapeUI(t('settings.licenses.delivery', null, '첫 화면에서는 AI 런타임과 모델을 내려받지 않습니다. AI 기능을 사용할 때만 필요한 파일을 받고 WASM과 가중치의 SHA-256을 확인한 뒤 기기에 저장해 로컬에서 실행합니다. 비상업용(NC) 및 Places2 가중치는 사용하지 않습니다.'))}</span></p>
              <p><strong><a href="/vendor/onnxruntime-web/LICENSE" target="_blank" rel="noopener">MIT</a></strong><br><a href="https://github.com/microsoft/onnxruntime" target="_blank" rel="noopener noreferrer">ONNX Runtime Web 1.31.1</a> · Copyright (c) Microsoft Corporation</p>
              <p><strong>MIT × 4</strong><br><a href="https://huggingface.co/opencv/face_detection_yunet" target="_blank" rel="noopener noreferrer">YuNet</a> · <a href="https://huggingface.co/darktable-org/upscale-realplksr-onnx" target="_blank" rel="noopener noreferrer">RealPLKSR 4×</a> (PLKSR, Dongheon Lee et al.) · <a href="https://huggingface.co/madebyollin/taesdxl" target="_blank" rel="noopener noreferrer">TAESDXL Encoder / Decoder</a></p>
              <p><strong>Apache-2.0 × 8</strong><br><a href="https://huggingface.co/Heliosoph/mediapipe-face-onnx" target="_blank" rel="noopener noreferrer">MediaPipe Face Landmarker</a> · <a href="https://huggingface.co/onnx-community/mobilenetv4_conv_small.e2400_r224_in1k" target="_blank" rel="noopener noreferrer">MobileNetV4-Conv-Small</a> · <a href="https://huggingface.co/onnx-community/dinov2-with-registers-base" target="_blank" rel="noopener noreferrer">DINOv2-with-Registers-Base</a> · <a href="https://huggingface.co/NextEra-Development/u2netp-onnx" target="_blank" rel="noopener noreferrer">U²-Net-P</a> · <a href="https://huggingface.co/Xenova/modnet" target="_blank" rel="noopener noreferrer">MODNet</a> · <a href="https://huggingface.co/SacredNoir/isnet-general-use-onnx" target="_blank" rel="noopener noreferrer">IS-Net General</a> (<a href="https://github.com/xuebinqin/DIS" target="_blank" rel="noopener noreferrer">xuebinqin/DIS</a>) · <a href="https://huggingface.co/onnx-community/depth-anything-v2-small" target="_blank" rel="noopener noreferrer">Depth Anything V2 Small</a> · <a href="https://huggingface.co/depth-anything/DA3-SMALL" target="_blank" rel="noopener noreferrer">Depth Anything 3 Small</a></p>
              <p><strong>BSD-3-Clause × 2</strong><br><a href="https://github.com/xinntao/Real-ESRGAN" target="_blank" rel="noopener noreferrer">Real-ESRGAN General x4v3 FP16 / FP32</a></p>
              <p><strong>CC-BY-4.0</strong><br><a href="https://huggingface.co/Phips/2xNomosUni_span_multijpg_ldl" target="_blank" rel="noopener noreferrer">2xNomosUni_span_multijpg_ldl</a> · Philip Hofmann (Phips) · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC-BY-4.0</a> · <span data-i18n="settings.licenses.span">${escapeUI(t('settings.licenses.span', null, 'SPAN 아키텍처(CVPRW 2024, Apache-2.0)를 사용하며 JS Photo Editor가 가중치를 FP16 ONNX로 변환했습니다.'))}</span></p>
              <p><strong>HUSTVL</strong><br><a href="https://huggingface.co/hustvl/Moebius" target="_blank" rel="noopener noreferrer">Moebius</a> · <a href="/notices/ai-models/HUSTVL-LICENSE-1.0.txt" target="_blank" rel="noopener">HUSTVL License 1.0</a> (<a href="https://huggingface.co/hustvl/Moebius/raw/main/LICENSE" target="_blank" rel="noopener noreferrer" data-i18n="settings.licenses.upstream">${escapeUI(t('settings.licenses.upstream', null, '원본'))}</a>) · <span data-i18n="settings.licenses.moebius">${escapeUI(t('settings.licenses.moebius', null, 'Apache-2.0 기반입니다. JS Photo Editor가 Places2를 사용하지 않은 pretrained/diffusion_pytorch_model.bin을 Q4F16 ONNX로 변환하면서 Conv1×1→Linear 치환을 151회 적용했습니다.'))}</span></p>
              <p><strong data-i18n="settings.licenses.raw">${escapeUI(t('settings.licenses.raw', null, 'RAW 현상 · LibRaw 0.22.1'))}</strong><br>{{settings.licenses.libraw}}</p>
              <p><strong data-i18n="settings.licenses.lensfun">${escapeUI(t('settings.licenses.lensfun', null, 'Lensfun 렌즈 데이터베이스'))}</strong> · <a href="/lensfun-LICENSE.txt" target="_blank" rel="noopener">CC-BY-SA-3.0</a></p>
              <p><strong data-i18n="settings.licenses.profiles">${escapeUI(t('settings.licenses.profiles', null, '핫픽셀과 노이즈 프로필'))}</strong><br>{{settings.licenses.gpl}}</p>
              <p><strong data-i18n="settings.licenses.export">${escapeUI(t('settings.licenses.export', null, '내보내기와 카탈로그'))}</strong><br>@jsquash/jpeg 1.6.0 · @jsquash/webp 1.5.0 (Apache-2.0)<br>MozJPEG (BSD/zlib/IJG) · This software is based in part on the work of the Independent JPEG Group.<br>{{settings.licenses.codecs}}</p>
              <p><strong data-i18n="settings.licenses.lightcraft">${escapeUI(t('settings.licenses.lightcraft', null, 'LightCraft 선택 이식 · MIT'))}</strong><br>frame-cache.js · scene-gpu.js<br>Copyright (c) 2026 ArtCraft Team and the LightCraft contributors</p>
              <p><strong>Rust · Tauri · WebGPU</strong><br>{{settings.licenses.crates}} <a href="https://static.crates.io/crates/buildid/buildid-1.1.0.crate" target="_blank" rel="noopener noreferrer" style="color:#a7d3ff">buildid 1.1.0</a> {{settings.licenses.wasm}} <a href="https://static.crates.io/crates/colored/colored-3.1.1.crate" target="_blank" rel="noopener noreferrer" style="color:#a7d3ff">colored 3.1.1</a> {{settings.licenses.dependencies}}</p>
              <p><strong data-i18n="settings.licenses.fonts">${escapeUI(t('settings.licenses.fonts', null, '사이트 글꼴'))}</strong><br>Pretendard · IBM Plex Mono (SIL OFL 1.1)</p>
              <p data-i18n="settings.licenses.trademarks">${escapeUI(t('settings.licenses.trademarks', null, 'Adobe®, Lightroom®, DaVinci Resolve® 등은 각 권리자의 등록상표이며 JS Photo Editor와 공식 제휴 관계가 없습니다.'))}</p>
            </details>
          </section>
        </div></div><p class="settings-error" role="alert" hidden></p><footer class="settings-footer"><button type="button" class="settings-reset" data-i18n="settings.reset.label">${escapeUI(t('settings.reset.label', null, '화면 색역 기본값'))}</button><span></span><button type="button" class="settings-cancel">${escapeUI(t('settings.cancel.label', null, '취소'))}</button><button type="button" class="settings-apply" data-i18n="settings.apply.label">${escapeUI(t('settings.apply.label', null, '적용'))}</button></footer>`;
      this.dialogText = bindInlineText(this.dialog, {
        'settings.brightness.reference': () => t('settings.brightness.reference', null, '· 화면 백색과 최대 밝기는 아래에서 따로 조절합니다.'),
        'settings.stack.label': () => t('settings.stack.label', null, '프로필을 기본 작업스택으로 생성'),
        'settings.licenses.weights': () => t('settings.licenses.weights', null, '코드 및 사전학습 가중치(rawnoise_25_15_9nbr) · MIT'),
        'settings.licenses.libraw': () => t('settings.licenses.libraw', null, 'LGPL-2.1 §3에 따라 GPL-3.0-or-later로 결합합니다. dcraw, Little-CMS 2.19.1(MIT), DCB/FBDD/X3F(BSD), Adobe DNG SDK(MIT), libraw-wasm 래퍼(ISC)를 사용합니다.'),
        'settings.licenses.gpl': () => t('settings.licenses.gpl', null, 'RawTherapee와 darktable 파생 부분은 GPL-3.0-or-later를 따릅니다.'),
        'settings.licenses.codecs': () => t('settings.licenses.codecs', null, 'libwebp (BSD + PATENTS) · fflate 0.8.2 및 sql.js 1.15.1 (MIT)'),
        'settings.licenses.crates': () => t('settings.licenses.crates', null, '크레이트별 MIT, Apache-2.0 등 개별 조건이 적용됩니다. MPL-2.0 소스 다운로드 ·'),
        'settings.licenses.wasm': () => t('settings.licenses.wasm', null, '(WASM 포함) ·'),
        'settings.licenses.dependencies': () => t('settings.licenses.dependencies', null, '(의존성 목록). cfg_block 0.1.1은 Apache-2.0입니다.')
      });
      this.dialog.querySelector('.about-updates').addEventListener('click', () => openHomepage('updates'));
      const interfacePage=document.createElement('section');interfacePage.id='settings-page-interface';interfacePage.className='settings-page';interfacePage.setAttribute('role','tabpanel');interfacePage.innerHTML=`<h2>${escapeUI(t('settings.interface.heading', null, '인터페이스'))}</h2>`;interfacePage.append(this.dialog.querySelector('[name="uiScale"]').closest('.settings-group'));this.dialog.querySelector('.settings-pages').insertBefore(interfacePage,this.dialog.querySelector('#settings-page-display'));this.dialog.querySelector('#settings-page-general > h2').textContent=t('settings.edit.heading', null, '편집');this.dialog.querySelector('.settings-home')?.remove();
      this.windows.registerToolWindow('settings',this.dialog);
      this.displayDiagnostic=new root.DisplayDiagnostic.Diagnostic(this.dialog.querySelector('.display-diagnostic'));
      this.mappingUI=new root.DisplayMappingUI(this,this.controller);
      this.enableSettingsDrag();
      this.refreshPreedit=root.RawDefaultProfile.bind(this.dialog.querySelector('#settings-page-preedit'),this.controller.preedit.library,this.controller.preedit);
      const pages=V5Settings.pages;
      this.settingsEditor=V5Settings.build(this.dialog);
      for (const [key,label] of pages) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = label; button.dataset.settingsPage = key; button.id = `settings-tab-${key}`; button.setAttribute('role','tab'); button.setAttribute('aria-controls',`settings-page-${key}`);
        this.dialog.querySelector(`#settings-page-${key}`).setAttribute('aria-labelledby',button.id);
        button.addEventListener('click', () => this.setPage(key)); this.dialog.querySelector('.settings-nav').append(button);
      }
      this.dialog.querySelector('.settings-nav').addEventListener('keydown', event => {
        if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
        const tabs=Array.from(this.dialog.querySelectorAll('[data-settings-page]')),index=tabs.indexOf(event.target); if(index<0)return;event.preventDefault();
        const next=tabs[event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowDown'?1:-1)+tabs.length)%tabs.length];next.click();next.focus();
      });
      for (const button of this.dialog.querySelectorAll('[data-settings-route]')) button.addEventListener('click', () => this.setPage(button.dataset.settingsRoute));
      for (const button of this.dialog.querySelectorAll('[data-library-action]')) button.addEventListener('click', () => { this.opener=null;this.dialog.close();this.controller.commands[button.dataset.libraryAction](); });
      this.dialog.querySelector('.settings-close').addEventListener('click', () => this.dialog.close()); this.dialog.querySelector('.settings-cancel').addEventListener('click', () => this.dialog.close());
      this.dialog.addEventListener('close', () => {this.controller.cancelPeakPreview?.();this.displayDiagnostic.suspend();this.mappingUI.suspend();this.restoreWindowFocus(this.dialog,this.opener);});
      this.dialog.querySelector('[name="brightness"]').addEventListener('input', () => this.refreshBrightnessPreview());
      for (const input of this.dialog.querySelectorAll('[name="mode"],[name="gamut"]')) input.addEventListener('change', () => this.refreshBrightnessPreview());
      this.dialog.querySelector('[name="displaySpace"]').addEventListener('change',()=>{try{this.refreshBrightnessPreview();}catch(error){const node=this.dialog.querySelector('.settings-error');node.hidden=false;node.textContent=error.message;}});
      const profileFile=this.dialog.querySelector('.display-profile-file');this.dialog.querySelector('.display-profile-load').addEventListener('click',()=>{profileFile.value='';profileFile.click();});
      profileFile.addEventListener('change',async()=>{const file=profileFile.files[0];if(!file)return;const token=this.profileLoadVersion=(this.profileLoadVersion||0)+1;try{if(file.size>262144)throw Error(t('settings.icc.error', null, 'ICC 참조는256KiB 이하 RGB matrix/TRC만 지원합니다.'));const bytes=new Uint8Array(await file.arrayBuffer()),profile=root.DisplayColor.parseICC(bytes,file.name);profile.sourceSHA256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');if(token!==this.profileLoadVersion||!this.dialog.open)return;this.displayProfileDraft=profile;this.dialog.querySelector('[name="displaySpace"]').value='icc';this.refreshBrightnessPreview();const node=this.dialog.querySelector('.settings-error');node.hidden=true;node.textContent='';}catch(error){if(token!==this.profileLoadVersion||!this.dialog.open)return;const node=this.dialog.querySelector('.settings-error');node.hidden=false;node.textContent=error.message;}});
      this.dialog.querySelector('.display-profile-clear').addEventListener('click',()=>{this.profileLoadVersion=(this.profileLoadVersion||0)+1;this.displayProfileDraft=null;if(this.dialog.querySelector('[name="displaySpace"]').value==='icc')this.dialog.querySelector('[name="displaySpace"]').value='display-p3';this.refreshBrightnessPreview();});
      for (const button of this.dialog.querySelectorAll('[data-brightness-reference]')) button.addEventListener('click', () => { const input=this.dialog.querySelector('[name="brightness"]'); input.value=button.dataset.brightnessReference; input.dispatchEvent(new Event('input',{bubbles:true})); });
      this.dialog.querySelector('[name="uiScale"]').addEventListener('input',event=>{this.dialog.querySelector('.ui-scale-value').value=`${event.target.value}%`;});
      this.dialog.querySelector('[name=advancedColorScience]').addEventListener('change',()=>{this.advancedColorScienceEdited=true;this.refreshProcessingStatus();});
      for(const [selector,copy]of [['.advanced-new-work',false],['.advanced-copy-work',true]])this.dialog.querySelector(selector).addEventListener('click',()=>{try{this.controller.requestProcessingWork(copy);}catch(error){const message=this.dialog.querySelector('.settings-error');message.hidden=false;message.textContent=error.message;}});
      this.dialog.querySelector('.settings-reset').addEventListener('click', () => this.fillPreferences({...this.readPreferences(),...root.HDRPresentation.normalizePreferences()},{preserveACSIntent:true}));
      this.dialog.querySelector('.settings-apply').addEventListener('click', () => {
        try {
          const draft=this.readPreferences();
          this.settingsEditor.validate(draft.shortcuts);
          this.controller.savePreferences(draft,{advancedColorScienceChanged:this.advancedColorScienceEdited===true});
          this.fillPreferences(this.controller.getPreferences());
          this.refreshProcessingStatus();
          const message=this.dialog.querySelector('.settings-error');message.hidden=true;message.textContent='';
        }
        catch (error) { const message=this.dialog.querySelector('.settings-error');message.hidden=false;message.toggleAttribute('data-shortcut-conflict',!!error.shortcutConflict);message.textContent=error.message||t('settings.save.error', null, '설정을 저장하지 못했습니다.'); }
      });
    }
    restoreWindowFocus(frame, opener) {
      if(frame.open)return;
      const doc=frame.ownerDocument;
      if(doc.hasFocus()&&(doc.activeElement===doc.body||frame.contains(doc.activeElement)))opener?.focus({preventScroll:true});
    }
    enableSettingsDrag() {
      const dialog=this.dialog, heading=dialog.querySelector('.settings-heading');
      let drag=null;
      const position=(left,top)=>{
        const rect=dialog.getBoundingClientRect();
        Object.assign(dialog.style,{position:'fixed',margin:'0',right:'auto',bottom:'auto',
          left:`${Math.max(0,Math.min(document.documentElement.clientWidth-rect.width,left))}px`,
          top:`${Math.max(0,Math.min(document.documentElement.clientHeight-rect.height,top))}px`});
      };
      const finish=event=>{
        if(!drag||(event?.pointerId!==undefined&&event.pointerId!==drag.id))return;
        const id=drag.id;drag=null;
        if(heading.hasPointerCapture(id))heading.releasePointerCapture(id);
      };
      heading.addEventListener('pointerdown',event=>{
        if(event.button!==0||!event.isPrimary||drag||event.target.closest('button'))return;
        const rect=dialog.getBoundingClientRect();
        drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top};
        heading.setPointerCapture(event.pointerId);event.preventDefault();
      });
      heading.addEventListener('pointermove',event=>{
        if(drag?.id===event.pointerId)position(drag.left+event.clientX-drag.x,drag.top+event.clientY-drag.y);
      });
      for(const type of ['pointerup','pointercancel','lostpointercapture'])heading.addEventListener(type,finish);
      dialog.addEventListener('close',()=>finish());
      this.clampSettingsPosition=()=>{if(dialog.style.left){const rect=dialog.getBoundingClientRect();position(rect.left,rect.top);}};
      root.addEventListener('resize',()=>{finish();if(dialog.open)this.clampSettingsPosition();});
    }
    refreshProcessingStatus() {
      const status=this.controller.getProcessingStatus?.() || {supported:false,reason:t('settings.processing.unavailable', null, '고급 보정을 사용할 수 없습니다.')};
      const requested=this.dialog.querySelector('[name="advancedColorScience"]').checked;
      const current=status.effectiveModel==='legacy-encoded-srgb-v1'?t('settings.processing.legacy', null, '기존 보정'):status.effectiveModel==='scene-dwg-v1'?t('settings.processing.advanced', null, '고급 보정'):status.effectiveModel?t('settings.processing.unsupported', null, '지원하지 않는 보정 방식'):t('settings.processing.empty', null, '사진 미선택');
      const lines=[requested?t('settings.new.advanced', null, '새 작업 스택: 고급 보정 사용'):t('settings.new.legacy', null, '새 작업 스택: 기존 보정 사용'),t('settings.current.label', { current }, '현재 작업 스택: {current}')];
      if(status.notice)lines.push(status.notice);
      if(status.supported===false&&status.reason)lines.push(status.reason);
      if(status.newWorkSupported===false&&status.newWorkReason)lines.push(status.newWorkReason);
      const content=this.dialog.querySelector('.advanced-color-status');content.replaceChildren(...lines.map(text=>{const line=document.createElement('p');line.textContent=text;return line;}));
      for(const button of this.dialog.querySelectorAll('.advanced-new-work,.advanced-copy-work')){button.disabled=!(status.newWorkSupported??status.supported);button.title=status.newWorkReason||status.reason||'';}
    }
    readPreferences() { return {mapping:this.mappingUI.read(),advancedColorScience:this.dialog.querySelector('[name="advancedColorScience"]').checked,...root.HDRPresentation.normalizePreferences({...Object.fromEntries(['mode','gamut','brightness','displaySpace'].map(key=>[key,this.dialog.querySelector(`[name="${key}"]`).value])),displayProfile:this.displayProfileDraft||null,mapping:this.mappingUI.read()}),previewRatio:Number(this.dialog.querySelector('[name="previewRatio"]').value),uiLocale:this.dialog.querySelector('[name="uiLocale"]').value,uiScale:root.UIScale.normalize(this.dialog.querySelector('[name="uiScale"]').value),...this.settingsEditor.read()}; }
    fillPreferences(preferences,{preserveACSIntent=false}={}) { if(!preserveACSIntent)this.advancedColorScienceEdited=false; this.mappingUI.fill(preferences.mapping);if(preferences.curveView!==undefined)this.fillCurveView(preferences.curveView);this.profileLoadVersion=(this.profileLoadVersion||0)+1;this.displayProfileDraft=preferences.displayProfile?structuredClone(preferences.displayProfile):null;this.dialog.querySelector('[name="displaySpace"]').value=root.DisplayColor.normalize(preferences).displaySpace;this.dialog.querySelector('[name="advancedColorScience"]').checked=root.AdvancedColorEngine.processing.readPreference(preferences.advancedColorScience);this.refreshProcessingStatus();for(const key of ['mode','gamut','brightness'])this.dialog.querySelector(`[name="${key}"]`).value=preferences[key];this.dialog.querySelector('[name="previewRatio"]').value=preferences.previewRatio??1/3;this.dialog.querySelector('[name="uiLocale"]').value=preferences.uiLocale??'auto';this.dialog.querySelector('[name="uiScale"]').value=String(root.UIScale.normalize(preferences.uiScale));this.dialog.querySelector('.ui-scale-value').value=`${this.dialog.querySelector('[name="uiScale"]').value}%`;this.settingsEditor.fill(preferences);this.refreshBrightnessPreview(); }
    syncMeasuredHdrPeak(peakNits) {
      // Leave other fields in the open settings draft untouched.
      this.mappingUI.field('peakNits').value=String(peakNits);
      this.mappingUI.update();
    }
    fillCurveView(value) {
      const curve=root.SceneCurveAxis.preferences(value);
      this.dialog.querySelector('[name=curveHdrMode]').checked=curve.hdr;
      this.dialog.querySelector('[name=curveReferenceWhite]').value=String(Number((curve.referenceWhite*100).toPrecision(12)));
      this.dialog.querySelector('[name=hdrMaxMultiplier]').value=String(curve.hdrMaxMultiplier??root.SceneCurveAxis.defaultHdrMaxMultiplier);
    }
    refreshBrightnessPreview() {
      const preferences=this.readPreferences(),percent=Number(preferences.brightness.toFixed(2)),gain=preferences.brightness/100,ev=Math.log2(gain),evLabel=`${ev>0?'+':ev<0?'−':''}${Math.abs(ev).toFixed(2)}`;
      this.dialog.querySelector('[name="brightness"] + output').textContent=`${percent}%`;


      for(const button of this.dialog.querySelectorAll('[data-brightness-reference]'))button.setAttribute('aria-pressed',String(Number(button.dataset.brightnessReference)===preferences.brightness));
      if(!this.brightnessSample) {
        const width=512,height=96,data=new Float32Array(width*height*4),encode=v=>v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055;
        const patches=[[.02,.02,.02],[.18,.18,.18],[1,1,1],[.8,.04,.04],[.04,.8,.04],[.04,.04,.8]];
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){const linear=y<40?[x/(width-1),x/(width-1),x/(width-1)]:patches[Math.min(5,Math.floor(x/width*6))],i=(y*width+x)*4;for(let c=0;c<3;c++)data[i+c]=encode(linear[c])*255;data[i+3]=255;}
        this.brightnessSample={width,height,data};
        this.brightnessDisplay=new root.HDRPresentation.Display(()=>{if(this.dialog.open)this.refreshBrightnessPreview();});
      }
      // Use the same output mapping as the photo, with an isolated draft display.
      // Canvas context output mode is fixed on creation; recreate it when redrawing.
      for(const selector of ['.brightness-reference-canvas','.brightness-draft-canvas']){const previous=this.dialog.querySelector(selector);previous.replaceWith(previous.cloneNode(false));}
      this.brightnessDisplay.preferences={...preferences,brightness:100};
      this.brightnessDisplay.paint(this.dialog.querySelector('.brightness-reference-canvas'),this.brightnessSample);
      this.brightnessDisplay.preferences=preferences;
      this.brightnessDisplay.paint(this.dialog.querySelector('.brightness-draft-canvas'),this.brightnessSample);
      const canvas=this.dialog.querySelector('.brightness-draft-canvas'),selection=root.DisplayColor.surface(preferences),profile=this.displayProfileDraft;

      this.refreshBrightnessText=()=>{
        this.dialog.querySelector('.brightness-draft-caption').textContent=t('settings.draft.current', { percent }, '현재 설정 {percent}%');
        this.dialog.querySelector('.brightness-metrics').textContent=t('settings.brightness.metrics', { gain: Number(gain.toFixed(4)), ev: evLabel, gray: Number((18*gain).toFixed(2)) }, '매핑 전 선형 밝기 ×{gain} · {ev} EV · 18% 그레이 → {gray}% 선형 밝기');
        this.dialog.querySelector('.display-profile-info').textContent=profile?`${profile.name} · ICC v${profile.iccVersion} · matrix/TRC`:t('settings.profile.support', null, 'RGB 매트릭스 ICC v2/v4 · 감마 또는 파라메트릭 곡선 지원');
        this.dialog.querySelector('.display-space-status').textContent=t('settings.space.status', { reference: selection.referenceSpace, space: canvas.dataset.colorSpace || t('settings.space.unknown', null, '미확인'), precision: canvas.dataset.outputPrecision || t('settings.precision.unknown', null, '미확인') }, '참조 {reference} → 화면 {space} · {precision}')+(canvas.dataset.displayColorFallback?' · '+canvas.dataset.displayColorFallback:'');
      };
      this.refreshBrightnessText();
    }
    setPage(key) {
      const hdr=key==='hdr-tools';
      key=root.StorageSchema.settingsTab(key);
      // The AI workspace script is deferred until after the shell is built.
      if(key==='performance')root.JspeAIWorkspaceUI?.mountSettingsCachePanel(this.dialog.querySelector('#settings-page-performance'));
      if(this.dialog.open&&key==='display')this.mappingUI.activate();else this.mappingUI.suspend();
      if(key==='performance'){this.settingsEditor.stats();root.dispatchEvent?.(new CustomEvent('jspe:settings-performance-opened'));}
      this.dialog.dataset.page=key;
      if(key==='about')showReleaseHistory(this.dialog.querySelector('#settings-page-about'));
      if(key==='preedit')this.refreshPreedit();
      this.dialog.querySelector('.settings-apply').hidden=key==='preedit';
      this.dialog.querySelector('.settings-cancel').textContent=key==='preedit'?t('settings.preedit.close', null, '닫기'):t('settings.footer.cancel', null, '취소');
      if(key==='display')this.displayDiagnostic.refresh();else this.displayDiagnostic.suspend();
      for(const tab of this.dialog.querySelectorAll('[data-settings-page]')){const active=tab.dataset.settingsPage===key;tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;}
      for(const page of this.dialog.querySelectorAll('.settings-page'))page.hidden=page.id!==`settings-page-${key}`;
      this.dialog.querySelector('.settings-pages').scrollTop=0;
      if(hdr)requestAnimationFrame(()=>this.dialog.querySelector('[name=curveHdrMode]').scrollIntoView({block:'center'}));
      this.dialog.querySelector('.settings-reset').hidden=key!=='display';
      this.refreshStatus();
    }
    refreshStatus() {
      const state=this.controller.getState(),status=this.dialog.querySelector('.display-status'),library=this.dialog.querySelector('.library-status');status.replaceChildren();library.replaceChildren();
      const rows=(host,entries)=>{for(const [label,value] of entries){const term=document.createElement('dt'),description=document.createElement('dd');term.textContent=label;description.textContent=value;host.append(term,description);}};
      rows(status,[[t('settings.hdr.signal', null, '브라우저 HDR 능력 신호'),state.hdrCapable?t('settings.hdr.detected', null, '감지됨 · 실제 시각 판별은 별도'):t('settings.hdr.absent', null, '감지되지 않음')],[t('settings.preview.current', null, '현재 미리보기'),state.outputMode==='extended'?t('settings.preview.hdr', null, 'HDR 확장 출력'):state.outputMode==='standard'?t('settings.preview.sdr', null, 'SDR 출력'):t('settings.preview.empty', null, '사진 선택 후 확인')]]);
      rows(library,[[t('settings.photos.label', null, '사진'),t('settings.photos.count', { count: state.photoCount }, '{count}장')],[t('settings.presets.label', null, '프리셋'),t('settings.presets.count', { count: state.presetCount }, '{count}개')]]);
    }
    openSettings(page='general',opener=null) {
      this.closeMenus();
      if(!this.dialog.open){this.opener=opener||document.activeElement;this.fillPreferences(this.controller.getPreferences());const error=this.dialog.querySelector('.settings-error');error.hidden=true;error.textContent='';}
      this.setPage(page);this.windows.showToolWindow(this.dialog);if(this.dialog.dataset.page==='display')this.mappingUI.activate();
      this.clampSettingsPosition();
      this.dialog.querySelector('[data-settings-page][aria-selected="true"]').focus();
    }
  }
  AppShell.translate = t;
  root.AppShell=AppShell;
})(typeof globalThis==='object'?globalThis:this);

const V5Settings=(()=>{
  const t = globalThis.AppShell.translate;
  const {node,button,toast}=typeof V5Workshop==='undefined'?{}:V5Workshop;
  const pages=()=>[
    ['general',t('settings.general.tab', null, '편집 · 컬러 그레이딩'), t('settings.general.pageHeading', null, '편집 · 컬러 그레이딩')],['preedit',t('settings.preedit.tab', null, '기본 사전편집'), t('settings.preedit.pageHeading', null, '기본 사전편집')],['interface',t('settings.interface.tab', null, '인터페이스 · 작업공간'), t('settings.interface.pageHeading', null, '인터페이스 · 작업공간')],
    ['display',t('settings.display.tab', null, '화면 · 색관리'), t('settings.display.pageHeading', null, '화면 · 색관리')],['performance',t('settings.performance.tab', null, '성능 · AI · 캐시'), t('settings.performance.pageHeading', null, '성능 · AI · 캐시')],['library',t('settings.library.tab', null, '라이브러리 · 내보내기'), t('settings.library.pageHeading', null, '라이브러리 · 내보내기')],
    ['shortcuts',t('settings.shortcuts.tab', null, '단축키 · 조작 안내'), t('settings.shortcuts.pageHeading', null, '단축키 · 조작 안내')],['about',t('settings.about.tab', null, '버전')]
  ];
  const labels=()=>[
    [t('shortcuts.view.heading', null, '보기 · 탐색'),[t('shortcuts.holdOriginal.label', null, '원본 보기 (누르는 동안)'), t('shortcuts.holdOriginal.aria', null, '원본 보기 (누르는 동안)')],[t('shortcuts.toggleOriginal.label', null, '원본 보기 전환'), t('shortcuts.toggleOriginal.aria', null, '원본 보기 전환')],[t('shortcuts.toggleZoom.label', null, '맞춤 ↔ 100%'), t('shortcuts.toggleZoom.aria', null, '맞춤 ↔ 100%')],[t('shortcuts.fit.label', null, '전체 맞춤'), t('shortcuts.fit.aria', null, '전체 맞춤')],['100%', '100%'],['200%', '200%'],[t('shortcuts.split.label', null, '스플릿'), t('shortcuts.split.aria', null, '스플릿')],[t('shortcuts.clipping.label', null, '클리핑 경고'), t('shortcuts.clipping.aria', null, '클리핑 경고')],[t('shortcuts.info.label', null, '사진 정보'), t('shortcuts.info.aria', null, '사진 정보')],[t('shortcuts.history.label', null, '이력 · 스냅샷'), t('shortcuts.history.aria', null, '이력 · 스냅샷')]],
    [t('shortcuts.edit.heading', null, '편집 · 작업 스택'),[t('shortcuts.undo.label', null, '실행 취소'), t('shortcuts.undo.aria', null, '실행 취소')],[t('shortcuts.redo.label', null, '다시 실행'), t('shortcuts.redo.aria', null, '다시 실행')],[t('shortcuts.palette.label', null, '명령 팔레트'), t('shortcuts.palette.aria', null, '명령 팔레트')],[t('shortcuts.final.label', null, '최종 보기'), t('shortcuts.final.aria', null, '최종 보기')],[t('shortcuts.crop.label', null, '이미지에서 자르기'), t('shortcuts.crop.aria', null, '이미지에서 자르기')],[t('shortcuts.previous.label', null, '이전 카드'), t('shortcuts.previous.aria', null, '이전 카드')],[t('shortcuts.next.label', null, '다음 카드'), t('shortcuts.next.aria', null, '다음 카드')],[t('shortcuts.rename.label', null, '카드 이름 변경'), t('shortcuts.rename.aria', null, '카드 이름 변경')],[t('shortcuts.merge.label', null, '작업 합치기'), t('shortcuts.merge.aria', null, '작업 합치기')],[t('shortcuts.snapshot.label', null, '빠른 스냅샷'), t('shortcuts.snapshot.aria', null, '빠른 스냅샷')]],
    [t('shortcuts.grading.heading', null, '컬러 그레이딩 · 패널 · 창'),[t('shortcuts.detach.label', null, '그레이딩 분리 / 복귀'), t('shortcuts.detach.aria', null, '그레이딩 분리 / 복귀')],[t('shortcuts.switchTool.label', null, '커브 ↔ 컬러 휠'), t('shortcuts.switchTool.aria', null, '커브 ↔ 컬러 휠')],[t('shortcuts.hdr.label', null, 'HDR 모드'), t('shortcuts.hdr.aria', null, 'HDR 모드')],[t('shortcuts.focus.label', null, '집중 보기'), t('shortcuts.focus.aria', null, '집중 보기')],[t('shortcuts.basic.label', null, '기본'), t('shortcuts.basic.aria', null, '기본')],[t('shortcuts.color.label', null, '색상'), t('shortcuts.color.aria', null, '색상')],[t('shortcuts.mask.label', null, '마스킹'), t('shortcuts.mask.aria', null, '마스킹')],[t('shortcuts.cropTab.label', null, '자르기 탭'), t('shortcuts.cropTab.aria', null, '자르기 탭')],[t('shortcuts.develop.label', null, '고급 현상'), t('shortcuts.develop.aria', null, '고급 현상')],['AI', 'AI']],
    [t('shortcuts.library.heading', null, '라이브러리 · 선별 · 내보내기'),[t('shortcuts.showLibrary.label', null, '라이브러리'), t('shortcuts.showLibrary.aria', null, '라이브러리')],[t('shortcuts.check.label', null, '일괄 체크'), t('shortcuts.check.aria', null, '일괄 체크')],[t('shortcuts.pass.label', null, 'Pass'), t('shortcuts.pass.aria', null, 'Pass')],[t('shortcuts.reject.label', null, 'Reject'), t('shortcuts.reject.aria', null, 'Reject')],[t('shortcuts.unmark.label', null, '마킹 해제'), t('shortcuts.unmark.aria', null, '마킹 해제')],[t('shortcuts.compare.label', null, '다중 비교'), t('shortcuts.compare.aria', null, '다중 비교')],[t('shortcuts.copy.label', null, '가상 사본'), t('shortcuts.copy.aria', null, '가상 사본')],[t('shortcuts.export.label', null, '내보내기 관리자'), t('shortcuts.export.aria', null, '내보내기 관리자')]]
  ];
  function shortcuts(page, refreshers){
    const defaults=StorageSchema.defaultKeymap,ids=Object.keys(defaults),inputs=new Map();
    const editor=node('div','key-editor'),error=node('p','shortcut-key-error');
    function validate(keys){
      const conflict=StorageSchema.shortcutConflicts(keys)[0];
      if(conflict)throw Object.assign(Error(t('shortcuts.conflict.error', { key: conflict.key, actions: conflict.actions.map(id=>inputs.get(id).ariaLabel).join(' / ') }, '중복 단축키 {key} · {actions}')),{shortcutConflict:true});
    }
    const read=()=>Object.fromEntries([...inputs].map(([id,input])=>[id,input.value]));
    function warn(){
      delete error.dataset.reserved;
      error.textContent='';try{validate(read());}catch(e){error.textContent=e.message;}
      const footer=page.closest('dialog')?.querySelector('.settings-error');
      if(footer&&(error.textContent||footer.hasAttribute('data-shortcut-conflict'))){
        footer.textContent=error.textContent;footer.hidden=!error.textContent;footer.toggleAttribute('data-shortcut-conflict',!!error.textContent);
      }
    }
    function fill(keys){for(const [id,input] of inputs)input.value=keys[id]??defaults[id];warn();}
    let column;
    labels().forEach(([name,...items],index)=>{
      if(index%2===0){column=node('div');editor.append(column);}
      column.append(node('h4','',name));
      for(const [label,aria] of items){
        const id=ids.shift(),row=node('div','key-row'),input=node('input','shortcut-key-input');
        input.readOnly=true;input.dataset.shortcut=id;input.ariaLabel=aria;input.placeholder=t('shortcuts.key.placeholder', null, '지정 안 함');inputs.set(id,input);
        input.onkeydown=event=>{
          if(event.key==='Escape')return;
          event.preventDefault();event.stopPropagation();
          if(['Control','Shift','Alt','Meta'].includes(event.key))return;
          const key=['Backspace','Delete'].includes(event.key)?'':LiveViewActions.chord(event);
          if(StorageSchema.normalizeKeymap({[id]:key})[id]!==key||/^[0-5]$/.test(key)){
            error.dataset.reserved="true";error.textContent=t('shortcuts.reserved.error', null, '0~5는 별점 전용입니다. 다른 키 조합을 선택하세요.');return;
          }
          input.value=key;warn();
        };
        row.append(node('span','',label),input);
        for(const [symbol,value] of [['×',''],['↺',defaults[id]]]){
          const b=button(symbol,()=>{input.value=value;warn();});row.append(b);
        }
        column.append(row);
      }
    });
    const footer=node('footer');footer.append(error,button(t('shortcuts.resetAll.label', null, '단축키 전체 기본값 복원'),()=>fill(defaults)));
    page.append(editor,footer,node('p','settings-note',t('shortcuts.guide.note', null, 'Ctrl + 휠 확대 · Space + 드래그 이동 · Shift + 드래그 미세 조정 · Ctrl + 더블클릭 패널 분리 · 핸들 더블클릭 복귀 · 0~5 별점')));
    const refreshLabels=()=>{
      const groups=labels(),rows=editor.querySelectorAll('.key-row');
      editor.querySelectorAll('h4').forEach((heading,index)=>heading.textContent=groups[index][0]);
      groups.flatMap(group=>group.slice(1)).forEach(([label,aria],index)=>{
        const row=rows[index],input=row.querySelector('input'),[clear,reset]=row.querySelectorAll('button');
        row.firstElementChild.textContent=label;
        input.ariaLabel=aria;
        input.placeholder=t('shortcuts.key.placeholder', null, '지정 안 함');
        clear.title=t('shortcuts.clear.title', { label }, '{label} 해제');
        clear.ariaLabel=t('shortcuts.clear.aria', { label }, '{label} 해제');
        reset.title=t('shortcuts.reset.title', { label }, '{label} 기본값');
        reset.ariaLabel=t('shortcuts.reset.aria', { label }, '{label} 기본값');
      });
      footer.querySelector('button').textContent=t('shortcuts.resetAll.label', null, '단축키 전체 기본값 복원');
      footer.nextElementSibling.textContent=t('shortcuts.guide.note', null, 'Ctrl + 휠 확대 · Space + 드래그 이동 · Shift + 드래그 미세 조정 · Ctrl + 더블클릭 패널 분리 · 핸들 더블클릭 복귀 · 0~5 별점');
      if(error.dataset.reserved)error.textContent=t('shortcuts.reserved.error', null, '0~5는 별점 전용입니다. 다른 키 조합을 선택하세요.');
      else if(error.textContent)warn();
    };
    refreshLabels();
    refreshers.push(refreshLabels);
    return {read,fill,validate};
  }
  function theme(p){
    document.documentElement.dataset.theme=p.workspaceTheme;
    document.documentElement.dataset.canvasBg=p.canvasBackground;
  }
  function gradeDefaults(s,scene,p){
    const [low,high,falloff]=({wide:[.3,.7,.7],precise:[.45,.55,.25],standard:[.4,.6,.5]})[p.wheelRangePreset];
    s.wheelRange={low,high,falloff};
    if(scene&&p.wheelColorSpace==='linear-dwg-rgb'){
      s.wheels=s.wheels.map(w=>SceneColor.wheels.fromRGB(w,[50,50,50]));
      s.wheelModel=SceneColor.wheels.requiredModel(s.wheels);
    }
  }
  function defaults(work,raw,p){
    if(raw)work.optics=SceneWork.normalizeOptics({lensfun:p.autoLensfun,ca:p.autoCA});
    gradeDefaults(work.steps[0].settings,isSceneWork(work),p);
  }
  function executionBudget(p,mode){
    const cpu=mode==='nano-cpu',available=Math.max(1,navigator.hardwareConcurrency-p.cpuReservedCores);
    return {targetDutyFraction:Math.max(.1,(cpu?p.cpuBudgetPercent:p.gpuBudgetPercent)/100),
      cpuThreads:Math.min(available,p.cpuThreads||available),vramBudgetPercent:p.vramBudgetPercent};
  }
  function activate(p,initial=false){
    document.documentElement.dataset.cornerLock=String(p.checkCornerLock);
    theme(p);settingsHistory.setLimit(p.historyLimit);
    scenePreview.options.forceCpu=!p.webGPU||new URL(location.href).searchParams.has('sceneCpu');
    rawNRProviderPreference=p.nativeGPU?p.ainrProvider:'web';
    if(stage.dataset.dock!==p.filmstripDock)moveFilmstrip(p.filmstripDock);
    if(initial){
      const state=p.rememberGradingWindow&&p.gradingWindow;
      if(state?state.floating:p.gradingPlacement==='window'){
        panelWindows.detach('advanced');
        const frame=panelWindows.panels.get('advanced').floating;
        if(frame&&state&&['left','top','width','height'].every(k=>Number.isFinite(state[k])))panelWindows.place(frame,state);
      }
    }
    if(initial&&p.gradingPlacement==='right')queryUI('[data-tool=color]').click();
    Promise.resolve().then(()=>globalThis.PhotoPreviewCache?.setMaxBytes?.(Math.round(p.diskCacheMaxGB*1e9))).catch(e=>toast(e.message));
  }
  // Delta payloads can be referenced by saved Work, history, backups or other windows.
  // Cache cleanup removes only the reusable lookup index, never immutable Work data.
  async function deltaUsage(clear=false,except=''){
    const db=await catalogStore.adapter.open();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('documents',clear?'readwrite':'readonly');
      const store=tx.objectStore('documents');let bytes=0,count=0;
      for(const prefix of ['raw-delta:','ainr-index:v1:']){
        const scan=store.openCursor(IDBKeyRange.bound(prefix,prefix+'\uffff'));
        scan.onsuccess=()=>{
          const c=scan.result;if(!c)return;
          if(prefix==='raw-delta:'){if(c.key!==prefix+except)bytes+=c.value.blob.size;}
          else if(clear)c.delete();else count++;
          c.continue();
        };
      }
      tx.oncomplete=()=>{if(clear)catalogStore.ainrIndex.clear();resolve({bytes,count});};
      tx.onabort=()=>reject(tx.error);
    });
  }
  function deltaLimitBytes(){
    return Math.floor(Math.max(0,Math.min(1,v5Prefs.rawNrDeltaLimitGiB))*2**30);
  }
  // Advisory only. Saves enforce the limit inside the documents write transaction.
  async function checkDelta(encoded){
    const {bytes}=await deltaUsage(false,encoded.reference.id);
    if(bytes+encoded.blob.size>deltaLimitBytes())throw Error(t('settings.delta.error', null, 'RAW 차분 저장 설정 한도를 초과했습니다.'));
  }
  function build(dialog){
    const page=id=>dialog.querySelector('#settings-page-'+id),controls=new Map();
    const refreshers=[];
    const refreshI18n=()=>{
      for(const [id,label,title] of pages()){
        const tab=dialog.querySelector('[data-settings-page="'+id+'"]');
        if(tab)tab.textContent=label;
        if(title)page(id).querySelector('h2').textContent=title;
      }
      for(const update of refreshers)update();
    };
    refreshI18n();
    const hdr=page('hdr-tools');
    const group=hdr.querySelector('.settings-group');
    group.prepend(node('h4','',t('settings.axis.heading', null, '히스토그램 · 커브 HDR 축')));
    group.lastElementChild.textContent=t('settings.axis.note', null, '도구의 축 배수는 디스플레이 기준 밝기(nit)와 독립적입니다.');
    page('display').append(group);hdr.remove();
    const keys=shortcuts(page('shortcuts'), refreshers);
    function add(id,getTitle,getRows){
      const container=node('div','settings-group');container.append(node('h4','',getTitle()));
      for(const [key,[label,aria],options,min,max,step=1] of getRows()){
        const row=node('label','settings-field'),el=node(options&&typeof options==='object'?'select':'input');
        const value=StorageSchema.settingsDefaults[key];el.name=key;el.ariaLabel=aria;
        if(el.tagName==='SELECT'){
          for(const [v,name] of Object.entries(options))el.add(new Option(name,v));
        }else if(typeof value==='boolean')el.type='checkbox';
        else if(typeof value==='number')Object.assign(el,{type:'number',min,max,step});
        else el.type='text';
        controls.set(key,el);row.append(node('span','',label),el);container.append(row);
      }
      refreshers.push(()=>{
        container.firstElementChild.textContent=getTitle();
        for(const [key,[label,aria],options] of getRows()){
          const el=controls.get(key);
          el.previousElementSibling.textContent=label;
          el.ariaLabel=aria;
          if(options)for(const option of el.options)option.textContent=options[option.value];
        }
      });
      page(id).append(container);return container;
    }
    function note(text){
      const el=node('p','settings-note',text());
      refreshers.push(()=>el.textContent=text());
      return el;
    }
    add('general',()=>t('settings.grading.heading', null, '컬러 그레이딩 기본값'),()=>[
      ['wheelColorSpace',[t('settings.wheelColorSpace.label', null, '휠 색공간'), t('settings.wheelColorSpace.aria', null, '휠 색공간')],{oklab:'Oklab','linear-dwg-rgb':t('settings.wheelColorSpace.dwg', null, '선형 DWG RGB')}],
      ['wheelRangePreset',[t('settings.wheelRangePreset.label', null, '밝기 범위'), t('settings.wheelRangePreset.aria', null, '밝기 범위')],{standard:t('settings.wheelRangePreset.standard', null, '표준 40/60/50'),wide:t('settings.wheelRangePreset.wide', null, '넓게 30/70/70'),precise:t('settings.wheelRangePreset.precise', null, '정밀 45/55/25')}],
      ['previewFinalOutput',[t('settings.previewFinalOutput.label', null, '최종 보기로 시작'), t('settings.previewFinalOutput.aria', null, '최종 보기로 시작')]]
    ]);
    add('general',()=>t('settings.optics.heading', null, '광학 · 자르기'),()=>[['autoLensfun',[t('settings.autoLensfun.label', null, 'RAW 렌즈 보정'), t('settings.autoLensfun.aria', null, 'RAW 렌즈 보정')]],['autoCA',[t('settings.autoCA.label', null, 'RAW 색수차 제거'), t('settings.autoCA.aria', null, 'RAW 색수차 제거')]],['restoreCropZoom',[t('settings.restoreCropZoom.label', null, '자르기 종료 시 확대 배율 복원'), t('settings.restoreCropZoom.aria', null, '자르기 종료 시 확대 배율 복원')]]]);
    add('general',()=>t('settings.history.heading', null, '이력 · 스냅샷'),()=>[['historyLimit',[t('settings.historyLimit.label', null, '최대 보관 단계'), t('settings.historyLimit.aria', null, '최대 보관 단계')],{50:50,100:100,200:200}],['autoSnapshotBeforeMerge',[t('settings.autoSnapshotBeforeMerge.label', null, '합치기 전 스냅샷 저장'), t('settings.autoSnapshotBeforeMerge.aria', null, '합치기 전 스냅샷 저장')]]]);
    add('interface',()=>t('settings.theme.heading', null, '테마 · 색상'),()=>[
      ['workspaceTheme',[t('settings.workspaceTheme.label', null, '작업 영역 테마'), t('settings.workspaceTheme.aria', null, '작업 영역 테마')],{'dark-gray':t('settings.workspaceTheme.dark', null, '기본 다크 그레이'),charcoal:t('settings.workspaceTheme.charcoal', null, '차콜'),'oled-dark':t('settings.workspaceTheme.oled', null, 'OLED 다크'),'mid-gray':t('settings.workspaceTheme.mid', null, '미드 그레이')}],
      ['canvasBackground',[t('settings.canvasBackground.label', null, '메인 뷰 배경색'), t('settings.canvasBackground.aria', null, '메인 뷰 배경색')],{'match-workspace':t('settings.canvasBackground.match', null, '작업 영역과 동일'),'oled-black':t('settings.canvasBackground.oled', null, 'OLED 블랙'),charcoal:t('settings.canvasBackground.charcoal', null, '차콜'),'neutral-18':t('settings.canvasBackground.neutral', null, '18% 중성 회색')}]
    ]);
    add('interface',()=>t('settings.workspace.heading', null, '작업공간'),()=>[
      ['gradingPlacement',[t('settings.gradingPlacement.label', null, '시작할 때 그레이딩 위치'), t('settings.gradingPlacement.aria', null, '시작할 때 그레이딩 위치')],{bottom:t('settings.gradingPlacement.bottom', null, '하단 도크'),right:t('settings.gradingPlacement.right', null, '우측 색상 탭'),window:t('settings.gradingPlacement.window', null, '독립 창')}],
      ['rememberGradingWindow',[t('settings.rememberGradingWindow.label', null, '창 위치와 도킹 상태 기억'), t('settings.rememberGradingWindow.aria', null, '창 위치와 도킹 상태 기억')]],
      ['filmstripDock',[t('settings.filmstripDock.label', null, '필름스트립 위치'), t('settings.filmstripDock.aria', null, '필름스트립 위치')],{bottom:t('settings.filmstripDock.bottom', null, '하단'),left:t('settings.filmstripDock.left', null, '좌측'),right:t('settings.filmstripDock.right', null, '우측'),top:t('settings.filmstripDock.top', null, '상단')}],
      ['checkCornerLock',[t('settings.checkCornerLock.label', null, '체크 코너 클릭 전용 잠금'), t('settings.checkCornerLock.aria', null, '체크 코너 클릭 전용 잠금')]],
      ['shadowClipPercent',[t('settings.shadowClipPercent.label', null, '암부 클리핑 (%)'), t('settings.shadowClipPercent.aria', null, '암부 클리핑 (%)')],null,0,100,.1],['highlightClipPercent',[t('settings.highlightClipPercent.label', null, '명부 클리핑 (%)'), t('settings.highlightClipPercent.aria', null, '명부 클리핑 (%)')],null,0,100,.1],
      ['undoToastMs',[t('settings.undoToastMs.label', null, '되돌리기 안내 (ms)'), t('settings.undoToastMs.aria', null, '되돌리기 안내 (ms)')],null,0,60000]
    ]);
    add('interface',()=>t('settings.sensitivity.heading', null, '조작 감도'),()=>[['mouseWheelMode',[t('settings.mouseWheelMode.label', null, '확대 조작'), t('settings.mouseWheelMode.aria', null, '확대 조작')],{'ctrl-zoom':t('settings.mouseWheelMode.ctrl', null, 'Ctrl + 휠'),zoom:t('settings.mouseWheelMode.zoom', null, '휠 바로 확대')}],['shiftSensitivity',[t('settings.shiftSensitivity.label', null, 'Shift 미세 조정'), t('settings.shiftSensitivity.aria', null, 'Shift 미세 조정')],{'.25':'1/4','.125':'1/8'}]]);
    const fitLabel=()=>t('settings.fitProxyEdge.label', null, 'Fit 프록시 해상도');
    add('performance',()=>t('settings.preview.label', null, '미리보기 해상도'),()=>[
      ['fitProxyEdge',[fitLabel(),fitLabel()],{
        1200:t('settings.fitProxyEdge.fast', null, '1200px (빠름 · 저사양/모바일 권장)'),
        1600:t('settings.fitProxyEdge.balanced', null, '1600px (기본 · 균형)'),
        2400:t('settings.fitProxyEdge.high', null, '2400px (고해상도 · 4K/5K 모니터 권장)')
      }]
    ]).append(note(()=>t('settings.fitProxyEdge.note', null, '화면 맞춤 편집용 프록시에만 적용됩니다. 100% 확대와 내보내기는 원본 해상도를 사용합니다.')));
    add('performance',()=>t('settings.resources.heading', null, '연산 장치 · 자원 예산'),()=>[
      ['webGPU',[t('settings.webGPU.label', null, 'WebGPU 가속'), t('settings.webGPU.aria', null, 'WebGPU 가속')]],['nativeGPU',[t('settings.nativeGPU.label', null, 'Native GPU 사용'), t('settings.nativeGPU.aria', null, 'Native GPU 사용')]],['cpuThreads',[t('settings.cpuThreads.label', null, '최대 CPU 스레드 (0 자동)'), t('settings.cpuThreads.aria', null, '최대 CPU 스레드 (0 자동)')],null,0,Math.max(1,navigator.hardwareConcurrency-4)],
      ['cpuReservedCores',[t('settings.cpuReservedCores.label', null, '여유 코어'), t('settings.cpuReservedCores.aria', null, '여유 코어')],null,4,1024],...['cpu','gpu','vram'].map(key=>[key+'BudgetPercent',[t('settings.budget.label', { resource: key.toUpperCase() }, '{resource} 예산 (%)'), t('settings.budget.aria', { resource: key.toUpperCase() }, '{resource} 예산 (%)')],null,1,100])
    ]).append(note(()=>t('settings.resources.note', null, '자원 예산은 해당 설정을 지원하는 실행기에 적용됩니다.')));
    const nr=add('performance',()=>t('settings.ainr.heading', null, 'AINR · RAW 노이즈 감소'),()=>[
      ['ainrProvider',[t('settings.ainrProvider.label', null, '실행기'), t('settings.ainrProvider.aria', null, '실행기')],{auto:t('settings.ainrProvider.auto', null, '자동'),web:t('settings.ainrProvider.web', null, 'Web'),native:t('settings.ainrProvider.native', null, 'Native')}],['ainrStrength',[t('settings.ainrStrength.label', null, '기본 강도 (%)'), t('settings.ainrStrength.aria', null, '기본 강도 (%)')],null,0,200],
      ['ainrCpuFallback',[t('settings.ainrCpuFallback.label', null, 'GPU 실패 시 CPU 전환 허용'), t('settings.ainrCpuFallback.aria', null, 'GPU 실패 시 CPU 전환 허용')]],['rawNrDeltaLimitGiB',[t('settings.rawNrDeltaLimitGiB.label', null, '차분 저장 상한 (GiB)'), t('settings.rawNrDeltaLimitGiB.aria', null, '차분 저장 상한 (GiB)')],null,0,1,.125]
    ]);
    const cache=add('performance',()=>t('settings.cache.heading', null, '영구 디스크 캐시'),()=>[['diskCachePath',[t('settings.diskCachePath.label', null, '캐시 폴더'), t('settings.diskCachePath.aria', null, '캐시 폴더')]],['diskCacheMaxGB',[t('settings.diskCacheMaxGB.label', null, '최대 용량 (GB)'), t('settings.diskCacheMaxGB.aria', null, '최대 용량 (GB)')],null,.4,100,.1]]);
    const storage=node('p','settings-note'),delta=node('p','settings-note'),models=node('p','settings-note');
    const clear=button(t('settings.cache.clear', null, '캐시 비우기'),async()=>{
      try{await Promise.all([globalThis.PhotoPreviewCache?.clear?.(),thumbnailManager.queue.store.clear()]);await stats();}catch(e){storage.textContent=e.message;}
    });
    storage.classList.add('cache-summary');
    cache.append(storage,note(()=>t('settings.cache.note', null, '캐시만 삭제합니다. 원본 사진·카탈로그·편집 레시피는 유지됩니다.')),clear);
    nr.append(models,delta,button(t('settings.delta.clear', null, '차분 캐시 색인 비우기'),async()=>{
      try{await deltaUsage(true);await stats();}catch(e){delta.textContent=e.message;}
    }));
    refreshers.push(()=>{
      group.querySelector('h4').textContent=t('settings.axis.heading', null, '히스토그램 · 커브 HDR 축');
      group.lastElementChild.textContent=t('settings.axis.note', null, '도구의 축 배수는 디스플레이 기준 밝기(nit)와 독립적입니다.');
      clear.textContent=t('settings.cache.clear', null, '캐시 비우기');
      nr.lastElementChild.textContent=t('settings.delta.clear', null, '차분 캐시 색인 비우기');
    });
    async function stats(){
      clear.disabled=!globalThis.PhotoPreviewCache?.clear&&!thumbnailManager?.queue.store.clear;
      models.textContent=AINRRuntime.providers().map(r=>r.modelName).filter(Boolean).join(' · ')||t('settings.model.empty', null, '모델 미선택');
      try{
        const [preview,thumbs]=await Promise.all([globalThis.PhotoPreviewCache?.stats?.(),thumbnailManager.queue.store.stats()]);
        const size=bytes=>bytes>=2**30?(bytes/2**30).toFixed(2)+' GiB':bytes>=2**20?(bytes/2**20).toFixed(1)+' MiB':bytes>=1024?Math.ceil(bytes/1024)+' KiB':bytes+' B';
        const buckets=preview?.buckets||{},type=({indexeddb:t('settings.storage.browser', null, '브라우저 저장소'),memory:t('settings.storage.memory', null, '메모리')})[preview?.storageType]||t('settings.storage.unknown', null, '미확인');
        storage.textContent=t('settings.storage.summary', { total: size((preview?.totalBytes||0)+thumbs.totalBytes), preview: size(buckets.preview||0), thumbnails: size((buckets.thumbnail||0)+thumbs.totalBytes), raw: size(buckets.rawDecode||0), type }, '총 사용량 {total} · 미리보기 {preview} · 썸네일 {thumbnails} · RAW 캐시 {raw} · 저장 방식 {type}');

      }catch(e){storage.textContent=e.message;}
      try{
        const {bytes,count}=await deltaUsage();
        delta.textContent=t('settings.delta.summary', { size: (bytes/2**20).toFixed(1), count }, '{size} MiB · 재사용 색인 {count}건 · 저장소 한도 512 MiB. 작업과 이력의 차분 원본은 유지됩니다.').replace(/512 MiB/, (deltaLimitBytes()/2**20)+' MiB');
      }catch(e){delta.textContent=e.message;}
    }
    add('library',()=>t('settings.import.heading', null, '가져오기 · 원본'),()=>[
      ['importMode',[t('settings.importMode.label', null, '기본 방식'), t('settings.importMode.aria', null, '기본 방식')],{reference:t('settings.importMode.reference', null, '원래 위치 참조'),copy:t('settings.importMode.copy', null, '지정 폴더 복사')}],['importFolder',[t('settings.importFolder.label', null, '복사 저장 폴더'), t('settings.importFolder.aria', null, '복사 저장 폴더')]],['dateFolderRule',[t('settings.dateFolderRule.label', null, '날짜 폴더 규칙'), t('settings.dateFolderRule.aria', null, '날짜 폴더 규칙')]],
      ['duplicatePolicy',[t('settings.duplicatePolicy.label', null, '중복 처리'), t('settings.duplicatePolicy.aria', null, '중복 처리')],{skip:t('settings.duplicatePolicy.skip', null, '건너뛰기'),rename:t('settings.duplicatePolicy.rename', null, '이름 변경')}],['groupRawJpeg',[t('settings.groupRawJpeg.label', null, 'RAW + JPEG 묶기'), t('settings.groupRawJpeg.aria', null, 'RAW + JPEG 묶기')]]
    ]);
    add('library',()=>t('settings.catalog.heading', null, '카탈로그 · 가상 사본'),()=>[
      ['catalogBackupCadence',[t('settings.catalogBackupCadence.label', null, '백업 주기'), t('settings.catalogBackupCadence.aria', null, '백업 주기')],{manual:t('settings.catalogBackupCadence.manual', null, '수동'),weekly:t('settings.catalogBackupCadence.weekly', null, '주간'),exit:t('settings.catalogBackupCadence.exit', null, '종료 시')}],['catalogBackupCount',[t('settings.catalogBackupCount.label', null, '보관 개수'), t('settings.catalogBackupCount.aria', null, '보관 개수')],null,1,1000],['virtualCopySuffix',[t('settings.virtualCopySuffix.label', null, '가상 사본 접미사'), t('settings.virtualCopySuffix.aria', null, '가상 사본 접미사')]]
    ]).append(note(()=>t('settings.catalog.note', null, '자동 백업은 이 기기의 앱 저장소(IndexedDB)에 카탈로그·편집 정보만 저장합니다. 원본 사진은 제외하며 더 새 버전의 카탈로그는 덮어쓰지 않습니다.')));
    add('library',()=>t('settings.export.heading', null, '내보내기 기본값'),()=>[
      ['exportFormat',[t('settings.exportFormat.label', null, '형식'), t('settings.exportFormat.aria', null, '형식')],{jpeg:'JPEG',png:'PNG',webp:'WebP',tiff:'TIFF',exr:'EXR'}],
      ['exportColorSpace',[t('settings.exportColorSpace.label', null, '색공간'), t('settings.exportColorSpace.aria', null, '색공간')],{srgb:'sRGB','display-p3':'Display P3'}],['watermarkPresetId',[t('settings.watermarkPresetId.label', null, '워터마크 프리셋 ID'), t('settings.watermarkPresetId.aria', null, '워터마크 프리셋 ID')]]
    ]);
    function read(){
      const v5={...v5Prefs};
      for(const [key,el] of controls)v5[key]=el.type==='checkbox'?el.checked:typeof v5[key]==='number'?Number(el.value):el.value;
      const field=name=>dialog.querySelector('[name='+name+']');
      const curveView={...curveViewPreferences,hdr:field('curveHdrMode').checked,referenceWhite:field('curveReferenceWhite').valueAsNumber/100,hdrMaxMultiplier:field('hdrMaxMultiplier').valueAsNumber};
      if(curveView.hdr!==curveViewPreferences.hdr)curveView.hdrExplicit=true;
      if(!v5.rememberGradingWindow||v5.gradingPlacement!==v5Prefs.gradingPlacement)v5.gradingWindow=null;
      return {v5,shortcuts:keys.read(),curveView};
    }
    function fill(p){
      for(const [key,el] of controls){
        const value=p.v5?.[key]??v5Prefs[key];
        if(key==='rawNrDeltaLimitGiB'){el.value=Math.min(1,value);continue;}
        if(el.type==='checkbox')el.checked=value;else el.value=key==='shiftSensitivity'?String(value).slice(1):value;
      }
      keys.fill(p.shortcuts);theme(p.v5||v5Prefs);
    }
    for(const name of ['workspaceTheme','canvasBackground'])controls.get(name).onchange=event=>{
      theme(read().v5);
      event.currentTarget.focus({preventScroll:true});
    };
    dialog.addEventListener('close',()=>theme(v5Prefs));
    return {refreshI18n,read,fill,stats,validate:keys.validate};
  }
  return {get pages(){return pages();},theme,build,activate,gradeDefaults,defaults,checkDelta,get deltaLimitBytes(){return deltaLimitBytes();},executionBudget};
})();
