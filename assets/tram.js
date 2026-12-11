// Trạm xử lý ảnh: mở trên Chrome ở máy tính tại sự kiện.
// Theo dõi thư mục ảnh → lọc ảnh lỗi → chỉnh → chèn logo → đưa lên album cho khách.
import { processImage, loadFaceModel, face, loadFaceId, faceId, LOOK0, lookFor, renderLook, readCamera } from './pipeline.js?v=6';
import { ZipWriter } from './zip.js?v=3';
import { drive, connect, tokenValid, ensureFolder, folderAlive, uploadFile } from './drive.js?v=5';
import { GOOGLE_ACCOUNT } from './config.js?v=5';

const API = '../api/index.php';
const app = document.getElementById('app');
const top = document.getElementById('top');
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IMG = /\.(jpe?g|png)$/i;
// Tự theo dõi thư mục chỉ có trên Chrome/Edge máy tính; điện thoại và Safari thì chọn ảnh bằng tay.
const CAN_WATCH = typeof window.showDirectoryPicker === 'function';
const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) { /* bỏ qua */ } },
};

const S = {
  status: null, event: null, key: null, pretty: false, driveQ: [], driveActive: 0, driveFail: 0, gkey: '', gdTimer: null, gdBusy: false,
  items: new Map(), queue: [], working: false, upQueue: [], upActive: 0,
  serverPhotos: [], known: new Set(), rejected: new Set(), handled: new Set(), sizes: new Map(),
  dir: null, timer: null, scanning: false, logo: null, frameL: null, frameP: null, tab: 'all', saveTimer: null,
};

// ---------- gọi máy chủ ----------
async function api(a, opt = {}) {
  const headers = {};
  const tk = ls.get('sp.token');
  if (tk) headers['X-Auth'] = tk;
  if (S.key) headers['X-Key'] = S.key;
  let body;
  if (opt.form) body = opt.form;
  else if (opt.json) { body = JSON.stringify(opt.json); headers['Content-Type'] = 'application/json'; }
  const r = await fetch(`${API}?a=${a}${opt.e ? `&e=${opt.e}` : ''}`, { method: body ? 'POST' : 'GET', headers, body });
  let j;
  try { j = await r.json(); } catch (e) {
    const err = new Error(`Máy chủ trả lời không đúng (mã ${r.status}).`);
    err.status = r.status;
    throw err;
  }
  if (!j.ok) {
    const err = new Error(j.error || 'Lỗi máy chủ.');
    err.status = r.status;
    throw err;
  }
  return j;
}
function toast(msg, ms = 3500) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
/** Nút cần bấm hai lần mới chạy, thay cho hộp thoại xác nhận. */
function confirmClick(btn, label, fn) {
  if (btn.dataset.armed) return fn();
  const old = btn.textContent;
  btn.dataset.armed = '1';
  btn.textContent = label;
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; }, 3500);
}
/** Giống hàm slugify ở máy chủ: "Gala cuối năm" → "gala-cuoi-nam". Chỉ để xem trước; máy chủ quyết định bản cuối. */
const slugify = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
/** Đường dẫn album cho khách: /photo/<ten-su-kien> nếu hosting hỗ trợ, không thì /photo/?s=<ten-su-kien>. */
function albumUrlOf(ev) {
  const path = ev.slug ? (S.pretty ? ev.slug : `?s=${ev.slug}`) : `?e=${ev.code}`;
  return new URL(`../${path}`, location.href).href;
}
async function probePretty() {
  try {
    const r = await fetch('../kiem-tra-duong-dan', { cache: 'no-store' });
    return r.ok && (await r.text()).includes('assets/gallery.js');
  } catch (e) { return false; }
}
const fmtDate = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };
const fmtDay = (ts) => { const d = new Date(ts * 1000); return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`; };
const fmtMB = (b) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(2)} GB` : `${(b / 1048576).toFixed(b < 10485760 ? 1 : 0)} MB`);
const num = (n) => n.toLocaleString('vi-VN');
function setTop(html) {
  top.innerHTML = `<a class="brand" href="./">Sense AI Photo</a>${html || ''}`;
}

// ---------- thiết lập & đăng nhập ----------
function viewSetup() {
  setTop('');
  app.innerHTML = `<form class="card narrow" id="f">
    <h1>Đặt mật khẩu quản trị</h1>
    <p>Đây là lần mở đầu tiên. Mật khẩu này dùng để tạo sự kiện và quản lý ảnh. Hãy tự đặt và giữ riêng.</p>
    <label class="field"><span>Mật khẩu (ít nhất 8 ký tự)</span><input type="password" id="p1" autocomplete="new-password" required minlength="8"></label>
    <label class="field"><span>Nhập lại mật khẩu</span><input type="password" id="p2" autocomplete="new-password" required></label>
    <p class="err" id="err" role="alert"></p>
    <button class="btn primary">Lưu mật khẩu</button>
  </form>`;
  $('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('#p1').value !== $('#p2').value) { $('#err').textContent = 'Hai lần nhập chưa giống nhau.'; return; }
    try {
      const r = await api('setup', { json: { password: $('#p1').value } });
      ls.set('sp.token', r.token);
      S.status.setup = true;
      viewEvents();
    } catch (err) { $('#err').textContent = err.message; }
  });
}
function viewLogin(msg) {
  setTop('');
  app.innerHTML = `<form class="card narrow" id="f">
    <h1>Đăng nhập quản trị</h1>
    <p>Nhân viên chụp ảnh không cần mật khẩu này: hãy mở đường dẫn trạm mà quản trị gửi cho từng sự kiện.</p>
    <label class="field"><span>Mật khẩu</span><input type="password" id="p1" autocomplete="current-password" required></label>
    <p class="err" id="err" role="alert">${esc(msg || '')}</p>
    <button class="btn primary">Đăng nhập</button>
  </form>`;
  $('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api('login', { json: { password: $('#p1').value } });
      ls.set('sp.token', r.token);
      viewEvents();
    } catch (err) { $('#err').textContent = err.message; }
  });
}

// ---------- danh sách sự kiện ----------
async function viewEvents() {
  stopEvent();
  history.replaceState(null, '', './');
  let data;
  try { data = await api('events'); } catch (e) {
    if (e.status === 401) { ls.set('sp.token', null); return viewLogin(); }
    app.innerHTML = `<div class="wrap"><p class="err">${esc(e.message)}</p></div>`;
    return;
  }
  S.status.admin = true;
  setTop('<span class="where">Các sự kiện</span><span class="spacer"></span><a class="btn small" href="test.html">Kiểm tra máy</a><button class="btn small" id="out">Đăng xuất</button>');
  $('#out').addEventListener('click', () => { ls.set('sp.token', null); S.status.admin = false; viewLogin(); });
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  app.innerHTML = `<div class="wrap">
    <form class="card" id="new">
      <h2>Tạo sự kiện mới</h2>
      <div class="row" style="margin-top:14px;align-items:end">
        <label style="flex:2;min-width:220px"><span class="muted" style="display:block;font-size:14px;margin-bottom:6px">Tên sự kiện</span><input type="text" id="name" required maxlength="120" style="width:100%" placeholder="Ví dụ: Gala cuối năm Hội Doanh nhân trẻ"></label>
        <label style="flex:1;min-width:150px"><span class="muted" style="display:block;font-size:14px;margin-bottom:6px">Ngày</span><input type="date" id="date" required value="${today}" style="width:100%"></label>
        <button class="btn primary">Tạo sự kiện</button>
      </div>
      <label class="set"><span>Đường dẫn album cho khách (tự đặt theo tên sự kiện, sửa được trước khi tạo)</span>
        <span style="display:flex;align-items:center;gap:6px;font-size:16px;color:var(--ink);margin:0"><span class="muted" style="white-space:nowrap">${esc(new URL('../', location.href).href.replace(/^https?:\/\//, ''))}</span><input type="text" id="slug" maxlength="60" style="flex:1;min-width:120px" placeholder="ten-su-kien" autocomplete="off" spellcheck="false"></span></label>
      <p class="err" id="err" role="alert"></p>
    </form>
    <div class="ev-list">${data.events.length ? data.events.map((ev) => `
      <div class="card ev">
        <div class="info"><h3>${esc(ev.name)}</h3>
          <p class="muted">${fmtDate(ev.date)}, ${ev.expired ? `đã hết hạn lưu, ${num(ev.expiredCount)} ảnh đã được xoá khỏi hosting` : `${num(ev.count)} ảnh, ${fmtMB(ev.bytes)}`}</p>
          <p class="link" style="margin-top:2px">${esc(albumUrlOf(ev).replace(/^https?:\/\//, ''))}${ev.expires ? `. Ảnh tự xoá khỏi hosting ngày ${fmtDay(ev.expires)}` : ''}${ev.driveLeft ? ` (đang giữ lâu hơn vì còn ${num(ev.driveLeft)} ảnh chưa chép sang Drive)` : ''}</p></div>
        ${ev.expired ? '' : `<button class="btn primary" data-open="${ev.code}">Mở trạm</button>`}
        <a class="btn" href="report.html?e=${ev.code}" target="_blank" rel="noopener">Báo cáo</a>
        <a class="btn" href="${esc(albumUrlOf(ev))}" target="_blank" rel="noopener">Xem album</a>
        <button class="btn danger" data-del="${ev.code}">Xoá</button>
      </div>`).join('') : '<div class="blank">Chưa có sự kiện nào. Tạo sự kiện đầu tiên ở trên.</div>'}
    </div>
    <div class="card" style="margin-top:14px"><h2>Dung lượng trên hosting</h2>
      <p class="note"${data.bytes > data.cap * 0.8 ? ' style="color:var(--orange)"' : ''}>Ảnh sự kiện đang dùng ${fmtMB(data.bytes)} trên giới hạn ${fmtMB(data.cap)}. Chạm giới hạn thì trạm ngừng nhận ảnh mới, để không lấn chỗ các website khác trên cùng hosting.</p>
      <label class="set" style="max-width:320px"><span>Giới hạn cho ảnh sự kiện</span><select id="cap">${[1, 2, 3, 5, 8, 12].map((g) => `<option value="${g}"${Math.round(data.cap / 1073741824) === g ? ' selected' : ''}>${g} GB</option>`).join('')}</select></label>
      <p class="note">Mỗi 1.000 ảnh chiếm khoảng 0,4–0,6 GB. Sau khi giao ảnh, tải album về rồi xoá sự kiện cũ để lấy lại chỗ.</p>
    </div>
    <form class="card" id="gkey-form" style="margin-top:14px"><h2>Google Drive làm nguồn ảnh</h2>
      <p class="note"><span class="dot ${data.hasGkey ? 'ok' : 'bad'}"></span>${data.hasGkey ? 'Đã có khoá đọc Google Drive. Trong trạm, dán link thư mục Drive là trạm tự lấy ảnh.' : 'Chưa có khoá đọc Google Drive, nên trạm chưa lấy được ảnh từ link Drive.'}</p>
      <div class="row" style="margin-top:12px"><input type="password" id="gkey" autocomplete="off" placeholder="${data.hasGkey ? 'Dán khoá mới nếu muốn đổi' : 'Dán khoá (bắt đầu bằng AIza)'}" style="flex:1;min-width:220px"><button class="btn primary">Lưu khoá</button></div>
      <p class="note">Lấy khoá tại Google Cloud của tài khoản media.sense.dalat@gmail.com: mở <a href="https://console.cloud.google.com/apis/credentials?project=sense-ai-photo" target="_blank" rel="noopener">trang Credentials của dự án Sense AI Photo</a>, ở dòng "Sense AI Photo doc Drive" bấm "Show key" rồi sao chép. Khoá này chỉ dùng được từ sensegroup.vn và chỉ đọc được file Drive đã chia sẻ công khai.</p>
    </form>
  </div>`;
  // ô đường dẫn tự chạy theo tên cho tới khi người dùng tự sửa
  let slugEdited = false;
  $('#name').addEventListener('input', () => { if (!slugEdited) $('#slug').value = slugify($('#name').value); });
  $('#slug').addEventListener('input', () => { slugEdited = $('#slug').value !== ''; });
  $('#slug').addEventListener('blur', () => { $('#slug').value = slugify($('#slug').value); });
  $('#new').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api('event_save', { json: { name: $('#name').value, date: $('#date').value, slug: $('#slug').value } });
      openEvent(r.event.code);
    } catch (err) { $('#err').textContent = err.message; }
  });
  $('#gkey-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await api('gkey', { json: { key: $('#gkey').value.trim() } }); toast('Đã lưu khoá đọc Google Drive.'); viewEvents(); } catch (err) { toast(err.message); }
  });
  $('#cap').addEventListener('change', async (e) => {
    try { await api('cap', { json: { gb: +e.target.value } }); toast('Đã đổi giới hạn dung lượng.'); viewEvents(); } catch (err) { toast(err.message); }
  });
  app.addEventListener('click', onEventsClick);
}
async function onEventsClick(e) {
  const o = e.target.closest('[data-open]'), d = e.target.closest('[data-del]');
  if (o) { app.removeEventListener('click', onEventsClick); openEvent(o.dataset.open); }
  if (d) {
    confirmClick(d, 'Bấm lần nữa để xoá hết ảnh', async () => {
      try { await api('event_delete', { e: d.dataset.del, json: { e: d.dataset.del } }); } catch (err) { toast(err.message); }
      app.removeEventListener('click', onEventsClick);
      viewEvents();
    });
  }
}

