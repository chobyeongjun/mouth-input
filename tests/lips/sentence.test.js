import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSentencePrompt, parseCandidates, rankCandidates } from '../../lips/sentence.js';
import { calibrated, speak } from './helpers.js';

const model = calibrated();

test('프롬프트에 입 모양, 확률, 요리 상황, 길이가 들어가고 짧다', () => {
  const p = buildSentencePrompt(model.read(speak('고기 뒤집어')), { dish: '제육볶음', step: '고기를 센 불에 볶아요', ingredients: ['돼지고기', '양파'], recent: ['다음'] });
  for (const part of ['제육볶음', '고기를 센 불에', '돼지고기', '음절', '"candidates"', '3개']) assert.ok(p.includes(part), part);
  assert.match(p, /[0-9]+%/);
  assert.ok(p.length < 1400, `${p.length}자`);
});
test('요리 상황 글이 길거나 줄바꿈이 있어도 한 줄로 줄인다', () => {
  const p = buildSentencePrompt(model.read(speak('다음')), { step: `가\n\n나${'다'.repeat(900)}` });
  assert.ok(p.length < 1400);
  assert.ok(!p.includes('가\n\n나'));
});
test('허용 길이는 말한 시간과 입 모양 수에서 나오고, 직접 정할 수도 있다', () => {
  const s = model.read(speak('다음'));
  assert.match(buildSentencePrompt(s, {}, { min: 2, max: 5 }), /2~5음절/);
});

test('답에서 후보 셋을 꺼낸다', () => {
  assert.deepEqual(parseCandidates('{"candidates":["다음 단계","물 부어","불 줄여"]}'), ['다음 단계', '물 부어', '불 줄여']);
  assert.deepEqual(parseCandidates('네!\n```json\n{"candidates": ["다음", "다음 ", "그만해요."]}\n```'), ['다음', '그만해요']);
  assert.deepEqual(parseCandidates('{"candidates":["a","b","c","다음","이전","그만","멈춰"]}'), ['다음', '이전', '그만']);
});
test('쓸 수 없는 답은 빈 목록이 된다', () => {
  for (const bad of ['', '모르겠어요', '{"candidates":', '{"candidates":"다음"}', '{"candidates":[1,null,{}]}', '[]', null]) assert.deepEqual(parseCandidates(/** @type {any} */ (bad)), []);
  assert.deepEqual(parseCandidates(`{"candidates":["${'가'.repeat(80)}"]}`), []);
});

test('본 입 모양에 가장 맞는 후보를 앞에 둔다', () => {
  const r = rankCandidates(model.read(speak('고기 뒤집어', 12)), ['타이머 맞춰 줘', '물을 부어', '고기 뒤집어']);
  assert.equal(r.ranked[0].text, '고기 뒤집어');
  assert.equal(r.decision, 'ask');
  assert.ok(r.ranked[0].score > r.ranked[1].score);
});
test('맞는 후보가 없으면 거절한다', () => {
  const r = rankCandidates(model.read(speak('고기 뒤집어', 12)), ['파 마늘 아빠 마파', '우유 부부 두부', '바나나 파마 마마']);
  assert.equal(r.decision, 'none');
  assert.equal(r.text, null);
  assert.equal(rankCandidates(model.read(speak('다음')), []).decision, 'none');
});
test('입 모양이 같은 후보가 둘이면 알려 준다', () => {
  const r = rankCandidates(model.read(speak('불 꺼 줘', 3)), ['불 꺼 줘', '물 꺼 줘', '타이머 멈춰']);
  assert.deepEqual([...r.twins].sort(), ['물 꺼 줘', '불 꺼 줘']);
});
