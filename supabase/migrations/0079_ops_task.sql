-- ---------------------------------------------------------------------------
-- 0079: 운영 할 일(달력토끼)
--
-- 결정 기록: docs/decisions/2026-12-02_달력토끼-일정과-할-일.md
-- 2026-12-02 Ted: 박람회 일정 알림, 작업 시기, 마감, 새 박람회 알림을 슬랙 #일정(달력토끼)으로.
-- 박람회가 등록되면 박람회 날짜로 D-n 할 일 추천안을 만들고, Ted가 어드민이나 슬랙 스레드 답장으로 고친다.
--
-- 한 행 = 할 일 하나.
--   title          : 할 일 이름. 박람회 이름은 넣지 않는다(화면과 슬랙이 박람회 이름을 앞에 붙인다)
--   due_on         : 마감일(KST 날짜)
--   exhibition_id  : 어느 박람회 일인지(선택). 박람회와 관계없는 할 일은 비운다
--   assignee       : 담당(선택). 자유 글. 지금은 Ted 혼자라 비워 둬도 된다
--   status         : open | done
--   source         : auto(박람회 등록 때 추천 틀) | manual(어드민) | slack(스레드 답장 "+")
--   recipe_key     : auto일 때 추천 틀의 열쇠(예: 'D-30'). 같은 박람회에 같은 추천을 두 번 만들지 않는다
--   slack_ts       : 이 할 일이 실린 추천안 메시지 ts. 스레드 답장을 이 ts로 찾는다
--   slack_no       : 그 메시지 안의 번호("2 12/10"의 2). 마감을 바꿔도 번호는 그대로다
--   done_at/by     : 끝낸 시각과 사람(관리자 이메일 또는 slack:<user id>)
--
-- 서비스 롤 전용(정책 없음 = anon 차단). 쓰는 곳은 맥 launchd 달력토끼, 슬랙 버튼(/api/slack/interactions),
-- 어드민 /admin/tasks뿐이다.
-- 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약. 새 표라 기존 데이터를 바꾸지 않는다.
-- ---------------------------------------------------------------------------

create table if not exists ops_task (
  id             text primary key default gen_random_uuid()::text,
  title          text not null check (length(title) between 1 and 120),
  due_on         date not null,
  exhibition_id  text references exhibition(id) on delete cascade,
  assignee       text check (assignee is null or length(assignee) <= 60),
  status         text not null default 'open' check (status in ('open', 'done')),
  source         text not null check (source in ('auto', 'manual', 'slack')),
  recipe_key     text,
  slack_ts       text,
  slack_no       integer check (slack_no is null or slack_no > 0),
  done_at        timestamptz,
  done_by        text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  -- 끝낸 행엔 언제가 있어야 하고, 열린 행엔 없어야 한다.
  check ((status = 'done') = (done_at is not null)),
  -- 추천 틀 열쇠는 auto에만 있다.
  check ((source = 'auto') = (recipe_key is not null))
);

-- 같은 박람회에 같은 추천은 하나뿐. 워커가 메시지를 보내다 죽어 다시 돌아도 겹치지 않는다.
-- recipe_key가 null인 행(manual, slack)은 서로 다른 값으로 취급돼 걸리지 않는다.
create unique index if not exists ops_task_recipe_uq
  on ops_task (exhibition_id, recipe_key);
-- 시각별 알림: 열린 할 일을 마감순으로.
create index if not exists ops_task_status_due_idx
  on ops_task (status, due_on);
-- 스레드 답장: 메시지 ts로 그 메시지의 할 일을 찾는다.
create index if not exists ops_task_slack_ts_idx
  on ops_task (slack_ts) where slack_ts is not null;

alter table ops_task enable row level security;
