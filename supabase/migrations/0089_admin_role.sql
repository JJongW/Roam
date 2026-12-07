-- 0089 관리자 역할 표(2026-12-08 PRD 인터뷰 13, 역할 시안 A). 운영에 아직 적용하지 않았다. 0088은 다른 PR 몫이라 건너뛴다.
--
-- 들어오는 문은 그대로 ADMIN_EMAILS다. 이 표는 들어온 사람이 무엇을 할 수 있는지만 정한다.
-- 역할 셋(approver 승인자, member 팀원, proxy 대행) 위에 사람마다 권한 한 칸씩 덮어쓴다.
-- 권한 열쇠는 설정 화면의 다섯 줄과 같다(lib/admin/roles.ts PERMISSION_KEYS).
--
-- 바꾸기는 슬랙 승인자와 이어진 관리자(adminApproverSlackId)만, 모든 변경은 change_log(entity admin_role)에 남기고 되돌린다.
-- 마지막 승인자를 빼지 못하게, 자기 자신의 "권한 바꾸기"를 끄지 못하게 코드가 막는다.
-- 아직 이 표로 다른 관리자 화면을 막지 않는다(보여 주기만). 다음 단계는 결정 문서(2026-12-08_관리자-개편-영업과-역할.md)의 TODO.
-- 메일은 소문자로만 넣는다.

create table if not exists admin_role (
  email      text primary key check (email = lower(email) and char_length(email) between 3 and 320),
  role       text not null check (role in ('approver', 'member', 'proxy')),
  created_by text,
  created_at timestamptz not null default now(),
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists admin_permission_override (
  email      text not null check (email = lower(email) and char_length(email) between 3 and 320),
  permission text not null check (permission in ('read', 'edit', 'approve', 'destructive', 'manage-roles')),
  allow      boolean not null,
  set_by     text,
  set_at     timestamptz not null default now(),
  primary key (email, permission)
);

-- 서비스 롤만 읽고 쓴다(관리자 API). 정책이 없으니 anon과 authenticated는 막힌다(0082와 같은 방식).
alter table admin_role enable row level security;
alter table admin_permission_override enable row level security;
