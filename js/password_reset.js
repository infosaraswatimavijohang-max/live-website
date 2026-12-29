/* Email OTP password reset for admin.html and Login_portal.html.
   Flow:
     1. User enters their email address (username optional) and requests a code.
        Primary delivery: Postgres RPC request_password_reset_otp (sql/017) —
        generates the 6-digit code on the server (never returned to JS), stores
        only its bcrypt hash, and sends it via pg_net to EmailJS. Fallback (when
        sql/017 or EmailJS keys are missing): Supabase Auth /auth/v1/otp.
     2. A popup opens with both the 6-digit OTP inputs and the Reset Password
        form. Submitting verifies the OTP and immediately writes the new password:
          - EmailJS RPC path: verify_password_reset_otp -> apply_password_reset
            (updates site_settings.adminPassword / teachers.password /
            students.password + recovery_email atomically on the server).
          - Supabase Auth fallback path: /auth/v1/verify, then REST PATCH of
            site_settings / teachers / students.
          Both paths also mirror into:
          - exam_portal_kv 'auth' and 'structure' blobs (photo-free)
          - portal in-memory AUTH/STRUCT via onPasswordChanged callback
          - SETTINGS caches (admin)
          - Supabase Auth user password via PUT /auth/v1/user (fallback only). */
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
  var DELIVERY_TIMER = null;
  var SAVING = false;
  var PREV_OVERFLOW = '';
  var KEY_HANDLER = null;

  /* ---------- helpers ---------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function icon(name, size) {
    var s = size || 18;
    var paths = {
      mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
      shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
      lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
      key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
      eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
      eyeOff: '<path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 10 8 10 8a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 8 10 8a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/><path d="M9.88 9.88a3 3 0 0 0 4.24 4.24"/>',
      check: '<path d="M20 6 9 17l-5-5"/>',
      checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 6-6"/>',
      alert: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>',
      arrowLeft: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
      close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'
    };
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || paths.mail) + '</svg>';
  }
  function headers(extra) {
    var h = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
    if (extra) Object.keys(extra).forEach(function (k) { h[k] = extra[k]; });
    return h;
  }
  function errText(json, fallback) {
    return (json && (json.msg || json.error_description || json.message || json.error)) || fallback;
  }
  function friendlyError(e) {
    var raw = String((e && e.message) || 'Request failed');
    var code = String((e && e.payload && e.payload.error_code) || (e && e.code) || '');
    if (code === 'over_email_send_rate_limit' || /email rate limit exceeded|over_email_send_rate_limit|rate limit/i.test(raw)) {
      return 'Too many reset emails have been sent recently. Please wait a few minutes and try again.';
    }
    if (/Error sending (confirmation|magic link|recovery) email|unexpected_failure/i.test(raw)) {
      return 'Supabase\'s mail server could not send the email. Run sql/017_emailjs_password_reset.sql with your EmailJS keys to enable reliable OTP codes.';
    }
    if (/redirect url not allowed|invalid redirect/i.test(raw)) {
      return 'The reset link destination is not allowed by Supabase Auth. Ask the school to add this page to Redirect URLs, then use the 6-digit code from the email.';
    }
    if (/token has expired|expired|otp_expired|access_denied/i.test(raw)) {
      return 'This code or link has expired or was already used. Tap Resend OTP to get a fresh code.';
    }
    if (/invalid.*(code|token|otp)|otp_invalid|token is invalid/i.test(raw)) {
      return 'That OTP code is incorrect. Check the 6-digit code in your email and try again.';
    }
    if (/failed to fetch|networkerror|network request failed/i.test(raw)) {
      return 'Could not reach the server. Check your internet connection and try again.';
    }
    return raw;
  }
  function authFetch(path, body, opts) {
    opts = opts || {};
    var method = opts.method || 'POST';
    var extra = {};
    if (opts.token) extra.Authorization = 'Bearer ' + opts.token;
    return fetch(BASE + '/auth/v1/' + path, {
      method: method,
      headers: headers(extra),
      body: (method === 'GET' || method === 'HEAD') ? undefined : JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (json) {
        if (!r.ok) {
          var e = new Error(errText(json, 'Request failed (' + r.status + ')'));
          e.status = r.status;
          e.payload = json;
          e.code = json && (json.error_code || json.code);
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
      return r.json().catch(function () { return null; }).then(function (json) {
        if (!r.ok) {
          var e = new Error(errText(json, 'Database request failed (' + r.status + ')'));
          e.status = r.status;
          e.payload = json;
          e.code = (json && (json.code || json.error_code)) || '';
          throw e;
        }
        return json;
      });
    });
  }
  function isMissingColumnErr(e) {
    var s = String((e && e.message) || '') + ' ' + String(e && e.code || '');
    return /PGRST204|42703|column .* does not exist|Could not find the .* column/i.test(s);
  }
  function escapeLike(s) {
    return String(s || '').replace(/[\\%_]/g, '\\$&');
  }
  function orLiteral(s) {
    return escapeLike(String(s || '').replace(/[(),]/g, ''));
  }
  function maskEmail(email) {
    var parts = String(email || '').split('@');
    if (parts.length !== 2) return email;
    var local = parts[0];
    var masked = local.length <= 2 ? local.charAt(0) + '***' : local.charAt(0) + '***' + local.charAt(local.length - 1);
    return masked + '@' + parts[1];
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

  /* ---------- modal shell, styles, alerts ---------- */

  function injectStyles() {
    if (document.getElementById('pr-styles')) return;
    var st = document.createElement('style');
    st.id = 'pr-styles';
    st.textContent = [
      '.pr-overlay{position:fixed;inset:0;background:rgba(10,17,40,.68);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);display:flex;align-items:center;justify-content:center;z-index:999999;padding:16px;box-sizing:border-box;overflow-y:auto;}',
      '.pr-modal{--pr-bg:#ffffff;--pr-card:#f5f7fc;--pr-input:#fbfcfe;--pr-text:#182244;--pr-muted:#5b647d;--pr-line:#dce1ee;--pr-primary:#1c2b5e;--pr-accent:#2a3f7c;--pr-teal:#0f8a7c;--pr-red:#c93b2b;--pr-green:#1f7a4c;--pr-ring:rgba(42,63,124,.16);background:var(--pr-bg);color:var(--pr-text);border-radius:16px;max-width:460px;width:100%;margin:auto;padding:0;position:relative;box-shadow:0 28px 80px rgba(5,10,30,.45);max-height:94vh;overflow-y:auto;font-family:"Public Sans","Segoe UI",system-ui,-apple-system,sans-serif;animation:prIn .25s cubic-bezier(.22,1,.36,1);}',
      '[data-theme="dark"] .pr-modal{--pr-bg:#191d38;--pr-card:#202645;--pr-input:#13172e;--pr-text:#e8eaf4;--pr-muted:#a3a8c3;--pr-line:#2f365a;--pr-primary:#3450a0;--pr-accent:#7ea0ff;--pr-teal:#2cc2af;--pr-red:#ff7a6b;--pr-green:#4ade80;--pr-ring:rgba(126,160,255,.2);}',
      '@keyframes prIn{from{opacity:0;transform:translateY(14px) scale(.98);}to{opacity:1;transform:translateY(0) scale(1);}}',
      '.pr-topbar{height:5px;background:linear-gradient(90deg,#1c2b5e 0%,#2a3f7c 45%,#b8952f 75%,#0f8a7c 100%);border-radius:16px 16px 0 0;}',
      '.pr-body{padding:24px 26px 24px;position:relative;}',
      '@media(max-width:480px){.pr-body{padding:20px 18px;}}',
      '.pr-navrow{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px;min-height:30px;}',
      '.pr-back{display:inline-flex;align-items:center;gap:6px;border:none;background:none;color:var(--pr-muted);font-size:12.5px;font-weight:600;cursor:pointer;padding:4px 6px 4px 0;font-family:inherit;}',
      '.pr-back:hover{color:var(--pr-text);}',
      '.pr-x{width:30px;height:30px;border-radius:8px;border:none;background:var(--pr-card);color:var(--pr-muted);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;margin-left:auto;transition:background .2s;}',
      '.pr-x:hover{color:var(--pr-text);}',
      '.pr-steps{display:flex;align-items:center;gap:8px;margin-bottom:16px;font-size:11.5px;font-weight:600;}',
      '.pr-step{display:flex;align-items:center;gap:6px;color:var(--pr-muted);}',
      '.pr-step-dot{width:20px;height:20px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:11px;border:1.5px solid var(--pr-line);background:var(--pr-card);}',
      '.pr-step.active{color:var(--pr-accent);}',
      '.pr-step.active .pr-step-dot{border-color:var(--pr-accent);background:var(--pr-accent);color:#fff;}',
      '.pr-step.done{color:var(--pr-teal);}',
      '.pr-step.done .pr-step-dot{border-color:var(--pr-teal);background:var(--pr-teal);color:#fff;}',
      '.pr-step-line{flex:1;height:2px;background:var(--pr-line);border-radius:2px;min-width:18px;}',
      '.pr-step-line.done{background:var(--pr-teal);}',
      '.pr-head-icon{width:44px;height:44px;border-radius:12px;background:rgba(42,63,124,.09);color:var(--pr-accent);display:inline-flex;align-items:center;justify-content:center;margin-bottom:12px;}',
      '[data-theme="dark"] .pr-head-icon{background:rgba(126,160,255,.14);}',
      '.pr-head-icon.pr-success-icon{width:56px;height:56px;border-radius:50%;background:rgba(31,122,76,.13);color:var(--pr-green);margin:6px auto 14px;display:flex;}',
      '.pr-title{margin:0 0 6px;font-size:21px;font-weight:700;letter-spacing:-.2px;color:var(--pr-text);line-height:1.25;font-family:inherit;}',
      '.pr-sub{font-size:13px;line-height:1.55;color:var(--pr-muted);margin:0 0 16px;}',
      '.pr-sub b{color:var(--pr-text);font-weight:600;}',
      '.pr-sent-banner{display:flex;align-items:center;justify-content:space-between;gap:10px;background:rgba(15,138,124,.09);border:1px solid rgba(15,138,124,.22);color:var(--pr-text);border-radius:10px;padding:10px 12px;margin-bottom:16px;font-size:12px;line-height:1.4;}',
      '.pr-sent-banner-left{display:flex;align-items:flex-start;gap:8px;min-width:0;}',
      '.pr-sent-banner-left svg{flex-shrink:0;color:var(--pr-teal);margin-top:1px;}',
      '.pr-sent-banner b{word-break:break-all;}',
      '.pr-link-btn{border:none;background:none;color:var(--pr-teal);font-weight:700;font-size:12px;cursor:pointer;padding:0;white-space:nowrap;font-family:inherit;text-decoration:underline;text-underline-offset:3px;}',
      '.pr-link-btn:disabled{opacity:.55;cursor:not-allowed;text-decoration:none;}',
      '.pr-section-label{font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--pr-muted);margin:14px 0 8px;display:flex;align-items:center;gap:6px;}',
      '.pr-divider{display:flex;align-items:center;gap:10px;margin:18px 0 12px;color:var(--pr-muted);font-size:11.5px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;}',
      '.pr-divider::before,.pr-divider::after{content:"";flex:1;height:1px;background:var(--pr-line);}',
      '.pr-otp-group{display:flex;justify-content:space-between;gap:8px;margin:4px 0 10px;}',
      '.pr-otp{flex:1 1 0;min-width:0;width:48px;height:54px;text-align:center;font-size:22px;font-weight:700;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--pr-text);background:var(--pr-input);border:1.5px solid var(--pr-line);border-radius:10px;box-sizing:border-box;transition:border-color .18s,box-shadow .18s,transform .18s;caret-color:var(--pr-accent);padding:0;}',
      '.pr-otp:focus{outline:none;border-color:var(--pr-accent);box-shadow:0 0 0 3px var(--pr-ring);background:var(--pr-bg);}',
      '.pr-otp.pr-filled{border-color:var(--pr-teal);}',
      '.pr-otp.pr-otp-bad{border-color:var(--pr-red);background:rgba(201,59,43,.06);animation:prShake .3s ease;}',
      '@keyframes prShake{0%,100%{transform:translateX(0);}25%{transform:translateX(-4px);}75%{transform:translateX(4px);}}',
      '.pr-resend-row{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--pr-muted);margin-bottom:6px;}',
      '.pr-field{margin-bottom:12px;text-align:left;}',
      '.pr-field label{display:flex;align-items:center;justify-content:space-between;font-size:12.5px;font-weight:600;margin-bottom:6px;color:var(--pr-text);}',
      '.pr-optional{font-weight:400;color:var(--pr-muted);font-size:11.5px;}',
      '.pr-input-wrap{position:relative;display:flex;align-items:center;}',
      '.pr-input-icon{position:absolute;left:12px;color:var(--pr-muted);display:inline-flex;pointer-events:none;}',
      '.pr-input{width:100%;box-sizing:border-box;padding:11px 40px 11px 36px;border:1.5px solid var(--pr-line);border-radius:10px;font-size:14px;background:var(--pr-input);color:var(--pr-text);font-family:inherit;transition:border-color .2s,box-shadow .2s;}',
      '.pr-input::placeholder{color:var(--pr-muted);opacity:.7;}',
      '.pr-input:focus{outline:none;border-color:var(--pr-accent);background:var(--pr-bg);box-shadow:0 0 0 3px var(--pr-ring);}',
      '.pr-eye{position:absolute;right:8px;width:30px;height:30px;border:none;background:none;color:var(--pr-muted);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;border-radius:6px;padding:0;}',
      '.pr-eye:hover{color:var(--pr-text);background:var(--pr-card);}',
      '.pr-strength{display:flex;align-items:center;gap:10px;margin:7px 0 2px;}',
      '.pr-strength-bars{display:flex;gap:4px;flex:1;}',
      '.pr-strength-bars span{height:4px;flex:1;border-radius:4px;background:var(--pr-line);transition:background .2s;}',
      '.pr-strength-text{font-size:11px;font-weight:600;color:var(--pr-muted);min-width:58px;text-align:right;}',
      '.pr-match{font-size:11.5px;margin-top:5px;min-height:14px;font-weight:500;}',
      '.pr-match.ok{color:var(--pr-green);}',
      '.pr-match.bad{color:var(--pr-red);}',
      '.pr-hint{font-size:12px;line-height:1.5;color:var(--pr-muted);background:var(--pr-card);padding:10px 12px;border-radius:9px;margin:10px 0;border:1px solid var(--pr-line);}',
      '.pr-alert{display:none;align-items:flex-start;gap:8px;font-size:12.5px;line-height:1.45;padding:10px 12px;border-radius:9px;margin:10px 0;}',
      '.pr-alert svg{flex-shrink:0;margin-top:1px;}',
      '.pr-alert.show{display:flex;}',
      '.pr-alert-error{background:rgba(201,59,43,.09);color:var(--pr-red);border:1px solid rgba(201,59,43,.22);}',
      '.pr-alert-info{background:rgba(42,63,124,.08);color:var(--pr-accent);border:1px solid rgba(42,63,124,.18);}',
      '.pr-alert-success{background:rgba(31,122,76,.1);color:var(--pr-green);border:1px solid rgba(31,122,76,.22);}',
      '.pr-actions{margin-top:14px;display:flex;flex-direction:column;gap:8px;}',
      '.pr-btn{border:none;border-radius:10px;padding:12px 18px;font-size:14px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;font-family:inherit;transition:filter .2s,transform .15s,background .2s;}',
      '.pr-btn-primary{width:100%;background:var(--pr-primary);color:#fff;box-shadow:0 4px 14px rgba(28,43,94,.22);}',
      '.pr-btn-primary:hover{filter:brightness(1.12);}',
      '.pr-btn-primary:disabled{opacity:.65;cursor:wait;transform:none;}',
      '.pr-btn-ghost{background:transparent;color:var(--pr-muted);border:1px solid transparent;font-weight:500;font-size:12.5px;padding:8px;}',
      '.pr-btn-ghost:hover{color:var(--pr-text);background:var(--pr-card);}',
      '.pr-foot-note{text-align:center;font-size:11px;color:var(--pr-muted);margin-top:12px;display:flex;align-items:center;justify-content:center;gap:5px;}',
      '.pr-done-list{list-style:none;padding:0;margin:0 0 18px;text-align:left;background:var(--pr-card);border-radius:12px;padding:12px 14px;border:1px solid var(--pr-line);font-size:12.5px;color:var(--pr-text);}',
      '.pr-done-list li{display:flex;align-items:center;gap:8px;margin:5px 0;}',
      '.pr-done-list svg{color:var(--pr-green);flex-shrink:0;}',
      '@keyframes prSpin{to{transform:rotate(360deg);}}',
      '.pr-spin{width:15px;height:15px;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;animation:prSpin .7s linear infinite;display:inline-block;}'
    ].join('');
    document.head.appendChild(st);
  }

  function ensureRoot() {
    if (ROOT && document.body.contains(ROOT)) return ROOT;
    ROOT = document.createElement('div');
    ROOT.id = 'pr-root';
    document.body.appendChild(ROOT);
    return ROOT;
  }

  function showAlert(kind, msg) {
    var el = document.getElementById('pr-alert');
    if (!el) return;
    if (!msg) { el.className = 'pr-alert'; el.innerHTML = ''; return; }
    var ic = kind === 'error' ? 'alert' : (kind === 'success' ? 'checkCircle' : 'mail');
    el.className = 'pr-alert show pr-alert-' + (kind || 'info');
    el.innerHTML = icon(ic, 16) + '<div>' + esc(msg) + '</div>';
  }

  function busy(id, on, txt) {
    var b = document.getElementById(id);
    if (!b) return;
    if (on) {
      if (b.dataset.prOrig === undefined) b.dataset.prOrig = b.innerHTML;
      b.disabled = true;
      b.innerHTML = '<span class="pr-spin"></span> ' + esc(txt || 'Working...');
    } else {
      b.disabled = false;
      if (b.dataset.prOrig !== undefined) b.innerHTML = b.dataset.prOrig;
    }
  }

  function setBodyLock(lock) {
    try {
      if (lock) {
        if (PREV_OVERFLOW === '' && document.body.style.overflow !== 'hidden') PREV_OVERFLOW = document.body.style.overflow || 'auto';
        document.body.style.overflow = 'hidden';
      } else {
        document.body.style.overflow = PREV_OVERFLOW && PREV_OVERFLOW !== 'auto' ? PREV_OVERFLOW : '';
        PREV_OVERFLOW = '';
      }
    } catch (e) {}
  }

  function attachModalEvents() {
    var ov = document.getElementById('pr-overlay');
    if (ov) ov.addEventListener('click', function (e) { if (e.target === ov && !SAVING) close(); });
    if (!KEY_HANDLER) {
      KEY_HANDLER = function (e) {
        if (e.key === 'Escape' && !SAVING) { e.stopPropagation(); close(); }
      };
      document.addEventListener('keydown', KEY_HANDLER);
    }
    setBodyLock(true);
  }

  function clearCooldownTimer() {
    if (COOLDOWN_TIMER) { clearInterval(COOLDOWN_TIMER); COOLDOWN_TIMER = null; }
  }
  function resendLabel() {
    var secs = Math.ceil(Math.max(0, RESEND_AT - Date.now()) / 1000);
    var b = document.getElementById('pr-resend');
    if (!b) return;
    if (secs > 0) {
      b.disabled = true;
      b.textContent = 'Resend in ' + secs + 's';
    } else {
      b.disabled = false;
      b.textContent = 'Resend OTP';
      clearCooldownTimer();
    }
  }
  function ensureCooldownTimer() {
    clearCooldownTimer();
    if (RESEND_AT > Date.now()) COOLDOWN_TIMER = setInterval(resendLabel, 1000);
  }

  function clearDeliveryTimers() {
    if (DELIVERY_TIMER) { clearTimeout(DELIVERY_TIMER); DELIVERY_TIMER = null; }
  }

  function close() {
    if (SAVING) return;
    clearCooldownTimer();
    clearDeliveryTimers();
    RESEND_AT = 0;
    if (KEY_HANDLER) {
      try { document.removeEventListener('keydown', KEY_HANDLER); } catch (e) {}
      KEY_HANDLER = null;
    }
    setBodyLock(false);
    if (ROOT) ROOT.innerHTML = '';
    var finished = STATE && STATE.step === 'done';
    var uname = STATE && STATE.account ? STATE.account.username : (STATE ? STATE.username : '');
    STATE = null;
    if (finished) prefillLoginForm(uname, true);
  }

  function prefillLoginForm(username, focusPassword) {
    if (!username) return;
    var uEl = document.getElementById('login-username') || document.getElementById('username');
    var pEl = document.getElementById('login-password') || document.getElementById('password');
    if (uEl) {
      try { uEl.value = username; } catch (e) {}
    }
    if (pEl) {
      try { pEl.value = ''; } catch (e) {}
      if (focusPassword) setTimeout(function () { try { pEl.focus(); } catch (e) {} }, 60);
    }
  }

  /* ---------- OTP & password field widgets ---------- */

  function otpBoxesHtml() {
    var out = '';
    for (var i = 0; i < 6; i++) {
      out += '<input class="pr-otp" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="1" ' +
        (i === 0 ? 'autocomplete="one-time-code"' : 'autocomplete="off"') + ' data-idx="' + i + '" aria-label="OTP digit ' + (i + 1) + '">';
    }
    return '<div class="pr-otp-group" id="pr-otp-group">' + out + '</div>';
  }

  function getOtpValue() {
    var boxes = document.querySelectorAll('.pr-otp');
    var code = '';
    for (var i = 0; i < boxes.length; i++) code += (boxes[i].value || '').replace(/\D/g, '');
    return code;
  }

  function focusOtp(idx) {
    var boxes = document.querySelectorAll('.pr-otp');
    if (!boxes.length) return;
    var i = Math.max(0, Math.min(boxes.length - 1, idx || 0));
    try { boxes[i].focus(); boxes[i].select(); } catch (e) {}
  }

  function clearOtpBoxes() {
    document.querySelectorAll('.pr-otp').forEach(function (b) {
      b.value = '';
      b.classList.remove('pr-filled', 'pr-otp-bad');
    });
  }

  function invalidateOtpVerification() {
    if (STATE && (STATE.verified || STATE.resetToken)) {
      STATE.verified = false;
      STATE.resetToken = '';
    }
  }

  function markOtpBad() {
    document.querySelectorAll('.pr-otp').forEach(function (b) { b.classList.add('pr-otp-bad'); });
  }

  function fillOtpFrom(startIdx, raw) {
    var digits = String(raw || '').replace(/\D/g, '');
    var boxes = document.querySelectorAll('.pr-otp');
    if (!boxes.length || !digits) return;
    var pos = startIdx;
    for (var i = 0; i < digits.length && pos < boxes.length; i++, pos++) {
      boxes[pos].value = digits.charAt(i);
      boxes[pos].classList.add('pr-filled');
      boxes[pos].classList.remove('pr-otp-bad');
    }
    var nextFocus = Math.min(pos, boxes.length - 1);
    focusOtp(nextFocus);
  }

  function bindOtpInputs() {
    var boxes = document.querySelectorAll('.pr-otp');
    boxes.forEach(function (box, idx) {
      box.addEventListener('input', function (e) {
        invalidateOtpVerification();
        var v = String(box.value || '');
        box.classList.remove('pr-otp-bad');
        if (v.length > 1) {
          fillOtpFrom(idx, v);
          return;
        }
        var d = v.replace(/\D/g, '');
        box.value = d;
        if (d) {
          box.classList.add('pr-filled');
          if (idx < boxes.length - 1) focusOtp(idx + 1);
        } else {
          box.classList.remove('pr-filled');
        }
      });
      box.addEventListener('paste', function (e) {
        invalidateOtpVerification();
        if (!e.clipboardData) return;
        var text = e.clipboardData.getData('text') || '';
        if (text) {
          e.preventDefault();
          fillOtpFrom(idx, text);
        }
      });
      box.addEventListener('keydown', function (e) {
        if (e.key === 'Backspace') {
          if (!box.value && idx > 0) {
            e.preventDefault();
            boxes[idx - 1].value = '';
            boxes[idx - 1].classList.remove('pr-filled');
            focusOtp(idx - 1);
          }
        } else if (e.key === 'ArrowLeft' && idx > 0) {
          e.preventDefault(); focusOtp(idx - 1);
        } else if (e.key === 'ArrowRight' && idx < boxes.length - 1) {
          e.preventDefault(); focusOtp(idx + 1);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          var nw = document.getElementById('pr-new');
          if (nw && !nw.value) { try { nw.focus(); } catch (err) {} }
          else savePassword();
        }
      });
    });
  }

  function passwordFieldsHtml(showStrength) {
    return '<div class="pr-field">' +
        '<label for="pr-new">New Password</label>' +
        '<div class="pr-input-wrap">' +
          '<span class="pr-input-icon">' + icon('lock', 16) + '</span>' +
          '<input id="pr-new" class="pr-input" type="password" autocomplete="new-password" placeholder="Enter a new password (min. 4 characters)">' +
          '<button type="button" class="pr-eye" data-pw-eye="pr-new" aria-label="Show or hide password" tabindex="-1">' + icon('eye', 17) + '</button>' +
        '</div>' +
        (showStrength ? '<div class="pr-strength"><div class="pr-strength-bars" id="pr-strength-bars"><span></span><span></span><span></span><span></span></div><div class="pr-strength-text" id="pr-strength-text"></div></div>' : '') +
      '</div>' +
      '<div class="pr-field">' +
        '<label for="pr-confirm">Confirm New Password</label>' +
        '<div class="pr-input-wrap">' +
          '<span class="pr-input-icon">' + icon('lock', 16) + '</span>' +
          '<input id="pr-confirm" class="pr-input" type="password" autocomplete="new-password" placeholder="Re-enter your new password">' +
          '<button type="button" class="pr-eye" data-pw-eye="pr-confirm" aria-label="Show or hide password" tabindex="-1">' + icon('eye', 17) + '</button>' +
        '</div>' +
        '<div class="pr-match" id="pr-match-hint"></div>' +
      '</div>';
  }

  function bindPasswordInputs() {
    document.querySelectorAll('[data-pw-eye]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-pw-eye');
        var inp = document.getElementById(id);
        if (!inp) return;
        var show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        btn.innerHTML = icon(show ? 'eyeOff' : 'eye', 17);
        try { inp.focus(); } catch (e) {}
      });
    });
    var nw = document.getElementById('pr-new');
    var cf = document.getElementById('pr-confirm');
    function updateMeter() {
      var v = nw ? nw.value : '';
      var bars = document.querySelectorAll('#pr-strength-bars span');
      var txt = document.getElementById('pr-strength-text');
      if (bars.length) {
        var score = 0, color = 'var(--pr-line)', label = '';
        if (v) {
          score = 1;
          if (v.length >= 6) score = 2;
          if (v.length >= 8 && (/[a-z]/.test(v) && /[A-Z]/.test(v) || /\d/.test(v))) score = 3;
          if (v.length >= 10 && /\d/.test(v) && /[^A-Za-z0-9]/.test(v)) score = 4;
          if (v.length < 4) { score = 1; color = '#e5484d'; label = 'Too short'; }
          else {
            var cols = ['', '#e5484d', '#f76b15', '#d4a017', '#1f9d63'];
            color = cols[score];
            label = ['', 'Weak', 'Fair', 'Good', 'Strong'][score];
          }
        }
        bars.forEach(function (b, i) { b.style.background = i < score ? color : 'var(--pr-line)'; });
        if (txt) { txt.textContent = label; txt.style.color = v ? color : 'var(--pr-muted)'; }
      }
      var hint = document.getElementById('pr-match-hint');
      if (hint && cf) {
        if (!cf.value) { hint.className = 'pr-match'; hint.textContent = ''; }
        else if (cf.value === (nw ? nw.value : '')) { hint.className = 'pr-match ok'; hint.textContent = 'Passwords match'; }
        else { hint.className = 'pr-match bad'; hint.textContent = 'Passwords do not match'; }
      }
    }
    if (nw) {
      nw.addEventListener('input', updateMeter);
      nw.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && cf) { e.preventDefault(); try { cf.focus(); } catch (err) {} }
      });
    }
    if (cf) {
      cf.addEventListener('input', updateMeter);
      cf.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); savePassword(); }
      });
    }
  }

  function stepsBar(current) {
    // current: 1 = email, 2 = otp+reset
    var oneDone = current > 1;
    return '<div class="pr-steps">' +
      '<div class="pr-step ' + (oneDone ? 'done' : 'active') + '"><span class="pr-step-dot">' + (oneDone ? icon('check', 12) : '1') + '</span> Email</div>' +
      '<div class="pr-step-line ' + (oneDone ? 'done' : '') + '"></div>' +
      '<div class="pr-step ' + (current === 2 ? 'active' : '') + '"><span class="pr-step-dot">2</span> Code &amp; Reset Password</div>' +
    '</div>';
  }

  function render(step, err, info) {
    if (step !== 'reset') clearDeliveryTimers();
    var root = ensureRoot();
    var s = STATE || {};
    var body = '';
    var navRow = '<div class="pr-navrow"><button type="button" class="pr-x" onclick="PasswordReset.close()" aria-label="Close">' + icon('close', 18) + '</button></div>';

    if (step === 'email' || step === 'identify') {
      var needCurrent = !!s.needCurrentPassword;
      body =
        '<div class="pr-head-icon">' + icon('mail', 22) + '</div>' +
        '<h3 class="pr-title">Forgot Password?</h3>' +
        '<p class="pr-sub">Enter your email address and we\'ll send you a one-time password (OTP) to reset your password securely.</p>' +
        '<div class="pr-field">' +
          '<label for="pr-email">Email Address</label>' +
          '<div class="pr-input-wrap">' +
            '<span class="pr-input-icon">' + icon('mail', 16) + '</span>' +
            '<input id="pr-email" class="pr-input" type="email" autocomplete="email" placeholder="you@example.com" value="' + esc(s.email || '') + '">' +
          '</div>' +
        '</div>' +
        '<div class="pr-field">' +
          '<label for="pr-username">Username <span class="pr-optional">(optional)</span></label>' +
          '<div class="pr-input-wrap">' +
            '<span class="pr-input-icon">' + icon('shield', 16) + '</span>' +
            '<input id="pr-username" class="pr-input" type="text" autocomplete="username" placeholder="Only needed if this email isn\'t linked yet" value="' + esc(s.username || '') + '">' +
          '</div>' +
        '</div>' +
        (needCurrent
          ? '<div class="pr-hint">This email isn\'t linked to <b>' + esc(s.username || 'this account') + '</b> yet. Confirm your current password once to link it — after that, only your email is needed for resets.</div>' +
            '<div class="pr-field">' +
              '<label for="pr-current">Current Password</label>' +
              '<div class="pr-input-wrap">' +
                '<span class="pr-input-icon">' + icon('lock', 16) + '</span>' +
                '<input id="pr-current" class="pr-input" type="password" autocomplete="current-password" placeholder="Enter your current password">' +
                '<button type="button" class="pr-eye" data-pw-eye="pr-current" aria-label="Show or hide password" tabindex="-1">' + icon('eye', 17) + '</button>' +
              '</div>' +
            '</div>'
          : '') +
        '<div class="pr-alert" id="pr-alert"></div>' +
        '<div class="pr-actions">' +
          '<button type="button" class="pr-btn pr-btn-primary" id="pr-send" onclick="PasswordReset.sendCode()">' + icon('key', 17) + ' <span>' + (needCurrent ? 'Verify & Send OTP Code' : 'Send OTP Code') + '</span></button>' +
          '<button type="button" class="pr-btn pr-btn-ghost" onclick="PasswordReset.close()">Back to Sign In</button>' +
        '</div>' +
        '<div class="pr-foot-note">' + icon('shield', 13) + ' Secured by Supabase email verification</div>';
    } else if (step === 'verify') {
      // Legacy direct call compatibility: route into the combined popup.
      STATE.step = 'reset';
      return render('reset', err, info);
    } else if (step === 'reset') {
      clearCooldownTimer();
      navRow =
        '<div class="pr-navrow">' +
          '<button type="button" class="pr-back" onclick="PasswordReset.back()">' + icon('arrowLeft', 15) + ' Change email</button>' +
          '<button type="button" class="pr-x" onclick="PasswordReset.close()" aria-label="Close">' + icon('close', 18) + '</button>' +
        '</div>';
      body =
        stepsBar(2) +
        '<h3 class="pr-title">Enter OTP &amp; Reset Password</h3>' +
        '<p class="pr-sub">Type the verification code sent to your email and set a new password below.</p>' +
        '<div class="pr-sent-banner">' +
          '<div class="pr-sent-banner-left">' + icon('mail', 17) + '<div>OTP code sent to<br><b>' + esc(s.email || '') + '</b></div></div>' +
        '</div>' +
        '<div class="pr-section-label">' + icon('key', 14) + ' Verification Code (OTP)</div>' +
        otpBoxesHtml() +
        '<div class="pr-resend-row"><span>Didn\'t get the email? Check spam/junk too.</span>' +
          '<button type="button" class="pr-link-btn" id="pr-resend" onclick="PasswordReset.resendCode()">Resend OTP</button></div>' +
        '<div class="pr-divider"><span>' + 'Reset Password' + '</span></div>' +
        passwordFieldsHtml(true) +
        '<div class="pr-alert" id="pr-alert"></div>' +
        '<div class="pr-actions">' +
          '<button type="button" class="pr-btn pr-btn-primary" id="pr-save" onclick="PasswordReset.savePassword()">' + icon('shield', 17) + ' <span>Verify OTP &amp; Update Password</span></button>' +
        '</div>' +
        '<div class="pr-foot-note">You can also open the verification link in the email on this page.</div>';
    } else if (step === 'newpassword') {
      clearCooldownTimer();
      navRow =
        '<div class="pr-navrow">' +
          '<button type="button" class="pr-back" onclick="PasswordReset.back()">' + icon('arrowLeft', 15) + ' Use OTP code instead</button>' +
          '<button type="button" class="pr-x" onclick="PasswordReset.close()" aria-label="Close">' + icon('close', 18) + '</button>' +
        '</div>';
      body =
        '<div class="pr-head-icon">' + icon('lock', 22) + '</div>' +
        '<h3 class="pr-title">Reset Password</h3>' +
        '<p class="pr-sub">Your email <b>' + esc(s.email || '') + '</b> is verified. Choose your new password for <b>' + esc(s.accountName || s.username || 'your account') + '</b>.</p>' +
        passwordFieldsHtml(true) +
        '<div class="pr-alert" id="pr-alert"></div>' +
        '<div class="pr-actions">' +
          '<button type="button" class="pr-btn pr-btn-primary" id="pr-save" onclick="PasswordReset.savePassword()">' + icon('shield', 17) + ' <span>Update Password</span></button>' +
          '<button type="button" class="pr-btn pr-btn-ghost" onclick="PasswordReset.close()">Cancel</button>' +
        '</div>' +
        '<div class="pr-foot-note">' + icon('shield', 13) + ' Saved directly to your account in Supabase</div>';
    } else if (step === 'done') {
      clearCooldownTimer();
      body =
        '<div class="pr-head-icon pr-success-icon">' + icon('check', 30) + '</div>' +
        '<h3 class="pr-title" style="text-align:center;">Password Updated!</h3>' +
        '<p class="pr-sub" style="text-align:center;">Your new password has been saved to Supabase and is active right now.</p>' +
        '<ul class="pr-done-list">' +
          '<li>' + icon('checkCircle', 16) + '<span>Account: <b>' + esc(s.account ? (s.account.username || s.account.name) : (s.username || '')) + '</b></span></li>' +
          '<li>' + icon('checkCircle', 16) + '<span>Database &amp; portal login updated</span></li>' +
        '</ul>' +
        '<div class="pr-actions">' +
          '<button type="button" class="pr-btn pr-btn-primary" onclick="PasswordReset.close()">Sign In with New Password</button>' +
        '</div>';
    }

    root.innerHTML =
      '<div class="pr-overlay" id="pr-overlay">' +
        '<div class="pr-modal" role="dialog" aria-modal="true" aria-label="Password reset">' +
          '<div class="pr-topbar"></div>' +
          '<div class="pr-body">' + navRow + body + '</div>' +
        '</div>' +
      '</div>';

    attachModalEvents();
    bindPasswordInputs();
    bindOtpInputs();
    if (step === 'reset') {
      resendLabel();
      ensureCooldownTimer();
    }

    // Enter submits from Step 1 fields
    if (step === 'email' || step === 'identify') {
      var sendBtn = document.getElementById('pr-send');
      root.querySelectorAll('.pr-input').forEach(function (inp) {
        inp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); if (sendBtn) sendBtn.click(); }
        });
      });
    }

    if (err) showAlert('error', err);
    else if (info) showAlert('info', info);

    if (step !== 'done') {
      setTimeout(function () {
        var focusTarget = null;
        if (step === 'email' || step === 'identify') {
          focusTarget = (s.needCurrentPassword && document.getElementById('pr-current')) ||
            document.getElementById('pr-email') || document.getElementById('pr-username');
        } else if (step === 'reset') {
          focusTarget = document.querySelector('.pr-otp');
        } else {
          focusTarget = document.getElementById('pr-new');
        }
        if (focusTarget) { try { focusTarget.focus(); } catch (e) {} }
      }, 40);
    }
  }

  /* ---------- Supabase account lookup ---------- */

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
      if (isMissingColumnErr(e) && /recovery_email|adminRecoveryEmail/.test(columns)) {
        var fallback = columns.split(',').filter(function (c) { return !/recovery_email|adminRecoveryEmail/.test(c.trim()); }).join(',');
        var col2 = /recovery_email/.test(column) ? 'email' : column;
        if (table === 'students' && col2 === 'email') return [];
        return await restFetch(table + '?select=' + encodeURIComponent(fallback) + '&' +
          encodeURIComponent(col2) + '=ilike.' + encodeURIComponent(escapeLike(value)) + '&limit=20');
      }
      throw e;
    }
  }

  function adminFromRow(set) {
    return { role: 'admin', id: set.id, name: 'Administrator', username: set.adminUsername,
      password: set.adminPassword, storedEmail: set.adminRecoveryEmail || set.email || '' };
  }

  function findAdminByUsernameSync(setRows, u) {
    var set = setRows && setRows[0];
    if (set && String(set.adminUsername || '').toLowerCase() === u) return adminFromRow(set);
    return null;
  }

  async function findAccountByUsername(username) {
    var u = String(username || '').trim().toLowerCase();
    if (!u) return null;
    var setRows = await getSettings();
    var a = findAdminByUsernameSync(setRows, u);
    if (a) return a;
    if (MODE === 'admin') return null;
    var teachers = await queryCredentials('teachers', TEACHER_COLS, 'username', u);
    var t = (teachers || []).find(function (r) { return String(r.username || '').toLowerCase() === u; });
    if (t) {
      return { role: 'teacher', id: t.id, name: t.full_name, username: t.username,
        password: t.password, storedEmail: t.recovery_email || '' };
    }
    var students = await queryCredentials('students', STUDENT_COLS, 'username', u);
    var st = (students || []).find(function (r) { return String(r.username || '').toLowerCase() === u; });
    if (st) {
      return { role: 'student', id: st.id, name: st.full_name, username: st.username,
        password: st.password, roll: st.school_roll_no, storedEmail: st.recovery_email || '' };
    }
    return null;
  }

  /* Finds every account whose registered email matches `email`.
     For teachers, either teachers.recovery_email or teachers.email counts as
     a registered email (most teachers only have teachers.email filled in).
     For admin, adminRecoveryEmail or site_settings.email counts. */
  async function findAccountsByEmail(email) {
    var e = String(email || '').trim().toLowerCase();
    var results = [];
    if (!e) return results;
    var lit = orLiteral(e);
    var setRows = await getSettings();
    var set = setRows && setRows[0];
    if (set) {
      var adminRec = String(set.adminRecoveryEmail || '').toLowerCase();
      var adminMail = String(set.email || '').toLowerCase();
      if (adminRec === e || adminMail === e) results.push(adminFromRow(set));
    }
    if (MODE === 'admin') return results;

    var teachers;
    try {
      teachers = await restFetch('teachers?select=' + encodeURIComponent(TEACHER_COLS) + '&or=' +
        encodeURIComponent('(recovery_email.ilike.' + lit + ',email.ilike.' + lit + ')') + '&limit=20');
    } catch (err) {
      if (isMissingColumnErr(err)) teachers = await queryCredentials('teachers', TEACHER_COLS, 'email', e);
      else throw err;
    }
    (teachers || []).forEach(function (t) {
      var rec = String(t.recovery_email || '').toLowerCase();
      var em = String(t.email || '').toLowerCase();
      if (rec === e || em === e) {
        results.push({ role: 'teacher', id: t.id, name: t.full_name, username: t.username,
          password: t.password, storedEmail: t.recovery_email || '' });
      }
    });

    var students = await queryCredentials('students', STUDENT_COLS, 'recovery_email', e).catch(function () { return []; });
    (students || []).forEach(function (st) {
      if (String(st.recovery_email || '').toLowerCase() === e) {
        results.push({ role: 'student', id: st.id, name: st.full_name, username: st.username,
          password: st.password, roll: st.school_roll_no, storedEmail: st.recovery_email || '' });
      }
    });
    return results;
  }

  /* ---------- flow actions ---------- */

  function defaultPrefill() {
    var uEl = document.getElementById('login-username') || document.getElementById('username');
    var uVal = uEl ? String(uEl.value || '').trim() : '';
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(uVal)) return { email: uVal, username: '' };
    return { email: '', username: uVal };
  }

  function open(prefill) {
    injectStyles();
    SAVING = false;
    var p = prefill || defaultPrefill();
    STATE = { step: 'email', username: p.username || '', email: p.email || '', needCurrentPassword: false, account: null, verified: false };
    render('email');
  }

  function back() {
    if (SAVING) return;
    var uEl = document.getElementById('pr-username');
    var eEl = document.getElementById('pr-email');
    var prev = STATE || {};
    if (uEl && prev.step === 'email') prev.username = uEl.value.trim();
    if (eEl) prev.email = eEl.value.trim();
    STATE = { step: 'email', username: prev.username || '', email: prev.email || '', needCurrentPassword: false, account: null, verified: false };
    render('email');
  }

  function redirectUrl() {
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
      if (r && /redirect url not allowed|invalid redirect/i.test(e.message)) {
        return await authFetch('otp', otpBody(email, false));
      }
      throw e;
    }
  }

  function rpcPost(name, body) {
    return restFetch('rpc/' + name, { method: 'POST', body: body || {} });
  }

  function isRpcMissingErr(e) {
    var s = String((e && e.message) || '') + ' ' + String((e && e.code) || '') + ' ' + JSON.stringify((e && e.payload) || {});
    if (/failed to fetch|networkerror/i.test(s)) return false;
    return /PGRST202|Could not find the function|status 404|\(404\)/i.test(s) || (e && e.status === 404);
  }

  function enterResetStep(o) {
    clearDeliveryTimers();
    STATE.otpProvider = o.provider;
    STATE.requestId = o.requestId || '';
    STATE.email = o.email || STATE.email || '';
    STATE.account = o.account || STATE.account;
    STATE.username = (o.account && o.account.username) || o.username || STATE.username || '';
    STATE.storedEmail = (o.account && o.account.storedEmail) || STATE.storedEmail || '';
    STATE.verified = false;
    STATE.resetToken = '';
    STATE.accessToken = '';
    pendingSave({
      username: STATE.username, email: STATE.email,
      role: o.account ? o.account.role : undefined,
      id: o.account ? o.account.id : undefined,
      accountName: o.account ? o.account.name : undefined,
      otpProvider: STATE.otpProvider, requestId: STATE.requestId, at: Date.now()
    });
    RESEND_AT = Date.now() + RESEND_WAIT_MS;
    STATE.step = 'reset';
    render('reset', '', 'A 6-digit verification code is on its way to ' + STATE.email + '.');
  }

  /* After pg_net commits the send transaction, check that EmailJS accepted the
     request so key/settings mistakes surface in the popup instead of silently
     never arriving. */
  function scheduleDeliveryChecks(requestId, attempt, delayMs) {
    clearDeliveryTimers();
    attempt = attempt || 0;
    DELIVERY_TIMER = setTimeout(async function () {
      DELIVERY_TIMER = null;
      if (!STATE || STATE.step !== 'reset' || STATE.otpProvider !== 'emailjs' || STATE.requestId !== requestId) return;
      try {
        var res = await rpcPost('check_password_reset_delivery', { p_request_id: requestId });
        if (!STATE || STATE.step !== 'reset' || STATE.requestId !== requestId) return;
        if (res && res.ok === false && res.delivered === false) {
          RESEND_AT = 0;
          resendLabel();
          showAlert('error', res.message || 'Email delivery failed. Please tap Resend OTP after checking EmailJS settings.');
          return;
        }
        if (res && res.pending && attempt < 2) scheduleDeliveryChecks(requestId, attempt + 1, 3500);
      } catch (e) { /* background check is best-effort */ }
    }, delayMs != null ? delayMs : (attempt === 0 ? 2800 : 3500));
  }

  async function sendCode() {
    if (!STATE) { open(); return; }
    var u = ((document.getElementById('pr-username') || {}).value || '').trim();
    var email = ((document.getElementById('pr-email') || {}).value || '').trim();
    var currentEl = document.getElementById('pr-current');
    var current = currentEl ? currentEl.value : '';
    STATE.username = u;
    STATE.email = email;

    if (!email) { render('email', 'Please enter your email address.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { render('email', 'Please enter a valid email address.'); return; }

    busy('pr-send', true, 'Checking account...');

    // Primary: server-generated OTP in Postgres sent to EmailJS via pg_net.
    var rpcRes = null, rpcErr = null;
    try {
      rpcRes = await rpcPost('request_password_reset_otp', {
        p_email: email, p_username: u, p_current_password: current, p_mode: MODE
      });
    } catch (e) { rpcErr = e; }

    if (rpcRes && typeof rpcRes === 'object') {
      if (rpcRes.ok === true) {
        busy('pr-send', false);
        enterResetStep({ provider: 'emailjs', requestId: rpcRes.request_id, email: rpcRes.email || email, account: rpcRes.account });
        scheduleDeliveryChecks(rpcRes.request_id, 0, 2800);
        return;
      }
      if (rpcRes.code !== 'emailjs_not_configured' && rpcRes.code !== 'pg_net_error') {
        if (rpcRes.code === 'need_current_password') {
          STATE.needCurrentPassword = true;
          render('email', '', rpcRes.message || 'Enter your current password below to verify it\'s you.');
        } else if (rpcRes.code === 'wrong_current_password') {
          STATE.needCurrentPassword = true;
          render('email', rpcRes.message || 'Incorrect current password.');
        } else {
          STATE.needCurrentPassword = false;
          render('email', rpcRes.message || 'Could not send the OTP code.');
        }
        return;
      }
      // emailjs_not_configured / pg_net_error -> try Supabase Auth below
    } else if (rpcErr) {
      if (!isRpcMissingErr(rpcErr)) {
        render('email', 'Could not reach the server: ' + friendlyError(rpcErr));
        return;
      }
      // SQL 017 not applied yet -> try Supabase Auth below
    }

    busy('pr-send', true, 'Sending OTP...');
    await legacySendCode(email, u, current, !!currentEl, rpcRes && rpcRes.code === 'emailjs_not_configured');
  }

  async function legacySendCode(email, u, current, showedCurrentField, emailjsUnconfigured) {
    var byEmail = [], byUser = null;
    try {
      byEmail = await findAccountsByEmail(email);
      if (!byEmail.length && u) byUser = await findAccountByUsername(u);
    } catch (e) {
      render('email', 'Could not reach the server: ' + friendlyError(e));
      return;
    }

    var account = null;
    if (byEmail.length) {
      if (u) {
        var matchU = byEmail.find(function (a) { return String(a.username || '').toLowerCase() === u.toLowerCase(); });
        if (!matchU) {
          var names = byEmail.map(function (a) { return a.username; }).join(', ');
          render('email', 'This email belongs to a different account (username: ' + names + '). Enter the matching username or clear the username field.');
          return;
        }
        account = matchU;
      } else {
        if (byEmail.length > 1) {
          STATE.needCurrentPassword = false;
          render('email', 'This email is linked to multiple accounts (' + byEmail.map(function (a) { return a.username; }).join(', ') + '). Please enter your username above.');
          return;
        }
        account = byEmail[0];
      }
    } else if (byUser) {
      if (byUser.storedEmail) {
        render('email', 'Account "' + byUser.username + '" is already linked to a different recovery email (' + maskEmail(byUser.storedEmail) + '). Enter that email address to receive the code.');
        return;
      }
      // No recovery email bound yet: require the current password before
      // binding a new email so knowing only a username cannot take over.
      if (!showedCurrentField) {
        STATE.needCurrentPassword = true;
        STATE.username = u;
        STATE.email = email;
        render('email', '', 'No recovery email is linked to "' + u + '" yet. Enter your current password below to verify it\'s you.');
        return;
      }
      if (!current || current !== (byUser.password || '')) {
        STATE.needCurrentPassword = true;
        render('email', 'Incorrect current password. Please enter your current password for "' + u + '".');
        return;
      }
      account = byUser;
    } else {
      render('email', u
        ? 'We could not find an account matching that email and username. Check both and try again.'
        : 'No account is linked to this email address yet. If you have not added a recovery email, enter your username above so we can verify your current password and link it.');
      return;
    }

    STATE.account = account;
    STATE.username = account.username || u;
    STATE.storedEmail = account.storedEmail || '';
    busy('pr-send', true, 'Sending OTP...');
    try {
      await sendOtp(email);
    } catch (e) {
      var extra = emailjsUnconfigured
        ? ' (Also set up EmailJS in sql/017_emailjs_password_reset.sql — EmailJS keys are not entered yet.)'
        : '';
      render('email', 'Could not send the OTP code: ' + friendlyError(e) + extra);
      return;
    }
    enterResetStep({ provider: 'supabase', requestId: '', email: email, account: account });
  }

  async function resendCode() {
    if (!STATE || !STATE.email || Date.now() < RESEND_AT) return;
    clearDeliveryTimers();

    if (STATE.otpProvider === 'emailjs' && STATE.requestId) {
      RESEND_AT = Date.now() + RESEND_WAIT_MS;
      resendLabel();
      try {
        var res = await rpcPost('resend_password_reset_otp', { p_request_id: STATE.requestId });
        if (!STATE || STATE.step !== 'reset') return;
        if (res && res.ok === true && res.request_id) {
          STATE.requestId = res.request_id;
          STATE.verified = false;
          STATE.resetToken = '';
          clearOtpBoxes();
          RESEND_AT = Date.now() + RESEND_WAIT_MS;
          resendLabel();
          showAlert('info', 'A new 6-digit code has been sent to ' + STATE.email + '.');
          scheduleDeliveryChecks(res.request_id, 0, 2800);
          focusOtp(0);
        } else {
          RESEND_AT = 0;
          resendLabel();
          showAlert('error', (res && res.message) || 'Could not resend code.');
        }
      } catch (e) {
        if (STATE && STATE.step === 'reset') {
          RESEND_AT = 0;
          resendLabel();
          showAlert('error', 'Could not resend code: ' + friendlyError(e));
        }
      }
      return;
    }

    RESEND_AT = Date.now() + RESEND_WAIT_MS;
    resendLabel();
    try {
      await sendOtp(STATE.email);
      showAlert('info', 'A new 6-digit code has been sent to ' + STATE.email + '.');
      focusOtp(0);
    } catch (e) {
      RESEND_AT = 0;
      resendLabel();
      showAlert('error', 'Could not resend code: ' + friendlyError(e));
    }
  }

  async function verifyOtpForEmail(email, code) {
    var types = ['email', 'magiclink', 'signup'];
    var lastErr = null;
    for (var i = 0; i < types.length; i++) {
      try {
        var res = await authFetch('verify', { email: email, token: code, type: types[i] });
        if (res && (res.access_token || res.user)) return res;
      } catch (e) {
        lastErr = e;
        var msg = String((e && e.message) || '');
        if (!/token|otp|code|invalid|expired/i.test(msg)) break;
      }
    }
    throw lastErr || new Error('Verification did not succeed.');
  }

  async function verifyEmailjsCode(code) {
    try {
      var res = await rpcPost('verify_password_reset_otp', { p_request_id: STATE.requestId, p_code: code });
      if (res && res.ok === true && res.reset_token) {
        STATE.verified = true;
        STATE.resetToken = res.reset_token;
        return { ok: true };
      }
      STATE.verified = false;
      STATE.resetToken = '';
      return { ok: false, message: (res && res.message) || 'That OTP code could not be verified. Please try again.' };
    } catch (e) {
      STATE.verified = false;
      STATE.resetToken = '';
      return { ok: false, message: friendlyError(e) };
    }
  }

  async function verifyCode() {
    if (!STATE || !STATE.email) return false;
    var code = getOtpValue() || (((document.getElementById('pr-code') || {}).value || '').replace(/\s+/g, ''));
    if (code.length < 6) {
      showAlert('error', 'Please enter the 6-digit OTP code sent to your email.');
      focusOtp(0);
      return false;
    }
    if (STATE.otpProvider === 'emailjs') {
      var v = await verifyEmailjsCode(code);
      if (!v.ok) {
        showAlert('error', v.message);
        markOtpBad();
        return false;
      }
      return true;
    }
    try {
      var res = await verifyOtpForEmail(STATE.email, code);
      STATE.verified = true;
      STATE.accessToken = res.access_token || '';
      return true;
    } catch (e) {
      STATE.verified = false;
      showAlert('error', friendlyError(e));
      document.querySelectorAll('.pr-otp').forEach(function (b) { b.classList.add('pr-otp-bad'); });
      return false;
    }
  }

  /* ---------- backend persistence ---------- */

  async function updateKvPassword(account, next, email) {
    var id = String(account.id);
    function stripPhotos(list) {
      return list.map(function (r) { var copy = Object.assign({}, r); delete copy.photo; return copy; });
    }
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
        v.admin.previousPassword = null;
        v.admin.mustChangePassword = false;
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
      v.teachers = stripPhotos(list);
      return true;
    });
    if (account.role === 'student') {
      await patchKey('structure', function (v) {
        if (!Array.isArray(v.students)) return false;
        var s = v.students.find(function (r) { return String(r.id) === id; });
        if (!s) return false;
        s.password = next;
        s.previousPassword = null;
        s.mustChangePassword = false;
        s.recoveryEmail = email;
        v.students = stripPhotos(v.students);
        return true;
      });
    }
  }

  function invalidateSettingsCache(nextPassword, email) {
    try {
      if (typeof DataStore !== 'undefined') {
        if (DataStore._cache) {
          if (DataStore._cache.SETTINGS) {
            DataStore._cache.SETTINGS.adminPassword = nextPassword;
            if (email) DataStore._cache.SETTINGS.adminRecoveryEmail = email;
          }
        }
      }
    } catch (e) {}
    try {
      if (typeof Admin !== 'undefined' && Admin._settings) {
        Admin._settings.adminPassword = nextPassword;
        if (email) Admin._settings.adminRecoveryEmail = email;
      }
    } catch (e) {}
    try { if (typeof CacheManager !== 'undefined' && CacheManager.invalidate) CacheManager.invalidate('SETTINGS'); } catch (e) {}
    try { localStorage.removeItem('sss_site_settings'); } catch (e) {}
    try {
      var raw = localStorage.getItem('sss_SETTINGS');
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          parsed.adminPassword = nextPassword;
          if (email) parsed.adminRecoveryEmail = email;
          localStorage.setItem('sss_SETTINGS', JSON.stringify(parsed));
        }
      }
    } catch (e) {}
  }

  async function patchRelationalPassword(a, next, email) {
    if (a.role === 'admin') {
      var rows = await restFetch('site_settings?id=eq.' + encodeURIComponent(a.id), {
        method: 'PATCH', headers: { Prefer: 'return=representation' }, body: { adminPassword: next }
      });
      if (!Array.isArray(rows) || !rows.length) throw new Error('Password update did not match your admin record in Supabase.');
      try {
        await restFetch('site_settings?id=eq.' + encodeURIComponent(a.id), {
          method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: { adminRecoveryEmail: email }
        });
      } catch (e2) { if (!isMissingColumnErr(e2)) throw e2; }
      invalidateSettingsCache(next, email);
      return;
    }
    var table = a.role === 'teacher' ? 'teachers' : 'students';
    var url = table + '?id=eq.' + encodeURIComponent(a.id);
    var updated;
    try {
      updated = await restFetch(url, {
        method: 'PATCH', headers: { Prefer: 'return=representation' },
        body: { password: next, recovery_email: email }
      });
    } catch (e) {
      if (!isMissingColumnErr(e)) throw e;
      updated = await restFetch(url, {
        method: 'PATCH', headers: { Prefer: 'return=representation' }, body: { password: next }
      });
    }
    if (!Array.isArray(updated) || !updated.length) {
      throw new Error('Password update did not match any record in Supabase. Please refresh and try again.');
    }
  }

  /* Handles BOTH popups:
     - 'reset' step (OTP boxes + Reset Password fields in one window): validates
       password inputs first (so a typo never burns a single-use OTP), verifies
       the OTP with Supabase Auth, then writes the password to Supabase.
     - 'newpassword' step (email already verified via email link): writes directly. */
  async function savePassword() {
    if (SAVING || !STATE || !STATE.account) return;
    if (STATE.step !== 'reset' && STATE.step !== 'newpassword') return;

    var next = (document.getElementById('pr-new') || {}).value || '';
    var confirmPwd = (document.getElementById('pr-confirm') || {}).value || '';
    if (!next || !confirmPwd) { showAlert('error', 'Please enter and confirm your new password.'); return; }
    if (next.length < 4) { showAlert('error', 'New password should be at least 4 characters.'); return; }
    if (next !== confirmPwd) { showAlert('error', 'New passwords do not match. Please re-enter them.'); return; }
    if (STATE.account.password && next === STATE.account.password) {
      showAlert('error', 'Please choose a new password different from your current one.'); return;
    }

    SAVING = true;
    var a = STATE.account;
    var email = STATE.email;

    try {
      if (STATE.otpProvider === 'emailjs') {
        if (!STATE.verified) {
          var codeE = getOtpValue();
          if (codeE.length !== 6) {
            showAlert('error', 'Please enter the 6-digit OTP code sent to your email.');
            focusOtp(0);
            return;
          }
          busy('pr-save', true, 'Verifying OTP...');
          var vRes = await verifyEmailjsCode(codeE);
          if (!vRes.ok) {
            showAlert('error', vRes.message);
            markOtpBad();
            focusOtp(0);
            return;
          }
        }

        busy('pr-save', true, 'Updating password...');
        var applied = await rpcPost('apply_password_reset', {
          p_request_id: STATE.requestId, p_reset_token: STATE.resetToken, p_new_password: next
        });
        if (!applied || applied.ok !== true) {
          if (applied && /token_expired|invalid_token|not_verified/.test(String(applied.code || ''))) {
            STATE.verified = false;
            STATE.resetToken = '';
          }
          showAlert('error', (applied && applied.message) || 'Could not save your new password. Please try again.');
          return;
        }

        if (applied.account) {
          a = Object.assign({}, a, applied.account);
          STATE.account = a;
        }
        if (a.role === 'admin') invalidateSettingsCache(next, email);
        try { await updateKvPassword(a, next, email); } catch (eKv) { console.warn('PasswordReset kv sync failed', eKv); }
        if (typeof ON_SUCCESS === 'function') {
          try { await ON_SUCCESS(a, next, email); } catch (eCb) { console.warn('PasswordReset onPasswordChanged failed', eCb); }
        }
      } else {
        if (!STATE.verified) {
          var code = getOtpValue();
          if (code.length !== 6) {
            showAlert('error', 'Please enter the 6-digit OTP code sent to your email.');
            focusOtp(0);
            return;
          }
          busy('pr-save', true, 'Verifying OTP...');
          try {
            var res = await verifyOtpForEmail(email, code);
            STATE.verified = true;
            STATE.accessToken = (res && res.access_token) || '';
          } catch (eV) {
            showAlert('error', friendlyError(eV));
            markOtpBad();
            focusOtp(0);
            return;
          }
        }

        busy('pr-save', true, 'Updating password...');
        await patchRelationalPassword(a, next, email);

        // Mirror into the portal's kv cache so the other login screen works
        // immediately without waiting for a background sync.
        try { await updateKvPassword(a, next, email); } catch (eKv) { console.warn('PasswordReset kv sync failed', eKv); }

        // Also update the Supabase Auth user's password using the OTP session
        // token we just obtained. Best effort — relational login already works.
        if (STATE.accessToken) {
          try {
            await authFetch('user', { password: next }, { method: 'PUT', token: STATE.accessToken });
          } catch (eAuth) { console.warn('PasswordReset Supabase Auth password sync skipped', eAuth); }
        }

        if (typeof ON_SUCCESS === 'function') {
          try { await ON_SUCCESS(a, next, email); } catch (eCb) { console.warn('PasswordReset onPasswordChanged failed', eCb); }
        }
      }
    } catch (e) {
      showAlert('error', 'Could not save your new password: ' + friendlyError(e));
      return;
    } finally {
      SAVING = false;
      var saveBtn = document.getElementById('pr-save');
      if (saveBtn && saveBtn.disabled) busy('pr-save', false);
    }

    pendingClear();
    if (STATE.accessToken) {
      try { await authFetch('logout', {}, { token: STATE.accessToken }); } catch (e) {}
    }
    STATE.step = 'done';
    prefillLoginForm(a.username || '', false);
    render('done', '', 'Your password for ' + (a.username || a.name || 'your account') + ' has been updated.');
  }

  /* ---------- magic-link support ---------- */

  function cleanUrl() {
    try { history.replaceState(null, '', window.location.pathname); } catch (e) {}
  }

  async function findAccountByEmailForLink(email) {
    var matches = await findAccountsByEmail(email);
    return matches.length ? matches[0] : null;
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
          res = { user: await authUserFetch(accessToken), access_token: accessToken };
        }
        if (!res || !res.user) throw new Error('Link could not be verified.');
        verifiedEmail = String(res.user.email || '').trim();
        if (!verifiedEmail) throw new Error('Verified email was not returned.');
        var a = null;
        if (pending && String(pending.email || '').toLowerCase() === verifiedEmail.toLowerCase()) {
          a = await findAccountByUsername(pending.username);
          if (a && pending.role && a.role !== pending.role) a = null;
        }
        if (!a) a = await findAccountByEmailForLink(verifiedEmail);
        if (!a) throw new Error('No account matches ' + verifiedEmail + '. Request a new code using your email and username.');
        STATE = { step: 'newpassword', username: a.username, email: verifiedEmail,
          storedEmail: a.storedEmail || '', accountName: a.name, account: a, verified: true,
          accessToken: res.access_token || accessToken || '' };
        cleanUrl();
        render('newpassword');
        return true;
      } catch (e) {
        pendingClear();
        STATE = { step: 'email', username: (pending && pending.username) || '',
          email: (pending && pending.email) || '' };
        cleanUrl();
        render('email', 'Verification link failed: ' + friendlyError(e));
        return true;
      }
    }
    if (linkError || pkceCode) {
      pendingClear();
      injectStyles();
      STATE = { step: 'email', username: (pending && pending.username) || '',
        email: (pending && pending.email) || '' };
      cleanUrl();
      render('email', linkError
        ? 'Verification link failed: ' + friendlyError(new Error(String(linkError)))
        : 'This verification link cannot be completed in this browser. Please request a new OTP code and enter the 6-digit code from the email.');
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
