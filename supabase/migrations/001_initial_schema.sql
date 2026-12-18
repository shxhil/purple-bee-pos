-- Purple Bee Stall Catalog & POS: Complete Supabase Schema, Storage Bucket, RLS & Atomic RPCs
-- Paste once into Supabase Dashboard -> SQL Editor on a dedicated Supabase project (separate from Social Display).

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- 1. Core Tables
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  location text,
  currency_symbol text not null default '₹',
  join_code text not null unique,
  allow_keeper_catalog_edit boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.store_members (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'Keeper' check (role in ('Owner', 'Manager', 'Keeper')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (store_id, user_id)
);

create table if not exists public.items (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  created_by_user_id uuid references auth.users(id) on delete set null,
  name text not null,
  category text not null default 'General',
  price_paise int not null check (price_paise >= 0),
  quantity int not null default 0 check (quantity >= 0),
  low_stock_threshold int not null default 5 check (low_stock_threshold >= 0),
  image_path text,
  image_size_bytes bigint not null default 0 check (image_size_bytes >= 0),
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  sold_by_user_id uuid references auth.users(id) on delete set null,
  sold_by_name text not null default 'Stall Keeper',
  payment_method text not null check (payment_method in ('Cash', 'UPI')),
  total_paise int not null check (total_paise >= 0),
  total_items int not null check (total_items > 0),
  note text,
  status text not null default 'Completed' check (status in ('Completed', 'Voided')),
  voided_at timestamptz,
  voided_by_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  item_id uuid references public.items(id) on delete set null,
  item_name_snapshot text not null,
  unit_price_paise int not null check (unit_price_paise >= 0),
  quantity int not null check (quantity > 0),
  line_total_paise int not null check (line_total_paise >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  item_id uuid references public.items(id) on delete set null,
  item_name_snapshot text not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_name text not null default 'System',
  delta int not null,
  balance_after int not null check (balance_after >= 0),
  reason text not null check (reason in ('InitialStock', 'Restock', 'Sale', 'VoidRestore', 'ManualAdjust')),
  reference_sale_id uuid references public.sales(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Indexes for fast store filtering and RLS evaluation
create index if not exists idx_store_members_user_active on public.store_members (user_id, is_active);
create index if not exists idx_store_members_store_active on public.store_members (store_id, is_active);
create index if not exists idx_items_store_active_name on public.items (store_id, is_active, name);
create index if not exists idx_items_store_category on public.items (store_id, category);
create index if not exists idx_sales_store_created on public.sales (store_id, created_at desc);
create index if not exists idx_sales_store_status_created on public.sales (store_id, status, created_at desc);
create index if not exists idx_sale_items_sale on public.sale_items (sale_id);
create index if not exists idx_sale_items_store_item on public.sale_items (store_id, item_id);
create index if not exists idx_stock_movements_store_created on public.stock_movements (store_id, created_at desc);
create index if not exists idx_items_created_by on public.items (created_by_user_id);
create index if not exists idx_sale_items_item_id on public.sale_items (item_id);
create index if not exists idx_sales_sold_by on public.sales (sold_by_user_id);
create index if not exists idx_sales_voided_by on public.sales (voided_by_user_id);
create index if not exists idx_stock_movements_actor on public.stock_movements (actor_user_id);
create index if not exists idx_stock_movements_item_id on public.stock_movements (item_id);
create index if not exists idx_stock_movements_ref_sale on public.stock_movements (reference_sale_id);

-- 2. Grants (Data API Exposure)
grant usage on schema public to anon, authenticated, service_role;
revoke all on all tables in schema public from anon;

grant select, insert, update on public.profiles to authenticated;
grant select, update on public.stores to authenticated;
grant select, update, delete on public.store_members to authenticated;
grant select, insert, update, delete on public.items to authenticated;
grant select on public.sales to authenticated;
grant select on public.sale_items to authenticated;
grant select on public.stock_movements to authenticated;
grant select, insert, update, delete on all tables in schema public to service_role;

-- 3. Private Helpers (RLS & Join Code Generation)
create or replace function private.generate_join_code()
returns text
language plpgsql
volatile
set search_path = pg_catalog
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text := 'PB-';
  v_i int;
begin
  for v_i in 1..6 loop
    v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
  end loop;
  return v_code;
end;
$$;

create or replace function private.is_store_member(target_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.store_members
    where store_id = target_store_id
      and user_id = (select auth.uid())
      and is_active = true
  );
$$;

create or replace function private.has_store_role(target_store_id uuid, allowed_roles text[])
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.store_members
    where store_id = target_store_id
      and user_id = (select auth.uid())
      and is_active = true
      and role = any(allowed_roles)
  );
$$;

create or replace function private.can_edit_catalog(target_store_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.store_members sm
    join public.stores s on s.id = sm.store_id
    where sm.store_id = target_store_id
      and sm.user_id = (select auth.uid())
      and sm.is_active = true
      and (
        sm.role in ('Owner', 'Manager')
        or (sm.role = 'Keeper' and s.allow_keeper_catalog_edit = true)
      )
  );
$$;

revoke all on function private.generate_join_code() from public, anon, authenticated;
revoke all on function private.is_store_member(uuid) from public, anon;
revoke all on function private.has_store_role(uuid, text[]) from public, anon;
revoke all on function private.can_edit_catalog(uuid) from public, anon;
grant execute on function private.is_store_member(uuid) to authenticated;
grant execute on function private.has_store_role(uuid, text[]) to authenticated;
grant execute on function private.can_edit_catalog(uuid) to authenticated;

-- 4. Enable Row Level Security & Policies
alter table public.profiles enable row level security;
alter table public.stores enable row level security;
alter table public.store_members enable row level security;
alter table public.items enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.stock_movements enable row level security;

-- Profiles: read self or co-members of a shared store; insert/update self only
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles for select to authenticated
  using (
    id = (select auth.uid())
    or exists (
      select 1
      from public.store_members m1
      join public.store_members m2 on m1.store_id = m2.store_id
      where m1.user_id = (select auth.uid())
        and m1.is_active = true
        and m2.user_id = public.profiles.id
        and m2.is_active = true
    )
  );

drop policy if exists "profiles_insert" on public.profiles;
create policy "profiles_insert" on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));

drop policy if exists "profiles_update" on public.profiles;
create policy "profiles_update" on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Stores: members can view, Owners/Managers can update store settings
drop policy if exists "stores_select" on public.stores;
create policy "stores_select" on public.stores for select to authenticated
  using ((select private.is_store_member(id)));

drop policy if exists "stores_update" on public.stores;
create policy "stores_update" on public.stores for update to authenticated
  using ((select private.has_store_role(id, array['Owner', 'Manager'])))
  with check ((select private.has_store_role(id, array['Owner', 'Manager'])));

-- Store members: members can view co-members; only Owner can change roles/active status or remove members
drop policy if exists "store_members_select" on public.store_members;
create policy "store_members_select" on public.store_members for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_store_member(store_id)));

