# Shree Saraswati Secondary School

Static HTML/CSS/JS — no build, test, lint, CI, `package.json`, or `opencode.json`. Node is used only for syntax and BS date checks. `DESIGN.md` (visual spec), `PRODUCT.md` (brand/voice), and `README.md` (project overview) are the reference docs, synced with the executable sources; when in doubt, trust executable sources. `graphify-out/` is gitignored local knowledge-graph output (`python -m graphify extract .` or `python -m graphify update .`).

## Running & verifying

- Public pages open directly in a browser; no dev server. Contact/about maps are static `maps.app.goo.gl` links, not iframes.
- `admin.html`: `site_settings.adminUsername`/`adminPassword` with fallback `amitrazbanc` / `school1122@`; auth is `sessionStorage` `sss_admin_auth`.
- `Login_portal.html` (~9280 lines, one inline `<script>` ~8085 lines, max line ~253 KB) is a standalone SPA on CDN supabase-js v2 — a separate stack from public pages, sharing only the Supabase project.
- No test suite. After editing JS: `node --check js/<file>.js` (all of `js/*.js`). `js/bs_calendar.js` exports CommonJS, so dates are shell-testable:
  `node -e "const b=require('./js/bs_calendar.js');console.log(b.adToBs(new Date('2026-04-14T00:00:00Z')))"` → `2083-01-01`.
- Verify the portal inline script by tags, never hardcoded line numbers:
  ```powershell
  $l = [System.IO.File]::ReadAllLines("$PWD\Login_portal.html")
  $o = [Array]::IndexOf($l, '<script>', 1100); $c = [Array]::IndexOf($l, '</script>', $o)
  [System.IO.File]::WriteAllLines("$env:TEMP\portal_check.js", $l[($o+1)..($c-1)], (New-Object System.Text.UTF8Encoding $false))
  node --check "$env:TEMP\portal_check.js"
  ```
  Extracted file should be ~8085 lines; if tiny, `IndexOf` hit the wrong `<script>`. Always end portal edits with this check.
- BS anchors that must hold: `2026-04-14`→2083-01-01, `2026-05-15`→2083-02-01, `2026-10-18`→2083-07-01, `2027-01-15`→2083-10-01, `2027-03-15`→2083-12-01.
- **Never run a repo-wide content search**: `Login_portal.html`'s giant lines trigger `Ripgrep JSON record exceeded 65536 bytes`. Scope greps to specific files/dirs; standalone `rg` is not on PATH.

## Script load order (load-bearing)

`supabase.js → cache.js → data.js → [bs_calendar.js] → main.js` (or `admin.js → password_reset.js`). `data.js` reads globals from earlier files.

- `index.html`: all five with `defer`. `about.html`, `admissions.html`, `contact.html`: four synchronously at end of `<body>`, **without** `bs_calendar.js`.
- `admin.html`: six synchronously `supabase → cache → data → bs_calendar → admin → password_reset`; `Admin.init()` on `DOMContentLoaded` calls `PasswordReset.init({ mode: 'admin' })`.
- `notices.html` exception: only `supabase + cache + data`, then an inline IIFE using `bsDateFromAd`/`MONTH_ORDER`/`ANNUAL_PLAN`/`DataStore` directly. No `App.*`, no `bs_calendar.js`.
- `Login_portal.html`: CDN supabase-js v2 + `exam_helper.js` + `bs_calendar.js` + `password_reset.js` in `<head>`, then the big inline `<script>` and a theme-toggle script.

## Data architecture

