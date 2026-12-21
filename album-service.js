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
  let intros = new Set(), fullCopies = new Set();
  async function previewIndex(name) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    try {
      const response = await fetch('./previews/' + name + '.json', {
        credentials:'omit',cache:'no-cache',signal:controller.signal
      });
      if (response.ok) {
        const ids = await response.json();
        if (Array.isArray(ids)) return new Set(ids.filter(id => typeof id === 'string' && aliasPattern.test(id)));
      }
      return new Set();
    } catch { return new Set(); }
    finally { clearTimeout(timeout); }
  }
  async function loadVideos() {
    // Resolve both optional indexes before the first tap, even on a cold visit.
    const [{rows}, short, long] = await Promise.all([
      request('videos'), previewIndex('index'), previewIndex('long')
    ]);
    intros = short;
    fullCopies = long;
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
    if (src) video.src = src;
    return video;
  }
  function bufferedAhead(video, at) {
    const ranges = video.buffered;
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= at && ranges.end(i) >= at) return ranges.end(i) - at;
    }
    return 0;
  }
  function canResumeAt(video, time) {
    if (time < 0.1) return true;
    for (let i = 0; i < video.seekable.length; i++) {
      if (video.seekable.start(i) <= time && video.seekable.end(i) >= time) return true;
    }
    return false;
  }
  function standby(video, hidden) {
    video.controls = !hidden;
    video.className = hidden ? 'standby' : '';
    if (hidden) video.setAttribute('aria-hidden', 'true');
    else video.removeAttribute('aria-hidden');
  }
  function matchSettings(from, to) {
    to.muted = from.muted;
    if (to.volume !== from.volume) to.volume = from.volume;
    to.playbackRate = from.playbackRate;
  }
  // A full-length low copy can keep playing indefinitely. Test the original
  // once, with a time limit, and stop downloading it on any fallback.
  function longPlayer(id, url, stage, status, unavailable) {
    const low = media('./previews/full/' + id + '.mp4');
    const high = media();
    const button = document.createElement('button');
    button.className = 'videoQuality';
    button.type = 'button';
    standby(high, true);
    stage.append(high);
    stage.append(button);
    const net = window.navigator?.connection;
    const limited = net?.saveData || net?.type === 'cellular' ||
      ['slow-2g','2g','3g'].includes(net?.effectiveType) || (net?.downlink > 0 && net.downlink < 7);
    let mode = limited ? 'low' : 'auto', current = low, playing = true;
    let probeTimer, stallTimer, probeStart, pendingTime = 0;
    const labels = {auto:'固定低畫質',low:'切換原畫質',manual:'取消切換',high:'切回低畫質'};
    const nativeLow = () => low.webkitDisplayingFullscreen || document.fullscreenElement === low ||
      document.webkitFullscreenElement === low || document.pictureInPictureElement === low;
    function update(next) {
      mode = next;
      button.textContent = labels[mode];
      button.setAttribute('aria-label', labels[mode]);
    }
    function clearTimers() {
      clearTimeout(probeTimer);
      clearTimeout(stallTimer);
      probeTimer = stallTimer = null;
    }
    function stopHigh() {
      clearTimers();
      if (!high.src) return;
      high.pause();
      high.removeAttribute('src');
      high.load();
    }
    function matchTime(video, time) {
      pendingTime = time;
      if (!video.readyState) return;
      const target = Number.isFinite(video.duration) ? Math.min(time, Math.max(0, video.duration - 0.05)) : time;
      if (Math.abs(video.currentTime - target) > 0.02) video.currentTime = target;
    }
    function move(to, continuePlayback = false) {
      const from = current;
      current = to;
      const resume = continuePlayback || (from.error ? playing : !from.paused && !from.ended);
      const time = from.readyState || from.currentTime ? from.currentTime : pendingTime;
      const focused = document.activeElement === from;
      from.pause();
      standby(from, true);
      matchSettings(from, to);
      matchTime(to, time);
      standby(to, false);
      if (focused) to.focus({preventScroll:true});
      if (resume) to.play().catch(error => {
        if (!to.isConnected || current !== to || error.name === 'AbortError') return;
        if (to === high && !low.error) return useLow('已接續低畫質', true);
        if (error.name === 'NotAllowedError') status('請點播放，接續觀看');
        else unavailable();
      });
    }
    function useLow(message = '已固定低畫質', continuePlayback = false) {
      if (!low.isConnected) return;
      if (low.error) {
        clearTimers();
        status('');
        return unavailable();
      }
      update('low');
      if (current === high) move(low, continuePlayback);
      stopHigh();
      status(message, true);
    }
    function useHigh() {
      clearTimers();
      update('high');
      move(high);
      status('原畫質', true);
    }
    function probe() {
      if (probeTimer || !low.isConnected || current !== low || nativeLow()) return;
      probeStart = Date.now();
      probeTimer = setTimeout(() => useLow('已維持低畫質'), mode === 'auto' ? 8000 : 15000);
      high.src = url;
      status('低畫質 · 原畫質緩衝中');
    }
    function checkBuffer() {
      if (!low.isConnected || current !== low || low.error) return;
      if (!probeTimer) {
        if (mode === 'auto' && !document.hidden && !low.paused && !low.seeking && low.currentTime >= 3 &&
            low.duration - low.currentTime > 30 && bufferedAhead(low, low.currentTime) >= 5) probe();
        return;
      }
      if (nativeLow() || document.hidden) return useLow();
      if (low.seeking || high.seeking || high.readyState < 3) return;
      // Count only continuous playable seconds ahead of the actual playhead.
      // Automatic HD needs sustained headroom at the viewer's playback speed.
      const elapsed = (Date.now() - probeStart) / 1000;
      const need = (mode === 'manual' ? 2 : Math.max(10, elapsed * 1.5)) * low.playbackRate;
      if (bufferedAhead(high, low.currentTime) >= need && canResumeAt(high, low.currentTime)
          && canResumeAt(low, low.currentTime)) useHigh();
    }
    button.addEventListener('click', () => {
      if (mode !== 'low') return useLow();
      update('manual');
      probe();
    });
    high.addEventListener('loadedmetadata', () => matchTime(high, current === low ? low.currentTime : pendingTime));
    high.addEventListener('timeupdate', () => {
      if (current === high && high.readyState && !high.error) pendingTime = high.currentTime;
    });
    for (const name of ['canplay','progress','seeked']) high.addEventListener(name, checkBuffer);
    low.addEventListener('timeupdate', checkBuffer);
    for (const name of ['seeking','waiting','ended','webkitbeginfullscreen','enterpictureinpicture']) {
      low.addEventListener(name, () => { if (probeTimer) useLow(); });
    }
    low.addEventListener('emptied', clearTimers);
    low.addEventListener('error', () => {
      if (!low.isConnected) return;
      button.hidden = true;
      if (current === high) return;
      if (!high.src) high.src = url;
      useHigh();
    });
    high.addEventListener('error', () => useLow('原畫質無法播放，已切回低畫質'));
    for (const video of [low, high]) {
      video.addEventListener('play', () => { if (current === video) playing = true; });
      video.addEventListener('pause', () => {
        if (current !== video || video.error || video.ended) return;
        playing = false;
        if (probeTimer) useLow();
        clearTimeout(stallTimer);
        stallTimer = null;
      });
      video.addEventListener('playing', () => {
        if (current !== video) return;
        clearTimeout(stallTimer);
        stallTimer = null;
        if (!probeTimer) status(video === low ? '低畫質' : '原畫質', true);
      });
    }
    function stalled() {
      if (current !== high || high.paused || high.readyState >= 3 || stallTimer) return;
      status('原畫質緩衝中…');
      if (!low.error) stallTimer = setTimeout(() => useLow('網路較慢，已接續低畫質'), 1500);
    }
    high.addEventListener('waiting', stalled);
    high.addEventListener('stalled', stalled);
    update(mode);
    status('正在載入低畫質…');
    return low;
  }
  // The manager only needs the full mobile copy. Never create the original
  // stream or probe the network in this mode, even after a playback error.
  function reviewPlayer(id, status, unavailable) {
    const video = media('./previews/full/' + id + '.mp4');
    video.poster = videoPoster(id);
    status('低畫質 · 完整影片');
    video.addEventListener('playing', () => status('低畫質 · 完整影片', true));
    video.addEventListener('error', () => {
      if (video.isConnected) {
        status('');
        unavailable('low');
      }
    });
    return video;
  }
  // Native video fullscreen is tied to one element. Reuse the buffered movie
  // and the normal handoff when someone expands a short opening clip.
  const introSources = new WeakMap();
  function fullscreenSource(video) {
    return introSources.get(video) || {video};
  }
  function player(id, stage, unavailable, {review = false, seconds = 0} = {}) {
    const url = videoURL('play', id);
    const badge = document.createElement('span');
    badge.className = 'playbackStatus';
    badge.setAttribute('role', 'status');
    stage.append(badge);
    function status(message, brief = false) {
      if (badge.textContent !== message) badge.textContent = message;
      badge.classList.toggle('brief', brief);
      badge.hidden = !message;
    }
    // Even a slow /long.json must not start a multi-GB transfer in review mode.
    if (review && (fullCopies.has(id) || seconds >= 600)) return reviewPlayer(id, status, unavailable);
    if (fullCopies.has(id)) return longPlayer(id, url, stage, status, unavailable);
    const preview = intros.has(id) ? media('./previews/' + id + '.mp4') : null;
    const original = media(url);
    let active = !preview;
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
    preview.setAttribute('data-intro', 'short');
    introSources.set(preview, {video:original, activate:switchToOriginal});
    standby(original, true);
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
      matchSettings(preview, original);
      standby(original, false);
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
      const ready = bufferedAhead(original, at) >= until - at;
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
  window.albumService = {request,load,removedIds,remember,digest,loadVideos,videoPoster,videoOriginal,durationLabel,player,fullscreenSource};
})();
