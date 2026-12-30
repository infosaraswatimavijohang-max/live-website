# Shree Saraswati Secondary School

Static HTML/CSS/JS site — no build, test, lint, or CI. No `package.json`, `.gitignore`, `.github/`, or
editor config. Node is used only for syntax checks and BS date checks.

## Running

- Public pages: open any `.html` directly in a browser; no dev server or bundler.
- `admin.html`: credentials from `site_settings.adminUsername` / `adminPassword`, falling back to
  `amitrazbanc` / `school1122@`. Auth is `sessionStorage` key `sss_admin_auth`.
- `Login_portal.html`: standalone SPA (~9150 lines, one inline `<script>` of ~7970 lines) using
  CDN supabase-js v2 — a separate stack from the public pages, sharing only the Supabase project.
- Contact/about maps are static `maps.app.goo.gl` links, not iframes.

## Verify your change (the only checks in this repo)

No test suite. After editing JS:

```powershell
node --check js/main.js   # also admin.js / data.js / supabase.js / cache.js / exam_helper.js / bs_calendar.js / password_reset.js

# Login_portal.html: locate the big inline <script> by tags, never by hardcoded line numbers
$l = [System.IO.File]::ReadAllLines("$PWD\Login_portal.html")
$o = [Array]::IndexOf($l, '<script>', 1100); $c = [Array]::IndexOf($l, '</script>', $o)
[System.IO.File]::WriteAllLines("$env:TEMP\portal_check.js", $l[($o+1)..($c-1)], (New-Object System.Text.UTF8Encoding $false))
node --check "$env:TEMP\portal_check.js"
```

The extracted file should be ~7900 lines; if tiny, `IndexOf` hit the wrong `<script>`.
`js/bs_calendar.js` exports CommonJS (`module.exports`), so date work is shell-testable:

```powershell
node -e "const b=require('./js/bs_calendar.js');console.log(b.adToBs(new Date('2026-04-14T00:00:00Z')))" # -> 2083-01-01
```

Anchors that must hold: `2026-04-14`→2083-01-01, `2026-05-15`→2083-02-01,
`2026-10-18`→2083-07-01, `2027-01-15`→2083-10-01, `2027-03-15`→2083-12-01.

## Script load order (load-bearing)

```
supabase.js → cache.js → data.js → [bs_calendar.js] → main.js (or admin.js → password_reset.js)
```

`data.js` reads globals from earlier files.

- `index.html`: all five with `defer`.
- `about.html`, `admissions.html`, `contact.html`: four scripts synchronously at end of `<body>`,
  **without** `bs_calendar.js`.
- `admin.html`: six scripts synchronously: `supabase` → `cache` → `data` → `bs_calendar` →
  `admin` → `password_reset`. `Admin.init()` runs on `DOMContentLoaded` and calls
  `PasswordReset.init({ mode: 'admin' })`.
- `notices.html` exception: only `supabase + cache + data`, then an inline IIFE consuming
  `bsDateFromAd` / `MONTH_ORDER` / `ANNUAL_PLAN` / `DataStore` directly. No `App.*`, no `bs_calendar.js`.
- `Login_portal.html`: CDN supabase-js v2 + `exam_helper.js` + `bs_calendar.js` +
  `password_reset.js` in `<head>`, plus the large inline `<script>` and a theme-toggle script.

## Data architecture

- **Primary**: Supabase REST via raw `fetch` (`js/supabase.js`; URL + anon key at top of file,
  shared with the portal). Column whitelist `COLUMN_MAP`; in-flight dedup `_inFlight`.
- **Fallback**: localStorage `sss_` prefix; every `DataStore` op writes through to both.
- **`supabase` methods resolve, never reject on HTTP/network failure** — they return
  `{ data, error }`. `DataStore.get` checks `error` and throws so its `catch` → localStorage
  fallback fires. Reading `.data` without checking `error` first is the main cause of
  silently-empty pages.
