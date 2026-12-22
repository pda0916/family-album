import {login, loadItems, removeItems, saveCover, logout, hasSession, renew} from './manage-api.js?v=17';

const $ = id => document.getElementById(id);
const limit = 50;
const selected = new Map();
const months = new Map();
const viewer = $('viewer');
const confirm = $('confirm');
const password = $('password');
const header = document.querySelector('header');
const progressKey = 'family:review:' + location.pathname;
const types = {
  photos: {name:'照片', unit:'張', key:progressKey},
  videos: {name:'影片', unit:'部', key:progressKey + ':videos'},
  travel: {name:'旅行影像', unit:'項', key:progressKey + ':travel'}
};
const requested = new URLSearchParams(location.search).get('type');
let type = Object.hasOwn(types, requested) ? requested : 'photos';
let media = types[type];
let all = [], keys = [], current = '', position = 0;
let visibleItems = [], trips = new Map(), activeTrip = '', tripYear = '', folderY = 0;
let previewItems = [];
let selectedCovers = new Set(), savingCover = null;
const tripCovers = new Map();
let authenticated = false, removing = false, loading = false, renewing = false;
let toastTimer, saveTimer, lastRenewal = 0, frame = 0;
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
for (const item of Object.values(types)) {
  try { item.pending = JSON.parse(sessionStorage.getItem(item.key) || 'null'); } catch {}
}

function text(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

function dateLabel(date) {
  const [y, m, d] = date.split('-').map(Number);
  return y + ' 年 ' + m + ' 月 ' + d + ' 日';
}

function image(photo, full = false) {
  const img = new Image();
  img.alt = '';
  img.loading = full ? 'eager' : 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  if (type === 'travel') {
    img.onerror = () => img.replaceWith(text('span', '無法載入'));
    img.src = window.albumService.travelUrl(full ? 'photo' : 'poster', photo.id);
    return img;
  }
  if (type === 'videos') {
    img.onerror = () => img.replaceWith(text('span', photo.date.slice(5).replace('-', '/')));
    img.src = window.albumService.videoPoster(photo.id);
    return img;
  }
  const original = './photos/' + photo.id + '.webp';
  img.onerror = () => {
    if (!full) {
      full = true;
      img.src = original;
    } else img.replaceWith(text('span', '無法載入'));
  };
  img.src = full ? original : './thumbs/' + photo.id + '.webp';
  return img;
}

function toast(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => $('toast').hidden = true, 3200);
}

function showPassword(visible) {
  password.type = visible ? 'text' : 'password';
  $('reveal').textContent = visible ? '隱藏' : '顯示';
  $('reveal').setAttribute('aria-pressed', String(visible));
}

function signInBusy(busy) {
  $('signIn').disabled = password.disabled = $('reveal').disabled = busy;
  $('signIn').textContent = busy ? '登入中…' : '登入';
}

function clearGrid() {
  clearTimeout(saveTimer);
  near?.disconnect();
  all = []; visibleItems = []; keys = []; current = '';
  trips.clear(); activeTrip = tripYear = ''; folderY = 0;
  months.clear(); selected.clear();
  tripCovers.clear(); selectedCovers.clear();
  for (const id of ['grid','selection','year','month','tripFolders','tripTitle','tripYear','tripTotals','coverThumb','coverLabel']) $(id).replaceChildren();
  for (const id of ['status','calendar','library','actions','toast','total','tripNav','coverTip','tripFolders']) $(id).hidden = true;
  $('library').classList.remove('inTrip');
}

function lock(message = '') {
  authenticated = false;
  if (viewer.open) viewer.close();
  if (confirm.open) confirm.close();
  stopPreview();
  clearGrid();
  $('types').hidden = $('logout').hidden = true;
  $('title').textContent = '管理照片與影片';
  $('entry').hidden = false;
  $('loginError').textContent = message;
  password.value = '';
  showPassword(false);
  signInBusy(false);
  window.scrollTo(0, 0);
}

function expired() {
  saveProgress();
  lock('登入已逾時，請再次登入以繼續整理。');
}

