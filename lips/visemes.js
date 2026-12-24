// 입 모양의 흐름. 사람마다 모음 일곱 개를 한 번씩 보고, 가르친 말로 더 다듬은 뒤, 장마다 어떤 입 모양인지 확률을 낸다.
import { CHANNELS, INDEX, hasTexture, levelTexture } from './features.js';
import { hangulVisemes } from './hangul.js';
import { isSample } from './phrases.js';

/** @typedef {import('./features.js').LipFrame} LipFrame */
/** @typedef {import('./phrases.js').Sample} Sample */
/** @typedef {import('./hangul.js').VisemeId} VisemeId */
/** @typedef {import('./hangul.js').ExpectedViseme} ExpectedViseme */
/** @typedef {{id:VisemeId, label:string, from:number, to:number, confidence:number, second:VisemeId|null}} VisemeSegment */
/** @typedef {{segments:VisemeSegment[], ids:VisemeId[], logs:number[][], seconds:number}} VisemeStream logs는 장마다 ids 순서의 로그 확률 */

/** 화면과 프롬프트에 쓰는 이름 */
export const VISEMES = {
  M: { label: '닫힘', letters: 'ㅁㅂㅍ' },
  A: { label: '넓은 벌림', letters: 'ㅏ' },
  E: { label: '중간 옆', letters: 'ㅔㅐ' },
  I: { label: '옆으로', letters: 'ㅣ' },
  O: { label: '둥근 벌림', letters: 'ㅗ' },
  U: { label: '둥근 오므림', letters: 'ㅜ' },
  EU: { label: '옆으로 얇게', letters: 'ㅡ' },
  EO: { label: '중간', letters: 'ㅓ' },
};
/** 처음에 한 번씩 따라 할 모음 */
export const VOWEL_PROMPTS = /** @type {{id:VisemeId, text:string}[]} */ ([
  { id: 'A', text: '아' }, { id: 'E', text: '에' }, { id: 'I', text: '이' }, { id: 'O', text: '오' }, { id: 'U', text: '우' }, { id: 'EU', text: '으' }, { id: 'EO', text: '어' },
]);

const SHRINK = 0.5; // 공분산을 얼마나 단순하게 볼지
const PRIOR = 6; // 모음 보정값을 장 몇 개만큼 믿을지
const REACH = 80; // 변화를 볼 때 앞뒤로 몇 ms
const HEAT = 0.2; // 이웃한 장은 거의 같으므로 한 장의 증거를 줄여 센다
const STAY = 2.2; // 모양이 바뀔 때 드는 값
const DURATION = 1.5; // 길이가 예상과 다를 때 드는 값

/**
 * 줄마다 [입술 길이들, 사진 조각, 그 둘의 변화]. 어디에서 어디로 움직이는지도 본다. 이어 말하면 모음이 제 모양까지 가지 못하기 때문이다.
 * @param {number[][]} geometry @param {number[][]|null} texture @param {number[]} times ms
 */
function rowsOf(geometry, texture, times) {
  const z = geometry.map((g, k) => [...g.slice(0, INDEX.area), ...(texture ? texture[k].slice(1) : NO_TEXTURE)]);
  let a = 0, b = 0;
  return z.map((x, k) => {
    while (times[k] - times[a] > REACH) a++;
    while (b < z.length - 1 && times[b + 1] - times[k] <= REACH) b++;
    return [...x, ...x.map((_, i) => z[b][i] - z[a][i])];
  });
}
const NO_TEXTURE = new Array(CHANNELS.texture[1] - CHANNELS.texture[0] - 2).fill(0);
/** @param {Sample} s */
const rowsOfSample = (s) => rowsOf(s.geometry, s.texture, s.geometry.map((_, k) => (k * s.seconds * 1000) / (s.geometry.length - 1)));

const mean = (/** @type {number[][]} */ rows) => rows[0].map((_, i) => rows.reduce((s, r) => s + r[i], 0) / rows.length);

