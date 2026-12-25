# Roam — 부스 탐색 서비스

박람회와 페어에서 관심 있는 부스를 찾고 찾아가도록 돕는 부스 탐색 서비스(모바일 웹) + 주최자 관리 콘솔(`/admin`).
특정 박람회 하나에 묶이지 않는다. 들어 있는 행사 데이터(SIBF 등)는 전부 교체 가능한 데이터다.
코드 식별자(`exhibition`, `/exhibitions`)는 사용자에게 보이지 않으므로 그대로 둔다.

> 이 파일은 **규칙과 함정**만 담는다. 이력·현황 수치·운영 절차는 `docs/reference/project-notes.md`.
> 구조·플로우·규약이 바뀌면 이 파일을 갱신한다.

## 브랜드 규칙 (최상위, 2026-11-02 Ted 결정)
@../Roam-design/docs/brand/00_brand-rules.md

이 규칙이 아래 "제품 방향"과 이 레포 문서보다 우선한다. 사용자용 문구는 존댓말, 박람회를 고르면 지도부터,
동선 추천은 원할 때만, 사용자 문구에 "전시" 금지(브랜드가 직접 쓴 원문은 예외). 어긋나는 코드와 문구 목록:
`../Roam-design/docs/decisions/2026-11-02_브랜드-규칙-재정의.md`. 작업 조율은 Roam-design 세션(헤더)이 한다.

## 작업 규칙
- 화면 작업은 Figma를 따른다. **Figma에 없는 화면이나 흐름은 만들지 말고 보고하라.**
- 비밀값(`.env` 등)은 열거나 출력하지 않는다.
- 디자인 값은 Roam-design 토큰(v2)에서만 받는다(아래 "디자인 시스템 v2"). 자체 색과 글꼴을 고르게 하는 디자인 스킬(옛 `frontend-design`)은 쓰지 않는다(2026-11-21 Ted 결정).
- 문구와 브랜드 판단은 `../Roam-design/docs/brand/00_brand-rules.md`를 따른다. 여기에 옮겨 적지 않는다.

## 제품 방향 (2026-07 기준. 브랜드 규칙과 어긋나면 브랜드 규칙)
**박람회를 같이 다니는 동행자**: 앱은 판단 근거를 주고 사용자가 판단한다. 동선은 제품이 아니라 부산물.
**서비스가 판단, LLM은 말만** — 결정은 결정론 모듈, LLM은 언어 표면 한 겹. 새 작업은 이 방향에 정렬.
설계: `docs/decisions/2026-07-07_{companion-reframe,knowledge-architecture,agent-architecture}.md`.

## 스택
Next.js 16(App Router) · React 19 · TypeScript · Tailwind v4 · shadcn/ui(Radix) ·
framer-motion · zustand · Zod · Supabase(Postgres) · Google Gemini(@google/genai).
디자인 톤: Apple HIG + Toss(미니멀·반응형·라이트/다크).

## 핵심 아키텍처
- **데이터 레이어** `src/lib/repositories`: `Repository` 인터페이스 + `MockRepository`·`SupabaseRepository`.
  Supabase 키가 있으면 Postgres, 없으면 in-memory mock(`src/lib/mock/seed.ts`). `src/lib/env.ts`의 `dataMode`.
- **추천 엔진** `src/lib/engine`: 순수·결정론. `scoring.ts` + `service.ts`(`rankForExhibition`).
  동선 엔진(`route.ts`·`navigation.ts`)은 **없다** — 피드로 대체되며 제거됨.
- **API** `src/app/api/*`: 모든 입력 Zod 검증(`src/lib/schemas`), envelope `{ data } | { error }`(`src/lib/api/http.ts`). 무계정 세션 `ensureSession`(`roam_session`)도 공존.
- **쓰기 규약(중요)**: PostgREST는 실패해도 예외를 안 던진다. `supabase/repository.ts`의 모든 쓰기는
  `wrote()`/`maybeWrote()`(도메인, 실패=throw) 또는 `loggedWrite()`(텔레메트리, 실패=에러 로그)를
  **반드시** 통과시킨다. 빠뜨리면 FK 위반·스키마 드리프트가 201 성공으로 위장된다.
- **상태**: 서버가 진실(RSC + Route Handlers). zustand는 휘발성 클라 상태만. localStorage 영속: `roam-visit/auth` 등.
- **요청 단위 캐시**: 전시는 `repositories/cached.ts`의 `getExhibitionCached`(React `cache`)로 읽는다.
- **공개 화면은 캐시에서 나간다(2026-12-25)**: 홈, `/fairs`(정적), 지도, 부스 목록, 부스 상세(ISR)는 `revalidate = 60`. 루트 레이아웃은 쿠키를 읽지 않고(언어는 브라우저, `i18n/provider.tsx`),
  데이터는 `publicRead()`(`lib/supabase/public-read.ts`) 안에서 요청을 읽지 않는 anon 클라이언트로 읽는다. 관리자는 proxy가 `…/map|booths/preview`(요청마다)로 돌린다.
  사람마다 다른 칸(로그인, `?booth=` `?c=`)은 클라 컴포넌트. 관리자 쓰기 뒤 `expirePublicPages()`. 이 화면에 `cookies()`, `headers()`, `searchParams`를 다시 들이면 캐시가 깨진다(`docs/decisions/2026-12-25_공개-페이지-캐시.md`).
- **데이터 캐시**: 방문객 지도 부스 목록 `lib/exhibition/map-booths.ts`(`unstable_cache` 60초, 태그 하나, 관리자는 안 거침, 지우면 공개 화면도 같이 지운다).
  그 밖에 CDN 캐시: 공개 읽기 GET(부스 상세, 부스 목록, 행사 상세, 관람 안내)의 방문객 200만 `PUBLIC_READ_CACHE`(`lib/api/http.ts`, 1분),
  관리자 답은 `private`. 관리자 쿠키로 답이 달라지는 라우트에 public을 붙일 때는 `publicReadInit(admin)`을 쓴다(`docs/decisions/2026-12-25_Vercel-Fluid-사용량-줄이기.md`).
  부스, 저작 정보, 브랜드 사진이나 연결을 쓰는 관리자 라우트는 `expiresFairMapBooths`로 감싼다(새 쓰기 라우트도). 맥 스크립트 쓰기는 최대 60초 늦게 보인다.
- **DB**: `supabase/migrations/000N_*.sql`은 git에 올린다(나머지 `supabase/*`는 무시). 번호는 main 기준으로
  매긴다. 적용은 손(Supabase SQL Editor).
