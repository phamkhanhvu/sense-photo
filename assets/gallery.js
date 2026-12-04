// Album cho khách: quét QR → xem ảnh → lưu về máy. Tự cập nhật khi có ảnh mới.
const app = document.getElementById('app');
// Gốc của ứng dụng (…/photo/), tính từ vị trí file này để đường dẫn đẹp /photo/<ten-su-kien> vẫn tải đúng dữ liệu.
const ROOT = new URL('../', import.meta.url).href;
const q = new URLSearchParams(location.search);
let code = (q.get('e') || '').toLowerCase();   // đường dẫn cũ: ?e=<mã>
let slug = (q.get('s') || '').toLowerCase();   // dự phòng: ?s=<ten-su-kien>
if (!code && !slug) {
  const here = location.href.split(/[?#]/)[0];
  const rel = here.startsWith(ROOT) ? decodeURIComponent(here.slice(ROOT.length)).replace(/\/+$/, '').toLowerCase() : '';
  if (rel && rel !== 'index.html') slug = rel;
}
const okCode = /^[a-z0-9]{8}$/.test(code), okSlug = /^[a-z0-9][a-z0-9-]{0,60}$/.test(slug);
const src = okCode ? `${ROOT}data/e/${code}/album.json` : `${ROOT}data/s/${slug}.json`;
let base = `${ROOT}data/e/${code}/`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAGE = 60;

let album = null;      // dữ liệu album.json
let photos = [];       // đang hiển thị, mới nhất trước
let pending = [];      // ảnh mới chưa chèn (khi khách đang cuộn xem)
let shown = 0;
let viewing = -1;
let ready = { id: null, file: null };

function fmtDate(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}
function sorted(list) {
  return list.map(([id, w, h, shot]) => ({ id, w, h, shot })).sort((a, b) => b.shot - a.shot || (a.id < b.id ? 1 : -1));
}
async function load() {
  const r = await fetch(src, { cache: 'no-cache' });
  if (!r.ok) throw new Error(String(r.status));
  const j = await r.json();
  if (j.code) { code = j.code; base = `${ROOT}data/e/${code}/`; }
  return j;
}

function message(title, text) {
  app.innerHTML = `<section class="empty"><h1>${esc(title)}</h1><p>${esc(text)}</p></section>
    <footer class="album-foot"><p>Ảnh sự kiện do <a href="https://www.sensegroup.vn">Sense Group</a> thực hiện.</p></footer>`;
}

function render() {
  document.title = `${album.name} | Ảnh sự kiện`;
  const date = fmtDate(album.date);
  app.innerHTML = `
    <header class="album-head">
      ${album.logo ? `<img class="logo" src="${base}logo.png?v=${album.logo}" alt="">` : ''}
      <h1>${esc(album.name)}</h1>
      <p class="meta"><span id="count"></span>${date ? `, ngày ${date}` : ''}</p>
      <p class="hint">Chạm vào ảnh để xem lớn và lưu về máy. Ảnh mới sẽ tự hiện lên.</p>
    </header>
    <section class="grid" id="grid" aria-label="Ảnh sự kiện"></section>
    <div id="more"></div>
    <footer class="album-foot">
      <p>Ảnh sự kiện do <a href="https://www.sensegroup.vn">Sense Group</a> thực hiện.</p>
      <p>Bạn muốn gỡ ảnh có mình? Báo nhân viên Sense tại sự kiện, ảnh sẽ được ẩn ngay.</p>
    </footer>`;
  shown = 0;
  document.getElementById('grid').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-id]');
    if (b) openViewer(photos.findIndex((p) => p.id === b.dataset.id));
  });
  new IntersectionObserver((en) => en[0].isIntersecting && showMore(), { rootMargin: '600px' }).observe(document.getElementById('more'));
  showMore();
  updateCount();
}
function tile(p, fresh) {
  return `<button data-id="${p.id}"${fresh ? ' class="fresh"' : ''} aria-label="Xem ảnh"><img src="${base}t/${p.id}.jpg" alt="" loading="lazy" decoding="async"></button>`;
}
function showMore() {
  if (!album || shown >= photos.length) return;
  const next = photos.slice(shown, shown + PAGE);
  document.getElementById('grid').insertAdjacentHTML('beforeend', next.map((p) => tile(p)).join(''));
  shown += next.length;
}
function updateCount() {
  const el = document.getElementById('count');
  if (!el) return;
  el.textContent = photos.length ? `${photos.length} ảnh` : 'Chưa có ảnh nào';
  if (!photos.length && !document.getElementById('wait')) {
    document.getElementById('grid').insertAdjacentHTML('afterend', '<p class="empty muted" id="wait">Ảnh đang được chụp và xử lý. Bạn cứ để trang này mở, ảnh sẽ tự hiện lên.</p>');
  } else if (photos.length) {
    const w = document.getElementById('wait');
    if (w) w.remove();
  }
}