- **Primary**: Supabase REST via raw `fetch` (`js/supabase.js`; URL + anon key at top of file, shared with portal), column whitelist `COLUMN_MAP`, in-flight dedup `_inFlight`. **Fallback**: localStorage `sss_` prefix; every `DataStore` op writes through to both.
- `supabase` methods **resolve, never reject** on HTTP/network failure, returning `{ data, error }`. `DataStore.get` checks `error` and throws so its `catch` → localStorage fallback fires. Reading `.data` without checking `error` first is the main cause of silently-empty pages.
- `HOMEPAGE_VISIBILITY` is local-only (no Supabase table); `DataStore.LOCAL_ONLY_KEYS` short-circuits the network. Don't add it to `COLUMN_MAP` or SQL. Keys map to homepage sections (`notices`→`#notices` activities board, `programs`→`#about .blocks-row`, `events`→`#calendar`, `gallery`→`#activitiesBoard`, `contact`→`#contact`).
- Homepage CMS writing: `student_works` table (`sql/018`) holds student articles/poems/stories/drawings via `DataStore` key `STUDENT_WORKS`; `site_settings.section_texts` JSONB holds editable `st-*` headings/subtitles, with `sss_section_texts` localStorage fallback (`Admin.loadSectionTexts/saveSectionTexts`, `App.loadSectionTexts`).
- Cache: `CacheManager` (`js/cache.js`) — memory + localStorage `sss_cache_`, per-key TTL, `remember(key, fetcher, ttl)`. Reset state: clear all `sss_*` and `sss_cache_*` in DevTools → Application.
- Schema-migration resilience: `supabase.insert/update/upsert` detect missing-column errors (PGRST204 / "column ... does not exist") and retry once with all `_*_bs` keys stripped; portal has its own `isMissingColumnErr` retries for `credit_hour` and `discount_months`. Keep this pattern when adding columns.
- `seedData` (`js/data.js`) fires from `window.onload` on every public page and from admin login/checkLogin (`js/admin.js`). If `site_settings` exists it seeds only teachers/staff/gallery; otherwise settings/slides/about first.

## Images

- `compressImage(file)` (`js/data.js`): defaults `maxWidth=800`, `quality=0.6`, WebP base64 via `canvas.toDataURL`, stored **inline** (localStorage quota applies); resolves `null` on decode error instead of rejecting. Call sites pass just the File.
- Seed teacher/staff photo filenames must match `assets/images/Teaching Staff/*` and `assets/images/Non Teaching Staff/*` exactly.
- **Public gallery never touches Supabase**: `galleryData` (`js/data.js`) has 74 hardcoded `assets/images/<Folder>/<file>.webp` paths (URL-encoded spaces `%20`, parens `%28`/`%29`); `App.activityAlbums()`/`App.renderActivities()` merge those seeded photos with admin `GALLERY` uploads, `EVENTS` images, and `STUDENT_WORKS` writing by album category.
- `upload_gallery.ps1` + `sql/007_gallery_storage.sql` are superseded — they once rewrote `galleryData` to storage URLs which went stale and blanked the gallery. Do not re-point it.

## Design & layout gotchas

- Tokens in `:root` (navy = structure, teal = interactive, gold = `btn-primary`/stars); OKLCH, 8px spacing, `0.35s cubic-bezier(0.22, 1, 0.36, 1)`. Dark mode is `[data-theme="dark"]` on `<html>` redefining the same tokens; every page inlines a theme script reading `sss_theme`. New colors must work in both themes.
- **`--header-h` is declared twice** in `css/style.css` (second wins: `calc(72px + env(safe-area-inset-top))`, and likewise in media queries); it drives `scroll-padding-top`. Editing only the first declaration does nothing. `css/admin.css` sets `--admin-topbar` (73/65/61px) to match the wrapped top bar — keep in sync.
- Public headers/footers come from `App.renderHeader()` / `App.renderFooter()`, not the HTML files. Sections lazy-load via `IntersectionObserver` (200px rootMargin), eager under `prefers-reduced-motion`.
- **Four marquee strips**: each track's HTML content is emitted twice (`cards + cards`) so `translateX(-50%)` loops seamlessly — preserve doubling when changing card counts. `.gallery-track`/`.teachers-track`/`.staff-track` → `gmarquee` 90s, paused by CSS `:hover`; `.testimonials-track` → `tmarquee` 40s in a masked slider, paused by **JS** `mouseenter`/`mouseleave` — don't "fix" it to CSS-only.

## BS dates & annual calendar

- **Two independent BS implementations — don't conflate**:
  - `js/data.js`: `BS_MONTH_DAYS` + `bsDateFromAd()` anchored at Baisakh 1 2083 = Apr 14 2026 (2083-focused).
  - `js/bs_calendar.js`: general `BS_YEARS` for BS 1975–2099 (epoch Baisakh 1 2000 = Apr 14 1943). `NepaliDate.convertToBS()` delegates to `adToBs` when `bs_calendar.js` is loaded, so dates outside 2083 depend on load order.
