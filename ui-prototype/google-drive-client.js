(function(root) {
  'use strict';
  const t = (key, params, fallback) => {
    if (globalThis.JSPEi18n?.t) return globalThis.JSPEi18n.t(key, params, fallback);
    const base = typeof fallback === 'string' ? fallback : (fallback?.other ?? key);
    return String(base).replace(/\{([\w]+)\}/g, (m, k) => (params && Object.hasOwn(params, k) ? params[k] ?? m : m));
  };
  const callback='/google-oauth-callback';
  // COOP isolates the popup from its opener. Relay only to the pending same-origin state.
  if (root.location?.pathname===callback) {
    const params=new URLSearchParams(location.hash.slice(1)||location.search.slice(1));
    history.replaceState(null,'',callback);
    if (params.get('state')) {
      const channel=new BroadcastChannel('jspe.google.'+params.get('state'));
      channel.postMessage(Object.fromEntries(params));
      channel.close();
      root.close();
    }
    return;
  }

  const configKey='jspe.google.config', tokenKey='jspe.google.token';
  // Drive uses a custom browser. files.list starts at root, follows arbitrary
  // parent IDs and files.get?alt=media reads existing files. drive.file alone
  // would hide files the user hasn't granted to this app. Keep drive.readonly
  // until Drive selection moves to Google Picker. drive.file covers uploads.
  // Photos Picker grants access only to the user's selection in its own session.
  const scopes=['drive.readonly','drive.file','photospicker.mediaitems.readonly'].map(scope=>'https://www.googleapis.com/auth/'+scope);
  const drive='https://www.googleapis.com/drive/v3/files';
  const picker='https://photospicker.googleapis.com/v1';
  const folder='application/vnd.google-apps.folder';
  const base64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  const random=()=>base64url(crypto.getRandomValues(new Uint8Array(32)));
  const escape=value=>String(value).replaceAll('\\','\\\\').replaceAll("'","\\'");
  const duration=(text,fallback)=>/^\d+(\.\d+)?s$/.test(text)?parseFloat(text)*1000:fallback;

  function mediaUrl(url) {
    const target=new URL(url);
    if (target.protocol!=='https:' || !/(^|\.)googleusercontent\.com$/.test(target.hostname))
      throw Error(t('gdrive.media.urlError', null, 'Google 미디어 주소를 확인하세요.'));
    return target.href;
  }

  function createClient(adapter={}) {
    let config={}, token;
    try {
      config=root.StorageSchema
        ?root.StorageSchema.readLocalStorage(root.localStorage,configKey,'google-drive-config',{})
        :JSON.parse(root.localStorage.getItem(configKey))||{};
      token=JSON.parse(root.sessionStorage.getItem(tokenKey));
    } catch {}
    const transport=(...args)=>(adapter.fetch || root.fetch)(...args);
    const connected=()=>!!token?.access_token && token.clientId===config.clientId && token.expires>Date.now()+5000;
    function disconnect() {
      token=null;
      try { root.sessionStorage.removeItem(tokenKey); } catch {}
    }
    function configure({clientId,flow='implicit'}) {
      clientId=clientId?.trim();
      if (!clientId) throw Error(t('gdrive.login.clientId', null, 'Google 클라이언트 ID를 입력하세요.'));
      const next={clientId,flow};
      if(root.StorageSchema)root.StorageSchema.writeLocalStorage(root.localStorage,configKey,'google-drive-config',next);
      else root.localStorage.setItem(configKey,JSON.stringify(next));
      if (clientId!==config.clientId) disconnect();
      config=next;
    }
    async function authorize() {
      const {clientId,flow}=config;
      const pkce=flow==='pkce', state=random(), verifier=random();
      const redirect_uri=root.location.origin+callback;
      const popup=root.open('about:blank','_blank','popup,width=540,height=720');
      if (!popup) throw Error(t('gdrive.login.popup', null, 'Google 로그인 팝업을 허용하세요.'));
      const params=new URLSearchParams({client_id:clientId,redirect_uri,response_type:pkce?'code':'token',
        scope:scopes.join(' '),state,prompt:'select_account'});
      if (pkce) {
        params.set('code_challenge_method','S256');
        params.set('code_challenge',base64url(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
      }
      const channel=new BroadcastChannel('jspe.google.'+state);
      let timer;
      try {
        const data=await new Promise((resolve,reject)=>{
          timer=setTimeout(()=>reject(Error(t('gdrive.login.timeout', null, '로그인 시간이 만료되었습니다. 다시 연결하세요.'))),180000);
          channel.onmessage=event=>{ if (event.data?.state===state) resolve(event.data); };
          popup.location.replace('https://accounts.google.com/o/oauth2/v2/auth?'+params);
        });
        if (data.error) throw Error(t('gdrive.login.denied', null, 'Google 계정 연결이 취소되었거나 거부되었습니다.'));
        if (!pkce) return data;
        if (!data.code) throw Error(t('gdrive.login.retry', null, 'Google 인증을 다시 시도하세요.'));
        const response=await transport('https://oauth2.googleapis.com/token',{method:'POST',
          body:new URLSearchParams({client_id:clientId,code:data.code,code_verifier:verifier,redirect_uri,grant_type:'authorization_code'})});
        if (!response.ok) throw Error(t('gdrive.login.oauthError', null, 'Google 인증 실패. OAuth 클라이언트 유형을 확인하세요.'));
        return response.json();
      } finally { clearTimeout(timer); channel.close(); }
    }
    async function connect(options=config) {
      configure(options);
      const clientId=config.clientId;
      const data=adapter.auth ? await adapter.auth({clientId,scopes:[...scopes]}) : await authorize();
      if (!data?.access_token || clientId!==config.clientId) throw Error(t('gdrive.account.retry', null, 'Google 계정 연결을 다시 시도하세요.'));
      token={access_token:data.access_token,clientId,expires:Date.now()+Number(data.expires_in||3600)*1000};
      try { root.sessionStorage.setItem(tokenKey,JSON.stringify(token)); } catch {}
    }
    async function request(url,options={}) {
      if (!connected()) throw Error(t('gdrive.account.reconnect', null, 'Google 계정을 다시 연결하세요.'));
      const current=token;
      const response=await transport(url,{...options,headers:{...options.headers,Authorization:'Bearer '+current.access_token}});
      if (response.status===401 && current===token) disconnect();
      if (!response.ok) throw Error(response.status===401?t('gdrive.request.reconnect', null, 'Google 계정을 다시 연결하세요.'):t('gdrive.request.error', { status: response.status }, 'Google 요청 실패 ({status}) · 권한과 API 설정을 확인하세요.'));
      return response;
    }
    async function listFiles({folderId='root',query='',pageToken}={}) {
      const q=`'${escape(folderId)}' in parents and trashed = false`+(query?` and name contains '${escape(query)}'`:'');
      const params=new URLSearchParams({q,fields:'nextPageToken,files(id,name,mimeType,size,modifiedTime,thumbnailLink)',pageSize:100,orderBy:'folder,name_natural'});
      if (pageToken) params.set('pageToken',pageToken);
      const {files=[],nextPageToken}=await (await request(drive+'?'+params)).json();
      return {folders:files.filter(f=>f.mimeType===folder),files:files.filter(f=>f.mimeType!==folder &&
        (f.mimeType?.startsWith('image/') || globalThis.RawImport?.isRaw?.(f.name) || /\.(arw|cr[23]|nef|nrw|raf|dng|orf|rw2|pef|srw|raw|3fr|fff|iiq|rwl|kdc|mos|jpe?g|png|webp|heic)$/i.test(f.name))),nextPageToken};
    }
    async function downloadFile(id,filename,mimeType) {
      const blob=await (await request(drive+'/'+encodeURIComponent(id)+'?alt=media')).blob();
      return new File([blob],filename,{type:mimeType||blob.type});
    }
    async function uploadFile(blob,filename,{folderId='root'}={}) {
      const boundary='jspe_'+random();
      const type='multipart/related; boundary='+boundary;
      const body=new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
        JSON.stringify({name:filename,parents:[folderId]}),`\r\n--${boundary}\r\nContent-Type: ${blob.type||'application/octet-stream'}\r\n\r\n`,
        blob,`\r\n--${boundary}--\r\n`],{type});
      return (await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
        {method:'POST',headers:{'Content-Type':type},body})).json();
    }
    async function thumbnail(item,signal) {
      const url=item.baseUrl ? item.baseUrl+'=w480-h360' : item.thumbnailLink;
      if (!url) return null;
      return (await request(mediaUrl(url),{signal})).blob();
    }
    async function downloadPhoto(item) {
      const blob=await (await request(mediaUrl(item.baseUrl+'=d'))).blob();
      return new File([blob],item.name,{type:item.mimeType||blob.type});
    }
    async function pickPhotos(signal) {
      const popup=adapter.openPicker ? null : root.open('about:blank','_blank');
      if (!popup && !adapter.openPicker) throw Error(t('gdrive.photos.popup', null, 'Google 포토 팝업을 허용하세요.'));
      let session;
      try {
        session=await (await request(picker+'/sessions',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',signal})).json();
        if (new URL(session.pickerUri).origin!=='https://photos.google.com') throw Error(t('gdrive.photos.urlError', null, 'Google 포토 주소를 확인하세요.'));
        if (adapter.openPicker) adapter.openPicker(session.pickerUri);
        else { popup.opener=null; popup.location.replace(session.pickerUri); }
      } catch (error) {popup?.close();throw error;}
      const id=session.id, endpoint=picker+'/sessions/'+encodeURIComponent(id);
      const cleanup=()=>request(endpoint,{method:'DELETE'}).catch(()=>{});
      signal?.addEventListener('abort',cleanup,{once:true});
      let deadline=Date.now()+600000;
      while (!session.mediaItemsSet) {
        const poll=session.pollingConfig;
        deadline=Math.min(deadline,Date.now()+duration(poll?.timeoutIn,600000));
        const delay=Math.max(100,duration(poll?.pollInterval,3000));
        if (Date.now()+delay>deadline) throw Error(t('gdrive.photos.timeout', null, '사진 선택 시간이 만료되었습니다. 다시 시도하세요.'));
        await new Promise(resolve=>setTimeout(resolve,delay));
        signal?.throwIfAborted();
        session=await (await request(endpoint,{signal})).json();
      }
      const items=[];
      const params=new URLSearchParams({sessionId:id});
      for (;;) {
        const page=await (await request(picker+'/mediaItems?'+params,{signal})).json();
        for (const {id,type,mediaFile:file} of page.mediaItems||[]) {
          if (!file?.baseUrl || type==='VIDEO' || file.mimeType?.startsWith('video/')) continue;
          items.push({...file,id,name:file.filename||id+'.jpg'});
        }
        if (!page.nextPageToken) return items;
        params.set('pageToken',page.nextPageToken);
      }
    }
    return {configure,connect,disconnect,connected,get config(){return {...config};},listFiles,downloadFile,
      uploadFile,thumbnail,pickPhotos,downloadPhoto,setAdapter(value){adapter=value||{};}};
  }

  root.JSPEGoogleDrive=Object.assign(createClient(),{createClient});
})(globalThis);
