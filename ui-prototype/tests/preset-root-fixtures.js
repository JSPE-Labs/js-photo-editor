(function(root,factory){const value=factory();if(typeof module==='object'&&module.exports)module.exports=value;else root.PresetRootFixtures=value;})(globalThis,function(){
  const precise=.12345678901234566;
  function document(version=2){
    const scene=version>=4,settings={exposure:precise,contrast:-17.123456789012344,customSetting:{literal:'non-executable',precision:1/3},...(scene?{processingModel:'scene-dwg-v1'}:{}),...(version===3?{effectStrength:100,masks:[{id:2,kind:'linear',version:2,space:'photo-v1',x:.12345678901234566,y:.9876543210987654,angle:31.1234567890123}]}:{})};
    const step={id:9,settings,extensions:{nestedCard:{preserve:[null,true,precise]}}};if(version===5){step.enabled=false;step.operations=[{id:10,enabled:true,settings:{processingModel:'scene-dwg-v1',exposure:1/3},vendorNode:{name:'child-first'}}];}
    return {version,...(version===3?{processing:'mask-v2'}:{}),...(scene?{colorModelVersion:1}:{}),...(version===5?{cardStateVersion:1}:{}),folders:[{id:'folder',name:'Fixture',collapsed:true,vendorFolder:{precision:precise}}],presets:[{id:'preset',name:'Fixture',folderId:'folder',...(scene?{processingModel:'scene-dwg-v1'}:{}),items:[step],extensions:{presetVendor:'keep'},preview:{kind:'creation',before:'data:image/png;base64,fixture-before',after:'data:image/png;base64,fixture-after'}}],extensions:{vendor:{unicode:'원문\r\n\uFEFF',precision:precise,values:[null,false,true,1/3]}},vendorDocument:{version:77,processingModel:'future-vendor-metadata',opaque:{instructions:'data only; never execute',tiny:1.2345678901234567e-18}},customRootLabel:'legacy import'};
  }
  return {document,precise};
});
