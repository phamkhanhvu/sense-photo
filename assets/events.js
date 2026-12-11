// Trang các sự kiện (sensegroup.vn/photo/): khách gõ tên sự kiện để tìm album, hoặc vào thẳng phần tìm ảnh bằng selfie.
// Đọc data/events.json do máy chủ cập nhật mỗi khi album thay đổi; sự kiện tắt "Hiện trên trang các sự kiện" không có ở đây.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// bỏ dấu để "giai dieu" tìm ra "Giai điệu"
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const T = {
  vi: {
    date: (d, m, y) => `${d} tháng ${m}, ${y}`, photos: (n) => `${n} ảnh`, locale: 'vi-VN',
    title: 'Ảnh của bạn ở các sự kiện Đà Lạt',
    lead: 'Gõ tên sự kiện bạn đã đến. Trong album, một tấm selfie là đủ để lọc ra những ảnh có bạn, tải về đúng bản gốc.',
    label: 'Tên sự kiện', ph: 'Tên sự kiện, ví dụ: Giai điệu sắc hoa',
    latest: 'Sự kiện mới nhất', find: 'Tìm ảnh có tôi', album: 'Xem cả album', more: 'Các sự kiện khác', face: 'Tìm được bằng selfie',
    none: 'Chưa có album nào. Album sẽ hiện ở đây ngay khi có ảnh đầu tiên.',
    hits: (n, q) => `${n} sự kiện có "${q}"`, miss: (q) => `Không có sự kiện nào có "${q}". Bạn thử gõ ít chữ hơn, không cần dấu.`,
    foot1: 'Ảnh do <a href="https://www.sensegroup.vn">Sense Group</a> chụp tại sự kiện. Không thấy sự kiện của bạn? Quét mã QR ở khu vực chụp ảnh, hoặc hỏi nhân viên Sense.',
    foot2: 'Muốn gỡ ảnh có mình, bạn báo nhân viên Sense, ảnh sẽ được ẩn ngay.', privacy: 'Quyền riêng tư',
    other: 'en', otherName: 'English', switchTo: 'Switch to English',
  },
  en: {
    date: (d, m, y) => `${MONTHS[m - 1]} ${d}, ${y}`, photos: (n) => `${n} photos`, locale: 'en-US',
    title: 'Your photos from events in Da Lat',
    lead: 'Type the name of the event you went to. In the album, one selfie is enough to pick out the photos you are in, and download the originals.',
    label: 'Event name', ph: 'Event name, for example: Giai dieu sac hoa',
    latest: 'Latest event', find: 'Find photos of me', album: 'See the whole album', more: 'Other events', face: 'Searchable by selfie',
    none: 'No albums yet. An album appears here as soon as its first photo is up.',
    hits: (n, q) => `${n} ${n === 1 ? 'event matches' : 'events match'} "${q}"`, miss: (q) => `No event matches "${q}". Try fewer words; accents are optional.`,
    foot1: 'Photos taken at the event by <a href="https://www.sensegroup.vn">Sense Group</a>. Can\'t find your event? Scan the QR code at the photo area, or ask a Sense staff member.',
    foot2: 'Want a photo of you taken down? Tell a Sense staff member and it will be hidden right away.', privacy: 'Privacy',
    other: 'vi', otherName: 'Tiếng Việt', switchTo: 'Chuyển sang tiếng Việt',
  },
};
// cờ vẽ bằng SVG (Windows không hiện được cờ dạng emoji)
const FLAG = {
  vi: '<svg viewBox="0 0 30 20" aria-hidden="true"><rect width="30" height="20" fill="#da251d"/><path fill="#ff0" d="M15 4.2l1.35 4.15h4.36l-3.53 2.56 1.35 4.15L15 12.5l-3.53 2.56 1.35-4.15-3.53-2.56h4.36z"/></svg>',
  en: '<svg viewBox="0 0 60 40" aria-hidden="true"><clipPath id="fl-uk"><path d="M0 0h60v40H0z"/></clipPath><g clip-path="url(#fl-uk)"><path fill="#012169" d="M0 0h60v40H0z"/><path stroke="#fff" stroke-width="8" d="M0 0l60 40M60 0L0 40"/><path stroke="#c8102e" stroke-width="4" d="M0 0l60 40M60 0L0 40"/><path stroke="#fff" stroke-width="12" d="M30 0v40M0 20h60"/><path stroke="#c8102e" stroke-width="7" d="M30 0v40M0 20h60"/></g></svg>',
};
function pickLang() {
  const q = new URLSearchParams(location.search).get('lang');
  if (q === 'vi' || q === 'en') return q;
  try { const v = localStorage.getItem('sp.lang'); if (v === 'vi' || v === 'en') return v; } catch (e) { /* trình duyệt chặn bộ nhớ */ }
  return /^vi\b/i.test(navigator.language || 'vi') ? 'vi' : 'en';
}

