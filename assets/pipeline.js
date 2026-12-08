// Sense AI Photo — xử lý ảnh ngay trong trình duyệt (không gửi ảnh gốc đi đâu cả).
// Các bước: thu nhỏ → cân sáng → tìm khuôn mặt → chấm độ nét / mắt nhắm → mịn da → chèn logo → xuất JPEG.

const MP_WASM = new URL('./vendor/mediapipe/wasm', import.meta.url).href;
const MP_BUNDLE = new URL('./vendor/mediapipe/vision_bundle.mjs', import.meta.url).href;
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

// Chỉ số điểm mốc của MediaPipe Face Mesh
const OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const EYE_R = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
const EYE_L = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];
const BROW_R = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
const BROW_L = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];

export const RETOUCH_AMOUNT = [0, 0.38, 0.6, 0.8];
// Ngưỡng độ nét: điểm thấp hơn ngưỡng thì ảnh bị đưa vào "Cần xem lại".
export const BLUR_FACE = [0, 1.3, 2.5, 4.5];
export const BLUR_SCENE = [0, 1.6, 3.0, 5.0];
const EYES_CLOSED = 0.6;

export const face = { state: 'idle', error: '' }; // idle | loading | ready | failed
let landmarker = null;
let provider = null;

/** Cho phép thay bộ tìm khuôn mặt (dùng khi kiểm thử). fn(canvas) → [{x,y,w,h,oval,holes,blinkL,blinkR}] */
export function setFaceProvider(fn) {
  provider = fn;
  face.state = fn ? 'ready' : 'idle';
}

export async function loadFaceModel() {
  if (provider || face.state === 'ready') return 'ready';
  if (face.state === 'loading') {
    while (face.state === 'loading') await new Promise((r) => setTimeout(r, 150));
    return face.state;
  }
  face.state = 'loading';
  try {
    const mp = await import(MP_BUNDLE);
    const fileset = await mp.FilesetResolver.forVisionTasks(MP_WASM);
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL_URL, delegate },
      runningMode: 'IMAGE', numFaces: 12, outputFaceBlendshapes: true,
      minFaceDetectionConfidence: 0.5, minFacePresenceConfidence: 0.5,
    });
    try {
      landmarker = await mp.FaceLandmarker.createFromOptions(fileset, opts('GPU'));
    } catch (e) {
      landmarker = await mp.FaceLandmarker.createFromOptions(fileset, opts('CPU'));
    }
    face.state = 'ready';
  } catch (e) {
    face.state = 'failed';
    face.error = String((e && e.message) || e);
  }
  return face.state;
}

// ---------- tiện ích ----------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}
const ctx2d = (c, read) => c.getContext('2d', read ? { willReadFrequently: true } : undefined);
function toBlob(canvas, q) {
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Không xuất được ảnh JPEG'))), 'image/jpeg', q));
}
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Làm mờ hộp (box blur) nhiều lượt ≈ Gaussian. Tự xử lý mép ảnh. */
function boxBlur(src, w, h, r, passes) {
  const a = new Float32Array(src), b = new Float32Array(src.length);
  const pre = new Float64Array(Math.max(w, h) + 1);
  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < h; y++) blurLine(a, b, y * w, 1, w, r, pre);
    for (let x = 0; x < w; x++) blurLine(b, a, x, w, h, r, pre);
  }
  return a;
}
function blurLine(src, dst, off, stride, len, r, pre) {
  pre[0] = 0;
  for (let i = 0, p = off; i < len; i++, p += stride) pre[i + 1] = pre[i] + src[p];
  for (let i = 0, p = off; i < len; i++, p += stride) {
    const lo = i - r < 0 ? 0 : i - r, hi = i + r >= len ? len - 1 : i + r;
    dst[p] = (pre[hi + 1] - pre[lo]) / (hi - lo + 1);
  }
}

