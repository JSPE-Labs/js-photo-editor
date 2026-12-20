const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};
export const DONATE_INTERVAL_MS = 10 * 60 * 1000;

export function installTitlebar(bar, appWindow, startDragging = () => appWindow.startDragging()) {
  const doc = bar.ownerDocument, view = doc.defaultView;
  const titlebar = doc.createElement('header');
  titlebar.className = 'desktop-titlebar';
  const drag = doc.createElement('div');
  drag.className = 'desktop-titlebar-drag';
  drag.textContent = 'JS Photo Editor';
  const controls = doc.createElement('div');
  controls.className = 'desktop-window-controls';
  controls.setAttribute('role', 'group');
  controls.innerHTML = `<button type="button" class="desktop-donate" popovertarget="desktop-donate-info"></button>
    <button type="button" data-window-action="minimize"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 8.5h10"/></svg></button>
    <button type="button" data-window-action="maximize"><svg viewBox="0 0 12 12" aria-hidden="true"><path class="maximize-icon" d="M1.5 1.5h9v9h-9z"/><path class="restore-icon" d="M3.5 3.5h-2v7h7v-2m-5-7h7v7h-7z"/></svg></button>
    <button type="button" data-window-action="close"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m1.5 1.5 9 9m0-9-9 9"/></svg></button>`;
  const donateInfo = doc.createElement('div');
  donateInfo.id = 'desktop-donate-info';
  donateInfo.className = 'desktop-donate-info';
  donateInfo.setAttribute('popover', 'auto');
  bar.before(titlebar);
  titlebar.append(bar, drag, controls);
  doc.body.append(donateInfo);
  doc.documentElement.classList.add('desktop-custom-frame');
  const maximize = controls.querySelector('[data-window-action="maximize"]');
  const donate = controls.querySelector('.desktop-donate');
  const minimize = controls.querySelector('[data-window-action="minimize"]');
  const close = controls.querySelector('[data-window-action="close"]');
  const refreshMaximize = () => {
    const maximized = maximize.dataset.maximized === 'true';
    maximize.setAttribute('aria-label', maximized ? t('desktop.titlebar.restore.aria', null, '창 복원') : t('desktop.titlebar.maximize.aria', null, '창 최대화'));
    maximize.title = maximized ? t('desktop.titlebar.restore.title', null, '복원') : t('desktop.titlebar.maximize.title', null, '최대화');
  };
  const refreshText = () => {
    titlebar.setAttribute('aria-label', t('desktop.titlebar.frame.aria', null, '창 제목 표시줄'));
    controls.setAttribute('aria-label', t('desktop.titlebar.controls.aria', null, '창 제어'));
    donate.textContent = t('desktop.titlebar.donate.label', null, 'Donate');
    donate.title = t('desktop.titlebar.donate.title', null, '후원 기능 준비 중');
    donateInfo.textContent = t('desktop.titlebar.donate.message', null, '후원 기능을 준비 중입니다.');
    minimize.setAttribute('aria-label', t('desktop.titlebar.minimize.aria', null, '창 최소화'));
    minimize.title = t('desktop.titlebar.minimize.title', null, '최소화');
    close.setAttribute('aria-label', t('desktop.titlebar.close.aria', null, '창 닫기'));
    close.title = t('desktop.titlebar.close.title', null, '닫기');
    refreshMaximize();
  };
  refreshText();
  const stopLocale = view.JSPEi18n?.onChange?.(refreshText);
  view.JSPEi18n?.ready?.then(refreshText);
  const report = error => { titlebar.dataset.windowError = String(error); console.error('Desktop window control:', error); };
  const syncMaximized = async () => {
    try {
      const maximized = await appWindow.isMaximized();
      maximize.dataset.maximized = String(maximized);
      refreshMaximize();
    } catch (error) { report(error); }
  };
  const toggleMaximize = async () => { await appWindow.toggleMaximize(); await syncMaximized(); };
  controls.addEventListener('click', event => {
    const action = event.target.closest('[data-window-action]')?.dataset.windowAction;
    const command = {minimize: () => appWindow.minimize(), maximize: toggleMaximize, close: () => appWindow.close()}[action];
    if (command) command().catch(report);
  });
  titlebar.addEventListener('mousedown', event => {
    if (event.button !== 0 || event.target.closest('button,a,input,select,textarea,[role="menuitem"],[contenteditable="true"]')) return;
    event.preventDefault();
    if (event.detail === 2) { toggleMaximize().catch(report); return; }
    startDragging().then(result => {
      if (globalThis.__JSPE_WINDOW_DIAGNOSTICS__) doc.dispatchEvent(new view.CustomEvent('desktop-drag-result', {detail: result}));
    }).catch(report);
  });
  const timer = view.setInterval(() => donate.classList.add('donate-rgb-pulse'), DONATE_INTERVAL_MS);
  donate.addEventListener('animationend', () => donate.classList.remove('donate-rgb-pulse'));
  view.addEventListener('resize', syncMaximized);
  view.addEventListener('focus', syncMaximized);
  view.addEventListener('pagehide', () => {
    stopLocale?.();
    view.clearInterval(timer);
    view.removeEventListener('resize', syncMaximized);
    view.removeEventListener('focus', syncMaximized);
  }, {once: true});
  syncMaximized();
  return titlebar;
}

if (globalThis.window?.__TAURI__) {
  const bar = document.querySelector('.app-menu-bar');
  if (!bar) throw Error(t('desktop.titlebar.missingMenubar.error', null, 'Desktop titlebar requires the shared AppShell menubar'));
  installTitlebar(bar, window.__TAURI__.window.getCurrentWindow(), () => window.__TAURI__.core.invoke('desktop_start_dragging'));
}
