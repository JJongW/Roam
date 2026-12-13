-- 0106 새해준비상점 분류 칩 점 색: 거의 흰색(#FFF8E6)인 두 분류를 보이는 색으로(2026-12-13).
--
-- 무엇이 문제인가: 부스 상세와 목록의 분류 칩(UI/분류 칩, Figma 2991:641)은 점 색을 category.color에서 읽는다.
-- newyear-store-2026의 "취미/웰니스"(ny-hobby-wellness)와 "생활/건강"(ny-life-health)은 인입 색이 #FFF8E6이라
-- 흰 바탕 대비 1.06, 칩 바탕(bg-neutral-weak #f3f4f5) 대비 0.96으로 점이 보이지 않는다.
-- 인입(data/intake/newyear-store-2026.json)과 0095가 그 색을 그대로 실었다.
--
-- 고르는 색: 같은 박람회 다른 분류는 주최 쪽 진한 색 한 벌이다(주황 #E26534 세 분류, 노랑 #FFD56F 두 분류, 파랑 #3F62CA).
-- 두 분류가 한 색을 나눠 쓰는 묶음 방식은 그대로 두고(둘 다 같은 새 색), 주황, 노랑, 파랑과 겹치지 않는 초록을
-- 주황과 비슷한 밝기로 골랐다: #3E9E64(흰 바탕 대비 약 3.3). 주최 측 공식 색이 아니라 Roam이 고른 값이다.
-- 다른 박람회는 공개 API 분류 색을 전부 재 봤고 같은 문제(흰색에 가까운 색)는 없었다.
-- 같은 박람회 노랑 #FFD56F(재테크/금융, 외국어/학습, 칩 바탕 대비 1.27)도 옅지만 색으로는 보여 이 파일에서 바꾸지 않는다.
--
-- 적용은 Ted가 Supabase SQL Editor에서 한다. 지금 색이 #FFF8E6인 줄만 바꾸므로 다시 돌려도 안전하다.
-- 적용 전 세기(읽기 전용):
--   select slug, name, color from category where slug in ('ny-hobby-wellness', 'ny-life-health');

begin;

update category
set color = '#3E9E64'
where slug in ('ny-hobby-wellness', 'ny-life-health')
  and upper(color) = '#FFF8E6';

commit;
