// Chép ảnh lên Google Drive từ trình duyệt của trạm.
// Dùng quyền "drive.file": ứng dụng chỉ thấy và sửa được những file, thư mục do chính nó tạo ra.
import { GOOGLE_CLIENT_ID, GOOGLE_ACCOUNT } from './config.js?v=5';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FILES = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';

export const drive = { state: 'off', error: '' }; // off | connecting | on | expired | failed
let client = null, token = null, expires = 0;

function loadGoogle() {
  return new Promise((resolve, reject) => {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return resolve();
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Không tải được phần đăng nhập Google (kiểm tra mạng).'));
    document.head.appendChild(s);
  });
}

/** Mở cửa sổ Google xin quyền. Phải gọi từ một lần bấm của người dùng, nếu không trình duyệt chặn cửa sổ. */
export async function connect() {
  drive.state = 'connecting';
  drive.error = '';
  try {
    await loadGoogle();
  } catch (e) {
    drive.state = 'failed';
    drive.error = e.message;
    return false;
  }
  return new Promise((resolve) => {
    const done = (ok, err) => {
      if (ok) drive.state = 'on';
      else { drive.state = token ? 'expired' : 'failed'; drive.error = err || 'Chưa được cấp quyền.'; }
      resolve(ok);
    };
    if (!client) {
      client = window.google.accounts.oauth2.initTokenClient({ client_id: GOOGLE_CLIENT_ID, scope: SCOPE, login_hint: GOOGLE_ACCOUNT, callback: () => {} });
    }
    client.callback = (r) => {
      if (r && r.access_token) {
        token = r.access_token;
        expires = Date.now() + (Math.max(300, +r.expires_in || 3600) - 180) * 1000;
        done(true);
      } else done(false, r && r.error === 'access_denied' ? 'Bạn đã bấm từ chối quyền.' : 'Google không cấp quyền.');
    };
    client.error_callback = (e) => done(false, e && e.type === 'popup_closed' ? 'Cửa sổ Google bị đóng trước khi cấp quyền.' : 'Trình duyệt chặn cửa sổ Google. Hãy cho phép cửa sổ bật lên rồi bấm lại.');
    client.requestAccessToken({ prompt: '' });
  });
}
export const tokenValid = () => !!token && Date.now() < expires;

async function gfetch(url, opt = {}) {
  if (!tokenValid()) { drive.state = 'expired'; throw Object.assign(new Error('Phiên Google đã hết hạn.'), { expired: true }); }
  const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: `Bearer ${token}` } });
  if (r.status === 401) { token = null; drive.state = 'expired'; throw Object.assign(new Error('Phiên Google đã hết hạn.'), { expired: true }); }
  if (!r.ok) throw Object.assign(new Error(`Google Drive báo lỗi ${r.status}.`), { status: r.status });
  return r.json();
}

/** Tìm thư mục (do ứng dụng tạo) theo tên, chưa có thì tạo. Trả về {id, webViewLink}. */
export async function ensureFolder(name, parent) {
  const safe = name.replace(/['\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'Sense AI Photo';
  const q = `name='${safe}' and mimeType='${FOLDER}' and trashed=false${parent ? ` and '${parent}' in parents` : ''}`;
  const found = await gfetch(`${FILES}?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,webViewLink)')}&pageSize=1`);
  if (found.files && found.files.length) return found.files[0];
  return gfetch(`${FILES}?fields=id,webViewLink`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: safe, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }),
  });
}
/** Thư mục đã lưu còn dùng được không (chưa bị xoá hay bỏ thùng rác). */
export async function folderAlive(id) {
  try {
    const f = await gfetch(`${FILES}/${id}?fields=id,trashed`);
    return !f.trashed;
  } catch (e) {
    if (e.status === 404) return false;
    throw e;
  }
}
export async function uploadFile(name, blob, folder) {
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify({ name, parents: [folder] })], { type: 'application/json' }));
  form.append('file', blob);
  return gfetch(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', body: form });
}
