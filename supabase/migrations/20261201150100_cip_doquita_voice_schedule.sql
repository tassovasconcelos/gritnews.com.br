select cron.schedule('cip-doquita-idea-voice', '* * * * *', $schedule$
  select net.http_post(
    url := 'https://pcrwtoddavpvkaxwtstc.supabase.co/functions/v1/cip-doquita-idea-voice',
    headers := jsonb_build_object('Content-Type','application/json','x-cip-worker',
      (select decrypted_secret from vault.decrypted_secrets where name='cip_idea_voice_worker')),
    body := '{}'::jsonb, timeout_milliseconds := 100000
  );
$schedule$);