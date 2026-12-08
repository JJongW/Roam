-- ---------------------------------------------------------------------------
-- 0092: 카드뉴스 편의 검사 기록(관리자 > 콘텐츠 회차 단계, 2026-12-07 PRD 인터뷰 10)
--
-- 결정 기록: docs/decisions/2026-12-08_회차-검사-기록과-인스타-선-그래프.md
-- 번호: main은 0091까지. 같은 때 다른 PR이 0092를 쓰면 머지 순서대로 다시 매긴다.
--
-- 윤문, 문구 검사, 브랜드 검토, 드라이런(ig:publish --check), 허락 문, 미리보기(--preview) 결과가 지금은 CLI 출력에만 남는다.
-- 한 행 = 한 단계를 한 번 돌린 결과. 덧붙이기만 한다(고치거나 지우지 않는다). 화면은 단계마다 가장 최근 줄을 보여 준다.
--
-- card_news_check
--   step       : humanize(윤문) | copy_lint(문구 검사) | brand_review(브랜드 검토) | dry_run(ig:publish --check)
--                | permission_gate(허락 문) | preview(ig:publish --preview) | publish(ig:publish --publish, 게시 걸림이 드라이런 칸을 덮지 않게 따로)
--   result     : pass(통과) | fail(걸림)
--   checked_at : 돌린 시각
--   source     : 남긴 곳. 'ig:publish'(자동) 또는 'card-news:check'(Roam 밖에서 돈 단계를 넣는 기록 명령)
--   summary    : 한 줄 요약(걸린 이유 등, 300자까지)
--   detail     : 걸린 항목 목록 등 {problems:[...], mode:..., slideCount:...}. 비울 수 있다
--
-- 서비스 롤 전용(정책 없음 = anon 차단, 0084와 같다). 쓰는 곳: npm run ig:publish(--check, --preview, --publish),
-- npm run card-news:check. 읽는 곳: 관리자 > 콘텐츠.
-- 적용은 손으로 한다(Supabase SQL Editor). 새 표라 기존 데이터를 바꾸지 않는다. 여러 번 돌려도 같은 결과다(if not exists).
-- ---------------------------------------------------------------------------

create table if not exists card_news_check (
  id          text primary key default gen_random_uuid()::text,
  episode_id  text not null references card_news_episode(id) on delete cascade,
  step        text not null
              check (step in ('humanize', 'copy_lint', 'brand_review', 'dry_run', 'permission_gate', 'preview', 'publish')),
  result      text not null check (result in ('pass', 'fail')),
  checked_at  timestamptz not null default now(),
  source      text not null check (length(source) between 1 and 40),
  summary     text check (summary is null or length(summary) <= 300),
  detail      jsonb
);

create index if not exists card_news_check_episode_idx on card_news_check (episode_id, checked_at desc);

alter table card_news_check enable row level security;