/** 아래 삼각 행렬 L (A = L Lt) */
function cholesky(a) {
  const n = a.length, l = a.map(() => new Float64Array(n));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = a[i][j];
    for (let k = 0; k < j; k++) s -= l[i][k] * l[j][k];
    l[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-9)) : s / l[j][j];
  }
  return l;
}
function solveLower(l, b) {
  const y = new Float64Array(b.length);
  for (let i = 0; i < b.length; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= l[i][k] * y[k]; y[i] = s / l[i][i]; }
  return y;
}

/**
 * 정해진 순서의 입 모양을 장들에 맞춘다. 길이가 예상과 크게 다르면 값을 깎는다.
 * @param {number[][]} logs 장마다 모양별 로그 확률
 * @param {{column:number, length:number}[]} states
 * @returns {{score:number, ends:number[]}} ends[s]: s번째 모양이 끝나는 장 번호(그 장은 빼고)
 */
export function alignStates(logs, states) {
  const T = logs.length, S = states.length, total = states.reduce((s, x) => s + x.length, 0);
  if (!S || T < S) return { score: -Infinity, ends: [] };
  let best = new Float64Array(T + 1).fill(-Infinity);
  best[0] = 0;
  const back = [];
  for (const { column, length } of states) {
    const expected = Math.max(1, (length / total) * T), next = new Float64Array(T + 1).fill(-Infinity), from = new Int32Array(T + 1);
    const sum = new Float64Array(T + 1);
    for (let t = 0; t < T; t++) sum[t + 1] = sum[t] + logs[t][column];
    const longest = Math.ceil(expected * 5 + 3);
    for (let t = 1; t <= T; t++) for (let d = 1; d <= Math.min(t, longest); d++) {
      if (best[t - d] === -Infinity) continue;
      const off = Math.log(d / expected), v = best[t - d] + sum[t] - sum[t - d] - DURATION * off * off;
      if (v > next[t]) { next[t] = v; from[t] = t - d; }
    }
    best = next;
    back.push(from);
  }
  const ends = new Array(S);
  for (let s = S - 1, t = T; s >= 0; s--) { ends[s] = t; t = back[s][t]; }
  return { score: best[T], ends };
}

export class VisemeModel {
  constructor() {
    /** @type {{id:VisemeId, sample:Sample}[]} */
    this.vowels = [];
    /** @type {{expected:ExpectedViseme[], rows:number[][]}[]} 저장하지 않는다. 가르친 말에서 다시 만든다. */
    this.phrases = [];
    this.model = null;
  }

  /**
   * 모음 하나를 천천히 한 번 말한 것. 앞뒤의 다문 입은 '닫힘'을 배우는 데 쓴다.
   * @param {VisemeId} id
   * @param {Sample} sample
   */
  addVowel(id, sample) {
    this.vowels = [...this.vowels.filter((v) => v.id !== id), { id, sample }];
    this.model = null;
  }

  /**
   * 글을 아는 말 한 번. 가르친 말을 넣을수록 이어 말할 때의 입 모양을 더 잘 안다.
   * @param {string|ExpectedViseme[]} text
   * @param {Sample} sample
   */
  addPhrase(text, sample) {
    const expected = typeof text === 'string' ? hangulVisemes(text) : text;
    if (expected.length && expected.length < sample.geometry.length) this.phrases.push({ expected, rows: rowsOfSample(sample) });
    this.model = null;
  }

  clearPhrases() { this.phrases = []; this.model = null; }

  /** 아직 보지 못한 모음 */
  missing() { return VOWEL_PROMPTS.filter((p) => !this.vowels.some((v) => v.id === p.id)); }

  toJSON() { return { version: 1, vowels: this.vowels }; }

  static from(/** @type {any} */ saved) {
    if (saved?.version !== 1) throw new Error('저장한 입 모양의 형식이 달라요');
    if (!Array.isArray(saved.vowels) || !saved.vowels.every((/** @type {any} */ v) => v && Object.hasOwn(VISEMES, v.id) && isSample(v.sample))) throw new Error('저장한 입 모양이 망가졌어요');
    return Object.assign(new VisemeModel(), { vowels: saved.vowels });
  }

