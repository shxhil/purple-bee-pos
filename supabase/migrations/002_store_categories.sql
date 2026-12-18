-- Custom Store Categories: Per-store customizable categories, ordering & rename/reassign RPCs

create table if not exists public.store_categories (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  name text not null,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create unique index if not exists idx_store_categories_unique_name
  on public.store_categories (store_id, lower(name));

create index if not exists idx_store_categories_store_sort
  on public.store_categories (store_id, sort_order, name);

grant select, insert, update, delete on public.store_categories to authenticated;
grant select, insert, update, delete on public.store_categories to service_role;

alter table public.store_categories enable row level security;

create policy "store_categories_select" on public.store_categories for select to authenticated
  using ((select private.is_store_member(store_id)));

create policy "store_categories_insert" on public.store_categories for insert to authenticated
  with check ((select private.can_edit_catalog(store_id)));

create policy "store_categories_update" on public.store_categories for update to authenticated
  using ((select private.can_edit_catalog(store_id)))
  with check ((select private.can_edit_catalog(store_id)));

create policy "store_categories_delete" on public.store_categories for delete to authenticated
  using ((select private.can_edit_catalog(store_id)));

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'store_categories'
  ) then
    alter publication supabase_realtime add table public.store_categories;
  end if;
end
$$;

-- Backfill custom categories from any existing items per store
insert into public.store_categories (store_id, name, sort_order)
select
  sub.store_id,
  sub.category,
  (row_number() over (partition by sub.store_id order by sub.category)) - 1 as sort_order
from (
  select distinct store_id, trim(category) as category
  from public.items
  where trim(coalesce(category, '')) <> ''
) sub
on conflict do nothing;

create or replace function public.ensure_store_category(
  p_store_id uuid,
  p_name text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_clean text := trim(coalesce(p_name, ''));
  v_id uuid;
  v_next_sort int;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if not private.can_edit_catalog(p_store_id) then
    raise exception 'Permission denied to manage categories in this store';
  end if;

  if length(v_clean) < 1 then
    raise exception 'Category name cannot be empty';
  end if;

  select id into v_id
  from public.store_categories
  where store_id = p_store_id and lower(name) = lower(v_clean);

  if found then
    return v_id;
  end if;

  select coalesce(max(sort_order), -1) + 1 into v_next_sort
  from public.store_categories
  where store_id = p_store_id;

  insert into public.store_categories (store_id, name, sort_order)
  values (p_store_id, v_clean, v_next_sort)
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.rename_store_category(
  p_category_id uuid,
  p_new_name text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_cat public.store_categories%rowtype;
  v_clean text := trim(coalesce(p_new_name, ''));
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if length(v_clean) < 1 then
    raise exception 'Category name cannot be empty';
  end if;

  select * into v_cat from public.store_categories where id = p_category_id for update;
  if not found then
    raise exception 'Category not found';
  end if;

  if not private.can_edit_catalog(v_cat.store_id) then
    raise exception 'Permission denied to rename categories in this store';
  end if;

  if exists (
    select 1 from public.store_categories
    where store_id = v_cat.store_id
      and id <> v_cat.id
      and lower(name) = lower(v_clean)
  ) then
    raise exception 'A category named "%" already exists in this store', v_clean;
  end if;

  update public.store_categories
  set name = v_clean
  where id = v_cat.id;

  update public.items
  set category = v_clean,
      updated_at = now()
  where store_id = v_cat.store_id
    and lower(trim(category)) = lower(trim(v_cat.name));
end;
$$;

create or replace function public.reassign_category_items(
  p_store_id uuid,
  p_old_name text,
  p_new_name text default 'General'
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_uid uuid := auth.uid();
  v_target text := coalesce(nullif(trim(coalesce(p_new_name, '')), ''), 'General');
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if not private.can_edit_catalog(p_store_id) then
    raise exception 'Permission denied to update categories in this store';
  end if;

  update public.items
  set category = v_target,
      updated_at = now()
  where store_id = p_store_id
    and lower(trim(category)) = lower(trim(coalesce(p_old_name, '')));
end;
$$;

revoke all on function public.ensure_store_category(uuid, text) from public, anon;
revoke all on function public.rename_store_category(uuid, text) from public, anon;
revoke all on function public.reassign_category_items(uuid, text, text) from public, anon;

grant execute on function public.ensure_store_category(uuid, text) to authenticated;
grant execute on function public.rename_store_category(uuid, text) to authenticated;
grant execute on function public.reassign_category_items(uuid, text, text) to authenticated;
