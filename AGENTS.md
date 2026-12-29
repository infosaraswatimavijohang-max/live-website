# Shree Saraswati Secondary School

Static HTML/CSS/JS site — no build, test, lint, or CI. No `package.json`, no `.gitignore`, no
`.github/`, no editor config. Node is only used for `node --check` (below).

## Running

- **Public pages**: open any `.html` directly in a browser. No dev server, no bundler.
- **Admin**: `admin.html` — login via `adminUsername`/`adminPassword` from the `site_settings`
  table, falling back to `amitrazbanc` / `school1122@` (`js/admin.js:25-26`; seed defaults at
  `js/data.js:372-373`, re-defaulted at `js/admin.js:157-161`).
- **Exam Portal / Account**: `Login_portal.html` — standalone SPA, ~9100 lines, ~7920 of which is
  one inline `<script>`. Uses CDN supabase-js v2, a *different* stack from the public pages.
- Contact/about maps are static `maps.app.goo.gl` links, **not** iframes.

## Verify your change (the only check in this repo)

No test suite. Two things are worth running after editing JS:

```powershell
# 1. plain files
node --check js/main.js            # or admin.js / data.js / supabase.js / cache.js / exam_helper.js / bs_calendar.js

# 2. the big inline <script> in Login_portal.html — extract by locating the tags, not by hardcoded lines
$l = [System.IO.File]::ReadAllLines("$PWD\Login_portal.html")
$o = [Array]::IndexOf($l, '<script>', 1100); $c = [Array]::IndexOf($l, '</script>', $o)
[System.IO.File]::WriteAllLines("$env:TEMP\portal_check.js", $l[($o+1)..($c-1)], (New-Object System.Text.UTF8Encoding $false))
node --check "$env:TEMP\portal_check.js"
```

Sanity-check the extraction: the temp file should be ~7900 lines. If it's tiny, `IndexOf` matched
the wrong tag (there are earlier `<script>` tags in the file). Line numbers drift every commit —
the tag-locating version above is authoritative.

`js/bs_calendar.js` is also CommonJS-loadable (`module.exports` at `bs_calendar.js:315`), so BS/AD
conversion is unit-testable from the shell. This is the fastest way to validate date work:

```powershell
node -e "const b=require('./js/bs_calendar.js');console.log(b.adToBs(new Date('2026-04-14T00:00:00Z')))"   # -> year 2083, month 1, day 1
```

Anchors that must always hold (all verified): `2026-04-14`→2083-01-01, `2026-05-15`→2083-02-01,
`2026-10-18`→2083-07-01, `2027-01-15`→2083-10-01, `2027-03-15`→2083-12-01.

## Script load order (breaking changes come from here)

```
supabase.js → cache.js → data.js → [bs_calendar.js] → main.js (or admin.js)
```

`data.js` reads globals defined by the files before it, so order is load-bearing.

- `index.html` (513-517) loads all five with `defer`.
- `about.html` (220-223), `admissions.html` (146-149), `contact.html` (136-139) load four scripts
  **synchronously** at end of `<body>`, **without** `bs_calendar.js`.
- `admin.html` (395-399) loads five scripts synchronously, `admin.js` instead of `main.js`.
- **Exception** `notices.html` (131-167): loads only `supabase.js + cache.js + data.js` (131-133),
  then one inline IIFE (134-167) that consumes the `bsDateFromAd` / `MONTH_ORDER` / `ANNUAL_PLAN` /
  `DataStore` globals directly. It does **not** load `main.js`, so `App.*` is unavailable there.
- `Login_portal.html` (13-17): CDN supabase-js v2 + `js/exam_helper.js` + `js/bs_calendar.js` + `js/password_reset.js`.
- `admin.html`: `js/password_reset.js` loads **after** `js/admin.js` at the end of `<body>`;
  `Admin.init()` calls `PasswordReset.init({ mode: 'admin' })` on `window.onload`, so load order is safe.

## Data architecture

- **Primary**: Supabase REST via raw `fetch` (`js/supabase.js`; project URL + anon key at
  `supabase.js:9-10`, shared with `Login_portal.html`). Column whitelist `COLUMN_MAP`
  (`supabase.js:47`); in-flight request dedup via `_inFlight` (`supabase.js:67`).
