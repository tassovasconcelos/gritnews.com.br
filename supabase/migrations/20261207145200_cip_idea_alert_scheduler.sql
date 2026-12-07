-- Run only after deploying the worker. No requests are made until at least one
-- recipient has opted in; the worker then rechecks individual eligibility.
select cron.schedule('cip-idea-alerts-v1','*/2 * * * *',$job$
 select net.http_post(
  url:='https://pcrwtoddavpvkaxwtstc.supabase.co/functions/v1/cip-idea-alerts',
  headers:=jsonb_build_object('Content-Type','application/json','x-cip-idea-alert-worker',
   (select decrypted_secret from vault.decrypted_secrets where name='cip_idea_alert_scheduler_v1')),
  body:='{}'::jsonb,timeout_milliseconds:=100000)
 where exists(select 1 from private.cip_idea_alerts q where (q.state='pending' and q.run_after<=now()) or (q.state in ('leased','sending') and q.lease_until<now()) or q.created_at<now()-interval '14 days');
$job$);
