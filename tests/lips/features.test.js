import test from 'node:test';
import assert from 'node:assert/strict';
import { lipFrame, CHANNELS, INDEX, levelTexture, hasTexture } from '../../lips/features.js';
import { fakeFace } from './helpers.js';

const close = (a, b, eps, why) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${why} [${i}] ${v} vs ${b[i]}`));

test('고개를 돌리거나 기울이거나 가까이 와도 입 특징이 같다', () => {
  const still = lipFrame(fakeFace({ open: 0.2 }));
  for (const pose of [{ roll: 0.3 }, { yaw: 0.35 }, { pitch: 0.25 }, { scale: 0.4 }, { dx: 0.3, dy: 0.35 }, { roll: -0.2, yaw: -0.2, scale: 0.18 }]) {
    close(lipFrame(fakeFace({ open: 0.2, ...pose })).v, still.v, 1e-6, JSON.stringify(pose));
  }
});

test('입을 벌리면 벌어짐이, 오므리면 너비가 바뀐다', () => {
  const rest = lipFrame(fakeFace()), open = lipFrame(fakeFace({ open: 0.3 })), round = lipFrame(fakeFace({ width: 0.3 }));
  assert.ok(open.v[INDEX.gap] > rest.v[INDEX.gap] + 0.2);
  assert.ok(round.v[INDEX.width] < rest.v[INDEX.width] - 0.2);
  assert.ok(Math.abs(round.v[INDEX.gap] - rest.v[INDEX.gap]) < 1e-6);
});

test('채널 자리가 겹치지 않고 전체 길이와 맞는다', () => {
  const { v } = lipFrame(fakeFace());
  let at = 0;
  for (const [from, to] of Object.values(CHANNELS)) { assert.equal(from, at); assert.ok(to > from); at = to; }
  assert.equal(v.length, at);
  assert.ok(v.every(Number.isFinite));
});

test('입 조각은 밝기와 대비가 달라져도 말 단위로 맞추면 거의 같은 값이 된다', () => {
  const crop = (k) => Uint8Array.from({ length: 48 * 32 }, (_, i) => 90 + (30 + k * 5) * Math.sin((i % 48) / 7) + 25 * Math.cos(Math.floor(i / 48) / 4));
  const rows = (change) => [0, 1, 2].map((k) => lipFrame({ ...fakeFace(), mouth: crop(k).map(change) }).v);
  const plain = levelTexture(rows((v) => v)), dim = levelTexture(rows((v) => v * 0.6 + 70));
  plain.forEach((row, k) => { assert.equal(row.length, 48); close(dim[k], row, 0.08, '밝기'); });
  assert.ok(Math.abs(plain[0][1]) > 0.2);
  assert.ok(hasTexture(rows((v) => v)[0]));
  assert.ok(!hasTexture(lipFrame(fakeFace()).v));
});

test('점이 모자라거나 눈이 겹치면 null을 준다', () => {
  assert.equal(lipFrame({ t: 0, landmarks: [], blendshapes: {}, matrix: null }), null);
  assert.equal(lipFrame({ t: 0, landmarks: Array.from({ length: 478 }, () => ({ x: 0, y: 0, z: 0 })), blendshapes: {}, matrix: null }), null);
});
