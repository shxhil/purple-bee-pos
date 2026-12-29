-- ============================================================
-- 008_cash_reconciliation_and_stock_loss.sql
-- 1. End-of-Day Cash Drawer Reconciliation (store_cash_closings)
-- 2. Damaged / Lost / Sample stock loss metadata & expense RPC
-- ============================================================

create table if not exists public.store_cash_closings (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  created_by_user_id uuid references auth.users(id) on delete set null,
  created_by_name text not null default 'Owner',
  closing_date date not null default current_date,
  opening_float_paise int not null default 0 check (opening_float_paise >= 0),
  cash_sales_paise int not null default 0 check (cash_sales_paise >= 0),
  cash_expenses_paise int not null default 0 check (cash_expenses_paise >= 0),
  cash_settlements_paise int not null default 0 check (cash_settlements_paise >= 0),
  expected_cash_paise int not null default 0,
  counted_cash_paise int not null check (counted_cash_paise >= 0),
  variance_paise int not null default 0,
  note text,
  closed_at timestamptz not null default now(),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_store_cash_closings_store_active_date
  on public.store_cash_closings (store_id, is_active, closed_at desc);

create index if not exists idx_store_cash_closings_created_by
  on public.store_cash_closings (created_by_user_id);

revoke all on public.store_cash_closings from anon;
grant select, insert, update on public.store_cash_closings to authenticated;

alter table public.store_cash_closings enable row level security;

do $$
begin
  create policy "store_cash_closings_admin_select"
    on public.store_cash_closings
    for select
    to authenticated
    using (private.has_store_role(store_id, array['Owner', 'Manager']));
exception when duplicate_object then null;
end $$;

do $$
begin
  create policy "store_cash_closings_admin_insert"
    on public.store_cash_closings
    for insert
    to authenticated
    with check (private.has_store_role(store_id, array['Owner', 'Manager']));
exception when duplicate_object then null;
end $$;

do $$
begin
  create policy "store_cash_closings_admin_update"
    on public.store_cash_closings
    for update
    to authenticated
    using (private.has_store_role(store_id, array['Owner', 'Manager']))
    with check (private.has_store_role(store_id, array['Owner', 'Manager']));
exception when duplicate_object then null;
end $$;

-- Extend stock_movements with structured write-off metadata
alter table public.stock_movements
  add column if not exists loss_type text null,
  add column if not exists cost_impact_paise int null,
  add column if not exists expense_id uuid null references public.store_expenses(id) on delete set null,
  add column if not exists note text null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'stock_movements_loss_type_check'
  ) then
    alter table public.stock_movements
      add constraint stock_movements_loss_type_check
      check (loss_type is null or loss_type in ('Damaged', 'Lost', 'Sample', 'StallUse', 'ManualAdjust'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'stock_movements_cost_impact_non_negative'
  ) then
    alter table public.stock_movements
      add constraint stock_movements_cost_impact_non_negative
      check (cost_impact_paise is null or cost_impact_paise >= 0);
  end if;
end
$$;

create index if not exists idx_stock_movements_expense_id
  on public.stock_movements (expense_id);

-- Atomic RPC for Damaged / Lost / Sample / Stall Use stock write-offs
-- Optionally logs a Manual Expense entry (for Owners/Managers when amount > 0)
create or replace function public.record_stock_write_off(
  p_item_id uuid,
  p_qty_removed int,
  p_loss_type text,
  p_record_expense boolean default true,
  p_expense_paise int default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.items%rowtype;
  v_actor_name text;
  v_next_qty int;
  v_is_admin boolean := false;
  v_clean_type text;
  v_label text;
  v_expense_cat text;
  v_expense_paise int := 0;
  v_expense_id uuid := null;
  v_next_order int := 0;
  v_clean_note text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_qty_removed is null or p_qty_removed <= 0 then
    raise exception 'Quantity removed must be greater than zero.';
  end if;

  v_clean_type := btrim(coalesce(p_loss_type, ''));
  if v_clean_type not in ('Damaged', 'Lost', 'Sample', 'StallUse', 'ManualAdjust') then
    raise exception 'Invalid write-off type.';
  end if;

  select * into v_item from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Item not found';
  end if;

  if not private.can_edit_catalog(v_item.store_id) then
    raise exception 'Permission denied to adjust stock in this store.';
  end if;

  v_next_qty := v_item.quantity - p_qty_removed;
  if v_next_qty < 0 then
    raise exception 'Cannot deduct % pcs (only % left in stock).', p_qty_removed, v_item.quantity;
  end if;

  select full_name into v_actor_name from public.profiles where id = v_uid;
  v_actor_name := coalesce(nullif(btrim(v_actor_name), ''), 'Staff');
  v_is_admin := private.has_store_role(v_item.store_id, array['Owner', 'Manager']);
  v_clean_note := nullif(btrim(coalesce(p_note, '')), '');

  v_label := case v_clean_type
    when 'Damaged' then 'Damaged Stock'
    when 'Lost' then 'Lost Stock'
    when 'Sample' then 'Free Sample'
    when 'StallUse' then 'Stall Use'
    else 'Manual Stock Deduction'
  end;

  v_expense_cat := case v_clean_type
    when 'Damaged' then 'Damaged Stock'
    when 'Lost' then 'Lost Stock'
    when 'Sample' then 'Samples & Promo'
    when 'StallUse' then 'Stall Supplies'
    else 'Other'
  end;

  -- Compute cost impact if item cost is tracked or explicit admin override passed
  if p_expense_paise is not null then
    v_expense_paise := greatest(0, p_expense_paise);
  elsif v_item.cost_paise is not null and v_item.cost_paise > 0 then
    v_expense_paise := v_item.cost_paise * p_qty_removed;
  else
    v_expense_paise := 0;
  end if;

  if p_record_expense and v_expense_paise > 0 then
    -- Ensure expense type exists (only if admin or auto-provisioned by owner store policy)
    if v_is_admin then
      select coalesce(max(sort_order), -1) + 1 into v_next_order
      from public.store_expense_types
      where store_id = v_item.store_id and is_active = true;

      insert into public.store_expense_types (store_id, name, sort_order)
      values (v_item.store_id, v_expense_cat, v_next_order)
      on conflict (store_id, lower(name)) where is_active = true do nothing;

      insert into public.store_expenses (
        store_id,
        created_by_user_id,
        created_by_name,
        category,
        title,
        amount_paise,
        payment_method,
        note,
        incurred_at,
        is_active
      )
      values (
        v_item.store_id,
        v_uid,
        v_actor_name,
        v_expense_cat,
        format('%s: %s (%s pcs)', v_label, v_item.name, p_qty_removed),
        v_expense_paise,
        'Other',
        v_clean_note,
        now(),
        true
      )
      returning id into v_expense_id;
    elsif v_item.cost_paise is not null and v_item.cost_paise > 0 then
      -- Keeper damaged/lost write-off still records Admin cost expense automatically when product cost is known
      select coalesce(max(sort_order), -1) + 1 into v_next_order
      from public.store_expense_types
      where store_id = v_item.store_id and is_active = true;

      insert into public.store_expense_types (store_id, name, sort_order)
      values (v_item.store_id, v_expense_cat, v_next_order)
      on conflict (store_id, lower(name)) where is_active = true do nothing;

      insert into public.store_expenses (
        store_id,
        created_by_user_id,
        created_by_name,
        category,
        title,
        amount_paise,
        payment_method,
        note,
        incurred_at,
        is_active
      )
      values (
        v_item.store_id,
        v_uid,
        v_actor_name,
        v_expense_cat,
        format('%s: %s (%s pcs)', v_label, v_item.name, p_qty_removed),
        v_item.cost_paise * p_qty_removed,
        'Other',
        v_clean_note,
        now(),
        true
      )
      returning id into v_expense_id;
    end if;
  end if;

  update public.items
  set quantity = v_next_qty,
      updated_at = now()
  where id = p_item_id;

  insert into public.stock_movements (
    store_id,
    item_id,
    item_name_snapshot,
    actor_user_id,
    actor_name,
    delta,
    balance_after,
    reason,
    loss_type,
    cost_impact_paise,
    expense_id,
    note
  )
  values (
    v_item.store_id,
    v_item.id,
    v_item.name,
    v_uid,
    v_actor_name,
    -p_qty_removed,
    v_next_qty,
    'ManualAdjust',
    v_clean_type,
    case when v_expense_paise > 0 then v_expense_paise else null end,
    v_expense_id,
    v_clean_note
  );

  return jsonb_build_object(
    'next_qty', v_next_qty,
    'expense_id', v_expense_id,
    'expense_paise', v_expense_paise,
    'expense_category', v_expense_cat
  );
end;
$$;

revoke all on function public.record_stock_write_off(uuid, int, text, boolean, int, text) from public, anon;
grant execute on function public.record_stock_write_off(uuid, int, text, boolean, int, text) to authenticated;
