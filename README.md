# Shree Saraswati Secondary School — Website

Public-facing website + exam portal + account/fee management system for a rural Nepali secondary school in Satyawati-6, Johang, Gulmi, Lumbini Province.

## Tech Stack
Static HTML/CSS/JS — no build process. Data via Supabase REST API + localStorage fallback. Exam portal uses supabase-js v2 CDN. Dark mode (`[data-theme="dark"]`, persisted in `sss_theme`) works in both themes through OKLCH tokens.

## Pages & Modules

| Page | Purpose |
|------|---------|
| `index.html` | Single-page homepage with smooth-scrolling nav: hero, about, stats, **School Activities and Program** (photo albums + student writing with reader modal), teachers/staff marquees, interactive **School Calendar 2083**, testimonials, 6-step admission form, contact |
| `about.html` | School history, vision, mission, head teacher message, stats |
| `admissions.html` | Online 6-step admission form with file uploads |
| `contact.html` | Address, phone, Google Maps, inquiry form |
| `notices.html` | Standalone notices/activities page with monthly events from the annual work plan |
| `admin.html` | CMS for all public content with full add/edit/delete flows: Homepage CMS visibility, Section Titles & Text, hero slides, about, stats, Activity Photos & Student Writing, teachers/staff, School Calendar events, testimonials, marquee, notices, programs (type/order/subjects), admissions status/review, settings |
| `Login_portal.html` | Exam portal (gradesheets, marks, assignments, notes, alumni, backup) + **Account/Fee Management** module (~9280 lines, one inline `<script>` ~8085 lines) |

## Homepage CMS (`admin.html`)
- **Homepage CMS** toggles control visibility of each homepage section (`HOMEPAGE_VISIBILITY`, local-only): hero, about, stats, notices (Activities board), programs, teachers, staff, gallery (Activities albums), events (Calendar), testimonials, admission, contact.
- **Section Titles & Text** edits headings/subtitles (`st-*` in `index.html`) stored in `site_settings.section_texts` JSONB (`sss_section_texts` localStorage fallback).
- **Full CRUD editing**: admin can add, edit, delete and cancel edits for slides, notices, programs (type/sort/subjects), teachers, staff, gallery/activity photos, student works, events, testimonials, and marquee items; admissions can be reviewed (status) and deleted.
- **Activities & Program** uploads multiple activity photos per album category (Friday Programs, Lab Works, Inter-house, Drawings, Graduation, Trips...) and publishes student articles, poems, stories and drawings (`student_works` table, optional photo, full text in a reader modal).
- **School Calendar** adds events with AD dates; the homepage calendar merges these with `ANNUAL_PLAN`, `BS_HOLIDAYS`, and the SEE 2083 exam routine.

## Account / Fee Management (in `Login_portal.html`)
- Three-tier fee scope: **school-wide** (same for all), **per-class** (uniform per class), **per-student** (individual)
- Fee frequencies: `monthly`, `yearly`, `event`
- Collection form with Nepali month checkboxes, yearly/event inputs, real-time total
- Auto-incrementing bill numbers per fiscal year (stored in `bill_sequence` table)
- A5 bill receipt with school name, address, PAN, student/class details
- Discounts & scholarships: position/category/custom types, `applies_to` scoping (monthly/yearly/event/specific fee), `discount_months`, stacking percent discounts plus bill-level fixed waiver
- Recent collections with search filters (bill no, class, student), batch delete
- Per-student fee detail view (month-by-month paid/due matrix) and voucher reprints

## Data Architecture
- **Primary**: Supabase REST API via raw `fetch` (`js/supabase.js`) with column whitelist `COLUMN_MAP`, in-flight dedup, and missing-column/schema-drift retry for select/write/upsert. `supabase` methods resolve `{ data, error }`, never reject; `DataStore` checks errors and falls back safely where appropriate.
- **Fallback**: localStorage with `sss_` prefix — DataStore writes through to both. `HOMEPAGE_VISIBILITY` is local-only. CMS reads/writes normalize live schema differences (field aliases, single-row settings/about/stats/marquee, UUID IDs for new records).
- **Two-tier cache**: memory + localStorage with per-key TTL (`js/cache.js`).
- **Gallery**: the public gallery renders from local `assets/images/<Folder>/` files listed in `galleryData` (`js/data.js`, 74 WebP images), merged with admin `GALLERY` uploads, `EVENTS` images and `STUDENT_WORKS` — no Supabase storage dependency for seeded photos.
- **Images**: `compressImage()` compresses uploads to inline WebP base64 (800px default; student works use 1200px).
- **Reset**: DevTools → Application → clear `sss_*` and `sss_cache_*` keys.

## Key Files
| File | Purpose |
|------|---------|
| `js/supabase.js` | Raw fetch client, column whitelist, in-flight dedup, schema-drift retry |
| `js/cache.js` | Two-tier cache (memory + localStorage) with TTL |
| `js/data.js` | DataStore CRUD/mapping + `compressImage()` + non-destructive `seedData()` + `NepaliDate` + `ANNUAL_PLAN` + `BS_HOLIDAYS` + `galleryData` |
| `js/bs_calendar.js` | General BS 1975–2099 conversion (`adToBs`/`bsToAd`) + BS date input decoration |
| `js/main.js` | Renders public site (`App` object, lazy sections, interactive School Calendar, activities board, CMS text/settings hydration, escaped dynamic fields) |
| `js/admin.js` | Admin CMS CRUD (`Admin` object, full edit/delete flows, Homepage CMS, Section Titles, Student Works, admissions review) |
| `js/password_reset.js` | Shared Email OTP / magic-link password reset (`admin.html` + `Login_portal.html`) |
| `js/exam_helper.js` | Exam portal helpers (column map, cache, dedup) — loaded but unused |
| `css/style.css` | Public styles (OKLCH tokens, dark mode, Playfair Display + Noto Serif, 4 marquee strips) |
| `css/admin.css` | Admin dashboard styles |
| `Login_portal.html` | Exam portal + Account/Alumni/Backup modules (~9280 lines, inline `<script>`) |
| `sql/006_fee_management.sql` | Migration for fee tables, student_discounts, RLS policies |
| `sql/018_school_cms.sql` | `student_works` table + `site_settings.section_texts` column |

