// 한글 -> 표준 발음(기본 규칙) -> 입 모양 순서. 입술에 보이는 것만 남긴다: 다문 입과 모음.

const CHO = [...'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'];
const JUNG = [...'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'];
const JONG = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'];

/** @typedef {[string, string, string]} Syllable 첫소리, 가운뎃소리, 받침 */
/** @typedef {'M'|'A'|'E'|'I'|'O'|'U'|'EU'|'EO'} VisemeId M은 다문 입(ㅁㅂㅃㅍ) */
/** @typedef {{id:VisemeId, length:number}} ExpectedViseme length는 음절 길이를 1로 본 어림값 */

const isHangul = (/** @type {string} */ c) => c >= '가' && c <= '힣';
/** @returns {Syllable} */
const split = (c) => { const n = c.charCodeAt(0) - 0xac00; return [CHO[Math.floor(n / 588)], JUNG[Math.floor((n % 588) / 28)], JONG[n % 28]]; };
const join = ([a, b, c]) => String.fromCharCode(0xac00 + CHO.indexOf(a) * 588 + JUNG.indexOf(b) * 28 + JONG.indexOf(c));

/** 겹받침: [남는 받침, 넘어가는 소리] */
const DOUBLE = { ㄳ: ['ㄱ', 'ㅅ'], ㄵ: ['ㄴ', 'ㅈ'], ㄶ: ['ㄴ', 'ㅎ'], ㄺ: ['ㄹ', 'ㄱ'], ㄻ: ['ㄹ', 'ㅁ'], ㄼ: ['ㄹ', 'ㅂ'], ㄽ: ['ㄹ', 'ㅅ'], ㄾ: ['ㄹ', 'ㅌ'], ㄿ: ['ㄹ', 'ㅍ'], ㅀ: ['ㄹ', 'ㅎ'], ㅄ: ['ㅂ', 'ㅅ'] };
/** 받침 대표음 */
const FINAL = { ㄲ: 'ㄱ', ㅋ: 'ㄱ', ㄳ: 'ㄱ', ㄺ: 'ㄱ', ㅅ: 'ㄷ', ㅆ: 'ㄷ', ㅈ: 'ㄷ', ㅊ: 'ㄷ', ㅌ: 'ㄷ', ㅎ: 'ㄷ', ㅍ: 'ㅂ', ㅄ: 'ㅂ', ㄿ: 'ㅂ', ㄵ: 'ㄴ', ㄶ: 'ㄴ', ㄻ: 'ㅁ', ㄼ: 'ㄹ', ㄽ: 'ㄹ', ㄾ: 'ㄹ', ㅀ: 'ㄹ' };
const ASPIRATE = { ㄱ: 'ㅋ', ㄷ: 'ㅌ', ㅂ: 'ㅍ', ㅈ: 'ㅊ' };
const NASAL = { ㄱ: 'ㅇ', ㄷ: 'ㄴ', ㅂ: 'ㅁ' };

/** 한 낱말(띄어쓰기 없는 덩어리)의 발음. 된소리되기는 입술에 보이지 않아서 다루지 않는다. */
function speakWord(/** @type {string} */ word) {
  const s = [...word].map(split);
  for (let i = 0; i < s.length; i++) {
    const now = s[i], next = s[i + 1];
    let final = now[2];
    if (!next) { now[2] = FINAL[final] ?? final; continue; }
    const [stay, move] = DOUBLE[final] ?? ['', final];
    if (final && (move === 'ㅎ') && next[0] !== 'ㅇ') { // 놓고 -> 노코, 끓지 -> 끌치
      if (ASPIRATE[next[0]]) { next[0] = ASPIRATE[next[0]]; now[2] = stay; } else if (next[0] === 'ㅅ') { next[0] = 'ㅆ'; now[2] = stay; } else now[2] = stay || 'ㄴ';
    } else if (final && final !== 'ㅇ' && next[0] === 'ㅇ') { // 연음
      if (move === 'ㅎ') { now[2] = ''; if (stay) next[0] = stay; } else {
        next[0] = next[1] === 'ㅣ' && move === 'ㄷ' ? 'ㅈ' : next[1] === 'ㅣ' && move === 'ㅌ' ? 'ㅊ' : move;
        now[2] = stay;
      }
    } else if (next[0] === 'ㅎ' && ASPIRATE[FINAL[final] ?? final]) { // 밥하고 -> 바파고
      const own = move === 'ㅈ' ? 'ㅈ' : FINAL[move] ?? move;
      next[0] = ASPIRATE[own];
      now[2] = stay;
    } else now[2] = FINAL[final] ?? final;
    // 이웃한 소리를 닮는다
    if (next[0] === 'ㄹ' && now[2] && !'ㄹㄴ'.includes(now[2])) next[0] = 'ㄴ'; // 심리 -> 심니
    if ('ㄴㅁ'.includes(next[0])) now[2] = NASAL[now[2]] ?? now[2];
    if (now[2] === 'ㄴ' && next[0] === 'ㄹ') now[2] = 'ㄹ';
    if (now[2] === 'ㄹ' && next[0] === 'ㄴ') next[0] = 'ㄹ';
  }
  return s;
}

