import {readdir,readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export const desktopRuntimeFiles=['desktop-nr-client.mjs','desktop-adapter.js','desktop-titlebar.mjs','desktop-titlebar.css','desktop-tool.html','desktop-tool.css','desktop-tools.mjs','desktop-geometry.mjs','desktop-display-diagnostic.mjs','desktop-hdr-trial.mjs','desktop-gpu-probe.html','desktop-gpu-probe.mjs','desktop-gpu-probe-worker.mjs','desktop-gpu-probe-support.mjs','desktop-gpu-probe.wasm','desktop-web-nr.mjs','desktop-web-host-check.html','desktop-web-host-check.mjs','desktop-web-host-check-worker.mjs'];
export const desktopRuntimeDependencies=Object.freeze({
  'index.html':['i18n.js', 'execution-coordinator.js', 'command-palette.js', 'drag-snap-helper.js', 'scene-gpu-analysis.js', 'locales/ko.json', 'locales/en.json', 'locales/ja.json', 'ai-runtime.js', 'ai-model-manifest.js', 'ai-culling.js', 'ai-mask.js', 'ai-healing.js', 'ai-upscale.js', 'ai-ort-loader.js', 'ai-workspace-ui.js', 'advanced-ui.js', 'app-shell.js', 'filmstrip-actions.js', 'live-view-actions.js', 'panel-windows.js', 'ainr-compare-view.js', 'photo-markings.css'],
  'scene-gpu.js':['scene-gpu-analysis.js'],
  'ai-ort-loader.js':['vendor/onnxruntime-web/ort.webgpu.min.mjs','vendor/onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs'],
  'scene-color.js':['scene-film.js','scene-effects.js','scene-optics.js'],
  'scene-optics.js':['lensfun-db.json','lensfun-LICENSE.txt'],
  'desktop-gpu-probe.html':['desktop-gpu-probe.mjs'],
  'desktop-gpu-probe.mjs':['desktop-gpu-probe-worker.mjs'],
  'desktop-gpu-probe-worker.mjs':['desktop-gpu-probe-support.mjs','desktop-gpu-probe.wasm'],
  'desktop-web-host-check.html':['desktop-web-host-check.mjs','catalog-store.js','work-recipes.js','scene-work.js','ainr-runtime.js'],
  'desktop-web-host-check.mjs':['desktop-web-host-check-worker.mjs','desktop-web-nr.mjs','web-nr-mixed-worker.mjs'],
});
export function runtimeAssetName(name){
  if(typeof name!=='string'||!name||name.includes('\\')||/[?#%:]/.test(name)||name.startsWith('/')||name.split('/').some(part=>!part||part==='.'||part==='..'))throw Error('Invalid local runtime asset: '+name);
  return name;
}
export async function writeRuntimeAddition(directory,name,bytes){
  runtimeAssetName(name);const target=path.join(directory,name);
  await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes);
}
export function runtimeDependencyGraph(extra={},names){
  if(!extra||typeof extra!=='object'||Array.isArray(extra))throw Error('Invalid runtime dependency graph');
  const graph={};
  // Historical desktop pins predate the optional demo, AI worker, and linear DNG reader modules.
  const demo=!names||names.includes('ui-prototype/demo-prefit.mjs') ? {
    'index.html':['demo-prefit.mjs','raw-frame.js'],
    'demo-prefit.mjs':['vendor/export-codecs/fflate/esm/browser.js']
  } : {};
  const aiWorker=!names||names.includes('ui-prototype/ai-ort-worker.mjs') ? {
    'index.html':['ai-ort-worker.mjs'],
    'ai-runtime.js':['ai-ort-worker.mjs'],
    'ai-ort-worker.mjs':['vendor/onnxruntime-web/ort.webgpu.min.mjs','vendor/onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs']
  } : {};
  const linearDng=!names||names.includes('ui-prototype/linear-dng-reader.mjs') ? {
    'raw-worker.js':['linear-dng-reader.mjs'],
    'raw-region-worker.js':['linear-dng-reader.mjs'],
    'scene-raw-producer.js':['linear-dng-reader.mjs'],
    'linear-dng-reader.mjs':['vendor/export-codecs/fflate/esm/browser.js']
  } : {};
  const sceneRawCpu=!names||names.includes('ui-prototype/scene-raw-cpu.js') ? {
    'scene-raw-gpu.js':['scene-raw-cpu.js'],
    'scene-raw-producer.js':['scene-raw-cpu.js'],
    ...(!names||names.includes('ui-prototype/scene-raw-cpu.wasm') ? {'scene-raw-cpu.js':['scene-raw-cpu.wasm']} : {})
  } : {};
  const tutorial=!names||names.includes('ui-prototype/demo-tutorial.js') ? {
    'index.html':['demo-tutorial.js','sample-luts/warm-film.cube','sample-luts/cool-twilight.cube','sample-luts/matte-editorial.cube']
  } : {};
  const zhLocales=!names||names.includes('ui-prototype/locales/zh-Hans.json')||names.includes('ui-prototype/locales/zh-Hant.json') ? {
    'index.html':['locales/zh-Hans.json','locales/zh-Hant.json']
  } : {};
  for(const group of [desktopRuntimeDependencies,demo,aiWorker,linearDng,sceneRawCpu,tutorial,zhLocales,extra])for(const [name,dependencies]of Object.entries(group)){
    runtimeAssetName(name);if(!Array.isArray(dependencies))throw Error('Invalid dependency list: '+name);
    graph[name]=[...new Set([...(graph[name]||[]),...dependencies.map(runtimeAssetName)])];
  }
  return graph;
}
export async function verifyRuntimeDependencies(directory,graph){
  const available=new Set(await runtimeFiles(directory)),checks=[];
  for(const [name,dependencies]of Object.entries(graph))for(const dependency of dependencies)checks.push({from:name,to:dependency,passed:available.has(name)&&available.has(dependency)});
  return {population:checks.length,passed:checks.filter(row=>row.passed).length,failed:checks.filter(row=>!row.passed).length,checks};
}
export function selectRuntimeFiles(names,extra=[]) {
  const excluded=new Set(['ui-prototype/server.mjs','ui-prototype/ai-delivery.mjs','ui-prototype/default-raw-catalog.mjs']);
  return names.filter(name=>extra.includes(name)||
    name.startsWith('ui-prototype/')&&!/^ui-prototype\/(tests|evidence|assets)\//.test(name)&&!excluded.has(name)&&
    (name==='ui-prototype/lensfun-LICENSE.txt'||/\.(js|mjs|css|html|json|wasm|wgsl|svg|png|jpe?g|webp|woff2?|ttf|cube)$/.test(name)||/^ui-prototype\/web-nr\/(?:probe\/[^/]+\.f32|THIRD_PARTY_NOTICES\.txt)$/.test(name))&&
    (!name.startsWith('ui-prototype/vendor/')||/\.(js|mjs|css|wasm|woff2?|ttf)$/.test(name))).sort();
}
// Release notices travel with the desktop package even without the optional
// native CLI. Vendor sources and the embedded frontend still follow the Git pin.
export const releaseNotices = Object.freeze({
  'LICENSE.onnxruntime-web.txt':'ui-prototype/vendor/onnxruntime-web/LICENSE',
  'onnxruntime-web/PROVENANCE.md':'ui-prototype/vendor/onnxruntime-web/PROVENANCE.md',
  'LICENSE.lensfun-db.txt':'ui-prototype/lensfun-LICENSE.txt',
  'raw-gpu-LICENSE.md': 'ui-prototype/raw-gpu-LICENSE.md',
  'LICENSE.nonlocal-matchfilter': 'native-nr/LICENSE.nonlocal-matchfilter',
  'ai-models/HUSTVL-LICENSE-1.0.txt': 'desktop-prototype/notices/ai-models/HUSTVL-LICENSE-1.0.txt',
  'ai-models/PROVENANCE.md': 'desktop-prototype/notices/ai-models/PROVENANCE.md',
  'ai-models/THIRD-PARTY-LICENSES.txt': 'desktop-prototype/notices/ai-models/THIRD-PARTY-LICENSES.txt',
});
export function selectVendorNoticeFiles(names,runtime) {
  // Keep each shipped vendor's provenance/sources with its pinned runtime.
  const groups=new Set(runtime.filter(name=>name.startsWith('ui-prototype/vendor/')).map(name=>name.split('/')[2]));
  return names.filter(name=>name.startsWith('ui-prototype/vendor/')&&groups.has(name.split('/')[2])&&!/\.(m?js|wasm)$/.test(name)).sort();
}
export async function runtimeFiles(directory,prefix='') {
  const files=[];
  for(const item of await readdir(directory,{withFileTypes:true})){
    const relative=path.posix.join(prefix,item.name);
    if(item.isDirectory())files.push(...await runtimeFiles(path.join(directory,item.name),relative));
    else if(item.isFile())files.push(relative);
    else throw Error(`Unexpected generated link: ${relative}`);
  }
  return files.sort();
}
export async function verifyRuntimeFiles(directory,manifest) {
  const actual=await runtimeFiles(directory),expected=[...Object.keys(manifest.outputFiles),manifest.manifestFile].sort();
  const missing=expected.filter(name=>!actual.includes(name)),extra=actual.filter(name=>!expected.includes(name));
  const checks=[];
  for(const [name,expectedHash]of Object.entries(manifest.outputFiles)){
    let passed=false;try{passed=sha256(await readFile(path.join(directory,name)))===expectedHash;}catch{}
    checks.push({name,passed});
  }
  return {population:checks.length,passed:checks.filter(c=>c.passed).length,failed:checks.filter(c=>!c.passed).length,
    missing,extra,checks,exactSet:missing.length===0&&extra.length===0};
}
