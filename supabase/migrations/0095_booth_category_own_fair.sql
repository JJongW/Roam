-- 0095 부스 분류를 그 박람회 자기 분류로 되돌리기(2026-12-08 Ted 결정, 부스 분류 버그).
--
-- 무엇이 잘못됐나: category 표는 모든 박람회가 같이 쓰는데(박람회 칸이 없다), 인입 적용과 계획이 이름이 같으면
-- categorySlug를 무시하고 기존 분류를 다시 썼다. 그래서 카페쇼 2026 "기타"(인입은 전부 cs-etc)가 sw-etc와 sfs-etc로
-- 갈렸고, 편의시설은 sw-facility, 새해준비상점 "주최 프로그램"(인입은 ny-organizer-program)은 sdf-organizer-program에 붙었다.
-- 코드는 같은 PR에서 고쳤다(slug 먼저, 다른 박람회 같은 이름 분류는 안 씀).
--
-- 이 파일이 하는 일(한 트랜잭션):
--   1. data/intake/*.json의 (박람회 slug, 분류 이름, 인입 slug, 색) 표를 그대로 싣는다.
--   2. 그 박람회 부스 중 분류 이름은 인입과 같은데 slug가 다르고, 그 분류를 다른 박람회도 쓰는 부스를 고른다
--      (= 남의 분류에 붙은 부스). 이 박람회만 쓰는 분류는 slug가 인입과 달라도 건드리지 않는다.
--   3. 인입 slug 분류가 없으면 인입 이름과 색(없으면 앱 기본 #6b7280, tag)으로 만든다. 이름은 손대지 않는다(가운뎃점 그대로).
--   4. 그 부스들을 인입 slug 분류로 옮긴다. 다른 박람회 부스와 분류 이름, 옛 분류 행은 건드리지 않는다.
-- 다시 돌려도 안전하다(두 번째엔 고를 부스가 0).
-- 적용 전 읽기 전용 세기와 전수 점검 쿼리는 PR 본문에 있다.

begin;

create temporary table _intake_category_map (fair_slug text, name text, slug text, color text) on commit drop;
insert into _intake_category_map (fair_slug, name, slug, color) values
    ('cafeshow-2026', '베이커리', 'cs-bakery', null),
    ('cafeshow-2026', '음료', 'cs-beverage', null),
    ('cafeshow-2026', '커피', 'cs-coffee', null),
    ('cafeshow-2026', '디저트', 'cs-dessert', null),
    ('cafeshow-2026', '기타', 'cs-etc', null),
    ('cafeshow-2026', '편의시설', 'cs-facility', null),
    ('cafeshow-2026', '원부재료(업계용)', 'cs-ingredients', null),
    ('cafeshow-2026', '리빙·도구', 'cs-living', null),
    ('cafeshow-2026', '차', 'cs-tea', null),
    ('cafeshow-2026', '장비·운영(업계용)', 'cs-trade', null),
    ('ddp-designfair-2026', '카페', 'df-cafe', '#5A5B5B'),
    ('ddp-designfair-2026', '유쾌한 동반자의 시장', 'df-companion', '#7AE197'),
    ('ddp-designfair-2026', '고요한 몽상가의 시장', 'df-dreamer', '#CE8EFF'),
    ('ddp-designfair-2026', '다정한 미식가의 시장', 'df-gourmet', '#F0BA5A'),
    ('ddp-designfair-2026', '세심한 살림꾼의 시장', 'df-living', '#FF9277'),
    ('ddp-designfair-2026', '영디자이너 특별관', 'df-young', '#82CAEA'),
    ('magok-livingmarket-2026', 'Food & Taste', 'food-taste', null),
    ('magok-livingmarket-2026', 'Hobby & Play / Kitchen & Tableware', 'hobby-kitchen', null),
    ('magok-livingmarket-2026', 'Home & Deco', 'home-deco', null),
    ('magok-livingmarket-2026', 'Special', 'mlm-special', null),
    ('magok-livingmarket-2026', 'Space & Style', 'space-style', null),
    ('newyear-store-2026', '새해 도서전', 'ny-book', '#E26534'),
    ('newyear-store-2026', '캘린더전', 'ny-calendar', '#E26534'),
    ('newyear-store-2026', '재테크/금융', 'ny-finance', '#FFD56F'),
    ('newyear-store-2026', '취미/웰니스', 'ny-hobby-wellness', '#FFF8E6'),
    ('newyear-store-2026', '외국어/학습', 'ny-language', '#FFD56F'),
    ('newyear-store-2026', '생활/건강', 'ny-life-health', '#FFF8E6'),
    ('newyear-store-2026', '주최 프로그램', 'ny-organizer-program', null),
    ('newyear-store-2026', '새해 문구전', 'ny-stationery', '#E26534'),
    ('newyear-store-2026', '불안/걱정', 'ny-worry', '#3F62CA'),
    ('sdf-2026', '디자인 브랜드', 'sdf-design-brand', '#FF42B2'),
    ('sdf-2026', '디자인 스페셜리스트', 'sdf-design-specialist', '#5CB531'),
    ('sdf-2026', '일러스트레이터', 'sdf-illustrator', '#674498'),
    ('sdf-2026', '주최 프로그램', 'sdf-organizer-program', '#37BEF0'),
    ('sdf-2026', '쓰는 디자인', 'sdf-stationery-design', '#3071B9'),
    ('sdf-2026', '영 디자이너', 'sdf-young-designer', '#ED6C00'),
    ('seoul-furniture-show-2026', '기타', 'sfs-etc', null),
    ('seoul-furniture-show-2026', '가구·침구', 'sfs-furniture', null),
    ('seoul-furniture-show-2026', '리빙·생활', 'sfs-living', null),
    ('siwse-magok-2026', '맥주', 'sw-beer', null),
    ('siwse-magok-2026', '기타', 'sw-etc', null),
    ('siwse-magok-2026', '편의시설', 'sw-facility', null),
    ('siwse-magok-2026', '관련식품', 'sw-food', null),
    ('siwse-magok-2026', '사케·중국술', 'sw-sake-baijiu', null),
    ('siwse-magok-2026', '하드리쿼', 'sw-spirits', null),
    ('siwse-magok-2026', '전통주', 'sw-traditional', null),
    ('siwse-magok-2026', '와인', 'sw-wine', null);

create temporary table _category_fix on commit drop as
select b.id as booth_id, m.slug as target_slug, m.name, m.color
from booth b
join exhibition e on e.id = b.exhibition_id
join category c on c.id = b.category_id
join _intake_category_map m on m.fair_slug = e.slug and m.name = c.name
where c.slug <> m.slug
  -- 남의 분류라는 표시: 그 분류를 다른 박람회 부스도 쓴다. 이 박람회만 쓰는 분류는 slug가 달라도 그 박람회 것이라 둔다.
  and exists (select 1 from booth o where o.category_id = c.id and o.exhibition_id <> b.exhibition_id);

insert into category (id, slug, name, color, icon)
select distinct on (f.target_slug)
  'cat_' || replace(f.target_slug, '-', '_') || '_0095',
  f.target_slug,
  f.name,
  coalesce(f.color, '#6b7280'),
  'tag'
from _category_fix f
where not exists (select 1 from category c where c.slug = f.target_slug)
order by f.target_slug
on conflict (slug) do nothing;

update booth b
set category_id = c.id
from _category_fix f
join category c on c.slug = f.target_slug
where b.id = f.booth_id;

commit;
