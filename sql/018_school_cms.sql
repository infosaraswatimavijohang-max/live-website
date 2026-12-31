-- School CMS for the redesigned homepage:
--   * student_works: student articles, essays, poems, stories and drawing captions
--   * site_settings.section_texts: editable section headings/subtitles (JSONB)
-- Run once in Supabase SQL Editor. Safe to re-run.

create table if not exists public.student_works (
  id text primary key,
  title text not null,
  category text not null default 'articles',
  author text default '',
  grade text default '',
  body text not null default '',
  image_url text default '',
  created_at timestamptz default now()
);

alter table public.student_works add column if not exists title text;
alter table public.student_works add column if not exists category text default 'articles';
alter table public.student_works add column if not exists author text default '';
alter table public.student_works add column if not exists grade text default '';
alter table public.student_works add column if not exists body text default '';
alter table public.student_works add column if not exists image_url text default '';
alter table public.student_works add column if not exists created_at timestamptz default now();

alter table public.student_works enable row level security;
drop policy if exists "public_all" on public.student_works;
create policy "public_all" on public.student_works for all using (true) with check (true);

alter table public.site_settings add column if not exists section_texts jsonb default '{}'::jsonb;
