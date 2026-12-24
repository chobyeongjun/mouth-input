// 검지가 향하는 곳. 깊이는 믿을 수 없어서 화면 위 2차원 방향만 써요.
import { OneEuro } from './filters.js';
/** @typedef {import('./geometry.js').HandFeatures} HandFeatures */
/** @typedef {{id:string,x:number,y:number,w:number,h:number}} Target 0~1 화면 좌표 */

export class Pointer {
  constructor() { this.f = [new OneEuro(1.5, 0.004), new OneEuro(1.5, 0.004), new OneEuro(1.2, 2), new OneEuro(1.2, 2)]; }
  reset() { this.f.forEach((f) => f.reset()); }
  /**
   * @param {HandFeatures} h @param {number} t @param {number} W @param {number} H @param {Target[]} targets
   * @returns {{origin:{x:number,y:number}, target:{x:number,y:number}, id:string|null}}
   */
  update(h, t, W, H, targets) {
    const a = h.px[5], b = h.px[8], n = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const [x, y, ux, uy] = [b.x, b.y, (b.x - a.x) / n, (b.y - a.y) / n].map((v, i) => this.f[i].filter(v, t));
    const m = Math.hypot(ux, uy) || 1, dx = ux / m, dy = uy / m;
    // 광선이 상자 가운데를 얼마나 비껴가는지로 골라요. 1등과 2등이 비슷하면 고르지 않아요
    const hits = targets.map((g) => {
      const cx = (g.x + g.w / 2) * W - x, cy = (g.y + g.h / 2) * H - y, along = cx * dx + cy * dy, r = Math.min(g.w * W, g.h * H) / 2;
      const inside = Math.abs(cx) < (g.w * W) / 2 && Math.abs(cy) < (g.h * H) / 2;
      return { id: g.id, along: Math.max(0, along), off: inside ? 0 : along <= 0 ? Infinity : Math.abs(cx * dy - cy * dx) / r };
    }).filter((q) => q.off < 1.15).sort((p, q) => p.off - q.off);
    const best = hits[0] && (!hits[1] || hits[1].off - hits[0].off > 0.35) ? hits[0] : null;
    const reach = best ? best.along : h.scale * 1.6;
    return { origin: { x: x / W, y: y / H }, target: { x: (x + dx * reach) / W, y: (y + dy * reach) / H }, id: best?.id ?? null };
  }
}
