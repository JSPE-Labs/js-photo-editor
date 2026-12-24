(function(root) {
  class Renderer {
    constructor(engine, {workerFactory = () => new Worker('/preview-worker.js'), timeout = 120000} = {}) {
      this.engine = engine; this.timeout = timeout; this.sequence = 0;
      this.sources = new WeakMap(); this.sourceSequence = 0; this.loadedSource = null;
      this.pending = null; this.active = null; this.mode = 'worker';
      try {
        this.worker = workerFactory();
        this.worker.onmessage = ({data}) => this.receive(data);
        this.worker.onerror = event => { event.preventDefault?.(); this.fail(); };
        this.worker.onmessageerror = () => this.fail();
      } catch { this.worker = null; this.mode = 'fallback'; }
    }
    render(base, settings, options = {}, onPreview = null) {
      try{this.engine.processing.assertFrame(base);for(const setting of settings)this.engine.processing.assertExecutable(setting);}catch(error){return Promise.reject(error);}
      return new Promise((resolve, reject) => {
        if (this.pending) this.pending.resolve(null);
        this.pending = {id: ++this.sequence, base, settings: structuredClone(settings), options: structuredClone(options), onPreview, resolve, reject};
        if (this.active && this.worker) {
          try { this.worker.postMessage({type: 'cancel', id: this.active.id}); }
          catch { this.fail(); return; }
        }
        this.pump();
      });
    }
    pump() {
      if (this.active || !this.pending) return;
      const job = this.active = this.pending; this.pending = null;
      if (!this.worker) {
        try {
          const input = this.engine.render(job.base, job.settings.slice(0, -1));
          const frame = this.engine.render(input, job.settings.slice(-1));
          this.receive({id: job.id, input, frame, stats: {mode: 'fallback', reused: 0}});
        } catch (error) { this.active = null; job.reject(error); this.pump(); }
        return;
      }
      if (!this.sources.has(job.base)) this.sources.set(job.base, ++this.sourceSequence);
      const sourceId = this.sources.get(job.base);
      const message = {type: 'render', id: job.id, sourceId, settings: job.settings, options: job.options};
      root.JspeAIWorkspaceUI?.attachMattes(message);
      if (sourceId !== this.loadedSource) message.base = job.base;
      this.loadedSource = sourceId;
      this.timer = setTimeout(() => this.fail(), this.timeout);
      try { this.worker.postMessage(message); } catch { this.fail(); }
    }
    receive(data) {
      if (!this.active || data.id !== this.active.id) return;
      if (data.error) {
        if(['PROCESSING_MODEL_UNSUPPORTED','UNKNOWN_PROCESSING_MODEL'].includes(data.code)){clearTimeout(this.timer);const job=this.active;this.active=null;this.loadedSource=null;job.reject(Object.assign(Error(data.error),{code:data.code}));this.pump();return;}
        this.fail(); return;
      }
      if(data.phase === 'preview') {
        this.active.preview = data;
        if(!this.pending) {
          try { this.active.onPreview?.(data); } catch { this.fail(); }
        }
        return;
      }
      clearTimeout(this.timer);
      const job = this.active; this.active = null;
      job.resolve(data.cancelled || this.pending ? null : {...job.preview, ...data});
      this.pump();
    }
    fail() {
      clearTimeout(this.timer); this.worker?.terminate(); this.worker = null; this.mode = 'fallback';
      const job = this.active; this.active = null;
      if (job) { if (this.pending) job.resolve(null); else this.pending = job; }
      this.pump();
    }
    dispose() {
      clearTimeout(this.timer); this.worker?.terminate(); this.worker = null;
      this.active?.resolve(null); this.pending?.resolve(null); this.active = this.pending = null;
    }
  }
  root.PreviewRenderer = Renderer;
  if (typeof module === 'object' && module.exports) module.exports = Renderer;
})(typeof globalThis === 'object' ? globalThis : this);