/** Độ nét = năng lượng Laplacian so với độ tương phản của vùng ảnh (không phụ thuộc sáng/tối). */
function sharpnessOf(gray, w, h) {
  let sum = 0, sum2 = 0, n = 0, gs = 0, gs2 = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const l = 4 * gray[i] - gray[i - 1] - gray[i + 1] - gray[i - w] - gray[i + w];
      sum += l; sum2 += l * l; n++;
      gs += gray[i]; gs2 += gray[i] * gray[i];
    }
  }
  if (!n) return 0;
  const lapVar = sum2 / n - (sum / n) ** 2;
  const grayVar = gs2 / n - (gs / n) ** 2;
  return (100 * lapVar) / (grayVar + 60);
}
function grayOf(canvas, sx, sy, sw, sh, tw) {
  const th = Math.max(8, Math.round((tw * sh) / sw));
  const c = makeCanvas(tw, th), x = ctx2d(c, true);
  x.imageSmoothingQuality = 'high';
  x.drawImage(canvas, sx, sy, sw, sh, 0, 0, tw, th);
  const d = x.getImageData(0, 0, tw, th).data, g = new Float32Array(tw * th);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return { g, w: tw, h: th };
}
/** Ảnh không có khuôn mặt: lấy vùng nét nhất (nền mờ xoá phông là bình thường). */
function sceneSharpness(canvas) {
  const W = canvas.width, H = canvas.height;
  const aw = Math.min(1280, Math.max(W, H));
  const tw = W >= H ? aw : Math.round((aw * W) / H);
  const { g, w, h } = grayOf(canvas, 0, 0, W, H, tw);
  const gx = 6, gy = 4, scores = [];
  for (let by = 0; by < gy; by++) {
    for (let bx = 0; bx < gx; bx++) {
      const x0 = Math.floor((bx * w) / gx), x1 = Math.floor(((bx + 1) * w) / gx);
      const y0 = Math.floor((by * h) / gy), y1 = Math.floor(((by + 1) * h) / gy);
      const bw = x1 - x0, bh = y1 - y0, blk = new Float32Array(bw * bh);
      for (let y = 0; y < bh; y++) blk.set(g.subarray((y0 + y) * w + x0, (y0 + y) * w + x1), y * bw);
      scores.push(sharpnessOf(blk, bw, bh));
    }
  }
  scores.sort((a, b) => b - a);
  return (scores[0] + scores[1] + scores[2] + scores[3]) / 4;
}
function faceSharpness(canvas, f) {
  const x = clamp(Math.floor(f.x + f.w * 0.08), 0, canvas.width - 2), y = clamp(Math.floor(f.y + f.h * 0.08), 0, canvas.height - 2);
  const w = clamp(Math.floor(f.w * 0.84), 2, canvas.width - x), h = clamp(Math.floor(f.h * 0.84), 2, canvas.height - y);
  const { g, w: gw, h: gh } = grayOf(canvas, x, y, w, h, clamp(w, 96, 320));
  return sharpnessOf(g, gw, gh);
}