- 도메인 타입 단일 소스: `src/lib/types/index.ts`.

## 로그인 게이트
- **열람은 공개, 로미의 개인화는 로그인.** `app_user` 단일 계정(닉네임 무비번 + Google OAuth).
  신원은 앱 쿠키 `roam_user` — OAuth 콜백(`/auth/callback`)은 Supabase 세션으로 identity만 읽고 `signOut`한다.
  mock 모드엔 Google 버튼 숨김. 설계: `docs/decisions/2026-07-07_google-oauth-login.md`.
- 게이트 `src/proxy.ts`: `roam_user` 없으면 `/login?next=`로 307. 앱 안에서 로그인을 부르는 자리는 페이지를 옮기지 않고
  `useAuthStore.getState().openLogin(source)`로 지금 화면 위 시트(UI 5-04, `LoginSheet`)를 띄운다. 내용은 `/login`과 같은 `LoginPanel`(11-20 Ted).
  공개 = `/`·`/privacy`·`/terms`·`/survey`(공개 설문, `docs/decisions/2026-10-16_공개-설문-페이지.md`) + 정확 패턴 `/exhibitions/[slug]`·`/exhibitions/[slug]/map`·`/booths/[id]`.
  ⚠️ `/privacy`·`/terms`는 구글 OAuth 심사가 직접 연다 — 막으면 심사 탈락.
  하위 경로는 패턴에 안 걸려 자동으로 로그인 필수. 예외 프리픽스 = `/login`·`/auth`·`/admin`(자체 게이트)·`/api`·정적.
  로미 개인화는 라우트가 아니라 **컴포넌트 레벨**에서 막는다.
- 소유자 키: 노트·브레인·신호·북마크·리뷰·커뮤니티 포스트 전부 `app_user.id`.
- ⚠️ 닉네임 로그인 제거는 **보류 중**(기존 계정 마이그레이션 미정) — 임의로 끄거나 지우지 말 것.

## 주요 도메인
- **방문객 플로우**: 홈 → 지도(`/exhibitions/[slug]`는 `/map`으로 넘겨 준다, 지도 먼저 §4, 2026-11-20) →
  부스 상세(하트는 아래 바 하나, 브랜드 칸은 이름 밑에 소개와 작은 알림 문구 UI 24 Q1 A, 상단 이름은 스크롤하면 부스명). 옛 전시 홈(가치 온보딩, 관심 피드, 근거 카드,
  `FinishVisit` 회고 입구)은 화면에서 닿지 않는다. 피드 큐레이션은 iOS가 쓰는 `/api/exhibitions/[slug]/feed` 때문에 남아 있다.
- **행사는 Ted가 올려야 보인다(0101, 2026-12-09 Ted)**: `exhibition.published_at`이 null이면 관리자만 본다. 새 행사는 어느 길로 만들든 안 올린 채로 생긴다.
  `listExhibitions`/`getExhibition` 기본은 올린 행사만이고 관리자, 워커, 스크립트만 `includeUnpublished: true`, `listExhibitionsCached("admin"|"visitor")`.
  `openExhibitionIds`는 올림 + 지도 있음. 방문객 문은 `lib/exhibition/open-gate.ts`(안 올림 404, 지도 없음 409). 올리기는 `/admin/exhibitions`(승인자, change_log).
  0101 전에는 칸이 없어 예전처럼 다 보인다. `docs/decisions/2026-12-09_행사는-Ted가-올려야-보임.md`.
- **부스 소개와 사진 순서(2026-12-04 Ted)**: 소개는 브랜드가 보내 준 글(쓴 그대로) > Roam이 다시 쓴 소개(게이트 통과) > 저작 요약 > 원문, 고르기는 `lib/brands/intro.ts` `pickBoothIntro` 한 곳.
  사진은 브랜드 허락 사진을 `booth.images` 앞에 붙인다(`lib/brands/booth-photos.ts`). 받은 자료 인입 `npm run brand-received`의 `--apply`는 Ted.
  가져온 사진은 `mode: service-only`로 participant_permission을 쓰지 않는다. 받은 답장에 잡담이 섞이면 review로 둔다. 빈 소개 채우기는 `brand-intro:retidy --slug`.
  세부: `docs/decisions/2026-12-04_부스-소개와-사진-받은-자료-먼저.md`, `2026-12-09_가져온-사진-서비스만.md`, `2026-12-09_받은-답장-칸-소개-글.md`.
- **관람 안내(0102, 2026-12-10 Ted)**: `exhibition.visitor_info`, 모양과 계약은 `lib/exhibition/visitor-info.ts` 하나(null = 모름, days에 없는 날 = 모름이지 휴관 아님, 짐작으로 채우지 않음).
  공개는 `GET /api/exhibitions/[slug]/visitor-info`, 관리자 `/admin/exhibitions/[id]/visitor-info`, 데이터 `data/visitor-info/<slug>.json` → `npm run visitor-info`(`--apply`는 Ted). `docs/decisions/2026-12-10_관람-안내-데이터.md`.
- **부스 짧은 요약(0104, 2026-12-11 Ted 16번)**: 부스 API가 `booth.shortLine { text, kind: "summary" | "tags" }`를 붙인다(`lib/booth/short-lines.ts`). 고르기와 규칙 검사는 `lib/booth/short-summary.ts` 한 곳.
  표 `booth_short_summary`는 `booth_enrichment.summary`(저작 요약)와 다르다. `npm run booth-summary:short`의 `--apply`는 Ted. `docs/decisions/2026-12-12_부스-짧은-요약.md`.
