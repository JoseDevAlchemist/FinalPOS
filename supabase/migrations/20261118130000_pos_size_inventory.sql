-- Shared size inventory. Review alongside the storefront writers before enabling any product.
begin;

do $$
begin
  if not exists (select 1 from pg_trigger where tgrelid = 'public.product_colors'::regclass
      and tgname = 'pos_project_product_stock' and tgenabled in ('O', 'A'))
    or not exists (select 1 from pg_trigger where tgrelid = 'public.stock_movements'::regclass
      and tgname = 'pos_stock_adjustment_audit' and tgenabled in ('O', 'A'))
  then raise exception 'size_inventory_requires_stock_projection_and_audit'; end if;
end;
$$;

alter table public.products
  add column if not exists publish_to_pos boolean not null default true,
  add column stock_tracking_mode text not null default 'color'
    check (stock_tracking_mode = 'color' or (stock_tracking_mode = 'size' and category = 'shoe'));

grant select (stock_tracking_mode) on public.products to anon, authenticated;

create table public.product_color_sizes (
  id uuid primary key default gen_random_uuid(),
  color_id uuid not null references public.product_colors(id) on delete restrict,
  size_system text not null check (length(size_system) between 1 and 32 and size_system = btrim(size_system)),
  size_label text not null check (length(size_label) between 1 and 32 and size_label = btrim(size_label)),
  stock_quantity integer not null default 0 check (stock_quantity >= 0),
  archived boolean not null default false,
  unique (color_id, size_system, size_label),
  unique (color_id, id)
);

alter table public.product_color_sizes enable row level security;
revoke all on public.product_color_sizes from public, anon, authenticated, service_role;
grant select on public.product_color_sizes to anon, authenticated, service_role;
create policy "Read published sizes" on public.product_color_sizes
  for select to anon, authenticated using (
    not archived and exists (
      select 1 from public.product_colors c join public.products p on p.id = c.product_id
      where c.id = color_id and p.active and p.is_website_published and p.stock_tracking_mode = 'size'
    )
  );
create policy "Staff read sizes" on public.product_color_sizes
  for select to authenticated using (
    public.pos_is_manager() or (public.pos_is_staff() and not archived and exists (
      select 1 from public.product_colors c join public.products p on p.id = c.product_id
      where c.id = color_id and p.active and p.publish_to_pos and p.stock_tracking_mode = 'size'
    ))
  );

-- Existing storefront permissive policies may also match active POS-only rows.
create policy "Respect anonymous website product publication" on public.products
  as restrictive for select to anon using (active and is_website_published);
create policy "Respect authenticated website product publication" on public.products
  as restrictive for select to authenticated using ((active and is_website_published) or public.pos_is_staff());
create policy "Respect website colour publication" on public.product_colors
  as restrictive for select to anon, authenticated
  using (exists (select 1 from public.products p where p.id = product_id));
create policy "Respect website image publication" on public.product_images
  as restrictive for select to anon, authenticated
  using (exists (select 1 from public.product_colors c where c.id = color_id));

