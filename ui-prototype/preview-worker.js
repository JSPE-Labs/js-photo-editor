importScripts('/color-engine.js','/scene-tone.js','/scene-balance.js','/scene-curves.js','/scene-oklab.js','/scene-wheels.js','/scene-lut.js','/scene-film.js','/scene-effects.js','/scene-optics.js','/scene-color.js', '/preview-cache.js', '/display-mapping.js','/display-color.js','/hdr-presentation.js');
// Older local fixture servers may not yet expose the new analysis asset.
try { importScripts('/preview-analysis.js'); } catch { /* Preserve the existing Worker render path. */ }
const transfers = self.PreviewAnalysis?.transfers || function collect(value, buffers = new Set()) {
  if(ArrayBuffer.isView(value)) buffers.add(value.buffer);
  else if(value && typeof value === 'object') for(const child of Object.values(value)) collect(child, buffers);
  return [...buffers];
};
const cache = new PreviewCache.Cache(AdvancedColorEngine);
let source = null, sourceId = null, cancelledId = null;
self.onmessage = async ({data}) => {
  if (data.type === 'cancel') { cancelledId = data.id; return; }
  if (data.type !== 'render') return;
  const {id, settings} = data;
  try {
    if (data.aiMattes && !self.JspeAIMask) importScripts('/ai-mask.js');
    self.JspeAIMaskCache = data.aiMattes;
    if (data.base) { source = data.base; sourceId = data.sourceId; }
    if (!source || sourceId !== data.sourceId) throw Error('Preview source is unavailable');
    const result = await cache.render(source, settings, {
      cancelled: () => cancelledId === id,
      yieldStage: () => new Promise(resolve => setTimeout(resolve, 0)),
    });
    // Cached buffers stay in the worker. Only outgoing copies are transferred.
    if (!result) { self.postMessage({id, cancelled: true}); return; }
    const options = data.options || {};
    const input = {...result.input, data: result.input.data.slice()};
    const frame = {...result.frame, data: result.frame.data.slice()};
    if(options.presentation) {
      const prepared = HDRPresentation.prepare(result.frame, options.presentation);
      frame.presentation = {...prepared, bytes:prepared.bytes.slice(), floats:prepared.floats?.slice() || null};
    }
    const preview = {id, input, frame, stats:result.stats};
    if(options.earlyPreview) self.postMessage({...preview,phase:'preview'}, transfers(preview));
    const analysis = options.analysis && self.PreviewAnalysis ? await PreviewAnalysis.prepare(AdvancedColorEngine, result.frame, options.analysis, () => cancelledId === id) : null;
    if(cancelledId === id){ self.postMessage({id, cancelled:true}); return; }
    const reply = options.earlyPreview ? {id,phase:'complete',analysis,stats:result.stats} : {...preview,analysis};
    self.postMessage(reply, transfers(reply));
  } catch (error) { self.postMessage({id, error: String(error.stack || error),code:error.code}); }
};