// Recheck a restored token with the server before showing management controls.
async function openLibrary() {
  authenticated = true;
  lastRenewal = Date.now();
  $('entry').hidden = true;
  $('logout').hidden = false;
  await refresh();
}

async function resume() {
  if (!hasSession()) return lock();
  $('entry').hidden = true;
  status('正在恢復瀏覽位置…');
  try {
    await renew();
  } catch (error) {
    if (error.code === 'AUTH') return expired();
    status('暫時無法連線，請重試。', true);
    return;
  }
  await openLibrary();
}

// Only active use renews a session. Do not send background keepalives.
async function activity(event) {
  if (!authenticated || loading || removing || renewing || document.hidden || !event.isTrusted) return;
  if (Date.now() - lastRenewal < 60000) return;
  renewing = true;
  lastRenewal = Date.now();
  try {
    await renew();
  } catch (error) {
    if (authenticated && !removing && error.code === 'AUTH' && !hasSession()) expired();
  } finally { renewing = false; }
}
for (const type of ['pointerdown','keydown','scroll','touchstart']) {
  window.addEventListener(type, activity, {capture:true, passive:true});
}

$('reveal').onclick = () => showPassword(password.type === 'password');
$('login').onsubmit = async event => {
  event.preventDefault();
  if (password.disabled || authenticated || !password.validity.valid) return;
  $('loginError').textContent = '';
  signInBusy(true);
  showPassword(false);
  try {
    await login(password.value);
  } catch (error) {
    lock(error.message || '登入失敗，請稍後再試。');
    password.focus();
    return;
  }
  password.value = '';
  await openLibrary();
};

$('logout').onclick = async () => {
  if (removing || !authenticated) return;
  for (const item of Object.values(types)) {
    item.pending = null;
    try { sessionStorage.removeItem(item.key); } catch {}
  }
  lock();
  signInBusy(true);
  try {
    await logout();
  } catch (error) {
    if (error.code !== 'AUTH') $('loginError').textContent = error.message || '無法確認登出，請關閉此頁。';
  } finally {
    signInBusy(false);
  }
};

// Keep separate review drafts. Only the active collection can enter a removal request.
for (const name of Object.keys(types)) {
  $(name).onclick = () => {
    if (!authenticated || loading || removing || viewer.open || confirm.open) return;
    if (name === type) {
      if (activeTrip) $('tripBack').click();
      return;
    }
    saveProgress();
    clearGrid();
    type = name;
    media = types[type];
    const url = new URL(location.href);
    if (type !== 'photos') url.searchParams.set('type', type);
    else url.searchParams.delete('type');
    history.replaceState(null, '', url);
    refresh();
  };
}

function status(message, retry = false) {
  $('status').hidden = false;
  $('statusText').textContent = message;
  $('retry').hidden = !retry;
  $('calendar').hidden = $('tripNav').hidden = $('library').hidden = $('actions').hidden = true;
}

async function refresh() {
  if (!authenticated || loading) return;
  loading = true;
  $('types').hidden = false;
  $('title').textContent = '管理' + media.name;
  $('library').setAttribute('aria-label', '公開相簿的' + media.name);
  $('previous').setAttribute('aria-label', '上一' + media.unit);
  $('next').setAttribute('aria-label', '下一' + media.unit);
  for (const name of Object.keys(types)) $(name).setAttribute('aria-pressed', String(name === type));
  for (const id of ['logout', ...Object.keys(types)]) $(id).disabled = true;
  status('正在載入' + media.name + '…');
  try {
    const {rows, covers = new Set()} = await loadItems(type);
    if (!authenticated) return;
    const unique = new Map();
    for (const [id, date, detail, tripTitle] of rows) {
      if (!/^[0-9a-f]{16}$/i.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new Error('相簿資料格式有誤，請稍後再試。');
      }
      const video = type === 'videos' || (type === 'travel' && detail === 'video');
      const seconds = type === 'videos' ? detail : 0;
      const trip = type === 'travel' ? tripTitle : '';
      unique.set(id, {id, date, period:date.slice(0, 7), video, seconds, trip, kind:video ? 'video' : 'photo'});
    }
    all = [...unique.values()];
    selectedCovers = covers;
    if (type === 'travel') {
      activeTrip = media.pending?.trip || '';
      tripYear = media.pending?.year || '';
      folderY = Number.isFinite(media.pending?.folderY) ? media.pending.folderY : 0;
    }
    updateTripCovers();
    if (type !== 'travel') all.sort((a, b) => b.date.localeCompare(a.date));
    const ids = media.pending?.selected;
    selected.clear();
    if (Array.isArray(ids)) {
      for (const id of ids.slice(0, limit)) if (unique.has(id)) selected.set(id, unique.get(id));
    }
    render(media.pending?.anchor);
  } catch (error) {
    if (!authenticated) return;
    if (error.code === 'AUTH') expired();
    else status(error.message || '無法讀取' + media.name + '，請稍後再試。', true);
  } finally {
    loading = false;
    for (const id of ['logout', ...Object.keys(types)]) $(id).disabled = false;
  }
}
$('retry').onclick = () => authenticated ? refresh() : resume();


