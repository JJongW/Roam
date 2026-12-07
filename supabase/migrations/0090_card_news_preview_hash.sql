-- ---------------------------------------------------------------------------
-- 0090: 카드뉴스 미리보기에 장 지문, 만든 곳, 허락 문 결과(2026-12-08 PRD 인터뷰 13, 시안 A)
--
-- 결정 기록: docs/decisions/2026-12-08_관리자-개편-게시-미리보기.md
-- 번호: main은 0087까지, 0088과 0089는 다른 PR이 쓴다.
--
-- card_news_preview(0086)에 칸 셋을 더한다. 모두 비울 수 있다(예전 줄과 적용 전 코드가 그대로 돈다).
--   slide_sha256 : 장마다 sha256(16진수 64자). ig:publish --publish가 디스크 장을 다시 재서 이것과 맞대 보고 다르면 멈춘다.
--   source       : 미리보기를 만든 곳. 지금은 'publish-preview'(npm run ig:publish -- --preview) 하나.
--   gate_result  : 미리보기를 만들 때 돌린 허락 문 결과
--                  {checkedAt, noBrands, brands:[{participantId,name}], problems:[...]}. problems가 있으면 승인 버튼이 꺼진다.
-- --preview가 만든 줄의 slide_urls는 비공개 버킷 card-preview 안의 경로다(공개 주소가 아니다). 화면은 서버에서 서명 주소로 바꾼다.
--
-- 버킷 card-preview는 이 레포가 마이그레이션으로 버킷을 만든 적이 없어 여기서 만들지 않는다. Ted가 Supabase 대시보드
-- Storage에서 비공개(Public bucket 끔)로 만든다. 없거나 공개면 --preview가 올리기 전에 멈춘다.
--
-- 적용은 손으로 한다(Supabase SQL Editor). 기존 데이터를 바꾸지 않는다. 여러 번 돌려도 같은 결과다.
-- ---------------------------------------------------------------------------

alter table card_news_preview add column if not exists slide_sha256 text[];
alter table card_news_preview add column if not exists source text;
alter table card_news_preview add column if not exists gate_result jsonb;

-- 지문은 장 수만큼 있어야 대조가 된다.
alter table card_news_preview drop constraint if exists card_news_preview_slide_sha256_count;
alter table card_news_preview add constraint card_news_preview_slide_sha256_count
  check (slide_sha256 is null or cardinality(slide_sha256) = cardinality(slide_urls));

alter table card_news_preview drop constraint if exists card_news_preview_source_len;
alter table card_news_preview add constraint card_news_preview_source_len
  check (source is null or length(source) between 1 and 40);
