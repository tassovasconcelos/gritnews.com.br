create table public.cip_idea_telegram_recipient (
 singleton boolean primary key default true check(singleton),
 user_id uuid not null
);
alter table public.cip_idea_telegram_recipient enable row level security;
revoke all on public.cip_idea_telegram_recipient from public,anon,authenticated;
grant select on public.cip_idea_telegram_recipient to service_role;
insert into public.cip_idea_telegram_recipient(user_id)
select min(b.user_id::text)::uuid from public.cip_bot_bindings b
join public.cip_profiles p using(user_id)
where b.active and p.active and p.role='superadm' and b.chat_id=b.telegram_id and b.chat_id ~ '^[0-9]+$'
having count(*)=1;

create function public.cip_idea_recipient_matches(p_chat text) returns boolean
language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.cip_idea_telegram_recipient s
 join public.cip_bot_bindings b on b.user_id=s.user_id
 join public.cip_profiles p on p.user_id=s.user_id
 where b.active and p.active and p.role='superadm' and b.chat_id=b.telegram_id
 and b.chat_id=p_chat and b.chat_id ~ '^[0-9]+$');
$$;
revoke all on function public.cip_idea_recipient_matches(text) from public,anon,authenticated;
grant execute on function public.cip_idea_recipient_matches(text) to service_role;