// 해부학 비율(cm)로 만든 가짜 손. 원근 카메라로 투영하고 떨림을 더해요.
/** @typedef {{x:number,y:number,z:number}} P3 */

/** 시드 고정 난수(가우스) @param {number} seed */
export function rng(seed) {
  let s = seed >>> 0;
  const u = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { u, g: () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u()) };
}

const MCP = [[2.7, 8.4, 0], [0.6, 8.8, 0.2], [-1.3, 8.2, 0.1], [-3.0, 7.2, -0.1]];
const BONES = [[4.2, 2.5, 2.1], [4.7, 2.9, 2.2], [4.3, 2.7, 2.2], [3.4, 2.0, 1.9]];
const SPREAD = [9, 1, -7, -16];
export const KNUCKLE_WIDTH_CM = Math.hypot(5.7, 1.2, 0.1); // 검지-새끼 뿌리 관절 사이의 실제 값

const OPEN = [8, 14, 10], FOLD = [78, 98, 55];
/** 엄지 관절 자리: 벌림 / 접음 / 척 */
const THUMB = {
  out: [[2.0, 1.8, 0.3], [3.7, 4.0, 0.6], [6.0, 6.0, 1.0], [7.8, 7.7, 1.1]],
  in: [[1.9, 1.8, 0.5], [3.2, 3.8, 1.2], [3.0, 6.1, 2.3], [1.0, 6.5, 2.8]],
  up: [[2.0, 1.8, 0.3], [3.8, 4.1, 0.6], [6.9, 4.8, 0.7], [9.5, 5.4, 0.7]],
};
/** [엄지, 검지, 중지, 약지, 새끼] */
export const POSES = {
  palm: ['out', 1, 1, 1, 1], five: ['out', 1, 1, 1, 1], four: ['in', 1, 1, 1, 1], three: ['in', 1, 1, 1, 0], three_thumb: ['out', 1, 1, 0, 0],
  two: ['in', 1, 1, 0, 0], one: ['in', 1, 0, 0, 0], fist: ['in', 0, 0, 0, 0], thumb: ['up', 0, 0, 0, 0], call: ['up', 0, 0, 0, 1], rock: ['in', 1, 0, 0, 1],
  // 물건을 쥔 손: 손가락이 반쯤 굽었어요
  grip: ['in', 0.45, 0.4, 0.4, 0.35], pinch: ['pinch', 1, 0.75, 0.7, 0.7], span: ['span', 0.9, 0.3, 0.2, 0.2],
};

/** 손 좌표계(cm)의 21점 @param {(string|number)[]} spec @param {number} gapCm */
function shape(spec, gapCm) {
  /** @type {number[][]} */ const p = [[0, 0, 0]];
  const [th, ...fs] = spec;
  /** @type {number[][][]} */ const fingers = [];
  fs.forEach((e, i) => {
    const ext = Number(e), flex = OPEN.map((o, k) => FOLD[k] + (o - FOLD[k]) * ext);
    if (i === 0 && th === 'pinch') { flex[0] = 38; flex[1] = 42; flex[2] = 22; }
    if (i === 0 && th === 'span') { flex[0] = 10; flex[1] = 25; flex[2] = 12; }
    const s = (SPREAD[i] * ext * Math.PI) / 180; let a = 0, q = MCP[i]; const out = [q];
    flex.forEach((f, k) => { a += (f * Math.PI) / 180; const L = BONES[i][k]; q = [q[0] + L * Math.sin(s) * Math.cos(a), q[1] + L * Math.cos(s) * Math.cos(a), q[2] + L * Math.sin(a)]; out.push(q); });
    fingers.push(out);
  });
  let thumb;
  if (th === 'pinch' || th === 'span') {
    const it = fingers[0][3], u = th === 'span' ? [0.45, -0.893, 0] : [0.55, -0.75, -0.36], n = Math.hypot(...u);
    const tip = it.map((v, k) => v + (u[k] / n) * gapCm), mcp = [3.7, 4.0, 1.0];
    thumb = [[2.0, 1.8, 0.4], mcp, mcp.map((v, k) => v + (tip[k] - v) * 0.55 + (k === 0 ? 0.7 : 0)), tip];
  } else thumb = THUMB[/** @type {'out'} */ (th)];
  return [...p, ...thumb, ...fingers.flat()];
}