do $$
declare relation text;
begin
  foreach relation in array array['pos_sale_items','pos_return_items','stock_movements','pos_stock_adjustments'] loop
    execute format('alter table public.%I add column size_id uuid, add column size_system text, add column size_label text,
      add foreign key (color_id, size_id) references public.product_color_sizes(color_id, id) on delete restrict,
      add check ((size_id is null and size_system is null and size_label is null)
        or (color_id is not null and size_id is not null and size_system is not null and size_label is not null))', relation);
    execute format('create index on public.%I (color_id, size_id) where size_id is not null', relation);
  end loop;
end;
$$;

create function public.pos_guard_size_projection() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'products' then
    if old.stock_tracking_mode = 'size' and new.stock_tracking_mode <> 'size' then
      raise exception 'size_tracking_cannot_be_reverted' using errcode = '23514';
    end if;
    if old.stock_tracking_mode <> new.stock_tracking_mode and exists (
      select 1 from public.product_colors c where c.product_id = new.id
      and c.stock_quantity <> (select coalesce(sum(s.stock_quantity), 0)
        from public.product_color_sizes s where s.color_id = c.id)
    ) then
      raise exception 'size_stock_reconciliation_required' using errcode = '23514';
    end if;
  else
    if tg_op = 'UPDATE' and old.product_id <> new.product_id
      and exists (select 1 from public.product_color_sizes s where s.color_id = old.id) then
      raise exception 'sized_colour_cannot_move_products' using errcode = '23514';
    end if;
    if exists (select 1 from public.products p where p.id = new.product_id and p.stock_tracking_mode = 'size')
      and new.stock_quantity <> (select coalesce(sum(s.stock_quantity), 0)
        from public.product_color_sizes s where s.color_id = new.id) then
      raise exception 'size_stock_requires_size_id' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
create trigger pos_guard_size_mode before update of stock_tracking_mode on public.products
  for each row execute function public.pos_guard_size_projection();
create trigger pos_guard_color_stock_projection before insert or update of stock_quantity, product_id on public.product_colors
  for each row execute function public.pos_guard_size_projection();

create function public.pos_project_size_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Callers take product → colour locks before writing any size row.
  update public.product_colors c set stock_quantity = (
    select coalesce(sum(s.stock_quantity), 0) from public.product_color_sizes s where s.color_id = c.id
  ) where c.id = new.color_id and exists (
    select 1 from public.products p where p.id = c.product_id and p.stock_tracking_mode = 'size'
  );
  return new;
end;
$$;
create trigger pos_project_size_stock after insert or update of stock_quantity on public.product_color_sizes
  for each row execute function public.pos_project_size_stock();

-- Private inventory primitive. The caller owns the movement and its audit.
create function public.pos_change_variant_stock(
  p_product_id uuid, p_color_id uuid, p_size_id uuid, p_delta integer, p_allow_archived boolean
) returns integer language plpgsql security definer set search_path = '' as $$
declare v_mode text; v_after integer;
begin
  select stock_tracking_mode into strict v_mode from public.products where id = p_product_id for update;
  perform id from public.product_colors where id = p_color_id and product_id = p_product_id for update;
  if not found then raise exception 'color_not_found' using errcode = 'P0002'; end if;
  if v_mode = 'size' then
    if p_size_id is null then raise exception 'size_stock_requires_size_id' using errcode = '23514'; end if;
    update public.product_color_sizes set stock_quantity = stock_quantity + p_delta
    where id = p_size_id and color_id = p_color_id and (p_allow_archived or not archived)
      and stock_quantity + p_delta >= 0 returning stock_quantity into v_after;
  elsif p_size_id is null then
    update public.product_colors set stock_quantity = stock_quantity + p_delta
    where id = p_color_id and stock_quantity + p_delta >= 0 returning stock_quantity into v_after;
  end if;
  return v_after;
end;
$$;

revoke all on function public.pos_guard_size_projection(), public.pos_project_size_stock(),
  public.pos_change_variant_stock(uuid,uuid,uuid,integer,boolean) from public, anon, authenticated, service_role;

-- Explicit, replayable allocation of an existing balance. No physical stock
-- moves. The event stores the approved allocation and its source colour IDs.
create function public.pos_manager_enable_size_tracking(p_client_uuid uuid, p_product_id uuid, p_sizes jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if not public.pos_claim_management_request(p_client_uuid, 'product_updated',
    jsonb_build_object('size_tracking_product_id', p_product_id, 'sizes', p_sizes)) then
    return p_product_id;
  end if;
  perform id from public.products where id = p_product_id and category = 'shoe'
    and stock_tracking_mode = 'color' for update;
  if not found then raise exception 'size_tracking_product_unavailable' using errcode = '23514'; end if;
  perform id from public.product_colors where product_id = p_product_id order by id for update;
  if jsonb_typeof(p_sizes) is distinct from 'array' then
    raise exception 'invalid_size_allocation' using errcode = '22023';
  end if;
  if jsonb_array_length(p_sizes) not between 1 and 1000
    or exists (
      select 1 from jsonb_array_elements(p_sizes) as s(value)
      where jsonb_typeof(value->'color_id') is distinct from 'string'
        or jsonb_typeof(value->'size_system') is distinct from 'string'
        or jsonb_typeof(value->'size_label') is distinct from 'string'
        or jsonb_typeof(value->'stock_quantity') is distinct from 'number'
        or coalesce(value->>'stock_quantity','') !~ '^[0-9]+$'
    ) then
    raise exception 'invalid_size_allocation' using errcode = '22023';
  end if;
  -- Do not strand pending colour-only checkouts or returns on a converted balance.
  -- Shared checkout must be quiesced during conversion until it uses this lock order.
  if exists (select 1 from public.pos_sale_items i where i.product_id = p_product_id
      and i.size_id is null and i.color_id is not null
      and i.quantity > (select coalesce(sum(r.quantity),0) from public.pos_return_items r where r.sale_item_id = i.id))
    or exists (select 1 from public.pos_card_payments d cross join lateral jsonb_array_elements(d.items) i
      where d.status in ('prepared','pending','verified','reconciliation') and i->>'product_id' = p_product_id::text)
    or exists (select 1 from public.pos_mpesa_sales d cross join lateral jsonb_array_elements(d.items) i
      where d.status not in ('completed','cancelled') and i->>'product_id' = p_product_id::text)
  then raise exception 'size_tracking_legacy_transactions' using errcode = '23514'; end if;
  if exists (
    select 1 from jsonb_to_recordset(p_sizes) s(color_id uuid)
    where not exists (select 1 from public.product_colors c where c.id = s.color_id and c.product_id = p_product_id)
  ) then raise exception 'invalid_size_colour' using errcode = '23514'; end if;

  insert into public.product_color_sizes(color_id, size_system, size_label, stock_quantity)
    select s.color_id, s.size_system, s.size_label, s.stock_quantity
    from jsonb_to_recordset(p_sizes) s(color_id uuid, size_system text, size_label text, stock_quantity integer);
  update public.products set stock_tracking_mode = 'size' where id = p_product_id;
  update public.pos_management_events set result = jsonb_build_object('id', p_product_id) where client_uuid = p_client_uuid;
  return p_product_id;
end;
$$;
revoke all on function public.pos_manager_enable_size_tracking(uuid,uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.pos_manager_enable_size_tracking(uuid,uuid,jsonb) to authenticated;

-- Register a zero-stock option or change its sellable status. The unique key
-- and request UUID preserve identity across manager/import retries.
create function public.pos_manager_save_size(
  p_client_uuid uuid, p_product_id uuid, p_color_id uuid,
  p_size_system text, p_size_label text, p_archived boolean
) returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_archived is null then raise exception 'invalid_size_status' using errcode = '22023'; end if;
  if not public.pos_claim_management_request(p_client_uuid, 'product_updated',
    jsonb_build_object('product_id', p_product_id, 'color_id', p_color_id,
      'size_system', p_size_system, 'size_label', p_size_label, 'archived', p_archived)) then
    return (select (result->>'id')::uuid from public.pos_management_events where client_uuid = p_client_uuid);
  end if;
  perform id from public.products where id = p_product_id and stock_tracking_mode = 'size' for update;
  if not found then raise exception 'size_tracking_product_unavailable' using errcode = '23514'; end if;
  perform id from public.product_colors where id = p_color_id and product_id = p_product_id for update;
  if not found then raise exception 'color_not_found' using errcode = 'P0002'; end if;
  insert into public.product_color_sizes(color_id, size_system, size_label, archived)
    values(p_color_id, p_size_system, p_size_label, p_archived)
    on conflict (color_id, size_system, size_label) do update set archived = excluded.archived
    returning id into v_id;
  update public.pos_management_events set result = jsonb_build_object('id', v_id) where client_uuid = p_client_uuid;
  return v_id;
end;
$$;
revoke all on function public.pos_manager_save_size(uuid,uuid,uuid,text,text,boolean) from public, anon, authenticated, service_role;
grant execute on function public.pos_manager_save_size(uuid,uuid,uuid,text,text,boolean) to authenticated;

create or replace function public.pos_audit_stock_adjustment()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Sale/return movements stay in the general ledger; only manager-created
  -- opening stock and adjustments enter this audit. Both writes commit together.
  if new.reference_uuid is not null and exists (
    select 1 from public.pos_management_events
    where client_uuid = new.reference_uuid
      and actor_staff_id = new.actor_staff_id
      and kind in ('product_created', 'stock_adjusted')
  ) then
    insert into public.pos_stock_adjustments (
      stock_movement_id, reference_uuid, product_id, color_id, size_id, size_system, size_label, actor_staff_id,
      delta, quantity_before, quantity_after, reason, created_at
    ) values (
      new.id, new.reference_uuid, new.product_id, new.color_id, new.size_id, new.size_system, new.size_label, new.actor_staff_id,
      new.delta, new.quantity_after - new.delta, new.quantity_after, new.reason, new.created_at
    );
  end if;
  return new;
end;
$$;

create function public.pos_manager_adjust_size_stock(p_client_uuid uuid,p_product_id uuid,p_color_id uuid,p_size_id uuid,p_delta integer,p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_after integer; v_actor uuid; v_size public.product_color_sizes%rowtype;
begin
  if p_size_id is null or length(trim(coalesce(p_reason,''))) not between 1 and 200 or p_delta is null or p_delta=0 or p_delta not between -100000 and 100000 then
    raise exception 'invalid_adjustment' using errcode='22023';
  end if;
  if not public.pos_claim_management_request(p_client_uuid,'stock_adjusted',jsonb_build_object('product_id',p_product_id,'color_id',p_color_id,'size_id',p_size_id,'delta',p_delta,'reason',trim(p_reason))) then
    return (select (result->>'stockQuantity')::integer from public.pos_management_events where client_uuid=p_client_uuid);
  end if;
  v_after := public.pos_change_variant_stock(p_product_id, p_color_id, p_size_id, p_delta, true);
  if v_after is null then raise exception 'invalid_variant_or_insufficient_stock' using errcode = '23514'; end if;
  select * into strict v_size from public.product_color_sizes where id = p_size_id;
  select actor_staff_id into v_actor from public.pos_management_events where client_uuid=p_client_uuid;
  insert into public.stock_movements(product_id,color_id,size_id,size_system,size_label,delta,quantity_after,reason,actor_staff_id,reference_uuid)
    values(p_product_id,p_color_id,v_size.id,v_size.size_system,v_size.size_label,p_delta,v_after,trim(p_reason),v_actor,p_client_uuid);
  update public.pos_management_events set result=jsonb_build_object('stockQuantity',v_after) where client_uuid=p_client_uuid;
  return v_after;
end;
$$;
revoke all on function public.pos_manager_adjust_size_stock(uuid,uuid,uuid,uuid,integer,text) from public, anon, authenticated, service_role;
grant execute on function public.pos_manager_adjust_size_stock(uuid,uuid,uuid,uuid,integer,text) to authenticated;

create or replace function public.pos_prepare_mpesa_sale(p_id uuid,p_total integer,p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_staff uuid; v_old public.pos_mpesa_sales%rowtype; v_item record; v_product public.products%rowtype;
  v_size public.product_color_sizes%rowtype;
  v_color public.product_colors%rowtype; v_total bigint:=0; v_items jsonb:='[]'; v_unit integer;
begin
  select id into v_staff from public.pos_users where auth_user_id=auth.uid() and active for share;
  if not found then raise exception 'not_authorized' using errcode='42501'; end if;
  if p_id is null or p_total is null or p_total<=0 or jsonb_typeof(p_items) is distinct from 'array' then raise exception 'invalid_cart' using errcode='22023'; end if;
  if jsonb_array_length(p_items) not between 1 and 100 then raise exception 'invalid_cart' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,7117));
  select * into v_old from public.pos_mpesa_sales where id=p_id;
  if found then
    if v_old.staff_id<>v_staff or v_old.amount<>p_total or v_old.status='cancelled'
      or (select jsonb_agg(jsonb_build_object('product_id',x.product_id,'color_id',x.color_id,'size_id',x.size_id,'quantity',x.quantity,'price_at_sale',x.price_at_sale) order by x.product_id,x.color_id,x.size_id)
        from jsonb_to_recordset(p_items) x(product_id uuid,color_id uuid,size_id uuid,quantity integer,price_at_sale integer))
      is distinct from (select jsonb_agg(jsonb_build_object('product_id',x.product_id,'color_id',x.color_id,'size_id',x.size_id,'quantity',x.quantity,'price_at_sale',x.price_at_sale) order by x.product_id,x.color_id,x.size_id)
        from jsonb_to_recordset(v_old.items) x(product_id uuid,color_id uuid,size_id uuid,quantity integer,price_at_sale integer)) then
      raise exception 'idempotency_mismatch' using errcode='22023';
    end if;
    return jsonb_build_object('saleId',v_old.id,'amount',v_old.amount);
  end if;
  if exists(select 1 from jsonb_to_recordset(p_items) x(product_id uuid,color_id uuid,size_id uuid,quantity numeric,price_at_sale numeric)
    where x.product_id is null or x.color_id is null or x.quantity is null or x.quantity<>trunc(x.quantity) or x.quantity not between 1 and 1000
      or x.price_at_sale is null or x.price_at_sale<>trunc(x.price_at_sale)) then raise exception 'invalid_cart' using errcode='22023'; end if;
  if (select count(*)<>count(distinct (x.color_id,x.size_id)) from jsonb_to_recordset(p_items) x(color_id uuid,size_id uuid)) then raise exception 'duplicate_variant' using errcode='22023'; end if;
  perform id from public.products where id in(select x.product_id from jsonb_to_recordset(p_items) x(product_id uuid)) order by id for update;
  perform id from public.product_colors where id in(select x.color_id from jsonb_to_recordset(p_items) x(color_id uuid)) order by id for update;
  for v_item in select * from jsonb_to_recordset(p_items) x(product_id uuid,color_id uuid,size_id uuid,quantity integer,price_at_sale integer) order by product_id,color_id,size_id loop
    select * into v_product from public.products where id=v_item.product_id and active and publish_to_pos;
    if not found then raise exception 'product_unavailable' using errcode='22023'; end if;
    select * into v_color from public.product_colors where id=v_item.color_id and product_id=v_product.id;
    if not found then raise exception 'color_not_found' using errcode='23514'; end if;
    select * into v_size from public.product_color_sizes where id=v_item.size_id and color_id=v_color.id and not archived;
    if (v_product.stock_tracking_mode = 'size' and (v_size.id is null or v_size.stock_quantity < v_item.quantity))
      or (v_product.stock_tracking_mode = 'color' and (v_item.size_id is not null or v_color.stock_quantity < v_item.quantity))
    then raise exception 'insufficient_stock' using errcode='23514'; end if;
    v_unit:=round(v_product.base_price::numeric*(100-v_product.discount_percent)/100)::integer;
    if v_unit<>v_item.price_at_sale then raise exception 'price_mismatch' using errcode='22023'; end if;
    v_total:=v_total+v_unit::bigint*v_item.quantity;
    v_items:=v_items||jsonb_build_array(jsonb_build_object('product_id',v_product.id,'color_id',v_color.id,'quantity',v_item.quantity,'price_at_sale',v_unit,'name',v_product.name,'color_name',v_color.color_name,'barcode',v_product.barcode)
      || case when v_size.id is null then '{}'::jsonb else
        jsonb_build_object('size_id',v_size.id,'size_system',v_size.size_system,'size_label',v_size.size_label) end);
  end loop;
  if v_total<>p_total or v_total>2147483647 then raise exception 'total_mismatch' using errcode='22023'; end if;
  insert into public.pos_mpesa_sales(id,staff_id,amount,items) values(p_id,v_staff,p_total,v_items);
  return jsonb_build_object('saleId',p_id,'amount',p_total);
end;
$$;

create or replace function public.pos_prepare_card_sale(p_id uuid,p_total integer,p_items jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_staff uuid; v_old public.pos_card_payments%rowtype; v_item record; v_product public.products%rowtype;
  v_size public.product_color_sizes%rowtype;
  v_color public.product_colors%rowtype; v_total bigint:=0; v_items jsonb:='[]'; v_unit integer;
begin
  select id into v_staff from public.pos_users where auth_user_id=auth.uid() and active for share;
  if not found then raise exception 'not_authorized' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_staff::text,7719));
  if exists(select 1 from public.pos_mpesa_sales s join public.pos_mpesa_transactions t on t.sale_id=s.id where s.staff_id=v_staff and t.status in ('initiating','pending','verified','success','reconciliation','manual_pending') and s.status<>'completed') then raise exception 'payment_unresolved' using errcode='23514'; end if;
  if exists(select 1 from public.pos_card_payments where staff_id=v_staff and id<>p_id and status in ('prepared','pending','verified','reconciliation')) then raise exception 'payment_unresolved' using errcode='23514'; end if;
  if p_id is null or p_total is null or p_total<=0 or jsonb_typeof(p_items) is distinct from 'array' then raise exception 'invalid_cart' using errcode='22023'; end if;
  if jsonb_array_length(p_items) not between 1 and 100 then raise exception 'invalid_cart' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,7718));
  select * into v_old from public.pos_card_payments where id=p_id;
  if found then
    if v_old.staff_id<>v_staff or v_old.amount<>p_total or v_old.status='cancelled'
      or (select jsonb_agg(jsonb_build_object('product_id',x.product_id,'color_id',x.color_id,'size_id',x.size_id,'quantity',x.quantity,'price_at_sale',x.price_at_sale) order by x.product_id,x.color_id,x.size_id)
        from jsonb_to_recordset(p_items) x(product_id uuid,color_id uuid,size_id uuid,quantity integer,price_at_sale integer))
      is distinct from (select jsonb_agg(jsonb_build_object('product_id',x.product_id,'color_id',x.color_id,'size_id',x.size_id,'quantity',x.quantity,'price_at_sale',x.price_at_sale) order by x.product_id,x.color_id,x.size_id)
        from jsonb_to_recordset(v_old.items) x(product_id uuid,color_id uuid,size_id uuid,quantity integer,price_at_sale integer)) then
      raise exception 'idempotency_mismatch' using errcode='22023';
    end if;
    return jsonb_build_object('id',v_old.id,'tx_ref',v_old.tx_ref,'amount',v_old.amount,'status',v_old.status);
  end if;
  if exists(select 1 from public.pos_sales where client_uuid=p_id or id=p_id) or exists(select 1 from public.pos_mpesa_sales where id=p_id) then raise exception 'idempotency_mismatch' using errcode='22023'; end if;
  if exists(select 1 from jsonb_to_recordset(p_items) x(product_id uuid,color_id uuid,size_id uuid,quantity numeric,price_at_sale numeric)
    where x.product_id is null or x.color_id is null or x.quantity is null or x.quantity<>trunc(x.quantity) or x.quantity not between 1 and 1000
      or x.price_at_sale is null or x.price_at_sale<>trunc(x.price_at_sale)) then raise exception 'invalid_cart' using errcode='22023'; end if;
  if (select count(*)<>count(distinct (x.color_id,x.size_id)) from jsonb_to_recordset(p_items) x(color_id uuid,size_id uuid)) then raise exception 'duplicate_variant' using errcode='22023'; end if;
  perform id from public.products where id in(select x.product_id from jsonb_to_recordset(p_items) x(product_id uuid)) order by id for update;
  perform id from public.product_colors where id in(select x.color_id from jsonb_to_recordset(p_items) x(color_id uuid)) order by id for update;
  for v_item in select * from jsonb_to_recordset(p_items) x(product_id uuid,color_id uuid,size_id uuid,quantity integer,price_at_sale integer) order by product_id,color_id,size_id loop
    select * into v_product from public.products where id=v_item.product_id and active and publish_to_pos;
    if not found then raise exception 'product_unavailable' using errcode='22023'; end if;
    select * into v_color from public.product_colors where id=v_item.color_id and product_id=v_product.id;
    if not found then raise exception 'color_not_found' using errcode='23514'; end if;
    select * into v_size from public.product_color_sizes where id=v_item.size_id and color_id=v_color.id and not archived;
    if (v_product.stock_tracking_mode = 'size' and (v_size.id is null or v_size.stock_quantity < v_item.quantity))
      or (v_product.stock_tracking_mode = 'color' and (v_item.size_id is not null or v_color.stock_quantity < v_item.quantity))
    then raise exception 'insufficient_stock' using errcode='23514'; end if;
    v_unit:=round(v_product.base_price::numeric*(100-v_product.discount_percent)/100)::integer;
    if v_unit<>v_item.price_at_sale then raise exception 'price_mismatch' using errcode='22023'; end if;
    v_total:=v_total+v_unit::bigint*v_item.quantity;
    v_items:=v_items||jsonb_build_array(jsonb_build_object('product_id',v_product.id,'color_id',v_color.id,'quantity',v_item.quantity,'price_at_sale',v_unit,'name',v_product.name,'color_name',v_color.color_name,'barcode',v_product.barcode)
      || case when v_size.id is null then '{}'::jsonb else
        jsonb_build_object('size_id',v_size.id,'size_system',v_size.size_system,'size_label',v_size.size_label) end);
  end loop;
  if v_total<>p_total or v_total>2147483647 then raise exception 'total_mismatch' using errcode='22023'; end if;
  insert into public.pos_card_payments(id,tx_ref,staff_id,amount,items) values(p_id,'POS-CARD-'||p_id::text,v_staff,p_total,v_items);
  return jsonb_build_object('id',p_id,'tx_ref','POS-CARD-'||p_id::text,'amount',p_total,'status','prepared');
