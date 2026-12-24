# 소리 없이 말하기

말을 세 번 입 모양으로 가르치면, 소리 내지 않아도 알아보고 글자와 음성으로 바꾸는 웹페이지입니다.

- 여는 곳: https://chobyeongjun.github.io/mouth-input/
- 손짓으로 조작하기: https://chobyeongjun.github.io/mouth-input/hand/
- 카메라 영상은 기기 안에서만 처리합니다. 가르친 입 모양도 기기에만 저장합니다.
- 검사: `node --test "tests/**/*.test.js"`

`vision/`에는 Google의 MediaPipe Tasks Vision 1.5.0과 Face Landmarker, Hand Landmarker 모델이 들어 있습니다(Apache-2.0).
