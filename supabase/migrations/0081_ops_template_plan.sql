-- ---------------------------------------------------------------------------
-- 0081: 할 일 틀 여러 개와 박람회별 제안 → 확정(달력토끼)
--
-- 결정 기록: docs/decisions/2026-12-02_달력토끼-일정과-할-일.md
-- 2026-12-02 Ted: "템플릿을 캘린더랑 일정이 다 있고, 이거를 조정하거나 선택할 수 있게"
--   - 틀(박람회마다 깔리는 할 일 묶음)을 여러 개 두고 어드민에서 고친다. 처음 셋은 아래 seed.
--   - 새 박람회 추천안은 제안(proposed)으로 올라가고, 슬랙이나 어드민에서 틀을 고르고 단계를 넣고 빼고
--     마감을 바꾼 뒤 [고른 것 확정]을 누르면 그때 할 일(open)이 된다.
--
-- 바꾸는 것
--   1) ops_template      : 새 표. 틀 하나 = 이름 + 단계 목록(jsonb).
--   2) ops_fair_plan     : 새 표. 박람회 하나의 제안(고른 틀, 제안/확정, 슬랙 메시지 ts).
--   3) ops_task.status   : 'proposed'를 더한다. 제안 줄은 시각별 알림과 어드민 할 일 목록에 안 실린다.
--   4) ops_task.picked   : 새 칸. 제안 줄을 넣을지(true) 뺄지(false). 확정된 줄은 늘 true.
--   5) 0079로 이미 만든 추천 할 일은 "큰 박람회로 확정된 제안"으로 옮겨 적는다(이미 슬랙에 [다 했어요]가 달려 있다).
--
-- 서비스 롤 전용(정책 없음 = anon 차단). 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약.
-- 코드를 배포하기 전에 적용한다. 적용 전엔 어드민 할 일 화면이 0081을 확인하라고 보이고, 워커는 새 박람회 추천안을 못 만들어 로그만 남긴다.
-- 여러 번 돌려도 같은 결과다(if not exists, on conflict do nothing).
-- ---------------------------------------------------------------------------

