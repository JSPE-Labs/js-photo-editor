(() => {
window.JSPE_AI_REMOTE_BASE_URL ??= 'https://jspe.app/editor';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
// Match the host protocol exactly. Unknown messages pass through unchanged.
function hostMessage(message) {
  switch (message) {
    case '허용되지 않은 경로입니다.': return t('host.sd.path.error', null, message);
    case '256 MiB 제한을 초과했습니다.': return t('host.sd.size.error', null, message);
    case '폴더를 다시 선택하세요.': return t('host.sd.reselect.error', null, message);
    case '폴더 선택 실패': return t('host.sd.picker.error', null, message);
    case '원본 밖의 대상 폴더를 선택하세요.': return t('host.sd.destination.error', null, message);
    default: return message;
  }
}

const normalizeSourceKey = (folderPath, relativePath) => {
  const cleanRoot = String(folderPath || '').replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  const cleanRel = String(relativePath || '').replaceAll('\\', '/').replace(/^\/+/, '').toLowerCase();
  return `${cleanRoot}\0${cleanRel}`;
};

// The shell already holds this adapter. Only localize the SD methods that
// surface native failures, leaving Tauri's shared invoke function alone.
const card = globalThis.JSPESDCard;
if (card?.desktop) {
  for (const method of ['scanCard', 'pickDirectory', 'readFile', 'importFiles']) {
    const run = card[method];
    card[method] = async function (...args) {
      try {
        const result = await run.apply(this, args);
        if (method === 'readFile' && result && args[0]?.sourceRoot && args[0]?.relativePath) {
          result._jspeSourceKey = normalizeSourceKey(args[0].sourceRoot, args[0].relativePath);
        }
        if (method === 'importFiles' && result.error) result.error = hostMessage(result.error);
        return result;
      } catch (error) {
        if (typeof error === 'string') throw hostMessage(error);
        throw error;
      }
    };
  }
}

// The v0.21.0 frontend pin predates the shared homepage controls. Retire this
// bridge when the pin includes them. Never navigate the WebView to a site.
const pinnedMark = document.querySelector('.app-menu-bar > img.app-brand-mark');
if (pinnedMark && !document.querySelector('[data-home-link]')) {
  const open = () => window.__TAURI__.core.invoke('desktop_open_homepage').catch(console.error);
  const home = document.createElement('button');
  home.type = 'button';
  home.dataset.homeLink = '';
  home.title = t('desktop.home.link.title', null, 'JS Photo Editor 홈페이지');
  home.dataset.i18nTitle = 'desktop.home.link.title';
  home.dataset.i18nAria = 'desktop.home.link.aria';
  home.setAttribute('aria-label', t('desktop.home.link.aria', null, 'JS Photo Editor 홈페이지'));
  home.setAttribute('role', 'menuitem');
  home.addEventListener('click', open);
  pinnedMark.replaceWith(home);
  home.append(pinnedMark);
  const info = document.querySelector('#app-menu-info');
  info.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    const item = document.createElement('button');
    item.type = 'button';
    item.dataset.action = 'open-homepage';
    item.setAttribute('role', 'menuitem');
    item.dataset.i18n = 'desktop.home.menu.label';
    item.textContent = t('desktop.home.menu.label', null, '공식 홈페이지');
    item.addEventListener('click', () => { info.hidePopover(); open(); });
    info.prepend(item);
  });
}
// Ensure the empty-workspace demo link opens the external browser even on pinned frontends.
const startDemoLink = document.querySelector('.work-start a[href="/editor/?demo=1"], .work-start a[href="/demo"]');
if (startDemoLink && !startDemoLink.dataset.desktopDemoBound && window.__TAURI__?.core?.invoke) {
  startDemoLink.dataset.desktopDemoBound = '1';
  startDemoLink.href = 'https://jspe.app/demo';
  startDemoLink.addEventListener('click', event => {
    event.preventDefault();
    window.__TAURI__.core.invoke('desktop_open_homepage', { demo: true }).catch(console.error);
  });
}
// Host raw-source workers in the window; custom-protocol nested workers fail here.
globalThis.PhotoExportPlatform=Object.freeze({rawSourceOwner:'window'});
(async()=>{
 const info=await(await fetch('/build-info.json')).json();
 const refreshTitle=()=>{
   document.title=info.development
     ? t('desktop.home.development.title', { version: info.version }, 'JS Photo Editor Desktop · {version} · 개발판')
     : t('desktop.home.release.title', { version: info.version }, 'JS Photo Editor Desktop · {version}');
 };
 refreshTitle();
 globalThis.JSPEi18n?.ready?.then(refreshTitle);
 globalThis.JSPEi18n?.onChange?.(refreshTitle);
 document.documentElement.dataset.desktopBuild=info.commit;
 if(!window.__JSPE_SELF_TEST__){
  const showStartupError = err => {
   console.error('Startup folder open failed:', err);
   const msg = hostMessage(String(err?.message || err || ''));
   const text = msg ? `${t('library.folder.pending', null, '폴더를 여는 중…').replace(/…$/, '')} · ${msg}` : msg;
   if (text) (globalThis.V5Workshop?.toast || (typeof appShell !== 'undefined' && appShell?.libraryToast?.bind(appShell)))?.(text);
  };
  try{
   await catalogReady;
   let ready = false;
   for (let wait = 0; wait < 50; wait++) {
    if (globalThis.JSPESDCard?.desktop && typeof appShell !== 'undefined' && typeof appShell?.directImport === 'function') {
     ready = true;
     break;
    }
    await new Promise(r => setTimeout(r, 100));
   }
   if (!ready) return;
   const startupFolder = await window.__TAURI__?.core?.invoke?.('desktop_take_startup_folder');
   if (!startupFolder) return;
   let lastError = null;
   for (let attempt = 0; attempt < 3; attempt++) {
    try {
     const rows = await globalThis.JSPESDCard.scanCard(startupFolder);
     if (!rows.length) { lastError = null; break; }
     const folderLabel = startupFolder.split(/[\\/]/).filter(Boolean).pop()?.replace(/:$/, '') || '';
     const loadedSourceKeys = new Set();
     for (const p of (typeof samplePhotos !== 'undefined' ? samplePhotos : [])) {
      if (!p || p.catalogMissing) continue;
      const srcFile = gallerySources?.get(p.id)?.file ?? rawSources?.get(p.id)?.file;
      if (srcFile?._jspeSourceKey) loadedSourceKeys.add(srcFile._jspeSourceKey);
     }
     const pendingRows = rows.filter(row => !loadedSourceKeys.has(normalizeSourceKey(startupFolder, row.relativePath)));
     if (pendingRows.length) {
      for (let busyWait = 0; busyWait < 30 && (appShell.libraryBusy || appShell.rawBusy); busyWait++) {
       await new Promise(r => setTimeout(r, 100));
      }
      await appShell.directImport(async () => {
       const report = await globalThis.JSPESDCard.importFiles(pendingRows, { mode: 'add' });
       if (folderLabel) {
        for (const entry of report.files) {
         entry.path = entry.path ? `${folderLabel}/${entry.path}` : folderLabel;
        }
       }
       return report;
      }, { open: true });
     }
     lastError = null;
     break;
    } catch (err) {
     lastError = err;
     if (attempt < 2) await new Promise(r => setTimeout(r, 300));
    }
   }
   if (lastError) showStartupError(lastError);
  }catch(e){showStartupError(e);}
  return;
 }
 const checks=[],record=(name,passed,detail)=>{checks.push({name,passed,detail});if(!passed)throw Error(name);};
 let error;
 try{
  record('secure isolated desktop origin',isSecureContext&&crossOriginIsolated&&typeof SharedArrayBuffer==='function',{origin:location.origin,isSecureContext,crossOriginIsolated});
  record('merged controls loaded',!!window.PhotoCatalog&&!!window.ExportSettings&&!!window.RawRegionProvider);
  record('desktop starts in clean work mode',window.editorMode==='work'&&Array.isArray(window.PhotoSamples)&&window.PhotoSamples.length===0,{editorMode:window.editorMode,samples:window.PhotoSamples?.length});
  await catalogReady;
  const start=document.querySelector('.work-start');
  record('empty workspace start panel visible',!!start&&!start.hidden&&document.querySelectorAll('.sample').length===0);
  const tagId='jspe-desktop-self-test',tagName='jspe-desktop-self-test';
  const reopening=localStorage.getItem('jspe-desktop-reopen')==='seeded';
  if(reopening){
   record('catalog survives process restart',catalogStore.document.tags.some(t=>t.tagId===tagId&&t.name===tagName));
  }else{
   await catalogStore.change(doc=>{if(!doc.tags.some(t=>t.tagId===tagId))doc.tags.push({tagId,name:tagName});});
   localStorage.setItem('jspe-desktop-reopen','seeded');
   record('catalog persistence seeded',catalogStore.document.tags.some(t=>t.tagId===tagId&&t.name===tagName));
  }
  localStorage.setItem('jspe-desktop-probe','desktop-storage');record('desktop origin storage',localStorage.getItem('jspe-desktop-probe')==='desktop-storage');localStorage.removeItem('jspe-desktop-probe');
 }catch(e){error=String(e.stack||e);if(!checks.some(c=>!c.passed))checks.push({name:'verification execution',passed:false});}
 const result={commit:info.commit,population:checks.length,passed:checks.filter(c=>c.passed).length,failed:checks.filter(c=>!c.passed).length,checks,error,userAgent:navigator.userAgent};
 await fetch('/__desktop-test-result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(result)});
})();

})();