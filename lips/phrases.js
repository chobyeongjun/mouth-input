// 내가 가르친 말만 알아보는 엔진. 입이 바뀌는 모습을 고른 시간 간격으로 놓고, 시간축을 늘이고 줄이며(DTW) 비교한다.
// 말을 자른 자리가 조금씩 달라도 되도록 멈춘 장은 가볍게 보고, 앞뒤 몇 장은 건너뛸 수 있게 한다.
import { CHANNELS, hasTexture, levelTexture, pictureShift, shiftTexture } from './features.js';

/** @typedef {import('./features.js').LipFrame} LipFrame */
/** @typedef {{geometry:number[][], texture:number[][]|null, seconds:number}} Sample */
/** @typedef {{text:string, probability:number, distance:number}} Ranked */
/** @typedef {{decision:'sure'|'ask'|'unknown', text:string|null, confidence:number, ranked:Ranked[], evidence?:{near:number, clear:number}}} Recognition
 *   sure: 바로 써도 된다. ask: "이 말이 맞나요?"를 묻는다. unknown: 모르는 말이다(text는 null). */
/** @typedef {{kind:'few'|'alike', texts:string[], message:string}} Advice */
/** @typedef {{moves:Float64Array[], weight:Float64Array}} Motion 장마다 특징이 바뀐 양과 그 장의 무게 */

const LENGTH = 32; // 저장할 때 적어도 이만큼 나눈다
const STEP = 33; // 비교할 때 한 장의 시간(ms). 말 길이를 억지로 맞추지 않아야 잘린 자리가 달라도 가운데가 어긋나지 않는다
const BAND = 15; // 길이 차이에 더해 이 장 수까지만 어긋나게 맞춘다
const EDGE = 7; // 앞뒤에서 건너뛸 수 있는 장 수(약 0.23초). 더 늘리면 짧은 말끼리 헷갈린다
const SKIP = 0.9; // 건너뛰는 값. 같은 말끼리 보통 다른 정도의 몇 배인지
const STILL = 0.1; // 멈춘 장의 무게. 가장 많이 움직인 장이 1이다
const HUB = 0.7; // 아무 말과나 가까운 말에서 덜어 내는 정도
const OWN = 0.7; // '얼마나 가까운지'를 잴 때 그 말만의 흩어짐을 보는 몫. 나머지는 모든 말의 흩어짐이다
export const ENOUGH = 3; // 말마다 적어도 이만큼 가르친다
export const PLENTY = 5;
/** 다른 말과의 거리가 같은 말끼리 거리의 이 배수보다 가까우면 헷갈린다고 본다. s1에서 정했다. */
const ALIKE = 1.1;

/** 가르치지 않은 말을 바로 받아들이거나 바로 틀리는 일이 드물도록 높게 잡았다. 애매하면 되묻는다. s1에서 정했다. */
export const SURE = 0.9, ASK = 0.35;
const ALONE = 0.08; // 말을 하나만 가르쳤을 때 '2등과의 차이' 대신 쓰는 값. 견줄 말이 없으니 거의 늘 되묻게 된다

/**
 * 확률 식의 계수. 엔진이 스스로 자른 GRID 화자 s1의 말에서만 맞췄다(eval/lips/calibrate.mjs). 한국어 소리 없는 말에서는 재지 않았다.
 * p = 1 / (1 + exp(-(bias + near * 가까움 + clear * 2등과의 차이)))
 */
export const CALIBRATION = { bias: 6.58, near: -6.72, clear: 15.05 };

/** 저장했다 불러온 한 번이 온전한지. 망가진 것을 섞으면 나중에 알아볼 때 이유 없이 틀리거나 멈춘다. @returns {s is Sample} */
export function isSample(/** @type {any} */ s) {
  const table = (/** @type {any} */ rows, /** @type {number} */ width) => Array.isArray(rows) && rows.length > 1 && rows.every((r) => Array.isArray(r) && r.length === width && r.every(Number.isFinite));
  const [from, to] = CHANNELS.geometry, [first, end] = CHANNELS.texture;
  return !!s && Number.isFinite(s.seconds) && s.seconds > 0 && table(s.geometry, to - from) && (s.texture === null || (table(s.texture, end - first - 1) && s.texture.length === s.geometry.length));
}

