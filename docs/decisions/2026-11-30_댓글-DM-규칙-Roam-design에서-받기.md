# 댓글 DM 규칙을 Roam-design에서 받기

_2026-11-30. Ted 결정: "댓글 자동 DM 하는거 Roam말고 Design으로 옮겨놓자. 어차피 브랜드 관련 작업은 다 여기서 진행할거니까"._
_짝 PR: Roam-design `docs/decisions/2026-11-30_댓글-자동-DM-규칙-Roam-design으로.md`._

## 바뀐 것

- 규칙 원천은 Roam-design `docs/content/instagram/comment-dm-rules.json`(`comment-dm-rules.v1`)이에요. 웹훅(`/api/instagram/webhook`), 선점(`ig_comment_dm`), 토큰은 그대로 여기 있어요.
- 사본 `src/lib/instagram/dm-rules.generated.json`, 고정 커밋 `src/lib/instagram/dm-rules.source.json`. `scripts/dm-rules-sync.mjs`가 `tokens-sync.mjs`의 `readPinned`, `sha256`을 그대로 써요(커밋으로만 읽고, 옆 체크아웃이나 gh에서 찾아요).
- `npm run dm-rules:sync`(받기), `npm run dm-rules:check`(바이트 비교). `handle.test.ts`가 sha256을 늘 보고, Roam-design을 읽을 수 있으면 원본과도 맞대요.
- `rules.ts`의 `loadDmRules`는 **mediaIds가 빈 규칙을 건너뛰어요.** 버전이 다르거나 모양이 틀린 규칙도 버려요. `DmRule.mediaIds`는 필수가 됐고, `matchRule`은 그 게시물의 ID가 든 규칙만 봐요.

## 왜

- **사실**: 옛 `ddp-map`에 mediaIds가 없어서 어느 게시물이든 "지도" 댓글에 DDP디자인페어 링크가 나갔어요. 새해 준비상점 "지도" 규칙을 더하면 앞 규칙이 먼저 잡혀요.
- 빈 mediaIds를 "모든 게시물"로 읽으면 같은 사고가 다시 나요. 안 보내는 쪽이 잘못 보내는 쪽보다 나아요.

## 지금 켜진 규칙

- 없어요. `ddp-map`은 꺼졌어요(행사 종료, 게시물 미디어 ID 미확정). `newyear-store-2026-map`은 게시 뒤 미디어 ID를 넣어야 켜져요. 이 PR이 배포되면 그때까지 "지도" 댓글에 DM이 나가지 않아요.

## 고정 커밋

- tokens-sync와 같이 Roam-design PR이 머지된 뒤 그 커밋으로 고정하는 게 원칙이에요(Roam-design `docs/decisions/2026-11-18_v2-토큰-Swift-생성.md` 5번).
- 이 PR은 리뷰를 위해 Roam-design 브랜치 커밋 `f27e7b8`에 고정했어요. Roam-design은 머지 커밋으로 합쳐서 이 커밋이 master 역사에 그대로 남고 파일 바이트도 같아요. 머지 전에 `npm run dm-rules:sync -- --commit <master 머지 커밋>`으로 다시 고정해요.

## 고르지 않은 길

- 런타임에 Roam-design을 읽기: 비공개 레포라 Vercel에 GitHub 토큰이 더 필요하고, 배포 없이 문구가 바뀌어요.
- 규칙을 DB로: 회차당 규칙 하나라 관리 화면을 만들 만큼 자주 안 바뀌고, 브랜드 검토를 거친 문구를 레포에 남기는 게 Ted 결정과 맞아요.

## 게시 뒤 순서

1. Roam-design `comment-dm-rules.json` 그 회차 규칙 `mediaIds`에 게시 결과의 미디어 ID(`npm run ig:publish`가 찍는 값)를 넣고 PR, 머지
2. 여기서 `npm run dm-rules:sync -- --commit <머지 커밋>` 뒤 PR, 배포
