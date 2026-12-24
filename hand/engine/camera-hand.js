// 카메라 → MediaPipe 손 점 → 엔진. 여기서만 DOM과 @mediapipe/tasks-vision 1.5.0을 만져요.
/** @typedef {import('./geometry.js').HandFrame} HandFrame */
/** @typedef {{code:'denied'|'no_camera'|'busy'|'insecure'|'model'|'ended'|'unknown', message:string}} CameraProblem */
/** @typedef {{fps:number, p50:number, p95:number, frames:number, restarts:number}} CameraStats */

const HOME = new URL('../', import.meta.url).href;
/** 파일 자리. 배포하는 곳이 확장자를 가리면 바꿔 끼울 수 있어요 */
export const PATHS = { bundle: `${HOME}vision/vision_bundle.js`, wasm: `${HOME}vision/wasm`, model: `${HOME}models/hand_landmarker.task` };
/** @type {Record<CameraProblem['code'],string>} */
const TEXT = {
  denied: '카메라를 쓸 수 없어요. 브라우저 설정에서 카메라를 허용해 주세요.', no_camera: '카메라를 찾지 못했어요.', busy: '다른 앱이 카메라를 쓰고 있어요. 닫고 다시 눌러 주세요.',
  insecure: '이 화면에서는 카메라를 열 수 없어요.', model: '손 인식 파일을 불러오지 못했어요. 연결을 확인하고 다시 눌러 주세요.', ended: '카메라가 꺼졌어요. 다시 눌러 주세요.', unknown: '카메라를 여는 중에 문제가 생겼어요. 다시 눌러 주세요.',
};
/** @param {CameraProblem['code']} code @returns {CameraProblem} */
const problem = (code) => ({ code, message: TEXT[code] });
/** @param {unknown} e @returns {CameraProblem} */
export function explainCameraError(e) {
  const n = /** @type {{name?:string}} */ (e)?.name;
  return problem(n === 'NotAllowedError' || n === 'SecurityError' ? 'denied' : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'no_camera' : n === 'NotReadableError' || n === 'AbortError' ? 'busy' : 'unknown');
}

/**
 * 손 점 검출기. 기본은 CPU예요(아이폰에서 잰 공개 보고가 CPU뿐이에요). CPU여도 WebGL은 필요해요.
 * @param {{numHands?:number, delegate?:'CPU'|'GPU', minDetect?:number, minPresence?:number, minTrack?:number, paths?:Partial<typeof PATHS>, still?:boolean}} [o] still이면 사진 한 장씩 봐요
 */
export async function createHandDetector({ numHands = 1, delegate = 'CPU', minDetect = 0.5, minPresence = 0.5, minTrack = 0.5, paths = {}, still = false } = {}) {
  const at = { ...PATHS, ...paths }, vision = await import(at.bundle);
  // 1.5.0은 폴더를 넘기지 않으면 구글 서버에서 받으려고 해서 꼭 넘겨요. 화면 스레드에서는 모듈이 아닌 파일을 써야 해요(true면 'ModuleFactory not set'으로 실패해요)
  const files = await vision.FilesetResolver.forVisionTasks(at.wasm, false);
  const canvas = document.createElement('canvas'); let lost = false; canvas.addEventListener('webglcontextlost', () => { lost = true; });
  const task = await vision.HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: at.model, delegate }, runningMode: still ? 'IMAGE' : 'VIDEO', numHands, canvas,
    minHandDetectionConfidence: minDetect, minHandPresenceConfidence: minPresence, minTrackingConfidence: minTrack,
  });
  let last = -1, open = true;
  return {
    get lost() { return lost; },
    /** @param {HTMLVideoElement|HTMLCanvasElement|HTMLImageElement} src @param {number} t ms @returns {HandFrame} */
    detect(src, t) {
      last = Math.max(last + 1, Math.round(t)); // 시각은 꼭 늘어나야 해요
      const r = still ? task.detect(src) : task.detectForVideo(src, last);
      const width = /** @type {any} */ (src).videoWidth || /** @type {any} */ (src).naturalWidth || src.width, height = /** @type {any} */ (src).videoHeight || /** @type {any} */ (src).naturalHeight || src.height;
      const side = r.handedness ?? r.handednesses ?? [];
      return { t, width, height, hands: r.landmarks.map((/** @type {any} */ landmarks, /** @type {number} */ i) => ({ landmarks, world: r.worldLandmarks[i], handedness: side[i]?.[0]?.categoryName, score: side[i]?.[0]?.score ?? 0 })) };
    },
    close() { if (!open) return; open = false; try { task.close(); } catch { /* 닫다가 나는 오류는 알려진 문제라 넘겨요 */ } },
  };
}

