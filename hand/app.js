// 손짓 화면: 넘기기, 돌리기, 고르기, 재기, 내 손짓
import { createHandEngine, createHandRuler, createPersonalGestures, extract, isPresented, classifyPose, isValidHand } from './engine/index.js';
import { startHandCamera } from './engine/camera-hand.js';

const $ = (id) => document.getElementById(id);
const at = (path) => new URL(path, import.meta.url).href;
const PATHS = { bundle: at('../vision/vision.js'), wasm: at('../vision'), model: at('../vision/hand_landmarker.task') };
const LINES = [[0, 1, 2, 3, 4], [0, 5, 6, 7, 8], [5, 9, 10, 11, 12], [9, 13, 14, 15, 16], [13, 17, 18, 19, 20], [0, 17]];
const STEPS = ['감자와 당근을 넣어요', '중불로 15분 끓여요', '양파와 대파를 넣어요', '불을 끄고 담아요'];
const load = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const save = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 이번에만 기억한다 */ } };

let personal; try { personal = createPersonalGestures(load('hand-personal-v1') ?? undefined); } catch { personal = createPersonalGestures(); }
const ruler = createHandRuler(); try { const saved = load('hand-ruler-v1'); if (saved) ruler.load(saved); } catch { /* 다시 맞추면 된다 */ }
const engines = { command: createHandEngine({ mode: 'command' }), personal: createHandEngine({ mode: 'command', commands: [], personal }), dial: createHandEngine({ mode: 'dial', dial: { value: 10, min: 1, max: 60, step: 1 } }), choose: createHandEngine({ mode: 'choose' }), measure: createHandEngine({ mode: 'measure' }) };

let tab = 'command', camera, sound, step = 0, nextAt = -Infinity, width = load('hand-width-v1') ?? 6, palmFor = 0, last = 0, shown = [], record = null, meter = 0;
const speak = (text) => { if (!('speechSynthesis' in window)) return; speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); u.lang = 'ko-KR'; speechSynthesis.speak(u); };
/** 다이얼이 한 칸 넘어갈 때의 딸깍 소리 */
function click() {
  if (!sound) return;
  const o = sound.createOscillator(), g = sound.createGain(), t = sound.currentTime;
  o.frequency.value = 1500; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.03); o.connect(g).connect(sound.destination); o.start(t); o.stop(t + 0.04);
}
const said = (t) => { $('said').textContent = t; };
const show = (main, sub = '', num = false) => { $('main').textContent = main; $('main').classList.toggle('num', num); $('sub').textContent = sub; };
function tool(text, onclick, plain) { const b = document.createElement('button'); b.textContent = text; b.onclick = onclick; if (plain) b.className = 'plain'; $('tools').append(b); return b; }

const TABS = {
  command: { name: '넘기기', help: [['손바닥 들기', '멈춰요. 0.7초 들고 있으면 돼요.'], ['엄지 들기', '다 했다고 알려요.'], ['옆으로 휙', '손바닥을 보인 채 화면 왼쪽으로 빠르게 넘기면 다음, 오른쪽은 다시.']],
    open() { showStep(); said('손을 들어 넘겨 보세요'); } },
  dial: { name: '돌리기', help: [['집기', '엄지와 검지를 붙여 다이얼을 잡아요.'], ['돌리기', '집은 채 손목을 돌리면 시간이 바뀌어요.'], ['놓기', '손가락을 벌리면 정해져요.']],
    open() { said('집어서 돌려 보세요'); show('', '타이머 시간을 맞춰요.'); drawKnob(engines.dial.update({ t: performance.now(), hands: [] }).view.dial); } },
  choose: { name: '고르기', help: [['손가락 1~5개', '벌려서 0.7초 들고 있으면 골라요.'], ['4와 5', '엄지로만 달라서 헷갈릴 수 있어요. 엄지를 확실히 접거나 펴 주세요.']],
    open() { said('몇 명이 먹나요?'); show('?', '손가락으로 알려 주세요.', true); } },
  measure: { name: '재기', help: [['한 번 맞추기', '주먹을 쥐고 검지 관절에서 새끼 관절까지 재서 적은 뒤 손바닥을 펴 보여 주세요. 모르면 6cm로 두세요.'], ['재기', '엄지와 검지 사이에 재료를 끼우듯 벌려 주세요.']],
    open() { openRuler(false); } },
  personal: { name: '내 손짓', help: [['가르치기', '이름을 적고 같은 손짓을 세 번 보여 주세요.'], ['쓰기', '가르친 손짓을 하면 이름을 말해요.']],
    open() { openPersonal(); } },
};
function showStep() { show(STEPS[step], `${step + 1}/${STEPS.length}단계`); }
function go(name) {
  tab = name; record = null; palmFor = 0; engines[name].reset(); $('tools').replaceChildren(); $('knob').toggleAttribute('hidden', name !== 'dial');
  $('tabs').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === name)));
  $('help').replaceChildren(...TABS[name].help.flatMap(([a, b]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = a; dd.textContent = b; return [dt, dd]; }));
  TABS[name].open();
}
for (const [id, t] of Object.entries(TABS)) { const b = document.createElement('button'); b.textContent = t.name; b.dataset.tab = id; b.onclick = () => go(id); $('tabs').append(b); }

