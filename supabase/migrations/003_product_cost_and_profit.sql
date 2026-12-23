-- Product Cost & Profit Tracking (Admin-only product cost + sale cost snapshots)

alter table public.items
  add column if not exists cost_paise int null;

alter table public.sales
  add column if not exists total_cost_paise int null;

alter table public.sale_items
  add column if not exists unit_cost_paise int null,
  add column if not exists line_cost_paise int null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'items_cost_paise_non_negative'
  ) then
    alter table public.items
      add constraint items_cost_paise_non_negative check (cost_paise is null or cost_paise >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'sales_total_cost_paise_non_negative'
  ) then
    alter table public.sales
      add constraint sales_total_cost_paise_non_negative check (total_cost_paise is null or total_cost_paise >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'sale_items_unit_cost_paise_non_negative'
  ) then
    alter table public.sale_items
      add constraint sale_items_unit_cost_paise_non_negative check (unit_cost_paise is null or unit_cost_paise >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'sale_items_line_cost_paise_non_negative'
  ) then
    alter table public.sale_items
      add constraint sale_items_line_cost_paise_non_negative check (line_cost_paise is null or line_cost_paise >= 0);
  end if;
end
$$;

-- Prevent Keepers from setting or altering product cost even if catalog editing is enabled for Keepers
create or replace function private.protect_item_cost_for_non_admin()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  if auth.uid() is null then
    return new;
  end if;

  if not private.has_store_role(new.store_id, array['Owner', 'Manager']) then
    if tg_op = 'INSERT' then
      new.cost_paise := null;
    elsif tg_op = 'UPDATE' then
      new.cost_paise := old.cost_paise;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.protect_item_cost_for_non_admin() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1
    from pg_trigger
    where tgname = 'trg_protect_item_cost'
      and tgrelid = 'public.items'::regclass
  ) then
    create trigger trg_protect_item_cost
      before insert or update on public.items
      for each row
      execute function private.protect_item_cost_for_non_admin();
  end if;
end
$$;

