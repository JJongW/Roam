-- ---------------------------------------------------------------------------
-- 0082: job 표에 RLS 켜기 — Ted 적용
--
-- 0052가 job 표를 만들 때 RLS를 켜지 않았다. 브라우저 번들에 든 anon 키로 REST를 부르면
-- 잡을 읽고 넣을 수 있었다. 우편펭귄(PR #265)이 이 표로 맥의 claude -p에 초안 요청을 넘기므로
-- 밖에서 잡을 넣지 못하게 막는다. 앱과 워커는 전부 서비스 롤(createServiceClient)로 job을 다뤄
-- RLS를 우회하니 동작은 그대로다. 정책은 두지 않는다(= anon과 authenticated 차단).
-- claim_job, requeue_stale_jobs도 anon과 authenticated가 부르지 못하게 한다.
-- 여러 번 돌려도 같은 결과다.
-- ---------------------------------------------------------------------------

alter table job enable row level security;

revoke execute on function claim_job(text, text[]) from anon, authenticated, public;
revoke execute on function requeue_stale_jobs(interval) from anon, authenticated, public;