- **Fallback**: localStorage `sss_` prefix. Every `DataStore` op writes through to both.
- **`supabase` methods resolve, they never reject on HTTP/network failure** — they return
  `{ data, error }`. `DataStore.get` checks `error` and throws so its `catch` → localStorage
  fallback actually fires. Never write `await supabase.x()` and read `.data` without checking
  `error` first; this is the single most common source of silently-empty pages.
- **`HOMEPAGE_VISIBILITY` is local-only**: no Supabase table exists. It is listed in
  `DataStore.LOCAL_ONLY_KEYS` (`data.js:13`), which short-circuits the network in every op, so
  `main.js:11` and `admin.js:115` stay local. Don't add it to `COLUMN_MAP` or SQL.
- **Cache**: `CacheManager` (`js/cache.js`) — memory + localStorage (`sss_cache_` prefix,
  `cache.js:13`), per-key TTL, `remember(key, fetcher, ttl)` helper.
- **Admin auth**: `sessionStorage` key `sss_admin_auth` (`admin.js:11,29`).
- **Reset state**: DevTools → Application → clear all `sss_*` and `sss_cache_*`.
- **Schema-migration resilience**: writes go through `supabase.insert/update/upsert`, which detect a
  missing-column error (PGRST204 / "column ... does not exist", `supabase.js:132`) and **retry once
  with all `_*_bs` keys stripped** (`supabase.js:136-140, 188, 206, 225`). `Login_portal.html` has
  its own per-call equivalents (`isMissingColumnErr`) for `credit_hour` and `discount_months`. So a
  not-yet-migrated DB degrades instead of breaking — keep that retry pattern when adding columns.

## Auto-seed (`seedData`, `data.js:347`)

Fires from **both** `window.onload` (`data.js:796-797`, so on every public page load) *and* admin
login (`admin.js:16`). If `site_settings` already exists it seeds teachers/staff/gallery only;
otherwise it seeds `site_settings`, slides, and `about` first.

## Key files

| File | Purpose |
|------|---------|
| `js/supabase.js` | Raw fetch client, `COLUMN_MAP`, in-flight dedup, `_bs` strip-retry |
| `js/cache.js` | `CacheManager` — two-tier cache (memory + localStorage) with TTL |
| `js/data.js` | `DataStore`, `compressImage()`, `seedData()`, `NepaliDate`, `ANNUAL_PLAN`, `BS_HOLIDAYS`, `BS_MONTH_DAYS` |
| `js/main.js` | Renders public site (`App` object, lazy sections via `IntersectionObserver`) |
| `js/admin.js` | Admin CRUD (`Admin` object) |
| `js/exam_helper.js` | Legacy `EXAM_COLUMNS`/`examCache`/`examCols()`; loaded by the portal but never referenced — don't assume it drives portal queries |
| `js/bs_calendar.js` | AD↔BS for BS 1975–2099 + auto BS date decoration. `module.exports` at line 315 |
| `css/style.css` | OKLCH tokens at `:root` (lines 3-28), dark overrides at 30 |
| `css/admin.css` | Admin dashboard styles |

## Images

- Admin uploads → `compressImage(file)` (`data.js:298`) — call sites pass only the File; defaults are
  `maxWidth=800`, `quality=0.6`, output WebP base64 via `canvas.toDataURL`. Stored **inline**, so
  localStorage quota applies. It resolves `null` on any decode error rather than rejecting.
- Seed-data teacher/staff photo filenames must match `assets/images/Teaching Staff/*` and
  `assets/images/Non Teaching Staff/*` exactly.
- **Public gallery never touches Supabase**: `galleryData` in `js/data.js` holds 74 hardcoded
  `assets/images/<Folder>/<file>.webp` paths, URL-encoded (spaces `%20`, parens `%28`/`%29`).
  `App.renderGallery` (`main.js:556`) always renders `galleryData`, then appends any admin-added
  extras by id. A storage outage can't blank it.
- Legacy/superseded: `upload_gallery.ps1` + `sql/007_gallery_storage.sql` rewrote `galleryData` to
  public storage URLs, which went stale and blanked the gallery. The bucket/table remain for admin
  use only — do not re-point `galleryData` at storage.

## Design system

