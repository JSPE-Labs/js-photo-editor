(function (root) {
  'use strict';

  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };

  const el = (tag, cls = '', text = '') => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  };

  let sharedRuntime = null;
  let sharedMaskStore = null;
  let sharedHealStore = null;
  let sharedCullCache = null;
  const GPU_GUIDANCE_DISMISSED_KEY = 'jspe-gpu-guidance-dismissed';

  const editor = () => root.jspeAIEditorBridge || {
    getPhotos: () => root.samplePhotos || [],
    getSelectedPhoto: () => root.samplePhotos?.find(p => p.id === root.selectedSample?.dataset?.photoKey),
    getCatalogStore: () => root.catalogStore,
    getGallerySource: id => root.gallerySources?.get(id),
    getRawSource: id => root.rawSources?.get(id),
    isDemoMode: () => root.editorMode === 'demo',
    isExportLocked: () => Boolean(root.rawExportLock),
    selectPhoto: root.selectPhoto,
    registerDerivedPhoto: root.registerDerivedPhoto,
    addMask: root.addMask,
  };

  function getRuntime() {
    if (!sharedRuntime && root.JspeAIRuntime) {
      const demoMode = editor().isDemoMode();
      const scheduler = root.jspeExecutionCoordinator && root.ExecutionCoordinator?.createSerialSchedulerAdapter
        ? root.ExecutionCoordinator.createSerialSchedulerAdapter(root.jspeExecutionCoordinator, { owner: 'step46-ai' })
        : undefined;
      sharedRuntime = root.JspeAIRuntime.createAIRuntime({ demoMode, scheduler });
      // Register full two-track verified catalog (Low-Spec 'lite' & High-Spec 'high', zero NC/Places2 models).
      root.JspeAIModelManifest?.registerDefaultModels?.(sharedRuntime, { tier: 'all' });
    }
    if (sharedRuntime && !sharedRuntime.hasOrtLoader && root.ort?.InferenceSession?.create && root.ort.Tensor) {
      sharedRuntime.setOrtLoader(() => root.ort);
    }
    const loader = root.JspeAIOrtLoader;
    if (loader && sharedRuntime && !sharedRuntime.hasOrtLoader) {
      sharedRuntime.registerModel(loader.ASYNCIFY_WASM_MANIFEST);
      sharedRuntime.setOrtLoader(loader.createOrtLoader({ runtime: sharedRuntime }));
    }
    return sharedRuntime;
  }

  function safeGetRuntime() {
    try {
      return { runtime: getRuntime(), error: null };
    } catch (error) {
      return { runtime: null, error };
    }
  }

  function isWindowsPlatform(platformOverride) {
    if (typeof platformOverride === 'boolean') return platformOverride;
    if (typeof platformOverride === 'string') return /windows|\bwin(?:32|64)\b/i.test(platformOverride);
    const hint = globalThis.navigator?.userAgentData?.platform ||
      globalThis.navigator?.userAgent ||
      globalThis.navigator?.platform || '';
    return /windows|\bwin(?:32|64)\b/i.test(String(hint));
  }

  function formatGpuName(probe) {
    if (!probe) return t('ai.gpu.unknown', null, '알 수 없음');
    const info = probe.adapterInfo;
    const desc = String(info?.description || '').trim();
    if (desc) return desc;
    const combined = [info?.vendor, info?.architecture].map(v => String(v || '').trim()).filter(Boolean).join(' ');
    if (combined) return combined;
    if (!probe.webgpu || probe.preferredBackend === 'wasm') return 'CPU';
    return t('ai.gpu.unknown', null, '알 수 없음');
  }

  function shouldShowGpuGuidance({ probe, isWindows = isWindowsPlatform(), storage = globalThis.localStorage, forceCpu } = {}) {
    if (!probe) return false;
    if (!isWindows) return false;
    const userForcedCpu = typeof forceCpu === 'boolean'
      ? forceCpu
      : Boolean(probe.budget?.forceCpu || globalThis.v5Prefs?.webGPU === false);
    if (userForcedCpu) return false;
    try {
      if (storage?.getItem?.(GPU_GUIDANCE_DISMISSED_KEY) === '1') return false;
    } catch { /* ignore storage restrictions */ }
    const healthyDiscrete = probe.gpuClass === 'discrete' && probe.webgpu && !probe.webgpuDisabledForSession && !probe.isFallbackAdapter;
    if (healthyDiscrete) return false;
    const integratedOrFallback = probe.gpuClass === 'integrated' || Boolean(probe.isFallbackAdapter);
    const wasmFallback = !probe.webgpu || Boolean(probe.webgpuDisabledForSession) || probe.preferredBackend === 'wasm';
    return integratedOrFallback || wasmFallback;
  }

  function maybeShowGpuGuidanceBanner({ probe, isWindows = isWindowsPlatform(), storage = globalThis.localStorage, container = globalThis.document?.body } = {}) {
    if (!container || typeof globalThis.document === 'undefined') return null;
    const existing = container.querySelector?.('[data-gpu-guidance-banner]');
    if (!shouldShowGpuGuidance({ probe, isWindows, storage })) {
      existing?.remove?.();
      return null;
    }
    if (existing) existing.remove();
    const banner = el('aside', 'jspe-gpu-guidance-banner');
    banner.dataset.gpuGuidanceBanner = 'true';
    banner.setAttribute('role', 'status');
    const gpuName = formatGpuName(probe);
    const backendLabel = probe.webgpu && !probe.webgpuDisabledForSession ? 'WebGPU' : 'WASM';
    const title = el('strong', 'jspe-gpu-guidance-title', t('ai.gpu.guidance.title', { gpu: gpuName, backend: backendLabel }, '현재 활성 GPU: {gpu} ({backend})'));
    const steps = el('p', 'jspe-gpu-guidance-steps', t('ai.gpu.guidance.steps', null, '고성능 외장 GPU를 사용하려면: Windows 설정 → 시스템 → 디스플레이 → 그래픽 → Chrome → 고성능'));
    const actions = el('div', 'jspe-gpu-guidance-actions');
    const dontShowBtn = el('button', 'v5-button', t('ai.gpu.guidance.dontShowAgain', null, '다시 보지 않기'));
    dontShowBtn.type = 'button';
    dontShowBtn.dataset.gpuGuidanceDismissForever = 'true';
    dontShowBtn.addEventListener('click', () => {
      try { storage?.setItem?.(GPU_GUIDANCE_DISMISSED_KEY, '1'); } catch { /* ignore */ }
      banner.remove();
    });
    const closeBtn = el('button', 'v5-button', t('ai.common.close.label', null, '닫기'));
    closeBtn.type = 'button';
    closeBtn.dataset.gpuGuidanceClose = 'true';
    closeBtn.addEventListener('click', () => banner.remove());
    actions.append(dontShowBtn, closeBtn);
    banner.append(title, steps, actions);
    container.append(banner);
    return banner;
  }

  async function buildDiagnosticReport(runtime = safeGetRuntime().runtime) {
    const sanitize = root.JspeAIRuntime?.sanitizeDiagnosticMessage || (v => String(v || ''));
    const rtDiag = runtime?.getDiagnostics ? await runtime.getDiagnostics() : { gpu: null, ai: null };
    const ainrLast = root.jspeDiagnostics?.ainr?.lastError || null;
    return {
      app: 'jspe',
      timestamp: new Date().toISOString(),
      gpu: rtDiag.gpu,
      ai: rtDiag.ai,
      ainr: {
        lastError: ainrLast ? {
          code: String(ainrLast.code || 'WEB_NR_EXECUTION'),
          message: sanitize(ainrLast.message || ''),
          at: ainrLast.at || null,
        } : null,
      },
    };
  }

  async function copyDiagnostics(runtime) {
    const report = await buildDiagnosticReport(runtime);
    const json = JSON.stringify(report, null, 2);
    if (globalThis.navigator?.clipboard?.writeText) {
      await globalThis.navigator.clipboard.writeText(json);
    } else if (globalThis.document?.createElement) {
      const ta = globalThis.document.createElement('textarea');
      ta.value = json;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      globalThis.document.body.append(ta);
      ta.select();
      globalThis.document.execCommand?.('copy');
      ta.remove();
    }
    return json;
  }

  function createGpuStatusBar(runtime) {
    const bar = el('div', 'ai-gpu-status-bar');
    const info = el('span', 'ai-gpu-status-text', t('ai.gpu.status.checking', null, 'GPU · AI 백엔드 확인 중…'));
    const copyBtn = el('button', 'v5-button ai-copy-diagnostics', t('ai.gpu.copyDiagnostics.label', null, '진단 정보 복사'));
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', async () => {
      try {
        await copyDiagnostics(runtime);
        const orig = t('ai.gpu.copyDiagnostics.label', null, '진단 정보 복사');
        copyBtn.textContent = t('ai.gpu.copyDiagnostics.copied', null, '진단 정보 복사됨');
        setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = orig; }, 2000);
      } catch (err) {
        copyBtn.textContent = errorText(err);
      }
    });
    bar.append(info, copyBtn);
    async function refreshGpuBar() {
      if (!runtime?.detectBackend) {
        info.textContent = t('ai.gpu.status.unavailable', null, 'GPU 정보 없음 · AI 백엔드: 미연결');
        return;
      }
      try {
        const probe = await runtime.detectBackend();
        const gpuName = formatGpuName(probe);
        const backendName = probe.preferredBackend === 'webgpu' ? 'WebGPU'
          : probe.preferredBackend === 'wasm' ? 'WASM'
          : t('ai.gpu.unknown', null, '알 수 없음');
        info.textContent = t('ai.gpu.status.summary', { gpu: gpuName, backend: backendName }, 'GPU: {gpu} · AI 백엔드: {backend}');
      } catch {
        info.textContent = t('ai.gpu.status.unavailable', null, 'GPU 정보 없음 · AI 백엔드: 미연결');
      }
    }
    refreshGpuBar();
    return { bar, refresh: refreshGpuBar };
  }

  function getMaskStore() {
    if (!sharedMaskStore && root.JspeAIMask) {
      sharedMaskStore = globalThis.indexedDB
        ? root.JspeAIMask.createIndexedDbPayloadStore(editor().isDemoMode() ? root.JspeAIMask.PAYLOAD_DB_NAME + ':demo' : undefined)
        : root.JspeAIMask.createMemoryPayloadStore();
    }
    return sharedMaskStore;
  }

  function matteRefs(settings) {
    const refs = new Set();
    function visit(mask) {
      if (mask.kind === 'ai-mask') refs.add(mask.payloadRef);
      mask.children?.forEach(visit);
      mask.items?.forEach(visit);
    }
    for (const step of settings) step?.masks?.forEach(visit);
    return refs;
  }

  // Recipes contain only references. Supply the pixels separately without
  // transferring ownership of the editor's buffers to a preview worker.
  function attachMattes(message) {
    const cache = root.JspeAIMaskCache;
    if (!cache?.size) return;
    const settings = message.hybrid ? [...message.hybrid.prefix, message.hybrid.mask] : message.settings;
    if (!Array.isArray(settings)) return;
    for (const ref of matteRefs(settings)) {
      if (cache.has(ref)) (message.aiMattes ??= new Map()).set(ref, cache.get(ref));
    }
  }

  function workMatteRefs(work) {
    if (!work?.steps) return new Set();
    const masks = root.AdvancedColorEngine?.maskQueue
      ? root.AdvancedColorEngine.maskQueue(work.steps).map(entry => entry.mask)
      : [];
    const refs = matteRefs([{ masks }]);
    for (const step of work.steps) {
      if (step?.settings?.masks) {
        for (const r of matteRefs([step.settings])) refs.add(r);
      }
      if (step?.masks) {
        for (const r of matteRefs([step])) refs.add(r);
      }
    }
    return refs;
  }

  function pendingSessionOnlyRefs(work) {
    const sessionOnly = root.JspeAIMaskSessionOnly;
    if (!sessionOnly?.size || !work?.steps) return [];
    const refs = workMatteRefs(work);
    const pending = [];
    for (const ref of refs) {
      if (sessionOnly.has(ref)) pending.push(ref);
    }
    return pending;
  }

  async function ensureMattesPersisted(work, { maskStore = getMaskStore() } = {}) {
    const pending = pendingSessionOnlyRefs(work);
    if (!pending.length) return { ok: true, pendingRefs: [] };
    const cache = root.JspeAIMaskCache;
    const sessionOnly = root.JspeAIMaskSessionOnly;
    const stillPending = [];
    let lastErr = null;
    for (const ref of pending) {
      const payload = cache?.get(ref);
      if (!payload) {
        stillPending.push(ref);
        continue;
      }
      try {
        await maskStore.put(ref, payload);
        sessionOnly.delete(ref);
      } catch (err) {
        lastErr = err;
        stillPending.push(ref);
      }
    }
    return { ok: stillPending.length === 0, pendingRefs: stillPending, error: lastErr };
  }

  function restoreMattes(work) {
    if (!work?.steps) return;
    const refs = workMatteRefs(work);
    if (!refs.size) return;
    const cache = root.JspeAIMaskCache ??= new Map();
    return Promise.all([...refs].map(async ref => {
      if (cache.has(ref)) return;
      const payload = await getMaskStore().get(ref);
      if (!payload) throw Error(t('ai.mask.missing'));
      cache.set(ref, payload);
    }));
  }

  function getHealStore() {
    if (!sharedHealStore && root.JspeAIHealing) {
      sharedHealStore = globalThis.indexedDB
        ? root.JspeAIHealing.createIndexedDbPatchStore(editor().isDemoMode() ? root.JspeAIHealing.PATCH_DB_NAME + ':demo' : undefined)
        : root.JspeAIHealing.createMemoryPatchStore();
    }
    return sharedHealStore;
  }

  function getCullCache() {
    if (!sharedCullCache && root.JspeAICulling) {
      sharedCullCache = globalThis.indexedDB
        ? root.JspeAICulling.createIndexedDbResultCache(editor().isDemoMode() ? root.JspeAICulling.CACHE_DB_NAME + ':demo' : undefined)
        : root.JspeAICulling.createMemoryResultCache();
    }
    return sharedCullCache;
  }

  function makeDialog(cls, titleText) {
    const d = document.createElement('dialog');
    d.className = 'v5-dialog ' + cls;
    d.setAttribute('aria-label', titleText);
    d.addEventListener('click', event => {
      if (event.target !== d) return;
      const r = d.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) d.close();
    });
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    return d;
  }

  async function extractImageRgba(srcUrl, maxEdge = 320) {
    if (!srcUrl) return null;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error(t('ai.workspace.decodeFailed.error', null, '이미지를 읽지 못했습니다.')));
      img.src = srcUrl;
    });
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    const scale = Math.min(1, maxEdge / Math.max(natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h);
    return { rgba: data.data, width: w, height: h, naturalWidth: natW, naturalHeight: natH };
  }

  const missing = () => t('ai.workspace.missing');
  const locked = () => t('ai.workspace.locked');
  const cancelled = err => err?.code === 'AI_ABORTED' || err?.name === 'AbortError';
  const errorText = err => cancelled(err) ? t('ai.runtime.aborted.error') : err?.message || String(err);

  const hostProbes = new WeakMap();
  async function discoverHost(runtime) {
    const ready = async options => {
      try {
        const host = await root.JspeAIOrtLoader.probeModelHost(options);
        return host.available && host.ortWasmAvailable;
      } catch { return false; }
    };
    if (await ready()) {
      runtime.setModelHostAvailable(true);
      return;
    }
    const baseUrl = root.JSPE_AI_REMOTE_BASE_URL;
    if (baseUrl && await ready({ baseUrl })) runtime.setDownloadBaseUrl(baseUrl);
  }

  function reportProgress(status, event) {
    const mib = bytes => (bytes / 1048576).toFixed(1);
    const { phase, modelId, backend } = event;
    let text;
    switch (phase) {
      case 'download':
        text = t('ai.progress.download') + ' ' + Math.floor(event.value * 100) + '% · ' +
          mib(event.loadedBytes) + '/' + mib(event.totalBytes) + ' MiB';
        break;
      case 'cache-verify': text = t('ai.progress.verify'); break;
      case 'session-init': text = t('ai.progress.init') + ' · ' + (backend === 'webgpu' ? 'WebGPU' : 'WASM'); break;
      case 'inference': text = t('ai.workspace.running'); break;
      case 'upscale-tiles': text = t('ai.progress.tiles') + ' ' + event.completedTiles + '/' + event.totalTiles; break;
      case 'upscale-fallback': text = t('ai.upscale.wasmFallback.status', null, 'WebGPU 오류로 WASM(FP32) 업스케일로 자동 전환했습니다.'); break;
      case 'heal-denoise': text = t('ai.progress.steps') + ' ' + event.step + '/' + event.totalSteps; break;
      case 'heal-fallback': text = t('ai.heal.fallbackNotice.status', null, 'WebGPU AI 힐링 대신 오프라인 구조 패치로 자동 전환했습니다.'); break;
      default: return;
    }
    status.textContent = modelId ? text + ' · ' + modelId : text;
  }

  async function modelsAvailable(runtime, ids) {
    if (!runtime?.hasOrtLoader || !ids.length) return false;
    if (!runtime.hasModelHost && root.JspeAIOrtLoader) {
      if (!hostProbes.has(runtime)) {
        hostProbes.set(runtime, discoverHost(runtime).finally(() => hostProbes.delete(runtime)));
      }
      await hostProbes.get(runtime);
    }
    const probe = await runtime.detectBackend();
    for (const id of ids) {
      if (!id || !runtime.getManifest(id).executionProviders.some(ep => probe[ep])) return false;
      if (!runtime.hasModelHost && !await runtime.isModelCached(id)) return false;
    }
    return true;
  }

  function thumbnail(photo) {
    const bridge = editor();
    const source = bridge.getThumbnail?.(photo.id) || bridge.getRawSource(photo.id)?.jpegURL ||
      bridge.getGallerySource(photo.id)?.url || photo.thumbnail || photo.url;
    return source?.startsWith('data:image/svg') ? null : source;
  }

  /**
   * M1: Non-destructive AI Culling dialog (blur/focus, blink, exposure, burst clustering).
   */
  function openCullingDialog(opener) {
    const Cull = root.JspeAICulling;
    if (!Cull) return;
    const dialog = makeDialog('ai-cull-dialog', t('ai.cull.heading', null, 'AI 선별'));
    const header = el('header', 'ai-dialog-header');
    header.append(el('h2', '', t('ai.cull.heading', null, 'AI 선별')));
    const closeBtn = el('button', 'v5-button', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', t('ai.common.close.aria', null, '닫기'));
    closeBtn.addEventListener('click', () => dialog.close());
    header.append(closeBtn);

    const intro = el('p', 'tool-note', t('ai.cull.note', null, '분석은 이 기기에서만 실행되며 기존 채택/제외/별점을 자동으로 바꾸지 않습니다.'));
    const controls = el('div', 'ai-cull-controls');

    const blurLabel = el('label', '', t('ai.cull.blurThreshold.label', null, '선명도 기준'));
    const blurRange = document.createElement('input');
    blurRange.type = 'range'; blurRange.min = '10'; blurRange.max = '75'; blurRange.value = '32';
    blurLabel.append(blurRange);

    const simLabel = el('label', '', t('ai.cull.similarity.label', null, '연사 유사도'));
    const simRange = document.createElement('input');
    simRange.type = 'range'; simRange.min = '70'; simRange.max = '98'; simRange.value = '86';
    simLabel.append(simRange);

    const runBtn = el('button', 'v5-button', t('ai.cull.analyze.label', null, '분석 실행'));
    runBtn.type = 'button';
    const cancelBtn = el('button', 'v5-button', t('ai.common.cancel.label', null, '취소'));
    cancelBtn.type = 'button'; cancelBtn.disabled = true;
    controls.append(blurLabel, simLabel, runBtn, cancelBtn);

    const status = el('p', 'ai-status', t('ai.cull.ready.status', null, '분석할 준비가 되었습니다.'));
    status.setAttribute('role', 'status');

    const resultsHost = el('div', 'ai-cull-results');
    const footer = el('footer', 'ai-dialog-footer');
    const applyPassBtn = el('button', 'v5-button', t('ai.cull.applyPass.label', null, '추천 채택(P) 적용'));
    applyPassBtn.type = 'button'; applyPassBtn.disabled = true;
    const applyRejectBtn = el('button', 'v5-button', t('ai.cull.applyReject.label', null, '제외(X) 제안 적용'));
    applyRejectBtn.type = 'button'; applyRejectBtn.disabled = true;
    const undoBtn = el('button', 'v5-button', t('ai.cull.undo.label', null, '적용 되돌리기'));
    undoBtn.type = 'button'; undoBtn.disabled = true;
    footer.append(applyPassBtn, applyRejectBtn, undoBtn);

    const availability = el('p', 'ai-status');
    const { runtime: initialRuntime, error: runtimeInitError } = safeGetRuntime();
    const gpuBar = createGpuStatusBar(initialRuntime);
    async function cullingOptions() {
      const { runtime: aiRuntime, error } = safeGetRuntime();
      if (error) throw error;
      const embedding = aiRuntime?.hasOrtLoader
        ? await aiRuntime.selectModelId({featureId:'JSPE-F066', role:'burst-embedding'}) : null;
      const useModels = await modelsAvailable(aiRuntime, ['yunet-2023mar-v1','mediapipe-facemesh-v1',embedding]);
      availability.textContent = useModels ? embedding : missing() + ' ' + t('ai.cull.offline');
      gpuBar.refresh();
      return { aiRuntime, useModels, models: { embedding } };
    }
    if (runtimeInitError) {
      availability.textContent = errorText(runtimeInitError);
    } else {
      cullingOptions().catch(err => { availability.textContent = errorText(err); });
    }
    dialog.append(header, intro, gpuBar.bar, availability, controls, status, resultsHost, footer);
    dialog.addEventListener('close', () => {
      activeAbort?.abort();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    });

    let activeAbort = null;
    let analyzedItems = [];
    let currentGroups = [];
    let lastProposal = null;

    function reasonText(code) {
      switch (code) {
        case 'sharp': return t('ai.cull.reason.sharp', null, '초점 양호');
        case 'blur-suspected': return t('ai.cull.reason.blur', null, '흔들림 의심');
        case 'blink-suspected': return t('ai.cull.reason.blink', null, '눈감음 의심');
        case 'eyes-open': return t('ai.cull.reason.eyesOpen', null, '눈 뜸');
        case 'underexposed': return t('ai.cull.reason.underexposed', null, '노출 부족');
        case 'overexposed': return t('ai.cull.reason.overexposed', null, '노출 과다');
        case 'high-clip': return t('ai.cull.reason.highClip', null, '명부·암부 손실');
        default: return code;
      }
    }

    function renderGroups() {
      resultsHost.replaceChildren();
      if (!analyzedItems.length) return;
      currentGroups = Cull.clusterBursts(analyzedItems, {
        maxTimeDeltaSec: 3.0,
        minSimilarity: Number(simRange.value) / 100,
        blurThreshold: Number(blurRange.value),
      });
      for (const group of currentGroups) {
        const card = el('article', 'ai-cull-group');
        const head = el('div', 'ai-cull-group-head');
        const label = group.isBurst
          ? t('ai.cull.burstHeading.label', { count: group.count }, '연사 그룹 · {count}장')
          : t('ai.cull.singleHeading.label', null, '단독 사진');
        head.append(el('strong', '', label));
        if (group.compareIds.length >= 2 && editor().compare) {
          const cmpBtn = el('button', 'v5-button', t('ai.cull.compare.label', null, '다중 비교'));
          cmpBtn.type = 'button';
          cmpBtn.addEventListener('click', () => {
            dialog.close();
            editor().compare(group.compareIds);
          });
          head.append(cmpBtn);
        }
        card.append(head);
        for (const m of group.members) {
          const row = el('div', 'ai-cull-row');
          const badge = m.isBestPick ? t('ai.cull.bestPick.badge', null, '추천') : '';
          const reasons = m.reasons.map(reasonText).join(', ');
          const name = el('button', 'ai-cull-name v5-button', m.filename + (badge ? ' · ' + badge : ''));
          name.type = 'button';
          name.onclick = () => { dialog.close(); editor().selectPhoto?.(m.photoId); };
          row.append(name,
            el('span', 'ai-cull-score', t('ai.cull.score.value', { score: m.qualityScore }, '{score}점')),
            el('span', 'ai-cull-reasons', reasons || t('ai.cull.reason.normal', null, '보통'))
          );
          card.append(row);
        }
        resultsHost.append(card);
      }
      applyPassBtn.disabled = false;
      applyRejectBtn.disabled = false;
    }

    blurRange.addEventListener('input', renderGroups);
    simRange.addEventListener('input', renderGroups);

    async function applyProposal(mode) {
      const undo = mode === 'undo';
      const bridge = editor();
      footer.inert = true;
      try {
        if (bridge.isExportLocked()) throw Error(locked());
        const getMark = id => bridge.getMark?.(id) || bridge.getCatalogStore()?.get?.(id);
        const proposal = undo ? lastProposal : Cull.buildMarkingProposal(currentGroups, getMark, { mode });
        if (!proposal?.changes.length) {
          status.textContent = t('ai.cull.noChanges.status');
          return;
        }
        if (bridge.patchMarks) await bridge.patchMarks(proposal.changes, undo);
        else await proposal[undo ? 'undo' : 'apply']((id, patch) => bridge.getCatalogStore().patch(id, patch));
        lastProposal = undo ? null : proposal;
        undoBtn.disabled = undo;
        status.textContent = undo ? t('ai.cull.undone.status') : t('ai.cull.applied.status', { count: proposal.changes.length });
      } catch (err) {
        status.textContent = errorText(err);
      } finally {
        footer.inert = false;
      }
    }

    applyPassBtn.addEventListener('click', () => applyProposal('pass'));
    applyRejectBtn.addEventListener('click', () => applyProposal('reject'));
    undoBtn.addEventListener('click', () => applyProposal('undo'));

    cancelBtn.addEventListener('click', () => activeAbort?.abort());

    runBtn.addEventListener('click', async () => {
      const photos = editor().getCullingPhotos?.() || editor().getPhotos();
      if (editor().isExportLocked()) { status.textContent = locked(); return; }
      if (!photos.length) {
        status.textContent = t('ai.cull.empty.status', null, '분석할 사진이 없습니다.');
        return;
      }
      activeAbort = new AbortController();
      runBtn.disabled = true;
      cancelBtn.disabled = false;
      analyzedItems = [];
      currentGroups = [];
      resultsHost.replaceChildren();
      applyPassBtn.disabled = applyRejectBtn.disabled = true;
      try {
        const cache = getCullCache();
        const options = await cullingOptions();
        let consecutiveFailures = 0;
        let lastModelFailure = null;
        for (let i = 0; i < photos.length; i++) {
          if (activeAbort.signal.aborted) break;
          const p = photos[i];
          const src = thumbnail(p);
          status.textContent = t('ai.cull.progress.status', { done: i + 1, total: photos.length }, '분석 중… {done}/{total}');
          try {
            const img = await extractImageRgba(src, 256);
            if (!img) continue;
            const res = await Cull.analyzeFrame({
              ...options,
              onProgress: event => reportProgress(status, event),
              photoId: p.id,
              photoFingerprint: `${p.id}:${options.useModels ? options.models.embedding : "basic"}:${await options.aiRuntime.sha256Hex(img.rgba)}`,
              rgba: img.rgba,
              width: img.width,
              height: img.height,
              captureTimeMs: Number.isFinite(p.captureTimeMs) ? p.captureTimeMs : null,
              resultCache: cache,
              signal: activeAbort.signal,
            });
            if (options.useModels && res.modelError) {
              consecutiveFailures++;
              lastModelFailure = res.modelError;
              if (i === 0 || consecutiveFailures >= 2) {
                throw Object.assign(new Error(res.modelError.message), { code: res.modelError.code });
              }
            } else {
              consecutiveFailures = 0;
            }
            analyzedItems.push({ ...res, filename: p.filename || p.id });
          } catch (err) {
            if (cancelled(err)) throw err;
            consecutiveFailures++;
            lastModelFailure = { code: err?.code || 'AI_CULL_FAILED', message: errorText(err) };
            // Never silently swallow initial or repeated inference failures across all photos.
            if (photos.length === 1 || i === 0 || consecutiveFailures >= 2) throw err;
          }
          await root.JspeAIRuntime?.yieldToUi?.();
        }
        if (activeAbort.signal.aborted) {
          status.textContent = t('ai.cull.cancelled.status', null, '분석을 취소했습니다.');
        } else {
          status.textContent = t('ai.cull.done.status', { count: analyzedItems.length }, '분석 완료 · {count}장');
          const skipped = photos.length - analyzedItems.length;
          if (skipped) status.textContent += ' · ' + t('ai.cull.skipped.status', {count:skipped});
          if (lastModelFailure && !analyzedItems.length) status.textContent = lastModelFailure.message;
          renderGroups();
        }
      } catch (err) {
        status.textContent = errorText(err);
      } finally {
        gpuBar.refresh();
        runBtn.disabled = false;
        cancelBtn.disabled = true;
        activeAbort = null;
      }
    });

    dialog.showModal();
    runBtn.focus({ preventScroll: true });
  }

  function makeTierSelector(onChange) {
    const runtime = getRuntime();
    const wrap = el('label', 'ai-tier-selector', t('ai.tier.selector.label', null, 'AI 성능 트랙'));
    const select = document.createElement('select');
    select.setAttribute('aria-label', t('ai.tier.selector.aria', null, 'AI 성능 트랙 선택'));
    select.add(new Option(t('ai.tier.auto.label', null, '자동 (하드웨어 감지)'), 'auto'));
    select.add(new Option(t('ai.tier.lite.label', null, '저사양 (경량)'), 'lite'));
    select.add(new Option(t('ai.tier.high.label', null, '고사양 (고품질)'), 'high'));
    select.value = runtime?.getQualityTier?.() || 'auto';
    select.addEventListener('change', () => {
      runtime?.setQualityTier?.(select.value);
      onChange?.(select.value);
    });
    wrap.append(select);
    return { wrap, select };
  }

  function linearPixels(rgba) {
    return Float32Array.from(rgba, (value, i) => {
      const v = value / 255;
      return i % 4 === 3 ? v : v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
  }

  function encodePixels(linear) {
    return Uint8ClampedArray.from(linear, (v, i) => 255 * (i % 4 === 3 ? v :
      v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  }

  async function saveCopy(canvas, photo, suffix, guard) {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw Error(t('ai.workspace.decodeFailed.error'));
    guard();
    const name = photo.filename.replace(/\.[^.]+$/, '') + '-' + suffix + '.png';
    await editor().registerDerivedPhoto(new File([blob], name, { type: blob.type }));
  }

  // Only the spot ROI needs linear float buffers. Keep the rest of the raster unchanged.
  async function heal(img, point, options, steps, guard) {
    const H = root.JspeAIHealing;
    const strokes = [{ size: 0.05, points: [point] }];
    const roi = H.computeSpotRoi(strokes);
    const canvas = el('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.putImageData(new ImageData(img.rgba, img.width, img.height), 0, 0);
    const x = Math.floor(roi.x * img.width), y = Math.floor(roi.y * img.height);
    const w = Math.ceil((roi.x + roi.w) * img.width) - x;
    const h = Math.ceil((roi.y + roi.h) * img.height) - y;
    const area = ctx.getImageData(x, y, w, h);
    const { patchLinear } = await H.generateHealingPatch({
      ...options, strokes, roi, steps, patchWidth: w, patchHeight: h,
      roiRgbaLinear: linearPixels(area.data), patchStore: getHealStore(),
      sourceFingerprint: await options.aiRuntime.sha256Hex(img.rgba),
    });
    guard();
    ctx.putImageData(new ImageData(encodePixels(patchLinear), w, h), x, y);
    return canvas;
  }

  function openPhotoDialog(kind, opener, aiKind, parentId, mode) {
    const bridge = editor();
    const photo = bridge.getSelectedPhoto();
    const sample = bridge.getSelectedSample?.();
    const work = photo && bridge.getWork?.();
    const { runtime: aiRuntime, error: runtimeInitError } = safeGetRuntime();
    const raw = photo && bridge.getRawSource(photo.id);
    const source = photo && (raw ? thumbnail(photo) : bridge.getGallerySource(photo.id)?.url || photo.url);
    const mask = kind === 'mask', healing = kind === 'heal';
    const title = mask ? t('ai.mask.heading') : healing ? t('ai.heal.heading') : t('ai.upscale.heading');
    const dialog = makeDialog('ai-' + kind + '-dialog', title);
    const header = el('header', 'ai-dialog-header');
    const close = el('button', 'v5-button', '×');
    close.type = 'button';
    close.setAttribute('aria-label', t('ai.common.close.aria'));
    close.onclick = () => dialog.close();
    header.append(el('h2', '', title), close);
    const status = el('p', 'ai-status');
    status.setAttribute('role', 'status');
    const gpuBar = createGpuStatusBar(aiRuntime);
    const controls = el('div', 'ai-upscale-controls');
    const tier = makeTierSelector(refresh);
    controls.append(tier.wrap);
    const run = el('button', 'v5-button ai-run', mask ? t('ai.workspace.createMask') : t('ai.workspace.derived'));
    run.type = 'button';
    const done = el('button', 'v5-button', t('ai.common.close.label'));
    done.type = 'button';
    done.onclick = () => dialog.close();
    const footer = el('footer', 'ai-dialog-footer');
    footer.append(run, done);
    const controller = new AbortController();
    const { signal } = controller;
    dialog.addEventListener('close', () => {
      controller.abort();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    });
    dialog.append(header, el('strong', '', photo?.filename || ''), gpuBar.bar);
    if (!mask) dialog.append(el('p', 'tool-note', healing ? t('ai.heal.note') : t('ai.upscale.note')));
    const choice = el('select');
    const blend = el('input');
    let point = null;
    let previewLoading = false;
    if (mask) {
      choice.setAttribute('aria-label', title);
      choice.add(new Option(t('mask.default.subject'), 'subject'));
      choice.add(new Option(t('mask.default.person'), 'person'));
      choice.add(new Option(t('mask.default.depth'), 'depth'));
      choice.value = aiKind;
      controls.append(choice);
    } else if (healing) {
      choice.setAttribute('aria-label', t('ai.heal.steps.aria'));
      choice.add(new Option(t('ai.heal.stepsFast.label'), '10'));
      choice.add(new Option(t('ai.heal.stepsHigh.label'), '20'));
      const label = el('label', '', t('ai.heal.steps.label'));
      label.append(choice);
      controls.append(label);
      if (raw ? bridge.renderCurrentSceneRgba : source && !source.startsWith('data:image/svg')) {
        const target = el('button', 'ai-heal-target');
        target.type = 'button';
        target.disabled = Boolean(raw);
        const image = el('img');
        image.alt = t('ai.heal.note');
        if (raw) {
          previewLoading = true;
          status.textContent = t('ai.heal.preparingPreview.status', null, '편집 프리뷰 준비 중…');
          bridge.renderCurrentSceneRgba(1024, { signal }).then(({ width, height, rgba }) => {
            guard();
            const preview = el('canvas');
            preview.width = width;
            preview.height = height;
            preview.getContext('2d').putImageData(new ImageData(rgba, width, height), 0, 0);
            image.onload = () => {
              previewLoading = false;
              target.disabled = false;
              refresh();
            };
            image.src = preview.toDataURL();
          }).catch(err => {
            previewLoading = false;
            if (!signal.aborted) status.textContent = errorText(err);
          });
        } else image.src = source;
        const marker = el('i');
        marker.hidden = true;
        target.append(image, marker);
        target.onclick = event => {
          const r = image.getBoundingClientRect();
          point = event.detail ? { x: (event.clientX - r.x) / r.width, y: (event.clientY - r.y) / r.height } : {x:0.5,y:0.5};
          marker.hidden = false;
          marker.style.left = point.x * 100 + '%';
          marker.style.top = point.y * 100 + '%';
          refresh();
        };
        controls.append(target);
      }
    } else {
      choice.setAttribute('aria-label', t('ai.upscale.scale.aria'));
      choice.add(new Option(t('ai.upscale.scale2x.label'), '2'));
      choice.add(new Option(t('ai.upscale.scale4x.label'), '4'));
      const label = el('label', '', t('ai.upscale.blend.label'));
      blend.type = 'range'; blend.min = '0'; blend.max = '100'; blend.value = '90';
      blend.oninput = () => {
        label.firstChild.data = t('ai.upscale.blendDynamic.label', { percent: blend.value });
      };
      label.append(blend);
      controls.append(choice, label);
    }
    choice.onchange = refresh;
    dialog.append(controls, status, footer);
    let revision = 0, plan = null;
    function guard() {
      signal.throwIfAborted();
      if (!dialog.open || bridge.isExportLocked() || photo !== bridge.getSelectedPhoto() ||
          sample !== bridge.getSelectedSample?.() || work !== bridge.getWork?.()) throw Error(locked());
    }
    async function prepare() {
      if (runtimeInitError) throw runtimeInitError;
      if (!photo) throw Error(t('ai.workspace.noPhoto'));
      guard();
      if (raw ? !bridge.renderCurrentSceneRgba : !source || source.startsWith('data:image/svg')) throw Error(t('ai.workspace.raster'));
      if (!aiRuntime) throw Error(t('ai.cache.unavailable.status'));
      const probe = aiRuntime.hasOrtLoader ? await aiRuntime.detectBackend({ signal }) : { webgpu: false, shaderF16: false, preferredBackend: 'wasm' };
      const effective = aiRuntime.hasOrtLoader ? await aiRuntime.resolveEffectiveTier() : 'lite';
      const options = { aiRuntime, signal, tier: effective, onProgress: event => reportProgress(status, event) };
      const model = (featureId, role) => root.JspeAIModelManifest.selectModelId({
        featureId, role, tier: effective, backend: probe.preferredBackend, shaderF16: probe.shaderF16,
      });
      if (healing) {
        const high = effective === 'high' && probe.webgpu && !aiRuntime.webgpuDisabledForSession && await modelsAvailable(aiRuntime,
          ['healing','healing-vae-encoder','healing-vae-decoder'].map(role => root.JspeAIModelManifest.selectModelId({ featureId: 'JSPE-F052', role, tier: 'high', backend: 'webgpu' })));
        choice.disabled = !high;
        const text = high ? t('ai.heal.highReady.status', { steps: choice.value })
          : (!probe.webgpu || aiRuntime.webgpuDisabledForSession)
            ? t('ai.heal.fallbackNotice.status', null, 'WebGPU AI 힐링 대신 오프라인 구조 패치로 자동 전환했습니다.')
            : tier.select.value === 'lite' ? t('ai.heal.ready.status') : missing() + ' ' + t('ai.heal.autoReady.status');
        return { text, options: { ...options, mode: high ? 'ai-inpaint' : 'structure-patch' } };
      }
      if (mask) {
        const ids = [model('JSPE-F021', choice.value + '-mask')];
        if (choice.value === 'person' && effective === 'high') ids.push(model('JSPE-F021','person-edge-mask'));
        if (!await modelsAvailable(aiRuntime, ids)) throw Error(missing());
        if (bridge.canEditMasks?.() === false) throw Error(t('mask.edit.unsupported'));
        return { text: ids.join(' + '), options: { ...options, aiKind: choice.value } };
      }
      const scale = Number(choice.value);
      const Up = root.JspeAIUpscale;
      const size = raw && bridge.currentSceneSize?.();
      const check = Up.checkUpscaleLimits(size?.width || photo.originalWidth || photo.width,
        size?.height || photo.originalHeight || photo.height, scale);
      if (!check.ok) {
        const hint = check.suggestion === 'use-2x' ? t('ai.upscale.suggest2x.hint') : t('ai.upscale.suggestCrop.hint');
        throw Error(t('ai.upscale.preflightBlocked.status', { w: check.outWidth, h: check.outHeight, hint }));
      }
      const backend = aiRuntime.hasOrtLoader ? probe.preferredBackend : 'wasm';
      const profile = Up.getUpscaleTierProfile(effective, scale, backend, { shaderF16: probe.shaderF16 });
      const text = t('ai.upscale.preflightOk.status', { w: check.outWidth, h: check.outHeight, model: profile.modelId });
      if (!await modelsAvailable(aiRuntime, [profile.modelId])) throw Error(text + ' · ' + missing());
      return { text, options: { ...options, ...profile, scale } };
    }
    async function refresh() {
      const token = ++revision;
      run.disabled = true;
      plan = null;
      try {
        const result = await prepare();
        if (token !== revision) return;
        plan = result.options;
        if (!previewLoading) status.textContent = result.text;
        gpuBar.refresh();
        run.disabled = healing && (!point || previewLoading);
      } catch (err) {
        if (token === revision) status.textContent = errorText(err);
      }
    }
    run.onclick = async () => {
      if (!plan) return;
      controls.inert = run.disabled = true;
      status.textContent = t('ai.workspace.running');
      try {
        guard();
        const edge = mask ? 1024 : Infinity;
        const img = raw ? await bridge.renderCurrentSceneRgba(edge, { signal, uncropped: mask }) : await extractImageRgba(source, edge);
        guard();
        if (mask) {
          const result = await root.JspeAIMask.generateAiMask({
            ...plan, ...img, sourceHash: await aiRuntime.sha256Hex(img.rgba), payloadStore: getMaskStore(),
          });
          guard();
          bridge.addMask(result.mask, result.payload, parentId, mode, {
            persisted: result.persisted !== false,
            storageReason: result.storageReason || null,
          });
        } else if (healing) {
          const canvas = await heal(img, point, plan, Number(choice.value), guard);
          await saveCopy(canvas, photo, 'heal', guard);
        } else {
          const out = await root.JspeAIUpscale.upscaleFrameLinear({
            ...plan, width: img.width, height: img.height, rgbaLinear: linearPixels(img.rgba), blend: Number(blend.value) / 100,
          });
          guard();
          const canvas = el('canvas');
          canvas.width = out.width;
          canvas.height = out.height;
          canvas.getContext('2d').putImageData(new ImageData(encodePixels(out.rgbaLinear), out.width, out.height), 0, 0);
          await saveCopy(canvas, photo, plan.scale + 'x', guard);
        }
        dialog.close();
      } catch (err) {
        status.textContent = errorText(err);
        gpuBar.refresh();
        controls.inert = run.disabled = false;
      }
    };
    dialog.showModal();
    if (healing) root.dispatchEvent?.(new CustomEvent('jspe:ai-heal-triggered', { detail: { phase: 'opened', photoId: photo?.id || null } }));
    if (mask) root.dispatchEvent?.(new CustomEvent('jspe:ai-mask-triggered', { detail: { phase: 'opened', aiKind: choice.value, photoId: photo?.id || null } }));
    refresh();
  }

  const openHealingDialog = opener => openPhotoDialog('heal', opener);
  const openUpscaleDialog = opener => openPhotoDialog('upscale', opener);
  const openMaskNotice = (aiKind, opener, parentId, mode) => openPhotoDialog('mask', opener, aiKind, parentId, mode);

  /**
   * Settings -> Performance · AI · Two-Track Tier & Cache management panel.
   */
  function mountSettingsCachePanel(container) {
    if (!container || container.querySelector('.ai-model-cache-group')) return;
    const group = el('div', 'settings-group ai-model-cache-group');
    group.append(el('h4', '', t('ai.cache.heading', null, '온디바이스 AI 트랙 및 모델 캐시')));
    const { runtime: initialRuntime } = safeGetRuntime();
    const gpuBar = createGpuStatusBar(initialRuntime);
    const tierNote = el('p', 'tool-note', t('ai.tier.note', null, '저사양(~45 MiB, 경량)과 고사양(24MP·ΔVRAM<1GiB 검증: DINOv2-Base Q4 · ISNet 1024² · DA3 Q4 700² · Moebius Q4 · SPAN 2× LDL) 트랙을 전환할 수 있습니다.'));
    const tierUi = makeTierSelector(() => refresh());
    const summary = el('p', 'tool-note', t('ai.cache.loading.status', null, '캐시 용량 확인 중…'));
    const list = el('div', 'ai-cache-list');
    const clearBtn = el('button', 'v5-button', t('ai.cache.clearAll.label', null, 'AI 모델 캐시 전체 삭제'));
    clearBtn.type = 'button';

    async function refresh() {
      try {
        const { runtime, error } = safeGetRuntime();
        if (error) { summary.textContent = errorText(error); return; }
        if (!runtime) {
          summary.textContent = t('ai.cache.unavailable.status', null, 'AI 런타임이 로드되지 않았습니다.');
          return;
        }
        gpuBar.refresh();
        const usage = await runtime.getCacheUsage();
        summary.textContent = t('ai.cache.summary.status', {
          count: usage.count,
          size: runtime.formatBytes(usage.totalBytes),
        }, '저장된 모델 {count}개 · {size} (jspe-ai-models-v1)');
        list.replaceChildren();
        for (const m of usage.models) {
          const row = el('div', 'ai-cache-row');
          row.append(el('span', '', `${m.modelId} (${runtime.formatBytes(m.bytes)})`));
          const del = el('button', 'v5-button', t('ai.cache.delete.label', null, '삭제'));
          del.type = 'button';
          del.addEventListener('click', async () => {
            try { await runtime.deleteCachedModel(m.modelId); } catch (err) { summary.textContent = errorText(err); return; }
            await refresh();
          });
          row.append(del);
          list.append(row);
        }
        clearBtn.disabled = usage.count === 0;
      } catch (err) {
        summary.textContent = err.message;
      }
    }

    clearBtn.addEventListener('click', async () => {
      const { runtime } = safeGetRuntime();
      if (!runtime) return;
      try { await runtime.clearAllCachedModels(); } catch (err) { summary.textContent = errorText(err); return; }
      await refresh();
    });

    group.append(gpuBar.bar, tierNote, tierUi.wrap, summary, list, clearBtn);
    container.append(group);
    safeGetRuntime().runtime?.onChange(event => {
      if (event.type === 'quality-tier-changed') tierUi.select.value = event.tier;
      if (event.type === 'webgpu-disabled') gpuBar.refresh();
      if (['model-cached', 'model-deleted', 'model-cache-purged', 'cache-cleared'].includes(event.type)) refresh();
    });
    refresh();
  }

  function initGpuGuidanceOnStartup() {
    if (typeof globalThis.document === 'undefined') return;
    const run = async () => {
      const { runtime } = safeGetRuntime();
      if (!runtime?.detectBackend) return;
      try {
        const probe = await runtime.detectBackend();
        maybeShowGpuGuidanceBanner({ probe });
        runtime.onChange(event => {
          if (event.type === 'webgpu-disabled') {
            runtime.detectBackend({ refresh: true }).then(nextProbe => maybeShowGpuGuidanceBanner({ probe: nextProbe })).catch(() => {});
          }
        });
      } catch { /* Non-blocking startup probe. */ }
    };
    if (globalThis.document.readyState === 'loading') {
      globalThis.document.addEventListener('DOMContentLoaded', () => setTimeout(run, 300), { once: true });
    } else {
      setTimeout(run, 300);
    }
  }
  initGpuGuidanceOnStartup();

  root.JspeAIWorkspaceUI = Object.freeze({
    GPU_GUIDANCE_DISMISSED_KEY,
    getRuntime,
    getMaskStore,
    attachMattes,
    restoreMattes,
    workMatteRefs,
    pendingSessionOnlyRefs,
    ensureMattesPersisted,
    getHealStore,
    getCullCache,
    openCullingDialog,
    openHealingDialog,
    openUpscaleDialog,
    openMaskNotice,
    mountSettingsCachePanel,
    shouldShowGpuGuidance,
    maybeShowGpuGuidanceBanner,
    buildDiagnosticReport,
    copyDiagnostics,
  });
})(globalThis);