function markCover(zoom, active) {
  if (!zoom) return;
  if (!active) {
    zoom.querySelector('.coverBadge')?.remove();
    zoom.removeAttribute('aria-description');
    return;
  }
  const badge = text('span', '封面');
  badge.className = 'coverBadge';
  zoom.append(badge);
  zoom.setAttribute('aria-description', '目前的旅行資料夾封面');
}

// Group across month boundaries, including photos whose thumbnails are not mounted.
function updateTripCovers() {
  if (type !== 'travel') return;
  trips = window.albumService.groupTrips(all);
  for (const old of tripCovers.values()) markCover(old.tile?.querySelector('.zoom'), false);
  tripCovers.clear();
  for (const [trip, {stills}] of trips) {
    if (!stills.length) continue;
    const cover = window.albumService.tripCover(stills, selectedCovers);
    tripCovers.set(trip, cover);
    markCover(cover.tile?.querySelector('.zoom'), true);
  }
}

function showCover() {
  const cover = tripCovers.get(activeTrip);
  $('coverThumb').replaceChildren();
  $('currentCover').hidden = !cover;
  $('videoCover').hidden = !!cover;
  if (!cover) return;
  $('coverLabel').textContent = selectedCovers.has(cover.id) ? '目前封面 · 自訂' : '目前封面 · 預設';
  const thumb = window.albumService.coverImage(cover);
  thumb.onerror = () => thumb.replaceWith(text('span', '無法載入'));
  thumb.src = window.albumService.travelUrl('poster', cover.id);
  $('coverThumb').append(thumb);
}
$('currentCover').onclick = () => preview(visibleItems.indexOf(tripCovers.get(activeTrip)), visibleItems);

function openTrip(title) {
  folderY = window.scrollY;
  activeTrip = title;
  render();
  $('tripBack').focus({preventScroll:true});
}
function showFolders(focus) {
  const {count, focused} = window.albumService.showTripFolders({
    trips, selectedCovers, year:tripYear, picker:$('tripYear'), folders:$('tripFolders'), open:openTrip, focus
  });
  tripYear = $('tripYear').value;
  $('tripTotals').textContent = count;
  return focused;
}
$('tripYear').onchange = () => {
  tripYear = $('tripYear').value;
  folderY = 0;
  render();
};
$('tripBack').onclick = () => {
  const focus = activeTrip;
  activeTrip = '';
  render(null, focus);
};