// ---------- cân sáng ----------
function toneLUT(canvas) {
  const W = canvas.width, H = canvas.height, tw = W >= H ? 320 : Math.round((320 * W) / H);
  const { g } = grayOf(canvas, 0, 0, W, H, tw);
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.length; i++) hist[clamp(Math.round(g[i]), 0, 255)]++;
  const pct = (q) => {
    const target = g.length * q;
    let acc = 0;
    for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= target) return i; }
    return 255;
  };
  const lo = pct(0.005), hi = pct(0.995), med = pct(0.5);
  const black = Math.min(lo, 26) * 0.8;
  const white = 255 - (255 - Math.max(hi, 205)) * 0.8;
  const m = clamp((med - black) / (white - black), 0.02, 0.98);
  let gamma = 1;
  if (m < 0.36) gamma = Math.log(0.36) / Math.log(m);
  else if (m > 0.6) gamma = Math.log(0.6) / Math.log(m);
  gamma = 1 + (clamp(gamma, 0.72, 1.18) - 1) * 0.7;
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = Math.round(255 * Math.pow(clamp((i - black) / (white - black), 0, 1), gamma));
  const changed = Math.abs(gamma - 1) > 0.01 || black > 1 || white < 254;
  return { lut, changed, info: { black: Math.round(black), white: Math.round(white), gamma: +gamma.toFixed(2), med } };
}
function applyLUT(canvas, lut) {
  const x = ctx2d(canvas, true), img = x.getImageData(0, 0, canvas.width, canvas.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
  x.putImageData(img, 0, 0);
}

// ---------- bộ màu theo máy chụp ----------
/** Bộ chỉnh trung tính. auto: tự cân sáng; exp, con, hi, sh, warm, tint, sat: -100..100; skin: mịn da 0..100. */
export const LOOK0 = { auto: true, exp: 0, con: 0, hi: 0, sh: 0, warm: 0, tint: 0, sat: 0, skin: 65 };
const LOOK_KEYS = ['exp', 'con', 'hi', 'sh', 'warm', 'tint', 'sat'];
/** Bộ màu dùng cho một máy: bộ riêng của máy đó, không có thì bộ mặc định ('*'), không có nữa thì suy từ cài đặt cũ. */
export function lookFor(s, cam) {
  const L = (s && s.looks) || {};
  if (cam && L[cam]) return { ...LOOK0, ...L[cam] };
  if (L['*']) return { ...LOOK0, ...L['*'] };
  return { ...LOOK0, auto: s ? s.tone !== false : true, skin: [0, 40, 65, 90][s && s.retouch != null ? s.retouch : 2] };
}
const neutral = (l) => LOOK_KEYS.every((k) => !l[k]);
/** Ba bảng tra màu (đỏ, lục, lam) gộp cân trắng, phơi sáng, vùng sáng/tối và tương phản; auto là bảng tự cân sáng (nếu có). */
function lookLUTs(l, auto) {
  const w = (l.warm || 0) / 100, t = (l.tint || 0) / 100, ev = Math.pow(2, (l.exp || 0) / 100);
  const gain = [(1 + 0.22 * w) * (1 + 0.07 * t), 1 - 0.14 * t, (1 - 0.22 * w) * (1 + 0.07 * t)];
  const sh = (l.sh || 0) / 100, hi = (l.hi || 0) / 100, k = (l.con || 0) / 100;
  return gain.map((g) => {
    const lut = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      const v = auto ? auto[i] : i;
      let x = Math.pow(Math.pow(v / 255, 2.2) * g * ev, 1 / 2.2);
      x = clamp(x, 0, 1);
      x += 0.2 * sh * x * (1 - x) * (1 - x) * 6.75 + 0.2 * hi * x * x * (1 - x) * 6.75;
      x = clamp(x, 0, 1);
      if (k > 0) x += (x * x * (3 - 2 * x) - x) * k;
      else if (k < 0) x += (0.5 - x) * -k * 0.35;
      lut[i] = Math.round(clamp(x, 0, 1) * 255);
    }
    return lut;
  });
}
/** Áp bộ màu lên canvas (không gồm mịn da). auto: bảng tự cân sáng đã tính, hoặc null. */
function applyLook(canvas, l, auto) {
  const [R, G, B] = lookLUTs(l, auto), sat = (l.sat || 0) / 100;
  const x = ctx2d(canvas, true), img = x.getImageData(0, 0, canvas.width, canvas.height), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let r = R[d[i]], g = G[d[i + 1]], b = B[d[i + 2]];
    if (sat) {
      const L = 0.299 * r + 0.587 * g + 0.114 * b;
      // tăng thì ưu tiên màu còn nhạt (đỡ cháy màu da), giảm thì giảm đều
      const kk = sat > 0 ? 1 + sat * (1 - (Math.max(r, g, b) - Math.min(r, g, b)) / 255) : 1 + sat;
      r = L + (r - L) * kk; g = L + (g - L) * kk; b = L + (b - L) * kk;
    }
    d[i] = r; d[i + 1] = g; d[i + 2] = b;
  }
  x.putImageData(img, 0, 0);
}
/** Xem trước nhanh: chép src sang dst rồi áp bộ màu (không mịn da). */
export function renderLook(src, dst, l) {
  dst.width = src.width; dst.height = src.height;
  const x = ctx2d(dst, true);
  x.drawImage(src, 0, 0);
  let auto = null;
  if (l.auto) { const t = toneLUT(dst); if (t.changed) auto = t.lut; }
  if (auto || !neutral(l)) applyLook(dst, l, auto);
}

