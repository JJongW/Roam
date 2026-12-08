-- ---------------------------------------------------------------------------
-- 0098: VOC 브랜드 답장, 방문객 메일, 인스타 DM 붙여 넣기, 빼기
--
-- PRD 인터뷰 9, 16(2026-12-08 Ted):
--  - 브랜드 답장의 서비스 얘기(칭찬, 불편)는 AI가 바로 VOC로 복사한다. 잘못 옮긴 건 사람이 VOC에서 뺀다.
--    허락과 사진 얘기는 브랜드 연락에만 둔다. → penguin_inbound에 VOC 확인 칸
--  - 방문객 메일은 자동으로 VOC로. 보낸 주소가 브랜드 연락 표에 있는지로 먼저 가르고, 모르면 AI가 가른다.
--    → voc_mail: 현황판 연락처에 없는 메일(우편펭귄이 Aside의 [새 연락]에서 받는다). VOC로 안 간 줄은 90일 뒤 지운다.
--  - 인스타 DM은 사람이 붙여 넣는다(출처 "인스타 DM", 붙여 넣은 사람). → source 'instagram_dm'
--  - AI 주제 붙이기(인터뷰 9): topic_checked_at. 다음 PR(주제 묶음)이 쓴다. 번호를 아끼려고 여기 같이 둔다.
--
-- voc_feedback  : source에 'instagram_dm', 'brand_reply'를 더한다. 빼기는 지우지 않고 removed_at, removed_by를 남긴다.
-- 원문은 고치지 않는다. 서비스 롤 전용(RLS 켬, 정책 없음).
-- 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약. 0097 다음에 적용한다.
-- ---------------------------------------------------------------------------

alter table voc_feedback drop constraint if exists voc_feedback_source_check;
alter table voc_feedback add constraint voc_feedback_source_check
  check (source in ('app', 'instagram', 'instagram_dm', 'survey', 'appstore', 'mail', 'brand_reply'));

alter table voc_feedback add column if not exists removed_at timestamptz;
-- AI 주제 붙이기(인터뷰 9 "AI 주제 붙이기는 빈칸 채우기라 자동")를 읽은 때. 주제는 기존 tags 칸에 넣는다(비었을 때만).
alter table voc_feedback add column if not exists topic_checked_at timestamptz;
alter table voc_feedback add column if not exists removed_by text check (removed_by is null or char_length(removed_by) <= 200);

-- 브랜드 답장(우편펭귄 받은 글)을 VOC로 볼지 AI가 읽었나. 비어 있으면 아직 안 읽음.
alter table penguin_inbound add column if not exists voc_checked_at timestamptz;
alter table penguin_inbound add column if not exists voc_verdict text check (voc_verdict in ('service', 'other'));
create index if not exists penguin_inbound_voc_unchecked_idx on penguin_inbound (created_at) where voc_checked_at is null;

create table if not exists voc_mail (
  id              uuid primary key default gen_random_uuid(),
  received_at     timestamptz not null default now(),
  sender          text not null check (char_length(sender) <= 320),
  subject         text check (subject is null or char_length(subject) <= 500),
  body            text not null check (char_length(body) between 1 and 20000),
  -- Aside가 올린 슬랙 글. 같은 글을 두 번 넣지 않는다.
  channel         text not null,
  ts              text not null,
  ai_verdict      text check (ai_verdict in ('visitor', 'brand', 'other')),
  ai_checked_at   timestamptz,
  voc_feedback_id uuid references voc_feedback(id) on delete set null,
  unique (channel, ts)
);

create index if not exists voc_mail_unchecked_idx on voc_mail (received_at) where ai_checked_at is null;
create index if not exists voc_mail_not_voc_idx on voc_mail (received_at) where voc_feedback_id is null;

alter table voc_mail enable row level security;
