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

  const digits={
    2:['11111','00001','00001','11111','10000','10000','11111'],
    3:['11111','00001','00001','11111','00001','00001','11111'],
    4:['10001','10001','10001','11111','00001','00001','00001'],
    5:['11111','10000','10000','11111','00001','00001','11111'],
    6:['11111','10000','10000','11111','10001','10001','11111'],
    7:['11111','00001','00010','00100','01000','01000','01000'],
    8:['11111','10001','10001','11111','10001','10001','11111'],
    9:['11111','10001','10001','11111','00001','00001','11111']
  };
  const pairs=[[2,5],[3,8],[4,9],[6,7]];
  function peakPattern(level){
    // Extended sRGB display copies carry encoded RGB, but the 6% contrast is linear.
    const width=256,height=128,data=new Float32Array(width*height*4);
    const white=root.SceneColor.encode(level),ink=root.SceneColor.encode(level*1.06);
    for(let y=0;y<height;y++)for(let x=0;x<width;x++){
      const distance=Math.abs(x+.5-width/2)+Math.abs(y+.5-height/2);
      const v=distance<=36?ink:white,i=(y*width+x)*4;
      data[i]=data[i+1]=data[i+2]=v;
      data[i+3]=1;
    }
    return {width,height,data,processingModel:'display-copy-v1',presentation:{
      version:1,mode:'extended',colorSpace:'srgb',transfer:'srgb-signed',rgbScale:1,alphaScale:1,alphaMode:'straight'
    }};
  }
  class Trial {
    #answer=null;
    constructor(){this.state='idle';this.streak=0;this.question=0;this.options=[];}
    start(){this.streak=0;this.state='running';this.next();}
    next(){const random=new Uint32Array(3);root.crypto.getRandomValues(random);this.options=[...pairs[random[0]%pairs.length]];if(random[1]&1)this.options.reverse();this.#answer=this.options[random[2]&1];this.question++;}
    raster(kind){
      if(this.state!=='running')throw Error(t('display.diagnostic.questionError', null, 'No active diagnostic question'));
      const width=320,height=160,bitmap=digits[this.#answer],data=kind==='hdr'?new Float32Array(width*height*4):new Uint8ClampedArray(width*height*4);
      // Fully opaque block glyphs: even the edges stay in the tested range.
      // In SDR clipping both HDR levels are white; both P3 reds are sRGB red.
      for(let y=0;y<height;y++)for(let x=0;x<width;x++){
        const gx=Math.floor((x-120)/16),gy=Math.floor((y-24)/16),ink=gx>=0&&gx<5&&gy>=0&&gy<7&&bitmap[gy][gx]==='1',i=(y*width+x)*4;
        if(kind==='hdr'){const value=(ink?1.5:1.15)*255;data.set([value,value,value,255],i);}
        else data.set([ink?255:243,0,0,255],i);
      }
      return {width,height,data};
    }
    choose(value,question){
      if(this.state!=='running'||question!==this.question||!this.options.includes(value))return false;
      if(value!==this.#answer){this.state='failed';this.streak=0;this.#answer=null;return true;}
      if(++this.streak===5){this.state='passed';this.#answer=null;}else this.next();
      return true;
    }
    cancel(){if(this.state==='running'){this.state='cancelled';this.streak=0;this.#answer=null;this.options=[];}}
  }
  class Diagnostic {
    constructor(host){
      this.host=host;this.trials={hdr:new Trial(),wcg:new Trial()};this.capabilities={};this.renderers={};this.rendererSurfaces={};this.rendererSessions={};this.rendererEpoch={hdr:0,wcg:0};this.paintReady={};
      const refreshLabels = localized(host)`<h3>${() => t('display.diagnostic.heading', null, '화면 시각 자가진단')}</h3><p class="settings-note">${() => t('display.diagnostic.instructions', null, 'HDR와 광색역은 따로 시험합니다. 보이는 숫자를 두 선택지에서 골라 5문항 연속 맞히면 통과합니다. 숫자가 보이지 않으면 취소하세요.')}</p><button type="button" class="diagnostic-recheck">${() => t('display.diagnostic.recheck', null, '출력 경로 다시 확인')}</button><div class="display-diagnostic-cards"></div><p class="settings-note">${() => t('display.diagnostic.disclaimer', null, '사용자 판별 기록이며 모니터 인증은 아닙니다. 브라우저·OS의 톤매핑과 색역 변환에 영향을 받습니다. 창을 다른 모니터로 옮기면 다시 진단하세요.')}</p>`;
      host.querySelector('.diagnostic-recheck').onclick=()=>{this.suspend();this.refresh();};
      const labels=()=>[['hdr',t('display.diagnostic.hdrLabel', null, 'HDR 밝기')],['wcg',t('display.diagnostic.gamutLabel', null, '광색역 · Display P3')]];
      const updates=[];
      this.cards={};for(const [kind,label] of labels()){
        const card=host.ownerDocument.createElement('section');card.className='display-diagnostic-card';card.dataset.diagnosticKind=kind;
        const refreshCard = localized(card)`<h4></h4><p class="diagnostic-capability"></p><p class="diagnostic-result" role="status" aria-live="polite">${() => t('display.diagnostic.initialResult', null, '사용자 판별: 미검증')}</p><div class="diagnostic-stimulus"></div><p class="diagnostic-question"></p><div class="diagnostic-choices"></div><div class="settings-inline-actions"><button type="button" class="diagnostic-start">${() => t('display.diagnostic.initialStart', null, '진단 시작')}</button><button type="button" class="diagnostic-cancel" hidden>${() => t('display.diagnostic.cancelLabel', null, '진단 취소')}</button></div><details><summary>${() => t('display.diagnostic.detailsLabel', null, '브라우저 확인 내용')}</summary><pre class="diagnostic-evidence"></pre></details>`;
        updates.push(refreshCard);
        card.querySelector('h4').textContent=label;card.querySelector('.diagnostic-start').onclick=()=>this.start(kind);card.querySelector('.diagnostic-cancel').onclick=()=>this.cancel(kind);this.cards[kind]=card;host.querySelector('.display-diagnostic-cards').append(card);
      }
      this.ensureDisplay();
      const refreshI18n = () => {
        refreshLabels();
        for (const refresh of updates) refresh();
        for (const [kind,label] of labels()) {
          this.cards[kind].querySelector('h4').textContent=label;
          this.render(kind);
        }
      };
      globalThis.JSPEi18n?.ready?.then(refreshI18n);
      this.unsubscribe=globalThis.JSPEi18n?.onChange?.(refreshI18n);
    }
    ensureDisplay(){
      const win=this.host.ownerDocument.defaultView;if(this.win===win)return false;
      this.display?.dispose();if(this.win){this.win.removeEventListener('resize',this.changed);this.win.document.removeEventListener('visibilitychange',this.hidden);this.suspend();this.trials={hdr:new Trial(),wcg:new Trial()};}
      this.win=win;this.changed=()=>this.invalidate();this.hidden=()=>{if(win.document.hidden)this.suspend();};
      this.display=new root.HDRPresentation.Display(this.changed,{mode:'hdr',gamut:'native',brightness:100},win);
      win.addEventListener('resize',this.changed);win.document.addEventListener('visibilitychange',this.hidden);return true;
    }
    // Optional asynchronous output renderer; Trial keeps ownership of answers.
    setRenderer(kind,renderer){if(!this.trials[kind])throw Error(t('display.diagnostic.kindError', null, 'Unknown diagnostic kind'));this.cancel(kind);delete this.rendererSessions[kind];delete this.rendererSurfaces[kind];this.renderers[kind]?.dispose();this.renderers[kind]=renderer;this.capabilities[kind]=null;}
    cancel(kind){++this.rendererEpoch[kind];this.paintReady[kind]=false;this.trials[kind].cancel();this.render(kind);}
    async probeRenderer(kind){
      const renderer=this.renderers[kind],owner=this.win,epoch=++this.rendererEpoch[kind],session={};this.rendererSessions[kind]=session;this.paintReady[kind]=false;renderer.dispose();delete this.rendererSurfaces[kind];
      this.trials[kind].cancel();if(this.trials[kind].state==='passed')this.trials[kind].state='idle';
      this.capabilities[kind]={available:false,reason:t('display.diagnostic.checking', null, '출력 경로 확인 중'),evidence:{pending:true}};this.render(kind);
      const current=()=>this.rendererEpoch[kind]===epoch&&this.host.ownerDocument.defaultView===owner;
      try{const surface=await renderer.probe({owner,current,lost:()=>{if(this.rendererSessions[kind]===session&&this.host.ownerDocument.defaultView===owner){this.cancel(kind);delete this.rendererSurfaces[kind];this.capabilities[kind]={available:false,reason:t('display.diagnostic.lost', null, 'GPU 출력 경로가 해제되었습니다. 다시 확인하세요.'),evidence:{deviceLost:true}};this.render(kind);}}});if(!current())return;this.rendererSurfaces[kind]=surface;this.capabilities[kind]={available:surface.available,reason:surface.reason,evidence:surface.evidence};}
      catch(error){if(!current())return;renderer.dispose();this.capabilities[kind]={available:false,reason:error.message,evidence:{error:String(error)}};}
      if(current())this.render(kind);
    }
    refresh(){this.ensureDisplay();for(const kind of ['hdr','wcg']){if(this.renderers[kind]){void this.probeRenderer(kind);continue;}const surface=this.display.diagnosticSurface(kind);this.capabilities[kind]={available:surface.available,reason:surface.reason,evidence:surface.evidence};if(!surface.available){this.trials[kind].cancel();if(this.trials[kind].state==='passed')this.trials[kind].state='idle';}if(surface.canvas)surface.canvas.width=surface.canvas.height=1;this.render(kind);}}
    invalidate(refresh=true){this.suspend();for(const kind of ['hdr','wcg']){if(this.trials[kind].state==='passed')this.trials[kind].state='idle';this.render(kind);}if(refresh)this.refresh();}
    suspend(){for(const kind of ['hdr','wcg']){this.cancel(kind);if(this.renderers[kind]){delete this.rendererSessions[kind];this.renderers[kind].dispose();delete this.rendererSurfaces[kind];this.capabilities[kind]=null;this.render(kind);}}}
    start(kind){
      if(this.renderers[kind]){if(this.ensureDisplay()){this.refresh();return;}if(!this.capabilities[kind]?.available||!this.rendererSurfaces[kind])return;this.cancel(kind);this.cancel(kind==='hdr'?'wcg':'hdr');this.trials[kind].start();this.render(kind);return;}
      this.ensureDisplay();this.trials[kind].cancel();const surface=this.display.diagnosticSurface(kind);
      this.capabilities[kind]={available:surface.available,reason:surface.reason,evidence:surface.evidence};
      if(!surface.available){this.render(kind);return;}
      const other=kind==='hdr'?'wcg':'hdr';this.trials[other].cancel();this.render(other);
      this.trials[kind].start();this.render(kind,surface);
    }
    answer(kind,value,question){
      if(this.ensureDisplay()){this.refresh();return;}
      if(this.renderers[kind]){if(this.paintReady[kind]&&this.trials[kind].choose(value,question))this.render(kind);return;}
      const surface=this.display.diagnosticSurface(kind);this.capabilities[kind]={available:surface.available,reason:surface.reason,evidence:surface.evidence};
      if(!surface.available){this.trials[kind].cancel();this.render(kind);return;}
      if(this.trials[kind].choose(value,question))this.render(kind,surface);
    }
    render(kind,surface){
      const card=this.cards[kind];if(!card)return;const trial=this.trials[kind],cap=this.capabilities[kind],stimulus=card.querySelector('.diagnostic-stimulus'),choices=card.querySelector('.diagnostic-choices');
      stimulus.replaceChildren();choices.replaceChildren();card.querySelector('.diagnostic-question').textContent='';
      card.querySelector('.diagnostic-capability').textContent=cap?(cap.available?t('display.diagnostic.ready', null, '브라우저 출력 경로: 준비됨 · 모니터 실제 판별은 별도'):t('display.diagnostic.unavailable', { reason: cap.reason }, '진단 사용 불가: {reason}')):t('display.diagnostic.unknown', null, '브라우저 출력 경로: 미확인');
      card.querySelector('.diagnostic-evidence').textContent=cap?JSON.stringify(cap.evidence,null,2):t('display.diagnostic.noEvidence', null, '아직 확인하지 않았습니다.');
      const result={idle:t('display.diagnostic.idle', null, '미검증'),running:t('display.diagnostic.running', { streak: trial.streak }, '진행 중 · 연속 {streak}/5'),passed:t('display.diagnostic.passed', null, '통과 · 5/5 연속 정답'),failed:t('display.diagnostic.failed', null, '실패 · 5문항 연속 판별하지 못함'),cancelled:t('display.diagnostic.cancelled', null, '취소됨 · 미검증')};
      card.querySelector('.diagnostic-result').textContent=t('display.diagnostic.result', { state: result[trial.state] }, '사용자 판별: {state}');
      const start=card.querySelector('.diagnostic-start');start.disabled=!cap?.available||trial.state==='running';start.textContent=['failed','passed','cancelled'].includes(trial.state)?t('display.diagnostic.restart', null, '다시 진단'):t('display.diagnostic.start', null, '진단 시작');card.querySelector('.diagnostic-cancel').hidden=trial.state!=='running';
      if(trial.state!=='running'||!cap?.available)return;
      if(this.renderers[kind]){void this.paintRenderer(kind);return;}
      surface ||= this.display.diagnosticSurface(kind);
      try{
        if(!surface.available)throw Error(surface.reason);
        const frame=trial.raster(kind),canvas=surface.canvas;
        if(kind==='hdr'){
          this.display.paint(canvas,frame);
          if(canvas.dataset.outputPrecision!=='float16'||canvas.dataset.toneMapping!=='extended')throw Error(t('display.diagnostic.hdrError', null, 'HDR 시험값을 표시할 수 없습니다.'));
        }else{canvas.width=frame.width;canvas.height=frame.height;surface.context.putImageData(new this.win.ImageData(frame.data,frame.width,frame.height,{colorSpace:'display-p3'}),0,0);}
        canvas.className='diagnostic-canvas';canvas.setAttribute('role','img');canvas.setAttribute('aria-label',t('display.diagnostic.canvasAria', null, '시각 판별 숫자. 아래 두 숫자 중 보이는 것을 선택하세요.'));stimulus.append(canvas);
        card.querySelector('.diagnostic-question').textContent=t('display.diagnostic.question', { number: trial.streak+1 }, '{number}/5 · 보이는 숫자는 무엇인가요?');
        const question=trial.question;for(const value of trial.options){const button=card.ownerDocument.createElement('button');button.type='button';button.textContent=String(value);button.onclick=()=>this.answer(kind,value,question);choices.append(button);}
      }catch(error){trial.cancel();this.capabilities[kind]={...cap,available:false,reason:error.message};this.render(kind);}
    }
    async paintRenderer(kind){
      const renderer=this.renderers[kind],surface=this.rendererSurfaces[kind],owner=this.win,trial=this.trials[kind],question=trial.question,epoch=++this.rendererEpoch[kind],card=this.cards[kind];
      this.paintReady[kind]=false;const current=()=>this.rendererEpoch[kind]===epoch&&this.host.ownerDocument.defaultView===owner&&trial.state==='running'&&trial.question===question;
      try{
        const canvas=surface.canvas;canvas.className='diagnostic-canvas';canvas.setAttribute('role','img');canvas.setAttribute('aria-label',t('display.diagnostic.rendererAria', null, '시각 판별 숫자. 아래 두 숫자 중 보이는 것을 선택하세요.'));card.querySelector('.diagnostic-stimulus').append(canvas);
        await renderer.paint(surface,trial.raster(kind),{current});if(!current())return;this.paintReady[kind]=true;
        card.querySelector('.diagnostic-question').textContent=t('display.diagnostic.rendererQuestion', { number: trial.streak+1 }, '{number}/5 · 보이는 숫자는 무엇인가요?');
        for(const value of trial.options){const button=card.ownerDocument.createElement('button');button.type='button';button.textContent=String(value);button.onclick=()=>this.answer(kind,value,question);card.querySelector('.diagnostic-choices').append(button);}
      }catch(error){if(!current())return;this.cancel(kind);renderer.dispose();this.capabilities[kind]={...this.capabilities[kind],available:false,reason:error.message};this.render(kind);}
    }
    dispose(){this.unsubscribe?.();this.suspend();this.display.dispose();this.win.removeEventListener('resize',this.changed);this.win.document.removeEventListener('visibilitychange',this.hidden);}
  }
  root.DisplayDiagnostic={Trial,Diagnostic,peakPattern};if(typeof module==='object'&&module.exports)module.exports=root.DisplayDiagnostic;
})(globalThis);
