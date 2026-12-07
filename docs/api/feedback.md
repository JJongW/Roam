# 의견 보내기 API — `POST /api/feedback`

웹과 iOS가 같이 쓰는 계약이에요(2026-12-08). 이름과 모양을 바꾸려면 두 앱을 같이 고쳐야 해요.
결정 문서: `docs/decisions/2026-12-08_VOC-의견-보내기.md`. 저장 표: `voc_feedback`(0091).

## 요청

- 로그인은 필요 없어요. 로그인한 분이면(웹 `roam_user` 쿠키, iOS `Authorization: Bearer <supabase access token>`) 서버가 계정 id를 붙여요.
- `Content-Type: application/json`

```json
{
  "entry": "settings",
  "text": "지도에서 내 위치를 찾기 어려웠어요",
  "platform": "ios",
  "appVersion": "1.0.1",
  "exhibitionSlug": "newyear-store-2026",
  "screen": "UI 7-01",
  "deviceId": "8F2C…"
}
```

| 칸 | 필수 | 값 |
|---|---|---|
| `entry` | 예 | `settings`(설정 "의견 보내기"), `romi`(로미 시트 "불편한 점 말하기"), `recap`(회고 끝 "Roam에 바라는 점도 있으세요?") |
| `text` | 예 | 앞뒤 공백을 자른 뒤 1~2000자. 글자 수는 코드 포인트로 세요(이모지 하나 = 1자). 원문은 고치지 않고 그대로 저장해요 |
| `platform` | 예 | `ios` 또는 `web` |
| `appVersion` | 아니요 | 40자까지. iOS는 `CFBundleShortVersionString`. 웹은 보내지 않아요 |
| `exhibitionSlug` | 아니요 | 120자까지. 박람회 안에서 열었으면 그 slug. 모르면 빼요(관리자에서 "행사 없음") |
| `screen` | 아니요 | 60자까지. 연 자리의 화면 id(`UI 15-01`, `UI 7-01`, `UI 12-03`) |
| `deviceId` | 아니요 | 100자까지. 앱 이벤트의 기기 id(`anonId`)와 같은 값. 횟수 제한 열쇠로 써요 |

모르는 키는 버려요. 선택 칸에 빈 글을 보내면 없는 것으로 봐요.
회고 글은 이 API로 보내지 않아요(회고 글은 기기에만, 11-17). 회고 끝에서는 의견 칸에 새로 적은 말만 보내요.

## 응답

| 상태 | 본문 | 뜻 |
|---|---|---|
| 201 | `{ "ok": true }` | 저장했어요 |
| 400 | `{ "error": "bad-json" }` | JSON이 아니에요 |
| 400 | `{ "error": "invalid-<칸>" }` | 그 칸이 틀렸어요. 예: `invalid-text`(빈 글이나 2000자 넘음), `invalid-entry`, `invalid-platform` |
| 429 | `{ "error": "rate-limited" }` | 10분에 5번을 넘었어요(IP와 `deviceId` 각각) |
| 503 | `{ "error": "not-ready" }` | 서버에 표가 아직 없어요(0091 적용 전) |
| 500 | `{ "error": "failed" }` | 그 밖의 저장 실패 |

앱 공통 envelope(`{ data }`, `{ error: { code, message } }`)과 모양이 달라요. 이 API만의 계약이에요.

## 앱이 할 일

- 201이 아니면 "보내지 못했어요. 잠시 뒤 다시 보내 주세요."를 보이고 **적은 글을 지우지 않아요**.
- 빈 글이면 보내지 않고 "한 글자 이상 적어 주세요"를 보여요.
- 201이면 "보내 주셔서 고마워요" / "적어 주신 말은 Roam 팀에 그대로 전해졌어요."
- 화면 캡처는 받지 않아요(이번 판 범위 밖).

## 서버가 지키는 것

- 원문은 로그에 남기지 않아요(실패 로그에서도 지워요).
- 횟수 제한은 서버 인스턴스 하나의 메모리로 세요. 정확한 상한이 아니라 잇달아 보내는 것을 막는 정도예요.
