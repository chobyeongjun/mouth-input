// 나만의 손동작: 예시 3~5개로 배우고, 모르는 움직임은 거절해요. 학습 모델 없이 시간 맞춤 거리(DTW)만 써요.
import { classifyPose, extract, isValidHand } from './geometry.js';
/** @typedef {import('./geometry.js').HandFrame} HandFrame */
/** @typedef {{t:number, v:number[], x:number, y:number, s:number, pose:string}} Tick */
/** @typedef {{moving:boolean, size:number, ms:number, seq:number[][]}} Sample */
/** @typedef {{ok:true, count:number, need:number}|{ok:false, reason:'too_short'|'same_as_builtin'|'full', message:string}} AddResult */
/** @typedef {{version:1, gestures:Record<string,Sample[]>, background:Sample[]}} PersonalData */

const N = 24, BAND = 5, MIN_SAMPLES = 3, MAX_SAMPLES = 8, MAX_BG = 60, WIDTH = 12;
const clamp = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => Math.min(b, Math.max(a, v));

/** 한 프레임 → 비교용 값 @param {import('./geometry.js').HandFeatures} f @param {number} t @returns {Tick} */
export function toTick(f, t) {
  const thumb = Math.atan2(f.px[4].y - f.px[2].y, f.px[4].x - f.px[2].x);
  // 손가락 넷 + 엄지 + 집기 간격 + 손 방향 + 엄지 방향. 펴짐/접힘 차이가 1 정도가 되게 맞춰요
  const v = [...f.reach.map((r) => clamp((r - 0.9) / 0.75, 0, 1)), clamp((f.thumbOut - 0.6) / 0.55, 0, 1), clamp(f.gap, 0, 0.6), Math.cos(f.up) * 0.5, Math.sin(f.up) * 0.5, Math.cos(thumb) * 0.4, Math.sin(thumb) * 0.4];
  return { t, v, x: f.center.x, y: f.center.y, s: f.scale, pose: classifyPose(f) };
}
/** @param {HandFrame[]} frames @returns {Tick[]} */
const ticksOf = (frames) => frames.flatMap((f) => (isValidHand(f.hands?.[0]) ? [toTick(extract(f.hands[0], f.width ?? 640, f.height ?? 480), f.t)] : []));

/** @param {Tick[]} k */
const lasting = (k) => (k.length ? k[k.length - 1].t - k[0].t : 0);

/** 앞뒤의 멈춘 부분을 잘라요 @param {Tick[]} k */
function trim(k) {
  const fast = k.map((q, i) => { const p = k[Math.max(0, i - 2)]; return Math.hypot(q.x - p.x, q.y - p.y) / q.s / Math.max(0.001, (q.t - p.t) / 1000) > 0.9; });
  const a = fast.indexOf(true), b = fast.lastIndexOf(true);
  return a < 0 || k[b].t - k[a].t < 250 ? k : k.slice(Math.max(0, a - 2), b + 1);
}

/** @param {Tick[]} all @returns {Sample|null} */
export function toSample(all) {
  if (all.length < 5 || lasting(all) < 250) return null;
  const k = trim(all), s = [...k.map((q) => q.s)].sort((a, b) => a - b)[k.length >> 1];
  const xs = k.map((q) => q.x / s), ys = k.map((q) => q.y / s), size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const moving = size > 0.7, mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const ms = lasting(k); let j = 0;
  const seq = Array.from({ length: moving ? N : 1 }, (_, i) => {
    if (!moving) return [...k[0].v.map((__, c) => { const a = k.map((q) => q.v[c]).sort((p, q) => p - q); return a[a.length >> 1]; }), 0, 0];
    const t = k[0].t + (ms * i) / (N - 1); while (j < k.length - 2 && k[j + 1].t < t) j++;
    const u = clamp((t - k[j].t) / (k[j + 1].t - k[j].t || 1), 0, 1), mix = (/** @type {number} */ a, /** @type {number} */ b) => a + (b - a) * u;
    return [...k[j].v.map((a, c) => mix(a, k[j + 1].v[c]) * 0.7), ((mix(xs[j], xs[j + 1]) - mx) / size) * 2, ((mix(ys[j], ys[j + 1]) - my) / size) * 2];
  });
  return { moving, size, ms, seq: seq.map((r) => r.map((v) => +v.toFixed(4))) };
}