// ---------- cập nhật ảnh mới ----------
function insertPending() {
  if (!pending.length) return;
  photos = pending.concat(photos);
  document.getElementById('grid').insertAdjacentHTML('afterbegin', pending.map((p) => tile(p, true)).join(''));
  shown += pending.length;
  pending = [];
  const pill = document.getElementById('pill');
  if (pill) pill.remove();
  updateCount();
}
function showPill() {
  let pill = document.getElementById('pill');
  if (!pill) {
    pill = document.createElement('button');
    pill.id = 'pill';
    pill.className = 'new-pill';
    pill.addEventListener('click', () => { window.scrollTo({ top: 0, behavior: 'smooth' }); insertPending(); });
    document.body.appendChild(pill);
  }
  pill.textContent = `Xem ${pending.length} ảnh mới`;
}
async function refresh() {
  if (document.hidden || !album) return;
  let next;
  try { next = await load(); } catch (e) { return; }
  if (next.updated === album.updated) return;
  const list = sorted(next.photos), keep = new Set(list.map((p) => p.id));
  const have = new Set(photos.concat(pending).map((p) => p.id));
  const removed = photos.some((p) => !keep.has(p.id));
  const logoChanged = next.logo !== album.logo || next.name !== album.name || next.date !== album.date;
  album = next;
  if (removed || logoChanged) {
    // có ảnh bị ẩn/xoá hoặc đổi thông tin: vẽ lại cho chắc
    const keepShown = Math.max(shown, PAGE);
    photos = list; pending = [];
    if (viewing >= 0) closeViewer();
    render();
    while (shown < Math.min(keepShown, photos.length)) showMore();
    return;
  }
  const fresh = list.filter((p) => !have.has(p.id));
  if (!fresh.length) return;
  pending = fresh.concat(pending).sort((a, b) => b.shot - a.shot);
  if (window.scrollY < 200 && viewing < 0) insertPending(); else showPill();
}

// ---------- xem ảnh lớn ----------
function openViewer(i) {
  if (i < 0) return;
  viewing = i;
  let v = document.getElementById('viewer');
  if (!v) {
    v = document.createElement('div');
    v.id = 'viewer';
    v.className = 'viewer';
    v.setAttribute('role', 'dialog');
    v.setAttribute('aria-label', 'Xem ảnh');
    v.innerHTML = `<div class="stage"><img id="vimg" alt="Ảnh sự kiện"></div>
      <button class="nav prev" aria-label="Ảnh trước">‹</button><button class="nav next" aria-label="Ảnh sau">›</button>
      <button class="x" aria-label="Đóng">✕</button>
      <div class="bar"><span class="count" id="vcount"></span><button class="btn primary" id="vsave">Lưu ảnh</button></div>`;
    document.body.appendChild(v);
    v.querySelector('.x').addEventListener('click', closeViewer);
    v.querySelector('.prev').addEventListener('click', () => step(-1));
    v.querySelector('.next').addEventListener('click', () => step(1));
    v.querySelector('#vsave').addEventListener('click', save);
    let sx = null, sy = null;
    const st = v.querySelector('.stage');
    st.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    st.addEventListener('touchend', (e) => {
      if (sx === null) return;
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      sx = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) step(dx < 0 ? 1 : -1);
      else if (dy > 90 && Math.abs(dy) > Math.abs(dx) * 1.5) closeViewer();
    }, { passive: true });
    history.pushState({ viewer: 1 }, '');
  }
  document.body.style.overflow = 'hidden';
  showPhoto();
  v.querySelector('.x').focus();
}
function showPhoto() {
  const p = photos[viewing];
  if (!p) return closeViewer();
  const url = `${base}f/${p.id}.jpg`;
  document.getElementById('vimg').src = url;
  document.getElementById('vcount').textContent = `${viewing + 1} / ${photos.length}`;
  // tải sẵn file để nút "Lưu ảnh" mở được bảng chia sẻ ngay khi chạm (iPhone yêu cầu vậy)
  ready = { id: p.id, file: null };
  fetch(url).then((r) => r.blob()).then((b) => {
    if (ready.id === p.id) ready.file = new File([b], fileName(p), { type: 'image/jpeg' });
  }).catch(() => {});
  if (viewing > shown - 6) showMore();
}
const fileName = (p) => `${(album && album.slug) || `sense-${code}`}-${p.id}.jpg`;
function step(d) {
  const n = viewing + d;
  if (n < 0 || n >= photos.length) return;
  viewing = n;
  showPhoto();
}
function closeViewer(fromPop) {
  const v = document.getElementById('viewer');
  if (!v) return;
  v.remove();
  viewing = -1;
  document.body.style.overflow = '';
  if (fromPop !== true && history.state && history.state.viewer) history.back();
  if (pending.length && window.scrollY < 200) insertPending();
}
async function save() {
  const p = photos[viewing];
  if (!p) return;
  const touch = matchMedia('(hover: none)').matches;
  if (touch && ready.file && ready.id === p.id && navigator.canShare && navigator.canShare({ files: [ready.file] })) {
    try { await navigator.share({ files: [ready.file] }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = `${base}f/${p.id}.jpg`;
  a.download = fileName(p);
  document.body.appendChild(a);
  a.click();
  a.remove();
}
window.addEventListener('popstate', () => closeViewer(true));
window.addEventListener('keydown', (e) => {
  if (viewing < 0) return;
  if (e.key === 'Escape') closeViewer();
  else if (e.key === 'ArrowLeft') step(-1);
  else if (e.key === 'ArrowRight') step(1);
});

// ---------- khởi động ----------
(async function start() {
  if (!okCode && !okSlug) {
    return message('Quét mã QR tại sự kiện để xem ảnh', 'Mỗi sự kiện có một album riêng. Mã QR được đặt tại khu vực chụp ảnh hoặc bàn đón khách.');
  }
  try {
    album = await load();
  } catch (e) {
    return message('Không tìm thấy album này', 'Đường dẫn có thể đã sai hoặc album đã được gỡ. Bạn thử quét lại mã QR tại sự kiện.');
  }
  photos = sorted(album.photos);
  render();
  setInterval(refresh, 20000);
  document.addEventListener('visibilitychange', () => !document.hidden && refresh());
})();
