import {execFileSync} from 'node:child_process';
import {readFile,writeFile,mkdir,copyFile,mkdtemp,rename,rm,lstat} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import { routes as aiParts } from '../ui-prototype/ai-delivery.mjs';
import vm from 'node:vm';
import {adaptIndex,transforms} from './frontend-transforms.mjs';
import {runtimeFiles,selectRuntimeFiles,releaseNotices,selectVendorNoticeFiles,verifyRuntimeFiles,sha256,desktopRuntimeFiles,runtimeAssetName,runtimeDependencyGraph,verifyRuntimeDependencies,writeRuntimeAddition} from './runtime-manifest.mjs';
const here=path.dirname(fileURLToPath(import.meta.url)),root=path.dirname(here);
const config=JSON.parse(await readFile(path.join(here,'source.json'),'utf8')),ref=config.frontendCommit;
const repositoryRoot=execFileSync('git',['rev-parse','--show-toplevel'],{cwd:root,windowsHide:true}).toString().trim();
const git=(...args)=>execFileSync('git',args,{cwd:repositoryRoot,windowsHide:true,maxBuffer:32*1024*1024});
if(git('rev-parse',ref).toString().trim()!==ref)throw Error('Pinned merged commit unavailable');
const destination=path.join(here,'frontend');
const frontend=await mkdtemp(path.join(here,'.frontend-next-'));
// Only a directory created by this invocation may be recursively removed.
const cleanup=async()=>{if(path.dirname(path.resolve(frontend))!==here||!path.basename(frontend).startsWith('.frontend-next-'))throw Error('Unsafe staging path');
 if(existsSync(frontend)){if((await lstat(frontend)).isSymbolicLink())throw Error('Unexpected staging link');await rm(frontend,{recursive:true});}};
