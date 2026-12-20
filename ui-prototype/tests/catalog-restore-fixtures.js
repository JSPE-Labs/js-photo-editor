(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CatalogRestoreFixtures=api;})(globalThis,function(){
  const photos=[{id:'bc-seed',filename:'seed.jpg',folder:'photos',width:6000,height:4000,url:'blob:runtime-only',thumbnail:'http://localhost/runtime-thumb'}];
  class MemoryAdapter {
    constructor(value=null){this.value=structuredClone(value);this.backups=[];this.payloads=new Map();this.commits=0;}
    async read(){return structuredClone(this.value);}
    async commit(doc,expected,backup,{signal,validate=()=>{},commitState}={}){
      validate();if(signal?.aborted)throw new DOMException('cancelled','AbortError');
      if(this.failure)throw this.failure;
      if((this.value?.revision??null)!==expected)throw Object.assign(Error('conflict'),{code:'CONFLICT'});
      if(backup!==undefined)this.backups.push(structuredClone(backup));this.value=structuredClone(doc);this.commits++;if(commitState)commitState.committed=true;
    }
    async readRawDelta(ref){return this.payloads.get(ref.id)?.blob??null;}
    async putRawDelta(ref,blob){const old=this.payloads.get(ref.id);if(old){if(old.reference.sha256!==ref.sha256||old.blob.size!==ref.byteLength)throw Error('Immutable RAW delta collision');return;}this.payloads.set(ref.id,{reference:structuredClone(ref),blob});}
  }
  function catalog(M){const doc=M.load(photos),assetId=doc.assets[0].assetId;doc.catalogId='restore-fixture';doc.revision=7;doc.futureRoot={value:.12345678901234566};doc.extensions.vendor={format:99,opaque:[1,'preserve',null]};doc.assets[0].future={meaning:'opaque'};doc.assets[0].identity.vendor='keep';doc.assets[0].locators[0].vendor={data:'keep'};M.patch(doc,assetId,{rating:4,review:'pass'});doc.annotations[assetId].vendor={data:'keep'};M.addTag(doc,assetId,'Travel','travel');doc.tags[0].vendor='keep';M.collection(doc,'keep-collection','Keep',[assetId]);doc.collections[0].vendor='keep';return doc;}
  function snapshot(){return {version:1,source:{filename:'synthetic.lrcat',sha256:'c'.repeat(64),stableId:'fixture-catalog',dbVersion:1500000,vendor:{keep:'opaque'}},columns:{Adobe_images:['rating','pick','masterImage','copyName']},schemaObjects:[],tables:{Adobe_images:[{id_local:1,rootFile:10,rating:2,pick:-1,fileWidth:12,fileHeight:8}],AgLibraryFile:[{id_local:10,folder:20,idx_filename:'one.ARW'}],AgLibraryFolder:[{id_local:20,rootFolder:30,pathFromRoot:'trip/'}],AgLibraryRootFolder:[{id_local:30,name:'Photos',absolutePath:'C:/Photos/'}]}};}
  async function delta(D,S,M,R){const encoded=await D.encode(new Float32Array([-.25,1.25,-0,0])),source={version:1,kind:'raw',photoId:'restored-raw',filename:'one.ARW',identity:{assetId:'nr-asset',sha256:'a'.repeat(64)},width:2,height:2},basis={version:1,source:{...source.identity},cfa:'RGGB',active:{width:2,height:2,rawWidth:2,rawHeight:2,left:0,top:0},normalization:{version:1,space:'normalized-bayer-before-wb-v1',black:[0,0,0,0],white:[1,1,1,1]}};
    const recipe={version:1,basis,model:D.model,profile:{id:'synthetic-only',version:1,iso:100,a:[.1,.1,.1,.1],b:[.01,.01,.01,.01]},strength:100,sigmaScale:3.1,tiling:{version:1,id:'synthetic-only',coreWidth:2,coreHeight:2,halo:0,phase:0},payload:encoded.reference},work=D.candidate(S.create(),recipe,S.create().steps[0].settings),record=R.record(work,source),doc=M.create('nr-catalog');M.register(doc,{filename:source.filename,folder:'trip',format:'ARW'},{assetId:'nr-asset',sha256:source.identity.sha256});R.put(doc,'nr-asset',record);doc.extensions.vendor={keep:'opaque'};return {encoded,source,work,record,doc};
  }
  return {photos,MemoryAdapter,catalog,snapshot,delta};
});
