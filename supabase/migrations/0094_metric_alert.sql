-- ---------------------------------------------------------------------------
-- 0094: 지표 나빠짐 기준, 지표부엉이 바로 알림 기록, 분석 문장(관리자 지표 화면, 홈 경고 줄, 지표부엉이)
--
-- 결정 기록: docs/decisions/2026-12-08_지표-분석-문장과-나빠짐-알림.md
-- 2026-12-08 Ted PRD 인터뷰 14:
--  - 분석 문장은 행사가 끝난 뒤 한 번(회고용). 근거 숫자가 없는 문장은 저장 전에 거른다. 표본이 적으면 "판단 보류"와 숫자, 이유만.
--  - 나빠짐 기준(지도 열기 실패 5%, 하트 비율 직전 행사보다 30% 낮음, 운영 시간 안 2시간 앱 이벤트 0건, 최소 표본 30)은
--    코드 한 곳(src/lib/admin/metric-thresholds.ts)에 기본값을 두고 관리자에서 바꾼다.
--  - 알릴 곳은 홈 경고 줄과 지표부엉이 #지표 바로(같은 경고는 하루 한 번).
--
-- metric_alert_setting : 한 줄(id = 'default'). thresholds는 metric-thresholds.ts의 MetricThresholds 모양(비율은 0~1).
--                        줄이 없으면 기본값을 쓴다. 칸이 빠지거나 범위를 벗어나면 그 칸만 기본값(parseThresholds).
-- metric_alert_sent    : 한 줄 = (행사, 경고 종류, KST 날) 바로 알림 한 번. 맥 지표부엉이(--watch)가 보내기 전에 넣어 잡고(primary key),
--                        보내기에 실패하면 지운다. 같은 날 같은 경고를 두 번 보내지 않는다.
-- metric_analysis      : 한 줄 = 행사 하나의 분석(한 번만, 덮지 않는다).
--   status    : ok(문장 있음) | hold(표본이 적어 판단 보류) | empty(문장을 다 걸러 냄)
--   sentences : [{ text, facts: [근거 열쇠] }]
--   facts     : [{ key, text }] 서비스가 센 근거 숫자 한 줄씩(지표 화면과 같은 계산)
--   dropped   : 걸러 낸 문장 수
--
-- 서비스 롤 전용(정책 없음 = anon 차단, 0084, 0088과 같다). 쓰는 곳: 맥 worker/owl.ts, /api/admin/metrics/thresholds.
-- 적용은 손으로 한다(Supabase SQL Editor). 새 표라 기존 데이터를 바꾸지 않는다. 여러 번 돌려도 같은 결과다.
-- ---------------------------------------------------------------------------

create table if not exists metric_alert_setting (
  id          text primary key default 'default' check (id = 'default'),
  thresholds  jsonb not null,
  updated_by  text,
  updated_at  timestamptz not null default now()
);

alter table metric_alert_setting enable row level security;

create table if not exists metric_alert_sent (
  fair_id  text not null references exhibition(id) on delete cascade,
  kind     text not null check (length(kind) between 1 and 40),  -- 종류는 코드(fair-metrics.ts MetricWarning.kind)가 정한다. 더할 때 마이그레이션이 필요 없게 목록을 두지 않는다
  day      date not null,
  text     text check (text is null or length(text) <= 500),
  sent_at  timestamptz not null default now(),
  primary key (fair_id, kind, day)
);

alter table metric_alert_sent enable row level security;

create table if not exists metric_analysis (
  fair_id     text primary key references exhibition(id) on delete cascade,
  status      text not null check (status in ('ok', 'hold', 'empty')),
  sentences   jsonb not null default '[]'::jsonb,
  facts       jsonb not null default '[]'::jsonb,
  reason      text check (reason is null or length(reason) <= 500),
  dropped     integer not null default 0 check (dropped >= 0),
  written_at  timestamptz not null default now()
);

alter table metric_analysis enable row level security;
