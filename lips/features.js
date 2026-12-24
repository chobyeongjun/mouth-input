// 얼굴 결과 한 장 -> 고개 움직임을 뺀 입 특징. 화면도 카메라도 모르는 순수 계산이다.

/**
 * @typedef {Object} FaceFrame
 * @property {number} t 밀리초
 * @property {{x:number,y:number,z:number}[]} landmarks 얼굴 점 478개 (0~1)
 * @property {Record<string, number>} blendshapes 표정 점수
 * @property {ArrayLike<number>|null} [matrix] 얼굴 자세 행렬. 지금은 쓰지 않는다(점으로 직접 자세를 뺀다)
 * @property {number} [aspect] 영상 너비 / 높이. 없으면 4/3
 * @property {Uint8Array} [mouth] 48x32 흑백 입 조각. 없으면 조각 특징은 0
 */
/** @typedef {{t:number, v:number[]}} LipFrame */

/** 말할 때 쓰는 표정 점수 */
export const SHAPES = ['jawOpen', 'mouthClose', 'mouthPucker', 'mouthFunnel', 'mouthRollLower', 'mouthRollUpper', 'mouthPressLeft', 'mouthPressRight', 'mouthStretchLeft', 'mouthStretchRight', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthUpperUpLeft', 'mouthUpperUpRight'];

/** 안쪽 입술 윤곽에서 고른 점 8개. 입안 넓이를 잰다. */
const INNER = [78, 81, 13, 311, 308, 402, 14, 178];

const TEXTURE_X = 8, TEXTURE_Y = 6; // 가로 8, 세로 6개의 저주파
const CROP_W = 48, CROP_H = 32;

const GEOMETRY = 10;
/** 입 조각 특징 수: 저주파 48개 + 밝기 제곱 평균 1개(나중에 말 단위로 밝기를 맞출 때 쓴다) */
const TEXTURE = TEXTURE_X * TEXTURE_Y + 1;
/** 특징 묶음의 자리 [시작, 끝) */
export const CHANNELS = {
  geometry: [0, GEOMETRY],
  shapes: [GEOMETRY, GEOMETRY + SHAPES.length],
  texture: [GEOMETRY + SHAPES.length, GEOMETRY + SHAPES.length + TEXTURE],
};
/** 자주 쓰는 값의 자리. 길이 단위는 두 눈꼬리 사이 거리다. */
export const INDEX = { gap: 0, height: 1, innerWidth: 2, width: 3, upper: 4, lower: 5, corner: 6, jaw: 7, protrusion: 8, area: 9 };

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const size = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const n = size(a); return a.map((v) => v / n); };

/**
 * 눈꼬리와 코로 얼굴 좌표계를 세우고 그 안에서 입을 잰다. 눈과 코는 말해도 거의 움직이지 않는다.
 * @param {FaceFrame} frame
 * @returns {LipFrame|null} 얼굴 점이 쓸 수 없으면 null
 */
export function lipFrame(frame) {
  const points = frame.landmarks;
  if (!points || points.length < 468) return null;
  const aspect = frame.aspect ?? 4 / 3;
  const at = (i) => [points[i].x * aspect, points[i].y, points[i].z * aspect];
  const eyes = sub(at(263), at(33));
  const scale = size(eyes);
  const origin = at(2);
  const rough = sub(origin, at(168));
  if (!(scale > 1e-4) || !(size(cross(eyes, rough)) > 1e-8)) return null;
  const right = unit(eyes);
  const down = unit(sub(rough, right.map((v) => v * dot(rough, right))));
  const front = cross(right, down);
  const local = (i) => { const p = sub(at(i), origin); return [dot(p, right) / scale, dot(p, down) / scale, dot(p, front) / scale]; };
  const gap = (a, b) => size(sub(local(a), local(b)));
  const left = local(61), other = local(291), top = local(0), bottom = local(17);
  const inner = INNER.map(local);
  let area = 0;
  inner.forEach((p, i) => { const q = inner[(i + 1) % inner.length]; area += p[0] * q[1] - q[0] * p[1]; });
  const v = [
    gap(13, 14), gap(0, 17), gap(78, 308), gap(61, 291),
    top[1], bottom[1], (left[1] + other[1]) / 2, local(152)[1],
    (top[2] + bottom[2] - left[2] - other[2]) / 2, Math.sqrt(Math.abs(area) / 2),
    ...SHAPES.map((name) => frame.blendshapes?.[name] ?? 0),
    ...(frame.mouth ? mouthTexture(frame.mouth) : NO_TEXTURE),
  ];
  return v.every(Number.isFinite) ? { t: frame.t, v } : null;
}

const NO_TEXTURE = new Array(TEXTURE).fill(0);
const cosines = (n, k) => Array.from({ length: k }, (_, u) => Float64Array.from({ length: n }, (_, x) => Math.cos((Math.PI * (x + 0.5) * u) / n)));
const COS_X = cosines(CROP_W, TEXTURE_X), COS_Y = cosines(CROP_H, TEXTURE_Y);

