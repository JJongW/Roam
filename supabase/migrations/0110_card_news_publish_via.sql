-- ---------------------------------------------------------------------------
-- 0110: 카드뉴스 편의 게시 방법, ig:publish가 본 장, 승인한 장 묶음 지문
--
-- 결정 기록: docs/decisions/2026-12-22_카드뉴스-어드민-지우기-게시방법-장묶음.md
-- 2026-12-22 Ted 결정: 승인은 게시 허락이다(기록만 남기는 표시가 아니다).
--
-- card_news_episode
--   publish_via        : web_schedule(인스타 웹 콘텐츠 예약) | ig_publish(npm run ig:publish) | app_manual(인스타 앱에서 직접).
--                        비우면 아직 안 정함. web_schedule, app_manual 편은 ig:publish --publish가 받지 않는다(두 번 올라가지 않게).
--   slides_seen_sha256 : ig:publish(--check, --preview, --publish)가 마지막으로 읽은 내보내기 폴더의 장 묶음 지문.
--                        장마다 sha256을 줄바꿈으로 이어 다시 잰 sha256이다(lib/card-news/bundle.ts).
--   slides_seen_count  : 그때 장 수
--   slides_seen_at     : 그때 시각. 미리보기보다 나중에 본 폴더가 미리보기와 다르면 관리자에 "미리보기가 옛 판이에요"가 뜨고 승인이 풀린다.
--
-- card_news_approval
--   slides_bundle_sha256 : 승인한 미리보기의 장 묶음 지문. 승인이 장 묶음에 묶인다. 예전 승인 줄은 비어 있고 그 줄은 이 칸으로 따지지 않는다.
--
-- 편 지우기와 브랜드 줄 빼기, 옮기기는 표를 바꾸지 않는다. 감사 기록은 change_log(0049, FK 없음)에 남는다.
--
-- 적용은 손으로 한다(Supabase SQL Editor) — CLAUDE.md 규약. 칸만 더해 기존 데이터를 바꾸지 않는다.
-- 여러 번 돌려도 같은 결과다(if not exists). 적용 전에도 화면과 CLI는 돈다(칸이 없으면 없는 것으로 읽는다).
-- 다만 게시 방법 저장과 장 기록은 적용 뒤부터 된다.
-- ---------------------------------------------------------------------------

alter table card_news_episode
  add column if not exists publish_via text
    check (publish_via is null or publish_via in ('web_schedule', 'ig_publish', 'app_manual'));

alter table card_news_episode
  add column if not exists slides_seen_sha256 text;

alter table card_news_episode
  add column if not exists slides_seen_count integer
    check (slides_seen_count is null or slides_seen_count between 1 and 20);

alter table card_news_episode
  add column if not exists slides_seen_at timestamptz;

alter table card_news_approval
  add column if not exists slides_bundle_sha256 text;

-- 확인용:
--   select no, title, publish_via, slides_seen_count, slides_seen_at from card_news_episode order by exhibition_id, no;
