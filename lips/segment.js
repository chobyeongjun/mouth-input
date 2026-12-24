// 이어지는 입 움직임에서 말 한 번을 잘라낸다. 웃음, 씹기, 고개 움직임은 말이 아니라고 알려 준다.
import { INDEX } from './features.js';

/** @typedef {import('./features.js').LipFrame} LipFrame */
/** @typedef {'speech'|'smile'|'chew'|'long'|'small'} UtteranceKind */
/** @typedef {{frames:LipFrame[], from:number, to:number, kind:UtteranceKind}} Utterance kind가 speech일 때만 말로 다룬다 */
/** @typedef {{state:'waiting'|'moving'|'done', motion:number, utterance?:Utterance}} SegmentResult */

export const SEGMENT_DEFAULTS = {
  // 움직임 = 짧은 시간 안에서 입술 사이 틈과 입술 높이가 바뀐 폭 (눈꼬리 사이 거리를 1로 본다)
  start: 0.045, // 이보다 크면 움직이기 시작했다고 본다
  stop: 0.016, // 이보다 작으면 멈췄다고 본다
  window: 240, // 움직임을 재는 시간(ms)
  noise: 2.5, // 가만히 있을 때 떨림의 이 배수보다 커야 움직임으로 본다. 어두우면 얼굴 점이 떨린다
  quiet: 380, // 멈춘 채 이만큼(ms) 지나면 말이 끝났다고 본다. 재는 시간까지 더하면 약 0.6초다
  longest: 6000,
  shortest: 250,
  before: 200, // 시작보다 이만큼 앞부터 담는다
  hold: false, // 켜면 입이 처음 모양으로 돌아와야 끝난다. 모음 하나를 붙잡고 있을 때 쓴다
  lost: 400, // 얼굴을 이만큼 놓치면 처음부터 다시 기다린다
};

export class Segmenter {
  /** @param {Partial<typeof SEGMENT_DEFAULTS>} [options] */
  constructor(options = {}) {
    this.options = { ...SEGMENT_DEFAULTS, ...options };
    /** @type {number[]} 기다리는 동안의 움직임. 말이 끝나도 지우지 않는다. */
    this.idle = [];
    this.floor = 0;
    this.reset();
  }

  reset() {
    /** @type {LipFrame[]} */
    this.frames = [];
    /** @type {{t:number, gap:number, height:number}[]} */
    this.track = [];
    this.motion = 0;
    this.hits = 0;
    this.missed = 0; // 얼굴 없이 이어진 장 수
    /** @type {number|null} */
    this.began = null;
    /** @type {number|null} */
    this.still = null;
  }

  get state() { return this.began === null ? 'waiting' : 'moving'; }