drop policy if exists "store_members_update" on public.store_members;
create policy "store_members_update" on public.store_members for update to authenticated
  using ((select private.has_store_role(store_id, array['Owner'])))
  with check ((select private.has_store_role(store_id, array['Owner'])));

drop policy if exists "store_members_delete" on public.store_members;
create policy "store_members_delete" on public.store_members for delete to authenticated
  using ((select private.has_store_role(store_id, array['Owner'])) and user_id <> (select auth.uid()));

-- Items: active store members can view catalog; catalog editors can insert/update/delete
drop policy if exists "items_select" on public.items;
create policy "items_select" on public.items for select to authenticated
  using ((select private.is_store_member(store_id)));

drop policy if exists "items_insert" on public.items;
create policy "items_insert" on public.items for insert to authenticated
  with check ((select private.can_edit_catalog(store_id)));

drop policy if exists "items_update" on public.items;
create policy "items_update" on public.items for update to authenticated
  using ((select private.can_edit_catalog(store_id)))
  with check ((select private.can_edit_catalog(store_id)));

drop policy if exists "items_delete" on public.items;
create policy "items_delete" on public.items for delete to authenticated
  using ((select private.has_store_role(store_id, array['Owner', 'Manager'])));

-- Sales, Sale Items, Stock Movements: store members can read; mutations happen via atomic RPCs
drop policy if exists "sales_select" on public.sales;
create policy "sales_select" on public.sales for select to authenticated
  using ((select private.is_store_member(store_id)));

