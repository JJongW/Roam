-- ---------------------------------------------------------------------------
-- 0091: VOC 의견(voc_feedback)
--
-- 앱 안 "의견 보내기"로 들어온 말을 한 줄씩 둔다(2026-12-08, PRD 인터뷰 9와 13, 시안 A 칸 하나).
-- 입구는 셋: 설정 "의견 보내기"(settings), 로미 시트 "불편한 점 말하기"(romi), 회고 끝 한 줄(recap).
-- 나중에 인스타 댓글, 설문, 앱스토어 리뷰, 메일도 같은 표에 모은다(source). 지금은 app만 들어온다.
--
-- 원문(text)은 고치지 않는다. 회고 글은 여기 오지 않는다(회고 글은 기기에만, 11-17).
-- 받는 길은 /api/feedback 하나다(입력 검사와 횟수 제한). 읽기와 상태 바꾸기는 /admin/voc 뿐이다.
--
-- 0088, 0089, 0090은 다른 PR이 잡아 두었다.
-- 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약.
-- ---------------------------------------------------------------------------

create table if not exists voc_feedback (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  source          text not null default 'app'
                  check (source in ('app', 'instagram', 'survey', 'appstore', 'mail')),
  -- 앱 안 의견의 입구. 다른 출처는 비운다.
  entry           text check (entry in ('settings', 'romi', 'recap')),
  platform        text check (platform in ('ios', 'web')),
  app_version     text check (app_version is null or char_length(app_version) <= 40),
  exhibition_slug text check (exhibition_slug is null or char_length(exhibition_slug) <= 120),
  screen          text check (screen is null or char_length(screen) <= 60),
  -- 로그인한 분만. 계정을 지우면 의견은 남기고 계정만 끊는다.
  user_id         text references app_user(id) on delete set null,
  device_id       text check (device_id is null or char_length(device_id) <= 100),
  text            text not null check (char_length(text) between 1 and 2000),
  status          text not null default 'new' check (status in ('new', 'read', 'done')),
  tags            text[] not null default '{}',
  -- 앱 안 의견이면 입구와 플랫폼이 꼭 있다.
  constraint voc_feedback_app_fields check (source <> 'app' or (entry is not null and platform is not null))
);

create index if not exists voc_feedback_recent_idx on voc_feedback (created_at desc);

alter table voc_feedback enable row level security;
-- 서비스 롤 전용. 정책이 없으니 방문객 키(anon)로는 읽지도 쓰지도 못한다.
-- 쓰기는 /api/feedback(서비스 롤), 읽기는 /admin/voc(서비스 롤)뿐이다.
