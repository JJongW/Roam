-- ---------------------------------------------------------------------------
-- 0107: 2026 홈테이블데코페어 공식 포스터.
--
-- exhibition.cover_image_url이 비어 홈 "곧 열려요" 줄의 사진 칸이 빈칸으로
-- 떴다(12-15). 주최(RX케이훼어스, CSLV)가 코엑스 행사 페이지에 올린 공식
-- 포스터를 그대로 쓴다
-- (https://www.coex.co.kr/exhibitions/2026-홈테이블데코페어,
--  public/hometabledeco-2026-cover.webp, 1000×1000).
--
-- 0077과 같이 파일을 public/에 두고 경로만 넣는다. 다시 돌려도 같은 값이다.
-- ---------------------------------------------------------------------------

update exhibition
   set cover_image_url = '/hometabledeco-2026-cover.webp'
 where slug = 'hometabledeco-2026';
