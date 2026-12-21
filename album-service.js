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
  async function refresh() {
    const {removed} = await request('removed');
    if (!Array.isArray(removed) || !removed.every(v=>/^[a-f0-9]{64}$/.test(v))) throw new Error('相簿移除清單無法讀取。');
    remember(removed);
    return removed;
  }
  async function load() {
    const [response] = await Promise.all([
      fetch('./photos/album.json', {credentials:'omit',cache:'no-cache'}),refresh()
    ]);
    if (!response.ok) throw new Error('無法讀取照片清單。');
    return apply(await response.json());
  }
  async function removedIds(ids) {
    await refresh();
    if (!known.size) return [];
    const found = [];
    for(const id of ids) if(known.has(await digest(id)))found.push(id);
    return found;
  }
  let intros = new Set();
  async function loadIntros() {
    // The optional index never blocks the library or direct playback.
    try {
      const response = await fetch('./previews/index.json', {credentials:'omit',cache:'no-cache'});
      if (response.ok) {
        const ids = await response.json();
        if (Array.isArray(ids)) intros = new Set(ids.filter(id => aliasPattern.test(id)));
      }
    } catch { /* A missing preview always falls back to the original. */ }
  }
  async function loadVideos() {
    loadIntros();
    const {rows} = await request('videos');
    if (!Array.isArray(rows) || !rows.every(row => Array.isArray(row) && row.length === 3 &&
        aliasPattern.test(row[0]) && /^\d{4}-\d{2}-\d{2}$/.test(row[1]) &&
        Number.isSafeInteger(row[2]) && row[2] >= 0)) {
      throw new Error('無法讀取影片清單，請稍後再試。');
    }
    // The server already filters removals. Also respect this device's last confirmed batch.
    return apply({rows});
  }
  function videoURL(route, id) {
    if (!aliasPattern.test(id)) throw new Error('無效的影片代號。');
    return api + route + '/' + id;
  }
  const videoPoster = id => videoURL('poster', id);
  const videoOriginal = id => videoURL('original', id);
  function durationLabel(seconds) {
    if (!seconds) return '';
    // The catalogue rounds to seconds. The retained boundary clips were verified to exceed 10s.
    if (seconds === 10) return '0:10+';
    const low = n => String(n % 60).padStart(2, '0');
    const minutes = Math.floor(seconds / 60);
    return (minutes >= 60 ? Math.floor(minutes / 60) + ':' + low(minutes) : minutes) + ':' + low(seconds);
  }
  function media(src) {
    const video = document.createElement('video');
    video.controls = video.playsInline = true;
    video.preload = 'auto';
    video.src = src;
    return video;
  }
  function player(id, stage, unavailable) {
    const url = videoURL('play', id);
    const preview = intros.has(id) ? media('./previews/' + id + '.mp4') : null;
    const original = media(url);
    const badge = document.createElement('span');
    badge.className = 'playbackStatus';
    badge.setAttribute('role', 'status');
    stage.append(badge);
    let active = !preview;
    function status(message, brief = false) {
      if (badge.textContent !== message) badge.textContent = message;
      badge.classList.toggle('brief', brief);
      badge.hidden = !message;
    }
    function failed() {
      if (!active || !original.isConnected) return;
      status('');
      unavailable();
    }
    original.addEventListener('error', failed);
    original.addEventListener('playing', () => {
      if (active) status(preview ? '原畫質' : '', true);
    });
    original.addEventListener('waiting', () => {
      if (active && !original.error) status('原畫質緩衝中…');
    });
    if (!preview) {
      status('正在載入影片…');
      original.poster = videoPoster(id);
      return original;
    }

    // Start buffering near the end of the short clip. Keep the full stream
    // paused until handoff so that only one element can ever produce sound.
    let start = 9, resume = true;
    original.controls = false;
    original.className = 'standby';
    original.setAttribute('aria-hidden', 'true');
    stage.append(original);
    // Register the second video during the same tap for mobile browsers.
    original.play().catch(() => {});
    original.pause();
    function seek() {
      if (!original.readyState) return; // A late loadedmetadata event performs the pending seek.
      if (Number.isFinite(original.duration)) start = Math.min(start, Math.max(0, original.duration - 0.05));
      if (Math.abs(original.currentTime - start) > 0.02) original.currentTime = start;
    }
    original.addEventListener('loadedmetadata', seek, {once:true});
    function switchToOriginal() {
      if (active || !preview.isConnected) return;
      active = true;
      start = preview.currentTime;
      preview.pause();
      original.muted = preview.muted;
      if (original.volume !== preview.volume) original.volume = preview.volume;
      original.playbackRate = preview.playbackRate;
      original.className = '';
      original.removeAttribute('aria-hidden');
      original.controls = true;
      const focused = document.activeElement === preview;
      preview.remove();
      preview.removeAttribute('src');
      preview.load();
      if (focused) original.focus({preventScroll:true});
      if (original.error) return failed();
      seek();
      status(resume ? '原畫質緩衝中…' : '');
      if (resume) original.play().catch(error => {
        if (!original.isConnected || original.error) return;
        if (error.name === 'NotAllowedError') status('請點播放，接續觀看原畫質');
        else if (error.name === 'AbortError') status('');
        else failed();
      });
    }
    function checkBuffer() {
      if (active || !preview.isConnected) return;
      if (original.error) return status('低畫質預覽 · 無法載入原畫質');
      const at = Math.max(start, preview.currentTime);
      const until = Math.min(at + 2, original.duration - 0.05);
      const ranges = original.buffered;
      let ready = false;
      for (let i = 0; i < ranges.length; i++) {
        if (ranges.start(i) <= at && ranges.end(i) >= until) ready = true;
      }
      if (ready && !preview.paused && !preview.seeking && preview.currentTime >= start) switchToOriginal();
      else status(ready ? '低畫質預覽 · 原畫質已就緒' : '低畫質預覽 · 原畫質緩衝中');
    }
    status('低畫質預覽 · 原畫質緩衝中');
    original.addEventListener('progress', checkBuffer);
    preview.addEventListener('timeupdate', checkBuffer);
    preview.addEventListener('pause', () => {
      if (!active && !preview.ended && !preview.error) resume = false;
    });
    preview.addEventListener('play', () => { resume = true; });
    preview.addEventListener('error', switchToOriginal);
    preview.addEventListener('stalled', () => {
      if (!preview.paused && preview.readyState < 3) switchToOriginal();
    });
    preview.addEventListener('ended', () => {
      resume = true;
      switchToOriginal();
    });
    return preview;
  }
  window.albumService = {request,load,removedIds,remember,digest,loadVideos,videoPoster,videoOriginal,durationLabel,player};
})();
