// 허공 다이얼: 엄지와 검지로 집고, 손을 손잡이처럼 돌려요. 놓으면 확정돼요.
import { OneEuro } from './filters.js';
/** @typedef {import('./geometry.js').HandFeatures} HandFeatures */
/** @typedef {{type:'dial', phase:'grab'|'tick'|'confirm'|'cancel', value:number, t:number}} DialEvent */

const FINE = 40, FINE_STEP = 8, COARSE_STEP = 2.5;
/** 돌린 각(도) → 바뀐 칸 수. 40도까지는 8도에 1칸, 그 뒤로는 2.5도에 1칸이라 손목이 돌아가는 만큼으로도 멀리 가요 @param {number} deg */
export function dialCurve(deg) { const a = Math.abs(deg), v = a <= FINE ? a / FINE_STEP : FINE / FINE_STEP + (a - FINE) / COARSE_STEP; return deg < 0 ? -v : v; }

/** 벌어지고 오므리는 두 손끝만 빼고 다 써요. 손바닥 5점만 쓸 때보다 각도 오차가 훨씬 작았어요(eval/hand) */
const RIGID = Array.from({ length: 21 }, (_, i) => i).filter((i) => i !== 4 && i !== 8);

/** 두 손 모양 사이의 화면 회전각(도, 시계 방향이 +). 위치와 크기 변화는 빼요 @param {{x:number,y:number}[]} a @param {{x:number,y:number}[]} b */
export function rotationBetween(a, b) {
  const mean = (/** @type {{x:number,y:number}[]} */ p) => ({ x: RIGID.reduce((s, i) => s + p[i].x, 0) / RIGID.length, y: RIGID.reduce((s, i) => s + p[i].y, 0) / RIGID.length });
  const ma = mean(a), mb = mean(b); let c = 0, s = 0;
  for (const i of RIGID) { const ax = a[i].x - ma.x, ay = a[i].y - ma.y, bx = b[i].x - mb.x, by = b[i].y - mb.y; c += ax * bx + ay * by; s += ax * by - ay * bx; }
  return (Math.atan2(s, c) * 180) / Math.PI;
}

export class Dial {
  grabbed = false; openSince = -1; closeN = 0; tight = 1; lastSeen = -Infinity; angle = 0; raw = 0; live = 0; detent = 0;
  /** @type {{t:number,gap:number}[]} */ recent = [];
  /** @type {{t:number,v:number,gap:number}[]} */ trail = [];
  /** @type {{x:number,y:number}[]} */ ref = [];
  /** @param {{value?:number,min?:number,max?:number,step?:number,sign?:number,lostMs?:number}} [o] */
  constructor({ value = 5, min = 0, max = 180, step = 1, sign = 1, lostMs = 700 } = {}) { this.value = value; this.min = min; this.max = max; this.step = step; this.sign = sign; this.lostMs = lostMs; this.filter = new OneEuro(1.2, 0.03); this.release(); }
  release() { this.grabbed = false; this.openSince = -1; this.closeN = 0; this.tight = 1; this.lastSeen = -Infinity; this.angle = this.raw = this.live = 0; this.recent = []; this.trail = []; this.ref = []; }
  /** @param {number} v */
  clamp(v) { return Math.min(this.max, Math.max(this.min, v)); }
  view() { return { grabbed: this.grabbed, value: this.grabbed ? this.detent : this.value, exact: this.grabbed ? this.live : this.value, angle: this.grabbed ? this.angle : 0 }; }

  /** @param {HandFeatures|null} f @param {number} t @returns {DialEvent[]} */
  update(f, t) {
    /** @type {DialEvent[]} */ const ev = [];
    if (!f) {
      if (this.grabbed && t - this.lastSeen > this.lostMs) { ev.push({ type: 'dial', phase: 'cancel', value: this.value, t }); this.release(); } else if (!this.grabbed && t - this.lastSeen > this.lostMs) this.recent = [];
      return ev;
    }
    this.lastSeen = t;
    if (!this.grabbed) {
      // 바로 전에 벌어져 있던 손가락이 오므라들어야 집기예요. 주먹은 검지 끝이 손바닥 쪽으로 말려서 걸러져요.
      // 카메라 각도에 따라 맞댄 손끝도 떨어져 보여서, 고정된 선 하나가 아니라 방금 벌어졌던 폭과 견줘요
      this.recent = this.recent.filter((q) => t - q.t < 1200); const widest = this.recent.reduce((m, q) => Math.max(m, q.gap), 0); if (f.reach[0] > 1) this.recent.push({ t, gap: f.gap });
      const pinched = widest > 0.5 && f.gap < Math.min(0.36, 0.6 * widest) && f.reach[0] > 0.98 && f.reach.slice(1).some((r) => r > 1.05);
      this.closeN = pinched ? this.closeN + 1 : 0;
      if (this.closeN < 2) return ev;
      this.grabbed = true; this.ref = f.px; this.raw = this.angle = 0; this.filter.reset(); this.filter.filter(0, t); this.detent = this.live = this.value; this.openSince = -1; this.tight = f.gap; this.trail = [{ t, v: this.value, gap: f.gap }];
      ev.push({ type: 'dial', phase: 'grab', value: this.value, t });
      return ev;
    }
    // 잡은 순간의 손과 바로 비교해서 오차가 쌓이지 않아요. 360도 경계만 풀어 줘요
    const a = rotationBetween(this.ref, f.px); this.raw += ((((a - this.raw) % 360) + 540) % 360) - 180;
    this.angle = this.filter.filter(this.raw, t) * this.sign;
    this.live = this.clamp(this.value + dialCurve(this.angle) * this.step);
    this.trail.push({ t, v: this.live, gap: f.gap }); if (this.trail.length > 90) this.trail.shift();
    this.tight = Math.min(this.tight, f.gap);
    if (f.gap > Math.max(0.4, this.tight + 0.15)) {
      if (this.openSince < 0) this.openSince = t;
      if (t - this.openSince >= 80) {
        // 놓는 동작이 손을 살짝 돌려요. 손가락이 벌어지기 시작하기 직전의 값을 써요
        const shut = this.trail.filter((q) => q.gap < this.tight + 0.08).at(-1), at = (shut?.t ?? t) - 120;
        const v = (this.trail.filter((q) => q.t <= at).at(-1) ?? this.trail[0]).v;
        this.value = this.clamp(this.snap(v)); ev.push({ type: 'dial', phase: 'confirm', value: this.value, t }); this.release();
      }
      return ev;
    }
    this.openSince = -1;
    // 벌어지는 중에는 칸을 넘기지 않아요. 반 칸보다 조금 더 가야 넘어가서 경계에서 떨지 않아요
    if (f.gap < this.tight + 0.12) while (Math.abs(this.live - this.detent) > 0.62 * this.step) { this.detent = this.clamp(this.detent + Math.sign(this.live - this.detent) * this.step); ev.push({ type: 'dial', phase: 'tick', value: this.detent, t }); }
    return ev;
  }
  /** 값을 칸에 맞춰요. 이미 있던 칸에서 0.62칸 안이면 그 칸을 지켜요 @param {number} v */
  snap(v) { let d = this.detent; while (Math.abs(v - d) > 0.62 * this.step) d += Math.sign(v - d) * this.step; return d; }
}