const words = (/** @type {string} */ text) => readNumbers(text).replace(/[^가-힣\s]/g, ' ').trim().split(/\s+/).filter(Boolean);

/** 표준 발음의 기본 규칙(연음, 대표음, ㅎ, 비음화, 유음화, 구개음화)으로 바꾼 글 */
export function pronounce(/** @type {string} */ text) {
  return words(text).map((w) => speakWord(w).map(join).join('')).join(' ');
}

const DIGITS = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
const ONES = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉'];
const TENS = ['', '열', '스물', '서른', '마흔', '쉰'];
/** 숫자를 우리말로 읽는다. 개, 시, 컵처럼 세는 말 앞에서는 하나, 둘로 읽는다. */
export function readNumbers(/** @type {string} */ text) {
  return text.replace(/(\d{1,4})(\s*)(개|시간|시|컵|스푼|숟갈|큰술|작은술|마리|명|쪽|번째)?/g, (_, digits, space, unit = '') => {
    const n = Number(digits);
    if (unit && n > 0 && n < 60) return (n === 20 ? '스무' : TENS[Math.floor(n / 10)] + ONES[n % 10]) + space + unit;
    if (!n) return `영${space}${unit}`;
    const out = [['천', 1000], ['백', 100], ['십', 10], ['', 1]].map(([name, size]) => { const d = Math.floor(n / Number(size)) % 10; return d ? (d === 1 && name ? '' : DIGITS[d]) + name : ''; }).join('');
    return out + space + unit;
  });
}

/** @type {Record<string, VisemeId[]>} 겹홀소리는 둥근 모양을 지나 끝 모양으로 간다 */
const VOWELS = {
  ㅏ: ['A'], ㅑ: ['A'], ㅐ: ['E'], ㅒ: ['E'], ㅔ: ['E'], ㅖ: ['E'], ㅓ: ['EO'], ㅕ: ['EO'], ㅗ: ['O'], ㅛ: ['O'], ㅜ: ['U'], ㅠ: ['U'], ㅡ: ['EU'], ㅣ: ['I'],
  ㅘ: ['O', 'A'], ㅙ: ['O', 'E'], ㅚ: ['O', 'E'], ㅝ: ['U', 'EO'], ㅞ: ['U', 'E'], ㅟ: ['U', 'I'], ㅢ: ['EU', 'I'],
};
const CLOSED = 'ㅁㅂㅃㅍ';

/**
 * 글을 입 모양 순서로 바꾼다. ㄱㄴㄷㅅ처럼 입술에 드러나지 않는 소리는 뺀다.
 * @param {string} text
 * @returns {ExpectedViseme[]}
 */
export function hangulVisemes(text) {
  /** @type {ExpectedViseme[]} */
  const out = [];
  const push = (/** @type {VisemeId} */ id, /** @type {number} */ length) => {
    const last = out.at(-1);
    if (last?.id === id) last.length += id === 'M' ? 0 : length; else out.push({ id, length });
  };
  for (const [cho, jung, jong] of words(text).flatMap(speakWord)) {
    if (CLOSED.includes(cho)) push('M', 0.35);
    const vowels = VOWELS[jung];
    vowels.forEach((v, i) => push(v, vowels.length > 1 ? (i ? 0.7 : 0.3) : 1));
    if (jong && CLOSED.includes(jong)) push('M', 0.4);
  }
  return out;
}

/** 두 말의 입 모양 순서가 같은지. 같으면 화면에서 입만 보고는 가를 수 없다. */
export const sameLips = (/** @type {string} */ a, /** @type {string} */ b) => {
  const key = (/** @type {string} */ t) => hangulVisemes(t).map((v) => v.id).join(' ');
  return key(a) === key(b);
};
