-- ---------------------------------------------------------------------------
-- 0102: 관람 안내(운영 시간, 입장료) — exhibition.visitor_info
--
-- 2026-12-10 Ted: "아직도 이거 제대로 안 받아오면 어떡하냐". iOS 로미에게 "몇 시까지 해요?"를 물으면
-- 서버에 운영 시간 데이터가 없어 답을 못 했다(Roam-ios Features/Romi/MAP.md, Figma UI 7-09).
-- 결정 기록: docs/decisions/2026-12-10_관람-안내-데이터.md
--
-- 모양(visitor-info.v1, 검사는 앱 lib/exhibition/visitor-info.ts 한 곳):
--   { "timezone": "Asia/Seoul",
--     "days": [{ "date": "2026-12-17", "open": "10:00", "close": "18:00", "lastEntry": null, "closed": false }],
--     "admission": "현장 15,000원이에요." | null,
--     "notes": null,
--     "sources": [{ "url": "https://...", "label": "공식 안내" }],
--     "checkedAt": "2026-12-10" }
-- null = 확인한 게 없음(로미는 모른다고 답한다). days에 없는 날 = 모름(휴관 아님).
--
-- 왜 표가 아니라 칸인가: 행사 하나에 관람 안내 하나이고, 박람회 상세 API가 이미 select("*")로 exhibition을
-- 읽어 칸 하나면 상세와 목록에 바로 실린다. 날짜별로 따로 묻는 쿼리가 없다.
--
-- 적용은 손으로 한다(Supabase SQL Editor). 칸만 더해 기존 데이터는 바뀌지 않는다.
-- 적용 전에도 앱은 깨지지 않는다(칸이 없으면 visitorInfo 키가 없고, 저장은 503 "0102 적용 전").
-- ---------------------------------------------------------------------------

alter table exhibition
  add column if not exists visitor_info jsonb
  check (visitor_info is null or jsonb_typeof(visitor_info) = 'object');

comment on column exhibition.visitor_info is
  '관람 안내(운영 시간, 입장료, 출처). null = 확인한 게 없음. 모양은 lib/exhibition/visitor-info.ts(visitor-info.v1). 2026-12-10';
