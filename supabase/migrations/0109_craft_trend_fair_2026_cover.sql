-- ---------------------------------------------------------------------------
-- 0109: 2026 공예트렌드페어 공식 포스터.
--
-- 공식 홈페이지 홍보자료 공지(https://www.crafttrendfair.co.kr/news/notice/promo/)가
-- 행사 홍보용으로 내려받게 둔 포스터(ctf2026-poster-image-01.png, 1080×1350)를
-- 크기 그대로 public/craft-trend-fair-2026-cover.webp에 두었다. 행사 소개 자리라
-- 브랜드 사진이 아니라 주최 포스터를 쓴다.
--
-- 행사 행 인입 파일의 coverImageUrl은 절대 주소만 받아서(exhibitionFields) 경로를
-- 넣지 못한다. 0107, 0108과 같이 파일을 public/에 두고 경로만 넣는다.
-- 행사 행이 아직 없으면 바뀌는 행이 없다. 행사 행을 만든 뒤 돌린다. 다시 돌려도 같은 값이다.
-- ---------------------------------------------------------------------------

update exhibition
   set cover_image_url = '/craft-trend-fair-2026-cover.webp'
 where slug = 'craft-trend-fair-2026';
