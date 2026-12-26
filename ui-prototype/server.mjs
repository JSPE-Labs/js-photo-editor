import http from 'node:http';
import {resolve} from 'node:path';
import { readFile, readFileSync, watch, existsSync, statSync, createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildDefaultRawCatalog } from './default-raw-catalog.mjs';
const t = (key, params, fallback) => {
  if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
  const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
  return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
};

const page = fileURLToPath(new URL('./index.html', import.meta.url));
// Worktrees do not contain ignored photo inputs. Reuse only this repository's
// primary checkout inputs, without creating or changing its assets junction.
const inputRoots=[fileURLToPath(new URL('../',import.meta.url))];
try{const gitdir=readFileSync(path.join(inputRoots[0],'.git'),'utf8').trim().match(/^gitdir: (.+)$/)?.[1];if(gitdir){const common=path.resolve(gitdir,readFileSync(path.join(gitdir,'commondir'),'utf8').trim()),primary=path.dirname(common);if(!inputRoots.includes(primary))inputRoots.push(primary);}}catch{/* Standalone checkout uses its own inputs. */}
const settingsHistory = fileURLToPath(new URL('./settings-history.js', import.meta.url));
const assets = new Map(['/i18n.js', '/locales/ko.json', '/locales/en.json', '/locales/ja.json', '/locales/zh-Hans.json', '/locales/zh-Hant.json', '/storage-schema.js', '/color-engine.js', '/preview-renderer.js', '/preview-worker.js', '/preview-cache.js', '/advanced-ui.js', '/photo-catalog.js', '/preset-library.js', '/panel-windows.js', '/hdr-presentation.js', '/sd-card-import.js', '/google-drive-client.js', '/app-shell.js', '/command-palette.js', '/style-transfer.js', '/style-transfer-ui.js'].map(route => [route, fileURLToPath(new URL(`.${route}`, import.meta.url))]));
assets.set('/display-mapping-ui.js',fileURLToPath(new URL('./display-mapping-ui.js',import.meta.url)));
assets.set('/scene-analysis.js',fileURLToPath(new URL('./scene-analysis.js',import.meta.url)));
assets.set('/auto-adjust.js',fileURLToPath(new URL('./auto-adjust.js',import.meta.url)));
assets.set('/display-mapping.js',fileURLToPath(new URL('./display-mapping.js',import.meta.url)));
for(const name of ['web-nr-core.js','web-nr-client.mjs','web-nr-worker.mjs','web-nr-hotpixel.mjs','web-nr-tensor-input.js','web-nr-mode-input.js','web-nr-parameter-input.js','web-nr-fold-input.js','web-nr-local-model.js','web-nr-mixed-graph.js','web-nr-mixed-client.mjs','web-nr-mixed-worker.mjs','web-nr-direct-webgpu.mjs','web-nr-mixed-pacing.mjs'])assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
assets.set('/web-nr-mixed-profile.js',fileURLToPath(new URL('./web-nr-mixed-profile.js',import.meta.url)));
const webRuntimeAssets=new URL('./web-nr/assets.json',import.meta.url);
if(existsSync(webRuntimeAssets))for(const name of Object.keys(JSON.parse(readFileSync(webRuntimeAssets,'utf8')))){
  if(!/^[A-Za-z0-9_./-]+$/.test(name)||name.split('/').some(part=>!part||part==='.'||part==='..'))throw Error('Invalid Web NR asset path');
  assets.set('/web-nr/'+name,fileURLToPath(new URL('./web-nr/'+name,import.meta.url)));
}
assets.set('/display-color.js',fileURLToPath(new URL('./display-color.js',import.meta.url)));
for(const name of ['thumbnail-pipeline.js','thumbnail-worker.js'])assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
for(const name of ['lightroom-import.js','lightroom-client.js','lightroom-worker.js','lightroom-ui.js','lightroom-import.css','vendor/sql.js/sql-wasm.js','vendor/sql.js/sql-wasm.wasm'])assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
assets.set('/display-diagnostic.js',fileURLToPath(new URL('./display-diagnostic.js',import.meta.url)));
assets.set('/scene-curve-analysis.js',fileURLToPath(new URL('./scene-curve-analysis.js',import.meta.url)));
assets.set('/scene-curve-axis.js',fileURLToPath(new URL('./scene-curve-axis.js',import.meta.url)));
assets.set('/work-properties.js',fileURLToPath(new URL('./work-properties.js',import.meta.url)));
assets.set('/work-recipes.js',fileURLToPath(new URL('./work-recipes.js',import.meta.url)));
assets.set('/frame-cache.js',fileURLToPath(new URL('./frame-cache.js',import.meta.url)));
assets.set('/scene-raster-source.js',fileURLToPath(new URL('./scene-raster-source.js',import.meta.url)));
for(const name of ['raw-default-profile.js','scene-tone.js','scene-balance.js','scene-curves.js','scene-oklab.js','scene-wheels.js','scene-film.js','scene-effects.js','scene-optics.js','lensfun-db.json','lensfun-LICENSE.txt','scene-wheel-ui.js','scene-oklab-probe.js','scene-oklab-shaders.js','scene-curve-shaders.js','scene-lut.js','scene-lut-document.js','scene-lut-ui.js','preset-store.js','scene-color.js','scene-region.js','scene-raw-profile.js','scene-raw-shaders.js','scene-raw-cpu.js','scene-raw-cpu.wasm','scene-raw-gpu.js','scene-raw-producer.js'])assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
for(const name of ['acs-default-policy.js','acs-device-info.js','ainr-runtime.js','ainr-compare-view.js','ainr-compare-worker.js','legacy-raw-nr-producer.mjs','work-profile-compatibility.js','ainr-execution.js','raw-delta-work.js','scene-normalized-bayer.js','raw-nr-contract.js','raw-nr-profiles.js','raw-nr-sensor.js','raw-nr-worker.mjs','scene-source-wb.js','scene-gamut-map.js','scene-work.js','scene-presentation.js','scene-gpu.js','scene-preview.js','scene-preview-worker.js','scene-export.mjs'])assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
for(const name of ['libraw.js','libraw.wasm','decoder-version.js'])assets.set('/vendor/libraw-scene/'+name,fileURLToPath(new URL('./vendor/libraw-scene/'+name,import.meta.url)));
for(const name of ['ai-runtime.js','ai-model-manifest.js','ai-culling.js','ai-mask.js','ai-healing.js','ai-upscale.js','ai-workspace-ui.js','export-settings.js','work-queue.js','export-manager.js','export-manager.css'])assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
assets.set('/filmstrip-actions.js',fileURLToPath(new URL('./filmstrip-actions.js',import.meta.url)));
for(const name of ['catalog-model.js','catalog-store.js','photo-markings.js','photo-markings.css'])assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
for(const name of ['demo-prefit.mjs','demo-tutorial.js','sample-luts/warm-film.cube','sample-luts/cool-twilight.cube','sample-luts/matte-editorial.cube','export-engine.mjs','export-worker.mjs','export-render.mjs','export-codecs.mjs','export-binary.mjs','export-metadata.mjs','export-srgb.icc'])assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
for(const name of ['export-color.js','export-exr.mjs','export-dng.mjs'])assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
const exportVendor=JSON.parse(readFileSync(new URL('./vendor/export-codecs/manifest.json',import.meta.url),'utf8'));
for(const item of exportVendor)for(const name of Object.keys(item.files)){const folder={'@jsquash/jpeg':'jpeg','@jsquash/webp':'webp',fflate:'fflate'}[item.package],route=`/vendor/export-codecs/${folder}/${name}`;assets.set(route,fileURLToPath(new URL('.'+route,import.meta.url)));}
for(const name of ['execution-coordinator.js','linear-dng-reader.mjs','raw-import.js','raw-worker.js','raw-frame.js','raw-region-provider.js','raw-region-worker.js','vendor/libraw-wasm/libraw.js','vendor/libraw-wasm/libraw.wasm']) assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
for(const name of ['live-view-actions.js','ui-scale.js','raw-gpu-client.js','raw-gpu-worker.js','raw-gpu-develop.js','raw-gpu-shaders.js','raw-gpu-cbrt.bin'])assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
for(const name of ['branding/js-photo-editor-final.svg','branding/favicon-final.ico','branding/favicon-final-32.png'])assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
const sampleAssets = new Map();
assets.set('/settings-history.js',settingsHistory);
assets.set('/live-view-progress.js',fileURLToPath(new URL('./live-view-progress.js',import.meta.url)));
assets.set('/product-version.js',fileURLToPath(new URL('./product-version.js',import.meta.url)));
assets.set('/changelog-data.js',fileURLToPath(new URL('./changelog-data.js',import.meta.url)));
assets.set('/mobile-workspace.js',fileURLToPath(new URL('./mobile-workspace.js',import.meta.url)));
const defaultRawCatalog = buildDefaultRawCatalog();
assets.set('/preview-analysis.js', fileURLToPath(new URL('./preview-analysis.js', import.meta.url)));
for(const name of ['gpu-shaders.js','gpu-preview.js','gpu-controller.js']) assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
const sampleCatalog = JSON.parse(readFileSync(new URL('./photo-catalog.json', import.meta.url), 'utf8'));
for(const name of ['viewport-preview.js','viewport-tiles.js','viewport-worker.js','viewport-client.js']) assets.set('/'+name,fileURLToPath(new URL('./'+name,import.meta.url)));
// Only the exact, previously selected catalog sources may be requested.
const originals = new Map();
try {
  const inventoryPath=inputRoots.map(root=>path.join(root,'ui-prototype/evidence/real-photo-catalog.json')).find(existsSync);
  const inventory=JSON.parse(readFileSync(inventoryPath,'utf8'));
  for(const photo of sampleCatalog) {
    const entry=inventory.entries.find(item=>item.id===photo.id&&item.filename===photo.filename);
    if(entry&&existsSync(entry.source))originals.set(`/originals/${photo.id}.jpg`,entry.source);
  }
} catch { /* A portable checkout can still use previews without original inputs. */ }
for (const sample of sampleCatalog) for (const route of [sample.url, sample.thumbnail]) {
  if (!/^\/samples\/photo-\d{3}(?:-thumb)?\.jpg$/.test(route)) throw new Error('Invalid local photo route');
  const candidates=inputRoots.map(root=>path.join(root,'ui-prototype/assets/photo-examples',route.split('/').pop()));
  sampleAssets.set(route,candidates.find(existsSync)||candidates[0]);
}
const modelName='selected-modes.jspe-mixed', modelUrl='/web-nr/'+modelName;
const modelCandidates=[
  process.env.JSPE_WEB_NR_MODEL,+modelName,
  fileURLToPath(new URL('../.cache/web-nr-model/'+modelName,import.meta.url)),
  fileURLToPath(new URL('./web-nr/'+modelName,import.meta.url)),+modelName,+modelName
].filter(Boolean);
function findWebModel(){
  for(const file of modelCandidates){
    try{
      const info=statSync(file);
      if(info.isFile()&&info.size>0)return {file,size:info.size};
    }catch{/* The optional local model may be on a disconnected drive. */}
  }
}
const clients = new Set();
import { routes, locate, availability, containedFile } from './ai-delivery.mjs';
const local = path.dirname(page);
const noticeRoot = path.join(local, '../desktop-prototype/notices/ai-models');
const notices = new Set(['HUSTVL-LICENSE-1.0.txt', 'PROVENANCE.md', 'THIRD-PARTY-LICENSES.txt']);
const dirs = {
  models: [process.env.JSPE_AI_MODELS_DIR, path.join(local, 'ai-models'),
  ].find(dir => dir && existsSync(dir)),
  ort: [process.env.JSPE_ORT_WEB_DIST, path.join(local, 'vendor/onnxruntime-web'),
  ].find(dir => dir && ['ort-wasm-simd-threaded.asyncify.wasm', 'asyncify-wasm-parts'].some(name => existsSync(path.join(dir, name)))),
};
for (const name of ['ai-ort-loader.js', 'ai-ort-worker.mjs', ...['ort.webgpu.min.mjs', 'ort-wasm-simd-threaded.asyncify.mjs', 'LICENSE', 'PROVENANCE.md']
  .map(file => 'vendor/onnxruntime-web/' + file)]) assets.set('/' + name, path.join(local, name));