Navy `oklch(0.29 0.045 260)` = structure; teal `oklch(0.55 0.12 175)` = primary interactive accent;
gold `oklch(0.72 0.13 85)` = `btn-primary` / stars. Prefer the `:root` tokens over raw hex; spacing
base is 8px; standard transition `0.35s cubic-bezier(0.22, 1, 0.36, 1)`. Full spec in `DESIGN.md`,
brand/voice in `PRODUCT.md`.

- Dark mode is `[data-theme="dark"]` on `<html>` (`style.css:30`) redefining the same tokens. Every
  page inlines a script at the top of `<body>` that sets `data-theme` from `sss_theme` in
  localStorage — keep any new color working under both token sets.
- **`--header-h` is declared twice** (`style.css:25` and `:26`); line 26
  (`calc(72px + env(safe-area-inset-top))`) always wins. It drives `scroll-padding-top` for anchor
  targets, so editing line 25 alone does nothing.

## Layout

- Public pages get their header/footer from `App.renderHeader()` / `App.renderFooter()` — the markup
  is not in the HTML files.
- Sections lazy-load via `IntersectionObserver` (`main.js:96`, 200px rootMargin) and fall back to
  eager rendering under `prefers-reduced-motion`.
- Responsive breakpoints live at the end of `style.css`: 1100px (nav becomes a fixed drawer under
  `--header-h` with the hamburger visible), 992px (two-column blocks collapse), 768px (single column,
  16px inputs), 480px (compact spacing), 360px (tightest). `hover:none` neutralizes hover transforms;
  `max-height:560px` compacts heroes. `admin.css` mirrors 768/480/360 and sets `--admin-topbar`
  (73/65/61px) so the off-canvas sidebar height matches the wrapped top bar — keep the two in sync.
- **Four marquee strips**, each an `overflow:hidden` wrapper around a `width:fit-content` track whose
  HTML content is **emitted twice** so `translateX(-50%)` loops seamlessly (e.g. `main.js:540,553,585`
  — `'<div class="X-track">' + cards + cards + '</div>'`):
  - `.gallery-track`, `.teachers-track`, `.staff-track` → `@keyframes gmarquee`, 90s, paused by
    CSS `:hover` (`style.css:182-183, 372-373, 384-385`; keyframes at 389).
  - `.testimonials-track` → `@keyframes tmarquee`, 40s, and because it sits inside a masked
    `.testimonials-slider` it pauses via **JS** `mouseenter`/`mouseleave` listeners
    (`main.js:614-619`, `style.css:404-413`) — don't "fix" it to CSS-only.
  - Cards are 260px (`flex:0 0 260px`); people cards narrow to 200px at ≤480px and 165px at ≤360px,
    while `.gallery-item` stays 260px. People cards use a 128px round photo.
  - If you change how many cards render, you must keep the content doubled or the loop jumps.

## Annual Work Plan & Calendar (BS 2083)

- `Details/Annual_Work_Plan_2083.xlsx` → `ANNUAL_PLAN` (`data.js:575`), months keyed by Nepali name,
  matched via `MONTH_ORDER` (`data.js:671`).
- `renderBsCalendar(monthIdx, highlightDay)` (`main.js:354`) and `showMonthActivities(month)`
  (`main.js:450`). 9 color-coded types: Holiday, Exam, Meeting, Event, Celebration, Sports, Tour,
  Admin, Regular.
- Date parsing accepts `From X`, `X-Y` ranges, `Last Wed & Thu`, and plain numbers — with **regular
  hyphens, not en-dashes**.
- `BS_MONTH_DAYS` (`data.js:753`) = `[31,31,32,31,31,31,30,29,30,29,30,30]` (365). Verified against
  hamro patro and against `adToBs` from `bs_calendar.js` — if you change one, change the other and
  re-run the round-trip check above.
- `BS_HOLIDAYS` (`data.js:674`) — month name → `{day, name}`, from hamro patro's 2083 list. Both
  calendar renderers merge it in as `cal-holiday` with a festival-name badge. Edit this object to
  change which holidays appear.
- Two independent BS implementations exist and must not be conflated:
  - `data.js`: 2083-only, `BS_MONTH_DAYS` + `bsDateFromAd()` (anchored Baisakh 1 2083 = Apr 14 2026).
  - `bs_calendar.js`: general `BS_YEARS` table for BS 1975–2099 (epoch Baisakh 1 2000 = Apr 14 1943).
  `NepaliDate.convertToBS()` delegates to `adToBs` when `bs_calendar.js` is loaded, so results differ
  depending on script load order for dates outside 2083. The four non-index public pages do **not**
  load `bs_calendar.js`.