/**
 * 줄들을 처음부터 끝까지 고른 간격의 n줄로 다시 나눈다.
 * @param {number[][]} rows @param {(i:number) => number} at 줄의 시각 @param {number} n
 */
function respace(rows, at, n) {
  const t0 = at(0), span = at(rows.length - 1) - t0;
  let j = 0;
  return Array.from({ length: n }, (_, k) => {
    const t = t0 + (span * k) / (n - 1);
    while (j < rows.length - 2 && at(j + 1) < t) j++;
    const w = Math.min(1, Math.max(0, (t - at(j)) / (at(j + 1) - at(j))));
    return rows[j].map((v, i) => v + w * (rows[j + 1][i] - v));
  });
}

/**
 * 말 한 번의 장들을 저장하기 좋은 크기로 줄인다. 영상은 담기지 않는다.
 * @param {LipFrame[]} frames
 * @returns {Sample}
 */
export function makeSample(frames) {
  if (frames.length < 4) throw new Error('말이 너무 짧아요');
  const span = frames[frames.length - 1].t - frames[0].t, n = Math.max(LENGTH, Math.round(span / STEP) + 1);
  const rows = frames.map((f) => f.v), [from, to] = CHANNELS.geometry;
  const fit = (/** @type {number[][]} */ values) => respace(values, (i) => frames[i].t, n).map((r) => r.map((v) => Math.round(v * 1e4) / 1e4));
  return {
    geometry: fit(rows.map((v) => v.slice(from, to))),
    texture: rows.every(hasTexture) ? fit(levelTexture(rows)) : null,
    seconds: Math.round(span) / 1000,
  };
}

const average = (/** @type {number[][]} */ rows) => rows[0].map((_, i) => rows.reduce((s, r) => s + r[i], 0) / rows.length);

/** 장마다 앞뒤 장 사이에서 바뀐 양. 찍을 때마다 다른 입의 기준 위치와 고정된 조명은 저절로 빠진다. */
function changes(/** @type {Sample} */ sample, /** @type {'texture'|'geometry'} */ channel) {
  const all = /** @type {number[][]} */ (sample[channel]), gap = sample.seconds / (all.length - 1);
  const rows = respace(all, (i) => i * gap, Math.max(4, Math.round((sample.seconds * 1000) / STEP) + 1));
  return rows.map((r, k) => { const a = rows[Math.max(0, k - 1)], b = rows[Math.min(rows.length - 1, k + 1)]; return r.map((_, i) => b[i] - a[i]); });
}

/** 특징마다 크기를 맞추는 값. 가르친 말에서만 구한다. */
function scales(/** @type {number[][][]} */ all) {
  const n = all[0][0].length, square = new Array(n).fill(0);
  let count = 0;
  for (const rows of all) for (const r of rows) { count++; for (let i = 0; i < n; i++) square[i] += r[i] * r[i]; }
  const spread = square.map((s) => Math.sqrt(s / count));
  const floor = 0.3 * Math.sqrt(spread.reduce((s, v) => s + v * v, 0) / n) + 1e-6; // 거의 안 움직이는 특징의 잡음이 커지지 않게
  return spread.map((s) => 1 / (s + floor));
}

/** @param {number[][]} rows @param {number[]} scale @returns {Motion} 많이 움직인 장일수록 무겁게 본다 */
function motionOf(rows, scale) {
  const moves = rows.map((r) => Float64Array.from(r, (v, i) => v * scale[i]));
  const size = moves.map((r) => Math.sqrt(r.reduce((s, v) => s + v * v, 0) / r.length)), n = size.length;
  const smooth = size.map((v, k) => (size[Math.max(0, k - 1)] + v + size[Math.min(n - 1, k + 1)]) / 3);
  const top = [...smooth].sort((a, b) => a - b)[Math.floor(0.75 * (n - 1))] + 1e-9;
  return { moves, weight: Float64Array.from(smooth, (v) => STILL + (1 - STILL) * Math.min(1, v / top)) };
}