end;
$$;

create or replace function public.pos_record_sale(
  p_client_uuid uuid,
  p_cashier_id uuid,
  p_total_kes integer,
  p_payment_method text,
  p_amount_tendered integer,
  p_items jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.pos_users%rowtype;
  v_sale_id uuid;
  v_product public.products%rowtype;
  v_color public.product_colors%rowtype;
  v_item record;
  v_size public.product_color_sizes%rowtype;
  v_unit integer;
  v_total bigint := 0;
  v_after integer;
  v_card boolean := p_payment_method = 'card';
  v_electronic boolean := p_payment_method in ('mpesa','card');
  v_card_draft public.pos_card_payments%rowtype;
  v_mpesa boolean := p_payment_method = 'mpesa';
  v_draft public.pos_mpesa_sales%rowtype;
begin
  if v_card then
    if auth.role() is distinct from 'service_role' then raise exception 'not_authorized' using errcode='42501'; end if;
    select * into v_card_draft from public.pos_card_payments where id=p_client_uuid for update;
    if not found or v_card_draft.status not in ('verified','completed','reconciliation') or v_card_draft.provider_transaction_id is null
      or v_card_draft.paid_amount is null or v_card_draft.paid_amount < v_card_draft.amount or v_card_draft.staff_id is distinct from p_cashier_id
      or v_card_draft.amount is distinct from p_total_kes or v_card_draft.items is distinct from p_items then
      raise exception 'card_not_verified' using errcode='42501'; end if;
    select * into v_staff from public.pos_users where id=p_cashier_id for share;
  elsif v_mpesa then
    if auth.role() is distinct from 'service_role' then raise exception 'not_authorized' using errcode='42501'; end if;
    select * into v_draft from public.pos_mpesa_sales where id=p_client_uuid for update;
    if not found or v_draft.status='cancelled' or v_draft.staff_id is distinct from p_cashier_id
      or v_draft.amount is distinct from p_total_kes or v_draft.items is distinct from p_items
      or not exists(select 1 from public.pos_mpesa_transactions where sale_id=p_client_uuid and status in ('verified','success')) then
      raise exception 'mpesa_not_verified' using errcode='42501';
    end if;
    select * into v_staff from public.pos_users where id=p_cashier_id for share;
  else
    select * into v_staff from public.pos_users where auth_user_id=auth.uid() and active for share;
    if not found or p_cashier_id is distinct from v_staff.id then raise exception 'not_authorized' using errcode='42501'; end if;
    perform pg_advisory_xact_lock(hashtextextended(v_staff.id::text,7719));
    if exists(select 1 from public.pos_card_payments where staff_id=v_staff.id and status in ('prepared','pending','verified','reconciliation')) then raise exception 'card_payment_unresolved' using errcode='23514'; end if;
  end if;
  if p_client_uuid is null or p_total_kes is null or p_total_kes<0
    or p_payment_method is null or p_payment_method not in ('cash','mpesa','card')
    or (not v_electronic and (p_amount_tendered is null or p_amount_tendered<0)) then
    raise exception 'invalid_cash_sale' using errcode='22023';
  end if;

  -- Claim the UUID before touching stock. A concurrent retry waits here for
  -- the first transaction, then returns false without repricing historical data.
  insert into public.pos_sales (
    id, client_uuid, staff_id, staff_name, subtotal, total,
    payment_method, payment_status, cash_tendered, change_due, paid_at
  ) values (
    case when v_electronic then p_client_uuid else gen_random_uuid() end, p_client_uuid, v_staff.id, v_staff.name, p_total_kes, p_total_kes,
    p_payment_method, 'paid', case when v_electronic then null else p_amount_tendered end, case when v_electronic then null else 0 end, now()
  ) on conflict (client_uuid) do nothing returning id into v_sale_id;

  if v_sale_id is null then
    if v_card and not exists(select 1 from public.pos_sales where id=p_client_uuid and client_uuid=p_client_uuid
      and staff_id=v_staff.id and payment_method='card' and total=p_total_kes) then
      raise exception 'card_sale_conflict' using errcode='23514'; end if;
    if not exists (select 1 from public.pos_sales
      where client_uuid = p_client_uuid and staff_id = v_staff.id) then
      raise exception 'not_authorized' using errcode = '42501';
    end if;
    return false;
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 100 then
    raise exception 'cart_empty_or_too_large' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) i
    where jsonb_typeof(i) is distinct from 'object'
      or jsonb_typeof(i->'product_id') is distinct from 'string'
      or jsonb_typeof(i->'color_id') is distinct from 'string'
      or jsonb_typeof(i->'quantity') is distinct from 'number'
      or jsonb_typeof(i->'price_at_sale') is distinct from 'number'
      or (i->>'quantity') !~ '^[0-9]+$'
      or (i->>'price_at_sale') !~ '^[0-9]+$'
  ) then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  -- Consistent lock order prevents two carts with reversed item order from
  -- deadlocking. Product edits cannot change prices during validation.
  perform p.id from public.products p
    where p.id in (select x.product_id from jsonb_to_recordset(p_items)
      as x(product_id uuid)) order by p.id for update;
  perform c.id from public.product_colors c
    where c.id in (select x.color_id from jsonb_to_recordset(p_items)
      as x(color_id uuid)) order by c.id for update;

  for v_item in select * from jsonb_to_recordset(p_items)
    as x(product_id uuid, color_id uuid, size_id uuid, quantity integer, price_at_sale integer,
      name text, color_name text, barcode text, size_system text, size_label text)
  loop
    if v_item.quantity < 1 or v_item.quantity > 1000 then
      raise exception 'invalid_quantity' using errcode = '22023';
    end if;
    select * into v_product from public.products where id = v_item.product_id and ((active and publish_to_pos) or v_electronic);
    if not found then
      raise exception 'product_unavailable' using errcode = 'P0002';
    end if;
    select * into v_color from public.product_colors
      where id = v_item.color_id and product_id = v_product.id;
    if not found then
      raise exception 'color_not_found' using errcode = 'P0002';
    end if;

    if v_electronic then
      v_unit := v_item.price_at_sale;
      v_product.name := v_item.name;
      v_product.barcode := v_item.barcode;
      v_color.color_name := v_item.color_name;
    else
      v_unit := round(v_product.base_price::numeric * (100 - v_product.discount_percent) / 100)::integer;
    end if;
    if v_item.price_at_sale is distinct from v_unit then
      raise exception 'price_mismatch' using errcode = '22023';
    end if;
    v_total := v_total + v_unit::bigint * v_item.quantity;
    if v_total > 2147483647 then
      raise exception 'total_too_large' using errcode = '22023';
    end if;

    v_after := public.pos_change_variant_stock(v_product.id, v_color.id, v_item.size_id, -v_item.quantity, v_electronic);
    if v_after is null then raise exception 'insufficient_stock:%', v_product.name using errcode = '23514'; end if;
    select * into v_size from public.product_color_sizes where id = v_item.size_id;
    if v_electronic and v_item.size_id is not null then
      if (v_size.size_system, v_size.size_label) is distinct from (v_item.size_system, v_item.size_label) then
        raise exception 'payment_size_snapshot_mismatch' using errcode = '23514';
      end if;
    end if;
    insert into public.stock_movements (
      product_id, color_id, size_id, size_system, size_label, delta, quantity_after, reason, actor_staff_id
    ) values (
      v_product.id, v_color.id, v_size.id, v_size.size_system, v_size.size_label, -v_item.quantity, v_after,
      'sale:' || p_client_uuid::text, v_staff.id
    );
    insert into public.pos_sale_items (
      sale_id, product_id, color_id, size_id, size_system, size_label, name, color_name, barcode,
      unit_price, quantity, line_total
    ) values (
      v_sale_id, v_product.id, v_color.id, v_size.id, v_size.size_system, v_size.size_label,
      v_product.name, v_color.color_name, v_product.barcode, v_unit, v_item.quantity, v_unit * v_item.quantity
    );
  end loop;

  if p_total_kes is distinct from v_total then
    raise exception 'total_mismatch' using errcode = '22023';
  end if;
  if not v_electronic and p_amount_tendered < v_total then
    raise exception 'insufficient_cash' using errcode = '22023';
  end if;
  update public.pos_sales set subtotal = v_total, total = v_total,
    change_due = case when v_electronic then null else p_amount_tendered - v_total end where id = v_sale_id;
  insert into public.pos_sale_audit(sale_id, actor_staff_id, event)
    values (v_sale_id, v_staff.id, case when v_card then 'card_sale_recorded' when v_mpesa then 'mpesa_sale_recorded' else 'cash_sale_recorded' end);
  return true;
