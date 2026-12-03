-- ---------------------------------------------------------------------------
-- 0083: 취향 태그 데이터(태그 데이터베이스, 브랜드 태그, 사진 태그, 후보, 검토 기록) — Ted 적용
--
-- 기획: Roam-design docs/product/2026-12-02_취향-태그-시스템-PRD.md(3, 4, 4-1, 7, 11절)
-- 결정 기록: docs/decisions/2026-12-02_취향-태그-데이터.md
--
-- taxonomy_tag   : Roam-design taxonomy/(what.json, form/*.json)의 사본. 원천은 Roam-design이고 여기서 손으로 고치지 않는다.
--                  scripts/taxonomy-load.ts가 넣는다(기본 드라이런). 태그는 지우지 않고 deprecated_by로 옮긴다.
--                  뿌리 깊이는 1이고(#73 그대로), selectable=false는 나무에는 있지만 붙일 수 없는 태그다(12-03 헤더 결정).
-- brand_tag      : 브랜드(exhibitor) 하나에 붙은 태그. 자동 태깅(auto)이 내거나 사람이 고른다(human).
--                  source = 처음 낸 쪽, verdict/reviewed_* = 사람이 본 결과. "아님"은 지우지 않고 verdict=wrong으로 남긴다.
--                  다른 태그로 바꾸면(replaced) 그 줄의 replacement_tag_id가 실제로 붙는 태그다(줄을 새로 만들지 않는다 —
--                  검토 화면 B안의 칩을 다시 눌러 되돌릴 때 따로 지울 줄이 남지 않게).
-- asset_tag      : 허락받은 사진 한 장에 붙은 태그. asset_id = 사진 주소(brand_profile_field photos의 값, 내용 해시 열쇠).
-- tag_candidate  : 자동 태깅이 데이터베이스에 없는 태그를 낸 것. 넣기(accepted)는 Roam-design taxonomy에 더하라는 결정이고,
--                  합치기(merged)는 기존 태그로 잇는다(merged_into).
-- tag_review_log : 검토 기록(덧붙이기만). Ted와 동업자가 둘 다 검토하므로 누가(actor) 무엇을 골랐는지 매번 남긴다.
--                  자동 태그를 사람이 고친 비율(PRD 8절)을 여기서 잰다.
--
-- 서비스 롤 전용(RLS 켜고 정책 없음 = anon과 authenticated 차단, 0082와 같은 방식). 쓰는 곳은 어드민 API와 맥 워커뿐이다.
-- 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약. 새 표만 만들어 기존 데이터를 바꾸지 않는다. 여러 번 돌려도 같다.
-- ---------------------------------------------------------------------------

create table if not exists taxonomy_tag (
  id             text primary key,
  axis           text not null check (axis in ('what', 'form')),
  facet          text check (facet in ('style', 'material', 'color', 'motif', 'technique', 'mood')),
  parent_id      text references taxonomy_tag(id) on delete restrict deferrable initially deferred,
  name_ko        text,
  name_en        text,
  synonyms_ko    jsonb not null default '[]'::jsonb check (jsonb_typeof(synonyms_ko) = 'array'),
  source         text not null check (source in ('google', 'aat', 'roam')),
  source_id      text,
  -- 뿌리 1, 자식은 부모 + 1(불러오기가 검사한다).
  depth          integer not null check (depth >= 1),
  -- false면 붙일 수 없다(AAT 계층 뿌리, <...> 안내 용어). 검색과 바꾸기, 자동 태깅 메뉴에서 뺀다.
  selectable     boolean not null default true,
  -- 대체 태그. FK를 두지 않는다 — 불러오기가 깊이 순으로 나눠 넣어서 더 깊은 대체 태그가 아직 없을 수 있다.
  -- 대상이 있는지는 불러오기(lib/tags/taxonomy-file.ts)가 검사한다.
  deprecated_by  text,
  version        text not null,
  -- 이름 찾기용(대표 이름, 영어 이름, 동의어를 소문자로 이은 글). PostgREST ilike 한 번으로 찾는다.
  search_text    text generated always as (
                   lower(coalesce(name_ko, '') || ' ' || coalesce(name_en, '') || ' ' || synonyms_ko::text)
                 ) stored,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  -- 갈래는 B축(어떻게 생겼나)에만 있다.
  check (axis = 'form' or facet is null),
  check (deprecated_by is null or deprecated_by <> id)
);

create index if not exists taxonomy_tag_parent_idx on taxonomy_tag (parent_id);
create index if not exists taxonomy_tag_axis_facet_idx on taxonomy_tag (axis, facet, depth);

create table if not exists brand_tag (
  id                  text primary key default gen_random_uuid()::text,
  exhibitor_id        text not null references exhibitor(id) on delete cascade,
  tag_id              text not null references taxonomy_tag(id) on delete restrict,
  -- 자동 태깅의 확신(0~1). 사람이 고른 태그는 비운다.
  confidence          real check (confidence is null or (confidence >= 0 and confidence <= 1)),
  -- 근거 목록: [{"kind":"quote","text":"소개 인용 구절"} | {"kind":"photo","assetId":"사진 주소"}
  --            | {"kind":"organizer_category","value":"주최 측 분류 이름"}]
  -- 주최 측 분류 근거는 자동 태깅이 글과 사진에서 "무엇" 태그를 못 찾았을 때만 붙고 확신은 0.5 이하다(사람 검토로 간다).
  evidence            jsonb not null default '[]'::jsonb
                      check (jsonb_typeof(evidence) = 'array')
                      check (not jsonb_path_exists(evidence, '$[*] ? (!exists(@.kind) || !(@.kind == "quote" || @.kind == "photo" || @.kind == "organizer_category"))')),
  source              text not null check (source in ('auto', 'human')),
  verdict             text not null default 'pending'
                      check (verdict in ('pending', 'correct', 'wrong', 'replaced')),
  -- verdict=replaced일 때 사람이 대신 고른 태그. 이 줄이 실제로 붙는 태그는 이것이다.
  replacement_tag_id  text references taxonomy_tag(id) on delete restrict,
  reviewed_at         timestamptz,
  -- 검토한 관리자(어드민 쿠키 이메일). Ted와 동업자 둘 다 검토한다.
  reviewed_by         text,
  taxonomy_version    text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (exhibitor_id, tag_id),
  -- 근거 없는 자동 태그는 저장하지 않는다(PRD 10절 "지어내기").
  check (source = 'human' or jsonb_array_length(evidence) > 0),
  check ((verdict = 'replaced') = (replacement_tag_id is not null)),
  check ((verdict = 'pending') = (reviewed_at is null)),
  check (replacement_tag_id is null or replacement_tag_id <> tag_id)
);

create index if not exists brand_tag_exhibitor_idx on brand_tag (exhibitor_id, verdict);
create index if not exists brand_tag_pending_idx on brand_tag (verdict, confidence) where verdict = 'pending';
create index if not exists brand_tag_tag_idx on brand_tag (tag_id);

create table if not exists asset_tag (
  id                  text primary key default gen_random_uuid()::text,
  exhibitor_id        text not null references exhibitor(id) on delete cascade,
  asset_id            text not null,
  tag_id              text not null references taxonomy_tag(id) on delete restrict,
  confidence          real check (confidence is null or (confidence >= 0 and confidence <= 1)),
  -- 사진 태그 근거는 인용 구절이나 사진만.
  evidence            jsonb not null default '[]'::jsonb
                      check (jsonb_typeof(evidence) = 'array')
                      check (not jsonb_path_exists(evidence, '$[*] ? (!exists(@.kind) || !(@.kind == "quote" || @.kind == "photo"))')),
  source              text not null check (source in ('auto', 'human')),
  verdict             text not null default 'pending'
                      check (verdict in ('pending', 'correct', 'wrong', 'replaced')),
  replacement_tag_id  text references taxonomy_tag(id) on delete restrict,
  reviewed_at         timestamptz,
  reviewed_by         text,
  taxonomy_version    text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (asset_id, tag_id),
  check ((verdict = 'replaced') = (replacement_tag_id is not null)),
  check ((verdict = 'pending') = (reviewed_at is null)),
  check (replacement_tag_id is null or replacement_tag_id <> tag_id)
);

create index if not exists asset_tag_exhibitor_idx on asset_tag (exhibitor_id, verdict);
create index if not exists asset_tag_tag_idx on asset_tag (tag_id);

create table if not exists tag_candidate (
  id             text primary key default gen_random_uuid()::text,
  -- 자동 태깅이 낸 이름(한글).
  label          text not null check (length(label) between 1 and 80),
  axis           text check (axis in ('what', 'form')),
  facet          text check (facet in ('style', 'material', 'color', 'motif', 'technique', 'mood')),
  -- 자동 태깅이 짐작한 부모 태그(있으면).
  parent_id      text references taxonomy_tag(id) on delete set null,
  -- 어느 브랜드나 사진을 보다 나왔는지. 합치기를 고르면 이 브랜드나 사진에 합친 태그를 붙인다.
  exhibitor_id   text references exhibitor(id) on delete cascade,
  asset_id       text,
  confidence     real check (confidence is null or (confidence >= 0 and confidence <= 1)),
  evidence       jsonb not null default '[]'::jsonb
                 check (jsonb_typeof(evidence) = 'array')
                 check (not jsonb_path_exists(evidence, '$[*] ? (!exists(@.kind) || !(@.kind == "quote" || @.kind == "photo"))')),
  status         text not null default 'pending'
                 check (status in ('pending', 'accepted', 'rejected', 'merged')),
  merged_into    text references taxonomy_tag(id) on delete restrict,
  resolved_at    timestamptz,
  resolved_by    text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check ((status = 'merged') = (merged_into is not null)),
  check ((status = 'pending') = (resolved_at is null)),
  check (asset_id is null or exhibitor_id is not null)
);

create index if not exists tag_candidate_status_idx on tag_candidate (status, created_at);
create index if not exists tag_candidate_exhibitor_idx on tag_candidate (exhibitor_id) where exhibitor_id is not null;

create table if not exists tag_review_log (
  id                  text primary key default gen_random_uuid()::text,
  target_kind         text not null check (target_kind in ('brand_tag', 'asset_tag', 'tag_candidate')),
  target_id           text not null,
  exhibitor_id        text,
  -- 검토 대상 태그(후보면 null).
  tag_id              text,
  -- brand_tag, asset_tag: correct | wrong | replaced | reset(다시 눌러 처음으로). tag_candidate: accepted | rejected | merged
  verdict             text not null
                      check (verdict in ('correct', 'wrong', 'replaced', 'reset', 'accepted', 'rejected', 'merged')),
  -- replaced면 대신 고른 태그, merged면 합친 태그.
  replacement_tag_id  text,
  -- 고치기 전 상태(자동 태깅 품질을 잴 때 쓴다).
  prior_verdict       text,
  prior_source        text,
  prior_confidence    real,
  actor               text,
  created_at          timestamptz not null default now()
);

create index if not exists tag_review_log_created_idx on tag_review_log (created_at desc);
create index if not exists tag_review_log_target_idx on tag_review_log (target_kind, target_id, created_at desc);

alter table taxonomy_tag enable row level security;
alter table brand_tag enable row level security;
alter table asset_tag enable row level security;
alter table tag_candidate enable row level security;
alter table tag_review_log enable row level security;
