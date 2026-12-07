-- 0087 영업 건(수익과 B2B 영업 보드, 2026-12-07 PRD 인터뷰 12 시안 A). 운영에 아직 적용하지 않는다.
-- 매뉴얼(Roam-design docs/content/marketing/ROAM_B2B_MONETIZATION_LEGAL_MANUAL.md) §4-3 일곱 단계를 한 건씩 담는다.
-- 브랜드 연락 보드의 허락(participant_permission)과는 따로다: 돈이 오가는 건만 여기 둔다.
-- 금액은 원 단위 정수(부가세 별도), 받은 돈과 영수증은 따로 적는다(지어낸 숫자를 화면에 내지 않게, 비면 기록 없음).

create table if not exists sales_deal (
  id           uuid primary key default gen_random_uuid(),
  -- 상대: 브랜드(exhibitor)나 주최사. 둘 다 아니면 이름만.
  exhibitor_id text references exhibitor(id) on delete set null,
  counterpart  text not null check (char_length(counterpart) between 1 and 200),
  kind         text not null check (kind in ('brand', 'organizer')),
  -- 단가표 상품(§3-3). 자유 글이 아니라 정해진 값.
  product      text not null check (product in ('brand-article', 'sns-extension', 'fair-package', 'organizer-guide')),
  exhibition_id text references exhibition(id) on delete set null,
  stage        text not null default 'contact'
               check (stage in ('contact', 'first-talk', 'one-pager', 'terms', 'quote', 'production', 'report')),
  status       text not null default 'open' check (status in ('open', 'won', 'lost', 'paused')),
  quoted_krw   integer check (quoted_krw is null or quoted_krw >= 0),
  -- 받은 돈(원천징수 뒤 입금액)과 증빙. 받기 전에는 비운다.
  received_krw integer check (received_krw is null or received_krw >= 0),
  received_on  date,
  receipt_note text check (receipt_note is null or char_length(receipt_note) <= 1000),
  next_due_on  date,
  note         text check (note is null or char_length(note) <= 2000),
  created_by   text,
  updated_by   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists sales_deal_stage_idx on sales_deal (status, stage);

-- 서비스 롤만 읽고 쓴다(관리자 API). 앱 사용자에게 열지 않는다.
alter table sales_deal enable row level security;
