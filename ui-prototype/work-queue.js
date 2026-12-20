(function(root){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  class PhotoWorkQueue extends EventTarget {
    constructor(){super();this.jobs=[];this.serial=0;}
    add(kind,request,items,label){const job={id:`work-${++this.serial}`,kind,request,items,label,state:'queued',running:false};this.jobs.push(job);this.notify(job);return job;}
    notify(job){
      const items=job.items||[],done=items.filter(i=>['saved','downloaded'].includes(i.state)).length;
      if(job.unavailable)job.state='unavailable';
      else if(job.preparing)job.state=job.controller?.signal.aborted?'cancelling':'preparing';
      else if(job.running)job.state=job.controller?.signal.aborted?'cancelling':'running';
      else if(items.length&&done===items.length)job.state='succeeded';
      else if(items.some(i=>i.state==='failed'))job.state='failed';
      else if(items.some(i=>i.state==='cancelled'))job.state='cancelled';
      else job.state='queued';
      job.completed=done;this.dispatchEvent(new CustomEvent('change',{detail:{jobId:job.id,state:job.state,job}}));
    }
    cancel(job){if(!this.jobs.includes(job)||['succeeded','failed','cancelled','unavailable'].includes(job.state))return;job.controller?.abort();for(const item of job.items)if(['queued','ready'].includes(item.state))item.state='cancelled';this.notify(job);}
    remove(job){if(job.running)return;const at=this.jobs.indexOf(job);if(at>=0)this.jobs.splice(at,1);this.dispatchEvent(new CustomEvent('change',{detail:{jobId:job.id,removed:true}}));}
    async runTask(job,produce,save){
      if(job.running||job.unavailable)return;const item=job.items[0],controller=new AbortController();job.controller=controller;job.running=true;item.state='rendering';item.message='';item.progress={phase:t('queue.window.prepare.phase', null, '생성 준비'),value:null};this.notify(job);
      job.retry=()=>this.runTask(job,produce,save);
      const check=()=>{if(controller.signal.aborted)throw new DOMException(t('queue.window.aborted.error', null, '작업을 취소했습니다.'),'AbortError');};
      try{check();const output=await produce({signal:controller.signal,progress:(phase,value)=>{if(job.controller!==controller||controller.signal.aborted||!job.running||item.state!=='rendering')return;item.progress={phase,value:Number.isFinite(value)?Math.max(0,Math.min(1,value)):null};this.notify(job);}});check();item.state='saving';this.notify(job);await save(output,controller.signal);item.state='downloaded';}
      catch(error){item.state=controller.signal.aborted||error.name==='AbortError'?'cancelled':'failed';item.message=error.message;}
      finally{job.running=false;this.notify(job);}
    }
  }
  class PhotoWorkQueueUI {
    static preview(source,fallback){
      const img=document.createElement('img');img.alt='';
      if(!source){if(fallback)img.src=fallback;return img;}
      img.className='copy-preview';
      const update=()=>{if(source.src)img.src=source.src;};
      update();
      if(!source.complete||!source.naturalWidth)source.addEventListener('load',update,{once:true});
      return img;
    }
    constructor(queue,windows){
      this.queue=queue;this.windows=windows;this.dialog=document.createElement('dialog');this.dialog.className='work-queue-window';this.dialog.setAttribute('aria-labelledby','work-queue-title');
      this.dialog.innerHTML='<header class="settings-heading"><h1 id="work-queue-title"></h1><button type="button" class="settings-close">×</button></header><div class="work-queue-list"></div>';
      windows.registerToolWindow('work-queue',this.dialog);this.dialog.querySelector('.settings-close').addEventListener('click',()=>this.dialog.close());this.dialog.addEventListener('close',()=>this.opener?.isConnected&&this.opener.focus({preventScroll:true}));queue.addEventListener('change',()=>this.render());
      const heading=this.dialog.querySelector('.settings-heading');heading.style.cursor='move';heading.style.touchAction='none';heading.tabIndex=0;
      const refresh = () => {
        this.dialog.querySelector('h1').textContent = t('queue.window.header.title', null, '작업큐');
        this.dialog.querySelector('.settings-close').setAttribute('aria-label', t('queue.window.close.aria', null, '작업큐 창 닫기'));
        heading.setAttribute('aria-label',t('queue.window.move.aria', null, '작업큐 창 이동'));
        this.render();
      };
      refresh();
      root.JSPEi18n?.ready?.then(refresh);
      root.JSPEi18n?.onChange(refresh);
      heading.addEventListener('pointerdown',event=>{if(event.button!==0||event.target.closest('button,input,select,a'))return;event.preventDefault();heading.setPointerCapture(event.pointerId);const start=this.dialog.getBoundingClientRect(),x=event.clientX,y=event.clientY;const move=at=>this.moveTo(start.left+at.clientX-x,start.top+at.clientY-y),finish=()=>{heading.removeEventListener('pointermove',move);heading.removeEventListener('pointerup',finish);heading.removeEventListener('pointercancel',finish);heading.removeEventListener('lostpointercapture',finish);if(heading.hasPointerCapture(event.pointerId))heading.releasePointerCapture(event.pointerId);};heading.addEventListener('pointermove',move);heading.addEventListener('pointerup',finish);heading.addEventListener('pointercancel',finish);heading.addEventListener('lostpointercapture',finish);});
      heading.addEventListener('keydown',event=>{if(event.target!==heading||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;event.preventDefault();const r=this.dialog.getBoundingClientRect(),step=event.shiftKey?1:16;this.moveTo(r.left+(event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0),r.top+(event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0));});
      this.dialog.ownerDocument.defaultView.addEventListener('resize',()=>{if(this.dialog.open){const r=this.dialog.getBoundingClientRect();this.moveTo(r.left,r.top);}});
    }
    moveTo(left,top){const r=this.dialog.getBoundingClientRect(),view=this.dialog.ownerDocument.defaultView;Object.assign(this.dialog.style,{margin:'0',right:'auto',bottom:'auto',left:Math.max(12,Math.min(view.innerWidth-r.width-12,left))+'px',top:Math.max(12,Math.min(view.innerHeight-r.height-12,top))+'px'});}
    open(opener){this.opener=opener;this.render();this.windows.showToolWindow(this.dialog);const r=this.dialog.getBoundingClientRect();this.moveTo(r.left,r.top);}
    render(){
      const list=this.dialog.querySelector('.work-queue-list'),scrollTop=list.scrollTop,focused=list.contains(document.activeElement)?document.activeElement.closest('[data-job-id]')?.dataset.jobId:null;list.replaceChildren();if(!this.queue.jobs.length){const empty=document.createElement('p');empty.textContent=t('queue.window.empty.message', null, '대기 중인 작업이 없습니다.');list.append(empty);return;}
      const states={preparing:t('queue.window.jobPreparing.status', null, '준비 중'),queued:t('queue.window.jobQueued.status', null, '대기'),running:t('queue.window.jobRunning.status', null, '처리 중'),cancelling:t('queue.window.jobCancelling.status', null, '취소 중'),succeeded:t('queue.window.jobSucceeded.status', null, '완료'),failed:t('queue.window.jobFailed.status', null, '실패'),cancelled:t('queue.window.jobCancelled.status', null, '취소'),unavailable:t('queue.window.jobUnavailable.status', null, '사용 불가')},items={preparing:t('queue.window.itemPreparing.status', null, '원본·편집 내용 준비 중'),unavailable:t('queue.window.itemUnavailable.status', null, '사용 불가'),queued:t('queue.window.itemQueued.status', null, '대기'),rendering:t('queue.window.itemRendering.status', null, '처리 중'),saving:t('queue.window.itemSaving.status', null, '저장 중'),ready:t('queue.window.itemReady.status', null, '다운로드 준비'),saved:t('queue.window.itemSaved.status', null, '저장됨'),downloaded:t('queue.window.itemDownloaded.status', null, '다운로드 전달'),failed:t('queue.window.itemFailed.status', null, '실패'),cancelled:t('queue.window.itemCancelled.status', null, '취소')};
      for(const job of this.queue.jobs){const row=document.createElement('article');row.dataset.jobId=job.id;row.dataset.jobState=job.state;const title=document.createElement('h2');title.textContent=job.label||(job.kind==='lut-export'?t('queue.window.lut.title', { count: job.items.length }, 'LUT 추출 · {count}장'):t('queue.window.photos.title', { count: job.items.length }, '사진 내보내기 · {count}장'));const state=document.createElement('p');state.className='work-queue-status';state.textContent=t('queue.window.completion.status', { state: states[job.state], completed: job.completed||0, count: job.items.length, percent: job.items.length?Math.round((job.completed||0)/job.items.length*100):0 }, '{state} · 완료 {completed}/{count} · {percent}%');row.append(title,state);
        for(const item of job.items){const line=document.createElement('div');line.className='work-queue-item';const name=document.createElement('span'),meter=document.createElement('progress'),label=document.createElement('span');if(item.thumbnail)name.append(PhotoWorkQueueUI.preview(item.thumbnail));
          name.append([item.copyLabel,item.filename||item.snapshot?.filename||'LUT'].filter(Boolean).join(' · '));const value=item.progress?.value;meter.max=1;meter.setAttribute('aria-label',t('queue.window.progress.aria', { name: name.textContent }, '{name} 진행률'));const active=item.state==='rendering';if(['saving','ready'].includes(item.state)||active&&value==null)meter.removeAttribute('value');else meter.value=['saved','downloaded'].includes(item.state)?1:active?value:0;label.textContent=active?`${item.progress?.phase||t('queue.window.rendering.phase', null, '처리 중')}${value==null?'':' · '+Math.round(value*100)+'%'}`:(job.kind==='raw-nr'&&item.state==='downloaded'?t('queue.window.rawApplied.status', null, 'RAW 작업에 적용됨'):items[item.state]);line.append(name,meter,label);if(item.message){const message=document.createElement('p');message.textContent=item.message;line.append(message);}row.append(line);}
        if(job.description){const note=document.createElement('p');note.textContent=job.description;row.append(note);}
        if(job.unavailable){const reason=document.createElement('p');reason.textContent=job.unavailable;row.append(reason);}
        if(job.state==='queued'&&job.retry){const start=document.createElement('button');start.type='button';start.textContent=t('queue.window.run.label', null, '실행');start.disabled=!!job.retryBlocked?.();start.addEventListener('click',()=>job.retry());row.append(start);}
        const action=document.createElement('button');action.type='button';if(['failed','cancelled'].includes(job.state)){action.textContent=t('queue.window.retry.label', null, '다시 실행');action.disabled=!job.retry||!!job.retryBlocked?.();action.addEventListener('click',()=>job.retry());}else{action.textContent=t('queue.window.cancel.label', null, '취소');action.disabled=!['preparing','queued','running','cancelling'].includes(job.state)||job.state==='cancelling';action.addEventListener('click',()=>this.queue.cancel(job));}row.append(action);list.append(row);
      }
      if(focused)list.querySelector(`[data-job-id="${focused}"] button:not(:disabled)`)?.focus({preventScroll:true});
      list.scrollTop=scrollTop;if(this.dialog.open){const r=this.dialog.getBoundingClientRect();this.moveTo(r.left,r.top);}
    }
  }
  root.PhotoWorkQueue=PhotoWorkQueue;root.PhotoWorkQueueUI=PhotoWorkQueueUI;
})(globalThis);
