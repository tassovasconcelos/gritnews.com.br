create unique index if not exists me_open_table_label_uidx
  on public.orders (tenant_id, lower(btrim(label)))
  where sales_channel = 'bar' and status = 'open' and lower(btrim(label)) like 'mesa %';

create or replace function private.me_move_open_table(
  scope_id uuid,
  order_id uuid,
  expected_label text,
  destination text
) returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  current_order public.orders;
  table_name text := btrim(destination);
  new_label text;
  violated_index text;
begin
  if private.me_operation_role(scope_id) is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if table_name is null or char_length(table_name) not between 1 and 60
    or table_name ~ '[[:cntrl:]]' then
    raise exception 'invalid_destination_table';
  end if;
  new_label := 'Mesa ' || table_name;

  select * into current_order
  from public.orders
  where tenant_id = scope_id and id = order_id
  for update;

  if not found or current_order.status <> 'open' then
    raise exception 'order_not_open';
  end if;
  if current_order.sales_channel <> 'bar' or lower(btrim(current_order.label)) not like 'mesa %' then
    raise exception 'order_not_table';
  end if;
  if current_order.close_requested_at is not null then
    raise exception 'closing_requested';
  end if;
  if current_order.label = new_label then
    return new_label;
  end if;
  if current_order.label is distinct from expected_label then
    raise exception 'order_table_changed';
  end if;

  update public.orders set label = new_label where tenant_id = scope_id and id = order_id;
  insert into public.audit_logs (tenant_id, user_id, action, entity, entity_id, metadata)
  values (scope_id, auth.uid(), 'order_table_changed', 'order', order_id::text,
          jsonb_build_object('from', current_order.label, 'to', new_label));
  return new_label;
exception when unique_violation then
  get stacked diagnostics violated_index = constraint_name;
  if violated_index = 'me_open_table_label_uidx' then
    raise exception 'table_already_open';
  end if;
  raise;
end;
$$;

create or replace function public.me_move_open_table(
  scope_id uuid,
  order_id uuid,
  expected_label text,
  destination text
) returns text
language sql security invoker
set search_path = ''
as $$
  select private.me_move_open_table(scope_id, order_id, expected_label, destination);
$$;

revoke all on function private.me_move_open_table(uuid, uuid, text, text) from public, anon;
revoke all on function public.me_move_open_table(uuid, uuid, text, text) from public, anon;
grant execute on function private.me_move_open_table(uuid, uuid, text, text) to authenticated;
grant execute on function public.me_move_open_table(uuid, uuid, text, text) to authenticated;