  #train() {
    if (this.model) return this.model;
    const base = /** @type {Map<VisemeId, number[][]>} */ (new Map());
    for (const v of this.vowels) {
      const rows = rowsOfSample(v.sample), n = rows.length;
      base.set(v.id, rows.slice(Math.floor(n * 0.4), Math.ceil(n * 0.75))); // 가운데는 모음, 양 끝은 다문 입
      base.set('M', [...(base.get('M') ?? []), ...rows.slice(0, 2), ...rows.slice(n - 2)]);
    }
    const ids = /** @type {VisemeId[]} */ ([...new Set([...Object.keys(VISEMES).filter((id) => base.has(/** @type {VisemeId} */ (id))), ...this.phrases.flatMap((p) => p.expected.map((e) => e.id))])]);
    if (ids.length < 2) throw new Error('모음을 먼저 따라 해 주세요');
    const column = new Map(ids.map((id, i) => [id, i]));
    const sequences = this.phrases.map((p) => ({ rows: p.rows, states: p.expected.map((e) => ({ column: /** @type {number} */ (column.get(e.id)), length: e.length })) }));
    // 처음에는 말을 예상 길이대로 나누고, 그다음부터는 맞춘 자리로 다시 나눈다
    let parts = sequences.map(({ rows, states }) => {
      const total = states.reduce((s, x) => s + x.length, 0);
      let sum = 0;
      return states.map((x) => { sum += x.length; return Math.round((sum / total) * rows.length); });
    });
    let model = null;
    for (let round = 0; round < (sequences.length ? 5 : 1); round++) {
      const seen = ids.map((id) => [...(base.get(id) ?? [])]), started = ids.map((id) => base.get(id)?.length ?? 0);
      sequences.forEach(({ rows, states }, q) => states.forEach((s, i) => seen[s.column].push(...rows.slice(i ? parts[q][i - 1] : 0, parts[q][i]))));
      const means = seen.map((rows, c) => {
        const first = started[c] ? mean(rows.slice(0, started[c])) : null, later = rows.slice(started[c]);
        if (!later.length) return first ?? mean(seen.flat());
        const m = mean(later);
        if (!first) return m;
        const w = later.length / (later.length + PRIOR);
        return m.map((v, i) => w * v + (1 - w) * first[i]);
      });
      const n = means[0].length, cov = Array.from({ length: n }, () => new Float64Array(n));
      let count = 0;
      seen.forEach((rows, c) => rows.forEach((r) => {
        const d = r.map((v, i) => v - means[c][i]);
        for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) cov[i][j] += d[i] * d[j];
        count++;
      }));
      // 모음만 본 처음에는 흩어짐을 거의 모르므로 모음 사이의 차이로 채운다
      const middle = mean(means), across = middle.map((m, i) => means.reduce((s, x) => s + (x[i] - m) ** 2, 0) / means.length);
      // 모음을 붙잡고 있는 동안에는 변화가 거의 없다. 이어 말할 때 변화 값이 튀지 않게 본래 값만큼은 흩어진다고 본다.
      for (let i = n / 2; i < n; i++) across[i] = Math.max(across[i], across[i - n / 2]);
      const trust = count / (count + 60);
      for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
        const own = cov[i][j] / Math.max(1, count);
        const value = i === j ? trust * own + (1 - trust) * across[i] + 1e-6 : trust * (1 - SHRINK) * own;
        cov[i][j] = value;
        cov[j][i] = value;
      }
      const lower = cholesky(cov);
      model = { ids, column, lower, centres: means.map((m) => solveLower(lower, m)) };
      const current = model;
      if (sequences.length) parts = sequences.map(({ rows, states }) => alignStates(this.#logs(rows, current), states).ends);
    }
    this.model = /** @type {NonNullable<typeof model>} */ (model);
    return this.model;
  }

  #logs(rows, model) {
    return rows.map((r) => {
      const x = solveLower(model.lower, r);
      const raw = model.centres.map((c) => { let d = 0; for (let i = 0; i < x.length; i++) d += (x[i] - c[i]) ** 2; return (-HEAT * d) / 2; });
      const top = Math.max(...raw), total = Math.log(raw.reduce((s, v) => s + Math.exp(v - top), 0)) + top;
      return raw.map((v) => Math.max(-12, v - total));
    });
  }

  /**
   * 말 한 번을 입 모양의 흐름으로 바꾼다.
   * @param {LipFrame[]} frames
   * @returns {VisemeStream}
   */
  read(frames) {
    const model = this.#train(), v = frames.map((f) => f.v), n = model.ids.length;
    const logs = this.#logs(rowsOf(v, v.every(hasTexture) ? levelTexture(v) : null, frames.map((f) => f.t)), model);
    // 모양이 바뀔 때마다 값을 치르게 해서 한두 장짜리 흔들림을 없앤다
    let best = [...logs[0]];
    const back = [];
    for (let t = 1; t < logs.length; t++) {
      const top = best.indexOf(Math.max(...best));
      const from = best.map((v, i) => (v >= best[top] - STAY ? i : top));
      best = from.map((f, i) => (f === i ? best[i] : best[f] - STAY) + logs[t][i]);
      back.push(from);
    }
    const path = [best.indexOf(Math.max(...best))];
    for (let t = back.length - 1; t >= 0; t--) path.unshift(back[t][path[0]]);
    /** @type {VisemeSegment[]} */
    const segments = [];
    for (let a = 0; a < path.length;) {
      let b = a;
      while (b < path.length && path[b] === path[a]) b++;
      const share = Array.from({ length: n }, (_, i) => logs.slice(a, b).reduce((s, l) => s + Math.exp(l[i]), 0) / (b - a));
      const order = share.map((_, i) => i).filter((i) => i !== path[a]).sort((x, y) => share[y] - share[x]);
      const id = model.ids[path[a]];
      segments.push({ id, label: VISEMES[id].label, from: frames[a].t, to: frames[Math.min(b, frames.length - 1)].t, confidence: share[path[a]], second: order.length && share[order[0]] > 0.15 ? model.ids[order[0]] : null });
      a = b;
    }
    return { segments, ids: model.ids, logs, seconds: (frames[frames.length - 1].t - frames[0].t) / 1000 };
  }
}