// Keep the layout of the entire timeline, but mount image controls only near the viewport.
function populate(group) {
  if (group.ready) return;
  group.ready = true;
  group.items.forEach((photo, i) => {
    const card = $('card').content.cloneNode(true);
    const label = (photo.trip ? photo.trip + '，' : '') + dateLabel(photo.date) + '，本月第 ' + (i + 1) + ' ' + media.unit;
    const pick = card.querySelector('.pick');
    pick.setAttribute('aria-label', '選取 ' + label);
    pick.setAttribute('aria-pressed', String(selected.has(photo.id)));
    pick.onclick = () => toggle(photo);
    const zoom = card.querySelector('.zoom');
    zoom.prepend(image(photo));
    zoom.setAttribute('aria-label', (photo.video ? '播放 ' : '放大 ') + label);
    if (photo.video) {
      zoom.querySelector('use').setAttribute('href', '#play');
      const duration = window.albumService.durationLabel(photo.seconds);
      if (duration) {
        const badge = text('span', duration);
        badge.className = 'duration';
        zoom.append(badge);
      }
    }
    if (tripCovers.get(photo.trip) === photo) markCover(zoom, true);
    zoom.onclick = () => preview(visibleItems.indexOf(photo), visibleItems);
    photo.tile.replaceChildren(card);
  });
}
const near = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
  for (const entry of entries) {
    const group = months.get(entry.target.dataset.period);
    if (group?.node !== entry.target) continue;
    if (entry.isIntersecting) populate(group);
    else if (group.ready && !group.node.contains(document.activeElement)) {
      for (const photo of group.items) photo.tile.replaceChildren();
      group.ready = false;
    }
  }
}, {rootMargin:'850px 0px'}) : null;

function monthLabel(key) {
  return key.slice(0, 4) + ' 年 ' + Number(key.slice(5)) + ' 月';
}
function render(anchor, focus) {
  const travel = type === 'travel';
  const trip = trips.get(activeTrip);
  if (!trip) activeTrip = '';
  visibleItems = travel ? trip?.items || [] : all;
  $('tripNav').hidden = !travel;
  $('calendar').hidden = travel;
  $('tripFilter').hidden = !!trip;
  $('tripFolders').hidden = !travel || !!trip;
  $('tripPath').hidden = $('coverTip').hidden = !trip;
  $('library').classList.toggle('inTrip', !!trip);
  $('tripTitle').textContent = activeTrip;
  if (trip) $('tripFolders').replaceChildren();
  if (trip) showCover();
  else $('coverThumb').replaceChildren();
  // Keep the existing tiles (and decoded images) for all unaffected months.
  const previous = new Map(months);
  months.clear();
  const groups = new Map();
  for (const photo of visibleItems) {
    if (!groups.has(photo.period)) groups.set(photo.period, []);
    groups.get(photo.period).push(photo);
  }
  for (const [key, group] of previous) {
    if (groups.has(key)) continue;
    near?.unobserve(group.node);
    for (const photo of group.items) delete photo.tile;
    group.node.remove();
  }
  for (const [key, items] of groups) {
    let group = previous.get(key);
    if (!group) {
      const node = document.createElement('section');
      node.dataset.period = key;
      const heading = text('h2', monthLabel(key));
      const count = text('span', '');
      heading.append(count);
      const sheet = document.createElement('div');
      sheet.className = 'sheet';
      node.append(heading, sheet);
      $('grid').append(node);
      group = {node, sheet, count, items:[], ready:false};
      near?.observe(node);
    }
    months.set(key, group);
    if (group.items.length === items.length) continue;
    const mounted = group.ready;
    group.ready = false;
    group.items = items;
    group.count.textContent = items.length + ' ' + media.unit;
    const tiles = [];
    for (const photo of items) {
      photo.tile ??= document.createElement('article');
      tiles.push(photo.tile);
    }
    group.sheet.replaceChildren(...tiles);
    if (mounted || !near) populate(group);
  }
  keys = [...months.keys()];
  current = '';
  $('total').textContent = all.length.toLocaleString('zh-TW') + ' ' + media.unit;
  $('total').hidden = travel || !all.length;
  if (!all.length) {
    media.pending = null;
    try { sessionStorage.removeItem(media.key); } catch {}
    status('公開相簿中沒有' + media.name + '。', true);
    return;
  }
  $('status').hidden = true;
  $('library').hidden = false;
  updateSelection();
  if (travel && !trip) {
    const focused = showFolders(focus);
    window.scrollTo(0, folderY);
    focused?.focus({preventScroll:true});
    saveProgress();
    return;
  }
  if (!travel) {
    const years = [...new Set(keys.map(key => key.slice(0, 4)))];
    $('year').replaceChildren(...years.map(y => new Option(y + ' 年', y)));
  }
  const target = anchor && (visibleItems.find(p => p.id === anchor.id) || visibleItems.find(p => p.date <= anchor.date) || visibleItems.at(-1));
  if (target) {
    const offset = Number.isFinite(anchor.offset) ? Math.max(-100, Math.min(100, anchor.offset)) : 0;
    window.scrollBy(0, target.tile.getBoundingClientRect().top - header.offsetHeight - offset);
  } else window.scrollTo(0, 0);
  trackMonth();
  saveProgress();
}

