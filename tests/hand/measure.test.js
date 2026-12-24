import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandRuler } from '../../hand/engine/index.js';
import { hand, rng, KNUCKLE_WIDTH_CM, W, H } from './synthetic.js';

const size = { width: W, height: H };
/** 자로 잰 값과 납작한 손 한 장면으로 맞춘 자. 합성 손의 살 두께는 1.2cm로 둬요 */
const ruler = () => { const r = createHandRuler(); r.calibrate({ knuckleWidthCm: KNUCKLE_WIDTH_CM, hand: hand({ pose: 'palm' }), ...size }); r.calibrateTouch(hand({ pose: 'span', gapCm: 1.2 }), size); return r; };

test('맞추기 전에는 숫자를 내지 않아요', () => {
  const m = createHandRuler().measure(hand({ pose: 'span', gapCm: 6 }), size);
  assert.equal(m.cm, null); assert.equal(m.warning, 'not_calibrated');
});
test('말이 안 되는 손 너비는 거절해요', () => {
  assert.throws(() => createHandRuler().calibrate({ knuckleWidthCm: 85 }), /cm/); assert.throws(() => createHandRuler().calibrate({ knuckleWidthCm: NaN }));
});
test('거리와 화면 회전이 달라도 손가락 사이를 재요', () => {
  const r = ruler();
  for (const z of [30, 50, 80]) for (const roll of [0, 45, 90, 180]) for (const gap of [3, 6, 9]) {
    const m = r.measure(hand({ pose: 'span', gapCm: gap, z, roll }), size);
    assert.equal(m.warning, z < 40 ? 'too_close' : null); // 가까우면 원근 때문에 오차가 커져요
    assert.ok(Math.abs(m.cm - (gap - 1.2)) <= m.errorCm, `z${z} r${roll} g${gap}: ${m.cm}±${m.errorCm}`);
    assert.ok(m.errorCm < (z < 40 ? 2.6 : 1.6), `오차 ${m.errorCm}`);
  }
});
test('기울이면 경고하고 오차 범위가 넓어져요', () => {
  const r = ruler(), flat = r.measure(hand({ pose: 'span', gapCm: 6 }), size), tilt = r.measure(hand({ pose: 'span', gapCm: 6, pitch: 40 }), size);
  assert.equal(flat.warning, null); assert.equal(tilt.warning, 'tilted'); assert.ok(tilt.errorCm > flat.errorCm); assert.ok(tilt.tiltDeg > 25);
});
test('오차 범위가 정직해요: 무작위 자세 2000개에서 참값이 85% 넘게 범위 안에 있어요', () => {
  const g = rng(11); let hit = 0; const n = 2000;
  for (let i = 0; i < n; i++) {
    const r = createHandRuler(); r.calibrate({ knuckleWidthCm: KNUCKLE_WIDTH_CM + g.g() * 0.15, hand: hand({ pose: 'palm', jitter: 2, pitch: g.g() * 6, yaw: g.g() * 6 }, g), ...size });
    r.calibrateTouch(hand({ pose: 'span', gapCm: 1.2, jitter: 2 }, g), size);
    const gap = 2 + g.u() * 9, m = r.measure(hand({ pose: 'span', gapCm: gap, z: 28 + g.u() * 45, roll: g.u() * 360, pitch: (g.u() - 0.5) * 40, yaw: (g.u() - 0.5) * 40, jitter: 2 }, g), size);
    if (Math.abs(m.cm - (gap - 1.2)) <= m.errorCm) hit++;
  }
  assert.ok(hit / n > 0.85, `범위 안 ${hit}/${n}`);
});