- **부스/이벤트**: `Booth`(code 자연키, kind exhibitor|facility, tags=카테고리 slug, aliases 공동입점), `BoothEvent`.
- **참가사(행사를 넘는 브랜드)**: `exhibitor` ← `exhibition_participant`(회차별 표기 이름) ← `booth_participant`.
  인스타나 웹 도메인이 겹치면 자동 연결, **이름만 같으면 사람이 확인**(`/admin/brands/links`).
  확인은 **참가 단위**다(`exhibitor_link_candidate.participant_id`, 0073). 부스는 붙는 정보일 뿐이라 부스 없는 참가(brands.v1)도
  후보가 된다. 새 기능이 브랜드 판단에 부스를 필수로 두면 먼저 의심한다(`docs/decisions/2026-11-20_브랜드-대조는-참가-단위.md`).
  예외 하나: 같은 행사에 부스 없는 참가 사실(브랜드 먼저 인입)과 표기 이름이 같으면 그 참가 사실에 배정한다.
  판정은 `lib/exhibitor/identity.ts` 하나뿐(품질 게이트의 신원 앵커와 공유).
  링크 모음, SNS, 마켓처럼 여러 사람이 한 호스트를 쓰는 곳은 도메인이 아니라 계정이 신원이다(`ACCOUNT_RULES`).
  계정을 못 뽑으면 근거로 쓰지 않는다. 새 공용 서비스는 표에 더한다(`docs/decisions/2026-11-20_공용-서비스-주소는-계정으로-가른다.md`).
  부스 묶음의 키가 기존 브랜드 **여러 곳**에 맞으면 고르지 않는다(같은 행사 이름이 그중 하나를 가리킬 때만 그곳, 아니면 새 브랜드 + 맞은 곳마다 후보).
  잘못 붙은 참가는 합치기가 아니라 `/admin/brands/[id]` 출전 탭 "다른 브랜드로 옮기기"로 뗀다(`lib/exhibitor/move.ts`, `docs/decisions/2026-12-16_참가-옮기기와-여러-브랜드에-맞는-부스.md`).
  소개·사진은 참가사에 복사하지 않는다 — 가장 최근 승인 부스가 원천.
  로미 근거 우선순위: 내 지난 반응(긍정만) > 이번 행사의 내 반응 > 브랜드의 지난 출전(피드당 2번) > 저작 근거.
  설계 `docs/superpowers/specs/2026-10-02-cross-exhibition-brand-design.md`.
- **커뮤니티는 웹에서 뺐다.** API(`/api/exhibitions/[slug]/community`·`/api/community/*`)와 `community_post`
  테이블은 iOS가 써서 남겨 둔다 — iOS에서도 빼면 그때 정리.
- 웹 푸시(FCM)는 키 미설정이라 비활성. iOS APNs 토큰은 `push_device`(0067).
- **브랜드 알림(iOS APNs)**: Vercel Cron `/api/cron/brand-appear`가 새 참가 × 브랜드 하트를 `notification_log`(0071)에 넣고 한국 10~20시에만 사용자마다 하루 한 번 묶어 보낸다.
  `dedupe_key` unique라 다시 알리지 않는다. 기기가 없거나 꺼도 줄은 남아 알림함에 보이고, APNs 키가 없으면 보내지 않고 queued로 둔다. 대상은 `user_id`가 있는 토큰뿐(2026-11-17).
  푸시 userInfo의 kind는 **"brand"**(iOS `PushLanding`)라 설정 이름 "brand_appear"와 다르다. 드라이런 `npm run brand-appear:dry-run -- --days 30`(운영 읽기만).
  세부: `docs/decisions/2026-11-19_브랜드-알림-서버.md`.
- **새 글 알림(0103, 2026-12-10 Ted)**: 아티클 승인 라우트가 응답 뒤 `lib/notifications/new-article.ts`를 부른다. 알림함에는 싣지 않는다.
  설정 키 `new_article`은 **기본 꺼짐**(켠 사람만, 정보통신망법 제50조 사전 동의, `lib/notifications/prefs.ts`). 푸시 kind는 **"article"**. 보내는 조건과 드라이런: `docs/decisions/2026-12-10_새-글-알림.md`.
- **부스 노트 규칙은 `lib/notes/apply.ts` 한 곳**: 다녀왔어요(`visited_at`)는 평가와 따로, 하트는
  `hearted_at` + 옛 interest(must·curious=하트)를 함께 맞춘다. 브랜드 하트는 `brand_heart`(0068).
  부스 하트가 바뀌면 노트 PUT이 대표 브랜드의 브랜드 하트도 맞춘다(`lib/brands/follow.ts`, UI 23): 남기면 `source=booth`로 생기고,
  빼면 그 브랜드의 다른 부스 하트가 없을 때 booth 줄만 지운다. 직접 남긴 `source=direct`는 지우지 않는다(0074).
- **앱 이벤트**: `POST /api/analytics/events`가 iOS 묶음(`events[]`, `type='app'` + `name`)도 받는다(0066).
  위치, 메모, 회고 글은 속성에서 지운다(`lib/analytics/app-events.ts`). 설계 `docs/decisions/2026-11-17_ios-기반-api.md`.