// Prefer a fully visible row. A sliver of the preceding month may disappear during reflow.
function captureAnchor(omit) {
  const top = header.offsetHeight;
  let lo = 0, hi = visibleItems.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (visibleItems[mid].tile.getBoundingClientRect().top < top - 2) lo = mid + 1;
    else hi = mid;
  }
  let item = visibleItems[lo] || visibleItems.at(-1);
  if (omit && item && omit.has(item.id)) {
    item = visibleItems.slice(lo).find(p => !omit.has(p.id)) || visibleItems.slice(0, lo).reverse().find(p => !omit.has(p.id));
  }
  if (!item) return null;
  return {id:item.id, date:item.date, offset:item.tile.getBoundingClientRect().top - top};
}
function saveProgress() {
  if (!authenticated || $('library').hidden) return;
  media.pending = {anchor:window.scrollY > 0 ? captureAnchor() : null, selected:[...selected.keys()]};
  if (type === 'travel') {
    if (!activeTrip) folderY = window.scrollY;
    Object.assign(media.pending, {trip:activeTrip, year:tripYear, folderY});
  }
  try { sessionStorage.setItem(media.key, JSON.stringify(media.pending)); } catch {}
}
function trackMonth() {
  frame = 0;
  if (!authenticated || type === 'travel' || !keys.length) return;
  const top = header.offsetHeight + 48;
  const atEnd = window.scrollY > 0 && window.scrollY + innerHeight >= document.documentElement.scrollHeight - 2;
  let key = atEnd ? keys.at(-1) : keys[0];
  if (!atEnd) {
    for (const k of keys) {
      if (months.get(k).node.getBoundingClientRect().top > top) break;
      key = k;
    }
  }
  if (key === current) return;
  current = key;
  const year = key.slice(0, 4);
  $('year').value = year;
  const options = keys.filter(k => k.startsWith(year));
  $('month').replaceChildren(...options.map(k => new Option(Number(k.slice(5)) + ' 月', k)));
  $('month').value = key;
  $('older').disabled = key === keys.at(-1);
  $('newer').disabled = key === keys[0];
}
window.addEventListener('scroll', () => {
  if (!authenticated) return;
  if (!frame) frame = requestAnimationFrame(trackMonth);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveProgress, 180);
}, {passive:true});
window.addEventListener('pagehide', saveProgress);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgress(); });

function jump(key) {
  const group = months.get(key);
  if (!authenticated || !group) return;
  populate(group);
  window.scrollBy(0, group.node.getBoundingClientRect().top - header.offsetHeight);
  trackMonth();
  saveProgress();
}

$('year').onchange = () => {
  const year = $('year').value;
  const match = year + current.slice(4);
  jump(months.has(match) ? match : keys.find(k => k.startsWith(year)));
};
$('month').onchange = () => jump($('month').value);
$('older').onclick = () => jump(keys[keys.indexOf(current)+1]);
$('newer').onclick = () => jump(keys[keys.indexOf(current)-1]);

function updateSelection() {
  $('count').textContent = '已選 ' + selected.size + ' ' + media.unit;
  $('actions').hidden = !selected.size;
  if (viewer.open) {
    const checked = selected.has(previewItems[position].id);
    $('pickCurrent').textContent = checked ? '取消選取' : '選取這' + media.unit;
    $('pickCurrent').setAttribute('aria-pressed', String(checked));
  }
}

