import test from 'node:test';
import assert from 'node:assert/strict';
import { explainCameraError, PATHS } from '../../hand/engine/camera-hand.js';

test('카메라 오류를 사람 말로 바꿔요', () => {
  for (const [name, code] of [['NotAllowedError', 'denied'], ['NotFoundError', 'no_camera'], ['NotReadableError', 'busy'], ['WeirdError', 'unknown']]) { const p = explainCameraError({ name }); assert.equal(p.code, code); assert.match(p.message, /요\.$/); }
  assert.equal(explainCameraError(null).code, 'unknown');
});
test('모델 파일은 모두 같은 폴더에서 읽어요', () => { const root = new URL('../../', import.meta.url).href; for (const p of Object.values(PATHS)) assert.ok(p.startsWith(root), p); });
