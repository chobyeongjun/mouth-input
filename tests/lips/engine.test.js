import test from 'node:test';
import assert from 'node:assert/strict';
import { LipsEngine } from '../../lips/engine.js';
import { hangulVisemes } from '../../lips/hangul.js';
import { VOWEL_PROMPTS } from '../../lips/visemes.js';
import { fakeUtterance, SHAPE } from './helpers.js';

const OF = { A: SHAPE.a, E: SHAPE.e, I: SHAPE.i, O: SHAPE.o, U: SHAPE.u, EU: SHAPE.eu, EO: SHAPE.eo, M: SHAPE.m };
let clock = 0;
/** 진짜 카메라처럼 얼굴 결과를 한 장씩 넣고, 잘린 말을 돌려준다 */
function say(engine, shapes, seed = 1) {
  const got = [];
  for (const f of fakeUtterance(shapes, { seed, jitter: 0.0008, start: clock, before: 0.5, after: 1 })) { const e = engine.push(f); if (e.utterance) got.push(e.utterance); clock = f.t + 33; }
  assert.equal(got.length, 1);
  return got[0];
}
const shapesOf = (text) => hangulVisemes(text).flatMap((v) => Array.from({ length: Math.max(1, Math.round(v.length)) }, () => OF[v.id]));

test('얼굴 결과만 넣어서 가르치고, 알아보고, 짐작하고, 저장한다', () => {
  const e = new LipsEngine(), phrases = ['다음 단계', '이전으로 가 줘', '타이머 맞춰 줘'];
  assert.equal(e.recognise(say(e, shapesOf('다음 단계'))).decision, 'unknown');
  phrases.forEach((t, i) => { for (let k = 0; k < 3; k++) e.enrol(t, say(e, shapesOf(t), 10 * i + k + 1)); });
  for (const t of phrases) assert.equal(e.recognise(say(e, shapesOf(t), 77)).ranked[0].text, t);
  assert.deepEqual(e.advice().filter((a) => a.kind === 'few'), []);

  assert.equal(e.canGuess(), false);
  e.setVowelMode(true);
  VOWEL_PROMPTS.forEach((p, i) => e.calibrateVowel(p.id, say(e, Array(5).fill(OF[p.id]), 50 + i)));
  e.setVowelMode(false);
  assert.equal(e.canGuess(), true);
  const stream = e.read(say(e, shapesOf('고기 뒤집어'), 9));
  assert.ok(e.prompt(stream, { dish: '제육볶음' }).includes('제육볶음'));
  const g = e.guess(stream, '{"candidates":["물을 부어","고기 뒤집어","타이머 멈춰"]}');
  assert.equal(g.ranked[0].text, '고기 뒤집어');
  assert.equal(e.guess(stream, '죄송해요').decision, 'none');

  const saved = JSON.stringify(e);
  const again = LipsEngine.from(JSON.parse(saved));
  assert.equal(again.recognise(say(again, shapesOf('타이머 맞춰 줘'), 88)).ranked[0].text, '타이머 맞춰 줘');
  assert.equal(again.canGuess(), true);
});

test('입 모양이 같은 말을 가르치면 글만 보고도 짚어 준다', () => {
  const e = new LipsEngine();
  assert.deepEqual(e.twinsOf('불 꺼 줘'), []);
  e.enrol('물 꺼 줘', say(e, shapesOf('물 꺼 줘')));
  assert.deepEqual(e.twinsOf('불 꺼 줘'), ['물 꺼 줘']);
  assert.deepEqual(e.twinsOf('물 꺼 줘'), []);
});