/** 흑백 입 조각을 저주파 값 48개로 줄인다(DCT). 이와 입안의 어두움이 여기에 담긴다. 밝기는 아직 맞추지 않는다. */
export function mouthTexture(crop) {
  const n = CROP_W * CROP_H;
  let square = 0;
  for (let i = 0; i < n; i++) square += crop[i] * crop[i];
  const columns = COS_X.map((c) => {
    const out = new Float64Array(CROP_H);
    for (let y = 0; y < CROP_H; y++) { let s = 0; for (let x = 0; x < CROP_W; x++) s += crop[y * CROP_W + x] * c[x]; out[y] = s; }
    return out;
  });
  const out = [];
  for (const cosY of COS_Y) for (const column of columns) {
    let s = 0;
    for (let y = 0; y < CROP_H; y++) s += column[y] * cosY[y];
    out.push(s / n);
  }
  out.push(square / n);
  return out;
}

/** 입 조각이 들어 있는 장인지 */
export const hasTexture = (/** @type {number[]} */ v) => v[CHANNELS.texture[1] - 1] > 0;

/**
 * 말 한 번 안에서 밝기와 대비를 맞춘 조각 특징. 장마다 맞추면 입이 벌어진 정도까지 지워지므로 말 단위로 맞춘다.
 * @param {number[][]} rows lipFrame의 v 여러 장
 * @returns {number[][]} 장마다 48개
 */
export function levelTexture(rows) {
  const [from, to] = CHANNELS.texture;
  let mean = 0, square = 0;
  for (const v of rows) { mean += v[from]; square += v[to - 1]; }
  mean /= rows.length;
  const spread = Math.sqrt(Math.max(square / rows.length - mean * mean, 0)) + 4; // 4: 거의 한 색이면 잡음이 커지지 않게
  return rows.map((v) => v.slice(from, to - 1).map((x, i) => ((i ? x : x - mean) * 2) / spread));
}

// 입 사진 옮기기. 저주파 값만으로 옮기므로 원래 사진이 없어도 된다.
const SHIFT_X = 6, SHIFT_Y = 4; // 찾아볼 거리(칸)
/** cosine 값들을 d칸 옮기는 표. 사진 밖은 가장자리 값으로 채운다. */
function shiftTable(cos, n, d) {
  return cos.map((a) => cos.map((b, u) => { let s = 0; for (let x = 0; x < n; x++) s += a[x] * b[Math.min(n - 1, Math.max(0, x + d))]; return ((u ? 2 : 1) * s) / n; }));
}
const TABLE_X = Array.from({ length: 2 * SHIFT_X + 1 }, (_, i) => shiftTable(COS_X, CROP_W, i - SHIFT_X));
const TABLE_Y = Array.from({ length: 2 * SHIFT_Y + 1 }, (_, i) => shiftTable(COS_Y, CROP_H, i - SHIFT_Y));

/**
 * 조각 특징 48개를 사진을 [x, y]칸 옮긴 것처럼 바꾼다.
 * @param {number[]} row @param {[number, number]} by
 */
export function shiftTexture(row, [dx, dy]) {
  if (!dx && !dy) return row;
  const ax = TABLE_X[dx + SHIFT_X], ay = TABLE_Y[dy + SHIFT_Y], half = new Array(row.length), out = new Array(row.length);
  for (let v = 0; v < TEXTURE_Y; v++) for (let a = 0; a < TEXTURE_X; a++) { let s = 0; for (let u = 0; u < TEXTURE_X; u++) s += ax[a][u] * row[v * TEXTURE_X + u]; half[v * TEXTURE_X + a] = s; }
  for (let b = 0; b < TEXTURE_Y; b++) for (let a = 0; a < TEXTURE_X; a++) { let s = 0; for (let v = 0; v < TEXTURE_Y; v++) s += ay[b][v] * half[v * TEXTURE_X + a]; out[b * TEXTURE_X + a] = s; }
  return out;
}

/** 밝기의 기울기만 견준다. 한쪽에서 비추는 빛에 덜 속는다. */
const EDGES = Array.from({ length: TEXTURE_X * TEXTURE_Y }, (_, i) => { const u = i % TEXTURE_X, v = Math.floor(i / TEXTURE_X); return (u ? 2 : 1) * (v ? 2 : 1) * ((u / CROP_W) ** 2 + (v / CROP_H) ** 2); });
const overlap = (a, b) => EDGES.reduce((s, w, i) => s + w * a[i] * b[i], 0);

/**
 * 평균 사진 picture를 몇 칸 옮겨야 goal과 가장 잘 겹치는지 찾는다.
 * @param {number[]} picture @param {number[]} goal @returns {[number, number]}
 */
export function pictureShift(picture, goal) {
  let best = -Infinity, by = /** @type {[number, number]} */ ([0, 0]);
  for (let y = -SHIFT_Y; y <= SHIFT_Y; y++) for (let x = -SHIFT_X; x <= SHIFT_X; x++) {
    const moved = shiftTexture(picture, [x, y]);
    const score = overlap(moved, goal) / Math.sqrt(overlap(moved, moved) * overlap(goal, goal) + 1e-12) - 0.0005 * (x * x + y * y); // 비슷하면 덜 옮긴다
    if (score > best) { best = score; by = [x, y]; }
  }
  return by;
}
