(function(root) {
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const escapeUI = text => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const categories = () => [
    ['light',t('mobile.light.label', null, '빛'),'basic',()=>t('mobile.light.heading', null, '빛')],
    ['detail',t('mobile.detail.label', null, '색·질감'),'detail',()=>t('mobile.detail.heading', null, '색·질감')],
    ['mixer',t('mobile.mixer.label', null, '색상 혼합'),'color',()=>t('mobile.mixer.heading', null, '색상 혼합')],
    ['tone',t('mobile.tone.label', null, '톤 커브'),'color',()=>t('mobile.tone.heading', null, '톤 커브')],
    ['wheels',t('mobile.wheels.label', null, '컬러 휠'),'color',()=>t('mobile.wheels.heading', null, '컬러 휠')],
    ['mask',t('mobile.mask.label', null, '마스킹'),'mask',()=>t('mobile.mask.heading', null, '마스킹')],
    ['crop',t('mobile.crop.label', null, '자르기'),'crop',()=>t('mobile.crop.heading', null, '자르기')],
    ['ai','AI','ai'],
    ['develop',t('mobile.develop.label', null, '고급 현상기능'),'develop',()=>t('mobile.develop.heading', null, '고급 현상기능')],
    ['curves',t('mobile.curves.label', null, '고급 커브'),'curves',()=>t('mobile.curves.heading', null, '고급 커브')],
    ['waveform',t('mobile.waveform.label', null, '웨이브폼'),'waveform',()=>t('mobile.waveform.heading', null, '웨이브폼')],
    ['stack',t('mobile.stack.label', null, '작업 스택'),'basic',()=>t('mobile.stack.heading', null, '작업 스택')],
    ['presets',t('mobile.presets.label', null, '프리셋'),'basic',()=>t('mobile.presets.heading', null, '프리셋')],
  ];
  class MobileWorkspace {
    static get openingPhoto(){return t('mobile.gallery.loading', null, '사진 여는 중…');}
    static get openError(){return t('mobile.gallery.error', null, '사진을 열지 못했습니다. 다른 사진을 선택하세요.');}
    static async openPickedFile(file,controller,env=root) {
      if(!file || !Number.isSafeInteger(file.size) || file.size<=0)throw Error(t('mobile.file.empty', null, '빈 파일은 열 수 없습니다. 기존 사진은 유지됩니다.'));
      if(env.RawImport?.isRaw(file.name)) {
        if(file.size>(env.RawImport.maxFileBytes??256*1024*1024))throw Error(t('mobile.raw.limit', null, '현재 RAW 파일 제한은 256MiB입니다. 기존 사진은 유지됩니다.'));
        if(typeof env.Worker!=='function'||typeof env.WebAssembly?.instantiate!=='function')throw Error(t('mobile.raw.unsupported', null, 'RAW를 여는 데 필요한 Worker 또는 WebAssembly를 사용할 수 없습니다. 기존 사진은 유지됩니다.'));
        if(!env.crossOriginIsolated)throw Error(t('mobile.raw.isolation', null, 'RAW를 여는 데 필요한 브라우저 격리 설정이 없습니다. HTTPS 연결과 사이트 설정을 확인하세요. 기존 사진은 유지됩니다.'));
        if(typeof controller.importRaws!=='function')throw Error(t('mobile.raw.error', null, '이 판본의 RAW 가져오기 연결을 확인하지 못했습니다.'));
        return controller.importRaws([{file,path:t('mobile.file.origin', null, '모바일에서 선택한 파일')}]);
      }
      return controller.openGalleryPhoto(file);
    }
    static async inspectWebSupport(env=root,facts={},timeoutMs=5000) {
      const id=value=>typeof value==='string'&&/^[a-z0-9_.-]{1,80}$/i.test(value)?value:null;
      const states=['idle','queued','preparing','running','cancelling','succeeded','failed','cancelled','unavailable'];
      const policyReasons=['mobile-verified-allowlist','mobile-soc-unconfirmed','mobile-below-cutoff','mobile-soc-not-allowlisted','nonmobile-existing-default','unresolved-device-existing-default'];
      const report={schema:'jspe-web-support-v1',productVersion:String(env.PhotoProductVersion?.label||root.PhotoProductVersion?.label||t('mobile.version.missing', null, '버전 정보 없음')),recordedAt:new Date().toISOString(),
        browser:{secureContext:env.isSecureContext===true,crossOriginIsolated:env.crossOriginIsolated===true,fileAPI:typeof env.File==='function'&&typeof env.Blob==='function',workerAPI:typeof env.Worker==='function',wasmAPI:typeof env.WebAssembly?.instantiate==='function'},
        gpu:{api:typeof env.navigator?.gpu?.requestAdapter==='function',state:'not-checked',limits:null},
        ainr:{interfaceConnected:facts.execution?.connected===true,capabilityObserved:facts.execution?.observed===true,readyResponse:facts.execution?.ready===true,actualCompletedBackend:id(facts.execution?.completedBackend),memoryPlan:null,memoryPlanState:'not-provided-by-ui-connection'},
        policy:{eligible:facts.policy?.eligible===true,reason:policyReasons.includes(facts.policy?.reason)?facts.policy.reason:'unconfirmed',hardwareVerdict:['GREEN','RED','UNKNOWN'].includes(facts.policy?.hardwareVerdict)?facts.policy.hardwareVerdict:'UNKNOWN',physicalDeviceVerified:false},
        current:{hasPhoto:facts.hasPhoto===true,kind:['raw','raster','catalog'].includes(facts.kind)?facts.kind:null,previewBackend:id(facts.previewBackend),operation:{state:states.includes(facts.operation?.state)?facts.operation.state:'idle',lane:['source','preview','detail','curve','ainr'].includes(facts.operation?.lane)?facts.operation.lane:null,ratio:Number.isFinite(facts.operation?.ratio)&&facts.operation.ratio>=0&&facts.operation.ratio<=1?facts.operation.ratio:null},ainrJobState:states.includes(facts.ainrJobState)?facts.ainrJobState:'idle'},
        scope:t('mobile.report.scope', null, '로컬 지원 상태 기록입니다. SoC/실기기·AINR 성공·메모리 안전성 인증이 아닙니다. 파일명·사진·모델 바이트·UA는 포함하지 않습니다.')};
      if(!report.browser.secureContext){report.gpu.state='insecure-context';return report;}
      if(!report.gpu.api){report.gpu.state='api-unavailable';return report;}
      let timer;const schedule=env.setTimeout?.bind(env)||root.setTimeout.bind(root),clear=env.clearTimeout?.bind(env)||root.clearTimeout.bind(root);
      try {
        const adapter=await Promise.race([env.navigator.gpu.requestAdapter({powerPreference:'low-power'}),new Promise(resolve=>{timer=schedule(()=>resolve('timeout'),timeoutMs);})]);
        if(adapter==='timeout')report.gpu.state='adapter-unconfirmed';
        else if(!adapter)report.gpu.state='adapter-unavailable';
        else {report.gpu.state='adapter-available';report.gpu.limits={};for(const key of ['maxBufferSize','maxStorageBufferBindingSize','maxComputeWorkgroupStorageSize','maxComputeInvocationsPerWorkgroup','maxComputeWorkgroupsPerDimension']){const value=adapter.limits?.[key];if(Number.isSafeInteger(value)&&value>0)report.gpu.limits[key]=value;}}
      } catch {report.gpu.state='adapter-check-failed';}
      finally {if(timer!==undefined)clear(timer);}
      return report;
    }
    constructor(shell, windows, colorUI, selectTool, getTool) {
      this.shell = shell; this.windows = windows; this.colorUI = colorUI; this.selectTool = selectTool; this.getTool = getTool;
      this.moves = new Map(); this.category = null; this.collapsed = false; this.scale = 1;
      this.media = root.matchMedia('(max-width: 64rem) and (orientation: portrait)');
      windows.deferFloatingClamp = () => this.media.matches;
      colorUI.mobileOpenBottom = tool => this.openCategory(tool === 'curves' ? 'curves' : tool === 'mask' ? 'mask' : 'wheels');
      this.toolbar = document.createElement('div'); this.toolbar.className = 'mobile-toolbar';
      this.toolbar.innerHTML = `<button type="button" class="mobile-histogram-toggle" aria-label="${escapeUI(t('mobile.histogram.aria', null, '히스토그램 표시'))}" aria-pressed="false">${escapeUI(t('mobile.histogram.label', null, '히스토그램'))}</button><span class="mobile-gallery-status" role="status" hidden></span>`;
      shell.bar.append(this.toolbar);
      this.galleryInput = document.createElement('input'); this.galleryInput.type = 'file'; this.galleryInput.accept = shell.libraryDialog.querySelector('.library-files-input')?.accept || 'image/*,.arw,.dng'; this.galleryInput.className = 'mobile-gallery-input'; this.galleryInput.hidden = true; document.body.append(this.galleryInput);
      shell.openMobileGallery = () => { this.galleryInput.value = ''; this.galleryInput.click(); };
      this.addPhoto = document.createElement('button'); this.addPhoto.type = 'button'; this.addPhoto.className = 'mobile-photo-add'; this.addPhoto.innerHTML = `<span class="mobile-photo-plus" aria-hidden="true">＋</span><span data-i18n="mobile.addPhoto.label">${escapeUI(t('mobile.addPhoto.label', null, '눌러서 사진 추가'))}</span>`; this.addPhoto.addEventListener('click',()=>shell.openMobileGallery()); document.querySelector('.live-view').append(this.addPhoto);
      this.galleryInput.addEventListener('change', async () => {
        const file = this.galleryInput.files[0]; if (!file || this.loading) return;
        const status = this.toolbar.querySelector('.mobile-gallery-status'); this.loading = true; this.addPhoto.disabled = true; status.hidden = false; status.textContent = MobileWorkspace.openingPhoto;
        try { await MobileWorkspace.openPickedFile(file,shell.controller); status.hidden = true; }
        catch (error) { status.textContent = error.message || MobileWorkspace.openError; }
        finally { this.loading = false; this.addPhoto.disabled = false; }
      });
      this.scopeMode = 'off';
      this.scopeOverlay = document.createElement('div'); this.scopeOverlay.className = 'mobile-scope-overlay';
      this.scopeOverlay.innerHTML = '<canvas role="img"></canvas>'; document.querySelector('.live-view').append(this.scopeOverlay);
      colorUI.mobileScopeCard = this.scopeOverlay; colorUI.observeChart(this.scopeOverlay.querySelector('canvas'));
      this.scopeOverlay.tabIndex=0;
      const context=event=>{if(event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')||!['waveform','vectorscope'].includes(this.scopeMode))return;event.preventDefault();event.stopPropagation();const card=this.scopeOverlay,scope=new Proxy({},{get:(_,key)=>key==='type'?this.scopeMode:['outline','zoom2x'].includes(key)?card.dataset[key]==='true':card.dataset[key],set:(_,key,value)=>{card.dataset[key]=String(value);return true;}}),rect=card.getBoundingClientRect();colorUI.openScopeSettings(card,scope,card,0,{x:event.type==='contextmenu'?event.clientX:rect.left+8,y:event.type==='contextmenu'?event.clientY:rect.bottom});};
      document.querySelector('.live-view').addEventListener('contextmenu',event=>{if(event.defaultPrevented)return;const r=this.scopeOverlay.getBoundingClientRect();if(event.clientX>=r.left&&event.clientX<=r.right&&event.clientY>=r.top&&event.clientY<=r.bottom)context(event);},{capture:true});
      this.scopeOverlay.addEventListener('contextmenu',context);this.scopeOverlay.addEventListener('keydown',event=>{if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)context(event);});
      this.toolbar.querySelector('.mobile-histogram-toggle').addEventListener('click', () => {
        const modes = ['off','histogram','waveform','vectorscope'];
        this.setScopeMode(modes[(modes.indexOf(this.scopeMode)+1)%modes.length]);
      });
      shell.createMenu('mobile','…',[
        {get label(){return t('mobile.choose.label', null, '사진 선택…');},get aria(){return t('mobile.choose.aria', null, '사진 선택…');},run:()=>shell.openMobileGallery()},
        {get label(){return t('mobile.undo.label', null, '되돌리기');},get aria(){return t('mobile.undo.aria', null, '되돌리기');},command:'undoSettings',photo:true},
        {get label(){return t('mobile.export.label', null, '사진 내보내기…');},get aria(){return t('mobile.export.aria', null, '사진 내보내기…');},run:trigger=>this.exportPhoto?.(trigger),photo:true}, {separator:true},
        {get label(){return t('mobile.fit.label', null, '전체 맞춤');},get aria(){return t('mobile.fit.aria', null, '전체 맞춤');},command:'fit',photo:true}, {get label(){return t('mobile.zoomIn.label', null, '확대');},get aria(){return t('mobile.zoomIn.aria', null, '확대');},command:'zoomIn',photo:true}, {get label(){return t('mobile.zoomOut.label', null, '축소');},get aria(){return t('mobile.zoomOut.aria', null, '축소');},command:'zoomOut',photo:true},
        {get label(){return t('mobile.original.label', null, '원본 비교');},get aria(){return t('mobile.original.aria', null, '원본 비교');},run:()=>this.toggleOriginal?.(),photo:true}, {separator:true},
        {get label(){return t('mobile.importLut.label', null, 'LUT 불러오기…');},get aria(){return t('mobile.importLut.aria', null, 'LUT 불러오기…');},command:'importLut',photo:true}, {get label(){return t('mobile.exportLut.label', null, '작업 LUT 내보내기…');},get aria(){return t('mobile.exportLut.aria', null, '작업 LUT 내보내기…');},command:'exportLut',photo:true},
        {separator:true}, {get label(){return t('mobile.preferences.label', null, '설정…');},get aria(){return t('mobile.preferences.aria', null, '설정…');},page:'general'}, {get label(){return t('mobile.display.label', null, '화면 색역 조정…');},get aria(){return t('mobile.display.aria', null, '화면 색역 조정…');},page:'display'}, {...shell.homepageItem,get label(){return t('mobile.homepage.label', null, '공식 홈페이지');},get aria(){return t('mobile.homepage.aria', null, '공식 홈페이지');}}, {get label(){return t('mobile.supportMenu.label', null, '웹 지원 확인…');},get aria(){return t('mobile.supportMenu.aria', null, '웹 지원 확인…');},run:trigger=>this.openWebSupport(trigger)}, {get label(){return t('mobile.shortcuts.label', null, '조작 안내…');},get aria(){return t('mobile.shortcuts.aria', null, '조작 안내…');},page:'shortcuts'}, {get label(){return t('mobile.about.label', null, '프로그램 정보…');},get aria(){return t('mobile.about.aria', null, '프로그램 정보…');},page:'about'},
      ]);
      const trigger = shell.menus.get('mobile').trigger; trigger.setAttribute('aria-label',t('mobile.more.aria', null, '더보기 메뉴')); this.toolbar.append(trigger);
      shell.controller.openWebSupport = opener => this.openWebSupport(opener);
      const refreshUndo = shell.refreshUndoState?.bind(shell);
      shell.refreshUndoState = () => {
        refreshUndo?.();
        const button = shell.menus.get('mobile').menu.querySelector('[data-command="undoSettings"]');
        if (button) button.disabled = !shell.controller.canUndoSettings?.();
      };
      shell.menus.get('mobile').menu.addEventListener('beforetoggle',event=>{
        if (event.newState !== 'open') return;
        shell.refreshUndoState();
      });
      this.storage = document.createElement('div'); this.storage.className = 'mobile-panel-storage'; document.body.append(this.storage);
      const editor = document.querySelector('.editor-panel');
      this.header = document.createElement('header'); this.header.className = 'mobile-editor-header';
      this.header.innerHTML = `<button type="button" class="mobile-category-back" data-i18n-aria="mobile.back.aria" aria-label="${escapeUI(t('mobile.back.aria', null, '편집 카테고리로 돌아가기'))}">‹</button><button type="button" class="mobile-editor-handle" aria-controls="mobile-category-grid right-content mobile-tool-content mobile-panel-content"><span id="mobile-category-title">${escapeUI(t('mobile.tools.heading', null, '편집 도구'))}</span><span aria-hidden="true">⌃</span></button>`;
      this.scopeSettings = document.createElement('button'); this.scopeSettings.type = 'button'; this.scopeSettings.className = 'mobile-scope-settings'; this.scopeSettings.textContent = t('mobile.settings.label', null, '설정'); this.scopeSettings.hidden = true;
      this.scopeSettings.setAttribute('aria-label',t('mobile.settings.aria', null, '스코프 설정')); this.scopeSettings.setAttribute('aria-haspopup','menu'); this.scopeSettings.setAttribute('aria-expanded','false'); this.header.append(this.scopeSettings);
      this.scopeSettings.addEventListener('click',()=>{
        const card = colorUI.scopePane?.querySelector('.scope-card'), scope = colorUI.scopes[0];
        if(card && scope) colorUI.openScopeSettings(this.scopeSettings,scope,card,0);
      });
      this.grid = document.createElement('nav'); this.grid.id = 'mobile-category-grid'; this.grid.className = 'mobile-category-grid'; this.grid.setAttribute('aria-label',t('mobile.categories.aria', null, '편집 카테고리'));
      for (const [id,label] of categories()) { const button = document.createElement('button'); button.type = 'button'; button.dataset.mobileCategory = id; button.textContent = label; button.addEventListener('click',()=>this.openCategory(id)); this.grid.append(button); }
      this.grid.addEventListener('keydown',event=>{
        const step = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-4,ArrowDown:4}[event.key];
        if (!step && !['Home','End'].includes(event.key)) return;
        event.preventDefault(); const buttons = [...this.grid.children], at = buttons.indexOf(event.target);
        buttons[event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length-1 : (at+step+buttons.length)%buttons.length].focus();
      });
      editor.prepend(this.header,this.grid);
      this.tools = document.createElement('div'); this.tools.id = 'mobile-tool-content'; this.tools.className = 'mobile-tool-content'; editor.append(this.tools);
      this.panelContent = document.createElement('div'); this.panelContent.id = 'mobile-panel-content'; this.panelContent.className = 'mobile-panel-content'; editor.append(this.panelContent);
      this.header.querySelector('.mobile-category-back').addEventListener('click',()=>this.showCategories());
      this.bindHandle(); this.bindLiveTap();
      this.media.addEventListener('change',()=>this.update());
      root.addEventListener('resize',()=>{ if (this.active) this.layout(); }); this.update();
      globalThis.JSPEi18n?.ready?.then(() => this.refreshI18n());
      globalThis.JSPEi18n?.onChange?.(() => this.refreshI18n());
    }
    refreshI18n(){
      for(const [id,label] of categories())this.grid.querySelector('[data-mobile-category="'+id+'"]').textContent=label;
      this.grid.setAttribute('aria-label',t('mobile.categories.aria', null, '편집 카테고리'));
      this.scopeSettings.textContent = t('mobile.settings.label', null, '설정');
            this.scopeSettings.setAttribute('aria-label',t('mobile.settings.aria', null, '스코프 설정'));
      this.shell.menus.get('mobile').trigger.setAttribute('aria-label',t('mobile.more.aria', null, '더보기 메뉴'));
      if(this.loading)this.toolbar.querySelector('.mobile-gallery-status').textContent=t('mobile.gallery.loading', null, '사진 여는 중…');
      this.refreshScopeLabel(this.scopeMode);
      this.refreshToolLabels(this.active);
      this.sync();
      if(this.supportDialog){
        const dialog=this.supportDialog;
        dialog.setAttribute('aria-label',t('mobile.support.aria', null, '웹 지원 확인'));
        if(dialog.querySelector('[data-web-support=refresh]').disabled)dialog.querySelector('.web-support-status').textContent=t('mobile.support.pending', null, '브라우저 연결 상태 확인 중… 닫아도 편집 작업은 바뀌지 않습니다.');
        else if(this.supportReport)MobileWorkspace.renderWebSupport(dialog,this.supportReport);
      }
    }
    refreshToolLabels(next){
      const download = this.shell.exportUI?.find('.export-destination option[value="download"]'); if(download)download.textContent = next?t('mobile.download.label', null, '다운로드'):t('mobile.download.zip', null, '다운로드 / 여러 장 ZIP');
      const basic = document.querySelector('[data-tool="basic"]'); basic.textContent = next?t('mobile.basic.mobile', null, '빛'):t('mobile.basic.desktop', null, '기본'); basic.setAttribute('aria-label',next?t('mobile.basicMobile.aria', null, '빛 · 화이트 밸런스와 톤'):t('mobile.basicDesktop.aria', null, '기본 설정'));
    }
    setScopeMode(mode) {
      const labels = this.scopeLabels();
      if (!Object.hasOwn(labels,mode)) return;
      this.scopeMode = mode; document.body.dataset.mobileScope = mode;
      document.body.dataset.mobileHistogram = String(mode === 'histogram');
      this.refreshScopeLabel(mode, labels);
      Object.assign(this.scopeOverlay.dataset,{scope:mode,scale:'hybrid',mode:'combined',units:'percent',centroid:'both',outline:'true',zoom2x:'false'});
      this.colorUI.refreshCharts();
    }
    scopeLabels() { return {off:t('mobile.scope.off', null, '히스토그램'),histogram:t('mobile.scope.histogram', null, '히스토그램'),waveform:t('mobile.scope.waveform', null, '웨이브폼'),vectorscope:t('mobile.scope.vectorscope', null, '벡터스코프')}; }
    refreshScopeLabel(mode, labels = this.scopeLabels()) {
      const button = this.toolbar.querySelector('.mobile-histogram-toggle');
      button.textContent = labels[mode]; button.setAttribute('aria-pressed',String(mode !== 'off'));
      const next = {off:t('mobile.next.histogram', null, '히스토그램'),histogram:t('mobile.next.waveform', null, '웨이브폼'),waveform:t('mobile.next.vectorscope', null, '벡터스코프'),vectorscope:t('mobile.next.off', null, '끄기')}[mode];
      button.setAttribute('aria-label',mode === 'off' ? t('mobile.scopeOff.aria', null, '히스토그램 표시') : t('mobile.scope.aria', { current: labels[mode], next }, '{current} 표시 중 · 다음: {next}'));


    }
    openWebSupport(opener) {
      if(!this.supportDialog) {
        const dialog=this.supportDialog=document.createElement('dialog');dialog.className='preset-dialog web-support-dialog';dialog.setAttribute('aria-label',t('mobile.support.aria', null, '웹 지원 확인'));
        dialog.innerHTML=`<h2 data-i18n="mobile.support.heading">${escapeUI(t('mobile.support.heading', null, '웹 지원 확인'))}</h2><p data-i18n="mobile.support.note">${escapeUI(t('mobile.support.note', null, '현재 브라우저의 연결 상태를 확인합니다. WebGPU 응답이 있어도 이 기기의 사진 편집·AINR 완료를 보증하지는 않습니다.'))}</p><p class="web-support-status" role="status" aria-live="polite"></p><dl class="web-support-summary"></dl><details><summary data-i18n="mobile.support.details">${escapeUI(t('mobile.support.details', null, '진단 세부 상태'))}</summary><pre class="web-support-json"></pre></details><h3 data-i18n="mobile.support.instructions">${escapeUI(t('mobile.support.instructions', null, '같은 판본에서 확인하기'))}</h3><ol><li data-i18n="mobile.support.select">${escapeUI(t('mobile.support.select', null, '사진 한 장을 선택합니다. RAW는 파일 앱의 원본을 사용하세요.'))}</li><li data-i18n="mobile.support.run">${escapeUI(t('mobile.support.run', null, 'AI에서 AINR 상태를 확인하고, 사용 가능한 경우에만 실행해 작업큐의 완료 또는 취소를 관찰합니다.'))}</li><li data-i18n="mobile.support.saveInstructions">${escapeUI(t('mobile.support.saveInstructions', null, '변경사항 저장됨을 확인하고 진단 JSON을 저장합니다. 실행이 비활성이면 그 상태를 그대로 저장하세요.'))}</li></ol><p data-i18n="mobile.support.privacy">${escapeUI(t('mobile.support.privacy', null, '진단은 이 기기에만 저장됩니다. 사진·모델·기기 원시 정보는 외부로 보내지 않습니다.'))}</p><div class="web-support-actions"><button type="button" data-web-support="refresh" data-i18n="mobile.refresh.label">${escapeUI(t('mobile.refresh.label', null, '다시 확인'))}</button><button type="button" data-web-support="save" disabled data-i18n="mobile.save.label">${escapeUI(t('mobile.save.label', null, '진단 JSON 저장'))}</button><button type="button" data-web-support="close" data-i18n="mobile.close.label">${escapeUI(t('mobile.close.label', null, '닫기'))}</button></div>`;
        document.body.append(dialog);dialog.querySelector('[data-web-support=refresh]').onclick=()=>this.refreshWebSupport();dialog.querySelector('[data-web-support=save]').onclick=()=>this.saveWebSupport();dialog.querySelector('[data-web-support=close]').onclick=()=>dialog.close();
        dialog.addEventListener('close',()=>{this.supportGeneration=(this.supportGeneration||0)+1;if(this.supportOpener?.isConnected)this.supportOpener.focus({preventScroll:true});});
      }
      this.supportOpener=opener;this.windows.adoptAuxiliary?.(this.supportDialog,opener);if(!this.supportDialog.open)this.supportDialog.showModal();void this.refreshWebSupport();
    }
    async refreshWebSupport() {
      const dialog=this.supportDialog,generation=this.supportGeneration=(this.supportGeneration||0)+1,refresh=dialog.querySelector('[data-web-support=refresh]'),save=dialog.querySelector('[data-web-support=save]'),status=dialog.querySelector('.web-support-status');
      refresh.disabled=true;save.disabled=true;status.textContent=t('mobile.support.pending', null, '브라우저 연결 상태 확인 중… 닫아도 편집 작업은 바뀌지 않습니다.');
      let facts={};try{facts=this.shell.controller.getWebSupportStatus?.()||{};}catch{/* A readonly/unknown Work still permits browser diagnostics. */}
      const report=await MobileWorkspace.inspectWebSupport(dialog.ownerDocument.defaultView,facts);
      if(!dialog.open||this.supportGeneration!==generation)return;
      this.supportReport=report;
      MobileWorkspace.renderWebSupport(dialog,report);
    }
    static renderWebSupport(dialog,report) {
      const refresh=dialog.querySelector('[data-web-support=refresh]'),save=dialog.querySelector('[data-web-support=save]'),status=dialog.querySelector('.web-support-status');
      refresh.disabled=false;save.disabled=typeof root.URL?.createObjectURL!=='function';status.textContent=t('mobile.support.ready', null, '확인한 상태를 기록했습니다. 실제 기기 동작과 AINR 완료는 아래 절차로 따로 확인하세요.');
      const gpu={'insecure-context':t('mobile.gpu.insecure', null, 'HTTPS 연결을 확인하세요.'),'api-unavailable':t('mobile.gpu.missing', null, '이 브라우저에서 WebGPU API를 제공하지 않습니다.'),'adapter-unavailable':t('mobile.gpu.unavailable', null, '사용 가능한 WebGPU 연결을 확인하지 못했습니다.'),'adapter-unconfirmed':t('mobile.gpu.unconfirmed', null, '아직 응답을 확인하지 못했습니다. 다시 확인할 수 있습니다.'),'adapter-check-failed':t('mobile.gpu.failed', null, 'WebGPU 연결 확인에 실패했습니다.'),'adapter-available':t('mobile.gpu.available', null, 'WebGPU 연결 응답 있음 · 실제 실행 검증은 별도')}[report.gpu.state];
      const raw=report.browser.workerAPI&&report.browser.wasmAPI&&report.browser.crossOriginIsolated?t('mobile.raw.ready', null, 'RAW 기본 API·격리 설정 있음 · 실제 파일 디코딩은 별도'):t('mobile.raw.requirements', null, 'RAW용 Worker·WebAssembly·격리 설정을 확인하세요.');
      const policy=report.policy.reason==='mobile-soc-unconfirmed'||report.policy.hardwareVerdict==='UNKNOWN'?t('mobile.policy.unknown', null, '칩 정보를 확정하지 못했습니다. 기기 미지원 판정은 아닙니다.')+(report.policy.eligible?t('mobile.policy.runtime', null, ' 명시 실행에서는 실제 런타임 검사를 합니다.'):''):report.policy.reason==='unresolved-device-existing-default'||report.policy.reason==='unconfirmed'?t('mobile.policy.unconfirmed', null, '플랫폼 조건 미확인 · 기존 설정 유지'):report.policy.eligible?t('mobile.policy.eligible', null, '현재 설정의 실행 조건 일치 · 실기기 보증 아님'):t('mobile.policy.ineligible', null, '현재 확인 정보가 실행 조건을 충족하지 못했습니다.');
      const ainr=!report.ainr.interfaceConnected?t('mobile.ainr.disconnected', null, 'AINR 실행 경로가 아직 연결되지 않았습니다.'):!report.ainr.capabilityObserved?t('mobile.ainr.unknown', null, '연결된 AINR 인터페이스의 준비 응답은 아직 미확인입니다.'):report.ainr.readyResponse?t('mobile.ainr.ready', null, '선택한 인터페이스가 준비 응답을 보냈습니다. 실제 완료는 별도입니다.'):t('mobile.ainr.unconfirmed', null, '현재 실행 조건이나 AINR 준비 상태가 확인되지 않았습니다.');
      const list=dialog.querySelector('.web-support-summary');list.replaceChildren();for(const [label,value]of [[t('mobile.version.label', null, '판본'),report.productVersion],[t('mobile.raw.label', null, '사진·RAW'),raw],[t('mobile.gpu.label', null, '브라우저 GPU'),gpu],[t('mobile.ainr.label', null, 'AINR 연결'),ainr],[t('mobile.policy.label', null, '기기 조건'),policy],[t('mobile.operation.label', null, '현재 작업'),report.current.operation.state==='failed'?t('mobile.operation.failed', null, '실패 상태 · 기존 원본을 다시 선택하거나 진단을 저장하세요.'):report.current.operation.state==='cancelled'?t('mobile.operation.cancelled', null, '취소됨'):report.current.operation.state==='running'?t('mobile.operation.running', null, '작업 중 · 라이브뷰와 작업큐에서 진행을 확인하세요.'):t('mobile.operation.idle', null, '진행 중인 화면 작업 없음')]]){const dt=list.ownerDocument.createElement('dt'),dd=list.ownerDocument.createElement('dd');dt.textContent=label;dd.textContent=value;list.append(dt,dd);}
      dialog.querySelector('.web-support-json').textContent=JSON.stringify(report,null,2);
    }
    saveWebSupport() {
      if(!this.supportReport)return;
      const url=URL.createObjectURL(new Blob([JSON.stringify(this.supportReport,null,2)],{type:'application/json'})),link=document.createElement('a');link.href=url;link.download='jspe-web-support-'+String(this.supportReport.productVersion).replace(/[^a-z0-9_.-]+/gi,'-')+'.json';link.click();root.setTimeout(()=>URL.revokeObjectURL(url),1000);
    }
    move(id,host) {
      const panel = this.windows.panels.get(id);
      if (!this.moves.has(id)) {
        const floating = panel.floating ? panel.floating.getBoundingClientRect().toJSON() : null;
        if (floating) this.windows.restore(id);
        const marker = document.createComment('mobile panel '+id); panel.node.before(marker); this.moves.set(id,{marker,floating});
      }
      if (panel.node.parentNode !== host) host.append(panel.node);
    }
    openCategory(id) {
      if (!this.active) return;
      const item = categories().find(item=>item[0] === id); if (!item) return;
      this.category = id; this.collapsed = false;
      if (id === 'curves') this.colorUI.bottomTool = 'curves';
      this.selectTool(item[2]); this.sync(); this.layout();
      document.querySelector('.right-content').scrollTop = 0; this.tools.scrollTop = 0; this.panelContent.scrollTop = 0;
      this.header.querySelector('.mobile-category-back').focus({preventScroll:true});
    }
    showCategories() {
      if (!this.active) return;
      const previous = this.category; this.category = null; this.collapsed = false;
      this.colorUI.finishCropEditing(); this.selectTool('basic'); this.sync(); this.layout();
      this.grid.querySelector(`[data-mobile-category="${previous}"]`)?.focus({preventScroll:true});
    }
    setCollapsed(value) {
      if (!this.active) return;
      if (this.collapsed === value) return;
      if (value && this.category !== 'crop') this.colorUI.finishCropEditing();
      this.collapsed = value; this.sync(); this.layout();
    }
    layout(height) {
      const workspace = document.querySelector('.workspace'), available = workspace.clientHeight, scale = root.UIScale?.factor || 1;
      if (scale !== this.scale && this.height && this.userHeight) this.height *= scale / this.scale;
      this.scale = scale;
      const handle = this.header.getBoundingClientRect().height || 44*scale;
      const maximum = Math.max(handle,available-Math.min(120*scale,available*.35));
      if (height !== undefined) this.userHeight = true;
      const preferred = height ?? (this.userHeight ? this.height : this.category==='ai' ? Math.max(available*.46,556*scale) : available*.46);
      this.height = Math.max(Math.min(maximum,handle+80*scale),Math.min(maximum,preferred));
      workspace.style.setProperty('--mobile-editor-height',`${this.collapsed?handle:this.height}px`);
    }
    bindHandle() {
      const handle = this.header.querySelector('.mobile-editor-handle'); let drag = null, dragged = false;
      handle.addEventListener('pointerdown',event=>{
        if (event.button !== 0 || event.isPrimary === false) return;
        drag = {id:event.pointerId,y:event.clientY,height:document.querySelector('.right-panel').getBoundingClientRect().height}; dragged = false;
        handle.setPointerCapture(event.pointerId); event.preventDefault();
      });
      handle.addEventListener('pointermove',event=>{
        if (drag?.id !== event.pointerId || Math.abs(event.clientY-drag.y)<6 && !dragged) return;
        dragged = true; this.collapsed = false; this.sync(); this.layout(drag.height+drag.y-event.clientY);
      });
      const finish = event=>{ if (drag?.id !== event.pointerId) return; drag = null; if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId); };
      for (const type of ['pointerup','pointercancel','lostpointercapture']) handle.addEventListener(type,finish);
      handle.addEventListener('click',event=>{ if (dragged && event.detail !== 0) { dragged = false; return; } dragged = false; this.setCollapsed(!this.collapsed); });
      handle.addEventListener('keydown',event=>{
        if (!['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
        event.preventDefault();
        if (event.key === 'End') this.setCollapsed(true);
        else { this.collapsed = false; if(event.key === 'Home')this.userHeight=false; this.sync(); this.layout(event.key === 'Home'?undefined:this.height+(event.key==='ArrowUp'?24:-24)*this.scale); }
      });
    }
    bindLiveTap() {
      const live = document.querySelector('.live-view'), pointers = new Set(); let tap = null;
      live.addEventListener('pointerdown',event=>{
        if (!this.active) return;
        pointers.add(event.pointerId); if (pointers.size>1) { if (tap) tap.multi = true; return; }
        if (event.button !== 0 || event.ctrlKey || event.altKey || event.metaKey || live.dataset.cropEditing === 'true' || event.target.closest('.main-mask-layer,.main-crop-editor,button,input,select,a,[role="button"]')) return;
        tap = {id:event.pointerId,x:event.clientX,y:event.clientY,time:performance.now(),moved:false};
      },true);
      live.addEventListener('pointermove',event=>{ if(tap?.id===event.pointerId && Math.hypot(event.clientX-tap.x,event.clientY-tap.y)>8) tap.moved = true; },true);
      const finish = event=>{
        pointers.delete(event.pointerId); if(tap?.id!==event.pointerId)return;
        const shouldFold = event.type==='pointerup' && !tap.multi && !tap.moved && performance.now()-tap.time<400;
        tap = null; if(shouldFold)this.setCollapsed(true);
      };
      for (const type of ['pointerup','pointercancel','lostpointercapture']) live.addEventListener(type,finish,true);
    }
    sync() {
      if (!this.active) return;
      if(this.category !== 'waveform' || this.collapsed) this.colorUI.closeScopeSettings();
      const tool = this.getTool(), item = categories().find(item=>item[0]===this.category);
      document.body.dataset.mobileTool = tool; document.body.dataset.mobileCategory = this.category || 'categories'; document.body.dataset.mobileCollapsed = String(this.collapsed);
      const title = this.header.querySelector('#mobile-category-title'); title.textContent = this.collapsed?t('mobile.editor.expand', null, '편집 도구 열기'):item?.[3]?.() || item?.[1] || t('mobile.editor.heading', null, '편집 도구');
      this.header.querySelector('.mobile-editor-handle').setAttribute('aria-expanded',String(!this.collapsed));
      this.header.querySelector('.mobile-category-back').hidden = !this.category || this.collapsed;
      this.grid.hidden = !!this.category;
      this.scopeSettings.hidden = this.category !== 'waveform' || this.collapsed;
      this.scopeSettings.disabled = !this.colorUI.scopes.length;
      const panel = ['stack','presets'].includes(this.category), advanced = ['curves','waveform'].includes(this.category);
      const content = document.querySelector('.right-content'); content.hidden = !this.category || panel || advanced; content.setAttribute('role','region'); content.setAttribute('aria-labelledby','mobile-category-title');
      this.tools.hidden = !advanced; this.tools.setAttribute('role','region'); this.tools.setAttribute('aria-labelledby','mobile-category-title'); this.panelContent.hidden = !panel;
      for(const id of ['stack','presets'])this.move(id,panel&&id===this.category?this.panelContent:this.storage);
      for(const [id,key] of [['advanced','curves'],['scopes','waveform']])this.windows.panels.get(id).node.hidden = this.category !== key;
      if(tool==='color')for(const [key,selector] of [['mixer','.color-mixer'],['tone','.standard-curves'],['wheels','.wheel-section']])content.querySelector(selector).hidden = this.category !== key;
      const send = content.querySelector('.standard-curves .workspace-send'); if(send)send.textContent = t('mobile.advancedCurves.label', null, '고급 커브 열기');
    }
    update() {
      const next = this.media.matches; if(this.active===next)return;
      this.shell.closeMenus(); this.active = next; document.body.dataset.mobileWorkspace = String(next);
      this.refreshToolLabels(next);

      if(next) {
        if(this.shell.libraryDialog.open)this.shell.libraryDialog.close();
        this.desktopBottomOpen = this.windows.query('.bottom-drawer').dataset.open; this.desktopTools = {bottomTool:this.colorUI.bottomTool,wheelLocation:this.colorUI.wheelLocation};
        this.colorUI.bottomTool = 'curves'; this.colorUI.wheelLocation = 'right';
        for(const id of ['navigator','stack','presets'])this.move(id,this.storage);
        this.move('editor',document.querySelector('.right-panel')); this.move('histogram',document.querySelector('.live-view'));
        for(const id of ['advanced','scopes'])this.move(id,this.tools);
      } else {
        for(const [id,{marker,floating}] of this.moves){const node=this.windows.panels.get(id).node;node.hidden=false;marker.replaceWith(node);if(floating){this.windows.detach(id);this.windows.place(this.windows.panels.get(id).floating,floating);}}
        this.moves.clear(); Object.assign(this.colorUI,this.desktopTools);
        const content = document.querySelector('.right-content'); content.hidden = false; content.setAttribute('role','tabpanel');
      }
      const tool = this.getTool(); this.selectTool(!next && ['detail','curves','waveform'].includes(tool)?'basic':tool);
      if(next){this.sync();this.layout();}
      if(!next&&this.desktopBottomOpen!==undefined&&this.windows.query('.bottom-drawer').dataset.open!==this.desktopBottomOpen)this.shell.controller.commands.toggleBottom();
      this.windows.layout(); root.dispatchEvent(new Event('resize'));
    }
  }
  root.MobileWorkspace = MobileWorkspace;
})(globalThis);
