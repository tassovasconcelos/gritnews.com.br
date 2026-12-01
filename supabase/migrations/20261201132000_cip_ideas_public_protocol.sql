alter table public.cip_team_ideas add column protocol text unique;

create function public.cip_assign_idea_protocol() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  day_code text;
  selected_protocol text;
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
  elsif old.protocol is not null then
    new.protocol := old.protocol;
    new.created_at := old.created_at;
    return new;
  end if;
  day_code := to_char(new.created_at at time zone 'America/Sao_Paulo', 'DDMMYYYY');
  perform pg_advisory_xact_lock(428310, day_code::integer);
  select candidate.code into selected_protocol
  from (
    select 'IdeiaProh-' || lpad(n::text, 3, '0') || '-' || day_code as code
    from generate_series(0, 999) n
    order by random()
  ) candidate
  where not exists (select 1 from public.cip_team_ideas i where i.protocol = candidate.code)
  limit 1;
  if selected_protocol is null then
    raise exception 'Limite diário de protocolos de ideias atingido';
  end if;
  new.protocol := selected_protocol;
  return new;
end;
$$;
revoke all on function public.cip_assign_idea_protocol() from public, anon, authenticated;
create trigger cip_assign_idea_protocol
before insert or update of protocol, created_at on public.cip_team_ideas
for each row execute function public.cip_assign_idea_protocol();

update public.cip_team_ideas set protocol = null where protocol is null;
alter table public.cip_team_ideas alter column protocol set not null;
