-- Service-only bridge between verified admin Auth and the normal draft provisioning transaction.
create function private.grit_supervised_owner_access(
 actor uuid, draft_id uuid, e text, target_id uuid default null,
 credential_id uuid default null, credential_hash text default null, reason text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare d private.me_client_onboarding; target auth.users; old_claim text;
 result jsonb; expires timestamptz;
begin
 if not exists(select 1 from public.admin_users a where a.user_id=actor and a.active and a.role='superadmin')
  or exists(select 1 from public.operation_password_requirements r where r.user_id=actor and r.required)
 then raise exception 'forbidden' using errcode='42501';end if;
 select * into d from private.me_client_onboarding where id=draft_id and configuration->>'origin'='grit_setup' for update;
 if not found or d.tenant_id is not null or d.status<>'ready'
  or d.owner_email is distinct from lower(trim(e))
  or exists(select 1 from public.tenants t where t.id=draft_id or t.slug=d.slug)
 then raise exception 'draft_not_ready';end if;
 if (select count(*) from auth.users u where lower(u.email)=d.owner_email)>1
 then raise exception 'account_exists_use_link';end if;
 select * into target from auth.users u where lower(u.email)=d.owner_email;
 if target.id is not null and (
  target.id=actor or exists(select 1 from public.admin_users a where a.user_id=target.id)
  or target.raw_app_meta_data->>'grit_owner_draft' is distinct from draft_id::text
  or target.raw_app_meta_data->>'ops_password_required' is distinct from 'true'
  or exists(select 1 from public.operation_password_requirements r where r.user_id=target.id)
  or exists(select 1 from public.tenants t where t.owner_user_id=target.id)
  or exists(select 1 from public.tenant_users m where m.user_id=target.id)
  or exists(select 1 from public.srp_organizations o where o.owner_user_id=target.id)
  or exists(select 1 from public.srp_members m where m.user_id=target.id)
 ) then raise exception 'account_exists_use_link';end if;
 if target_id is null then return jsonb_build_object('retry_user_id',target.id);end if;
 if target.id is distinct from target_id or target.email_confirmed_at is null or credential_id is null
  or coalesce(credential_hash,'') !~ '^[a-f0-9]{64}$' or length(trim(coalesce(reason,''))) not between 5 and 500
 then raise exception 'draft_not_ready';end if;
 expires:=clock_timestamp()+interval '24 hours';
 insert into public.operation_password_requirements(user_id,app,scope_id,reset_id,required,temporary_hash,issued_at,expires_at,created_by)
 values(target_id,'meu-espetinho',draft_id,credential_id,true,credential_hash,clock_timestamp(),expires,actor);
 -- The actor was verified by the Edge Function and rechecked above; delegate to the exact
 -- same provisioner used by an interactive superadmin, within this transaction only.
 old_claim:=current_setting('request.jwt.claim.sub',true);
 perform set_config('request.jwt.claim.sub',actor::text,true);
 result:=private.grit_client_setup('provision',draft_id,jsonb_build_object('confirmed_email',d.owner_email));
 perform set_config('request.jwt.claim.sub',coalesce(old_claim,''),true);
 insert into public.operation_audit(app,scope_id,actor_id,action,details)
 values('meu-espetinho',draft_id,actor,'account_created_with_temporary_password',
  jsonb_build_object('user_id',target_id,'role','owner','reason',trim(reason),'reset_id',credential_id,'identity_verified_by_admin',true));
 return result||jsonb_build_object('expires_at',expires);
end $$;
create function public.grit_supervised_owner_access(
 actor uuid,draft_id uuid,e text,target_id uuid default null,
 credential_id uuid default null,credential_hash text default null,reason text default null
) returns jsonb language sql security invoker set search_path='' as $$
 select private.grit_supervised_owner_access(actor,draft_id,e,target_id,credential_id,credential_hash,reason)
$$;
revoke all on function private.grit_supervised_owner_access(uuid,uuid,text,uuid,uuid,text,text),public.grit_supervised_owner_access(uuid,uuid,text,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function private.grit_supervised_owner_access(uuid,uuid,text,uuid,uuid,text,text),public.grit_supervised_owner_access(uuid,uuid,text,uuid,uuid,text,text) to service_role;
notify pgrst,'reload schema';
