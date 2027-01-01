-- ============================================================
-- 009_owner_cash_draws.sql
-- Owner Cash Taken (Personal / Home / Deposit) & Cash Added (Change / Top-up)
-- Adjusts Expected Cash in Drawer WITHOUT affecting business Net Profit
-- ============================================================

create table if not exists public.store_cash_movements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  created_by_user_id uuid references auth.users(id) on delete set null,
  created_by_name text not null default 'Owner',
  movement_type text not null check (movement_type in ('CashOut', 'CashIn')),
  amount_paise int not null check (amount_paise > 0),
  title text not null,
  note text,
  occurred_at timestamptz not null default now(),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_store_cash_movements_store_active_date
  on public.store_cash_movements (store_id, is_active, occurred_at desc);

create index if not exists idx_store_cash_movements_created_by
  on public.store_cash_movements (created_by_user_id);

revoke all on public.store_cash_movements from anon;
grant select, insert, update on public.store_cash_movements to authenticated;

alter table public.store_cash_movements enable row level security;

do $$
begin
  create policy "store_cash_movements_admin_select"
    on public.store_cash_movements
    for select
    to authenticated
    using (private.has_store_role(store_id, array['Owner', 'Manager']));
exception when duplicate_object then null;
end $$;

do $$
begin
  create policy "store_cash_movements_admin_insert"
    on public.store_cash_movements
    for insert
    to authenticated
    with check (private.has_store_role(store_id, array['Owner', 'Manager']));
exception when duplicate_object then null;
end $$;

do $$
begin
  create policy "store_cash_movements_admin_update"
    on public.store_cash_movements
    for update
    to authenticated
    using (private.has_store_role(store_id, array['Owner', 'Manager']))
    with check (private.has_store_role(store_id, array['Owner', 'Manager']));
exception when duplicate_object then null;
end $$;

-- Store snapshot columns on cash closings so reconciled logs preserve Owner Cash In / Out
alter table public.store_cash_closings
  add column if not exists owner_cash_in_paise int not null default 0,
  add column if not exists owner_cash_out_paise int not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'store_cash_closings_owner_in_non_negative'
  ) then
    alter table public.store_cash_closings
      add constraint store_cash_closings_owner_in_non_negative
      check (owner_cash_in_paise >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'store_cash_closings_owner_out_non_negative'
  ) then
    alter table public.store_cash_closings
      add constraint store_cash_closings_owner_out_non_negative
      check (owner_cash_out_paise >= 0);
  end if;
end
$$;
