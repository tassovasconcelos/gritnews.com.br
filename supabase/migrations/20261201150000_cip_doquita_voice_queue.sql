create table public.cip_idea_voice_jobs (
  object_name text primary key,
  idea_id uuid not null references public.cip_team_ideas(id) on delete cascade,
  state text not null default 'pending' check (state in ('pending','processing','sending','sent','failed')),
  attempts int not null default 0,
  run_after timestamptz not null default now(),
  transcript text,
  summary text,
  delivery_id text,
  diagnostic text,
  created_at timestamptz not null default now()
);
alter table public.cip_idea_voice_jobs enable row level security;
revoke all on public.cip_idea_voice_jobs from public, anon, authenticated;
grant select, update on public.cip_idea_voice_jobs to service_role;

create function public.cip_enqueue_idea_voice() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.bucket_id = 'cip-idea-files'
     and new.name ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/([^/]+\.)?(mp3|m4a|ogg|wav|webm)$'
     and new.metadata->>'mimetype' like 'audio/%' then
    insert into public.cip_idea_voice_jobs(object_name, idea_id)
    select new.name, id from public.cip_team_ideas where id = split_part(new.name,'/',1)::uuid
    on conflict do nothing;
  end if;
  return new;
end; $$;
revoke all on function public.cip_enqueue_idea_voice() from public, anon, authenticated;
create trigger cip_enqueue_idea_voice after insert on storage.objects
for each row execute function public.cip_enqueue_idea_voice();

select vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text,'cip_idea_voice_worker');

create function public.cip_claim_idea_voice(worker_token text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  job public.cip_idea_voice_jobs;
  recipient text;
  idea public.cip_team_ideas;
begin
  if worker_token is null or worker_token is distinct from
    (select decrypted_secret from vault.decrypted_secrets where name='cip_idea_voice_worker') then
    return jsonb_build_object('authorized',false);
  end if;
  update public.cip_idea_voice_jobs set state='failed', diagnostic='analysis_attempts_exhausted'
   where state='processing' and attempts >= 5 and run_after <= now();
  select * into job from public.cip_idea_voice_jobs
    where state in ('pending','processing') and run_after <= now() and attempts < 5
    order by run_after limit 1 for update skip locked;
  if not found then return jsonb_build_object('authorized',true); end if;
  select * into idea from public.cip_team_ideas where id=job.idea_id;
  select b.chat_id into recipient from public.cip_bot_bindings b
    join public.cip_profiles p on p.user_id=b.user_id
    where b.active and p.active and p.role='superadm' and b.chat_id=b.telegram_id
      and b.chat_id ~ '^[0-9]+$' and (b.all_companies or b.company_id=idea.company)
    order by b.created_at limit 1;
  update public.cip_idea_voice_jobs set state='processing', attempts=attempts+1, run_after=now()+interval '10 minutes'
    where object_name=job.object_name returning * into job;
  return jsonb_build_object('authorized',true,'job',to_jsonb(job),'recipient',recipient,
    'company',idea.company,'title',idea.title,
    'openai',(select decrypted_secret from vault.decrypted_secrets where name='cip_doquita_openai_v1'),
    'telegram',(select decrypted_secret from vault.decrypted_secrets where name='cip_telegram_bot_token_v1'));
end; $$;
revoke all on function public.cip_claim_idea_voice(text) from public, anon, authenticated;
grant execute on function public.cip_claim_idea_voice(text) to service_role;