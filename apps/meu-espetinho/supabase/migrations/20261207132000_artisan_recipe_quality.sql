-- Product recipes are explicitly created/cloned or revised. Keep the legacy
-- import/RPC contract intact, and serialize these checks with the existing writer.
create or replace function private.me_artisan(a text,s uuid,v jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  mode text:=v->>'recipe_intent'; target_id uuid; source_id uuid;
  key_now uuid; rev integer; recipe private.me_art_sheets; output jsonb; seals jsonb;
begin
  if a<>'availability' then perform private.me_require_feature(s,'production');end if;
  if (a='recipe_save' and mode is not null) or (a='produce' and v?'expected_recipe_revision') then
    if coalesce(private.me_operation_role(s),'') not in ('owner','manager') then raise exception 'forbidden' using errcode='42501';end if;
    key_now:=(v->>'request_id')::uuid;
    if key_now is null then raise exception 'artisan_request_required';end if;
    perform pg_advisory_xact_lock(hashtextextended('me-art-request:'||key_now::text,0));
    perform pg_advisory_xact_lock(hashtextextended('me-art:'||s::text,0));
    -- Let the underlying writer verify existing replay payloads and identity.
    if not exists(select 1 from private.me_art_requests where id=key_now) then
      if a='recipe_save' then
        target_id:=(v->>'product_id')::uuid;
        if mode not in ('create','clone','edit') or target_id is null then raise exception 'artisan_invalid_recipe';end if;
        select * into recipe from private.me_art_sheets where tenant_id=s and product_id=target_id;
        if mode='edit' then
          if recipe.id is null or recipe.revision is distinct from (v->>'expected_recipe_revision')::integer then
            raise exception 'artisan_recipe_changed';
          end if;
        elsif recipe.id is not null then
          raise exception 'artisan_recipe_already_exists';
        end if;
        if mode='clone' then
          source_id:=(v->>'source_recipe_id')::uuid;
          select revision into rev from private.me_art_sheets where tenant_id=s and id=source_id and product_id<>target_id;
          if rev is null or rev is distinct from (v->>'source_recipe_revision')::integer then
            raise exception 'artisan_clone_source_changed';
          end if;
        end if;
      else
        select revision into rev from private.me_art_sheets where tenant_id=s and id=(v->>'recipe_id')::uuid;
        if rev is null or rev is distinct from (v->>'expected_recipe_revision')::integer then
          raise exception 'artisan_recipe_changed';
        end if;
      end if;
    end if;
  end if;
  output:=private.me_artisan_before_features(a,s,v);
  if a='state' then
    -- Badge belongs to a lot, never to the company/product or to a reporting period.
    select coalesce(jsonb_object_agg(b.id::text,jsonb_build_object(
      'status',case
        when b.status='voided' then 'voided'
        when l.blocked then 'blocked'
        when l.expires_on<(now() at time zone 'America/Sao_Paulo')::date then 'expired'
        when l.id is null then 'lot_missing'
        when q.id is null then 'pending'
        when not q.conforming then 'nonconforming'
        when m.revision is distinct from q.method_revision then 'reinspect'
        when m.validated_at is null or coalesce(q.method_snapshot->>'validated_at','')='' then 'method_pending'
        else 'verified' end,
      'lot_code',b.code,'inspection_id',q.id,'method_name',q.method_snapshot->>'name',
      'method_revision',q.method_revision,'checked_at',q.created_at,'recorded_name',p.full_name
    )),'{}'::jsonb) into seals
    from private.me_art_batches b
    join jsonb_array_elements(output->'batches') item on (item->>'id')::uuid=b.id
    left join lateral(select id,blocked,expires_on from private.me_art_product_lots
      where tenant_id=s and batch_id=b.id order by blocked desc,expires_on asc nulls last,id limit 1) l on true
    left join lateral(select * from private.me_art_quality_records
      where tenant_id=s and batch_id=b.id order by created_at desc,id desc limit 1) q on true
    left join private.me_art_quality_methods m on m.tenant_id=s and m.id=q.method_id
    left join public.profiles p on p.id=q.recorded_by
    where b.tenant_id=s;
    output:=jsonb_set(output,'{batchQuality}',seals);
  end if;
  return output;
end $$;
revoke all on function private.me_artisan(text,uuid,jsonb) from public,anon;
grant execute on function private.me_artisan(text,uuid,jsonb) to authenticated;
