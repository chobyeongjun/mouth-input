import test from 'node:test';
import assert from 'node:assert/strict';
import { startFaceCamera } from '../../lips/camera-face.js';

test('한 장에서 오류가 나도 다음 장을 계속 본다', async () => {
  /** @type {((now:number)=>void)[]} */ const waiting = [];
  class FakeVideo { requestVideoFrameCallback(f) { waiting.push(f); return waiting.length; } async play() {} }
  const before = { video: globalThis.HTMLVideoElement, media: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices') };
  globalThis.HTMLVideoElement = /** @type {any} */ (FakeVideo);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } });
  try {
    const video = Object.assign(new FakeVideo(), { readyState: 4, currentTime: 0 });
    let n = 0, got = 0;
    const camera = { detect() { if (++n === 2) throw new Error('나쁜 장'); return null; } };
    const stop = await startFaceCamera(/** @type {any} */ (video), /** @type {any} */ (camera), () => { got++; });
    for (let k = 1; k <= 5; k++) { video.currentTime = k; try { waiting.shift()?.(k * 33); } catch { /* 브라우저라면 콘솔에 남는 오류 */ } }
    stop();
    assert.equal(got, 4);
  } finally {
    globalThis.HTMLVideoElement = before.video;
    if (before.media) Object.defineProperty(navigator, 'mediaDevices', before.media); else delete /** @type {any} */ (navigator).mediaDevices;
  }
});

/** 가짜 브라우저 안에서 카메라를 켠다. 장을 넘기고, 카메라를 빼앗고, 화면을 숨길 수 있다 */
async function withCamera(options, body) {
  const media = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices'), old = { video: globalThis.HTMLVideoElement, document: globalThis.document };
  /** @type {any[]} */ let waiting = [];
  class FakeVideo { constructor() { this.readyState = 4; this.currentTime = 0; this.plays = 0; this.srcObject = null; } requestVideoFrameCallback(f) { waiting.push(f); return waiting.length; } cancelVideoFrameCallback() { waiting = []; } async play() { this.plays++; } }
  const track = Object.assign(new EventTarget(), { readyState: 'live', muted: false, stopped: 0, stop() { this.stopped++; } });
  const page = Object.assign(new EventTarget(), { hidden: false }), log = [];
  globalThis.HTMLVideoElement = /** @type {any} */ (FakeVideo);
  globalThis.document = /** @type {any} */ (page);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => { if (options.deny) throw Object.assign(new Error('no'), { name: options.deny }); return { getTracks: () => [track], getVideoTracks: () => [track] }; } } });
  const video = /** @type {any} */ (new FakeVideo()), camera = { lost: false, restarts: 0, detect: () => null, async restart() { this.restarts++; this.lost = false; if (options.dead) throw new Error('gone'); }, ...options.camera };
  let now = 0;
  const tools = { video, camera, track, page, log, count: () => log.filter((x) => x === 'frame').length,
    async tick(n = 1) { for (let k = 0; k < n; k++) { video.currentTime++; now += 33; const all = waiting; waiting = []; all.forEach((f) => f(now)); await new Promise((ok) => setImmediate(ok)); } },
    async show(hidden) { page.hidden = hidden; page.dispatchEvent(new Event('visibilitychange')); await new Promise((ok) => setImmediate(ok)); } };
  try {
    const stop = await startFaceCamera(video, /** @type {any} */ (camera), () => log.push('frame'), { onProblem: (p) => log.push(p), onRestart: () => log.push('restart'), takenAfter: 20 });
    await body(tools, stop);
    stop();
  } finally {
    globalThis.HTMLVideoElement = old.video;
    if (old.document) globalThis.document = old.document; else delete /** @type {any} */ (globalThis).document;
    if (media) Object.defineProperty(navigator, 'mediaDevices', media); else delete /** @type {any} */ (navigator).mediaDevices;
  }
}

test('카메라를 빼앗기면 멈추고 사람 말로 알려 준다', () => withCamera({}, async ({ track, tick, log, count, video }) => {
  await tick(2);
  track.dispatchEvent(new Event('ended'));
  await tick(3);
  assert.equal(count(), 2);
  assert.deepEqual(log.at(-1), { code: 'ended', message: '카메라가 꺼졌어요. 다시 눌러 주세요.' });
  assert.equal(video.srcObject, null);
  assert.equal(track.stopped, 1);
}));

test('잠깐 가려졌다 돌아오면 이어서 보고, 계속 가려지면 알려 준다', () => withCamera({}, async ({ track, log, page }) => {
  const mute = (on) => { track.muted = on; track.dispatchEvent(new Event(on ? 'mute' : 'unmute')); }, wait = () => new Promise((ok) => setTimeout(ok, 40));
  mute(true); mute(false); await wait();
  assert.deepEqual(log, ['restart']);
  page.hidden = true; mute(true); await wait(); // 화면이 숨어 있을 때 멈추는 것은 당연하다
  assert.deepEqual(log, ['restart']);
  mute(false); page.hidden = false; mute(true); await wait();
  assert.equal(log.at(-1).code, 'busy');
  assert.match(log.at(-1).message, /요\.$/);
}));

test('다른 앱에 갔다 오면 다시 재생하고 처음부터 보라고 알린다', () => withCamera({}, async ({ show, tick, log, video, camera, count }) => {
  await tick(1);
  await show(true);
  await tick(3);
  assert.equal(count(), 1); // 숨어 있는 동안에는 보지 않는다
  await show(false);
  assert.equal(video.plays, 2);
  assert.equal(log.at(-1), 'restart');
  await tick(1);
  assert.equal(count(), 2);
  await show(true); camera.lost = true; await show(false); // 돌아왔더니 그림 장치를 잃었다
  assert.equal(camera.restarts, 1);
  assert.equal(log.filter((x) => x === 'restart').length, 2);
}));

test('돌아왔을 때 카메라가 이미 꺼져 있으면 알려 준다', () => withCamera({}, async ({ show, log, track }) => {
  await show(true); track.readyState = 'ended'; await show(false);
  assert.equal(log.at(-1).code, 'ended');
}));

test('얼굴 인식이 거듭 실패하면 다시 만들고, 그래도 안 되면 알려 준다', async () => {
  let broken = true;
  await withCamera({ camera: { detect() { if (broken) throw new Error('나쁜 장'); return null; } } }, async ({ tick, camera, log, count }) => {
    await tick(3);
    assert.equal(camera.restarts, 1);
    assert.deepEqual(log, ['restart']);
    broken = false; await tick(2);
    assert.equal(count(), 2);
    broken = true; await tick(30);
    assert.equal(log.at(-1).code, 'model');
  });
  await withCamera({ dead: true, camera: { lost: true } }, async ({ tick, log }) => { await tick(2); assert.equal(log.at(-1).code, 'model'); });
});

test('카메라를 열지 못한 까닭을 사람 말로 알려 준다', async () => {
  for (const [name, code] of [['NotAllowedError', 'denied'], ['NotFoundError', 'no_camera'], ['NotReadableError', 'busy'], ['Weird', 'unknown']]) {
    await assert.rejects(withCamera({ deny: name }, () => {}), (/** @type {any} */ e) => { assert.equal(e.name, name); assert.equal(e.code, code); assert.match(e.message, /요\.$/); return true; });
  }
});
