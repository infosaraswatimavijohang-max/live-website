# Design System — Shree Saraswati Secondary School

## Colors (OKLCH tokens in `:root`)
- **Primary (navy)**: `oklch(0.29 0.045 260)` — deep, warm-leaning navy for headers, nav, footer, structure
- **Primary light**: `oklch(0.38 0.05 255)` — hover / section backgrounds
- **Accent (green-teal)**: `oklch(0.55 0.12 175)` — tropical teal from the hills, used for links, active states, highlights, submit buttons
- **Accent dark**: `oklch(0.42 0.10 170)` — deeper version for hover states
- **Accent ghost**: `oklch(0.55 0.12 175 / 0.06)` — subtle tint for active nav links and hint boxes
- **Gold (warm accent)**: `oklch(0.72 0.13 85)` — `.btn-primary`, gold rules, stars, focus rings
- **Gold soft**: `oklch(0.72 0.13 85 / 0.3)` — warm notice backgrounds
- **Background**: `oklch(0.97 0.008 80)` — warm off-white, tinted toward amber
- **Background alt**: `oklch(0.93 0.012 75)` — slightly deeper warm tone for card backgrounds
- **Surface (white)**: `oklch(0.99 0.003 80)` — near-white with a whisper of warmth
- **Text**: `oklch(0.25 0.02 260)` — near-black with navy tint
- **Text muted**: `oklch(0.45 0.02 255)`
- **Border**: `oklch(0.85 0.01 75)`

### Dark mode
`[data-theme="dark"]` on `<html>` (persisted in `sss_theme`, set by the inline theme script on every page) redefines **the same tokens** — navy lightens to `oklch(0.48 0.05 260)`, teal to `oklch(0.62 0.12 175)`, background to `oklch(0.11 0.015 260)`, surface to `oklch(0.17 0.02 260)`, text to `oklch(0.91 0.01 80)`, border to `oklch(0.25 0.025 260)`, and shadows deepen. New colors must work in both themes; avoid hardcoded light-only backgrounds.

## Typography
- **Headings**: Playfair Display (700 for major, 600 for minor) — `--font-display`
- **Body**: Noto Serif + Noto Sans Devanagari (400, 700 for bold), excellent Devanagari support — `--font-body`
- **Mono**: IBM Plex Mono / Courier New — `--font-mono`
- **Scale**: 0.875 / 1 / 1.25 / 1.563 / 1.953 / 2.441 (major third)
- **Body line length**: 65-70ch max
- **Hierarchy**: Weight + size contrast. No all-caps body text.

## Spacing & layout
- **Base unit**: 8px
- **Section padding**: `clamp(40px, 5vw, 64px)` vertical
- **Card padding**: 24-32px
- **Grid gaps**: 24-32px
- **Header height**: `--header-h` drives `html{scroll-padding-top}`, which makes single-page `#anchor` navigation land below the fixed header. Note: `--header-h` is declared **twice** in `:root` and in media queries (`72px`/`64px`/`56px` plus `env(safe-area-inset-top)`); the second declaration wins. `css/admin.css` `--admin-topbar` (73/65/61px) mirrors the wrapped admin top bar.

## Elevation
- **Shadow**: `0 2px 12px oklch(0 0 0 / 0.06)` (`--shadow`)
- **Shadow lg**: `0 8px 32px oklch(0 0 0 / 0.10)` (`--shadow-lg`)
- **Panel/card elevation**: `0 4px 28px oklch(0 0 0 / 0.07)` on calendar and activities panels

## Border radius
- **Default**: 6px (`--radius`)
- **Large**: 12px (`--radius-lg`)
- **Pill**: 999px

## Motion
- **Ease**: `--ease: cubic-bezier(0.22, 1, 0.36, 1)`, default transition `0.35s`
- **Hover lift**: `translateY(-4px)` (cards), `0.4s` image zoom in gallery
- **Scroll reveal**: `[data-reveal]` via `IntersectionObserver` (200px rootMargin); eager under `prefers-reduced-motion`
- **Reduced motion**: `@media(prefers-reduced-motion:reduce)` disables animation/transition durations and smooth scroll
- No bounce, no elastic

## Marquee strips (four)
The Gallery, Teachers, Staff and Testimonials sections use auto-scrolling marquee strips instead of static grids.
- Markup: an `overflow:hidden` wrapper containing a `width:fit-content` track whose HTML content is **emitted twice** (`cards + cards`) so `translateX(-50%)` loops seamlessly. Preserve doubling when changing card counts or markup.
- `.gallery-track`, `.teachers-track`, `.staff-track`: `@keyframes gmarquee`, `90s linear infinite`, paused by **CSS `:hover`**. Gallery/people cards: `flex: 0 0 260px` (200px below 480px, 165px below 360px), 128px round people photos, 4:3 gallery thumbnails, 16-20px gap. Gallery items open a lightbox on click.
- `.testimonials-track`: `@keyframes tmarquee`, `40s linear infinite` in a masked slider, paused by **JS `mouseenter`/`mouseleave`** — do not "fix" it to CSS-only. Testimonial cards are `flex: 0 0 420px`.

## Homepage components
- **Navigation**: single-page smooth scrolling (`html{scroll-behavior:smooth}`) to `#home`, `#about`, `#notices`, `#teachers`, `#calendar`, `#admission`, `#contact`; active link tracking and mobile drawer.
- **School Activities and Program** (`#notices` → `#activitiesBoard`): tabbed photo album cards (`.act-card`) plus student article/poem/story/drawing cards (`.act-work-card`) and a full-text reader modal (`.work-modal-card`, `#activityWorkModal`, Esc to close). Tab counts include both photos and works.
- **School Calendar 2083** (`#calendar` → `#schoolCalendar`): month selector, clickable BS day grid (`.sc-cell` with exam/holiday/meeting/event badges), sticky day-details panel (`.sc-detail`), and monthly programs list (`.sc-programs`). Color-coded categories: Holiday, Exam, Meeting, Competition/Event, Celebration, Sports, Tour, Admin, Regular.
- **Editable headings**: `st-*` IDs on homepage headings/subtitles are updated from `site_settings.section_texts` by `App.loadSectionTexts()`; section visibility comes from local-only `HOMEPAGE_VISIBILITY`.
- **Admin CMS controls**: admin forms use add/edit/delete/cancel flows with inline previews; program subjects support per-subject add/remove/visibility; admin list rendering escapes dynamic values.