- **`HOMEPAGE_VISIBILITY` is local-only** (no Supabase table); `DataStore.LOCAL_ONLY_KEYS`
  short-circuits the network. Don't add it to `COLUMN_MAP` or SQL.
- **Cache**: `CacheManager` (`js/cache.js`) — memory + localStorage `sss_cache_`, per-key TTL,
  `remember(key, fetcher, ttl)`.
- **Reset state**: DevTools → Application → clear all `sss_*` and `sss_cache_*`.
- **Schema-migration resilience**: `supabase.insert/update/upsert` detect a missing-column error
  (PGRST204 / "column ... does not exist") and retry once with all `_*_bs` keys stripped. The
  portal has its own `isMissingColumnErr` retries for `credit_hour` and `discount_months`. Keep
  this pattern when adding columns so pre-migration DBs degrade rather than break.
- **Auto-seed** (`seedData` in `data.js`) fires from both `window.onload` (every public page) and
  admin login/checkLogin (`admin.js`). When `site_settings` exists it seeds teachers/staff/gallery
  only; otherwise `site_settings`, slides, about first.

## Images

- `compressImage(file)` (`data.js`): defaults `maxWidth=800`, `quality=0.6`, WebP base64 via
  `canvas.toDataURL`, stored **inline** (localStorage quota applies). Resolves `null` on decode
  error rather than rejecting. Call sites pass just the File.
- Seed teacher/staff photo filenames must match `assets/images/Teaching Staff/*` and
  `assets/images/Non Teaching Staff/*` exactly.
- **Public gallery never touches Supabase**: `galleryData` in `data.js` has 74 hardcoded
  `assets/images/<Folder>/<file>.webp` paths (URL-encoded spaces `%20`, parens `%28`/`%29`);
  `App.renderGallery` renders those then appends admin-added extras by id.
- `upload_gallery.ps1` + `sql/007_gallery_storage.sql` are superseded — they once rewrote
  `galleryData` to storage URLs which went stale and blanked the gallery. Do not re-point it.

## Design & layout gotchas

- Full spec in `DESIGN.md`, brand/voice in `PRODUCT.md`. Navy `oklch(0.29 0.045 260)` =
  structure; teal `oklch(0.55 0.12 175)` = interactive accent; gold `oklch(0.72 0.13 85)` =
  `btn-primary` / stars. Prefer `:root` tokens over raw hex; 8px spacing; transition
  `0.35s cubic-bezier(0.22, 1, 0.36, 1)`.
- Dark mode is `[data-theme="dark"]` on `<html>` redefining the same tokens; every page inlines a
  theme script reading `sss_theme`. New colors must work in both themes.
- **`--header-h` is declared twice** in `style.css` (second wins: `calc(72px + env(safe-area-inset-top))`);
  it drives `scroll-padding-top`. Editing the first declaration alone does nothing. `admin.css`
  sets `--admin-topbar` (73/65/61px) to match the wrapped top bar — keep in sync.
- Public headers/footers come from `App.renderHeader()` / `App.renderFooter()`, not the HTML files.
  Sections lazy-load via `IntersectionObserver` (200px rootMargin), eager under
  `prefers-reduced-motion`.
- Breakpoints at end of `style.css`: 1100px (nav drawer), 992px (two-column collapse), 768px,
  480px, 360px; `hover:none` neutralizes hover transforms; `max-height:560px` compacts heroes.
- **Four marquee strips**: each track's HTML content is **emitted twice** (`cards + cards`) so
  `translateX(-50%)` loops seamlessly — preserve doubling when changing card counts.
  `.gallery-track` / `.teachers-track` / `.staff-track` → `gmarquee` 90s, paused by CSS `:hover`.
  `.testimonials-track` → `tmarquee` 40s inside a masked slider, paused by **JS**
  `mouseenter`/`mouseleave` — don't "fix" it to CSS-only. Cards 260px; people cards narrow to
  200px (≤480px) and 165px (≤360px), gallery items stay 260px; people photos 128px round.

## BS dates & annual calendar

