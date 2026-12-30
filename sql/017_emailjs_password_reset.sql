-- ============================================================================
-- 017_emailjs_password_reset.sql
-- Server-verified 6-digit OTP password reset delivered by EmailJS.
--
-- Why: Supabase Auth's built-in mailer returns HTTP 500 ("Error sending magic
-- link email" / "Error sending confirmation email") on this project. This
-- migration makes Postgres generate a random 6-digit OTP, store ONLY its bcrypt
-- hash, send the plaintext code directly to EmailJS over pg_net (the code never
-- touches the browser), verify it server-side, and update the password only for
-- a verified, single-use reset token.
--
-- ----------------------------------------------------------------------------
-- ONE-TIME SETUP (5 minutes):
--
-- 1. EmailJS (https://dashboard.emailjs.com):
--    a) Email Services -> Add Service -> connect your Gmail / school email.
--       Copy its **Service ID** (looks like "service_abcd123").
--    b) Email Templates -> Create New Template:
--         Subject: Your Password Reset Code - Shree Saraswati Secondary School
--         To email (template setting on the right): {{to_email}}
--         Content (HTML):
--           <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;">
--             <h2 style="color:#1c2b5e;margin-top:0;">Password Reset Verification</h2>
--             <p>Hello {{name}},</p>
--             <p>Use this 6-digit OTP code to reset the password for <b>{{username}}</b> on the Shree Saraswati Secondary School portal:</p>
--             <div style="font-size:32px;font-weight:bold;letter-spacing:8px;color:#0f8a7c;background:#f1f5f9;padding:16px;text-align:center;border-radius:8px;margin:20px 0;">{{otp}}</div>
--             <p style="color:#64748b;font-size:13px;">This code expires in {{expiry_minutes}} minutes. If you did not request this, ignore this email.</p>
--           </div>
--       Click Save and copy its **Template ID** (looks like "template_abcd123").
--    c) Account -> API Keys: copy **Public Key** AND **Private Key**.
--    d) Account -> Security -> API Settings: choose **Hybrid** (or turn ON
--       "Allow EmailJS API for non-browser applications"). Without this,
--       EmailJS rejects server-to-server requests with HTTP 403 — the app will
--       show that error on screen if it happens.
--
-- 2. Fill in the 4 EmailJS values in STEP 1 below (or keep this file generic and
--    paste the gitignored sql/local_emailjs_config.sql after running this file)
--    in Supabase Dashboard -> SQL Editor. Safe to re-run after editing keys.
-- ============================================================================

create extension if not exists pgcrypto;
create extension if not exists pg_net;

create schema if not exists private;