- **슬랙 봇 다섯(새 워크스페이스, 2026-12-02)**: 봇 이름과 env 이름은 `src/lib/slack/bots.ts`, 보내기는 `src/lib/slack/client.ts`(맥 launchd에서만). 버튼 주소는 `/api/slack/interactions` 하나이고 서명 비밀값으로 앱을 가른다.
  봇 문장은 틀에 사실만 채운다(LLM 금지). 점검비버 `npm run beaver -- --dry-run`. 세부: `docs/decisions/2026-12-02_슬랙-봇-다섯과-점검비버.md`.
  - 공통 기반(0112, 12-22): 같은 대상은 `lib/slack/publish.ts` upsert로 원래 메시지를 고친다(`slack_message`). 보낸 것과 실패는 `slack_log`, 실패는 #어드민에 묶어 알린다. 슬랙 보내기가 먼저고 기록 실패는 보내기를 막지 않는다.
    멘션은 `lib/slack/mentions.ts` 한 곳. 날짜별 리포트는 `report_snapshot`(덮지 않음) → `/reports/<봇>/<날짜>`(→ `/admin/reports`). Aside 글 = Ted 계정 글 중 `[Aside]`로 시작하는 것. `docs/decisions/2026-12-22_슬랙-봇-공통-기반.md`.
  - 우편펭귄: 예외로 Vercel에서 돈다(`/api/slack/events`). 명령은 `lib/penguin/commands.ts`(결정적), 명령 밖 말은 의도 JSON으로 읽는다(`lib/penguin/{intent,chat}.ts`). 번호는 코드가 목록에 맞추고(없으면 되묻기), 자연어로 읽은 상태 바꾸기는 [네] [아니요] 확인 뒤에만 실행한다.
    초안은 **API 키가 아니라 Ted 맥의 `claude -p`(구독)**다(`job` 표 → `worker/penguin.ts`). `claude` 플래그(도구 0, MCP 0, 빈 임시 폴더, stdin, 비밀값 없는 env)를 느슨하게 하지 않는다 — 브랜드가 보낸 글이 프롬프트에 들어간다.
    펭귄이 브랜드에 보내는 길은 없다(보내기는 Aside). 세부: `docs/decisions/2026-12-02_우편펭귄-대화.md`, Aside 형식 `docs/slack/aside-penguin.md`.
  - 아티클 [승인] [반려]는 [되돌리기]로 draft로 돌린다(`lib/articles/button.ts`). `docs/decisions/2026-12-02_아티클-결정-되돌리기.md`.
  - 달력토끼 `npm run tokki -- --slot|--poll --dry-run`: 할 일 `ops_task`, 틀 `ops_template`. 새 박람회 추천안은 **제안**(`status=proposed`)이고 [확정] 뒤에야 알림에 실린다.
    9시 브리핑 한 통 + 마감 3일 지남 에스컬, 18시 내일 마감만. 같은 대상은 `openBotSlack().slack.upsert`로 고쳐 쓰고 멘션은 `lib/slack/mentions.ts`만(`docs/decisions/2026-12-22_달력토끼-1차.md`).
    제안 규칙은 `lib/tokki/plan.ts` 한 곳, 스레드 답장 문법은 `lib/tokki/reply.ts`(결정적, LLM 금지). `docs/decisions/2026-12-02_달력토끼-일정과-할-일.md`.
  - 카드뉴스 편(0084)과 게시 승인은 `/admin/content` 한 화면이다(`lib/card-news/review.ts`, `docs/decisions/2026-12-13_카드뉴스-뷰-장과-판단.md`).
    **운영 중에 바뀌는 칸(편 상태, 올릴 시각, 올린 게시물, 브랜드 확답)은 그 화면에서 고치고 바로 들어간다.** 고친 칸은 `change_log`(entity `card_news_episode`, `card_news_episode_brand`, source admin)에 남고
    파일 들이기(`card-news`, `card-news:runs`)는 그 칸을 덮지 않는다(`--admin-from-file`만 예외). 칩의 "연락 …"은 `participant_permission` 읽기이고 확답과 합치지 않는다. `lib/card-news/admin-edits.ts`, `docs/decisions/2026-12-16_카드뉴스-확답과-상태-관리자에서.md`.
    새 편과 브랜드 줄은 `data/card-news/<slug>.json`(헤더가 고침), `npm run card-news -- --file <파일>`(드라이런 기본, `--apply`는 Ted만). 파일에 적은 칸만 맞추고 편을 지우지 않는다.
    **승인은 게시 허락이다(2026-12-22 Ted 결정).** 정한 시각에 저절로 올리는 cron은 없다. 편마다 게시 방법 `publish_via`(0110: web_schedule, ig_publish, app_manual)를 편 카드나 파일 `publishVia`로 정하고,
    웹 예약과 앱에서 직접 편은 `ig:publish --publish`가 거절한다(중복 게시). 편 지우기는 편 카드 버튼과 `card-news --file <파일> --delete <번호>`(올라간 편 거절, 승인이나 시각 있으면 한 번 더 확인,
    감사는 change_log `deleted`, 지운 번호는 파일 들이기가 다시 만들지 않음). 브랜드 줄 빼기와 옮기기는 칩의 "줄 고치기"와 파일 `"remove": true`.
    미리보기가 옛 판이면(장 수 기록이나 ig:publish가 본 폴더 장 묶음 0110 `slides_seen`이 미리보기와 다름) 승인이 저절로 풀리고 승인은 장 묶음 지문에 묶인다. `docs/decisions/2026-12-22_카드뉴스-어드민-지우기-게시방법-장묶음.md`.
    올릴 시각은 편 카드에서 정한다(`plan` 동작). DB에 정한 시각이 있으면 파일 시각은 쓰지 않고 알리기만 한다(덮기는 `--planned-from-file`). 시각을 바꾸면 승인이 풀린다(0086 planned_at). `docs/decisions/2026-12-14_카드뉴스-올릴-시각-관리자에서.md`.
    `ig:publish --episode <slug>:<번호>`는 실제 게시 뒤에만 올림으로 표시한다. `docs/decisions/2026-12-03_카드뉴스-편-관리.md`.
    올라간 편 자동 잇기: `lib/card-news/autolink.ts`(순수)와 `autolink-server.ts`. 올릴 시각 -30분 ~ +3시간 게시물을 잇고 빈 media id, 빈 올릴 시각을 채우고 연락 보드 업로드 완료, 확답 범위, 감사 답장을 켠다(끄지 않음, source `card-news-autolink`도 파일 들이기가 덮지 않음).
    Vercel Cron `/api/cron/card-news-autolink`은 Hobby라 하루 한 번(23:30 KST)이고, 10분 간격은 `npm run card-news:autolink -- --apply`를 launchd `kr.roam.card-news-autolink`(설치는 Ted 확인 뒤)로 돈다.
    확답은 근거(0111 `confirm_basis`: 브랜드 답, 읽고 답 없음, Ted 결정)와 함께 남고 "Ted 확인 필요"(`needs_ted`)는 게시를 막는다. 칩 확답과 보드 "카드 확답"(`card-confirm`)은 서로를 켠다.
    게시 알림은 이 화면이 보내지 않고 보낸 기록만(편 줄 0111 `notified_at`, 보드 체크 `post-notified`). 보드는 서비스 사진 2장 미만을 "사진 조사 필요"로 거른다. `docs/decisions/2026-12-22_카드뉴스-어드민-자동잇기-게시알림-확답.md`.
    인스타 게시물 잇기: `--publish`는 --episode와 상관없이 `ig_media_snapshot`에 숫자 없는 기본 줄을 남겨 잇기 목록에 바로 뜬다. 목록에 없으면 주소나 media id로 잇는다(수집 표 → Graph `/me/media`). 숫자 없는 줄은 `hasMetrics`가 걸러 24시간, 7일, 마지막 값으로 고르지 않는다. 올린 편의 잇기 고치기는 게시된 회차 성과 줄에. `docs/decisions/2026-12-14_인스타-게시물-잇기-수집-전에도.md`.
    회차 원고에서 편 넣기 `npm run card-news:runs -- --fair <slug>`(`--apply`는 Ted만): DB에 있는 편은 덮지 않는다(빈 칸만, 상태는 앞으로만, 브랜드 줄은 새로 만들기만). 시각 미정 편은 승인 막음. `docs/decisions/2026-12-09_회차-원고에서-편-넣기.md`.
    검사 기록 `card_news_check`(0092)는 `npm run card-news:check -- --episode <slug>:<번호> --step <단계> --exit-code $?`. 덧붙이기 기록만이라 `--apply` 규칙의 예외로 바로 쓴다. `docs/decisions/2026-12-08_회차-검사-기록과-인스타-선-그래프.md`.
  - 소식참새 `npm run chamsae -- --dry-run [--since 2026-12-01]`: **허용한 출처만 읽는다**(`lib/chamsae/github.ts`의 `allowedContentPath`, DB와 `docs/outreach/` 금지). `docs/decisions/2026-12-02_소식참새-하루-소식.md`.
  - 지표부엉이 `npm run owl -- --dry-run [--date 2026-12-01] [--mock]`: 운영 DB는 읽기만. 예외는 0094 두 표(`metric_analysis`, `metric_alert_sent`). 분석 문장은 근거 숫자가 없으면 저장 전에 거른다. 나빠짐 기준은 `lib/admin/metric-thresholds.ts` 한 곳.
    **웹에 `track()`을 더하면 `lib/owl/events.ts`의 `WEB_EVENTS`도 같이 고친다**(`owl.test.ts`가 대조). `docs/decisions/2026-12-02_지표부엉이-하루-지표.md`, `2026-12-08_지표-분석-문장과-나빠짐-알림.md`.
    아침 슬랙은 5줄 브리핑과 리포트 링크뿐이고(`lib/owl/briefing.ts`) 전체 표는 리포트 페이지에. `--watch`(3시간)는 플랫폼 수집 끊김(count head)과 나빠짐 알림. `docs/decisions/2026-12-22_비버-부엉이-1차.md`.
  - 점검비버 `npm run beaver -- --dry-run [--measure]`: 감시 항목마다 #어드민 메시지 하나(upsert, 0건이면 해소됨, [확인했어요] 없음). Aside 감시(디스크, 멈춤)도 비버다.
    **운영 DB 읽기를 늘리지 않는다**(12-13 전송 한도 초과의 주범): 숫자는 count head, 목록은 좁은 칸(`lib/beaver/reads.ts`), 무거운 셈은 지문이 바뀐 회차에 한 시간에 한 번. 항목을 더하면 `--measure`로 재고 결정 문서에 적는다.
  - 결정으로 넘어온 것(`decision_inbox`, 0096): 넘기기는 `SendToDecisionButton` 하나, 닫기는 승인자만(`isApproverActor`), 문서로 옮기기는 헤더가 손으로. `docs/decisions/2026-12-09_결정으로-넘어온-것.md`.
