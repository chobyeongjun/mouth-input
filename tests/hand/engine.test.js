import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandEngine } from '../../hand/engine/index.js';
import { clip, join, hand, rng } from './synthetic.js';

/** @param {any} engine @param {any[]} frames */
const run = (engine, frames) => frames.flatMap((f) => engine.update(f).events);
const names = (/** @type {any[]} */ ev) => ev.filter((e) => e.type === 'command' || e.type === 'choose').map((e) => e.name ?? e.value);
const none = clip(400, () => null);
const ease = (/** @type {number} */ x) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };
/** 멈췄다가 휙 움직이는 손 */
const swipe = (/** @type {number} */ from, /** @type {number} */ to, o = {}) => clip(1100, (t) => ({ pose: 'palm', cx: from + (to - from) * ease((t - 400) / 260), ...o }));

test('손바닥을 들고 있으면 stop을 한 번만 내요', () => {
  assert.deepEqual(names(run(createHandEngine(), join(none, clip(3000, () => ({ pose: 'palm' }))))), ['stop']);
});
test('잠깐 스친 손바닥은 무시해요', () => {
  assert.deepEqual(names(run(createHandEngine(), join(clip(350, () => ({ pose: 'palm' })), clip(800, () => ({ pose: 'grip' }))))), []);
});
test('손바닥은 화면에서 90도나 180도 돌아가도 알아봐요', () => {
  for (const roll of [0, 90, 180, 270]) assert.deepEqual(names(run(createHandEngine({ view: 'any' }), clip(1500, () => ({ pose: 'palm', roll })))), ['stop'], `roll ${roll}`);
});
test('세워 둔 휴대폰에서는 일부러 보여 준 손바닥만 멈춤이에요: 손등이나 아래로 향한 손은 아니에요', () => {
  for (const [o, want] of /** @type {[any, string[]][]} */ ([[{}, ['stop']], [{ side: 'Left' }, ['stop']], [{ roll: 35 }, ['stop']], [{ yaw: 180 }, []], [{ roll: 180 }, []], [{ roll: 90 }, []]])) assert.deepEqual(names(run(createHandEngine(), clip(1500, () => ({ pose: 'palm', ...o })))), want, JSON.stringify(o));
});
test('엄지 척은 done, 엄지 내림과 전화 손 모양은 아무것도 아니에요', () => {
  assert.deepEqual(names(run(createHandEngine(), clip(1800, () => ({ pose: 'thumb', roll: -90 })))), ['done']);
  assert.deepEqual(names(run(createHandEngine(), clip(1800, () => ({ pose: 'thumb', roll: 90, side: 'Left' })))), ['done']);
  assert.deepEqual(names(run(createHandEngine(), clip(1800, () => ({ pose: 'thumb', roll: 90 })))), []);
  assert.deepEqual(names(run(createHandEngine(), clip(1800, () => ({ pose: 'call', roll: -90 })))), []);
});
test('휙 넘기기: 앞 카메라에서는 화면이 뒤집혀 있어서 방향을 바로잡아요', () => {
  // 앞 카메라 원본에서 x가 커지면 사용자의 왼쪽이에요
  assert.deepEqual(names(run(createHandEngine({ facing: 'user' }), swipe(0.3, 0.75))), ['next']);
  assert.deepEqual(names(run(createHandEngine({ facing: 'user' }), swipe(0.75, 0.3))), ['again']);
  assert.deepEqual(names(run(createHandEngine({ facing: 'environment' }), swipe(0.75, 0.3))), ['next']);
});
test('15fps에서도 넘기기를 알아보고, 되돌아오는 손은 세지 않아요', () => {
  const back = clip(2200, (t) => ({ pose: 'palm', cx: 0.3 + 0.45 * (ease((t - 400) / 260) - ease((t - 900) / 300)) }), { fps: 15 });
  assert.deepEqual(names(run(createHandEngine({ facing: 'user' }), back)), ['next']);
});
test('천천히 옮기는 손, 위아래로 움직이는 손, 주먹을 휘두르는 손은 넘기기가 아니에요', () => {
  const on = { commands: ['next', 'again'] };
  assert.deepEqual(names(run(createHandEngine(on), clip(3000, (t) => ({ pose: 'palm', cx: 0.25 + 0.5 * (t / 3000) })))), []);
  // 1초에 걸쳐 자리를 옮기는 손. 진짜 사진 시험에서 이 정도 속도가 넘기기로 잘못 잡혔어요
  assert.deepEqual(names(run(createHandEngine(on), clip(2400, (t) => ({ pose: 'palm', cx: 0.25 + 0.5 * ease((t - 400) / 1000) })))), []);
  assert.deepEqual(names(run(createHandEngine(on), clip(1200, (t) => ({ pose: 'palm', cy: 0.3 + 0.4 * ease((t - 400) / 260) })))), []);
  assert.deepEqual(names(run(createHandEngine(on), swipe(0.3, 0.75, { pose: 'grip' }))), []);
});
test('손가락 수 1~5를 세요', () => {
  for (const [pose, n] of [['one', 1], ['two', 2], ['three', 3], ['three_thumb', 3], ['four', 4], ['five', 5]]) for (const side of /** @type {const} */ (['Right', 'Left']))
    assert.deepEqual(names(run(createHandEngine({ mode: 'choose' }), clip(1500, () => ({ pose: String(pose), side, yaw: 12, roll: 20 })))), [n], `${pose} ${side}`);
});
test('세는 모드에서 rock 손 모양과 물건을 쥔 손은 거절해요', () => {
  for (const pose of ['rock', 'grip', 'call', 'fist']) assert.deepEqual(names(run(createHandEngine({ mode: 'choose' }), clip(2000, () => ({ pose })))), [], pose);
});
test('숫자를 바꾸면 새로 고르고, 바뀌는 순간의 중간 값은 내지 않아요', () => {
  assert.deepEqual(names(run(createHandEngine({ mode: 'choose' }), join(clip(1300, () => ({ pose: 'two' })), clip(150, () => ({ pose: 'three' })), clip(2000, () => ({ pose: 'four' }))))), [2, 4]);
});
test('palm 깨우기 방식에서는 손바닥을 먼저 보여야 다른 동작이 먹어요', () => {
  const thumb = clip(1500, () => ({ pose: 'thumb', roll: -90 }));
  assert.deepEqual(names(run(createHandEngine({ arming: 'palm' }), thumb)), []);
  const ev = run(createHandEngine({ arming: 'palm' }), join(clip(700, () => ({ pose: 'palm' })), thumb));
  assert.deepEqual(names(ev), ['done']); assert.ok(ev.some((e) => e.type === 'armed'));
  assert.deepEqual(names(run(createHandEngine({ arming: 'palm' }), join(clip(700, () => ({ pose: 'palm' })), clip(5000, () => null), thumb))), []);
});
test('요리하는 손: 쥐고 흔들고 돌리는 2분 동안 오작동이 없어요', () => {
  const r = rng(7); let s = { cx: 0.5, cy: 0.5, roll: 0, pitch: 0, yaw: 0, p: 'grip' }, next = 0; let a = s, b = s, t0 = 0;
  const frames = clip(120000, (t) => {
    if (t >= next) { a = b; t0 = t; next = t + 250 + r.u() * 900; b = { cx: 0.2 + 0.6 * r.u(), cy: 0.3 + 0.5 * r.u(), roll: r.g() * 50, pitch: r.g() * 25, yaw: r.g() * 25, p: ['grip', 'grip', 'fist', 'pinch'][Math.floor(r.u() * 4)] }; }
    const k = ease((t - t0) / (next - t0)), m = (/** @type {'cx'|'cy'|'roll'|'pitch'|'yaw'} */ q) => a[q] + (b[q] - a[q]) * k;
    return { pose: b.p, cx: m('cx'), cy: m('cy'), roll: m('roll'), pitch: m('pitch'), yaw: m('yaw') };
  });
  for (const mode of ['command', 'choose']) assert.deepEqual(names(run(createHandEngine({ mode }), frames)), [], mode);
});
test('안 보이는 이유를 알려줘요', () => {
  const last = (/** @type {any[]} */ fs) => { const e = createHandEngine(); let v; for (const f of fs) v = e.update(f).view; return v.quality; };
  assert.equal(last(clip(500, () => ({ pose: 'palm' }))).reason, null);
  assert.equal(last(none).reason, 'no_hand');
  assert.equal(last(clip(500, () => ({ pose: 'palm', z: 190 }))).reason, 'too_far');
  assert.equal(last(clip(500, () => ({ pose: 'palm', cx: 0.93 }))).reason, 'cut_off');
  assert.equal(last(clip(600, (t) => ({ pose: 'palm', cx: 0.2 + (t / 600) * 0.6 * 3 % 0.6 }))).reason, 'too_fast');
  assert.equal(last(clip(500, () => ({ pose: 'palm', yaw: 80 }))).reason, 'edge_on');
  // 빠르게 움직이다 놓친 손은 '손 없음'이 아니라 '너무 빨라요'예요
  assert.equal(last(join(clip(300, (t) => ({ pose: 'palm', cx: 0.25 + (t / 300) * 0.5 })), clip(100, () => null))).reason, 'too_fast');
  assert.match(last(none).message, /손/);
});
test('손이 여러 개여도 잡고 있던 손을 계속 따라가요', () => {
  const e = createHandEngine(), r = rng(3); let ev = [];
  for (let t = 0; t < 1500; t += 50) { const hs = [hand({ pose: 'palm', cx: 0.3, jitter: 1 }, r), hand({ pose: 'grip', cx: 0.75, z: 48, jitter: 1 }, r)]; if ((t / 50) % 2) hs.reverse(); ev.push(...e.update({ t, width: 640, height: 480, hands: t < 200 ? [hs[(t / 50) % 2 ? 1 : 0]] : hs }).events); }
  assert.deepEqual(names(ev), ['stop']);
});
test('가리키기: 검지 끝이 향하는 상자를 골라요', () => {
  const e = createHandEngine({ mode: 'point' });
  e.setTargets([{ id: 'L', x: 0.02, y: 0.05, w: 0.25, h: 0.25 }, { id: 'R', x: 0.7, y: 0.05, w: 0.25, h: 0.25 }]);
  const ev = run(e, clip(1800, () => ({ pose: 'one', cx: 0.45, cy: 0.72, roll: 38 })));
  assert.deepEqual(ev.filter((x) => x.type === 'point').map((x) => x.id), ['R']);
  const v = e.update({ ...clip(50, () => ({ pose: 'one', cx: 0.45, cy: 0.72, roll: 38 }))[0], t: 1900 }).view;
  assert.ok(v.point && v.point.target.x > 0.6);
});
test('프레임이 이상해도 죽지 않아요', () => {
  const e = createHandEngine(), h = hand({});
  e.update({ t: 0, hands: [{ ...h, landmarks: h.landmarks.slice(0, 5) }] }); e.update({ t: 0, hands: [h] }); e.update({ t: -50, hands: [h] });
  e.update({ t: 100, hands: [{ ...h, landmarks: h.landmarks.map(() => ({ x: NaN, y: 0, z: 0 })) }] });
  assert.equal(e.update({ t: 150, hands: [] }).events.length, 0);
});
test('화면이 오래 멈췄다 돌아오면 유지 시간과 다이얼을 이어 쓰지 않아요', () => {
  const e = createHandEngine();
  assert.deepEqual(names(run(e, clip(500, () => ({ pose: 'palm' })))), []);
  assert.deepEqual(names(run(e, clip(400, () => ({ pose: 'palm' }), { t0: 20000 }))), []); // 다시 0.7초를 채워야 해요
  const d = createHandEngine({ mode: 'dial', facing: 'environment', dial: { value: 10 } });
  run(d, join(clip(400, () => ({ pose: 'pinch', gapCm: 6 })), clip(500, () => ({ pose: 'pinch' }))));
  const ev = run(d, join(clip(300, () => ({ pose: 'pinch', roll: 60 })), clip(400, () => ({ pose: 'pinch', roll: 60, gapCm: 6 }))).map((f) => ({ ...f, t: f.t + 20000 })));
  assert.ok(ev.some((x) => x.phase === 'cancel' && x.value === 10)); assert.ok(!ev.some((x) => x.phase === 'confirm' && x.value !== 10), JSON.stringify(ev));
});
test('한 손이 사라지고 다른 손이 나타난 건 넘기기가 아니에요', () => {
  for (const [a, b] of [['Right', 'Left'], ['Left', 'Right']]) for (const gap of [0, 50, 100]) {
    const swap = [...clip(600, () => ({ pose: 'palm', side: a, cx: 0.27 })), ...clip(500, () => ({ pose: 'palm', side: b, cx: 0.74 }), { t0: 650 + gap })];
    assert.deepEqual(names(run(createHandEngine({ commands: ['next', 'again'] }), swap)), [], `${a}→${b} ${gap}`);
  }
});
test('한 손이 물건을 쥐고 있어도 다른 손으로 든 손바닥을 멈춤으로 봐요', () => {
  for (const swap of [false, true]) {
    const e = createHandEngine(), r = rng(5), ev = [];
    for (let t = 0; t < 2500; t += 50) {
      const hs = [hand({ pose: 'grip', cx: 0.74, z: 45, jitter: 1 }, r), ...(t < 800 ? [] : [hand({ pose: 'palm', cx: 0.27, side: 'Left', jitter: 1 }, r)])];
      ev.push(...e.update({ t, width: 640, height: 480, hands: swap ? hs.reverse() : hs }).events);
    }
    assert.deepEqual(names(ev), ['stop']);
  }
});
