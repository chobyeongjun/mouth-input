// 손 21점에서 회전과 거리에 흔들리지 않는 특징을 뽑아요. DOM이나 MediaPipe에 기대지 않아요.
/**
 * @typedef {{x:number,y:number,z:number}} Landmark
 * @typedef {{landmarks:Landmark[], world:Landmark[], handedness?:string, score?:number}} HandInput
 * @typedef {{t:number, hands:HandInput[], width?:number, height?:number}} HandFrame
 * @typedef {{x:number,y:number}} Px
 * @typedef {'none'|'palm'|'thumb_up'|'pinch'|'point'|'fist'|'other'} Pose
 * @typedef {Object} HandFeatures
 * @property {Px[]} px 화면 픽셀 좌표 21점 @property {number} scale 손목-중지 뿌리 길이(픽셀). 옆으로 기울어도 덜 줄어들게 손바닥 너비로 보정해요
 * @property {Px} center 손바닥 중심(픽셀) @property {number[]} reach 검지~새끼가 펴진 정도(접힘 약 0.9, 펴짐 약 1.7)
 * @property {number} thumbOut 엄지 끝에서 새끼 뿌리까지(손바닥 길이 기준) @property {number} thumbBend @property {number} gap 엄지-검지 끝 간격(2차원, 손바닥 길이 기준)
 * @property {number} facing 손바닥 면이 카메라를 마주 보는 정도(0~1) @property {number} thumbUp 엄지가 화면 위쪽에서 벗어난 각(도)
 * @property {number} thumbTop 엄지 끝이 나머지 손보다 얼마나 위에 있는지(손바닥 길이 기준) @property {number} up 손목→중지 방향의 화면 각(라디안) @property {number} outside 화면 밖으로 나간 점 수
 * @property {number} score @property {number} side 손바닥이 보이면 음수, 손등이 보이면 양수(약 ±0.5). 왼손/오른손 판정이 틀리면 뒤집혀요
 */
const DEG = 180 / Math.PI;
/** 손바닥 길이:너비(손목-중지 뿌리 / 검지-새끼 뿌리). 합성 손이 아니라 HaGRID 월드 좌표 중앙값에 맞춰요 */
export const PALM_ASPECT = 1.5;
export const PALM = [0, 5, 9, 13, 17];

const sub = (/** @type {Landmark} */ a, /** @type {Landmark} */ b) => [a.x - b.x, a.y - b.y, a.z - b.z];
const len = (/** @type {number[]} */ v) => Math.hypot(...v);
const dist = (/** @type {Landmark} */ a, /** @type {Landmark} */ b) => len(sub(a, b));
/** 두 벡터 사이 각(도) @param {number[]} a @param {number[]} b */
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.reduce((s, v, i) => s + v * b[i], 0) / (len(a) * len(b) || 1)))) * DEG;
export const d2 = (/** @type {Px} */ a, /** @type {Px} */ b) => Math.hypot(a.x - b.x, a.y - b.y);

/** @param {HandInput|undefined} h @returns {h is HandInput} */
export const isValidHand = (h) => !!h && [h.landmarks, h.world].every((p) => Array.isArray(p) && p.length === 21 && p.every((q) => q && Number.isFinite(q.x) && Number.isFinite(q.y) && Number.isFinite(q.z)));

/** 손바닥 면의 법선이 카메라 축과 이루는 각(도) @param {Landmark[]} w */
export function palmTilt(w) {
  const a = sub(w[5], w[0]), b = sub(w[17], w[0]);
  const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return Math.acos(Math.min(1, Math.abs(n[2]) / (len(n) || 1))) * DEG;
}