- **Two independent BS implementations — don't conflate**:
  - `data.js`: 2083-only via `BS_MONTH_DAYS` + `bsDateFromAd()` (anchored Baisakh 1 2083 = Apr 14 2026).
  - `bs_calendar.js`: general `BS_YEARS` for BS 1975–2099 (epoch Baisakh 1 2000 = Apr 14 1943).
    `NepaliDate.convertToBS()` delegates to `adToBs` when `bs_calendar.js` is loaded, so dates
    outside 2083 depend on script load order.
- `ANNUAL_PLAN` (`data.js`, from `Details/Annual_Work_Plan_2083.xlsx`) is keyed by Nepali month name
  and matched via `MONTH_ORDER`; `BS_MONTH_DAYS` = `[31,31,32,31,31,31,30,29,30,29,30,30]`;
  `BS_HOLIDAYS` is month name → `{day, name}` (hamro patro 2083), merged into both calendar
  renderers as `cal-holiday` with a festival badge. Keep `BS_MONTH_DAYS` and `bs_calendar.js` in
  sync. Date ranges use regular hyphens (`From X`, `X-Y`, `Last Wed & Thu`), not en-dashes.
- `initBsDateDisplays()` (`bs_calendar.js`) decorates every `<input type="date">` on
  `index.html`, `admin.html`, `Login_portal.html` with a read-only BS span (MutationObserver
  covers dynamic inputs). AD input is source of truth; call `updateBsDate(el)` after setting a
  date programmatically (`setVal()`/`clearForm()` in `admin.js` already do).
- Persisted BS columns (`sql/007_bs_date_columns.sql`): `admissions.dob_bs`, `students.dob_bs`,
  `notices.date_bs`, `events.date_bs`, `teachers.joining_date_bs`, `assignments.due_date_bs`.
  Exam dates ride inside `exams.subject_marks` JSONB as `_startDateBs`, `_endDateBs`,
  `_publishFromBs`, `_publishUntilBs`.

## SQL migrations

Paste into Supabase SQL Editor in numeric order. Not idempotent-guarded as a set; track applied
migrations — a missing one degrades features rather than breaking pages.

| File | Adds |
|------|------|
| `001_performance_indexes`, `002_required_columns`, `004_assignments_notes_queries` | indexes, required columns, `assignments`/`notes` |
| `006_fee_management` | fee tables + `public_all` RLS |
| `007_bs_date_columns` | six `*_bs` columns above |
| `008_alumni` | `alumni_students`, `alumni_teachers` + RLS |
| `009_exam_documents`, `010_school_documents` | exported docs / Backup bucket + tables + RLS |
| `011_subject_credit_hours` | `subjects.credit_hour numeric DEFAULT 1` |
| `012_multi_category_discounts` | drops `UNIQUE(student_id, academic_year)` on `student_discounts` |
| `013_discount_months` | `student_discounts.discount_months text DEFAULT 'all'` |
| `014_admin_credentials` | `site_settings` + admin credentials + RLS |
| `015_testimonials_table` | `testimonials` + RLS |
| `016_password_reset` | `site_settings.adminRecoveryEmail`, `students/teachers.recovery_email`, RLS |
| `017_emailjs_password_reset` | EmailJS OTP RPCs (see below) |

`007_gallery_storage` is superseded (admin gallery storage only). `student_photo_updates.sql` and
`teacher_photo_updates.sql` (~12 MB) are one-time data migrations, not schema.

## Email OTP password reset (`js/password_reset.js`)

Shared by `admin.html` (`mode: 'admin'`) and `Login_portal.html` (`mode: 'portal'`); UI is a two-step
email prompt then one popup holding the six `.pr-otp` boxes plus new/confirm password fields.
`savePassword()` validates the new password **before** verifying the OTP so typos don't consume an
attempt. Pending state: `sessionStorage` `sss_pw_reset_pending` (60 min).

