-- ---------------------------------------------------------------------------
-- 0112: 슬랙 봇 공통 기반 — 메시지 ts 표, 보낸 기록, 리포트 스냅샷
--
-- 결정 기록: docs/decisions/2026-12-22_슬랙-봇-공통-기반.md
-- 2026-12-22 Ted 결정(봇 기획서를 지금 봇 위에서 고친다)의 공통 기반 세 표.
--
-- slack_message   : 한 줄 = 봇이 "같은 대상"으로 다루는 메시지 하나. (봇, 종류, 대상 키)가 같으면 새로 보내지 않고
--                   이 줄의 channel, ts로 chat.update를 한다. 대상이 끝나면(closed_at) 다음 변화 때 새 메시지를 만들고 줄을 덮는다.
--   kind          : 코드가 정한다(예: beaver-item, tokki-task, failure). 더할 때 마이그레이션이 필요 없게 목록을 두지 않는다
--   target_key    : 대상 열쇠(예: 할 일 id, 감시 항목 이름, 실패 묶음 열쇠)
--   notify_day    : 마지막으로 알린 KST 날. notify_count는 그날 알린 횟수(같은 건 하루 2회 상한, 같은 실패 묶기에 쓴다)
-- slack_log       : 한 줄 = 봇의 슬랙 보내기 한 번(post, update, thread) 또는 실패(fail). 디버깅용으로 한 곳에 모은다.
--   summary       : 보낸 글 앞부분(200자까지). 전문은 남기지 않는다(전송량, 브랜드 원문이 섞이지 않게)
--   error         : 실패 이유 첫 줄(500자까지). 비밀값은 넣지 않는다
-- report_snapshot : 한 줄 = 봇 하나의 하루 리포트(지표부엉이, 소식참새). 처음 넣은 값을 덮지 않는다(과거 스냅샷 불변).
--   data          : 봇마다 정한 모양(version으로 가른다). /reports/<봇>/<날짜> 페이지가 읽기만 한다
--
-- 쓰는 곳: 맥 워커(worker/*.ts)가 lib/slack/records.ts, lib/reports/snapshot-store.ts로. 실패해도 봇은 멈추지 않는다
--         (슬랙 보내기가 먼저고 기록은 그 뒤, 기록 실패는 로그만).
-- 읽는 곳: /admin/reports(관리자 로그인 뒤). slack_log는 지금 읽는 화면이 없다(디버깅은 SQL Editor).
-- 운영 DB 전송량(12-13, 12-22 한도 초과): 보내기마다 slack_message 한 줄 읽기와 짧은 insert 한두 번이다. 폴링을 늘리지 않는다.
-- slack_log 정리(오래된 줄 지우기)는 쌓이는 양을 본 뒤 따로 정한다(하루 수십 줄 예상).
-- 서비스 롤 전용(정책 없음 = anon 차단, 0085, 0094와 같다). 적용은 손으로 한다(Supabase SQL Editor).
-- 새 표라 기존 데이터를 바꾸지 않는다. 여러 번 돌려도 같은 결과다(if not exists).
-- ---------------------------------------------------------------------------

create table if not exists slack_message (
  bot           text not null check (bot in ('tokki', 'penguin', 'chamsae', 'beaver', 'owl')),
  kind          text not null check (length(kind) between 1 and 40),
  target_key    text not null check (length(target_key) between 1 and 200),
  channel       text not null check (length(channel) between 1 and 40),
  ts            text not null check (length(ts) between 1 and 40),
  notify_day    date,
  notify_count  integer not null default 0 check (notify_count >= 0),
  closed_at     timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (bot, kind, target_key)
);
alter table slack_message enable row level security;

create table if not exists slack_log (
  id          bigint generated always as identity primary key,
  bot         text not null check (bot in ('tokki', 'penguin', 'chamsae', 'beaver', 'owl')),
  action      text not null check (action in ('post', 'update', 'thread', 'fail')),
  ok          boolean not null,
  kind        text check (kind is null or length(kind) <= 40),
  target_key  text check (target_key is null or length(target_key) <= 200),
  channel     text check (channel is null or length(channel) <= 40),
  ts          text check (ts is null or length(ts) <= 40),
  summary     text check (summary is null or length(summary) <= 200),
  error       text check (error is null or length(error) <= 500),
  created_at  timestamptz not null default now()
);
create index if not exists slack_log_bot_idx on slack_log (bot, created_at desc);
create index if not exists slack_log_failed_idx on slack_log (created_at desc) where not ok;
alter table slack_log enable row level security;

create table if not exists report_snapshot (
  bot         text not null check (bot in ('owl', 'chamsae')),
  day         date not null,
  version     integer not null check (version >= 1),
  data        jsonb not null check (octet_length(data::text) <= 1000000),
  created_at  timestamptz not null default now(),
  primary key (bot, day)
);
alter table report_snapshot enable row level security;
