-- Admin-only Store Expenses (e.g. Fuel Charge, Transport, Packaging, Other)
-- and Cost Settlements (optional settled payments against Total Product Cost).

create table if not exists public.store_expenses (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  created_by_user_id uuid references auth.users(id) on delete set null,
  created_by_name text not null default 'Owner',
  category text not null default 'Other',
  title text not null,
  amount_paise int not null check (amount_paise > 0),
  payment_method text not null default 'Cash' check (payment_method in ('Cash', 'UPI', 'Other')),
  note text,
  incurred_at timestamptz not null default now(),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.store_cost_settlements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  created_by_user_id uuid references auth.users(id) on delete set null,
  created_by_name text not null default 'Owner',
  amount_paise int not null check (amount_paise > 0),
  payment_method text not null default 'Cash' check (payment_method in ('Cash', 'UPI', 'Other')),
  note text,
  settled_at timestamptz not null default now(),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_store_expenses_store_active_date
  on public.store_expenses (store_id, is_active, incurred_at desc);

create index if not exists idx_store_expenses_created_by
  on public.store_expenses (created_by_user_id);

create index if not exists idx_store_cost_settlements_store_active_date
  on public.store_cost_settlements (store_id, is_active, settled_at desc);

create index if not exists idx_store_cost_settlements_created_by
  on public.store_cost_settlements (created_by_user_id);

revoke all on public.store_expenses from anon;
revoke all on public.store_cost_settlements from anon;
grant select, insert, update on public.store_expenses to authenticated;
grant select, insert, update on public.store_cost_settlements to authenticated;

alter table public.store_expenses enable row level security;
alter table public.store_cost_settlements enable row level security;

create policy "store_expenses_admin_select" on public.store_expenses
  for select to authenticated
  using ((select private.has_store_role(store_id, array['Owner', 'Manager'])));

create policy "store_expenses_admin_insert" on public.store_expenses
  for insert to authenticated
  with check ((select private.has_store_role(store_id, array['Owner', 'Manager'])));

create policy "store_expenses_admin_update" on public.store_expenses
  for update to authenticated
  using ((select private.has_store_role(store_id, array['Owner', 'Manager'])))
  with check ((select private.has_store_role(store_id, array['Owner', 'Manager'])));

create policy "store_cost_settlements_admin_select" on public.store_cost_settlements
  for select to authenticated
  using ((select private.has_store_role(store_id, array['Owner', 'Manager'])));

create policy "store_cost_settlements_admin_insert" on public.store_cost_settlements
  for insert to authenticated
  with check ((select private.has_store_role(store_id, array['Owner', 'Manager'])));

create policy "store_cost_settlements_admin_update" on public.store_cost_settlements
  for update to authenticated
  using ((select private.has_store_role(store_id, array['Owner', 'Manager'])))
  with check ((select private.has_store_role(store_id, array['Owner', 'Manager'])));
