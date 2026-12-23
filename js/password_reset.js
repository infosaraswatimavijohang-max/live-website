window.PasswordReset = (function () {
  var BASE = (typeof SUPABASE_URL !== 'undefined' ? SUPABASE_URL : '')
    || 'https://amqffyhlutiqarwdzcir.supabase.co';
  var KEY = (typeof SUPABASE_ANON_KEY !== 'undefined' ? SUPABASE_ANON_KEY : '')
    || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtcWZmeWhsdXRpcWFyd2R6Y2lyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ0NzY1OTMsImV4cCI6MjEwMDA1MjU5M30.lXEfA_k6me8BMZ6jggjQVnU--UzqJLmzoiDgWOazRRQ';
  var PENDING_KEY = 'sss_pw_reset_pending';
  var MODE = 'portal';
  var ON_SUCCESS = null;
  var STATE = null;
  var ROOT = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function headers(extra) {
    var h = { apikey: KEY, 'Content-Type': 'application/json' };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }
  function errText(json, fallback) {
    return (json && (json.msg || json.error_description || json.message || json.error)) || fallback;
  }
  function authFetch(path, body) {
    return fetch(BASE + '/auth/v1/' + path, {
      method: 'POST', headers: headers(), body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (json) {
        if (!r.ok) throw new Error(errText(json, 'Request failed (' + r.status + ')'));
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
  function pendingSave(data) {
    try { sessionStorage.setItem(PENDING_KEY, JSON.stringify(data)); } catch (e) {}
  }
  function pendingLoad() {
    try {
      var raw = sessionStorage.getItem(PENDING_KEY);
      if (!raw) return null;
      var v = JSON.parse(raw);
      if (!v || Date.now() - (v.at || 0) > 15 * 60 * 1000 || !v.username || !v.email) {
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
  function close() {
    if (ROOT) ROOT.innerHTML = '';
    STATE = null;
  }
  function render(step, err, info) {
    var root = ensureRoot();
    var s = STATE || {};
    var body = '';
    var title = 'Forgot Password';
    var hint = 'Verify your identity with an email one-time password to create a new password.';

    if (step === 'identify') {
      body =
        '<div class="pr-field"><label>Username</label><input id="pr-username" type="text" autocomplete="username" placeholder="Enter your username" value="' + esc(s.username || '') + '"></div>' +
        '<div class="pr-field"><label>Email address</label><input id="pr-email" type="email" autocomplete="email" placeholder="you@example.com" value="' + esc(s.email || '') + '"></div>' +
        '<div class="pr-hint">' + (s.storedEmail
          ? 'Enter the email registered to this account (<b>' + esc(s.storedEmail) + '</b>).'
          : 'No recovery email is set yet. Enter your email — we will send a code to verify it and bind it to your account.') + '</div>' +
        '<div class="pr-error">' + esc(err || '') + '</div>' +
        '<div class="pr-actions"><button type="button" class="pr-btn pr-btn-ghost" onclick="PasswordReset.close()">Cancel</button>' +
        '<button type="button" class="pr-btn" id="pr-send" onclick="PasswordReset.sendCode()">Send Code</button></div>';
    } else if (step === 'verify') {
      title = 'Verify Email Code';
      hint = 'Enter the 6-digit code sent to <b>' + esc(s.email) + '</b>, or open the verification link in that email.';
      body =
        '<div class="pr-field"><label>One-time code</label><input id="pr-code" type="text" inputmode="numeric" autocomplete="one-time-code" placeholder="6-digit code" maxlength="10"></div>' +
        '<div class="pr-error">' + esc(err || '') + '</div>' +
        (info ? '<div class="pr-info">' + esc(info) + '</div>' : '') +
        '<div class="pr-actions"><button type="button" class="pr-btn pr-btn-ghost" onclick="PasswordReset.back()">Back</button>' +
        '<button type="button" class="pr-btn pr-btn-ghost" onclick="PasswordReset.resendCode()">Resend</button>' +
        '<button type="button" class="pr-btn" id="pr-verify" onclick="PasswordReset.verifyCode()">Verify</button></div>';
    } else if (step === 'newpassword') {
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

  async function queryCredentials(table, columns, username) {
    var q = restFetch(table + '?select=' + encodeURIComponent(columns) + '&username=ilike.' + encodeURIComponent(username) + '&limit=5');
    try { return await q; } catch (e) {
      if (isMissingColumnErr(e)) {
        var fallback = columns.split(',').filter(function (c) { return !/recovery_email|adminRecoveryEmail/.test(c.trim()); }).join(',');
        if (fallback !== columns) return await restFetch(table + '?select=' + encodeURIComponent(fallback) + '&username=ilike.' + encodeURIComponent(username) + '&limit=5');
      }
      throw e;
    }
  }

  async function findAccount(username) {
    var u = String(username || '').trim().toLowerCase();
    if (!u) return null;
    if (MODE === 'admin') {
      var rows = await restFetch('site_settings?select=id,adminUsername,adminPassword,email,adminRecoveryEmail&limit=1').catch(function (e) {
        if (isMissingColumnErr(e)) return restFetch('site_settings?select=id,adminUsername,adminPassword,email&limit=1');
        throw e;
      });
      var set = rows && rows[0];
      if (set && String(set.adminUsername || '').toLowerCase() === u) {
        return { role: 'admin', id: set.id, name: 'Administrator', username: set.adminUsername,
          password: set.adminPassword, storedEmail: set.adminRecoveryEmail || '' };
      }
      return null;
    }
    var setRows = await restFetch('site_settings?select=id,adminUsername,adminPassword,adminRecoveryEmail&limit=1').catch(function () { return []; });
    var s = setRows && setRows[0];
    if (s && String(s.adminUsername || '').toLowerCase() === u) {
      return { role: 'admin', id: s.id, name: 'Administrator', username: s.adminUsername,
        password: s.adminPassword, storedEmail: s.adminRecoveryEmail || '' };
    }
    var teachers = await queryCredentials('teachers', 'id,full_name,username,password,email,recovery_email', u);
    var t = (teachers || []).find(function (r) { return String(r.username || '').toLowerCase() === u; });
    if (t) {
      return { role: 'teacher', id: t.id, name: t.full_name, username: t.username,
        password: t.password, storedEmail: t.recovery_email || t.email || '' };
    }
    var students = await queryCredentials('students', 'id,full_name,school_roll_no,username,password,recovery_email', u);
    var st = (students || []).find(function (r) { return String(r.username || '').toLowerCase() === u; });
    if (st) {
      return { role: 'student', id: st.id, name: st.full_name, username: st.username,
        password: st.password, roll: st.school_roll_no, storedEmail: st.recovery_email || '' };
    }
    return null;
  }

  function open() {
    injectStyles();
    STATE = { step: 'identify', username: '', email: '', account: null };
    render('identify');
  }
  function back() {
    if (!STATE) return open();
    STATE.step = 'identify';
    STATE.storedEmail = STATE.account ? (STATE.account.storedEmail || '') : '';
    render('identify');
  }

  function redirectUrl() {
    try {
      return window.location.origin + window.location.pathname + '?reset=1';
    } catch (e) { return undefined; }
  }
  function otpBody(email) {
    var body = { email: email, create_user: true, should_create_user: true };
    var r = redirectUrl();
    if (r) body.email_redirect_to = r;
    return body;
  }

  async function sendCode() {
    var u = (document.getElementById('pr-username') || {}).value || '';
    var email = ((document.getElementById('pr-email') || {}).value || '').trim();
    u = u.trim();
    STATE.username = u; STATE.email = email;
    if (!u || !email) { render('identify', 'Please enter both your username and email address.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { render('identify', 'Please enter a valid email address.'); return; }
    busy('pr-send', true, 'Checking account...');
    var account;
    try {
      account = await findAccount(u);
    } catch (e) {
      busy('pr-send', false);
      render('identify', 'Could not reach the server: ' + e.message);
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
      render('identify', 'That email does not match the email registered for this account.');
      return;
    }
    STATE.username = u;
    STATE.email = email;
    STATE.account = account;
    STATE.storedEmail = account.storedEmail || '';
    busy('pr-send', true, 'Sending code...');
    try {
      await authFetch('otp', otpBody(email));
    } catch (e) {
      busy('pr-send', false);
      render('identify', 'Could not send the code: ' + e.message);
      return;
    }
    busy('pr-send', false);
    pendingSave({ username: account.username, email: email, role: account.role, id: account.id,
      accountName: account.name, storedEmail: account.storedEmail || '', at: Date.now() });
    STATE.step = 'verify';
    render('verify', '', 'A verification code (or login link) has been sent to ' + email + '.');
  }

  async function resendCode() {
    if (!STATE || !STATE.email) return;
    busy('pr-verify', true, 'Resending...');
    try {
      await authFetch('otp', otpBody(STATE.email));
      render('verify', '', 'A new code has been sent to ' + STATE.email + '.');
    } catch (e) {
      busy('pr-verify', false);
      render('verify', 'Could not resend: ' + e.message, '');
    }
  }

  async function verifyCode() {
    if (!STATE || !STATE.email) return;
    var code = ((document.getElementById('pr-code') || {}).value || '').trim();
    if (!code) { render('verify', 'Please enter the code from your email.', ''); return; }
    busy('pr-verify', true, 'Verifying...');
    try {
      var res = await authFetch('verify', { email: STATE.email, token: code, type: 'email' });
      if (!res || (!res.access_token && !res.user)) throw new Error('Verification did not succeed.');
      STATE.verified = true;
      render('newpassword');
    } catch (e) {
      busy('pr-verify', false);
      render('verify', 'Invalid or expired code. ' + e.message, '');
    }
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
        var payload = { adminPassword: next };
        try {
          await restFetch('site_settings?id=eq.' + encodeURIComponent(a.id), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: payload });
        } catch (e) { throw e; }
        try {
          await restFetch('site_settings?id=eq.' + encodeURIComponent(a.id), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { adminRecoveryEmail: email } });
        } catch (e2) {}
        if (typeof DataStore !== 'undefined') {
          try {
            var cur = await DataStore.get('SETTINGS') || {};
            cur.adminPassword = next;
            cur.adminRecoveryEmail = email;
            DataStore._cache['SETTINGS'] = cur;
            if (typeof CacheManager !== 'undefined') CacheManager.set('SETTINGS', cur);
            localStorage.setItem('sss_site_settings', JSON.stringify(cur));
          } catch (e3) {}
        }
      } else {
        var table = a.role === 'teacher' ? 'teachers' : 'students';
        var update = { password: next, recovery_email: email };
        try {
          await restFetch(table + '?id=eq.' + encodeURIComponent(a.id), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: update });
        } catch (e) {
          if (!isMissingColumnErr(e)) throw e;
          await restFetch(table + '?id=eq.' + encodeURIComponent(a.id), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { password: next } });
        }
        if (typeof ON_SUCCESS === 'function') await ON_SUCCESS(a, next, email);
      }
    } catch (e) {
      busy('pr-save', false);
      render('newpassword', 'Could not save your new password: ' + e.message);
      return;
    }
    busy('pr-save', false);
    pendingClear();
    try { await authFetch('logout', {}); } catch (e) {}
    STATE.step = 'done';
    render('done', '', 'Your password for ' + (a.username || a.name || 'your account') + ' has been updated.');
  }

  async function handleMagicLink() {
    var params = new URLSearchParams(window.location.search);
    var hashParams = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
    var tokenHash = params.get('token_hash') || hashParams.get('token_hash');
    var type = params.get('type') || hashParams.get('type') || 'magiclink';
    var accessToken = hashParams.get('access_token');
    var pending = pendingLoad();
    if (!tokenHash && !accessToken) return;
    if (!pending) return;
    injectStyles();
    try {
      var res;
      if (tokenHash) {
        res = await authFetch('verify', { token_hash: tokenHash, type: type });
      } else {
        res = { access_token: accessToken };
      }
      if (!res || (!res.access_token && !res.user)) throw new Error('Link could not be verified.');
      var a = await findAccount(pending.username);
      if (!a || (pending.role && a.role !== pending.role)) throw new Error('Account not found.');
      if (pending.storedEmail && String(pending.storedEmail).toLowerCase() !== String(pending.email).toLowerCase()) {
        throw new Error('Email does not match this account.');
      }
      STATE = { step: 'newpassword', username: pending.username, email: pending.email,
        storedEmail: pending.storedEmail || '', account: a, verified: true };
      render('newpassword');
    } catch (e) {
      pendingClear();
      STATE = { step: 'identify', username: pending.username || '', email: pending.email || '' };
      render('identify', 'Verification link failed: ' + e.message);
    }
    try {
      var clean = window.location.pathname;
      history.replaceState(null, '', clean);
    } catch (e) {}
  }

  function init(opts) {
    opts = opts || {};
    MODE = opts.mode === 'admin' ? 'admin' : 'portal';
    ON_SUCCESS = typeof opts.onPasswordChanged === 'function' ? opts.onPasswordChanged : null;
    handleMagicLink();
    if (new URLSearchParams(window.location.search).get('reset') === '1') {
      try { history.replaceState(null, '', window.location.pathname); } catch (e) {}
      if (!ROOT || !ROOT.innerHTML) open();
    }
  }

  return {
    init: init, open: open, back: back, close: close, sendCode: sendCode, resendCode: resendCode,
    verifyCode: verifyCode, savePassword: savePassword
  };
})();