/** @param {HandInput} h @param {number} W @param {number} H @returns {HandFeatures} */
export function extract(h, W, H) {
  const w = h.world, px = h.landmarks.map((p) => ({ x: p.x * W, y: p.y * H }));
  const palm = dist(w[0], w[9]) || 1e-6;
  const scale = Math.max(d2(px[0], px[9]), d2(px[5], px[17]) * PALM_ASPECT, 1e-6);
  const center = { x: PALM.reduce((s, i) => s + px[i].x, 0) / 5, y: PALM.reduce((s, i) => s + px[i].y, 0) / 5 };
  const tip = px[4], base = px[2];
  const others = px.filter((_, i) => i > 4 || i === 0);
  return {
    px, scale, center,
    reach: [5, 9, 13, 17].map((m) => dist(w[m + 3], w[0]) / (dist(w[m], w[0]) || 1e-6)),
    thumbOut: dist(w[4], w[17]) / palm,
    thumbBend: angle(sub(w[2], w[1]), sub(w[3], w[2])) + angle(sub(w[3], w[2]), sub(w[4], w[3])),
    gap: d2(px[4], px[8]) / scale,
    facing: Math.cos(palmTilt(w) / DEG),
    thumbUp: Math.abs(Math.atan2(tip.x - base.x, base.y - tip.y)) * DEG,
    thumbTop: (Math.min(...others.map((p) => p.y)) - tip.y) / scale,
    up: Math.atan2(px[9].y - px[0].y, px[9].x - px[0].x),
    outside: px.reduce((n, p) => n + +(p.x < 0 || p.y < 0 || p.x > W || p.y > H), 0),
    score: h.score ?? 1,
    side: (((px[5].x - px[0].x) * (px[17].y - px[0].y) - (px[5].y - px[0].y) * (px[17].x - px[0].x)) / scale ** 2) * (/^left$/i.test(h.handedness ?? '') ? -1 : 1),
  };
}

/** 문턱값. eval/hand/tune.mjs가 HaGRID 표본의 개발용 절반 사람만 보고 골랐어요. 펴짐과 접힘 사이는 '모름'이에요. */
export const LIMITS = { extended: 1.52, folded: 1.4, thumbOut: 0.98, thumbIn: 0.82 };

/** 손가락마다 true=펴짐, false=접힘, null=모름. 순서는 엄지~새끼 @param {HandFeatures} f @returns {(boolean|null)[]} */
export function fingerStates(f) {
  const tri = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => (v >= hi ? true : v <= lo ? false : null);
  return [tri(f.thumbOut, LIMITS.thumbIn, LIMITS.thumbOut), ...f.reach.map((r) => tri(r, LIMITS.folded, LIMITS.extended))];
}

const COUNTS = new Map([['01000', 1], ['01100', 2], ['01110', 3], ['11100', 3], ['01111', 4], ['11111', 5]]);
/** 손가락 수. 조금이라도 애매하면 null @param {HandFeatures} f @returns {number|null} */
export function countFingers(f) {
  if (f.gap < 0.35) return null; // 집은 손은 세지 않아요
  const s = fingerStates(f);
  // 엄지는 가장 자주 틀려요. 4와 5는 엄지로만 갈리니까 꼭 확실해야 하고, 1과 2는 엄지가 확실히 벌어지지만 않으면 돼요
  if (s[0] === null && s[2] !== null && !(s[1] && s[2] && s[3] && s[4])) s[0] = false;
  return s.includes(null) ? null : COUNTS.get(s.map(Number).join('')) ?? null;
}

/** 손을 카메라에 일부러 보여 준 자세인지: 손바닥 쪽이 보이고 손가락이 위로 @param {HandFeatures} f */
export const isPresented = (f) => f.side < -0.2 && -Math.sin(f.up) > 0.64;

/** 한 프레임의 손 모양 @param {HandFeatures} f @returns {Pose} */
export function classifyPose(f) {
  const [, i, m, r, p] = fingerStates(f);
  if (f.gap < 0.24 && f.reach[0] > 0.98 && f.reach[0] < 1.62) return 'pinch';
  if (i && m && r && p && f.facing > 0.5 && f.thumbOut > 0.7) return 'palm';
  if (i === false && m === false && r === false && p === false) {
    if (f.thumbOut > 1.02 && f.thumbBend < 60 && f.thumbUp < 45 && f.thumbTop > 0.3) return 'thumb_up';
    return f.thumbOut < LIMITS.thumbOut ? 'fist' : 'other';
  }
  if (i && !m && !r && !p) return 'point';
  return 'other';
}