// ---------- trạm của một sự kiện ----------
function stopEvent() {
  if (S.timer) clearInterval(S.timer);
  if (S.gdTimer) clearInterval(S.gdTimer);
  S.gdTimer = null;
  Object.assign(S, { event: null, items: new Map(), queue: [], upQueue: [], serverPhotos: [], known: new Set(), handled: new Set(), sizes: new Map(), dir: null, timer: null, logo: null, frameL: null, frameP: null, tab: 'all', driveQ: [], driveFail: 0 });
}
async function openEvent(code) {
  stopEvent();
  S.key = ls.get(`sp.key.${code}`) || null;
  let data;
  try { data = await api('event', { e: code }); } catch (e) {
    if (S.status.admin) { toast(e.message); return viewEvents(); }
    setTop('');
    app.innerHTML = `<div class="card narrow"><h1>Không mở được trạm</h1><p>${esc(e.message)} Hãy xin lại đường dẫn trạm từ quản trị.</p></div>`;
    return;
  }
  S.event = data.event;
  S.usage = data.usage || null;
  S.gkey = data.gkey || '';
  S.serverPhotos = data.photos;
  S.known = new Set(data.photos.map((p) => p.src).filter(Boolean));
  S.knownNames = new Set(data.photos.map((p) => p.name).filter(Boolean));
  try { S.rejected = new Set(JSON.parse(ls.get(`sp.rej.${code}`) || '[]')); } catch (e) { S.rejected = new Set(); }
  history.replaceState(null, '', `./?e=${code}`);
  renderEvent();
  for (const kind of Object.keys(ASSETS)) loadAsset(kind);
  loadFaceModel().then(paintFace);
  if (S.event.settings.faces) loadFaceId().then(paintFace);
  if (S.event.driveSrc) { $('#gd-link').value = `https://drive.google.com/drive/folders/${S.event.driveSrc}`; startDriveSource(S.event.driveSrc, true); }
}
const albumUrl = () => albumUrlOf(S.event);
const showUrl = () => new URL(`../show.html?${S.event.slug ? `s=${S.event.slug}` : `e=${S.event.code}`}${S.pretty ? '' : '&plain=1'}`, location.href).href;
const dataUrl = (p) => `../data/e/${S.event.code}/${p}`;

