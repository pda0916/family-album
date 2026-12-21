// The public album and manager read the same server-backed exclusions.
(() => {
  const api = 'https://family-archive-catalog-amh7q.pda0916.chatgpt.site/api/';
  const encode = new TextEncoder();
  const cache = new Map();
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
    const {rows} = await request('videos');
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
  async function loadTravel() {
    const {rows,covers} = await request('travel');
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
  function player(id, stage, travel = false, resume = 0) {
    stopPlayer(stage);
    const original = travel ? travelUrl('original', id) : videoOriginal(id);
    const video = document.createElement('video');
    video.playsInline = true;
    video.preload = 'auto';
    video.controls = true;
    video.setAttribute('controlslist', 'nofullscreen');
    video.addEventListener('dblclick', event => event.preventDefault());
    const panel = document.createElement('div');
    const status = document.createElement('div');
    const progress = document.createElement('progress');
    const detail = document.createElement('div');
    panel.className = 'videoBuffer';
    status.setAttribute('role', 'status');
    progress.setAttribute('aria-label', '原畫質影片緩衝中');
    detail.className = 'bufferDetail';
    stage.append(video, panel);

    let closed = false, started = false, waiting = false, failed = false, timer;
    const events = new AbortController();
    const listen = (name, fn) => video.addEventListener(name, fn, {signal:events.signal});
    function release() {
      events.abort();
      clearTimeout(timer);
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    players.set(stage, () => {
      closed = true;
      release();
    });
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
    function failure(unsupported = false) {
      if (closed || failed) return;
      failed = true;
      const position = video.currentTime || resume;
      release();
      action(unsupported ? '此瀏覽器可能不支援這部影片的原始格式。' : '影片載入中斷，請檢查網路後重試。',
        '重試', () => player(id, stage, travel, position));
      const link = document.createElement('a');
      link.href = original + '?download=1';
      link.textContent = '下載原始影片';
      panel.append(link);
    }
    function watch() {
      clearTimeout(timer);
      if (waiting) timer = setTimeout(() => failure(), 60000);
    }
    function buffer() {
      if (waiting || closed || failed) return;
      waiting = true;
      status.textContent = '原畫質影片緩衝中…';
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
          action('輕點播放原畫質影片', '播放原畫質影片', play);
        } else failure(error.name === 'NotSupportedError');
      });
    }
    listen('error', () => failure([3,4].includes(video.error?.code)));
    listen('loadedmetadata', () => {
      if (resume > 0 && resume < video.duration) video.currentTime = resume;
    });
    listen('loadeddata', () => {
      if (!video.videoWidth && !video.videoHeight) failure(true);
    });
    listen('progress', watch);
    listen('waiting', () => { if (!video.paused) buffer(); });
    listen('playing', () => { started = true; ready(); });
    listen('pause', () => { if (waiting) ready(); });
    listen('ended', ready);
    // Only this GoPro needs a corrected MP4 header while streaming. The
    // download link always returns the original bytes, including its header.
    video.src = original + (travel && id === 'f00b5191a93b03bf' ? '?stream=1' : '');
    play();
  }
  window.albumService = {request,load,changes,tripCover,remember,digest,loadVideos,videoPoster,loadTravel,travelUrl,durationLabel,player,stopPlayer};
})();