- **취향 태그(0083)**: 원천은 Roam-design `taxonomy/`이고 `taxonomy_tag`는 사본이다(`npm run taxonomy:load`, `--apply`는 Ted만). 뿌리 깊이 1, `selectable=false`는 붙일 수 없다.
  근거는 인용 구절, 사진, 주최 측 분류(브랜드 태그에만, 확신 0.5 이하). `brand_tag`/`asset_tag`의 source는 처음 낸 쪽이다.
  사람 판단은 verdict와 reviewed_by에 두고, 아님은 지우지 않고 `tag_review_log`에 덧붙인다. 바꾸기의 실제 태그는 `lib/tags/review.ts` `effectiveTagId`. `docs/decisions/2026-12-02_취향-태그-데이터.md`.
  사람이 브랜드에 태그 더하기는 출전사 단위(`addBrandTag`, 규칙 `planAddBrandTag`)이고 같은 태그 줄이 있으면 새로 만들지 않는다. 후보 승인과 반려는 검토 화면 후보 상자에서(`docs/decisions/2026-12-22_태그-빠른-수정.md`).
  자동 태깅 `npm run autotag`(기본 드라이런)은 펭귄과 같은 `claude -p` 안전 플래그다. 목록은 서비스가 결정적으로 좁히고(`lib/tags/autotag/narrow.ts`, 한글 태그는 뒤가 낱말 끝이나 조사일 때만 걸린다) 모델은 그 안에서만 고른다. 근거 구절은 소개 원문에 그대로 있어야 받는다. "무엇" 태그를 못 찾으면 주최 측 분류 씨앗을 확신 0.4로 붙인다. `docs/decisions/2026-12-03_취향-태그-자동-태깅.md`.
  박람회에만 맞는 규칙은 `lib/tags/autotag/adapters/<slug>.ts`에만 둔다. 핵심(narrow, run, prompt, validate)에 박람회 id, slug, 분류 이름을 넣지 않는다.
  규칙이나 프롬프트 바꿈은 떼어 둔 박람회가 나빠지지 않을 때만 받는다. 한 박람회에서만 배우지 않는다(12-03 Ted). 평가 `npm run autotag -- --eval --gold ... --holdout ...`, 세부 `docs/decisions/2026-12-03_태그-학습-고리.md`.
- **인스타 댓글 자동 DM**: `/api/instagram/webhook`. 규칙 원천은 Roam-design `docs/content/instagram/comment-dm-rules.json`이고 여기엔 고정 커밋 사본 `src/lib/instagram/dm-rules.generated.json`만 둔다
  (손으로 고치지 않음, `npm run dm-rules:sync -- --commit <sha>`, `dm-rules:check`). `mediaIds`와 `captionIncludes`가 둘 다 빈 규칙은 건너뛴다. 캡션 읽기에 실패하면 보내지 않는다.
  중복 방지는 `ig_comment_dm`(0058) 선점이고 실패는 재시도 안 함. 토큰은 `ig_token` > env 순(`lib/instagram/token.ts`).
  세부: `docs/decisions/2026-11-30_댓글-DM-규칙-Roam-design에서-받기.md`, `2026-12-02_댓글-DM-캡션으로-게시물-고르기.md`, `2026-10-14_instagram-comment-auto-dm.md`.
  **VOC**: 웹훅은 남의 댓글 원문을 `ig_comment`(0097)에 다 넣고(실패해도 DM은 그대로), 맥 `npm run voc`가 질문과 불편만 원문 그대로 `voc_feedback`으로 옮긴다(펭귄과 같은 `claude -p` 안전 플래그).
  사람이 붙인 주제는 덮지 않는다. 세부: `docs/decisions/2026-12-09_VOC-인스타-댓글-저장과-고르기.md`, `2026-12-09_VOC-브랜드-답장-메일-DM.md`.
- **인스타 카드뉴스 자동 게시**: `npm run ig:publish -- --dir <JPG 폴더> --caption <캡션.txt> (--brands <브랜드.json> | --no-brands) [--check | --publish]`
  — **허락 문**이 필수다(`publish-brands.v1` 파일 또는 `--no-brands`). 허락 기록, 연락 금지, 내려 달라는 요청에 걸리면
  드라이런부터 멈춘다(`src/lib/instagram/permission-gate.ts`). 기본 드라이런, `--check`는 게시 직전까지, `--publish`가 실제 게시(`src/lib/instagram/publish.ts`). `docs/decisions/2026-10-14_instagram-auto-publish.md`.
  사진 정리 규칙은 `lib/card-news/storage-cleanup.ts` 하나이고 편, 미리보기, 승인 줄은 지우지 않는다(편 지우기만 그 편 미리보기 파일을 바로 지운다). `docs/decisions/2026-12-08_카드뉴스-사진-정리.md`.
  **승인 미리보기** `--preview --episode <slug>:<번호>`가 있으면 `--publish`는 관리자 승인과 장 지문이 맞아야 한다(다르면 멈춤). 미리보기가 없으면 `REQUIRE_APPROVAL = false`인 동안 경고와 `approval: "none"`을 남기고 올린다(true로 바꾸는 건 Ted 결정).
  `docs/decisions/2026-12-08_관리자-개편-게시-미리보기.md`.