/** 두 예시의 거리. 0이면 같아요 @param {Sample} a @param {Sample} b */
export function distance(a, b) {
  if (a.moving !== b.moving) return Infinity;
  const d = (/** @type {number[]} */ p, /** @type {number[]} */ q) => Math.hypot(...p.map((v, i) => v - q[i]));
  if (!a.moving) return d(a.seq[0], b.seq[0]);
  let prev = Array(N + 1).fill(Infinity); prev[0] = 0;
  for (let i = 1; i <= N; i++) {
    const row = Array(N + 1).fill(Infinity);
    for (let j = Math.max(1, i - BAND); j <= Math.min(N, i + BAND); j++) row[j] = d(a.seq[i - 1], b.seq[j - 1]) + Math.min(prev[j - 1], prev[j] , row[j - 1]);
    prev = row;
  }
  return prev[N] / N + 0.25 * Math.abs(Math.log(a.size / b.size)) + 0.1 * Math.abs(Math.log(a.ms / b.ms));
}

/** @param {PersonalData} [saved] */
export function createPersonalGestures(saved) {
  if (saved && (saved.version !== 1 || !saved.gestures || !Array.isArray(saved.background) || !Object.values(saved.gestures).flat().every((s) => Array.isArray(s?.seq) && s.seq.length === (s.moving ? N : 1) && s.seq.every((r) => r.length === WIDTH && r.every(Number.isFinite))))) throw new Error('저장된 손동작을 읽을 수 없어요.');
  /** @type {Map<string,Sample[]>} */ const book = new Map(Object.entries(saved?.gestures ?? {}));
  /** @type {Sample[]} */ const background = [...(saved?.background ?? [])];
  /** @type {Map<string,number>|null} */ let limits = null;

  /** 동작마다 '이보다 멀면 모르는 동작' 선을 정해요 */
  function thresholds() {
    if (limits) return limits;
    limits = new Map();
    for (const [name, ss] of book) {
      if (ss.length < MIN_SAMPLES) continue;
      const own = ss.map((a, i) => Math.min(...ss.filter((_, j) => j !== i).map((b) => distance(a, b)))).filter(Number.isFinite);
      const others = [...book].filter(([n]) => n !== name).flatMap(([, o]) => o.flatMap((b) => ss.map((a) => distance(a, b))));
      const bg = background.flatMap((b) => ss.map((a) => distance(a, b)));
      // 예시끼리의 거리보다 넉넉하게, 다른 동작이나 평소 움직임보다는 확실히 가깝게
      limits.set(name, Math.min(clamp(1.6 * Math.max(0, ...own) + 0.06, 0.2, 0.5), 0.55 * Math.min(Infinity, ...others), 0.7 * Math.min(Infinity, ...bg)));
    }
    return limits;
  }
  /** @param {Sample|null} s @returns {{name:string|null, distance:number, limit:number, nearest:string|null}} */
  function matchSample(s) {
    /** @type {{name:string,d:number}[]} */ const rank = s ? [...thresholds().keys()].map((name) => ({ name, d: Math.min(...(book.get(name) ?? []).map((b) => distance(s, b))) })).sort((a, b) => a.d - b.d) : [];
    const [a, b] = rank, limit = a ? thresholds().get(a.name) ?? 0 : 0;
    const ok = !!a && a.d <= limit && (!b || a.d < 0.75 * b.d);
    return { name: ok ? a.name : null, distance: a?.d ?? Infinity, limit, nearest: a?.name ?? null };
  }
  return {
    /** @param {string} name @param {HandFrame[]} frames @returns {AddResult} */
    addSample(name, frames) {
      const k = ticksOf(frames), s = toSample(k), list = book.get(name) ?? [];
      if (!s) return { ok: false, reason: 'too_short', message: '손이 충분히 보이지 않았어요. 다시 해 주세요.' };
      if (list.length >= MAX_SAMPLES) return { ok: false, reason: 'full', message: '예시가 이미 충분해요.' };
      const share = (/** @type {string} */ p) => k.filter((q) => q.pose === p).length / k.length;
      const net = Math.abs(k[k.length - 1].x - k[0].x) / k[0].s;
      if (s.moving ? share('palm') > 0.6 && net > 1.3 && net > 0.8 * s.size : share('palm') > 0.6 || share('thumb_up') > 0.6) return { ok: false, reason: 'same_as_builtin', message: '이미 쓰는 기본 동작과 같아요. 다른 동작을 골라 주세요.' };
      list.push(s); book.set(name, list); limits = null;
      return { ok: true, count: list.length, need: Math.max(0, MIN_SAMPLES - list.length) };
    },
    /** 평소 요리하는 움직임을 넣어 두면 그 움직임은 거절해요 @param {HandFrame[]} frames */
    addBackground(frames) {
      const k = ticksOf(frames);
      for (let a = 0; a < k.length && background.length < MAX_BG; ) { let b = a; while (b < k.length && k[b].t - k[a].t < 1100) b++; const s = toSample(k.slice(a, b)); if (s) background.push(s); let n = a; while (n < k.length && k[n].t - k[a].t < 550) n++; a = Math.max(n, a + 1); }
      limits = null; return background.length;
    },
    /** @param {string} name */ remove(name) { limits = null; return book.delete(name); },
    /** @param {HandFrame[]} frames */ match: (frames) => matchSample(toSample(ticksOf(frames))),
    /** @param {Tick[]} ticks */ matchTicks: (ticks) => matchSample(toSample(ticks)),
    /** 헷갈리는 동작 쌍. 같은 동작의 예시끼리 거리와 견줘서 알려줘요 */
    conflicts() {
      const e = [...book].filter(([, s]) => s.length >= MIN_SAMPLES), out = [];
      const within = (/** @type {Sample[]} */ s) => Math.max(...s.map((a, i) => Math.min(...s.filter((_, j) => j !== i).map((b) => distance(a, b)))));
      for (let i = 0; i < e.length; i++) for (let j = i + 1; j < e.length; j++) { const d = Math.min(...e[i][1].flatMap((a) => e[j][1].map((b) => distance(a, b)))); if (d < Math.max(0.18, 1.5 * Math.max(within(e[i][1]), within(e[j][1])))) out.push({ a: e[i][0], b: e[j][0], distance: d }); }
      return out;
    },
    list: () => [...book].map(([name, s]) => ({ name, count: s.length, ready: s.length >= MIN_SAMPLES, limit: thresholds().get(name) ?? null })),
    /** @returns {PersonalData} */ toJSON: () => ({ version: 1, gestures: Object.fromEntries(book), background }),
  };
}

