(function(root) {
  'use strict';
  const normalize = text => text.toLowerCase().trim().replace(/\s+/g,' ');
  const compact = text => text.replace(/\s/g,'');
  const initials = text => compact(text).replace(/[\uac00-\ud7a3]/g,
    c => 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[Math.floor((c.charCodeAt(0)-0xac00)/588)]);

  const formatShortcut = key => key?.replace('Ctrl+',/Mac/.test(root.navigator?.platform)?'⌘':'Ctrl+');

  function rank(text, query) {
    if (!query || text === query) return 0;
    if (text.startsWith(query)) return 1;
    let at = text.indexOf(query);
    while (at > 0) {
      if (/[^\p{L}\p{N}]/u.test(text[at-1])) return 2;
      at = text.indexOf(query,at+1);
    }
    if (compact(text).includes(compact(query))) return 3;
    if (/^[ㄱ-ㅎ ]+$/.test(query)) {
      const key = initials(text), match = compact(query);
      if (key===match) return 4;
      if (key.includes(match)) return 4.5;
    }
    return Infinity;
  }

  function search(items, value) {
    const query = normalize(value).slice(0,128);
    return items.map(item => {
      const best = q => Math.min(...item.terms.map(term => rank(term,q)));
      let score = best(query);
      if (!Number.isFinite(score) && query.includes(' '))
        score = 5 + Math.max(...query.split(' ').map(best));
      if (!Number.isFinite(score) && item.groups.some(term => rank(term,query)<Infinity)) score = 10;
      if (!Number.isFinite(score) && /^[a-z]{3,}$/.test(query)) {
        // Ordered letters allow abbreviated English queries without outranking words.
        for (const term of item.terms) {
          let i = 0;
          for (const ch of term) if (ch===query[i]) i++;
          if (i===query.length) score = Math.min(score,20+term.length-query.length);
        }
      }
      return {...item,score};
    }).filter(item => Number.isFinite(item.score)).sort((a,b) => a.score-b.score);
  }

  function available(item, state) {
    return !state.locked && (!item.photo || state.photo) && !state.disabled?.has(item.id);
  }

  function catalog(i18n, bindings) {
    const result = [];
    // Keep the current label and the other two translations in the same index.
    const t = key => [i18n.t(key), ...i18n.labels(key)];
    let group, photo = true;
    function add(id, labels, aliases=[], target=null, shortcut=id) {
      const terms = [...labels,...aliases.flat(),id].map(normalize);
      const hint = bindings[shortcut];
      if (hint) terms.push(normalize(hint));
      result.push({id, label:labels[0], group:group[0], groups:group.map(normalize),
        terms:[...new Set(terms)], photo, hint, target});
    }
    group = t('controls.palette.edit');
    add('toolBasic',t('nav.tab.basicAria'),[],['basic']);
    const sliders = {
      temperature:t('develop.temperature.aria'), tint:t('develop.tint.aria'),
      exposure:t('develop.exposure.aria'), contrast:t('develop.contrast.aria'),
      contrastPivot:t('develop.contrastPivot.aria'), highlights:t('develop.highlights.aria'),
      shadows:t('develop.shadows.aria'), whites:t('develop.whites.aria'), blacks:t('develop.blacks.aria'),
      clarity:t('develop.clarity.aria'), texture:t('develop.texture.aria'), dehaze:t('develop.dehaze.aria'),
      vibrance:t('develop.vibrance.aria'), saturation:t('develop.saturation.aria')
    };
    const aliases = {
      highlights:t('controls.palette.highlights'), shadows:t('controls.palette.shadows'),
      whites:t('controls.palette.whites'), blacks:t('controls.palette.blacks'),
      clarity:[...t('controls.palette.clarity'),...t('controls.palette.detail'),...t('controls.palette.sharp')],
      vibrance:t('controls.palette.vibrance')
    };
    for (const [key,label] of Object.entries(sliders))
      add(key,label,aliases[key],['basic','input[type=range][data-setting="'+key+'"]']);
    add('toolColor',t('controls.palette.color'),[t('nav.tab.color')],['color','.color-mixer input[type=range]']);
    add('curves',t('nav.tab.curves'),[t('controls.palette.grading'),'tone curve']);
    add('wheels',t('curves.wheels.heading'),[t('controls.palette.grading'),'color wheels']);
    add('vignette',t('controls.vignette.heading'),[t('controls.effects.heading')],['basic','[data-field=vignetteAmount] input[type=range]']);
    add('grain',t('controls.grain.heading'),[t('controls.effects.heading')],['basic','[data-field=grainAmount] input[type=range]']);
    add('lens',t('controls.palette.lens'),[t('controls.optics.heading')],['crop','[data-optics=lensfun]']);
    add('perspective',t('controls.perspective.heading'),[t('controls.optics.heading')],['crop','[data-optics=vertical]']);
    add('defringe',t('controls.palette.fringe'),[t('controls.ca.label')],['crop','[data-optics=ca]']);
    add('toolDevelop',t('nav.tab.develop'),[],['develop']);
    add('toolCrop',t('nav.tab.cropAria'),[],['crop','.crop-image-edit']);
    add('toolMask',t('nav.tab.mask'),['masking'],['mask','.v5-mask-tools button']);
    add('toolAi',t('controls.palette.noise'),['ai','denoise',t('develop.detail.group')],['ai','[data-nr-slider]']);
    add('history',t('shortcuts.history.label'),['snapshots']);
    add('presets',t('nav.panel.presets'));
    group = t('controls.palette.stack');
    add('add',t('controls.palette.add'),[t('controls.newWork.label')]);
    add('film',t('controls.palette.film'));
    add('lut',t('controls.palette.lut'));
    add('copy',t('shortcuts.copy.label'),[t('controls.palette.copy'),'virtual copy']);
    add('snapshot',t('controls.snapshot.save'),[t('shortcuts.snapshot.label'),t('controls.snapshots.tab')]);
    add('tone',t('controls.palette.tone'),[t('develop.auto.toneAria')]);
    add('wb',t('controls.palette.wb'),[t('develop.auto.wbAria'),'awb']);
    add('reset',t('controls.palette.reset'));
    group = t('controls.palette.view');
    add('fit',t('shortcuts.fit.label'),[t('controls.viewFit.label'),t('controls.palette.fit')]);
    add('actual',['100%'],['zoom 100%']);
    add('double',['200%'],['zoom 200%']);
    add('toggleOriginal',t('shortcuts.toggleOriginal.label'),[t('menu.original.label'),t('controls.palette.toggle')]);
    add('split',t('controls.palette.split'),[t('shortcuts.split.label'),t('controls.palette.splitToggle')]);
    add('clip',t('shortcuts.clipping.label'),[t('controls.palette.clipToggle')]);
    photo = false;
    add('toggleLeft',t('menu.left.label'));
    add('toggleRight',t('menu.right.label'));
    add('toggleBottom',t('menu.bottom.label'));
    add('strip',t('controls.palette.strip'));
    group = t('controls.palette.app');
    add('files',t('controls.palette.files'),['open file']);
    add('folder',t('controls.palette.folder'));
    add('lightroom',t('library.lightroom.label'),['lrcat']);
    add('settings',t('menu.settings.label'),['preferences',t('controls.palette.settings')]);
    photo = true;
    add('export',t('shortcuts.export.label'));
    add('undo',t('shortcuts.undo.label'));
    add('redo',t('shortcuts.redo.label'));
    photo = false;
    function choice(id, prefix, names) {
      add(id,[prefix[0]+' · '+names[0]],[prefix,names,...prefix.map((p,i)=>p+' '+(names[i]||names[0]))]);
    }
    const theme = t('settings.workspaceTheme.label');
    choice('dark-gray',theme,t('settings.workspaceTheme.dark'));
    choice('charcoal',theme,t('settings.workspaceTheme.charcoal'));
    choice('oled-dark',theme,t('settings.workspaceTheme.oled'));
    choice('mid-gray',theme,t('settings.workspaceTheme.mid'));
    const languages = i18n.SUPPORTED_LOCALES.map(locale => new Intl.DisplayNames([locale],{type:'language'}));
    for (const [index,id] of i18n.SUPPORTED_LOCALES.entries())
      choice(id,t('settings.language.label'),[languages[index].of(id),...languages.map(names=>names.of(id))]);
    return result;
  }

  function create({state, execute, shortcuts, onError}) {
    const i18n = root.JSPEi18n, {t} = i18n;
    const dialog = document.createElement('dialog');
    dialog.className = 'v5-command';
    dialog.setAttribute('role','dialog');
    dialog.setAttribute('aria-modal','true');
    dialog.innerHTML = '<header><strong></strong><kbd>↑ ↓</kbd><kbd>Enter</kbd><button type="button">Esc</button></header>'+
      '<input maxlength="128" autofocus autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="command-results">'+
      '<div id="command-results" role="listbox"></div><p role="status"></p>';
    const input = dialog.querySelector('input'), list = dialog.querySelector('[role=listbox]');
    const status = dialog.querySelector('p');
    let previous, items, rows, active;
    i18n.ready.then(i18n.preloadLabels).then(() => { if (dialog.open) refresh(); });

    function select(index) {
      const old = rows[active];
      old?.node.setAttribute('aria-selected','false');
      active = index;
      const node = rows[index]?.node;
      if (!node) return input.removeAttribute('aria-activedescendant');
      node.setAttribute('aria-selected','true');
      input.setAttribute('aria-activedescendant',node.id);
      node.scrollIntoView({block:'nearest'});
    }
    function render() {
      const context = state();
      rows = search(items,input.value);
      active = -1;
      list.replaceChildren();
      let section;
      for (const [index,item] of rows.entries()) {
        if (section?.ariaLabel !== item.group) {
          section = document.createElement('section');
          section.role = 'group';
          section.ariaLabel = item.group;
          const title = document.createElement('h3');
          title.textContent = item.group;
          section.append(title);
          list.append(section);
        }
        const node = item.node = document.createElement('div');
        node.id = 'command-'+item.id;
        node.role = 'option';
        node.textContent = item.label;
        item.available = available(item,context);
        node.setAttribute('aria-disabled',String(!item.available));
        node.setAttribute('aria-selected','false');
        if (item.hint || !item.available) {
          const key = document.createElement('kbd');
          key.textContent = item.available ? formatShortcut(item.hint) : t('controls.palette.unavailable');
          node.append(key);
        }
        node.onmousedown = e => e.preventDefault();
        node.onclick = () => run(index);
        section.append(node);
      }
      status.hidden = !!rows.length;
      status.textContent = rows.length ? '' : t('controls.palette.note');
      list.scrollTop = 0;
      select(rows.findIndex(row => row.available));
    }
    function refresh() {
      dialog.ariaLabel = t('controls.palette.aria');
      dialog.querySelector('strong').textContent = list.ariaLabel = t('controls.palette.heading');
      input.ariaLabel = t('controls.command.aria');
      input.placeholder = t('controls.command.placeholder');
      items = catalog(i18n,shortcuts());
      render();
    }
    function close() {
      dialog.close();
      dialog.remove();
      if (previous?.isConnected) previous.focus({preventScroll:true});
    }
    async function run(index) {
      const item = rows[index];
      if (!item || !item.available) return;
      if (!available(item,state())) return render();
      close();
      try { await execute(item); } catch (error) { onError(error.message); }
    }
    dialog.oncancel = e => { e.preventDefault(); close(); };
    dialog.querySelector('button').onclick = close;
    dialog.onclick = e => { if (e.target === dialog) close(); };
    input.oninput = render;
    dialog.onkeydown = e => {
      if (e.isComposing || e.keyCode===229) return;
      const key = e.key;
      if (!['ArrowDown','ArrowUp','Home','End','Escape','Enter'].includes(key)) return;
      if (key==='Enter' && e.target !== input) return;
      e.preventDefault();
      e.stopPropagation();
      if (key==='Escape') return close();
      if (key==='Enter') return run(active);
      const enabled = rows.flatMap((row,i) => row.available ? [i] : []);
      if (!enabled.length) return;
      const delta = key==='ArrowDown' ? 1 : -1;
      const next = (enabled.indexOf(active)+delta+enabled.length)%enabled.length;
      select(key==='Home' ? enabled[0] : key==='End' ? enabled.at(-1) : enabled[next]);
      input.focus();
    };
    return {toggle() {
      if (dialog.open) return close();
      previous = document.activeElement;
      input.value = '';
      document.body.append(dialog);
      dialog.showModal();
      refresh();
      input.focus();
    }};
  }
  function mount() {
    function state() {
      const disabled = new Set();
      const id = selectedSample?.dataset.photoKey;
      const photo = !!id && imageWork.has(id) && mergeSourceId===null && !workReadOnly.has(id);
      if (!appShell.lightroomUI) disabled.add('lightroom');
      if (!canAutoAdjust()) { disabled.add('tone'); disabled.add('wb'); }
      if (addStepButton.disabled) { disabled.add('add'); disabled.add('film'); }
      if (photo) {
        const work = currentWork();
        const step = work.steps.find(s => s.id===work.activeId);
        if (step?.type || step?.operations) disabled.add('reset');
        if (isSceneWork(work)) {
          for (const [,keys] of basicGroups)
            for (const key of keys) if (!SceneWork.capabilities.operations.includes(key)) disabled.add(key);
        }
        if (rawDeltaSelected()) {
          for (const [,keys] of basicGroups) for (const key of keys) disabled.add(key);
          for (const key of ['toolBasic','toolMask','toolCrop','toolColor','curves','wheels','grain','vignette','lens','defringe','perspective','lut']) disabled.add(key);
        }
      }
      return {photo, locked:rawExportLock, disabled};
    }

    function focus(node) {
      if (!node) return;
      for (let el=node.parentElement;el;el=el.parentElement)
        if (el.tagName==='DETAILS') el.open = true;
      if (node.tabIndex<0) node.tabIndex = -1;
      node.scrollIntoView({block:'center',inline:'nearest'});
      node.focus({preventScroll:true});
    }

    function jump(id, [tool,selector]) {
      workspace.classList.remove('focus-view');
      const tab = toolTabs.find(tab => tab.dataset.tool===tool);
      if (mobileWorkspace.active) {
        const detail = ['texture','clarity','dehaze','vibrance','saturation'].includes(id);
        mobileWorkspace.openCategory(detail ? 'detail' : ({basic:'light', color:'mixer'})[tool] || tool);
      } else {
        if (panelWindows.collapsedSides.right) panelWindows.toggleSidebar('right');
        tab.click();
      }
      const control = selector && rightContent.querySelector(selector);
      const fallback = id==='toolAi' ? rightContent.querySelector('.local-nr') : tab;
      focus(control && !control.disabled ? control : fallback || tab);
    }

    async function execute({id,target,label}) {
      if (target) return jump(id,target);
      const {commands} = appShell.controller;
      switch (id) {
        case 'curves': case 'wheels':
          workspace.classList.remove('focus-view');
          colorUI.openBottom(id);
          focus(queryUI(id==='curves' ? '.bottom-drawer .editable-curve' : '.bottom-drawer .wheel-disk'));
          return;
        case 'presets': workspace.classList.remove('focus-view'); return commands.focusPresets();
        case 'add': return V5Workshop.addEdit();
        case 'film': return V5Workshop.addFilm();
        case 'lut': return commands.importLut();
        case 'tone': case 'wb': return applyAutoAdjust(id);
        case 'reset':
          settingsHistory.boundary();
          await colorUI.controller.edit(settings => Object.assign(settings,ColorEngine.createSettings(),
            {processingModel:settings.processingModel}),{label});
          settingsHistory.boundary();
          renderTools();
          return;
        case 'toggleLeft': case 'toggleRight': case 'toggleBottom': return commands[id]();
        case 'strip': return stripHandle.click();
        case 'files': case 'folder': case 'lightroom':
          return appShell.libraryDialog.querySelector('[data-library-direct="'+id+'"]').click();
        case 'settings': return appShell.openSettings('general',document.activeElement);
        case 'ko': case 'en': case 'ja': case 'zh-Hans': case 'zh-Hant':
        case 'dark-gray': case 'charcoal': case 'oled-dark': case 'mid-gray': {
          const prefs = appShell.controller.getPreferences();
          if (root.JSPEi18n?.SUPPORTED_LOCALES?.includes(id)) prefs.uiLocale = id;
          else prefs.v5 = {...prefs.v5,workspaceTheme:id};
          return appShell.controller.savePreferences(prefs,{advancedColorScienceChanged:false});
        }
        default: return V5Workshop.run(id);
      }
    }
    return create({state,execute,shortcuts:()=>liveViewActions.shortcuts,onError:V5Workshop.toast});
  }
  const api = {mount, formatShortcut, create, catalog, search, available, rank, initials};
  if (typeof module==='object' && module.exports) module.exports = api;
  else root.CommandPalette = api;
})(globalThis);
