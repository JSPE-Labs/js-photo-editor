function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Pinned desktop transform no longer matches exactly once');
  return source.replace(before, after);
}

export const transforms = [
  'index: append desktop-adapter.js',
  'index: load desktop-only titlebar module and stylesheet',
  'index: load desktop-only native tool-window adapter',
  'index: connect Windows monitor diagnostics to existing visual checks',
  'index: retain only opening/ready source on same-photo selection; release on change or failure',
  'index: bind fixed optional Web AINR producer to shared admission policy',
  'photo-catalog.json: emit empty desktop workspace catalog',
  'photo-catalog.js: strip bundled legacy local sample entries',
];

export function adaptPhotoCatalogJson() {
  return '[]\n';
}

export function adaptPhotoCatalogJs(source) {
  const marker = "window.PhotoSamples = window.editorMode === 'work' ? [] : window.demoAssets?.initialPhotos || window.editorDemoPhotos || [";
  const start = source.indexOf(marker);
  if (start === -1) throw Error('Pinned desktop photo-catalog.js transform no longer matches');
  const close = source.indexOf('];', start + marker.length);
  if (close === -1) throw Error('Pinned desktop photo-catalog.js array terminator missing');
  return source.slice(0, start) + marker + '];' + source.slice(close + 2);
}

export function adaptIndex(source) {
  source = replaceOnce(source,
    "      sample.addEventListener('click', async () => {",
    "      sample.addEventListener('click', async () => {\n        const sourceChanged = selectedSample !== sample || !['opening','ready'].includes(detailClient?.state);");
  source = replaceOnce(source,
    'clearDetailPreview();detailSource = null;detailPreparation = null;detailClient?.release();',
    'clearDetailPreview();if(sourceChanged){detailSource = null;detailPreparation = null;detailClient?.release();}');
  source = replaceOnce(source, '</head>', '<link rel="stylesheet" href="/desktop-titlebar.css"></head>');
  return replaceOnce(source, '</body>', '<script type="module" src="/desktop-titlebar.mjs"></script><script type="module" src="/desktop-tools.mjs"></script><script type="module" src="/desktop-display-diagnostic.mjs"></script><script src="/desktop-adapter.js"></script><script type="module" src="/desktop-nr-client.mjs"></script><script type="module" src="/desktop-web-nr.mjs"></script></body>');
}
