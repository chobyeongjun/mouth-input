import test from 'node:test';
import assert from 'node:assert/strict';
import { VisemeModel, alignStates, fitText } from '../../lips/visemes.js';
import { makeSample } from '../../lips/phrases.js';
import { SHAPE, calibrated, lips, speak } from './helpers.js';

test('모음 일곱 개를 차례로 받고 남은 것을 알려 준다', () => {
  const m = new VisemeModel();
  assert.equal(m.missing().length, 7);
  assert.throws(() => m.read(speak('다음')));
  m.addVowel('A', makeSample(lips([SHAPE.a, SHAPE.a, SHAPE.a])));
  assert.ok(!m.missing().some((p) => p.id === 'A'));
  assert.equal(calibrated().missing().length, 0);
});

test('입 모양의 흐름을 시간 순서대로 읽는다', () => {
  const s = calibrated().read(speak('아이 물'));
  const ids = s.segments.map((x) => x.id).filter((id, i, a) => id !== a[i - 1]);
  assert.ok(ids.includes('A') && ids.includes('I') && ids.includes('U'), ids.join(' '));
  assert.ok(ids.indexOf('A') < ids.indexOf('I') && ids.indexOf('I') < ids.lastIndexOf('U'), ids.join(' '));
  s.segments.forEach((x, i) => { assert.ok(x.confidence > 0 && x.confidence <= 1 && x.to >= x.from); if (i) assert.equal(x.from, s.segments[i - 1].to); });
  s.logs.forEach((l) => assert.equal(l.length, s.ids.length));
});

test('말한 글이 다른 글보다 잘 맞는다', () => {
  const m = calibrated(), texts = ['다음 단계', '이전으로 가 줘', '물을 부어', '고기 뒤집어', '타이머 맞춰 줘'];
  for (const t of texts) {
    const s = m.read(speak(t, 9)), best = [...texts].sort((a, b) => fitText(s, b) - fitText(s, a))[0];
    assert.equal(best, t);
    assert.ok(fitText(s, t) <= 1e-9);
  }
});

test('가르친 말로 다듬어도 잘 맞고, 저장했다 불러도 같다', () => {
  const m = calibrated();
  const teach = (x) => ['다음 단계', '물을 부어', '고기 뒤집어'].forEach((t, i) => x.addPhrase(t, makeSample(speak(t, 20 + i))));
  teach(m);
  const s = speak('이전으로 가 줘', 31), a = fitText(m.read(s), '이전으로 가 줘');
  assert.ok(a > fitText(m.read(s), '타이머 맞춰 줘'));
  const again = VisemeModel.from(JSON.parse(JSON.stringify(m)));
  teach(again);
  assert.ok(Math.abs(fitText(again.read(s), '이전으로 가 줘') - a) < 0.02);
});

test('맞춤: 순서를 지키고 끝까지 채운다', () => {
  const logs = [[0, -5], [0, -5], [-5, 0], [-5, 0], [-5, 0]];
  assert.deepEqual(alignStates(logs, [{ column: 0, length: 1 }, { column: 1, length: 1 }]).ends, [2, 5]);
  assert.equal(alignStates(logs, []).score, -Infinity);
  assert.equal(alignStates(logs.slice(0, 1), [{ column: 0, length: 1 }, { column: 1, length: 1 }]).score, -Infinity);
});
test('빈 글은 맞지 않는다', () => assert.equal(fitText(calibrated().read(speak('다음')), '...'), -Infinity));
