// 왜 손을 못 보는지 사람 말로 알려줘요.
/** @typedef {import('./geometry.js').HandFeatures} HandFeatures */
/** @typedef {'no_hand'|'too_far'|'cut_off'|'too_fast'|'edge_on'|'unsure'} QualityReason */
/** @typedef {{ok:boolean, reason:QualityReason|null, message:string}} Quality */
/** @type {Record<QualityReason,string>} */
const MESSAGE = {
  no_hand: '손이 안 보여요. 카메라 앞에 손을 들어 주세요.', too_far: '손이 멀어요. 조금 더 가까이 와 주세요.', cut_off: '손이 화면 밖으로 잘렸어요. 가운데로 옮겨 주세요.',
  too_fast: '손이 너무 빨라요. 조금 천천히 해 주세요.', edge_on: '손이 옆으로 누웠어요. 손바닥이나 손등을 카메라 쪽으로 돌려 주세요.', unsure: '손이 흐릿해요. 밝은 곳에서 다시 보여 주세요.',
};
export const TOO_FAST = 7; // 손바닥 길이/초

/** @param {QualityReason|null} reason @returns {Quality} */
export const quality = (reason) => ({ ok: reason === null, reason, message: reason ? MESSAGE[reason] : '' });

/** @param {HandFeatures} f @param {number} speed @param {number} shortSide @returns {QualityReason|null} */
export function judge(f, speed, shortSide) {
  if (f.outside > 1) return 'cut_off';
  if (f.scale / shortSide < 0.085) return 'too_far';
  if (speed > TOO_FAST) return 'too_fast';
  if (f.score < 0.6) return 'unsure';
  if (f.facing < 0.3) return 'edge_on';
  return null;
}
/** 방금 놓친 손: 마지막 모습으로 이유를 짐작해요 @param {HandFeatures} f @param {number} speed @param {number} W @param {number} H @returns {QualityReason} */
export function judgeLost(f, speed, W, H) {
  const m = f.scale * 0.8, { x, y } = f.center;
  if (speed > TOO_FAST * 0.7) return 'too_fast';
  if (f.outside || x < m || y < m || x > W - m || y > H - m) return 'cut_off';
  return f.scale / Math.min(W, H) < 0.1 ? 'too_far' : 'no_hand';
}