## LLM 사용 + 속도 규칙
- **탭(대화 턴)엔 LLM 금지** → 즉답(로컬 템플릿).
- **피드 큐레이션엔 LLM 없음**: `curateFeed`(feed/curate.ts)는 순수 결정론.
- **피드는 6칸짜리 결정 큐다**(`rhythm.ts`): 반응한 부스는 **전부** 큐에서 빠진다(되돌아보는 곳은 지도 색과 메모장).
  새로 고르기는 **목록 맨 아래 버튼으로만** — 읽는 중에 화면이 다시 그려지면 안 된다.
  새 카드는 '여기부터 새로 골랐어요' 아래에만 붙는다.
- Gemini 호출처는 3곳뿐: `/api/ai/booth-summary` · `/api/ai/community-summary` · `/api/exhibitions/[slug]/keywords`.
  (라우트 기준. 워커와 손으로 돌리는 스크립트 — 초안기, 브랜드 초안, `booth-summary:short` — 는 따로다.)
- **부스 요약은 런타임 호출이 0이다.** 요약은 보는 사람과 무관하게 소개글만으로 정해지므로 미리 만들어
  `booth/summaries.json`에 담았다. 시드가 합성한 소개는 애초에 부르지 않고(`booth/blurb.ts`), 나머지는
  파일에서 찾는다(`booth/summary-cache.ts`, 열쇠 = 소개글 해시 → 소개가 바뀌면 낡은 요약이 안 남는다).
  **새 전시를 붙이면 그 부스만 Gemini로 내려간다** — `scripts/booth-summary-dump.ts`로 입력을 뽑아
  `summaries.json`을 채우면 다시 0이 된다.
- **thinking off 필수**: 모든 호출에 `thinkingConfig.thinkingBudget=0`(gemini.ts). 빼면 8~15초+로 느려져
  타임아웃 → 전부 결정론 폴백된다.
- 래퍼 `src/lib/ai/gemini.ts`: `generateJSON`/`generateText`/`generateGrounded`(JSON 강제 불가 → `extractJSON`) ·
  server-only · 재시도+모델 폴백 · `hasGemini` 게이트.
- **지연 구간엔 무조건 로딩 UX**: `src/lib/loading-messages.ts` + `useRotatingMessage`.

## 옛 화면 (지금 닿지 않음)
> 근거 카드와 가치 온보딩은 옛 홈 화면에 있었고 지금 방문객 흐름에서 닿지 않는다(위 "주요 도메인"의 방문객 플로우).
> 코드를 되살리거나 고칠 때만 참고한다. 새 화면의 규칙으로 쓰지 않는다.

### 로미 문장 규칙 (근거 카드)
- `src/lib/feed/grounding.ts`(순수) → `curateFeed`가 FeedItem에 attach → `components/feed/interest-feed.tsx`가 렌더.
- ⚠️ **로미 발화에 가치 이름을 쓰지 않는다.** 한 줄 = **부스가 무엇인지(사실)** + **왜 지금 너한테(내가 실제로 누른 부스)**.
- 사실 절은 항상 채워진다: `roamInterpretation` > `recommendationReasons` > `summary` > `booth.name`
  (`booth.company`는 시드에서 카테고리 요약이라 쓰지 않는다).
- 근거 절은 피드당 최대 2번(`createLinkPicker`의 `maxUses`). 없을 수는 있어도 **지어내지 않는다**.

### 온보딩 = 가치 선택
- 별도 페이지 없음. 전시 홈의 `components/onboarding/value-onboarding.tsx` → `POST /api/me/values` →
  `recordSignal`(explicit) → 브레인 재증류 → 피드 즉시 반영.
- 가치 slug 단일 소스 `src/lib/values/index.ts`. 8개 밖의 값은 `/api/me/values`가 400.
- 취향 정확도는 `getTasteAccuracy`(booth_note 집계). 예전 `tasteProgress`는 삭제됐다.

## 로미 말 라이브러리 (2026-12-13 Ted 결정)
- 로미가 하는 말(먼저 거는 한 줄, 기다림, 로그인 안내, 찾기 결과 없음, 시트 머리, 온보딩 소개)은 Roam-design `docs/content/romi-lines/`에서만 받는다. 웹에 로미 문장을 새로 쓰지 않는다.
- 사본: `src/lib/romi/romi-lines.generated.ts`(손으로 고치지 않음), 고정 커밋 `src/lib/romi/romi-lines.source.json`. `npm run romi-lines:sync -- --commit <sha>`, `romi-lines:check`.
- 부르는 곳은 `src/lib/romi/memory.ts`(기억은 이 브라우저 localStorage, "로미가 먼저 말 걸지 않기" 포함). 결정: `docs/decisions/2026-12-13_UI28-로미-다시-웹.md`.

## 디자인 시스템 v2 (2026-11-18 Ted 결정)
- **웹은 디자인 값을 Roam-design에서만 받는다.** 웹 안에 색, 간격, 글자, 둥글기, 그림자 값을 새로 정의하지 않는다.
  없는 토큰은 Roam-design `tokens/v2/*.json`에 PR로 먼저 더하고, `npm run tokens:sync -- --commit <sha>`로 받는다.
- 사본: `src/styles/v2/{tokens,theme}.css`(손으로 고치지 않는다), 고정 커밋 `src/styles/v2/source.json`. `npm run tokens:check`.
- v2 화면 파일은 `src/styles/v2/v2-guard.test.ts`의 `V2_FILES`에 넣는다. hex, 색 함수, Tailwind 임의값(`[13px]`, `[#fff]`),
  v1 변수(`var(--primary)`)와 v1 색 이름(`bg-card`), Tailwind 기본 눈금(`p-4`, `text-sm`, `rounded-lg`, `size-5`)이 들어오면 테스트가 깨진다.
  허용: `-v2-` 유틸리티, `var(--roam-v2-*)` 하나만 담은 임의값, 비율(`w-2/5`), 0. 검사에 예외를 늘려 지나가지 않는다.