function renderEvent() {
  const ev = S.event, s = ev.settings;
  const opt = (v, cur, label) => `<option value="${v}"${String(v) === String(cur) ? ' selected' : ''}>${label}</option>`;
  setTop(`<span class="where">${esc(ev.name)}, ${fmtDate(ev.date)}</span><span class="spacer"></span>
    <a class="btn small" href="${albumUrl()}" target="_blank" rel="noopener">Mở album khách</a>
    ${S.status.admin ? '<button class="btn small" id="back">Các sự kiện</button>' : ''}`);
  if ($('#back')) $('#back').addEventListener('click', () => (busy() ? toast('Còn ảnh đang xử lý. Đợi xong rồi hãy rời trạm.') : viewEvents()));

  app.innerHTML = `<div class="wrap" id="dropzone">
    <div class="stats">
      <div class="stat"><div class="k">Ảnh đã nhận</div><div class="v" id="n-in">0</div></div>
      <div class="stat"><div class="k">Đã chỉnh</div><div class="v" id="n-proc">0</div></div>
      <div class="stat"><div class="k">Đã lên album</div><div class="v" id="n-up">0</div></div>
      <div class="stat warn"><div class="k">Cần xem lại</div><div class="v" id="n-rev">0</div></div>
    </div>
    <div class="progress"><div class="track"><div class="fill" id="fill"></div></div>
      <div class="legend"><b id="pct"></b><span id="waiting"></span></div></div>
    <div class="cols">
      <section>
        <div class="card source">
          ${CAN_WATCH ? `<button class="btn primary" id="pick">Chọn thư mục ảnh</button>
          <label class="btn" for="files">Thêm ảnh lẻ</label>` : '<label class="btn primary" for="files">Chọn ảnh từ máy</label>'}<input type="file" id="files" accept="image/jpeg,image/png" multiple hidden>
          <span class="state" id="src-state">${CAN_WATCH ? 'Chọn thư mục mà máy ảnh đổ ảnh vào. Ảnh mới xuất hiện trong thư mục sẽ tự được xử lý và đưa lên album.' : 'Bấm "Chọn ảnh từ máy" rồi chọn nhiều ảnh cùng lúc; ảnh sẽ được xử lý và đưa lên album. Điện thoại không tự theo dõi thư mục trong máy được: muốn ảnh tự chạy thì dán link thư mục Google Drive ở ô bên dưới, hoặc mở trạm bằng Chrome hay Edge trên máy tính.'}</span>
        </div>
        <div class="card source" style="margin-top:12px">
          <input type="text" id="gd-link" placeholder="Hoặc dán link thư mục Google Drive có ảnh" style="flex:1;min-width:220px" autocomplete="off" spellcheck="false">
          <button class="btn" id="gd-go">Lấy ảnh từ Drive</button>
          ${CAN_WATCH ? '' : '<span class="state" style="flex-basis:100%;color:#f5c451">Trạm xử lý ảnh ngay trên máy này: giữ màn hình mở và không chuyển sang app khác cho đến khi hết hàng chờ. Khoá máy hoặc chuyển app là trạm tạm dừng, mở lại thì trạm tự chạy tiếp. Nhiều ảnh (hàng trăm trở lên) nên chạy trạm bằng Chrome trên máy tính cho nhanh.</span>'}<span class="state" id="gd-state" style="flex-basis:100%">Thư mục Drive cần bật chia sẻ "Bất kỳ ai có đường liên kết đều xem được". Trạm tự lấy ảnh mới trong thư mục mỗi 20 giây.</span>
        </div>
        <div class="tabs" role="tablist">
          <button role="tab" data-tab="all" aria-selected="true">Phiên này</button>
          <button role="tab" data-tab="review" aria-selected="false">Cần xem lại <span id="t-rev"></span></button>
          <button role="tab" data-tab="album" aria-selected="false">Trong album <span id="t-alb"></span></button>
          <span style="flex:1"></span><button class="btn small" id="zip">Tải cả album (.zip)</button><button class="btn small danger" id="clear-all">Xoá hết ảnh</button>
        </div>
        <div class="items" id="items"></div>
        <div class="items" id="album-items" hidden></div>
        <div class="blank" id="blank"></div>
      </section>
      <aside class="side">
        <div class="card"><h2>Mã QR cho khách</h2>
          <div class="qr"><img id="qr" alt="Mã QR mở album"></div>
          <p class="link" id="alb-link">${esc(albumUrl())}</p>
          <div class="row" style="margin-top:12px"><button class="btn small" id="copy">Sao chép đường dẫn</button><button class="btn small" id="print">In mã QR</button></div>
          <div class="row" style="margin-top:8px"><a class="btn small" href="${esc(showUrl())}" target="_blank" rel="noopener">Màn hình trình chiếu</a><a class="btn small" href="report.html?e=${ev.code}" target="_blank" rel="noopener">Báo cáo</a></div>
          <p class="note">Màn hình trình chiếu: mở trên máy nối LED hoặc máy chiếu, ảnh mới tự chạy kèm mã QR.</p>
        </div>
        <div class="card"><h2>Google Drive</h2><div id="drive-box"></div></div>
        <div class="card"><h2>Ảnh nguyên bản</h2>
          <label class="set check"><input type="checkbox" id="s-link"${s.link ? ' checked' : ''}> Ảnh trên Drive đã chỉnh sẵn: chỉ cần dán link, album mở ảnh thẳng từ Drive</label>
          <p class="note">Khi bật: ảnh lấy từ link thư mục Drive không bị chỉnh, không chèn logo, không tải ảnh lớn lên hosting. Trạm chỉ đọc ảnh để làm ảnh nhỏ và đặc trưng khuôn mặt cho khách tìm bằng selfie. Khách xem và tải đúng file gốc trên Drive, nên đừng xoá hay đổi quyền chia sẻ thư mục trong thời gian khách còn xem.</p>
          <label class="set check"><input type="checkbox" id="s-raw"${s.raw ? ' checked' : ''}> Đưa ảnh lên nguyên bản, không chỉnh gì</label>
          <p class="note">Khi bật: không chỉnh màu, không mịn da, không chèn logo hay khung, không giữ lại ảnh mờ hoặc nhắm mắt. Ảnh chỉ được thu về cạnh dài đã chọn để tải nhanh. Tìm ảnh bằng selfie vẫn chạy nếu đang bật.</p>
        </div>
        <div class="card" id="look-card"><h2>Màu ảnh theo máy chụp</h2>
          <p class="note">Mỗi máy chụp có một bộ chỉnh riêng, trạm nhận ra máy qua thông tin trong ảnh. Máy chưa chỉnh riêng dùng bộ mặc định.</p>
          <label class="set"><span>Bộ đang chỉnh</span><select id="lk-cam"></select></label>
          <div class="lk-prev" id="lk-prev"><canvas id="lk-canvas" hidden></canvas><p class="note" id="lk-empty">Chưa có ảnh mẫu của máy này. Bấm "Chọn ảnh mẫu", hoặc đưa ảnh vào trạm rồi quay lại đây.</p></div>
          <div class="row" style="margin-top:10px"><button class="btn small" id="lk-hold" disabled>Giữ để xem ảnh gốc</button><label class="btn small" for="lk-file">Chọn ảnh mẫu</label><input type="file" id="lk-file" accept="image/jpeg,image/png" hidden></div>
          <div id="lk-sliders"></div>
          <label class="set check"><input type="checkbox" id="lk-auto"> Tự cân sáng ảnh tối hoặc cháy (trước khi áp bộ chỉnh)</label>
          <div class="row" style="margin-top:14px"><button class="btn primary" id="lk-save">Lưu cho máy này</button><button class="btn small" id="lk-zero">Đưa về 0</button><button class="btn small" id="lk-undo">Về như đã lưu</button></div>
          <button class="btn small" id="lk-redo" style="margin-top:10px" hidden></button>
          <p class="note" id="lk-state"></p>
          <label class="set"><span>Lọc ảnh mờ</span><select id="s-blur">${opt(0, s.blur, 'Tắt')}${opt(1, s.blur, 'Chỉ giữ lại ảnh rất mờ')}${opt(2, s.blur, 'Vừa')}${opt(3, s.blur, 'Kỹ')}</select></label>
          <label class="set check"><input type="checkbox" id="s-eyes"${s.eyes ? ' checked' : ''}> Giữ lại ảnh có người nhắm mắt</label>
          <label class="set"><span>Cạnh dài của ảnh xuất</span><select id="s-edge">${opt(2048, s.edge, '2048 px (nhẹ, đỡ tốn hosting)')}${opt(2560, s.edge, '2560 px')}${opt(3200, s.edge, '3200 px (nét hơn, nặng hơn)')}</select></label>
          <p class="note">Ảnh bị giữ lại nằm ở mục "Cần xem lại", không tự lên album và không bị xoá. Thay đổi ở đây áp dụng cho ảnh xử lý từ lúc này.</p>
        </div>
        <div class="card"><h2>Cho khách</h2>
          <label class="set check"><input type="checkbox" id="s-faces"${s.faces ? ' checked' : ''}> Cho khách tìm ảnh bằng selfie</label>
          <p class="note">Khi bật, trạm lưu đặc trưng khuôn mặt của ảnh xử lý từ lúc này để khách bấm "Tìm ảnh có tôi". Nên thông báo việc này cho khách tại sự kiện.</p>
          <label class="set check"><input type="checkbox" id="s-promo"${s.promo !== false ? ' checked' : ''}> Hiện banner tải app DalatEvent trong album</label>
          <label class="set check"><input type="checkbox" id="s-listed"${s.listed !== false ? ' checked' : ''}> Hiện trên trang các sự kiện (sensegroup.vn/photo), khách gõ tên là tìm thấy</label>
          <label class="set"><span>Câu chia sẻ kèm ảnh (hashtag, tên chương trình)</span><input type="text" id="s-share" maxlength="200" value="${esc(s.share || '')}" placeholder="#TenSuKien #SenseGroup" style="width:100%"></label>
          ${S.status.admin ? `<label class="set"><span>Tự xoá ảnh khỏi hosting</span><select id="s-keepDays">${opt(0, s.keepDays, 'Không tự xoá')}${opt(7, s.keepDays, 'Sau 7 ngày')}${opt(30, s.keepDays, 'Sau 30 ngày')}${opt(90, s.keepDays, 'Sau 90 ngày')}</select></label>
          <p class="note">Tính từ lần cuối có ảnh mới. Hết hạn thì ảnh trên hosting bị xoá hẳn; bản trên Google Drive vẫn còn. Nếu sự kiện đã nối Drive mà còn ảnh chưa chép sang, ảnh được giữ thêm, tối đa 30 ngày.</p>` : ''}
        </div>
        <div class="card"><h2>Khung ảnh nhà tài trợ</h2>
          <p class="note">Khung là hình PNG nền trong suốt, phủ kín lên ảnh. Ảnh ngang dùng khung ngang (tỉ lệ 3:2, ví dụ 3000 x 2000 px), ảnh dọc dùng khung dọc (2000 x 3000 px). Thiếu khung nào thì ảnh chiều đó không có khung.</p>
          <div class="logo-box"><div class="prev" id="framel-prev"></div><label class="btn small" for="framel-file">Chọn khung ngang</label><input type="file" id="framel-file" accept="image/png" hidden><button class="btn small danger" id="framel-del" hidden>Gỡ</button></div>
          <div class="logo-box"><div class="prev" id="framep-prev"></div><label class="btn small" for="framep-file">Chọn khung dọc</label><input type="file" id="framep-file" accept="image/png" hidden><button class="btn small danger" id="framep-del" hidden>Gỡ</button></div>
        </div>
        <div class="card"><h2>Logo chèn lên ảnh</h2>
          <div class="logo-box"><div class="prev" id="logo-prev"></div>
            <label class="btn small" for="logo-file">Chọn file logo</label><input type="file" id="logo-file" accept="image/png,image/webp,image/jpeg" hidden>
            <button class="btn small danger" id="logo-del" hidden>Gỡ logo</button></div>
          <label class="set"><span>Vị trí</span><select id="s-logoPos">${opt('br', s.logoPos, 'Góc dưới bên phải')}${opt('bl', s.logoPos, 'Góc dưới bên trái')}${opt('tr', s.logoPos, 'Góc trên bên phải')}${opt('tl', s.logoPos, 'Góc trên bên trái')}</select></label>
          <label class="set"><span>Độ lớn</span><input type="range" id="s-logoScale" min="5" max="40" value="${s.logoScale}"></label>
          <label class="set"><span>Độ đậm</span><input type="range" id="s-logoOpacity" min="20" max="100" value="${s.logoOpacity}"></label>
          <p class="note">Nên dùng file logo chính thức dạng PNG nền trong suốt.</p>
        </div>
        <div class="card"><h2>Máy này</h2>
          <p class="note" id="face-state"></p>
          ${S.usage ? `<p class="note"${S.usage.bytes > S.usage.cap * 0.8 ? ' style="color:var(--orange)"' : ''}>Hosting: ảnh sự kiện đang dùng ${fmtMB(S.usage.bytes)} trên giới hạn ${fmtMB(S.usage.cap)}.</p>` : ''}
          ${ev.key ? `<p class="note">Nhân viên chụp ảnh mở trạm bằng đường dẫn riêng của sự kiện, không cần mật khẩu quản trị. Ai có đường dẫn này đều tải được ảnh lên sự kiện.</p>
          <button class="btn small" id="copy-staff" style="margin-top:10px">Sao chép đường dẫn trạm cho nhân viên</button>` : ''}
        </div>
      </aside>
    </div>
  </div>`;

  // mã QR
  const qr = window.qrcode(0, 'M');
  qr.addData(albumUrl());
  qr.make();
  $('#qr').src = qr.createDataURL(8, 0);

  if ($('#pick')) $('#pick').addEventListener('click', pickFolder);
  $('#gd-go').addEventListener('click', () => {
    const id = driveFolderId($('#gd-link').value);
    if (!id) return toast('Link chưa đúng. Hãy dán link thư mục Google Drive, dạng drive.google.com/drive/folders/…');
    startDriveSource(id, false);
  });
  $('#files').addEventListener('change', (e) => { for (const f of e.target.files) addFile(f, true); e.target.value = ''; });
  $('#copy').addEventListener('click', () => copy(albumUrl(), 'Đã sao chép đường dẫn album.'));
  $('#print').addEventListener('click', printQR);
  if ($('#copy-staff')) $('#copy-staff').addEventListener('click', () => copy(new URL(`./?e=${ev.code}#k=${ev.key}`, location.href).href, 'Đã sao chép đường dẫn trạm.'));
  initLooks();
  for (const id of ['blur', 'edge', 'logoPos', 'logoScale', 'logoOpacity']) {
    $(`#s-${id}`).addEventListener('change', (e) => setSetting(id, id === 'logoPos' ? e.target.value : +e.target.value));
  }
  $('#s-raw').addEventListener('change', (e) => setSetting('raw', e.target.checked));
  $('#s-link').addEventListener('change', (e) => setSetting('link', e.target.checked));
  $('#clear-all').addEventListener('click', (e) => confirmClick(e.currentTarget, `Bấm lần nữa để xoá ${S.serverPhotos ? S.serverPhotos.length : ''} ảnh`.replace('  ', ' '), clearAll));
  for (const id of ['eyes']) $(`#s-${id}`).addEventListener('change', (e) => setSetting(id, e.target.checked));
  $('#s-faces').addEventListener('change', (e) => { setSetting('faces', e.target.checked); if (e.target.checked) loadFaceId().then(paintFace); paintFace(); });
  $('#s-share').addEventListener('change', (e) => setSetting('share', e.target.value.trim()));
  $('#s-promo').addEventListener('change', (e) => setSetting('promo', e.target.checked));
  $('#s-listed').addEventListener('change', (e) => setSetting('listed', e.target.checked));
  if ($('#s-keepDays')) $('#s-keepDays').addEventListener('change', (e) => setSetting('keepDays', +e.target.value));
  for (const kind of Object.keys(ASSETS)) {
    $(`#${kind}-file`).addEventListener('change', (e) => uploadAsset(kind, e));
    $(`#${kind}-del`).addEventListener('click', (e) => confirmClick(e.currentTarget, 'Bấm lần nữa để gỡ', () => removeAsset(kind)));
  }
  $('#zip').addEventListener('click', downloadAlbum);
  app.querySelector('.tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
  $('#items').addEventListener('click', onItemClick);
  $('#album-items').addEventListener('click', onAlbumClick);

  const dz = $('#dropzone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drop'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drop'));
  dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('drop'); for (const f of e.dataTransfer.files) addFile(f, true); });

  paintFace();
  paintStats();
  paintDrive();
  setTab('all');
}
function copy(text, ok) {
  (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast(ok), () => toast(text, 9000));
}
function printQR() {
  document.querySelectorAll('.poster').forEach((p) => p.remove());
  const qr = window.qrcode(0, 'M');
  qr.addData(albumUrl());
  qr.make();
  const d = document.createElement('div');
  d.className = 'poster';
  d.innerHTML = `<h1>${esc(S.event.name)}</h1><img src="${qr.createDataURL(12, 0)}" alt=""><div class="big">Quét mã để nhận ảnh của bạn</div><p>Ảnh được cập nhật liên tục trong suốt sự kiện. Thực hiện bởi Sense Group.</p>`;
  document.body.appendChild(d);
  window.print();
}
function paintFace() {
  const el = $('#face-state');
  if (!el) return;
  const map = {
    ready: ['ok', 'Nhận diện khuôn mặt đã sẵn sàng: lọc nhắm mắt và mịn da đang chạy.'],
    loading: ['', 'Đang tải bộ nhận diện khuôn mặt…'],
    idle: ['', 'Đang tải bộ nhận diện khuôn mặt…'],
    failed: ['bad', 'Không tải được bộ nhận diện khuôn mặt (kiểm tra mạng rồi tải lại trang). Ảnh vẫn được cân sáng, chèn logo và đưa lên album, nhưng chưa lọc nhắm mắt và chưa mịn da.'],
  };
  const idMap = {
    ready: ['ok', 'Tìm ảnh bằng selfie: đang lưu đặc trưng khuôn mặt cho ảnh mới.'],
    loading: ['', 'Đang tải bộ nhận diện cho tìm ảnh bằng selfie…'],
    idle: ['', 'Đang tải bộ nhận diện cho tìm ảnh bằng selfie…'],
    failed: ['bad', 'Không tải được bộ nhận diện cho tìm ảnh bằng selfie. Ảnh vẫn lên album nhưng khách chưa tìm được ảnh mới bằng selfie.'],
  };
  const [cls, text] = map[face.state] || map.idle;
  let html = `<span class="dot ${cls}"></span>${esc(text)}`;
  if (S.event && S.event.settings.faces) {
    const [c2, t2] = idMap[faceId.state] || idMap.idle;
    html += `<br><span class="dot ${c2}"></span>${esc(t2)}`;
  }
  el.innerHTML = html;
}

