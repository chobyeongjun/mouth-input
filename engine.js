// 입 모양 엔진: 얼굴 점 -> 입 특징 -> 말 한 번 잘라내기 -> 가르친 말과 비교. 화면과 카메라를 모른다.

/** 특징으로 쓰는 표정 점수 */
export const SHAPES = ['jawOpen', 'mouthClose', 'mouthPucker', 'mouthFunnel', 'mouthRollLower', 'mouthRollUpper', 'mouthPressLeft', 'mouthPressRight', 'mouthStretchLeft', 'mouthStretchRight', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthUpperUpLeft', 'mouthUpperUpRight'];
/** 입술 점으로 재는 값의 수. 이 값들만 움직임을 재는 데 쓴다. */
export const GEOMETRY = 8;
/** 비교할 때 맞추는 길이 */
export const LENGTH = 32;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const size = (a) => Math.hypot(...a);
const unit = (a) => { const n = size(a) || 1; return a.map((v) => v / n); };

/**
 * 얼굴 점에서 고개 움직임을 뺀 입 특징을 만든다. 길이 단위는 두 눈꼬리 사이 거리다.
 * @param {{x:number,y:number,z:number}[]} points 얼굴 점 478개 (0~1)
 * @param {Record<string, number>} shapes 표정 점수
 * @param {number} aspect 영상 너비 / 높이
 */
export function mouthFeatures(points, shapes, aspect) {
  const at = (i) => [points[i].x * aspect, points[i].y, points[i].z * aspect];
  const eyes = sub(at(263), at(33));
  const scale = size(eyes);
  const right = unit(eyes);
  const rough = sub(at(2), at(168)); // 콧대에서 코밑: 말해도 거의 움직이지 않는다
  const down = unit(sub(rough, right.map((v) => v * dot(rough, right))));
  const front = cross(right, down);
  const origin = at(2);
  const local = (i) => { const p = sub(at(i), origin); return [dot(p, right) / scale, dot(p, down) / scale, dot(p, front) / scale]; };
  const gap = (a, b) => size(sub(local(a), local(b)));
  const geometry = [
    gap(13, 14), gap(0, 17), gap(78, 308), gap(61, 291),
    local(0)[1], local(17)[1], (local(61)[1] + local(291)[1]) / 2, local(152)[1],
  ];
  return [...geometry, ...SHAPES.map((name) => shapes[name] ?? 0)];
}

/** 연속된 입 움직임에서 말 한 번을 잘라낸다. */
export class Segmenter {
  constructor({ start = 0.55, stop = 0.3, quiet = 500, longest = 4500, before = 200 } = {}) {
    Object.assign(this, { start, stop, quiet, longest, before });
    this.reset();
  }

  reset() { this.frames = []; this.smooth = null; this.speed = 0; this.began = null; this.still = null; this.hits = 0; }

  /**
   * @param {number} t 밀리초
   * @param {number[]} features
   * @returns {{state:'waiting'|'moving'|'done', speed:number, frames?:{t:number,f:number[]}[]}}
   */
  push(t, features) {
    const last = this.frames.at(-1);
    if (last && t - last.t > 400) this.reset(); // 얼굴을 놓쳤다가 다시 찾음
    if (last && t <= last.t) return { state: this.began === null ? 'waiting' : 'moving', speed: this.speed };
    const prior = this.smooth;
    const dt = last ? (t - last.t) / 1000 : 0;
    const gain = 1 - Math.exp(-dt / 0.048); // 초당 몇 장이든 같은 시간만큼 고르게 한다
    this.smooth = prior ? features.map((v, i) => prior[i] + gain * (v - prior[i])) : [...features];
    if (prior && last) {
      let moved = 0;
      for (let i = 0; i < GEOMETRY; i++) moved += Math.abs(this.smooth[i] - prior[i]);
      this.speed += gain * (moved / dt - this.speed);
    }
    this.frames.push({ t, f: features });
    if (this.began === null) {
      this.hits = this.speed > this.start ? this.hits + 1 : 0;
      this.frames = this.frames.filter((x) => t - x.t <= this.before + 150);
      if (this.hits >= 2) { this.began = t; this.still = null; }
      return { state: this.began === null ? 'waiting' : 'moving', speed: this.speed };
    }
    if (this.speed < this.stop) this.still ??= t; else this.still = null;
    const quiet = this.still !== null && t - this.still >= this.quiet;
    if (!quiet && t - this.began < this.longest) return { state: 'moving', speed: this.speed };
    const end = quiet ? this.still + 100 : t;
    const frames = this.frames.filter((x) => x.t <= end);
    const long = end - this.began;
    const speed = this.speed;
    this.reset();
    return long < 250 ? { state: 'waiting', speed } : { state: 'done', speed, frames };
  }
}

/** 시간 길이가 다른 말을 LENGTH칸으로 맞추고, 쉬는 입을 0으로 둔다. 마지막 값은 길이(초)다. */
export function toSample(frames) {
  const t0 = frames[0].t;
  const span = Math.max(1, frames.at(-1).t - t0);
  const steps = [];
  let j = 0;
  for (let k = 0; k < LENGTH; k++) {
    const t = t0 + (span * k) / (LENGTH - 1);
    while (j < frames.length - 2 && frames[j + 1].t < t) j++;
    const a = frames[j], b = frames[Math.min(j + 1, frames.length - 1)];
    const w = b.t > a.t ? Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t))) : 0;
    steps.push(a.f.map((v, i) => v + w * (b.f[i] - v)));
  }
  const rest = steps[0].map((_, i) => (steps[0][i] + steps[1][i] + steps.at(-1)[i] + steps.at(-2)[i]) / 4);
  return { steps: steps.map((row) => row.map((v, i) => +(v - rest[i]).toFixed(4))), seconds: +(span / 1000).toFixed(3) };
}

