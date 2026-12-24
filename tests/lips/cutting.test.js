// 말을 자른 자리나 입 사진의 자리가 가르칠 때와 달라도 알아보는지. 여기서는 엔진이 스스로 자른 말만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LipsEngine } from '../../lips/engine.js';
import { PhraseBook, makeSample } from '../../lips/phrases.js';
import { INDEX, lipFrame } from '../../lips/features.js';
import { fakeUtterance, seeded, SHAPE } from './helpers.js';

const { a, i, u, o, m, e } = SHAPE;
const WORDS = { 다음: [a, m, u, m, a], 타이머: [a, i, m, e, i], 그만: [u, m, a, u, o], 다시: [i, o, i, u, i] };
const TEXTS = Object.keys(WORDS);

/** 입처럼 생긴 부드러운 흑백 사진. dx, dy칸 옮겨 그린다 */
const picture = (open, width, dx = 0, dy = 0) => Uint8Array.from({ length: 48 * 32 }, (_, k) => {
  const x = (k % 48) - 24 - dx, y = Math.floor(k / 48) - 14 - dy;
  return 170 - 100 * Math.exp(-((x / (24 * width)) ** 2) - (y / (2 + 24 * open)) ** 2) + 25 * Math.exp(-(((x - 8) / 5) ** 2) - ((y - 9) / 4) ** 2);
});
/** 사진 조각까지 있는 가짜 말 */
const talk = (shapes, { dx = 0, dy = 0, ...options } = {}) => {
  const random = seeded((options.seed ?? 3) + 1000);
  return fakeUtterance(shapes, { each: 0.18, jitter: 0.0006, before: 0.8, after: 1, ...options }).map((f) => {
    const { v } = /** @type {any} */ (lipFrame(f));
    return { ...f, mouth: picture(v[INDEX.gap], v[INDEX.width], dx, dy).map((x) => x + 6 * (random() - 0.5)) };
  });
};
/** 카메라처럼 한 장씩 넣고 엔진이 자른 말 하나를 받는다 */
const spoken = (faces) => {
  const engine = new LipsEngine(), got = faces.flatMap((f) => engine.push(f).utterance ?? []);
  assert.equal(got.length, 1);
  return got[0];
};
const taught = (words = WORDS) => {
  const book = new PhraseBook();
  for (const [text, s] of Object.entries(words)) for (const n of [0, 1, 2]) book.add(text, makeSample(spoken(talk(s, { seed: 10 + n * 7, each: 0.17 + 0.01 * n })).frames));
  return book;
};

// 짧고 서로 비슷해서 앞이 조금만 밀려도 헷갈리는 말들
const CLOSE = { 마미: [m, a, m, i], 미마: [m, i, m, a], 모마: [m, o, m, a], 마모: [m, a, m, o] };

test('앞에 0~550ms가 더 담겨도 같은 말로 본다', () => {
  for (const words of [WORDS, CLOSE]) {
    const book = taught(words);
    for (const [text, s] of Object.entries(words)) for (const extra of [0, 110, 220, 330, 440, 550]) {
      const frames = talk(s, { seed: 91 }).map((f) => /** @type {any} */ (lipFrame(f))).filter((f) => f.t >= 740 - extra && f.t <= 800 + s.length * 180 + 200);
      const r = book.recognise(makeSample(frames));
      assert.equal(r.ranked[0].text, text, `${text}, ${extra}ms`);
      assert.notEqual(r.decision, 'unknown', `${text}, ${extra}ms, ${r.confidence}`);
    }
  }
});

test('가르칠 때와 달리 숨을 쉬고 말해도, 엔진이 자른 조각으로 알아본다', () => {
  const book = taught(CLOSE);
  for (const [text, s] of Object.entries(CLOSE)) for (const n of [0, 1, 2]) {
    const faces = talk([...Array(n).fill({ open: 0.25, width: 0.5 }), ...(n ? [m] : []), ...s], { seed: 20 + n });
    assert.equal(book.recognise(makeSample(spoken(faces).frames)).ranked[0].text, text, `${text}, 숨 ${n}칸`);
  }
});

test('첫 낱말만 다른 말을 같은 말로 만들지 않는다', () => {
  const tail = [m, o, i, m, u, a], words = { 하나: [a, a, ...tail], 둘: [u, u, ...tail], 셋: [i, i, ...tail] }, book = taught(words);
  for (const [text, s] of Object.entries(words)) assert.equal(book.recognise(makeSample(spoken(talk(s, { seed: 31, each: 0.21 })).frames)).ranked[0].text, text);
});

test('입 사진이 3칸 비켜나도 바로 알아보는 말이 무너지지 않는다', () => {
  const book = taught();
  const count = (dx, dy) => {
    let right = 0, sure = 0;
    for (const text of TEXTS) for (const seed of [71, 72, 73]) {
      const r = book.recognise(makeSample(spoken(talk(WORDS[text], { seed, dx, dy })).frames));
      right += r.ranked[0].text === text ? 1 : 0;
      sure += r.decision === 'sure' && r.text === text ? 1 : 0;
    }
    return { right, sure };
  };
  const still = count(0, 0);
  assert.ok(still.sure >= 9, `옮기지 않았을 때 ${still.sure}/12`);
  for (const [dx, dy] of [[3, 0], [-3, 0], [0, 2], [0, -2]]) {
    const moved = count(dx, dy);
    assert.equal(moved.right, 12, `${dx},${dy}`);
    assert.ok(moved.sure >= still.sure * 0.6, `${dx},${dy}: 바로 ${moved.sure}, 옮기기 전 ${still.sure}`);
  }
});

test('예전에 32칸으로 저장한 말도 그대로 쓴다', () => {
  const book = taught(), old = JSON.parse(JSON.stringify(book));
  // 예전 저장본: 말 길이와 상관없이 고르게 32줄
  for (const p of old.phrases) for (const s of p.samples) for (const key of ['geometry', 'texture']) {
    const rows = s[key], n = rows.length;
    s[key] = Array.from({ length: 32 }, (_, k) => { const x = (k * (n - 1)) / 31, j = Math.min(n - 2, Math.floor(x)); return rows[j].map((v, c) => v + (x - j) * (rows[j + 1][c] - v)); });
  }
  const again = PhraseBook.from(old);
  for (const text of TEXTS) assert.equal(again.recognise(makeSample(spoken(talk(WORDS[text], { seed: 55 })).frames)).text, text);
});

test('말을 하나만 가르쳤을 때는 견줄 말이 없으므로 바로 받아들이지 않고 묻는다', () => {
  const book = taught({ 마미: CLOSE.마미 });
  assert.equal(book.recognise(makeSample(spoken(talk(CLOSE.마미, { seed: 41 })).frames)).decision, 'ask');
  for (const text of ['미마', '모마', '마모']) assert.notEqual(book.recognise(makeSample(spoken(talk(CLOSE[text], { seed: 41 })).frames)).decision, 'sure', text);
});