- `ANNUAL_PLAN` (`js/data.js`, from `Details/Annual_Work_Plan_2083.xlsx`) is keyed by Nepali month name and matched via `MONTH_ORDER`; `BS_MONTH_DAYS` = `[31,31,32,31,31,31,30,29,30,29,30,30]`; `BS_HOLIDAYS` overlays month → `{day, name}` holidays into both calendar renderers. Keep `BS_MONTH_DAYS` and `bs_calendar.js` in sync. Date ranges use regular hyphens, not en-dashes.
- `initBsDateDisplays()` (`js/bs_calendar.js`) decorates `<input type="date">` on `index.html`, `admin.html`, `Login_portal.html` with a read-only BS span (MutationObserver covers dynamic inputs). AD input is source of truth; call `updateBsDate(el)` after setting a date programmatically (`setVal()`/`clearForm()` in `admin.js` already do).
- Persisted BS columns (`sql/007_bs_date_columns.sql`): `admissions.dob_bs`, `students.dob_bs`, `notices.date_bs`, `events.date_bs`, `teachers.joining_date_bs`, `assignments.due_date_bs`. Exam dates ride inside `exams.subject_marks` JSONB as `_startDateBs`, `_endDateBs`, `_publishFromBs`, `_publishUntilBs`.

## SQL migrations

Paste into Supabase SQL Editor in numeric order; not idempotent-guarded as a set, and a missing migration degrades features rather than breaking pages. Beyond the core (`001`, `002`, `004`): `006` fee tables + `public_all` RLS, `007` six `*_bs` columns, `008` alumni tables, `009`/`010` exam documents / Backup bucket + tables, `011` `subjects.credit_hour`, `012` drops `UNIQUE(student_id, academic_year)` on `student_discounts`, `013` `discount_months`, `014` `site_settings` + admin credentials, `015` testimonials, `016` recovery emails, `017` EmailJS OTP RPCs, `018` `student_works` + `site_settings.section_texts` (homepage CMS), `019` idempotent CMS compatibility migration (missing `slides/about/stats/programs/marquee/student_works[/admissions]` tables/columns + public-read/admin-manage RLS for CMS CRUD). `007_gallery_storage` is superseded (admin gallery storage only); `student_photo_updates.sql`/`teacher_photo_updates.sql` (~12 MB) are one-time data migrations, not schema.

## Email OTP password reset (`js/password_reset.js`)

Shared by `admin.html` (`mode: 'admin'`) and `Login_portal.html` (`mode: 'portal'`). `savePassword()` validates the new password **before** verifying OTP so typos don't consume an attempt. Pending state: `sessionStorage` `sss_pw_reset_pending` (60 min).

- **Primary `'emailjs'`** (needs `sql/017_emailjs_password_reset.sql` + EmailJS keys): `sql/017` keeps `YOUR_*` placeholders; live keys go in gitignored `sql/local_emailjs_config.sql` (paste into SQL Editor; `private.emailjs_config` in DB is authoritative). HTTP 400 `"The template ID not found"` means stale/wrong `template_id` there. Supabase Auth's mailer returns 500 on this project, so delivery uses `SECURITY DEFINER` RPCs (`request_password_reset_otp`, `check_password_reset_delivery`, `verify_password_reset_otp`, `resend_password_reset_otp`, `apply_password_reset`). Only a `crypt(...)` hash of the server-generated OTP is stored in RLS-locked `public.password_reset_otps`; plaintext OTP and `accessToken` never reach browser JS. `pg_net` dispatches **after** commit — never poll `net._http_response` in the same transaction. Limits: 6 sends/email/10 min, 6 attempts/code, 10-min expiry; JS polls delivery ~2.8s after send, and 401/403/404 → `email_delivery_failed` + immediate Resend. `verify_password_reset_otp` returns a single-use hashed `reset_token`; `apply_password_reset` consumes it with no Supabase Auth session.
- **Fallback `'supabase'`** (RPC 017 missing/`PGRST202`/404 or `emailjs_not_configured`): `/auth/v1/otp` + `/auth/v1/verify` and `patchRelationalPassword()` (`Prefer: return=representation`, asserting a row came back — `return=minimal` silently matching 0 rows must not count as success). Currently fails at send with 500 until Supabase SMTP/templates are fixed; magic links (`handleMagicLink()` → `'newpassword'` with `otpProvider` unset) use this path.
- `savePassword()` sync order: relational table → both `exam_portal_kv` `auth`/`structure` blobs via `updateKvPassword()` (photo-free; makes admin.html resets work on the portal immediately) → best-effort Supabase Auth `PUT /auth/v1/user` (Auth requires ≥6 chars, app allows ≥4) → `DataStore`/`Admin._settings`/`SETTINGS` (admin) → portal `AUTH`/`STRUCT` via `onPasswordChanged()`, which also restarts `BACKGROUND_SYNC_PROMISE` so a stale sync can't restore old credentials.
- **Identity**: email matches `site_settings.adminRecoveryEmail` or `.email`, `teachers.recovery_email` **or** `.email` (most teachers only have `.email`), or `students.recovery_email` (`students` has **no** `email` column on the live DB). Unbound emails must supply username + current password once to bind (`need_current_password` reveals `#pr-current`). `MODE === 'admin'` resolves admin only. `adminRecoveryEmail` is editable under Settings → "Password Reset Email"; reset clears `mustChangePassword`/`previousPassword`.
- Outside the repo (Supabase dashboard): allow `.../Login_portal.html?reset=1` and `.../admin.html?reset=1` in Auth → URL Configuration; email templates need `{{ .Token }}`; free-project rate limit ~2–4/hour (429 `over_email_send_rate_limit`) needs custom SMTP for production.

