(function(root){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  // Tokens are transient consumers of real jobs, never persisted Work fields.
  class LiveViewProgress {
    constructor(host,{requestFrame,cancelFrame}={}){
      this.host=host;this.jobs=new Map();this.curveWaits=new Map();this.serial=0;this.photoId=null;this.frame=null;this.disposed=false;
      this.requestFrame=requestFrame||((callback)=>host.ownerDocument.defaultView.requestAnimationFrame(callback));
      this.cancelFrame=cancelFrame||((id)=>host.ownerDocument.defaultView.cancelAnimationFrame(id));
      const doc=this.document=host.ownerDocument;this.row=doc.createElement('div');this.row.className='preview-operation';this.row.hidden=true;
      this.label=doc.createElement('span');this.label.className='preview-operation-label';this.label.setAttribute('role','status');this.label.setAttribute('aria-live','polite');
      this.meter=doc.createElement('progress');this.meter.max=1;this.meter.setAttribute('aria-label',t('progress.current.aria', null, '현재 작업 진행률'));this.row.append(this.label,this.meter);host.prepend(this.row);
      this.visibility=()=>{if(!this.host.ownerDocument.hidden)this.flush();};doc.addEventListener('visibilitychange',this.visibility);
      this.stopLocale=globalThis.JSPEi18n?.onChange?.(()=>this.flush());
      globalThis.JSPEi18n?.ready?.then(()=>this.flush());
    }
    select(photoId){if(this.photoId===photoId)return;this.photoId=photoId||null;this.flush();}
    begin({photoId,lane,phase,version,generation}){
      const token=Object.freeze({id:++this.serial,photoId,lane,version,generation});
      if(!this.disposed&&photoId&&lane){
        for(const job of this.jobs.values())if(job.token.photoId===photoId){
          if(job.state!=='running')this.jobs.delete(photoId+'\0'+job.token.lane);
          else job.superseded=true;
        }
        this.jobs.set(photoId+'\0'+lane,{token,phase,value:null,state:'running'});this.schedule();
      }
      return token;
    }
    job(token){const job=this.jobs.get(token?.photoId+'\0'+token?.lane);return job?.token===token?job:null;}
    update(token,phase,value=null){const job=this.job(token);if(!job||job.state!=='running')return;
      job.phase=phase;job.value=Number.isFinite(value)&&value>=0&&value<=1?value:null;this.schedule();
    }
    end(token,error){const job=this.job(token);if(!job||job.state!=='running')return;
      if(error&&!job.superseded){job.state=error.name==='AbortError'?'cancelled':'failed';job.error=String(error.message||error);job.value=null;}
      else this.jobs.delete(token.photoId+'\0'+token.lane);
      this.flush();
    }
    retire(token){if(this.job(token)){this.jobs.delete(token.photoId+'\0'+token.lane);this.flush();}}
    invalidateView(photoId,version){
      for(const job of this.jobs.values())if(['preview','detail','curve'].includes(job.token.lane)&&(job.token.photoId!==photoId||job.token.version!==version))this.jobs.delete(job.token.photoId+'\0'+job.token.lane);
      for(const [token,cancel] of this.curveWaits)if(token.photoId!==photoId||token.version!==version)cancel();
      this.flush();
    }
    async waitForCurve(token,run,owner){
      // The preview owns the shared RAW open. Only cancel this plot's
      // subscription, including work already running after the open.
      const controller=new AbortController(),{signal}=controller;
      const cancel=()=>controller.abort(owner?.reason||new DOMException(t('progress.curve.cancelled', null, 'Curve input superseded'),'AbortError'));
      const deadline=Date.now()+120000;
      const expire=()=>controller.abort(Object.assign(Error(t('progress.curve.timeout', null, '커브 입력 분석 시간이 초과되었습니다.')),{code:'CURVE_HISTOGRAM_TIMEOUT'}));
      const resume=()=>{if(Date.now()>=deadline)expire();};
      const timer=setTimeout(expire,120000);
      this.curveWaits.set(token,cancel);
      this.document.addEventListener('visibilitychange',resume);
      owner?.addEventListener('abort',cancel,{once:true});
      try{
        if(owner?.aborted||this.disposed)cancel();
        signal.throwIfAborted();
        const stopped=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
        const pending=run(token,signal);
        const result=await Promise.race([pending,stopped]);
        signal.throwIfAborted();
        return result;
      }finally{
        clearTimeout(timer);this.curveWaits.delete(token);
        this.document.removeEventListener('visibilitychange',resume);
        owner?.removeEventListener('abort',cancel);
      }
    }
    async track(context,run){
      const token=this.begin(context);
      try{
        const result=await (context.lane==='curve'?this.waitForCurve(token,run,context.signal):run(token));
        this.end(token);return result;
      }catch(error){this.end(token,error);throw error;}
    }
    schedule(){if(this.disposed||this.frame!==null)return;this.frame=this.requestFrame(()=>{this.frame=null;this.render();});}
    flush(){if(this.frame!==null){this.cancelFrame(this.frame);this.frame=null;}if(!this.disposed)this.render();}
    render(){
      const selected=[...this.jobs.values()].filter(job=>job.token.photoId===this.photoId);
      // An independent background lane cannot contribute its percentage.
      const active=selected.filter(job=>job.state==='running'),job=(active.length?active:selected).sort((a,b)=>b.token.id-a.token.id)[0];
      this.row.hidden=!job;if(!job){this.meter.setAttribute('aria-label',t('progress.current.aria', null, '현재 작업 진행률'));this.label.textContent='';this.meter.removeAttribute('value');return;}
      const running=job.state==='running',value=job.value;
      Object.assign(this.row.dataset,{jobId:String(job.token.id),photoId:job.token.photoId,lane:job.token.lane,state:job.state});
      const phase = typeof job.phase === 'function' ? job.phase() : job.phase;
      this.label.textContent = running ? (value === null ? phase : t('progress.running.label', { phase, percent: Math.round(value*100) }, '{phase} · {percent}%'))
        : job.state === 'failed' ? t('progress.failed.label', { phase }, '{phase} · 실패') : t('progress.cancelled.label', { phase }, '{phase} · 취소됨');
      this.label.title=job.error||'';this.meter.hidden=!running;
      if(value===null)this.meter.removeAttribute('value');else this.meter.value=value;
      this.meter.setAttribute('aria-label',t('progress.phase.aria', { phase }, '{phase} 진행률'));
    }
    bindQueue(queue){
      const attempts=new Map();
      const change=event=>{const {job,jobId,removed}=event.detail||{};
        if(removed){this.retire(attempts.get(jobId)?.token);attempts.delete(jobId);return;}
        if(job?.kind!=='raw-nr'||!job.request?.photoId)return;
        const previous=attempts.get(job.id),identity=job.controller||job;
        let attempt=previous;
        if(!attempt||attempt.identity!==identity){if(previous)this.retire(previous.token);attempt={identity,token:this.begin({...job.request,lane:'ainr',phase:() => t('progress.ainr.waiting', null, 'AINR 대기')})};attempts.set(job.id,attempt);}
        const token=attempt.token,item=job.items?.[0];
        if(['failed','cancelled','unavailable'].includes(job.state)){const error=Object.assign(Error(item?.message||job.unavailable||job.state),{name:job.state==='cancelled'?'AbortError':'Error'});this.end(token,error);}
        else if(job.state==='succeeded')this.end(token);
        else this.update(token,job.state==='cancelling'?() => t('progress.ainr.cancelling', null, 'AINR 취소 중'):job.state==='queued'?() => t('progress.ainr.queued', null, 'AINR 대기'):item?.state==='saving'?() => t('progress.ainr.saving', null, 'AINR 적용 확정'):item?.progress?.phase||(() => t('progress.ainr.preparing', null, 'AINR 준비')),job.state==='running'&&item?.state==='rendering'?item.progress?.value:null);
      };
      queue.addEventListener('change',change);for(const job of queue.jobs)change({detail:{job}});
      const stop=()=>queue.removeEventListener('change',change);this.stopQueue?.();this.stopQueue=stop;return stop;
    }
    dispose(){for(const cancel of this.curveWaits.values())cancel();this.stopQueue?.();this.stopLocale?.();this.document.removeEventListener('visibilitychange',this.visibility);if(this.frame!==null)this.cancelFrame(this.frame);this.frame=null;this.jobs.clear();this.disposed=true;this.row.remove();}
  }
  root.LiveViewProgress=LiveViewProgress;
})(globalThis);