/**
 * 시간축을 늘이고 줄이며 비교한 거리. 어느 길로 맞춰도 무게의 합이 같아서 길이가 다른 말끼리도 견줄 수 있다.
 * @param {Motion} a @param {Motion} b @param {number} [skip] 앞뒤 EDGE장까지 건너뛸 때 무게 1마다 내는 값. Infinity면 건너뛰지 않는다
 */
export function motionDistance(a, b, skip = Infinity) {
  const n = a.moves.length, m = b.moves.length, c = a.moves[0].length, u = a.weight, w = b.weight, band = BAND + Math.abs(n - m);
  const edge = skip < Infinity ? EDGE : 0;
  let prior = new Float64Array(m + 1).fill(Infinity), row = new Float64Array(m + 1), total = 0, best = Infinity;
  prior[0] = 0;
  for (let j = 1; j <= Math.min(m, edge); j++) prior[j] = prior[j - 1] + skip * w[j - 1];
  for (const v of u) total += v;
  for (const v of w) total += v;
  let left = 0; // a에 남은 무게
  for (let i = Math.max(0, n - edge); i < n; i++) left += u[i];
  for (let i = 1; i <= n; i++) {
    row.fill(Infinity);
    row[0] = i <= edge ? prior[0] + skip * u[i - 1] : Infinity;
    const x = a.moves[i - 1], p = u[i - 1];
    for (let j = Math.max(1, i - band); j <= Math.min(m, i + band); j++) {
      const y = b.moves[j - 1], q = w[j - 1];
      let d = 0;
      for (let k = 0; k < c; k++) { const e = x[k] - y[k]; d += e * e; }
      d = Math.sqrt(d / c);
      row[j] = Math.min(prior[j - 1] + d * (p + q), prior[j] + d * p, row[j - 1] + d * q);
    }
    if (i > n - edge) left -= p;
    if (i >= n - edge && i < n) best = Math.min(best, row[m] + skip * left);
    [prior, row] = [row, prior];
  }
  best = Math.min(best, prior[m]);
  for (let j = m - 1, rest = 0; j >= Math.max(0, m - edge); j--) { rest += skip * w[j]; best = Math.min(best, prior[j] + rest); }
  return best / total;
}

const mean = (/** @type {number[]} */ v) => v.reduce((s, x) => s + x, 0) / v.length;
const middle = (/** @type {number[]} */ v) => [...v].sort((a, b) => a - b)[v.length >> 1];
/** 가장 가까운 두 개의 평균. 하나가 잘못 찍혀도 덜 흔들린다. */
const nearTwo = (/** @type {number[]} */ d) => { const s = [...d].sort((a, b) => a - b); return s.length > 1 ? (s[0] + s[1]) / 2 : s[0]; };

export class PhraseBook {
  /**
   * @param {{sure?:number, ask?:number}} [options] 확률이 sure 이상이면 바로 쓰고, ask 이상이면 되묻는다
   */
  constructor({ sure = SURE, ask = ASK } = {}) {
    this.sure = sure;
    this.ask = ask;
    /** @type {{text:string, samples:Sample[]}[]} */
    this.phrases = [];
    /** @type {Sample[]} 씹기, 웃기처럼 말이 아닌 움직임 */
    this.others = [];
    this.model = null;
  }

  texts() { return this.phrases.map((p) => p.text); }
  count(/** @type {string} */ text) { return this.phrases.find((p) => p.text === text)?.samples.length ?? 0; }

  /** @param {string} text @param {Sample} sample */
  add(text, sample) {
    const known = this.phrases.find((p) => p.text === text);
    if (known) known.samples.push(sample); else this.phrases.push({ text, samples: [sample] });
    this.model = null;
  }

  /** 말이 아닌 움직임을 가르친다. 여기에 가장 가까우면 모르는 말로 본다. */
  addOther(/** @type {Sample} */ sample) { this.others.push(sample); this.model = null; }

  /** 방금 가르친 한 번만 뺀다 */
  undo(/** @type {string} */ text) {
    const known = this.phrases.find((p) => p.text === text);
    known?.samples.pop();
    if (known && !known.samples.length) this.remove(text);
    this.model = null;
  }

  remove(/** @type {string} */ text) { this.phrases = this.phrases.filter((p) => p.text !== text); this.model = null; }