/** Đọc hãng, đời máy và số thân máy trong EXIF của ảnh JPEG. Trả về { key, label } hoặc null. */
export async function readCamera(file) {
  try {
    const buf = await file.slice(0, 256 * 1024).arrayBuffer(), v = new DataView(buf), n = buf.byteLength;
    if (n < 4 || v.getUint16(0) !== 0xffd8) return null;
    let off = 2;
    while (off + 4 <= n) {
      const mk = v.getUint16(off), size = v.getUint16(off + 2);
      if (mk === 0xffda || (mk & 0xff00) !== 0xff00) return null;
      if (mk === 0xffe1 && v.getUint32(off + 4) === 0x45786966) return parseTiff(v, off + 10, n);
      off += 2 + size;
    }
  } catch (e) { /* ảnh không có EXIF */ }
  return null;
}
function parseTiff(v, T, n) {
  const le = v.getUint16(T) === 0x4949;
  const u16 = (o) => v.getUint16(o, le), u32 = (o) => v.getUint32(o, le);
  const read = (ifd, want) => {
    const out = {};
    if (ifd + 2 > n) return out;
    const cnt = u16(ifd);
    for (let i = 0; i < cnt; i++) {
      const e = ifd + 2 + i * 12;
      if (e + 12 > n) break;
      const tag = u16(e);
      if (!want.includes(tag)) continue;
      const type = u16(e + 2), c = u32(e + 4);
      if (type === 4) { out[tag] = u32(e + 8); continue; }
      if (type !== 2) continue;
      const at = c <= 4 ? e + 8 : T + u32(e + 8);
      let str = '';
      for (let j = 0; j < c && at + j < n; j++) { const ch = v.getUint8(at + j); if (!ch) break; str += String.fromCharCode(ch); }
      out[tag] = str.trim();
    }
    return out;
  };
  const a = read(T + u32(T + 4), [0x010f, 0x0110, 0x8769]);
  const make = (a[0x010f] || '').replace(/\s+(CORPORATION|CORP\.?|Co\.?,? ?Ltd\.?|IMAGING|INC\.?)$/i, '').trim();
  let model = (a[0x0110] || '').trim();
  if (!model) return null;
  const brand = make.split(/\s+/)[0] || '';
  if (brand && !model.toLowerCase().startsWith(brand.toLowerCase())) model = `${brand} ${model}`;
  let serial = '';
  if (a[0x8769]) serial = (read(T + a[0x8769], [0xa431])[0xa431] || '').replace(/[^0-9A-Za-z]/g, '');
  model = model.replace(/[^\p{L}\p{N} ._()+-]/gu, '').slice(0, 50);
  const tail = serial ? serial.slice(-4) : '';
  return { key: tail ? `${model} #${tail}` : model, label: tail ? `${model} (thân máy …${tail})` : model };
}

// ---------- tìm khuôn mặt ----------
function steps(len, t) {
  if (len <= t) return [0];
  const n = Math.ceil((len - t) / (t / 2)), out = [];
  for (let i = 0; i <= n; i++) out.push(Math.round((i * (len - t)) / n));
  return out;
}
/** Ảnh sự kiện thường có mặt nhỏ so với khung hình, nên dò thêm theo từng ô phóng to. */
function tilesFor(w, h) {
  const tiles = [{ x: 0, y: 0, w, h }];
  for (const frac of [0.5, 0.34]) {
    const t = Math.round(Math.max(w, h) * frac);
    if (t < 240) continue;
    for (const y of steps(h, t)) for (const x of steps(w, t)) tiles.push({ x, y, w: Math.min(t, w), h: Math.min(t, h) });
  }
  return tiles;
}
function sameFace(a, b) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return (ix * iy) / Math.min(a.w * a.h, b.w * b.h) > 0.35;
}
function poly(lm, idx, t, grow) {
  const pts = idx.map((i) => [t.x + lm[i].x * t.w, t.y + lm[i].y * t.h]);
  if (grow && grow !== 1) {
    let cx = 0, cy = 0;
    for (const p of pts) { cx += p[0]; cy += p[1]; }
    cx /= pts.length; cy /= pts.length;
    for (const p of pts) { p[0] = cx + (p[0] - cx) * grow; p[1] = cy + (p[1] - cy) * grow; }
  }
  return pts;
}
function toFace(lm, blend, t) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of lm) {
    const px = t.x + p.x * t.w, py = t.y + p.y * t.h;
    if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
  }
  let blinkL = 0, blinkR = 0;
  for (const c of (blend && blend.categories) || []) {
    if (c.categoryName === 'eyeBlinkLeft') blinkL = c.score;
    else if (c.categoryName === 'eyeBlinkRight') blinkR = c.score;
  }
  const mid = (idx) => {
    let sx = 0, sy = 0;
    for (const i of idx) { sx += t.x + lm[i].x * t.w; sy += t.y + lm[i].y * t.h; }
    return [sx / idx.length, sy / idx.length];
  };
  return {
    x: x0, y: y0, w: x1 - x0, h: y1 - y0, blinkL, blinkR,
    eyeA: mid(EYE_L), eyeB: mid(EYE_R), mouth: mid(LIPS),
    // 5 điểm cho ArcFace ("ảnh có tôi"): mắt bên trái ảnh, mắt bên phải ảnh, đầu mũi, khoé miệng trái ảnh, khoé miệng phải ảnh
    kp5: [mid(EYE_R), mid(EYE_L), mid([1]), mid([61]), mid([291])],
    oval: poly(lm, OVAL, t, 0.97),
    holes: [poly(lm, EYE_L, t, 1.45), poly(lm, EYE_R, t, 1.45), poly(lm, BROW_L, t, 1.25), poly(lm, BROW_R, t, 1.25), poly(lm, LIPS, t, 1.15)],
  };
}
async function detectFaces(canvas) {
  if (provider) return provider(canvas);
  if (face.state !== 'ready' || !landmarker) return null;
  const W = canvas.width, H = canvas.height, faces = [], minW = W * 0.03;
  const tc = makeCanvas(1, 1), tx = ctx2d(tc);
  const tiles = tilesFor(W, H);
  for (let ti = 0; ti < tiles.length; ti++) {
    const t = tiles[ti];
    let input = canvas;
    if (ti > 0) {
      tc.width = t.w; tc.height = t.h;
      tx.drawImage(canvas, t.x, t.y, t.w, t.h, 0, 0, t.w, t.h);
      input = tc;
    }
    let res;
    try { res = landmarker.detect(input); } catch (e) { continue; }
    const list = (res && res.faceLandmarks) || [];
    for (let i = 0; i < list.length; i++) {
      const f = toFace(list[i], res.faceBlendshapes && res.faceBlendshapes[i], t);
      if (f.w < minW) continue;
      // bỏ khuôn mặt bị cắt bởi mép ô (ô chồng lấn khác sẽ thấy trọn)
      const e = 3;
      if ((f.x < t.x + e && t.x > 0) || (f.y < t.y + e && t.y > 0) || (f.x + f.w > t.x + t.w - e && t.x + t.w < W) || (f.y + f.h > t.y + t.h - e && t.y + t.h < H)) continue;
      if (faces.some((g) => sameFace(g, f))) continue;
      faces.push(f);
    }
    if (ti % 6 === 5) await tick();
  }
  return faces;
}

