(function(root){
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const backgrounds=new Map();
  function style(disk,wheel){
    const S=root.SceneColor,W=S.wheels,rgb=W.isRGB(wheel),key=rgb?'linear-dwg-offset-v2':'oklab-v1';
    if(disk.dataset.wheelSpace===key&&disk.style.backgroundImage&&disk.dataset.wheelLocale===(root.JSPEi18n?.getLocale?.()||"ko"))return;
    disk.dataset.wheelLocale=root.JSPEi18n?.getLocale?.()||"ko";
    if(!backgrounds.has(key)){
      const matrix=S.matrix('dwg','srgb'),canvas=disk.ownerDocument.createElement('canvas');canvas.width=canvas.height=160;const context=canvas.getContext('2d'),image=context.createImageData(160,160);
      for(let y=0;y<160;y++)for(let x=0;x<160;x++){const dx=(79.5-x)/79.5,dy=(79.5-y)/79.5,radius=Math.min(1,Math.hypot(dx,dy)),h=Math.atan2(dy,dx),a=radius*Math.cos(h),b=radius*Math.sin(h);let sample;
        if(rgb)sample=[.18+2*a/Math.sqrt(6),.18-a/Math.sqrt(6)+b/Math.sqrt(2),.18-a/Math.sqrt(6)-b/Math.sqrt(2)];else sample=S.oklab.fromLab([.7,.2*a,.2*b]);
        const color=S.transform(sample,matrix).map(v=>Math.round(Math.max(0,Math.min(1,S.encode(v)))*255));image.data.set([...color,255],(y*160+x)*4);
      }context.putImageData(image,0,0);backgrounds.set(key,`url("${canvas.toDataURL()}")`);
    }
    disk.style.backgroundImage=backgrounds.get(key);disk.style.backgroundSize='100% 100%';disk.dataset.wheelSpace=key;disk.dataset.referenceL=rgb?'':'.7';disk.dataset.referenceC=rgb?'':'.2';
    disk.title=rgb?t('scene.wheel.rgb.title', null, '선형 DWG 오프셋 · 18% 회색·단위 가중치의 색 안내'):t('scene.wheel.oklab.title', null, 'Oklab 색 방향 안내 · 실제 효과는 사진의 명도·혼합·균형에 따라 달라집니다.');
  }
  function numbers(host,{get,edit,changed,label,enabled=()=>true}){
    const W=root.SceneColor.wheels,O=root.SceneColor.oklab,fields=new Map();host.classList.add('bottom-wheel-rgb','scene-wheel-rgb');
    const note=host.ownerDocument.createElement('small');note.className='scene-wheel-model';host.after(note);
    function sync(){
      const wheel=get();if(!wheel)return;
      const values=W.rgbValues(wheel,O),rgb=W.isRGB(wheel),kind=wheel.kind??'oklab-v1',disabled=!enabled();
      if(host.dataset.wheelKind!==kind||host.dataset.wheelLocale!==(root.JSPEi18n?.getLocale?.()||"ko")){
        host.dataset.wheelLocale=root.JSPEi18n?.getLocale?.()||"ko";
        host.dataset.wheelKind=kind;
        note.textContent=rgb?t('scene.wheel.rgb.label', null, '선형 DWG RGB'):'Oklab';
        note.title=rgb?t('scene.wheel.rgbNote.title', null, 'RGB 50/50/50 = 무보정. ↺를 누르면 Oklab 휠로 초기화됩니다.'):t('scene.wheel.oklabNote.title', null, '18% 회색을 기준으로 RGB를 편집합니다. 혼합과 균형은 유지됩니다.');
      }
      for(const [index,input]of fields){
        if(input.disabled!==disabled)input.disabled=disabled;
        if(input.numericExactValue!==values[index]||input.title!==String(values[index]))input.numericSync?.(values[index]);
      }
    }
    for(const [index,key]of ['R','G','B'].entries()){
      const field=host.ownerDocument.createElement('label'),input=host.ownerDocument.createElement('input');field.dataset.channel=key.toLowerCase();field.append(key);input.type='number';input.step='any';input.dataset.numberStep='.1';input.dataset.sceneWheelControl='true';input.setAttribute('aria-label',t('scene.wheel.channel.aria', { wheel: label, channel: key }, '{wheel} {channel}'));root.AdvancedColorUI.bindNumberDisplay(input,()=>W.rgbValues(get(),O)[index]);
      input.addEventListener('change',()=>{
        const current=get(),value=input.valueAsNumber;if(!enabled()||!current)return;
        const values=W.rgbValues(current,O);
        if(value===values[index]){input.removeAttribute('aria-invalid');input.numericFormat();return;}
        try{
          values[index]=value;
          const candidate=W.isRGB(current)?W.fromRGB(current,values):W.fromOklabRGB(current,values,O);
          const result=edit(wheel=>{Object.assign(wheel,candidate);});
          Promise.resolve(result).then(ok=>{
            if(ok===false)input.setAttribute('aria-invalid','true');else input.removeAttribute('aria-invalid');
            input.numericFormat();changed();sync();
          });
        }catch(error){input.setAttribute('aria-invalid','true');input.title=error.message;input.numericFormat();}
      });
      input.addEventListener('blur',()=>{input.numericFormat();sync();});field.append(input);host.append(field);fields.set(index,input);
    }sync();return sync;
  }
  root.SceneWheelUI={style,numbers};
})(globalThis);
