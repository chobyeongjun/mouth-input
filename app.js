// 화면: 가르치기, 소리 없이 말하기, 얼마나 맞는지 재기
import { mouthFeatures, Segmenter, toSample, Matcher } from './engine.js';
import { loadFace, openCamera, pickFaster } from './face.js';

const $ = (id) => document.getElementById(id);
const NEED = 3, KEEP = 8, STORE = 'mouth-input-v1';
const OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];
const video = $('cam'), canvas = $('mouth'), pen = canvas.getContext('2d');

/** @type {{text:string, samples:object[]}[]} */
let phrases = ['다음으로 넘어가', '타이머 맞춰 줘', '잠깐 멈춰 줘', '한 번 더 말해 줘'].map((text) => ({ text, samples: [] }));
try { const saved = JSON.parse(localStorage.getItem(STORE)); if (Array.isArray(saved) && saved.length) phrases = saved; } catch { /* 저장소를 못 쓰면 이번에만 기억한다 */ }
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(phrases)); } catch { $('tip').textContent = '저장 공간이 부족해서 이번에만 기억해요.'; } };

const segmenter = new Segmenter();
let engine, matcher = new Matcher(phrases), task = null, written = '';
const taught = () => phrases.filter((p) => p.samples.length >= NEED);

function speak(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text); u.lang = 'ko-KR'; speechSynthesis.speak(u);
}
const ask = (title, note = '') => { $('title').textContent = title; $('note').textContent = note; };
function begin(next) { segmenter.reset(); task = next; $('picks').replaceChildren(); draw(); }

function idle() {
  begin(null);
  if (taught().length < 2) ask('먼저 말을 가르쳐 주세요', '두 가지 말부터 알아볼 수 있어요.');
  else ask('준비됐어요', '단추를 누르고 소리 없이 입만 움직이세요.');
}

/** 단추와 목록을 지금 상태에 맞춘다 */
function draw() {
  const main = $('main'), next = phrases.find((p) => p.samples.length < NEED);
  main.classList.toggle('on', Boolean(task));
  main.textContent = task ? '그만하기' : taught().length < 2 && next ? `「${next.text}」 가르치기` : '소리 없이 말하기';
  main.disabled = !task && taught().length < 2 && !next;
  if (main.disabled) main.textContent = '아래에서 말을 추가해 주세요';
  $('list').replaceChildren(...phrases.map((p) => {
    const li = document.createElement('li'), box = document.createElement('div'), b = document.createElement('b'), s = document.createElement('small');
    b.textContent = p.text; s.textContent = p.samples.length ? `${p.samples.length}번 보여 줌` : '아직 안 가르침'; box.append(b, s);
    const teachBtn = document.createElement('button'); teachBtn.textContent = p.samples.length ? '더 가르치기' : '가르치기'; teachBtn.onclick = () => teach(p);
    const rm = document.createElement('button'); rm.className = 'rm'; rm.textContent = '지우기'; rm.setAttribute('aria-label', `${p.text} 지우기`);
    rm.onclick = () => { if (rm.dataset.sure) { phrases = phrases.filter((x) => x !== p); changed(); idle(); } else { rm.dataset.sure = 1; rm.textContent = '정말요?'; } };
    li.append(box, teachBtn, rm); return li;
  }));
  $('test').disabled = Boolean(task) || taught().length < 2;
  $('written').hidden = !written; $('text').textContent = written;
}
function changed() {
  matcher = new Matcher(phrases); save();
  const pair = matcher.lookalikes()[0];
  $('tip').textContent = pair ? `「${pair[0]}」와 「${pair[1]}」의 입 모양이 비슷해요. 하나를 더 긴 말로 바꿔 보세요.` : '길고 서로 다르게 생긴 말일수록 잘 알아봐요.';
}

function teach(phrase) {
  let left = NEED;
  const show = () => ask(phrase.text, `소리 내지 말고 입으로만 말하세요. ${left}번 남았어요.`);
  begin({ heard(sample) {
    phrase.samples = [...phrase.samples, sample].slice(-KEEP); left--; changed(); draw();
    if (left) return show();
    idle(); ask('배웠어요', `「${phrase.text}」를 기억했어요.`);
  } });
  show(); scrollTo({ top: 0 });
}

function say(phrase) { written += (written ? '\n' : '') + phrase; speak(phrase); draw(); }

function listen() {
  begin({ heard(sample) {
    const { text, sure, ranked } = matcher.match(sample);
    const before = written;
    if (sure) { ask(text, '다시 말해도 돼요.'); say(text); }
    else ask(text ? '이 말인가요?' : '모르는 입 모양이에요', text ? '맞는 말을 눌러 주세요.' : '다시 하거나 아래에서 골라 주세요.');
    // 고른 말은 맞는 답이므로 새 본보기로 배운다
    $('picks').replaceChildren(...ranked.slice(0, 3).filter((r) => !sure || r.text !== text).map((r) => {
      const b = document.createElement('button'); b.textContent = r.text;
      b.onclick = () => {
        const p = phrases.find((x) => x.text === r.text); if (!p) return;
        p.samples = [...p.samples, sample].slice(-KEEP); changed();
        written = before; ask(r.text, '고쳤어요. 다음에는 더 잘 알아볼 거예요.'); say(r.text); $('picks').replaceChildren();
      };
      return b;
    }));
  } });
  ask('듣고 있어요', '소리 내지 말고 입으로만 말하세요.');
}

