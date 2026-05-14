-- ShoesX: Admin Users + FAQ schema/policies
-- Run this in Supabase SQL editor.

create extension if not exists pgcrypto;

alter table if exists public.users_profile enable row level security;
alter table if exists public.users_profile no force row level security;

alter table if exists public.users_profile
  add column if not exists role text not null default 'user',
  add column if not exists disabled boolean not null default false;

create table if not exists public.faqs (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  answer text not null,
  is_published boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.faqs enable row level security;

-- IMPORTANT:
-- Avoid recursive RLS checks by using a SECURITY DEFINER helper.
-- Direct policies like "exists(select ... from users_profile)" on users_profile
-- can recurse and raise: infinite recursion detected in policy for relation "users_profile".
create or replace function public.is_admin()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  jwt_email text;
begin
  jwt_email := lower(coalesce(auth.jwt() ->> 'email', ''));

  -- fixed admin account shortcut
  if jwt_email = 'admin@gmail.com' then
    return true;
  end if;

  if auth.uid() is null then
    return false;
  end if;

  return exists (
    select 1
    from public.users_profile up
    where up.id = auth.uid()
      and up.role = 'admin'
      and coalesce(up.disabled, false) = false
  );
end;
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated;

create or replace function public.set_faqs_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_faqs_updated_at on public.faqs;
create trigger trg_faqs_updated_at
before update on public.faqs
for each row
execute function public.set_faqs_updated_at();

drop policy if exists "Public can read published faqs" on public.faqs;
create policy "Public can read published faqs"
on public.faqs
for select
to anon, authenticated
using (is_published = true or public.is_admin());

drop policy if exists "Admins manage faqs" on public.faqs;
drop policy if exists "faqs_admin_manage" on public.faqs;
create policy "Admins manage faqs"
on public.faqs
for all
to authenticated
using (public.is_admin())
with check (public.is_admin());

insert into public.faqs (id, question, answer, is_published, sort_order)
values
  (
    '11111111-1111-1111-1111-111111111101',
    'How does Fit Assurance work?',
    'Fit Assurance helps you estimate your best shoe size using your foot measurements. You can use marker scan, depth scan on supported devices, or manual measurement entry, then shop products filtered to your recommended UK size.',
    true,
    10
  ),
  (
    '11111111-1111-1111-1111-111111111102',
    'Can I view products in 3D or AR before ordering?',
    'Yes. On supported products, open the product detail page and use the View in AR/3D button to inspect the shoe model before you add it to cart.',
    true,
    20
  ),
  (
    '11111111-1111-1111-1111-111111111103',
    'How do I check my order status?',
    'Go to the Order Status page or use the order status button in your profile. If you are signed in, your recent orders appear automatically and you can open any order to see its latest delivery stage.',
    true,
    30
  ),
  (
    '11111111-1111-1111-1111-111111111104',
    'Can I request a custom shoe design?',
    'Yes. Use the Custom Order page to send your design idea, preferred size, colors, material choices, budget, and delivery timeline. Status updates and admin replies appear in your profile.',
    true,
    40
  ),
  (
    '11111111-1111-1111-1111-111111111105',
    'Where do I save delivery information?',
    'Open your profile and update the Delivery Details section. Saving your phone number, address, city, postal code, and country helps avoid delays when your next order is processed.',
    true,
    50
  ),
  (
    '11111111-1111-1111-1111-111111111106',
    'What is your return and exchange policy?',
    'You can review the full policy on the Return Policy page. Exchanges depend on stock availability, and if the requested replacement is unavailable, the order can move to refund handling instead.',
    true,
    60
  ),
  (
    '11111111-1111-1111-1111-111111111107',
    'Do I need an account to use favourites, cart, and profile features?',
    'Yes. Signing in lets you save favourites, keep items in your cart, track orders from your profile, and receive updates on support requests and custom orders.',
    true,
    70
  ),
  (
    '11111111-1111-1111-1111-111111111108',
    'How do I contact ShoesX support?',
    'Use the Contact page for customer support questions. You can also review common answers on the FAQ page, and any support replies from the team will appear in your profile updates section.',
    true,
    80
  )
on conflict (id) do update
set question = excluded.question,
    answer = excluded.answer,
    is_published = excluded.is_published,
    sort_order = excluded.sort_order,
    updated_at = now();

drop policy if exists "Users can read own profile" on public.users_profile;
create policy "Users can read own profile"
on public.users_profile
for select
to authenticated
using (id = auth.uid());

drop policy if exists "Users can update own profile" on public.users_profile;
create policy "Users can update own profile"
on public.users_profile
for update
to authenticated
using (id = auth.uid())
with check (id = auth.uid());

drop policy if exists "Admins can read all profiles" on public.users_profile;
drop policy if exists "users_profile_admin_select_all" on public.users_profile;
create policy "Admins can read all profiles"
on public.users_profile
for select
to authenticated
using (public.is_admin());

drop policy if exists "Admins can update profiles" on public.users_profile;
drop policy if exists "users_profile_admin_update_all" on public.users_profile;
create policy "Admins can update profiles"
on public.users_profile
for update
to authenticated
using (public.is_admin())
with check (public.is_admin());
