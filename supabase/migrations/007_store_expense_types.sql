-- ============================================================
-- 007_store_expense_types.sql
-- Per-store Admin-managed custom Expense Types
-- ============================================================

create table if not exists public.store_expense_types (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_store_expense_types_store_lower_name
  on public.store_expense_types (store_id, lower(name))
  where is_active = true;

create index if not exists idx_store_expense_types_store_sort
  on public.store_expense_types (store_id, is_active, sort_order, name);

alter table public.store_expense_types enable row level security;

do $$
begin
  create policy "store_expense_types_select_admin"
    on public.store_expense_types
    for select
    to authenticated
    using (private.has_store_role(store_id, array['Owner', 'Manager']));
exception when duplicate_object then null;
end $$;

do $$
begin
  create policy "store_expense_types_insert_admin"
    on public.store_expense_types
    for insert
    to authenticated
    with check (private.has_store_role(store_id, array['Owner', 'Manager']));
exception when duplicate_object then null;
end $$;

do $$
begin
  create policy "store_expense_types_update_admin"
    on public.store_expense_types
    for update
    to authenticated
    using (private.has_store_role(store_id, array['Owner', 'Manager']))
    with check (private.has_store_role(store_id, array['Owner', 'Manager']));
exception when duplicate_object then null;
end $$;

-- Seed default expense types for all existing stores
insert into public.store_expense_types (store_id, name, sort_order)
select s.id, d.name, d.sort_order
from public.stores s
cross join (
  values
    ('Fuel Charge', 0),
    ('Transport', 1),
    ('Packaging', 2),
    ('Stall Rent', 3),
    ('Food & Tea', 4),
    ('Other', 5)
) as d(name, sort_order)
on conflict (store_id, lower(name)) where is_active = true do nothing;

-- Also backfill any distinct custom expense categories already recorded on store_expenses
insert into public.store_expense_types (store_id, name, sort_order)
select distinct on (e.store_id, lower(btrim(e.category)))
  e.store_id,
  left(regexp_replace(btrim(e.category), '\s+', ' ', 'g'), 40) as clean_name,
  100
from public.store_expenses e
where e.is_active = true
  and char_length(btrim(e.category)) between 1 and 40
on conflict (store_id, lower(name)) where is_active = true do nothing;

-- Seed defaults automatically when a new store is created
create or replace function public.seed_default_store_expense_types()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.store_expense_types (store_id, name, sort_order)
  values
    (new.id, 'Fuel Charge', 0),
    (new.id, 'Transport', 1),
    (new.id, 'Packaging', 2),
    (new.id, 'Stall Rent', 3),
    (new.id, 'Food & Tea', 4),
    (new.id, 'Other', 5)
  on conflict (store_id, lower(name)) where is_active = true do nothing;
  return new;
end;
$$;

do $$
begin
  create trigger trg_seed_default_store_expense_types
    after insert on public.stores
    for each row
    execute function public.seed_default_store_expense_types();
exception when duplicate_object then null;
end $$;

create or replace function public.ensure_store_expense_type(
  p_store_id uuid,
  p_name text
)
returns uuid
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_name text;
  v_id uuid;
  v_next_order integer;
begin
  if not private.has_store_role(p_store_id, array['Owner', 'Manager']) then
    raise exception 'Only store Owners or Managers can manage expense types.';
  end if;

  v_name := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    raise exception 'Expense type name must be between 1 and 40 characters.';
  end if;

  select id into v_id
  from public.store_expense_types
  where store_id = p_store_id
    and is_active = true
    and lower(name) = lower(v_name)
  limit 1;

  if v_id is not null then
    return v_id;
  end if;

  select coalesce(max(sort_order), -1) + 1 into v_next_order
  from public.store_expense_types
  where store_id = p_store_id
    and is_active = true;

  select id into v_id
  from public.store_expense_types
  where store_id = p_store_id
    and is_active = false
    and lower(name) = lower(v_name)
  limit 1;

  if v_id is not null then
    update public.store_expense_types
    set is_active = true,
        name = v_name,
        sort_order = v_next_order
    where id = v_id;
    return v_id;
  end if;

  insert into public.store_expense_types (store_id, name, sort_order)
  values (p_store_id, v_name, v_next_order)
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.rename_store_expense_type(
  p_expense_type_id uuid,
  p_new_name text
)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_store_id uuid;
  v_old_name text;
  v_is_active boolean;
  v_new_name text;
begin
  select store_id, name, is_active
    into v_store_id, v_old_name, v_is_active
  from public.store_expense_types
  where id = p_expense_type_id;

  if v_store_id is null or not v_is_active then
    raise exception 'Expense type not found.';
  end if;

  if not private.has_store_role(v_store_id, array['Owner', 'Manager']) then
    raise exception 'Only store Owners or Managers can rename expense types.';
  end if;

  v_new_name := regexp_replace(btrim(coalesce(p_new_name, '')), '\s+', ' ', 'g');
  if char_length(v_new_name) < 1 or char_length(v_new_name) > 40 then
    raise exception 'Expense type name must be between 1 and 40 characters.';
  end if;

  if exists (
    select 1
    from public.store_expense_types
    where store_id = v_store_id
      and is_active = true
      and id <> p_expense_type_id
      and lower(name) = lower(v_new_name)
  ) then
    raise exception 'An expense type named "%" already exists.', v_new_name;
  end if;

  update public.store_expense_types
  set name = v_new_name
  where id = p_expense_type_id;

  update public.store_expenses
  set category = v_new_name,
      updated_at = now()
  where store_id = v_store_id
    and is_active = true
    and lower(category) = lower(v_old_name);
end;
$$;

create or replace function public.delete_store_expense_type(
  p_expense_type_id uuid,
  p_reassign_to text default null
)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_store_id uuid;
  v_old_name text;
  v_is_active boolean;
  v_target text;
begin
  select store_id, name, is_active
    into v_store_id, v_old_name, v_is_active
  from public.store_expense_types
  where id = p_expense_type_id;

  if v_store_id is null or not v_is_active then
    raise exception 'Expense type not found.';
  end if;

  if not private.has_store_role(v_store_id, array['Owner', 'Manager']) then
    raise exception 'Only store Owners or Managers can remove expense types.';
  end if;

  v_target := nullif(regexp_replace(btrim(coalesce(p_reassign_to, '')), '\s+', ' ', 'g'), '');

  if v_target is not null then
    if lower(v_target) = lower(v_old_name) then
      raise exception 'Replacement expense type must be different.';
    end if;

    perform public.ensure_store_expense_type(v_store_id, v_target);

    update public.store_expenses
    set category = v_target,
        updated_at = now()
    where store_id = v_store_id
      and is_active = true
      and lower(category) = lower(v_old_name);
  elsif exists (
    select 1
    from public.store_expenses
    where store_id = v_store_id
      and is_active = true
      and lower(category) = lower(v_old_name)
  ) then
    raise exception 'Choose a replacement expense type for existing entries before removing this type.';
  end if;

  update public.store_expense_types
  set is_active = false
  where id = p_expense_type_id;
end;
$$;

create or replace function public.reorder_store_expense_types(
  p_store_id uuid,
  p_ordered_ids uuid[]
)
returns void
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
begin
  if not private.has_store_role(p_store_id, array['Owner', 'Manager']) then
    raise exception 'Only store Owners or Managers can reorder expense types.';
  end if;

  update public.store_expense_types t
  set sort_order = ordered.ord - 1
  from unnest(p_ordered_ids) with ordinality as ordered(id, ord)
  where t.id = ordered.id
    and t.store_id = p_store_id
    and t.is_active = true;
end;
$$;

revoke all on function public.seed_default_store_expense_types() from public, anon, authenticated;
revoke all on function public.ensure_store_expense_type(uuid, text) from public, anon;
revoke all on function public.rename_store_expense_type(uuid, text) from public, anon;
revoke all on function public.delete_store_expense_type(uuid, text) from public, anon;
revoke all on function public.reorder_store_expense_types(uuid, uuid[]) from public, anon;

grant execute on function public.ensure_store_expense_type(uuid, text) to authenticated;
grant execute on function public.rename_store_expense_type(uuid, text) to authenticated;
grant execute on function public.delete_store_expense_type(uuid, text) to authenticated;
grant execute on function public.reorder_store_expense_types(uuid, uuid[]) to authenticated;