## BS (Nepali) date fields

- Every `<input type="date">` on `index.html`, `admin.html`, and `Login_portal.html` is
  auto-decorated with a read-only BS span under it by `initBsDateDisplays()`
  (`bs_calendar.js:286`), which installs a `MutationObserver` so dynamically rendered inputs (exam
  rows, modals) get it too. The AD input stays the source of truth; the BS span is derived, never
  editable.
- If you set a date input's value programmatically, call `updateBsDate(el)` afterwards —
  `setVal()`/`clearForm()` in `admin.js:682-692` already do.
- Persistence: BS values are written alongside AD into dedicated columns —
  `admissions.dob_bs`, `students.dob_bs`, `notices.date_bs`, `events.date_bs`,
  `teachers.joining_date_bs`, `assignments.due_date_bs` (`sql/007_bs_date_columns.sql`). Exam dates
  instead ride inside the existing `exams.subject_marks` JSONB as `_startDateBs`, `_endDateBs`,
  `_publishFromBs`, `_publishUntilBs`. Pre-migration DBs keep working via the strip-retry described
  under Data architecture.

## SQL migrations

Paste into the Supabase SQL Editor in numeric order. Not idempotent-guarded as a set, so track which
have been applied; a missing one degrades features rather than breaking pages.

| File | Adds |
|------|------|
| `sql/001_performance_indexes.sql` | Performance indexes |
| `sql/002_required_columns.sql` | Required column additions |
| `sql/004_assignments_notes_queries.sql` | `assignments`, `notes`, queries |
| `sql/006_fee_management.sql` | `fee_categories`, `class_fees`, `student_fees`, `fee_collections`, `bill_sequence`, `student_discounts` + `public_all` RLS |
| `sql/007_bs_date_columns.sql` | The six `*_bs` date columns above |
| `sql/008_alumni.sql` | `alumni_students`, `alumni_teachers` + `public_all` RLS |
| `sql/009_exam_documents.sql` | `exam_documents` table + bucket & RLS (exported ledgers/gradesheets) |
| `sql/010_school_documents.sql` | `school_documents` table + bucket & RLS (Backup tab) |
| `sql/011_subject_credit_hours.sql` | `subjects.credit_hour numeric DEFAULT 1` |
| `sql/012_multi_category_discounts.sql` | Drops `student_discounts` `UNIQUE(student_id, academic_year)` |
| `sql/013_discount_months.sql` | `student_discounts.discount_months text DEFAULT 'all'` |
| `sql/014_admin_credentials.sql` | `site_settings` table + admin credentials + `public_all` RLS |
| `sql/015_testimonials_table.sql` | `testimonials` table + `public_all` RLS |
| `sql/016_password_reset.sql` | `site_settings.adminRecoveryEmail`, `students/teachers.recovery_email`, `public_all` RLS, admin recovery-email backfill |
| `sql/017_emailjs_password_reset.sql` | EmailJS OTP delivery (fixes Supabase Auth HTTP 500 mailer): `pgcrypto` + `pg_net`, `private.emailjs_config` (keys), RLS-locked `public.password_reset_otps`, 5 `SECURITY DEFINER` RPCs |

`sql/007_gallery_storage.sql` is superseded and only needed for admin gallery storage.
`sql/student_photo_updates.sql` and `sql/teacher_photo_updates.sql` (~12 MB) are one-time data
migrations, not schema.

## Email OTP password reset (`js/password_reset.js`)

Shared by `admin.html` (`mode: 'admin'`) and `Login_portal.html` (`mode: 'portal'`).
Two-step UI:
1. **Email step** (`step: 'email'`): asks for **email address** (username optional,
   prefilled from `#login-username`/`#username` when not an email) and sends the OTP
   to that exact email.
2. **OTP + Reset Password popup** (`step: 'reset'`): one modal containing the six
   `.pr-otp` digit boxes (auto-advance, backspace, paste, `autocomplete="one-time-code"`)
   **together with** the new/confirm password fields, strength meter and eye toggles.
   `savePassword()` validates the new password **before** verifying the OTP (so
   password typos never consume an OTP attempt), verifies the code, then persists.
   On `'done'` it prefills the login username and focuses the login password field.

