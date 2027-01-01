-- CMS tables/columns for admin.html full CRUD on the public website.
-- Run in Supabase SQL Editor. Safe to re-run (idempotent where possible).
-- JS is migration-resilient, but running this enables full online persistence.

begin;

-- site_settings: editable homepage section texts + ensure common settings columns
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
  "adminRecoveryEmail" text,
  section_texts jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);
alter table public.site_settings add column if not exists "adminUsername" text;
alter table public.site_settings add column if not exists "adminPassword" text;
alter table public.site_settings add column if not exists "admissionEnabled" boolean default true;
alter table public.site_settings add column if not exists "adminRecoveryEmail" text;
alter table public.site_settings add column if not exists section_texts jsonb default '{}'::jsonb;

-- notices/events: public CMS uses AD date and image_url; live DB may only have *_bs columns
alter table if exists public.notices add column if not exists date text;
alter table if exists public.notices add column if not exists attachment_url text;
alter table if exists public.notices add column if not exists date_bs text;
alter table if exists public.events add column if not exists date text;
alter table if exists public.events add column if not exists image_url text;
alter table if exists public.events add column if not exists date_bs text;
alter table if exists public.events add column if not exists end_date text;
alter table if exists public.events add column if not exists category text;

-- testimonials (matches CMS; safe)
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

-- homepage slides
create table if not exists public.slides (
  id text primary key,
  title text,
  subtitle text,
  btn_text text,
  btn_link text,
  image_url text,
  sort_order integer default 1,
  created_at timestamptz default now()
);
alter table public.slides add column if not exists title text;
alter table public.slides add column if not exists subtitle text;
alter table public.slides add column if not exists btn_text text;
alter table public.slides add column if not exists btn_link text;
alter table public.slides add column if not exists image_url text;
alter table public.slides add column if not exists sort_order integer default 1;
alter table public.slides add column if not exists created_at timestamptz default now();

-- about (single row id=1)
create table if not exists public.about (
  id bigint primary key,
  history text,
  vision text,
  mission text,
  values text,
  principal_name text,
  principal_message text,
  principal_photo text,
  general_block text,
  technical_block text,
  created_at timestamptz default now()
);
alter table public.about add column if not exists history text;
alter table public.about add column if not exists vision text;
alter table public.about add column if not exists mission text;
alter table public.about add column if not exists values text;
alter table public.about add column if not exists principal_name text;
alter table public.about add column if not exists principal_message text;
alter table public.about add column if not exists principal_photo text;
alter table public.about add column if not exists general_block text;
alter table public.about add column if not exists technical_block text;

-- stats (single row id=1)
create table if not exists public.stats (
  id bigint primary key,
  students integer default 0,
  teachers integer default 0,
  staff integer default 0,
  graduates integer default 0,
  years integer default 0,
  created_at timestamptz default now()
);
alter table public.stats add column if not exists students integer default 0;
alter table public.stats add column if not exists teachers integer default 0;
alter table public.stats add column if not exists staff integer default 0;
alter table public.stats add column if not exists graduates integer default 0;
alter table public.stats add column if not exists years integer default 0;

-- programs
create table if not exists public.programs (
  id text primary key,
  name text,
  description text,
  visible boolean default true,
  type text default 'general',
  sort_order integer default 1,
  subjects jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);
alter table public.programs add column if not exists name text;
alter table public.programs add column if not exists description text;
alter table public.programs add column if not exists visible boolean default true;
alter table public.programs add column if not exists type text default 'general';
alter table public.programs add column if not exists sort_order integer default 1;
alter table public.programs add column if not exists subjects jsonb default '[]'::jsonb;
alter table public.programs add column if not exists created_at timestamptz default now();

-- marquee (single row id=1)
create table if not exists public.marquee (
  id bigint primary key,
  enabled boolean default true,
  text text default '',
  items jsonb default '[]'::jsonb,
  created_at timestamptz default now()
);
alter table public.marquee add column if not exists enabled boolean default true;
alter table public.marquee add column if not exists text text default '';
alter table public.marquee add column if not exists items jsonb default '[]'::jsonb;

-- student works (homepage Activities board)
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

-- admissions application table used by public form/admin list.
-- Do NOT overwrite existing admissions table if it already exists for another purpose.
do $$
begin
  if to_regclass('public.admissions') is null then
    create table public.admissions (
      id text primary key,
      "studentName" text,
      dob text,
      gender text,
      "applyClass" text,
      "prevSchool" text,
      "fatherName" text,
      "fatherPhone" text,
      "fatherOccupation" text,
      "motherName" text,
      "motherPhone" text,
      "motherOccupation" text,
      province text,
      district text,
      municipality text,
      ward text,
      tole text,
      status text default 'pending',
      submitted_at timestamptz default now(),
      created_at timestamptz default now()
    );
  end if;
end $$;

-- RLS + permissive anon policies (matches project pattern; admin is client-side gated)
alter table public.site_settings enable row level security;
alter table public.testimonials enable row level security;
alter table public.slides enable row level security;
alter table public.about enable row level security;
alter table public.stats enable row level security;
alter table public.programs enable row level security;
alter table public.marquee enable row level security;
alter table public.student_works enable row level security;
alter table if exists public.notices enable row level security;
alter table if exists public.events enable row level security;
alter table if exists public.admissions enable row level security;

drop policy if exists "public_all" on public.site_settings;
create policy "public_all" on public.site_settings for all using (true) with check (true);
drop policy if exists "public_all" on public.testimonials;
create policy "public_all" on public.testimonials for all using (true) with check (true);
drop policy if exists "public_all" on public.slides;
create policy "public_all" on public.slides for all using (true) with check (true);
drop policy if exists "public_all" on public.about;
create policy "public_all" on public.about for all using (true) with check (true);
drop policy if exists "public_all" on public.stats;
create policy "public_all" on public.stats for all using (true) with check (true);
drop policy if exists "public_all" on public.programs;
create policy "public_all" on public.programs for all using (true) with check (true);
drop policy if exists "public_all" on public.marquee;
create policy "public_all" on public.marquee for all using (true) with check (true);
drop policy if exists "public_all" on public.student_works;
create policy "public_all" on public.student_works for all using (true) with check (true);
do $$ begin
  if to_regclass('public.notices') is not null then
    execute 'drop policy if exists "public_all" on public.notices';
    execute 'create policy "public_all" on public.notices for all using (true) with check (true)';
  end if;
  if to_regclass('public.events') is not null then
    execute 'drop policy if exists "public_all" on public.events';
    execute 'create policy "public_all" on public.events for all using (true) with check (true)';
  end if;
  if to_regclass('public.admissions') is not null then
    execute 'drop policy if exists "public_all" on public.admissions';
    execute 'create policy "public_all" on public.admissions for all using (true) with check (true)';
  end if;
end $$;

commit;