let promoted=false;
try{
// Approved icon files are immutable build inputs; never synthesize a placeholder.
const approvedIcons=JSON.parse(await readFile(path.join(root,'docs/branding-final-assets.json'),'utf8')).files;
for(const name of ['js-photo-editor-final.ico','js-photo-editor-final.png','js-photo-editor-final.icns']){
 const bytes=await readFile(path.join(here,'src-tauri/icons',name)),entry=approvedIcons.find(item=>item.path==='desktop-prototype/src-tauri/icons/'+name);if(!entry||sha256(bytes)!==entry.sha256)throw Error('Approved icon missing or changed: '+name);
}
const names=git('ls-tree','-r','--name-only',ref,'ui-prototype').toString().trim().split('\n');
for(const name of config.runtimeExtraPaths||[])if(!names.includes(name))throw Error(`Missing declared runtime file: ${name}`);
const selected=selectRuntimeFiles(names,config.runtimeExtraPaths);
await mkdir(path.join(here,'notices'),{recursive:true});
for(const [name,source] of Object.entries(releaseNotices)){
 const from=path.resolve(root,source),target=path.resolve(here,'notices',name);
 await mkdir(path.dirname(target),{recursive:true});
 if(from!==target)await copyFile(from,target);
}
for(const name of selectVendorNoticeFiles(names,selected)){
 const target=path.join(here,'notices',name.slice('ui-prototype/vendor/'.length));
 await mkdir(path.dirname(target),{recursive:true});await writeFile(target,git('show',`${ref}:${name}`));
}
for(const name of Object.keys(config.sourceOverrides||{}))if(!selected.includes('ui-prototype/'+name))throw Error(`Override is not a runtime source: ${name}`);
const manifest={schemaVersion:2,commit:ref,files:{},transforms,overrides:{},localAssets:[],outputFiles:{},manifestFile:'bundle-manifest.json'};
for(const name of selected){const relative=name.slice('ui-prototype/'.length),target=path.join(frontend,relative);await mkdir(path.dirname(target),{recursive:true});let bytes=git('show',`${ref}:${name}`);
 manifest.files[relative]=createHash('sha256').update(bytes).digest('hex');
 if(config.sourceOverrides?.[relative]){
  const override=config.sourceOverrides[relative];
  if(sha256(bytes)!==override.expectedSourceSha256)throw Error(`Review source override against new baseline: ${relative}`);
  const overridePath=path.resolve(root,override.path);
  if(!overridePath.startsWith(root+path.sep))throw Error('Source override must stay inside task root');
  bytes=await readFile(overridePath);
  if(override.expectedOverrideSha256&&sha256(bytes)!==override.expectedOverrideSha256)throw Error(`Fixed source override changed: ${relative}`);
  manifest.overrides[relative]={...override,sha256:sha256(bytes)};
 }
 if(relative==='index.html')bytes=Buffer.from(adaptIndex(bytes.toString('utf8')));
 await writeFile(target,bytes);
}
manifest.additions={};
for(const [name,entry]of Object.entries(config.sourceAdditions||{})){
 runtimeAssetName(name);
 if(selected.includes('ui-prototype/'+name)||desktopRuntimeFiles.includes(name))throw Error('Invalid source addition: '+name);
  const source=path.resolve(root,entry.path);if(!source.startsWith(root+path.sep))throw Error('Addition outside root');const bytes=await readFile(source);
  if(entry.expectedSha256&&sha256(bytes)!==entry.expectedSha256)throw Error('Fixed source addition changed: '+name);
  manifest.additions[name]=sha256(bytes);await writeRuntimeAddition(frontend,name,bytes);
}
const catalog=JSON.parse(await readFile(path.join(frontend,'photo-catalog.json'),'utf8'));
const common=git('rev-parse','--path-format=absolute','--git-common-dir').toString().trim();
const assetRoot=process.env.JSPE_SAMPLE_ASSETS||path.join(path.dirname(common),'ui-prototype/assets/photo-examples');
await mkdir(path.join(frontend,'samples'),{recursive:true});
for(const photo of catalog)for(const route of [photo.url,photo.thumbnail]){
 if(!/^\/samples\/photo-\d{3}(?:-thumb)?\.jpg$/.test(route))throw Error('Unexpected sample route');
 const source=path.join(assetRoot,path.basename(route));if(!existsSync(source))throw Error(`Missing sample asset ${source}`);
 await copyFile(source,path.join(frontend,route.slice(1)));manifest.localAssets.push(route);
}
const rawModule=git('show',`${ref}:ui-prototype/default-raw-catalog.mjs`).toString();
const {defaultRawInputs}=await import('data:text/javascript;base64,'+Buffer.from(rawModule).toString('base64'));
const routes={};
for(const input of defaultRawInputs){routes[`/raw-samples/${input.id}.arw`]={path:input.source,mime:'application/octet-stream'};routes[`/raw-samples/${input.id}.jpg`]={path:input.jpeg,mime:'image/jpeg'};}
try{const inventory=JSON.parse(git('show',`${ref}:ui-prototype/evidence/real-photo-catalog.json`).toString());
 for(const p of catalog){const item=inventory.entries.find(e=>e.id===p.id&&e.filename===p.filename);if(item)routes[`/originals/${p.id}.jpg`]={path:item.source,mime:'image/jpeg'};}
}catch{ /* A build without this optional inventory can still edit bundled previews. */ }
await writeFile(path.join(frontend,'local-inputs.json'),JSON.stringify({raw:defaultRawInputs,routes,aiParts:Object.fromEntries(aiParts)},null,2));
for(const name of desktopRuntimeFiles)await copyFile(path.join(here,name),path.join(frontend,name));
manifest.runtimeDependencies=runtimeDependencyGraph(config.runtimeDependencies,names);
const dependencies=await verifyRuntimeDependencies(frontend,manifest.runtimeDependencies);
if(dependencies.failed)throw Error('Missing runtime dependencies: '+JSON.stringify(dependencies.checks.filter(row=>!row.passed)));
let productVersion='';
if(names.includes('ui-prototype/product-version.js')){
 const context={module:{exports:{}}};vm.runInNewContext(git('show',`${ref}:ui-prototype/product-version.js`).toString(),context);
 productVersion=context.module.exports.label;
 if(config.packageVersion!==undefined&&(config.appVersion!==productVersion||config.source!==productVersion||
    config.packageVersion!==context.module.exports.components?.windows?.version))throw Error('Desktop pin differs from the frontend product or Windows version');
}
// Earlier pins used appVersion for the Windows package number.
const packageVersion=config.packageVersion??config.appVersion;
await writeFile(path.join(frontend,'build-info.json'),JSON.stringify({version:productVersion||config.appVersion,packageVersion,commit:ref,...(config.development?{development:true,dependencySelection:config.dependencySelection}:{})},null,2));
for(const name of await runtimeFiles(frontend))manifest.outputFiles[name]=sha256(await readFile(path.join(frontend,name)));
await writeFile(path.join(frontend,manifest.manifestFile),JSON.stringify(manifest,null,2));
const verified=await verifyRuntimeFiles(frontend,manifest);
if(!verified.exactSet||verified.failed)throw Error('Staged frontend file-set verification failed');
const backup=path.join(here,'.frontend-previous-'+Date.now());
let backedUp=false;
if(existsSync(destination)){await rename(destination,backup);backedUp=true;}
try{await rename(frontend,destination);promoted=true;}catch(error){if(backedUp)await rename(backup,destination);throw error;}
await mkdir(path.join(here,'evidence'),{recursive:true});await writeFile(path.join(here,'evidence/frontend-manifest.json'),JSON.stringify(manifest,null,2));
console.log(`Prepared ${selected.length} merged source files and ${manifest.localAssets.length} sample assets from ${ref}`);
}finally{if(!promoted)await cleanup();}
