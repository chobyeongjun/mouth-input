import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandEngine, createPersonalGestures } from '../../hand/engine/index.js';
import { clip, join, rng } from './synthetic.js';

const TAU = Math.PI * 2;
/** 사람마다, 할 때마다 조금씩 달라지는 동작 */
const circle = (/** @type {number} */ seed) => { const r = rng(seed), A = 0.13 + 0.03 * r.u(), d = 900 + 400 * r.u(), ph = r.g() * 0.25; return clip(d, (t) => ({ pose: 'one', cx: 0.5 + A * Math.cos((TAU * t) / d + ph), cy: 0.5 + A * 1.3 * Math.sin((TAU * t) / d + ph) }), { seed }); };
const chop = (/** @type {number} */ seed) => { const r = rng(seed), A = 0.12 + 0.03 * r.u(), d = 900 + 300 * r.u(); return clip(d, (t) => ({ pose: 'four', cy: 0.5 + A * Math.sin((TAU * 2 * t) / d) }), { seed }); };
const rock = (/** @type {number} */ seed) => { const r = rng(seed); return clip(700, () => ({ pose: 'rock', roll: r.g() * 1, cx: 0.45 }), { seed }); };
const zig = (/** @type {number} */ seed) => clip(1000, (t) => ({ pose: 'one', cx: 0.3 + 0.4 * (t / 1000), cy: 0.5 + 0.12 * Math.sin((TAU * 3 * t) / 1000) }), { seed });
const trained = () => { const g = createPersonalGestures(); for (let i = 1; i <= 4; i++) { g.addSample('간 봐줘', circle(i)); g.addSample('썰기', chop(i + 20)); g.addSample('록', rock(i + 40)); } return g; };

test('예시가 3개보다 적으면 아직 안 써요', () => {
  const g = createPersonalGestures(); const a = g.addSample('원', circle(1)); assert.equal(a.ok, true); assert.equal(a.need, 2);
  assert.equal(g.match(circle(2)).name, null);
});
test('배운 동작을 새 예시로 알아봐요', () => {
  const g = trained(); let ok = 0; const n = 20;
  for (let i = 0; i < n; i++) { ok += +(g.match(circle(100 + i)).name === '간 봐줘'); ok += +(g.match(chop(200 + i)).name === '썰기'); ok += +(g.match(rock(300 + i)).name === '록'); }
  assert.ok(ok >= 54, `${ok}/60`);
});
test('모르는 동작은 거절해요', () => {
  const g = trained(); const still = (/** @type {string} */ pose) => clip(900, () => ({ pose }));
  for (let i = 0; i < 10; i++) assert.equal(g.match(zig(400 + i)).name, null);
  for (const p of ['palm', 'fist', 'two', 'grip']) assert.equal(g.match(still(p)).name, null, p);
});
test('손 모양이 같아도 엄지 방향이 반대면 다른 동작이에요', () => {
  const down = (/** @type {number} */ s) => clip(700, () => ({ pose: 'thumb', roll: 90 + rng(s).g() * 4 }), { seed: s }), g = createPersonalGestures(); for (let i = 1; i <= 4; i++) assert.equal(g.addSample('별로', down(i)).ok, true);
  assert.equal(g.match(down(9)).name, '별로'); assert.equal(g.match(clip(700, () => ({ pose: 'thumb', roll: 90, side: 'Left' }))).name, null);
});
test('비슷한 동작 두 개를 가르치면 알려줘요', () => {
  const g = createPersonalGestures(); for (let i = 1; i <= 3; i++) { g.addSample('하나', circle(i)); g.addSample('둘', circle(i + 50)); }
  assert.ok(g.conflicts().some((c) => c.a === '하나' && c.b === '둘'));
});
test('기본 동작과 같은 예시는 받지 않아요', () => {
  const r = createPersonalGestures().addSample('내 손바닥', clip(800, () => ({ pose: 'palm' }))); assert.equal(r.ok, false); assert.equal(r.reason, 'same_as_builtin');
});
test('저장했다가 다시 불러와요. 망가진 저장값은 거절해요', () => {
  const g = createPersonalGestures(JSON.parse(JSON.stringify(trained().toJSON()))); assert.equal(g.match(circle(77)).name, '간 봐줘');
  assert.throws(() => createPersonalGestures(/** @type {any} */ ({ version: 9 })));
});
test('엔진 안에서 연속 화면을 보고 배운 동작을 찾아요', () => {
  const e = createHandEngine({ personal: trained() }); const hold = (/** @type {any} */ s) => clip(500, () => s);
  const fs = join(hold({ pose: 'one', cx: 0.63, cy: 0.5 }), circle(500), clip(700, () => null), rock(501), clip(700, () => null), clip(2500, (t) => ({ pose: 'grip', cx: 0.5 + 0.2 * Math.sin(t / 200) })));
  const ev = fs.flatMap((f) => e.update(f).events).filter((x) => x.type === 'personal').map((x) => x.name);
  assert.deepEqual(ev, ['간 봐줘', '록']);
});
