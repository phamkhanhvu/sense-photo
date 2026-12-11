// Trang các sự kiện (sensegroup.vn/photo/): khách gõ tên sự kiện để tìm album của mình.
// Đọc data/events.json do máy chủ cập nhật mỗi khi album thay đổi; sự kiện tắt "Hiện trên trang các sự kiện" không có ở đây.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// bỏ dấu để "giai dieu" tìm ra "Giai điệu"
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const fmtDate = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${m[3]}.${m[2]}.${m[1]}` : ''; };
const num = (n) => Number(n).toLocaleString('vi-VN');

export async function renderDirectory(app, ROOT) {
  if (!document.querySelector('meta[name=description]')) document.title = 'Ảnh sự kiện | Sense Group';
  document.body.classList.add('dir');
  let list = [];
  try {
    const r = await fetch(`${ROOT}data/events.json`, { cache: 'no-cache' });
    if (r.ok) list = (await r.json()).events || [];
  } catch (e) { /* trang trống bên dưới */ }
  const link = (e) => (e.slug ? `${ROOT}${encodeURIComponent(e.slug)}` : `${ROOT}index.html?e=${encodeURIComponent(e.code)}`);
  const card = (e) => `<a class="ev" href="${link(e)}">
      <span class="ev-img">${e.cover ? `<img src="${ROOT}data/e/${e.code}/t/${e.cover}.jpg" alt="" loading="lazy" decoding="async">` : ''}</span>
      <span class="ev-body">
        <span class="ev-name">${esc(e.name)}</span>
        <span class="ev-meta">${fmtDate(e.date) ? `<span>${fmtDate(e.date)}</span>` : ''}<span>${num(e.n)} ảnh</span></span>
        ${e.faces ? '<span class="ev-tag">Tìm ảnh bằng selfie</span>' : ''}
      </span>
    </a>`;
  app.innerHTML = `
    <header class="album-head">
      <div class="invite">
        <h1>Ảnh sự kiện</h1>
        <div class="rule" aria-hidden="true"></div>
        <p class="meta"><span>SENSE GROUP</span><span>ĐÀ LẠT</span></p>
        <p class="hint">Gõ tên sự kiện bạn đã tham dự, mở album rồi bấm "Tìm ảnh có tôi" để lọc ảnh có mình bằng một tấm selfie.</p>
        <label class="dir-search"><span class="sr">Tên sự kiện</span>
          <input id="q" type="search" placeholder="Tên sự kiện, ví dụ: Giai điệu sắc hoa" autocomplete="off" enterkeyhint="search">
        </label>
      </div>
    </header>
    <p class="dir-count" id="dir-count"></p>
    <section class="evs" id="evs" aria-label="Các sự kiện"></section>
    <footer class="album-foot">
      <div class="sign" aria-hidden="true"></div>
      <p>Ảnh sự kiện do <a href="https://www.sensegroup.vn">Sense Group</a> thực hiện.</p>
      <p>Không thấy sự kiện của bạn? Bạn quét mã QR tại khu vực chụp ảnh, hoặc hỏi nhân viên Sense.</p>
      <p><a href="${ROOT}privacy.html">Chính sách quyền riêng tư</a></p>
    </footer>`;
  const box = document.getElementById('evs'), count = document.getElementById('dir-count'), q = document.getElementById('q');
  const draw = () => {
    const words = fold(q.value).split(/\s+/).filter(Boolean);
    const hits = list.filter((e) => { const t = fold(`${e.name} ${fmtDate(e.date)}`); return words.every((w) => t.includes(w)); });
    box.innerHTML = hits.map(card).join('');
    count.textContent = !list.length ? 'Chưa có album nào.' : words.length ? (hits.length ? `${hits.length} sự kiện khớp` : 'Không có sự kiện nào khớp. Bạn thử gõ ít chữ hơn.') : `${list.length} sự kiện`;
  };
  q.addEventListener('input', draw);
  const pre = new URLSearchParams(location.search).get('q');
  if (pre) q.value = pre;
  draw();
}