create table if not exists private.emailjs_config (
  id integer primary key default 1 check (id = 1),
  service_id text not null default '',
  template_id text not null default '',
  public_key text not null default '',
  private_key text not null default '',
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.password_reset_otps (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  role text not null check (role in ('admin', 'teacher', 'student')),
  account_id text not null,
  username text not null default '',
  account_name text not null default '',
  code_hash text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  max_attempts integer not null default 6,
  verified boolean not null default false,
  consumed boolean not null default false,
  reset_token_hash text,
  reset_token_expires_at timestamptz,
  net_request_id bigint,
  delivery_checked boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_password_reset_otps_email_created
  on public.password_reset_otps (email, created_at desc);
create index if not exists idx_password_reset_otps_created
  on public.password_reset_otps (created_at);

-- Lock down tables: reachable ONLY through the SECURITY DEFINER functions below.
alter table public.password_reset_otps enable row level security;
revoke all on table public.password_reset_otps from public, anon, authenticated;
revoke all on schema private from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;

-- ============================================================================
-- STEP 1 — EDIT THESE 4 EMAILJS VALUES, THEN RUN THE WHOLE SCRIPT
-- ============================================================================
insert into private.emailjs_config (id, service_id, template_id, public_key, private_key, enabled)
values (1, 'YOUR_SERVICE_ID', 'YOUR_TEMPLATE_ID', 'YOUR_PUBLIC_KEY', 'YOUR_PRIVATE_KEY', true)
on conflict (id) do update set
  service_id  = excluded.service_id,
  template_id = excluded.template_id,
  public_key  = excluded.public_key,
  private_key = excluded.private_key,
  enabled     = excluded.enabled,
  updated_at  = now();

-- ============================================================================
-- Private helpers (in schema "private", never exposed by PostgREST)
-- ============================================================================

create or replace function private.mask_email(p_email text)
returns text
language plpgsql
immutable
set search_path = pg_temp
as $$
declare
  v_parts text[];
  v_local text;
begin
  v_parts := string_to_array(coalesce(p_email, ''), '@');
  if array_length(v_parts, 1) <> 2 then
    return coalesce(p_email, '');
  end if;
  v_local := v_parts[1];
  if length(v_local) <= 2 then
    return left(v_local, 1) || '***@' || v_parts[2];
  end if;
  return left(v_local, 1) || '***' || right(v_local, 1) || '@' || v_parts[2];
end;
$$;

create or replace function private.usernames_label(p_matches jsonb)
returns text
language sql
immutable
set search_path = pg_temp
as $$
  select coalesce(string_agg(e.val->>'username', ', '), '')
    from jsonb_array_elements(coalesce(p_matches, '[]'::jsonb)) as e(val);
$$;

create or replace function private.public_account_json(p_acc jsonb)
returns jsonb
language sql
immutable
set search_path = pg_temp
as $$
  select jsonb_build_object(
    'role', p_acc->>'role',
    'id', p_acc->>'id',
    'username', coalesce(p_acc->>'username', ''),
    'name', coalesce(p_acc->>'name', '')
  );
$$;

create or replace function private.find_accounts_by_email(p_email text, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = pg_temp
as $$
declare
  v_result jsonb := '[]'::jsonb;
  v_row record;
begin
  for v_row in
    select s.id::text as id, coalesce(s."adminUsername", '') as username,
           'Administrator'::text as name, s."adminPassword" as password,
           coalesce(s."adminRecoveryEmail", s.email, '') as stored_email
      from public.site_settings s
     where lower(coalesce(s."adminRecoveryEmail", '')) = p_email
        or lower(coalesce(s.email, '')) = p_email
  loop
    v_result := v_result || jsonb_build_array(jsonb_build_object(
      'role', 'admin', 'id', v_row.id, 'username', v_row.username, 'name', v_row.name,
      'password', v_row.password, 'stored_email', v_row.stored_email
    ));
  end loop;

  if coalesce(p_mode, 'portal') <> 'admin' then
    for v_row in
      select t.id::text as id, coalesce(t.username, '') as username,
             coalesce(t.full_name, '') as name, t.password as password,
             coalesce(t.recovery_email, '') as stored_email
        from public.teachers t
       where lower(coalesce(t.recovery_email, '')) = p_email
          or lower(coalesce(t.email, '')) = p_email
    loop
      v_result := v_result || jsonb_build_array(jsonb_build_object(
        'role', 'teacher', 'id', v_row.id, 'username', v_row.username, 'name', v_row.name,
        'password', v_row.password, 'stored_email', v_row.stored_email
      ));
    end loop;

    for v_row in
      select st.id::text as id, coalesce(st.username, '') as username,
             coalesce(st.full_name, '') as name, st.password as password,
             coalesce(st.recovery_email, '') as stored_email
        from public.students st
       where lower(coalesce(st.recovery_email, '')) = p_email
    loop
      v_result := v_result || jsonb_build_array(jsonb_build_object(
        'role', 'student', 'id', v_row.id, 'username', v_row.username, 'name', v_row.name,
        'password', v_row.password, 'stored_email', v_row.stored_email
      ));
    end loop;
  end if;

  return v_result;
end;
$$;

create or replace function private.find_account_by_username(p_username text, p_mode text)
returns jsonb
language plpgsql
security definer
set search_path = pg_temp
as $$
declare
  v_row record;
begin
  select s.id::text as id, coalesce(s."adminUsername", '') as username,
         'Administrator'::text as name, s."adminPassword" as password,
         coalesce(s."adminRecoveryEmail", s.email, '') as stored_email
    into v_row
    from public.site_settings s
   where lower(coalesce(s."adminUsername", '')) = p_username
   limit 1;
  if v_row.id is not null then
    return jsonb_build_object('role', 'admin', 'id', v_row.id, 'username', v_row.username,
      'name', v_row.name, 'password', v_row.password, 'stored_email', v_row.stored_email);
  end if;

  if coalesce(p_mode, 'portal') <> 'admin' then
    select t.id::text as id, coalesce(t.username, '') as username,
           coalesce(t.full_name, '') as name, t.password as password,
           coalesce(t.recovery_email, '') as stored_email
      into v_row
      from public.teachers t
     where lower(coalesce(t.username, '')) = p_username
     limit 1;
    if v_row.id is not null then
      return jsonb_build_object('role', 'teacher', 'id', v_row.id, 'username', v_row.username,
        'name', v_row.name, 'password', v_row.password, 'stored_email', v_row.stored_email);
    end if;

    select st.id::text as id, coalesce(st.username, '') as username,
           coalesce(st.full_name, '') as name, st.password as password,
           coalesce(st.recovery_email, '') as stored_email
      into v_row
      from public.students st
     where lower(coalesce(st.username, '')) = p_username
     limit 1;
    if v_row.id is not null then
      return jsonb_build_object('role', 'student', 'id', v_row.id, 'username', v_row.username,
        'name', v_row.name, 'password', v_row.password, 'stored_email', v_row.stored_email);
    end if;
  end if;

  return null;
end;
$$;

create or replace function private.get_account(p_role text, p_id text)
returns jsonb
language plpgsql
security definer
set search_path = pg_temp
as $$
declare
  v_row record;
begin
  if p_role = 'admin' then
    select s.id::text as id, coalesce(s."adminUsername", '') as username,
           'Administrator'::text as name, s."adminPassword" as password,
           coalesce(s."adminRecoveryEmail", s.email, '') as recovery_email
      into v_row from public.site_settings s where s.id::text = p_id limit 1;
  elsif p_role = 'teacher' then
    select t.id::text as id, coalesce(t.username, '') as username,
           coalesce(t.full_name, '') as name, t.password as password,
           coalesce(t.recovery_email, '') as recovery_email
      into v_row from public.teachers t where t.id::text = p_id limit 1;
  elsif p_role = 'student' then
    select st.id::text as id, coalesce(st.username, '') as username,
           coalesce(st.full_name, '') as name, st.password as password,
           coalesce(st.recovery_email, '') as recovery_email
      into v_row from public.students st where st.id::text = p_id limit 1;
  end if;

  if v_row.id is null then return null; end if;
  return jsonb_build_object(
    'role', p_role, 'id', v_row.id, 'username', v_row.username,
    'name', v_row.name, 'password', v_row.password, 'recovery_email', v_row.recovery_email
  );
end;
$$;

create or replace function private.generate_otp_code()
returns text
language plpgsql
volatile
set search_path = extensions, public, pg_temp
as $$
declare
  v_bytes bytea := gen_random_bytes(6);
  v_code text := '';
  i integer;
begin
  for i in 0..5 loop
    v_code := v_code || (get_byte(v_bytes, i) % 10)::text;
  end loop;
  return v_code;
end;
$$;

-- Queues an EmailJS send via pg_net. NOTE: pg_net dispatches the HTTP request
-- after this transaction commits; delivery status is checked separately by
-- public.check_password_reset_delivery().
create or replace function private.send_emailjs_message(
  p_to_email text,
  p_code text,
  p_name text,
  p_username text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_temp
as $$
declare
  v_cfg record;
  v_body jsonb;
  v_net_id bigint;
begin
  select * into v_cfg from private.emailjs_config c where c.id = 1;

  if v_cfg.id is null or not coalesce(v_cfg.enabled, false)
     or coalesce(v_cfg.service_id, '') = '' or v_cfg.service_id like 'YOUR\_%' escape '\'
     or coalesce(v_cfg.template_id, '') = '' or v_cfg.template_id like 'YOUR\_%' escape '\'
     or coalesce(v_cfg.public_key, '') = '' or v_cfg.public_key like 'YOUR\_%' escape '\'
     or coalesce(v_cfg.private_key, '') = '' or v_cfg.private_key like 'YOUR\_%' escape '\' then
    return jsonb_build_object(
      'ok', false,
      'code', 'emailjs_not_configured',
      'message', 'EmailJS is not set up yet. Add your 4 EmailJS keys in sql/017_emailjs_password_reset.sql (STEP 1) and run it in Supabase SQL Editor.'
    );
  end if;

  v_body := jsonb_build_object(
    'service_id', v_cfg.service_id,
    'template_id', v_cfg.template_id,
    'user_id', v_cfg.public_key,
    'accessToken', v_cfg.private_key,
    'template_params', jsonb_build_object(
      'to_email', p_to_email,
      'email', p_to_email,
      'user_email', p_to_email,
      'to_name', coalesce(nullif(p_name, ''), nullif(p_username, ''), 'User'),
      'name', coalesce(nullif(p_name, ''), nullif(p_username, ''), 'User'),
      'username', coalesce(p_username, ''),
      'otp', p_code,
      'otp_code', p_code,
      'passcode', p_code,
      'code', p_code,
      'verification_code', p_code,
      'expiry_minutes', '10',
      'school_name', 'Shree Saraswati Secondary School',
      'message', 'Your Shree Saraswati Secondary School password reset OTP code is ' || p_code || '. It expires in 10 minutes. If you did not request this, please ignore this email.'
    )
  );

  begin
    v_net_id := net.http_post(
      url := 'https://api.emailjs.com/api/v1.0/email/send',
      body := v_body,
      headers := '{"Content-Type": "application/json"}'::jsonb,
      timeout_milliseconds := 20000
    );
  exception when others then
    return jsonb_build_object('ok', false, 'code', 'pg_net_error',
      'message', 'Could not queue the email (pg_net): ' || SQLERRM);
  end;

  return jsonb_build_object('ok', true, 'net_request_id', v_net_id);
end;
$$;

-- ============================================================================
-- Public RPC functions (called by js/password_reset.js)
-- ============================================================================

create or replace function public.request_password_reset_otp(
  p_email text,
  p_username text default '',
  p_current_password text default '',
  p_mode text default 'portal'
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_temp
set statement_timeout = '20s'
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_username text := lower(btrim(coalesce(p_username, '')));
  v_mode text := case when p_mode = 'admin' then 'admin' else 'portal' end;
  v_matches jsonb;
  v_filtered jsonb;
  v_account jsonb;
  v_code text;
  v_send jsonb;
  v_id uuid := gen_random_uuid();
  v_recent_count integer;
begin
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    return jsonb_build_object('ok', false, 'code', 'invalid_email',
      'message', 'Please enter a valid email address.');
  end if;

  v_matches := private.find_accounts_by_email(v_email, v_mode);

  if jsonb_array_length(v_matches) > 0 then
    if v_username <> '' then
      select coalesce(jsonb_agg(e.val), '[]'::jsonb) into v_filtered
        from jsonb_array_elements(v_matches) as e(val)
       where lower(e.val->>'username') = v_username;
      if jsonb_array_length(v_filtered) = 0 then
        return jsonb_build_object('ok', false, 'code', 'email_username_mismatch',
          'message', 'This email belongs to a different account (username: ' || private.usernames_label(v_matches) || '). Enter the matching username or clear the username field.');
      end if;
      v_account := v_filtered->0;
    else
      if jsonb_array_length(v_matches) > 1 then
        return jsonb_build_object('ok', false, 'code', 'multiple_accounts',
          'message', 'This email is linked to multiple accounts (' || private.usernames_label(v_matches) || '). Please enter your username.');
      end if;
      v_account := v_matches->0;
    end if;
  else
    if v_username = '' then
      return jsonb_build_object('ok', false, 'code', 'no_account',
        'message', 'No account is linked to this email address yet. If you have not added a recovery email, enter your username above so we can verify your current password and link it.');
    end if;

    v_account := private.find_account_by_username(v_username, v_mode);
    if v_account is null then
      return jsonb_build_object('ok', false, 'code', 'no_account',
        'message', 'We could not find an account matching that email and username. Check both and try again.');
    end if;

    if coalesce(v_account->>'stored_email', '') <> '' then
      return jsonb_build_object('ok', false, 'code', 'email_mismatch',
        'message', 'Account "' || (v_account->>'username') || '" is already linked to a different recovery email (' || private.mask_email(v_account->>'stored_email') || '). Enter that email address to receive the code.');
    end if;

    if coalesce(p_current_password, '') = '' then
      return jsonb_build_object('ok', false, 'code', 'need_current_password',
        'message', 'No recovery email is linked to "' || (v_account->>'username') || '" yet. Enter your current password below to verify it''s you.');
    end if;

    if p_current_password <> coalesce(v_account->>'password', '') then
      return jsonb_build_object('ok', false, 'code', 'wrong_current_password',
        'message', 'Incorrect current password. Please enter your current password for "' || (v_account->>'username') || '".');
    end if;
  end if;

  select count(*) into v_recent_count
    from public.password_reset_otps o
   where o.email = v_email and o.created_at > now() - interval '10 minutes';
  if v_recent_count >= 6 then
    return jsonb_build_object('ok', false, 'code', 'rate_limited',
      'message', 'Too many codes have been requested for this email. Please wait 10 minutes and try again.');
  end if;

  v_code := private.generate_otp_code();
  v_send := private.send_emailjs_message(v_email, v_code, v_account->>'name', v_account->>'username');
  if not coalesce((v_send->>'ok')::boolean, false) then
    return v_send;
  end if;

  delete from public.password_reset_otps o where o.created_at < now() - interval '1 day';
  update public.password_reset_otps o set consumed = true
   where o.role = v_account->>'role' and o.account_id = (v_account->>'id') and o.consumed = false;

  insert into public.password_reset_otps (
    id, email, role, account_id, username, account_name, code_hash, expires_at, net_request_id
  ) values (
    v_id, v_email, v_account->>'role', v_account->>'id', coalesce(v_account->>'username', ''),
    coalesce(v_account->>'name', ''), crypt(v_code, gen_salt('bf', 8)),
    now() + interval '10 minutes', (v_send->>'net_request_id')::bigint
  );

  return jsonb_build_object(
    'ok', true,
    'request_id', v_id,
    'email', v_email,
    'expires_in', 600,
    'account', private.public_account_json(v_account)
  );
end;
$$;

create or replace function public.resend_password_reset_otp(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_temp
set statement_timeout = '20s'
as $$
declare
  v_row record;
  v_acc jsonb;
  v_code text;
  v_send jsonb;
  v_id uuid := gen_random_uuid();
  v_recent_count integer;
begin
  if p_request_id is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_request', 'message', 'Please request a new code.');
  end if;

  select * into v_row from public.password_reset_otps o where o.id = p_request_id;
  if v_row.id is null or v_row.created_at < now() - interval '60 minutes' then
    return jsonb_build_object('ok', false, 'code', 'expired_request',
      'message', 'This reset session expired. Please go back and enter your email again.');
  end if;

  select count(*) into v_recent_count
    from public.password_reset_otps o
   where o.email = v_row.email and o.created_at > now() - interval '10 minutes';
  if v_recent_count >= 6 then
    return jsonb_build_object('ok', false, 'code', 'rate_limited',
      'message', 'Too many codes have been requested for this email. Please wait 10 minutes and try again.');
  end if;

  v_acc := private.get_account(v_row.role, v_row.account_id);
  if v_acc is null then
    return jsonb_build_object('ok', false, 'code', 'no_account', 'message', 'Account no longer exists.');
  end if;

  v_code := private.generate_otp_code();
  v_send := private.send_emailjs_message(v_row.email, v_code, v_acc->>'name', v_acc->>'username');
  if not coalesce((v_send->>'ok')::boolean, false) then
    return v_send;
  end if;

  update public.password_reset_otps o set consumed = true
   where o.role = v_row.role and o.account_id = v_row.account_id and o.consumed = false;

  insert into public.password_reset_otps (
    id, email, role, account_id, username, account_name, code_hash, expires_at, net_request_id
  ) values (
    v_id, v_row.email, v_row.role, v_row.account_id, coalesce(v_acc->>'username', ''),
    coalesce(v_acc->>'name', ''), crypt(v_code, gen_salt('bf', 8)),
    now() + interval '10 minutes', (v_send->>'net_request_id')::bigint
  );

  return jsonb_build_object(
    'ok', true,
    'request_id', v_id,
    'email', v_row.email,
    'expires_in', 600,
    'account', private.public_account_json(v_acc)
  );
end;
$$;

-- Called by the browser ~2.5s after the send RPC commits so we can report
-- EmailJS rejections (bad key, non-browser API access disabled, bad template).
create or replace function public.check_password_reset_delivery(p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_row record;
  v_resp record;
  v_msg text;
begin
  if p_request_id is null then
    return jsonb_build_object('ok', true, 'delivered', true, 'checked', false);
  end if;

  select * into v_row from public.password_reset_otps o where o.id = p_request_id;
  if v_row.id is null or v_row.net_request_id is null then
    return jsonb_build_object('ok', true, 'delivered', true, 'checked', false);
  end if;

  select r.id, r.status_code, r.content, r.error_msg, r.timed_out
    into v_resp
    from net._http_response r
   where r.id = v_row.net_request_id
   order by r.created desc
   limit 1;

  if v_resp.id is null then
    return jsonb_build_object('ok', true, 'delivered', true, 'checked', false, 'pending', true);
  end if;

  if v_resp.status_code between 200 and 299 and not coalesce(v_resp.timed_out, false) then
    update public.password_reset_otps o set delivery_checked = true where o.id = v_row.id;
    return jsonb_build_object('ok', true, 'delivered', true, 'checked', true);
  end if;

  if coalesce(v_resp.timed_out, false) or v_resp.error_msg is not null then
    v_msg := 'The email service did not respond (' || coalesce(v_resp.error_msg, 'network timeout') || '). Tap Resend OTP to try again.';
  elsif v_resp.status_code in (401, 403) then
    if v_resp.status_code = 403 or lower(coalesce(v_resp.content, '')) like '%non-browser%' or lower(coalesce(v_resp.content, '')) like '%access%' then
      v_msg := 'EmailJS blocked server-side sending (403). In EmailJS go to Account -> Security and set API access to "Hybrid" (or enable "Allow EmailJS API for non-browser applications"). Then tap Resend OTP. Details: ' || left(coalesce(v_resp.content, ''), 160);
    else
      v_msg := 'EmailJS rejected the account keys. Check the Public Key and Private Key in sql/017_emailjs_password_reset.sql. (' || left(coalesce(v_resp.content, ''), 160) || ')';
    end if;
  else
    v_msg := 'EmailJS could not send the code (HTTP ' || coalesce(v_resp.status_code::text, '?') || '): ' || left(coalesce(nullif(v_resp.content, ''), 'Unknown error'), 200) || '. Check your Service ID and Template ID.';
  end if;

  update public.password_reset_otps o set consumed = true, delivery_checked = true where o.id = v_row.id;
  return jsonb_build_object('ok', false, 'delivered', false, 'code', 'email_delivery_failed', 'message', v_msg);
end;
$$;

create or replace function public.verify_password_reset_otp(p_request_id uuid, p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_row record;
  v_attempts integer;
  v_left integer;
  v_token text;
begin
  if p_request_id is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_request', 'message', 'Please request a new OTP code.');
  end if;

  select * into v_row from public.password_reset_otps o where o.id = p_request_id for update;
  if v_row.id is null then
    return jsonb_build_object('ok', false, 'code', 'invalid_request', 'message', 'Please request a new OTP code.');
  end if;
  if v_row.consumed then
    return jsonb_build_object('ok', false, 'code', 'already_used', 'message', 'This code was already used or replaced. Please tap Resend OTP.');
  end if;
  if v_row.expires_at < now() then
    return jsonb_build_object('ok', false, 'code', 'expired', 'message', 'This code has expired. Tap Resend OTP to get a fresh code.');
  end if;
  if v_row.attempts >= v_row.max_attempts then
    return jsonb_build_object('ok', false, 'code', 'too_many_attempts', 'message', 'Too many incorrect attempts. Please tap Resend OTP for a new code.');
  end if;

  if not v_row.verified then
    v_attempts := v_row.attempts + 1;
    update public.password_reset_otps o set attempts = v_attempts where o.id = v_row.id;

    if crypt(btrim(coalesce(p_code, '')), v_row.code_hash) <> v_row.code_hash then
      v_left := greatest(0, v_row.max_attempts - v_attempts);
      return jsonb_build_object('ok', false, 'code', 'invalid_code',
        'message', 'That OTP code is incorrect. Check your email and try again (' || v_left || ' tries left).',
        'attempts_left', v_left);
    end if;
  end if;

  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  update public.password_reset_otps o
     set verified = true,
         reset_token_hash = crypt(v_token, gen_salt('bf', 8)),
         reset_token_expires_at = now() + interval '10 minutes'
   where o.id = v_row.id;

  return jsonb_build_object('ok', true, 'reset_token', v_token, 'expires_in', 600);
end;
$$;

create or replace function public.apply_password_reset(
  p_request_id uuid,
  p_reset_token text,
  p_new_password text
)
returns jsonb
language plpgsql
security definer
set search_path = public, private, extensions, pg_temp
as $$
declare
  v_row record;
  v_acc jsonb;
begin
  if coalesce(p_new_password, '') = '' or length(p_new_password) < 4 then
    return jsonb_build_object('ok', false, 'code', 'weak_password',
      'message', 'New password should be at least 4 characters.');
  end if;

  if p_request_id is null then
    return jsonb_build_object('ok', false, 'code', 'not_verified', 'message', 'Please verify your OTP code first.');
  end if;

  select * into v_row from public.password_reset_otps o where o.id = p_request_id for update;
  if v_row.id is null or not v_row.verified then
    return jsonb_build_object('ok', false, 'code', 'not_verified', 'message', 'Please verify your OTP code first.');
  end if;
  if v_row.consumed then
    return jsonb_build_object('ok', false, 'code', 'already_used', 'message', 'This password reset was already completed. Please sign in with your new password.');
  end if;
  if v_row.reset_token_expires_at is null or v_row.reset_token_expires_at < now()
     or v_row.reset_token_hash is null
     or crypt(coalesce(p_reset_token, ''), v_row.reset_token_hash) <> v_row.reset_token_hash then
    return jsonb_build_object('ok', false, 'code', 'token_expired', 'message', 'Your verification session expired. Please enter the OTP code again (or tap Resend OTP).');
  end if;

  v_acc := private.get_account(v_row.role, v_row.account_id);
  if v_acc is null then
    return jsonb_build_object('ok', false, 'code', 'no_account', 'message', 'This account no longer exists in Supabase.');
  end if;

  if coalesce(v_acc->>'password', '') = p_new_password then
    return jsonb_build_object('ok', false, 'code', 'same_password',
      'message', 'Please choose a new password different from your current one.');
  end if;

  if v_row.role = 'admin' then
    begin
      update public.site_settings s
         set "adminPassword" = p_new_password, "adminRecoveryEmail" = v_row.email
       where s.id::text = v_row.account_id;
    exception when undefined_column then
      update public.site_settings s
         set "adminPassword" = p_new_password
       where s.id::text = v_row.account_id;
    end;
  elsif v_row.role = 'teacher' then
    begin
      update public.teachers t
         set password = p_new_password, recovery_email = v_row.email
       where t.id::text = v_row.account_id;
    exception when undefined_column then
      update public.teachers t
         set password = p_new_password
       where t.id::text = v_row.account_id;
    end;
  else
    begin
      update public.students st
         set password = p_new_password, recovery_email = v_row.email
       where st.id::text = v_row.account_id;
    exception when undefined_column then
      update public.students st
         set password = p_new_password
       where st.id::text = v_row.account_id;
    end;
  end if;

  update public.password_reset_otps o set consumed = true
   where o.role = v_row.role and o.account_id = v_row.account_id and o.consumed = false;

  return jsonb_build_object(
    'ok', true,
    'account', private.public_account_json(v_acc)
  );
end;
$$;

-- Permissions: only the 5 RPCs are callable by the browser anon key.
revoke all on all functions in schema private from public, anon, authenticated;

revoke all on function public.request_password_reset_otp(text, text, text, text) from public;
revoke all on function public.resend_password_reset_otp(uuid) from public;
revoke all on function public.check_password_reset_delivery(uuid) from public;
revoke all on function public.verify_password_reset_otp(uuid, text) from public;
revoke all on function public.apply_password_reset(uuid, text, text) from public;

grant execute on function public.request_password_reset_otp(text, text, text, text) to anon, authenticated;
grant execute on function public.resend_password_reset_otp(uuid) to anon, authenticated;
grant execute on function public.check_password_reset_delivery(uuid) to anon, authenticated;
grant execute on function public.verify_password_reset_otp(uuid, text) to anon, authenticated;
grant execute on function public.apply_password_reset(uuid, text, text) to anon, authenticated;