/**
 * @typedef {Object} HandSpec
 * @property {string} [pose] @property {number} [roll] 화면에서 시계 방향(도) @property {number} [pitch] @property {number} [yaw]
 * @property {number} [cx] 손목 중심이 아니라 손바닥 중심의 화면 위치(0~1) @property {number} [cy] @property {number} [z] 카메라까지 cm
 * @property {number} [gapCm] @property {number} [jitter] 픽셀 @property {'Right'|'Left'} [side] @property {(string|number)[]} [spec] @property {number} [score]
 */
export const W = 640, H = 480, FOCAL = 560;

/** 한 프레임의 손 @param {HandSpec} o @param {{g:()=>number}} [r] */
export function hand(o, r = { g: () => 0 }) {
  const { pose = 'palm', roll = 0, pitch = 0, yaw = 0, cx = 0.5, cy = 0.5, z = 50, gapCm = 1.2, jitter = 0, side = 'Right', spec = POSES[/** @type {'palm'} */ (pose)], score = 0.95 } = o;
  const m = side === 'Left' ? -1 : 1, d = Math.PI / 180, [cr, sr, cp, sp, cw, sw] = [Math.cos(roll * d), Math.sin(roll * d), Math.cos(pitch * d), Math.sin(pitch * d), Math.cos(yaw * d), Math.sin(yaw * d)];
  const pts = shape(spec, gapCm).map(([x, y, q]) => {
    x *= m; y -= 5.5; // 손바닥 중심을 원점으로
    [x, q] = [x * cw + q * sw, -x * sw + q * cw];
    [y, q] = [y * cp - q * sp, y * sp + q * cp];
    // 화면 y는 아래로, z는 카메라 쪽이 음수예요
    const X = x * cr + y * sr, Y = x * sr - y * cr;
    return [X, Y, -q];
  });
  const px = pts.map(([X, Y, Q]) => { const k = FOCAL / (z + Q); return [cx * W + X * k + r.g() * jitter, cy * H + Y * k + r.g() * jitter, (Q * FOCAL) / z]; });
  const wz = pts[0][2] , jw = jitter * 0.0006;
  return {
    landmarks: px.map((p) => ({ x: p[0] / W, y: p[1] / H, z: (p[2] - (wz * FOCAL) / z) / W })),
    world: pts.map((p) => ({ x: p[0] / 100 + r.g() * jw, y: p[1] / 100 + r.g() * jw, z: p[2] / 100 + r.g() * jw * 2 })),
    handedness: side, score,
  };
}

/** 시간 함수로 연속 프레임을 만들어요. null이면 손이 없는 프레임 @param {number} ms @param {(t:number)=>HandSpec|null} fn @param {{fps?:number,seed?:number,t0?:number,jitter?:number}} [o] */
export function clip(ms, fn, { fps = 20, seed = 1, t0 = 0, jitter = 1.2 } = {}) {
  const r = rng(seed), out = [];
  for (let t = 0; t <= ms; t += 1000 / fps) { const s = fn(t); out.push({ t: t0 + t, width: W, height: H, hands: s ? [hand({ jitter, ...s }, r)] : [] }); }
  return out;
}
/** 여러 클립을 이어 붙여요 @param {ReturnType<typeof clip>[]} cs */
export function join(...cs) { let t = 0; return cs.flatMap((c) => { const base = t; t += c.at(-1).t + 50; return c.map((f) => ({ ...f, t: base + f.t })); }); }