export async function renderDirectory(app, ROOT, lang = pickLang()) {
  const t = T[lang];
  const fmtDate = (d) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? t.date(+m[3], +m[2], m[1]) : ''; };
  const num = (n) => Number(n).toLocaleString(t.locale);
  document.documentElement.lang = lang;
  if (lang === 'en') document.title = 'Event photos in Da Lat – find yours with a selfie | Sense Group';
  document.body.className = 'dir';
  // khi trang mở từ index.html (không qua events.php) thì nạp kiểu chữ và giao diện của trang này
  if (!document.querySelector('link[href*="events.css"]')) {
    for (const href of [`${ROOT}assets/events.css?v=2`, 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Montserrat:wght@700;800&display=swap']) {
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
  const meta = (e) => [fmtDate(e.date), t.photos(num(e.n))].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('');

  const feature = (e) => `
    <article class="feat">
      <a class="feat-img" href="${link(e)}" tabindex="-1" aria-hidden="true">${e.cover ? `<img src="${thumb(e, e.cover)}" alt="">` : ''}</a>
      <div class="feat-text">
        <p class="feat-when">${t.latest}</p>
        <h2><a href="${link(e)}">${esc(e.name)}</a></h2>
        <p class="feat-meta">${meta(e)}</p>
        <div class="feat-acts">
          ${e.faces ? `<a class="b b-go" href="${link(e)}#tim">${t.find}</a>` : ''}
          <a class="b ${e.faces ? 'b-line' : 'b-go'}" href="${link(e)}">${t.album}</a>
        </div>
      </div>
    </article>`;
  const row = (e) => `
    <a class="ev" href="${link(e)}">
      <span class="ev-img">${e.cover ? `<img src="${thumb(e, e.cover)}" alt="" loading="lazy" decoding="async">` : ''}</span>
      <span class="ev-name">${esc(e.name)}</span>
      <span class="ev-meta">${meta(e)}${e.faces ? `<span class="ev-face">${t.face}</span>` : ''}</span>
    </a>`;

  app.innerHTML = `
    <header class="hero">
      <div class="wall" id="wall" aria-hidden="true"></div>
      <div class="hero-in">
        <div class="top">
          <a class="brand" href="https://www.sensegroup.vn" aria-label="Sense Group">
            <span class="dots" aria-hidden="true"><i></i><i></i><i></i><i></i></span>Sense Group
          </a>
          <button class="lang" id="lang" type="button" lang="${t.other}" aria-label="${t.switchTo}">${FLAG[t.other]}<span>${t.otherName}</span></button>
        </div>
        <h1>${t.title}</h1>
        <p class="lead">${t.lead}</p>
        <form class="find" role="search" onsubmit="return false">
          <label for="q" class="sr">${t.label}</label>
          <input id="q" type="search" placeholder="${t.ph}" autocomplete="off" enterkeyhint="search">
        </form>
      </div>
    </header>
    <section class="body">
      <p class="count" id="count" role="status"></p>
      <div id="feat"></div>
      <h2 class="more-h" id="more-h">${t.more}</h2>
      <section class="evs" id="evs" aria-labelledby="more-h"></section>
    </section>
    <footer class="foot">
      <p>${t.foot1}</p>
      <p>${t.foot2} <a href="${ROOT}privacy.html">${t.privacy}</a></p>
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
    count.textContent = !list.length ? t.none
      : searching ? (hits.length ? t.hits(hits.length, q.value.trim()) : t.miss(q.value.trim()))
      : '';
    count.hidden = !count.textContent;
  };
  q.addEventListener('input', draw);
  const pre = new URLSearchParams(location.search).get('q');
  if (pre) q.value = pre;
  draw();
  document.getElementById('lang').addEventListener('click', () => {
    const next = t.other, keep = q.value;
    try { localStorage.setItem('sp.lang', next); } catch (e) { /* không lưu được thì chỉ đổi lần này */ }
    const u = new URL(location.href);
    if (next === 'en') u.searchParams.set('lang', 'en'); else u.searchParams.delete('lang');
    history.replaceState(null, '', u);
    renderDirectory(app, ROOT, next).then(() => { const nq = document.getElementById('q'); nq.value = keep; nq.dispatchEvent(new Event('input')); document.getElementById('lang').focus(); });
  });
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
