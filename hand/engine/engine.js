// 손 엔진: 프레임마다 손 점을 받아 사건을 내보내요. 헛반응을 막는 걸 놓치지 않는 것보다 앞에 둬요.
import { classifyPose, countFingers, d2, extract, fingerStates, isPresented, isValidHand } from './geometry.js';
import { Dwell } from './filters.js';
import { Dial } from './dial.js';
import { Swipe } from './swipe.js';
import { Pointer } from './point.js';
import { judge, judgeLost, quality } from './quality.js';
import { Segmenter, toTick } from './personal.js';
/** @typedef {import('./geometry.js').HandFrame} HandFrame */
/** @typedef {import('./geometry.js').HandFeatures} HandFeatures */
/** @typedef {'command'|'choose'|'dial'|'measure'|'point'} Mode */
/** @typedef {'stop'|'done'|'next'|'again'} CommandName */
/**
 * @typedef {{type:'command', name:CommandName, label:string, t:number}
 *  |{type:'choose', value:number, t:number}
 *  |{type:'armed', until:number, t:number}
 *  |{type:'point', id:string, t:number}
 *  |{type:'personal', name:string, distance:number, t:number}
 *  |import('./dial.js').DialEvent} HandEvent
 */
/**
 * @typedef {Object} EngineOptions
 * @property {Mode} [mode]
 * @property {'user'|'environment'} [facing] 앞 카메라면 'user'. 뒤집지 않은 원본 좌표를 넣어요
 * @property {'propped'|'any'} [view] 'propped'(기본)는 세워 둔 휴대폰: 손끝을 위로, 손바닥을 카메라로 보인 것만 멈춤으로 봐요. 'any'는 눕힌 휴대폰이나 안경: 방향을 따지지 않아요
 * @property {'gesture'|'palm'} [arming] 'palm'이면 손바닥으로 깨운 뒤 4초 동안만 다른 동작을 받아요
 * @property {CommandName[]} [commands] 받을 명령
 * @property {{value?:number,min?:number,max?:number,step?:number}} [dial]
 * @property {ReturnType<typeof import('./personal.js').createPersonalGestures>} [personal]
 * @property {Partial<{stopMs:number,doneMs:number,chooseMs:number,pointMs:number,wakeMs:number,awakeMs:number,cooldownMs:number}>} [timing]
 */
const LABEL = { stop: '멈춤', done: '다 했어', next: '다음', again: '다시' };
const TIMING = { stopMs: 700, doneMs: 800, chooseMs: 700, pointMs: 800, wakeMs: 500, awakeMs: 4000, cooldownMs: 700 };
const LOST_MS = 250;
/** 화면이 이만큼 멈췄다 오면(전화, 화면 전환) 그 전에 쌓은 시간과 잡고 있던 다이얼을 버려요 */
const GAP_MS = 1000;

