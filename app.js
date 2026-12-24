// 화면: 가르치기, 소리 없이 말하기, 얼마나 맞는지 재기
import { LipsEngine } from './lips/engine.js';
import { sameLips } from './lips/hangul.js';
import { loadFaceCamera, startFaceCamera } from './lips/camera-face.js';

const $ = (id) => document.getElementById(id);
const NEED = 3, KEEP = 5, STORE = 'mouth-input-v2', OLD = 'mouth-input-v1';
const PATHS = { bundle: '../vision/vision.js', wasm: '../vision', model: '../vision/face_landmarker.task' }; // lips/ 기준
const OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];
const video = $('cam'), canvas = $('mouth'), pen = canvas.getContext('2d');

const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const kept = read(STORE), old = kept ? null : read(OLD);
const { engine, status } = LipsEngine.restore(kept?.engine ?? null);
/** 가르칠 말의 목록. 입 모양은 engine에 있다 */
let texts = kept?.texts ?? old?.map((p) => p.text);
if (!Array.isArray(texts) || !texts.length || !texts.every((t) => typeof t === 'string')) texts = ['다음으로 넘어가', '타이머 맞춰 줘', '잠깐 멈춰 줘', '한 번 더 말해 줘'];
// 엔진이 바뀌어 전에 가르친 입 모양은 읽지 못한다. 말의 목록만 잇는다
const again = status === 'damaged' || Boolean(old?.some((p) => p.samples?.length));
const save = () => {
  try { localStorage.setItem(STORE, JSON.stringify({ texts, engine })); localStorage.removeItem(OLD); return true; } catch { return false; }
};

let camera = null, task = null, moving = false, written = '';
const count = (text) => engine.book.count(text);
const taught = () => texts.filter((t) => count(t) >= NEED);

function speak(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'ko-KR'; speechSynthesis.speak(u);
}
const ask = (title, note = '') => { $('title').textContent = title; $('note').textContent = note; };
function begin(next) { engine.reset(); moving = false; task = next; $('picks').replaceChildren(); draw(); }

function idle() {
  begin(null);
  if (taught().length < 2) ask(again && !taught().length ? '말을 다시 가르쳐 주세요' : '먼저 말을 가르쳐 주세요', again && !taught().length ? '알아보는 방법이 좋아져서 새로 배워야 해요.' : '두 가지 말부터 알아볼 수 있어요.');
  else ask('준비됐어요', '단추를 누르고 입을 다물었다가, 소리 없이 한 마디 하세요.');
}

/** 단추와 목록을 지금 상태에 맞춘다 */
function draw() {
  const next = texts.find((t) => count(t) < NEED), few = taught().length < 2;
  drawMain();
  $('list').replaceChildren(...texts.map((text) => {
    const li = document.createElement('li'), box = document.createElement('div'), b = document.createElement('b'), s = document.createElement('small'), n = count(text);
    b.textContent = text; s.textContent = n ? `${n}번 보여 줌` : '아직 안 가르침'; box.append(b, s);
    const more = document.createElement('button'); more.textContent = n ? '더 가르치기' : '가르치기'; more.onclick = () => teach(text);
    const rm = document.createElement('button'); rm.className = 'rm'; rm.textContent = '지우기'; rm.setAttribute('aria-label', `${text} 지우기`);
    rm.onclick = () => { if (rm.dataset.sure) { texts = texts.filter((t) => t !== text); engine.remove(text); changed(); idle(); } else { rm.dataset.sure = 1; rm.textContent = '정말요?'; } };
    li.append(box, more, rm); return li;
  }));
  $('test').disabled = Boolean(task) || few;
  $('written').hidden = !written; $('text').textContent = written;
  $('main').disabled = !task && few && !next;
  if ($('main').disabled) $('main').textContent = '아래에서 말을 추가해 주세요';
}
function drawMain() {
  const main = $('main'), next = texts.find((t) => count(t) < NEED);
  main.classList.toggle('on', Boolean(task));
  main.textContent = task ? (moving ? '다 말했어요' : '그만하기') : taught().length < 2 && next ? `「${next}」 가르치기` : '소리 없이 말하기';
}
function changed() {
  const stored = save(), pair = engine.advice().find((a) => a.kind === 'alike')?.texts; // advice가 미리 계산해 두어 첫 대답이 늦지 않다
  $('tip').textContent = !stored ? '저장 공간이 부족해서 이번에만 기억해요.' : pair ? `「${pair[0]}」, 「${pair[1]}」 두 말의 입 모양이 비슷해요. 하나를 더 긴 말로 바꿔 보세요.` : '길고 서로 다르게 생긴 말일수록 잘 알아봐요.';
}
function learn(text, utterance) {
  while (count(text) >= KEEP) engine.book.phrases.find((p) => p.text === text).samples.shift();
  engine.enrol(text, utterance); changed();
}

