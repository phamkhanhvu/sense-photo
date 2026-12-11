// Trang các sự kiện (sensegroup.vn/photo/): khách gõ tên sự kiện để tìm album, hoặc vào thẳng phần tìm ảnh bằng selfie.
// Đọc data/events.json do máy chủ cập nhật mỗi khi album thay đổi; sự kiện tắt "Hiện trên trang các sự kiện" không có ở đây.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// bỏ dấu để "giai dieu" tìm ra "Giai điệu"
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const fmtDate = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${+m[3]} tháng ${+m[2]}, ${m[1]}` : ''; };
const num = (n) => Number(n).toLocaleString('vi-VN');

export async function renderDirectory(app, ROOT) {
  document.body.className = 'dir';
  // khi trang mở từ index.html (không qua events.php) thì nạp kiểu chữ và giao diện của trang này
  if (!document.querySelector('link[href*="events.css"]')) {
    for (const href of [`${ROOT}assets/events.css?v=1`, 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Montserrat:wght@700;800&display=swap']) {
      const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l);
    }
  }
  let list = [];
  try {
    const r = await fetch(`${ROOT}data/events.json`, { cache: 'no-cache' });
    if (r.ok) list = (await r.json()).events || [];
  } catch (e) { /* hiện trang trống bên dưới */ }
  const link = (e) => (e.slug ? `${ROOT}${encodeURIComponent(e.slug)}` : `${ROOT}index.html?e=${encodeURIComponent(e.code)}`);
  const thumb = (e, id) => `${ROOT}data/e/${e.code}/t/${id}.jpg`;
  const meta = (e) => [fmtDate(e.date), `${num(e.n)} ảnh`].filter(Boolean).map((t) => `<span>${esc(t)}</span>`).join('');

  const feature = (e) => `
    <article class="feat">
      <a class="feat-img" href="${link(e)}" tabindex="-1" aria-hidden="true">${e.cover ? `<img src="${thumb(e, e.cover)}" alt="">` : ''}</a>
      <div class="feat-text">
        <p class="feat-when">Sự kiện mới nhất</p>
        <h2><a href="${link(e)}">${esc(e.name)}</a></h2>
        <p class="feat-meta">${meta(e)}</p>
        <div class="feat-acts">
          ${e.faces ? `<a class="b b-go" href="${link(e)}#tim">Tìm ảnh có tôi</a>` : ''}
          <a class="b ${e.faces ? 'b-line' : 'b-go'}" href="${link(e)}">Xem cả album</a>
        </div>
      </div>
    </article>`;
  const row = (e) => `
    <a class="ev" href="${link(e)}">
      <span class="ev-img">${e.cover ? `<img src="${thumb(e, e.cover)}" alt="" loading="lazy" decoding="async">` : ''}</span>
      <span class="ev-name">${esc(e.name)}</span>
      <span class="ev-meta">${meta(e)}${e.faces ? '<span class="ev-face">Tìm được bằng selfie</span>' : ''}</span>
    </a>`;

  app.innerHTML = `
    <header class="hero">
      <div class="wall" id="wall" aria-hidden="true"></div>
      <div class="hero-in">
        <a class="brand" href="https://www.sensegroup.vn" aria-label="Sense Group">
          <span class="dots" aria-hidden="true"><i></i><i></i><i></i><i></i></span>Sense Group
        </a>
        <h1>Ảnh của bạn ở các sự kiện Đà Lạt</h1>
        <p class="lead">Gõ tên sự kiện bạn đã đến. Trong album, một tấm selfie là đủ để lọc ra những ảnh có bạn, tải về đúng bản gốc.</p>
        <form class="find" role="search" onsubmit="return false">
          <label for="q" class="sr">Tên sự kiện</label>
          <input id="q" type="search" placeholder="Tên sự kiện, ví dụ: Giai điệu sắc hoa" autocomplete="off" enterkeyhint="search">
        </form>
      </div>
    </header>
    <section class="body">
      <p class="count" id="count" role="status"></p>
      <div id="feat"></div>
      <h2 class="more-h" id="more-h">Các sự kiện khác</h2>
      <section class="evs" id="evs" aria-labelledby="more-h"></section>
    </section>
    <footer class="foot">
      <p>Ảnh do <a href="https://www.sensegroup.vn">Sense Group</a> chụp tại sự kiện. Không thấy sự kiện của bạn? Quét mã QR ở khu vực chụp ảnh, hoặc hỏi nhân viên Sense.</p>
      <p>Muốn gỡ ảnh có mình, bạn báo nhân viên Sense, ảnh sẽ được ẩn ngay. <a href="${ROOT}privacy.html">Quyền riêng tư</a></p>
    </footer>`;

  const q = document.getElementById('q'), feat = document.getElementById('feat'), evs = document.getElementById('evs'),
    count = document.getElementById('count'), moreH = document.getElementById('more-h');
  const draw = () => {
    const words = fold(q.value).split(/\s+/).filter(Boolean);
    const hits = list.filter((e) => { const t = fold(`${e.name} ${e.date}`); return words.every((w) => t.includes(w)); });
    const searching = words.length > 0;
    // không tìm gì: sự kiện mới nhất làm nổi bật; đang tìm: mọi kết quả cùng một kiểu
    feat.innerHTML = !searching && hits[0] ? feature(hits[0]) : '';
    const rest = searching ? hits : hits.slice(1);
    evs.innerHTML = rest.map(row).join('');
    moreH.hidden = searching || !rest.length;
    count.textContent = !list.length ? 'Chưa có album nào. Album sẽ hiện ở đây ngay khi có ảnh đầu tiên.'
      : searching ? (hits.length ? `${hits.length} sự kiện có "${q.value.trim()}"` : `Không có sự kiện nào có "${q.value.trim()}". Bạn thử gõ ít chữ hơn, không cần dấu.`)
      : '';
    count.hidden = !count.textContent;
  };
  q.addEventListener('input', draw);
  const pre = new URLSearchParams(location.search).get('q');
  if (pre) q.value = pre;
  draw();
  buildWall(list, ROOT, thumb);
}

/** Bức tường ảnh thật của các sự kiện gần đây, trôi rất chậm sau tiêu đề. */
async function buildWall(list, ROOT, thumb) {
  const wall = document.getElementById('wall');
  if (!wall || !list.length) return;
  const pics = [];
  for (const e of list.slice(0, 4)) {
    try {
      const a = await (await fetch(`${ROOT}data/e/${e.code}/album.json`, { cache: 'no-cache' })).json();
      const ps = (a.photos || []).filter((p) => p[1] >= p[2]); // ảnh ngang xếp thành dải đẹp hơn
      const step = Math.max(1, Math.floor(ps.length / 14));
      for (let i = 0; i < ps.length && pics.length < 42; i += step) pics.push(thumb(e, ps[i][0]));
    } catch (err) { /* bỏ qua album lỗi */ }
    if (pics.length >= 42) break;
  }
  if (pics.length < 6) return;
  const rows = [0, 1, 2].map((r) => pics.filter((_, i) => i % 3 === r));
  wall.innerHTML = rows.map((r, i) => {
    const imgs = r.map((src) => `<img src="${src}" alt="" loading="lazy" decoding="async">`).join('');
    return `<div class="strip s${i}"><div class="track">${imgs}${imgs}</div></div>`;
  }).join('');
  requestAnimationFrame(() => wall.classList.add('on'));
}
