-- ---------------------------------------------------------------------------
-- 0085: 봇과 워커가 "돌았다"는 기록(heartbeat) — 관리자 자동화 화면
--
-- 결정 기록: docs/decisions/2026-12-07_관리자-개편-2단계-자동화.md
-- 2026-12-07 Ted(PRD 인터뷰 7): 자동화 화면은 봇별 카드(마지막 실행, 상태, 실패, 최근 실행). 지금 봇 상태는 맥의
-- state JSON(~/.roam-*.json)과 로그 파일에만 있어 관리자에서 볼 수 없다. 그래서 돌 때마다 한 줄을 남긴다.
--
-- bot_heartbeat : 한 행 = 봇이나 워커 한 번의 실행(run) 또는 살아 있음 표시(alive).
--   bot         : 봇 열쇠. 맥 launchd 잡(tokki, tokki-poll, owl, beaver, chamsae, sweep, worker, penguin, autotag)과
--                 Vercel Cron(cron:requeue-stale 등). 목록은 src/lib/ops/bots.ts
--   kind        : run(한 번 돈 것) | alive(계속 도는 워커가 10분마다 남기는 표시)
--   ok          : 성공이면 true. 실패면 false이고 error에 첫 줄을 남긴다
--   summary     : 한 줄 요약(선택)
--   error       : 실패 이유 첫 줄(선택, 400자까지). 비밀값은 넣지 않는다
--   host        : 돈 곳(맥 hostname이나 vercel)
--   started_at  : 시작 시각(run만, 선택)
--   finished_at : 끝난 시각
--
-- 쓰는 곳은 worker/heartbeat.ts(맥 워커)와 /api/cron/* 뿐이다. 실패해도 봇은 멈추지 않는다(텔레메트리, loggedWrite).
-- 읽는 곳은 /admin/automation. 하루 약 600행(비버 10분, 토끼 확인 5분, 워커 셋 10분)이라 오래된 행 정리는 나중에 따로 정한다.
-- 서비스 롤 전용(정책 없음 = anon 차단). 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약.
-- 새 표라 기존 데이터를 바꾸지 않는다. 여러 번 돌려도 같은 결과다(if not exists).
-- ---------------------------------------------------------------------------

create table if not exists bot_heartbeat (
  id           text primary key default gen_random_uuid()::text,
  bot          text not null,
  kind         text not null default 'run' check (kind in ('run', 'alive')),
  ok           boolean not null,
  summary      text,
  error        text,
  host         text,
  started_at   timestamptz,
  finished_at  timestamptz not null default now()
);
create index if not exists bot_heartbeat_bot_idx on bot_heartbeat (bot, finished_at desc);
create index if not exists bot_heartbeat_failed_idx on bot_heartbeat (finished_at desc) where not ok;
alter table bot_heartbeat enable row level security;
