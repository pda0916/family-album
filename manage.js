import {login, loadPhotos, removePhotos, logout} from './manage-api.js?v=1';

const $ = id => document.getElementById(id);
const photoRoot = 'https://pda0916.github.io/family-album/photos/';
const limit = 50;
const selected = new Map();
const buttons = new Map();
const months = new Map();
const viewer = $('viewer');
const confirm = $('confirm');
const password = $('password');
let all = [], keys = [], current = '', position = 0;
let authenticated = false, removing = false, loading = false, toastTimer;

function text(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

function dateLabel(date) {
  const [y, m, d] = date.split('-').map(Number);
  return y + ' 年 ' + m + ' 月 ' + d + ' 日';
}

function image(photo, eager = false) {
  const img = new Image();
  img.alt = '';
  img.loading = eager ? 'eager' : 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => img.replaceWith(text('span', '無法載入'));
  img.src = photoRoot + photo.id + '.webp';
  return img;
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
  if (viewer.open) viewer.close();
  if (confirm.open) confirm.close();
  all = []; keys = []; current = '';
  months.clear(); selected.clear(); buttons.clear();
  for (const id of ['stage','grid','selection','year','month']) $(id).replaceChildren();
  for (const id of ['status','calendar','library','logout','actions','toast','result']) $(id).hidden = true;
  $('entry').hidden = false;
  $('loginError').textContent = message;
  password.value = '';
  showPassword(false);
  signInBusy(false);
  window.scrollTo(0, 0);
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
  authenticated = true;
  $('entry').hidden = true;
  $('logout').hidden = false;
  await refresh();
};

$('logout').onclick = async () => {
  if (removing || !authenticated) return;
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
    indexPhotos();
  } catch (error) {
    if (error.code === 'AUTH') lock(error.message || '登入已逾時，請重新登入。');
    else status(error.message || '無法讀取照片，請稍後再試。', true);
  } finally {
    loading = false;
    $('logout').disabled = false;
  }
}
$('retry').onclick = refresh;

function indexPhotos() {
  months.clear();
  for (const photo of all) {
    if (!months.has(photo.period)) months.set(photo.period, []);
    months.get(photo.period).push(photo);
  }
  keys = [...months.keys()];
  if (!keys.length) {
    $('grid').replaceChildren();
    buttons.clear();
    status('公開相簿中沒有照片。', true);
    return;
  }
  const years = [...new Set(keys.map(key => key.slice(0, 4)))];
  $('year').replaceChildren(...years.map(y => new Option(y + ' 年', y)));
  $('status').hidden = true;
  $('calendar').hidden = $('library').hidden = false;
  showMonth(months.has(current) ? current : keys.find(k => k < current) || keys[0]);
}

function showMonth(key) {
  if (!authenticated || !months.has(key)) return;
  current = key;
  const year = key.slice(0, 4);
  const options = keys.filter(k => k.startsWith(year));
  $('year').value = year;
  $('month').replaceChildren(...options.map(k => new Option(Number(k.slice(5)) + ' 月', k)));
  $('month').value = key;
  $('older').disabled = key === keys.at(-1);
  $('newer').disabled = key === keys[0];
  $('result').hidden = true;
  const items = months.get(key);
  $('total').textContent = '本月 ' + items.length + ' 張';
  const fragment = document.createDocumentFragment();
  buttons.clear();
  let day;
  items.forEach((photo, i) => {
    if (day !== photo.date) {
      day = photo.date;
      fragment.append(text('h2', Number(day.slice(5, 7)) + ' 月 ' + Number(day.slice(8)) + ' 日'));
    }
    const card = $('card').content.firstElementChild.cloneNode(true);
    const label = dateLabel(day) + '，本月第 ' + (i+1) + ' 張';
    const pick = card.querySelector('.pick');
    pick.setAttribute('aria-label', '選取 ' + label);
    pick.prepend(image(photo));
    pick.onclick = () => toggle(photo);
    buttons.set(photo.id, pick);
    const zoom = card.querySelector('.zoom');
    zoom.setAttribute('aria-label', '放大 ' + label);
    zoom.onclick = () => preview(i);
    fragment.append(card);
  });
  $('grid').replaceChildren(fragment);
  updateSelection();
  window.scrollTo(0, 0);
}

$('year').onchange = () => {
  const year = $('year').value;
  const match = year + current.slice(4);
  showMonth(months.has(match) ? match : keys.find(k => k.startsWith(year)));
};
$('month').onchange = () => showMonth($('month').value);
$('older').onclick = () => showMonth(keys[keys.indexOf(current)+1]);
$('newer').onclick = () => showMonth(keys[keys.indexOf(current)-1]);

function updateSelection() {
  for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(selected.has(id)));
  $('count').textContent = '已選 ' + selected.size + ' 張';
  $('actions').hidden = !selected.size;
  if (viewer.open) {
    const checked = selected.has(months.get(current)[position].id);
    $('pickCurrent').textContent = checked ? '取消選取' : '選取這張';
    $('pickCurrent').setAttribute('aria-pressed', String(checked));
  }
}

function toggle(photo) {
  if (!authenticated || removing) return;
  $('result').hidden = $('toast').hidden = true;
  $('viewerMessage').textContent = '';
  if (selected.has(photo.id)) selected.delete(photo.id);
  else if (selected.size >= limit) {
    const warning = '一次最多選取 ' + limit + ' 張，請分批處理。';
    if (viewer.open) $('viewerMessage').textContent = warning;
    else {
      clearTimeout(toastTimer);
      $('toast').textContent = warning;
      $('toast').hidden = false;
      toastTimer = setTimeout(() => $('toast').hidden = true, 3500);
    }
    return;
  } else selected.set(photo.id, photo);
  updateSelection();
}
$('clear').onclick = () => { selected.clear(); updateSelection(); };

function preview(index) {
  const items = months.get(current);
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
$('pickCurrent').onclick = () => toggle(months.get(current)[position]);
$('previous').onclick = () => preview(position-1);
$('next').onclick = () => preview(position+1);
$('closeViewer').onclick = () => viewer.close();
viewer.onclose = () => $('stage').replaceChildren();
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
    if (error.code === 'AUTH') lock(error.message || '登入已逾時，請重新登入。');
    else $('removeError').textContent = error.message || '無法確認移除結果，請稍後再試。';
    return;
  } finally {
    removeBusy(false);
  }
  confirm.close();
  all = all.filter(photo => !selected.has(photo.id));
  selected.clear();
  indexPhotos();
  const note = '已送出移除 ' + ids.length + ' 張照片的要求。公開相簿更新需要一些時間，pCloud 原始檔不受影響。';
  if (all.length) {
    $('result').textContent = note;
    $('result').hidden = false;
  } else status(note, true);
};

// Require a fresh login when a browser restores an old page snapshot.
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
signInBusy(false);
