alter policy idea_read on public.cip_team_ideas to authenticated using (
 public.cip_can_access(company) and (
 author=(select auth.uid()) or exists (
 select 1 from public.cip_profiles p where p.user_id=(select auth.uid())
 and p.active and p.role in ('gestor','diretoria','superadm')
 )));

create function public.cip_disable_bot_on_suspension() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update public.cip_bot_bindings set active=false where user_id=new.user_id and active;
 return new;
end;
$$;
revoke all on function public.cip_disable_bot_on_suspension() from public, anon, authenticated;
create trigger cip_disable_bot_on_suspension after update of active on public.cip_profiles
for each row when (old.active and not new.active)
execute function public.cip_disable_bot_on_suspension();