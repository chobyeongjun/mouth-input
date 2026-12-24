// 시험용 가짜 얼굴. 실제 얼굴 점 번호에 맞춰 입 모양을 손으로 만든다.

import { lipFrame } from '../../lips/features.js';
import { hangulVisemes } from '../../lips/hangul.js';
import { makeSample } from '../../lips/phrases.js';
import { VisemeModel, VOWEL_PROMPTS } from '../../lips/visemes.js';

const CONTOUR_OUTER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
const CONTOUR_INNER = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];

/**
 * @param {{open?:number, width?:number, jaw?:number, lift?:number, yaw?:number, roll?:number, pitch?:number, scale?:number, dx?:number, dy?:number, t?:number, noise?:() => number, blendshapes?:Record<string, number>}} pose
 *   길이는 눈꼬리 사이 거리를 1로 본다.
 */
export function fakeFace({ open = 0, width = 0.55, jaw = open * 0.6, lift = 0, yaw = 0, roll = 0, pitch = 0, scale = 0.25, dx = 0.5, dy = 0.5, t = 0, noise = () => 0, blendshapes = {} } = {}) {
  /** @type {number[][]} */
  const local = Array.from({ length: 478 }, () => [0, 0, 0]);
  const put = (i, x, y, z = 0) => { local[i] = [x, y, z]; };
  put(33, -0.5, 0); put(263, 0.5, 0); put(133, -0.2, 0.01); put(362, 0.2, 0.01);
  put(168, 0, 0, -0.12); put(6, 0, 0.12, -0.16); put(2, 0, 0.6, -0.18); put(1, 0, 0.5, -0.3);
  put(234, -0.8, 0.3, 0.5); put(454, 0.8, 0.3, 0.5); put(10, 0, -0.6, 0);
  put(152, 0, 1.35 + jaw, 0);
  const ring = (ids, w, up, down) => ids.forEach((id, k) => {
    const a = Math.PI + (2 * Math.PI * k) / ids.length; // 왼쪽 입꼬리에서 윗입술 쪽으로 돈다
    const c = Math.cos(a), s = Math.sin(a);
    put(id, (w / 2) * c, 0.85 - lift * Math.abs(c) + (s < 0 ? s * up : s * down), -0.1 * (1 - Math.abs(c)));
  });
  ring(CONTOUR_OUTER, width, 0.1 + open * 0.2, 0.1 + open * 0.8);
  ring(CONTOUR_INNER, width * 0.92, open * 0.2, open * 0.8);
  const [cy, sy, cr, sr, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(roll), Math.sin(roll), Math.cos(pitch), Math.sin(pitch)];
  const aspect = 4 / 3;
  const landmarks = local.map(([x, y, z]) => {
    [x, z] = [cy * x + sy * z, -sy * x + cy * z];
    [y, z] = [cp * y - sp * z, sp * y + cp * z];
    [x, y] = [cr * x - sr * y, sr * x + cr * y];
    return { x: dx + (x * scale) / aspect + noise(), y: dy + y * scale + noise(), z: (z * scale) / aspect + noise() };
  });
  return { t, landmarks, blendshapes: { jawOpen: Math.min(1, open * 2), ...blendshapes }, matrix: null, aspect };
}

/** 항상 같은 순서로 나오는 난수 */
export function seeded(seed = 1) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/**
 * 모음 모양을 이어 붙인 가짜 말. 앞뒤에 다문 입이 붙는다.
 * @param {{open:number, width:number}[]} targets
 */
export function fakeUtterance(targets, { fps = 30, each = 0.18, before = 0.6, after = 0.9, start = 0, jitter = 0, seed = 3, move = (/** @type {number} */ _t) => ({}) } = {}) {
  const random = seeded(seed), rest = { open: 0, width: 0.55 };
  const noise = () => (random() - 0.5) * jitter;
  const total = before + targets.length * each + after, frames = [];
  let now = { ...rest };
  for (let k = 0; k < total * fps; k++) {
    const s = k / fps, i = Math.floor((s - before) / each);
    const goal = s < before || i >= targets.length ? rest : targets[i];
    now = { open: now.open + 0.45 * (goal.open - now.open), width: now.width + 0.45 * (goal.width - now.width) };
    frames.push(fakeFace({ ...now, t: start + s * 1000, noise, ...move(s) }));
  }
  return frames;
}

export const SHAPE = { a: { open: 0.35, width: 0.5 }, i: { open: 0.08, width: 0.68 }, u: { open: 0.07, width: 0.3 }, o: { open: 0.18, width: 0.36 }, m: { open: 0, width: 0.55 }, e: { open: 0.18, width: 0.6 }, eu: { open: 0.05, width: 0.6 }, eo: { open: 0.26, width: 0.46 } };

const OF = { A: SHAPE.a, E: SHAPE.e, I: SHAPE.i, O: SHAPE.o, U: SHAPE.u, EU: SHAPE.eu, EO: SHAPE.eo, M: SHAPE.m };
export const lips = (shapes, options) => fakeUtterance(shapes, { jitter: 0.001, before: 0.1, after: 0.15, each: 0.2, ...options }).map((f) => /** @type {any} */ (lipFrame(f)));
/** 글을 가짜 입 모양으로 말한다 */
export const speak = (text, seed = 5) => lips(hangulVisemes(text).flatMap((v) => Array.from({ length: Math.max(1, Math.round(v.length)) }, () => OF[v.id])), { seed });
export const calibrated = () => { const m = new VisemeModel(); VOWEL_PROMPTS.forEach((p, i) => m.addVowel(p.id, makeSample(lips([OF[p.id], OF[p.id], OF[p.id]], { seed: 40 + i })))); return m; };