-- 1) 틀 ----------------------------------------------------------------------
-- steps: [{ "key": "D-30", "title": "참가 브랜드 인입", "from": "start" | "end", "offset": -30 }, ...]
--   key    : 같은 박람회에 같은 단계를 두 번 만들지 않는 열쇠(ops_task.recipe_key). 이름이나 D-n을 바꿔도 그대로다.
--   from   : start = 박람회 첫날(D-day), end = 마지막 날
--   offset : 기준일에서 며칠(음수면 전)
-- 단계 모양은 앱이 검사한다(lib/tokki/schema.ts opsTemplateSchema). 여기선 배열인지만 본다.
create table if not exists ops_template (
  id          text primary key default gen_random_uuid()::text,
  name        text not null check (length(name) between 1 and 40),
  steps       jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  is_default  boolean not null default false,
  position    integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 기본 틀은 하나뿐(새 박람회 추천안이 처음 고르는 틀).
create unique index if not exists ops_template_default_uq on ops_template ((true)) where is_default;
create unique index if not exists ops_template_name_uq on ops_template (name);

alter table ops_template enable row level security;

-- 처음 셋. 단계와 D-n은 0079 추천 틀(lib/tokki/recipe.ts TOKKI_RECIPE)에서 가져왔다. 근거는 결정 문서 "틀 셋".
-- 코드 쪽 같은 값: lib/tokki/templates.ts TOKKI_SEED_TEMPLATES(테스트가 둘이 같은지 본다).
insert into ops_template (id, name, steps, is_default, position) values
  ('tpl-big', '큰 박람회', '[
    {"key":"D-30","title":"참가 브랜드 인입","from":"start","offset":-30},
    {"key":"D-21","title":"브랜드 연락 시작","from":"start","offset":-21},
    {"key":"D-10","title":"카드뉴스 기획","from":"start","offset":-10},
    {"key":"D-7","title":"배치도 확인과 부스 올리기","from":"start","offset":-7},
    {"key":"D-3","title":"카드뉴스 게시","from":"start","offset":-3},
    {"key":"D-day","title":"현장 점검","from":"start","offset":0},
    {"key":"D+2","title":"회고와 지표","from":"end","offset":2}
  ]'::jsonb, true, 0),
  ('tpl-small', '작은 박람회', '[
    {"key":"D-30","title":"참가 브랜드 인입","from":"start","offset":-30},
    {"key":"D-7","title":"배치도 확인과 부스 올리기","from":"start","offset":-7},
    {"key":"D-3","title":"소개 카드뉴스 1편 게시","from":"start","offset":-3},
    {"key":"D+2","title":"회고와 지표","from":"end","offset":2}
  ]'::jsonb, false, 1),
  ('tpl-map', '지도만', '[
    {"key":"D-30","title":"참가 브랜드 인입","from":"start","offset":-30},
    {"key":"D-7","title":"배치도 확인과 부스 올리기","from":"start","offset":-7}
  ]'::jsonb, false, 2)
on conflict (id) do nothing;

-- 2) 박람회별 제안 --------------------------------------------------------------
--   template_id  : 고른 틀. 틀을 지우면 null(제안과 이미 만든 할 일은 남는다)
--   status       : proposed(고르는 중) | confirmed(확정, 할 일이 open으로 올라감)
--   skipped      : 마감이 이미 지나 만들지 않은 단계 이름(메시지에 "지난 단계 N건은 뺐어요")
--   slack_ts     : 추천안 메시지 ts. null이면 아직 슬랙에 안 올렸다(워커가 다음 회차에 올린다)
--   updated_at   : 제안을 고칠 때마다 바뀐다. 맥 워커가 이 시각이 마지막으로 그린 때보다 뒤면 슬랙 메시지를 다시 그린다
--                  (어드민에서 고른 것이 슬랙 메시지에도 보이게. 서버엔 봇 토큰이 없다)
create table if not exists ops_fair_plan (
  exhibition_id  text primary key references exhibition(id) on delete cascade,
  template_id    text references ops_template(id) on delete set null,
  status         text not null default 'proposed' check (status in ('proposed', 'confirmed')),
  skipped        text[] not null default '{}',
  slack_ts       text,
  confirmed_at   timestamptz,
  confirmed_by   text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check ((status = 'confirmed') = (confirmed_at is not null))
);

alter table ops_fair_plan enable row level security;

-- 3), 4) 할 일에 제안 상태와 넣기/빼기 ------------------------------------------
-- 0079의 status check는 이름 없이 칸에 달려 있어 Postgres가 ops_task_status_check로 이름 붙였다.
alter table ops_task drop constraint if exists ops_task_status_check;
alter table ops_task add constraint ops_task_status_check check (status in ('proposed', 'open', 'done'));
alter table ops_task add column if not exists picked boolean not null default true;
alter table ops_task drop constraint if exists ops_task_picked_check;
-- 뺀(picked=false) 줄은 제안에만 있다. 확정하면 지워진다.
alter table ops_task add constraint ops_task_picked_check check (picked or status = 'proposed');

-- 5) 0079로 이미 만든 추천 할 일 → 큰 박람회로 확정된 제안 ---------------------------
-- 0079는 추천안을 보내는 순간 할 일을 open으로 만들었다. 그 메시지엔 이미 [다 했어요]가 달려 있으니 확정된 것으로 본다.
-- slack_ts는 그 박람회 추천 줄들의 메시지 ts(한 통이라 하나다). 없으면 null로 두어 워커가 확정 목록을 다시 올린다(0079와 같은 동작).
insert into ops_fair_plan (exhibition_id, template_id, status, slack_ts, confirmed_at, confirmed_by, created_at, updated_at)
select exhibition_id, 'tpl-big', 'confirmed', max(slack_ts), min(created_at), 'migration:0081', min(created_at), now()
from ops_task
where source = 'auto' and exhibition_id is not null
group by exhibition_id
on conflict (exhibition_id) do nothing;
