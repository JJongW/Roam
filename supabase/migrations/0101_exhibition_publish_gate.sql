-- ---------------------------------------------------------------------------
-- 0101: 행사를 서비스에 올리는 문(exhibition.published_at, published_by)
--
-- 결정 기록: docs/decisions/2026-12-09_행사는-Ted가-올려야-보임.md
-- Ted(2026-12-09): "적어도 admin에만 떠있고 내가 올릴지 말지를 결정하게끔 해야지".
-- published_at이 비어 있으면(null) 안 올린 행사다. 관리자 화면에만 보이고 방문객 웹, 앱, API, 알림, 아티클, 사이트맵엔 없다.
-- 새 행사는 어느 길로 만들든(관리자, 인입, 스크립트, 워커) 칸이 비어 안 올린 채로 시작한다.
-- 올리기와 내리기는 승인자가 /admin/exhibitions에서 하고 change_log(entity exhibition)에 남는다.
--
-- 처음 적용할 때만 지금 있는 행사를 채운다: 이미 열린 행사(지도에 놓인 부스가 있음, openExhibitionIds와 같은 기준:
-- 편의시설이 아니고 좌표가 0,0이 아님)와 이미 끝난 행사(end_date < 한국 오늘)만 올린 것으로 둔다.
-- 나머지(지도 없는 예정 행사)는 비워 두어 Ted가 하나씩 정한다.
-- 칸이 이미 있으면 채우기를 건너뛴다 — 다시 돌려도 Ted가 내린 행사를 되살리지 않는다(여러 번 돌려도 같은 결과).
-- 0101 전에는 코드가 칸이 없는 것을 알아채고 예전처럼 모두 보인다. 적용은 손으로 한다(Supabase SQL Editor).
-- 되돌리기: alter table exhibition drop column published_by; alter table exhibition drop column published_at;
-- ---------------------------------------------------------------------------

begin;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = current_schema() and table_name = 'exhibition' and column_name = 'published_at'
  ) then
    alter table exhibition add column published_at timestamptz;

    update exhibition e
       set published_at = now()
     where e.end_date < (now() at time zone 'Asia/Seoul')::date
        or exists (
             select 1 from booth b
              where b.exhibition_id = e.id
                and coalesce(b.kind, 'exhibitor') <> 'facility'
                and not (b.x = 0 and b.y = 0)
           );
  end if;
end $$;

alter table exhibition add column if not exists published_by text;

-- 채우기로 올린 행에만 누가를 적는다(이미 적힌 값은 두고).
update exhibition set published_by = 'migration-0101'
 where published_at is not null and published_by is null;

comment on column exhibition.published_at is '서비스에 올린 때. null = 안 올림(관리자만 본다). 0101, Ted 2026-12-09';
comment on column exhibition.published_by is '마지막으로 올리거나 내린 관리자. migration-0101 = 처음 채우기';

commit;
