(function(root) {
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

  const T = root.StyleTransfer;
  const percent = (n, digits = 0) => (n > 0 ? '+' : '') + (100*n).toFixed(digits) + '%';

  function create({target, apply}) {
    const dialog = document.createElement('dialog');
    dialog.className = 'style-transfer';
    dialog.setAttribute('aria-labelledby', 'style-transfer-title');
    const refreshLabels = localized(dialog)`
      <header><h2 id="style-transfer-title">${() => t('style.dialog.heading', null, '레퍼런스 스타일 가져오기')}</h2>
        <button type="button" aria-label="${() => t('style.close.aria', null, '닫기')}" data-close>×</button></header>
      <input type="file" hidden accept="image/*,video/mp4,video/webm,video/quicktime">
      <button type="button" class="style-drop">
        <canvas hidden></canvas>
        <span><strong>${() => t('style.drop.label', null, '영상·이미지 선택')}</strong><small>${() => t('style.drop.hint', null, '또는 파일을 여기에 놓으세요')}</small><span class="style-frames" hidden></span></span>
      </button>
      <section class="style-demo-refs" hidden>
        <h3>${() => t('style.demoRefs.heading', null, '데모 사진에서 레퍼런스 선택')}</h3>
        <div class="style-demo-refs-grid"></div>
      </section>
      <section class="style-profile" hidden>
        <div class="style-graph"><h3>${() => t('style.curve.heading', null, '톤 커브')}</h3>
          <svg viewBox="-3 -3 206 126" role="img" aria-label="${() => t('style.curve.aria', null, '원본 대비 적용 강도별 톤 커브')}">
            <path stroke="#404349" fill="none" d="M0 0H200V120H0Z M0 30H200 M0 60H200 M0 90H200 M50 0V120 M100 0V120 M150 0V120"/>
            <path stroke="#838891" stroke-dasharray="4 4" d="M0 120L200 0"/>
            <path class="style-curve" stroke="#94d6ff" fill="none" stroke-width="2.4"/>
          </svg>
        </div>
        <div class="style-tints"><h3>${() => t('style.tints.heading', null, '색조')} <small>${() => t('style.tints.hint', null, '색상각 · 채도')}</small></h3></div>
        <div class="style-metrics"></div>
      </section>
      <label class="style-amount">${() => t('style.amount.label', null, '적용 강도')} <input type="range" min="0" max="100" value="80"><output>80%</output></label>
      <p role="status"></p>
      <footer>
        <button type="button" data-action="recipe">${() => t('style.recipe.initial', null, '보정값으로 적용')}</button>
        <button type="button" data-action="lut">${() => t('style.lut.apply', null, 'LUT로 적용')}</button>
        <button type="button" data-action="save">${() => t('style.lut.save', null, 'LUT 저장 (.cube)')}</button>
      </footer>`;
    document.body.append(dialog);
    const q = selector => dialog.querySelector(selector);
    const file = q('[type=file]'), drop = q('.style-drop'), canvas = q('canvas');
    const demoRefsSection = q('.style-demo-refs'), demoRefsGrid = q('.style-demo-refs-grid');
    const slider = q('[type=range]'), status = q('[role=status]'), card = q('.style-profile');
    const actions = dialog.querySelectorAll('[data-action]');
    let reference, selection, job, demoRefReqId = 0;
    function demoRefUrl(rawPath) {
      if (!rawPath) return '';
      if (/^(?:https?:|data:|blob:|\/editor\/)/.test(rawPath)) return rawPath;
      if (root.location?.pathname?.startsWith('/editor/') && rawPath.startsWith('/raw-samples/')) return '/editor' + rawPath;
      return rawPath;
    }
    function pickDemoPhotos() {
      if (root.editorMode === 'work') return [];
      const source = (root.demoAssets?.initialPhotos?.length ? root.demoAssets.initialPhotos : root.PhotoSamples) || [];
      const valid = source.filter(p => {
        const src = p?.thumbnail || p?.url;
        return typeof src === 'string' && src && !src.startsWith('data:image/svg');
      });
      if (!valid.length) return [];
      const preferred = ['demo-012', 'demo-032', 'demo-041', 'demo-031', 'demo-051', 'demo-058'];
      const chosen = [];
      for (const id of preferred) {
        const match = valid.find(p => p.id === id);
        if (match) chosen.push(match);
      }
      for (const photo of valid) {
        if (chosen.length >= 6) break;
        if (!chosen.includes(photo)) chosen.push(photo);
      }
      return chosen.slice(0, 6);
    }
    function renderDemoRefs() {
      const photos = pickDemoPhotos();
      if (!photos.length) { demoRefsSection.hidden = true; demoRefsGrid.replaceChildren(); return; }
      demoRefsSection.hidden = false;
      demoRefsGrid.replaceChildren(...photos.map(photo => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'style-demo-ref';
        btn.dataset.demoRefId = photo.id;
        const label = (photo.filename || photo.id).replace(/\.[^.]+$/, '');
        btn.title = t('style.demoRefs.pickTitle', { name: label }, '{name} 사진을 레퍼런스로 불러오기');
        const img = document.createElement('img');
        img.alt = label;
        img.loading = 'lazy';
        img.src = demoRefUrl(photo.thumbnail || photo.url);
        const caption = document.createElement('span');
        caption.textContent = label;
        btn.append(img, caption);
        btn.onclick = async () => {
          const reqId = ++demoRefReqId;
          const thumbPath = photo.thumbnail || photo.url;
          try {
            let blob;
            if (root.demoAssets?.read && /^\/(?:editor\/)?(?:raw-samples|originals)\//.test(thumbPath)) {
              blob = await root.demoAssets.read(thumbPath);
            } else {
              const res = await fetch(demoRefUrl(thumbPath));
              if (!res.ok) throw Error(t('style.demoRefs.fetchError', { status: res.status }, '데모 레퍼런스를 불러오지 못했습니다. HTTP {status}'));
              blob = await res.blob();
            }
            if (reqId !== demoRefReqId || !dialog.open) return;
            const refFile = new File([blob], label + '.jpg', { type: blob.type || 'image/jpeg' });
            await load(refFile);
          } catch (error) {
            if (reqId !== demoRefReqId) return;
            status.textContent = error.message;
          }
        };
        return btn;
      }));
    }
    function refresh() {
      const amount = slider.valueAsNumber;
      q('output').value = Number(amount.toFixed(1)) + '%';
      for (const button of actions) button.disabled = !reference ||
        (button.dataset.action !== 'save' && (!selection || !amount));
      if (!reference) return;
      const curve = T.toneTransfer(reference.profile, amount/100);
      q('.style-curve').setAttribute('d', Array.from({length:101}, (_,i) =>
        (i ? 'L' : 'M') + i*2 + ' ' + (120*(1-curve(i/100))).toFixed(2)).join(' '));
    }
    function explain() {
      q('[data-action="recipe"]').textContent=selection?.settings.lut?t('style.recipe.keep', null, '현재 LUT 유지 + 색보정만 적용'):t('style.recipe.apply', null, '보정값으로 적용');
      status.textContent = !selection ? t('style.target.hint', null, '사진에 적용하려면 작업을 선택하세요.')
        : selection.settings.lut ? t('style.lut.warning', null, 'LUT로 적용하면 현재 LUT를 교체합니다.') : '';
    }
    function display(profile, frame) {
      canvas.width = frame.width;
      canvas.height = frame.height;
      canvas.getContext('2d').putImageData(frame, 0, 0);
      canvas.hidden = card.hidden = false;
    }
    function describe(profile) {
      const host = q('.style-tints');
      host.replaceChildren(host.querySelector('h3'));
      for (const [id,label] of [['shadows',t('style.tints.shadows', null, '암부 틴트')],['midtones',t('style.tints.midtones', null, '중간톤')],['highlights',t('style.tints.highlights', null, '명부 틴트')]]) {
        const t = profile.tint[id], line = document.createElement('div');
        const chip = document.createElement('i'), value = document.createElement('small');
        chip.style.backgroundColor = t.hex;
        value.textContent = (t.chroma < .0005 ? '—' : Math.round(t.hue) + '°') + ' · ' + t.chroma.toFixed(3);
        line.append(chip, label + ' ' + t.hex, value);
        host.append(line);
      }
      const badges = [t('style.metrics.black', { value: percent(profile.blackLift,1) }, '블랙 리프트 {value}'),
        t('style.metrics.white', { value: (100*profile.whiteCeiling).toFixed(1) }, '명부 상한 {value}%'),
        t('style.metrics.contrast', { value: percent(profile.contrastRatio-1) }, '컨트라스트 {value}'), t('style.metrics.saturation', { value: percent(profile.saturation) }, '채도 {value}')];
      q('.style-metrics').replaceChildren(...badges.map(text => {
        const badge = document.createElement('span');
        badge.textContent = text;
        return badge;
      }));
    }
    const frameLabel=count=>t('style.video.frames', { count }, '영상 {count}프레임 분석');
    let filename, dropHint;
    globalThis.JSPEi18n?.onChange?.(() => {
      refreshLabels();
      if (filename) q('.style-drop strong').textContent=filename;
      if (dropHint) q('.style-drop small').textContent=dropHint();
      if (reference) {
        describe(reference.profile);
        if (reference.frames) q('.style-frames').textContent=frameLabel(reference.frames);
      }
      if (dialog.open && !job && (selection || reference)) explain();
    });
    async function load(input) {
      if (!input) return;
      demoRefReqId++;
      job?.abort();
      job = new AbortController();
      const {signal} = job;
      reference = null;
      card.hidden = canvas.hidden = true;
      q('.style-frames').hidden = true;
      q('.style-drop strong').textContent = filename = input.name;
      dropHint=()=>t('style.drop.analyzing', null, '분석 중…'); q('.style-drop small').textContent=dropHint();
      status.textContent = '';
      refresh();
      try {
        const frames = await T.readFrames(input, signal);
        if (signal.aborted) return;
        const profile = T.analyzeFrames(frames);
        display(profile, frames[Math.floor(frames.length/2)]);
        describe(profile);
        const video = input.type.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(input.name);
        dropHint=()=>t('style.drop.loaded', null, '다른 파일 선택'); q('.style-drop small').textContent=dropHint();
        q('.style-frames').hidden = !video;
        q('.style-frames').textContent = video ? frameLabel(frames.length) : '';
        reference = {profile, frames:video ? frames.length : 0, name:input.name.replace(/\.[^.]+$/, '') + '-style'};
        explain();
      } catch (error) {
        if (signal.aborted) return;
        dropHint=()=>t('style.drop.retry', null, '다른 파일 선택'); q('.style-drop small').textContent=dropHint();
        status.textContent = error.name === 'InvalidStateError' ? t('style.image.error', null, '이미지를 읽을 수 없습니다. 파일 형식을 확인하세요.') : error.message;
      } finally {
        if (!signal.aborted) { job = null; refresh(); }
      }
    }
    function save(text, filename) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], {type:'application/octet-stream'}));
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    }
    for (const button of actions) button.onclick = async () => {
      const action = button.dataset.action, {profile,name} = reference;
      const strength = slider.valueAsNumber/100, filename = name + '.cube';
      try {
        if (action === 'save') {
          save(T.generateCubeLUT(profile, {strength, title:name}), filename);
          status.textContent = t('style.download.status', { filename }, '{filename} · 다운로드 시작');
          root.dispatchEvent?.(new CustomEvent('jspe:style-transfer-applied', { detail: { action: 'save', name, filename } }));
          return;
        }
        if (!selection || target()?.settings !== selection.settings) throw Error(t('style.target.changed', null, '작업이 변경되었습니다. 창을 다시 열어 주세요.'));
        const isScene = selection.isScene;
        let patch;
        if (action === 'recipe') {
          patch = T.toWorkRecipe(profile, {strength, isScene});
        } else {
          // Keep the table at full strength so the Work slider stays reversible.
          const text = T.generateCubeLUT(profile, {title:name, metadata:isScene});
          const lut = isScene ? root.SceneLutDocument.parse(text, {filename}) : root.AdvancedColorEngine.parseCube(text);
          patch = {lut, lutMix:strength};
        }
        if (await apply(patch) === false) throw Error(t('style.target.error', null, '현재 작업에 적용할 수 없습니다.'));
        root.dispatchEvent?.(new CustomEvent('jspe:style-transfer-applied', { detail: { action, name, filename } }));
        dialog.close();
      } catch (error) { status.textContent = error.message; }
    };
    slider.oninput = refresh;
    drop.onclick = () => file.click();
    file.onchange = () => { load(file.files[0]); file.value = ''; };
    for (const type of ['dragover','dragleave','drop']) dialog.addEventListener(type, event => {
      event.preventDefault();
      event.stopPropagation();
      drop.classList.toggle('over', type === 'dragover');
      if (type === 'drop') load(event.dataTransfer.files[0]);
    });
    q('[data-close]').onclick = () => dialog.close();
    dialog.onclose = () => {
      demoRefReqId++;
      if (job) { job.abort(); job = null; dropHint=()=>t('style.drop.cancelled', null, '다른 파일 선택'); q('.style-drop small').textContent=dropHint(); }
      selection = null;
    };
    return () => {
      selection = target();
      renderDemoRefs();
      explain();
      refresh();
      dialog.showModal();
    };
  }
  root.StyleTransferUI = {create};
})(globalThis);
