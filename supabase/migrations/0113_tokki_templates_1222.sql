-- ---------------------------------------------------------------------------
-- 0113: 달력토끼 틀 실값 초안 — 풀 참여, 커버만(기본 담당 포함)
--
-- 결정 기록: docs/decisions/2026-12-22_달력토끼-1차.md "틀 실값"
-- 2026-12-22 Ted 결정: 봇 기획서(01 달력토끼)를 지금 봇 위에서 고치고, 틀 실값은 기획서와 2026-12-05 Ted 결정
-- (D-21 연락 시작, D-14 행사와 브랜드 모음 카드뉴스, D-7 배치도 카드와 서비스 준비 완료)으로 채운 뒤 Ted가 한 번 확인한다.
--
-- 하는 일
--   1) 새 틀 둘을 더한다: tpl-full "풀 참여"(기획서 모듈 ①~⑤), tpl-cover "커버만"(①+⑤). 0081의 세 틀은 지우거나 고치지 않는다
--      (어드민에서 고쳤을 수 있고, 그 틀로 확정한 박람회가 틀 이름을 보여 준다). 안 쓰면 어드민 틀 화면에서 지운다.
--   2) 새 박람회의 기본 틀을 tpl-full로 바꾼다. 이미 만든 제안과 확정한 할 일은 그대로다.
--   3) steps의 assignee(기본 담당)는 새 칸이 아니라 jsonb 안의 값이다. 이 틀로 만든 할 일의 ops_task.assignee가 된다.
--      앱이 이름(Ted, 문무)을 슬랙 멘션으로 바꾼다(lib/slack/mentions.ts, SLACK_TED_USER_ID, SLACK_MUNMU_USER_ID).
--
-- 코드 쪽 같은 값: lib/tokki/templates.ts TOKKI_TEMPLATES_1222(테스트가 둘이 같은지 본다).
-- position을 음수로 두어 어드민과 슬랙 틀 고르기에서 맨 앞에 보인다.
-- 서비스 롤 전용 표(0081)라 정책은 그대로다. 적용은 손으로 한다(Supabase SQL Editor). 여러 번 돌려도 같은 결과다.
-- 같은 이름의 틀이 이미 있으면(ops_template_name_uq) 그 틀은 더하지 않고 넘어간다. 그때 기본 틀은 바꾸지 않는다.
-- ---------------------------------------------------------------------------

begin;

insert into ops_template (id, name, steps, is_default, position) values
  ('tpl-full', '풀 참여', '[
    {"key":"intake","title":"참가 브랜드 인입","from":"start","offset":-24,"assignee":"문무"},
    {"key":"contact","title":"브랜드 연락 시작","from":"start","offset":-21,"assignee":"문무"},
    {"key":"card-plan","title":"카드뉴스 기획","from":"start","offset":-17,"assignee":"문무"},
    {"key":"card-fair","title":"행사 소개 카드뉴스 게시","from":"start","offset":-14,"assignee":"Ted"},
    {"key":"card-brands","title":"브랜드 모음 카드뉴스 게시","from":"start","offset":-8,"assignee":"Ted"},
    {"key":"booths","title":"배치도 확인과 부스 올리기","from":"start","offset":-7,"assignee":"문무"},
    {"key":"card-map","title":"배치도 소개 카드뉴스 게시","from":"start","offset":-7,"assignee":"Ted"},
    {"key":"open","title":"행사 올리기와 서비스 확인","from":"start","offset":-7,"assignee":"Ted"},
    {"key":"onsite","title":"현장 점검","from":"start","offset":0,"assignee":"Ted"},
    {"key":"recap","title":"회고와 지표","from":"end","offset":2,"assignee":"문무"}
  ]'::jsonb, false, -2),
  ('tpl-cover', '커버만', '[
    {"key":"intake","title":"참가 브랜드 인입","from":"start","offset":-24,"assignee":"문무"},
    {"key":"booths","title":"배치도 확인과 부스 올리기","from":"start","offset":-7,"assignee":"문무"},
    {"key":"open","title":"행사 올리기와 서비스 확인","from":"start","offset":-7,"assignee":"Ted"},
    {"key":"recap","title":"회고와 지표","from":"end","offset":2,"assignee":"문무"}
  ]'::jsonb, false, -1)
on conflict do nothing;

-- 기본 틀은 하나뿐(ops_template_default_uq)이라 먼저 끄고 켠다. tpl-full이 없으면(위에서 넘어갔으면) 아무것도 바꾸지 않는다.
update ops_template set is_default = false, updated_at = now()
where is_default and id <> 'tpl-full' and exists (select 1 from ops_template where id = 'tpl-full');
update ops_template set is_default = true, updated_at = now()
where id = 'tpl-full' and not is_default;

commit;
