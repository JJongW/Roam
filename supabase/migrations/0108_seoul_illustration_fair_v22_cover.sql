-- ---------------------------------------------------------------------------
-- 0108: 서울일러스트레이션페어 V.22 공식 포스터.
--
-- 오크레오 행사 페이지(https://www.ocreo.kr/fair/sif22)의 공식 포스터
-- (2384×3376)를 V.21 표지(public/sif-2026-cover.webp)와 같은 1222×1733으로
-- 줄여 public/seoul-illustration-fair-v22-cover.webp에 두었다. 행사 소개 자리라 브랜드
-- 사진이 아니라 주최 포스터를 쓴다.
--
-- 0077, 0107과 같이 파일을 public/에 두고 경로만 넣는다. 다시 돌려도 같은 값이다.
-- ---------------------------------------------------------------------------

update exhibition
   set cover_image_url = '/seoul-illustration-fair-v22-cover.webp'
 where slug = 'seoul-illustration-fair-v22';
