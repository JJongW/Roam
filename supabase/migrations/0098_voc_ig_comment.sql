-- ---------------------------------------------------------------------------
-- 0098: 인스타 댓글 저장(ig_comment)과 VOC 출처 칸
--
-- PRD 인터뷰 9, 16(2026-12-08 Ted): 우리 게시물 댓글을 다 저장하고, AI가 질문이나 불편만 VOC로 올린다.
-- 사람이 다시 골라 올릴 수 있다. VOC로 안 간 댓글은 90일 뒤 지운다(/api/cron/voc-cleanup).
--
-- ig_comment     : 웹훅(/api/instagram/webhook)이 받은 댓글 원문. 우리 계정이 단 댓글은 넣지 않는다.
--                  ai_*  = 맥 워커(worker/voc.ts, claude -p)가 고른 결과. 비어 있으면 아직 안 읽음.
--                  voc_feedback_id = VOC로 올라간 줄. 비어 있으면 VOC 아님(90일 뒤 지움).
-- voc_feedback   : 출처 칸 셋을 더한다.
--                  source_ref = 출처 안의 id(댓글 id 등). 같은 출처, 같은 id는 한 번만(아래 unique).
--                  added_by   = 'ai'(자동으로 옮김) 또는 옮긴 관리자 메일.
--                  author     = 보낸 분 표기(인스타 계정 등). 목록에서는 가린다(lib/voc/view.ts).
--                  원문 길이 상한을 1만 자로 올린다. 앱 안 의견은 그대로 /api/feedback이 2000자로 막는다.
--
-- 원문(text)은 고치지 않는다. 서비스 롤 전용(RLS 켬, 정책 없음).
-- 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약. 0091 다음에 적용한다.
-- 번호: 0096은 #305(결정으로 넘어온 것), 0097은 다른 열린 작업(브랜드 늦은 답장)이 잡고 있어 0098로 둔다.
-- ---------------------------------------------------------------------------

create table if not exists ig_comment (
  comment_id      text primary key,
  media_id        text,
  parent_id       text,
  from_id         text,
  from_username   text,
  text            text not null check (char_length(text) between 1 and 10000),
  received_at     timestamptz not null default now(),
  ai_verdict      text check (ai_verdict in ('voc', 'skip')),
  ai_reason       text check (ai_reason is null or char_length(ai_reason) <= 200),
  ai_checked_at   timestamptz,
  voc_feedback_id uuid references voc_feedback(id) on delete set null,
  picked_by       text
);

-- AI가 아직 안 읽은 댓글(워커가 오래된 것부터 집는다).
create index if not exists ig_comment_unchecked_idx on ig_comment (received_at) where ai_checked_at is null;
-- VOC 아닌 댓글(90일 지우기, 관리자 "VOC로 안 간 댓글").
create index if not exists ig_comment_not_voc_idx on ig_comment (received_at) where voc_feedback_id is null;

alter table ig_comment enable row level security;

alter table voc_feedback add column if not exists source_ref text check (source_ref is null or char_length(source_ref) <= 200);
alter table voc_feedback add column if not exists added_by text check (added_by is null or char_length(added_by) <= 200);
alter table voc_feedback add column if not exists author text check (author is null or char_length(author) <= 200);

create unique index if not exists voc_feedback_source_ref_key on voc_feedback (source, source_ref) where source_ref is not null;

alter table voc_feedback drop constraint if exists voc_feedback_text_check;
alter table voc_feedback add constraint voc_feedback_text_check check (char_length(text) between 1 and 10000);