// ---------- mịn da ----------
function tracePoly(x, pts, ox, oy) {
  x.beginPath();
  pts.forEach((p, i) => (i ? x.lineTo(p[0] - ox, p[1] - oy) : x.moveTo(p[0] - ox, p[1] - oy)));
  x.closePath();
  x.fill();
}
/**
 * Mịn da kiểu tách tần số: giảm lốm đốm và vết nhẹ ở dải tần giữa, giữ lại lỗ chân lông và đường nét.
 * Chỉ tác động trong vùng da mặt (trừ mắt, mày, môi), và chỉ lên điểm ảnh có màu giống da.
 */
function smoothFace(canvas, f, amount) {
  const W = canvas.width, H = canvas.height, pad = Math.round(f.w * 0.1);
  const x0 = clamp(Math.floor(f.x - pad), 0, W - 1), y0 = clamp(Math.floor(f.y - pad), 0, H - 1);
  const cw = clamp(Math.ceil(f.w + 2 * pad), 1, W - x0), ch = clamp(Math.ceil(f.h + 2 * pad), 1, H - y0);
  if (cw < 24 || ch < 24) return;
  const n = cw * ch, cx = ctx2d(canvas, true), img = cx.getImageData(x0, y0, cw, ch), d = img.data;

  // mặt nạ vùng da
  const mc = makeCanvas(cw, ch), mx = ctx2d(mc, true);
  mx.fillStyle = '#000'; mx.fillRect(0, 0, cw, ch);
  mx.fillStyle = '#fff'; tracePoly(mx, f.oval, x0, y0);
  mx.fillStyle = '#000'; for (const h of f.holes) tracePoly(mx, h, x0, y0);
  const md = mx.getImageData(0, 0, cw, ch).data;
  let mask = new Float32Array(n);
  for (let i = 0; i < n; i++) mask[i] = md[i * 4] / 255;
  mask = boxBlur(mask, cw, ch, Math.max(2, Math.round(f.w * 0.035)), 2);

  // màu da trung bình (YCbCr) lấy ở phần chắc chắn là da
  const Y = new Float32Array(n), Cb = new Float32Array(n), Cr = new Float32Array(n);
  let sy = 0, sb = 0, sr = 0, cnt = 0;
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    const y = 0.299 * r + 0.587 * g + 0.114 * b;
    Y[j] = y; Cb[j] = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b; Cr[j] = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
    if (mask[j] > 0.9) { sy += y; sb += Cb[j]; sr += Cr[j]; cnt++; }
  }
  if (cnt < 40) return;
  const my = sy / cnt, mb = sb / cnt, mr = sr / cnt;

  const r1 = Math.max(3, Math.round(f.w * 0.035)), r2 = Math.max(1, Math.round(f.w * 0.007));
  const BY = boxBlur(Y, cw, ch, r1, 3);
  let K = new Float32Array(n);
  const sig2 = 2 * 17 * 17, col2 = 2 * 15 * 15, dark0 = my * 0.38, dark1 = my * 0.62;
  for (let j = 0; j < n; j++) {
    if (mask[j] < 0.004) continue;
    const dv = Y[j] - BY[j];
    const dc = (Cb[j] - mb) ** 2 + (Cr[j] - mr) ** 2;
    const dk = clamp((Y[j] - dark0) / (dark1 - dark0), 0, 1);
    K[j] = mask[j] * amount * Math.exp(-(dv * dv) / sig2) * Math.exp(-dc / col2) * dk * dk * (3 - 2 * dk);
  }
  K = boxBlur(K, cw, ch, Math.max(1, Math.round(r2 / 2)), 1);

  const keepFine = 0.68, ch1 = new Float32Array(n);
  for (let c = 0; c < 3; c++) {
    for (let i = c, j = 0; j < n; i += 4, j++) ch1[j] = d[i];
    const B = boxBlur(ch1, cw, ch, r1, 3), S = boxBlur(ch1, cw, ch, r2, 2);
    for (let i = c, j = 0; j < n; i += 4, j++) {
      if (K[j] < 0.003) continue;
      const v = ch1[j];
      d[i] = v - K[j] * (v - B[j] - keepFine * (v - S[j]));
    }
  }
  cx.putImageData(img, x0, y0);
}

