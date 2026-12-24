import test from 'node:test';
import assert from 'node:assert/strict';
import { PhraseBook, makeSample } from '../../lips/phrases.js';
import { lipFrame } from '../../lips/features.js';
import { fakeUtterance, SHAPE } from './helpers.js';

const { a, i, u, o, m, e } = SHAPE;
const WORDS = { 다음: [a, m, u, m, a], 타이머: [a, i, m, e, i], 그만: [u, m, a, u, o], 다시: [i, o, i, u, i] };
const say = (shapes, seed, each = 0.18) => makeSample(fakeUtterance(shapes, { seed, each, jitter: 0.002, before: 0.2, after: 0.3 }).map((f) => /** @type {any} */ (lipFrame(f))));
const book = (k, words = WORDS) => { const b = new PhraseBook(); for (const [text, s] of Object.entries(words)) for (let n = 0; n < k; n++) b.add(text, say(s, 10 + n * 7, 0.16 + 0.02 * n)); return b; };

test('가르친 말을 속도가 달라도 알아본다', () => {
  const b = book(3);
  for (const [text, s] of Object.entries(WORDS)) for (const each of [0.15, 0.24]) {
    const r = b.recognise(say(s, 99, each));
    assert.equal(r.ranked[0].text, text);
    assert.equal(r.text, text);
    assert.ok(r.confidence > 0.5 && r.confidence <= 1);
  }
});

test('가르치지 않은 말은 모른다고 한다', () => {
  const r = book(3).recognise(say([e, o, a, e, m, o, e, a], 5));
  assert.equal(r.decision, 'unknown');
  assert.equal(r.text, null);
  assert.equal(r.ranked.length, 4);
});

test('말이 없으면 모른다고 하고, 한 번만 가르쳐도 돌아간다', () => {
  assert.equal(new PhraseBook().recognise(say(WORDS.다음, 1)).decision, 'unknown');
  assert.equal(book(1).recognise(say(WORDS.그만, 77)).ranked[0].text, '그만');
  const one = new PhraseBook();
  one.add('다음', say(WORDS.다음, 1));
  assert.equal(one.recognise(say(WORDS.다음, 2)).ranked[0].text, '다음');
});

test('확률은 순위가 낮을수록 작고 합이 1을 넘지 않는다', () => {
  const { ranked } = book(3).recognise(say(WORDS.다시, 55));
  ranked.slice(1).forEach((x, k) => assert.ok(x.probability <= ranked[k].probability));
  assert.ok(ranked.reduce((s, x) => s + x.probability, 0) <= 1 + 1e-9);
});

test('입 모양이 같은 두 말을 짚어 준다', () => {
  const b = book(3, { ...WORDS, 불꺼: [m, u, a, i, a], 물꺼: [m, u, a, i, a] });
  const advice = b.advice();
  assert.ok(advice.some((x) => x.kind === 'alike' && x.texts.includes('불꺼') && x.texts.includes('물꺼')), JSON.stringify(advice));
  assert.ok(!advice.some((x) => x.kind === 'alike' && x.texts.includes('다음')));
});

test('적게 가르친 말은 더 가르치라고 한다', () => {
  const b = book(3);
  b.add('짧게', say([o, a, o], 3));
  assert.deepEqual(b.advice().filter((x) => x.kind === 'few').map((x) => x.texts), [['짧게']]);
});

test('말이 아닌 움직임으로 가르친 것과 가장 가까우면 모른다고 한다', () => {
  const b = book(3), junk = [e, o, e, o, e, o];
  for (let n = 0; n < 3; n++) b.addOther(say(junk, 20 + n));
  const r = b.recognise(say(junk, 60));
  assert.equal(r.decision, 'unknown');
  assert.ok(!r.ranked.some((x) => x.text === null));
});

test('저장했다 다시 불러도 답이 같다', () => {
  const b = book(3), c = PhraseBook.from(JSON.parse(JSON.stringify(b)));
  const s = say(WORDS.타이머, 42);
  assert.equal(c.recognise(s).text, '타이머');
  assert.ok(Math.abs(c.recognise(s).confidence - b.recognise(s).confidence) < 1e-6);
  assert.throws(() => PhraseBook.from({ version: 999, phrases: [] }));
});

test('지우기와 마지막 것만 빼기', () => {
  const b = book(2);
  b.undo('다음');
  assert.equal(b.count('다음'), 1);
  b.remove('다음');
  assert.equal(b.count('다음'), 0);
  assert.deepEqual(b.texts(), ['타이머', '그만', '다시']);
});

test('너무 짧은 말은 만들지 않는다', () => assert.throws(() => makeSample([])));
