-- ---------------------------------------------------------------------------
-- 0100: 카드뉴스 편 "시각 미정" 표시(card_news_episode.planned_tentative)
--
-- 결정 기록: docs/decisions/2026-12-09_회차-원고에서-편-넣기.md
-- 편성표 제안에 날짜만 있고 시각이 없으면 달력에 놓으려고 올릴 시각을 12:00(KST) 자리로 넣는다.
-- 그 시각은 정한 것이 아니라서 달력 칩이 시각 대신 "시각 미정"을 보이게 한 칸을 둔다(메모가 있어도 보이게).
-- 관리자에서 올릴 시각을 정하거나 data 파일이 시각을 적으면 false로 돌아간다.
--
-- 0096(main), 0097, 0098(VOC 작업), 0099(main)는 다른 PR이 잡았다. 적용은 손으로 한다(Supabase SQL Editor).
-- 기존 행은 false라 바뀌는 것이 없다. 여러 번 돌려도 같은 결과다. npm run card-news:runs --apply 전에 적용한다.
-- ---------------------------------------------------------------------------

alter table card_news_episode add column if not exists planned_tentative boolean not null default false;