## Exam portal (`Login_portal.html`)

- **Edit surgically**: mostly handfuls of enormous single lines; use targeted edits and always finish with `node --check` above.
- **Two-layer persistence**: relational tables (`classes`, `subjects`, `teachers`, `students`, `exams`, `marks`, `images`, `assignments`, `notes`) via `db*` helpers are authoritative. `exam_portal_kv` only caches `structure`/`auth` (read by login), `permissions`, `gradesheet-settings`. `loadAll()` reads kv then kicks off `syncFromRelationalTables()` via `BACKGROUND_SYNC_PROMISE`; don't treat kv as source of truth.
- Photos are stripped from `persistStructure()`/`persistAuth()` and re-hydrated by `hydratePhotoUrls()` (base64 `photo_url` can be hundreds of KB/row) — never `select('*')` students/teachers.
- **STRUCT field names deliberately differ from DB columns**: classes `name` vs `class_label`; students `name`/`roll`/`classId` vs `full_name`/`school_roll_no`/`class_id`. Mapping lives in `syncFromRelationalTables()` (and `mapExamRow()`). Don't "tidy" these apart.
- Subjects are fetched separately requesting `credit_hour` with a missing-column retry (pre-011 schema). `js/exam_helper.js` (`EXAM_COLUMNS`, `examCache`) is loaded but unused.
- `exportGradesheetNow()` / `exportLedgerNow()` serialize self-contained HTML into `exam_documents`; `GS_EXPORT_CTX` / `CL_EXPORT_CTX` are shared with screen rendering by `buildGradesheetHTML()` / `buildClassLedgerHTML()` — guard new markup accordingly.
- **Credit-weighted GPA**: `Σ(grade point × credit hour) ÷ Σ(credit hour)`; `gradeScaleFor()` is the single source of grade points (A+ 4.0 → D 1.6 → NG 0.0; cut-offs 90/80/…/35 per `Gradesheet Back.docx`), footnotes from `gradeScaleFootnoteText()`. `showCreditHour` toggles the gradesheet column (default off); ledger always prints credit hours.
- **Include-in-gradesheet checkbox** (`examSubIncluded()` / `toggleExamSubjectInclude()`) persists to `exams.subjectMarks.<subj>.included`. Excluded subjects are filtered from gradesheet, class ledger, `computeClassRanks()`, `computeSubjectRanks()` (no print, totals, GPA, or pass) but still appear in marks entry; `applyClasswiseDefaultMarks()` preserves the flag.
- **Credentials**: student default password = roll number, teacher = username (first name); plaintext columns on `students`/`teachers`, copied into kv blobs. `syncFromRelationalTables()` prefers in-memory credentials over fetched rows so a slow sync can't revert a just-changed password. `pwdToggleHtml` reveals only the default password; after user change (`mustChangePassword === false`) admin sees "Changed by user (hidden)". `resetStudentPassword` restores roll number; edit modals accept an optional new password.
- Four `REQUIRED ONE-TIME DATABASE SETUP` comment blocks in `Login_portal.html` cover setup outside `sql/` (designations/class teacher, credit hours, assignments/notes, credentials/photos). Search that file for `REQUIRED ONE-TIME` when a portal feature reports missing data.

