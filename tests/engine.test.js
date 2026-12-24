import test from 'node:test';
import assert from 'node:assert/strict';
import { mouthFeatures, Segmenter, toSample, Matcher, GEOMETRY, SHAPES } from '../engine.js';

const SIZE = GEOMETRY + SHAPES.length;
// 정해진 난수: 검사 결과가 매번 같다
const noise = (seed) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5; }; };
/** 입을 여닫는 가짜 말. shape마다 다른 순서로 움직인다. */
function talk(shape, { seed = 1, fps = 30, ms = 1100, jitter = 0.004, rest = 700 } = {}) {
  const r = noise(seed), out = [];
  for (let t = 0; t < rest + ms + 900; t += 1000 / fps) {
    const u = (t - rest) / ms, on = u > 0 && u < 1;
    const f = Array.from({ length: SIZE }, (_, i) => 0.3 + (on ? 0.12 * Math.sin(Math.PI * u) * Math.sin(shape * 2.1 + i * (1 + shape * 0.37) + u * Math.PI * (2 + shape)) : 0) + r() * jitter);
    out.push({ t, f });
  }
  return out;
}
const cut = (frames) => { const s = new Segmenter(); for (const x of frames) { const r = s.push(x.t, x.f); if (r.state === 'done') return toSample(r.frames); } return null; };

/** 얼굴 점을 돌리고 옮기고 키운다 */
function face(open, { roll = 0, scale = 1, dx = 0, aspect = 4 / 3 } = {}) {
  const p = Array.from({ length: 478 }, () => ({ x: 0, y: 0, z: 0 }));
  const put = { 33: [-1, -1, 0], 263: [1, -1, 0], 168: [0, -1, 0], 2: [0, 0, 0], 0: [0, .3, 0], 13: [0, .4, 0], 14: [0, .4 + open, 0], 17: [0, .55 + open, 0], 61: [-.5, .45, 0], 291: [.5, .45, 0], 78: [-.4, .45, 0], 308: [.4, .45, 0], 152: [0, 1.2 + open, 0] };
  for (const [i, [x, y, z]] of Object.entries(put)) {
    const c = Math.cos(roll), s = Math.sin(roll);
    p[i] = { x: (.5 + dx + .1 * scale * (x * c - y * s)) / aspect, y: .5 + .1 * scale * (x * s + y * c), z: .1 * scale * z / aspect };
  }
  return p;
}
const near = (a, b, e = 1e-9) => a.every((v, i) => Math.abs(v - b[i]) < e);

test('고개를 기울이거나 다가가도 입 특징은 같다', () => {
  const base = mouthFeatures(face(.2), {}, 4 / 3);
  assert.ok(near(base, mouthFeatures(face(.2, { roll: .4, scale: 1.7, dx: .1 }), {}, 4 / 3)));
  assert.ok(near(base, mouthFeatures(face(.2, { aspect: 3 / 4 }), {}, 3 / 4)));
});
test('입을 벌리면 벌림 값이 커진다', () => {
  assert.ok(mouthFeatures(face(.4), {}, 1)[0] > mouthFeatures(face(.1), {}, 1)[0] + .1);
});
test('가만히 있으면 말로 자르지 않는다', () => {
  assert.equal(cut(talk(1, { ms: 1 })), null);
});
for (const fps of [15, 30, 60]) test(`초당 ${fps}장에서 말 한 번을 잘라낸다`, () => {
  const s = cut(talk(1, { fps }));
  assert.ok(s, '잘라낸 말이 있어야 한다');
  assert.ok(s.seconds > .8 && s.seconds < 1.9, `길이 ${s.seconds}`);
});
test('얼굴을 놓치면 처음부터 다시 듣는다', () => {
  const s = new Segmenter(), frames = talk(1).slice(0, 36);
  for (const x of frames) s.push(x.t, x.f);
  assert.equal(s.push(frames.at(-1).t + 900, frames[0].f).state, 'waiting');
});
const taught = [1, 2, 3, 4].map((shape) => ({ text: `말${shape}`, samples: [11, 12, 13].map((k) => cut(talk(shape, { seed: k * shape, ms: 1000 + k * 12 }))) }));
test('세 번 가르친 말을 다시 알아본다', () => {
  const m = new Matcher(taught);
  for (const shape of [1, 2, 3, 4]) assert.equal(m.match(cut(talk(shape, { seed: 77 + shape, ms: 1230 }))).text, `말${shape}`);
});
test('가르치지 않은 움직임은 확실하다고 하지 않는다', () => {
  assert.equal(new Matcher(taught).match(cut(talk(9, { seed: 5 }))).sure, false);
});
test('같은 입 모양의 두 말은 헷갈린다고 알려 준다', () => {
  const twin = { text: '쌍둥이', samples: [21, 22, 23].map((k) => cut(talk(1, { seed: k }))) };
  const pairs = new Matcher([...taught, twin]).lookalikes();
  assert.deepEqual(pairs, [['말1', '쌍둥이']]);
});
test('가르친 말이 없으면 아무 말도 고르지 않는다', () => {
  assert.equal(new Matcher([]).match(cut(talk(1))).text, null);
});