**Two OTP providers** (`STATE.otpProvider`):
- **`'emailjs'` (primary — requires `sql/017_emailjs_password_reset.sql` + EmailJS keys):**
  Supabase Auth's mailer returns HTTP 500 on this project, so primary OTP delivery goes
  through Postgres + EmailJS instead of Supabase Auth emails.
  - `request_password_reset_otp(email, username, current_password, mode)` runs as
    `SECURITY DEFINER`: resolves the account, generates the 6-digit code **on the server**
    (`gen_random_bytes`), stores **only `crypt(...)` hash** in RLS-locked
    `public.password_reset_otps`, and queues EmailJS delivery via `net.http_post`
    (pg_net dispatches **after** transaction commit — do not poll `net._http_response`
    inside the same transaction!). The plaintext OTP and `accessToken` private key
    **never reach browser JS**; `private` schema has USAGE revoked and holds
    `private.emailjs_config` keys. Rate limit: 6 sends / email / 10 min, 6 attempts / code,
    10-min expiry. Identity matching mirrors the table below; unbound emails require
    `current_password` once to bind (`need_current_password` response reveals `#pr-current`).
  - `check_password_reset_delivery(request_id)` is polled by JS ~2.8s after send to read
    `net._http_response` (EmailJS 200 = delivered; 401/403/404 returns `email_delivery_failed`
    with a specific fix message and enables **Resend OTP** immediately).
  - `verify_password_reset_otp(request_id, code)` returns a single-use `reset_token`
    (64 hex chars, stored hashed, 10-min expiry). `resend_password_reset_otp(request_id)`
    issues a fresh code for the already-verified binding without re-asking current password.
  - `apply_password_reset(request_id, reset_token, new_password)` checks the token, rejects
    unchanged passwords, updates `site_settings.adminPassword`+`adminRecoveryEmail` /
    `teachers.password`+`recovery_email` / `students.password`+`recovery_email` in Postgres,
    and consumes the request. JS then updates kv `auth`/`structure` blobs, `SETTINGS` cache
    and calls `onPasswordChanged` (no Supabase Auth session involved).
- **`'supabase'` (automatic fallback when RPC 017 is missing (`PGRST202`/404) or returns
  `emailjs_not_configured`):** uses Supabase Auth `/auth/v1/otp` + `/auth/v1/verify`
  (`type` tried `email` → `magiclink` → `signup`) and `patchRelationalPassword()` REST PATCHes.
  Currently fails at send time with HTTP 500 until Supabase SMTP / email templates are fixed
  in the Supabase dashboard (JS maps `unexpected_failure` / `Error sending ... email` to a
  clear message). Magic-link resets (`handleMagicLink` → `'newpassword'` step with
  `otpProvider` unset) still use this path when Supabase email links arrive.

In the `'supabase'` fallback path (and magic-link resets), Supabase Auth is the
email-verification channel (and its Auth user password is also synced best-effort via
`PUT /auth/v1/user` with the OTP session `access_token`); app passwords live in `site_settings.adminPassword`, `teachers.password`,
`students.password` and the portal's `exam_portal_kv` `auth`/`structure` blobs.
`patchRelationalPassword()` uses `Prefer: return=representation` and asserts a row came
back (a `return=minimal` PATCH silently matching 0 rows must not count as success).
`savePassword()` updates:
1. the relational table (`site_settings` for admin, `teachers`/`students` otherwise),
2. both `exam_portal_kv` blobs (`updateKvPassword()`, photo-free, so resets on `admin.html`
   also take effect on the portal immediately),
3. Supabase Auth user's password via `PUT /auth/v1/user` (best-effort; Supabase Auth
   requires ≥6 chars while app passwords allow ≥4, so failures there are non-fatal),
4. `DataStore`/`Admin._settings`/`CacheManager` `SETTINGS` cache updates (admin),
5. the portal's in-memory `AUTH`/`STRUCT` via `onPasswordChanged`, which also restarts
   `BACKGROUND_SYNC_PROMISE` so a stale in-flight sync cannot restore old credentials.

