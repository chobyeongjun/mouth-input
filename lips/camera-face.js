// 카메라 영상 -> 얼굴 결과. MediaPipe Face Landmarker(1.5.0)를 감싼다. 영상은 기기 밖으로 나가지 않는다.
// 입술 엔진(engine.js)은 이 파일을 모른다. 여기서 만드는 FaceFrame 모양만 안다.

/** @typedef {import('./features.js').FaceFrame} FaceFrame */
/** @typedef {{code:'denied'|'no_camera'|'busy'|'insecure'|'model'|'ended'|'unknown', message:string}} CameraProblem */

/** @type {Record<CameraProblem['code'], string>} 손 카메라(hand/camera-hand.js)와 같은 말을 쓴다 */
const TEXT = {
  denied: '카메라를 쓸 수 없어요. 브라우저 설정에서 카메라를 허용해 주세요.', no_camera: '카메라를 찾지 못했어요.', busy: '다른 앱이 카메라를 쓰고 있어요. 닫고 다시 눌러 주세요.',
  insecure: '이 브라우저에서는 카메라를 쓸 수 없어요.', model: '얼굴 인식이 멈췄어요. 다시 눌러 주세요.', ended: '카메라가 꺼졌어요. 다시 눌러 주세요.', unknown: '카메라를 여는 중에 문제가 생겼어요. 다시 눌러 주세요.',
};
/** @type {Record<string, CameraProblem['code']>} */
const CODES = { NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'no_camera', OverconstrainedError: 'no_camera', NotReadableError: 'busy', AbortError: 'busy' };
const problem = (/** @type {CameraProblem['code']} */ code) => ({ code, message: TEXT[code] });

/** 입 사진 조각의 크기. 이와 혀는 얼굴 점에 나오지 않아서 작은 흑백 조각으로 따로 본다. */
export const CROP_WIDTH = 48;
export const CROP_HEIGHT = 32;
/** 조각이 담는 넓이. 두 눈꼬리 사이 거리를 1로 본다. */
const CROP_SPAN = 0.84;

const DEFAULTS = {
  bundle: '../vision/vision_bundle.js',
  wasm: '../vision/wasm',
  model: '../models/face_landmarker.task',
};

const resolve = (path) => new URL(path, import.meta.url).href;

/**
 * 고개가 기울어도 입이 똑바로 놓이게 하는 변환. 캔버스 setTransform에 그대로 넣는다.
 * @param {{x:number,y:number}[]} points 0~1 얼굴 점
 * @param {number} width 영상 너비(px)
 * @param {number} height 영상 높이(px)
 * @returns {[number, number, number, number, number, number]}
 */
export function cropTransform(points, width, height) {
  const at = (i) => [points[i].x * width, points[i].y * height];
  const [lx, ly] = at(33), [rx, ry] = at(263), [ax, ay] = at(61), [bx, by] = at(291);
  const eye = Math.hypot(rx - lx, ry - ly) || 1;
  const cos = (rx - lx) / eye, sin = (ry - ly) / eye;
  const k = CROP_WIDTH / (CROP_SPAN * eye);
  const cx = (ax + bx) / 2, cy = (ay + by) / 2;
  // 입꼬리 가운데를 조각의 위에서 45% 자리에 둔다. 아래턱이 내려갈 자리를 남긴다.
  return [k * cos, -k * sin, k * sin, k * cos,
    CROP_WIDTH / 2 - k * (cos * cx + sin * cy), CROP_HEIGHT * 0.45 - k * (-sin * cx + cos * cy)];
}

/**
 * @typedef {Object} FaceCamera
 * @property {(source: TexImageSource, t: number) => FaceFrame|null} detect 한 장을 본다. 얼굴이 없으면 null
 * @property {() => 'CPU'|'GPU'} delegate
 * @property {() => void} close
 * @property {boolean} [lost] 그림 장치(WebGL)를 잃어서 다시 만들어야 하는지. 오래 숨어 있던 화면에서 생긴다
 * @property {() => Promise<void>} [restart] 얼굴 인식기를 다시 만든다
 */

