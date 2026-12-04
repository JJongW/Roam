-- ---------------------------------------------------------------------------
-- 0084: 인스타 카드뉴스 편 관리(할 일 > 카드뉴스)
--
-- 결정 기록: docs/decisions/2026-12-03_카드뉴스-편-관리.md
-- 2026-12-03 Ted: 박람회마다 카드뉴스가 몇 편인지, 무엇이 올라갔고 무엇이 남았는지를 대화가 아니라 어드민에서 한눈에.
-- 입력은 거의 0이어야 한다. 상태는 헤더가 고치는 data/card-news/<slug>.json(npm run card-news)과
-- ig:publish --episode가 채우고, Ted는 앱으로 직접 올린 편만 어드민에서 누른다.
--
-- card_news_episode : 한 행 = 박람회 하나의 카드뉴스 한 편.
--   no          : 편 번호(1편, 2편 …). 박람회 안에서 겹치지 않는다
--   status      : planning(기획) | making(만드는 중) | brand_review(브랜드 확인 대기) | ready(준비 끝)
--                 | scheduled(올릴 시각 정함) | posted(올림) | held(보류)
--   slide_count : 장 수
--   planned_at  : 올릴 시각(선택)
--   posted_at   : 올린 시각. 시각을 모르면 비우고 note에 적는다
--   permalink, media_id : 인스타 게시물 주소와 id(ig:publish가 채운다)
--   export_dir  : 내보낸 JPG 폴더 경로(외장 디스크)
--
-- card_news_episode_brand : 한 행 = 그 편에 나오는 브랜드(출전) 하나와 확인 상태.
--   slide_no    : 몇 번째 장에 나오는지(선택)
--   confirm     : not_sent(안 보냄) | sent(보냄, 답 기다림) | confirmed(확인) | revision(고쳐 달라고 함)
--                 | waiting_photo(사진 기다림)
--
-- 서비스 롤 전용(정책 없음 = anon 차단, 0079와 같다). 쓰는 곳은 어드민 /admin/tasks/card-news,
-- npm run card-news --apply, npm run ig:publish --episode뿐이다.
-- 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약. 새 표라 기존 데이터를 바꾸지 않는다.
-- 여러 번 돌려도 같은 결과다(if not exists).
-- ---------------------------------------------------------------------------

create table if not exists card_news_episode (
  id             text primary key default gen_random_uuid()::text,
  exhibition_id  text not null references exhibition(id) on delete cascade,
  no             integer not null check (no > 0),
  title          text not null check (length(title) between 1 and 80),
  status         text not null default 'planning'
                 check (status in ('planning', 'making', 'brand_review', 'ready', 'scheduled', 'posted', 'held')),
  slide_count    integer check (slide_count is null or slide_count between 1 and 20),
  planned_at     timestamptz,
  posted_at      timestamptz,
  permalink      text,
  media_id       text,
  export_dir     text,
  note           text check (note is null or length(note) <= 500),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (exhibition_id, no)
);

create index if not exists card_news_episode_status_idx on card_news_episode (status);

alter table card_news_episode enable row level security;

create table if not exists card_news_episode_brand (
  episode_id      text not null references card_news_episode(id) on delete cascade,
  participant_id  text not null references exhibition_participant(id) on delete cascade,
  slide_no        integer check (slide_no is null or slide_no between 1 and 20),
  confirm         text not null default 'not_sent'
                  check (confirm in ('not_sent', 'sent', 'confirmed', 'revision', 'waiting_photo')),
  note            text check (note is null or length(note) <= 300),
  updated_at      timestamptz not null default now(),
  primary key (episode_id, participant_id)
);

create index if not exists card_news_episode_brand_participant_idx on card_news_episode_brand (participant_id);

alter table card_news_episode_brand enable row level security;
