// 손 자: 내 손가락 뿌리 관절 사이 길이를 자로 삼아 엄지-검지 끝 사이를 cm로 재요. 어림값이고, 오차 범위를 꼭 같이 줘요.
import { d2, isValidHand, palmTilt } from './geometry.js';
/** @typedef {import('./geometry.js').HandInput} HandInput */
/** @typedef {{width:number,height:number}} Size */
/** @typedef {{cm:number|null, errorCm:number|null, low:number|null, high:number|null, tiltDeg:number, warning:null|'not_calibrated'|'tilted'|'too_close'|'no_hand', message:string}} Measurement */

/** @typedef {{widthCm:number, lengthCm:number, padCm:number, padErr:number, lengthKnown:boolean}} Calibration */

/** 손바닥 길이/너비의 기본값과 살 두께. 두께는 HaGRID에서 손끝을 맞댄 사진의 점 간격 중앙값이에요(eval/hand) */
const DEFAULT_ASPECT = 1.5, DEFAULT_PAD = 0.15, PAD_SPREAD = 0.05;
/** 손끝 간격의 흔들림(손바닥 길이 기준 표준편차). 같은 사진 118장을 8번씩 다르게 보고 잰 중앙값이에요. 나쁜 10%는 0.058을 넘어서 아래에서 1.5배로 써요 */
export const POINT_NOISE = 0.021;
const WARN_TILT = 25, WARN_CLOSE = 38, rad = Math.PI / 180;

export function createHandRuler() {
  /** @type {Calibration|null} */ let cal = null;
  /** @param {HandInput} h @param {Size} s */
  const points = (h, s) => h.landmarks.map((p) => ({ x: p.x * s.width, y: p.y * s.height }));
  /** 길이와 너비 중 덜 줄어든 쪽을 자로 써요. 한 축으로 기울면 다른 축은 그대로 남거든요 @param {{x:number,y:number}[]} p @param {Calibration} c */
  const pxPerCm = (p, c) => { const w = d2(p[5], p[17]) / c.widthCm, l = d2(p[0], p[9]) / c.lengthCm; return { k: Math.max(w, l), ratio: Math.min(w, l) / Math.max(w, l) }; };

  return {
    get calibrated() { return cal !== null; },
    /**
     * 주먹을 살짝 쥐었을 때 튀어나오는 검지 관절과 새끼 관절의 가운데 사이를 자로 잰 값이 필요해요.
     * 손바닥을 카메라에 똑바로 편 장면을 같이 주면 손 비율까지 맞춰요.
     * @param {{knuckleWidthCm:number, hand?:HandInput, width?:number, height?:number}} o
     */
    calibrate({ knuckleWidthCm, hand, width = 0, height = 0 }) {
      if (!(knuckleWidthCm >= 3.5 && knuckleWidthCm <= 9.5)) throw new Error('검지 관절부터 새끼 관절까지를 cm로 적어 주세요. 보통 5~7cm예요.');
      let aspect = DEFAULT_ASPECT, lengthKnown = false;
      if (isValidHand(hand) && width && height && palmTilt(hand.world) < 25) { const p = points(hand, { width, height }), a = d2(p[0], p[9]) / d2(p[5], p[17]); if (a > 1.1 && a < 2) { aspect = a; lengthKnown = true; } }
      const lengthCm = knuckleWidthCm * aspect;
      cal = { widthCm: knuckleWidthCm, lengthCm, padCm: DEFAULT_PAD * lengthCm, padErr: PAD_SPREAD * lengthCm, lengthKnown };
    },
    /** 엄지와 검지 끝을 맞댄 장면으로 살 두께를 맞춰요 @param {HandInput} h @param {Size} s */
    calibrateTouch(h, s) {
      if (!cal || !isValidHand(h)) return false;
      const p = points(h, s), g = d2(p[4], p[8]) / pxPerCm(p, cal).k;
      if (g > 0.4 * cal.lengthCm) return false;
      cal.padCm = g; cal.padErr = 0.03 * cal.lengthCm; return true;
    },
    /** @param {HandInput|undefined} h @param {Size} s @returns {Measurement} */
    measure(h, s) {
      const empty = { cm: null, errorCm: null, low: null, high: null, tiltDeg: 0 };
      if (!cal) return { ...empty, warning: 'not_calibrated', message: '먼저 손 크기를 한 번 맞춰 주세요.' };
      if (!isValidHand(h)) return { ...empty, warning: 'no_hand', message: '손이 안 보여요.' };
      const p = points(h, s), { k, ratio } = pxPerCm(p, cal), raw = d2(p[4], p[8]) / k, cm = Math.max(0, raw - cal.padCm);
      // 기울기: 자 두 개가 줄어든 비율과 월드 좌표의 손바닥 방향 중 큰 쪽
      const tiltDeg = Math.max(palmTilt(h.world), Math.acos(Math.min(1, ratio)) / rad - 12), tilt = Math.min(tiltDeg, 70) * rad;
      // 손끝이 손바닥보다 카메라에 가까우면 크게 보여요. 초점거리는 긴 변의 0.9배로 어림해요
      const w = h.world, dz = Math.abs((w[4].z + w[8].z) / 2 - (w[0].z + w[5].z + w[17].z) / 3) * 100, distanceCm = (0.9 * Math.max(s.width, s.height)) / k;
      // 두 손끝의 앞뒤 차이. 월드 z는 부정확해서 값을 고치지 않고 오차에만 넣어요
      const depth = Math.min(1, Math.abs(w[4].z - w[8].z) / (Math.hypot(w[4].x - w[8].x, w[4].y - w[8].y, w[4].z - w[8].z) || 1));
      const parts = [
        raw * (cal.lengthKnown ? 0.035 : 0.07), // 자로 잰 값과 손 비율
        POINT_NOISE * 1.5 * cal.lengthCm, // 점 떨림
        raw * (1 / Math.cos(tilt) - 1) * 0.8, // 기울기
        raw * Math.min(0.5, (dz + 1) / distanceCm), // 원근
        raw * (1 - Math.sqrt(1 - depth * depth)) * 0.7, // 손끝 앞뒤 차이
        cal.padErr,
      ];
      const errorCm = +(1.5 * Math.hypot(...parts)).toFixed(2), warning = tiltDeg > WARN_TILT ? 'tilted' : distanceCm < WARN_CLOSE ? 'too_close' : null;
      const low = Math.max(0, cm - errorCm), high = cm + errorCm, half = (/** @type {number} */ v) => Math.round(v * 2) / 2;
      return { cm: +cm.toFixed(2), errorCm, low, high, tiltDeg: Math.round(tiltDeg), warning, message: warning === 'tilted' ? '손이 기울어서 부정확해요. 손을 화면과 나란히 놓아 주세요.' : warning ? '손이 너무 가까우면 부정확해요. 조금 더 떨어져 주세요.' : `약 ${half(low)}~${half(high)}cm예요.` };
    },
    toJSON: () => (cal ? { version: 1, ...cal } : null),
    /** @param {any} d */ load(d) { if (!d || d.version !== 1 || ![d.widthCm, d.lengthCm, d.padCm, d.padErr].every((v) => Number.isFinite(v) && v >= 0) || !(d.widthCm >= 3.5 && d.widthCm <= 9.5) || !(d.lengthCm > 0)) return false; cal = { widthCm: d.widthCm, lengthCm: d.lengthCm, padCm: d.padCm, padErr: d.padErr, lengthKnown: !!d.lengthKnown }; return true; },
  };
}
