(function(root){
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const D=root.SceneLutDocument,L=root.SceneLut;
  class SceneLutUI {
    constructor(controller){this.controller=controller;}
    open(title){
      this.close();const dialog=this.dialog=document.createElement('dialog');dialog.className='scene-lut-dialog';
      dialog.innerHTML='<header><h2></h2><button type="button">×</button></header><div class="scene-lut-fields"></div><p class="scene-lut-message" role="status"></p><footer><button type="button" class="scene-lut-cancel"></button><button type="button" class="scene-lut-confirm"></button></footer>';
      dialog.querySelector("header button").setAttribute("aria-label", t('lut.dialog.close.aria', null, 'LUT 창 닫기'));
      dialog.querySelector(".scene-lut-cancel").textContent = t('lut.dialog.cancel.label', null, '취소');
      dialog.querySelector(".scene-lut-confirm").textContent = t('lut.dialog.confirm.label', null, '확인');
      dialog.querySelector('h2').textContent=title;dialog.querySelector('header button').onclick=()=>this.close();dialog.querySelector('.scene-lut-cancel').onclick=()=>this.close();dialog.addEventListener('cancel',event=>{event.preventDefault();this.close();});
      document.body.append(dialog);dialog.showModal();return dialog;
    }
    close(){this.abort?.abort();this.abort=null;if(this.dialog){this.dialog.close();this.dialog.remove();this.dialog=null;}}
    message(text,error=false){if(!this.dialog)return;const node=this.dialog.querySelector('.scene-lut-message');node.textContent=text;node.dataset.error=String(error);}
    profileFields(host,label,key,value){
      const box=document.createElement('fieldset');box.dataset.lutProfile=key;const legend=document.createElement('legend');legend.textContent=label;box.append(legend);
      const names={dwg:'DaVinci Wide Gamut',srgb:'sRGB','display-p3':'Display P3',rec2020:'Rec.2020',linear:t('lut.dialog.linear.label', null, 'linear'),'scene-relative':t('lut.dialog.sceneRelative.label', null, 'scene-relative'),'display-relative':t('lut.dialog.displayRelative.label', null, 'display-relative'),rec709:t('lut.dialog.rec709.label', null, 'Rec.709 원색')};
      for(const [field,options]of [['gamut',L.spaces],['transfer',L.transfers],['reference',['scene-relative','display-relative']]]){
        const row=document.createElement('label'),caption=document.createElement('span'),select=document.createElement('select');caption.textContent={gamut:t('lut.dialog.gamut.label', null, '색역'),transfer:t('lut.dialog.transfer.label', null, '전달함수'),reference:t('lut.dialog.reference.label', null, '참조 기준')}[field];select.dataset.lutField=field;select.setAttribute('aria-label',t('lut.dialog.profile.aria', { direction: label, field: caption.textContent }, '{direction} {field}'));
        const empty=document.createElement('option');empty.value='';empty.textContent=t('lut.dialog.profile.placeholder', null, '명시적으로 선택');select.append(empty);for(const option of options){const node=document.createElement('option');node.value=option;node.textContent=names[option]||option;select.append(node);}select.value=value?.[field]||'';row.append(caption,select);box.append(row);
      }
      const white=document.createElement('small');white.textContent=t('lut.dialog.white.note', null, '백색 D65 · 상대값 1 = 기준 백색');box.append(white);host.append(box);
    }
    readProfile(key){const p={white:'D65'};for(const node of this.dialog.querySelectorAll(`[data-lut-profile="${key}"] select`))p[node.dataset.lutField]=node.value;L.profile(p);return p;}
    download(text,filename){const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=filename.replace(/[<>:"/\\|?*]/g,'_');a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
    async import(file){
      const context=this.controller.context();if(!context)return;
      try{
        if(file.size>L.maxTextBytes)throw Error(t('lut.dialog.fileSize.error', null, 'LUT 파일은 20MiB 이하만 지원합니다.'));const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer()),parsed=D.inspect(text),sha256=await D.sha256(text);
        const commit=contract=>{if(this.controller.context()?.work!==context.work)throw Error(t('lut.dialog.importChanged.error', null, '사진이나 Work가 바뀌었습니다. 다시 불러오세요.'));const lut=D.parse(text,{colorContract:contract,filename:file.name,sha256});this.controller.add(lut,file.name);this.close();};
        const dialog=this.open(t('lut.dialog.import.title', null, 'LUT 불러오기')),host=dialog.querySelector('.scene-lut-fields');
        if(parsed.colorContract){const p=document.createElement('p');p.textContent=`${file.name} · ${parsed.size}³ · ${parsed.colorContract.input.gamut}/${parsed.colorContract.input.transfer} → ${parsed.colorContract.output.gamut}/${parsed.colorContract.output.transfer}`;host.append(p);}
        else{this.profileFields(host,t('lut.dialog.importInput.label', null, '입력'),'input');this.profileFields(host,t('lut.dialog.importOutput.label', null, '출력'),'output');}
        const domain=document.createElement('p');domain.textContent=t('lut.dialog.domain.note', { min: parsed.min.join(', '), max: parsed.max.join(', ') }, '입력 도메인 {min} ~ {max} · 범위 밖 입력은 제한됩니다. LUT 뒤에서 DWG 보정을 계속할 수 있습니다.');host.append(domain);
        this.message(parsed.colorContract?t('lut.dialog.embedded.note', null, '파일에 명시된 프로파일을 사용합니다.'):t('lut.dialog.choose.note', null, '파일명만으로 색공간을 추정하지 않습니다. LUT 제작자가 명시한 입출력 프로파일을 선택하세요.'));
        dialog.querySelector('.scene-lut-confirm').onclick=()=>{try{commit(parsed.colorContract||D.descriptor(this.readProfile('input'),this.readProfile('output'),{min:parsed.min,max:parsed.max,provenance:{origin:'user-explicit',filename:file.name,sourceSHA256:sha256}}));}catch(error){this.message(error.message,true);}};
      }catch(error){this.controller.error(error.message);}
    }
    export(step){
      const context=this.controller.context();if(!context)return;
      let plan;
      try{plan=D.exportPlan(context.work,step,s=>this.controller.name(s));}
      catch(error){this.controller.error(error.message);return;}
      const {steps,title,filename}=plan,captured=structuredClone(step),dialog=this.open(t('lut.dialog.export.title', null, '색보정 LUT 내보내기')),host=dialog.querySelector('.scene-lut-fields'),defaults={gamut:'dwg',transfer:'linear',white:'D65',reference:'scene-relative'};
      this.profileFields(host,t('lut.dialog.exportInput.label', null, '입력'),'input',defaults);this.profileFields(host,t('lut.dialog.exportOutput.label', null, '출력'),'output',defaults);
      for(const card of plan.cards){
        const row=document.createElement('p');
        row.textContent=card.label+(card.reason?' · '+card.reason:'');host.append(row);
      }
      const options=document.createElement('section');options.innerHTML='<label><select class="scene-lut-size"><option>17</option><option selected>33</option><option>65</option></select></label><label><input type="number" class="scene-lut-min" value="0" step="any"></label><label><input type="number" class="scene-lut-max" value="1" step="any"></label>';
      options.querySelector(".scene-lut-size").before(t('lut.dialog.grid.label', null, '격자') + " ");
      options.querySelector(".scene-lut-size").setAttribute("aria-label", t('lut.dialog.grid.aria', null, 'LUT 격자'));
      options.querySelector(".scene-lut-min").before(t('lut.dialog.minimum.label', null, '입력 최솟값') + " ");
      options.querySelector(".scene-lut-min").setAttribute("aria-label", t('lut.dialog.minimum.aria', null, 'LUT 입력 최솟값'));
      options.querySelector(".scene-lut-max").before(t('lut.dialog.maximum.label', null, '입력 최댓값') + " ");
      options.querySelector(".scene-lut-max").setAttribute("aria-label", t('lut.dialog.maximum.aria', null, 'LUT 입력 최댓값'));host.append(options);
      this.message(t('lut.dialog.export.note', null, '창을 연 시점의 카드와 색보정 순서를 float로 평가합니다. 원본 현상 화이트밸런스는 포함하지 않습니다. 다른 앱에서는 입출력 프로파일을 직접 지정해야 할 수 있습니다.'));
      if(captured.settings.lut?.source?.originalText){const original=document.createElement('button');original.type='button';original.className='scene-lut-original';original.textContent=t('lut.dialog.original.label', null, '불러온 LUT 원본 파일 저장');original.onclick=()=>{const {originalText,filename}=captured.settings.lut.source;if(this.controller.enqueue){this.controller.enqueue({filename:filename.replace(/[<>:"/\\|?*]/g,'_'),snapshot:{originalText,filename},description:t('lut.dialog.original.description', null, '불러온 원본 LUT 파일을 변경 없이 전달합니다.'),produce:async()=>({text:originalText})});this.close();}else this.download(originalText,filename);};host.append(original);}
      if(!steps.length){
        this.message(plan.message,true);dialog.querySelector('.scene-lut-confirm').disabled=true;return;
      }
      dialog.querySelector('.scene-lut-confirm').textContent=t('lut.dialog.stack.title', null, '스택 LUT 생성');dialog.querySelector('.scene-lut-confirm').onclick=async()=>{
        if(this.controller.enqueue){
          try{
            if(this.controller.context()?.work!==context.work||!context.work.steps.includes(step))throw Error(t('lut.dialog.queueChanged.error', null, '사진이나 작업이 바뀌었습니다. 다시 생성하세요.'));
            const min=dialog.querySelector('.scene-lut-min').valueAsNumber,max=dialog.querySelector('.scene-lut-max').valueAsNumber,options={size:Number(dialog.querySelector('.scene-lut-size').value),input:this.readProfile('input'),output:this.readProfile('output'),min:[min,min,min],max:[max,max,max],title};
            D.assertExportable(steps);D.descriptor(options.input,options.output,{min:options.min,max:options.max});
            this.controller.enqueue({filename,snapshot:{steps,options},description:t('lut.dialog.queue.description', null, '명시한 입출력 색공간의 float LUT입니다. 격자 보간 결과는 원래 보정 함수의 근사입니다.'),produce:async({signal,progress})=>{const lut=await D.bake(steps,{...options,signal,onProgress:({phase,completed,total})=>progress(phase==='bake'?t('lut.dialog.generate.phase', null, 'LUT 생성'):phase,completed/total)});progress(t('lut.dialog.serialize.phase', null, 'LUT 직렬화'),null);return {text:D.serialize(lut)};}});
            this.close();
          }catch(error){this.message(error.message,true);}
          return;
        }
        const button=dialog.querySelector('.scene-lut-confirm');button.disabled=true;const abort=this.abort=new AbortController();
        try{if(this.controller.context()?.work!==context.work||!context.work.steps.includes(step))throw Error(t('lut.dialog.progressChanged.error', null, '사진이나 작업이 바뀌었습니다. 다시 생성하세요.'));const min=dialog.querySelector('.scene-lut-min').valueAsNumber,max=dialog.querySelector('.scene-lut-max').valueAsNumber,lut=await D.bake(steps,{size:Number(dialog.querySelector('.scene-lut-size').value),input:this.readProfile('input'),output:this.readProfile('output'),min:[min,min,min],max:[max,max,max],title,signal:abort.signal,onProgress:({completed,total})=>{if(this.dialog===dialog&&this.abort===abort)this.message(t('lut.dialog.generate.progress', { percent: Math.floor(completed/total*100), completed: completed.toLocaleString(), total: total.toLocaleString() }, 'LUT 생성 {percent}% · {completed} / {total}'));}});
          if(this.controller.context()?.work!==context.work||!context.work.steps.includes(step))throw Error(t('lut.dialog.saveChanged.error', null, '사진이나 작업이 바뀌었습니다. 다시 생성하세요.'));this.download(D.serialize(lut),filename);this.message(t('lut.dialog.saved.message', { size: lut.size }, '{size}³ float LUT를 저장했습니다. 보간 결과는 원래 보정 함수의 근사입니다.'));
        }catch(error){if(error.name!=='AbortError')this.message(error.message,true);}finally{if(this.dialog===dialog)button.disabled=false;}
      };
    }
    async applyBundled(text,{filename,label}={}){
      const context=this.controller.context();if(!context)return false;
      try{
        const sha256=await D.sha256(text);
        if(this.controller.context()?.work!==context.work)throw Error(t('lut.dialog.importChanged.error', null, '사진이나 Work가 바뀌었습니다. 다시 불러오세요.'));
        const lut=D.parse(text,{filename:filename||'sample.cube',sha256});
        this.controller.add(lut,label||lut.title||filename||'LUT');
        return lut;
      }catch(error){this.controller.error(error.message);return false;}
    }
    exportPreset(preset,displayName){
      let plan;
      try{plan=D.presetExportPlan(preset,s=>this.controller.name(s));}
      catch(error){this.controller.error(error.message);return;}
      const {steps,filename}=plan,title=displayName||plan.title,outFilename=title.replace(/[<>:"/\\|?*]/g,'_')+'.cube'||filename;
      const dialog=this.open(t('lut.dialog.presetExport.title', null, '프리셋을 LUT(.cube)로 만들기')),host=dialog.querySelector('.scene-lut-fields'),defaults={gamut:'dwg',transfer:'linear',white:'D65',reference:'scene-relative'};
      this.profileFields(host,t('lut.dialog.exportInput.label', null, '입력'),'input',defaults);this.profileFields(host,t('lut.dialog.exportOutput.label', null, '출력'),'output',defaults);
      for(const card of plan.cards){
        const row=document.createElement('p');
        row.textContent=card.label+(card.reason?' · '+card.reason:'');host.append(row);
      }
      const options=document.createElement('section');options.innerHTML='<label><select class="scene-lut-size"><option>17</option><option selected>33</option><option>65</option></select></label><label><input type="number" class="scene-lut-min" value="0" step="any"></label><label><input type="number" class="scene-lut-max" value="1" step="any"></label>';
      options.querySelector('.scene-lut-size').before(t('lut.dialog.grid.label', null, '격자') + ' ');
      options.querySelector('.scene-lut-size').setAttribute('aria-label', t('lut.dialog.grid.aria', null, 'LUT 격자'));
      options.querySelector('.scene-lut-min').before(t('lut.dialog.minimum.label', null, '입력 최솟값') + ' ');
      options.querySelector('.scene-lut-min').setAttribute('aria-label', t('lut.dialog.minimum.aria', null, 'LUT 입력 최솟값'));
      options.querySelector('.scene-lut-max').before(t('lut.dialog.maximum.label', null, '입력 최댓값') + ' ');
      options.querySelector('.scene-lut-max').setAttribute('aria-label', t('lut.dialog.maximum.aria', null, 'LUT 입력 최댓값'));host.append(options);
      this.message(t('lut.dialog.presetExport.note', null, '프리셋의 색보정 단계를 32비트 float로 평가해 # JSPE_LUT_METADATA 계약이 포함된 .cube 파일로 생성합니다.'));
      if(!steps.length){
        this.message(plan.message,true);dialog.querySelector('.scene-lut-confirm').disabled=true;return;
      }
      const confirmButton=dialog.querySelector('.scene-lut-confirm');
      confirmButton.textContent=t('lut.dialog.presetExport.confirm', null, '프리셋 LUT 생성');
      confirmButton.onclick=async()=>{
        if(this.controller.enqueue){
          try{
            const min=dialog.querySelector('.scene-lut-min').valueAsNumber,max=dialog.querySelector('.scene-lut-max').valueAsNumber,bakeOptions={size:Number(dialog.querySelector('.scene-lut-size').value),input:this.readProfile('input'),output:this.readProfile('output'),min:[min,min,min],max:[max,max,max],title};
            D.assertExportable(steps);D.descriptor(bakeOptions.input,bakeOptions.output,{min:bakeOptions.min,max:bakeOptions.max});
            this.controller.enqueue({filename:outFilename,snapshot:{steps,options:bakeOptions},description:t('lut.dialog.queue.description', null, '명시한 입출력 색공간의 float LUT입니다. 격자 보간 결과는 원래 보정 함수의 근사입니다.'),produce:async({signal,progress})=>{const lut=await D.bake(steps,{...bakeOptions,signal,onProgress:({phase,completed,total})=>progress(phase==='bake'?t('lut.dialog.generate.phase', null, 'LUT 생성'):phase,completed/total)});progress(t('lut.dialog.serialize.phase', null, 'LUT 직렬화'),null);return {text:D.serialize(lut)};}});
            this.controller.onPresetLutExported?.({preset,filename:outFilename,size:bakeOptions.size});
            this.close();
          }catch(error){this.message(error.message,true);}
          return;
        }
        confirmButton.disabled=true;const abort=this.abort=new AbortController();
        try{
          const min=dialog.querySelector('.scene-lut-min').valueAsNumber,max=dialog.querySelector('.scene-lut-max').valueAsNumber,bakeOptions={size:Number(dialog.querySelector('.scene-lut-size').value),input:this.readProfile('input'),output:this.readProfile('output'),min:[min,min,min],max:[max,max,max],title};
          const lut=await D.bake(steps,{...bakeOptions,signal:abort.signal,onProgress:({completed,total})=>{if(this.dialog===dialog&&this.abort===abort)this.message(t('lut.dialog.generate.progress', { percent: Math.floor(completed/total*100), completed: completed.toLocaleString(), total: total.toLocaleString() }, 'LUT 생성 {percent}% · {completed} / {total}'));}});
          this.download(D.serialize(lut),outFilename);
          this.controller.onPresetLutExported?.({preset,filename:outFilename,size:lut.size});
          this.message(t('lut.dialog.saved.message', { size: lut.size }, '{size}³ float LUT를 저장했습니다. 보간 결과는 원래 보정 함수의 근사입니다.'));
        }catch(error){if(error.name!=='AbortError')this.message(error.message,true);}finally{if(this.dialog===dialog)confirmButton.disabled=false;}
      };
    }
  }
  root.SceneLutUI=SceneLutUI;
})(globalThis);
