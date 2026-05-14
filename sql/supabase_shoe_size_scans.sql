-- ShoesX AI size finder migration
-- Adds scan history table + optional storage buckets for scan/debug images.
-- VIVA-SHOW: AI scan history database. This records each manual, marker, or depth size recommendation.

create extension if not exists pgcrypto;

create table if not exists public.shoe_size_scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  gender text,
  category text,
  fit_preference text,
  scan_mode text not null check (scan_mode in ('marker', 'depth', 'manual')),
  foot_length_cm numeric(6,3) not null,
  foot_width_cm numeric(6,3) not null,
  effective_length_cm numeric(6,3),
  recommended_uk numeric(5,2),
  recommended_eu numeric(5,2),
  recommended_us numeric(5,2),
  confidence numeric(5,4) not null default 0,
  image_path text,
  debug_path text,
  created_at timestamptz not null default now()
);

alter table public.shoe_size_scans
  add column if not exists user_id uuid references auth.users(id) on delete set null,
  add column if not exists gender text,
  add column if not exists category text,
  add column if not exists fit_preference text,
  add column if not exists scan_mode text,
  add column if not exists foot_length_cm numeric(6,3),
  add column if not exists foot_width_cm numeric(6,3),
  add column if not exists effective_length_cm numeric(6,3),
  add column if not exists recommended_uk numeric(5,2),
  add column if not exists recommended_eu numeric(5,2),
  add column if not exists recommended_us numeric(5,2),
  add column if not exists confidence numeric(5,4) not null default 0,
  add column if not exists image_path text,
  add column if not exists debug_path text,
  add column if not exists created_at timestamptz not null default now();

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'shoe_size_scans_scan_mode_check'
  ) then
    alter table public.shoe_size_scans
      add constraint shoe_size_scans_scan_mode_check
      check (scan_mode in ('marker', 'depth', 'manual'));
  end if;
end $$;

create index if not exists idx_shoe_size_scans_user_created
  on public.shoe_size_scans(user_id, created_at desc);
create index if not exists idx_shoe_size_scans_category_size
  on public.shoe_size_scans(category, recommended_uk);
create index if not exists idx_shoe_size_scans_created
  on public.shoe_size_scans(created_at desc);

alter table public.shoe_size_scans enable row level security;

drop policy if exists "shoe_size_scans_select_own_or_admin" on public.shoe_size_scans;
create policy "shoe_size_scans_select_own_or_admin"
on public.shoe_size_scans
for select
to authenticated
using (
  user_id = auth.uid()
  or public.is_admin()
);

drop policy if exists "shoe_size_scans_insert_scoped" on public.shoe_size_scans;
create policy "shoe_size_scans_insert_scoped"
on public.shoe_size_scans
for insert
to anon, authenticated
with check (
  public.is_admin()
  or (auth.role() = 'anon' and user_id is null)
  or (auth.uid() is not null and (user_id is null or user_id = auth.uid()))
);

drop policy if exists "shoe_size_scans_update_own_or_admin" on public.shoe_size_scans;
create policy "shoe_size_scans_update_own_or_admin"
on public.shoe_size_scans
for update
to authenticated
using (
  user_id = auth.uid()
  or public.is_admin()
)
with check (
  user_id = auth.uid()
  or public.is_admin()
);

drop policy if exists "shoe_size_scans_delete_own_or_admin" on public.shoe_size_scans;
create policy "shoe_size_scans_delete_own_or_admin"
on public.shoe_size_scans
for delete
to authenticated
using (
  user_id = auth.uid()
  or public.is_admin()
);

-- Optional storage bucket for original scan images (private by default).
insert into storage.buckets (id, name, public)
values ('shoe-size-scans', 'shoe-size-scans', false)
on conflict (id) do update
set public = false;

-- Optional storage bucket for debug overlays; admin-only access.
insert into storage.buckets (id, name, public)
values ('shoe-size-debug', 'shoe-size-debug', false)
on conflict (id) do update
set public = false;

drop policy if exists "shoe_size_scans_storage_owner_read" on storage.objects;
create policy "shoe_size_scans_storage_owner_read"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'shoe-size-scans'
  and (
    public.is_admin()
    or split_part(name, '/', 1) = auth.uid()::text
  )
);

drop policy if exists "shoe_size_scans_storage_owner_write" on storage.objects;
create policy "shoe_size_scans_storage_owner_write"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'shoe-size-scans'
  and (
    public.is_admin()
    or split_part(name, '/', 1) = auth.uid()::text
  )
);

drop policy if exists "shoe_size_debug_admin_only" on storage.objects;
create policy "shoe_size_debug_admin_only"
on storage.objects
for all
to authenticated
using (bucket_id = 'shoe-size-debug' and public.is_admin())
with check (bucket_id = 'shoe-size-debug' and public.is_admin());