// ---------- đặc trưng khuôn mặt cho "tìm ảnh có tôi" ----------
let faceIdMod = null;
export const faceId = { state: 'idle' }; // idle | loading | ready | failed
export async function loadFaceId() {
  if (faceId.state === 'ready') return 'ready';
  if (faceId.state === 'loading') {
    while (faceId.state === 'loading') await new Promise((r) => setTimeout(r, 150));
    return faceId.state;
  }
  faceId.state = 'loading';
  try {
    faceIdMod = await import(new URL('./faceid2.js?v=1', import.meta.url).href);
    await faceIdMod.loadArc();
    faceId.state = 'ready';
  } catch (e) { faceId.state = 'failed'; }
  return faceId.state;
}
async function describeFaces(canvas, faces) {
  const out = [];
  for (const f of faces) {
    if (out.length >= 30) break;
    if (f.w < 48 || !f.kp5) continue; // mặt quá nhỏ thì nhận diện không đáng tin
    try {
      const d = await faceIdMod.embed(canvas, f.kp5);
      if (d) out.push(faceIdMod.pack(d));
    } catch (e) { /* bỏ qua mặt này */ }
  }
  return out;
}

// ---------- khung ảnh & logo ----------
function drawFrame(canvas, frame) {
  const x = ctx2d(canvas, true);
  x.imageSmoothingQuality = 'high';
  x.drawImage(frame, 0, 0, canvas.width, canvas.height);
}
function drawLogo(canvas, logo, s) {
  const W = canvas.width, H = canvas.height, x = ctx2d(canvas, true);
  const lw = Math.sqrt(W * H) * ((s.logoScale || 14) / 100), lh = (lw * logo.height) / logo.width;
  const m = Math.round(Math.min(W, H) * 0.03), pos = s.logoPos || 'br';
  const px = pos[1] === 'l' ? m : W - lw - m, py = pos[0] === 't' ? m : H - lh - m;
  x.globalAlpha = clamp((s.logoOpacity || 100) / 100, 0.2, 1);
  x.imageSmoothingQuality = 'high';
  x.drawImage(logo, px, py, lw, lh);
  x.globalAlpha = 1;
}