for (let i = 0; i < 60; i++) { const l = document.createElementNS('http://www.w3.org/2000/svg', 'line'), big = i % 5 === 0; l.setAttribute('y1', '-80'); l.setAttribute('y2', big ? '-62' : '-72'); l.setAttribute('transform', `rotate(${i * 6})`); $('ticks').append(l); }
function drawKnob(d) { if (!d) return; $('dialnum').textContent = d.value; $('ticks').setAttribute('transform', `rotate(${d.exact * 6})`); }

function openRuler(again) {
  $('tools').replaceChildren();
  if (ruler.calibrated && !again) { said('엄지와 검지를 벌려 보세요'); show('0.0cm', '손으로 어림한 값이에요.', true); tool('손 크기 다시 맞추기', () => openRuler(true), true); return; }
  palmFor = 0; said('먼저 손 크기를 맞춰요'); const draw = () => show(`${width.toFixed(1)}cm`, '검지 관절에서 새끼 관절까지예요. 맞으면 손바닥을 펴서 1초 보여 주세요.');
  const change = (d) => { width = Math.min(9, Math.max(4, +(width + d).toFixed(1))); save('hand-width-v1', width); draw(); };
  tool('줄이기', () => change(-0.1)); tool('늘리기', () => change(0.1)); draw(); record = 'palm';
}
function openPersonal() {
  $('tools').replaceChildren(); record = null;
  const names = personal.list().map((x) => x.name ?? x), input = document.createElement('input');
  said(names.length ? '가르친 손짓을 해 보세요' : '나만 쓰는 손짓을 가르쳐요'); show(names.length ? names.join(', ') : '첫 손짓을 만들어요', names.length ? '' : '예: 브이를 하면 "사진 찍어"');
  input.placeholder = '손짓 이름'; input.maxLength = 12; input.setAttribute('aria-label', '손짓 이름'); $('tools').append(input);
  tool('가르치기', () => { const name = input.value.trim(); if (!name) return input.focus(); input.blur(); teach(name); });
  for (const n of names) tool(`${n} 지우기`, () => { personal.remove(n); save('hand-personal-v1', personal); openPersonal(); }, true);
}
/** 셋을 세고 1.4초 동안 찍기를 세 번 되풀이한다 */
async function teach(name) {
  $('tools').replaceChildren(); let live = true; tool('그만하기', () => { live = false; openPersonal(); }, true);
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); }), on = () => live && tab === 'personal';
  for (let done = 0, tries = 0; done < 3 && tries < 8; tries++) {
    said(`「${name}」 ${done + 1}번째`);
    for (const n of ['3', '2', '1']) { if (!on()) return; show(n, '손짓을 준비하세요.', true); await wait(650); }
    if (!on()) return;
    record = []; show('지금!', '손짓을 보여 주세요.'); await wait(1400); if (!on()) return;
    const r = personal.addSample(name, record); record = null;
    if (r.ok) done = r.count ?? done + 1; else { show('다시 해 볼게요', r.message ?? '손이 잘 안 보였어요.'); if (r.reason === 'same_as_builtin' || r.reason === 'full') { await wait(2500); return on() && openPersonal(); } await wait(1600); }
  }
  save('hand-personal-v1', personal); if (on()) { openPersonal(); said(`「${name}」를 배웠어요`); }
}