end;
$$;

create or replace function public.pos_process_return(p_client_uuid uuid, p_sale_id uuid, p_reason text, p_items jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_manager public.pos_users%rowtype; v_sale public.pos_sales%rowtype;
  v_existing public.pos_returns%rowtype; v_payload jsonb; v_item record;
  v_lines jsonb := '[]'::jsonb; v_total bigint := 0; v_refund integer;
  v_return_id uuid; v_after integer; v_basis numeric;
begin
  select * into v_manager from public.pos_users
    where auth_user_id=auth.uid() and active and role='manager' for share;
  if not found then raise exception 'not_authorized' using errcode='42501'; end if;
  if p_client_uuid is null or p_sale_id is null
    or length(trim(coalesce(p_reason,''))) not between 1 and 500 then
    raise exception 'invalid_return' using errcode='22023';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'invalid_return_items' using errcode='22023'; end if;
  if jsonb_array_length(p_items) not between 1 and 100 then raise exception 'invalid_return_items' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements(p_items) i where jsonb_typeof(i) is distinct from 'object'
    or jsonb_typeof(i->'sale_item_id') is distinct from 'string'
    or jsonb_typeof(i->'quantity') is distinct from 'number'
    or coalesce(i->>'quantity','') !~ '^[0-9]+$') then
    raise exception 'invalid_return_items' using errcode='22023';
  end if;
  select jsonb_agg(jsonb_build_object('sale_item_id',i.sale_item_id,'quantity',i.quantity) order by i.sale_item_id)
    into v_payload from jsonb_to_recordset(p_items) as i(sale_item_id uuid,quantity integer);
  if exists(select 1 from jsonb_to_recordset(v_payload) as i(sale_item_id uuid,quantity integer)
    where i.sale_item_id is null or i.quantity not between 1 and 1000)
    or (select count(*) <> count(distinct i.sale_item_id) from jsonb_to_recordset(v_payload) as i(sale_item_id uuid,quantity integer)) then
    raise exception 'invalid_return_items' using errcode='22023';
  end if;

  -- Serialize this retry key, then all returns against a sale. Different requests
  -- for the same sold quantity cannot both pass the remaining-quantity check.
  perform pg_advisory_xact_lock(hashtextextended(p_client_uuid::text,0));
  select * into v_existing from public.pos_returns where client_uuid=p_client_uuid;
  if found then
    if v_existing.sale_id is distinct from p_sale_id or v_existing.processed_by <> v_manager.id
      or v_existing.reason <> trim(p_reason) or v_existing.request_items is distinct from v_payload then
      raise exception 'idempotency_mismatch' using errcode='22023';
    end if;
    return v_existing.id;
  end if;
  select * into v_sale from public.pos_sales where id=p_sale_id for update;
  if not found then raise exception 'sale_not_found' using errcode='P0002'; end if;
  if v_sale.payment_status <> 'paid' then raise exception 'sale_not_paid' using errcode='22023'; end if;
  select coalesce(sum(line_total::numeric),0) into v_basis from public.pos_sale_items where sale_id=p_sale_id;
  if v_sale.total > v_basis then raise exception 'invalid_sale_amounts' using errcode='22023'; end if;
  if (select count(*) from public.pos_sale_items s join jsonb_to_recordset(v_payload) as i(sale_item_id uuid,quantity integer)
    on i.sale_item_id=s.id where s.sale_id=p_sale_id) <> jsonb_array_length(v_payload) then
    raise exception 'item_not_in_sale' using errcode='22023';
  end if;
  -- Follow the sale/stock RPCs' product-before-colour lock order.
  perform p.id from public.products p where p.id in (
    select s.product_id from public.pos_sale_items s join jsonb_to_recordset(v_payload) as i(sale_item_id uuid,quantity integer) on i.sale_item_id=s.id
  ) order by p.id for update;
  perform c.id from public.product_colors c where c.id in (
    select s.color_id from public.pos_sale_items s join jsonb_to_recordset(v_payload) as i(sale_item_id uuid,quantity integer) on i.sale_item_id=s.id
  ) order by c.id for update;

  for v_item in select s.*, original.size_id, original.size_system, original.size_label, i.quantity as return_quantity
    from public.pos_returnable_items(p_sale_id) s join public.pos_sale_items original on original.id = s.id
    join jsonb_to_recordset(v_payload) as i(sale_item_id uuid,quantity integer) on i.sale_item_id=s.id order by s.id
  loop
    if v_item.returned_quantity + v_item.return_quantity > v_item.quantity then
      raise exception 'return_quantity_exceeded' using errcode='23514';
    end if;
    if v_item.color_id is null or not exists(select 1 from public.product_colors
      where id=v_item.color_id and product_id=v_item.product_id) then
      raise exception 'original_color_missing' using errcode='23514';
    end if;
    v_refund := (floor(v_item.refund_budget::numeric * (v_item.returned_quantity + v_item.return_quantity) / v_item.quantity)
      - floor(v_item.refund_budget::numeric * v_item.returned_quantity / v_item.quantity))::integer;
    v_total := v_total + v_refund;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('sale_item_id',v_item.id,'product_id',v_item.product_id,
      'color_id',v_item.color_id,'size_id',v_item.size_id,
      'size_system',v_item.size_system,'size_label',v_item.size_label,'product_name',v_item.name,'color_name',v_item.color_name,
      'quantity',v_item.return_quantity,'refund_amount',v_refund));
  end loop;
  if v_total + (select coalesce(sum(refund_amount),0) from public.pos_returns where sale_id=p_sale_id) > v_sale.total then
    raise exception 'refund_total_exceeded' using errcode='23514';
  end if;
  insert into public.pos_returns(client_uuid,sale_id,processed_by,processed_by_name,refund_amount,reason,request_items)
    values(p_client_uuid,p_sale_id,v_manager.id,v_manager.name,v_total::integer,trim(p_reason),v_payload) returning id into v_return_id;
  for v_item in select * from jsonb_to_recordset(v_lines)
    as i(sale_item_id uuid,product_id uuid,color_id uuid,size_id uuid,size_system text,size_label text,product_name text,color_name text,quantity integer,refund_amount integer)
  loop
    insert into public.pos_return_items(return_id,sale_item_id,product_id,color_id,size_id,size_system,size_label,product_name,color_name,quantity,refund_amount)
      values(v_return_id,v_item.sale_item_id,v_item.product_id,v_item.color_id,v_item.size_id,v_item.size_system,v_item.size_label,v_item.product_name,v_item.color_name,v_item.quantity,v_item.refund_amount);
    v_after := public.pos_change_variant_stock(v_item.product_id, v_item.color_id, v_item.size_id, v_item.quantity, true);
    if v_after is null then raise exception 'original_size_missing' using errcode = '23514'; end if;
    insert into public.stock_movements(product_id,color_id,size_id,size_system,size_label,delta,quantity_after,reason,actor_staff_id,reference_uuid)
      values(v_item.product_id,v_item.color_id,v_item.size_id,v_item.size_system,v_item.size_label,v_item.quantity,v_after,
        'return:'||v_return_id::text||' '||trim(p_reason),v_manager.id,v_return_id);
  end loop;
  return v_return_id;
