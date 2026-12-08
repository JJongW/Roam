-- ---------------------------------------------------------------------------
-- 0093: 관리자 개발 진행(2026-12-08 PRD 인터뷰 15, 시안 B)
--
-- 결정 기록: docs/decisions/2026-12-08_관리자-개발-진행.md
-- 화면 /admin/dev-progress는 GitHub를 읽기만 한다. 여기 담는 것은 GitHub에 없는 세 가지뿐이다.
--
-- 1) bot_heartbeat.commit_sha : 맥 워커가 돌 때의 자기 커밋(Roam-worker 실행본 HEAD).
--    화면은 이 커밋과 Roam main 사이에 worker/가 바뀐 머지가 있을 때만 "실행본 뒤처짐"(노란 줄)을 띄운다.
--    갱신 버튼은 없다(Roam-worker 갱신은 여전히 Ted에게 묻는다).
-- 2) dev_item_deferral : PRD 항목 표에서 Ted가 "미룸"을 누른 항목. 줄이 있으면 회색, 지우면 다시 빨간 줄.
--    item_key는 Plan "PRD 항목별 진행" 표 항목 글의 열쇠(lib/admin/dev-progress.ts itemKey)다.
-- 3) testflight_build : 소식참새가 맥에서 App Store Connect로 읽은 TestFlight 빌드. 참새는 DB 비밀값을 받지 않아서
--    상시 워커가 참새 상태 파일을 읽어 대신 넣는다(worker/chamsae-proxy.ts, 0085와 같은 방식). 최대 하루 늦다.
--
-- 0092는 다른 PR(feat/episode-check-log, card_news_check)이 잡아 두어 건너뛴다.
-- 서비스 롤 전용(정책 없음 = anon 차단). 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약.
-- 기존 데이터를 바꾸지 않는다. 여러 번 돌려도 같은 결과다(if not exists).
-- 적용 순서: 이 파일을 먼저 적용한 뒤 Roam-worker 실행본을 갱신한다. 순서가 바뀌어도 워커는 commit_sha 없이 다시 써서 멈추지 않는다.
-- ---------------------------------------------------------------------------

alter table bot_heartbeat add column if not exists commit_sha text
  check (commit_sha is null or commit_sha ~ '^[0-9a-f]{7,40}$');

create table if not exists dev_item_deferral (
  item_key    text primary key check (char_length(item_key) between 1 and 200),
  label       text check (label is null or char_length(label) <= 500),
  deferred_by text,
  deferred_at timestamptz not null default now()
);
alter table dev_item_deferral enable row level security;

create table if not exists testflight_build (
  -- App Store Connect 빌드 id
  id          text primary key,
  build       text not null,
  version     text,
  uploaded_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  host        text
);
create index if not exists testflight_build_uploaded_idx on testflight_build (uploaded_at desc);
alter table testflight_build enable row level security;
