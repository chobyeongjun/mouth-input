import test from 'node:test';
import assert from 'node:assert/strict';
import { Segmenter } from '../../lips/segment.js';
import { lipFrame } from '../../lips/features.js';
import { fakeFace, fakeUtterance, SHAPE, seeded } from './helpers.js';

const run = (faces, options) => {
  const s = new Segmenter(options), done = [];
  for (const f of faces) { const r = s.push(f && lipFrame(f)); if (r.state === 'done') done.push(r.utterance); }
  return done;
};
const { a, i, u, m, o } = SHAPE;
const PHRASE = [a, m, i, o, a, u];

test('말 한 번을 하나로 자르고 앞뒤 경계가 가깝다', () => {
  const done = run(fakeUtterance(PHRASE, { jitter: 0.0006 }));
  assert.equal(done.length, 1);
  assert.equal(done[0].kind, 'speech');
  assert.ok(Math.abs(done[0].from - 600) < 200, `시작 ${done[0].from}`);
  assert.ok(Math.abs(done[0].to - 1680) < 400, `끝 ${done[0].to}`);
});

test('카메라가 어두워 점이 많이 흔들려도 말의 끝을 찾는다', () => {
  for (const jitter of [0.0012, 0.002]) for (let seed = 1; seed < 6; seed++) {
    const done = run(fakeUtterance(PHRASE, { jitter, seed, before: 1.5, after: 1.6 })).filter((x) => x.kind === 'speech');
    assert.equal(done.length, 1, `흔들림 ${jitter}, ${seed}`);
    assert.ok(Math.abs(done[0].to - 2580) < 500, `끝 ${done[0].to}`);
  }
});

test('초당 장수가 달라도 자른다', () => {
  for (const fps of [15, 25, 60]) assert.equal(run(fakeUtterance(PHRASE, { fps, jitter: 0.0005, after: 1.6 })).filter((x) => x.kind === 'speech').length, 1, `${fps}장`);
});

test('고개만 움직이면 말로 보지 않는다', () => {
  const random = seeded(8), faces = [];
  for (let k = 0; k < 120; k++) {
    const s = k / 30;
    faces.push(fakeFace({ t: s * 1000, yaw: 0.35 * Math.sin(s * 3), pitch: 0.2 * Math.sin(s * 2), dx: 0.5 + 0.1 * Math.sin(s * 2.5), scale: 0.25 + 0.05 * Math.sin(s), noise: () => (random() - 0.5) * 0.0006 }));
  }
  assert.equal(run(faces).length, 0);
});

test('고개를 움직이며 말해도 하나로 자른다', () => {
  const done = run(fakeUtterance(PHRASE, { jitter: 0.0005, move: (s) => ({ yaw: 0.25 * Math.sin(s * 3), dy: 0.5 + 0.04 * Math.sin(s * 4) }) }));
  assert.deepEqual(done.map((x) => x.kind), ['speech']);
});

test('웃음은 말이 아니라고 알려 준다', () => {
  const faces = Array.from({ length: 100 }, (_, k) => {
    const s = k / 30, x = Math.min(1, Math.max(0, (s - 0.6) / 0.35)) * Math.min(1, Math.max(0, (2.3 - s) / 0.4));
    return fakeFace({ t: s * 1000, width: 0.55 + 0.17 * x, lift: 0.08 * x, open: 0.03 * x });
  });
  const done = run(faces);
  assert.ok(done.every((d) => d.kind === 'smile'), JSON.stringify(done.map((d) => d.kind)));
});

test('다문 채 씹는 움직임은 말이 아니라고 알려 준다', () => {
  const faces = Array.from({ length: 160 }, (_, k) => {
    const s = k / 30, x = s > 0.6 && s < 3.8 ? (1 - Math.cos((s - 0.6) * 2 * Math.PI * 1.5)) / 2 : 0;
    return fakeFace({ t: s * 1000, jaw: 0.16 * x, width: 0.55 - 0.05 * x, open: 0.008 * x });
  });
  const done = run(faces);
  assert.ok(done.every((d) => d.kind === 'chew'), JSON.stringify(done.map((d) => d.kind)));
});

test('끝없이 움직이면 너무 길다고 알려 준다', () => {
  const done = run(fakeUtterance(Array.from({ length: 50 }, (_, k) => (k % 2 ? a : u))), { longest: 5000 });
  assert.equal(done[0].kind, 'long');
});

test('얼굴을 놓치면 처음부터 다시 기다린다', () => {
  const faces = fakeUtterance(PHRASE), s = new Segmenter();
  for (const f of faces.slice(0, 30)) s.push(lipFrame(f));
  assert.equal(s.state, 'moving');
  const late = lipFrame({ ...faces[30], t: faces[30].t + 2000 });
  assert.equal(s.push(late).state, 'waiting');
  s.push(null);
  assert.equal(s.state, 'waiting');
});

test('finish()는 말하는 중에 바로 끝낸다', () => {
  const s = new Segmenter();
  for (const f of fakeUtterance(PHRASE).slice(0, 48)) s.push(lipFrame(f));
  const r = s.finish();
  assert.equal(r?.kind, 'speech');
  assert.equal(s.finish(), null);
});

test('모음을 1초 넘게 붙잡고 있어도 입을 다물 때까지 한 번으로 본다', () => {
  for (const [name, shape] of Object.entries({ a, i, u, o, eu: SHAPE.eu })) {
    const done = run(fakeUtterance(Array(7).fill(shape), { jitter: 0.0004 }), { hold: true });
    assert.equal(done.length, 1, name);
    assert.ok(done[0].to > 1600, `${name} ${done[0].to}`);
  }
});

test('말하는 중에 얼굴이 사라지면 움직이는 중에 머물지 않는다', () => {
  for (const fps of [15, 30]) {
    const s = new Segmenter(), faces = fakeUtterance(PHRASE, { fps });
    for (const f of faces.slice(0, fps)) s.push(lipFrame(f));
    assert.equal(s.state, 'moving');
    for (let k = 0; k < fps * 0.2; k++) assert.equal(s.push(null).state, 'moving'); // 잠깐 놓친 것은 이어서 본다
    const states = Array.from({ length: fps }, () => s.push(null));
    assert.deepEqual(states.at(-1), { state: 'waiting', motion: 0 }, `초당 ${fps}장`);
    assert.equal(s.finish(), null);
    const back = fakeUtterance(PHRASE, { fps, start: 5000, after: 1.6 }).flatMap((f) => s.push(lipFrame(f)).utterance ?? []);
    assert.deepEqual(back.map((x) => x.kind), ['speech']);
  }
});

test('얼굴을 띄엄띄엄 놓쳐도 하던 말은 이어진다', () => {
  assert.deepEqual(run(fakeUtterance(PHRASE).map((f, k) => (k % 4 === 3 ? null : f))).map((x) => x.kind), ['speech']);
});
