alter table public.site_settings add column if not exists "adminRecoveryEmail" text;
alter table public.students add column if not exists recovery_email text;
alter table public.teachers add column if not exists recovery_email text;

-- Bind the admin account to the school's contact email if no dedicated
-- recovery address has been set yet, so OTP resets go to a known address.
update public.site_settings
   set "adminRecoveryEmail" = email
 where "adminRecoveryEmail" is null and nullif(email, '') is not null;

do $$
declare t text;
begin
  foreach t in array array['site_settings','teachers','students'] loop
    execute format('alter table public.%I enable row level security', t);
    if not exists (
      select 1 from pg_policies where schemaname = 'public'
        and tablename = t and policyname = 'public_all'
    ) then
      execute format('create policy "public_all" on public.%I for all using (true) with check (true)', t);
    end if;
  end loop;
end $$;