const server = http.createServer((request, response) => {
  response.setHeader('Cross-Origin-Opener-Policy','same-origin');
  response.setHeader('Cross-Origin-Embedder-Policy','require-corp');
  if(request.url==='/web-nr/default-model.json'||request.url===modelUrl){
    if(!['GET','HEAD'].includes(request.method)){response.writeHead(405,{Allow:'GET, HEAD'}).end();return;}
    const model=findWebModel();
    if(request.url!==modelUrl){
      response.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
      response.end(JSON.stringify({available:!!model,url:modelUrl,name:modelName}));return;
    }
    if(!model){response.writeHead(404).end();return;}
    response.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':model.size,'Cache-Control':'private, max-age=3600'});
    if(request.method==='HEAD'){response.end();return;}
    const stream=createReadStream(model.file);
    response.on('close',()=>stream.destroy());
    stream.on('error',()=>response.destroy());
    stream.pipe(response);return;
  }
  const pathname=request.url.split('?')[0];
  if (pathname.startsWith('/notices/ai-models/')) {
    if (!['GET','HEAD'].includes(request.method)) return response.writeHead(405, { Allow:'GET, HEAD' }).end();
    const name = pathname.slice('/notices/ai-models/'.length);
    const file = notices.has(name) && containedFile(noticeRoot, name);
    if (!file) return response.writeHead(404).end();
    return readFile(file, (error, body) => {
      if (error) return response.writeHead(404).end();
      response.writeHead(200, { 'Content-Type':'text/plain; charset=utf-8', 'Content-Length':body.length,
        'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' }).end(request.method === 'HEAD' ? undefined : body);
    });
  }
  if (pathname.startsWith('/ai-models/') || pathname.startsWith('/vendor/onnxruntime-web/asyncify-wasm-parts/')) {
    if (!['GET','HEAD'].includes(request.method)) return response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    if (pathname === '/ai-models/availability.json') {
      const body = JSON.stringify(availability(dirs));
      return response.writeHead(200, { 'Content-Type':'application/json', 'Content-Length':Buffer.byteLength(body),
        'Cache-Control':'no-store' }).end(request.method === 'HEAD' ? undefined : body);
    }
    const part = routes.get(pathname);
    const source = part && locate(part, dirs);
    if (!source) return response.writeHead(404).end();
    response.writeHead(200, { 'Content-Type':'application/octet-stream', 'Content-Length':part.bytes,
      'Cross-Origin-Resource-Policy':'cross-origin', 'Access-Control-Allow-Origin':'*',
      'Cache-Control':'public, max-age=3600' });
    if (request.method === 'HEAD') return response.end();
    const stream = createReadStream(source.file, { start:source.start, end:source.start + part.bytes - 1 });
    response.on('close', () => stream.destroy());
    stream.on('error', () => response.destroy());
    return stream.pipe(response);
  }
  if(defaultRawCatalog.routes.has(pathname)) {
    const entry=defaultRawCatalog.routes.get(pathname);
    let st;
    try{st=statSync(entry.path,{bigint:true});}catch{response.writeHead(404).end();return;}
    const headers={'Content-Type':entry.type,'Cache-Control':'no-store','Content-Length':String(st.size),
      'X-JSPE-File-Size':String(st.size),'X-JSPE-File-Mtime':st.mtimeNs.toString()};
    if(request.method==='HEAD'){response.writeHead(200,headers).end();return;}
    readFile(entry.path,(error,content)=>{
      if(error){response.writeHead(404).end(t('host.http.sample.error', null, 'Local sample unavailable'));return;}
      if(BigInt(content.length)!==st.size){response.writeHead(409).end();return;}
      response.writeHead(200,headers);response.end(content);
    });return;
  }
  if(request.url==='/originals/manifest.json') {
    response.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    response.end(JSON.stringify(sampleCatalog.map(photo=>({id:photo.id,url:originals.has(`/originals/${photo.id}.jpg`)?`/originals/${photo.id}.jpg`:null}))));return;
  }
  if(originals.has(request.url)) {
    readFile(originals.get(request.url),(error,content)=>{if(error){response.writeHead(404).end();return;}response.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'private, max-age=3600'});response.end(content);});return;
  }
  if (request.url === '/updates') {
    response.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    response.write(': connected\n\n');
    clients.add(response);
    request.on('close', () => clients.delete(response));
    return;
  }
  if (request.url.split('?')[0] === '/google-oauth-callback') {
    response.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
    response.end('<!doctype html><meta charset="utf-8"><title data-i18n="host.google.callback.title">Google 연결</title><script defer src="/i18n.js"></script><script src="/google-drive-client.js"></script><span data-i18n="host.google.callback.message">라이브러리 창으로 돌아가세요.</span>');
    return;
  }
  if (assets.has(request.url)) {
    const file = containedFile(local, path.relative(local, assets.get(request.url)));
    if (!file) return response.writeHead(404).end();
    readFile(file, (error, content) => {
      if (error) { response.writeHead(500).end(t('host.http.preview.error', null, 'Unable to read preview code.')); return; }
      response.writeHead(200, { 'Content-Type': request.url.endsWith('.wasm') ? 'application/wasm' : request.url.endsWith('.svg') ? 'image/svg+xml' : request.url.endsWith('.png') ? 'image/png' : request.url.endsWith('.ico') ? 'image/x-icon' : (request.url.endsWith('.bin')||request.url.endsWith('.f32')) ? 'application/octet-stream' : request.url.endsWith('.icc')?'application/vnd.iccprofile':request.url.endsWith('.json')?'application/json; charset=utf-8':(request.url.endsWith('.txt')||request.url.endsWith('.cube'))?'text/plain; charset=utf-8':request.url.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(request.url==='/photo-catalog.js'
        ? content.toString('utf8')+'\nwindow.PhotoSamples.unshift(...'+JSON.stringify(defaultRawCatalog.photos)+');\n'
        : content);
    });
    return;
  }
  if (sampleAssets.has(request.url)) {
    readFile(sampleAssets.get(request.url), (error, content) => {
      if (error) { response.writeHead(404).end(t('host.http.original.error', null, 'Preview unavailable; reconnect original.')); return; }
      response.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600' });
      response.end(content);
    });
    return;
  }
  if (!['/', '/index.html'].includes(request.url.split('?')[0])) {
    response.writeHead(404).end();
    return;
  }
  readFile(page, (error, content) => {
    if (error) {
      response.writeHead(500).end(t('host.http.page.error', null, 'Unable to read UI prototype.'));
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    response.end(content);
  });
});

let refreshTimer;
if(process.env.REA_PREVIEW_WATCH!=='0')watch(fileURLToPath(new URL('.', import.meta.url)), (_, name) => {
  if (!name || !/\.(html|js)$/.test(String(name))) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    for (const client of clients) client.write('event: refresh\ndata: changed\n\n');
  }, 120);
});
const port = Number(process.env.REA_PREVIEW_PORT || 4173);
server.listen(port, '127.0.0.1', () => console.log(`Local: http://127.0.0.1:${server.address().port}`));