Identity rules: an email matches an account when it equals `site_settings.adminRecoveryEmail`
or `site_settings.email`, `teachers.recovery_email` **or** `teachers.email` (most teachers
only have `teachers.email` set), or `students.recovery_email` (`students` has **no** `email`
column on the live DB). Matching accounts send OTP straight to the entered email. Accounts
with **no** recovery email (e.g. students on first use) must supply their **username +
current password** to bind that email once — otherwise knowing only a username would allow
account takeover. Admin can edit `adminRecoveryEmail` under Settings → "Password Reset
Email". Reset password clears `mustChangePassword`/`previousPassword` so login doesn't
immediately force another change. `MODE === 'admin'` only resolves the admin account.

Both email formats are supported: 6-digit OTP and verification links (`?token_hash`+`type`,
or `#access_token` via `/auth/v1/user`, handled by `handleMagicLink()`, which opens the
`'newpassword'` step directly with `verified: true`). `email_redirect_to` is sent only for
http(s) origins (set `window.PASSWORD_RESET_REDIRECT_URL` to override) and retried without
it if Supabase rejects the URL. `Pending` state lives in `sessionStorage`
(`sss_pw_reset_pending`, 60 min). Missing-column fallback checks `PGRST204` and `42703`
(live PostgREST returns `code: "42703"` for `students.email`).

Supabase dashboard requirements (cannot be set from this repo):
- Auth → URL Configuration → Redirect URLs must allow `.../Login_portal.html?reset=1` and
  `.../admin.html?reset=1` for link-based resets.
- Email templates (Magic Link / OTP and Confirm sign up) should include `{{ .Token }}` to
  deliver a 6-digit code; otherwise the email contains only a link.
- Supabase's built-in email sending is rate limited (~2-4/hour on free projects, HTTP 429
  `over_email_send_rate_limit`). Configure a custom SMTP provider for production use.

## Exam Portal (`Login_portal.html`)

- **Edit surgically.** The file is mostly a handful of enormous single lines (max ~253 KB). Prefer
  targeted `edit` calls over bulk rewrites, and always finish with the `node --check` recipe above.
- Uses CDN supabase-js v2, its own auth (username/password per student/teacher), and its own
  `exam_portal_kv` cache — a completely separate stack from the public pages, sharing only the
  Supabase project.
- **Two-layer persistence.** The real relational tables (`classes`, `subjects`, `teachers`, `students`,
  `exams`, `marks`, `images`, `assignments`, `notes`) are authoritative; add/edit/delete goes through
  `db*` helpers straight to them. `exam_portal_kv` only caches `structure`/`auth` (what the login
  screen reads), `permissions`, and `gradesheet-settings`. `loadAll()` reads those kv blobs, then
  kicks off `syncFromRelationalTables()` via `BACKGROUND_SYNC_PROMISE` — deliberately *not* awaited
  by login (except a first run with no cached classes/students) — and re-persists `structure`/`auth`.
  Don't treat the kv blob as the source of truth.
- Photos are stripped from `persistStructure()`/`persistAuth()` and re-hydrated via
  `hydratePhotoUrls()` (base64 `photo_url` can be hundreds of KB per row), so never `select('*')`
  students/teachers.
- **STRUCT field names deliberately differ from DB column names**: classes use `name` not
  `class_label`; students use `name` / `roll` / `classId` not `full_name` / `school_roll_no` /
  `class_id`. Mapping lives in `syncFromRelationalTables()` (and `mapExamRow()` for exams). Don't
  "tidy" these apart.
- Subjects are fetched in a *separate* query in `fetchAllFromTables()` that requests `credit_hour` and
  retries without it on a missing-column error, so a pre-011 schema doesn't blank subjects. The
  `EXAM_COLUMNS` map in `js/exam_helper.js` is loaded but unused by the portal.
- **Export to storage**: Gradesheet and Class Ledger have an Export button (`exportGradesheetNow()` /
  `exportLedgerNow()`). It serializes the rendered document as a self-contained HTML file (all app
  `<style>` blocks inlined, `.no-print` chrome stripped, `@media print` rules dropped) into the
  `exam_documents` bucket at `YYYY-MM-DD/<ledgers|gradesheets>/<exam>-<class>[-<student>]-<ts>.html`,
  then inserts a row into `exam_documents`. Context is threaded through the globals
  `GS_EXPORT_CTX` / `CL_EXPORT_CTX`, set inside `buildGradesheetHTML()` / `buildClassLedgerHTML()` —
  those builders are shared by screen and export paths, so guard new markup accordingly.