end;
$$;

create or replace function public.pos_create_quotation(p_client_uuid uuid,p_customer_name text,p_customer_phone text,p_items jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_staff public.pos_users%rowtype; v_existing public.pos_quotations%rowtype;
  v_payload jsonb; v_item record; v_product public.products%rowtype; v_color public.product_colors%rowtype;
  v_size public.product_color_sizes%rowtype;
  v_unit integer; v_total bigint:=0; v_lines jsonb:='[]'::jsonb; v_id uuid; v_image text;
begin
  select * into v_staff from public.pos_users where auth_user_id=auth.uid() and active for share;
  if not found then raise exception 'not_authorized' using errcode='42501'; end if;
  if p_client_uuid is null or length(trim(coalesce(p_customer_name,''))) not between 1 and 200
    or coalesce(p_customer_phone,'') !~ '^[1-9][0-9]{7,14}$' then raise exception 'invalid_customer' using errcode='22023'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'invalid_items' using errcode='22023'; end if;
  if jsonb_array_length(p_items) not between 1 and 100 then raise exception 'invalid_items' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements(p_items) i where jsonb_typeof(i->'quantity') is distinct from 'number'
    or coalesce(i->>'quantity','') !~ '^[0-9]+$') then raise exception 'invalid_quantity' using errcode='22023'; end if;
  select jsonb_agg(jsonb_build_object('product_id',i.product_id,'color_id',i.color_id,'quantity',i.quantity)
    || case when i.size_id is null then '{}'::jsonb else jsonb_build_object('size_id',i.size_id) end
    order by i.product_id,i.color_id,i.size_id)
    into v_payload from jsonb_to_recordset(p_items) as i(product_id uuid,color_id uuid,size_id uuid,quantity integer);
  if exists(select 1 from jsonb_to_recordset(v_payload) as i(product_id uuid,color_id uuid,size_id uuid,quantity integer)
    where i.product_id is null or i.color_id is null or i.quantity not between 1 and 1000)
    or (select count(*)<>count(distinct (i.product_id,i.color_id,i.size_id)) from jsonb_to_recordset(v_payload) as i(product_id uuid,color_id uuid,size_id uuid,quantity integer)) then
    raise exception 'invalid_items' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_uuid::text,1));
  select * into v_existing from public.pos_quotations where client_uuid=p_client_uuid;
  if found then
    if v_existing.created_by<>v_staff.id or v_existing.customer_name<>trim(p_customer_name)
      or v_existing.customer_phone<>p_customer_phone or v_existing.request_items is distinct from v_payload then
      raise exception 'idempotency_mismatch' using errcode='22023'; end if;
    return v_existing.id;
  end if;
  perform p.id from public.products p where p.id in(select i.product_id from jsonb_to_recordset(v_payload) as i(product_id uuid)) order by p.id for share;
  perform c.id from public.product_colors c where c.id in(select i.color_id from jsonb_to_recordset(v_payload) as i(color_id uuid)) order by c.id for share;
  for v_item in select * from jsonb_to_recordset(v_payload) as i(product_id uuid,color_id uuid,size_id uuid,quantity integer) loop
    select * into v_product from public.products where id=v_item.product_id and active and publish_to_pos;
    if not found then raise exception 'product_unavailable' using errcode='P0002'; end if;
    select * into v_color from public.product_colors where id=v_item.color_id and product_id=v_product.id;
    if not found then raise exception 'color_not_found' using errcode='P0002'; end if;
    select * into v_size from public.product_color_sizes where id = v_item.size_id and color_id = v_color.id and not archived;
    if (v_product.stock_tracking_mode = 'size' and v_size.id is null)
      or (v_product.stock_tracking_mode = 'color' and v_item.size_id is not null)
    then raise exception 'size_not_found' using errcode = 'P0002'; end if;
    v_unit:=round(v_product.base_price::numeric*(100-v_product.discount_percent)/100)::integer;
    v_total:=v_total+v_unit::bigint*v_item.quantity;
    if v_total>2147483647 then raise exception 'total_too_large' using errcode='22023'; end if;
    select image_url into v_image from public.product_images where color_id=v_color.id
      order by (angle='front') desc,sort_order,id limit 1;
    v_lines:=v_lines||jsonb_build_array(jsonb_build_object('name',v_product.name,'color_name',v_color.color_name,
      'size_system',v_size.size_system,'size_label',v_size.size_label,'color_hex',v_color.color_hex,'image_url',v_image,'quantity',v_item.quantity,'unit_price',v_unit,'line_total',v_unit::bigint*v_item.quantity));
  end loop;
  insert into public.pos_quotations(client_uuid,created_by,staff_name,customer_name,customer_phone,subtotal,total,items,request_items)
    values(p_client_uuid,v_staff.id,v_staff.name,trim(p_customer_name),p_customer_phone,v_total::integer,v_total::integer,v_lines,v_payload) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.pos_create_receipt_document(p_client_uuid uuid,p_sale_id uuid,p_customer_name text,p_customer_phone text)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_staff public.pos_users%rowtype; v_sale public.pos_sales%rowtype; v_existing public.pos_receipt_documents%rowtype;
  v_id uuid; v_items jsonb;
