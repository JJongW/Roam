-- ---------------------------------------------------------------------------
-- 0111: 카드뉴스 확답 근거, "Ted 확인 필요", 게시 알림 기록
--
-- 결정 기록: docs/decisions/2026-12-22_카드뉴스-어드민-자동잇기-게시알림-확답.md
-- 2026-12-22 Ted 결정: 보낸 최종본에 "이상 없음"으로 읽히는 답이 오거나 최종본을 읽고 답하지 않은 것도 확답이다.
-- 이미 아는 경우는 바로 확답, 처음 보는 경우는 Ted에게 묻는다.
--
-- card_news_episode_brand
--   confirm        : 'needs_ted'(Ted 확인 필요)를 더한다. 확답이 아니라서 승인과 허락 문 판정에서 막힌다.
--   confirm_basis  : 확답의 근거. brand_reply(브랜드 답) | read_no_reply(읽고 답 없음) | ted_decision(Ted 결정).
--                    확답(confirmed)일 때만 채운다. 근거와 상관없이 확답이면 통과한다. 예전 확답 줄은 비어 있다.
--   notified_at    : 이 편이 올라간 뒤 이 브랜드에 게시 알림을 보낸 시각(보낸 사람이 어드민에서 남긴다).
--   notified_via   : dm | email. 어디로 보냈나.
--
-- card_news_episode
--   post_notify_skip : 게시 알림을 보내지 않는 편(브랜드 태그 없는 행사 안내편). true면 알림 목록이 "알림 안 함"이 된다.
--
-- 알림을 보내는 기능은 없다. 보낸 사람이 남기는 기록과 표시만이다.
-- 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약. 칸과 허용 값만 더해 기존 데이터를 바꾸지 않는다.
-- 여러 번 돌려도 같은 결과다(drop constraint if exists, add column if not exists).
-- 적용 전에도 화면은 돈다: 근거와 "Ted 확인 필요" 고르기, 알림 안 함 표시는 숨고, 게시 알림은 연락 보드 체크(post-notified)로만 남는다.
-- ---------------------------------------------------------------------------

alter table card_news_episode_brand drop constraint if exists card_news_episode_brand_confirm_check;
alter table card_news_episode_brand
  add constraint card_news_episode_brand_confirm_check
  check (confirm in ('not_sent', 'sent', 'confirmed', 'revision', 'waiting_photo', 'needs_ted'));

alter table card_news_episode_brand
  add column if not exists confirm_basis text
    check (confirm_basis is null or confirm_basis in ('brand_reply', 'read_no_reply', 'ted_decision'));

alter table card_news_episode_brand
  add column if not exists notified_at timestamptz;

alter table card_news_episode_brand
  add column if not exists notified_via text
    check (notified_via is null or notified_via in ('dm', 'email'));

alter table card_news_episode
  add column if not exists post_notify_skip boolean not null default false;

-- 확인용:
--   select e.no, b.participant_id, b.confirm, b.confirm_basis, b.notified_at, b.notified_via
--   from card_news_episode_brand b join card_news_episode e on e.id = b.episode_id order by e.exhibition_id, e.no;
