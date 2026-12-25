window.editorMode = (window.__TAURI__ || window.__TAURI_INTERNALS__)
  ? 'work'
  : window.location?.pathname.startsWith('/editor/')
    ? (new URLSearchParams(window.location.search).get('demo') === '1' ? 'demo' : 'work')
    : 'local';
if (window.editorMode === 'demo') {
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  // The shell, snapshots and export preferences also use window.localStorage
  // directly. Scope their Storage methods to this document, never its siblings.
  let storage;
  try { storage = window.localStorage; } catch { /* Browser storage is disabled. */ }
  if (storage) {
    const prefix = 'jspe-demo-v2:';
    const keys = () => Object.keys(storage).filter(key => key.startsWith(prefix));
    Object.defineProperty(window, 'localStorage', {configurable:true, value:{
      getItem: key => storage.getItem(prefix + key),
      setItem: (key,value) => storage.setItem(prefix + key,value),
      removeItem: key => storage.removeItem(prefix + key),
      clear: () => keys().forEach(key => storage.removeItem(key)),
      key: index => keys()[index]?.slice(prefix.length) ?? null,
      get length() { return keys().length; }
    }});
  }

  // Use one canonical Pages URL for both the root aliases and /editor/ paths.
  // Only curated sources are eligible. The manifest must stay revalidatable.
  const cacheVersion = window.editorDemoCacheVersion || 'v4';
  const name = 'jspe-demo-assets-' + cacheVersion;
  for (const old of ['jspe-demo-assets-v1', 'jspe-demo-assets-v2', 'jspe-demo-assets-v3']) {
    if (old === name) continue;
    try { window.caches?.delete(old).catch(() => {}); } catch {}
  }
  function assetURL(path) {
    const url = path.startsWith('/editor/') ? path : '/editor' + path;
    if (!/^\/editor\/(?:raw-samples\/(?:demo|raw-default)-\d{3}\.(?:arw|jpg|jspefit)|originals\/photo-\d{3}(?:\.jpg|-parts\/part-\d{2}\.bin))$/.test(url))
      throw Error(t('catalog.demo.pathError', null, '데모 사진 경로가 올바르지 않습니다.'));
    return url;
  }
  async function read(path,signal,onHeaders) {
    const url = assetURL(path);
    signal?.throwIfAborted();
    let cache;
    try {
      // The editor only persists verified Fit pixels.
      if (!url.endsWith('.jspefit')) cache = await window.caches?.open(name);
      const hit = await cache?.match(url);
      if (hit?.status === 200) { const blob=await hit.blob(); onHeaders?.(hit.headers); return blob; }
    } catch { /* Private browsing or unavailable storage. */ }
    signal?.throwIfAborted();
    const response = await fetch(url,{signal});
    if (response.status !== 200) throw Error(t('catalog.demo.httpError', { status: response.status }, '데모 원본을 읽지 못했습니다. HTTP {status}'));
    const blob = await response.blob();
    signal?.throwIfAborted();
    if (!blob.size) throw Error(t('catalog.demo.emptyError', null, '데모 원본이 비어 있습니다.'));
    // Store the completed body, never a cancelled or partial response.
    try {
      if(cache){
        const headers=new Headers({'X-JSPE-Asset-Version':crypto.randomUUID()});
        await cache.put(url,new Response(blob,{headers}));
        onHeaders?.(headers);
      }
    } catch { /* Quota is optional. */ }
    return blob;
  }
  // Keep the manifest separate from mutable samples and their preview object URLs.
  const tiers = window.editorDemoMoreTiers || [];
  let expandedDemoTiers = 0;
  try {
    const saved = Number(localStorage.getItem('expandedDemoTiers'));
    if (Number.isInteger(saved) && saved > 0) expandedDemoTiers = Math.min(saved, tiers.length);
  } catch { /* Session only. */ }
  const pendingDemoTiers = tiers.slice(expandedDemoTiers);
  const initialPhotos = window.editorDemoPhotos?.concat(...tiers.slice(0, expandedDemoTiers));
  window.demoAssets = {
    pendingDemoTiers,
    initialPhotos: initialPhotos?.map(photo => ({...photo})),
    markTierExpanded() {
      pendingDemoTiers.shift();
      expandedDemoTiers++;
      try { localStorage.setItem('expandedDemoTiers', expandedDemoTiers); } catch { /* Session only. */ }
    },
    async pruneCatalog(store) {
      if (!tiers.length || store.readOnly) return;
      const keep = new Set([...window.editorDemoPhotos, ...tiers.flat()].map(photo => photo.id));
      const doc = store.document;
      // Only retire unused demo seeds. A recipe or virtual copy still needs its source.
      const obsolete = doc.assets.filter(({assetId, identity}) => {
        const id = identity?.seedKey;
        return /^(photo|raw-default|demo)-\d{3}$/.test(id) && !keep.has(id)
          && !doc.extensions?.workRecipes?.items?.[assetId]
          && !doc.virtualCopies?.some(copy => copy.sourceAssetId === assetId);
      });
      if (!obsolete.length) return;
      const draft = structuredClone(doc);
      for (const {assetId} of obsolete) PhotoCatalog.deletePhoto(draft, assetId);
      await store.importDocument(draft, doc.revision);
    },
    read,
    async version(path) {
      const cache=await window.caches?.open(name);
      const hit=await cache?.match(assetURL(path));
      return hit?.status===200?hit.headers.get('X-JSPE-Asset-Version'):null;
    },
    async discard(paths) {
      try {
        const cache = await window.caches?.open(name);
        await Promise.all(paths.map(path => cache?.delete(assetURL(path))));
      } catch { /* The original read error is more useful. */ }
    },
    async clear() {
      try { await window.caches?.delete(name); }
      catch (error) { if (error.name !== 'SecurityError') throw error; }
    }
  };
}
window.PhotoSamples = window.editorMode === 'work' ? [] : window.demoAssets?.initialPhotos || window.editorDemoPhotos || [];
