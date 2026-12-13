-- ---------------------------------------------------------------------------
-- 0105: Sign in with Apple refresh token — 계정 삭제 때 Apple 토큰 철회용
--
-- App Store 심사 지침 5.1.1(v): Sign in with Apple을 쓰는 앱은 계정 삭제 때 Apple REST API
-- (/auth/revoke)로 토큰을 철회해야 한다. 철회에는 refresh token(또는 그 자리에서 받은
-- authorization code)이 필요하다. 로그인 때 iOS가 POST /api/auth/apple/link 본문에
-- authorizationCode를 실으면 서버가 /auth/token으로 바꿔 여기 한 줄로 둔다(사용자당 하나, 새로 받으면 덮음).
-- 결정 기록: docs/decisions/2026-12-13_계정-삭제-Apple-토큰-철회.md
--
-- 서비스 롤만 읽고 쓴다. RLS를 켜고 정책을 두지 않아 anon, authenticated는 못 읽는다.
-- 계정(app_user)을 지우면 같이 지워진다(삭제 라우트는 지우기 전에 읽어 철회한다).
-- 적용은 손으로 한다(Supabase SQL Editor). 0105 전에도 앱은 깨지지 않는다: 저장은 경고만 남기고
-- 건너뛰고, 삭제 때는 iOS가 보낸 코드로만 철회한다.
-- (0104는 열린 브랜치 feat/booth-short-summary가 쓰고 있어 0105로 둔다.)
-- ---------------------------------------------------------------------------

create table if not exists apple_credential (
  user_id       text primary key references app_user(id) on delete cascade,
  refresh_token text not null,
  updated_at    timestamptz not null default now()
);

alter table apple_credential enable row level security;