- **Credit-weighted GPA**: each subject carries `creditHour` in STRUCT (from `subjects.credit_hour`,
  default 1). Overall GPA is `Σ(grade point × credit hour) ÷ Σ(credit hour)`. The `Cr. Hr.` column on
  the gradesheet is toggled by the `showCreditHour` setting (default off; the ledger always prints
  credit hours on the Classes/Subjects tab). `gradeScaleFor()` is the single source of grade points
  (A+ 4.0 → D 1.6 → NG 0.0, cut-offs 90 / 80 / … / 35 per the `Gradesheet Back.docx` reference), and
  every printed "Grading scale" footnote plus the admin hint comes from
  `gradeScaleFootnoteText(false|true)`. Change the scale in one place only.
- **Include-in-gradesheet flag**: each exam subject has a checkbox (`examSubIncluded()` /
  `toggleExamSubjectInclude()`), persisted as `exams.subjectMarks.<subj>.included`. Excluded subjects
  are filtered out of `buildGradesheetHTML()`, `buildClassLedgerHTML()`, `computeClassRanks()`, and
  `computeSubjectRanks()` — they don't print and don't count toward totals, GPA, or pass. Marks entry
  still shows all subjects, and `applyClasswiseDefaultMarks()` preserves an existing `included` flag.

### Exam Portal credentials

- Student default password = roll number; teacher default password = username (first name).
  Passwords are **plaintext columns** on `students`/`teachers`, copied into the `exam_portal_kv`
  `structure`/`auth` blobs. `syncFromRelationalTables()` prefers the in-memory credential over the
  fetched row, so a slow background sync can't revert a password just changed in this session.
- `pwdToggleHtml` can only reveal the *default* password. After the user changes it
  (`mustChangePassword === false`) the admin sees "Changed by user (hidden)" and cannot view it.
- Admin recovery: the students table **Reset Password** button restores the roll number
  (`resetStudentPassword`); the **Edit Student** modal has a "New password (optional)" field, same
  as the teacher modal (`edit-stu-pass` → `submitEditStudent` sets `password`, `previousPassword`,
  `mustChangePassword: true`).

### In-app database setup banners

`Login_portal.html` embeds its own "REQUIRED ONE-TIME DATABASE SETUP" comment blocks (four of them,
search the file for `REQUIRED ONE-TIME`) with ready-to-paste SQL for things not covered by `sql/`: Designations / Class
Teacher (`teachers.class_teacher_of`), Subject Credit Hours (`subjects.credit_hour`), Assignments &
Notes/Notices (`assignments`/`notes` tables, `file_name` columns), and login credentials + photos.
Search the file for `REQUIRED ONE-TIME` when a portal feature reports missing data.

## Fee Management (Account module in `Login_portal.html`)

- Three scopes (`school` / `class` / `student`) × three frequencies (`monthly` / `yearly` / `event`).
  Amount resolution: school → `fee_categories.amount`, class → `class_fees`, student → `student_fees`.
- Bill numbers auto-increment per fiscal year via `getNextBillNo()` (max existing `bill_no`, tracked
  against the local `FEE_COLLS` array).
- Privileges: admin + `designation: 'Accountant'` + class teachers (scoped to their own classes).
- **Discounts are per-category and stack** (`sql/012`, `sql/013`). A student may have multiple
  `student_discounts` rows per `academic_year`, each scoping `applies_to` to a fee head, a frequency
  (`monthly`/`yearly`/`event`), or `all`. Matching rows' `discount_percent` **stack additively, capped
  at 100** (`effectiveDiscount()` / `discAmt()`), while fixed `discount_amount` is *not* per-category:
  all rows' amounts are summed (`totalFixedDiscount()`) and deducted once at bill level as a waiver
  line, which preserves pre-012 behavior.
- `discount_months` (`'all'` or comma-separated BS month numbers 1-12) applies **only to
  monthly-frequency** fee heads; yearly/event ignore it. `effectiveDiscount(studentId, feeCat, month)`
  and `discAmt(base, feeCat, studentId, month)` filter on it only when a month is passed (undefined
  month = whole-year view, no filtering). Monthly fees are **annualized (×12)** in
  `studentTotalFees()` / `getDiscountedAmount()`, and the collection form charges per-month
  discounted amounts via `discAmt(..., month)` so month-scoped discounts show correctly on balances.