/**
 * 카메라를 켜고 프레임마다 onFrame을 불러요. 꼭 사용자가 누른 다음에 불러 주세요.
 * 원본 좌표는 뒤집지 않아요. 거울처럼 보여줄 때는 화면에서만 뒤집어 주세요.
 * @param {{video:HTMLVideoElement, onFrame:(f:HandFrame)=>void, onProblem?:(p:CameraProblem)=>void, onRestart?:()=>void, facing?:'user'|'environment', fps?:number, idleFps?:number, detector?:Parameters<typeof createHandDetector>[0]}} o
 */
export async function startHandCamera({ video, onFrame, onProblem = () => {}, onRestart = () => {}, facing = 'user', fps = 20, idleFps = 6, detector: detectorOptions }) {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(TEXT.insecure), problem('insecure'));
  /** @type {MediaStream} */ let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } }); } catch (e) { const p = explainCameraError(e); throw Object.assign(new Error(p.message), p); }
  const off = () => stream.getTracks().forEach((t) => t.stop());
  /** @type {Awaited<ReturnType<typeof createHandDetector>>} */ let detector;
  try {
    video.playsInline = true; video.muted = true; video.srcObject = stream; await video.play();
    detector = await createHandDetector(detectorOptions);
  } catch (e) { off(); video.srcObject = null; const p = problem('model'); throw Object.assign(new Error(p.message, { cause: e }), p); }

  let running = true, busy = false, next = 0, handAt = 0, handle = 0, restarts = 0, frames = 0, first = 0, failures = 0;
  /** @type {number[]} */ const cost = [];
  const useVideo = 'requestVideoFrameCallback' in video;
  const queue = () => { if (running) handle = useVideo ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick); };
  const cancel = () => (useVideo ? video.cancelVideoFrameCallback(handle) : cancelAnimationFrame(handle));
  const rebuild = async () => {
    if (busy) return; busy = true; restarts++; detector.close();
    try { const d = await createHandDetector(detectorOptions); if (running) { detector = d; onRestart(); } else d.close(); } catch { if (running) { stop(); onProblem(problem('model')); } } finally { busy = false; }
  };
  /** @param {number} now */
  function tick(now) {
    if (!running) return;
    queue();
    if (busy || document.hidden || now < next || video.readyState < 2) return;
    // 손이 3초 넘게 없으면 느리게 봐서 발열을 줄여요
    next = now + 1000 / (now - handAt > 3000 ? idleFps : fps) - 6;
    if (detector.lost) { void rebuild(); return; }
    const t0 = performance.now(); let f;
    try { f = detector.detect(video, now); failures = 0; } catch { if (++failures >= 3) { failures = 0; if (restarts < 3) void rebuild(); else { stop(); onProblem(problem('model')); } } return; }
    if (f.hands.length) handAt = now;
    frames++; first ||= now; cost.push(performance.now() - t0); if (cost.length > 300) cost.shift();
    onFrame(f);
  }
  const wake = () => { if (!document.hidden && running) { void video.play().catch(() => {}); if (detector.lost) void rebuild(); else onRestart(); } };
  const ended = () => { if (running) { stop(); onProblem(problem('ended')); } };
  document.addEventListener('visibilitychange', wake); stream.getVideoTracks()[0]?.addEventListener('ended', ended);
  function stop() { if (!running) return; running = false; cancel(); document.removeEventListener('visibilitychange', wake); off(); video.srcObject = null; if (!busy) detector.close(); }
  handAt = performance.now(); queue();
  return {
    stop,
    /** @returns {CameraStats} */ stats() { const s = [...cost].sort((a, b) => a - b), q = (/** @type {number} */ p) => +(s[Math.floor(p * (s.length - 1))] ?? 0).toFixed(1); return { fps: +((frames * 1000) / Math.max(1, performance.now() - first)).toFixed(1), p50: q(0.5), p95: q(0.95), frames, restarts }; },
  };
}
