(function(root) {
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

  const M=root.ExportSettings,linearFormat=format=>format==='exr'||format==='dng';
  class PhotoExportUI {
    constructor(controller) {
      this.defaults=M.create(M.readDefaults());
      this.controller=controller; this.current=structuredClone(this.defaults); this.quick=structuredClone(this.defaults); this.scenePngPolicies={}; this.workQueue=controller.workQueue||new root.PhotoWorkQueue();this.queue=this.workQueue.jobs;
      this.dialog=document.createElement('dialog'); this.dialog.className='photo-export'; this.dialog.setAttribute('aria-labelledby','photo-export-title');
      const refreshLabels = localized(this.dialog)`<header class="settings-heading"><h1 id="photo-export-title"></h1><button type="button" class="settings-close" aria-label="${() => t('export.close.aria', null, '내보내기 창 닫기')}">×</button></header>
        <nav class="export-nav" aria-label="${() => t('export.nav.aria', null, '내보내기 매니저')}"><button type="button" data-export-page="settings">${() => t('export.settings.tab', null, '출력 설정')}</button><button type="button" data-export-page="queue">${() => t('export.queue.tab', null, '작업목록')} <span class="export-queue-count">0</span></button></nav>
        <section class="export-quick" hidden><div class="export-quick-photo"></div><dl class="export-quick-summary"></dl><button type="button" class="export-edit-quick">${() => t('export.quick.edit', null, '빠른 내보내기 설정 편집')}</button></section>
        <div class="export-body"><aside class="export-sources"><header><h2>${() => t('export.sources.heading', null, '내보낼 사진')} <span class="export-selected-count" aria-live="polite"></span></h2>
          <div class="export-target"><button type="button" data-source="current" class="export-select-current">${() => t('export.current.label', null, '현재 사진')}</button>
          <button type="button" data-source="checked" class="export-select-checked">${() => t('export.checked.label', null, '체크된 사진')}</button>
          <button type="button" data-source="visible" class="export-select-visible">${() => t('export.visible.label', null, '표시된 사진')}</button>
          <button type="button" class="export-select-none">${() => t('export.deselect.label', null, '선택 해제')}</button></div>
          <label class="export-check" hidden><input type="checkbox" class="export-outside"><span></span></label>
        </header><div class="export-photo-list"></div></aside>
        <form class="export-form" novalidate><section><h2>${() => t('export.file.heading', null, '파일')}</h2><label>${() => t('export.format.label', null, '형식')}<select name="format" aria-label="${() => t('export.format.aria', null, '내보내기 형식')}"></select></label><label>${() => t('export.suffix.label', null, '파일명 접미사')}<input name="suffix" type="text" maxlength="60" aria-label="${() => t('export.suffix.aria', null, '파일명 접미사')}"></label><p class="export-filename"></p></section>
        <section class="export-color-section"><h2>${() => t('export.color.heading', null, '출력 색상')}</h2><label>${() => t('export.range.label', null, '다이내믹 레인지')}<select name="colorMode" aria-label="${() => t('export.range.aria', null, '출력 다이내믹 레인지')}"><option value="sdr">SDR</option><option value="pq">HDR PQ · PNG16</option><option value="linear">${() => t('export.linear.option', null, '선형 HDR · OpenEXR')}</option></select></label><label>${() => t('export.gamut.label', null, '색역')}<select name="colorGamut" aria-label="${() => t('export.gamut.aria', null, '출력 색역')}"><option value="srgb">sRGB</option><option value="display-p3">Display P3</option><option value="rec2020">Rec.2020</option></select></label><label class="export-hdr-white">${() => t('export.white.label', null, '기준 백색(nit)')}<input type="number" name="referenceWhite" min="80" max="500" step="1" aria-label="${() => t('export.white.aria', null, 'HDR 기준 백색')}"></label><p class="export-color-hint"></p></section>
        <section><h2>${() => t('export.encoding.heading', null, '인코딩')}</h2><label class="export-compression-label">${() => t('export.compression.label', null, '압축 방식')}<select name="compression" aria-label="${() => t('export.compression.aria', null, '압축 방식')}"></select></label><label class="export-bits-label">${() => t('export.depth.label', null, '비트 심도')}<select name="bitDepth" aria-label="${() => t('export.depth.aria', null, '출력 비트 심도')}"><option value="8">8bit</option><option value="16">16bit</option></select></label>
        <label class="export-quality-label">${() => t('export.quality.label', null, '품질')}<div class="export-range"><input type="range" name="quality" min="1" max="100" step="1" aria-label="${() => t('export.quality.aria', null, '내보내기 품질')}"><output data-output="quality"></output></div></label><p class="export-lossless" hidden>${() => t('export.lossless.label', null, '무손실')}</p>
        <label class="export-effort-label">${() => t('export.effort.label', null, '압축 노력')}<div class="export-range"><input type="range" name="effort" min="0" max="10" step="1" aria-label="${() => t('export.effort.aria', null, '압축 노력')}"><output data-output="effort"></output></div></label><p class="export-effort-hint">${() => t('export.effort.hint', null, '낮게: 빠른 처리 · 높게: 파일 크기 최적화')}</p></section>
        <section><h2>${() => t('export.metadata.heading', null, '메타데이터')}</h2><label>${() => t('export.metadata.label', null, '유지 범위')}<select name="metadataMode" aria-label="${() => t('export.metadata.aria', null, '메타데이터 유지')}"><option value="all">${() => t('export.metadata.all', null, '지원 항목 유지')}</option><option value="selected">${() => t('export.metadata.selected', null, '선택한 항목만')}</option><option value="none">${() => t('export.metadata.none', null, '제거')}</option></select></label><div class="export-metadata-fields"></div><label class="export-check"><input name="icc" type="checkbox">${() => t('export.icc.label', null, '출력 sRGB 프로파일(ICC) 포함')}</label><p class="export-dng-metadata" hidden>${() => t('export.metadata.dngHint', null, 'DNG는 EXIF에서 카메라 제조사와 모델만 유지합니다.')}</p><p class="export-standard-metadata">${() => t('export.metadata.standardHint', null, 'EXIF 표준 촬영 정보와 GPS를 지원합니다. MakerNote·내장 썸네일은 제외합니다. GPS 제외 시 XMP·IPTC 원문도 제외합니다. IPTC 원문은 JPEG에서만 유지합니다.')}</p></section>
        <section class="export-scene" hidden><h2>${() => t('export.scene.heading', null, '선형 DWG 출력')}</h2><p>${() => t('export.scene.description', null, 'sRGB·Display P3·Rec.2020 JPEG/WebP8·PNG/TIFF8/16 또는 선형 EXR/DNG16/32. 편집 원본은 유지됩니다.')}</p><label>${() => t('export.policy.label', null, '색역 밖의 색 처리')}<select name="scenePolicy" aria-label="${() => t('export.policy.aria', null, 'scene 출력 색역 처리')}"><option value="">${() => t('export.policy.placeholder', null, '방식을 선택하세요')}</option><option value="clip">${() => t('export.policy.clip', null, '범위 밖의 RGB 값을 경계값으로 자르기 (Clip)')}</option><option value="map">${() => t('export.policy.map', null, 'SDR Map · 색상과 명도를 기준으로 채도 줄이기')}</option><option value="preserve">${() => t('export.policy.preserve', null, '선형 보존 · 음수와 1 초과 유지')}</option></select></label><p class="export-scene-hint"></p></section>
        <section><h2>${() => t('export.resize.heading', null, '크기 조정')}</h2>
          <label class="export-check"><input type="checkbox" name="resizeEnabled">${() => t('export.resize.enable', null, '출력 크기 조정')}</label>
          <div class="export-resize-options" hidden>
            <label>${() => t('export.resize.basis', null, '기준')}<select name="resizeMode"></select></label>
            <label>${() => t('export.resize.size', null, '크기 (px)')}<input type="number" name="resizePixels" min="64" max="65535" step="1"></label>
            <label class="export-check"><input type="checkbox" name="resizeEnlarge">${() => t('export.resize.enlarge', null, '작은 사진도 확대')}</label>
            <p>${() => t('export.resize.hint', null, '자른 사진의 비율을 유지합니다. 출력 형식과 메모리 한도 안에서 고해상도 내보내기를 지원합니다.')}</p>
          </div>
        </section>
        <section><h2>${() => t('export.watermark.heading', null, '워터마크')}</h2>
          <label class="export-check"><input type="checkbox" name="watermarkEnabled">${() => t('export.watermark.enable', null, '텍스트 워터마크 추가')}</label>
          <div class="export-watermark-options" hidden>
            <label>${() => t('export.watermark.text', null, '문구')}<input type="text" name="watermarkText" maxlength="120"></label>
            <label>${() => t('export.watermark.position', null, '위치')}<select name="watermarkPosition"></select></label>
            <label>${() => t('export.watermark.opacity', null, '불투명도')}<div class="export-range"><input type="range" name="watermarkOpacity" min="10" max="100"><output data-output="watermarkOpacity"></output></div></label>
            <label>${() => t('export.watermark.size', null, '크기 (짧은 변)')}<div class="export-range"><input type="range" name="watermarkSize" min="1" max="10"><output data-output="watermarkSize"></output></div></label>
          </div>
        </section>
        <section class="export-defaults"><button type="button" class="export-save-defaults">${() => t('export.defaults.save', null, '형식·색역·워터마크를 기본값으로 저장')}</button></section>
        <p class="export-error" role="alert" hidden></p></form></div>
        <section class="export-queue" hidden><p class="export-queue-empty">${() => t('export.queue.empty', null, '추가된 내보내기 작업이 없습니다.')}</p><div class="export-queue-list"></div></section>
        <footer class="settings-footer"><span class="export-status" role="status">${() => t('export.output.initial', null, '원본 해상도 출력')}</span><select class="export-destination" aria-label="${() => t('export.destination.aria', null, '내보내기 저장 방식')}"><option value="download">${() => t('export.destination.download', null, '다운로드 / 여러 장 ZIP')}</option><option value="folder">${() => t('export.destination.folder', null, '폴더에 저장')}</option></select><button type="button" class="export-cancel" hidden>${() => t('export.cancel.label', null, '취소')}</button><button type="button" class="export-set-quick">${() => t('export.quick.set', null, '빠른 내보내기로 지정')}</button><button type="button" class="export-apply">${() => t('export.apply.label', null, '설정 적용')}</button><button type="button" class="export-add">${() => t('export.add.label', null, '목록에 추가')}</button><button type="button" class="export-submit">${() => t('export.submit.label', null, '내보내기')}</button></footer>`;
      document.body.append(this.dialog);
      for(const [field,choices] of [['resizeMode',M.resizeModes],['watermarkPosition',M.positions]])
        for(const [value,label] of Object.entries(choices))this.field(field).append(new Option(label,value));
      this.find('.export-save-defaults').addEventListener('click',()=>{
        const fields=[], [error]=M.validate(this.settings,fields);
        if(error){this.showError(error,fields[0]);return;}
        try{
          this.defaults=M.create(M.saveDefaults(this.settings,this.controller.saveExportDefaults));
          this.current=structuredClone(this.defaults);
          this.showError('');this.find('.export-status').textContent=t('export.defaults.saved', null, '내보내기 기본값을 저장했습니다.');
        }catch(error){this.showError(t('export.defaults.error', { message: error.message }, '기본값 저장 실패 · {message}'));}
      });
      this.find('.settings-close').addEventListener('click',()=>{this.aborter?.abort();this.dialog.close();});
      this.dialog.addEventListener('cancel',()=>this.aborter?.abort());
      this.find('.export-cancel').addEventListener('click',()=>this.aborter?.abort());
      this.find('.export-submit').addEventListener('click',()=>this.run());
      if(!root.showDirectoryPicker)this.find('.export-destination option[value="folder"]').disabled=true;
      this.dialog.addEventListener('close',()=>{if(this.opener?.isConnected)this.opener.focus({preventScroll:true});});
      for(const [id,f] of Object.entries(M.formats)){const option=document.createElement('option');option.value=id;option.textContent=f.name;this.field('format').append(option);}
      const capabilities=()=>{if(!root.PhotoExportEngine)return;for(const option of this.field('format').options){option.disabled=!root.PhotoExportEngine.supportedFormats.includes(option.value);if(option.disabled)option.title=t('export.format.title', null, '이 형식의 인코더가 아직 연결되지 않았습니다.');}};root.addEventListener('photo-export-ready',capabilities);capabilities();
      const metadataLabels=()=>[['exif',t('export.metadata.exif', null, 'EXIF · 촬영 정보')],['iptc','IPTC'],['xmp','XMP'],['gps',t('export.metadata.gps', null, 'GPS · 위치 정보')]];
      for(const [key,label] of metadataLabels()){
        const row=document.createElement('label');row.className='export-check';const input=document.createElement('input');input.type='checkbox';input.name=key;row.append(input,label);this.find('.export-metadata-fields').append(row);
      }
      const refreshI18n = () => {
        refreshLabels();
        capabilities();
        for (const [key,label] of metadataLabels()) this.field(key).parentElement.lastChild.textContent=label;
        for (const [field,choices] of [['resizeMode',M.resizeModes],['watermarkPosition',M.positions]])
          for (const option of this.field(field).options) option.textContent=choices[option.value];
        if (!this.settings) return;
        this.setView(); this.syncTargets(); this.renderSources(); this.renderForm(false); this.setPage(this.page);
      };
      globalThis.JSPEi18n?.ready?.then(refreshI18n);
      globalThis.JSPEi18n?.onChange?.(refreshI18n);
      this.find('.export-form').addEventListener('submit',event=>event.preventDefault());
      this.find('.export-form').addEventListener('input',event=>this.edit(event.target));
      this.find('.export-form').addEventListener('change',event=>{
        this.edit(event.target);
        if(event.target.name==='resizePixels')event.target.value=this.settings.resizePixels;
      });
      for(const tab of this.dialog.querySelectorAll('[data-source]'))tab.addEventListener('click',()=>this.choose(tab.dataset.source));
      this.find('.export-outside').addEventListener('change',event=>this.choose(this.mode,event.target.checked));
      this.find('.export-select-none').addEventListener('click',()=>this.choose('none'));
      this.find('.export-edit-quick').addEventListener('click',()=>this.open('settings',this.opener,'quick'));
      this.find('.export-apply').addEventListener('click',()=>{if(!this.check())return;this[this.target]=structuredClone(this.settings);this.find('.export-status').textContent=t('export.settings.applied', null, '설정을 적용했습니다.');});
      this.find('.export-set-quick').addEventListener('click',()=>{if(!this.check())return;this.quick=structuredClone(this.settings);this.find('.export-status').textContent=t('export.quick.saved', null, '빠른 내보내기 설정으로 지정했습니다.');});
      this.find('.export-add').addEventListener('click',async()=>{
        if(!this.check())return;
        try{this.capturing=true;this.refresh();const request=M.draft(this.settings,[...this.selected]);await this.prepare(request);this.current=structuredClone(this.settings);this.view='manager';this.setView();this.setPage('queue');}
        catch(error){this.showError(error.message);}
        finally{this.capturing=false;this.refresh();}
      });
      for(const button of this.dialog.querySelectorAll('[data-export-page]'))button.addEventListener('click',()=>this.setPage(button.dataset.exportPage));
    }
    find(selector){return this.dialog.querySelector(selector);}
    field(name){return this.find(`[name="${name}"]`);}
    showError(message,name){
      const error=this.find('.export-error');
      this.invalidField?.removeAttribute('aria-invalid');
      error.hidden=!message;error.textContent=message;
      if(!message||!this.dialog.open)return;
      if(this.view==='quick'){this.view='settings';this.setView();this.setPage('settings');}
      const field=this.field(name||(this.hasScene()&&!this.settings.scenePolicy?'scenePolicy':'format'));
      this.invalidField=field;
      field.setAttribute('aria-invalid','true');
      field.closest('label').after(error);
      error.tabIndex=-1;
      (field.disabled||!field.getClientRects().length?error:field).focus({preventScroll:true});
      const viewport=this.find('.export-form').getBoundingClientRect();
      if(field.getBoundingClientRect().top<viewport.top||error.getBoundingClientRect().bottom>viewport.bottom)
        error.scrollIntoView({behavior:'smooth',block:'center'});
    }
    hasScene(){return [...(this.selected||[])].some(id=>this.controller.getProcessingModel?.(id)==='scene-dwg-v1');}
    syncSceneOutputPolicy(){
      const s=this.settings;
      if(!this.hasScene()&&s.format!=='dng'){delete s.scenePolicy;delete s.mappingVersion;return;}
      if(linearFormat(s.format)){
        if(['clip','map'].includes(s.scenePolicy))this.scenePngPolicies[this.target]={scenePolicy:s.scenePolicy,...(s.mappingVersion?{mappingVersion:s.mappingVersion}:{})};
        s.scenePolicy='preserve';delete s.mappingVersion;
      }else if(s.scenePolicy==='preserve'){delete s.scenePolicy;delete s.mappingVersion;Object.assign(s,this.scenePngPolicies[this.target]||{});}
    }
    check(){
      const fields=[], errors=M.validate(this.settings,fields);
      if(!errors.length&&this.hasScene()){
        if(!this.settings.scenePolicy)errors.push(t('export.policy.error', null, '색역 밖의 색 처리 방식을 선택하세요.'));
        else try{root.PhotoExportEngine.assertSceneExport(M.draft(this.settings,[...this.selected]));}
        catch(error){errors.push(error.message);}
      }
      this.showError(errors[0]||'',fields[0]);return !errors.length;
    }
    copyInfo(photo){
      if(!photo?.isVirtualCopy)return {};
      return {copyLabel:photo.copyLabel||t('export.copy.label', { index: photo.copyIndex }, '사본 {index}'),thumbnail:this.controller.thumbnail?.(photo.id)};
    }
    async capture(request){
      if(!this.controller.snapshotPhotos)throw Error(t('export.snapshot.error', null, '원본 내보내기 연결이 없습니다.'));
      return (await this.controller.snapshotPhotos(request.photoIds)).map(snapshot=>{
        if(snapshot.error||!snapshot.source)return {snapshot,state:'failed',message:snapshot.error||t('export.snapshot.missing', null, '원본 미연결')};
        if(root.SceneWork?.isScene(snapshot))root.PhotoExportEngine.assertSceneExport(request,snapshot);
        return {snapshot,state:'queued'};
      });
    }
    enqueue(request,items){
      const label=items.length===1&&items[0].copyLabel?t('export.job.label', { copy: items[0].copyLabel }, '사진 내보내기 · {copy}'):undefined;
      const job=this.workQueue.add('photo-export',request,items,label);
      job.retry=()=>this.run([job]);job.retryBlocked=()=>this.running;return job;
    }
    async prepare(request,ownerSignal){
      const photos=new Map(this.controller.getPhotos().map(photo=>[photo.id,photo]));
      const items=request.photoIds.map(id=>({
        snapshot:{id,filename:photos.get(id)?.filename||id},...this.copyInfo(photos.get(id)),state:'preparing'
      }));
      const job=this.enqueue(request,items);
      job.controller=new AbortController();job.preparing=true;
      const cancel=()=>this.workQueue.cancel(job);
      ownerSignal?.addEventListener('abort',cancel,{once:true});
      if(ownerSignal?.aborted)cancel();
      this.workQueue.notify(job);
      try{
        const snapshots=await this.capture(request);
        if(job.controller.signal.aborted)throw new DOMException(t('export.prepare.cancelled', null, '작업을 취소했습니다.'),'AbortError');
        for(const item of snapshots)Object.assign(item,this.copyInfo(photos.get(item.snapshot.id)));
        job.items=snapshots;return job;
      }
      catch(error){for(const item of job.items){item.state=job.controller.signal.aborted||error.name==='AbortError'?'cancelled':'failed';item.message=error.message;}job.retry=undefined;throw error;}
      finally{ownerSignal?.removeEventListener('abort',cancel);job.preparing=false;this.workQueue.notify(job);}
    }
    async run(selectedJobs){
      if(this.running||this.capturing)return;if(!root.PhotoExportEngine){this.showError(t('export.module.loading', null, '내보내기 모듈을 불러오는 중입니다.'));return;}
      const engine=root.PhotoExportEngine,queued=Array.isArray(selectedJobs)||this.page==='queue';if(!queued&&(!this.check()||!this.selected.size))return;const request=queued?null:M.draft(this.settings,[...this.selected]);
      if(request&&!engine.supportedFormats.includes(request.format)){this.showError(t('export.encoder.error', null, '이 형식의 인코더가 아직 연결되지 않았습니다.'));return;}
      this.running=true;this.aborter=new AbortController();const signal=this.aborter.signal,files=[],names=new Set();let downloadedBytes=0,resumeRaw=null,jobs=[],targets=[];
      const abortJobs=()=>{for(const job of jobs)this.workQueue.cancel(job);};signal.addEventListener('abort',abortJobs);
      this.refresh();this.showError('');
      try{
        const pending=queued?Promise.resolve(selectedJobs||this.queue.filter(job=>!job.kind||job.kind==='photo-export')):this.prepare(request,signal);pending.catch(()=>{});
        // Invoke the native picker in the initiating user gesture, before source capture awaits.
        let picker=null;if(this.find('.export-destination').value==='folder'){try{picker=Promise.resolve(root.showDirectoryPicker({mode:'readwrite'}));}catch(error){picker=Promise.reject(error);}picker.catch(()=>{});}
        jobs=queued?await pending:[await pending];
        jobs=jobs.filter(job=>job.items.some(item=>!['saved','downloaded'].includes(item.state)));
        for(const job of jobs){job.controller=new AbortController();for(const item of job.items)if(!['saved','downloaded'].includes(item.state)){item.state='queued';item.progress={phase:t('export.queue.preparing', null, '준비'),value:0};}this.workQueue.notify(job);}
        targets=jobs.flatMap(job=>job.items.filter(item=>!['saved','downloaded'].includes(item.state)).map(item=>({job,item})));
        this.view='manager';this.setView();this.setPage('queue');
        if(this.controller.openWorkQueue){this.dialog.close();this.controller.openWorkQueue();}
        if(signal.aborted)abortJobs();
        let folder=null;if(picker){const parent=await picker;if(signal.aborted)throw new DOMException(t('export.folder.cancelled', null, '내보내기를 취소했습니다.'),'AbortError');folder=await parent.getDirectoryHandle('JSPE-export-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+crypto.randomUUID().slice(0,8),{create:true});}
        for(let i=0;i<targets.length;i++){
          const {job,item}=targets[i],itemSignal=job.controller.signal;if(signal.aborted||itemSignal.aborted){item.state='cancelled';this.renderQueue();continue;}
          job.running=true;item.state='rendering';item.message='';item.progress={phase:t('export.item.preparing', null, '준비'),value:0};this.renderQueue();
          try{
            if(item.snapshot.error||!item.snapshot.source)throw Error(item.snapshot.error||t('export.item.missing', null, '원본 미연결'));
            if((item.snapshot.source.kind==='raw'||root.SceneWork?.isScene(item.snapshot))&&!resumeRaw)resumeRaw=this.controller.suspendRaw?.();
            const result=await engine.renderFile(item.snapshot,job.request,{signal:itemSignal,progress:(phase,value)=>{
              if(this.aborter?.signal!==signal||signal.aborted||itemSignal.aborted||job.controller.signal!==itemSignal||item.state!=='rendering')return;
              item.progress={phase,value:Number.isFinite(value)?Math.max(0,Math.min(1,value)):null};
              this.find('.export-status').textContent=`${i+1}/${targets.length} · ${item.snapshot.filename} · ${phase}${item.progress.value===null?'':' '+Math.round(item.progress.value*100)+'%'}`;
              this.updateQueueProgress(job);this.workQueue.notify(job);
            }});
            if(signal.aborted||itemSignal.aborted)throw new DOMException(t('export.item.cancelled', null, '내보내기를 취소했습니다.'),'AbortError');
            const name=engine.uniqueName(M.filename(item.snapshot.filename,{format:job.request.format,suffix:job.request.filename.suffix}),names);item.state='saving';this.renderQueue();
            if(folder){item.filename=await engine.saveToFolder(folder,name,result.bytes,itemSignal);item.state='saved';}
            else{if(downloadedBytes+result.bytes.length>512*1024*1024)throw Error(t('export.download.limit', null, '다운로드 묶음은 512MiB까지 지원합니다. 폴더 저장을 사용하세요.'));files.push({name,bytes:result.bytes,mime:job.request.mime,item,job});downloadedBytes+=result.bytes.length;item.filename=name;item.state='ready';}
            item.width=result.width;item.height=result.height;item.bits=result.bits;item.bytes=result.bytes.length;item.message=result.warnings.join(' ');
          }catch(error){item.state=itemSignal.aborted||error.name==='AbortError'?'cancelled':'failed';item.message=error.message;}
          this.renderQueue();
        }
        const ready=files.filter(file=>{if(signal.aborted||file.job.controller.signal.aborted){file.item.state='cancelled';return false;}return file.item.state==='ready';});
        if(ready.length){engine.download(ready);for(const file of ready)file.item.state='downloaded';}
        const counts=targets.reduce((out,{item})=>{out[item.state]=(out[item.state]||0)+1;return out;},{});this.find('.export-status').textContent=t('export.result.summary', { saved: counts.saved||0, downloaded: counts.downloaded||0, failed: counts.failed||0, cancelled: counts.cancelled||0, folder: folder?' · '+folder.name:'' }, '파일 저장 {saved} · 다운로드 전달 {downloaded} · 실패 {failed} · 취소 {cancelled}{folder}');
      }catch(error){this.find('.export-status').textContent=error.name==='AbortError'?t('export.result.cancelled', null, '내보내기를 취소했습니다.'):error.message;this.showError(error.message);for(const {job,item}of targets)if(!['saved','downloaded','cancelled'].includes(item.state)){item.state=signal.aborted||job.controller.signal.aborted||error.name==='AbortError'?'cancelled':'failed';item.message=error.message;}}
      finally{signal.removeEventListener('abort',abortJobs);resumeRaw?.();this.running=false;this.aborter=null;files.length=0;for(const job of jobs){job.running=false;this.workQueue.notify(job);}this.renderQueue();this.refresh();}
    }
    initTargets(known,photoIds){
      const valid=ids=>[...new Set(ids)].filter(id=>known.has(id));
      const visible=valid(this.controller.getVisibleIds()),scope=new Set(visible);
      const checks=this.controller.getChecks?.();
      // The original shell exposes the checkboxes, v5 can supply the IDs directly.
      const checked=valid(checks?[...checks.checked,...(checks.outside||[])]:
        this.controller.getCheckedIds?.()??Array.from(document.querySelectorAll('.filmstrip .filmstrip-photo-check:checked'),el=>el.closest('.filmstrip-item')?.dataset.photoKey));
      const current=valid([this.controller.getSelectedId()]);
      this.targets={current,visible,checked:checked.filter(id=>scope.has(id)),none:[]};
      this.outside=checked.filter(id=>!scope.has(id));
      const explicit=photoIds!==undefined;
      this.selected=new Set(explicit?valid(photoIds):this.view==='manager'&&this.targets.checked.length?this.targets.checked:current);
      const matches=ids=>ids.length===this.selected.size&&ids.every(id=>this.selected.has(id));
      this.mode=matches(current)?'current':'custom';
      if(this.view==='manager'&&this.selected.size&&(!explicit||this.selected.size>1)&&
        (matches(checked)||matches(this.targets.checked)))this.mode='checked';
      this.find('.export-outside').checked=this.mode==='checked'&&!!this.outside.length&&matches(checked);
      this.baseSelection=new Set(this.selected);
      if(this.find('.export-outside').checked)this.baseSelection=new Set(this.targets.checked);
      this.previousCount=null;
      this.syncTargets();
    }
    syncTargets(){
      const outside=this.find('.export-outside'),extra=outside.checked?this.outside.length:0;
      const ids=extra?[...this.targets.checked,...this.outside]:this.targets.checked;
      outside.parentElement.hidden=!this.outside.length;
      outside.nextElementSibling.textContent=t('export.outside.label', { count: this.outside.length }, '범위 밖 체크 {count}장 포함');
      this.find('.export-select-checked').textContent=t('export.checked.count', { count: ids.length, outside: extra?t('export.checked.outside', { extra }, ' · 밖 {extra}'):'' }, '체크된 사진 ({count}장{outside})');
      for(const tab of this.dialog.querySelectorAll('[data-source]'))tab.setAttribute('aria-pressed',String(tab.dataset.source===this.mode));
    }
    choose(mode,includeOutside=this.find('.export-outside').checked){
      this.previousCount=this.selected.size;
      this.mode=mode;
      if(mode==='none')includeOutside=false;
      this.find('.export-outside').checked=includeOutside;
      if(mode!=='custom')this.baseSelection=new Set(this.targets[mode]);
      this.selected=new Set(this.baseSelection);
      if(includeOutside)for(const id of this.outside)this.selected.add(id);
      this.syncTargets();
      this.syncSceneOutputPolicy();this.showError('');this.renderSources();this.refresh();
    }
    open(view,opener,target='current',photoIds){
      if(this.running||this.capturing){if(this.controller.openWorkQueue)this.controller.openWorkQueue();else if(!this.dialog.open)this.dialog.showModal();return;}
      this.opener=opener||document.activeElement;this.view=view==='dng'?'settings':view;this.target=view==='quick'?'quick':target;
      const known=new Set(this.controller.getPhotos().map(photo=>photo.id));
      const prefs=M.readDefaults(),defaults=M.create(prefs);
      if(JSON.stringify(defaults)!==JSON.stringify(this.defaults)){
        this.defaults=defaults;this.current=structuredClone(defaults);
      }
      this.settings=structuredClone(this[this.target]);this.initTargets(known,photoIds);
      if(view==='dng'){this.settings.format='dng';this.settings.color.mode='linear';}
      if(this.hasScene()){if(!['jpeg','png','tiff','webp','exr','dng'].includes(this.settings.format)||this.settings.format==='jpeg'&&!prefs.exportFormat&&this.settings.scenePolicy===undefined)this.settings.format='png';if(!linearFormat(this.settings.format)){this.settings.color={mode:'sdr',gamut:ExportColor.normalize(this.settings.color).gamut,referenceWhite:203};this.settings.metadata.icc=true;}if(this.view==='quick')this.view='settings';}else if(['clip','map','preserve'].includes(this.settings.scenePolicy)){delete this.settings.scenePolicy;delete this.settings.mappingVersion;}
      if(linearFormat(this.settings.format))this.syncSceneOutputPolicy();
      this.showError('');
      this.setView();this.renderSources();this.renderForm();this.setPage('settings');
      if(!this.dialog.open)this.dialog.showModal();this.find('.settings-close').focus({preventScroll:true});
    }
    setView(){
      this.dialog.dataset.view=this.view;
      this.find('#photo-export-title').textContent={quick:t('export.quick.title', null, '빠른 내보내기'),settings:this.target==='quick'?t('export.quick.settingsTitle', null, '빠른 내보내기 설정'):t('export.settings.title', null, '다음 설정으로 내보내기'),manager:t('export.manager.title', null, '내보내기 매니저')}[this.view];
      this.find('.export-nav').hidden=this.view!=='manager';this.find('.export-set-quick').hidden=this.view==='quick';this.find('.export-apply').hidden=this.view==='quick';this.find('.export-add').hidden=this.view==='quick';
    }
    setPage(page){
      this.page=page;const quick=this.view==='quick';
      this.find('.export-quick').hidden=!quick;this.find('.export-body').hidden=quick||page==='queue';this.find('.export-queue').hidden=quick||page!=='queue';
      for(const button of this.dialog.querySelectorAll('[data-export-page]'))button.setAttribute('aria-pressed',String(button.dataset.exportPage===page));
      this.find('.export-set-quick').hidden=quick||page==='queue';this.find('.export-apply').hidden=quick||page==='queue';this.find('.export-add').hidden=quick||page==='queue';
      this.renderQueue();this.refresh();
    }
    edit(input){
      this.showError('');
      const name=input.name,o=this.settings.options[this.settings.format],color=this.settings.color=ExportColor.normalize(this.settings.color);
      if(Object.hasOwn(M.outputOptions(),name)){
        const value=input.type==='checkbox'?input.checked:['range','number'].includes(input.type)?input.valueAsNumber:input.value;
        this.settings[name]=M.outputOptions({[name]:value})[name];
        this.renderForm(false);this.showError('');return;
      }
      if(name==='scenePolicy'){if(input.value)this.settings.scenePolicy=input.value;else delete this.settings.scenePolicy;if(input.value==='map')this.settings.mappingVersion=M.sceneMappingVersion;else delete this.settings.mappingVersion;this.refresh();return;}
      if(name==='format'){const wasLinear=linearFormat(this.settings.format);this.settings.format=input.value;if(linearFormat(input.value)){color.mode='linear';if(input.value==='exr'&&!this.hasScene()&&color.gamut==='srgb')color.gamut='rec2020';}else if(wasLinear)color.mode='sdr';this.syncSceneOutputPolicy();this.renderForm();return;}
      if(name==='colorMode'){color.mode=input.value;if(input.value==='pq'){this.settings.format='png';this.settings.options.png.bitDepth=16;color.gamut='rec2020';}else if(input.value==='linear'&&this.settings.format!=='dng'){this.settings.format='exr';if(!this.hasScene()&&color.gamut==='srgb')color.gamut='rec2020';}else if(input.value==='sdr'&&linearFormat(this.settings.format)){this.settings.format='png';this.settings.options.png.bitDepth=16;}this.syncSceneOutputPolicy();this.renderForm();return;}
      if(name==='colorGamut'){color.gamut=input.value;if(color.gamut!=='srgb')this.settings.metadata.icc=true;this.renderForm();return;}
      if(name==='referenceWhite')color.referenceWhite=Number(input.value);
      if(name==='suffix')this.settings.suffix=input.value;
      else if(name==='metadataMode')this.settings.metadata.mode=input.value;
      else if([...M.metadataKeys,'icc'].includes(name))this.settings.metadata[name]=input.checked;
      else if(name==='compression'){if(M.formats[this.settings.format].losslessMode)o.lossless=input.value==='lossless';else o.compression=input.value;}
      else if(['quality','effort','bitDepth'].includes(name)){const value=Number(input.value);o[name]=name==='bitDepth'?value:Math.round(value);}
      this.renderForm(false);this.showError('');
    }
    renderForm(fill=true){
      const s=this.settings,o=s.options[s.format],color=s.color=ExportColor.normalize(s.color),dng=s.format==='dng',exr=s.format==='exr',format=M.formats[s.format],lossless=M.isLossless(s.format,o);
      if(color.mode==='sdr'&&color.gamut!=='srgb')s.metadata.icc=true;
      if(fill){this.field('format').value=s.format;this.field('suffix').value=s.suffix;this.field('metadataMode').value=s.metadata.mode;for(const key of [...M.metadataKeys,'icc'])this.field(key).checked=s.metadata[key];}
      if(fill)for(const [name,value] of Object.entries(M.outputOptions(s))){
        const field=this.field(name);
        if(field.type==='checkbox')field.checked=value;else field.value=value;
      }
      this.find('.export-resize-options').hidden=!s.resizeEnabled;
      this.find('.export-watermark-options').hidden=!s.watermarkEnabled;
      for(const name of ['watermarkOpacity','watermarkSize'])this.find('[data-output="'+name+'"]').textContent=s[name]+'%';
      this.field('colorMode').value=color.mode;this.field('colorGamut').value=color.gamut;this.field('referenceWhite').value=color.referenceWhite;this.find('.export-hdr-white').hidden=dng||color.mode==='sdr';
      this.find('[name=colorMode] option[value=linear]').textContent=dng?t('export.range.dng', null, '선형 RGB · DNG'):t('export.range.exr', null, '선형 HDR · OpenEXR');
      this.find('.export-color-hint').textContent=color.mode==='pq'?t('export.pq.hint', null, 'Rec.2020·PQ 색상 정보를 포함합니다. 기준 백색을 넘는 밝기를 10000nit까지 기록합니다.'):color.mode==='linear'?t('export.linear.hint', null, '1.0을 기준 백색으로 기록합니다. 선형 RGB와 음수·1 초과 값을 보존합니다.'):s.metadata.icc?t('export.icc.hint', null, '픽셀을 선택 색역으로 변환하고 맞는 ICC 프로파일을 포함합니다.'):t('export.srgb.hint', null, 'sRGB 픽셀을 기록하고 ICC 프로파일은 생략합니다.');
      this.find('.export-dng-metadata').hidden=!dng;
      this.find('.export-standard-metadata').hidden=dng;
      for(const key of ['iptc','xmp','gps'])this.field(key).closest('label').hidden=dng;
      if(dng){
        const range=o.bitDepth===16?t('export.dng.integerHint', null, '16bit는 0~1로 제한합니다. 음수와 1 초과 값은 32bit float를 선택하세요.'):t('export.dng.floatHint', null, '32bit float는 음수와 1 초과 값을 보존합니다.');
        this.find('.export-color-hint').textContent=range+t('export.dng.reopenHint', null, ' 외부 앱 호환성에는 압축 안 함을 권장하며, JSPE는 압축 안 함과 Deflate를 모두 다시 열 수 있습니다.');
      }
      if(this.hasScene()&&s.format==='jpeg')this.find('.export-color-hint').textContent+=t('export.jpeg.alphaHint', null, ' JPEG은 투명도를 보존하지 않으므로 알파가 있는 원본은 다른 형식을 선택하세요.');
      this.field('icc').closest('label').hidden=color.mode!=='sdr';this.field('icc').closest('label').lastChild.textContent=t('export.icc.gamut', { gamut: ExportColor.spaces[color.gamut].name }, '출력 {gamut} 프로파일(ICC) 포함');
      this.find('.export-compression-label').hidden=!format.losslessMode&&!format.compression;
      const compression=this.field('compression');compression.replaceChildren();
      for(const [value,label]of (format.losslessMode?[['lossy',t('export.compression.lossy', null, '손실')],['lossless',t('export.compression.lossless', null, '무손실')]]:format.compression||[])){if(s.format==='exr'&&value==='piz')continue;const option=document.createElement('option');option.value=value;option.textContent=label;compression.append(option);}
      compression.value=format.losslessMode?(o.lossless?'lossless':'lossy'):o.compression||(exr?'zip':'deflate');
      this.find('.export-bits-label').hidden=!format.depths;const depth=this.field('bitDepth');depth.replaceChildren();for(const [value,label]of(format.depths||[])){const option=document.createElement('option');option.value=value;option.textContent=label;option.disabled=color.mode==='pq'&&value!==16;depth.append(option);}depth.value=o.bitDepth||8;
      this.find('.export-quality-label').hidden=lossless;this.find('.export-lossless').hidden=!lossless;this.find('.export-lossless').textContent=dng&&o.compression==='none'?t('export.dng.uncompressedLabel', null, '압축 안 함'):t('export.encoding.lossless', null, '무손실 압축');
      if(fill){this.field('quality').value=o.quality||90;this.field('effort').value=o.effort;}
      this.find('[data-output="quality"]').textContent=o.quality||90;this.find('[data-output="effort"]').textContent=o.effort;
      const fixed=!M.usesEffort(s.format,o);this.field('effort').disabled=fixed;this.find('.export-effort-hint').textContent=fixed?t('export.effort.fixed', null, '이 압축 방식은 노력 조절을 사용하지 않습니다.'):t('export.effort.adjustable', null, '낮게: 빠른 처리 · 높게: 파일 크기 최적화');
      this.find('.export-metadata-fields').hidden=s.metadata.mode!=='selected';this.refresh();
    }
    renderSources(){
      const list=this.find('.export-photo-list');list.replaceChildren();
      for(const photo of this.controller.getPhotos()){
        const label=document.createElement('label');label.className='export-photo';const input=document.createElement('input');input.type='checkbox';input.checked=this.selected.has(photo.id);input.dataset.photoId=photo.id;const {copyLabel,thumbnail}=this.copyInfo(photo);
        const name=copyLabel?copyLabel+' · '+photo.filename:photo.filename;
        input.setAttribute('aria-label',t('export.photo.aria', { name }, '{name} 내보내기 선택'));
        const image=PhotoWorkQueueUI.preview(thumbnail,photo.thumbnail);
        const text=document.createElement('span');text.textContent=name;label.append(input,image,text);
        input.addEventListener('change',()=>{
          if(input.checked)this.selected.add(photo.id);else this.selected.delete(photo.id);
          this.mode='custom';this.previousCount=null;
          if(input.checked)this.baseSelection.add(photo.id);else this.baseSelection.delete(photo.id);
          if(!input.checked&&this.outside.includes(photo.id)){
            this.find('.export-outside').checked=false;
            this.baseSelection=new Set(this.selected);
          }
          this.syncTargets();
          this.syncSceneOutputPolicy();this.showError('');this.refresh();
        });list.append(label);
      }
    }
    refresh(){
      const photo=this.controller.getPhotos().find(p=>this.selected.has(p.id)),count=this.selected.size;
      this.find('.export-selected-count').textContent=this.previousCount==null?t('export.selection.count', { count }, '{count}장'):t('export.selection.change', { previousCount: this.previousCount, count }, '{previousCount}장 → {count}장');this.find('.export-add').disabled=!count;this.find('.export-filename').textContent=photo?M.filename(photo.filename,this.settings):t('export.filename.preview', { suffix: this.settings.suffix, extension: M.formats[this.settings.format].extension }, '사진 이름{suffix}.{extension}');
      const busy=this.running||this.capturing;for(const control of this.dialog.querySelectorAll('input,select,.export-add,.export-apply,.export-set-quick,.export-save-defaults,[data-source],.export-select-none'))control.disabled=!!busy;
      if(!busy&&this.page==='settings')this.find('.export-status').textContent=[
        this.settings.resizeEnabled?M.resizeModes[this.settings.resizeMode]+' '+this.settings.resizePixels+'px':t('export.output.original', null, '원본 해상도 출력'),
        this.settings.watermarkEnabled?t('export.output.watermark', { position: M.positions[this.settings.watermarkPosition] }, '워터마크 {position}'):''
      ].filter(Boolean).join(' · ');
      const color=ExportColor.normalize(this.settings.color);this.field('colorGamut').disabled=busy||color.mode==='pq';this.field('icc').disabled=busy||color.mode!=='sdr'||color.gamut!=='srgb';this.field('effort').disabled=busy||!M.usesEffort(this.settings.format,this.settings.options[this.settings.format]);
      this.find('.export-add').disabled=busy||!count;this.find('.export-submit').disabled=busy||(this.page==='queue'?!this.queue.some(job=>(!job.kind||job.kind==='photo-export')&&job.items?.some(item=>!['saved','downloaded'].includes(item.state))):!count);
      this.find('.export-cancel').hidden=!this.running;
      this.find('.export-queue-count').textContent=this.queue.filter(job=>!job.kind||job.kind==='photo-export').length;
      const scene=this.hasScene();this.find('.export-scene').hidden=!scene;this.field('scenePolicy').value=this.settings.scenePolicy||'';
      for(const option of this.field('format').options)option.disabled=(scene&&!['jpeg','png','tiff','webp','exr','dng'].includes(option.value))||!root.PhotoExportEngine?.supportedFormats.includes(option.value);
      for(const option of this.field('colorMode').options)option.disabled=scene&&!['sdr','linear'].includes(option.value);
      for(const option of this.field('colorGamut').options)option.disabled=false;
      const dng=this.settings.format==='dng';
      this.field('scenePolicy').disabled=busy||dng;
      this.find('[name=scenePolicy] option[value=preserve]').textContent=dng?t('export.scene.dng', null, '선형 RGB · DNG'):t('export.scene.linear', null, '선형 보존 · 음수와 1 초과 유지');
      const linear=color.mode==='linear';for(const option of this.field('scenePolicy').options)option.disabled=scene&&(linear?option.value!=='preserve':option.value==='preserve');
      this.find('.export-scene-hint').textContent=dng?t('export.scene.dngHint', null, '보정된 RGB를 저장하며 투명도는 제외합니다.'):linear?t('export.scene.linearHint', null, '선형 RGB를 보존합니다. HALF 범위 초과는 오류이며 FLOAT32를 선택해야 합니다. alpha 0의 숨은 RGB는 EXR의 associated 표현에서 보존되지 않습니다.'):this.settings.scenePolicy==='map'?t('export.scene.mapHint', null, 'SDR 상대 색역 매핑입니다. 명도 0 이하는 검정, 1 이상은 흰색으로 제한하며 HDR 밝기를 보존하지 않습니다.'):this.settings.scenePolicy==='clip'?t('export.scene.clipHint', { gamut: ExportColor.spaces[color.gamut].name }, '{gamut} 범위를 벗어난 각 RGB 값을 최솟값 또는 최댓값으로 자릅니다.'):t('export.scene.chooseHint', null, '출력 색역을 벗어난 색을 처리할 방식을 선택하세요.');
      if(scene)this.field('icc').disabled=true;
      if(this.view!=='quick')return;
      const preview=this.find('.export-quick-photo');preview.replaceChildren();
      if(photo){const {copyLabel,thumbnail}=this.copyInfo(photo),image=PhotoWorkQueueUI.preview(thumbnail,photo.thumbnail);
        const text=document.createElement('span');text.textContent=[copyLabel,photo.filename].filter(Boolean).join(' · ');preview.append(image,text);}else preview.textContent=t('export.quick.empty', null, '선택한 사진이 없습니다.');
      const summary=this.find('.export-quick-summary');summary.replaceChildren();const o=this.settings.options[this.settings.format];
      for(const [label,value]of [[t('export.quick.format', null, '형식'),M.formats[this.settings.format].name],[t('export.quick.filename', null, '파일명'),photo?M.filename(photo.filename,this.settings):'—'],[t('export.quick.color', null, '색상'),`${ExportColor.spaces[color.gamut].name} · ${color.mode==='sdr'?'SDR':color.mode==='pq'?'HDR PQ':t('export.quick.linear', null, '선형 RGB')}`],[t('export.quick.quality', null, '품질'),o.quality&&!o.lossless?o.quality:t('export.quick.lossless', null, '무손실')],[t('export.quick.effort', null, '압축 노력'),o.compression==='none'?t('export.quick.disabled', null, '사용 안 함'):o.effort],[t('export.quick.metadata', null, '메타데이터'),{all:t('export.quick.keepAll', null, '지원 항목 유지'),selected:t('export.quick.keepSelected', null, '선택한 항목만'),none:t('export.quick.remove', null, '제거')}[this.settings.metadata.mode]]]){const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=label;dd.textContent=value;summary.append(dt,dd);}
    }
    renderQueue(){
      const list=this.find('.export-queue-list');list.replaceChildren();this.queueElements=new Map();this.find('.export-queue-empty').hidden=!!this.queue.length;
      for(const job of this.queue.filter(job=>!job.kind||job.kind==='photo-export')){
        this.workQueue.notify(job);
        const row=document.createElement('article');row.className='export-job';const text=document.createElement('div'),title=document.createElement('strong'),detail=document.createElement('p');title.textContent=t('export.queue.title', { count: job.request.photoIds.length, format: M.formats[job.request.format].name }, '{count}장 · {format}');
        const o=job.request.options,metadata=Object.entries(job.request.metadata).filter(([,keep])=>keep).map(([key])=>key.toUpperCase()).join(', ')||t('export.queue.removed', null, '제거');
        const color=ExportColor.normalize(job.request.color);detail.textContent=[`${ExportColor.spaces[color.gamut].name} ${color.mode==='sdr'?'SDR':color.mode==='pq'?'HDR PQ':t('export.queue.linear', null, '선형 RGB')}`,o.quality?t('export.queue.quality', { quality: o.quality }, '품질 {quality}'):t('export.queue.lossless', null, '무손실'),o.bitDepth?`${o.bitDepth}bit`:null,o.compression,o.effort===undefined?t('export.queue.fixed', null, '노력 조절 없음'):t('export.queue.effort', { effort: o.effort }, '압축 노력 {effort}'),t('export.queue.metadata', { metadata }, '메타데이터 {metadata}')].filter(Boolean).join(' · ');text.append(title,detail);
        const summary=document.createElement('div');summary.className='export-job-progress';const gauge=document.createElement('progress'),label=document.createElement('span');gauge.setAttribute('aria-label',t('export.job.aria', { id: job.id }, '{id}번 작업 저장 완료율'));summary.append(gauge,label);text.append(summary);
        const items=new Map();this.queueElements.set(job,{gauge,label,items});
        for(const item of job.items||[]){const holder=document.createElement('div'),line=document.createElement('p'),meter=document.createElement('progress'),status=document.createElement('span');holder.className='export-item-progress';if(item.thumbnail)line.append(PhotoWorkQueueUI.preview(item.thumbnail));
          line.append(`${item.copyLabel?item.copyLabel+' · ':''}${item.filename||item.snapshot.filename}${item.width?' · '+item.width+'×'+item.height+' · '+item.bits+'bit':''}${item.message?' · '+item.message:''}`);line.dataset.exportState=item.state;meter.max=1;meter.setAttribute('aria-label',t('export.progress.aria', { filename: item.snapshot.filename }, '{filename} 현재 단계 진행률'));holder.append(line,meter,status);items.set(item,{meter,status});text.append(holder);}
        this.updateQueueProgress(job);
        const remove=document.createElement('button');remove.type='button';remove.textContent='×';remove.disabled=!!this.running;remove.setAttribute('aria-label',t('export.remove.aria', { id: job.id }, '{id}번 내보내기 작업 제거'));remove.addEventListener('click',()=>{this.workQueue.remove(job);this.renderQueue();this.refresh();});row.append(text,remove);list.append(row);
      }
    }
    updateQueueProgress(job){
      const view=this.queueElements?.get(job);if(!view)return;
      const items=job.items||[],completed=items.filter(item=>['saved','downloaded'].includes(item.state)).length;
      view.gauge.max=items.length||1;view.gauge.value=completed;view.label.textContent=t('export.queue.completed', { completed, total: items.length, percent: items.length?Math.round(completed/items.length*100):0 }, '완료 {completed}/{total} · {percent}%');
      const labels={queued:t('export.state.queued', null, '대기'),rendering:t('export.state.rendering', null, '렌더 중'),saving:t('export.state.saving', null, '저장 중'),ready:t('export.state.ready', null, '다운로드 준비'),saved:t('export.state.saved', null, '저장됨'),downloaded:t('export.state.downloaded', null, '브라우저에 다운로드 전달'),failed:t('export.state.failed', null, '실패'),cancelled:t('export.state.cancelled', null, '취소')};
      for(const item of items){const row=view.items.get(item);if(!row)continue;const value=item.progress?.value,rendering=item.state==='rendering';
        row.status.textContent=rendering?`${item.progress?.phase||labels.rendering}${value==null?'':' · '+Math.round(value*100)+'%'}`:labels[item.state];
        if(item.state==='saving'||item.state==='ready'||rendering&&value==null)row.meter.removeAttribute('value');
        else row.meter.value=['saved','downloaded'].includes(item.state)?1:rendering?value:0;
      }
    }
  }
  root.PhotoExportUI=PhotoExportUI;
})(globalThis);
