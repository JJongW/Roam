# Cloudinary 업로드 서명은 로그인한 분과 운영자만

_2026-12-08 · Ted 결정 · 보안 수정_

## 결정
- `POST /api/cloudinary/sign`은 로그인한 분(`getCurrentUser`: 웹 `roam_user` 쿠키, iOS `Authorization: Bearer`)이나
  편집 권한이 있는 운영자(관리자 쿠키 + 역할 표 `edit`)에게만 서명을 준다. 아니면 401.
- `booth` 폴더(부스 사진)는 운영자만. 방문객이 고르면 403.
- 한 사람마다 10분에 60번(`src/lib/cloudinary-limiter.ts`, `/api/feedback`이 처음 만든 `createRateLimiter` 재사용). 넘으면 429 `RATE_LIMITED`.

## 왜
예전엔 로그인 확인이 없어 누구나 서명을 받아 우리 Cloudinary 계정에 올릴 수 있었다.
비용, 한도 소진(진짜 업로드가 막힘), 남의 글을 우리 계정이 호스팅하는 위험이 있었다.

## 호출부
- 웹 운영자 콘솔 부스 사진(`lib/admin/upload-booth-image.ts`): 관리자 쿠키로 계속 된다.
- 웹 부스 기록 메모 사진(`components/booth/note-photos.tsx`): 메모에 사진을 넣으려면 로그인해야 한다(Ted 12-08). 로그인 안 한 분이 사진 넣기를 누르면 올리지 않고
  "사진은 로그인하면 넣을 수 있어요." 한 줄과 로그인 버튼(지금 화면 위 로그인 시트, 페이지 이동 없이 그 부스에 그대로)을 보인다. 올리다 401(세션 만료)이 나도 같은 안내. 메모 글 쓰기와 저장은 로그인 없이 그대로.
- iOS `APIMediaUploadRepository`: Bearer를 붙이므로 로그인하면 된다. 2026-12-08 `dev` 기준 앱에서 이 저장소를 만드는 곳은 없다(테스트만).

## 고르지 않은 안
- IP 기준 제한만: 로그인 없이 열어 두면 비용 문제가 그대로다.
- DB나 KV 기반 제한: 인스턴스마다 따로 세는 약점은 있지만, 로그인으로 이미 문이 생겨 메모리 제한으로 충분하다. 더 세게 막아야 하면 그때 옮긴다.
