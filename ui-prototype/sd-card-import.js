(function(root) {
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const supported = /\.(jpe?g|png|webp|gif|avif|bmp|tiff?|heic|heif|arw|cr[23]|nef|nrw|raf|orf|rw2|dng|pef|srw|raw|3fr|fff|iiq|rwl|kdc|mos)$/i;
  const camera = /^(?:DCIM|PRIVATE\/M4ROOT)(?:\/|$)/i;
  const limit = 10000;
  const day = ms => new Date(ms).toISOString().slice(0,10);
  const invoke = () => root.__TAURI__?.core?.invoke;

  function folders(value) {
    if (!value) return [];
    const parts = value.split(/[\\/]/);
    if (parts.length>16 || parts.some(name=>!name || /[. ]$|[<>:"|?*\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)))
      throw Error(t('sd.import.folderError', null, '하위 폴더 이름을 확인하세요.'));
    return parts;
  }

  function fromFiles(files, card = true) {
    const rows = [];
    for (const file of files) {
      if (!supported.test(file.name)) continue;
      const relativePath = file.webkitRelativePath || file.name;
      const parts = relativePath.split('/');
      if (parts.length>14 || parts.includes('..')) continue;
      rows.push({file, filename:file.name, size:file.size, modifiedMs:file.lastModified,
        relativePath, folder:parts.slice(0,-1).join('/'), isRaw:!!root.RawImport?.isRaw(file.name)});
    }
    const dcim = card && rows.filter(row=>camera.test(row.relativePath) || camera.test(row.relativePath.split('/').slice(1).join('/')));
    return (dcim?.length ? dcim : rows).slice(0,limit);
  }

  async function scanDirectory(handle) {
    const files = [];
    let budget = 50000;
    async function visit(directory, path, depth) {
      const entries = [];
      for await (const item of directory.values()) {
        if (--budget < 0) break;
        entries.push(item);
      }
      const priority = depth===0 ? entries.filter(item=>item.kind==='directory' && /^dcim$/i.test(item.name)) : [];
      if (!depth) {
        const sony = entries.find(item=>item.kind==='directory' && /^private$/i.test(item.name));
        if (sony) for await (const item of sony.values()) {
          if (--budget<0) break;
          if (item.kind==='directory' && /^m4root$/i.test(item.name)) priority.push(item);
        }
      }
      for (const item of priority.length ? priority : entries) {
        if (files.length>=limit) break;
        const relative = path+'/'+(priority.length && /^m4root$/i.test(item.name)?'PRIVATE/':'')+item.name;
        if (item.kind==='directory') {
          if (depth<11 && budget>0) await visit(item,relative,depth+1);
        } else if (supported.test(item.name)) {
          const file=await item.getFile();
          Object.defineProperty(file,'webkitRelativePath',{value:relative,configurable:true});
          files.push(file);
        }
      }
    }
    await visit(handle,handle.name,0);
    return fromFiles(files);
  }

  async function scanCard(source) {
    if (typeof source!=='string') return scanDirectory(source);
    const rows = await invoke()('desktop_scan_sd_card',{root:source});
    return rows.map(row=>({...row,sourceRoot:source}));
  }

  async function pickDirectory(write=false, native=!!invoke()) {
    if (native) return invoke()('desktop_pick_folder');
    if (!root.showDirectoryPicker) throw Error(t('sd.import.permissionError', null, '폴더 쓰기 권한이 필요합니다. 현재 위치에서 추가를 선택하세요.'));
    return root.showDirectoryPicker({mode:write?'readwrite':'read',id:write?'jspe-output':'jspe-card'});
  }

  async function readFile(row) {
    if (row.file) return row.file;
    const bytes = await invoke()('desktop_read_sd_file',{root:row.sourceRoot,relativePath:row.relativePath});
    const type = ({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'})[row.filename.split('.').pop().toLowerCase()];
    return new File([bytes],row.filename,{type,lastModified:row.modifiedMs});
  }

  async function copyWeb(row, destination, parts, skip) {
    let dir=destination;
    for (const part of parts) dir=await dir.getDirectoryHandle(part,{create:true});
    for (let i=0;i<limit;i++) {
      const name=i ? row.filename.replace(/(\.[^.]+)$/,` (${i})$1`) : row.filename;
      try {
        const existing=await dir.getFileHandle(name);
        if (skip && (await existing.getFile()).size===row.size) return null;
        continue;
      } catch (error) {
        if (error.name!=='NotFoundError') throw error;
      }
      const target=await dir.getFileHandle(name,{create:true});
      if ((await target.getFile()).size) continue;
      const writer=await target.createWritable();
      try { await writer.write(row.file); await writer.close(); }
      catch (error) { await writer.abort().catch(()=>{}); throw error; }
      return {file:await target.getFile(),path:[destination.name,...parts].join('/')};
    }
    throw Error(t('sd.import.collisionError', null, '같은 이름의 파일이 너무 많습니다.'));
  }

  async function importFiles(rows,{mode='add',destination,subfolder='',organizeByDate=false,skipDuplicates=true,progress}={}) {
    const copying=mode==='copy';
    if (copying && !destination) throw Error(t('sd.import.targetError', null, '대상 폴더를 선택하세요.'));
    const parts=copying ? folders(subfolder.trim()) : [];
    const result={files:[],copied:0,skipped:0,failed:0};
    for (const [index,row] of rows.entries()) {
      try {
        let entry;
        if (!copying) {
          // The catalog checks SHA-256, including reconnections after a reload.
          entry={file:await readFile(row),path:row.folder};
        } else if (row.sourceRoot) {
          const report=await invoke()('desktop_import_sd_files',{sourceRoot:row.sourceRoot,files:[row.relativePath],
            destinationDir:destination,subfolder:parts.join("/"),organizeByDate,skipDuplicates});
          if (report.failed) throw Error(t('sd.import.copyError', null, '파일 복사 실패'));
          if (report.copied) {
            // Keep machine paths out of relative-file catalog locators.
            const output=report.importedPaths[0].replaceAll('\\','/').split('/');
            const relative=output.slice(-(parts.length+(organizeByDate?2:1)));
            const relativePath=relative.join('/'), filename=relative.pop();
            const label=destination.split(/[\\/]/).filter(Boolean).pop().replace(/:$/,'');
            const file=await readFile({...row,sourceRoot:destination,relativePath,filename});
            entry={file,path:[label,...relative].join('/')};
          }
        } else {
          entry=await copyWeb(row,destination,organizeByDate?[...parts,day(row.modifiedMs)]:parts,skipDuplicates);
        }
        if (entry) { result.files.push(entry); if (copying) result.copied++; }
        else result.skipped++;
      } catch (error) {
        result.failed++;
        result.error=String(error.message||error);
      }
      progress?.(index+1,rows.length);
    }
    return result;
  }

  root.JSPESDCard = {fromFiles,scanCard,pickDirectory,readFile,importFiles,day,folders,supported,
    get desktop(){return !!invoke();},listCards:()=>invoke()?.('desktop_list_sd_cards')||Promise.resolve([])};
})(globalThis);
