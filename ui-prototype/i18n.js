(function(root, factory) {
  if (typeof module === 'object' && module.exports && typeof require === 'function') {
    module.exports = factory(root, locale => JSON.parse(require('node:fs').readFileSync(
      require('node:path').join(__dirname, 'locales', locale + '.json'), 'utf8')));
  } else root.JSPEi18n = factory(root);
})(typeof window === 'object' ? window : typeof self === 'object' ? self : globalThis, function(root, readBundle) {
  'use strict';
  const SUPPORTED_LOCALES = Object.freeze(['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant']);
  const supported = value => SUPPORTED_LOCALES.includes(value);
  const normalizeLocale = value => {
    if (typeof value !== 'string') return null;
    const raw = value.trim();
    if (supported(raw)) return raw;
    const lower = raw.toLowerCase();
    if (lower === 'zh-hans') return 'zh-Hans';
    if (lower === 'zh-hant') return 'zh-Hant';
    return supported(lower) ? lower : null;
  };
  const storageKey = 'jspe.ui.locale';
  const bundles = new Map(), loading = new Map(), missing = new Set();
  const pendingKeys = new Map();
  const documents = new Set(), listeners = new Set(), rules = new Map();

  function savedPreference(nav) {
    let saved = nav?.savedPreferenceDocument ?? root.savedPreferenceDocument;
    try {
      saved ??= JSON.parse(root.localStorage?.getItem('rea-display-preferences-v1') || 'null');
    } catch { /* Invalid documents are handled by the settings reader. */ }
    const rawLocale = saved?.ui?.locale ?? saved?.v5?.ui?.locale;
    if (rawLocale === 'auto') return 'auto';
    const locale = normalizeLocale(rawLocale);
    if (locale) return locale;
    try {
      const stored = normalizeLocale(root.localStorage?.getItem(storageKey));
      if (stored) return stored;
    } catch { /* Storage may be disabled. */ }
    return 'auto';
  }

  function detectLocale(nav = root.navigator, preference = savedPreference(nav)) {
    const search = nav?.location?.search ?? root.location?.search ?? '';
    const override = normalizeLocale(search && new URLSearchParams(search).get('lang'));
    if (override) return override;
    const pref = normalizeLocale(preference);
    if (pref) return pref;
    for (const tag of [...(nav?.languages || []), nav?.language]) {
      if (!tag) continue;
      const [language, ...rest] = String(tag).toLowerCase().split(/[-_]/);
      const candidate = language !== 'zh' ? language :
        rest.includes('hans') ? 'zh-Hans' :
        rest.some(part => ['hant','tw','hk','mo'].includes(part)) ? 'zh-Hant' : 'zh-Hans';
      if (supported(candidate)) return candidate;
    }
    return 'en';
  }

  let preference = savedPreference(root.navigator);
  let active = detectLocale(root.navigator, preference), revision = 0;
  function registerBundle(locale, map) {
    if (!supported(locale) || !map || typeof map !== 'object' || Array.isArray(map)) throw TypeError('Invalid locale bundle');
    bundles.set(locale, Object.assign(Object.create(null), bundles.get(locale), map));
  }
  async function fetchBundle(locale) {
    const base = root.location?.pathname?.startsWith('/editor/') ? '/editor/locales/' : '/locales/';
    for (const prefix of [base, './locales/']) {
      try {
        const response = await root.fetch(prefix + locale + '.json');
        if (response.ok === false) throw Error('HTTP ' + response.status);
        const map = await response.json();
        registerBundle(locale, {...map, ...bundles.get(locale)});
        return;
      } catch (error) {
        if (prefix === './locales/' && !bundles.has(locale)) root.console?.warn('Cannot load locale ' + locale, error);
      }
    }
  }
  function load(locale) {
    if (bundles.has(locale)) return;
    if (!loading.has(locale)) {
      // Startup scripts can request labels before the asynchronous bundle arrives.
      const pending = new Set();
      pendingKeys.set(locale, pending);
      loading.set(locale, fetchBundle(locale).finally(() => {
        for (const key of pending) if (!bundles.get(locale)?.[key]) missing.add(key);
        pendingKeys.delete(locale);
        loading.delete(locale);
      }));
    }
    return loading.get(locale);
  }

  function resolve(entry, count) {
    if (entry && typeof entry === 'object') {
      if (count === 0 && entry.zero !== undefined) return entry.zero;
      if (!rules.has(active)) rules.set(active, new Intl.PluralRules(active));
      return entry[rules.get(active).select(count)] ?? entry.other;
    }
    return entry;
  }
  function t(key, params, fallback) {
    let text = resolve(bundles.get(active)?.[key], params?.count);
    if (!text) {
      (pendingKeys.get(active) ?? missing).add(key);
      text = resolve(bundles.get('ko')?.[key], params?.count) || (fallback ?? key);
    }
    return String(text).replace(/\{([\w]+)\}/g, (token, name) =>
      params && Object.hasOwn(params, name) ? params[name] ?? token : token);
  }

  const bindings = {'data-i18n':null, 'data-i18n-title':'title', 'data-i18n-aria':'aria-label',
    'data-i18n-placeholder':'placeholder', 'data-i18n-alt':'alt'};
  const selector = [...Object.keys(bindings), 'data-i18n-attr'].map(name => '[' + name + ']').join(',');
  function applyDOM(doc = root.document) {
    if (!doc) return;
    if (doc.documentElement) doc.documentElement.lang = active;
    for (const el of doc.querySelectorAll(selector)) {
      let params;
      const raw = el.getAttribute('data-i18n-params');
      if (raw) try { params = JSON.parse(raw); } catch { /* Keep unresolved tokens visible. */ }
      for (const [binding, attr] of Object.entries(bindings)) {
        const key = el.getAttribute(binding);
        if (!key) continue;
        const value = t(key, params, attr ? el.getAttribute(attr) : el.textContent);
        if (attr) el.setAttribute(attr, value);
        else el.textContent = value;
      }
      for (const pair of (el.getAttribute('data-i18n-attr') || '').split(',')) {
        const [name, key] = pair.split(':').map(part => part.trim());
        if (key && /^[a-z][\w.-]*$/i.test(name) && !/^(on|srcdoc$)/i.test(name))
          el.setAttribute(name, t(key, params, el.getAttribute(name)));
      }
    }
  }
  function registerDocument(doc) {
    documents.add(doc);
    applyDOM(doc);
  }
  function refresh() {
    for (const doc of documents) applyDOM(doc);
  }
  async function setLocale(value) {
    const ticket = ++revision;
    const pref = normalizeLocale(value) ?? 'auto';
    const locale = pref === 'auto' ? detectLocale(root.navigator, 'auto') : pref;
    // Settings re-reads the selected mode synchronously after committing its draft.
    preference = pref;
    try { root.localStorage?.setItem(storageKey, pref); } catch { /* Session only. */ }
    await Promise.all([load('ko'), load(locale)]);
    if (ticket !== revision) return active;
    active = locale;
    refresh();
    for (const listener of listeners) listener(active, preference);
    return active;
  }

  if (readBundle) for (const locale of SUPPORTED_LOCALES) registerBundle(locale, readBundle(locale));
  if (root.document) documents.add(root.document);
  const ready = Promise.all([load('ko'), load(active)]).then(refresh);
  return {
    SUPPORTED_LOCALES, ready,
    preloadLabels: () => Promise.all(SUPPORTED_LOCALES.map(load)),
    labels: key => SUPPORTED_LOCALES.map(locale => bundles.get(locale)?.[key]).filter(Boolean),
    detectLocale, t, registerBundle, applyDOM, registerDocument, setLocale,
    unregisterDocument: doc => documents.delete(doc),
    getLocale: () => active, getPreference: () => preference,
    getMissingKeys: () => [...missing], resetMissingKeys: () => missing.clear(),
    onChange(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    formatNumber: (value, options) => new Intl.NumberFormat(active, options).format(value),
  };
});
