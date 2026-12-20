import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import {readFileSync,readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {selectRuntimeFiles} from '../desktop-prototype/runtime-manifest.mjs';
import {adaptIndex} from '../desktop-prototype/frontend-transforms.mjs';

const ui=createRequire(new URL('../ui-prototype/index.html',import.meta.url));
const S=ui('./storage-schema.js'), M=ui('./catalog-model.js'), L=ui('./preset-library.js');
const R=ui('./work-recipes.js'), Scene=ui('./scene-work.js');
const F=ui('./tests/catalog-restore-fixtures.js'), P=ui('./tests/preset-root-fixtures.js');
Object.assign(globalThis,{PhotoCatalog:M,WorkRecipes:R});
ui('./catalog-store.js');

class Storage {
  data=new Map();
  get length(){return this.data.size;}
  key(i){return [...this.data.keys()][i];}
  getItem(k){return this.data.get(k)??null;}
  setItem(k,v){this.data.set(k,String(v));}
  removeItem(k){this.data.delete(k);}
  backups(k){return [...this.data].filter(([name])=>name.startsWith('jspe.backup.'+k+'.v'));}
}
const opaque={extensions:{vendor:{nested:[0,false,null]}},vendorRoot:{flags:['blue']},
  rawDevelopDefaults:{mode:'linear',profileId:'camera',lutId:'film',extensions:{revision:12}}};
const recipe=()=>({version:1,work:Scene.create(),source:{version:1,photoId:'bc-seed',kind:'jpeg',
  filename:'seed.jpg',identity:{assetId:'jspe-seed:bc-seed'}}});
const legacy={
  catalog:F.photos,'work-recipe':recipe(),presets:P.document().presets,
  'display-preferences':{version:1,display:{brightness:112}},'app-preferences':{ui:{scale:125}},
  'library-view':'180','google-drive-config':{clientId:'test',flow:'pkce'}
};
const future={schemaVersion:99,...opaque};

for(const [domain,input] of Object.entries(legacy)){
  test(domain+' upgrades once and refuses future schemas',()=>{
    const before=structuredClone(input);
    const {value,steps,migrated,backupRecommended}=S.migrate(domain,input);
    assert.deepEqual(input,before);
    assert.ok(migrated&&backupRecommended);
    assert.deepEqual(steps,[{fromVersion:0,toVersion:1}]);
    assert.equal(value.schemaVersion,1);
    assert.deepEqual(value.extensions,{});
    assert.equal(S.migrate(domain,value).migrated,false);
    if(domain==='catalog')assert.equal(M.validate(value).assets[0].assetId,'jspe-seed:bc-seed');
    if(domain==='library-view')assert.equal(value.gridZoom,180);
    if(domain==='app-preferences')assert.deepEqual(value.rawDevelopDefaults,S.reservedPlaceholders.rawDevelopDefaults);
    assert.throws(()=>S.migrate(domain,future),error=>error instanceof S.SchemaError&&
      error.raw===future&&error.sourceVersion===99&&error.currentVersion===1&&error.code==='FUTURE_SCHEMA_VERSION');
  });
}

test('isolated v1 → v2 → v3, one exact backup, immutable inputs and opaque data',()=>{
  const registry=S.createRegistry(),storage=new Storage(),order=[];
  registry.defineDomain('example',{currentVersion:3,minSupportedVersion:1,validate:v=>v.total===6});
  registry.registerMigration('example',1,2,v=>{
    order.push(v.schemaVersion);
    v.extensions.vendor.nested.push(1);
    return {subtotal:v.price*2};
  });
  registry.registerMigration('example',2,3,v=>{order.push(v.schemaVersion);return {total:v.subtotal+2};});
  const raw={schemaVersion:1,price:2,...structuredClone(opaque)},before=structuredClone(raw);
  const result=registry.migrate('example',raw);
  assert.deepEqual(order,[1,2]);
  assert.deepEqual(raw,before);
  assert.deepEqual(result.value.extensions,opaque.extensions);
  assert.equal(result.value.total,6);
  assert.deepEqual(result.steps,[{fromVersion:1,toVersion:2},{fromVersion:2,toVersion:3}]);
  const original=' \n'+JSON.stringify(raw)+'\n';
  storage.setItem('x',original);
  assert.deepEqual(registry.readLocalStorage(storage,'x','example',null),result.value);
  assert.deepEqual(order,[1,2,1,2]);
  assert.deepEqual(storage.backups('x').map(([,v])=>v),[original]);
  assert.equal(JSON.parse(storage.getItem('x')).schemaVersion,3);
  assert.throws(()=>S.migrate('example',raw),{code:'UNKNOWN_SCHEMA_DOMAIN'});
});

test('invalid steps, missing converters, validation and unsupported inputs fail closed',()=>{
  const r=S.createRegistry();
  r.defineDomain('x',{currentVersion:3,minSupportedVersion:1,migrations:{1:v=>v},validate:()=>false});
  for(const [a,b] of [[1,2],[0,1],[2,1],[2,2],[1,3],[3,4],[1.5,2.5]])
    assert.throws(()=>r.registerMigration('x',a,b,v=>v),{code:'INVALID_MIGRATION'});
  assert.throws(()=>r.migrate('x',{}),{code:'UNSUPPORTED_SCHEMA_VERSION'});
  assert.throws(()=>r.migrate('x',{schemaVersion:1}),{code:'MISSING_MIGRATION'});
  assert.throws(()=>r.migrate('x',{schemaVersion:3}),{code:'INVALID_SCHEMA_DOCUMENT'});
  for(const schemaVersion of [-1,1.5,'1',null])assert.throws(()=>r.migrate('x',{schemaVersion}),{code:'INVALID_SCHEMA_VERSION'});
});

test('catalog and Work upgrades share one backup and preserve nested edits through reopen',async()=>{
  const raw=Object.assign(F.catalog(M),structuredClone(opaque));
  delete raw.schemaVersion;
  const id=raw.assets[0].assetId,record={...recipe(),...structuredClone(opaque)};
  raw.extensions.workRecipes={version:1,items:{[id]:record}};
  const a=new F.MemoryAdapter(raw),store=await new CatalogStore(a).init(F.photos);
  try{
    assert.deepEqual(a.backups,[raw]);
    assert.equal(store.work('bc-seed').schemaVersion,1);
    const saved=R.read(store.work('bc-seed'));
    saved.work.steps[0].settings.exposure=.25;
    await store.saveWork('bc-seed',R.record(saved.work,saved.source,saved));
    await store.patch('bc-seed',{rating:2});
    await store.addCollection('keep-collection','Keep',['bc-seed']);
    const doc=M.load(M.serialize(a.value)),item=R.read(R.get(doc,id));
    for(const [k,v] of Object.entries(opaque)){
      if(k!=='extensions')assert.deepEqual(doc[k],v);
      assert.deepEqual(item[k],v);
    }
    assert.deepEqual(doc.extensions.vendor,opaque.extensions.vendor);
    assert.deepEqual(doc.assets,raw.assets);
    assert.deepEqual(doc.collections,raw.collections);
    assert.deepEqual(doc.annotations[id].vendor,raw.annotations[id].vendor);
    assert.equal(item.work.steps[0].settings.exposure,.25);
    assert.equal(a.backups.length,1);
  }finally{store.dispose();}
});

test('embedded Work-only upgrade snapshots a current catalog once',async()=>{
  const raw=F.catalog(M);
  raw.extensions.workRecipes={version:1,items:{[raw.assets[0].assetId]:recipe()}};
  const adapter=new F.MemoryAdapter(raw);
  for(let i=0;i<2;i++){
    const store=await new CatalogStore(adapter).init(F.photos);
    store.dispose();
    assert.equal(store.readOnly,false);
    assert.deepEqual(adapter.backups,[raw]);
  }
});

test('a simulated catalog v1 → v2 change backs up the unchanged object before commit',async()=>{
  const registry=S.createRegistry();
  registry.defineDomain('catalog',{currentVersion:2,minSupportedVersion:1,migrations:{1:()=>({newIndex:{}})}});
  const context={StorageSchema:registry,structuredClone,Object,crypto};
  for(const file of ['catalog-model.js','catalog-store.js'])
    runInNewContext(readFileSync(new URL('../ui-prototype/'+file,import.meta.url),'utf8'),context);
  const raw=F.catalog(M),adapter=new F.MemoryAdapter(raw);
  const store=await new context.CatalogStore(adapter).init([]);
  assert.equal(store.error,null);
  assert.equal(adapter.commits,1);
  assert.deepEqual(adapter.backups,[raw]);
  assert.deepEqual(adapter.value,{...raw,schemaVersion:2,newIndex:{},revision:raw.revision+1});
  store.dispose();
});

test('presets keep headers and opaque document, folder and card metadata',()=>{
  const raw={...P.document(5),...opaque},library=L.load(raw);
  L.renameFolder(library,'folder','Renamed');
  const saved=L.load(JSON.parse(L.serialize(library)));
  assert.equal(saved.schemaVersion,1);
  assert.equal(saved.version,5);
  for(const [k,v] of Object.entries(opaque))assert.deepEqual(saved[k],v);
  assert.deepEqual(saved.presets,raw.presets);
  assert.deepEqual(saved.folders[0],{...raw.folders[0],name:'Renamed'});
});

test('future catalog, Work and preset envelopes cannot be replaced',async()=>{
  for(const raw of [future,' \n'+JSON.stringify(future)]){
    const adapter=new F.MemoryAdapter(raw),store=await new CatalogStore(adapter).init([]);
    assert.ok(store.readOnly);
    assert.equal(store.error.code,'FUTURE_SCHEMA_VERSION');
    assert.deepEqual(store.raw,raw);
    assert.equal(store.exportText(),typeof raw==='string'?raw:JSON.stringify(raw,null,2));
    await assert.rejects(store.change(()=>{}),{code:'FUTURE_SCHEMA_VERSION'});
    assert.equal(adapter.commits,0);
    store.dispose();
  }
  const doc=F.catalog(M),id=doc.assets[0].assetId;
  doc.extensions.workRecipes={version:1,items:{[id]:future}};
  const original=structuredClone(doc);
  for(const fn of [()=>R.read(future),()=>R.put(doc,id,recipe()),()=>L.load(future),()=>L.serialize(future)])
    assert.throws(fn,{code:'FUTURE_SCHEMA_VERSION'});
  assert.deepEqual(doc,original);
});

for(const [domain,patch] of Object.entries({
  'display-preferences':{display:{brightness:135}},'library-view':{gridZoom:215},
  'app-preferences':{ui:{scale:150}},'google-drive-config':{clientId:'updated'}
})){
  test(domain+' merges partial writes, preserves unknowns and rechecks future versions',()=>{
    const storage=new Storage(),key='preferences';
    const doc={...opaque,display:{mode:'sdr',vendor:123},sort:'date',gridZoom:180};
    storage.setItem(key,JSON.stringify(doc));
    S.readLocalStorage(storage,key,domain,null);
    S.writeLocalStorage(storage,key,domain,patch);
    const result=S.readLocalStorage(storage,key,domain,null);
    for(const [k,v] of Object.entries(opaque))assert.deepEqual(result[k],v);
    assert.equal(result.display.vendor,123);
    assert.equal(result.sort,'date');
    assert.equal(result.schemaVersion,1);
    assert.equal(storage.backups(key).length,1);
    const raw=JSON.stringify(future);
    storage.setItem(key,raw);
    let error;
    assert.equal(S.readLocalStorage(storage,key,domain,null,{onError:e=>error=e}),null);
    assert.equal(error.code,'FUTURE_SCHEMA_VERSION');
    assert.throws(()=>S.writeLocalStorage(storage,key,domain,patch),{code:'FUTURE_SCHEMA_VERSION'});
    assert.equal(storage.getItem(key),raw);
    assert.equal(storage.backups(key).length,1);
  });
}

test('zoom retains three exact backups and cannot overwrite on quota or parse failure',()=>{
  const storage=new Storage(),key='jspe.library.gridZoom';
  for(let i=180;i<185;i++){
    storage.setItem(key,String(i));
    assert.equal(S.readLocalStorage(storage,key,'library-view',null).gridZoom,i);
  }
  assert.deepEqual(storage.backups(key).map(([,v])=>v),['182','183','184']);
  storage.setItem(key,'{bad');
  assert.throws(()=>S.writeLocalStorage(storage,key,'library-view',{gridZoom:195}));
  assert.equal(storage.getItem(key),'{bad');
  storage.setItem(key,'180');
  storage.setItem=()=>{throw Error('quota');};
  assert.throws(()=>S.writeLocalStorage(storage,key,'library-view',{gridZoom:195}),/quota/);
  assert.equal(storage.getItem(key),'180');
});

test('unversioned display, nested extension isolation and quota-safe in-memory reads',()=>{
  const storage=new Storage(),doc={brightness:123,mode:'hdr',...opaque};
  storage.setItem('settings',JSON.stringify(doc));
  storage.setItem=()=>{throw Error('full');};
  const errors=[];
  const result=S.readLocalStorage(storage,'settings','display-preferences',null,{onError:e=>errors.push(e.message)});
  assert.deepEqual(errors,['full']);
  assert.equal(result.version,1);
  assert.equal(result.display.brightness,123);
  assert.deepEqual(result.extensions,opaque.extensions);
  assert.equal(storage.getItem('settings'),JSON.stringify(doc));
  const app=S.migrate('app-preferences',{}).value;
  app.rawDevelopDefaults.extensions.x=1;
  assert.deepEqual(app.extensions,{});
  assert.deepEqual(S.reservedPlaceholders.rawDevelopDefaults.extensions,{});
});

test('unknown JSON keys are inert data and partial writes respect null and array replacement',()=>{
  const input=JSON.parse('{"__proto__":{"polluted":true},"list":[1,2,3],"object":{"x":1}}');
  const merged=S.mergePreservingUnknown(input,{list:[4],object:null});
  assert.equal(merged.polluted,undefined);
  assert.equal(Object.hasOwn(merged,'__proto__'),true);
  assert.deepEqual(merged.list,[4]);
  assert.equal(merged.object,null);
});

test('desktop manifest and web bootstrap include schema before every consumer',()=>{
  const files=readdirSync(new URL('../ui-prototype/',import.meta.url)).map(name=>'ui-prototype/'+name);
  assert.ok(selectRuntimeFiles(files).includes('ui-prototype/storage-schema.js'));
  const html=readFileSync(new URL('../ui-prototype/index.html',import.meta.url),'utf8');
  for(const page of [html,adaptIndex(html)]){
    const position=page.indexOf('storage-schema.js');
    assert.ok(position>=0);
    for(const name of ['catalog-model','preset-library','work-recipes','hdr-presentation','google-drive-client','app-shell'])
      assert.ok(position<page.indexOf(name+'.js'),name);
  }
});