function toggle(photo) {
  if (!authenticated || removing) return;
  $('toast').hidden = true;
  $('viewerMessage').textContent = '';
  if (selected.has(photo.id)) selected.delete(photo.id);
  else if (selected.size >= limit) {
    const warning = '一次最多選取 ' + limit + ' ' + media.unit + '，請分批處理。';
    if (viewer.open) $('viewerMessage').textContent = warning;
    else toast(warning);
    return;
  } else selected.set(photo.id, photo);
  photo.tile?.querySelector('.pick')?.setAttribute('aria-pressed', String(selected.has(photo.id)));
  updateSelection();
  saveProgress();
}
$('clear').onclick = () => {
  for (const photo of selected.values()) photo.tile?.querySelector('.pick')?.setAttribute('aria-pressed', 'false');
  selected.clear();
  updateSelection();
  saveProgress();
};

function stopPreview() {
  window.albumService.stopPlayer($('stage'));
}

function updatePreviewInfo() {
  const photo = previewItems[position];
  if (!photo) return;
  const isCover = tripCovers.get(photo.trip) === photo;
  const manual = isCover && selectedCovers.has(photo.id);
  const action = $('coverAction');
  action.hidden = type !== 'travel' || photo.video;
  action.disabled = !!savingCover || (isCover && !manual);
  action.textContent = savingCover === photo ? '儲存中…' :
    manual ? '恢復預設' : isCover ? '預設封面' : '設為封面';
  $('photoDate').textContent = (isCover ? '目前封面 · ' : '') + (photo.trip ? photo.trip + ' · ' : '') +
    dateLabel(photo.date) + ' · ' + (position + 1) + ' / ' + previewItems.length;
}

$('coverAction').onclick = async () => {
  const photo = previewItems[position];
  if (!authenticated || type !== 'travel' || !photo || photo.video || savingCover || removing) return;
  const old = tripCovers.get(photo.trip);
  const reset = old === photo && selectedCovers.has(photo.id);
  if (old === photo && !reset) return;
  $('viewerMessage').textContent = '';
  savingCover = photo;
  $('remove').disabled = true;
  updatePreviewInfo();
  let message;
  try {
    await saveCover(photo.id, reset);
    if (!authenticated || !all.includes(photo)) return;
    lastRenewal = Date.now();
    selectedCovers.delete(old.id);
    if (!reset) selectedCovers.add(photo.id);
    updateTripCovers();
    if (activeTrip === photo.trip) showCover();
    else if (!activeTrip) showFolders();
    message = reset ? '已恢復預設封面。' : '已設為旅行資料夾封面。';
  } catch (error) {
    if (!authenticated || !all.includes(photo)) return;
    if (error.code === 'AUTH') return expired();
    message = error.message || '封面儲存失敗，請稍後再試。';
  } finally {
    savingCover = null;
    $('remove').disabled = removing;
    if (viewer.open) updatePreviewInfo();
    if (confirm.open) updateQuestion();
  }
  if (viewer.open && previewItems[position] === photo) $('viewerMessage').textContent = message;
  else if (!viewer.open && !confirm.open) toast(message);
};

function preview(index, items = previewItems) {
  if (!authenticated || removing || !items?.[index]) return;
  previewItems = items;
  position = index;
  const photo = items[index];
  updatePreviewInfo();
  $('closeViewer').setAttribute('aria-label', photo.video ? '關閉影片' : '關閉大圖');
  stopPreview();
  $('viewerMessage').textContent = '';
  $('previous').disabled = index === 0;
  $('next').disabled = index === items.length - 1;
  if (!viewer.open) viewer.showModal();
  if (!photo.video) $('stage').append(image(photo, true));
  else if (type === 'travel') window.albumService.player(photo.id, $('stage'), true);
  else window.albumService.player(photo.id, $('stage'));
  updateSelection();
}
$('pickCurrent').onclick = () => toggle(previewItems[position]);
$('previous').onclick = () => preview(position-1);
$('next').onclick = () => preview(position+1);
$('closeViewer').onclick = () => viewer.close();
viewer.onclose = () => {
  if (viewer.open) return;
  stopPreview();
  const photo = previewItems[position];
  previewItems = [];
  if (!authenticated) return;
  if (confirm.open) {
    if (!selected.size) confirm.close();
    else renderReview();
  } else if (photo) {
    photo.tile?.scrollIntoView({block:'nearest'});
    saveProgress();
  }
};
window.addEventListener('pagehide', stopPreview);
viewer.onkeydown = e => {
  if (e.target.tagName === 'VIDEO') return;
  if (e.key === 'ArrowLeft') preview(position-1);
  if (e.key === 'ArrowRight') preview(position+1);
};
let start;
$('stage').ontouchstart = e => start = !previewItems[position]?.video && e.touches.length === 1 ? e.touches[0] : null;
$('stage').ontouchcancel = () => start = null;
$('stage').ontouchend = e => {
  if (!start || e.touches.length) return;
  const dx = e.changedTouches[0].clientX - start.clientX;
  const dy = e.changedTouches[0].clientY - start.clientY;
  start = null;
  if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)*1.5) preview(position + (dx < 0 ? 1 : -1));
};