function measure() {
  const queue = taught().flatMap((p) => [p.text, p.text, p.text]);
  for (let i = queue.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [queue[i], queue[j]] = [queue[j], queue[i]]; }
  const total = queue.length; let right = 0, wrong = 0, unsure = 0;
  const show = () => ask(queue[0], `소리 없이 입으로만. ${total - queue.length + 1}/${total}`);
  begin({ heard(sample) {
    const { text, sure } = matcher.match(sample), want = queue.shift();
    if (!sure) unsure++; else if (text === want) right++; else wrong++;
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

let count = 0, since = 0, lastFrame = -1;
function frame() {
  const now = performance.now();
  if (video.readyState > 1 && video.currentTime !== lastFrame && !document.hidden) {
    lastFrame = video.currentTime;
    const W = video.videoWidth, H = video.videoHeight, found = engine.face.detectForVideo(video, now);
    const points = found.faceLandmarks[0], bad = problem(points, W, H);
    $('hint').hidden = !bad; $('hint').textContent = bad;
    let state = 'waiting';
    if (points && !bad) {
      const shapes = Object.fromEntries(found.faceBlendshapes[0].categories.map((c) => [c.categoryName, c.score]));
      if (task) {
        const r = segmenter.push(now, mouthFeatures(points, shapes, W / H)); state = r.state;
        $('bar').firstChild.style.transform = `scaleX(${Math.min(1, r.speed / 2)})`;
        if (r.state === 'done') task.heard(toSample(r.frames));
      }
    } else segmenter.reset();
    if (!task) $('bar').firstChild.style.transform = 'scaleX(0)';
    paint(points, state === 'moving', W, H);
    count++;
    if (now - since > 2000) { $('speed').textContent = since ? `초당 ${(count * 1000 / (now - since)).toFixed(0)}장, ${engine.delegate}.` : ''; count = 0; since = now; }
  }
  requestAnimationFrame(frame);
}

const REASON = {
  NotAllowedError: '카메라가 막혀 있어요. 주소창 왼쪽 단추에서 웹사이트 설정을 열고 카메라를 허용한 뒤 다시 눌러 주세요.',
  NotFoundError: '이 기기에서 카메라를 찾지 못했어요.',
  NotReadableError: '다른 앱이 카메라를 쓰고 있어요. 그 앱을 닫고 다시 눌러 주세요.',
  NoCameraApi: '이 앱에서는 카메라를 쓸 수 없어요. 주소를 복사해서 Safari에서 열어 주세요.',
};
const loading = loadFace((p) => { if ($('open').disabled) $('open').textContent = `준비하는 중 ${Math.round(p * 100)}%`; });
loading.catch(() => {});
$('open').onclick = async () => {
  const open = $('open'); open.disabled = true; open.textContent = '준비하는 중'; $('problem').textContent = '';
  if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance('')); // iPhone은 누를 때 한 번 켜 줘야 나중에 소리가 난다
  try {
    await openCamera(video); // 허용 창은 누른 직후에 떠야 한다
  } catch (e) { open.disabled = false; open.textContent = '카메라 켜기'; $('problem').textContent = REASON[e.name] ?? `카메라를 켜지 못했어요. (${e.name})`; return; }
  try {
    engine = await loading;
    if (!video.videoWidth) await new Promise((r) => { video.onloadeddata = r; });
    engine = await pickFaster(engine, video);
  } catch (e) { open.textContent = '시작하지 못했어요'; $('problem').textContent = `페이지를 새로 열어 주세요. (${String(e.message).slice(0, 80)})`; return; }
  $('start').hidden = true; $('app').hidden = false; changed(); idle(); scrollTo(0, 0); requestAnimationFrame(frame);
};
$('main').onclick = () => { if (task) return idle(); if (taught().length >= 2) return listen(); teach(phrases.find((p) => p.samples.length < NEED)); };
$('test').onclick = measure;
$('add').onsubmit = (e) => {
  e.preventDefault(); const text = $('new').value.trim(); if (!text) return;
  let p = phrases.find((x) => x.text === text); if (!p) { p = { text, samples: [] }; phrases.push(p); save(); }
  $('new').value = ''; $('new').blur(); teach(p);
};
// 다른 앱에 갔다 오면 iPhone이 영상을 멈춰 둔다
document.addEventListener('visibilitychange', () => { if (!document.hidden && video.srcObject) { segmenter.reset(); video.play().catch(() => {}); } });
