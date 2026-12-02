-- ---------------------------------------------------------------------------
-- 0080: 우편펭귄 대화(슬랙 #연락) — Ted 적용
--
-- 결정 기록: docs/decisions/2026-12-02_우편펭귄-대화.md
-- 2026-12-02 Ted: 우편펭귄은 #연락에서 Ted와 동업자가 말을 주고받는 봇이다. 슬랙 Events API로 받아
-- Vercel(/api/slack/events)이 바로 답한다. 메일과 인스타 DM은 Aside가 읽고 보낸다.
--
-- 표 넷. 모두 서비스 롤 전용(정책 없음 = anon 차단). 쓰는 곳은 /api/slack/events, /api/slack/interactions,
-- /api/cron/penguin-morning뿐이다. 연락 상태와 기록 자체는 여기 두지 않고 현황판 저장소
-- (brand_outreach_log, participant_permission, 옛 brand_contact_log)에 기존 함수로 쓴다.
--
-- slack_event_seen : 처리한 슬랙 event_id. 같은 이벤트를 두 번 처리하지 않게 먼저 넣어 선점한다(0058과 같은 방식).
--                    서버리스 인스턴스가 여럿이라 메모리로는 못 막는다.
-- penguin_list     : 펭귄이 올린 번호 목록. "2 초안"의 2가 어느 출전인지 찾는다. 목록을 다시 셀 때 번호가
--                    밀리지 않게 올린 그대로 남긴다. items = [{no, participantId, exhibitionId, name, exhibitionName}]
-- penguin_draft    : 답장 초안 한 벌. 초안 스레드(channel, thread_ts)에 붙는다.
--                    status: draft(검토 중) | handed(Aside에 넘김) | sent(Aside가 보냄) | discarded(버림)
-- penguin_inbound  : Aside가 올린 새 연락 원문. 초안 프롬프트에 받은 글로 들어간다.
--                    현황판 기록에는 앞부분 요지만 남고 원문은 여기만 있다.
--
-- 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약. 새 표라 기존 데이터를 바꾸지 않는다.
-- ---------------------------------------------------------------------------

create table if not exists slack_event_seen (
  event_id    text primary key,
  app         text not null,
  created_at  timestamptz not null default now()
);
alter table slack_event_seen enable row level security;

create table if not exists penguin_list (
  id          text primary key default gen_random_uuid()::text,
  channel     text not null,
  ts          text not null,
  items       jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists penguin_list_channel_idx on penguin_list (channel, created_at desc);
alter table penguin_list enable row level security;

create table if not exists penguin_draft (
  id              text primary key default gen_random_uuid()::text,
  channel         text not null,
  thread_ts       text not null,
  list_no         integer,
  participant_id  text not null,
  exhibition_id   text not null,
  brand           text not null,
  kind            text not null check (kind in ('email', 'instagram')),
  recipient       text not null,
  subject         text,
  body            text not null,
  warnings        jsonb not null default '[]'::jsonb,
  status          text not null default 'draft' check (status in ('draft', 'handed', 'sent', 'discarded')),
  message_ts      text,
  created_by      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists penguin_draft_thread_idx on penguin_draft (channel, thread_ts, created_at desc);
alter table penguin_draft enable row level security;

create table if not exists penguin_inbound (
  id              text primary key default gen_random_uuid()::text,
  participant_id  text not null,
  exhibition_id   text not null,
  kind            text not null check (kind in ('email', 'instagram')),
  sender          text not null,
  subject         text,
  body            text not null,
  channel         text not null,
  ts              text not null,
  created_at      timestamptz not null default now(),
  unique (channel, ts)
);
create index if not exists penguin_inbound_participant_idx on penguin_inbound (participant_id, created_at desc);
alter table penguin_inbound enable row level security;