begin
  select * into v_staff from public.pos_users where auth_user_id=auth.uid() and active for share;
  if not found then raise exception 'not_authorized' using errcode='42501'; end if;
  if p_client_uuid is null or length(trim(coalesce(p_customer_name,''))) not between 1 and 200
    or coalesce(p_customer_phone,'') !~ '^[1-9][0-9]{7,14}$' then raise exception 'invalid_customer' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_uuid::text,2));
  select * into v_existing from public.pos_receipt_documents where client_uuid=p_client_uuid;
  if found then
    if v_existing.created_by<>v_staff.id or v_existing.sale_id is distinct from p_sale_id or v_existing.customer_name<>trim(p_customer_name)
      or v_existing.customer_phone<>p_customer_phone then raise exception 'idempotency_mismatch' using errcode='22023'; end if;
    return v_existing.id;
  end if;
  select * into v_sale from public.pos_sales where id=p_sale_id and payment_status='paid';
  if not found then raise exception 'paid_sale_not_found' using errcode='P0002'; end if;
  select jsonb_agg(jsonb_build_object('name',i.name,'color_name',i.color_name,'size_system',i.size_system,'size_label',i.size_label,'color_hex',c.color_hex,
    'image_url',(select image_url from public.product_images where color_id=i.color_id order by (angle='front') desc,sort_order,id limit 1),
    'quantity',i.quantity,'unit_price',i.unit_price,'line_total',i.line_total) order by i.id)
    into v_items from public.pos_sale_items i left join public.product_colors c on c.id=i.color_id where i.sale_id=v_sale.id;
  if v_items is null then raise exception 'sale_items_missing' using errcode='22023'; end if;
  insert into public.pos_receipt_documents(client_uuid,sale_id,created_by,staff_name,customer_name,customer_phone,subtotal,discount_amount,total,items,sale_created_at)
    values(p_client_uuid,v_sale.id,v_staff.id,v_sale.staff_name,trim(p_customer_name),p_customer_phone,v_sale.subtotal,v_sale.discount_amount,v_sale.total,v_items,v_sale.created_at) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.pos_return_sale_details(p_sale_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_sale public.pos_sales%rowtype;
begin
  if not public.pos_is_manager() then raise exception 'not_authorized' using errcode='42501'; end if;
  select * into v_sale from public.pos_sales where id=p_sale_id;
  if not found then raise exception 'sale_not_found' using errcode='P0002'; end if;
  if v_sale.payment_status <> 'paid' then raise exception 'sale_not_paid' using errcode='22023'; end if;
  return jsonb_build_object('id',v_sale.id,'staff_name',v_sale.staff_name,'total',v_sale.total,
    'payment_method',v_sale.payment_method,'created_at',v_sale.created_at,
    'items',(select coalesce(jsonb_agg(to_jsonb(i) || jsonb_build_object('size_system', original.size_system, 'size_label', original.size_label) order by i.id),
       '[]'::jsonb) from public.pos_returnable_items(p_sale_id) i join public.pos_sale_items original on original.id = i.id));
end;
$$;

create or replace function public.pos_staff_return_sale_details(p_sale_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_sale public.pos_sales%rowtype;
begin
  if not public.pos_is_staff() then raise exception 'not_authorized' using errcode='42501'; end if;
  select * into v_sale from public.pos_sales where id=p_sale_id;
  if not found then raise exception 'sale_not_found' using errcode='P0002'; end if;
  if v_sale.payment_status <> 'paid' then raise exception 'sale_not_paid' using errcode='22023'; end if;
  return jsonb_build_object('id',v_sale.id,'staff_name',v_sale.staff_name,'total',v_sale.total,
    'payment_method',v_sale.payment_method,'created_at',v_sale.created_at,
    'items',(select coalesce(jsonb_agg(to_jsonb(i) || jsonb_build_object('size_system', original.size_system, 'size_label', original.size_label) order by i.id),
       '[]'::jsonb) from public.pos_returnable_items(p_sale_id) i join public.pos_sale_items original on original.id = i.id));
end;
$$;

commit;
