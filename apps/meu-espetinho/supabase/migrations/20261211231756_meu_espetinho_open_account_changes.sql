create or replace function private.me_change_open_account(
  scope_id uuid,
  account_id uuid,
  expected_label text,
  new_label text,
  cancellation_reason text
) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  account public.orders;
  actor uuid := auth.uid();
  label_next text := btrim(new_label);
  reason text := btrim(cancellation_reason);
begin
  if actor is null or coalesce(private.me_operation_role(scope_id), '') not in ('owner', 'manager') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into account from public.orders
  where tenant_id = scope_id and id = account_id and sales_channel = 'bar'
  for update;
  if not found then raise exception 'order_not_open'; end if;

  if cancellation_reason is not null then
    if label_next is not null or char_length(reason) not between 3 and 500 then
      raise exception 'adjustment_reason_required';
    end if;
    if account.status = 'cancelled' then return 'cancelled'; end if;
    if account.status <> 'open' then raise exception 'order_not_open'; end if;
    if account.label is distinct from expected_label then raise exception 'order_label_changed'; end if;
    if exists (select 1 from public.payments_received where tenant_id = scope_id and order_id = account_id)
      or exists (select 1 from private.me_account_partials where tenant_id = scope_id and order_id = account_id) then
      raise exception 'account_has_payments';
    end if;

    update public.orders set status = 'cancelled', close_requested_at = null
    where tenant_id = scope_id and id = account_id;
    insert into public.audit_logs (tenant_id, user_id, action, entity, entity_id, metadata)
    values (scope_id, actor, 'order_cancelled', 'order', account_id::text,
            jsonb_build_object('label', account.label, 'reason', reason, 'total', account.total));
    return 'cancelled';
  end if;

  if account.status <> 'open' then raise exception 'order_not_open'; end if;
  if account.close_requested_at is not null then raise exception 'closing_requested'; end if;
  if label_next is null or char_length(label_next) not between 1 and 120
    or label_next ~ '[[:cntrl:]]'
    or lower(label_next) like 'mesa %' or lower(btrim(account.label)) like 'mesa %' then
    raise exception 'invalid_account_label';
  end if;
  if account.label = label_next then return label_next; end if;
  if account.label is distinct from expected_label then raise exception 'order_label_changed'; end if;

  perform pg_advisory_xact_lock(hashtextextended(scope_id::text || ':' || lower(label_next), 0));
  if exists (select 1 from public.orders
    where tenant_id = scope_id and sales_channel = 'bar' and status = 'open'
      and lower(btrim(label)) = lower(label_next) and id <> account_id) then
    raise exception 'table_already_open';
  end if;
  update public.orders set label = label_next where tenant_id = scope_id and id = account_id;
  insert into public.audit_logs (tenant_id, user_id, action, entity, entity_id, metadata)
  values (scope_id, actor, 'order_label_changed', 'order', account_id::text,
          jsonb_build_object('from', account.label, 'to', label_next));
  return label_next;
end;
$$;

create or replace function public.me_change_open_account(
  scope_id uuid,
  account_id uuid,
  expected_label text,
  new_label text,
  cancellation_reason text
) returns text
language sql security invoker
set search_path = ''
as $$
  select private.me_change_open_account(scope_id, account_id, expected_label, new_label, cancellation_reason);
$$;

revoke all on function private.me_change_open_account(uuid, uuid, text, text, text) from public, anon;
revoke all on function public.me_change_open_account(uuid, uuid, text, text, text) from public, anon;
grant execute on function private.me_change_open_account(uuid, uuid, text, text, text) to authenticated;
grant execute on function public.me_change_open_account(uuid, uuid, text, text, text) to authenticated;
