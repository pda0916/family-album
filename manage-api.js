import './album-service.js?v=18';
const {request,load,remember,digest} = window.albumService;
// A tab can survive reload or back navigation. Never keep the PIN or use localStorage for login.
const key = 'family:admin:' + location.pathname;
let session = '';
const valid = token => /^[0-9a-f]{64}$/.test(token || '');
try {
  const saved = sessionStorage.getItem(key);
  if (valid(saved)) session = saved;
} catch {}
function setSession(token) {
  session = token;
  try {
    if (token) sessionStorage.setItem(key, token);
    else sessionStorage.removeItem(key);
  } catch {}
}
export const hasSession = () => Boolean(session);
function requireLogin() {
  if (!session) throw Object.assign(new Error('請重新登入。'), {code:'AUTH'});
}
async function authorized(route, data = {}) {
  requireLogin();
  const token = session;
  try {
    const result = await request(route, {session:token, ...data});
    if (result.ok !== true) throw new Error('無法確認操作結果，請重試。');
    return result;
  } catch (error) {
    if (error.code === 'AUTH' && token === session) setSession('');
    throw error;
  }
}
export const renew = () => authorized('session');
export async function login(password) {
  setSession('');
  const result = await request('login',{password});
  if (!valid(result.session)) throw new Error('登入失敗，請再試一次。');
  setSession(result.session);
}
export async function loadItems(type) {
  requireLogin();
  if (type === 'travel') return window.albumService.loadTravel();
  return type === 'videos' ? window.albumService.loadVideos() : load();
}
export async function saveCover(id, reset) {
  const result = await authorized('cover', {id, reset});
  if (result.id !== (reset ? null : id)) throw new Error('請重新整理以確認旅行封面。');
  try { localStorage.setItem('family:travel-cover', String(Date.now())); } catch {}
}
export async function removeItems(ids) {
  requireLogin();
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !ids.every(id=>/^[0-9a-f]{16}$/.test(id))) {
    throw new Error('一次可移除 1 至 50 個項目。');
  }
  const hashes = await Promise.all(ids.map(digest));
  const result = await authorized('remove',{ids});
  if (result.count!==hashes.length) throw new Error('請重新載入確認移除結果。');
  remember(hashes);
}
export async function logout() {
  const previous = session;
  setSession('');
  if (previous) await request('logout',{session:previous});
}
