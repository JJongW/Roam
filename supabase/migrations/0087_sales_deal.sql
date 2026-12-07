-- 0087 영업 건(수익과 B2B 영업 보드, 2026-12-07 PRD 인터뷰 12 시안 A, 2026-12-08 인터뷰 13에서 고침). 운영에 아직 적용하지 않았다.
-- 매뉴얼(Roam-design docs/content/marketing/ROAM_B2B_MONETIZATION_LEGAL_MANUAL.md) §4-3 일곱 단계를 한 건씩 담는다.
-- 브랜드 연락 보드의 허락(participant_permission)과는 따로다: 돈이 오가는 건만 여기 둔다.
-- 금액은 원 단위 정수(부가세 별도). 받은 돈은 받을 때마다 sales_deal_payment에 한 줄씩 적는다(지어낸 숫자를 화면에 내지 않게, 비면 기록 없음).
--
-- 12-08 고친 것(적용 전이라 파일을 그대로 고친다, docs/decisions/2026-12-08_관리자-개편-영업과-역할.md):
-- - tier: 파일럿(0원, 바터)과 유료를 가른다. 견적 0원과 "아직 안 정함"이 구분되지 않아서다.
-- - stage_entered_at: 단계에 들어온 때. 기한("3일 안에 답이 없으면")을 메모를 고쳐도 흔들리지 않게 센다.
-- - disclosure_checked_at: 대가를 받은 글의 표시 문구를 확인한 때(§5-4, §7-3). 비면 6 제작 게재로 못 넘어간다(코드가 막는다).
-- - lost_reason: 놓친 이유. 다음 제안 때 볼 수 있게.
-- - received_krw, received_on, receipt_note는 뺐다. 선금과 잔금을 따로 받으므로(§3-7) sales_deal_payment로 나눈다.
-- - 티켓, 굿즈 제휴 상품은 Ted가 정하기 전이라 넣지 않는다(미정).
-- 단계 옮김과 되돌리기는 새 칸 없이 change_log(entity sales_deal)에 남긴다.

create table if not exists sales_deal (
  id           uuid primary key default gen_random_uuid(),
  -- 상대: 브랜드(exhibitor)나 주최사. 주최사는 표가 없어 이름만.
  exhibitor_id text references exhibitor(id) on delete set null,
  counterpart  text not null check (char_length(counterpart) between 1 and 200),
  kind         text not null check (kind in ('brand', 'organizer')),
  -- 단가표 상품(§3-3). 자유 글이 아니라 정해진 값.
  product      text not null check (product in ('brand-article', 'sns-extension', 'fair-package', 'organizer-guide')),
  tier         text not null default 'pilot' check (tier in ('pilot', 'paid')),
  exhibition_id text references exhibition(id) on delete set null,
  stage        text not null default 'contact'
               check (stage in ('contact', 'first-talk', 'one-pager', 'terms', 'quote', 'production', 'report')),
  stage_entered_at timestamptz not null default now(),
  status       text not null default 'open' check (status in ('open', 'won', 'lost', 'paused')),
  lost_reason  text check (lost_reason is null or char_length(lost_reason) <= 1000),
  disclosure_checked_at timestamptz,
  quoted_krw   integer check (quoted_krw is null or quoted_krw >= 0),
  next_due_on  date,
  note         text check (note is null or char_length(note) <= 2000),
  created_by   text,
  updated_by   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists sales_deal_stage_idx on sales_deal (status, stage);
create index if not exists sales_deal_exhibitor_idx on sales_deal (exhibitor_id);

-- 받은 돈 한 줄(선금, 잔금, 기타). 원천징수 뒤 실제로 들어온 돈과 받은 날, 원천징수영수증을 받은 날(§7-4).
create table if not exists sales_deal_payment (
  id           uuid primary key default gen_random_uuid(),
  deal_id      uuid not null references sales_deal(id) on delete cascade,
  kind         text not null check (kind in ('advance', 'balance', 'other')),
  amount_krw   integer not null check (amount_krw >= 0),
  received_on  date not null,
  withholding_receipt_on date,
  note         text check (note is null or char_length(note) <= 500),
  created_by   text,
  created_at   timestamptz not null default now()
);

create index if not exists sales_deal_payment_deal_idx on sales_deal_payment (deal_id, received_on);

-- 서비스 롤만 읽고 쓴다(관리자 API). 정책이 없으니 anon과 authenticated는 막힌다(0082와 같은 방식).
alter table sales_deal enable row level security;
alter table sales_deal_payment enable row level security;