// ---------- cài đặt & logo ----------
/** Xoá hết ảnh trong album, giữ sự kiện, mã QR và cài đặt. Xong tải lại trạm để lấy lại ảnh từ nguồn nếu cần. */
async function clearAll() {
  const btn = $('#clear-all');
  if (btn.dataset.busy) return;
  btn.dataset.busy = '1'; btn.textContent = 'Đang xoá…';
  try {
    const r = await api('photos_clear', { e: S.event.code, json: { e: S.event.code } });
    try { ls.set(`sp.rej.${S.event.code}`, '[]'); } catch (e) {}
    toast(`Đã xoá ${r.deleted} ảnh. Đang tải lại trạm…`);
    setTimeout(() => location.reload(), 900);
  } catch (err) { toast(err.message); delete btn.dataset.busy; btn.textContent = 'Xoá hết ảnh'; }
}
function setSetting(k, v) {
  S.event.settings[k] = v;
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(async () => {
    try { await api('settings', { e: S.event.code, json: { settings: S.event.settings } }); } catch (e) { toast(`Chưa lưu được cài đặt: ${e.message}`); }
  }, 500);
}
const ASSETS = { logo: ['logo.png', 'logo'], framel: ['frame-l.png', 'frameL'], framep: ['frame-p.png', 'frameP'] };
async function loadAsset(kind) {
  const [file, field] = ASSETS[kind], prev = $(`#${kind}-prev`), del = $(`#${kind}-del`);
  S[field] = null;
  if (!S.event[field]) {
    if (prev) prev.innerHTML = '<span class="muted" style="font-size:12px">Chưa có</span>';
    if (del) del.hidden = true;
    return;
  }
  const url = `${dataUrl(file)}?v=${S.event[field]}`;
  try {
    S[field] = await createImageBitmap(await (await fetch(url)).blob());
    if (prev) prev.innerHTML = `<img src="${url}" alt="Hình đang dùng">`;
    if (del) del.hidden = false;
  } catch (e) { toast('Không tải được hình đã lưu.'); }
}
async function uploadAsset(kind, e) {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, (kind === 'logo' ? 1200 : 3200) / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const png = await new Promise((r) => c.toBlob(r, 'image/png'));
    const fd = new FormData();
    fd.append('kind', kind);
    fd.append('logo', png, 'hinh.png');
    const r = await api('logo', { e: S.event.code, form: fd });
    S.event[r.field] = r.v;
    await loadAsset(kind);
    toast(kind === 'logo' ? 'Đã lưu logo. Ảnh xử lý từ lúc này sẽ có logo.' : 'Đã lưu khung. Ảnh xử lý từ lúc này sẽ có khung.');
  } catch (err) { toast(`Không dùng được file này: ${err.message}`); }
}
async function removeAsset(kind) {
  try {
    const fd = new FormData();
    fd.append('kind', kind);
    fd.append('remove', '1');
    const r = await api('logo', { e: S.event.code, form: fd });
    S.event[r.field] = r.v;
    await loadAsset(kind);
  } catch (err) { toast(err.message); }
}

// ---------- tải cả album về máy (zip không nén, ghi tuần tự) ----------
async function downloadAlbum() {
  const btn = $('#zip');
  if (btn.dataset.busy) return;
  const list = S.serverPhotos.filter((p) => !p.hidden).sort((a, b) => a.shot - b.shot);
  if (!list.length) return toast('Album chưa có ảnh nào để tải.');
  if (list.length > 60000) return toast('Album quá lớn để gói thành một file zip.');
  const name = `${S.event.slug || S.event.code}.zip`;
  let write = null, finish = null;
  if (window.showSaveFilePicker) {
    try {
      const fh = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'File zip', accept: { 'application/zip': ['.zip'] } }] });
      const ws = await fh.createWritable();
      write = (u8) => ws.write(u8);
      finish = () => ws.close();
    } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  if (!write) {
    const parts = [];
    write = async (u8) => { parts.push(u8); };
    finish = async () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(parts, { type: 'application/zip' }));
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    };
  }
  const old = btn.textContent, used = new Set(), zip = new ZipWriter(write);
  btn.dataset.busy = '1';
  let failed = 0;
  try {
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      btn.textContent = `Đang gói ${i + 1}/${list.length}…`;
      let fname = `${String(p.name || p.id).replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_')}.jpg`;
      for (let n = 2; used.has(fname.toLowerCase()); n++) fname = fname.replace(/(-\d+)?\.jpg$/, `-${n}.jpg`);
      used.add(fname.toLowerCase());
      try {
        const r = await fetch(p.gid ? `https://www.googleapis.com/drive/v3/files/${p.gid}?alt=media&supportsAllDrives=true&key=${S.gkey}` : dataUrl(`f/${p.id}.jpg`));
        if (!r.ok) throw new Error(String(r.status));
        await zip.add(fname, new Uint8Array(await r.arrayBuffer()), new Date(p.shot * 1000));
      } catch (e) { failed++; }
    }
    await zip.finish();
    await finish();
    toast(failed ? `Đã gói xong, nhưng ${failed} ảnh không tải được.` : `Đã gói ${list.length} ảnh vào ${name}.`, 6000);
  } catch (e) {
    toast(`Không gói được album: ${e.message || e}`);
  }
  btn.textContent = old;
  delete btn.dataset.busy;
}

// ---------- nhận ảnh ----------
const keyOf = (f) => `${f.name}|${f.size}|${f.lastModified}`;
function addFile(file, manual) {
  if (!IMG.test(file.name)) { if (manual) toast(`Bỏ qua "${file.name}": chỉ nhận ảnh JPEG hoặc PNG.`); return; }
  const key = keyOf(file);
  if (S.items.has(key)) return;
  if (S.known.has(key) || (S.knownNames && S.knownNames.has(file.name))) { if (manual) toast(`"${file.name}" đã có trong album.`); return; }
  // cùng ảnh đang chờ tải từ Drive: dùng file trên máy, khỏi tải lại từ Drive
  for (const [k, o] of S.items) if (o.remote && o.name === file.name && (o.status === 'queued' || o.status === 'error' || (o.status === 'working' && !S.working))) { if (o.status === 'working') { o.status = 'queued'; if (!S.queue.includes(o)) S.queue.push(o); } o.remote = null; o.file = file; o.key = key; S.items.delete(k); S.items.set(key, o); if (o.status === 'error') { o.status = 'queued'; o.error = ''; S.queue.push(o); paintItem(o); } pump(); return; }
  if (S.rejected.has(key) && !manual) return;
  const it = { key, file, name: file.name, shot: Math.round(file.lastModified / 1000), status: 'queued', result: null, thumbUrl: null, id: null, error: '' };
  S.items.set(key, it);
  S.queue.push(it);
  paintItem(it, true);
  paintStats();
  pump();
}
async function pickFolder() {
  if (!window.showDirectoryPicker) {
    toast('Trình duyệt này chưa theo dõi được thư mục. Hãy mở trạm bằng Chrome hoặc Edge trên máy tính, hoặc bấm "Thêm ảnh lẻ".', 7000);
    return;
  }
  let dir;
  try { dir = await window.showDirectoryPicker({ mode: 'read' }); } catch (e) { return; }
  S.dir = dir;
  if (S.gdTimer) { clearInterval(S.gdTimer); S.gdTimer = null; }
  S.gdPauseUntil = 0;
  S.sizes = new Map();
  S.handled = new Set();
  if (S.timer) clearInterval(S.timer);
  S.timer = setInterval(scan, 4000);
  $('#pick').textContent = 'Đổi thư mục';
  scan();
}
async function walk(dir, path, depth, stat) {
  for await (const [name, h] of dir.entries()) {
    if (h.kind === 'directory') { if (depth < 4) await walk(h, `${path}${name}/`, depth + 1, stat); continue; }
    if (!IMG.test(name)) continue;
    stat.total++;
    const id = path + name;
    if (S.handled.has(id)) continue;
    const f = await h.getFile();
    // chờ máy ảnh ghi xong file: kích thước phải giữ nguyên qua hai lần quét
    const sig = `${f.size}:${f.lastModified}`;
    if (S.sizes.get(id) !== sig || f.size === 0) { S.sizes.set(id, sig); stat.pending++; continue; }
    S.handled.add(id);
    addFile(f, false);
  }
}
async function scan() {
  if (S.scanning || !S.dir) return;
  S.scanning = true;
  const stat = { total: 0, pending: 0 }, el = $('#src-state');
  try {
    await walk(S.dir, '', 0, stat);
    if (el) el.textContent = `Đang theo dõi thư mục "${S.dir.name}": ${num(stat.total)} ảnh. Ảnh mới sẽ tự được xử lý sau vài giây.`;
  } catch (e) {
    if (el) el.textContent = `Không đọc được thư mục "${S.dir.name}" nữa. Bấm "Đổi thư mục" để chọn lại.`;
  }
  S.scanning = false;
}

