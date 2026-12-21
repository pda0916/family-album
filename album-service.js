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
  async function loadTravel() {
    const {rows} = await request('travel');
    if (!Array.isArray(rows) || !rows.every(row => Array.isArray(row) && row.length === 4 &&
        aliasPattern.test(row[0]) && /^\d{4}-\d{2}-\d{2}$/.test(row[1]) &&
        ['photo','video'].includes(row[2]) && typeof row[3] === 'string' && row[3].trim())) {
      throw new Error('無法讀取旅行清單，請稍後再試。');
    }
    return apply({rows});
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
  // One large GoPro MP4 has a short mdat size even though its complete movie
  // index is intact at the end. Match both boxes before repairing the length
  // in the playback Blob only. Sample data and byte offsets stay unchanged.
  async function travelPlaybackBlob(file) {
    const index = 8127856467;
    if (file.size !== 8129238129) return file;
    const box = new DataView(await file.slice(20, 36).arrayBuffer());
    if (box.getUint32(0) !== 8 || box.getUint32(4) !== 0x66726565 || // free
        box.getUint32(8) !== 0x6884f824 || box.getUint32(12) !== 0x6d646174) return file;
    const tail = new DataView(await file.slice(index, index + 16).arrayBuffer());
    if (tail.getUint32(0) !== file.size - index || tail.getUint32(4) !== 0x6d6f6f76 || // moov
        tail.getUint32(12) !== 0x6d766864) return file; // mvhd
    box.setUint32(0, 1);
    box.setUint32(4, 0x6d646174); // mdat, extended size
    box.setBigUint64(8, BigInt(index - 20));
    return new Blob([file.slice(0, 20), box, file.slice(36)], {type:file.type});
  }
  // An object URL is created only for a complete original. The native player
  // cannot start a second network request or play an incomplete download.
  const players = new WeakMap();
  function stopPlayer(stage) {
    players.get(stage)?.();
    players.delete(stage);
    stage.replaceChildren();
  }
  function player(id, stage, travel = false) {
    stopPlayer(stage);
    const xhr = new XMLHttpRequest();
    const panel = document.createElement('div');
    const status = document.createElement('div');
    const progress = document.createElement('progress');
    const detail = document.createElement('div');
    panel.className = 'videoBuffer';
    status.setAttribute('role', 'status');
    status.textContent = '原畫質影片緩衝中…';
    progress.setAttribute('aria-label', '原畫質影片緩衝進度');
    detail.className = 'bufferDetail';
    detail.textContent = '載入完整影片後開始播放';
    panel.append(status, progress, detail);
    stage.append(panel);

    let closed = false, timer, video, url;
    players.set(stage, () => {
      closed = true;
      clearTimeout(timer);
      xhr.abort();
      if (video) {
        video.onloadeddata = video.oncanplay = video.onerror = null;
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      if (url) URL.revokeObjectURL(url);
    });

    function action(message, label, run) {
      clearTimeout(timer);
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.onclick = run;
      status.textContent = message;
      panel.replaceChildren(status, button);
      panel.hidden = false;
    }
    function failed() {
      if (closed) return;
      action('原畫質影片緩衝失敗，請檢查網路或可用空間。', '重試', () => player(id, stage, travel));
    }
    function watchDownload() {
      // Limit inactivity, not total time. Large originals can take many minutes.
      clearTimeout(timer);
      timer = setTimeout(() => {
        xhr.abort();
        failed();
      }, 60000);
    }
    function prepare(blob) {
      clearTimeout(timer);
      progress.value = progress.max;
      detail.textContent = '100% · 正在準備播放';
      video = document.createElement('video');
      video.playsInline = true;
      video.preload = 'auto';
      video.hidden = true;
      video.setAttribute('controlslist', 'nofullscreen');
      video.addEventListener('dblclick', event => event.preventDefault());
      stage.prepend(video);

      function unsupported() {
        clearTimeout(timer);
        video.oncanplay = null;
        video.pause();
        video.hidden = true;
        const link = document.createElement('a');
        link.href = url;
        link.download = '家庭影片' + (blob.type.startsWith('video/quicktime') ? '.mov' : '.mp4');
        link.textContent = '下載原始影片';
        status.textContent = '此瀏覽器無法播放這部原畫質影片。';
        panel.replaceChildren(status, link);
        panel.hidden = false;
      }
      function offerPlay() {
        video.oncanplay = null;
        video.hidden = true;
        action('原畫質影片已緩衝完畢', '播放原畫質影片', play);
      }
      function play() {
        clearTimeout(timer);
        video.oncanplay = null;
        panel.hidden = true;
        video.hidden = false;
        video.controls = true;
        video.play().catch(error => {
          if (closed || video.error || error.name === 'AbortError') return;
          if (error.name === 'NotAllowedError') offerPlay();
          else unsupported();
        });
      }
      video.onerror = unsupported;
      // A browser without the original video codec may only decode the audio.
      video.onloadeddata = () => {
        if (!video.videoWidth && !video.videoHeight) unsupported();
      };
      video.oncanplay = play;
      // Some mobile browsers wait for a fresh tap even for a fully local file.
      timer = setTimeout(offerPlay, 8000);
      url = URL.createObjectURL(blob);
      video.src = url;
    }

    xhr.open('GET', travel ? travelUrl('original', id) : videoOriginal(id));
    xhr.responseType = 'blob';
    xhr.onprogress = event => {
      watchDownload();
      const mb = bytes => (bytes / 1000000).toFixed(1) + ' MB';
      if (event.lengthComputable && event.total) {
        const percent = Math.min(99, Math.floor(100 * event.loaded / event.total));
        progress.max = 100;
        progress.value = percent;
        detail.textContent = percent + '% · ' + mb(event.loaded) + ' / ' + mb(event.total);
      } else {
        detail.textContent = '已載入 ' + mb(event.loaded);
      }
    };
    xhr.onerror = failed;
    xhr.onload = async event => {
      if (closed) return;
      clearTimeout(timer);
      const blob = xhr.response;
      const size = Number(xhr.getResponseHeader('Content-Length')) || event.total;
      if (xhr.status !== 200 || !blob?.size || (size && size !== blob.size) ||
          (blob.type && !blob.type.startsWith('video/') && blob.type !== 'application/octet-stream')) {
        failed();
        return;
      }
      const playback = travel ? await travelPlaybackBlob(blob).catch(() => blob) : blob;
      if (!closed) prepare(playback);
    };
    watchDownload();
    xhr.send();
  }
  window.albumService = {request,load,removedIds,remember,digest,loadVideos,videoPoster,loadTravel,travelUrl,durationLabel,player,stopPlayer};
})();