/** @param {EngineOptions} [options] */
export function createHandEngine(options = {}) {
  const facing = options.facing ?? 'user', arming = options.arming ?? 'gesture', view = options.view ?? 'propped';
  // 깨우기 방식에서는 손바닥을 0.5초 들면 깨어나고, 계속 들고 있으면 멈춤이에요
  const T = { ...TIMING, ...(arming === 'palm' ? { stopMs: 1200 } : {}), ...options.timing };
  const allowed = new Set(options.commands ?? ['stop', 'done', 'next', 'again']);
  /** @type {Mode} */ let mode = options.mode ?? 'command';
  /** @type {import('./point.js').Target[]} */ let targets = [];
  const hold = { stop: new Dwell(T.stopMs), done: new Dwell(T.doneMs), choose: new Dwell(T.chooseMs), point: new Dwell(T.pointMs), wake: new Dwell(T.wakeMs) };
  const swipe = new Swipe(), pointer = new Pointer(), segments = new Segmenter(), dial = new Dial({ ...options.dial, sign: facing === 'user' ? -1 : 1 });
  let last = -Infinity, quietUntil = 0, armedUntil = 0, seenAt = -Infinity, speed = 0;
  /** @type {HandFeatures|null} */ let prev = null;
  /** @type {{t:number,x:number,y:number}[]} */ let path = [];

  const resetTrackers = () => { Object.values(hold).forEach((d) => d.reset()); swipe.reset(); pointer.reset(); segments.reset(); };

  /** 카메라에 일부러 보여 준 손바닥 @param {HandFeatures} h */
  const showsPalm = (h) => classifyPose(h) === 'palm' && isPresented(h);

  /** 보던 손을 계속 봐요. 처음이면 가장 큰 손. 다만 명령을 받을 때 다른 손이 손바닥을 들면 그 손을 봐요(한 손에 냄비를 든 채 멈춤) @param {HandFeatures[]} hs @param {number} t */
  function pick(hs, t) {
    if (!hs.length) return null;
    const p = prev;
    if (p && t - seenAt < 400) {
      const near = hs.reduce((a, b) => (d2(a.center, p.center) <= d2(b.center, p.center) ? a : b)), raised = mode === 'command' && !showsPalm(near) ? hs.find(showsPalm) : undefined;
      if (raised) { path = []; return raised; }
      if (hs.length > 1 || d2(near.center, p.center) < p.scale * 4) return near;
    }
    path = []; return hs.reduce((a, b) => (a.scale >= b.scale ? a : b));
  }

  return {
    get mode() { return mode; },
    /** @param {Mode} m @param {{dial?:number}} [o] */
    setMode(m, o = {}) { mode = m; resetTrackers(); dial.release(); if (o.dial !== undefined) dial.value = dial.clamp(o.dial); },
    /** @param {import('./point.js').Target[]} t 0~1 화면 좌표(뒤집지 않은 원본 기준) */
    setTargets(t) { targets = t; hold.point.reset(); },
    reset() { resetTrackers(); dial.release(); prev = null; path = []; last = seenAt = -Infinity; armedUntil = quietUntil = 0; },

    /** @param {HandFrame} frame */
    update(frame) {
      const { t } = frame, W = frame.width ?? 640, H = frame.height ?? 480;
      /** @type {HandEvent[]} */ const events = [];
      if (Number.isFinite(last) && t - last > GAP_MS) { events.push(...dial.update(null, t)); resetTrackers(); }
      const dt = Number.isFinite(last) ? Math.min(150, Math.max(0, t - last)) : 0;
      const fresh = t > last; if (fresh) last = t;
      const f = fresh ? pick((frame.hands ?? []).filter(isValidHand).map((h) => extract(h, W, H)), t) : null;
      const ago = t - seenAt;

      if (f) {
        path.push({ t, ...f.center }); path = path.filter((q) => t - q.t <= 160 || q === path.at(-2));
        const a = path[0], span = t - a.t; speed = span > 0 ? (d2(f.center, a) / f.scale / span) * 1000 : 0;
        prev = f; seenAt = t;
      }
      const reason = f ? judge(f, speed, Math.min(W, H)) : prev && ago < 1200 ? judgeLost(prev, speed, W, H) : 'no_hand';
      const pose = f ? classifyPose(f) : 'none', count = f ? countFingers(f) : null;
      const steady = !!f && reason === null && speed < 1.2;
      const awake = arming === 'gesture' || t < armedUntil, ready = awake && t >= quietUntil;
      /** 한 프레임 놓친 걸로 유지 시간을 버리지 않아요 */
      const holdOn = !f && ago < LOST_MS;
      const key = (/** @type {boolean} */ on) => (on ? 1 : null);
      const step = (/** @type {Dwell} */ d, /** @type {string|number|null} */ k, blocked = false) => (holdOn || !fresh ? false : d.update(k, dt, blocked));
      const command = (/** @type {CommandName} */ name) => { events.push({ type: 'command', name, label: LABEL[name], t }); quietUntil = t + T.cooldownMs; armedUntil = 0; };

      if (fresh) {
        const shown = !!f && pose === 'palm' && (view === 'any' || isPresented(f)), palm = steady && shown;
        if (mode === 'command') {
          if (arming === 'palm' && step(hold.wake, key(palm))) { armedUntil = t + T.awakeMs; events.push({ type: 'armed', until: armedUntil, t }); }
          // 멈춤은 급할 때 쓰니까 깨우기를 따로 요구하지 않아요. 오래 들고 있는 것 자체가 깨우기예요
          const stop = step(hold.stop, key(palm || (hold.stop.fired && pose === 'palm')), t < quietUntil), done = step(hold.done, key(!!f && speed < 1.2 && pose === 'thumb_up' && f.outside === 0 && (reason === null || reason === 'edge_on')), !ready);
          const dir = swipe.update(f, shown ? 'palm' : pose === 'palm' ? 'other' : pose, speed, t, dt);
          if (dir && ready) { const name = (dir > 0) === (facing === 'user') ? 'next' : 'again'; if (allowed.has(name)) { command(name); hold.stop.latch(1); } }
          else if (stop && allowed.has('stop')) command('stop'); else if (done && allowed.has('done')) command('done');
          if (options.personal && !holdOn) {
            const seg = segments.update(f ? toTick(f, t) : null, speed, t);
            if (seg && ready && !events.some((e) => e.type === 'command')) { const m = options.personal.matchTicks(seg); if (m.name) { events.push({ type: 'personal', name: m.name, distance: m.distance, t }); quietUntil = t + T.cooldownMs; } }
          }
        } else if (mode === 'choose') {
          if (step(hold.choose, steady ? count : null)) events.push({ type: 'choose', value: Number(hold.choose.key), t });
        } else if (mode === 'dial') {
          events.push(...dial.update(f && f.outside < 6 ? f : null, t));
        } else if (mode === 'point') {
          if (!f && ago >= LOST_MS) pointer.reset();
        }
      }
      const point = mode === 'point' && f && pose === 'point' ? pointer.update(f, t, W, H, targets) : null;
      if (mode === 'point' && step(hold.point, steady || reason === 'edge_on' ? point?.id ?? null : null)) events.push({ type: 'point', id: String(hold.point.key), t });

      const active = mode === 'command' ? /** @type {const} */ ([['stop', hold.stop], ['done', hold.done]]) : mode === 'choose' ? /** @type {const} */ ([['choose', hold.choose]]) : mode === 'point' ? /** @type {const} */ ([['point', hold.point]]) : [];
      const best = active.map(([name, d]) => ({ name, value: d.progress, key: d.key })).sort((a, b) => b.value - a.value)[0];
      return {
        events,
        view: {
          mode, pose, count, fingers: f ? fingerStates(f) : null, quality: quality(reason), speed,
          armed: arming === 'palm' ? t < armedUntil : true, swipeReady: !!swipe.anchor,
          progress: best && best.value > 0 ? best : null, dial: mode === 'dial' ? dial.view() : null, point,
        },
      };
    },
  };
}