function teach(text) {
  let left = NEED;
  const show = () => ask(text, `입을 다물었다가 소리 없이 말하세요. ${left}번 남았어요.`);
  begin({ heard(utterance) {
    learn(text, utterance); left--; draw();
    if (left) return show();
    idle(); ask('배웠어요', `「${text}」, 이 말을 기억했어요.`);
  } });
  show(); scrollTo({ top: 0 });
}

function say(phrase) { written += (written ? '\n' : '') + phrase; speak(phrase); draw(); }

/** 단추를 누를 때마다 한 마디만 듣는다. 계속 들으면 아무 입 움직임에나 되묻는다 */
function listen() {
  begin({ heard(utterance) {
    const { decision, text, ranked } = engine.recognise(utterance), before = written;
    begin(null);
    if (decision === 'sure') { ask(text, '맞으면 그대로 두세요.'); say(text); }
    else ask(decision === 'ask' ? '이 말인가요?' : '모르는 입 모양이에요', decision === 'ask' ? '맞는 말을 눌러 주세요.' : '다시 하거나 맞는 말을 골라 주세요.');
    const pick = (label, onclick, className = '') => { const b = document.createElement('button'); b.textContent = label; b.className = className; b.onclick = onclick; return b; };
    // 고른 말은 맞는 답이므로 새 본보기로 배운다
    $('picks').replaceChildren(...ranked.slice(0, 3).filter((r) => decision !== 'sure' || r.text !== text).map((r) => pick(r.text, () => {
      $('picks').replaceChildren(); learn(r.text, utterance); written = before; ask(r.text, '기억했어요. 다음에는 더 잘 알아볼 거예요.'); say(r.text);
    })), pick(decision === 'sure' ? '이 말이 아니에요' : '여기 없어요', () => { written = before; idle(); }, 'no'));
  } });
  ask('듣고 있어요', '입을 다물었다가 소리 없이 한 마디 하세요.');
}

function measure() {
  const queue = taught().flatMap((t) => [t, t, t]);
  for (let i = queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [queue[i], queue[j]] = [queue[j], queue[i]]; }
  const total = queue.length; let right = 0, wrong = 0, unsure = 0;
  const show = () => ask(queue[0], `입을 다물었다가 소리 없이. ${total - queue.length + 1}/${total}`);
  begin({ heard(utterance) {
    const { decision, text } = engine.recognise(utterance), want = queue.shift();
    if (decision !== 'sure') unsure++; else if (text === want) right++; else wrong++;
    if (queue.length) return show();
    idle(); ask(`${total}번 중 ${right}번 맞았어요`, `틀림 ${wrong}번, 다시 물어봄 ${unsure}번`);
    $('score').textContent = `방금 잰 결과: ${total}번 중 맞음 ${right}, 틀림 ${wrong}, 다시 물어봄 ${unsure}`;
  } });
  show(); scrollTo({ top: 0 });
}

/** 입만 크게 그리고 입술선을 얹는다 */
function paint(points, moving, W, H) {
  const ratio = Math.min(2, devicePixelRatio || 1), w = canvas.clientWidth * ratio, h = canvas.clientHeight * ratio;
  if (canvas.width !== Math.round(w)) { canvas.width = Math.round(w); canvas.height = Math.round(h); }
  pen.setTransform(1, 0, 0, 1, 0, 0); pen.clearRect(0, 0, w, h);
  if (!points) return;
  const eye = Math.hypot((points[263].x - points[33].x) * W, (points[263].y - points[33].y) * H);
  const cx = (points[13].x + points[14].x) / 2 * W, cy = (points[13].y + points[14].y) / 2 * H;
  const k = Math.min(w / (eye * 1.25), h / (eye * 0.95));
  pen.setTransform(-k, 0, 0, k, w / 2 + cx * k, h / 2 - cy * k); // 거울처럼 보인다
  pen.drawImage(video, 0, 0, W, H);
  pen.lineJoin = 'round'; pen.strokeStyle = '#fff'; pen.lineWidth = (moving ? 5 : 2.5) * ratio / k;
  for (const loop of [OUTER, INNER]) { pen.beginPath(); loop.forEach((i, n) => pen[n ? 'lineTo' : 'moveTo'](points[i].x * W, points[i].y * H)); pen.closePath(); pen.stroke(); }
}

function problem(points, W, H) {
  if (!points) return '얼굴이 안 보여요. 휴대폰을 얼굴 앞에 두세요.';
  const dx = (points[263].x - points[33].x) * W, eye = Math.hypot(dx, (points[263].y - points[33].y) * H);
  if (eye < 0.13 * Math.min(W, H)) return '조금 더 가까이 와 주세요.';
  if (Math.abs(points[263].z - points[33].z) * W > dx * 0.55) return '얼굴을 정면으로 돌려 주세요.';
  return '';
}

const MISSED = { long: '말이 너무 길어요. 짧게 다시 해 주세요.', small: '움직임이 작아서 못 봤어요. 조금 더 크게 움직여 주세요.', smile: '말로 보이지 않았어요. 다시 해 주세요.', chew: '말로 보이지 않았어요. 다시 해 주세요.' };
function take(r) {
  if (!task) return;
  if (r.utterance) { moving = false; const now = task; now.heard(r.utterance); if (task) drawMain(); return; }
  if (r.ignored) $('note').textContent = MISSED[r.ignored] ?? MISSED.smile;
  if (moving !== (r.state === 'moving')) { moving = !moving; drawMain(); }
}

