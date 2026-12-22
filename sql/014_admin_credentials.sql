-- Admin login credentials stored in site_settings (used by admin.html/js/admin.js)
-- Run in Supabase SQL Editor. Safe to re-run.

create table if not exists public.site_settings (
  id bigint primary key,
  "schoolName" text,
  tagline text,
  established text,
  address text,
  phone text,
  email text,
  logo text,
  facebook text,
  youtube text,
  "mapUrl" text,
  "adminUsername" text,
  "adminPassword" text,
  "admissionEnabled" boolean default true,
  created_at timestamptz default now()
);

alter table public.site_settings add column if not exists "adminUsername" text;
alter table public.site_settings add column if not exists "adminPassword" text;
alter table public.site_settings add column if not exists "admissionEnabled" boolean default true;

insert into public.site_settings (id, "adminUsername", "adminPassword")
values (1, 'amitrazbanc', 'school1122@')
on conflict (id) do update
set "adminUsername" = coalesce(nullif(public.site_settings."adminUsername", ''), excluded."adminUsername"),
    "adminPassword" = coalesce(nullif(public.site_settings."adminPassword", ''), excluded."adminPassword");

alter table public.site_settings enable row level security;
drop policy if exists "public_all" on public.site_settings;
create policy "public_all" on public.site_settings for all using (true) with check (true);
