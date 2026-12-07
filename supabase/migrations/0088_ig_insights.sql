-- ---------------------------------------------------------------------------
-- 0088: 인스타 성과 수집(지표 > 인스타, 콘텐츠 > 게시된 회차 성과, 지표부엉이)
--
-- 결정 기록: docs/decisions/2026-12-08_인스타-성과-수집.md
-- 2026-12-07 Ted PRD 인터뷰 8: 인스타 성과는 둘 다. 게시물마다 행사 회차를 붙여 행사 화면과 인스타 탭 양쪽에서 본다.
-- 멈춘 수집(Roam-design tools/ig-insights.mjs, 10-21이 마지막)을 Vercel Cron(/api/cron/ig-insights)으로 다시 돌린다.
--
-- ig_account_daily : 한 행 = 계정 숫자 하루치(KST 날짜). 같은 날 다시 읽으면 덮는다.
-- ig_media_snapshot: 한 행 = 게시물 하나를 한 번 읽은 숫자. 읽을 때마다 쌓는다(24시간 값, 7일 값을 고르려고).
--   age_hours     : 읽은 때 게시 뒤 몇 시간이었나
--   지표 칸       : Instagram API /{media-id}/insights 이름 그대로. 릴스는 profile_visits, follows를 주지 않아 비어 있다
--   insights_error: 그 게시물 지표만 읽지 못했을 때 이유(토큰은 주소에 싣지 않아 섞이지 않는다)
--
-- card_news_episode.media_id(0084)는 이미 있다. 한 게시물이 두 편에 붙지 않게 unique만 더한다(운영 0행).
--
-- 서비스 롤 전용(정책 없음 = anon 차단, 0084와 같다). 쓰는 곳: Vercel Cron ig-insights, npm run ig:insights-backfill.
-- 적용은 손으로 한다(Supabase SQL Editor). 새 표라 기존 데이터를 바꾸지 않는다. 여러 번 돌려도 같은 결과다.
-- ---------------------------------------------------------------------------

create table if not exists ig_account_daily (
  day          date primary key,
  followers    integer not null check (followers >= 0),
  media_count  integer check (media_count is null or media_count >= 0),
  fetched_at   timestamptz not null
);

alter table ig_account_daily enable row level security;

create table if not exists ig_media_snapshot (
  media_id            text not null,
  fetched_at          timestamptz not null,
  posted_at           timestamptz not null,
  media_type          text,
  permalink           text,
  caption_head        text check (caption_head is null or length(caption_head) <= 120),
  age_hours           integer not null check (age_hours >= 0),
  reach               integer,
  views               integer,
  saved               integer,
  shares              integer,
  likes               integer,
  comments            integer,
  total_interactions  integer,
  profile_visits      integer,
  follows             integer,
  insights_error      text check (insights_error is null or length(insights_error) <= 300),
  primary key (media_id, fetched_at)
);

create index if not exists ig_media_snapshot_posted_idx on ig_media_snapshot (posted_at desc);
create index if not exists ig_media_snapshot_fetched_idx on ig_media_snapshot (fetched_at desc);

alter table ig_media_snapshot enable row level security;

create unique index if not exists card_news_episode_media_id_key on card_news_episode (media_id) where media_id is not null;
