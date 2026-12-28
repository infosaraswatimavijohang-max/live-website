/* Email OTP password reset for admin.html and Login_portal.html.
   Supabase Auth is used ONLY as an email-verification channel: passwords
   themselves live in site_settings / students / teachers (and are cached in
   the exam_portal_kv 'auth' and 'structure' blobs used by the portal).
   Therefore every successful reset must update all three places, otherwise
   the old password keeps working on one of the two login screens. */
window.PasswordReset = (function () {
  var BASE = (typeof SUPABASE_URL !== 'undefined' ? SUPABASE_URL : '')
    || 'https://amqffyhlutiqarwdzcir.supabase.co';
  var KEY = (typeof SUPABASE_ANON_KEY !== 'undefined' ? SUPABASE_ANON_KEY : '')
    || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtcWZmeWhsdXRpcWFyd2R6Y2lyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ0NzY1OTMsImV4cCI6MjEwMDA1MjU5M30.lXEfA_k6me8BMZ6jggjQVnU--UzqJLmzoiDgWOazRRQ';
  var PENDING_KEY = 'sss_pw_reset_pending';
  var RESEND_WAIT_MS = 60000;
  var MODE = 'portal';
  var ON_SUCCESS = null;
  var STATE = null;
  var ROOT = null;
  var RESEND_AT = 0;
  var COOLDOWN_TIMER = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function headers(extra) {
    var h = {
      apikey: KEY,
      Authorization: 'Bearer ' + KEY,
      'Content-Type': 'application/json'
    };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }
  function errText(json, fallback) {
    return (json && (json.msg || json.error_description || json.message || json.error)) || fallback;
  }
  function friendlyError(e) {
    var raw = String((e && e.message) || 'Request failed');
    var code = String((e && e.payload && e.payload.error_code) || (e && e.code) || '');
    if (code === 'over_email_send_rate_limit' || /email rate limit exceeded|over_email_send_rate_limit/i.test(raw)) {
      return 'Too many reset emails have been sent recently. Please wait a few minutes and try again.';
    }
    if (/redirect url not allowed|invalid redirect/i.test(raw)) {
      return 'The reset link destination is not allowed by the authentication server. Ask the school to add this page to Supabase Auth Redirect URLs, then use the 6-digit code from the email.';
    }
    if (/token has expired|expired|otp_expired|access_denied/i.test(raw)) {
      return 'This code or link has expired or was already used. Please request a new one.';
    }
    if (/invalid.*(code|token|otp)|otp_invalid/i.test(raw)) {
      return 'That code is incorrect. Check the email and try again, or request a new code.';
    }
    return raw;
  }
  function authFetch(path, body, opts) {
    opts = opts || {};
    return fetch(BASE + '/auth/v1/' + path, {
      method: 'POST',
      headers: headers(opts.headers),
      body: opts.method === 'GET' ? undefined : JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (json) {
        if (!r.ok) {
          var e = new Error(errText(json, 'Request failed (' + r.status + ')'));
          e.status = r.status;
          e.payload = json;
          e.code = json && json.error_code;
          throw e;
        }
        return json;
      });
    });
  }
  function authUserFetch(accessToken) {
    return fetch(BASE + '/auth/v1/user', {
      method: 'GET', headers: headers({ Authorization: 'Bearer ' + accessToken })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (json) {
        if (!r.ok) {
          var e = new Error(errText(json, 'Could not read verified user (' + r.status + ')'));
          e.status = r.status;
          e.payload = json;
          throw e;
        }
        return json;
      });
    });
  }
  function restFetch(path, opts) {
    opts = opts || {};
    return fetch(BASE + '/rest/v1/' + path, {
      method: opts.method || 'GET',
      headers: headers(opts.headers),
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (json) {
        if (!r.ok) {
          var e = new Error(errText(json, 'Database request failed (' + r.status + ')'));
          e.status = r.status;
          e.payload = json;
          e.code = json && json.error_code;
          throw e;
        }
        return json;
      });
    });
  }
  function isMissingColumnErr(e) {
    var s = String((e && e.message) || '');
    return /PGRST204|column .* does not exist|Could not find the .* column/i.test(s);
  }
  function escapeLike(s) {
    return String(s || '').replace(/[\\%_]/g, '\\$&');
  }
  function pendingSave(data) {
    try { sessionStorage.setItem(PENDING_KEY, JSON.stringify(data)); } catch (e) {}
  }
  function pendingLoad() {
    try {
      var raw = sessionStorage.getItem(PENDING_KEY);
      if (!raw) return null;
      var v = JSON.parse(raw);
      if (!v || Date.now() - (v.at || 0) > 60 * 60 * 1000 || !v.email) {
        sessionStorage.removeItem(PENDING_KEY);
        return null;
      }
      return v;
    } catch (e) { return null; }
  }
  function pendingClear() {
    try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {}
  }

  function ensureRoot() {
    if (ROOT && document.body.contains(ROOT)) return ROOT;
    ROOT = document.createElement('div');
    ROOT.id = 'pr-root';
    document.body.appendChild(ROOT);
    return ROOT;
  }
  function clearCooldown() {
    if (COOLDOWN_TIMER) { clearInterval(COOLDOWN_TIMER); COOLDOWN_TIMER = null; }
    RESEND_AT = 0;
    var b = document.getElementById('pr-resend');
    if (b) { b.disabled = false; b.textContent = 'Resend'; delete b.dataset.prOrig; }
  }
  function close() {
    clearCooldown();
    if (ROOT) ROOT.innerHTML = '';
    STATE = null;
  }
  function resendLabel() {
    var secs = Math.ceil(Math.max(0, RESEND_AT - Date.now()) / 1000);
    var b = document.getElementById('pr-resend');
    if (!b) return;
    if (secs > 0) {
      b.disabled = true;
      b.textContent = 'Resend (' + secs + 's)';
    } else {
      clearCooldown();
    }
  }
  function render(step, err, info) {
    var root = ensureRoot();
    var s = STATE || {};
    var body = '';
    var title = 'Forgot Password';
    var hint = 'Verify your identity with an email one-time password to create a new password.';

    if (step === 'identify') {
      var registered = !!s.storedEmail;
      body =
        '<div class="pr-field"><label>Username</label><input id="pr-username" type="text" autocomplete="username" placeholder="Enter your username" value="' + esc(s.username || '') + '"></div>' +
        '<div class="pr-field"><label>' + (registered ? 'Registered email address' : 'Email address to register') + '</label><input id="pr-email" type="email" autocomplete="email" placeholder="you@example.com" value="' + esc(s.email || '') + '"></div>' +
        (registered
          ? '<div class="pr-hint">Enter the email registered to this account (<b>' + esc(s.storedEmail) + '</b>). We will send a verification code to it.</div>'
          : '<div class="pr-hint">No recovery email is registered for this account yet. Enter your current password and the email you want to use for future password resets.</div>' +
            '<div class="pr-field"><label>Current password</label><input id="pr-current" type="password" autocomplete="current-password" placeholder="Confirm your identity"></div>') +
        '<div class="pr-error">' + esc(err || '') + '</div>' +
        '<div class="pr-actions"><button type="button" class="pr-btn pr-btn-ghost" onclick="PasswordReset.close()">Cancel</button>' +
        '<button type="button" class="pr-btn" id="pr-send" onclick="PasswordReset.sendCode()">Send Code</button></div>';
    } else if (step === 'verify') {
      title = 'Verify Email Code';
      hint = 'Enter the verification code sent to <b>' + esc(s.email) + '</b>, or open the verification link in that email.';
      body =
        '<div class="pr-field"><label>One-time code</label><input id="pr-code" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="6-digit code (or use the email link)" maxlength="10"></div>' +
        '<div class="pr-error">' + esc(err || '') + '</div>' +
        (info ? '<div class="pr-info">' + esc(info) + '</div>' : '') +
        '<div class="pr-actions"><button type="button" class="pr-btn pr-btn-ghost" onclick="PasswordReset.back()">Back</button>' +
        '<button type="button" class="pr-btn pr-btn-ghost" id="pr-resend" onclick="PasswordReset.resendCode()">Resend</button>' +
        '<button type="button" class="pr-btn" id="pr-verify" onclick="PasswordReset.verifyCode()">Verify</button></div>';
      if (RESEND_AT > Date.now()) resendLabel();
      if (!COOLDOWN_TIMER) COOLDOWN_TIMER = setInterval(resendLabel, 1000);
    } else {
      clearCooldown();
      if (step === 'newpassword') {
        title = 'Create New Password';
        hint = 'Email verified for <b>' + esc(s.accountName || s.username) + '</b>. Choose a new password.';
        body =
          '<div class="pr-field"><label>New password</label><input id="pr-new" type="password" autocomplete="new-password" placeholder="At least 4 characters"></div>' +
          '<div class="pr-field"><label>Confirm new password</label><input id="pr-confirm" type="password" autocomplete="new-password" placeholder="Re-enter new password"></div>' +
          '<div class="pr-error">' + esc(err || '') + '</div>' +
          '<div class="pr-actions"><button type="button" class="pr-btn pr-btn-ghost" onclick="PasswordReset.close()">Cancel</button>' +
          '<button type="button" class="pr-btn" id="pr-save" onclick="PasswordReset.savePassword()">Update Password</button></div>';
      } else if (step === 'done') {
        title = 'Password Updated';
        hint = 'Your password has been changed. You can now sign in with your new password.';
        body =
          '<div class="pr-info">' + esc(info || 'Success.') + '</div>' +
          '<div class="pr-actions"><button type="button" class="pr-btn" onclick="PasswordReset.close()">Sign In</button></div>';
      }
    }

    root.innerHTML =
      '<div class="pr-overlay" id="pr-overlay">' +
        '<div class="pr-modal" role="dialog" aria-modal="true">' +
          '<button type="button" class="pr-close" onclick="PasswordReset.close()" aria-label="Close">&times;</button>' +
          '<h3>' + title + '</h3>' +
          '<div class="pr-sub">' + hint + '</div>' +
          body +
        '</div>' +
      '</div>';
    var ov = document.getElementById('pr-overlay');
    if (ov) ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    var first = root.querySelector('input');
    if (first) setTimeout(function () { try { first.focus(); } catch (e) {} }, 30);
    var enterTarget = root.querySelector('#pr-send, #pr-verify, #pr-save');
    root.querySelectorAll('input').forEach(function (inp) {
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && enterTarget) { e.preventDefault(); enterTarget.click(); }
      });
    });
  }

  function injectStyles() {
    if (document.getElementById('pr-styles')) return;
    var st = document.createElement('style');
    st.id = 'pr-styles';
    st.textContent =
      '.pr-overlay{position:fixed;inset:0;background:rgba(10,17,40,.72);display:flex;align-items:center;justify-content:center;z-index:100000;padding:18px;}' +
      '.pr-modal{background:var(--paper-card,#fff);color:var(--ink,#1c2440);border-radius:10px;max-width:430px;width:100%;padding:28px;position:relative;box-shadow:0 30px 90px rgba(0,0,0,.45);max-height:92vh;overflow-y:auto;}' +
      '.pr-modal h3{margin:0 0 6px;font-size:20px;color:var(--navy-deep,#16224a);}' +
      '.pr-sub{font-size:13px;line-height:1.5;color:var(--ink-soft,#5b647d);margin-bottom:20px;}' +
      '.pr-close{position:absolute;top:12px;right:14px;border:none;background:none;font-size:22px;line-height:1;cursor:pointer;color:var(--ink-soft,#5b647d);}' +
      '.pr-field{margin-bottom:14px;text-align:left;}' +
      '.pr-field label{display:block;font-size:12px;font-weight:600;margin-bottom:5px;color:var(--navy,#22346c);}' +
      '.pr-field input{width:100%;box-sizing:border-box;padding:11px 13px;border:1.5px solid var(--line,#d7dce8);border-radius:6px;font-size:14px;background:#fbfbfd;color:var(--ink,#1c2440);}' +
      '.pr-field input:focus{outline:none;border-color:var(--navy-mid,#2a3f7c);background:#fff;box-shadow:0 0 0 3px rgba(42,63,124,.12);}' +
      '.pr-hint,.pr-info{font-size:12px;line-height:1.5;color:var(--ink-soft,#5b647d);background:rgba(42,63,124,.06);padding:9px 11px;border-radius:6px;margin:6px 0 12px;}' +
      '.pr-info{color:var(--navy,#22346c);}' +
      '.pr-error{color:#c0392b;font-size:12.5px;min-height:16px;margin:4px 0 8px;}' +
      '.pr-actions{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:6px;}' +
      '.pr-btn{border:none;border-radius:6px;padding:11px 18px;font-size:13.5px;font-weight:600;cursor:pointer;background:var(--navy-deep,#16224a);color:#fff;}' +
      '.pr-btn:hover{filter:brightness(1.12);}' +
      '.pr-btn:disabled{opacity:.6;cursor:wait;}' +
      '.pr-btn-ghost{background:transparent;color:var(--navy,#22346c);border:1.5px solid var(--line,#d7dce8);}' +
      '@media(max-width:480px){.pr-modal{padding:22px 18px;}.pr-actions .pr-btn{flex:1 1 auto;}}';
    document.head.appendChild(st);
  }

  function busy(id, on, txt) {
    var b = document.getElementById(id);
    if (!b) return;
    if (on) {
      if (b.dataset.prOrig === undefined) b.dataset.prOrig = b.textContent;
      b.disabled = true;
      b.textContent = txt || 'Working...';
    } else {
      b.disabled = false;
      if (b.dataset.prOrig !== undefined) b.textContent = b.dataset.prOrig;
    }
  }

  var SETTINGS_COLS = 'id,adminUsername,adminPassword,email,adminRecoveryEmail';
  var TEACHER_COLS = 'id,full_name,username,password,email,recovery_email';
  var STUDENT_COLS = 'id,full_name,school_roll_no,username,password,recovery_email';

  async function getSettings() {
    return restFetch('site_settings?select=' + encodeURIComponent(SETTINGS_COLS) + '&limit=1').catch(function (e) {
      if (isMissingColumnErr(e)) return restFetch('site_settings?select=id,adminUsername,adminPassword,email&limit=1');
      throw e;
    });
  }
  async function queryCredentials(table, columns, column, value) {
    var q = table + '?select=' + encodeURIComponent(columns) + '&' +
      encodeURIComponent(column) + '=ilike.' + encodeURIComponent(escapeLike(value)) + '&limit=20';
    try { return await restFetch(q); } catch (e) {
      if (isMissingColumnErr(e)) {
        var fallback = columns.split(',').filter(function (c) { return !/recovery_email|adminRecoveryEmail/.test(c.trim()); }).join(',');
        if (fallback !== columns) return await restFetch(table + '?select=' + encodeURIComponent(fallback) + '&' +
          encodeURIComponent(column) + '=ilike.' + encodeURIComponent(escapeLike(value)) + '&limit=20');
      }
      throw e;
    }
  }

  async function findAccount(username) {
    var u = String(username || '').trim().toLowerCase();
    if (!u) return null;
    var setRows = await getSettings();
    var set = setRows && setRows[0];
    if (set && String(set.adminUsername || '').toLowerCase() === u) {
      return { role: 'admin', id: set.id, name: 'Administrator', username: set.adminUsername,
        password: set.adminPassword, storedEmail: set.adminRecoveryEmail || set.email || '' };
    }
    if (MODE === 'admin') return null;

    var teachers = await queryCredentials('teachers', TEACHER_COLS, 'username', u);
    var t = (teachers || []).find(function (r) { return String(r.username || '').toLowerCase() === u; });
    if (t) {
      return { role: 'teacher', id: t.id, name: t.full_name, username: t.username,
        password: t.password, storedEmail: t.recovery_email || t.email || '' };
    }
    var students = await queryCredentials('students', STUDENT_COLS, 'username', u);
    var st = (students || []).find(function (r) { return String(r.username || '').toLowerCase() === u; });
    if (st) {
      return { role: 'student', id: st.id, name: st.full_name, username: st.username,
        password: st.password, roll: st.school_roll_no, storedEmail: st.recovery_email || '' };
    }
    return null;
  }

  /* Used by the email-link flow: the Supabase verification response carries
     the authenticated email, so we don't need sessionStorage from the browser
     that originally requested the code. That makes links work across devices
     and email apps. */
  async function findAccountByEmail(email) {
    var e = String(email || '').trim().toLowerCase();
    if (!e) return null;
    var lit = escapeLike(e);
    var setRows = await getSettings();
    var set = setRows && setRows[0];
    if (set && String(set.adminRecoveryEmail || set.email || '').toLowerCase() === e) {
      return { role: 'admin', id: set.id, name: 'Administrator', username: set.adminUsername,
        password: set.adminPassword, storedEmail: set.adminRecoveryEmail || set.email || '' };
    }
    if (MODE !== 'admin') {
      var teachers = await restFetch('teachers?select=' + encodeURIComponent(TEACHER_COLS) + '&or=' +
        encodeURIComponent('(recovery_email.ilike.' + lit + ',email.ilike.' + lit + ')') + '&limit=20').catch(function (err) {
        if (isMissingColumnErr(err)) return queryCredentials('teachers', TEACHER_COLS, 'email', e);
        throw err;
      });
      var t = (teachers || []).find(function (r) {
        return String(r.recovery_email || r.email || '').toLowerCase() === e;
      });
      if (t) {
        return { role: 'teacher', id: t.id, name: t.full_name, username: t.username,
          password: t.password, storedEmail: t.recovery_email || t.email || '' };
      }
      var students = await queryCredentials('students', STUDENT_COLS, 'recovery_email', e).catch(function () { return []; });
      var st = (students || []).find(function (r) { return String(r.recovery_email || '').toLowerCase() === e; });
      if (st) {
        return { role: 'student', id: st.id, name: st.full_name, username: st.username,
          password: st.password, roll: st.school_roll_no, storedEmail: st.recovery_email || '' };
      }
    }
    return null;
  }

  function open() {
    injectStyles();
    STATE = { step: 'identify', username: '', email: '', storedEmail: '', account: null };
    render('identify');
  }
  function back() {
    if (!STATE) return open();
    STATE.step = 'identify';
    STATE.storedEmail = STATE.account ? (STATE.account.storedEmail || '') : '';
    render('identify');
  }

  function redirectUrl() {
    // Override for deployments where the form is opened from file:// or where
    // the allowlisted Supabase Auth redirect URL differs from this page.
    if (typeof window.PASSWORD_RESET_REDIRECT_URL === 'string' && /^https?:\/\//i.test(window.PASSWORD_RESET_REDIRECT_URL)) {
      return window.PASSWORD_RESET_REDIRECT_URL;
    }
    try {
      if (!/^https?:$/.test(window.location.protocol)) return '';
      var u = new URL(window.location.href);
      if (!/^https?:$/.test(u.protocol) || u.origin === 'null') return '';
      return u.origin + u.pathname + '?reset=1';
    } catch (e) { return ''; }
  }
  function otpBody(email, includeRedirect) {
    var body = { email: email, create_user: true, should_create_user: true };
    if (includeRedirect) {
      var r = redirectUrl();
      if (r) body.email_redirect_to = r;
    }
    return body;
  }
  async function sendOtp(email) {
    var r = redirectUrl();
    try {
      return await authFetch('otp', otpBody(email, !!r));
    } catch (e) {
      // Either file:// (no redirect) or an unallowlisted redirect URL: retry
      // as a code-only OTP so password reset still works in those setups.
      if (r && /redirect url not allowed|invalid redirect/i.test(e.message)) {
        return await authFetch('otp', otpBody(email, false));
      }
      throw e;
    }
  }

  async function sendCode() {
    var u = ((document.getElementById('pr-username') || {}).value || '').trim();
    var email = ((document.getElementById('pr-email') || {}).value || '').trim();
    var current = ((document.getElementById('pr-current') || {}).value || '');
    STATE.username = u; STATE.email = email;
    if (!u || !email) { render('identify', 'Please enter both your username and email address.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { render('identify', 'Please enter a valid email address.'); return; }
    busy('pr-send', true, 'Checking account...');
    var account;
    try {
      account = await findAccount(u);
    } catch (e) {
      busy('pr-send', false);
      render('identify', 'Could not reach the server: ' + friendlyError(e));
      return;
    }
    if (!account) {
      busy('pr-send', false);
      render('identify', 'No account found with that username.');
      return;
    }
    if (account.storedEmail && account.storedEmail.toLowerCase() !== email.toLowerCase()) {
      busy('pr-send', false);
      STATE.account = account;
      STATE.storedEmail = account.storedEmail;
      render('identify', 'That email does not match the email registered for this account (' + account.storedEmail + ').');
      return;
    }
    // No recovery email yet: require the current password before binding a
    // new one, so knowing only a username cannot take over an account.
    if (!account.storedEmail && (!current || current !== (account.password || ''))) {
      busy('pr-send', false);
      STATE.account = account;
      STATE.storedEmail = '';
      render('identify', 'Incorrect current password. If you do not know it, contact the school office to register a recovery email.');
      return;
    }
    STATE.account = account;
    STATE.storedEmail = account.storedEmail || '';
    busy('pr-send', true, 'Sending code...');
    try {
      await sendOtp(email);
    } catch (e) {
      busy('pr-send', false);
      render('identify', 'Could not send the code: ' + friendlyError(e));
      return;
    }
    busy('pr-send', false);
    pendingSave({ username: account.username, email: email, role: account.role, id: account.id,
      accountName: account.name, storedEmail: account.storedEmail || '', at: Date.now() });
    RESEND_AT = Date.now() + RESEND_WAIT_MS;
    STATE.step = 'verify';
    render('verify', '', 'A verification code (or login link) has been sent to ' + email + '.');
  }

  async function resendCode() {
    if (!STATE || !STATE.email || Date.now() < RESEND_AT) return;
    RESEND_AT = Date.now() + RESEND_WAIT_MS;
    busy('pr-resend', true, 'Resending...');
    try {
      await sendOtp(STATE.email);
      render('verify', '', 'A new code has been sent to ' + STATE.email + '.');
    } catch (e) {
      RESEND_AT = 0;
      busy('pr-resend', false);
      clearCooldown();
      render('verify', 'Could not resend: ' + friendlyError(e), '');
    }
  }

  async function verifyCode() {
    if (!STATE || !STATE.email) return;
    var code = ((document.getElementById('pr-code') || {}).value || '').replace(/\s+/g, '');
    if (!code) { render('verify', 'Please enter the code from your email.', ''); return; }
    busy('pr-verify', true, 'Verifying...');
    try {
      var res = await authFetch('verify', { email: STATE.email, token: code, type: 'email' });
      if (!res || (!res.access_token && !res.user)) throw new Error('Verification did not succeed.');
      STATE.verified = true;
      render('newpassword');
    } catch (e) {
      busy('pr-verify', false);
      render('verify', friendlyError(e), '');
    }
  }

  /* Keep the portal's cached exam_portal_kv blobs in sync with relational
     tables. Without this, a password reset on admin.html leaves the portal
     kv cache holding the old password until a full background sync. Photos
     are stripped from the kv blobs, exactly like persistStructure/persistAuth
     in Login_portal.html. */
  async function updateKvPassword(account, next, email) {
    var id = String(account.id);
    async function patchKey(key, updater) {
      var rows = await restFetch('exam_portal_kv?select=value&key=eq.' + encodeURIComponent(key) + '&limit=1');
      if (!Array.isArray(rows) || !rows.length || !rows[0] || !rows[0].value) return;
      var value = rows[0].value;
      if (!updater(value)) return;
      await restFetch('exam_portal_kv?key=eq.' + encodeURIComponent(key), {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: { value: value, updated_at: new Date().toISOString() }
      });
    }
    await patchKey('auth', function (v) {
      if (account.role === 'admin') {
        if (!v.admin) v.admin = {};
        v.admin.username = account.username;
        v.admin.password = next;
        return true;
      }
      var list = account.role === 'teacher' ? v.teachers : null;
      if (!Array.isArray(list)) return false;
      var t = list.find(function (r) { return String(r.id) === id; });
      if (!t) return false;
      t.password = next;
      t.previousPassword = null;
      t.mustChangePassword = false;
      t.recoveryEmail = email;
      v.teachers = list.map(function (r) { var copy = Object.assign({}, r); delete copy.photo; return copy; });
      return true;
    });
    if (account.role !== 'admin') {
      await patchKey('structure', function (v) {
        if (!Array.isArray(v.students)) return false;
        var s = v.students.find(function (r) { return String(r.id) === id; });
        if (!s) return false;
        s.password = next;
        s.previousPassword = null;
        s.mustChangePassword = false;
        s.recoveryEmail = email;
        v.students = v.students.map(function (r) { var copy = Object.assign({}, r); delete copy.photo; return copy; });
        return true;
      });
    }
  }

  function invalidateSettingsCache() {
    try { if (typeof DataStore !== 'undefined' && DataStore._cache) delete DataStore._cache.SETTINGS; } catch (e) {}
    try { if (typeof CacheManager !== 'undefined' && CacheManager.invalidate) CacheManager.invalidate('SETTINGS'); } catch (e) {}
    try { localStorage.removeItem('sss_site_settings'); } catch (e) {}
  }

  async function savePassword() {
    if (!STATE || !STATE.verified || !STATE.account) return;
    var next = (document.getElementById('pr-new') || {}).value || '';
    var confirmPwd = (document.getElementById('pr-confirm') || {}).value || '';
    if (!next || !confirmPwd) { render('newpassword', 'Please fill in both password fields.'); return; }
    if (next.length < 4) { render('newpassword', 'New password should be at least 4 characters.'); return; }
    if (next !== confirmPwd) { render('newpassword', 'Passwords do not match.'); return; }
    if (STATE.account.password && next === STATE.account.password) {
      render('newpassword', 'Please choose a password different from your current one.'); return;
    }
    busy('pr-save', true, 'Updating...');
    var a = STATE.account;
    var email = STATE.email;
    try {
      if (a.role === 'admin') {
        await restFetch('site_settings?id=eq.' + encodeURIComponent(a.id), {
          method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { adminPassword: next }
        });
        try {
          await restFetch('site_settings?id=eq.' + encodeURIComponent(a.id), {
            method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { adminRecoveryEmail: email }
          });
        } catch (e2) { if (!isMissingColumnErr(e2)) throw e2; }
        invalidateSettingsCache();
      } else {
        var table = a.role === 'teacher' ? 'teachers' : 'students';
        var url = table + '?id=eq.' + encodeURIComponent(a.id);
        try {
          await restFetch(url, { method: 'PATCH', headers: { Prefer: 'return=minimal' },
            body: { password: next, recovery_email: email } });
        } catch (e) {
          if (!isMissingColumnErr(e)) throw e;
          await restFetch(url, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { password: next } });
        }
      }
      // Keep both login screens working immediately; failure here is logged
      // but does not undo the authoritative relational-table update.
      try { await updateKvPassword(a, next, email); } catch (eKv) { console.warn('PasswordReset kv sync failed', eKv); }
      if (typeof ON_SUCCESS === 'function') await ON_SUCCESS(a, next, email);
    } catch (e) {
      busy('pr-save', false);
      render('newpassword', 'Could not save your new password: ' + friendlyError(e));
      return;
    }
    busy('pr-save', false);
    pendingClear();
    try { await authFetch('logout', {}); } catch (e) {}
    STATE.step = 'done';
    render('done', '', 'Your password for ' + (a.username || a.name || 'your account') + ' has been updated.');
  }

  function cleanUrl() {
    try { history.replaceState(null, '', window.location.pathname); } catch (e) {}
  }

  async function handleMagicLink() {
    var params = new URLSearchParams(window.location.search);
    var hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
    var tokenHash = params.get('token_hash') || hashParams.get('token_hash');
    var type = params.get('type') || hashParams.get('type') || 'email';
    var accessToken = hashParams.get('access_token') || params.get('access_token');
    var linkError = params.get('error_description') || hashParams.get('error_description') ||
      params.get('error_code') || params.get('error');
    var pkceCode = params.get('code');
    var pending = pendingLoad();
    if (tokenHash || accessToken) {
      injectStyles();
      try {
        var res;
        var verifiedEmail = '';
        if (tokenHash) {
          // Email templates may use type=magiclink or type=email; try the one
          // supplied in the URL first, then the other supported OTP types.
          var types = [type, 'email', 'magiclink', 'recovery'].filter(function (t, i, arr) { return t && arr.indexOf(t) === i; });
          var lastErr = null;
          for (var i = 0; i < types.length; i++) {
            try {
              res = await authFetch('verify', { token_hash: tokenHash, type: types[i] });
              if (res && (res.access_token || res.user)) { lastErr = null; break; }
            } catch (e) { lastErr = e; }
          }
          if (lastErr) throw lastErr;
        } else {
          res = { user: await authUserFetch(accessToken) };
        }
        if (!res || !res.user) throw new Error('Link could not be verified.');
        verifiedEmail = String(res.user.email || '').trim();
        if (!verifiedEmail) throw new Error('Verified email was not returned.');
        var a = null;
        if (pending && String(pending.email || '').toLowerCase() === verifiedEmail.toLowerCase()) {
          a = await findAccount(pending.username);
          if (a && pending.role && a.role !== pending.role) a = null;
        }
        if (!a) a = await findAccountByEmail(verifiedEmail);
        if (!a) throw new Error('No account matches ' + verifiedEmail + '. Request a new code using your username.');
        if (a.storedEmail && a.storedEmail.toLowerCase() !== verifiedEmail.toLowerCase()) {
          throw new Error('Email does not match this account.');
        }
        STATE = { step: 'newpassword', username: a.username, email: verifiedEmail,
          storedEmail: a.storedEmail || '', accountName: a.name, account: a, verified: true };
        cleanUrl();
        render('newpassword');
        return true;
      } catch (e) {
        pendingClear();
        STATE = { step: 'identify', username: (pending && pending.username) || '',
          email: (pending && pending.email) || '', storedEmail: '' };
        cleanUrl();
        render('identify', 'Verification link failed: ' + friendlyError(e));
        return true;
      }
    }
    if (linkError || pkceCode) {
      pendingClear();
      injectStyles();
      STATE = { step: 'identify', username: (pending && pending.username) || '',
        email: (pending && pending.email) || '', storedEmail: '' };
      cleanUrl();
      render('identify', linkError
        ? 'Verification link failed: ' + friendlyError(new Error(String(linkError)))
        : 'This verification link cannot be completed in this browser. Please request a new code and enter the 6-digit code from the email.');
      return true;
    }
    return false;
  }

  async function init(opts) {
    opts = opts || {};
    MODE = opts.mode === 'admin' ? 'admin' : 'portal';
    ON_SUCCESS = typeof opts.onPasswordChanged === 'function' ? opts.onPasswordChanged : null;
    var handled = await handleMagicLink();
    if (!handled && new URLSearchParams(window.location.search).get('reset') === '1') {
      cleanUrl();
      if (!ROOT || !ROOT.innerHTML) open();
    }
  }

  return {
    init: init, open: open, back: back, close: close, sendCode: sendCode, resendCode: resendCode,
    verifyCode: verifyCode, savePassword: savePassword
  };
})();