/**
 * 얼굴 인식기를 준비한다. CPU가 기본이다. iPhone GPU는 같은 라이브러리의 다른 기능에서 틀린 값을 낸 보고가 있다.
 * @param {{bundle?:string, wasm?:string, model?:string, delegate?:'CPU'|'GPU', crop?:boolean}} [options]
 *   주소는 이 파일 기준 상대 주소이거나 전체 주소다.
 * @returns {Promise<FaceCamera>}
 */
export async function loadFaceCamera(options = {}) {
  const paths = { ...DEFAULTS, ...options };
  const { FaceLandmarker, FilesetResolver } = await import(resolve(paths.bundle));
  const files = await FilesetResolver.forVisionTasks(resolve(paths.wasm).replace(/\/$/, ''));
  let lost = false;
  const create = async (/** @type {'CPU'|'GPU'} */ delegate) => {
    const surface = document.createElement('canvas');
    const made = await FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: resolve(paths.model), delegate }, canvas: surface,
      runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
    });
    lost = false;
    surface.addEventListener('webglcontextlost', () => { if (made === face) lost = true; });
    return made;
  };
  let delegate = options.delegate ?? 'CPU';
  /** @type {any} */ let face;
  let closed = false;
  try {
    face = await create(delegate);
  } catch (error) {
    if (options.delegate) throw error;
    delegate = 'GPU';
    face = await create(delegate);
  }
  const wantCrop = options.crop ?? true;
  const canvas = wantCrop ? Object.assign(document.createElement('canvas'), { width: CROP_WIDTH, height: CROP_HEIGHT }) : null;
  const pen = canvas?.getContext('2d', { willReadFrequently: true, alpha: false }) ?? null;
  let clock = -1;

  /** @param {any} source @param {{x:number,y:number}[]} points @param {number} w @param {number} h */
  const readMouth = (source, points, w, h) => {
    if (!pen) return undefined;
    pen.setTransform(1, 0, 0, 1, 0, 0);
    pen.fillStyle = '#808080';
    pen.fillRect(0, 0, CROP_WIDTH, CROP_HEIGHT);
    pen.setTransform(...cropTransform(points, w, h));
    pen.drawImage(source, 0, 0, w, h);
    const { data } = pen.getImageData(0, 0, CROP_WIDTH, CROP_HEIGHT);
    const gray = new Uint8Array(CROP_WIDTH * CROP_HEIGHT);
    for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] * 77 + data[i * 4 + 1] * 150 + data[i * 4 + 2] * 29) >> 8;
    return gray;
  };

  return {
    detect(source, t) {
      const w = source.videoWidth || source.naturalWidth || source.width;
      const h = source.videoHeight || source.naturalHeight || source.height;
      if (!w || !h) return null;
      clock = Math.max(clock + 1, Math.round(t)); // 같은 시각을 두 번 넣으면 라이브러리가 멈춘다
      const r = face.detectForVideo(source, clock);
      const landmarks = r.faceLandmarks[0];
      if (!landmarks) return null;
      const blendshapes = Object.fromEntries((r.faceBlendshapes[0]?.categories ?? []).map((c) => [c.categoryName, c.score]));
      const matrix = r.facialTransformationMatrixes?.[0]?.data ?? null;
      return { t, landmarks, blendshapes, matrix, aspect: w / h, mouth: readMouth(source, landmarks, w, h) };
    },
    delegate: () => delegate,
    get lost() { return lost; },
    async restart() {
      try { face.close(); } catch { /* 그림 장치를 잃은 뒤에는 닫다가 오류가 날 수 있다 */ }
      const made = await create(delegate);
      if (closed) made.close(); else face = made;
    },
    close() { if (closed) return; closed = true; face.close(); },
  };
}

