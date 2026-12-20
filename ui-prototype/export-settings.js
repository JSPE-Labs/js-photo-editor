(function(root, factory) {
  const api = factory(typeof module==='object'&&module.exports?require('./export-color.js'):root.ExportColor);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ExportSettings = api;
})(globalThis, function(C) {
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const formats = {
    jpeg: { name: 'JPEG', extension: 'jpg', mime: 'image/jpeg', quality:true },
    tiff: { name: 'TIFF', extension: 'tif', mime: 'image/tiff', depths:[[8,'8bit'],[16,'16bit']], get compression(){return [['none',t('export.tiff.uncompressed', null, '압축 안 함')],['lzw','LZW'],['deflate','Deflate']];} },
    png: { name: 'PNG', extension: 'png', mime: 'image/png', depths:[[8,'8bit'],[16,'16bit']] },
    webp: { name: 'WebP', extension: 'webp', mime: 'image/webp', quality:true, losslessMode:true },
    jxl: { name: 'JPEG XL', extension: 'jxl', mime: 'image/jxl', quality:true, losslessMode:true, depths:[[8,'8bit'],[16,'16bit']] },
    exr: { name: 'OpenEXR', extension: 'exr', mime: 'image/x-exr', depths:[[16,'16bit float (HALF)'],[32,'32bit float (FLOAT)']], get compression(){return [['none',t('export.exr.uncompressed', null, '압축 안 함')],['zip','ZIP'],['piz','PIZ'],['rle','RLE']];} },
    dng: { name: 'RAW (Linear DNG)', extension: 'dng', mime: 'image/x-adobe-dng', get depths(){return [[16,t('export.dng.depth16', null, '16bit 선형 (DNG)')],[32,t('export.dng.depth32', null, '32bit float 선형 (HDR DNG)')]];}, get compression(){return [['none',t('export.dng.uncompressed', null, '압축 안 함')],['deflate',t('export.dng.deflate', null, 'Deflate (무손실)')]];} },
    avif: { name: 'AVIF', extension: 'avif', mime: 'image/avif', quality:true, losslessMode:true, depths:[[8,'8bit'],[10,'10bit'],[12,'12bit']] },
  };
  const metadataKeys = ['exif','iptc','xmp','gps'],sceneMappingVersion='scene-sdr-oklch-local-minde-v1';
  const preferencesKey='jspe-v5-settings';
  const displayKey='rea-display-preferences-v1';
  const resizeModes={get 'long-edge'(){return t('export.resize.longEdge', null, '긴 변');},get width(){return t('export.resize.width', null, '너비');},get height(){return t('export.resize.height', null, '높이');}};
  const positions={get 'bottom-right'(){return t('export.position.bottomRight', null, '오른쪽 아래');},get 'bottom-left'(){return t('export.position.bottomLeft', null, '왼쪽 아래');},get 'top-right'(){return t('export.position.topRight', null, '오른쪽 위');},get 'top-left'(){return t('export.position.topLeft', null, '왼쪽 위');},get center(){return t('export.position.center', null, '가운데');}};
  function outputOptions(s={}) {
    const bounded=(n,min,max,fallback)=>Number.isFinite(n)?Math.min(max,Math.max(min,Math.round(n))):fallback;
    return {
      resizeEnabled:s.resizeEnabled===true,resizeMode:Object.hasOwn(resizeModes,s.resizeMode)?s.resizeMode:'long-edge',
      resizePixels:bounded(s.resizePixels,64,16384,2048),resizeEnlarge:s.resizeEnlarge===true,
      watermarkEnabled:s.watermarkEnabled===true,
      watermarkText:typeof s.watermarkText==='string'?Array.from(s.watermarkText).slice(0,120).join(''):'© JS Photo Editor',
      watermarkPosition:Object.hasOwn(positions,s.watermarkPosition)?s.watermarkPosition:'bottom-right',
      watermarkOpacity:bounded(s.watermarkOpacity,10,100,55),watermarkSize:bounded(s.watermarkSize,1,10,3)
    };
  }
  function dimensions(width,height,settings) {
    const s=outputOptions(settings);
    if(!s.resizeEnabled)return [width,height];
    const edge=s.resizeMode==='width'?width:s.resizeMode==='height'?height:Math.max(width,height);
    const scale=Math.min(s.resizeEnlarge?Infinity:1,s.resizePixels/edge);
    return [Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale))];
  }
  function readDefaults() {
    try {
      const display=globalThis.localStorage?.getItem(displayKey);
      if(display){
        const doc=globalThis.StorageSchema.migrate('display-preferences',JSON.parse(display)).value;
        if(doc.v5)return globalThis.StorageSchema.migrateSettings(doc.v5);
      }
      const raw=globalThis.localStorage?.getItem(preferencesKey);
      if(raw)return globalThis.StorageSchema.migrateSettings(JSON.parse(raw));
    } catch {} // Blocked storage or a future schema must not prevent a one-off export.
    return {};
  }
  function saveDefaults(settings,save) {
    const {format,color}=settings;
    if(!['jpeg','png','webp','tiff','exr'].includes(format)||!['srgb','display-p3'].includes(color.gamut))
      throw Error(t('export.defaults.unsupported', null, '기본 프리셋은 JPEG, PNG, WebP, TIFF, EXR과 sRGB, Display P3를 지원합니다.'));
    const {watermarkEnabled,watermarkText,watermarkPosition,watermarkOpacity,watermarkSize}=outputOptions(settings);
    const id='jspe-export-default',preset={id,text:watermarkText,position:watermarkPosition,opacity:watermarkOpacity,size:watermarkSize};
    const prefs=readDefaults(),presets=(prefs.watermarkPresets||[]).filter(p=>p?.id!==id);
    const patch={exportFormat:format,exportColorSpace:color.gamut,watermarkPresetId:watermarkEnabled?id:'',watermarkPresets:[...presets,preset]};
    if(save)return save(patch);
    const v5=globalThis.StorageSchema.migrateSettings({...prefs,...patch});
    return globalThis.StorageSchema.writeLocalStorage(globalThis.localStorage,displayKey,'display-preferences',{version:1,display:{},v5}).v5;
  }
  function create(defaults={}) {
    const format=defaults.exportFormat??defaults.exportDefaultFormat;
    const gamut=defaults.exportColorSpace??defaults.exportDefaultColorSpace;
    const mark=defaults.watermarkPresetId===undefined?defaults.exportDefaultWatermark:undefined;
    const preset=typeof mark==='object'&&mark?mark:defaults.watermarkPresets?.find(p=>p?.id===(defaults.watermarkPresetId||'jspe-export-default'));
    const enabled=typeof mark==='boolean'?mark:mark?.enabled??mark?.watermarkEnabled??!!(mark||defaults.watermarkPresetId&&preset);
    return {
      version: 1, format:['jpeg','png','webp','tiff','exr'].includes(format)?format:'jpeg', suffix: '-edited',
      ...outputOptions({watermarkEnabled:enabled,
        watermarkText:typeof mark==='string'?mark:preset?.text??preset?.watermarkText,
        watermarkPosition:preset?.position??preset?.watermarkPosition,
        watermarkOpacity:preset?.opacity??preset?.watermarkOpacity,watermarkSize:preset?.size??preset?.watermarkSize}),
      options: { jpeg: {quality:90,effort:6}, tiff: {compression:'deflate',effort:6,bitDepth:16}, png: {effort:6,bitDepth:8}, webp: {quality:90,effort:4,lossless:false}, jxl:{quality:90,effort:7,lossless:false,bitDepth:8}, exr:{compression:'zip',effort:6,bitDepth:16,pixelType:'float'}, dng:{compression:'deflate',effort:6,bitDepth:16}, avif:{quality:90,effort:6,lossless:false,bitDepth:8} },
      color:{mode:format==='exr'?'linear':'sdr',gamut:['p3','display-p3'].includes(gamut)?'display-p3':'srgb',referenceWhite:203},
      metadata: {mode:'all',exif:true,iptc:true,xmp:true,gps:true,icc:true},
    };
  }
  function isLossless(format,options) { return !formats[format].quality || !!options.lossless; }
  function usesEffort(format,options) { return options.compression!=='none' && (format!=='exr'||options.compression==='zip'); }
  function validate(settings, fields) {
    const report = (field, message) => { fields?.push(field); errors.push(message); };
    const errors = [], integer = (value,min,max) => Number.isInteger(value) && value>=min && value<=max;
    if (settings?.version !== 1 || !Object.hasOwn(formats,settings?.format)) return [t('export.validation.format', null, '지원하는 출력 형식을 선택하세요.')];
    const o = settings.options?.[settings.format], f=formats[settings.format];
    if(settings.watermarkEnabled&&!outputOptions(settings).watermarkText.trim())report('watermarkText',t('export.validation.watermark', null, '워터마크 문구를 입력하세요.'));
    if (!o || !integer(o.effort,0,10)) report('effort',t('export.validation.effort', null, '압축 노력은 0~10의 정수로 입력하세요.'));
    if (f.quality&&!o?.lossless&&!integer(o?.quality,1,100)) report('quality',t('export.validation.quality', null, '품질은 1~100의 정수로 입력하세요.'));
    if (f.depths&&!f.depths.some(([depth])=>depth===o?.bitDepth)) report('bitDepth',t('export.validation.depth', { format: f.name }, '{format}에서 지원하는 비트 심도를 선택하세요.'));
    if (f.compression&&!f.compression.some(([value])=>value===o?.compression)) report('compression',t('export.validation.compression', { format: f.name }, '{format} 압축 방식을 선택하세요.'));
    if (f.losslessMode&&typeof o?.lossless!=='boolean') report('compression',t('export.validation.lossless', { format: f.name }, '{format} 압축 방식을 선택하세요.'));
    if (settings.format==='exr'&&o?.pixelType!=='float') report('format',t('export.validation.float', null, 'OpenEXR은 부동소수 출력으로 설정하세요.'));
    if (typeof settings.suffix!=='string'||settings.suffix.length>60||/[\\/:*?"<>|\x00-\x1f]/.test(settings.suffix)) report('suffix',t('export.validation.suffix', null, '파일명 접미사에 사용할 수 없는 문자가 있습니다.'));
    if (!['all','selected','none'].includes(settings.metadata?.mode)||[...metadataKeys,'icc'].some(key=>typeof settings.metadata?.[key]!=='boolean')) report('metadataMode',t('export.validation.metadata', null, '메타데이터 유지 범위를 선택하세요.'));
    errors.push(...C.validate(settings.color,settings.format,o?.bitDepth,fields));
    const color=C.normalize(settings.color);
    if(color.mode==='sdr'&&color.gamut!=='srgb'&&!settings.metadata?.icc)report('format',t('export.validation.icc', null, '광색역 SDR 출력에는 ICC 프로파일이 필요합니다.'));
    if(settings.format==='exr'&&!['none','zip','rle'].includes(o?.compression))report('compression',t('export.validation.encoder', null, '이 OpenEXR 압축 방식의 인코더는 연결되지 않았습니다.'));
    if(settings.scenePolicy!==undefined&&!['clip','map','preserve'].includes(settings.scenePolicy)||settings.scenePolicy==='map'&&settings.mappingVersion!==sceneMappingVersion||settings.scenePolicy!=='map'&&settings.mappingVersion!==undefined)report('scenePolicy',t('export.validation.policy', null, '지원하는 scene 출력 방식과 Map 버전을 선택하세요.'));
    if(settings.scenePolicy==='preserve'&&color.mode!=='linear'||['clip','map'].includes(settings.scenePolicy)&&color.mode!=='sdr')report('scenePolicy',t('export.validation.mapping', null, '선형 EXR과 DNG는 보존 정책을, SDR 출력은 Clip 또는 Map을 사용하세요.'));
    return errors;
  }
  function filename(name, settings) {
    return name.replace(/\.[^.]+$/,'') + settings.suffix + '.' + formats[settings.format].extension;
  }
  function draft(settings, photoIds) {
    const errors=validate(settings); if(errors.length)throw Error(errors[0]);
    if(!Array.isArray(photoIds)||!photoIds.length||photoIds.some(id=>typeof id!=='string'||!id))throw Error(t('export.selection.error', null, '내보낼 사진을 선택하세요.'));
    const options=structuredClone(settings.options[settings.format]);
    if(isLossless(settings.format,options))delete options.quality;
    if(!usesEffort(settings.format,options))delete options.effort;
    const metadata=Object.fromEntries(metadataKeys.map(key=>[key,settings.metadata.mode==='all'||settings.metadata.mode==='selected'&&settings.metadata[key]]));
    if(settings.format==='dng')metadata.iptc=metadata.xmp=metadata.gps=false;
    const color=C.normalize(settings.color);metadata.icc=color.mode==='sdr'&&settings.metadata.icc;
    return {version:1,...outputOptions(settings),photoIds:[...new Set(photoIds)],format:settings.format,mime:formats[settings.format].mime,options,metadata,color,filename:{suffix:settings.suffix,extension:formats[settings.format].extension},...(settings.scenePolicy?{scenePolicy:settings.scenePolicy,...(settings.scenePolicy==='map'?{mappingVersion:settings.mappingVersion}:{})}:{})};
  }
  return {formats,metadataKeys,sceneMappingVersion,create,isLossless,usesEffort,validate,filename,draft,
    outputOptions,dimensions,resizeModes,positions,readDefaults,saveDefaults,preferencesKey};
});
