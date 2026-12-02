-- ---------------------------------------------------------------------------
-- 0077: 새해 준비상점 N.27 공식 포스터.
--
-- exhibition.cover_image_url이 비어 있어 홈 "곧 열려요" 줄과 전시 카드가
-- 그림 없이 떴다(12-02 Ted). 주최가 배포한 공식 포스터를 그대로 쓴다
-- (public/newyear-store-2026-cover.webp, 1000×1424).
--
-- 0055와 같이 파일을 public/에 두고 경로만 넣는다.
-- ---------------------------------------------------------------------------

update exhibition
   set cover_image_url = '/newyear-store-2026-cover.webp'
 where slug = 'newyear-store-2026';