- **Primary provider `'emailjs'`** (requires `sql/017_emailjs_password_reset.sql` + EmailJS keys):
  `sql/017` keeps `YOUR_*` placeholders; live keys go in the gitignored
  `sql/local_emailjs_config.sql` (paste into Supabase SQL Editor; `private.emailjs_config` in the
  DB is authoritative). HTTP 400 `"The template ID not found"` means stale/wrong `template_id` there.
  Supabase Auth's mailer returns HTTP 500 on this project, so primary delivery is via Postgres RPCs
  `request_password_reset_otp`, `check_password_reset_delivery`, `verify_password_reset_otp`,
  `resend_password_reset_otp`, `apply_password_reset` (`SECURITY DEFINER`). OTP is generated on the
  server (`gen_random_bytes`), only its `crypt(...)` hash is stored in RLS-locked
  `public.password_reset_otps`; plaintext OTP and `private.emailjs_config` `accessToken` never reach
  browser JS. `pg_net` dispatches **after** commit — never poll `net._http_response` in the same
  transaction. Limits: 6 sends / email / 10 min, 6 attempts / code, 10-min expiry. JS polls
  `check_password_reset_delivery` ~2.8s after send; 401/403/404 → `email_delivery_failed` +
  immediate Resend. `verify_password_reset_otp` returns a single-use hashed `reset_token` (10 min).
  `apply_password_reset` updates the relational password and consumes the request; no Supabase Auth
  session involved.
- **Fallback `'supabase'`** (when RPC 017 is missing/`PGRST202`/404 or returns
  `emailjs_not_configured`): `/auth/v1/otp` + `/auth/v1/verify` and `patchRelationalPassword()`
  REST PATCHes with `Prefer: return=representation` asserting a row came back (`return=minimal`
  silently matching 0 rows must not count as success). Currently fails at send time with 500 until
  Supabase SMTP/templates are fixed. Magic links (`handleMagicLink()` → `'newpassword'` step with
  `otpProvider` unset) use this path.
- `savePassword()` syncs: relational table → both `exam_portal_kv` `auth`/`structure` blobs via
  `updateKvPassword()` (photo-free; makes admin.html resets work on the portal immediately) →
  Supabase Auth `PUT /auth/v1/user` (best-effort; Auth requires ≥6 chars, app allows ≥4) →
  `DataStore`/`Admin._settings`/`SETTINGS` cache (admin) → portal `AUTH`/`STRUCT` via
  `onPasswordChanged()` (also restarts `BACKGROUND_SYNC_PROMISE` so a stale sync can't restore old
  credentials).
- **Identity rules**: an email matches `site_settings.adminRecoveryEmail` or `.email`,
  `teachers.recovery_email` **or** `.email` (most teachers only have `.email`), or
  `students.recovery_email` (`students` has **no** `email` column on the live DB). Unbound emails
  (e.g. students first use) must supply username + current password once to bind (`need_current_password`
  reveals `#pr-current`), preventing account takeover. `MODE === 'admin'` resolves admin only.
  `adminRecoveryEmail` is editable under Settings → "Password Reset Email". Reset clears
  `mustChangePassword`/`previousPassword`.
- Outside the repo (Supabase dashboard): allow `.../Login_portal.html?reset=1` and
  `.../admin.html?reset=1` in Auth → URL Configuration; email templates need `{{ .Token }}` for
  6-digit codes; free-project email rate limit ~2–4/hour (429 `over_email_send_rate_limit`) needs
  custom SMTP for production.

## Exam portal (`Login_portal.html`)

- **Edit surgically**: mostly handfuls of enormous single lines (max ~253 KB). Prefer targeted
  edits, always finish with `node --check` above.
- **Two-layer persistence**: relational tables (`classes`, `subjects`, `teachers`, `students`,
  `exams`, `marks`, `images`, `assignments`, `notes`) are authoritative via `db*` helpers.
  `exam_portal_kv` only caches `structure`/`auth` (read by login), `permissions`,
  `gradesheet-settings`. `loadAll()` reads kv, then kicks off `syncFromRelationalTables()` via
  `BACKGROUND_SYNC_PROMISE` (not awaited by login except first run with no cached
  classes/students). Don't treat the kv blob as source of truth.