// ---------- nguồn ảnh là một thư mục Google Drive (chia sẻ bằng đường liên kết) ----------
function driveFolderId(text) {
  const t = String(text || '').trim();
  const m = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(t) || /[?&]id=([A-Za-z0-9_-]{10,})/.exec(t) || /^([A-Za-z0-9_-]{20,})$/.exec(t);
  return m ? m[1] : null;
}
async function gdList(folder) {
  let out = [], token = '';
  do {
    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`'${folder}' in parents and trashed=false`)}&fields=${encodeURIComponent('nextPageToken,files(id,name,mimeType,modifiedTime)')}&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&key=${S.gkey}${token ? `&pageToken=${token}` : ''}`;
    const r = await fetch(url);
    if (!r.ok) throw Object.assign(new Error('Drive'), { status: r.status });
    const j = await r.json();
    out = out.concat(j.files || []);
    token = j.nextPageToken || '';
  } while (token);
  return out;
}
async function gdWalk(folder, depth, acc) {
  for (const f of await gdList(folder)) {
    if (f.mimeType === 'application/vnd.google-apps.folder') { if (depth < 2) await gdWalk(f.id, depth + 1, acc); }
    else if (f.mimeType === 'image/jpeg' || f.mimeType === 'image/png') acc.push(f);
    else acc.skipped = (acc.skipped || 0) + 1;
  }
  return acc;
}
async function gdDownload(it) {
  // ảnh đã chỉnh sẵn (chỉ liên kết): chỉ cần bản 2400 px để làm ảnh nhỏ và nhận diện khuôn mặt, khỏi tải file gốc nặng
  if (S.event && S.event.settings.link) {
    try {
      const r = await fetch(`https://lh3.googleusercontent.com/d/${it.remote.id}=w2400`);
      const b = r.ok ? await r.blob() : null;
      if (b && /^image\//.test(b.type) && b.size > 5000) return new File([b], it.name, { type: b.type, lastModified: it.shot * 1000 });
    } catch (e) { /* thử tải file gốc bên dưới */ }
  }
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 90000);
  let r, b;
  try {
    r = await fetch(`https://www.googleapis.com/drive/v3/files/${it.remote.id}?alt=media&supportsAllDrives=true&key=${S.gkey}`, { signal: ac.signal });
    if (!r.ok) throw new Error(`Không tải được ảnh này từ Google Drive (mã ${r.status}).`);
    b = await r.blob();
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Tải ảnh từ Google Drive quá lâu (mạng chậm). Trạm sẽ tự thử lại.');
    throw e;
  } finally { clearTimeout(t); }
  return new File([b], it.name, { type: b.type || 'image/jpeg', lastModified: it.shot * 1000 });
}
function gdError(e) {
  return e.status === 404 ? 'Không thấy thư mục này. Kiểm tra lại link, và bật chia sẻ "Bất kỳ ai có đường liên kết đều xem được" cho thư mục.'
    : e.status === 403 || e.status === 400 ? `Google không cho đọc thư mục (mã ${e.status}). Kiểm tra thư mục đã bật chia sẻ bằng đường liên kết, và khoá đọc Google Drive ở trang "Các sự kiện" đã đúng.`
      : 'Chưa đọc được thư mục Drive (mạng chập chờn?). Trạm sẽ tự thử lại.';
}
async function scanDriveSource() {
  if (S.gdBusy || !S.event || !S.event.driveSrc) return;
  S.gdBusy = true;
  const el = $('#gd-state'), code = S.event.code;
  try {
    const files = await gdWalk(S.event.driveSrc, 0, []);
    if (!S.event || S.event.code !== code) return;
    let fresh = 0;
    for (const f of files) {
      const key = `gd|${f.id}|${f.modifiedTime}`;
      if (S.items.has(key) || S.known.has(key) || S.rejected.has(key) || (S.knownNames && S.knownNames.has(f.name)) || [...S.items.values()].some((o) => o.name === f.name)) continue;
      const it = { key, file: null, remote: { id: f.id }, name: f.name, shot: Math.round(Date.parse(f.modifiedTime) / 1000) || Math.round(Date.now() / 1000), status: 'queued', result: null, thumbUrl: null, id: null, error: '' };
      S.items.set(key, it);
      S.queue.push(it);
      paintItem(it, true);
      fresh++;
    }
    if (el) el.textContent = `Đang lấy ảnh từ thư mục Drive: ${num(files.length)} ảnh trong thư mục${fresh ? `, ${num(fresh)} ảnh mới vừa đưa vào hàng chờ` : ''}${files.skipped ? `, bỏ qua ${num(files.skipped)} tệp không phải JPEG/PNG` : ''}. Trạm tự kiểm tra ảnh mới mỗi 20 giây.`;
    if (fresh) { paintStats(); pump(); }
  } catch (e) {
    if (el) el.textContent = gdError(e);
  }
  S.gdBusy = false;
}
async function startDriveSource(folder, silent) {
  const el = $('#gd-state');
  if (!S.gkey) {
    if (el) el.textContent = 'Chưa có khoá đọc Google Drive. Quản trị cần dán khoá ở trang "Các sự kiện" (mục Google Drive), rồi tải lại trang này.';
    return;
  }
  if (S.event.driveSrc !== folder || !silent) {
    // thử đọc trước; đọc được mới ghi nhớ thư mục này cho sự kiện (link sai thì thư mục đang dùng vẫn giữ nguyên)
    if (el) el.textContent = 'Đang đọc thư mục Drive…';
    try { await gdList(folder); } catch (e) { if (el) el.textContent = gdError(e); return; }
    try { await api('drive_src', { e: S.event.code, json: { folder } }); } catch (e) { toast(e.message); return; }
    S.event.driveSrc = folder;
  }
  if (S.gdTimer) clearInterval(S.gdTimer);
  S.gdTimer = setInterval(scanDriveSource, 20000);
  if (el) el.textContent = 'Đang đọc thư mục Drive…';
  scanDriveSource();
}

// ---------- màu ảnh theo máy chụp ----------
const SLIDERS = [
  ['exp', 'Độ sáng', -100, 100], ['con', 'Tương phản', -100, 100], ['hi', 'Vùng sáng', -100, 100], ['sh', 'Vùng tối', -100, 100],
  ['warm', 'Nhiệt độ màu (lạnh ↔ ấm)', -100, 100], ['tint', 'Sắc màu (xanh lá ↔ hồng)', -100, 100], ['sat', 'Độ đậm màu', -100, 100], ['skin', 'Mịn da', 0, 100],
];
const LK = { cam: '*', drafts: new Map(), base: null, baseFor: '', sample: null, raf: 0, fullTimer: 0, fullSeq: 0 };
const looks = () => S.event.settings.looks || {};
const camName = (key) => (key === '*' ? 'Mặc định (máy chưa chỉnh riêng)' : (looks()[key] && looks()[key].name) || (LK.extraNames || {})[key] || [...S.items.values()].map((i) => i.cam).find((c) => c && c.key === key)?.label || (S.serverPhotos.find((p) => p.cam === key) || {}).camName || key);
/** Các máy đã gặp: trong album, trong phiên này, và máy đã lưu bộ chỉnh. */
function cameras() {
  const m = new Map();
  const add = (k, n) => { if (k) m.set(k, (m.get(k) || 0) + n); };
  for (const p of S.serverPhotos) add(p.cam, 1);
  for (const it of S.items.values()) if (it.cam && !S.known.has(it.key)) add(it.cam.key, 1);
  for (const k of Object.keys(looks())) if (k !== '*' && !m.has(k)) m.set(k, 0);
  return m;
}
function noteCamera(it) {
  if (!$('#lk-cam')) return;
  const key = it.cam && it.cam.key;
  if (key && ![...$('#lk-cam').options].some((o) => o.value === key)) paintCams();
}
function paintCams() {
  const sel = $('#lk-cam');
  if (!sel) return;
  const L = looks(), cams = cameras();
  let html = `<option value="*">${esc(camName('*'))}${L['*'] ? ', đã lưu' : ''}</option>`;
  for (const [k, n] of cams) html += `<option value="${esc(k)}">${esc(camName(k))}${L[k] ? ', đã lưu' : ', đang dùng mặc định'}${n ? ` (${num(n)} ảnh)` : ''}</option>`;
  sel.innerHTML = html;
  sel.value = cams.has(LK.cam) || LK.cam === '*' ? LK.cam : '*';
}
const saved = (cam) => (cam === '*' ? lookFor({ ...S.event.settings, looks: { '*': looks()['*'] } }, '') : looks()[cam] ? { ...LOOK0, ...looks()[cam] } : lookFor(S.event.settings, ''));
const draft = () => { if (!LK.drafts.has(LK.cam)) LK.drafts.set(LK.cam, saved(LK.cam)); return LK.drafts.get(LK.cam); };
const same = (a, b) => ['auto', ...SLIDERS.map((x) => x[0])].every((k) => (k === 'auto' ? !!a[k] === !!b[k] : (+a[k] || 0) === (+b[k] || 0)));
function paintLookForm() {
  const d = draft();
  $('#lk-sliders').innerHTML = SLIDERS.map(([k, label, min, max]) => `<label class="set slide"><span>${label}<output id="lk-${k}-v">${d[k] > 0 && min < 0 ? '+' : ''}${d[k]}</output></span><input type="range" id="lk-${k}" min="${min}" max="${max}" step="1" value="${d[k]}"></label>`).join('');
  $('#lk-auto').checked = !!d.auto;
  paintLookState();
}
function paintLookState() {
  const d = draft(), dirty = !same(d, saved(LK.cam)), isSaved = LK.cam === '*' ? !!looks()['*'] : !!looks()[LK.cam];
  $('#lk-save').textContent = LK.cam === '*' ? 'Lưu làm bộ mặc định' : 'Lưu cho máy này';
  $('#lk-undo').disabled = !dirty;
  $('#lk-state').textContent = dirty ? 'Có thay đổi chưa lưu. Ảnh chỉ được chỉnh theo bộ này sau khi bấm lưu.'
    : isSaved ? 'Đã lưu. Ảnh mới của máy này được chỉnh theo bộ này.' : LK.cam === '*' ? 'Đang dùng cài đặt sẵn của trạm.' : 'Máy này chưa có bộ riêng, đang dùng bộ mặc định.';
  const redo = redoItems(), b = $('#lk-redo');
  b.hidden = !redo.length || dirty;
  b.textContent = `Chỉnh lại ${num(redo.length)} ảnh đã xử lý của ${LK.cam === '*' ? 'các máy dùng bộ mặc định' : 'máy này'} trong phiên`;
}
/** Ảnh trong phiên này thuộc bộ đang chọn mà trạm còn giữ ảnh gốc (file trên máy hoặc trên Drive). */
function redoItems() {
  const L = looks();
  return [...S.items.values()].filter((it) => (it.file || it.remote) && it.cam !== undefined && ['done', 'review', 'error'].includes(it.status)
    && (LK.cam === '*' ? !(it.cam && L[it.cam.key]) : it.cam && it.cam.key === LK.cam));
}
async function lookSample() {
  // ảnh mẫu: ảnh chọn tay của bộ này, không thì ảnh gần nhất trong phiên thuộc bộ này
  if (LK.sample && (LK.sample.cam === LK.cam)) return LK.sample;
  const L = looks();
  const it = [...S.items.values()].reverse().find((i) => (i.file || i.remote) && i.cam !== undefined
    && (LK.cam === '*' ? !(i.cam && L[i.cam.key]) : i.cam && i.cam.key === LK.cam));
  if (!it) return null;
  const file = it.file || (await gdDownload(it));
  return { cam: LK.cam, file, id: it.key };
}
async function loadLookBase() {
  if (LK.loading) return;
  LK.loading = true;
  try { await loadLookBase2(); } finally { LK.loading = false; }
}
async function loadLookBase2() {
  const cv = $('#lk-canvas'), empty = $('#lk-empty');
  if (!cv) return;
  let smp = null;
  try { smp = await lookSample(); } catch (e) { smp = null; }
  if (!smp) { LK.base = null; LK.baseFor = ''; cv.hidden = true; empty.hidden = false; $('#lk-hold').disabled = true; return; }
  if (LK.baseFor === smp.id && LK.base) { drawLook(); return; }
  const bmp = await createImageBitmap(smp.file, { imageOrientation: 'from-image' });
  const sc = Math.min(1, 1100 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close && bmp.close();
  LK.base = c; LK.baseFor = smp.id; LK.sampleFile = smp.file;
  cv.hidden = false; empty.hidden = true; $('#lk-hold').disabled = false;
  drawLook(); fullLook();
}
function drawLook() {
  if (!LK.base) return;
  cancelAnimationFrame(LK.raf);
  LK.raf = requestAnimationFrame(() => renderLook(LK.base, $('#lk-canvas'), draft()));
}
/** Mịn da cần dò khuôn mặt nên chỉ chạy khi thả tay khỏi thanh kéo. */
function fullLook() {
  clearTimeout(LK.fullTimer);
  if (!LK.base || !LK.sampleFile || draft().skin <= 0 || face.state !== 'ready') return;
  const seq = ++LK.fullSeq;
  LK.fullTimer = setTimeout(async () => {
    try {
      const r = await processImage(LK.sampleFile, { ...S.event.settings, look: draft(), edge: 1100, blur: 0, eyes: false, faces: false }, {}, 0);
      if (seq !== LK.fullSeq) return;
      const bmp = await createImageBitmap(r.blob), cv = $('#lk-canvas');
      cv.width = bmp.width; cv.height = bmp.height; cv.getContext('2d').drawImage(bmp, 0, 0);
    } catch (e) { /* giữ bản xem nhanh */ }
  }, 350);
}
function initLooks() {
  LK.cam = '*'; LK.drafts = new Map(); LK.base = null; LK.baseFor = ''; LK.sample = null; LK.extraNames = {}; LK.loading = false;
  paintCams(); paintLookForm(); loadLookBase();
  $('#lk-cam').addEventListener('change', (e) => { LK.cam = e.target.value; LK.fullSeq++; paintLookForm(); loadLookBase(); });
  $('#lk-sliders').addEventListener('input', (e) => {
    const k = e.target.id.slice(3);
    draft()[k] = +e.target.value;
    $(`#lk-${k}-v`).textContent = `${+e.target.value > 0 && k !== 'skin' ? '+' : ''}${e.target.value}`;
    LK.fullSeq++; drawLook(); paintLookState();
  });
  $('#lk-sliders').addEventListener('change', fullLook);
  $('#lk-sliders').addEventListener('dblclick', (e) => { // bấm đúp vào thanh kéo để đưa về 0
    if (e.target.type !== 'range') return;
    const k = e.target.id.slice(3); draft()[k] = k === 'skin' ? LOOK0.skin : 0; paintLookForm(); drawLook(); fullLook();
  });
  $('#lk-auto').addEventListener('change', (e) => { draft().auto = e.target.checked; LK.fullSeq++; drawLook(); fullLook(); paintLookState(); });
  $('#lk-zero').addEventListener('click', () => { LK.drafts.set(LK.cam, { ...LOOK0, skin: draft().skin, auto: draft().auto }); paintLookForm(); drawLook(); fullLook(); });
  $('#lk-undo').addEventListener('click', () => { LK.drafts.delete(LK.cam); paintLookForm(); drawLook(); fullLook(); });
  $('#lk-save').addEventListener('click', async () => {
    const d = draft(), all = { ...looks(), [LK.cam]: { ...d, name: LK.cam === '*' ? '' : camName(LK.cam) } };
    const next = { ...S.event.settings, looks: all };
    try {
      const r = await api('settings', { e: S.event.code, json: { settings: next } });
      S.event.settings = (r && r.settings) || next;
      LK.drafts.delete(LK.cam);
      toast(LK.cam === '*' ? 'Đã lưu bộ mặc định. Ảnh mới của các máy chưa chỉnh riêng dùng bộ này.' : `Đã lưu bộ chỉnh cho ${camName(LK.cam)}. Ảnh mới của máy này dùng bộ này.`, 5000);
      paintCams(); paintLookState();
    } catch (e) { toast(`Chưa lưu được: ${e.message}`); }
  });
  $('#lk-redo').addEventListener('click', (e) => confirmClick(e.currentTarget, 'Bấm lần nữa để chỉnh lại', () => {
    const list = redoItems();
    for (const it of list) {
      it.replace = S.known.has(it.key);
      it.status = 'queued'; it.result = null; it.error = ''; it.retry = null;
      S.queue.push(it); paintItem(it);
    }
    toast(`Đang chỉnh lại ${num(list.length)} ảnh. Ảnh trong album được thay bằng bản mới khi xong.`, 5000);
    paintStats(); paintLookState(); pump();
  }));
  $('#lk-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const cam = await readCamera(f);
    const key = cam ? cam.key : '*';
    if (cam && !looks()[key] && ![...$('#lk-cam').options].some((o) => o.value === key)) {
      // máy mới: cho vào danh sách để chỉnh riêng
      const o = document.createElement('option'); o.value = key; o.textContent = `${cam.label}, đang dùng mặc định`; $('#lk-cam').appendChild(o);
      LK.extraNames = { ...(LK.extraNames || {}), [key]: cam.label };
    }
    if (!cam) toast('Ảnh này không ghi tên máy chụp, nên dùng làm mẫu cho bộ mặc định.', 5000);
    LK.cam = key; $('#lk-cam').value = key;
    LK.sample = { cam: key, file: f, id: `pick|${f.name}|${f.size}|${f.lastModified}` };
    paintLookForm(); loadLookBase();
  });
  const hold = $('#lk-hold'), show = (orig) => { if (!LK.base) return; if (orig) renderLook(LK.base, $('#lk-canvas'), { ...LOOK0, auto: false, skin: 0 }); else { drawLook(); fullLook(); } };
  hold.addEventListener('pointerdown', () => show(true));
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) hold.addEventListener(ev, () => show(false));
  hold.addEventListener('keydown', (e) => (e.key === ' ' || e.key === 'Enter') && show(true));
  hold.addEventListener('keyup', () => show(false));
}

