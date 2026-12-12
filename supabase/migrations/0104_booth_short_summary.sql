-- ---------------------------------------------------------------------------
-- 0104: booth_short_summary — 부스를 눌렀을 때 보이는 짧은 요약(한두 줄)과 태그 한 줄
--
-- 2026-12-11 Ted 결정 16번(Roam-design docs/product/2026-12-11_iOS-수정-묶음.md):
--   브랜드 소개글이 있으면 한두 줄로 줄인 요약을 미리 만들어 보여 주고, 없으면 분류 태그 한 줄을 보여 준다.
--   요약은 자동으로 만들되 /admin/enrichment(요약 보기)에서 보고, 고치고, 숨긴다. 규칙 검사에 걸리면 태그 한 줄.
-- 결정 기록: docs/decisions/2026-12-12_부스-짧은-요약.md
--
-- 왜 booth_enrichment.summary가 아니라 새 표인가:
--   booth_enrichment.summary는 이미 "저작 요약"(공개 자료를 정리한 긴 글)이다. 부스 화면 소개의 물러서기(lib/brands/intro.ts
--   pickBoothIntro 2순위)와 iOS 소개 인용(BoothAbout.swift)이 그 칸을 읽고, 초안기(needsDraft)가 그 칸이 비었는지로 대상을 고른다.
--   짧은 요약을 거기 넣으면 소개가 한 줄로 줄고 초안기 대상이 바뀐다. booth_enrichment 줄을 새로 만들면 booth.enrichment가 생겨
--   피드와 인입이 다르게 읽는다. 그래서 부스당 한 줄짜리 표를 따로 둔다.
--
-- 칸
--   text         요약 글. 빈 글이면 요약 없음(태그 한 줄로 물러선다)
--   origin       auto = 스크립트가 만든 것, edited = 사람이 어드민에서 고친 것(스크립트가 덮지 않는다)
--   hidden       사람이 숨김. 숨기면 요약 대신 태그 한 줄
--   tag_line     스크립트가 미리 만든 태그 한 줄(사람이 확인한 취향 태그, 없으면 분류 이름). 비면 API가 분류 이름으로 만든다
--   issues       만들 때 걸린 규칙 검사(문장 목록). 비어 있지 않으면 API는 요약 대신 태그 한 줄을 낸다
--   input_source 요약 재료: brand_sent | brand | summary | original (lib/brands/intro.ts BoothIntroSource와 같은 값)
--   input_hash   재료 글의 지문. 소개가 바뀌면 스크립트가 다시 만든다
--
-- 쓰기는 서비스 롤만(스크립트 --apply와 어드민 API). 읽기는 공개(부스 목록, 상세 API).
-- 적용은 손으로 한다(Supabase SQL Editor). 0104 전에도 앱은 깨지지 않는다: 표가 없으면 API는 분류 이름으로 태그 한 줄을 낸다.
-- ---------------------------------------------------------------------------

create table if not exists booth_short_summary (
  booth_id      text primary key references booth(id) on delete cascade,
  text          text not null default '',
  origin        text not null default 'auto' check (origin in ('auto', 'edited')),
  hidden        boolean not null default false,
  tag_line      text,
  issues        jsonb not null default '[]'::jsonb,
  input_source  text check (input_source in ('brand_sent', 'brand', 'summary', 'original')),
  input_hash    text,
  generated_at  timestamptz,
  updated_at    timestamptz not null default now(),
  updated_by    text
);

alter table booth_short_summary enable row level security;

drop policy if exists "public read booth_short_summary" on booth_short_summary;
create policy "public read booth_short_summary" on booth_short_summary for select using (true);