test('얼굴이 없거나 말이 아닌 움직임은 말로 넘기지 않는다', () => {
  const e = new LipsEngine();
  assert.deepEqual(e.push(null), { state: 'waiting', motion: 0, face: false });
  clock += 1000;
  const out = Array.from({ length: 100 }, (_, k) => k / 30).flatMap((s) => {
    const x = Math.min(1, Math.max(0, (s - 0.6) / 0.35)) * Math.min(1, Math.max(0, (2.3 - s) / 0.4));
    const [f] = fakeUtterance([], { before: 0.01, after: 0, start: clock + s * 1000 });
    f.landmarks[61].x -= 0.02 * x; f.landmarks[291].x += 0.02 * x; f.landmarks[61].y -= 0.02 * x; f.landmarks[291].y -= 0.02 * x;
    const r = e.push(f);
    return r.utterance || r.ignored ? [r] : [];
  });
  assert.ok(out.every((r) => !r.utterance), JSON.stringify(out.map((r) => r.ignored)));
});

test('말하는 중에 얼굴이 사라지면 기다리는 상태로 돌아간다', () => {
  const e = new LipsEngine();
  clock += 1000;
  const faces = fakeUtterance(shapesOf('다음 단계'), { start: clock, before: 0.5 });
  for (const f of faces.slice(0, 32)) { e.push(f); clock = f.t; }
  assert.equal(e.push(null).state, 'moving');
  let last;
  for (let k = 0; k < 30; k++) last = e.push(null);
  assert.deepEqual(last, { state: 'waiting', motion: 0, face: false });
});

test('저장한 것이 없거나 망가졌으면 깨끗하게 시작하고 까닭을 알려 준다', () => {
  const e = new LipsEngine();
  for (let k = 0; k < 3; k++) e.enrol('다음 단계', say(e, shapesOf('다음 단계'), k + 1));
  const good = JSON.stringify(e);
  const ok = LipsEngine.restore(good, { sure: 0.95 });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.message, null);
  assert.equal(ok.engine.book.count('다음 단계'), 3);
  assert.equal(ok.engine.book.sure, 0.95);
  assert.equal(LipsEngine.restore(JSON.parse(good)).status, 'ok');
  for (const nothing of [null, undefined, '']) { const r = LipsEngine.restore(nothing); assert.equal(r.status, 'empty'); assert.equal(r.message, null); }

  const spoil = (/** @type {(x:any) => void} */ change) => { const x = JSON.parse(good); change(x); return x; };
  const broken = {
    '중간에 잘림': good.slice(0, 500), '다른 글': '안녕', '다른 판': spoil((x) => { x.version = 9; }), '빈 물건': {}, 배열: [],
    '말 목록 없음': spoil((x) => { delete x.book.phrases; }), '글 없음': spoil((x) => { x.book.phrases[0].text = 3; }), '가르친 것 없음': spoil((x) => { x.book.phrases[0].samples = []; }),
    '숫자가 아님': spoil((x) => { x.book.phrases[0].samples[0].geometry[3][2] = null; }), '짧은 줄': spoil((x) => { x.book.phrases[0].samples[1].geometry[5].pop(); }),
    '길이 없음': spoil((x) => { x.book.phrases[0].samples[2].seconds = 0; }), '사진 줄 수가 다름': spoil((x) => { x.book.phrases[0].samples[0].texture = [[1]]; }),
    '모음이 망가짐': spoil((x) => { x.visemes.vowels = [{ id: 'A', sample: null }]; }), '모르는 모음': spoil((x) => { x.visemes.vowels = [{ id: '?', sample: x.book.phrases[0].samples[0] }]; }), '말 아닌 것이 망가짐': spoil((x) => { x.book.others = [{}]; }),
  };
  for (const [name, saved] of Object.entries(broken)) {
    const r = LipsEngine.restore(saved);
    assert.equal(r.status, 'damaged', name);
    assert.match(r.message ?? '', /요\.$/, name);
    assert.deepEqual(r.engine.book.texts(), [], name);
    r.engine.enrol('다음 단계', say(r.engine, shapesOf('다음 단계'), 4)); // 바로 다시 가르칠 수 있다
    assert.equal(r.engine.book.count('다음 단계'), 1);
    if (typeof saved !== 'string') assert.throws(() => LipsEngine.from(saved), name);
  }
});