// ---------- hàng chờ xử lý & tải lên ----------
// Chờ bằng Web Worker: Chrome hãm setTimeout của tab nền (tối đa 1 lần/phút), worker thì không.
const SLEEPW = (() => { try { const w = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data[0]),e.data[1])'], { type: 'text/javascript' }))); const m = new Map(); let n = 0; w.onmessage = (e) => { const f = m.get(e.data); m.delete(e.data); if (f) f(); }; return (ms) => new Promise((r) => { const id = ++n; m.set(id, r); w.postMessage([id, ms]); }); } catch (e) { return null; } })();
const sleepW = (ms) => (SLEEPW ? SLEEPW(ms) : new Promise((r) => setTimeout(r, ms)));
const busy = () => S.working || S.queue.length > 0 || S.upActive > 0 || S.upQueue.length > 0;
// Giữ màn hình sáng khi còn ảnh trong hàng chờ: điện thoại khoá màn hình là trình duyệt dừng xử lý.
const wake = { lock: null };
async function keepAwake() {
  try {
    if (busy() && !wake.lock && navigator.wakeLock && document.visibilityState === 'visible') {
      wake.lock = await navigator.wakeLock.request('screen');
      wake.lock.addEventListener('release', () => { wake.lock = null; });
    } else if (!busy() && wake.lock) { await wake.lock.release(); wake.lock = null; }
  } catch (e) { wake.lock = null; }
}
// Trang quay lại (mở khoá máy, quay lại tab): chạy tiếp hàng chờ; ảnh kẹt quá 3 phút thì đưa về hàng chờ.
function resumeQueue() {
  if (S.working && S.workingSince && Date.now() - S.workingSince > 180000 && S.workingItem) {
    const it = S.workingItem; S.working = false; S.workingItem = null;
    if (it.status === 'working') {
      it.hangs = (it.hangs || 0) + 1;
      if (it.hangs >= 2) { it.status = 'error'; it.error = 'Ảnh này xử lý quá lâu, đã bỏ qua.'; it.retry = 'process'; it.tries = 9; }
      else { it.status = 'queued'; S.queue.push(it); }
      paintItem(it);
    }
  }
  if (!(S.gdPauseUntil && Date.now() < S.gdPauseUntil)) for (const it of S.items.values()) if (it.status === 'error' && it.remote && it.retry === 'process' && (it.tries || 0) < 3) { it.tries = (it.tries || 0) + 1; it.status = 'queued'; it.error = ''; S.queue.push(it); paintItem(it); }
  pump(); pumpUpload(); keepAwake();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') resumeQueue(); });
setInterval(() => { if (document.visibilityState === 'visible') resumeQueue(); }, 60000);
function maxBytes() {
  const lim = S.status.limit || 0;
  return lim ? Math.max(300000, Math.min(6 * 1048576, Math.floor(lim * 0.85) - 200000)) : 6 * 1048576;
}
async function pump() {
  if (S.working) return;
  // ảnh đã nằm trên máy thì xử lý trước, không phải chờ Google Drive
  let li = S.queue.findIndex((x) => x.file && !x.remote);
  if (li < 0 && S.gdPauseUntil && Date.now() < S.gdPauseUntil) { clearTimeout(S.gdPauseT); S.gdPauseT = setTimeout(pump, S.gdPauseUntil - Date.now() + 500); return; }
  const it = li >= 0 ? S.queue.splice(li, 1)[0] : S.queue.shift();
  if (!it) return;
  S.working = true; S.workingSince = Date.now(); S.workingItem = it;
  keepAwake();
  const code = S.event && S.event.code;
  it.status = 'working';
  paintItem(it);
  try {
    // chờ bộ nhận diện tải xong (hoặc báo lỗi) rồi mới xử lý, để ảnh đầu tiên cũng được lọc và mịn da
    if (face.state === 'idle' || face.state === 'loading') { await loadFaceModel(); paintFace(); }
    if (S.event && S.event.settings.faces && faceId.state !== 'ready' && faceId.state !== 'failed') { await loadFaceId(); paintFace(); }
    if (!S.event || S.event.code !== code) return;
    if (!it.file && it.remote) {
      // ảnh nằm trên Google Drive: tải về ngay trước khi xử lý, giãn nhịp để Google không chặn
      const gap = (S.event.settings.link ? 400 : 2500) - (Date.now() - (S.gdLast || 0));
      if (gap > 0) await sleepW(gap);
      S.gdLast = Date.now();
      try { it.file = await gdDownload(it); S.gdFails = 0; }
      catch (e) {
        if (/Failed to fetch|NetworkError|Load failed|quá lâu|mã 429|mã 403/.test(e.message || '')) {
          S.gdFails = (S.gdFails || 0) + 1;
          const mins = Math.min(15, 2 * S.gdFails);
          S.gdPauseUntil = Date.now() + mins * 60000;
          it.status = 'queued'; S.queue.unshift(it); paintItem(it);
          const el = $('#gd-state');
          if (el) el.textContent = `Google Drive đang tạm chặn tải ảnh (tải nhiều quá nhanh). Trạm nghỉ ${mins} phút rồi tự chạy tiếp, không cần làm gì. Đừng mở trạm này ở máy khác cùng lúc.`;
          return;
        }
        throw e;
      }
    }
    if (it.cam === undefined) { it.cam = await readCamera(it.file); noteCamera(it); if (!LK.base) loadLookBase(); }
    const look = lookFor(S.event.settings, it.cam && it.cam.key);
    // ảnh Drive đã chỉnh sẵn: chỉ làm ảnh nhỏ và đặc trưng khuôn mặt, album mở ảnh gốc thẳng từ Drive
    const linkOnly = !!(it.remote && S.event.settings.link);
    const res = linkOnly
      ? await processImage(it.file, { ...S.event.settings, raw: true, edge: 2400, look }, {}, 0)
      : await processImage(it.file, { ...S.event.settings, look }, { logo: S.logo, frameL: S.frameL, frameP: S.frameP }, maxBytes());
    it.linkGid = linkOnly ? it.remote.id : '';
    if (!S.event || S.event.code !== code) return;
    if (it.remote) it.file = null; // ảnh gốc vẫn nằm trên Drive, không giữ trong bộ nhớ
    it.result = res;
    if (it.thumbUrl) URL.revokeObjectURL(it.thumbUrl);
    it.thumbUrl = URL.createObjectURL(res.thumb);
    if (res.flags.length) it.status = 'review';
    else enqueueUpload(it);
  } catch (e) {
    it.status = 'error';
    it.error = e.message || String(e);
    it.retry = 'process';
  } finally {
    if (S.workingItem === it) { S.working = false; S.workingItem = null; }
  }
  paintItem(it);
  paintStats();
  keepAwake();
  pump();
}
function enqueueUpload(it) {
  it.status = 'uploading';
  S.upQueue.push(it);
  pumpUpload();
}
async function pumpUpload() {
  while (S.upActive < 2 && S.upQueue.length) {
    const it = S.upQueue.shift();
    S.upActive++;
    uploadOne(it).finally(() => { S.upActive--; paintItem(it); paintStats(); pumpUpload(); });
  }
}
async function uploadOne(it) {
  const code = S.event.code;
  for (let attempt = 0; ; attempt++) {
    const fd = new FormData();
    if (!it.linkGid) fd.append('photo', it.result.blob, 'p.jpg');
    fd.append('thumb', it.result.thumb, 't.jpg');
    fd.append('meta', JSON.stringify({ gid: it.linkGid || '', w: it.result.w, h: it.result.h, src: it.key, name: it.name, shot: it.shot, flags: it.result.flags, fd: it.result.fd || [],
      cam: it.cam ? it.cam.key : '', camName: it.cam ? it.cam.label : '', replace: !!it.replace }));
    try {
      const r = await api('upload', { e: code, form: fd });
      it.id = r.id;
      it.status = 'done';
      S.known.add(it.key); if (S.knownNames) S.knownNames.add(it.name);
      if (r.replaced) S.serverPhotos = S.serverPhotos.filter((x) => x.id !== r.replaced);
      it.replace = false;
      if (!r.dup) S.serverPhotos.push({ id: r.id, w: it.result.w, h: it.result.h, shot: it.shot, name: it.name, flags: it.result.flags, hidden: false, src: it.key, cam: it.cam ? it.cam.key : '', camName: it.cam ? it.cam.label : '', ...(it.linkGid ? { gid: it.linkGid, g: it.linkGid } : {}) });
      if (it.remote) it.file = null; // ảnh gốc vẫn nằm trên Drive, không giữ trong bộ nhớ
      if (S.event.drive && drive.state !== 'off' && !it.linkGid) queueDrive(r.id);
      paintDrive();
      it.result.blob = null;
      return;
    } catch (e) {
      const temporary = !e.status || (e.status >= 500 && e.status !== 507); // 507 = hết dung lượng cho phép, thử lại ngay cũng vô ích
      if (temporary && attempt < 4) {
        it.note = 'Mạng chập chờn, đang thử lại…';
        paintItem(it);
        await new Promise((r) => setTimeout(r, [3000, 8000, 20000, 40000][attempt]));
        it.note = '';
        continue;
      }
      it.status = 'error';
      it.error = e.message;
      it.retry = 'upload';
      return;
    }
  }
}
// ---------- Google Drive: chép thêm một bản của mỗi ảnh để lưu lâu dài ----------
function paintDrive() {
  const box = $('#drive-box');
  if (!box || !S.event) return;
  const total = S.serverPhotos.length, done = S.serverPhotos.filter((p) => p.g).length;
  const link = S.event.drive && S.event.drive.link ? `<a class="btn small" href="${esc(S.event.drive.link)}" target="_blank" rel="noopener">Mở thư mục Drive</a>` : '';
  const btn = (label) => `<button class="btn small primary" id="drive-on">${label}</button>`;
  let html;
  if (drive.state === 'on') {
    html = `<p class="note"><span class="dot ok"></span>Đang chép lên Drive của ${esc(GOOGLE_ACCOUNT)}: ${num(done)}/${num(total)} ảnh${S.driveFail ? `, ${num(S.driveFail)} ảnh lỗi sẽ được chép lại khi nối lại` : ''}.</p><div class="row" style="margin-top:10px">${link}</div>`;
  } else if (drive.state === 'connecting') {
    html = '<p class="note">Đang chờ cấp quyền trong cửa sổ Google…</p>';
  } else if (drive.state === 'expired') {
    html = `<p class="note" style="color:var(--orange)"><span class="dot bad"></span>Google yêu cầu nối lại sau mỗi giờ. Đã chép ${num(done)}/${num(total)} ảnh. Bấm nút dưới, hoặc bấm bất kỳ đâu trên trang, để chép tiếp.</p><div class="row" style="margin-top:10px">${btn('Nối lại Google Drive')}${link}</div>`;
  } else {
    html = `<p class="note">${drive.state === 'failed' ? `<span class="dot bad"></span>Chưa nối được: ${esc(drive.error)} ` : ''}Chép thêm một bản của mỗi ảnh vào Google Drive của ${esc(GOOGLE_ACCOUNT)} để lưu lâu dài. Máy này cần đang đăng nhập tài khoản Google đó.${total ? ` Đã chép ${num(done)}/${num(total)} ảnh.` : ''}</p><div class="row" style="margin-top:10px">${btn('Kết nối Google Drive')}${link}</div>`;
  }
  box.innerHTML = html;
  if ($('#drive-on')) $('#drive-on').addEventListener('click', connectDrive);
}
async function connectDrive() {
  if (drive.state === 'connecting' || !S.event) return;
  const asked = connect();
  paintDrive();
  if ((await asked) && S.event) {
    try {
      let d = S.event.drive;
      if (!d || !d.folder || !(await folderAlive(d.folder))) {
        const root = await ensureFolder('Sense AI Photo');
        const f = await ensureFolder(`${S.event.date} ${S.event.name}`, root.id);
        d = { folder: f.id, link: f.webViewLink || `https://drive.google.com/drive/folders/${f.id}` };
        await api('drive_set', { e: S.event.code, json: d });
        S.event.drive = d;
      }
      S.driveFail = 0;
      for (const ph of S.serverPhotos) if (!ph.g) queueDrive(ph.id);
    } catch (e) {
      if (!e.expired) { drive.state = 'failed'; drive.error = e.message; }
    }
  }
  paintDrive();
}
function queueDrive(id) {
  if (!S.driveQ.includes(id)) S.driveQ.push(id);
  pumpDrive();
}
function pumpDrive() {
  while (S.driveActive < 2 && S.driveQ.length && drive.state === 'on' && S.event && S.event.drive) {
    const id = S.driveQ.shift(), code = S.event.code, folder = S.event.drive.folder;
    const ph = S.serverPhotos.find((x) => x.id === id);
    if (!ph || ph.g) continue;
    S.driveActive++;
    (async () => {
      try {
        const r = await fetch(dataUrl(`f/${id}.jpg`));
        if (!r.ok) throw new Error('Không đọc được ảnh trên hosting.');
        const blob = await r.blob(), name = `${String(ph.name || id).replace(/\.[^.]+$/, '')}.jpg`;
        let res = null;
        for (let attempt = 0; !res; attempt++) {
          try { res = await uploadFile(name, blob, folder); } catch (e) {
            if (e.expired || attempt >= 2) throw e;
            await new Promise((ok) => setTimeout(ok, [2000, 6000][attempt]));
          }
        }
        await api('photo_update', { e: code, json: { id, g: res.id } });
        ph.g = res.id;
      } catch (e) {
        if (e.expired) S.driveQ.unshift(id); else S.driveFail++;
      }
      S.driveActive--;
      paintDrive();
      pumpDrive();
    })();
  }
}
// phiên Google chỉ sống khoảng một giờ: hết hạn thì lần bấm kế tiếp trên trang sẽ xin nối lại
setInterval(() => { if (drive.state === 'on' && !tokenValid()) { drive.state = 'expired'; paintDrive(); } }, 30000);
document.addEventListener('pointerdown', (e) => {
  if (drive.state === 'expired' && S.event && !(e.target.closest && e.target.closest('#drive-on'))) connectDrive();
}, true);

function saveRejected() {
  ls.set(`sp.rej.${S.event.code}`, JSON.stringify([...S.rejected].slice(-3000)));
}

// ---------- hiển thị ----------
const REASON = { blur: 'ảnh mờ', eyes: 'có người nhắm mắt' };
function statusText(it) {
  switch (it.status) {
    case 'queued': return ['', 'Đang chờ'];
    case 'working': return ['', 'Đang chỉnh…'];
    case 'uploading': return ['', it.note || 'Đang tải lên…'];
    case 'done': return ['done', 'Đã lên album'];
    case 'review': return ['review', `Cần xem lại: ${it.result.flags.map((f) => REASON[f]).join(', ')}`];
    case 'rejected': return ['', 'Đã bỏ, không lên album'];
    default: return ['error', `Lỗi: ${it.error}`];
  }
}
function paintItem(it, isNew) {
  const box = $('#items');
  if (!box) return;
  let el = it.el;
  if (!el) {
    el = it.el = document.createElement('div');
    el.className = 'item';
    el.dataset.key = it.key;
    el.innerHTML = '<button class="pic" aria-label="Xem ảnh"></button><div class="cap"><div class="name"></div><div class="st"></div><div class="acts"></div></div>';
    el.querySelector('.name').textContent = it.name;
  }
  if (isNew) box.prepend(el);
  const pic = el.querySelector('.pic');
  if (it.thumbUrl && pic.dataset.u !== it.thumbUrl) { pic.dataset.u = it.thumbUrl; pic.innerHTML = `<img src="${it.thumbUrl}" alt="">`; }
  else if (!it.thumbUrl && !pic.textContent) pic.textContent = 'Chưa xử lý';
  const [cls, text] = statusText(it), st = el.querySelector('.st');
  st.className = `st ${cls}`;
  st.textContent = text;
  let acts = '';
  if (it.status === 'review') acts = '<button class="btn small primary" data-act="publish">Vẫn đăng</button><button class="btn small" data-act="reject">Bỏ ảnh này</button>';
  else if (it.status === 'rejected' && it.result && it.result.blob) acts = '<button class="btn small" data-act="publish">Đăng lại</button>';
  else if (it.status === 'error') acts = '<button class="btn small" data-act="retry">Thử lại</button>';
  const a = el.querySelector('.acts');
  if (a.dataset.k !== acts) { a.dataset.k = acts; a.innerHTML = acts; }
  el.classList.toggle('dim', it.status === 'rejected');
  el.dataset.status = it.status;
  applyFilter(el);
}
function applyFilter(el) {
  el.hidden = S.tab === 'review' && el.dataset.status !== 'review';
}
function paintStats() {
  if ($('#lk-redo') && S.event) { clearTimeout(LK.stTimer); LK.stTimer = setTimeout(() => { if ($('#lk-redo')) { paintCams(); paintLookState(); } }, 400); }
  if (!$('#n-in')) return;
  const c = { queued: 0, working: 0, uploading: 0, done: 0, review: 0, rejected: 0, error: 0 };
  for (const it of S.items.values()) c[it.status]++;
  const sessionDone = c.done;
  const base = Math.max(0, S.serverPhotos.length - sessionDone);
  const received = base + S.items.size;
  const processed = base + c.done + c.uploading + c.review + c.rejected;
  const waiting = c.queued + c.working;
  $('#n-in').textContent = num(received);
  $('#n-proc').textContent = num(processed);
  $('#n-up').textContent = num(S.serverPhotos.length);
  $('#n-rev').textContent = num(c.review);
  $('#t-rev').textContent = c.review ? `(${c.review})` : '';
  $('#t-alb').textContent = S.serverPhotos.length ? `(${num(S.serverPhotos.length)})` : '';
  const pct = received ? ((received - waiting) / received) * 100 : 0;
  $('#fill').style.width = `${pct}%`;
  $('#pct').textContent = received ? `${pct.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}% đã xử lý` : 'Chưa có ảnh nào';
  $('#waiting').textContent = [waiting ? `${num(waiting)} ảnh đang chờ xử lý` : '', c.uploading ? `${num(c.uploading)} ảnh đang tải lên` : '', c.error ? `${num(c.error)} ảnh lỗi` : ''].filter(Boolean).join(', ');
  paintBlank();
}
function paintBlank() {
  const b = $('#blank');
  if (!b) return;
  let msg = '';
  if (S.tab === 'all' && !S.items.size) msg = CAN_WATCH ? 'Chưa có ảnh trong phiên này. Chọn thư mục ảnh, bấm "Thêm ảnh lẻ" hoặc kéo ảnh thả vào đây.' : 'Chưa có ảnh trong phiên này. Bấm "Chọn ảnh từ máy" ở trên để bắt đầu.';
  else if (S.tab === 'review' && ![...S.items.values()].some((i) => i.status === 'review')) msg = 'Không có ảnh nào cần xem lại.';
  else if (S.tab === 'album' && !S.serverPhotos.length) msg = 'Album chưa có ảnh.';
  b.hidden = !msg;
  b.textContent = msg;
}
function setTab(tab) {
  S.tab = tab;
  app.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  $('#items').hidden = tab === 'album';
  $('#album-items').hidden = tab !== 'album';
  if (tab === 'album') renderAlbum();
  else $('#items').querySelectorAll('.item').forEach(applyFilter);
  paintBlank();
}
function renderAlbum() {
  const list = S.serverPhotos.slice().sort((a, b) => b.shot - a.shot).slice(0, 400);
  $('#album-items').innerHTML = list.map((p) => `<div class="item${p.hidden ? ' dim' : ''}" data-id="${p.id}">
      <button class="pic" aria-label="Xem ảnh"><img src="${dataUrl(`t/${p.id}.jpg`)}" alt="" loading="lazy"></button>
      <div class="cap"><div class="name">${esc(p.name || p.id)}</div><div class="st${p.hidden ? '' : ' done'}">${p.hidden ? 'Đang ẩn với khách' : 'Khách đang thấy'}</div>
      <div class="acts"><button class="btn small" data-act="hide">${p.hidden ? 'Hiện lại' : 'Ẩn'}</button><button class="btn small danger" data-act="del">Xoá</button></div></div></div>`).join('')
    + (S.serverPhotos.length > 400 ? `<p class="note">Đang hiện 400 ảnh mới nhất trong ${num(S.serverPhotos.length)} ảnh.</p>` : '');
}
function onItemClick(e) {
  const el = e.target.closest('.item');
  if (!el) return;
  const it = S.items.get(el.dataset.key), act = e.target.closest('[data-act]');
  if (!it) return;
  if (!act) { if (e.target.closest('.pic')) openCompare(it); return; }
  if (act.dataset.act === 'publish') {
    S.rejected.delete(it.key); saveRejected();
    enqueueUpload(it);
  } else if (act.dataset.act === 'reject') {
    it.status = 'rejected';
    S.rejected.add(it.key); saveRejected();
  } else if (act.dataset.act === 'retry') {
    if (it.retry === 'upload' && it.result && it.result.blob) enqueueUpload(it);
    else { it.status = 'queued'; S.queue.push(it); pump(); }
  }
  paintItem(it);
  paintStats();
}
async function onAlbumClick(e) {
  const el = e.target.closest('.item');
  if (!el) return;
  const p = S.serverPhotos.find((x) => x.id === el.dataset.id), act = e.target.closest('[data-act]');
  if (!p) return;
  if (!act) { if (e.target.closest('.pic')) openCompare({ name: p.name, serverId: p.id }); return; }
  const code = S.event.code;
  if (act.dataset.act === 'hide') {
    try {
      await api('photo_update', { e: code, json: { e: code, id: p.id, hidden: !p.hidden } });
      p.hidden = !p.hidden;
      renderAlbum();
    } catch (err) { toast(err.message); }
  } else if (act.dataset.act === 'del') {
    confirmClick(act, 'Bấm lần nữa để xoá', async () => {
      try {
        await api('photo_delete', { e: code, json: { e: code, id: p.id } });
        S.serverPhotos = S.serverPhotos.filter((x) => x.id !== p.id);
        if (p.src) S.known.delete(p.src);
        renderAlbum();
        paintStats();
      } catch (err) { toast(err.message); }
    });
  }
}
function openCompare(it) {
  let after = null, made = false;
  const sp = (it.serverId || it.id) && S.serverPhotos.find((x) => x.id === (it.serverId || it.id));
  if (sp && sp.gid) after = `https://lh3.googleusercontent.com/d/${sp.gid}=w2400`;
  else if (it.serverId || it.id) after = dataUrl(`f/${it.serverId || it.id}.jpg`);
  else if (it.result && it.result.blob) { after = URL.createObjectURL(it.result.blob); made = true; }
  if (!after) return;
  const before = it.file ? URL.createObjectURL(it.file) : null;
  const info = it.result ? it.result.info : null;
  const m = document.createElement('div');
  m.className = 'modal';
  m.setAttribute('role', 'dialog');
  m.setAttribute('aria-label', 'Xem ảnh đã chỉnh');
  m.innerHTML = `<div class="view"><img src="${after}" alt="Ảnh đã chỉnh"></div>
    <div class="bar">${before ? '<button class="btn" id="hold">Giữ để xem ảnh gốc</button>' : ''}<button class="btn primary" id="close">Đóng</button></div>
    ${info ? `<p class="note" style="text-align:center">${esc(it.name)}: ${info.faces} khuôn mặt, độ nét ${info.sharp} (${info.sharpKind === 'face' ? 'đo trên mặt' : 'đo toàn cảnh'}), xử lý ${(info.ms / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} giây</p>` : ''}`;
  document.body.appendChild(m);
  const img = m.querySelector('img');
  const close = () => { m.remove(); if (made) URL.revokeObjectURL(after); if (before) URL.revokeObjectURL(before); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => e.key === 'Escape' && close();
  document.addEventListener('keydown', onKey);
  m.querySelector('#close').addEventListener('click', close);
  m.querySelector('#close').focus();
  const hold = m.querySelector('#hold');
  if (hold) {
    const show = (orig) => { img.src = orig ? before : after; };
    hold.addEventListener('pointerdown', () => show(true));
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) hold.addEventListener(ev, () => show(false));
    hold.addEventListener('keydown', (e) => (e.key === ' ' || e.key === 'Enter') && show(true));
    hold.addEventListener('keyup', () => show(false));
  }
}

window.addEventListener('beforeunload', (e) => { if (S.event && busy()) { e.preventDefault(); e.returnValue = ''; } });

// ---------- tự cập nhật: trang đang mở sẵn (nhất là trên điện thoại) không tự có bản mới nếu không tải lại ----------
/** Trạm đang rảnh: tải lại không làm mất việc gì đang dở. */
function atRest() {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '');
  return !busy() && !S.dir && !typing && S.driveActive === 0 && S.driveQ.length === 0 && !document.querySelector('.modal')
    && ![...S.items.values()].some((i) => i.status === 'review' || i.status === 'error');
}
async function checkVersion(mayReload) {
  if (!S.status || !S.status.version || document.hidden || document.querySelector('.update')) return;
  let v;
  try { v = (await api('status')).version; } catch (e) { return; }
  if (!v || v === S.status.version) return;
  if (mayReload && atRest()) { location.reload(); return; }
  const bar = document.createElement('div');
  bar.className = 'update';
  bar.setAttribute('role', 'status');
  bar.innerHTML = '<span>Trạm vừa có bản mới.</span><button class="btn small primary">Tải lại để cập nhật</button>';
  bar.querySelector('button').addEventListener('click', () => location.reload());
  document.body.appendChild(bar);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(true); });
window.addEventListener('pageshow', (e) => { if (e.persisted) checkVersion(true); });
setInterval(() => checkVersion(false), 5 * 60 * 1000);

// ---------- khởi động ----------
(async function boot() {
  try {
    S.status = await api('status');
  } catch (e) {
    app.innerHTML = `<div class="card narrow"><h1>Chưa kết nối được máy chủ</h1><p>${esc(e.message)} Kiểm tra mạng rồi tải lại trang.</p></div>`;
    return;
  }
  S.pretty = await probePretty();
  if (!S.status.writable) {
    app.innerHTML = '<div class="card narrow"><h1>Hosting chưa cho ghi dữ liệu</h1><p>Thư mục photo trên hosting cần quyền ghi để lưu ảnh. Hãy báo người quản lý hosting cấp quyền ghi cho thư mục này.</p></div>';
    return;
  }
  const q = new URLSearchParams(location.search), code = (q.get('e') || '').toLowerCase();
  const hk = /[#&]k=([a-f0-9]{32})/.exec(location.hash);
  if (code && hk) { ls.set(`sp.key.${code}`, hk[1]); history.replaceState(null, '', `./?e=${code}`); }
  if (/^[a-z0-9]{8}$/.test(code) && (S.status.admin || ls.get(`sp.key.${code}`))) return openEvent(code);
  if (!S.status.setup) return viewSetup();
  if (!S.status.admin) return viewLogin(code ? 'Cần đăng nhập, hoặc mở bằng đường dẫn trạm của sự kiện.' : '');
  viewEvents();
})();
