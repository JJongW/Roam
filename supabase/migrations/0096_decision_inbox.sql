-- ---------------------------------------------------------------------------
-- 0096: 결정으로 넘어온 것(decision_inbox)
--
-- 결정 기록: docs/decisions/2026-12-09_결정으로-넘어온-것.md
-- 2026-12-08 Ted PRD 인터뷰 12(기획과 결정 위 "결정으로 넘어온 것"), 인터뷰 17(결정으로 넘기기와 닫기):
--  - VOC 의견이나 지표 경고를 사람이 "결정으로 넘기기"로 넘기면 한 줄이 생기고, 어디서 왔는지(출처 종류와 링크)를 남긴다.
--  - Ted(승인자)가 답을 적으면 "정함"으로 닫힌다. "안 함"으로 답해도 닫힌다.
--  - 정한 것은 헤더가 Roam-design docs/decisions 문서로 옮기고 documented_at을 채운다(문서를 쓰는 자동화는 없다).
--
-- 한 줄 = 넘어온 일 하나.
--   source_kind : voc | metric_alert | other
--   source_ref  : 출처 안의 열쇠. voc는 voc_feedback.id, metric_alert는 "<행사 id>:<경고 종류>:<KST 날>", other는 자유
--   source_href : 관리자 안 링크(/admin/voc?id=..., /admin/metrics?fair=...). 서버가 만든다
--   status      : open(열림) | decided(정함) | dropped(안 함)
--   answer      : Ted가 적은 답. 정함이면 꼭 있다
--   documented_*: 헤더가 문서로 옮긴 표시와 그 문서 경로
--
-- 같은 출처를 두 번 넘겨 열린 줄이 둘 생기지 않게 열린 줄에만 unique를 건다. 닫힌 뒤에는 다시 넘길 수 있다.
-- 서비스 롤 전용(정책 없음 = anon 차단, 0091, 0094와 같다). 쓰는 곳: /api/admin/decision-inbox/**, 기획과 결정 화면.
-- 0095까지는 main에 있다. 적용은 손으로 한다(Supabase SQL Editor). 새 표라 기존 데이터를 바꾸지 않는다. 여러 번 돌려도 같은 결과다.
-- ---------------------------------------------------------------------------

create table if not exists decision_inbox (
  id              uuid primary key default gen_random_uuid(),
  title           text not null check (char_length(title) between 1 and 200),
  body            text check (body is null or char_length(body) <= 4000),
  source_kind     text not null check (source_kind in ('voc', 'metric_alert', 'other')),
  source_ref      text check (source_ref is null or char_length(source_ref) <= 200),
  source_href     text check (source_href is null or char_length(source_href) <= 500),
  moved_by        text,
  created_at      timestamptz not null default now(),
  status          text not null default 'open' check (status in ('open', 'decided', 'dropped')),
  answer          text check (answer is null or char_length(answer) <= 4000),
  answered_by     text,
  answered_at     timestamptz,
  documented_at   timestamptz,
  documented_by   text,
  doc_path        text check (doc_path is null or char_length(doc_path) <= 300),
  -- 열린 줄엔 답이 없고, 닫힌 줄엔 닫은 때가 있다. 정함이면 답 글이 있다.
  constraint decision_inbox_answer_state check (
    (status = 'open' and answered_at is null and answer is null)
    or (status = 'dropped' and answered_at is not null)
    or (status = 'decided' and answered_at is not null and answer is not null and char_length(btrim(answer)) > 0)
  ),
  -- 문서로 옮김은 정한 것에만.
  constraint decision_inbox_documented_decided check (documented_at is null or status = 'decided')
);

create index if not exists decision_inbox_recent_idx on decision_inbox (created_at desc);
create unique index if not exists decision_inbox_open_source_uidx
  on decision_inbox (source_kind, source_ref) where status = 'open' and source_ref is not null;

alter table decision_inbox enable row level security;
-- 서비스 롤 전용. 정책이 없으니 방문객 키(anon)로는 읽지도 쓰지도 못한다.