function heard(e, now) {
  if (e.type === 'command') {
    if (e.name === 'again' && now - nextAt < 3000) return; // 넘긴 손이 돌아오는 것을 '다시'로 읽지 않는다
    if (e.name === 'next' || e.name === 'done') { step = (step + 1) % STEPS.length; if (e.name === 'next') nextAt = now; }
    if (e.name === 'again') step = (step + STEPS.length - 1) % STEPS.length;
    if (e.name === 'stop') { said('멈췄어요'); show('잠깐 멈춤', '엄지를 들거나 옆으로 넘기면 이어서 해요.'); return speak('멈췄어요'); }
    said({ next: '다음', done: '다 했어요', again: '앞 단계' }[e.name]); showStep(); speak(STEPS[step]);
  } else if (e.type === 'dial') {
    if (e.phase === 'tick') click(); else if (e.phase === 'grab') said('잡았어요. 돌리세요');
    else if (e.phase === 'confirm') { said(`${e.value}분으로 맞췄어요`); speak(`${e.value}분으로 맞췄어요`); } else if (e.phase === 'cancel') said('손을 놓쳤어요. 원래 시간 그대로예요');
  } else if (e.type === 'choose') { said('골랐어요'); show(String(e.value), `${e.value}명으로 할게요.`, true); speak(`${e.value}명이요`); }
  else if (e.type === 'personal') { said('알아봤어요'); show(e.name); speak(e.name); }
}

function onFrame(f) {
  const now = f.t, dt = Math.min(150, now - last); last = now;
  const { events, view } = engines[tab].update(f);
  if (!record) for (const e of events) heard(e, now);
  if (Array.isArray(record)) record.push(f);
  if (tab === 'dial') drawKnob(view.dial);
  const hand = f.hands[0];
  if (tab === 'measure') {
    if (record === 'palm') {
      const x = hand && isValidHand(hand) ? extract(hand, f.width, f.height) : null;
      palmFor = x && classifyPose(x) === 'palm' && isPresented(x) ? palmFor + dt : 0;
      if (palmFor > 1000) { ruler.calibrate({ knuckleWidthCm: width, hand, width: f.width, height: f.height }); save('hand-ruler-v1', ruler); record = null; shown = []; openRuler(false); }
    } else if (hand) {
      const m = ruler.measure(hand, f);
      if (m.cm !== null) { shown = [...shown, m.cm].slice(-7); const mid = [...shown].sort((a, b) => a - b)[shown.length >> 1]; show(`${mid.toFixed(1)}cm`, m.warning ? m.message : `손으로 어림한 값이에요. ${m.low.toFixed(1)}~${m.high.toFixed(1)}cm 사이예요.`, true); }
    }
  }
  const amount = record === 'palm' ? palmFor / 1000 : view.progress?.value ?? 0;
  $('hold').firstChild.style.transform = `scaleX(${Math.min(1, amount)})`;
  const quiet = ['edge_on', ...(tab === 'command' ? ['too_fast'] : [])]; // 넘길 때는 빠른 것이 맞다
  const hint = view.quality.reason && !quiet.includes(view.quality.reason) ? view.quality.message : '';
  $('hint').hidden = !hint; $('hint').textContent = hint;
  const c = $('bones'), g = c.getContext('2d'); if (c.width !== f.width) c.width = f.width; if (c.height !== f.height) c.height = f.height; g.clearRect(0, 0, c.width, c.height);
  g.lineWidth = Math.max(5, f.width / 90); g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#ffcf1a';
  for (const h of f.hands) for (const l of LINES) { g.beginPath(); l.forEach((i, k) => g[k ? 'lineTo' : 'moveTo'](h.landmarks[i].x * c.width, h.landmarks[i].y * c.height)); g.stroke(); }
}

$('open').onclick = async () => {
  const open = $('open'); open.disabled = true; open.textContent = '준비하는 중'; $('problem').textContent = '';
  if ('speechSynthesis' in window) speechSynthesis.speak(new SpeechSynthesisUtterance(''));
  try { sound = new (window.AudioContext ?? window.webkitAudioContext)(); void sound.resume(); } catch { sound = null; }
  const back = (message) => { $('app').hidden = true; $('start').hidden = false; open.disabled = false; open.textContent = '카메라 켜기'; $('problem').textContent = message; };
  try {
    camera = await startHandCamera({ video: $('cam'), onFrame, onProblem: (p) => back(p.message), onRestart: () => Object.values(engines).forEach((e) => e.reset()), facing: 'user', fps: 24, detector: { numHands: 2, paths: PATHS } });
  } catch (e) { return back(e.message); }
  $('start').hidden = true; $('app').hidden = false; go('command'); scrollTo(0, 0);
  clearInterval(meter); meter = setInterval(() => { const s = camera.stats(); $('speed').textContent = `초당 ${Math.round(s.fps)}장, 한 장에 ${Math.round(s.p50)}ms.`; }, 2000);
};
