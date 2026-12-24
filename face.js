// 카메라와 얼굴 인식. 영상은 이 기기 밖으로 나가지 않는다.
import { FaceLandmarker, FilesetResolver } from './vision/vision.js';

const at = (path) => new URL(path, import.meta.url).href;
let files, model;

/** 큰 파일을 받으며 진행률(0~1)을 알린다 */
async function download(path, bytes, onProgress) {
  const r = await fetch(at(path));
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  const reader = r.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length; onProgress(Math.min(1, got / bytes));
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

const create = (delegate) => FaceLandmarker.createFromOptions(files, {
  baseOptions: { modelAssetBuffer: model.slice(), delegate }, runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true,
});

/** 얼굴 인식기를 준비한다. CPU를 먼저 쓴다: iPhone GPU는 틀린 값을 낸 적이 있고 오래 쓰면 느려진다. */
export async function loadFace(onProgress = () => {}) {
  model = await download('vision/face_landmarker.task', 3758596, onProgress);
  files = await FilesetResolver.forVisionTasks(at('vision').replace(/\/$/, ''));
  try { return { face: await create('CPU'), delegate: 'CPU' }; } catch { return { face: await create('GPU'), delegate: 'GPU' }; }
}

/** CPU가 너무 느린 기기에서만 GPU로 바꿔 본다. 더 빠를 때만 바꾼다. */
export async function pickFaster(current, video) {
  const time = (face) => {
    const all = [];
    for (let i = 0; i < 8; i++) { const a = performance.now(); face.detectForVideo(video, a); all.push(performance.now() - a); }
    return all.sort((a, b) => a - b)[4];
  };
  const cpu = time(current.face);
  if (cpu < 45 || current.delegate === 'GPU') return current;
  try {
    const gpu = await create('GPU');
    if (time(gpu) < cpu * 0.7) { current.face.close(); return { face: gpu, delegate: 'GPU' }; }
    gpu.close();
  } catch { /* GPU를 못 쓰면 CPU로 계속한다 */ }
  return current;
}

export async function openCamera(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no camera api'), { name: 'NoCameraApi' });
  video.srcObject = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } } });
  await video.play();
}