let seen = 0, since = 0, spent = [];
function onFrame(face, { t, ms }) {
  const W = video.videoWidth, H = video.videoHeight, bad = problem(face?.landmarks, W, H);
  $('hint').hidden = !bad; $('hint').textContent = bad;
  const r = engine.push(bad ? null : face); // 쉬는 동안에도 넣어야 평소의 떨림을 안다
  $('bar').firstChild.style.transform = `scaleX(${task ? Math.min(1, r.motion / 0.15) : 0})`;
  paint(face?.landmarks, Boolean(task) && r.state === 'moving', W, H);
  take(r);
  seen++; spent.push(ms);
  if (t - since > 2000) {
    if (since) $('speed').textContent = `초당 ${(seen * 1000 / (t - since)).toFixed(0)}장, 한 장에 ${Math.round(spent.sort((a, b) => a - b)[spent.length >> 1])}ms, ${camera.delegate()}.`;
    seen = 0; spent = []; since = t;
  }
}

/** CPU가 너무 느린 기기에서만 GPU로 바꿔 본다. iPhone GPU는 틀린 값을 낸 적이 있어 훨씬 빠를 때만 쓴다 */
async function pickFaster() {
  const time = (c) => { const all = []; for (let i = 0; i < 8; i++) { const a = performance.now(); c.detect(video, a); all.push(performance.now() - a); } return all.sort((a, b) => a - b)[4]; };
  const cpu = time(camera);
  if (cpu < 45 || camera.delegate() === 'GPU') return;
  try { const gpu = await loadFaceCamera({ ...PATHS, delegate: 'GPU' }); if (time(gpu) < cpu * 0.7) { camera.close(); camera = gpu; } else gpu.close(); } catch { /* GPU를 못 쓰면 CPU로 계속한다 */ }
}

const REASON = {
  NotAllowedError: '카메라가 막혀 있어요. 주소창 왼쪽 단추에서 웹사이트 설정을 열고 카메라를 허용한 뒤 다시 눌러 주세요.',
  NotFoundError: '이 기기에서 카메라를 찾지 못했어요.',
  NotReadableError: '다른 앱이 카메라를 쓰고 있어요. 그 앱을 닫고 다시 눌러 주세요.',
  NoCameraApi: '이 앱에서는 카메라를 쓸 수 없어요. 주소를 복사해서 Safari에서 열어 주세요.',
};
const loading = loadFaceCamera(PATHS);
loading.catch(() => {});
/** 허용 창은 누른 직후에 떠야 해서, 인식기가 준비되기 전에 카메라부터 연다 */
let ready = false;
const eyes = { detect: (source, t) => (ready ? camera.detect(source, t) : null), get lost() { return ready && camera.lost; }, restart: () => camera.restart() };
$('open').onclick = async () => {
  const open = $('open'); open.disabled = true; open.textContent = '준비하는 중'; $('problem').textContent = '';
  if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance('')); // iPhone은 누를 때 한 번 켜 줘야 나중에 소리가 난다
  const back = (message) => { $('app').hidden = true; $('start').hidden = false; open.disabled = false; open.textContent = '카메라 켜기'; $('problem').textContent = message; };
  let stop;
  try {
    stop = await startFaceCamera(video, eyes, (face, info) => { if (ready) onFrame(face, info); }, { onProblem: (p) => { begin(null); back(p.message); }, onRestart: () => { engine.reset(); moving = false; drawMain(); } });
  } catch (e) { return back(REASON[e.name] ?? e.message); }
  try {
    if (!camera) { camera = await loading; if (!video.videoWidth) await new Promise((r) => { video.onloadeddata = r; }); await pickFaster(); }
    ready = true;
  } catch (e) { stop(); back(`얼굴 인식 파일을 읽지 못했어요. 페이지를 새로 열어 주세요. (${String(e.message).slice(0, 80)})`); return; }
  $('start').hidden = true; $('app').hidden = false; changed(); idle(); scrollTo(0, 0);
};
$('main').onclick = () => {
  if (task && moving) { const r = engine.finish(); if (r.utterance || r.ignored) return take(r); }
  if (task) return idle();
  if (taught().length >= 2) return listen();
  teach(texts.find((t) => count(t) < NEED));
};
$('test').onclick = measure;
$('add').onsubmit = (e) => {
  e.preventDefault(); const text = $('new').value.trim(); if (!text) return;
  const twin = texts.find((t) => t !== text && sameLips(t, text));
  if (twin) { $('tip').textContent = `「${twin}」 말과 입 모양이 같아서 구별할 수 없어요. 다르게 말해 보세요.`; return; }
  if (!texts.includes(text)) { texts.push(text); save(); }
  $('new').value = ''; $('new').blur(); teach(text);
};