- 화면 문구는 `src/lib/copy/v1.ts` 한 곳(iOS `V1Copy.swift`와 같은 문장). 이벤트는 `src/lib/analytics/app-track.ts`(iOS 이름 그대로).
- 계획, 화면 목록, 순서: `docs/decisions/2026-11-18_웹-디자인-v2-이전-계획.md`. 운영 콘솔(`/admin`)은 v1 그대로 둔다.

## 지도
- 방문객 지도는 v2(`components/map-v2/fair-map-screen.tsx`)다. 엔진은 `components/map/exhibition-map.tsx` 하나이고 v2는
  `renderLayer`로 그림만 바꾼다. 처음 열면 전체(`entry="whole"`, 11-16).
- **브라우저 코드("use client")는 `FLOORPLANS`를 import하지 않는다.** 도면 JSON 전부(약 420KB)가 번들에 실린다. 지도는 page가
  그 행사 도면을 props로, 뼈대(loading)는 행사 레이아웃이 컨텍스트로 넘긴다(`map-v2/skeleton-floorplan.tsx`, 2026-12-19).
- 엔진은 움직이는 동안 라벨 단계 변수를 쓰지 않고 멈춘 뒤 120ms에 한 번 쓴다. `will-change: transform`은 늘 켜 두고, 배율이 바뀐 채로 멈추면 한 번 다시 그린다.
- 지도 화면은 `fixed inset-0`으로 방문객 레이아웃의 `max-w-md`를 벗어나 화면을 다 쓴다. 검색과 칩(위), 로미 줄이나
  카드(아래)의 실제 높이를 재서 엔진 `safeInsets`로 넘긴다. 맞추기, 이동 한계, 부스 초점이 그 사이 띠 안에서 계산된다.
  위아래 겹침을 고치려고 엔진에 고정 여백을 넣지 않는다.
- 출입구, 화장실 표식은 `components/map-v2/map-markers.ts`가 자리와 크기를 정한다(벽 바깥, 맞춘 배율에서 12px 이상).
  표식을 고치면 `map-markers.test.ts`의 겹침 0 검사가 모든 도면에서 지켜져야 한다.
- 부스 상세 "이 부스 이벤트"는 시간, 제목, 날짜만 보인다(UI 27-11 A). 예전 웹의 이벤트 알림 받기(탭 안 브라우저 알림)는 Figma에 없어 뺐다. 웹은 서버 푸시를 보내지 않으니 문구가 서버 발송을 약속하지 않게 한다.
- 편의시설 칩은 27-08 A 시설 카드(`lib/route/facility-spots.ts`, 출입구에서 가까운 순, 걸음 분은 축척 있을 때만), 로미 시트 "카페 어디예요?"는 7-05 답(`lib/route/facility-answer.ts`). 둘 다 카메라를 옮기지 않고 지도는 "길 안내"나 "같이 가요"를 눌렀을 때만 움직인다(`docs/decisions/2026-12-12_UI-27-A안과-로미-7-05-답-웹.md`).
- 뼈대 확인: 개발 서버에서 `?skeletonDelay=3000`(최대 10초, 프로덕션은 무시, `lib/dev/skeleton-delay.ts`).
- 평가 경험 UI 29(2026-12-13): 여는 날 회고를 닫으면 E5 "하나만 꼽는다면요?"(꼽은 곳 verdict=good), 끝난 지도에서 E3 넘기며 고르기, 이어서 E6 알림 없는 판(다녀온 곳 하트, 같은 heart).
  새 저장 칸 없음, 이 브라우저엔 넘긴 곳과 꼽은 곳만(`lib/rating/ui29.ts`). 끝난 지도 M4는 12-13에 지웠고 그 자리는 E3와 E6뿐. `docs/decisions/2026-12-13_UI29-평가-경험-웹.md`.
- "다녀왔어요" 목록은 `/visited`(UI 6-10, 로그인 없이). 옛 `/exhibitions/[slug]/notes`는 여기로 넘긴다.
- 뒤로가기(`components/v2/back-button.tsx`): 앱 안에서 왔으면 `router.back()`, 아니면 전시 홈으로 push.
- **장소(venue)와 배치(layout)는 다르다.** 벽·입출구·화장실은 건물 속성이라 `src/lib/venues/<venue>.json`에
  한 번 저작하고 모든 전시가 재사용한다. 전시는 부스 배치만 말한다. 합성은 `src/lib/floorplan/compose.ts`.
  새 도면은 "표준부스가 3×3m(플라츠 3×2m)로 떨어지나"로 스케일을 검증한다.
  - 입출구를 모르는 장소는 **비워둔다** — 지어 넣으면 그 홀의 다음 전시까지 거짓말을 물려받는다.
  - ⚠️ SIBF만 예외: 개략도라 미터 환산이 안 돼 `buildSibf()`가 따로 남아 있다.

## 데이터 주입
- **새 전시 붙이기**: ① 도면 → `floorplan-<slug>.json`(부스 배치 + `"venue"`) + `FLOORPLANS` 등록 한 줄
  ② `data/intake/<slug>.json`을 `/admin/intake`에 업로드. 코드 변경 없이 데이터로 된다.
- **인입 틀 `intake.v1`이 유일한 경로다.** 전시별 JSON·전용 스크립트·손 UPSERT 마이그레이션은 더 만들지 않는다.
  계약 `src/lib/intake/schema.ts`, 계획 `src/lib/intake/plan.ts`(순수), 설계 `docs/superpowers/specs/2026-09-06-exhibition-intake-design.md`.
  - **부스 번호 전엔 `brands.v1`**(같은 `/admin/intake`, 파일 `version`으로 가름): 브랜드와 참가 사실, 빈 프로필 칸(intro, links, photos)만 넣고, 부스가 들어오면 인스타·도메인 또는 같은 행사 표기 이름으로 그 브랜드에 잇는다. `src/lib/intake/brands-{schema,plan,apply}.ts`, `docs/decisions/2026-11-10_브랜드-먼저-인입.md`.
  - **행사 행도 같은 `/admin/intake`**: `data/exhibitions/<slug>.json`(exhibition.v1, version 없이 `slug`로 가름)을 올리면 미리보기("새로 만들어요"/"이미 있어요(<id>)") 뒤 적용으로 만든다. 같은 slug는 덮어쓰지 않고 막는다. 콘솔 `fetch` 금지. 검사는 화면과 드라이런이 같은 `checkIntakeFile`(`src/lib/intake/{schema,exhibition-file}.ts`, `docs/decisions/2026-11-22_행사-행-인입.md`).
  - 좌표는 계약에 없다 — `FLOORPLANS[slug]`가 `code`로 댄다.
  - **빈 칸만 채운다.** 양쪽 값이 다르면 `conflicts`로 빠진다(사람이 "충돌도 덮어쓰기"를 켜야 덮인다). 배열은 합집합 안 만든다.
  - `categorySlug`는 명시로만 받는다 — `booth.tags`로 들어가 스코어링이 읽으므로 한글 이름에서 파생 금지.
  - 운영 쓰기 전 `data/intake/_backup/`에 현재 값을 떠 둔다(되돌리기 버튼 없음).
  - 적용은 묶음으로 쓰고 시간 예산(`lib/intake/apply-budget.ts`, 라우트 `maxDuration` 60초) 안에서만 새 묶음을 시작한다. 못 쓴 수(`remaining`, `remainingFields`)를 돌려주면 화면이 같은 파일로 이어 부른다. 적용 경로에 줄마다 기다리는 쓰기를 다시 넣지 않는다(`docs/decisions/2026-12-16_인입-적용-나눠-쓰기.md`).