  toJSON() { return { version: 1, phrases: this.phrases, others: this.others }; }

  /** @param {any} saved @param {{sure?:number, ask?:number}} [options] */
  static from(saved, options) {
    if (saved?.version !== 1) throw new Error('저장한 입 모양의 형식이 달라요');
    const { phrases, others = [] } = saved, whole = (/** @type {any} */ list) => Array.isArray(list) && list.every(isSample);
    if (!Array.isArray(phrases) || !phrases.every((p) => p && typeof p.text === 'string' && whole(p.samples) && p.samples.length) || !whole(others)) throw new Error('저장한 입 모양이 망가졌어요');
    const book = new PhraseBook(options);
    book.phrases = phrases;
    book.others = others;
    return book;
  }

  #train() {
    if (this.model) return this.model;
    const groups = [...this.phrases.map((p) => ({ text: /** @type {string|null} */ (p.text), samples: p.samples })), ...(this.others.length ? [{ text: null, samples: this.others }] : [])];
    const all = groups.flatMap((g) => g.samples);
    const channel = all.every((s) => s.texture) ? 'texture' : 'geometry'; // 사진 조각이 없으면 입술 점만으로 비교한다
    let pictures = null, raw = all.map((s) => changes(s, channel));
    if (channel === 'texture') { // 찍을 때마다 입 사진이 조금씩 비켜난 것을 맞춘다. 첫 평균에 맞춘 뒤 한 번 더 다듬는다
      const each = all.map((s) => average(/** @type {number[][]} */ (s.texture)));
      pictures = average(each);
      for (let k = 0; k < 2; k++) { const goal = pictures; pictures = average(each.map((p) => shiftTexture(p, pictureShift(p, goal)))); }
      const goal = pictures;
      raw = raw.map((rows, i) => { const by = pictureShift(each[i], goal); return rows.map((r) => shiftTexture(r, by)); });
    }
    const scale = scales(raw);
    const rows = raw.map((r) => motionOf(r, scale));
    const owner = groups.flatMap((g, k) => g.samples.map(() => k));
    // 건너뛰는 값은 이 사람의 같은 말끼리 보통 다른 정도에 맞춘다. 한 번씩만 가르쳤으면 건너뛰지 않는다.
    const pairs = rows.flatMap((a, i) => rows.flatMap((b, j) => (j < i && owner[i] === owner[j] ? [motionDistance(a, b)] : [])));
    const skip = pairs.length ? SKIP * middle(pairs) : Infinity;
    const between = rows.map((a, i) => rows.map((b, j) => (j < i ? motionDistance(a, b, skip) : 0)));
    between.forEach((r, i) => r.forEach((d, j) => { if (j < i) between[j][i] = d; }));
    const own = owner.map((k) => owner.flatMap((g, j) => (g === k ? [j] : [])));
    const hub = groups.map((_, k) => {
      const far = owner.flatMap((g, i) => (g === k ? owner.flatMap((h, j) => (h === k ? [] : [between[i][j]])) : []));
      return far.length ? HUB * mean(far) : 0;
    });
    // 같은 말끼리 보통 얼마나 다른지. 한 번씩만 가르쳤으면 다른 말과의 거리로 어림한다.
    const same = own.flatMap((ids, i) => (ids.length > 1 && groups[owner[i]].text !== null ? [nearTwo(ids.filter((j) => j !== i).map((j) => between[i][j]))] : []));
    const usual = same.length ? middle(same) : 0.8 * Math.min(...groups.map((_, k) => (hub[k] / HUB) || Infinity));
    const unit = Number.isFinite(usual) && usual > 0 ? usual : 1;
    // 늘 비슷하게 하는 말은 조금만 달라도 의심하고, 할 때마다 다른 말은 너그럽게 본다
    const loose = groups.map((_, k) => {
      const inside = owner.flatMap((g, i) => owner.flatMap((h, j) => (j < i && g === k && h === k ? [between[i][j]] : [])));
      return inside.length ? 1 - OWN + (OWN * nearTwo(inside)) / unit : 1;
    });
    this.model = { groups, channel, pictures, scale, skip, rows, owner, between, hub, loose, usual: unit };
    return this.model;
  }

  /** 거리와 '아무 말과나 가까운 정도'를 뺀 점수. 작을수록 가깝다. */
  #scores(distances, hub, owner) {
    return hub.map((h, k) => { const d = nearTwo(distances.filter((_, i) => owner[i] === k)); return { k, distance: d, score: d - h }; });
  }

  /**
   * @param {Sample} sample
   * @returns {Recognition}
   */
  recognise(sample) {
    if (!this.phrases.length) return { decision: 'unknown', text: null, confidence: 0, ranked: [] };
    const m = this.#train();
    const usable = sample[m.channel];
    if (!usable) return { decision: 'unknown', text: null, confidence: 0, ranked: [] };
    let raw = changes(sample, m.channel);
    if (m.pictures) { const by = pictureShift(average(usable), m.pictures); raw = raw.map((r) => shiftTexture(r, by)); }
    const x = motionOf(raw, m.scale);
    const scores = this.#scores(m.rows.map((r) => motionDistance(x, r, m.skip)), m.hub, m.owner).sort((a, b) => a.score - b.score);
    const [first, second] = scores;
    const evidence = { near: first.distance / (m.usual * m.loose[first.k]), clear: second ? (second.score - first.score) / m.usual : ALONE };
    const c = CALIBRATION;
    const confidence = 1 / (1 + Math.exp(-(c.bias + c.near * evidence.near + c.clear * evidence.clear)));
    // 남은 확률을 점수 차이에 따라 나눈다. 1등의 확률은 맞춰 둔 식 그대로 쓴다.
    const share = scores.slice(1).map((s) => Math.exp((-c.clear * (s.score - first.score)) / m.usual));
    const total = share.reduce((s, v) => s + v, 0) + 1; // 1은 '가르치지 않은 말'의 몫
    const cap = Math.min(confidence, 1 - confidence);
    const ranked = scores.flatMap((s, i) => {
      const text = m.groups[s.k].text;
      return text === null ? [] : [{ text, distance: s.distance, probability: i ? Math.min(cap, ((1 - confidence) * share[i - 1]) / total) : confidence }];
    });
    const best = m.groups[first.k].text;
    const decision = best === null || confidence < this.ask ? 'unknown' : confidence < this.sure ? 'ask' : 'sure';
    return { decision, text: decision === 'unknown' ? null : best, confidence: best === null ? 0 : confidence, ranked, evidence };
  }

  /**
   * 더 가르치거나 바꿔야 할 말을 알려 준다.
   * @returns {Advice[]}
   */
  advice() {
    /** @type {Advice[]} */
    const out = this.phrases.filter((p) => p.samples.length < ENOUGH)
      .map((p) => ({ kind: 'few', texts: [p.text], message: `"${p.text}"를 ${ENOUGH - p.samples.length}번 더 가르쳐 주세요.` }));
    if (this.phrases.length < 2) return out;
    const { owner, between, usual } = this.#train();
    const near = (from, to) => mean(owner.flatMap((k, i) => (k === from ? [nearTwo(owner.flatMap((g, j) => (g === to ? [between[i][j]] : [])))] : [])));
    /** @type {(Advice & {closeness:number})[]} */
    const pairs = [];
    this.phrases.forEach((p, i) => this.phrases.slice(i + 1).forEach((q, d) => {
      const j = i + 1 + d, closeness = Math.min(near(i, j), near(j, i)) / usual;
      if (closeness > ALIKE) return;
      const more = Math.min(p.samples.length, q.samples.length) < PLENTY;
      pairs.push({ closeness, kind: 'alike', texts: [p.text, q.text], message: more
        ? `"${p.text}"와 "${q.text}"의 입 모양이 비슷해요. 두 말을 더 가르치거나 하나를 다른 말로 바꿔 주세요.`
        : `"${p.text}"와 "${q.text}"의 입 모양이 비슷해요. 하나를 더 긴 말로 바꿔 주세요.` });
    }));
    out.push(...pairs.sort((a, b) => a.closeness - b.closeness).map(({ kind, texts, message }) => ({ kind, texts, message })));
    return out;
  }
}
