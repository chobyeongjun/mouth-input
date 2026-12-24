// 휙 넘기기: 편 손을 잠깐 멈췄다가 옆으로 빠르게 움직일 때만 인정해요.
/** @typedef {import('./geometry.js').HandFeatures} HandFeatures */
/** @typedef {import('./geometry.js').Pose} Pose */
const READY_MS = 180, TRAVEL = 1.5, MAX_MS = 750, PEAK = 5.5; // 길이는 손바닥, 속도는 손바닥/초

/** 화면에서 검지 쪽에서 새끼 쪽으로 도는 방향. 손바닥을 보인 왼손과 오른손은 서로 반대예요. 모델의 왼손/오른손 판정은 쓰지 않아요 @param {HandFeatures} f */
const chirality = (f) => Math.sign((f.px[5].x - f.px[0].x) * (f.px[17].y - f.px[0].y) - (f.px[5].y - f.px[0].y) * (f.px[17].x - f.px[0].x));

export class Swipe {
  still = 0; blockUntil = 0; lastT = -1; max = 0; peak = 0;
  /** @type {{x:number,y:number,scale:number,t:number,hand:number}|null} */ anchor = null;
  constructor() { this.reset(); }
  reset() { this.still = 0; this.blockUntil = 0; this.lastT = -1; this.anchor = null; this.max = 0; this.peak = 0; }
  /**
   * @param {HandFeatures|null} f @param {Pose} pose @param {number} speed 손바닥 길이/초 @param {number} t @param {number} dt
   * @returns {-1|0|1} 화면에서 왼쪽(-1) / 오른쪽(1)
   */
  update(f, pose, speed, t, dt) {
    if (!f) { if (this.anchor && t - this.lastT > 250) this.anchor = null; this.still = 0; return 0; }
    this.lastT = t;
    if (pose === 'palm' && f.outside === 0 && speed < 1.6) {
      this.still += dt;
      if (this.still >= READY_MS && t >= this.blockUntil) { this.anchor = { x: f.center.x, y: f.center.y, scale: f.scale, t, hand: chirality(f) }; this.max = this.peak = 0; }
      return 0;
    }
    this.still = 0;
    if (!this.anchor) return 0;
    const a = this.anchor, dx = (f.center.x - a.x) / a.scale, dy = (f.center.y - a.y) / a.scale, ago = t - a.t;
    // 늦거나, 위아래로 새거나, 되돌아오거나, 손을 오므리거나, 크기가 확 바뀌거나(뻗는 동작) 다른 손으로 바뀌면 취소해요
    this.max = Math.max(this.max, Math.abs(dx)); this.peak = Math.max(this.peak, speed);
    if (ago > MAX_MS || chirality(f) !== a.hand || Math.abs(dy) > 0.35 + 0.4 * Math.abs(dx) || Math.abs(dx) < this.max - 0.4 || f.reach.filter((r) => r > 1.4).length < 2 || f.scale / a.scale > 1.45 || f.scale / a.scale < 0.65) { this.anchor = null; return 0; }
    if (Math.abs(dx) < TRAVEL || this.peak < PEAK) return 0;
    this.anchor = null; this.blockUntil = t + 1100;
    return dx > 0 ? 1 : -1;
  }
}