- 부스 한 건 편집은 `/admin/booths`(`PATCH /api/booths/[id]`).
- 인스타 자동 스크래핑 불가/금지 → 운영자 수동 입력(`docs/booth-enrichment.md` 양식).
- enrichment 최소 필수 6종: `summary`·`valueTags`·`recommendationReasons`·`thingsToDo`·`timing`·`memoryHooks`.
  `themeTags`(=slug)는 `booth.tags`에 병합돼 LLM 없이 스코어링에 반영된다.
- `booth_enrichment`와 `booth`는 따로 채운다 — 피드는 `booth_enrichment`를 조인해 읽는다.
- mock(`seed*.ts`)은 아직 전시별 JSON을 import한다(미정리). `scripts/gen-seed.mjs`는 **실행 불가**(gitignore된 `supabase/seed.sql`을 연다).

## ⚠️ 데드코드 (지우거나 되살리기 전엔 믿지 말 것)
호출부 0: `components/map/map-view.tsx`(v1 지도 화면, 11-18 v2로 바뀜. 테스트만 읽는다) · `ai/booth-recommender.ts` · `onboarding/onboarding-{flow,inference,types}.ts` · `stores/onboarding.ts` ·
repo의 `logAiQuery`/`topQueryKeywords`(+ `ai_query_log` 테이블).

**한 번도 안 쓴 UI 모듈**(참조 0): `ui/{slider,separator,progress}.tsx` · `common/rating.tsx`.
(쓰는 건 `progress-circle.tsx`뿐. `menu.tsx`의 `MenuSeparator`는 Radix를 직접 그린 별개다.)
**안 쓰는 하위 export**(모듈은 살아 있음): `states.tsx`의 `Spinner` · `card.tsx`의
`Card{Header,Title,Description,Content,Footer}`(호출부는 `<Card className=…>`) ·
`MenuGroup`/`MenuGroupLabel` · `SelectGroup` · `SheetTrigger`/`SheetClose`.
⚠️ **이것들은 디자인 시스템에도 넣지 않는다.** 코드에 없는 걸 Figma에 만들면 디자이너가
그걸 쓰고, 그때 가서 컴포넌트를 거꾸로 만들게 된다. Figma에 넣을 땐 **호출부가 1곳이라도
있는지 먼저 센다.**

## ⚠️ "없음"과 "비어 있음"을 구별하지 않는 경로들
이 뿌리로 운영 데이터를 실제로 지운 적이 있다.

| 경로 | 거짓말 | 막는 법 |
|---|---|---|
| 좁힌 컬럼 조회 | 안 가져온 컬럼이 **빈 값**으로 채워져 옴 | 목록 조회는 `BoothListItem`(images·longDescription 없음). 전 필드는 `listBoothsFull`·`getBoothDetail` |
| Zod `.partial()` | **`default()`를 안 막는다** — 안 보낸 키가 빈 값으로 생김 | 부분 수정엔 `boothEnrichmentPatchSchema`. `authorInputSchema.partial()` 금지 |
| PostgREST 실패 | 예외가 아니라 `data: null` → `?? []`가 "0건"으로 위장 | 읽기는 `inChunks`(에러 시 throw), 쓰기는 `wrote()`/`loggedWrite()` |
| `head:true` 카운트 | **없는 테이블에도 에러를 안 낸다** | 존재 확인은 `select().limit(1)` |

**규칙**: 저장소가 준 값을 "비었다"로 해석하기 전에, 그 읽기가 그 필드를 정말 가져오는지 구현에서 확인한다.
이름과 타입은 근거가 아니다. `undefined` 필드를 페이로드에서 빼는 건 저장소가 한다(호출부가 아니라).

## ⚠️ mock 통과 ≠ 검증
`MockRepository`는 인터페이스를 흉내내지 **행동**을 흉내내지 않는다.

| | mock | supabase |
|---|---|---|
| 컬럼 좁힘 | supabase처럼 뺀다 | `BOOTH_LIST_COLS`가 `images`·`long_description` 제외 |
| 실패 | throw | `data: null` — `?? []`가 "0건"으로 위장 |
| `.in()` 길이 상한 | 없음 | 있음(914부스 ≈ 7.3KB, 상한 근처) |
| jsonb vs text[] | 구분 없음 | 구분함 |

- **저장소 변경은 운영 dry-run까지 해야 "됐다"**: `.env`(운영 자격증명)로 `npx next dev`를 띄우고 읽기 전용 경로를 태운다.
  mock 강제: `NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY= SUPABASE_SERVICE_ROLE_KEY= npx next dev`
- mock의 역할은 테스트 픽스처(라우트 통합 테스트)까지다.

## 검증 (변경 후 필수)
```
npx tsc --noEmit
npx vitest run
npx eslint <changed paths>
```
- 모든 커밋/PR은 이유를 `docs/decisions/`에 기록한다. `/why` 스킬은 이 레포에 없고 Roam-ios에만 있다
  (`../Roam-ios/.claude/skills/why/SKILL.md`). 양식이 필요하면 그 파일을 읽는다.
- PR 본문, 커밋 메시지, `docs/decisions/`의 "왜"는 그 방식을 고른 이유(제약, 사실 근거, 고른 안과 버린 안의 단점)를 쓴다.
  Ted의 요청 원문을 따옴표로 옮기거나 "~라고 함"으로 요약해 이유 자리에 두지 않는다. 결정 출처는 "2026-12-13 Ted 결정"처럼 날짜만 적는다.
