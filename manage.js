import {login, loadPhotos, removePhotos, logout, hasSession, renew} from './manage-api.js?v=2';

const $ = id => document.getElementById(id);
const limit = 50;
const selected = new Map();
const months = new Map();
const viewer = $('viewer');
const confirm = $('confirm');
const password = $('password');
const header = document.querySelector('header');
const progressKey = 'family:review:' + location.pathname;
let all = [], keys = [], current = '', position = 0;
let authenticated = false, removing = false, loading = false, renewing = false;
let toastTimer, saveTimer, lastRenewal = 0, pending, frame = 0;
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
try { pending = JSON.parse(sessionStorage.getItem(progressKey) || 'null'); } catch {}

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

function lock(message = '') {
  authenticated = false;
  clearTimeout(saveTimer);
  if (viewer.open) viewer.close();
  if (confirm.open) confirm.close();
  near?.disconnect();
  all = []; keys = []; current = '';
  months.clear(); selected.clear();
  for (const id of ['stage','grid','selection','year','month']) $(id).replaceChildren();
  for (const id of ['status','calendar','library','logout','actions','toast','total']) $(id).hidden = true;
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
  pending = null;
  try { sessionStorage.removeItem(progressKey); } catch {}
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

function status(message, retry = false) {
  $('status').hidden = false;
  $('statusText').textContent = message;
  $('retry').hidden = !retry;
  $('calendar').hidden = $('library').hidden = $('actions').hidden = true;
}

async function refresh() {
  if (!authenticated || loading) return;
  loading = true;
  $('logout').disabled = true;
  status('正在載入公開相簿…');
  try {
    const {rows} = await loadPhotos();
    const unique = new Map();
    for (const [id, date] of rows) {
      if (!/^[0-9a-f]{16}$/i.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new Error('相簿資料格式有誤，請稍後再試。');
      }
      unique.set(id, {id, date, period:date.slice(0, 7)});
    }
    all = [...unique.values()].sort((a, b) => b.date.localeCompare(a.date));
    const ids = pending?.selected;
    if (Array.isArray(ids)) {
      for (const id of ids.slice(0, limit)) if (unique.has(id)) selected.set(id, unique.get(id));
    }
    render(pending?.anchor);
  } catch (error) {
    if (error.code === 'AUTH') expired();
    else status(error.message || '無法讀取照片，請稍後再試。', true);
  } finally {
    loading = false;
    $('logout').disabled = false;
  }
}
$('retry').onclick = () => authenticated ? refresh() : resume();


// Keep the layout of the entire timeline, but mount image controls only near the viewport.
function populate(group) {
  if (group.ready) return;
  group.ready = true;
  group.items.forEach((photo, i) => {
    const card = $('card').content.cloneNode(true);
    const label = dateLabel(photo.date) + '，本月第 ' + (i + 1) + ' 張';
    const pick = card.querySelector('.pick');
    pick.setAttribute('aria-label', '選取 ' + label);
    pick.setAttribute('aria-pressed', String(selected.has(photo.id)));
    pick.prepend(image(photo));
    pick.onclick = () => toggle(photo);
    const zoom = card.querySelector('.zoom');
    zoom.setAttribute('aria-label', '放大 ' + label);
    zoom.onclick = () => preview(all.indexOf(photo));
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
function render(anchor) {
  // Keep the existing tiles (and decoded images) for all unaffected months.
  const previous = new Map(months);
  months.clear();
  const groups = new Map();
  for (const photo of all) {
    if (!groups.has(photo.period)) groups.set(photo.period, []);
    groups.get(photo.period).push(photo);
  }
  for (const [key, group] of previous) {
    if (groups.has(key)) continue;
    near?.unobserve(group.node);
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
    group.count.textContent = items.length + ' 張';
    for (const photo of items) photo.tile ??= document.createElement('article');
    group.sheet.replaceChildren(...items.map(photo => photo.tile));
    if (mounted || !near) populate(group);
  }
  keys = [...months.keys()];
  current = '';
  $('total').textContent = all.length.toLocaleString('zh-TW') + ' 張';
  $('total').hidden = !all.length;
  if (!keys.length) {
    status('公開相簿中沒有照片。', true);
    return;
  }
  const years = [...new Set(keys.map(key => key.slice(0, 4)))];
  $('year').replaceChildren(...years.map(y => new Option(y + ' 年', y)));
  $('status').hidden = true;
  $('calendar').hidden = $('library').hidden = false;
  updateSelection();
  const target = anchor && (all.find(p => p.id === anchor.id) || all.find(p => p.date <= anchor.date) || all.at(-1));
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
  let lo = 0, hi = all.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (all[mid].tile.getBoundingClientRect().top < top - 2) lo = mid + 1;
    else hi = mid;
  }
  let item = all[lo] || all.at(-1);
  if (omit && item && omit.has(item.id)) {
    item = all.slice(lo).find(p => !omit.has(p.id)) || all.slice(0, lo).reverse().find(p => !omit.has(p.id));
  }
  if (!item) return null;
  return {id:item.id, date:item.date, offset:item.tile.getBoundingClientRect().top - top};
}
function saveProgress() {
  if (!authenticated || $('library').hidden) return;
  pending = {anchor:captureAnchor(), selected:[...selected.keys()]};
  try { sessionStorage.setItem(progressKey, JSON.stringify(pending)); } catch {}
}
function trackMonth() {
  frame = 0;
  if (!authenticated || !keys.length) return;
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
  $('count').textContent = '已選 ' + selected.size + ' 張';
  $('actions').hidden = !selected.size;
  if (viewer.open) {
    const checked = selected.has(all[position].id);
    $('pickCurrent').textContent = checked ? '取消選取' : '選取這張';
    $('pickCurrent').setAttribute('aria-pressed', String(checked));
  }
}

function toggle(photo) {
  if (!authenticated || removing) return;
  $('toast').hidden = true;
  $('viewerMessage').textContent = '';
  if (selected.has(photo.id)) selected.delete(photo.id);
  else if (selected.size >= limit) {
    const warning = '一次最多選取 ' + limit + ' 張，請分批處理。';
    if (viewer.open) $('viewerMessage').textContent = warning;
    else toast(warning);
    return;
  } else selected.set(photo.id, photo);
  photo.tile.querySelector('.pick')?.setAttribute('aria-pressed', String(selected.has(photo.id)));
  updateSelection();
  saveProgress();
}
$('clear').onclick = () => {
  for (const photo of selected.values()) photo.tile.querySelector('.pick')?.setAttribute('aria-pressed', 'false');
  selected.clear();
  updateSelection();
  saveProgress();
};

function preview(index) {
  const items = all;
  if (!authenticated || !items?.[index]) return;
  position = index;
  const photo = items[index];
  $('photoDate').textContent = dateLabel(photo.date) + ' · ' + (index + 1) + ' / ' + items.length;
  $('stage').replaceChildren(image(photo, true));
  $('viewerMessage').textContent = '';
  $('previous').disabled = index === 0;
  $('next').disabled = index === items.length - 1;
  if (!viewer.open) viewer.showModal();
  updateSelection();
}
$('pickCurrent').onclick = () => toggle(all[position]);
$('previous').onclick = () => preview(position-1);
$('next').onclick = () => preview(position+1);
$('closeViewer').onclick = () => viewer.close();
viewer.onclose = () => {
  $('stage').replaceChildren();
  const photo = all[position];
  if (authenticated && photo) photo.tile.scrollIntoView({block:'nearest'});
};
viewer.onkeydown = e => {
  if (e.key === 'ArrowLeft') preview(position-1);
  if (e.key === 'ArrowRight') preview(position+1);
};
let start;
$('stage').ontouchstart = e => start = e.touches.length === 1 ? e.touches[0] : null;
$('stage').ontouchcancel = () => start = null;
$('stage').ontouchend = e => {
  if (!start || e.touches.length) return;
  const dx = e.changedTouches[0].clientX - start.clientX;
  const dy = e.changedTouches[0].clientY - start.clientY;
  start = null;
  if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)*1.5) preview(position + (dx < 0 ? 1 : -1));
};

function updateQuestion() {
  $('question').textContent = '要移除這 ' + selected.size + ' 張照片嗎？';
}
$('review').onclick = () => {
  if (!authenticated || !selected.size || removing) return;
  $('removeError').textContent = '';
  updateQuestion();
  $('selection').replaceChildren();
  for (const photo of selected.values()) {
    const keep = document.createElement('button');
    keep.setAttribute('aria-label', '保留 ' + dateLabel(photo.date) + ' 的這張照片');
    keep.append(image(photo), text('b', '×'));
    keep.onclick = () => {
      if (removing) return;
      toggle(photo);
      keep.remove();
      if (!selected.size) confirm.close();
      else updateQuestion();
    };
    $('selection').append(keep);
  }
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
  if (!authenticated || !confirm.open || removing || !selected.size || selected.size > limit) return;
  const ids = [...selected.keys()];
  $('removeError').textContent = '';
  removeBusy(true);
  try {
    await removePhotos(ids);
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
  selected.clear();
  render(anchor);
  toast('已移除 ' + ids.length + ' 張，pCloud 原始檔已保留。');
};

// Re-validate after back/forward cache restores, including logout from another page in this tab.
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
resume();
