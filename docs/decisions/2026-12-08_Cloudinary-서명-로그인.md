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
- 웹 부스 기록 메모 사진(`components/booth/note-photos.tsx`): **로그인 안 한 분은 이제 못 올린다.** 예전엔 로그인 없이 올리고 기기에만 남겼다.
  지금은 일반 실패 문구("사진을 올리지 못했어요" 류)가 뜬다. 로그인 시트로 보낼지는 Figma와 Ted 결정이 필요해 이번엔 건드리지 않았다.
- iOS `APIMediaUploadRepository`: Bearer를 붙이므로 로그인하면 된다. 2026-12-08 `dev` 기준 앱에서 이 저장소를 만드는 곳은 없다(테스트만).

## 고르지 않은 안
- IP 기준 제한만: 로그인 없이 열어 두면 비용 문제가 그대로다.
- DB나 KV 기반 제한: 인스턴스마다 따로 세는 약점은 있지만, 로그인으로 이미 문이 생겨 메모리 제한으로 충분하다. 더 세게 막아야 하면 그때 옮긴다.