function updateQuestion() {
  $('coverNotice').hidden = ![...selected.values()].some(photo => tripCovers.get(photo.trip) === photo);
  $('question').textContent = '要移除這 ' + selected.size + ' ' + media.unit + media.name + '嗎？';
}
function renderReview() {
  updateQuestion();
  const list = $('selection');
  const offset = list.scrollTop;
  list.replaceChildren();
  const items = [...selected.values()];
  for (const [index, photo] of items.entries()) {
    if (photo.trip && photo.trip !== items[index-1]?.trip) list.append(text('h3', photo.trip));
    const tile = document.createElement('article');
    const previewButton = document.createElement('button');
    previewButton.type = 'button';
    previewButton.className = 'zoom';
    previewButton.setAttribute('aria-haspopup', 'dialog');
    previewButton.setAttribute('aria-label', '預覽已選的第 ' + (index+1) + ' ' + media.unit + media.name);
    previewButton.append(image(photo));
    if (tripCovers.get(photo.trip) === photo) markCover(previewButton, true);
    if (type === 'travel' && photo.video) {
      const indicator = $('card').content.querySelector('.indicator').cloneNode(true);
      indicator.querySelector('use').setAttribute('href', '#play');
      previewButton.append(indicator);
    }
    previewButton.onclick = () => preview(index, [...selected.values()]);
    const keep = document.createElement('button');
    keep.type = 'button';
    keep.className = 'pick';
    keep.setAttribute('aria-label', '保留 ' + dateLabel(photo.date) + ' 的這' + media.unit + media.name);
    keep.append(text('b', '×'));
    keep.onclick = () => {
      if (removing) return;
      toggle(photo);
      if (!selected.size) confirm.close();
      else renderReview();
    };
    tile.append(previewButton, keep);
    list.append(tile);
  }
  list.scrollTop = offset;
}
$('review').onclick = () => {
  if (!authenticated || !selected.size || removing) return;
  $('removeError').textContent = '';
  renderReview();
  confirm.showModal();
};
$('cancel').onclick = () => confirm.close();
confirm.oncancel = e => { if (removing) e.preventDefault(); };
confirm.onclose = () => $('selection').replaceChildren();

function removeBusy(busy) {
  removing = busy;
  for (const b of confirm.querySelectorAll('button')) b.disabled = busy;
  $('remove').textContent = busy ? '正在移除…' : '確認移除';
}
$('remove').onclick = async () => {
  if (!authenticated || !confirm.open || viewer.open || removing || savingCover || !selected.size || selected.size > limit) return;
  const ids = [...selected.keys()];
  $('removeError').textContent = '';
  removeBusy(true);
  try {
    await removeItems(ids);
  } catch (error) {
    if (error.code === 'AUTH') expired();
    else $('removeError').textContent = error.message || '無法確認移除結果，請稍後再試。';
    return;
  } finally {
    removeBusy(false);
  }
  lastRenewal = Date.now();
  confirm.close();
  const anchor = captureAnchor(selected);
  all = all.filter(photo => !selected.has(photo.id));
  for (const id of ids) selectedCovers.delete(id);
  updateTripCovers();
  selected.clear();
  render(anchor);
  toast('已移除 ' + ids.length + ' ' + media.unit + '，pCloud 原始檔已保留。');
};

// Re-validate after back/forward cache restores, including logout from another page in this tab.
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
resume();