/**
 * 글의 입 모양이 본 것과 얼마나 맞는지. 0이면 자유롭게 읽은 것만큼 맞고, 낮을수록 안 맞는다.
 * @param {VisemeStream} stream
 * @param {string|ExpectedViseme[]} text
 */
export function fitText(stream, text) {
  const expected = typeof text === 'string' ? hangulVisemes(text) : text;
  // 배운 적 없는 모양은 맞다고도 틀리다고도 하지 않는다(모든 모양이 같은 확률일 때의 값)
  const n = stream.ids.length, even = -Math.log(n);
  const logs = expected.every((e) => stream.ids.includes(e.id)) ? stream.logs : stream.logs.map((l) => [...l, even]);
  const states = expected.map((e) => { const c = stream.ids.indexOf(e.id); return { column: c < 0 ? n : c, length: e.length }; });
  if (!states.length) return -Infinity;
  // 앞뒤에 다문 채 기다린 장이 섞이므로, 그만큼 비켜서 맞춰 보고 가장 좋은 것을 쓴다
  const closed = stream.ids.indexOf('M'), padded = closed < 0 ? [states] : [
    states, [{ column: closed, length: 0.5 }, ...states], [...states, { column: closed, length: 0.5 }], [{ column: closed, length: 0.5 }, ...states, { column: closed, length: 0.5 }],
  ];
  const score = Math.max(...padded.map((s) => alignStates(logs, s).score));
  const free = stream.logs.reduce((s, l) => s + Math.max(...l), 0);
  return (score - free) / stream.logs.length;
}
