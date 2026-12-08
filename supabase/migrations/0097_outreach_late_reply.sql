-- 0097 브랜드 연락 상태에 "늦은 답"(late) 더하기(2026-12-08 Ted 요청, 연락 보드).
--
-- 왜: 카드 마감이나 행사가 끝난 뒤에 답한 브랜드를 지금은 거절이나 답장(처리 전)으로 둘 수밖에 없다.
-- 그러면 거절 수와 "답장 왔는데 처리 전" 할 일 수가 부풀고 지표가 틀어진다. late는 답이 옴으로 세고,
-- 거절과 할 일로는 세지 않는다(셈은 코드 lib/brands/contact.ts ANSWERED_STATUSES 한 곳).
--
-- 하는 일: 상태 check 제약 두 개(0061 brand_contact, 0062 participant_permission)에 'late'를 더한다.
-- 칸에 이름 없이 단 check라 Postgres가 붙인 이름(<표>_status_check)을 찾아 지우고 같은 이름으로 다시 단다.
-- 행은 건드리지 않는다. 다시 돌려도 안전하다. 적용은 손으로 한다(Supabase SQL Editor).
--
-- 적용 뒤 확인(읽기 전용):
--   select conrelid::regclass, conname, pg_get_constraintdef(oid) from pg_constraint
--    where conrelid in ('brand_contact'::regclass, 'participant_permission'::regclass) and contype = 'c';

begin;

do $$
declare
  t text;
  c record;
begin
  foreach t in array array['brand_contact', 'participant_permission'] loop
    if to_regclass(t) is null then
      continue;
    end if;
    -- status 칸에 걸린 check 제약을 이름과 상관없이 지운다(옛 이름이 달라도 남지 않게).
    for c in
      select con.conname
        from pg_constraint con
       where con.conrelid = t::regclass
         and con.contype = 'c'
         and pg_get_constraintdef(con.oid) like '%status%'
         and pg_get_constraintdef(con.oid) like '%withdrawn%'
    loop
      execute format('alter table %I drop constraint %I', t, c.conname);
    end loop;
    execute format(
      'alter table %I add constraint %I check (status in (''not-sent'', ''sent'', ''read'', ''replied'', ''granted'', '
      '''partial'', ''declined'', ''no-reply'', ''withdrawn'', ''late''))',
      t, t || '_status_check'
    );
  end loop;
end $$;

commit;