**Script load order (load-bearing):** `supabase.js → cache.js → data.js → [bs_calendar.js] → main.js` (or `admin.js → password_reset.js`). See `AGENTS.md` for per-page exceptions.

## SQL Migrations
Paste into Supabase SQL Editor in numeric order (not idempotent-guarded as a set):
| File | Purpose |
|------|---------|
| `sql/001_performance_indexes.sql` | Performance indexes |
| `sql/002_required_columns.sql` | Required column additions |
| `sql/004_assignments_notes_queries.sql` | Assignments, notes, queries |
| `sql/006_fee_management.sql` | Fee tables: `fee_categories`, `class_fees`, `student_fees`, `fee_collections`, `bill_sequence`, `student_discounts` + RLS policies |
| `sql/007_bs_date_columns.sql` | Six `*_bs` date columns |
| `sql/008_alumni.sql` | `alumni_students`, `alumni_teachers` |
| `sql/009_exam_documents.sql` | `exam_documents` table + storage bucket & RLS for exported ledgers/gradesheets |
| `sql/010_school_documents.sql` | Backup bucket + document metadata |
| `sql/011_subject_credit_hours.sql` | `subjects.credit_hour` |
| `sql/012_multi_category_discounts.sql` | Drops `UNIQUE(student_id, academic_year)` on `student_discounts` |
| `sql/013_discount_months.sql` | `student_discounts.discount_months` |
| `sql/014_admin_credentials.sql` | `site_settings` + admin credentials |
| `sql/015_testimonials_table.sql` | Testimonials |
| `sql/016_password_reset.sql` | Recovery emails |
| `sql/017_emailjs_password_reset.sql` | EmailJS OTP RPCs (`YOUR_*` placeholders; live keys in gitignored `sql/local_emailjs_config.sql`) |
| `sql/018_school_cms.sql` | `student_works` table + `site_settings.section_texts` JSONB (homepage CMS) |
| `sql/019_cms_tables.sql` | Idempotent CMS migration: missing CMS tables/columns + RLS for admin/public CMS CRUD (run in Supabase SQL Editor) |

`sql/007_gallery_storage.sql` is superseded (admin gallery storage only). Exact filenames for 007–016 are listed in `AGENTS.md` and `sql/`. `sql/019_cms_tables.sql` should be run for live CMS table/column/RLS compatibility.

## Exam Portal (`Login_portal.html`)
- Uses supabase-js v2 from CDN (different stack from public site), sharing the **same Supabase project**.
- Relational tables (`classes, subjects, teachers, students, exams, marks, images, assignments, notes`) are authoritative; `exam_portal_kv` caches `structure`/`auth`, `permissions`, `gradesheet-settings`.
- Own auth (username/password per student/teacher; student default = roll number, teacher default = username), credit-weighted GPA, gradesheet/class ledger export, alumni move (copy + delete), admin/staff/student backup uploads.
- Email OTP password reset shared with `admin.html` (`js/password_reset.js`), backed by `sql/017` RPCs.

## Annual Work Plan & Calendar (BS 2083)
- Source: `Details/Annual_Work_Plan_2083.xlsx` → `ANNUAL_PLAN` in `js/data.js`, plus the **SEE 2083 exam routine** from `Details/SEE 2083 Exam Schedule.pdf` (Falgun 27, 28, 30 and Chaitra 1–6, 8:00 AM - 11:00 AM, with general, Sanskrit/Vedavyashram, Madrasa and vocational subjects).
- Rendered by `App.renderSchoolCalendar()` / `buildMonthCalendar()` / `renderCalendarDayDetails()` / `renderCalendarMonthPrograms()` in `js/main.js`: click any date for that day's programs, exams, holidays and admin events, plus a monthly school programs list.
- Color-coded types (9): Holiday, Exam, Meeting, Competition/Event, Celebration, Sports, Tour, Admin, Regular.
- Month lengths (`BS_MONTH_DAYS`) verified against hamro patro; `BS_HOLIDAYS` overlays public holidays. `js/bs_calendar.js` supplies general BS 1975–2099 conversion.

## Design Tokens
- **Navy**: headers, nav, footer, structure
- **Teal**: primary interactive accent
- **Gold**: `btn-primary` and stars/focus rings
- Prefer OKLCH tokens from `:root` in `css/style.css`; `[data-theme="dark"]` redefines the same tokens
- Playfair Display (headings) + Noto Serif / Noto Sans Devanagari (body)

## Domain
`saraswatisecschool.edu.np` (`CNAME`, canonical + absolute `og:image`/`twitter:image` tags in page `<head>`s, `robots.txt`, `sitemap.xml`, Google Search Console verification in `index.html`).
