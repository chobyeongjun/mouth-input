import test from 'node:test';
import assert from 'node:assert/strict';
import { pronounce, readNumbers, hangulVisemes, sameLips } from '../../lips/hangul.js';

const table = (f, rows) => rows.forEach(([a, b]) => assert.equal(f(a), b, `${a} -> ${f(a)} (기대: ${b})`));

test('연음: 받침이 다음 첫소리로 넘어간다', () => table(pronounce, [
  ['밥을', '바블'], ['값이', '갑시'], ['닭이', '달기'], ['앉아', '안자'], ['없어', '업서'], ['삶아', '살마'], ['볶아', '보까'],
  ['넣은', '너은'], ['맛있어', '마시써'], ['부엌에', '부어케'], ['강아지', '강아지'], ['옷이', '오시'],
]));
test('받침 대표음과 겹받침', () => table(pronounce, [['옷', '옫'], ['부엌', '부억'], ['앞', '압'], ['닭', '닥'], ['여덟', '여덜'], ['값', '갑'], ['삶', '삼']]));
test('ㅎ 소리', () => table(pronounce, [['좋아', '조아'], ['많이', '마니'], ['끓여', '끄려'], ['놓고', '노코'], ['밥하고', '바파고'], ['못해', '모태'], ['끓지', '끌치'], ['끓는', '끌른'], ['넣는', '넌는']]));
test('비음화, 유음화, 구개음화', () => table(pronounce, [['입니다', '임니다'], ['국물', '궁물'], ['볶는', '봉는'], ['신라', '실라'], ['설날', '설랄'], ['같이', '가치'], ['굳이', '구지'], ['앞문', '암문'], ['심리', '심니'], ['국룰', '궁눌']]));
test('낱말 사이에서는 이어 읽지 않고, 한글이 아닌 것은 뺀다', () => table(pronounce, [['밥 위에', '밥 위에'], ['다음, 단계!', '다음 단계'], ['', '']]));

test('숫자를 읽는다', () => table(readNumbers, [['3분', '삼분'], ['10분', '십분'], ['15초', '십오초'], ['2개', '두개'], ['20개', '스무개'], ['180도', '백팔십도'], ['3시 30분', '세시 삼십분'], ['1인분', '일인분'], ['0', '영'], ['1000ml', '천ml']]));

const shapes = (text) => hangulVisemes(text).map((v) => v.id).join(' ');
test('입 모양 순서: 다문 입과 모음만 남는다', () => {
  assert.equal(shapes('물'), 'M U');
  assert.equal(shapes('다음'), 'A EU M');
  assert.equal(shapes('밥을'), 'M A M EU'); // 바블
  assert.equal(shapes('입니다'), 'I M I A');
  assert.equal(shapes('고기'), 'O I');
  assert.equal(shapes('와'), 'O A');
  assert.equal(shapes('춰'), 'U EO');
  assert.equal(shapes('귀'), 'U I');
  assert.equal(shapes('3분'), 'A M U');
});
test('이어지는 같은 모양은 하나로 합치고 길이를 더한다', () => {
  const v = hangulVisemes('바나나');
  assert.deepEqual(v.map((x) => x.id), ['M', 'A']);
  assert.ok(v[1].length > 2.5);
});
test('입 모양이 같은 말을 알려 준다', () => {
  assert.ok(sameLips('불 꺼', '물 꺼'));
  assert.ok(sameLips('불', '뿔'));
  assert.ok(!sameLips('불 꺼', '불 켜 줘'));
  assert.ok(!sameLips('다음', '이전'));
});
