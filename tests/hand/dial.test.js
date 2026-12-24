import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandEngine, dialCurve } from '../../hand/engine/index.js';
import { clip, join } from './synthetic.js';

const run = (/** @type {any} */ e, /** @type {any[]} */ fs) => fs.flatMap((f) => e.update(f).events);
const open = clip(400, () => ({ pose: 'pinch', gapCm: 6 }));
/** 집고 degrees만큼 돌린 다음 놓아요. 놓을 때 손이 살짝 더 돌아가요 */
const turn = (/** @type {number} */ deg, o = {}, opt = {}) => join(open,
  clip(400, () => ({ pose: 'pinch', ...o }), opt), clip(1200, (t) => ({ pose: 'pinch', roll: (deg * t) / 1200, ...o }), opt), clip(400, () => ({ pose: 'pinch', roll: deg, ...o }), opt),
  clip(500, (t) => ({ pose: 'pinch', roll: deg + Math.min(12, t / 20), gapCm: Math.min(7, 1.2 + t / 40), ...o }), opt));

test('집어서 돌리면 분이 바뀌고 놓으면 확정돼요', () => {
  const e = createHandEngine({ mode: 'dial', facing: 'environment', dial: { value: 10 } });
  const ev = run(e, turn(32)), end = ev.filter((x) => x.type === 'dial' && x.phase === 'confirm');
  assert.equal(ev.filter((x) => x.phase === 'grab').length, 1);
  assert.equal(end.length, 1); assert.equal(end[0].value, 14); // 32도 / 8도
  const ticks = ev.filter((x) => x.phase === 'tick').map((x) => x.value);
  assert.deepEqual(ticks, [11, 12, 13, 14]); // 한 칸씩, 되돌이 없이
});
test('앞 카메라에서는 도는 방향이 반대로 보여요', () => {
  const end = run(createHandEngine({ mode: 'dial', facing: 'user', dial: { value: 10 } }), turn(-32)).find((x) => x.phase === 'confirm');
  assert.equal(end.value, 14);
});
test('가만히 집고 있으면 값이 떨리지 않아요', () => {
  for (let seed = 1; seed <= 10; seed++) {
    const ev = run(createHandEngine({ mode: 'dial', dial: { value: 5 } }), join(open, clip(6000, () => ({ pose: 'pinch' }), { seed, jitter: 2.5 })));
    assert.equal(ev.filter((x) => x.phase === 'tick').length, 0, `seed ${seed}`);
  }
});
test('세밀한 구간과 빠른 구간: 곡선은 끊기지 않고 되돌릴 수 있어요', () => {
  assert.equal(dialCurve(8), 1); assert.equal(dialCurve(-40), -5); assert.ok(dialCurve(60) > 12);
  for (let d = -90; d < 90; d++) assert.ok(dialCurve(d + 1) > dialCurve(d) && dialCurve(d + 1) - dialCurve(d) < 0.6);
});
test('180도 경계를 넘어도 튀지 않아요', () => {
  const e = createHandEngine({ mode: 'dial', facing: 'environment', dial: { value: 10 } });
  const base = 165, ev = run(e, join(clip(400, () => ({ pose: 'pinch', gapCm: 6, roll: base })), clip(300, () => ({ pose: 'pinch', roll: base })), clip(1200, (t) => ({ pose: 'pinch', roll: base + (32 * t) / 1200 })), clip(300, () => ({ pose: 'pinch', roll: base + 32 })), clip(400, () => ({ pose: 'pinch', roll: base + 32, gapCm: 6 }))));
  assert.equal(ev.find((x) => x.phase === 'confirm')?.value, 14);
});
test('비스듬히 봐서 맞댄 손끝이 떨어져 보여도, 방금 벌어졌던 폭과 견줘서 집기를 알아봐요', () => {
  const ev = run(createHandEngine({ mode: 'dial' }), join(clip(500, () => ({ pose: 'pinch', gapCm: 8 })), clip(600, () => ({ pose: 'pinch', gapCm: 2.8 })), clip(500, () => ({ pose: 'pinch', gapCm: 8 }))));
  assert.deepEqual(ev.filter((x) => x.phase !== 'tick').map((x) => x.phase), ['grab', 'confirm']);
});
test('손이 사라지면 확정하지 않고 원래 값으로 돌아가요', () => {
  const e = createHandEngine({ mode: 'dial', facing: 'environment', dial: { value: 10 } });
  const ev = run(e, join(open, clip(300, () => ({ pose: 'pinch' })), clip(600, (t) => ({ pose: 'pinch', roll: t / 15 })), clip(1500, () => null)));
  assert.ok(ev.some((x) => x.phase === 'cancel' && x.value === 10)); assert.ok(!ev.some((x) => x.phase === 'confirm'));
});
test('한두 프레임 놓쳐도 계속 잡고 있어요', () => {
  const e = createHandEngine({ mode: 'dial', facing: 'environment', dial: { value: 10 } });
  const fs = turn(32).map((f, i) => (i > 15 && i % 9 === 0 ? { ...f, hands: [] } : f));
  assert.equal(run(e, fs).find((x) => x.phase === 'confirm')?.value, 14);
});
test('주먹과 처음부터 닫혀 있던 손은 집기가 아니에요. 최솟값 아래로 안 내려가요', () => {
  assert.equal(run(createHandEngine({ mode: 'dial' }), clip(2000, () => ({ pose: 'fist' }))).length, 0);
  assert.equal(run(createHandEngine({ mode: 'dial' }), join(clip(400, () => ({ pose: 'palm' })), clip(1000, () => ({ pose: 'fist' })))).length, 0);
  assert.equal(run(createHandEngine({ mode: 'dial', facing: 'environment', dial: { value: 2, min: 0 } }), turn(-60)).find((x) => x.phase === 'confirm')?.value, 0);
});
