create function public.cip_admin_delete_invite(p_actor uuid,p_invite uuid) returns void
language plpgsql set search_path='' as $$
declare prior_state text;
begin
 if not exists(select 1 from public.cip_profiles where user_id=p_actor and active and role='superadm') then
  raise exception 'Superadmin required';
 end if;
 delete from public.cip_user_invites where id=p_invite and state in ('revoked','accepted')
 returning state into prior_state;
 if not found then raise exception 'Invitation not removable';end if;
 insert into public.cip_access_events(actor_id,action,details)
 values(p_actor,'invite_archived',jsonb_build_object('invitation',p_invite,'previous_state',prior_state,'deleted',true));
end;$$;
revoke all on function public.cip_admin_delete_invite(uuid,uuid) from public,anon,authenticated;
grant execute on function public.cip_admin_delete_invite(uuid,uuid) to service_role;