/**
 * 카메라를 켜고 새 장이 올 때마다 알린다. 꼭 사용자가 누른 다음에 부른다.
 * video 요소는 화면에 보이거나 1px로 둔다. display:none이면 iPhone에서 멈춘 사례가 있다.
 * 카메라를 열지 못하면 code와 해요체 message가 있는 오류를 낸다(name은 브라우저가 준 이름 그대로다).
 * @param {HTMLVideoElement} video
 * @param {FaceCamera} camera
 * @param {(frame: FaceFrame|null, info: {t:number, ms:number}) => void} onFrame
 * @param {{onProblem?:(problem: CameraProblem) => void, onRestart?:() => void, takenAfter?:number}} [options]
 *   onProblem: 카메라를 빼앗겼거나 얼굴 인식이 멈췄다. 이미 다 껐으므로 message를 보여 주고 다시 누르게 한다.
 *   onRestart: 다른 앱에 갔다 오는 등 잠깐 끊겼다가 다시 본다. 하던 말은 버리는 것이 좋다(engine.reset()).
 *   takenAfter: 카메라가 이만큼(ms) 가려져 있으면 빼앗긴 것으로 본다
 * @returns {Promise<() => void>} 멈추는 함수
 */
export async function startFaceCamera(video, camera, onFrame, { onProblem = () => {}, onRestart = () => {}, takenAfter = 3000 } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(TEXT.insecure), { name: 'NoCameraApi', code: 'insecure' });
  /** @type {MediaStream} */ let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
    });
  } catch (error) {
    const name = /** @type {any} */ (error)?.name ?? 'Error', p = problem(CODES[name] ?? 'unknown');
    throw Object.assign(new Error(p.message, { cause: error }), { name, code: p.code });
  }
  const page = /** @type {Document|undefined} */ (globalThis.document), track = /** @type {MediaStreamTrack|undefined} */ (stream.getTracks()[0]);
  const events = /** @type {[EventTarget|undefined, string, () => void][]} */ ([[page, 'visibilitychange', () => wake()], [track, 'ended', () => fail('ended')], [track, 'mute', () => covered()], [track, 'unmute', () => wake()]]);
  let running = true, busy = false, lastTime = -1, failures = 0, restarts = 0;
  /** @type {ReturnType<typeof setTimeout>|undefined} */ let timer;
  const stop = () => {
    running = false;
    clearTimeout(timer);
    for (const [target, name, listener] of events) target?.removeEventListener?.(name, listener);
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  const fail = (/** @type {CameraProblem['code']} */ code) => { if (running) { stop(); onProblem(problem(code)); } };
  /** 전화나 다른 앱이 카메라를 가져가면 iPhone은 끄지 않고 가려 둔다. 금방 돌아오면 넘어간다 */
  const covered = () => { clearTimeout(timer); if (!page?.hidden) timer = setTimeout(() => fail('busy'), takenAfter); };
  const rebuild = async () => {
    if (busy) return;
    if (!camera.restart || ++restarts > 3) { fail('model'); return; }
    busy = true;
    try { await camera.restart(); failures = 0; if (running) onRestart(); } catch { fail('model'); } finally { busy = false; }
  };
  /** 화면이나 카메라가 돌아왔다 */
  const wake = () => {
    if (!running || page?.hidden) return;
    clearTimeout(timer);
    if (track?.readyState === 'ended') { fail('ended'); return; }
    if (track?.muted) covered();
    void video.play().catch(() => {});
    if (camera.lost) void rebuild(); else onRestart();
  };
  try {
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
  } catch (error) {
    stop();
    throw error;
  }
  for (const [target, name, listener] of events) target?.addEventListener?.(name, listener);
  const hasCallback = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
  const next = () => {
    if (!running) return;
    if (hasCallback) video.requestVideoFrameCallback(step);
    else requestAnimationFrame((now) => step(now));
  };
  const step = (/** @type {number} */ now) => {
    if (!running) return;
    next(); // 먼저 다음 장을 예약한다. 한 장에서 오류가 나도 화면이 멈추지 않는다
    if (busy || page?.hidden || video.readyState < 2 || video.currentTime === lastTime) return;
    lastTime = video.currentTime;
    if (camera.lost) { void rebuild(); return; }
    const started = performance.now();
    /** @type {FaceFrame|null} */ let frame;
    try { frame = camera.detect(video, now); failures = 0; restarts = 0; } catch (error) {
      console.warn('얼굴 인식 오류', error);
      if (++failures >= 3) void rebuild();
      return;
    }
    onFrame(frame, { t: now, ms: performance.now() - started });
  };
  next();
  return stop;
}
