// Nhận diện khuôn mặt bằng ArcFace (InsightFace w600k_mbf) để tìm "ảnh có tôi".
// Mỗi khuôn mặt được căn theo 5 điểm (2 mắt, mũi, 2 khoé miệng) về ảnh 112×112 rồi đổi thành 512 con số.
// Trạm tính cho ảnh sự kiện, điện thoại khách tính cho ảnh selfie, máy chủ so hai bên (độ giống cosin).
const VENDOR = new URL('./vendor/', import.meta.url).href;
const DST = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];
export const DIM = 512;
export const SCALE = 500; // máy chủ dùng cùng tỉ lệ để nén 512 số thành 512 byte

let ortP = null, sessP = null, apiP = null, detP = null;

/** Tải bộ tính đặc trưng ArcFace (khoảng 13 MB mô hình + 11 MB bộ chạy, trình duyệt giữ lại cho lần sau). */
export async function loadArc() {
  if (!ortP) {
    ortP = import(`${VENDOR}ort/ort.wasm.min.mjs`).then((ort) => {
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmPaths = `${VENDOR}ort/`;
      return ort;
    });
  }
  const ort = await ortP;
  if (!sessP) sessP = ort.InferenceSession.create(`${VENDOR}arcface/w600k_mbf.onnx`, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  try { await sessP; } catch (e) { sessP = null; throw e; }
  return true;
}

/** Bộ dò mặt cho ảnh selfie (face-api, nhỏ, có sẵn trên hosting). */
export async function loadSelfieDetector() {
  if (!apiP) apiP = import(`${VENDOR}faceapi/face-api.esm.js`);
  const api = await apiP;
  if (!detP) detP = Promise.all([api.nets.tinyFaceDetector.loadFromUri(`${VENDOR}faceapi/model`), api.nets.faceLandmark68Net.loadFromUri(`${VENDOR}faceapi/model`)]);
  await detP;
  return api;
}

/** Biến đổi đồng dạng (xoay, co giãn, dời) khớp 5 điểm vào mẫu chuẩn của ArcFace. */
function similarity(src) {
  let mx = 0, my = 0, ux = 0, uy = 0;
  for (let i = 0; i < 5; i++) { mx += src[i][0]; my += src[i][1]; ux += DST[i][0]; uy += DST[i][1]; }
  mx /= 5; my /= 5; ux /= 5; uy /= 5;
  let num1 = 0, num2 = 0, den = 0;
  for (let i = 0; i < 5; i++) {
    const sx = src[i][0] - mx, sy = src[i][1] - my, dx = DST[i][0] - ux, dy = DST[i][1] - uy;
    num1 += sx * dx + sy * dy;
    num2 += sx * dy - sy * dx;
    den += sx * sx + sy * sy;
  }
  const a = num1 / den, b = num2 / den;
  return { a, b, tx: ux - (a * mx - b * my), ty: uy - (b * mx + a * my), scale: Math.hypot(a, b) };
}

function crop(source, kp5, flip) {
  const t = similarity(kp5);
  const c = document.createElement('canvas');
  c.width = 112; c.height = 112;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#000';
  g.fillRect(0, 0, 112, 112);
  if (flip) { g.translate(112, 0); g.scale(-1, 1); }
  g.transform(t.a, t.b, -t.b, t.a, t.tx, t.ty);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0);
  return g.getImageData(0, 0, 112, 112).data;
}

/**
 * Đặc trưng 512 số (đã chuẩn hoá) của một khuôn mặt, từ 5 điểm: mắt trái ảnh, mắt phải ảnh, mũi, khoé miệng trái ảnh, khoé miệng phải ảnh.
 * Tính trên cả ảnh lật ngang rồi cộng lại cho ổn định hơn.
 * @returns {Promise<Float32Array|null>}
 */
export async function embed(source, kp5) {
  if (!kp5 || kp5.length !== 5) return null;
  const ort = await ortP, sess = await sessP;
  const n = 112 * 112, input = new Float32Array(2 * 3 * n);
  [false, true].forEach((flip, k) => {
    const px = crop(source, kp5, flip), off = k * 3 * n;
    for (let i = 0; i < n; i++) {
      input[off + i] = (px[i * 4] - 127.5) / 127.5;
      input[off + n + i] = (px[i * 4 + 1] - 127.5) / 127.5;
      input[off + 2 * n + i] = (px[i * 4 + 2] - 127.5) / 127.5;
    }
  });
  const res = await sess.run({ [sess.inputNames[0]]: new ort.Tensor('float32', input, [2, 3, 112, 112]) });
  const o = res[sess.outputNames[0]].data;
  const v = new Float32Array(DIM);
  let s = 0;
  for (let i = 0; i < DIM; i++) { v[i] = o[i] + o[DIM + i]; s += v[i] * v[i]; }
  s = Math.sqrt(s) || 1;
  for (let i = 0; i < DIM; i++) v[i] /= s;
  return v;
}

const center = (pts) => {
  let x = 0, y = 0;
  for (const p of pts) { x += p.x; y += p.y; }
  return [x / pts.length, y / pts.length];
};

/** Ảnh selfie của khách → đặc trưng của khuôn mặt lớn nhất, hoặc null nếu không thấy mặt. */
export async function embedSelfie(blob) {
  const api = await loadSelfieDetector();
  await loadArc();
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close && bmp.close();
  let found = [];
  for (const inputSize of [416, 608, 320]) {
    found = await api.detectAllFaces(c, new api.TinyFaceDetectorOptions({ inputSize, scoreThreshold: 0.35 })).withFaceLandmarks();
    if (found.length) break;
  }
  if (!found.length) return null;
  found.sort((a, b) => b.detection.box.area - a.detection.box.area);
  const p = found[0].landmarks.positions;
  const kp5 = [center(p.slice(36, 42)), center(p.slice(42, 48)), [p[30].x, p[30].y], [p[48].x, p[48].y], [p[54].x, p[54].y]];
  return embed(c, kp5);
}

/** Nén 512 số thành 512 byte (base64) để lưu gọn. */
export function pack(d) {
  let s = '';
  for (let i = 0; i < DIM; i++) {
    const v = Math.max(-127, Math.min(127, Math.round(d[i] * SCALE)));
    s += String.fromCharCode(v < 0 ? v + 256 : v);
  }
  return btoa(s);
}
export const cosine = (a, b) => { let s = 0; for (let i = 0; i < DIM; i++) s += a[i] * b[i]; return s; };