/** 특징마다 크기를 맞추는 값. 가르친 말 전체에서 구한다. */
function spreads(samples) {
  const n = samples[0].steps[0].length;
  const sum = new Array(n).fill(0);
  let count = 0;
  for (const s of samples) for (const row of s.steps) { count++; row.forEach((v, i) => { sum[i] += v * v; }); }
  return sum.map((v, i) => Math.max(Math.sqrt(v / count), i < GEOMETRY ? 0.004 : 0.01));
}

/** 값과 기울기를 함께 쓰는 줄. 찍을 때마다 다른 입의 기준 위치는 평균으로 뺀다. */
function rows(sample, spread) {
  const scaled = sample.steps.map((row) => row.map((v, i) => v / spread[i] * (i < GEOMETRY ? 1 : 0.75)));
  const mean = scaled[0].map((_, i) => scaled.reduce((sum, row) => sum + row[i], 0) / scaled.length);
  const z = scaled.map((row) => row.map((v, i) => v - mean[i]));
  return z.map((row, k) => {
    const a = z[Math.max(0, k - 1)], b = z[Math.min(z.length - 1, k + 1)];
    return [...row, ...row.map((_, i) => (b[i] - a[i]) * 1.5)];
  });
}

/** 시간축을 조금 늘이고 줄이며 비교한 거리 */
export function dtw(a, b, band = 6, penalty = 0.1) {
  const n = a.length, m = b.length;
  let prev = new Array(m + 1).fill(Infinity);
  prev[0] = 0;
  for (let i = 1; i <= n; i++) {
    const cur = new Array(m + 1).fill(Infinity);
    for (let j = Math.max(1, i - band); j <= Math.min(m, i + band); j++) {
      let d = 0;
      for (let k = 0; k < a[0].length; k++) d += (a[i - 1][k] - b[j - 1][k]) ** 2;
      cur[j] = Math.sqrt(d / a[0].length) + Math.min(prev[j - 1], prev[j] + penalty, cur[j - 1] + penalty);
    }
    prev = cur;
  }
  return prev[m] / Math.max(n, m);
}

/** 가르친 말 가운데 가장 가까운 말을 찾는다. */
export class Matcher {
  /** @param {{text:string, samples:{steps:number[][], seconds:number}[]}[]} phrases */
  constructor(phrases) {
    this.phrases = phrases.filter((p) => p.samples.length);
    if (!this.phrases.length) return;
    this.spread = spreads(this.phrases.flatMap((p) => p.samples));
    this.known = this.phrases.map((p) => ({ text: p.text, samples: p.samples.map((s) => ({ rows: rows(s, this.spread), seconds: s.seconds })) }));
    // 같은 말끼리 얼마나 다른지로 '모르겠어요' 기준을 정한다
    const own = this.known.flatMap((p) => p.samples.length < 2 ? [] : p.samples.map((s, i) => this.#score(s, p.samples.filter((_, j) => j !== i))));
    own.sort((a, b) => a - b);
    this.usual = own.length ? own[own.length >> 1] : Infinity;
  }

  #score(sample, others) {
    const d = others.map((o) => dtw(sample.rows, o.rows) + 0.35 * Math.abs(Math.log(sample.seconds / o.seconds))).sort((a, b) => a - b);
    return d.length > 1 ? (d[0] + d[1]) / 2 : d[0];
  }

  /** @returns {{text:string|null, sure:boolean, ranked:{text:string,distance:number}[]}} */
  match(sample) {
    if (!this.known?.length) return { text: null, sure: false, ranked: [] };
    const s = { rows: rows(sample, this.spread), seconds: sample.seconds };
    const ranked = this.known.map((p) => ({ text: p.text, distance: this.#score(s, p.samples) })).sort((a, b) => a.distance - b.distance);
    const [first, second] = ranked;
    if (first.distance > this.usual * 2) return { text: null, sure: false, ranked };
    const clear = !second || first.distance < second.distance * 0.82;
    return { text: first.text, sure: clear && first.distance <= this.usual * 1.2, ranked };
  }

  /** 서로 헷갈리는 말 짝: 다른 말과의 거리가 같은 말끼리의 거리와 비슷하다 */
  lookalikes() {
    const pairs = [];
    this.known?.forEach((p, i) => this.known.slice(i + 1).forEach((q) => {
      const across = p.samples.map((s) => this.#score(s, q.samples));
      if (across.reduce((a, b) => a + b, 0) / across.length < this.usual * 1.2) pairs.push([p.text, q.text]);
    }));
    return pairs;
  }
}
