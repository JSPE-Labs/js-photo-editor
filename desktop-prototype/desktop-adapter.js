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

// The shell already holds this adapter. Only localize the SD methods that
// surface native failures, leaving Tauri's shared invoke function alone.
const card = globalThis.JSPESDCard;
if (card?.desktop) {
  for (const method of ['scanCard', 'pickDirectory', 'readFile', 'importFiles']) {
    const run = card[method];
    card[method] = async function (...args) {
      try {
        const result = await run.apply(this, args);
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
 if(!window.__JSPE_SELF_TEST__)return;
 const checks=[],record=(name,passed,detail)=>{checks.push({name,passed,detail});if(!passed)throw Error(name);};
 const wait=async fn=>{const until=performance.now()+90000;while(!fn()){if(performance.now()>until)throw Error('Desktop verification timeout');await new Promise(r=>setTimeout(r,20));}};
 let error;
 try{
  record('secure isolated desktop origin',isSecureContext&&crossOriginIsolated&&typeof SharedArrayBuffer==='function',{origin:location.origin,isSecureContext,crossOriginIsolated});
  record('merged controls loaded',!!window.PhotoCatalog&&!!window.ExportSettings&&!!window.RawRegionProvider);
  await catalogReady;
  const probeId=window.PhotoSamples[0].id;
  const reopening=localStorage.getItem('jspe-desktop-reopen')==='seeded';
  if(reopening){
   record('catalog survives process restart',catalogStore.get(probeId).rating===3);
  }else{
   await catalogStore.patch(probeId,{rating:3});
   localStorage.setItem('jspe-desktop-reopen','seeded');
   record('catalog persistence seeded',catalogStore.get(probeId).rating===3);
  }
  const raws=Array.from(document.querySelectorAll('.sample')).filter(s=>s.dataset.label.endsWith('.ARW'));
  record('default RAW entries available',raws.length>=3,{count:raws.length});
  raws[0].click();await wait(()=>!!rawSources.get(raws[0].dataset.photoKey)?.metadata&&Number(liveImage.dataset.renderVersion)===previewVersion);
  record('actual RAW decode reached native desktop window',rawSources.get(raws[0].dataset.photoKey).metadata.camera_model==='ILCE-6600');
  const exposure=document.querySelector('[data-setting="exposure"]');exposure.value='.3';exposure.dispatchEvent(new Event('input',{bubbles:true}));await wait(()=>Number(liveImage.dataset.renderVersion)===previewVersion);
  record('editing result published',currentWork().steps[0].settings.exposure===.3,{backend:liveImage.dataset.renderBackend});
  localStorage.setItem('jspe-desktop-probe','desktop-storage');record('desktop origin storage',localStorage.getItem('jspe-desktop-probe')==='desktop-storage');localStorage.removeItem('jspe-desktop-probe');
 }catch(e){error=String(e.stack||e);if(!checks.some(c=>!c.passed))checks.push({name:'verification execution',passed:false});}
 const result={commit:info.commit,population:checks.length,passed:checks.filter(c=>c.passed).length,failed:checks.filter(c=>!c.passed).length,checks,error,userAgent:navigator.userAgent};
 await fetch('/__desktop-test-result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(result)});
})();

})();