import './album-service.js?v=1';
const {request,load,remember,digest} = window.albumService;
let session = '';
function requireLogin() {
  if (!session) throw Object.assign(new Error('請重新登入。'), {code:'AUTH'});
}
export async function login(password) {
  session = '';
  const result = await request('login',{password});
  if (!/^[0-9a-f]{64}$/.test(result.session || '')) throw new Error('登入失敗，請再試一次。');
  session = result.session;
}
export async function loadPhotos() {
  requireLogin();
  return load();
}
export async function removePhotos(ids) {
  requireLogin();
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !ids.every(id=>/^[0-9a-f]{16}$/.test(id))) {
    throw new Error('一次可移除 1 至 50 張照片。');
  }
  const hashes = await Promise.all(ids.map(digest));
  const result = await request('remove',{session,ids});
  if (result.ok!==true || result.count!==hashes.length) throw new Error('請重新載入確認移除結果。');
  remember(hashes);
}
export async function logout() {
  const previous = session;
  session = '';
  if (previous) await request('logout',{session:previous});
}