create or replace function public.record_sale(
  p_store_id uuid,
  p_payment_method text,
  p_items jsonb,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_actor_name text;
  v_sale_id uuid;
  v_total_paise int := 0;
  v_total_cost_paise int := 0;
  v_has_cost_data boolean := false;
  v_total_items int := 0;
  v_line record;
  v_item public.items%rowtype;
  v_requested_count int := 0;
  v_locked_count int := 0;
  v_is_admin boolean := false;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if not private.is_store_member(p_store_id) then
    raise exception 'You do not have access to this store';
  end if;

  if p_payment_method not in ('Cash', 'UPI') then
    raise exception 'Payment method must be Cash or UPI';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Select at least one item to record a sale';
  end if;

  v_is_admin := private.has_store_role(p_store_id, array['Owner', 'Manager']);

  select full_name into v_actor_name from public.profiles where id = v_uid;
  v_actor_name := coalesce(nullif(trim(v_actor_name), ''), 'Stall Keeper');

  create temp table tmp_sale_lines on commit drop as
  select
    (elem->>'item_id')::uuid as item_id,
    sum((elem->>'quantity')::int)::int as qty
  from jsonb_array_elements(p_items) as elem
  group by (elem->>'item_id')::uuid;

  select count(*) into v_requested_count from tmp_sale_lines;
  if v_requested_count = 0 then
    raise exception 'Select at least one item to record a sale';
  end if;

  if exists (select 1 from tmp_sale_lines where qty is null or qty <= 0) then
    raise exception 'Sold quantity must be greater than zero';
  end if;

  perform id
  from public.items
  where store_id = p_store_id
    and id in (select item_id from tmp_sale_lines)
  order by id
  for update;

  get diagnostics v_locked_count = row_count;
  if v_locked_count <> v_requested_count then
    raise exception 'One or more selected items were not found in this store';
  end if;

  for v_line in
    select t.item_id, t.qty
    from tmp_sale_lines t
    order by t.item_id
  loop
    select * into v_item
    from public.items
    where id = v_line.item_id and store_id = p_store_id;

    if not v_item.is_active then
      raise exception 'Item "%" is archived and cannot be sold', v_item.name;
    end if;

    if v_item.quantity < v_line.qty then
      raise exception 'Insufficient stock for "%": % requested, only % left', v_item.name, v_line.qty, v_item.quantity;
    end if;

    v_total_paise := v_total_paise + (v_item.price_paise * v_line.qty);
    if v_item.cost_paise is not null then
      v_has_cost_data := true;
      v_total_cost_paise := v_total_cost_paise + (v_item.cost_paise * v_line.qty);
    end if;
    v_total_items := v_total_items + v_line.qty;
  end loop;

  insert into public.sales (
    store_id, sold_by_user_id, sold_by_name, payment_method,
    total_paise, total_cost_paise, total_items, note
  )
  values (
    p_store_id,
    v_uid,
    v_actor_name,
    p_payment_method,
    v_total_paise,
    case when v_has_cost_data then v_total_cost_paise else null end,
    v_total_items,
    nullif(trim(coalesce(p_note, '')), '')
  )
  returning id into v_sale_id;

  for v_line in
    select t.item_id, t.qty
    from tmp_sale_lines t
    order by t.item_id
  loop
    update public.items
    set quantity = quantity - v_line.qty,
        updated_at = now()
    where id = v_line.item_id and store_id = p_store_id
    returning * into v_item;

    insert into public.sale_items (
      sale_id, store_id, item_id, item_name_snapshot,
      unit_price_paise, unit_cost_paise, quantity, line_total_paise, line_cost_paise
    )
    values (
      v_sale_id,
      p_store_id,
      v_item.id,
      v_item.name,
      v_item.price_paise,
      v_item.cost_paise,
      v_line.qty,
      v_item.price_paise * v_line.qty,
      case when v_item.cost_paise is not null then v_item.cost_paise * v_line.qty else null end
    );

    insert into public.stock_movements (store_id, item_id, item_name_snapshot, actor_user_id, actor_name, delta, balance_after, reason, reference_sale_id)
    values (p_store_id, v_item.id, v_item.name, v_uid, v_actor_name, -v_line.qty, v_item.quantity, 'Sale', v_sale_id);
  end loop;

  return jsonb_build_object(
    'saleId', v_sale_id,
    'totalPaise', v_total_paise,
    'totalCostPaise', case when v_is_admin and v_has_cost_data then v_total_cost_paise else null end,
    'totalItems', v_total_items,
    'paymentMethod', p_payment_method
  );
end;
$$;

create or replace function public.copy_items_to_store(
  p_source_store_id uuid,
  p_target_store_id uuid,
  p_item_ids uuid[],
  p_starting_quantity int default 0
)
returns int
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_src public.items%rowtype;
  v_new_id uuid;
  v_copied int := 0;
  v_qty int := greatest(0, coalesce(p_starting_quantity, 0));
  v_actor_name text;
  v_copy_cost boolean := false;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_source_store_id = p_target_store_id then
    raise exception 'Source and target stores must be different';
  end if;

  if not private.is_store_member(p_source_store_id) then
    raise exception 'No access to source store';
  end if;

  if not private.can_edit_catalog(p_target_store_id) then
    raise exception 'No permission to add items to target store';
  end if;

  v_copy_cost := private.has_store_role(p_source_store_id, array['Owner', 'Manager'])
    and private.has_store_role(p_target_store_id, array['Owner', 'Manager']);

  select full_name into v_actor_name from public.profiles where id = v_uid;
  v_actor_name := coalesce(nullif(trim(v_actor_name), ''), 'Owner');

  for v_src in
    select *
    from public.items
    where store_id = p_source_store_id
      and id = any(p_item_ids)
      and is_active = true
  loop
    insert into public.items (
      store_id, created_by_user_id, name, category, price_paise, cost_paise,
      quantity, low_stock_threshold, image_path, image_size_bytes, notes
    )
    values (
      p_target_store_id, v_uid, v_src.name, v_src.category, v_src.price_paise,
      case when v_copy_cost then v_src.cost_paise else null end,
      v_qty, v_src.low_stock_threshold, v_src.image_path, v_src.image_size_bytes, v_src.notes
    )
    returning id into v_new_id;

    if v_qty > 0 then
      insert into public.stock_movements (store_id, item_id, item_name_snapshot, actor_user_id, actor_name, delta, balance_after, reason)
      values (p_target_store_id, v_new_id, v_src.name, v_uid, v_actor_name, v_qty, v_qty, 'InitialStock');
    end if;

    v_copied := v_copied + 1;
  end loop;

  return v_copied;
end;
$$;