- Photos are stripped from `persistStructure()`/`persistAuth()` and re-hydrated by
  `hydratePhotoUrls()` (base64 `photo_url` can be hundreds of KB/row) — never `select('*')`
  students/teachers.
- **STRUCT field names deliberately differ from DB columns**: classes `name` vs `class_label`;
  students `name`/`roll`/`classId` vs `full_name`/`school_roll_no`/`class_id`. Mapping lives in
  `syncFromRelationalTables()` (and `mapExamRow()` for exams). Don't "tidy" these apart.
- Subjects are fetched in a separate query requesting `credit_hour` with a missing-column retry
  (pre-011 schema). `js/exam_helper.js` (`EXAM_COLUMNS`, `examCache`) is loaded but unused.
- **Export to storage**: `exportGradesheetNow()` / `exportLedgerNow()` serialize the rendered
  document as self-contained HTML (inline `<style>`, strip `.no-print` and `@media print`) into
  `exam_documents` at `YYYY-MM-DD/<ledgers|gradesheets>/<exam>-<class>[-<student>]-<ts>.html`
  plus a table row. `GS_EXPORT_CTX` / `CL_EXPORT_CTX` are set by `buildGradesheetHTML()` /
  `buildClassLedgerHTML()`, shared with screen rendering — guard new markup accordingly.
- **Credit-weighted GPA**: `Σ(grade point × credit hour) ÷ Σ(credit hour)`; `gradeScaleFor()` is
  the single source of grade points (A+ 4.0 → D 1.6 → NG 0.0; cut-offs 90/80/…/35 per
  `Gradesheet Back.docx`), and all "Grading scale" footnotes come from
  `gradeScaleFootnoteText()`. `showCreditHour` toggles the gradesheet column (default off);
  the ledger always prints credit hours.
- **Include-in-gradesheet checkbox** (`examSubIncluded()` / `toggleExamSubjectInclude()`) persists
  to `exams.subjectMarks.<subj>.included`. Excluded subjects are filtered from
  `buildGradesheetHTML()`, `buildClassLedgerHTML()`, `computeClassRanks()`,
  `computeSubjectRanks()` (no print, totals, GPA, or pass), but still appear in marks entry;
  `applyClasswiseDefaultMarks()` preserves the flag.
- **Credentials**: student default password = roll number, teacher = username (first name);
  plaintext columns on `students`/`teachers`, copied into kv blobs.
  `syncFromRelationalTables()` prefers in-memory credentials over fetched rows so a slow sync
  can't revert a just-changed password. `pwdToggleHtml` reveals only the default password; after
  the user changes it (`mustChangePassword === false`) admin sees "Changed by user (hidden)".
  `resetStudentPassword` restores roll number; edit modals accept an optional new password.
- **In-app setup SQL**: four `REQUIRED ONE-TIME DATABASE SETUP` comment blocks in
  `Login_portal.html` (designations/class teacher, subject credit hours, assignments/notes,
  login credentials/photos) cover things outside `sql/`. Search that file for `REQUIRED ONE-TIME`
  when a portal feature reports missing data.

## Fee management (Account module in `Login_portal.html`)

- Three scopes (`school`/`class`/`student`) × three frequencies (`monthly`/`yearly`/`event`);
  amounts resolve to `fee_categories.amount`, `class_fees`, `student_fees`.
- Bill numbers auto-increment **per fiscal year** via `getNextBillNo()` against `FEE_COLLS`;
  `printBill()` must match siblings on `bill_no + fiscal_year + student_id`.
- Privileges: admin + `designation: 'Accountant'` + class teachers (own classes only).
- **Discounts stack per category** (`sql/012`, `sql/013`): multiple `student_discounts` rows per
  academic year, each with `applies_to` (fee head / frequency / `all`). Matching
  `discount_percent` values stack additively capped at 100 (`effectiveDiscount()` / `discAmt()`);
  fixed `discount_amount` is *not* per-category — all rows are summed (`totalFixedDiscount()`)
  and deducted once at bill level as a waiver line.