  /**
   * 입술 사이 틈을 주로 본다. 실제 얼굴에서 가만히 있을 때 거의 안 떨리고 말할 때 크게 바뀌는 값이다.
   * 턱과 입 너비는 가만히 있어도 떨려서 쓰지 않는다.
   */
  #measure(/** @type {LipFrame} */ frame) {
    const last = this.track[this.track.length - 1], gap = frame.v[INDEX.gap], height = frame.v[INDEX.height];
    const gain = last ? 1 - Math.exp(-(frame.t - last.t) / 48) : 1; // 초당 장수와 상관없이 같은 시간만큼 고르게 한다
    this.track.push(last ? { t: frame.t, gap: last.gap + gain * (gap - last.gap), height: last.height + gain * (height - last.height) } : { t: frame.t, gap, height });
    while (frame.t - this.track[0].t > this.options.window) this.track.shift();
    const range = (/** @type {'gap'|'height'} */ key) => { const v = this.track.map((x) => x[key]); return Math.max(...v) - Math.min(...v); };
    this.motion = range('gap') + 0.5 * range('height');
  }

  /**
   * @param {LipFrame|null} frame 얼굴이 없으면 null
   * @returns {SegmentResult}
   */
  push(frame) {
    const o = this.options, last = this.frames[this.frames.length - 1];
    if (!frame) { this.#miss(); return { state: this.state, motion: this.motion }; }
    this.missed = 0;
    if (last && frame.t <= last.t) return { state: this.state, motion: this.motion };
    if (last && frame.t - last.t > o.lost) this.reset();
    this.#measure(frame);
    this.frames.push(frame);
    const full = frame.t - this.track[0].t > o.window * 0.6;

    if (this.began === null) {
      if (full) this.idle.push(this.motion);
      if (this.idle.length > 60) this.idle.shift();
      if (this.idle.length >= 10) this.floor = Math.min(0.03, quantile(this.idle, 0.3)); // 말의 앞뒤가 조금 섞여도 흔들리지 않게 낮은 쪽을 본다
      this.hits = this.motion > Math.max(o.start, o.noise * this.floor) ? this.hits + 1 : 0;
      while (frame.t - this.frames[0].t > o.before) this.frames.shift();
      if (this.hits >= 2) { this.began = frame.t; this.still = null; }
      return { state: this.state, motion: this.motion };
    }
    if (this.motion < Math.max(o.stop, o.noise * 0.6 * this.floor) && (!o.hold || this.#returned())) this.still ??= frame.t; else this.still = null;
    if (this.still !== null && frame.t - this.still >= o.quiet) return this.#close(this.#end(this.still), false);
    if (frame.t - this.began >= o.longest) return this.#close(frame.t, true);
    return { state: 'moving', motion: this.motion };
  }

  /** 얼굴 없는 장에는 시각이 없으므로, 앞서 본 장들의 간격으로 얼마나 오래 놓쳤는지 어림한다 */
  #miss() {
    const n = this.frames.length;
    if (!n) return;
    const gap = n > 1 ? (this.frames[n - 1].t - this.frames[0].t) / (n - 1) : 33;
    if (++this.missed * Math.min(200, Math.max(10, gap)) > this.options.lost) this.reset();
  }

  /** 입이 말하기 전 모양 가까이로 돌아왔는지 */
  #returned() {
    const away = (/** @type {LipFrame} */ f) => [INDEX.gap, INDEX.height, INDEX.width].reduce((s, i) => s + Math.abs(f.v[i] - this.frames[0].v[i]), 0);
    return away(this.frames[this.frames.length - 1]) < 0.4 * Math.max(...this.frames.map(away));
  }

  /** 멈춘 것을 알아챈 때보다 재는 시간의 절반쯤 앞에서 실제로 멈췄다 */
  #end(/** @type {number} */ still) { return still - this.options.window / 2; }

  /**
   * 사용자가 손을 떼는 것처럼 밖에서 끝을 알려 줄 때 쓴다.
   * @returns {Utterance|null}
   */
  finish() {
    const last = this.frames.at(-1);
    if (this.began === null || !last) { this.reset(); return null; }
    return this.#close(this.still !== null ? this.#end(this.still) : last.t, false).utterance ?? null;
  }

  /** @param {number} end @param {boolean} long @returns {SegmentResult} */
  #close(end, long) {
    const frames = this.frames.filter((f) => f.t <= end), began = /** @type {number} */ (this.began), motion = this.motion;
    this.reset();
    if (end - began < this.options.shortest || frames.length < 5) return { state: 'waiting', motion };
    return { state: 'done', motion, utterance: { frames, from: frames[0].t, to: end, kind: long ? 'long' : kindOf(frames) } };
  }
}

/** 방향이 몇 번 바뀌었는지 센다. step보다 작은 흔들림은 세지 않는다. */
function turns(values, step) {
  let count = 0, direction = 0, low = values[0], high = values[0];
  for (const v of values) {
    low = Math.min(low, v);
    high = Math.max(high, v);
    if (direction !== 1 && v - low > step) { if (direction) count++; direction = 1; high = v; }
    else if (direction !== -1 && high - v > step) { if (direction) count++; direction = -1; low = v; }
    if (direction === 1 && v === high) low = v; // 꼭대기를 새로 잡으면 거기서부터 다시 잰다
    if (direction === -1 && v === low) high = v;
  }
  return count;
}

const quantile = (values, q) => { const s = [...values].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const median3 = (values) => values.map((v, i) => { const a = values[Math.max(0, i - 1)], b = values[Math.min(values.length - 1, i + 1)]; return Math.max(Math.min(v, a), Math.min(Math.max(v, a), b)); });

/** 움직임의 모양을 재는 값들. 기준을 정하거나 까닭을 보여 줄 때 쓴다. */
export function describeMotion(frames) {
  const track = (i) => median3(frames.map((f) => f.v[i]));
  const gap = track(INDEX.gap), width = track(INDEX.width), jaw = track(INDEX.jaw), corner = track(INDEX.corner);
  const middle = frames.map((f) => (f.v[INDEX.upper] + f.v[INDEX.lower]) / 2);
  const lift = corner.map((v, i) => middle[i] - v);
  return {
    open: quantile(gap, 0.95), opened: quantile(gap, 0.95) - quantile(gap, 0.05),
    turns: turns(gap, 0.015) + turns(width, 0.02),
    jaw: quantile(jaw, 0.95) - quantile(jaw, 0.05),
    wider: quantile(width, 0.95) - quantile(width, 0.05), lift: quantile(lift, 0.95) - quantile(lift, 0.05),
  };
}

/** @returns {UtteranceKind} */
function kindOf(frames) {
  const m = describeMotion(frames);
  if (m.wider > 0.07 && m.lift > 0.02 && m.turns <= 2 && m.opened < 0.12) return 'smile';
  if (m.open < 0.03) return m.jaw > 0.05 ? 'chew' : 'small';
  if (m.opened < 0.02) return 'small';
  return 'speech';
}
