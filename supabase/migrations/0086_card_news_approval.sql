-- ---------------------------------------------------------------------------
-- 0086: 카드뉴스 게시 승인 기록(관리자 > 콘텐츠, 2026-12-07 PRD 인터뷰 10)
--
-- 결정 기록: docs/decisions/2026-12-07_관리자-개편-4단계-콘텐츠.md
-- 번호: main은 0084까지, 0085는 관리자 개편 2단계(bot_heartbeat, PR #280)가 쓴다.
--
-- card_news_preview : 한 행 = 편 하나의 승인용 미리보기(카드 장 이미지 주소와 캡션 전문).
--   승인 버튼은 이 장들과 캡션을 끝까지 본 뒤에만 켜진다. 지금은 쓰는 곳이 없다(결정 문서 "제안":
--   ig:publish --check --episode가 올린 장 주소와 캡션을 남기는 길). 행이 없으면 화면은 "미리보기 기록 없음"이다.
--   prepared_at : 미리보기를 만든 시각. 승인은 이 시각을 같이 남겨, 그 뒤 바뀐 미리보기는 다시 승인한다.
--
-- card_news_approval : 한 행 = 승인 한 번(덧붙이기만 한다. 고치거나 지우지 않는다).
--   approved_by : 승인한 관리자(메일)
--   approved_at : 누른 시각
--   planned_at  : 승인한 게시 시각(편의 planned_at을 그대로 적는다)
--   slide_count, caption_sha256, preview_prepared_at : 무엇을 보고 승인했는지
--   (episode_id, planned_at, preview_prepared_at)은 한 번만 남는다. 두 번 눌러도, 동시에 보내도 한 줄이다.
--   실제 게시는 지금처럼 npm run ig:publish가 한다. 이 표는 게시하지 않는다.
--
-- 서비스 롤 전용(정책 없음 = anon 차단, 0084와 같다). 적용은 손으로 한다(Supabase SQL Editor).
-- 새 표라 기존 데이터를 바꾸지 않는다. 여러 번 돌려도 같은 결과다(if not exists).
-- ---------------------------------------------------------------------------

create table if not exists card_news_preview (
  episode_id   text primary key references card_news_episode(id) on delete cascade,
  slide_urls   text[] not null check (cardinality(slide_urls) between 1 and 20),
  caption      text not null check (length(caption) between 1 and 2200),
  prepared_by  text,
  prepared_at  timestamptz not null default now()
);

alter table card_news_preview enable row level security;

create table if not exists card_news_approval (
  id                   text primary key default gen_random_uuid()::text,
  episode_id           text not null references card_news_episode(id) on delete cascade,
  approved_by          text not null check (length(approved_by) between 1 and 200),
  approved_at          timestamptz not null default now(),
  planned_at           timestamptz not null,
  slide_count          integer not null check (slide_count between 1 and 20),
  caption_sha256       text not null check (caption_sha256 ~ '^[0-9a-f]{64}$'),
  preview_prepared_at  timestamptz not null,
  unique (episode_id, planned_at, preview_prepared_at)
);

create index if not exists card_news_approval_episode_idx on card_news_approval (episode_id, approved_at desc);

alter table card_news_approval enable row level security;