- `discount_months` (`'all'` or comma-separated BS month numbers 1–12) applies **only to
  monthly** heads; `discAmt(..., month)` filters only when a month is passed. Monthly fees are
  annualized (×12) in `studentTotalFees()` / `getDiscountedAmount()`; the collection form uses
  per-month `discAmt(..., month)`. Rows with no type or 0% + Rs 0 are **deleted** on Save;
  `saveDiscounts` retries without `discount_months` on a missing-column error.
- **Vouchers**: `voucherFeeRows()` splits into charge / discount / display-only "Remaining"
  (`VOUCHER_COUNTED` excludes `subtotal` so total equals amount collected);
  `voucherWaiverRow()` rebuilds the bill-level fixed waiver for live bills and reprints (never
  written to `fee_collections`).

## Alumni & Backup (`Login_portal.html`)

- **Alumni** (admin-only tab): `ALUMNI.students` / `.teachers` loaded lazily by `loadAlumniData()`
  (`ALUMNI_LOADED`) from `alumni_students` / `alumni_teachers` (`sql/008`).
  **Leave School** (`moveStudentToAlumni()` / `moveTeacherToAlumni()`) **copies** the row with
  `left_on` + photo into the alumni table, then **deletes** it from the active table; fee/marks
  history stays, kv credentials go. Destructive two-step — don't collapse into an update.
  In-memory pushed rows deliberately use DB-shaped names (`full_name`, `roll`, `class_id`,
  `photo_url`, `left_on`) so `renderAlumni()` reads local and DB rows identically.
- **Backup** (visible to admin, all teachers, all students): PDF/DOCX/PNG/JPG/GIF/HTML ≤10 MB to
  public `school_documents` bucket at `YYYY-MM-DD/<category>/<timestamp>_<sanitized-filename>`;
  categories `class_ledger`, `gradesheet`, `invoice`, `exam_paper`, `admit_card`, `assignment`,
  `notes`, `other`. Visibility (`backupCanView()`: `public`, `private`, `class`, `student`) is
  **client-side only** — the bucket is public, so not a security boundary. Admin full edit/delete
  (storage object + metadata row), teaching staff upload/view, non-teaching staff view-only,
  students filtered by `BACKUP_FILTER`. Exported gradesheets, class ledgers, and fee bills
  (`exportGradesheetNow()` / `exportLedgerNow()` / `exportBillToBackup()`) are mirrored into
  `school_documents` via `archiveBackupDocument()` as `doc_type: 'html'` with `class` or `student`
  visibility, so they appear in Backup's search/category/type/visibility filters.

## Domain & repo gotchas

- Domain `saraswatisecschool.edu.np` — `CNAME`, canonical tag, absolute `og:image` /
  `twitter:image` URLs in page `<head>`s; `robots.txt` and `sitemap.xml` at root.
- **Git identity is not configured**; every commit must pass it explicitly:
  `git -c user.name="Amit Rajbanshi" -c user.email="infosaraswatimavijohang@gmail.com" commit -m "..."`
- `.gitignore` protects local secrets (`sql/local_*.sql`, `.env*`), `Details/` student/staff PII
  exports (except `Annual_Work_Plan_2083.xlsx`), and `graphify-out/`. Still tracked: the 12 MB
  `sql/teacher_photo_updates.sql`. Don't put real keys in any tracked SQL/JS file.
- **Never run a repo-wide content search**: `Login_portal.html`'s giant lines trigger
  `Ripgrep JSON record exceeded 65536 bytes`. Search that file alone, or scope greps to specific
  files/directories. Standalone `rg` is not on PATH.
- `README.md` lags reality (says `Login_portal.html` is ~6800 lines, lists 5 migrations) — trust
  the executable sources and this file. Working tree is normally clean; check `git status` first.
