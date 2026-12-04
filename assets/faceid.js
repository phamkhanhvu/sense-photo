// Nhận diện khuôn mặt để tìm "ảnh có tôi".
// Mỗi khuôn mặt được đổi thành 128 con số (đặc trưng). Trạm tính cho ảnh sự kiện, điện thoại khách tính cho ảnh selfie,
// máy chủ so hai bên. Dùng face-api (MIT), mô hình nằm sẵn trên hosting.
const BASE = new URL('./vendor/faceapi/', import.meta.url).href;
let api = null, recog = null, detect = null;

export async function loadRecognizer(withDetector) {
  if (!api) api = await import(`${BASE}face-api.esm.js`);
  if (!recog) recog = api.nets.faceRecognitionNet.loadFromUri(`${BASE}model`);
  await recog;
  if (withDetector) {
    if (!detect) detect = Promise.all([api.nets.tinyFaceDetector.loadFromUri(`${BASE}model`), api.nets.faceLandmark68Net.loadFromUri(`${BASE}model`)]);
    await detect;
  }
}

const center = (pts) => {
  let x = 0, y = 0;
  for (const p of pts) { x += p.x !== undefined ? p.x : p[0]; y += p.y !== undefined ? p.y : p[1]; }
  return [x / pts.length, y / pts.length];
};

/**
 * Cắt khuôn mặt theo đúng cách face-api căn (dựa vào tâm hai mắt và miệng) rồi tính đặc trưng.
 * @returns {Promise<Float32Array|null>} 128 số
 */
export async function descriptorFromPoints(source, eyeA, eyeB, mouth) {
  const dist = (p) => Math.hypot(mouth[0] - p[0], mouth[1] - p[1]);
  const size = Math.floor((dist(eyeA) + dist(eyeB)) / 2 / 0.45);
  if (size < 24) return null;
  const cx = (eyeA[0] + eyeB[0] + mouth[0]) / 3, cy = (eyeA[1] + eyeB[1] + mouth[1]) / 3;
  const x = Math.floor(Math.max(0, cx - 0.5 * size)), y = Math.floor(Math.max(0, cy - 0.43 * size));
  const w = Math.min(size, source.width - x), h = Math.min(size, source.height - y);
  if (w < 20 || h < 20) return null;
  const c = document.createElement('canvas');
  c.width = 150; c.height = 150;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, x, y, w, h, 0, 0, Math.round((150 * w) / size), Math.round((150 * h) / size));
  const d = await api.nets.faceRecognitionNet.computeFaceDescriptor(c);
  return d instanceof Float32Array ? d : null;
}

/** Ảnh selfie của khách → đặc trưng của khuôn mặt lớn nhất, hoặc null nếu không thấy mặt. */
export async function descriptorFromSelfie(blob) {
  const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const k = Math.min(1, 960 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close && bmp.close();
  let found = [];
  for (const inputSize of [416, 608]) {
    found = await api.detectAllFaces(c, new api.TinyFaceDetectorOptions({ inputSize, scoreThreshold: 0.35 })).withFaceLandmarks();
    if (found.length) break;
  }
  if (!found.length) return null;
  found.sort((a, b) => b.detection.box.area - a.detection.box.area);
  const lm = found[0].landmarks;
  return descriptorFromPoints(c, center(lm.getLeftEye()), center(lm.getRightEye()), center(lm.getMouth()));
}

/** Nén 128 số thực thành 128 byte (base64) để lưu gọn. Máy chủ dùng cùng tỉ lệ 200. */
export function pack(d) {
  let s = '';
  for (let i = 0; i < 128; i++) {
    const v = Math.max(-127, Math.min(127, Math.round(d[i] * 200)));
    s += String.fromCharCode(v < 0 ? v + 256 : v);
  }
  return btoa(s);
}
export const distance = (a, b) => { let s = 0; for (let i = 0; i < 128; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); };
