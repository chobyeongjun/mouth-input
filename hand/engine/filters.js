// 1유로 필터(Casiez 외, 2012)를 논문 식대로 직접 썼어요. 느릴 때는 떨림을, 빠를 때는 지연을 줄여요.
const alpha = (/** @type {number} */ cut, /** @type {number} */ dt) => { const r = 2 * Math.PI * cut * dt; return r / (r + 1); };

export class OneEuro {
  /** @type {number|null} */ x = null; dx = 0; t = 0;
  /** @param {number} [minCutoff] Hz @param {number} [beta] @param {number} [dCutoff] */
  constructor(minCutoff = 1, beta = 0, dCutoff = 1) { this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff; this.reset(); }
  reset() { this.x = null; this.dx = 0; this.t = 0; }
  /** @param {number} v @param {number} t ms */
  filter(v, t) {
    const dt = (t - this.t) / 1000;
    if (this.x === null || dt <= 0) { if (this.x === null) { this.x = v; this.t = t; } return this.x; }
    this.dx += alpha(this.dCutoff, dt) * ((v - this.x) / dt - this.dx);
    this.x += alpha(this.minCutoff + this.beta * Math.abs(this.dx), dt) * (v - this.x);
    this.t = t;
    return this.x;
  }
}

/**
 * 같은 상태가 이어진 시간을 재요. 한두 프레임 어긋나면 조금 깎고, 계속 어긋나면 비워요.
 * 한 번 발동하면 상태가 풀릴 때까지 다시 발동하지 않아요.
 */
export class Dwell {
  held = 0; off = 0; fired = false;
  /** @type {string|number|null} */ key = null;
  /** @param {number} ms @param {number} [releaseMs] */
  constructor(ms, releaseMs = 250) { this.ms = ms; this.releaseMs = releaseMs; this.reset(); }
  reset() { this.held = 0; this.off = 0; this.key = null; this.fired = false; }
  get progress() { return this.fired || this.key === null ? 0 : Math.min(1, this.held / this.ms); }
  /** 이 상태가 한 번 풀리기 전에는 발동하지 않게 해요 @param {string|number} key */
  latch(key) { this.reset(); this.key = key; this.fired = true; }
  /** @param {string|number|null} key @param {number} dt @param {boolean} [blocked] true면 쌓지 않지만, 이미 발동한 상태는 기억해요 @returns {boolean} 이번에 발동했는지 */
  update(key, dt, blocked = false) {
    if (blocked && !this.fired) { this.reset(); this.key = key; return false; }
    if (key !== null && key === this.key) { this.held += dt; this.off = 0; } else if (this.key !== null) {
      this.off += dt; this.held -= 2 * dt;
      // 다른 상태가 또렷이 이어지면 기다리지 않고 갈아타요
      if (this.off >= this.releaseMs || (this.held <= 0 && !this.fired)) { this.reset(); this.key = key; }
    } else this.key = key;
    if (!this.fired && this.key !== null && this.held >= this.ms) { this.fired = true; return true; }
    return false;
  }
}