/** 이어지는 화면에서 동작 하나의 시작과 끝을 잘라요 */
export class Segmenter {
  /** @type {Tick[]} */ buf = []; moving = false; quietAt = -1; start = 0; staticDone = false; lastSeen = -Infinity; stillSince = -1;
  constructor() { this.reset(); }
  reset() { this.buf = []; this.moving = false; this.quietAt = -1; this.start = 0; this.staticDone = false; this.lastSeen = -Infinity; this.stillSince = -1; }
  /** @param {Tick|null} k @param {number} speed @param {number} t @returns {Tick[]|null} 끝난 구간 */
  update(k, speed, t) {
    if (!k) {
      if (t - this.lastSeen < 250) return null;
      const out = this.moving ? this.buf.slice(this.start) : null; this.reset(); return out && this.fits(out) ? out : null;
    }
    this.lastSeen = t; this.buf.push(k);
    while (this.buf.length > 160) { this.buf.shift(); this.start = Math.max(0, this.start - 1); }
    if (speed > 1) {
      this.quietAt = -1; this.stillSince = -1; this.staticDone = false;
      if (!this.moving) { this.moving = true; this.start = Math.max(0, this.buf.length - 4); }
    } else if (this.moving) {
      if (this.quietAt < 0) this.quietAt = t;
      if (t - this.quietAt >= 250) { const out = this.buf.slice(this.start); this.moving = false; this.stillSince = this.quietAt; return this.fits(out) ? out : null; }
    } else {
      if (this.stillSince < 0) this.stillSince = t;
      if (!this.staticDone && t - this.stillSince >= 600) { this.staticDone = true; return this.buf.filter((q) => q.t >= t - 500); }
    }
    return null;
  }
  /** @param {Tick[]} k */ fits(k) { const ms = lasting(k); return ms > 350 && ms < 3500; }
}
