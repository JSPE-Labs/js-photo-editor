(function(root){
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

  class DisplayMappingUI {
    constructor(shell,controller){
      this.shell=shell;this.controller=controller;this.epoch=0;this.environment={};
      const doc=shell.dialog.ownerDocument;this.host=doc.createElement('section');this.host.className='settings-group display-mapping-settings';
      const refreshLabels = localized(this.host)`<h3>${() => t('display.mapping.heading', null, '화면 밝기 매핑')}</h3>
        <section class="mapping-peak-test" aria-labelledby="hdr-peak-title" style="padding:12px 0 16px;margin-bottom:16px;border-bottom:1px solid #414141">
          <h4 id="hdr-peak-title" style="margin:0 0 6px;color:#ddd">${() => t('display.peak.heading', null, 'HDR 최대 밝기 시각 측정')}</h4>
          <p id="hdr-peak-help" style="line-height:1.6;margin:0 0 10px">${() => t('display.peak.help', null, '가운데 마름모가 희미해질 때까지 슬라이더를 오른쪽으로 움직이세요.')}</p>
          <div style="max-width:360px;margin:auto;text-align:center">
            <canvas class="mapping-peak-pattern" width="256" height="128" style="display:block;width:100%;height:auto" role="img" aria-label="${() => t('display.peak.aria', null, '흰 배경 가운데 조금 더 밝은 흰색 마름모')}"></canvas>
            <input id="hdr-peak-stops" name="hdrPeakStops" type="range" min="0" max="4" step="0.05" value="0" aria-labelledby="hdr-peak-title" aria-describedby="hdr-peak-help" style="width:100%;margin:6px 0 0;min-height:24px;--range-thumb-size:14px;--range-track:#759abb">
            <div style="display:flex;justify-content:space-between;color:#aaa;font-size:11px"><span>1×</span><span>2×</span><span>4×</span><span>8×</span><span>16×</span></div>
            <output for="hdr-peak-stops" class="mapping-peak-value" style="display:block;margin:8px 0;color:#eee;font-variant-numeric:tabular-nums"></output>
          </div>
          <p class="mapping-peak-path settings-note"></p>
          <button type="button" class="mapping-peak-apply" disabled>${() => t('display.peak.apply', null, '측정된 HDR 최대 밝기 적용')}</button>
          <div class="mapping-peak-status" role="status" style="line-height:1.6"></div>
        </section>
        <label class="settings-field"><span>${() => t('display.method.label', null, '매핑 방식')}</span><select name="mappingMethod"><option value="system">${() => t('display.method.system', null, '브라우저·시스템에 맡김')}</option><option value="manual">${() => t('display.method.manual', null, '앱에서 직접 · 수동 기준')}</option><option value="windows">${() => t('display.method.windows', null, '앱에서 직접 · Windows SDR 백색 기준')}</option></select></label>
        <p class="settings-note">${() => t('display.method.hint', null, '시스템 모드에서는 브라우저와 운영체제가 밝기를 조절합니다.')}</p>
        <div class="mapping-number-fields"></div>
        <p class="settings-note">${() => t('display.mapping.hint', null, 'UI 백색은 화면의 흰색을 기준으로 합니다. 나머지 값은 사진에만 적용됩니다.')}</p>
        <button type="button" class="mapping-query">${() => t('display.mapping.query', null, '화면 정보 새로고침')}</button><button type="button" class="mapping-use-native" disabled>${() => t('display.mapping.native', null, 'Windows 값 사용')}</button><p class="mapping-native-status settings-note" role="status"></p>
        <p class="mapping-effective settings-note" role="status"></p>
        <p class="mapping-diagnostics settings-note" style="overflow-wrap:anywhere"></p>
        <div class="mapping-calibration"><label class="settings-field"><span>${() => t('display.calibration.label', null, '시각 보정')}</span><select name="mappingPattern"><option value="white">${() => t('display.calibration.white', null, 'UI와 이미지 백색 비교')}</option><option value="black">${() => t('display.calibration.black', null, '검은 수준')}</option><option value="peak">${() => t('display.calibration.peak', null, '최대 밝기')}</option></select></label>
        <p class="mapping-pattern-help settings-note"></p><div style="display:flex;gap:8px;align-items:stretch"><canvas class="mapping-pattern" width="128" height="64" style="width:240px;max-width:80%;height:120px" role="img" aria-label="${() => t('display.pattern.aria', null, '밝기 보정 비교: 왼쪽과 오른쪽')}"></canvas><span class="mapping-css-white" style="background:white;color:black;padding:8px">UI<br>${() => t('display.pattern.white', null, '백색')}</span></div>
        <p class="mapping-surface-status settings-note" role="status"></p><button type="button" class="mapping-confirm-visual">${() => t('display.calibration.confirm', null, '시각 보정값 사용')}</button><p class="mapping-calibration-status settings-note"></p></div>`;
      shell.dialog.querySelector('.display-diagnostic').before(this.host);
      const numberFields=()=>[['uiWhiteNits',t('display.uiWhite.label', null, 'UI 기준 백색 (nit)'),1,1],['imageWhiteNits',t('display.imageWhite.label', null, '이미지 기준 백색 (nit)'),1,1],['peakNits',t('display.peak.label', null, '목표 피크 (nit)'),1,1],['blackNits',t('display.black.label', null, '검은 수준 (nit)'),.001,0]];
      for(const [key,label,step,min] of numberFields()){
        const field=doc.createElement('label');field.className='settings-field';const span=doc.createElement('span');span.textContent=label;const input=doc.createElement('input');input.type='number';input.name=key;input.min=String(min);input.max='10000';input.step=String(step);field.append(span,input);this.host.querySelector('.mapping-number-fields').append(field);
      }
      // Older shells expose only the histogram preference setter.
      if(controller.setCurveViewPreferences)controller.applyMeasuredHdrPeak??=({multiplier})=>
        controller.setCurveViewPreferences({hdrMaxMultiplier:Math.max(1.5,multiplier)});
      this.peakSlider=this.field('hdrPeakStops');
      this.peakApply=this.host.querySelector('.mapping-peak-apply');
      this.peakStatus=this.host.querySelector('.mapping-peak-status');
      this.peakPath=this.host.querySelector('.mapping-peak-path');
      this.peakTail=Promise.resolve();
      const link=doc.createElement('button');
      link.type='button';link.className='diagnostic-peak-link';const linkLabel=()=>t('display.peak.link', null, 'HDR 최대 밝기 조절');link.textContent=linkLabel();
      link.onclick=()=>{
        this.host.querySelector('.mapping-peak-test').scrollIntoView({block:'center'});
        this.peakSlider.focus({preventScroll:true});
      };
      shell.displayDiagnostic.cards.hdr.querySelector('.settings-inline-actions').after(link);
      this.peakApply.onclick=()=>this.applyPeak();
      this.host.addEventListener('input',event=>{
        if(event.target===this.peakSlider){this.updatePeak();return;}
        this.visual=false;this.update();
      });
      this.host.addEventListener('change',event=>{if(event.target!==this.peakSlider)this.update();});
      this.host.querySelector('.mapping-query').addEventListener('click',()=>this.query());
      this.host.querySelector('.mapping-use-native').addEventListener('click',()=>{const n=root.DisplayMapping.nativeReference(this.environment.native);if(!n.available||n.hdrSignal!==true)return;try{this.fill({...this.read(),method:'windows',uiWhiteNits:n.nits,peakNits:n.peakNits,blackNits:n.blackNits,referenceSource:'manual',monitorKey:null,nativeWhiteRaw:null});this.host.querySelector('.mapping-calibration-status').textContent=t('display.mapping.changed', null, 'Windows 값으로 변경했습니다. ‘적용’을 눌러 저장하세요.');}catch(error){this.host.querySelector('.mapping-calibration-status').textContent=error.message;}});
      this.host.querySelector('.mapping-confirm-visual').addEventListener('click',()=>{
        if(!this.surfaceReady)return;if(this.host.ownerDocument!==root.document){this.suspend();this.host.querySelector('.mapping-surface-status').textContent=t('display.calibration.return', null, '설정 창을 이미지 창으로 복귀한 뒤 다시 보정하세요.');return;}this.visual=true;this.monitorKey=root.DisplayMapping.nativeReference(this.environment.native).monitorKey;this.nativeWhiteRaw=root.DisplayMapping.nativeReference(this.environment.native).raw??null;
        this.host.querySelector('.mapping-calibration-status').textContent=t('display.calibration.save', null, '‘적용’을 눌러 시각 보정값을 저장하세요.');
      });
      if(root.__DisplayMappingOutput)root.__DisplayMappingOutput.changed=environment=>this.environmentChanged(environment);
      this.hdrQuery=root.matchMedia('(dynamic-range: high)');this.hdrQuery.addEventListener('change',()=>{this.suspend();this.update();});
      this.owner=doc;const refreshDiagnostic=shell.displayDiagnostic.refresh.bind(shell.displayDiagnostic);shell.displayDiagnostic.refresh=()=>{if(this.owner!==this.host.ownerDocument){this.owner=this.host.ownerDocument;this.suspend();this.update();}return refreshDiagnostic();};
      this.fill();
      const pattern=this.host.querySelector('.mapping-pattern');
      const refreshI18n = () => {
        refreshLabels();
        this.host.querySelector('.mapping-pattern').setAttribute('aria-label',pattern.getAttribute('aria-label'));
        link.textContent=linkLabel();
        for (const [key,label] of numberFields()) this.field(key).previousElementSibling.textContent=label;
        this.update();
      };
      globalThis.JSPEi18n?.ready?.then(refreshI18n);
      globalThis.JSPEi18n?.onChange?.(refreshI18n);
    }
    field(name){return this.host.querySelector(`[name="${name}"]`);}
    fill(value){const p=root.DisplayMapping.normalize(value);this.field('mappingMethod').value=p.method;for(const key of ['uiWhiteNits','imageWhiteNits','peakNits','blackNits'])this.field(key).value=String(p[key]);this.visual=p.referenceSource==='visual';this.monitorKey=p.monitorKey;this.nativeWhiteRaw=p.nativeWhiteRaw;this.update();}
    read(){return root.DisplayMapping.normalize({version:1,method:this.field('mappingMethod').value,...Object.fromEntries(['uiWhiteNits','imageWhiteNits','peakNits','blackNits'].map(key=>[key,Number(this.field(key).value)])),referenceSource:this.visual?'visual':'manual',monitorKey:this.visual?this.monitorKey:null,nativeWhiteRaw:this.visual?this.nativeWhiteRaw:null});}
    suspend(){
      ++this.epoch;this.surfaceReady=false;this.host.querySelector('.mapping-confirm-visual').disabled=true;this.controller.releaseDisplayCalibration?.();
      this.peakApply.disabled=true;this.peak=null;this.peakStatus.textContent='';
      const canvas=this.host.querySelector('.mapping-peak-pattern');
      this.peakTail=this.peakTail.then(()=>this.peakGpu?.releaseSurface(canvas));
    }
    environmentChanged(environment){this.environment=environment;this.suspend();this.update();}
    async activate(){await this.query();}
    async query(){
      this.suspend();const epoch=this.epoch;this.host.querySelector('.mapping-native-status').textContent=t('display.mapping.loading', null, '화면 정보 확인 중…');
      const environment=await this.controller.refreshDisplayMappingReference?.()||{native:null,state:'unsupported'};
      if(epoch!==this.epoch)return;this.environment=environment;this.update();
    }
    update(){
      const status=this.host.querySelector('.mapping-effective');let value,p;
      try{value=this.read();p=root.DisplayMapping.parameters({mapping:value,brightness:100},{...this.environment,hdrMedia:this.hdrQuery?.matches});}catch(error){status.textContent=error.message;this.suspend();return;}
      const native=root.DisplayMapping.nativeReference(this.environment.native);
      const dxgi=this.environment.native?.dxgi,surface=root.__DisplayMappingOutput?.diagnostics?.()||{};
      const show=v=>v??t('display.diagnostics.unknown', null, '미확인');
      this.host.querySelector('.mapping-diagnostics').textContent=[
        t('display.diagnostics.hdrSignal', { value: show(native.hdrSignal) }, 'DXGI hdrSignal {value}'),t('display.diagnostics.colorSpace', { value: show(dxgi?.colorSpace) }, 'colorSpace {value}'),
        t('display.diagnostics.maxLuminanceNits', { value: show(dxgi?.maxLuminanceNits) }, 'maxLuminanceNits {value}'),t('display.diagnostics.sdr', { nits: show(native.nits) }, 'SDR white {nits} nit'),
        t('display.diagnostics.surface', { backend: show(surface.backend), precision: show(surface.precision) }, '사진 표면 {backend} {precision}'),
        t('display.diagnostics.toneMapping', { value: show(surface.toneMapping) }, 'toneMapping {value}'),t('display.diagnostics.previewRange', { value: show(surface.previewRange) }, 'previewRange {value}')
      ].join(' · ');
      this.field('uiWhiteNits').disabled=value.method==='windows';
      this.host.querySelector('.mapping-use-native').disabled=!(native.available&&native.hdrSignal===true&&Number.isFinite(native.peakNits)&&Number.isFinite(native.blackNits));
      this.host.querySelector('.mapping-native-status').textContent=native.available?t('display.native.summary', { monitor: this.environment.native.targets[0].friendlyName||this.environment.native.monitor.deviceName, white: Number(native.nits.toFixed(3)), peak: native.peakNits==null?t('display.native.unknown', null, '미확인'):native.peakNits+' nit' }, '{monitor} · Windows SDR 백색 {white} nit · 피크 {peak}'):t('display.native.error', null, 'Windows 화면 정보를 읽을 수 없습니다. 밝기는 수동으로 설정하세요.');
      status.textContent=p.reason?t('display.mapping.system', { reason: p.reason }, '시스템 매핑 · {reason}'):p.method==='system'?'':t('display.mapping.ratio', { white: Number(p.white.toFixed(4)), peak: Number(p.peak.toFixed(4)), source: p.referenceSource==='os-reported'?t('display.mapping.reported', null, 'OS 보고 기준'):t('display.mapping.custom', null, '사용자 설정') }, '이미지 백색/UI 백색 ×{white} · 피크 {peak}배 · {source}');
      if(p.method!=='system'&&native.available&&Number.isFinite(native.peakNits)&&p.peak*p.uiWhiteNits>native.peakNits+.001)status.textContent+=t('display.mapping.warning', { peak: native.peakNits }, ' · 목표 피크가 Windows 보고 피크 {peak} nit보다 높아 출력에서 잘릴 수 있습니다.');
      const kind=this.field('mappingPattern').value;
      this.host.querySelector('.mapping-pattern-help').textContent=kind==='black'?t('display.pattern.blackHelp', null, '왼쪽이 오른쪽 검정과 겨우 구별될 때까지 검은 수준을 조절하세요.'):kind==='peak'?t('display.pattern.peakHelp', null, '양쪽의 밝기 차이(2%)가 사라질 때까지 피크를 높이세요.'):t('display.pattern.whiteHelp', null, '왼쪽 사진 백색과 오른쪽 UI 백색을 비교하세요.');
      if(this.shell.dialog.open&&this.shell.dialog.dataset.page==='display'){
        this.updatePeak(p.uiWhiteNits);
        void this.paint(kind,value,p);
      }
    }
    updatePeak(uiWhiteNits=this.peak?.uiWhiteNits){
      if(!uiWhiteNits)return;
      const stops=this.peakSlider.valueAsNumber,multiplier=2**stops,peakNits=Math.round(uiWhiteNits*multiplier);
      const text=t('display.peak.value', { multiplier: multiplier.toFixed(2), stops: stops.toFixed(2), nits: peakNits }, 'SDR 대비 {multiplier}× (+{stops} 스톱 · 약 {nits} nit)');
      this.host.querySelector('.mapping-peak-value').value=text;
      this.peakSlider.setAttribute('aria-valuetext',t('display.peak.ariaValue', { multiplier: multiplier.toFixed(2), stops: stops.toFixed(2), nits: peakNits }, 'SDR 대비 {multiplier}× (+{stops} 스톱 · 약 {nits} nit)'));
      this.peakStatus.textContent='';this.peakApply.disabled=true;
      if(this.host.ownerDocument!==root.document){
        this.peakPath.textContent=t('display.peak.return', null, '설정 창을 이미지 창으로 복귀한 뒤 측정하세요.');return;
      }
      const peak=this.peak={stops,multiplier,uiWhiteNits,peakNits};
      // Slider motion should neither retire the split calibration nor queue stale frames.
      this.peakTail=this.peakTail.then(()=>this.paintPeak(peak)).catch(error=>{
        if(this.peak===peak)this.peakPath.textContent=t('display.peak.error', { message: error.message }, 'HDR 도형 표시 실패 · {message}');
      });
    }
    async paintPeak(peak){
      const current=()=>this.peak===peak&&this.shell.dialog.open&&this.host.ownerDocument===root.document;
      if(!current())return;
      const copy=root.DisplayDiagnostic.peakPattern(peak.multiplier);
      let canvas=this.host.querySelector('.mapping-peak-pattern');
      // The controller's two-level painter only supports a left/right split.
      // Share its GPU device but keep the emblem on a separate display surface.
      const gpu=this.peakGpu=typeof scenePreview!=='undefined'?scenePreview.gpu:null;
      if(gpu&&canvas.dataset.presentationBackend!=='canvas2d'){
        try{
          const target=await gpu.prepareDisplay([canvas],copy.presentation,{current});
          if(!current())return;
          if(target?.effective.mode!=='extended')throw Error(t('display.peak.missing', null, 'HDR 표면 없음'));
          const job=await gpu.presentCopy(copy,target,{current});
          if(!job)throw Error(t('display.peak.stopped', null, 'HDR 출력 중단'));
          await job.done;
        }catch{
          gpu.releaseSurface(canvas);
          if(!current())return;
          const replacement=canvas.cloneNode(false);
          canvas.replaceWith(replacement);canvas=replacement;
          canvas.dataset.presentationBackend='canvas2d';
        }
      }
      if(!current())return;
      if(!gpu||canvas.dataset.presentationBackend==='canvas2d')root.ScenePresentation.paint(canvas,copy);
      const extended=canvas.dataset.toneMapping==='extended'&&['rgba16float','float16'].includes(canvas.dataset.outputPrecision);
      this.peakVisual=extended&&this.hdrQuery.matches;
      this.peakPath.textContent=this.peakVisual?t('display.peak.hdrHint', null, '처음부터 마름모가 보이지 않으면 HDR 설정을 확인하세요.'):
        t('display.peak.sdrHint', null, '수동값 미리보기 (SDR 표시 환경) · SDR 흰색보다 밝은 마름모는 구분되지 않을 수 있습니다.');
      this.peakApply.textContent=this.peakVisual?t('display.peak.measured', null, '측정값 미리보기'):t('display.peak.manual', null, '수동값 미리보기');
      this.peakApply.disabled=false;
    }
    applyPeak(){
      if(this.peakApply.disabled||this.host.ownerDocument!==root.document)return;
      const {peakNits,multiplier,stops,uiWhiteNits}=this.peak;
      try{
        const native=root.DisplayMapping.nativeReference(this.environment.native);
        const mapping=root.DisplayMapping.normalize({...this.read(),peakNits,referenceSource:this.peakVisual?'visual':'manual',
          monitorKey:this.peakVisual?native.monitorKey:null,nativeWhiteRaw:this.peakVisual?native.raw??null:null});
        this.controller.applyMeasuredHdrPeak?.({peakNits,multiplier,stops,uiWhiteNits});
        this.fill(mapping);
        this.peakStatus.textContent=t('display.peak.status', { nits: peakNits, source: this.peakVisual?t('display.peak.estimated', null, '시각 추정값'):t('display.peak.configured', null, '수동 설정값'), multiplier: multiplier<1.5?t('display.peak.minimum', null, '최소 1.5'):multiplier.toFixed(2) }, '{nits} nit · {source}(실측값이 아닙니다) · 히스토그램 {multiplier}×. ‘적용’을 눌러 저장하세요.');
      }catch(error){this.peakStatus.textContent=error.message;}
    }
    async paint(kind,value,p){
      const epoch=++this.epoch,doc=this.host.ownerDocument,old=this.host.querySelector('.mapping-pattern');this.surfaceReady=false;
      const message=this.host.querySelector('.mapping-surface-status');this.host.querySelector('.mapping-confirm-visual').disabled=true;
      if(value.method==='windows'&&p.method!=='windows'){message.textContent=t('display.calibration.unavailable', { reason: p.reason }, 'Windows 기준 사용 불가 · {reason} · 수동 기준을 선택하거나 출력 경로를 다시 확인하세요.');return;}
      if(doc!==root.document){message.textContent=t('display.calibration.window', null, '시각 보정은 설정 창을 이미지 창으로 복귀한 뒤 진행하세요.');return;}
      const levels=kind==='black'?[value.blackNits/p.uiWhiteNits,0]:kind==='peak'?[value.peakNits/p.uiWhiteNits,value.peakNits*.98/p.uiWhiteNits]:[value.imageWhiteNits/p.uiWhiteNits,1];
      const canvas=old.cloneNode(false);old.replaceWith(canvas);
      try{
        const actual=await this.controller.paintDisplayCalibration(canvas,levels,()=>epoch===this.epoch&&canvas.isConnected&&this.shell.dialog.open&&canvas.ownerDocument===doc);
        if(epoch!==this.epoch)return;
        const needsHdr=kind==='peak'||Math.max(...levels)>1;this.surfaceReady=!!actual&&(!needsHdr||actual.extended&&actual.hdrMedia);
        message.textContent=!actual?t('display.calibration.failed', null, '보정 화면을 표시할 수 없습니다.'):needsHdr&&!this.surfaceReady?t('display.calibration.enable', null, '이 밝기를 비교하려면 HDR 출력을 켜세요.'):'';
        this.host.querySelector('.mapping-confirm-visual').disabled=!this.surfaceReady;
      }catch(error){if(epoch===this.epoch)message.textContent=t('display.calibration.error', { message: error.message }, '보정 표본 표시 실패 · {message}');}
    }
  }
  root.DisplayMappingUI=DisplayMappingUI;
})(globalThis);
