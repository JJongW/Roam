-- ---------------------------------------------------------------------------
-- 0103: 새 글(매거진 아티클) 알림 — notification_log, notification_pref의 kind에 'new_article'
--
-- 2026-12-10 Ted: 아티클이 승인되어 게시되면 알림을 받기로 한 기기에 푸시.
-- 결정 기록: docs/decisions/2026-12-10_새-글-알림.md
--
-- [1] notification_pref.kind에 'new_article'. 줄이 없으면 꺼짐(2026-12-10 Ted, 정보통신망법 제50조 광고성 정보 사전 동의).
--     iOS 설정 토글이 PUT /api/me/notification-prefs { "new_article": true }로 켠 사람만 받는다. 판정은 앱(lib/notifications/prefs.ts).
--     칸 기본값은 이 마이그레이션에 없다(줄 유무로만 판정).
-- [2] notification_log.kind에 'new_article'. 한 줄 = (사용자, 아티클). dedupe_key 'new_article:<user>:<article>'.
--     푸시를 보낼 기기가 있는 사람에게만 줄을 만든다(알림함에는 아직 싣지 않는다, iOS 알림함은 brand_appear만 그린다).
--
-- check 제약은 0071에서 이름 없이 만들어 Postgres가 붙인 이름(<표>_kind_check)을 지우고 다시 만든다.
-- 적용은 손으로 한다(Supabase SQL Editor). 기존 줄은 모두 brand_appear라 새 제약을 통과한다.
-- 0103 전에도 앱은 깨지지 않는다: 새 글 알림 넣기가 제약에 걸리면 경고만 남기고 넘어간다(승인은 그대로).
-- ---------------------------------------------------------------------------

alter table notification_log drop constraint if exists notification_log_kind_check;
alter table notification_log
  add constraint notification_log_kind_check check (kind in ('brand_appear', 'new_article'));

alter table notification_pref drop constraint if exists notification_pref_kind_check;
alter table notification_pref
  add constraint notification_pref_kind_check check (kind in ('brand_appear', 'new_article'));
