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

  const I=root.LightroomImport;
  function presetModel(){
    return selectedSample?ColorEngine.processing.modelOf(currentWork()):
      advancedColorScience?SceneWork.model:ColorEngine.processing.legacyModel;
  }
  // Use the editor's active library and save queue, including its read-only and dirty guards.
  function installPresetImport(){
    const heading=document.querySelector('.preset-heading');
    if(!heading||!root.PresetLibrary||typeof persistPresets!=='function')return;
    const controls=document.createElement('div');
    controls.className='lr-preset-controls';
    const refreshPresets = localized(controls)`<button type="button" class="lr-preset-files">${() => t('lightroom.files.label', null, '프리셋 가져오기')}</button><button type="button" class="lr-preset-folder">${() => t('lightroom.folder.label', null, '폴더 가져오기')}</button><input type="file" multiple accept=".xmp,.lrtemplate" hidden><input type="file" webkitdirectory multiple hidden><output role="status"></output>`;
    heading.append(controls);
    globalThis.JSPEi18n?.onChange?.(refreshPresets);
    const buttons=controls.querySelectorAll('button'),status=controls.querySelector('output');
    for(const [i,input] of controls.querySelectorAll('input').entries()){
      const updateTitle=()=>{buttons[i].title=i?t('lightroom.folder.title', null, 'Lightroom .xmp / .lrtemplate · 현재 사진의 처리 모델로 근사 변환'):t('lightroom.files.title', null, 'Lightroom .xmp / .lrtemplate · 현재 사진의 처리 모델로 근사 변환');};
      updateTitle();
      globalThis.JSPEi18n?.onChange?.(updateTitle);
      buttons[i].onclick=()=>{input.value='';input.click();};
      input.onchange=async()=>{
        const files=Array.from(input.files).filter(file=>!i||/\.(xmp|lrtemplate)$/i.test(file.name));
        if(!files.length){status.textContent=t('lightroom.presets.empty', null, '가져올 .xmp 또는 .lrtemplate 파일이 없습니다.');return;}
        buttons.forEach(b=>b.disabled=true);
        status.textContent=t('lightroom.presets.loading', null, '프리셋을 읽는 중…');
        try{
          await presetStorageReady;
          if(!presetStorageReadable)throw Error(t('lightroom.presets.readError', null, '프리셋 저장소를 읽지 못했습니다. 기존 데이터를 보존합니다.'));
          const version=presetSaveVersion,library={folders:structuredClone(presetLibrary.folders),presets:[...presets]};
          const {imported,errors,warnings}=await root.PresetLibrary.importLightroomPresets(library,files,presetModel());
          if(version!==presetSaveVersion)throw Error(t('lightroom.presets.conflict', null, '가져오는 동안 프리셋이 변경되었습니다. 다시 시도하세요.'));
          if(imported.length){
            presetLibrary.folders=library.folders;
            presets=presetLibrary.presets=library.presets;
            selectedPresetFolderId=imported.at(-1).folderId;
            renderPresets();
            if(!await persistPresets())throw Error(t('lightroom.presets.writeError', null, '저장하지 못했습니다. 가져온 프리셋은 현재 창에만 있습니다.'));
          }
          status.textContent=[t('lightroom.presets.imported', { count: imported.length }, '근사 변환 {count}개')+' · '+t('lightroom.presets.failed', { count: errors.length }, '실패 {count}개'),
            ...[...errors,...warnings].map(v=>v.path+' · '+v.message)].join('\n');
        }catch(error){status.textContent=error.message;}
        finally{buttons.forEach(b=>b.disabled=false);}
      };
    }
  }
  document.addEventListener('DOMContentLoaded',installPresetImport,{once:true});
  class LightroomImportUI {
    constructor(controller,windows){
      this.controller=controller;this.windows=windows;this.dialog=document.createElement('dialog');this.dialog.className='lightroom-import-dialog';
      const refreshLabels = localized(this.dialog)`<header class="settings-heading"><h2>${() => t('lightroom.dialog.heading', null, 'Lightroom 카탈로그 가져오기')}</h2><button type="button" class="lr-close" aria-label="${() => t('lightroom.close.aria', null, '가져오기 닫기')}">×</button></header><div class="lr-body"><div class="lr-actions"><button type="button" class="lr-browse">${() => t('lightroom.browse.label', null, '.lrcat 선택…')}</button><button type="button" class="lr-sidecars">${() => t('lightroom.sidecar.label', null, 'Sidecar 선택…')}</button><button type="button" class="lr-refresh">${() => t('lightroom.refresh.label', null, '미리보기 갱신')}</button></div><p>${() => t('lightroom.dialog.instructions', null, 'Lightroom Classic을 종료한 카탈로그 또는 정상 백업 사본을 선택하세요. ZIP 백업은 먼저 압축을 풉니다. 원본 파일을 수정하거나 사진을 복사하지 않습니다.')}</p><p>${() => t('lightroom.dialog.limits', null, '현재 웹 한도: 카탈로그 128MiB, 추출 원자료 96MiB / 50만 행. Adobe 마스크와 스마트 컬렉션 규칙은 원자료로 보존합니다. 색상 레이블은 원래 이름으로 태그에 추가합니다. 가상사본·스택은 원래 관계를 보존하며 별도 JSPE 편집으로 변환하지 않습니다.')}</p><label><input type="checkbox" class="lr-develop" checked> ${() => t('lightroom.develop.label', null, '연결한 원본에 기본 현상·커브·색상·자르기를 근사 적용합니다. 기존 작업은 유지합니다.')}</label><details><summary>${() => t('lightroom.colors.heading', null, '사용자 지정 색상 레이블')}</summary><div class="lr-labels"></div></details><label>${() => t('lightroom.source.label', null, '이전 가져오기 연결')} <select class="lr-source"><option value="">${() => t('lightroom.source.initial', null, '동일 파일 또는 카탈로그 ID 자동 확인')}</option></select></label><p class="lr-source-info"></p><section class="lr-roots" aria-label="${() => t('lightroom.roots.aria', null, '원본 폴더 연결')}"></section><p>${() => t('lightroom.sidecar.hint', null, 'XMP는 원문을 보존하며 자동 현상에 적용하지 않습니다. .lrcat-data 파일은 해시·참조만, 폴더는 파일 목록·크기 참조만 기록합니다. 폴더 내용 해시를 검증하거나 바이너리를 복사·해석하지 않으므로 원본 폴더를 별도로 보관하세요. WAL이 필요한 열린 카탈로그는 지원하지 않습니다.')}</p><label><input type="checkbox" class="lr-confirm"> ${() => t('lightroom.confirm.label', null, 'Lightroom을 종료했거나 정상 백업이며, 미지원 Adobe 편집은 적용되지 않음을 확인했습니다.')}</label><label><input type="checkbox" class="lr-partial"> ${() => t('lightroom.partial.label', null, '오류가 있는 이미지 레코드는 원자료로 보존하고 나머지를 가져옵니다.')}</label><p class="lr-status" role="status"></p><pre class="lr-issues"></pre></div><footer class="settings-footer"><button type="button" class="lr-report">${() => t('lightroom.report.label', null, '결과 보고서 저장')}</button><span></span><button type="button" class="lr-cancel">${() => t('lightroom.cancel.label', null, '취소')}</button><button type="button" class="lr-apply" disabled>${() => t('lightroom.apply.label', null, '카탈로그에 추가')}</button></footer><input type="file" class="lr-file" accept=".lrcat" hidden><input type="file" class="lr-root-files" webkitdirectory multiple hidden><input type="file" class="lr-sidecar-files" accept=".xmp,.lrcat-data,.wal,-wal" multiple hidden>`;
      document.body.append(this.dialog);windows.registerToolWindow('lightroom-import',this.dialog,{fillViewport:true});this.mappings=new Map();this.sidecars=[];
      this.find('.lr-browse').onclick=()=>{this.find('.lr-file').value='';this.find('.lr-file').click();};
      this.find('.lr-file').onchange=()=>{const file=this.find('.lr-file').files[0];if(file)this.load(file);};
      this.find('.lr-develop').onchange=()=>this.rebuild();
      const colorNames=()=>({red:t('lightroom.colors.red', null, '빨강'),yellow:t('lightroom.colors.yellow', null, '노랑'),green:t('lightroom.colors.green', null, '초록'),blue:t('lightroom.colors.blue', null, '파랑'),purple:t('lightroom.colors.purple', null, '보라')});
      const placeholder=()=>t('lightroom.colors.placeholder', null, '기본값');
      for(const [color,name] of Object.entries(colorNames())){
        const label=document.createElement('label'),input=document.createElement('input');
        input.dataset.color=color;input.placeholder=placeholder();input.onchange=()=>this.rebuild();
        label.append(name+' ',input);this.find('.lr-labels').append(label);
      }
      this.find('.lr-refresh').onclick=()=>this.rebuild();this.find('.lr-source').onchange=()=>this.rebuild();
      this.find('.lr-sidecars').onclick=()=>{this.find('.lr-sidecar-files').value='';this.find('.lr-sidecar-files').click();};
      const folderButton=document.createElement('button');folderButton.type='button';folderButton.className='lr-sidecar-folder';const folderLabel=()=>t('lightroom.sidecar.folder', null, 'Sidecar 폴더 참조…');folderButton.textContent=folderLabel();this.find('.lr-actions').append(folderButton);const folderInput=document.createElement('input');folderInput.type='file';folderInput.multiple=true;folderInput.webkitdirectory=true;folderInput.hidden=true;folderInput.className='lr-sidecar-directory';this.dialog.append(folderInput);folderButton.onclick=()=>{folderInput.value='';folderInput.click();};folderInput.onchange=()=>this.readSidecarDirectory(Array.from(folderInput.files));
      globalThis.JSPEi18n?.onChange?.(() => {
        refreshLabels();
        folderButton.textContent=folderLabel();
        const names=colorNames();
        for (const input of this.dialog.querySelectorAll('.lr-labels input')) {
          input.parentElement.firstChild.textContent=names[input.dataset.color]+' ';
          input.placeholder=placeholder();
        }
        this.find('.lr-source').options[0].textContent=this.autoSourceLabel();
        if (this.snapshot) { this.showSource(); this.renderRoots(); }
        if (this.preview && !this.busy) this.showSummary();
        this.update();
      });
      this.find('.lr-sidecar-files').onchange=()=>this.readSidecars(Array.from(this.find('.lr-sidecar-files').files));
      this.find('.lr-root-files').onchange=()=>{const entries=Array.from(this.find('.lr-root-files').files).map(file=>({file,path:file.webkitRelativePath.split('/').slice(1).join('/')||file.name}));this.mappings.set(this.rootId,entries);this.rebuild();};
      for(const name of ['.lr-confirm','.lr-partial'])this.find(name).onchange=()=>this.update();
      this.find('.lr-apply').onclick=()=>this.apply();this.find('.lr-report').onclick=()=>this.report();
      this.find('.lr-cancel').onclick=()=>{if(this.busy)this.cancel();else this.dialog.close();};this.find('.lr-close').onclick=()=>{this.cancel();this.dialog.close();};
      this.dialog.addEventListener('cancel',event=>{if(event.target!==this.dialog)return;event.preventDefault();this.cancel();this.dialog.close();});this.dialog.addEventListener('close',()=>this.cancel());
    }
    find(selector){return this.dialog.querySelector(selector);}
    status(message){this.find('.lr-status').textContent=message;}
    begin(){this.abort?.abort();this.abort=new AbortController();this.busy=true;this.preview=null;this.lastReport=null;this.update();return this.abort;}
    current(abort){return this.abort===abort&&!abort.signal.aborted;}
    cancel(){this.abort?.abort();this.abort=null;this.busy=false;this.preview=null;this.status(this.lastReport?.status==='committed'?t('lightroom.cancel.committed', null, '카탈로그 저장은 이미 완료되었습니다.'):t('lightroom.cancel.status', null, '가져오기를 취소했습니다. 저장 전 변경사항은 적용하지 않았습니다.'));this.update();}
    update(){this.find('.lr-apply').disabled=this.busy||!this.preview||!this.find('.lr-confirm').checked||!!this.preview?.summary.failedRecords&&!this.find('.lr-partial').checked;this.find('.lr-browse').disabled=this.busy;for(const el of this.dialog.querySelectorAll('.lr-labels input,.lr-develop'))el.disabled=this.busy;this.find('.lr-sidecars').disabled=this.busy||!this.snapshot;this.find('.lr-sidecar-folder').disabled=this.busy||!this.snapshot;this.find('.lr-refresh').disabled=this.busy||!this.snapshot;this.find('.lr-source').disabled=this.busy;for(const b of this.find('.lr-roots').querySelectorAll('button'))b.disabled=this.busy;this.find('.lr-cancel').textContent=this.busy?t('lightroom.cancel.busy', null, '작업 취소'):t('lightroom.close.label', null, '닫기');}
    autoSourceLabel(){return t('lightroom.source.auto', null, '동일 파일 또는 카탈로그 ID 자동 확인');}
    fillSources(){const select=this.find('.lr-source'),selected=select.value;select.replaceChildren(new Option(this.autoSourceLabel(),''));for(const [id,entry]of Object.entries(I.sourceStores(this.controller.store().document)))select.add(new Option(entry.source.filename+' · '+id.slice(0,12),id));if(Array.from(select.options).some(v=>v.value===selected))select.value=selected;}
    async open(){await this.controller.ready();this.fillSources();this.windows.showToolWindow(this.dialog);this.update();}
    async load(file){
      const abort=this.begin();this.snapshot=null;this.sidecars=[];this.find('.lr-source').value='';this.find('.lr-issues').textContent='';this.find('.lr-source-info').textContent='';this.find('.lr-partial').checked=false;this.mappings.clear();this.find('.lr-confirm').checked=false;this.find('.lr-roots').replaceChildren();this.status(t('lightroom.catalog.loading', null, '카탈로그를 읽는 중…'));
      try{const value=await root.LightroomCatalogClient.readCatalog(file,{signal:abort.signal,onProgress:p=>{if(this.current(abort))this.status(t('lightroom.catalog.progress', { table: p.table||t('lightroom.catalog.table', null, '테이블'), count: p.completed, rows: p.completed.toLocaleString() }, '{table} · {rows}행 읽음'));}});if(!this.current(abort))return;this.snapshot=value;this.sourceFilename=file.name;this.showSource();this.renderRoots();this.busy=false;await this.rebuild();}
      catch(error){if(this.current(abort)){this.busy=false;this.lastReport={source:{filename:file.name},status:'failed',error:error.message};this.status(error.message);this.update();}}
    }
    showSource(){
      const value=this.snapshot;
      this.find('.lr-source-info').textContent=t('lightroom.catalog.details', { filename: this.sourceFilename, version: value.source.dbVersion??t('lightroom.catalog.unknown', null, '미확인'), count: value.rowCount, rows: value.rowCount.toLocaleString(), sha256: value.source.sha256 }, '{filename} · DB 판본 {version} · {rows}행 · SHA256 {sha256}')+(value.source.walMode?t('lightroom.catalog.wal', null, ' · WAL 모드: 종료/백업 상태를 확인하세요.'):'');
    }
    showSummary(){
      const s=this.preview.summary;
      this.status(t('lightroom.preview.summary', { imageRecords: s.imageRecords, addedAssets: s.addedAssets, developed: s.developed, duplicateRecords: s.duplicateRecords, unresolvedImages: s.unresolvedImages, virtualCopies: s.virtualCopies, failedRecords: s.failedRecords, mappedCollections: s.mappedCollections, preservedCollections: s.preservedCollections }, '이미지 {imageRecords} · 새 사진 {addedAssets} · 현상 변환 {developed} · 중복/같은 원본 {duplicateRecords} · 원본 미연결 {unresolvedImages} · 가상사본 원자료 {virtualCopies} · 오류 {failedRecords} · 컬렉션 {mappedCollections} · 원자료 전용 {preservedCollections}'));
      this.find('.lr-issues').textContent=this.preview.issues.map(v=>(v.imageId?t('lightroom.preview.issue', { imageId: v.imageId }, '이미지 {imageId} · '):'')+v.code+': '+v.message).join('\n')||t('lightroom.preview.hint', null, 'Adobe 원자료와 가상사본 관계를 보존합니다. 기존 JSPE 편집·마킹은 덮어쓰지 않습니다.');
    }
    renderRoots(){const host=this.find('.lr-roots');host.replaceChildren();for(const row of I.describe(this.snapshot).roots){const line=document.createElement('p'),label=document.createElement('span'),button=document.createElement('button');label.textContent=String(row.absolutePath)+' ';button.type='button';button.textContent=t('lightroom.root.connect', null, '이 루트 폴더 연결…');button.dataset.lrRoot=I.id(row.id_local);button.onclick=()=>{this.rootId=I.id(row.id_local);this.find('.lr-root-files').value='';this.find('.lr-root-files').click();};line.append(label,button);host.append(line);}}
    async readSidecars(files){
      const abort=this.begin(),items=[];try{for(const file of files){if(/(?:-wal|\.wal)$/i.test(file.name)&&file.size)throw Error(t('lightroom.sidecar.walError', null, '미확정 WAL 파일이 있습니다. Lightroom을 정상 종료하거나 백업한 뒤 가져오세요.'));if(file.size>I.maxFileBytes)throw Error(t('lightroom.sidecar.limit', null, 'Sidecar가 128MiB 한도를 넘습니다.'));const bytes=await file.arrayBuffer();if(!this.current(abort))return;const xmp=/\.xmp$/i.test(file.name);if(xmp&&file.size>4*1024*1024)throw Error(t('lightroom.sidecar.xmpLimit', null, 'XMP 원문은 파일당 4MiB 이하만 보존합니다.'));items.push({filename:file.name,sha256:await I.digest(bytes),byteLength:file.size,kind:xmp?'xmp':'opaque-reference',...(xmp?{text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)}:{copied:false})});}if(!this.current(abort))return;this.sidecars=[...this.sidecars.filter(s=>s.kind==='opaque-directory-reference'),...items];this.busy=false;await this.rebuild();}catch(error){if(this.current(abort)){this.busy=false;this.status(error.message);this.update();}}
    }
    async rebuild(){
      if(!this.snapshot)return;const abort=this.begin();this.status(t('lightroom.preview.loading', null, '원본 연결과 중복을 확인하는 중…'));
      try{const store=this.controller.store(),base=structuredClone(store.document),{resolved,issues}=await I.resolve(this.snapshot,this.mappings,{signal:abort.signal,onProgress:p=>{if(this.current(abort))this.status(t('lightroom.preview.progress', { completed: p.completed, total: p.total }, '원본 확인 {completed} / {total}'));}});if(!this.current(abort))return;if(store.document.revision!==base.revision)throw Error(t('lightroom.preview.conflict', null, '검사 중 JSPE 카탈로그가 변경됐습니다. 미리보기를 갱신하세요.'));const namespace=this.find('.lr-source').value||I.namespaceFor(base,this.snapshot);
        const labels=Object.fromEntries(Array.from(this.dialog.querySelectorAll('.lr-labels input'),el=>[el.dataset.color,el.value.trim().normalize('NFC')]));
        this.preview=I.merge(base,this.snapshot,{namespace,resolved,sidecars:this.sidecars,labels,develop:this.find('.lr-develop').checked,model:presetModel()});this.preview.issues.push(...issues);this.busy=false;this.showSummary();this.update();}
      catch(error){if(this.current(abort)){this.busy=false;this.status(error.message);this.update();}}
    }
    async readSidecarDirectory(files){
      if(!files.length)return;const abort=this.begin();try{const filename=files[0].webkitRelativePath.split('/')[0],entries=files.map(file=>({relativePath:file.webkitRelativePath.split('/').slice(1).join('/'),byteLength:file.size,lastModified:file.lastModified}));const reference=await I.directoryReference(filename,entries);if(!this.current(abort))return;this.sidecars.push(reference);this.busy=false;await this.rebuild();}catch(error){if(this.current(abort)){this.busy=false;this.status(error.message);this.update();}}
    }
    async apply(){
      if(this.find('.lr-apply').disabled)return;const plan=this.preview,abort=this.abort=new AbortController();let committed=false;this.busy=true;this.update();this.status(t('lightroom.save.loading', null, 'JSPE 카탈로그에 저장하는 중…'));
      try{await this.controller.store().importDocument(plan.document,plan.baseRevision,{signal:abort.signal});committed=true;if(!this.current(abort))return;const connectionIssues=await this.controller.imported(plan);this.busy=false;this.preview=null;this.lastReport={source:this.snapshot.source,summary:plan.summary,duplicates:plan.duplicates,unresolved:plan.unresolvedRecords,issues:[...plan.issues,...connectionIssues],namespace:plan.namespace,status:'committed'};this.fillSources();this.status(t('lightroom.save.committed', null, '카탈로그 저장 완료.')+(connectionIssues.length?t('lightroom.save.errors', { count: connectionIssues.length }, ' 원본 연결 오류 {count}건: 결과 보고서를 확인하세요.'):'')+t('lightroom.save.hint', null, ' 원본 미연결 사진은 루트 폴더를 연결한 뒤 같은 가져오기를 갱신할 수 있습니다.'));this.update();}
      catch(error){if(this.current(abort)){committed ||= error.catalogCommitted===true;this.busy=false;this.preview=null;this.lastReport={source:this.snapshot.source,summary:plan.summary,duplicates:plan.duplicates,unresolved:plan.unresolvedRecords,issues:plan.issues,status:committed?'committed':'failed',error:error.message};this.fillSources();this.status(committed?t('lightroom.save.connectionError', { message: error.message }, '{message} · 카탈로그 저장은 완료되었으나 화면/원본 연결에 실패했습니다.'):error.name==='AbortError'?t('lightroom.save.cancelled', null, '저장을 취소했습니다. 이전 카탈로그를 유지합니다.'):t('lightroom.save.failure', { message: error.message }, '{message} · 기존 저장본은 유지됩니다. 미리보기를 갱신해 재시도하세요.'));this.update();}}
    }
    report(){const value=this.lastReport||{source:this.snapshot?.source||null,summary:this.preview?.summary||null,issues:this.preview?.issues||[],duplicates:this.preview?.duplicates||[],unresolved:this.preview?.unresolvedRecords||[],status:this.find('.lr-status').textContent},url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='lightroom-import-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
  }
  root.LightroomImportUI=LightroomImportUI;
})(globalThis);
