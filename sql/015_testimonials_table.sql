-- Testimonials shown on homepage "What People Say" section.
-- Run in Supabase SQL Editor. Safe to re-run.

create table if not exists public.testimonials (
  id text primary key,
  name text,
  role text,
  quote text,
  photo_url text,
  created_at timestamptz default now()
);

alter table public.testimonials add column if not exists name text;
alter table public.testimonials add column if not exists role text;
alter table public.testimonials add column if not exists quote text;
alter table public.testimonials add column if not exists photo_url text;
alter table public.testimonials add column if not exists created_at timestamptz default now();

alter table public.testimonials enable row level security;
drop policy if exists "public_all" on public.testimonials;
create policy "public_all" on public.testimonials for all using (true) with check (true);