- UI: class Fees → Discounts & Scholarships renders per-student multi-row editors
  (`addDiscountRow` / `removeDiscountRow` / `saveDiscounts` / `toggleMonthPicker` / `mthsAllToggle` /
  `mthsSync`). Rows with no type, or 0% + Rs 0, are **deleted** on Save. `discountMonthsLabel()` renders
  the month inset in summary/collection labels. `saveDiscounts` retries without `discount_months` on
  a missing-column error.
- **Voucher lines**: `voucherFeeRows()` splits each collected fee into charge / discount / display-only
  "Remaining" rows (`VOUCHER_COUNTED` excludes `subtotal` so the receipt total still equals the amount
  collected), and `voucherWaiverRow()` rebuilds the bill-level fixed waiver for live bills *and*
  reprints (the waiver is never written to `fee_collections`). `printBill()` must match siblings on
  `bill_no + fiscal_year + student_id` — bill numbers run per fiscal year, not per student.

## Alumni (`Login_portal.html`)

- Admin-only **Alumni** tab lists `ALUMNI.students` and `ALUMNI.teachers`, loaded lazily by
  `loadAlumniData()` (guarded by `ALUMNI_LOADED`), from `alumni_students` / `alumni_teachers`
  (`sql/008_alumni.sql`).
- **Leave School** (`moveStudentToAlumni()` / `moveTeacherToAlumni()`) **copies** the row into the
  alumni table (with `left_on` timestamp + photo) and then **deletes** it from the active
  `students`/`teachers` table. Fee and marks history is untouched; the credentials held in the kv
  `structure`/`auth` blobs go away with the active row. This is a destructive two-step — don't
  collapse it into an update.
- The in-memory rows pushed by `move*ToAlumni()` deliberately use **DB-shaped** field names
  (`full_name`, `roll`, `class_id`, `photo_url`, `left_on`) rather than the STRUCT/AUTH shapes, so
  `renderAlumni()` reads local and DB rows identically.

## Backup / Documents (`Login_portal.html`)

- **Backup** tab is visible to admin, all teachers, and all students. Uploads PDF, DOCX, PNG, JPG,
  GIF, HTML up to 10 MB into the public `school_documents` bucket; metadata in the `school_documents`
  table (`sql/010_school_documents.sql`).
- Storage path: `YYYY-MM-DD/<category>/<timestamp>_<sanitized-filename>`.
- Categories: `class_ledger`, `gradesheet`, `invoice`, `exam_paper`, `admit_card`, `assignment`,
  `notes`, `other`.
- Visibility is enforced **client-side only** by `backupCanView()`: `public`, `private` (uploader +
  admin), `class` (that class's students/teachers + admin), `student` (that student + admin). Because
  the bucket is public, do not treat this as a security boundary.
- Admin gets full edit + delete (storage object *and* metadata row); teaching staff may upload and
  view, non-teaching staff are view-only; students see only what passes `backupCanView()`. Filtering
  is driven by the `BACKUP_FILTER` object (title/filename/uploader, category, doc type, visibility).

## Domain

`saraswatisecschool.edu.np` — set in `CNAME`, in the canonical tag, and in absolute `og:image` /
`twitter:image` URLs in the page `<head>`s. `robots.txt` and `sitemap.xml` live at the root.

## Repo notes / gotchas

- **Git identity is not configured** (no local or global `user.name`/`user.email`), so every commit
  must pass it explicitly or it fails:
  ```powershell
  git -c user.name="Amit Rajbanshi" -c user.email="infosaraswatimavijohang@gmail.com" commit -m "..."
  ```
- **No `.gitignore`** — git tracks all 176 files, including `graphify-out/` (analysis artifacts, not
  part of the app) and the 12 MB `sql/teacher_photo_updates.sql`. Don't add throwaway files to the
  repo root expecting them to be ignored.
- **Never run a repo-wide content search** — it fails with `Ripgrep JSON record exceeded 65536
  bytes` because of `Login_portal.html`'s giant single lines. Searching `Login_portal.html` *alone*
  works fine (fixed strings or the OpenCode `grep` tool scoped to that one file). Standalone `rg`
  is not on PATH either. Otherwise work from `node --check`.
- `README.md` lags reality (says `Login_portal.html` is ~6800 lines, lists only 5 SQL migrations) —
  this file is the current one.
- Working tree is normally clean; check `git status` before assuming your edits are the only changes.
