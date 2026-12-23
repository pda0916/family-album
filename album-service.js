// The public album and manager read the same server-backed exclusions.
(() => {
  const api = 'https://family-archive-catalog-amh7q.pda0916.chatgpt.site/api/';
  const encode = new TextEncoder();
  const cache = new Map();
  for (const name of ['contextmenu', 'dragstart']) {
    document.addEventListener(name, event => {
      if (event.target.closest?.('img, video, picture')) event.preventDefault();
    }, true);
  }
  const aliasPattern = /^[0-9a-f]{16}$/;
  const key = 'family:removed:' + new URL('./', location.href).pathname;
  let known = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(saved)) known = new Set(saved.filter(v => /^[0-9a-f]{64}$/.test(v)));
  } catch {}
  function remember(values) {
    for (const value of values) known.add(value);
    try { localStorage.setItem(key, JSON.stringify([...known])); } catch {}
  }
  async function digest(id) {
    if (cache.has(id)) return cache.get(id);
    const hash = await crypto.subtle.digest('SHA-256', encode.encode(id));
    const value = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2,'0')).join('');
    cache.set(id, value);
    return value;
  }
  async function request(route, data) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(api + route, {
        method:data ? 'POST' : 'GET',
        body:data ? JSON.stringify(data) : undefined,
        headers:data ? {'Content-Type':'text/plain;charset=UTF-8'} : {},
        cache:'no-store', redirect:'error', referrerPolicy:'no-referrer',
        signal:controller.signal, credentials:'omit'
      });
      const value = await response.json();
      if (response.ok) return value;
      const messages = {
        PASSWORD:'管理密碼不正確，請再試一次。',
        LIMIT:'嘗試次數過多，請稍後再試。',
        AUTH:'登入已逾時，請重新登入。',
        COVER:'只能指定旅行資料夾中的照片。',
        COVER_CHANGED:'這張照片或封面已變更，請重新整理後再試。',
        IDS:'請選擇 1 至 50 個項目。'
      };
      const failure = new Error(messages[value.error] || '管理服務暫時無法使用，請稍後重試。');
      failure.code = value.error;
      throw failure;
    } catch (error) {
      if (error instanceof Error && typeof error.code === 'string') throw error;
      throw new Error('無法連線到管理服務，請確認網路後再試。');
    } finally { clearTimeout(timer); }
  }
  async function apply(data) {
    if (!known.size) return data;
    const keep = new Set();
    for(let i=0;i<data.rows.length;i+=100) {
      await Promise.all(data.rows.slice(i,i+100).map(async ([id]) => {
        if (aliasPattern.test(id) && !known.has(await digest(id))) keep.add(id);
      }));
    }
    return {rows:data.rows.filter(([id])=>keep.has(id)),features:(data.features||[]).filter(([id])=>keep.has(id))};
  }
  function coverSet(ids) {
    return new Set(Array.isArray(ids) ? ids.filter(id => aliasPattern.test(id)) : []);
  }
  async function refresh(travel = false) {
    const {removed,covers} = await request(travel ? 'removed?travel=1' : 'removed');
    if (!Array.isArray(removed) || !removed.every(v=>/^[a-f0-9]{64}$/.test(v))) throw new Error('相簿移除清單無法讀取。');
    remember(removed);
    return travel && Array.isArray(covers) ? coverSet(covers) : null;
  }
  async function load() {
    const [response] = await Promise.all([
      fetch('./photos/album.json', {credentials:'omit',cache:'no-cache'}),refresh()
    ]);
    if (!response.ok) throw new Error('無法讀取照片清單。');
    return apply(await response.json());
  }
  async function changes(ids, travel) {
    const covers = await refresh(travel);
    const hidden = new Set();
    if (known.size) {
      for (const id of ids) if (known.has(await digest(id))) hidden.add(id);
    }
    return {hidden,covers};
  }
  async function loadVideos() {
    const {rows,saver} = await request('videos');
    cloudSaver[0] = coverSet(saver);
    if (!Array.isArray(rows) || !rows.every(row => Array.isArray(row) && row.length === 3 &&
        aliasPattern.test(row[0]) && /^\d{4}-\d{2}-\d{2}$/.test(row[1]) &&
        Number.isSafeInteger(row[2]) && row[2] >= 0)) {
      throw new Error('無法讀取影片清單，請稍後再試。');
    }
    // The server already filters removals. Also respect this device's last confirmed batch.
    return apply({rows});
  }
  // Use the same visible photos and default choices in the manager and folder grid.
  const tripCovers=new Set([
    '765170c2ca9776ac','a91e4d88cb42c9f5','29362ca4d295eb95','efa8b5bec04aa65f',
    'e282e6c5ee60c853','cf662dbd258f10cb','185f618c5c815b61','81fee7c575bbf75d',
    'b685c6626c4a7041','1deaadbc33a56442','d6027eb1046c4c9d','d5efcb4451f2287b',
    '3b0910d8d00dc7a5','064639d2494ce69a','54c608f4097bd190','da88587dbc6932bb',
    '0dc51a6a2550cb18','0c9167af4603ef84','d1e9d6470747fa22','bfe45092f50fee6a'
  ]);
  function tripCover(stills, selected) {
    return stills.find(item => selected.has(item.id)) ||
      stills.find(item => tripCovers.has(item.id)) || stills[0];
  }
  // The public album and manager use the same folders, even for trips spanning multiple months.
  function groupTrips(items) {
    const trips = new Map();
    for (const item of items) {
      const {trip:title, date} = item;
      if (!trips.has(title)) {
        trips.set(title, {title, items:[], stills:[], start:date, end:date, index:trips.size});
      }
      const trip = trips.get(title);
      trip.items.push(item);
      if (item.kind === 'photo') trip.stills.push(item);
      if (date < trip.start) trip.start = date;
      if (date > trip.end) trip.end = date;
    }
    for (const trip of trips.values()) trip.year = trip.end.slice(0,4);
    return trips;
  }
  function coverImage(item) {
    const img = new Image();
    img.alt = '';
    img.decoding = 'async';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    if (item.id === 'd5efcb4451f2287b') img.classList.add('highFocus');
    return img;
  }
  function tripFolder(trip,selectedCovers,openTrip,observePoster){
    const paths={
      picture:'<rect x="3" y="3.5" width="18" height="17" rx="3"/><path d="m3 16 4-4q1-1 2 0l3 3 3-4q1-1.4 2 0l4 5"/><circle cx="9" cy="8.5" r="1.3"/>',
      film:'<rect x="3" y="3" width="18" height="18" rx="5"/><path d="m10 8 6 4-6 4Z" fill="currentColor" stroke-linejoin="round" stroke-width="1.2"/>',
    };
    const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round">'+paths[name]+'</svg>';
    function element(tag,cls,value){
      const el=document.createElement(tag);
      if(cls)el.className=cls;
      if(value)el.textContent=value;
      return el;
    }
    const {title,start,items,stills,index}=trip;
    const folder=element('button','tripFolder');
    folder.type='button';
    folder.onclick=()=>openTrip(title,folder);
    folder.classList.add('shade'+index%6);
    const shell=element('span','folderShell');
    const date=start.slice(5,7)+' 月 '+start.slice(8)+' 日';
    const cover=element('span','folderCover');
    shell.append(element('span','folderDate',date),cover);
    const pool=stills.length?stills:items;
    const chosen=tripCover(stills,selectedCovers)||pool[0];
    const fallback=pool.find(item=>item!==chosen);
    const img=coverImage(chosen);
    const url=travelUrl('poster',chosen.id);
    let triedFallback=false;
    img.onerror=()=>{
      if(!img.isConnected)return;
      if(!triedFallback){
        triedFallback=true;
        img.classList.remove('highFocus');
        img.src=fallback?travelUrl('poster',fallback.id):url+'?retry=1';
      }else cover.innerHTML=icon('picture');
    };
    cover.append(img);
    observePoster(img,url);
    const counts=element('span','folderCounts');
    for(const [name,n,unit] of [['picture',stills.length,'張'],['film',items.length-stills.length,'部']]){
      if(!n)continue;
      const count=element('span');
      count.innerHTML=icon(name);
      count.append(n.toLocaleString('zh-TW')+' '+unit);
      counts.append(count);
    }
    folder.setAttribute('aria-label','開啟'+title+'，'+start.slice(0,4)+' 年 '+date+'，'+tripCount(items));
    folder.append(shell,element('span','folderName',title),counts);
    return folder;
  }
  function tripCount(items){
    const photos=items.filter(i=>i.kind==='photo').length,videos=items.length-photos;
    return [photos&&photos.toLocaleString('zh-TW')+' 張照片',videos&&videos.toLocaleString('zh-TW')+' 部影片'].filter(Boolean).join(' · ');
  }
  function showTripFolders({trips, selectedCovers, year, picker, folders, open, focus,
                            observePoster = (img, url) => img.src = url}) {
    const years = new Map();
    for (const trip of trips.values()) {
      if (!years.has(trip.year)) years.set(trip.year, []);
      years.get(trip.year).push(trip);
    }
    if (!years.has(year)) year = '';
    const items = [];
    let focused, total = 0;
    folders.replaceChildren();
    picker.replaceChildren(new Option('全部年份',''));
    for (const y of [...years.keys()].sort().reverse()) {
      picker.add(new Option(y + ' 年', y));
      if (year && year !== y) continue;
      const group = years.get(y);
      const heading = document.createElement('h2');
      heading.className = 'folderYear';
      heading.textContent = y + ' 年';
      const count = document.createElement('span');
      count.textContent = group.length + ' 趟';
      heading.append(count);
      const grid = document.createElement('div');
      grid.className = 'folderGrid';
      for (const trip of group) {
        const folder = tripFolder(trip, selectedCovers, open, observePoster);
        if (trip.title === focus) focused = folder;
        grid.append(folder);
        items.push(...trip.items);
        total++;
      }
      folders.append(heading, grid);
    }
    picker.value = year;
    return {focused, count:tripCount(items), total};
  }
  async function loadTravel() {
    const {rows,covers,saver} = await request('travel');
    cloudSaver[1] = coverSet(saver);
    if (!Array.isArray(rows) || !rows.every(row => Array.isArray(row) && row.length === 4 &&
        aliasPattern.test(row[0]) && /^\d{4}-\d{2}-\d{2}$/.test(row[1]) &&
        ['photo','video'].includes(row[2]) && typeof row[3] === 'string' && row[3].trim())) {
      throw new Error('無法讀取旅行清單，請稍後再試。');
    }
    const visible = await apply({rows});
    return {rows:visible.rows, covers:coverSet(covers)};
  }
  function videoURL(route, id) {
    if (!aliasPattern.test(id)) throw new Error('無效的影片代號。');
    return api + route + '/' + id;
  }
  const videoPoster = id => videoURL('poster', id);
  const videoOriginal = id => videoURL('original', id);
  function travelUrl(route, id) {
    if (!['photo','poster','original'].includes(route)) throw new Error('無效的旅行項目。');
    return videoURL('travel/' + route, id);
  }
  function durationLabel(seconds) {
    if (!seconds) return '';
    // The catalogue rounds to seconds. The retained boundary clips were verified to exceed 10s.
    if (seconds === 10) return '0:10+';
    const low = n => String(n % 60).padStart(2, '0');
    const minutes = Math.floor(seconds / 60);
    return (minutes >= 60 ? Math.floor(minutes / 60) + ':' + low(minutes) : minutes) + ':' + low(seconds);
  }
  // Let the browser start on the first playable segment and fetch later
  // ranges as needed. A stage owns a single stream, including in the manager.
  const players = new WeakMap();
  function stopPlayer(stage) {
    players.get(stage)?.();
    players.delete(stage);
    stage.replaceChildren();
  }
  async function recoveryAvailable() {
    if (!navigator.onLine || !navigator.serviceWorker) return false;
    const worker = new URL('./video-stream.js', location.href);
    try {
      await navigator.serviceWorker.register(worker);
      await navigator.serviceWorker.ready;
      for (let i = 0; i < 20; i++) {
        if (navigator.serviceWorker.controller?.scriptURL === worker.href) return true;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    } catch {}
    return false;
  }
  // Pages inserts only verified introductions after exclusions.
  const cloudSaver = [new Set(), new Set()];
  const intros = new Set(/* INTROS */ []);
  function player(id, stage, travel = false, state = {}) {
    const {resume = 0, paused = false, recovering = false, tried = []} = state;
    stopPlayer(stage);
    const original = travel ? travelUrl('original', id) : videoOriginal(id);
    const video = state.prepared || document.createElement('video');
    // The same May 30 GoPro recording appears in both catalogues.
    const sharedCopy = /* MAY30 */ null;
    const may30 = sharedCopy && id === (travel ? '33baad1e337d6b20' : '0a3ff4aee79bb533');
    const copyId = may30 ? sharedCopy : id;
    const needsRepair = ['86c4430e44640b05','1a1661e1714fee2e','606fce381d30b64e'].includes(id);
    const hasCopy = may30 || !travel && (needsRepair || [
      'efb587466ff0d7af', '771caa00315fa7f2', 'ecf8fc1516abb4a8',
      '66e0bcaa68229264', '328ba000686c3401', '5d086d0a0ff2bf29'
    ].includes(id));
    const cloud = cloudSaver[travel ? 1 : 0].has(id);
    const smooth = cloud ? 'cloud' : hasCopy ? 'compatible' : null;
    const introUrl = !smooth && !travel && intros.has(id) ? './previews/' + id + '.mp4' : '';
    const standard = smooth || 'original';
    const mode = state.mode || (introUrl ? 'intro' : standard);
    const quality = mode === 'intro' ? '低畫質' : mode === 'original' ? '原畫質' : '流暢版';
    const fullUrl = source => source === 'cloud' ? videoURL(travel ? 'travel/saver' : 'saver', id) :
      source === 'compatible' ? './compatible/' + copyId + '.mp4' :
      recovering ? './stream/' + (travel ? 'travel/' : '') + id + '.mp4' :
      original + (travel && id === 'f00b5191a93b03bf' ? '?stream=1' : '');
    let prepared;
    video.muted = state.muted ?? false;
    video.volume = state.volume ?? 1;
    video.defaultPlaybackRate = state.rate || 1;
    video.playsInline = true;
    video.preload = 'auto';
    video.controls = true;
    video.draggable = false;
    video.setAttribute('controlslist', 'nofullscreen nodownload');
    video.addEventListener('dblclick', event => event.preventDefault());
    const panel = document.createElement('div');
    const status = document.createElement('div');
    const progress = document.createElement('progress');
    const detail = document.createElement('div');
    panel.className = 'videoBuffer';
    status.setAttribute('role', 'status');
    progress.setAttribute('aria-label', quality + '影片緩衝中');
    detail.className = 'bufferDetail';
    stage.append(video, panel);

    let closed = false, started = false, waiting = false, failed = false, timer;
    const events = new AbortController();
    const listen = (name, fn) => video.addEventListener(name, fn, {signal:events.signal});
    function release() {
      events.abort();
      if (prepared) {
        prepared.removeAttribute('src');
        prepared.load();
        prepared = null;
      }
      clearTimeout(timer);
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    players.set(stage, () => {
      closed = true;
      release();
    });
    function switchTo(next, options = {}) {
      if (closed) return;
      player(id, stage, travel, {
        mode:next, resume:video.readyState ? video.currentTime : resume,
        paused:started && video.paused && !video.ended, muted:video.muted,
        volume:video.volume, rate:video.playbackRate, ...options
      });
    }
    const modes = document.createElement('div');
    modes.className = 'filmModes';
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', '影片畫質');
    let errorTime;
    for (const isSmooth of [true, false]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = isSmooth ? '流暢版' : '原畫質';
      button.disabled = isSmooth && !smooth;
      if (button.disabled) button.title = '此影片僅提供原畫質';
      const selected = isSmooth === (mode === 'cloud' || mode === 'compatible');
      button.setAttribute('aria-pressed', String(selected));
      button.onclick = () => {
        if (selected && mode !== 'intro' && !failed) return;
        switchTo(isSmooth ? smooth : 'original', {
          resume:errorTime ?? (video.ended ? 0 : video.readyState ? video.currentTime : resume),
          paused:!failed && video.paused && !waiting && !video.ended
        });
      };
      modes.append(button);
    }
    stage.append(modes);
    function preloadFull() {
      if (mode !== 'intro' || prepared || closed) return;
      // Seek the paused stream without playing two audio tracks.
      prepared = document.createElement('video');
      prepared.playsInline = true;
      prepared.preload = 'auto';
      prepared.addEventListener('loadedmetadata', () => {
        if (prepared && prepared.duration > 10) prepared.currentTime = 10;
      }, {once:true, signal:events.signal});
      prepared.src = fullUrl(standard);
    }
    function handoff(position) {
      if (closed || failed) return;
      const next = prepared && !prepared.error ? prepared : null;
      if (next) prepared = null; // Transfer ownership before stopPlayer releases the intro.
      switchTo(standard, {resume:position, paused:false, prepared:next});
    }
    function action(message, label, run) {
      clearTimeout(timer);
      waiting = false;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.onclick = run;
      status.textContent = message;
      panel.className = 'videoBuffer prompt';
      panel.replaceChildren(status, button);
      panel.hidden = false;
    }
    async function failure(unsupported = false) {
      if (closed || failed) return;
      if (mode === 'intro') return handoff(Math.min(10, video.currentTime || 0));
      failed = true;
      const position = video.currentTime || (video.readyState ? 0 : resume);
      const stayPaused = paused && !started;
      const attempted = [...tried, mode];
      errorTime = position;
      const fallback = [cloud && 'cloud', hasCopy && 'compatible', 'original']
        .find(source => source && !attempted.includes(source));
      if (fallback) {
        switchTo(fallback, {tried:attempted, paused:stayPaused, resume:position});
        return;
      }
      release();
      if (!recovering && (!unsupported || video.canPlayType('video/mp4; codecs="hvc1"') ||
          /iPhone|iPad|iPod/.test(navigator.userAgent))) {
        status.textContent = '正在重新連線…';
        panel.replaceChildren(status);
        panel.hidden = false;
        const available = await Promise.race([recoveryAvailable(),
          new Promise(resolve => setTimeout(() => resolve(false), 4000))]);
        if (closed) return;
        if (available) {
          switchTo('original', {resume:position, paused:stayPaused, recovering:true, tried:attempted});
          return;
        }
      }
      action(unsupported ? '影片載入失敗，可能是網路中斷或瀏覽器不支援此格式。' : '影片載入中斷，請檢查網路後重試。',
        '重試', () => switchTo(mode, {resume:position, paused:false}));
    }
    function watch() {
      clearTimeout(timer);
      if (waiting) timer = setTimeout(() => failure(), mode === 'intro' ? 6000 : smooth && !started ? 15000 : 60000);
    }
    function buffer() {
      if (waiting || closed || failed) return;
      waiting = true;
      status.textContent = quality + '影片緩衝中…';
      detail.textContent = started ? '緩衝後會繼續播放' : '稍後自動播放，後續內容邊播邊載入';
      panel.className = started ? 'videoBuffer waiting' : 'videoBuffer';
      panel.replaceChildren(status, progress, detail);
      panel.hidden = false;
      watch();
    }
    function ready() {
      waiting = false;
      clearTimeout(timer);
      panel.hidden = true;
    }
    function play() {
      if (closed || failed) return;
      buffer();
      // Keep play() in the original tap so iOS can authorize inline audio.
      video.play().catch(error => {
        if (closed || failed || error.name === 'AbortError') return;
        if (error.name === 'NotAllowedError') {
          action('輕點播放' + quality + '影片', '播放' + quality + '影片', play);
        } else failure(error.name === 'NotSupportedError');
      });
    }
    listen('error', () => failure([3,4].includes(video.error?.code)));
    function seekToResume() {
      if (resume > 0 && video.duration > 0 && Math.abs(video.currentTime - resume) > 0.04)
        video.currentTime = Math.min(resume, Math.max(0, video.duration - 0.1));
    }
    listen('loadedmetadata', seekToResume);
    listen('loadeddata', () => {
      if (!video.videoWidth && !video.videoHeight) failure(true);
    });
    listen('progress', watch);
    listen('waiting', () => { if (!video.paused) buffer(); });
    listen('playing', () => { started = true; ready(); preloadFull(); });
    listen('pause', () => { if (waiting) ready(); });
    if (mode === 'intro') {
      listen('ended', () => handoff(10));
      listen('timeupdate', () => {
        if (!video.paused && video.currentTime >= 10) handoff(10);
      });
      video.src = introUrl;
    } else {
      listen('ended', ready);
      if (!state.prepared) video.src = fullUrl(mode);
      else if (video.readyState) seekToResume();
    }
    if (!paused) play();
  }
  window.albumService = {
    request,load,changes,remember,digest,loadVideos,videoPoster,loadTravel,travelUrl,
    tripCover,coverImage,groupTrips,showTripFolders,tripCount,durationLabel,player,stopPlayer
  };
})();
