-- Reconciles discount-aware record_sale, soft-archivable sale_items for edit removal,
-- and atomic update_sale / void_sale support without requiring destructive DDL.

alter table public.sale_items
  add column if not exists is_active boolean not null default true;

create or replace function public.record_sale(
  p_store_id uuid,
  p_payment_method text,
  p_items jsonb,
  p_note text,
  p_discount_paise int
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
  v_subtotal_paise int := 0;
  v_discount_paise int := coalesce(p_discount_paise, 0);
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

  if v_discount_paise < 0 then
    raise exception 'Discount cannot be negative';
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

    v_subtotal_paise := v_subtotal_paise + (v_item.price_paise * v_line.qty);
    if v_item.cost_paise is not null then
      v_has_cost_data := true;
      v_total_cost_paise := v_total_cost_paise + (v_item.cost_paise * v_line.qty);
    end if;
    v_total_items := v_total_items + v_line.qty;
  end loop;

  if v_discount_paise > v_subtotal_paise then
    raise exception 'Discount cannot exceed the sale subtotal';
  end if;

  v_total_paise := v_subtotal_paise - v_discount_paise;

  insert into public.sales (
    store_id, sold_by_user_id, sold_by_name, payment_method,
    subtotal_paise, discount_paise, total_paise, total_cost_paise, total_items, note
  )
  values (
    p_store_id,
    v_uid,
    v_actor_name,
    p_payment_method,
    v_subtotal_paise,
    v_discount_paise,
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
    'subtotalPaise', v_subtotal_paise,
    'discountPaise', v_discount_paise,
    'totalPaise', v_total_paise,
    'totalCostPaise', case when v_is_admin and v_has_cost_data then v_total_cost_paise else null end,
    'totalItems', v_total_items,
    'paymentMethod', p_payment_method
  );
end;
$$;

create or replace function public.record_sale(
  p_store_id uuid,
  p_payment_method text,
  p_items jsonb,
  p_note text default null
)
returns jsonb
language sql
security definer
set search_path = pg_catalog, public
as $$
  select public.record_sale(p_store_id, p_payment_method, p_items, p_note, 0);
$$;

create or replace function public.void_sale(p_sale_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_sale public.sales%rowtype;
  v_actor_name text;
  v_si record;
  v_updated public.items%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale not found';
  end if;

  if not private.has_store_role(v_sale.store_id, array['Owner', 'Manager']) then
    raise exception 'Only a store Owner or Manager can void a sale';
  end if;

  if v_sale.status <> 'Completed' then
    raise exception 'Sale is already voided';
  end if;

  select full_name into v_actor_name from public.profiles where id = v_uid;
  v_actor_name := coalesce(nullif(trim(v_actor_name), ''), 'Owner');

  perform id
  from public.items
  where store_id = v_sale.store_id
    and id in (
      select item_id
      from public.sale_items
      where sale_id = p_sale_id
        and is_active = true
        and item_id is not null
    )
  order by id
  for update;

  for v_si in
    select item_id, item_name_snapshot, quantity
    from public.sale_items
    where sale_id = p_sale_id
      and is_active = true
    order by item_id
  loop
    if v_si.item_id is not null then
      update public.items
      set quantity = quantity + v_si.quantity,
          updated_at = now()
      where id = v_si.item_id and store_id = v_sale.store_id
      returning * into v_updated;

      if found then
        insert into public.stock_movements (store_id, item_id, item_name_snapshot, actor_user_id, actor_name, delta, balance_after, reason, reference_sale_id)
        values (v_sale.store_id, v_updated.id, v_updated.name, v_uid, v_actor_name, v_si.quantity, v_updated.quantity, 'VoidRestore', p_sale_id);
      end if;
    end if;
  end loop;

  update public.sales
  set status = 'Voided',
      voided_at = now(),
      voided_by_user_id = v_uid
  where id = p_sale_id;
end;
$$;

create or replace function public.update_sale(
  p_sale_id uuid,
  p_payment_method text,
  p_discount_paise int default 0,
  p_note text default null,
  p_items jsonb default null,
  p_edit_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_sale public.sales%rowtype;
  v_actor_name text;
  v_subtotal_paise int := 0;
  v_discount_paise int := coalesce(p_discount_paise, 0);
  v_total_paise int := 0;
  v_total_cost_paise int := 0;
  v_has_cost_data boolean := false;
  v_total_items int := 0;
  v_diff record;
  v_new_line record;
  v_item public.items%rowtype;
  v_updated public.items%rowtype;
  v_unit_price int;
  v_unit_cost int;
  v_line_name text;
  v_reuse_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_sale from public.sales where id = p_sale_id for update;
  if not found then
    raise exception 'Sale not found';
  end if;

  if not private.has_store_role(v_sale.store_id, array['Owner', 'Manager']) then
    raise exception 'Only a store Owner or Manager can edit a sale';
  end if;

  if p_payment_method not in ('Cash', 'UPI') then
    raise exception 'Payment method must be Cash or UPI';
  end if;

  if v_discount_paise < 0 then
    raise exception 'Discount cannot be negative';
  end if;

  select full_name into v_actor_name from public.profiles where id = v_uid;
  v_actor_name := coalesce(nullif(trim(v_actor_name), ''), 'Owner');

  if v_sale.status <> 'Completed' then
    if p_items is not null then
      raise exception 'Cannot edit items on a voided sale. Stock was already restored.';
    end if;

    update public.sales
    set payment_method = p_payment_method,
        note = nullif(trim(coalesce(p_note, '')), ''),
        edited_at = now(),
        edited_by_user_id = v_uid,
        edit_note = nullif(trim(coalesce(p_edit_note, '')), '')
    where id = p_sale_id;

    return jsonb_build_object(
      'saleId', p_sale_id,
      'status', v_sale.status,
      'paymentMethod', p_payment_method,
      'subtotalPaise', coalesce(v_sale.subtotal_paise, v_sale.total_paise + v_sale.discount_paise),
      'discountPaise', v_sale.discount_paise,
      'totalPaise', v_sale.total_paise,
      'totalItems', v_sale.total_items
    );
  end if;

  if p_items is not null then
    if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
      raise exception 'A sale must have at least one item. Use Void & Return to cancel the entire sale.';
    end if;

    create temp table tmp_old_sale_items on commit drop as
    select
      id,
      item_id,
      item_name_snapshot,
      unit_price_paise,
      unit_cost_paise,
      quantity,
      row_number() over (order by created_at, id) as rn
    from public.sale_items
    where sale_id = p_sale_id
      and is_active = true;

    create temp table tmp_new_sale_items on commit drop as
    select
      row_number() over () as rn,
      case
        when nullif(trim(coalesce(elem->>'item_id', '')), '') is not null
          then (elem->>'item_id')::uuid
        else null
      end as item_id,
      nullif(trim(coalesce(elem->>'item_name_snapshot', '')), '') as item_name_snapshot,
      case
        when elem ? 'unit_price_paise' and nullif(elem->>'unit_price_paise', '') is not null
          then (elem->>'unit_price_paise')::int
        else null
      end as unit_price_paise,
      case
        when elem ? 'unit_cost_paise' and nullif(elem->>'unit_cost_paise', '') is not null
          then (elem->>'unit_cost_paise')::int
        else null
      end as unit_cost_paise,
      (elem->>'quantity')::int as quantity
    from jsonb_array_elements(p_items) as elem;

    if exists (select 1 from tmp_new_sale_items where quantity is null or quantity <= 0) then
      raise exception 'Item quantity must be greater than zero';
    end if;

    if exists (select 1 from tmp_new_sale_items where unit_price_paise is not null and unit_price_paise < 0) then
      raise exception 'Unit price cannot be negative';
    end if;

    if exists (
      select 1 from tmp_new_sale_items
      where item_id is not null
      group by item_id
      having count(*) > 1
    ) then
      raise exception 'Duplicate items are not allowed in the same sale edit payload';
    end if;

    perform id
    from public.items
    where store_id = v_sale.store_id
      and id in (
        select item_id from tmp_old_sale_items where item_id is not null
        union
        select item_id from tmp_new_sale_items where item_id is not null
      )
    order by id
    for update;

    if exists (
      select 1
      from tmp_new_sale_items n
      where n.item_id is not null
        and not exists (
          select 1 from public.items i
          where i.id = n.item_id and i.store_id = v_sale.store_id
        )
    ) then
      raise exception 'One or more selected items were not found in this store';
    end if;

    for v_diff in
      with old_agg as (
        select item_id, sum(quantity)::int as old_qty
        from tmp_old_sale_items
        where item_id is not null
        group by item_id
      ),
      new_agg as (
        select item_id, sum(quantity)::int as new_qty
        from tmp_new_sale_items
        where item_id is not null
        group by item_id
      )
      select
        coalesce(n.item_id, o.item_id) as item_id,
        coalesce(n.new_qty, 0) - coalesce(o.old_qty, 0) as sold_delta
      from old_agg o
      full outer join new_agg n on n.item_id = o.item_id
      where coalesce(n.new_qty, 0) - coalesce(o.old_qty, 0) <> 0
      order by coalesce(n.item_id, o.item_id)
    loop
      select * into v_item
      from public.items
      where id = v_diff.item_id and store_id = v_sale.store_id;

      if v_diff.sold_delta > 0 and v_item.quantity < v_diff.sold_delta then
        raise exception 'Insufficient stock for "%": need % more, only % left',
          v_item.name, v_diff.sold_delta, v_item.quantity;
      end if;

      update public.items
      set quantity = quantity - v_diff.sold_delta,
          updated_at = now()
      where id = v_item.id and store_id = v_sale.store_id
      returning * into v_updated;

      insert into public.stock_movements (
        store_id, item_id, item_name_snapshot, actor_user_id, actor_name,
        delta, balance_after, reason, reference_sale_id
      )
      values (
        v_sale.store_id,
        v_updated.id,
        v_updated.name,
        v_uid,
        v_actor_name,
        -v_diff.sold_delta,
        v_updated.quantity,
        'ManualAdjust',
        p_sale_id
      );
    end loop;

    update public.sale_items
    set is_active = false,
        line_total_paise = 0,
        line_cost_paise = null
    where sale_id = p_sale_id
      and is_active = true;

    for v_new_line in select * from tmp_new_sale_items order by rn loop
      if v_new_line.item_id is not null then
        select * into v_item
        from public.items
        where id = v_new_line.item_id and store_id = v_sale.store_id;

        select
          coalesce(v_new_line.unit_price_paise, o.unit_price_paise, v_item.price_paise),
          coalesce(v_new_line.unit_cost_paise, o.unit_cost_paise, v_item.cost_paise),
          coalesce(v_new_line.item_name_snapshot, o.item_name_snapshot, v_item.name)
        into v_unit_price, v_unit_cost, v_line_name
        from (select 1) dummy
        left join tmp_old_sale_items o on o.item_id = v_new_line.item_id
        limit 1;
      else
        v_unit_price := coalesce(v_new_line.unit_price_paise, 0);
        v_unit_cost := v_new_line.unit_cost_paise;
        v_line_name := coalesce(v_new_line.item_name_snapshot, 'Removed Item');
      end if;

      select id into v_reuse_id
      from tmp_old_sale_items
      where rn = v_new_line.rn;

      if v_reuse_id is not null then
        update public.sale_items
        set item_id = v_new_line.item_id,
            item_name_snapshot = v_line_name,
            unit_price_paise = v_unit_price,
            unit_cost_paise = v_unit_cost,
            quantity = v_new_line.quantity,
            line_total_paise = v_unit_price * v_new_line.quantity,
            line_cost_paise = case when v_unit_cost is not null then v_unit_cost * v_new_line.quantity else null end,
            is_active = true
        where id = v_reuse_id;
      else
        insert into public.sale_items (
          sale_id, store_id, item_id, item_name_snapshot,
          unit_price_paise, unit_cost_paise, quantity, line_total_paise, line_cost_paise, is_active
        )
        values (
          p_sale_id,
          v_sale.store_id,
          v_new_line.item_id,
          v_line_name,
          v_unit_price,
          v_unit_cost,
          v_new_line.quantity,
          v_unit_price * v_new_line.quantity,
          case when v_unit_cost is not null then v_unit_cost * v_new_line.quantity else null end,
          true
        );
      end if;

      v_subtotal_paise := v_subtotal_paise + (v_unit_price * v_new_line.quantity);
      if v_unit_cost is not null then
        v_has_cost_data := true;
        v_total_cost_paise := v_total_cost_paise + (v_unit_cost * v_new_line.quantity);
      end if;
      v_total_items := v_total_items + v_new_line.quantity;
    end loop;
  else
    select
      coalesce(sum(line_total_paise), coalesce(v_sale.subtotal_paise, v_sale.total_paise + v_sale.discount_paise))::int,
      coalesce(sum(quantity), v_sale.total_items)::int,
      coalesce(sum(line_cost_paise), 0)::int,
      bool_or(line_cost_paise is not null)
    into v_subtotal_paise, v_total_items, v_total_cost_paise, v_has_cost_data
    from public.sale_items
    where sale_id = p_sale_id
      and is_active = true;

    if not coalesce(v_has_cost_data, false) and v_sale.total_cost_paise is not null then
      v_has_cost_data := true;
      v_total_cost_paise := v_sale.total_cost_paise;
    end if;
  end if;

  if v_discount_paise > v_subtotal_paise then
    raise exception 'Discount cannot exceed the sale subtotal';
  end if;

  v_total_paise := v_subtotal_paise - v_discount_paise;

  update public.sales
  set payment_method = p_payment_method,
      subtotal_paise = v_subtotal_paise,
      discount_paise = v_discount_paise,
      total_paise = v_total_paise,
      total_cost_paise = case when coalesce(v_has_cost_data, false) then v_total_cost_paise else null end,
      total_items = v_total_items,
      note = nullif(trim(coalesce(p_note, '')), ''),
      edited_at = now(),
      edited_by_user_id = v_uid,
      edit_note = nullif(trim(coalesce(p_edit_note, '')), '')
  where id = p_sale_id;

  return jsonb_build_object(
    'saleId', p_sale_id,
    'status', v_sale.status,
    'paymentMethod', p_payment_method,
    'subtotalPaise', v_subtotal_paise,
    'discountPaise', v_discount_paise,
    'totalPaise', v_total_paise,
    'totalCostPaise', case when coalesce(v_has_cost_data, false) then v_total_cost_paise else null end,
    'totalItems', v_total_items
  );
end;
$$;

revoke all on function public.record_sale(uuid, text, jsonb, text, int) from public, anon;
grant execute on function public.record_sale(uuid, text, jsonb, text, int) to authenticated;
revoke all on function public.record_sale(uuid, text, jsonb, text) from public, anon;
grant execute on function public.record_sale(uuid, text, jsonb, text) to authenticated;
revoke all on function public.void_sale(uuid) from public, anon;
grant execute on function public.void_sale(uuid) to authenticated;
revoke all on function public.update_sale(uuid, text, int, text, jsonb, text) from public, anon;
grant execute on function public.update_sale(uuid, text, int, text, jsonb, text) to authenticated;