drop policy if exists "sale_items_select" on public.sale_items;
create policy "sale_items_select" on public.sale_items for select to authenticated
  using ((select private.is_store_member(store_id)));

drop policy if exists "stock_movements_select" on public.stock_movements;
create policy "stock_movements_select" on public.stock_movements for select to authenticated
  using ((select private.is_store_member(store_id)));

-- 5. Storage Bucket & Policies (SELECT + INSERT + UPDATE + DELETE)
insert into storage.buckets (id, name, public)
values ('purple-bee-catalog', 'purple-bee-catalog', true)
on conflict (id) do update set public = true;

drop policy if exists "pb_catalog_public_read" on storage.objects;
create policy "pb_catalog_public_read" on storage.objects for select
  using (bucket_id = 'purple-bee-catalog');

drop policy if exists "pb_catalog_member_insert" on storage.objects;
create policy "pb_catalog_member_insert" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'purple-bee-catalog'
    and case
      when (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
        then (select private.can_edit_catalog(((storage.foldername(name))[1])::uuid))
      else false
    end
  );

drop policy if exists "pb_catalog_member_update" on storage.objects;
create policy "pb_catalog_member_update" on storage.objects for update to authenticated
  using (
    bucket_id = 'purple-bee-catalog'
    and case
      when (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
        then (select private.can_edit_catalog(((storage.foldername(name))[1])::uuid))
      else false
    end
  )
  with check (
    bucket_id = 'purple-bee-catalog'
    and case
      when (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
        then (select private.can_edit_catalog(((storage.foldername(name))[1])::uuid))
      else false
    end
  );

drop policy if exists "pb_catalog_member_delete" on storage.objects;
create policy "pb_catalog_member_delete" on storage.objects for delete to authenticated
  using (
    bucket_id = 'purple-bee-catalog'
    and case
      when (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
        then (select private.can_edit_catalog(((storage.foldername(name))[1])::uuid))
      else false
    end
  );

-- 6. Enable Realtime Postgres Changes for Live Multi-Device Stock & Sales Sync
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'items'
  ) then
    alter publication supabase_realtime add table public.items;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'sales'
  ) then
    alter publication supabase_realtime add table public.sales;
  end if;
end
$$;

-- 7. RPC Functions (Store Bootstrap, Multi-Store Joining, Atomic Sales & Restocks)
create or replace function public.sync_my_profile(p_full_name text default null)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_meta_name text;
  v_name text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select email, raw_user_meta_data->>'full_name'
  into v_email, v_meta_name
  from auth.users
  where id = v_uid;

  v_name := coalesce(
    nullif(trim(coalesce(p_full_name, '')), ''),
    nullif(trim(coalesce(v_meta_name, '')), ''),
    split_part(coalesce(v_email, 'Keeper'), '@', 1)
  );

  insert into public.profiles (id, full_name, email)
  values (v_uid, v_name, v_email)
  on conflict (id) do update
    set full_name = coalesce(nullif(trim(coalesce(p_full_name, '')), ''), public.profiles.full_name),
        email = coalesce(excluded.email, public.profiles.email),
        updated_at = now();
end;
$$;

create or replace function public.create_offline_store(
  p_store_name text,
  p_location text default null,
  p_currency_symbol text default '₹',
  p_allow_keeper_catalog_edit boolean default false,
  p_full_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_store_id uuid;
  v_slug text;
  v_join_code text;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if length(trim(coalesce(p_store_name, ''))) < 2 then
    raise exception 'Store name must be at least 2 characters';
  end if;

  perform public.sync_my_profile(p_full_name);

  v_slug := regexp_replace(lower(trim(p_store_name)), '[^a-z0-9]+', '-', 'g');
  v_slug := trim(both '-' from v_slug);
  if v_slug = '' then
    v_slug := 'purple-bee-stall';
  end if;
  v_slug := v_slug || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 5);

  loop
    v_join_code := private.generate_join_code();
    exit when not exists (select 1 from public.stores where join_code = v_join_code);
  end loop;

  insert into public.stores (name, slug, location, currency_symbol, join_code, allow_keeper_catalog_edit)
  values (
    trim(p_store_name),
    v_slug,
    nullif(trim(coalesce(p_location, '')), ''),
    coalesce(nullif(trim(coalesce(p_currency_symbol, '')), ''), '₹'),
    v_join_code,
    coalesce(p_allow_keeper_catalog_edit, false)
  )
  returning id into v_store_id;

  insert into public.store_members (store_id, user_id, role, is_active)
  values (v_store_id, v_uid, 'Owner', true);

  return v_store_id;
end;
$$;

create or replace function public.join_store_with_code(
  p_join_code text,
  p_full_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid := auth.uid();
  v_store public.stores%rowtype;
  v_existing public.store_members%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  perform public.sync_my_profile(p_full_name);

  select * into v_store
  from public.stores
  where upper(join_code) = upper(trim(coalesce(p_join_code, '')));

  if not found then
    raise exception 'Invalid store join code. Please ask the store owner for the current code.';
  end if;

  select * into v_existing
  from public.store_members
  where store_id = v_store.id and user_id = v_uid;

  if found then
    if not v_existing.is_active then
      raise exception 'Your access to this store is currently deactivated. Contact the store owner.';
    end if;
    return v_store.id;
  end if;

  insert into public.store_members (store_id, user_id, role, is_active)
  values (v_store.id, v_uid, 'Keeper', true);

  return v_store.id;
end;
$$;

create or replace function public.regenerate_store_join_code(p_store_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_code text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if not private.has_store_role(p_store_id, array['Owner']) then
    raise exception 'Only a store Owner can regenerate the join code';
  end if;

  loop
    v_code := private.generate_join_code();
    exit when not exists (select 1 from public.stores where join_code = v_code);
  end loop;

  update public.stores
  set join_code = v_code, updated_at = now()
  where id = p_store_id;

  return v_code;
end;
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
  v_total_items int := 0;
  v_line record;
  v_item public.items%rowtype;
  v_requested_count int := 0;
  v_locked_count int := 0;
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

  select full_name into v_actor_name from public.profiles where id = v_uid;
  v_actor_name := coalesce(nullif(trim(v_actor_name), ''), 'Stall Keeper');

  -- Aggregate requested lines per item_id and validate quantities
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

  -- Lock rows in deterministic ID order to avoid deadlocks across concurrent keepers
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
    v_total_items := v_total_items + v_line.qty;
  end loop;

  insert into public.sales (store_id, sold_by_user_id, sold_by_name, payment_method, total_paise, total_items, note)
  values (p_store_id, v_uid, v_actor_name, p_payment_method, v_total_paise, v_total_items, nullif(trim(coalesce(p_note, '')), ''))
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

    insert into public.sale_items (sale_id, store_id, item_id, item_name_snapshot, unit_price_paise, quantity, line_total_paise)
    values (v_sale_id, p_store_id, v_item.id, v_item.name, v_item.price_paise, v_line.qty, v_item.price_paise * v_line.qty);

    insert into public.stock_movements (store_id, item_id, item_name_snapshot, actor_user_id, actor_name, delta, balance_after, reason, reference_sale_id)
    values (p_store_id, v_item.id, v_item.name, v_uid, v_actor_name, -v_line.qty, v_item.quantity, 'Sale', v_sale_id);
  end loop;

  return jsonb_build_object(
    'saleId', v_sale_id,
    'totalPaise', v_total_paise,
    'totalItems', v_total_items,
    'paymentMethod', p_payment_method
  );
end;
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

  -- Lock item rows deterministically before restoring stock
  perform id
  from public.items
  where store_id = v_sale.store_id
    and id in (select item_id from public.sale_items where sale_id = p_sale_id and item_id is not null)
  order by id
  for update;

  for v_si in
    select item_id, item_name_snapshot, quantity
    from public.sale_items
    where sale_id = p_sale_id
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

create or replace function public.adjust_item_stock(
  p_item_id uuid,
  p_delta int,
  p_reason text default 'Restock'
)
returns int
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_item public.items%rowtype;
  v_actor_name text;
  v_next_qty int;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_delta = 0 then
    raise exception 'Stock adjustment cannot be zero';
  end if;

  if p_reason not in ('InitialStock', 'Restock', 'ManualAdjust') then
    raise exception 'Invalid stock movement reason';
  end if;

  select * into v_item from public.items where id = p_item_id for update;
  if not found then
    raise exception 'Item not found';
  end if;

  if not private.can_edit_catalog(v_item.store_id) then
    raise exception 'Permission denied to adjust stock in this store';
  end if;

  v_next_qty := v_item.quantity + p_delta;
  if v_next_qty < 0 then
    raise exception 'Stock cannot go below 0 (current stock: %)', v_item.quantity;
  end if;

  select full_name into v_actor_name from public.profiles where id = v_uid;
  v_actor_name := coalesce(nullif(trim(v_actor_name), ''), 'Staff');

  update public.items
  set quantity = v_next_qty,
      updated_at = now()
  where id = p_item_id;

  insert into public.stock_movements (store_id, item_id, item_name_snapshot, actor_user_id, actor_name, delta, balance_after, reason)
  values (v_item.store_id, v_item.id, v_item.name, v_uid, v_actor_name, p_delta, v_next_qty, p_reason);

  return v_next_qty;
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
      store_id, created_by_user_id, name, category, price_paise,
      quantity, low_stock_threshold, image_path, image_size_bytes, notes
    )
    values (
      p_target_store_id, v_uid, v_src.name, v_src.category, v_src.price_paise,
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

revoke all on function public.sync_my_profile(text) from public, anon;
revoke all on function public.create_offline_store(text, text, text, boolean, text) from public, anon;
revoke all on function public.join_store_with_code(text, text) from public, anon;
revoke all on function public.regenerate_store_join_code(uuid) from public, anon;
revoke all on function public.record_sale(uuid, text, jsonb, text) from public, anon;
revoke all on function public.void_sale(uuid) from public, anon;
revoke all on function public.adjust_item_stock(uuid, int, text) from public, anon;
revoke all on function public.copy_items_to_store(uuid, uuid, uuid[], int) from public, anon;

grant execute on function public.sync_my_profile(text) to authenticated;
grant execute on function public.create_offline_store(text, text, text, boolean, text) to authenticated;
grant execute on function public.join_store_with_code(text, text) to authenticated;
grant execute on function public.regenerate_store_join_code(uuid) to authenticated;
grant execute on function public.record_sale(uuid, text, jsonb, text) to authenticated;
grant execute on function public.void_sale(uuid) to authenticated;
grant execute on function public.adjust_item_stock(uuid, int, text) to authenticated;
grant execute on function public.copy_items_to_store(uuid, uuid, uuid[], int) to authenticated;