## Fee management (Account module in `Login_portal.html`)

- Three scopes (`school`/`class`/`student`) × three frequencies (`monthly`/`yearly`/`event`); amounts resolve to `fee_categories.amount`, `class_fees`, `student_fees`. Privileges: admin + `designation: 'Accountant'` + class teachers (own classes only).
- Bill numbers auto-increment **per fiscal year** via `getNextBillNo()` against `FEE_COLLS`; `printBill()` must match siblings on `bill_no + fiscal_year + student_id`.
- **Discounts stack per category** (`sql/012`, `sql/013`): multiple `student_discounts` rows per academic year, each with `applies_to` (fee head / frequency / `all`). Matching `discount_percent` stack additively capped at 100 (`effectiveDiscount()`/`discAmt()`); fixed `discount_amount` is *not* per-category — all rows are summed (`totalFixedDiscount()`) and deducted once at bill level as a waiver line.
- `discount_months` (`'all'` or comma-separated BS month numbers 1–12) applies **only to monthly** heads; `discAmt(..., month)` filters only when a month is passed. Monthly fees are annualized (×12) in `studentTotalFees()`/`getDiscountedAmount()`; collection form uses per-month `discAmt(..., month)`. Rows with no type or 0% + Rs 0 are **deleted** on Save; `saveDiscounts` retries without `discount_months` on missing-column error.
- **Vouchers**: `voucherFeeRows()` splits into charge / discount / display-only "Remaining" (`VOUCHER_COUNTED` excludes `subtotal` so total equals amount collected); `voucherWaiverRow()` rebuilds the bill-level fixed waiver for live bills and reprints (never written to `fee_collections`).

## Alumni & Backup (`Login_portal.html`)

- **Alumni** (admin-only tab): `ALUMNI.students`/`.teachers` loaded lazily by `loadAlumniData()` (`ALUMNI_LOADED`) from `alumni_students`/`alumni_teachers` (`sql/008`). **Leave School** (`moveStudentToAlumni()`/`moveTeacherToAlumni()`) **copies** the row with `left_on` + photo into the alumni table, then **deletes** it from the active table; fee/marks history stays, kv credentials go. Destructive two-step — don't collapse into an update. In-memory pushed rows deliberately use DB-shaped names (`full_name`, `roll`, `class_id`, `photo_url`, `left_on`) so `renderAlumni()` reads local and DB rows identically.
- **Backup** (admin, all teachers, all students): PDF/DOCX/PNG/JPG/GIF/HTML ≤10 MB to public `school_documents` bucket at `YYYY-MM-DD/<category>/<timestamp>_<sanitized-filename>`; categories `class_ledger`, `gradesheet`, `invoice`, `exam_paper`, `admit_card`, `assignment`, `notes`, `other`. Visibility (`backupCanView()`: `public`, `private`, `class`, `student`) is **client-side only** — bucket is public, so not a security boundary. Admin full edit/delete (storage object + metadata row), teaching staff upload/view, non-teaching staff view-only, students filtered by `BACKUP_FILTER`. Exported gradesheets/ledgers/bills are mirrored into `school_documents` via `archiveBackupDocument()` as `doc_type: 'html'` with `class`/`student` visibility.

## Domain & repo gotchas

- Domain `saraswatisecschool.edu.np` — `CNAME`, canonical tag, absolute `og:image`/`twitter:image` URLs in page `<head>`s; `robots.txt` and `sitemap.xml` at root.
- **Git identity is not configured**; every commit must pass it explicitly:
  `git -c user.name="Amit Rajbanshi" -c user.email="infosaraswatimavijohang@gmail.com" commit -m "..."`
- `.gitignore` protects local secrets (`sql/local_*.sql`, `.env*`, `*.local*`), `Details/` PII exports (except `Annual_Work_Plan_2083.xlsx`), and `graphify-out/`. Still tracked: the 12 MB `sql/teacher_photo_updates.sql`. Don't put real keys in tracked SQL/JS.
- Working tree is normally clean; check `git status` first.