/**
 * Xử lý một ảnh.
 * @param {Blob} file ảnh gốc (JPEG/PNG)
 * @param {object} s cài đặt sự kiện {retouch,tone,blur,eyes,edge,logoPos,logoScale,logoOpacity}
 * @param {{logo?:ImageBitmap, frameL?:ImageBitmap, frameP?:ImageBitmap}|null} assets logo và khung ảnh ngang/dọc
 * @param {number} maxBytes giới hạn dung lượng ảnh xuất ra
 */
export async function processImage(file, s, assets, maxBytes) {
  const { logo = null, frameL = null, frameP = null } = assets || {};
  const t0 = performance.now();
  let bmp;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch (e) {
    throw new Error('Không đọc được ảnh này (file hỏng hoặc không phải JPEG/PNG).');
  }
  const scale = Math.min(1, (s.edge || 2560) / Math.max(bmp.width, bmp.height));
  const W = Math.max(1, Math.round(bmp.width * scale)), H = Math.max(1, Math.round(bmp.height * scale));
  const canvas = makeCanvas(W, H), x = ctx2d(canvas, true);
  x.imageSmoothingQuality = 'high';
  x.drawImage(bmp, 0, 0, W, H);
  bmp.close && bmp.close();
  await tick();

  const info = { w: W, h: H, faces: 0, closed: 0, sharp: 0, sharpKind: 'scene', tone: null, faceModel: face.state };
  const flags = [];

  // ảnh nguyên bản: không chỉnh màu, không mịn da
  const look = s.raw ? { ...LOOK0, auto: false, skin: 0 } : (s.look || lookFor(s, ''));
  {
    let auto = null;
    if (look.auto) { const t = toneLUT(canvas); info.tone = t.info; if (t.changed) auto = t.lut; }
    if (auto || !neutral(look)) applyLook(canvas, look, auto);
    await tick();
  }

  let faces = null;
  if ((!s.raw && (s.eyes || s.blur > 0)) || look.skin > 0 || s.faces) {
    try { faces = await detectFaces(canvas); } catch (e) { faces = null; }
  }
  const big = (faces || []).slice().sort((a, b) => b.w * b.h - a.w * a.h);
  info.faces = big.length;

  // độ nét: ưu tiên khuôn mặt chính; không có mặt thì xét toàn cảnh
  const main = big.filter((f) => f.w >= W * 0.045 && f.w * f.h >= big[0].w * big[0].h * 0.4);
  if (main.length) {
    info.sharpKind = 'face';
    info.sharp = Math.max(...main.map((f) => faceSharpness(canvas, f)));
  } else {
    info.sharp = sceneSharpness(canvas);
  }
  info.sharp = +info.sharp.toFixed(2);
  if (!s.raw && s.blur > 0 && info.sharp < (info.sharpKind === 'face' ? BLUR_FACE : BLUR_SCENE)[s.blur]) flags.push('blur');

  if (!s.raw && s.eyes && main.length) {
    info.closed = main.filter((f) => f.blinkL > EYES_CLOSED && f.blinkR > EYES_CLOSED).length;
    if (info.closed > 0) flags.push('eyes');
  }
  await tick();

  // đặc trưng khuôn mặt lấy trước khi mịn da và chèn khung, để nhận diện chính xác hơn
  let fd = [];
  if (s.faces && big.length && faceId.state === 'ready') fd = await describeFaces(canvas, big);
  info.fd = fd.length;

  if (look.skin > 0 && big.length) {
    for (const f of big) {
      if (f.w < W * 0.035 || !f.oval) continue;
      smoothFace(canvas, f, clamp(look.skin, 0, 100) / 100 * 0.9);
      await tick();
    }
  }

  const frame = W >= H ? frameL : frameP;
  if (frame && !s.raw) drawFrame(canvas, frame);
  if (logo && !s.raw) drawLogo(canvas, logo, s);

  let q = s.raw ? 0.92 : 0.87, blob = await toBlob(canvas, q);
  while (maxBytes && blob.size > maxBytes && q > 0.6) { q -= 0.08; blob = await toBlob(canvas, q); }

  const ts = 480 / Math.max(W, H), tcv = makeCanvas(W * ts, H * ts), tx = ctx2d(tcv);
  tx.imageSmoothingQuality = 'high';
  tx.drawImage(canvas, 0, 0, tcv.width, tcv.height);
  const thumb = await toBlob(tcv, 0.8);

  info.ms = Math.round(performance.now() - t0);
  return { blob, thumb, w: W, h: H, flags, info, fd };
}
