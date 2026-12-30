# PlumAge

A personal perimenopause symptom tracker, built as an installable Progressive Web App (PWA).
One person logs how they feel each day (symptoms and feelings rated on a 1–6 scale, bleeding, notes) and looks back over a
calendar and trend charts, for example to bring to a doctor.

## Working agreement: terminal commands

- Before running any terminal command, explain in one plain-English sentence what it does and why.
- Clearly flag any command that:
  - touches files outside this project folder,
  - deletes files,
  - needs admin access (e.g. `sudo`), or
  - uses the internet.

## Hard constraints

- **Plain HTML, CSS and JavaScript.** No framework, no build step, no bundler, no npm. ES modules
  (`<script type="module">`) loaded straight by the browser.
- **No backend. All data stays on the device**, in IndexedDB. No analytics, no third-party
  requests, no CDNs, no web fonts. The app makes zero network requests beyond its own files and one
  specific exception: a single anonymous install-count pixel sent once per device via `COUNTER_URL`
  (`js/config.js`) to GoatCounter, only after the user passes the welcome privacy screen and only if
  they did not opt out (no cookie, no IP stored, no page path beyond the event name `install`).
  No other outbound requests, ever.
  (User-tapped navigations — findahelpline.com, the "Send feedback" Google Form, Ko-fi — are links the
  person chooses, not requests the app makes.)
- **No third-party scripts or widgets ever.** External links are allowed only as navigations the person
  explicitly taps — a plain `<a href="…" target="_blank" rel="noopener noreferrer">` or the Ko-fi dialog
  pattern. The only allowed programmatic outbound request is the GoatCounter install pixel described above;
  never add any other snippets, pixels, tracking tags, or scripts from an external domain.
  `KOFI_URL` and `COUNTER_URL` in `js/config.js` are the only places external addresses live; any new
  external address belongs in a similarly named constant.
- **Strict Content Security Policy** (a `<meta http-equiv>` first in the head of index.html, style.html and every test
  page): `default-src 'none'`; scripts, styles, images, fonts, manifest, worker and `connect-src` from `'self'` only;
  no frames, objects, `base-uri` or form posts. So: **no inline `<script>`, `<style>`, `style="…"` or `on…=` attributes**
  (put code in a .js file, rules in a stylesheet), no `eval`, no `data:` images. Set styles from JS through the CSSOM
  (`el.style.x = …`, `style.setProperty`, the `h()` helpers' `style` key, which uses `cssText`), never
  `setAttribute('style', …)`; runtime stylesheets use a constructed `CSSStyleSheet` in `document.adoptedStyleSheets`
  (the Doctor summary's print footer does). Links the person taps (the Google Form, findahelpline.com) are navigations
  and still open. `frame-ancestors` can't be set from a meta tag, and GitHub Pages doesn't allow headers.
- **Fully offline.** The service worker precaches the app shell. Every new file the app needs must be
  added to `SHELL` in `sw.js`, and **`VERSION` in `sw.js` must be bumped on every change to a
  cached file**, or installed copies keep serving the old one.
  **Updates:** a new version installs in the background and *waits* (no `skipWaiting` on install). `js/app.js` then
  shows a small banner above every screen, "A new version of PlumAge is ready.", with **Refresh** (saves anything
  pending via `flushSaves()`, posts `SKIP_WAITING`, reloads once the new version takes over) and **Not now** (hidden
  for the rest of the visit, sessionStorage). Untouched, the new version starts the next time PlumAge is fully closed.
  The first install shows no banner. **PlumAge asks for update checks itself** (`reg.update()`): on every start,
  whenever it comes back into view (visibilitychange, pageshow, focus) or online, and every 30 minutes while open,
  at most once a minute (`UPDATE_CHECK_GAP`), and offers an already-waiting version each time. iPhones only check on
  their own about once a day and may not tell the page, so never rely on the browser's own checks (that left an
  iPhone stuck on 1.2.2). Settings has **Check for updates** under the version line: "Checking…", "You're up to
  date.", "Downloading the new version…", or "A new version is ready." with its own Refresh (even after "Not now");
  "Couldn't check. Are you online?" offline. Avoid JS newer than iOS 15.4 (e.g. regex lookbehind `(?<=…)`). Never lose typed text to
  an update reload: save as you go, and flush before reloading.
- **Releases:** `RELEASE` in `js/config.js` (`{ version, date }`) is the one place the app version lives; Settings
  shows it at the bottom ("Version 1.0.0 · Released December 3, 2026"). **Bump it with every release** (semver:
  patch for fixes, minor for features; `date` = release day, YYYY-MM-DD), together with `VERSION` in sw.js.
- **Never lose user data in an update.** Every change that affects stored data (entry fields, list items, settings,
  the IndexedDB schema) must ship with a migration that preserves existing user entries: config changes in
  `MIGRATIONS` (`js/config.js`), schema changes as a new `onupgradeneeded` case (`js/db.js`). Rename and convert in
  place; never drop, clear or reset user data, and never rely on people reinstalling or restoring a backup.
  (Config update v4 cleared old 0–10 test ratings before there were real users. That was a one-off; never again.)
- **Link previews:** the static `<title>` is "PlumAge: a private perimenopause symptom tracker"; Open Graph and Twitter
  tags in index.html use absolute URLs on the permanent address (og-image.png). Screens set `document.title` to
  "PlumAge · <screen>" (About is "PlumAge · About"); "Why PlumAge" is only the About page's heading, never a title.
  The bare address opens the welcome (first visit) or Today, never About.
- Use relative paths everywhere (`./`, `css/…`) so the app works from any sub-path (e.g. GitHub Pages).
- **The public address https://indoubidably.github.io/plumage/ is permanent** (`APP_URL` in `js/config.js`).
  Never suggest renaming the repo, changing the base path, or moving domains: users' on-device data (IndexedDB,
  the offline cache, the installed app) is tied to this address, and a new one would start empty.
- Mobile-first CSS. Base styles target 320px+; breakpoints at `min-width: 768px` and `1024px`.

## Layout

```
og-image.png            Link-preview image (1200×630, logo in the middle 50% on --bg); not cached, not loaded by the app
index.html              App shell: welcome, four tab screens + Help, About, Notes and Doctor summary sub-pages, import dialogs (<section data-screen>), tab bar
style.html              Living style guide: colours, type, buttons, chips, cards. Review looks here first.
css/styleguide.css, js/styleguide.js  The style guide's own page styles and live samples (files, for the CSP)
css/style.css           The only stylesheet: tokens, components, app shell, breakpoints
js/app.js               Boot: first-run welcome, hash router (#today #calendar #trends #summary #notes #settings #help #about), SW registration
js/db.js                IndexedDB data layer (the only code that touches storage)
js/config.js            APP_URL (the public address), RELEASE (version + date), tracked lists (symptoms, feelings, impacts, meds, tags) and bleeding toggles
js/settings-screen.js   Settings screen UI
js/meds.js              Medication schedules (pure): Daily / Set days / As needed, AM/PM, summaries, dose-log tokens
js/support.js           Support card (self-harm rating) + crisis resources shared with Help
js/entry.js             Rating SCALE (1–6), daily entry shape, bleeding levels, isEmptyEntry (unknown vs recorded)
js/today-screen.js      Today: daily entry form for any date (#today or #today/YYYY-MM-DD), autosave
js/rating-bar.js        The rating bar: the one control for editing any 1–6 rating (slider semantics)
js/cycles.js            Cycle logic (pure): start detection, manual overrides, lengths, min/max/median
js/cycle-review.js      Cycle history: "These starts are only N days apart" prompt and the Review link (Calendar, Trends)
js/calendar-screen.js   Calendar: cycle summary, cycle-history bars, month view (#calendar or #calendar/YYYY-MM)
js/trends-screen.js     Trends: range picker, At a glance card, collapsible Details (patterns, lines, heatmap, compare, history, notes)
js/patterns.js          Cycle patterns (pure): before/after-period windows vs the rest of each cycle, by-cycle-day medians
js/notes-screen.js      Notes (#notes, from Calendar and Trends): search notes and tags, filter by tag, open a day
js/backup.js            Backup file (JSON) and spreadsheet (CSV) export, import validation + merge, backup reminder rule, share-or-download
js/data-screen.js       Settings › Your data: storage protection, last backup, Export and Import cards (dialogs)
js/today-banners.js     Gentle banners: update ready and install (above every screen), backup reminder (Today)
js/install.js           Installed? platform (iOS / Android / desktop), install steps for this device, beforeinstallprompt
js/qr.js                QR code generator (byte mode, level M, versions 1–10, up to 213 bytes); no library
js/welcome.js           Welcome screens (first run; again from Help)
js/feedback.js          "Send feedback": note dialog, then the Google Form in a new tab with the version pre-filled
js/summary-screen.js    Doctor summary (#summary, from Trends): setup form, HTML preview, Share / Download PDF / Print
js/summary-data.js      Doctor summary model (pure): ranges, overview, heatmap, cycles, by-cycle-day, meds, notes, text
js/summary-draw.js      Doctor summary charts, drawn through one painter API for both SVG (preview) and PDF
js/summary-pdf.js       Doctor summary PDF layout (US Letter, page breaks, footer on every page)
js/pdf.js               Tiny PDF writer: standard fonts (WinAnsi), text, shapes, JPEG; no library
js/pdf-fonts.js         Character widths of Helvetica / Times (generated once; matches Adobe metrics)
sw.js                   Service worker (cache-first app shell)
manifest.webmanifest    PWA manifest, name "PlumAge"
icons/                  App icons generated from icon.png (any + maskable), favicon, apple-touch-icon
img/logo-800.png        Web-sized wordmark generated from logo.png
logo.png, icon.png      Original brand artwork (sources; not loaded by the app)
tests/db.html           Data-layer tests; open in a browser (uses a throwaway "plumage-test" DB)
tests/cycles.html       Cycle logic tests (pure functions, no storage)
tests/trends.html       Trends calculations: ranges, medians, default symptoms, change words, by-cycle availability, glance rows, cycle patterns
tests/backup.html       Backup/CSV/merge/validation/reminder rules, notes search, a real backup round trip (throwaway DB)
tests/summary.html      Doctor summary model and PDF structure (pages, footer, xref, encoding)
tests/config.html       Settings-list, migration, symptom library and support-card rule tests (same throwaway DB)
                        Each test page's code is in tests/<name>.js beside it, styles in tests/tests.css (CSP)
```

## Rating scale (use this everywhere)

**Every rating in PlumAge uses one 1–6 clinical severity scale**, defined once as `SCALE` in `js/entry.js`:

| 1 | 2 | 3 | 4 | 5 | 6 |
|---|---|---|---|---|---|
| Not at all | Minimal | Mild | Moderate | Severe | Extreme |

- It applies to body symptoms, feelings, cramp pain and anything rated in future (charts, summaries, exports).
  Always import `SCALE` / `isRating` / `scaleLabel`; never hard-code numbers or labels, and never reintroduce 0–10.
- **There is no 0.** "Unrated" is the absence of a value and is never the same as 1 (Not at all).
  Charts and tables show unrated days as gaps or blanks, never as 1. Axes run 1–6, labelled with the words.
- Short labels (None, Min, Mild, Mod, Sev, Ext) exist in `SCALE` for very tight spaces such as table headers; the
  rating bar always shows the full label. Screen readers always get the full label.
- Ratings stored before the switch were on 0–10. Config update v4 deleted them all (test data only), so any stored
  rating is 1–6. Treat anything else as unrated (`isRating`).

## Data model (`js/db.js`)

Database `plumage`, version 1:

- `entries`, keyPath `date`: **one record per calendar day**, key `"YYYY-MM-DD"` in *local* time.
  `{ date, createdAt, updatedAt, ...fields }`. Use `toDateKey()`, never `toISOString()` (that is UTC and shifts days).
  - Fields (see `js/entry.js`): `ratings` `{ [itemId]: 1–6 }` (body + feelings), `bleeding`
    (`none|spotting|light|medium|heavy`), `bleedingDetails` `{ clots?, flooding?, crampPain? }`, `impacts`,
    `tags` (arrays of item ids, in list order), `meds` (one token per logged dose, in list order then AM, PM:
    `"<id>@am"`, `"<id>@pm"`, or a bare `"<id>"` for an as-needed one; see `js/meds.js`), `note` (string), `cycleStart` (`true`/`false`: a manual override of
    cycle-start detection; absent = automatic. Stored only when it differs from auto-detection; counts as recorded data),
    `cycleStartConfirmed` (the earlier start's date, once the person said "Yes" to two hand-marked starts close together).
  - **Unknown is not none.** A day with no entry, or a missing field/key, means "not recorded". Rating 1 (Not at all)
    and bleeding `'none'` are real answers. Viewing a day never creates an entry; an entry whose data is all cleared is
    deleted (`isEmptyEntry`). Calendar and Trends must show unknown days as gaps, never as 1 or zero.
  - `supportCard`: `'shown' | 'dismissed'`, the support-card state for that day (see below).
- `settings`, keyPath `key`: `{ key, value }`. Current keys:
  - `summaryProfile`: `{ name, dob }` for the Doctor summary, only while "Remember on this device" is on (never "Prepared for").
  - `onboardedAt`: ISO time the first-run welcome was finished or skipped. `installBannerDismissedAt`: "Not now" on the install banner (device-only).
  - `lastBackupAt`: ISO time of the last backup file saved or shared (a restored backup counts). `backupReminderSnoozedUntil`:
    "Not now" on Today's reminder. Both describe the device, so they are never put in a backup or merged (`DEVICE_ONLY`).
  - `list.body`, `list.feelings`, `list.impacts`, `list.meds`, `list.tags`: ordered arrays of
    `{ id, name, archived, support?, library? }`. Defaults are seeded on first read (`js/config.js`). **Items are never deleted, only
    archived, and `id` never changes**, so daily entries must store item *ids*, not names.
    `support: true` marks the feelings item that triggers the support card ("Thoughts of self-harm"); it follows the id through renames.
    `library: <key>` marks an item that came from the Symptom library (see below).
  - `todaySections`: which Today sections are open. `trendsSections`: which Trends Details sections are open
    (device-only, never in a backup). `todayGuideShown`: ISO time the first-use rating guide played.
  - `bleedingFields`: `{ clots, flooding, crampPain }`, which optional bleeding questions are on (all off by default).
  - `configVersion`: which one-time updates have run (2: new feelings; 3: five new body symptoms; 4: "Poor sleep" renamed
    "Trouble falling or staying asleep" (same id), four new body and four new feelings defaults, and all old 0–10
    ratings, cramp pain and support-card states cleared for the 1–6 scale; 5: "Don't know who I am" renamed "Loss of sense of self"
    (same id; only if still the old wording); 6: medication schedules: every saved medication became Daily, AM and each
    day's bare-id medication logs became AM doses, entry times untouched). To change saved data for existing users, add an entry to
    `MIGRATIONS` in `js/config.js`; each step's version is saved as it finishes. Read entries only after `ensureMigrated()`
    (Today does). **Rename in place (keep the id) rather than adding a new item**, so logged data stays attached.

**Symptom library** (`LIBRARY` in `js/config.js`): optional symptoms in groups, turned on and off with one tap in
Settings. A library item is an ordinary list item: turning it on adds it to its group's list (`body`, or `feelings`
for the Feelings group) with `library: <key>`, so it joins that category on Today like any other item. Turning it off
**archives** it (never deletes it), and turning it back on restores the same id. If the user already typed in an
item with the same name, it is linked, not duplicated. Archived library items are hidden from the lists' "Archived"
sections; the library is where they come back. Today should simply render the active items of each list in order.
In Settings each library group is a `<details>` section, collapsed by default, whose header shows how many of its items are on.

**Reordering Settings lists:** a ≡ grip handle at the left of each row is the only thing that starts a drag
(`touch-action: none` on the handle alone, so scrolling never moves items). Dragging lifts the row and the rows in between slide
aside, opening a gap where it will land. Holding it near the top or bottom edge scrolls the page gently, after a short pause and per second
(not per frame): `EDGE`, `EDGE_DELAY`, `SCROLL_MIN`/`SCROLL_MAX` in settings-screen.js. Keyboard: the handle is focusable; Space picks up, arrows (Home/End) move, Space drops, Escape (or
Tab away) cancels. Each row's Edit panel has Move up / Move down / Move to top / Move to bottom (the non-drag
alternative, WCAG 2.2 Dragging Movements); there are no arrows in the rows. Moves are announced in the card's status
line ("Hot flashes moved to position 3 of 14."). Saved with `moveItemTo` (archived items keep their slots).

**Medications & supplements** (`MedsCard`; no reminders, ever): each item has an optional dose (≤ 40 characters), a
schedule (Daily / Set days with Mon–Sun chips, at least one day / As needed) and, for Daily and Set days, AM, PM or
both (at least one). All are native radios/checkboxes in fieldsets with legends; errors ("Choose at least one day.",
"Choose AM, PM or both.") go to the status line and focus the field. Stored on the item: `{ dose?, schedule: 'daily' |
'days' | 'asNeeded', days?: ['mon', …], times?: ['am', 'pm'] }` (`cleanSchedule`, `updateMed`). The list is grouped under
h3 subheadings "Daily", "Set days", "As needed", each row with a summary ("50 mcg · AM and PM", "Mon, Wed, Fri · AM and
PM"; as-needed rows show only the dose). Drag, keyboard and Edit-menu moves stay **within the group** ("Magnesium moved to
position 1 of 2 in Daily."); `ListCard.groups()` / `activeIndex()` map that to the full list's order.

`js/config.js` owns the lists, library and bleeding toggles (add, rename, move, archive, restore, with
user-facing `ConfigError` messages); `js/settings-screen.js` renders the Settings screen from it.

API: `getEntry`, `saveEntry(date, fields)` (merge; `undefined` deletes a field), `deleteEntry`,
`getEntries(from, to)`, `countEntries`, `getSetting(key, fallback)`, `setSetting`, `deleteSetting`,
`getAllSettings`, `exportData`, `importData(data, {replace})`, `clearAllData`, `requestPersistence`.
Schema changes: bump `DB_VERSION` and add a new `case` to the `onupgradeneeded` switch; never edit an old case.

## Support card (safety-critical; keep these rules)

When a feelings item with `support: true` is rated **2 (Minimal) or higher** for a day (`SUPPORT_THRESHOLD`; 1 = Not at all), Today shows the support card
(`js/support.js`): "If you're having thoughts of hurting yourself, you don't have to handle it alone." with
Call 988 / Text 988 (Suicide & Crisis Lifeline, US), a link to findahelpline.com for other countries, and
"Consider telling your doctor."

- Calm: feather wash, ink text, outlined buttons. **No red or alarming colours, no `role="alert"`, never a modal,
  never blocks entry.**
- **Once per day:** first trigger sets `entry.supportCard = 'shown'`; it then stays for that date until dismissed;
  `'dismissed'` means it never returns for that date, however often the entry is edited.
- Today calls `syncSupportCard(container, date)` on load and after each Feelings save; the card sits just after the
  Feelings section. It won't re-render a card that's already showing.
- The same resources are permanently on the Help page (`#help`, "If you're struggling"), via `crisisResources()`.
  Keep the two in sync by always using that function.

## Today screen (daily entry)

- Order: Body, Feelings (each active list item, including Symptom-library items, rated on the 1–6 scale with the rating bar;
  each section starts with "Slide or tap a bar to rate. Tap Clear to undo."),
  support card slot, Bleeding (flow + the optional detail questions enabled in Settings, shown only when bleeding
  is recorded; cramp pain uses the same bar), Impacts (checkboxes), Medications & supplements (below), Note (free text),
  Tags (toggle chips), then "Mark all unrated as 1 (Not at all)".
- Archived items are hidden unless that day already has data for them (shown with "(archived)").
- **Medications:** only what's scheduled for the selected date, under h3 subheadings "AM" and "PM" (an item taken both times
  appears in both and is logged separately), then a collapsed `<details>` "As needed" group (count of logged ones in its
  summary). A dose already logged that day always shows, even if the schedule changed. Checkbox names include the time for
  screen readers ("HRT patch, PM"); dose shown beside the name. **Never imply anything was "missed"**: unchecked only means
  not logged; the section header counts what's logged ("3 logged"). "Nothing is scheduled for this day." when nothing is.
- "Clear" beside the name (or Delete/Backspace on the bar) goes back to unrated. Bleeding flow and yes/no answers are
  word chips; tap the selected one again, or Clear, to unset.
- First-use guide (once ever, setting `todayGuideShown`, after the welcome splash closes): the first unrated bar in an
  open section fills to 3 and back over about 2 seconds, visual only, with the caption "Slide or tap to rate how you
  felt." With reduced motion, the caption only.
- "Mark all unrated as 1 (Not at all)", at the bottom, is for quick logging on good days: it fills only active Body and
  Feelings items that have no rating, never overwrites one, and leaves cramp pain alone. It hides when nothing is unrated.
- Every change autosaves (patches via `saveEntry`, queued in order); the note saves after a short pause, on blur,
  on day change and when the app is hidden. A small "Saved" pill confirms.
- Sections are collapsible `<details>`; open/closed state persists in setting `todaySections`.
- Dates: ‹ / › buttons and a native date picker (max = today); past days live at `#today/YYYY-MM-DD`. The row is a
  three-column grid (`48px minmax(0, 1fr) 48px`, 44px under 360px) with one even gap; the date input is
  `width: 100%; min-width: 0; box-sizing: border-box; appearance: none` so iOS can't widen it. Under 360px the input's own
  text is hidden and a short form ("Thu, Dec 3", `#day-short`, aria-hidden) shows instead; the real input still covers
  the box (a tap opens the picker; screen readers read the field). On today, › stays visible but `aria-disabled`
  (focusable, muted, faint border) with the label "Next day. Can't log future days."; pressing it does nothing.

## Cycles (`js/cycles.js`; written for very irregular perimenopause cycles)

- **Auto start:** the first day of light, medium or heavy bleeding when neither of the 2 days before had
  light-or-heavier bleeding. Spotting never starts a cycle; spotting, `'none'` and days with no entry all count as
  no bleeding for cycle purposes.
- **Starts under 7 days apart** (`MIN_START_GAP`) are one cycle, keeping the earlier start, unless both were marked by
  hand. A hand-marked pair is kept, and Cycle history (Calendar and Trends) asks "These starts are only N days apart. Was the
  second one a new period?": "Yes" stores `cycleStartConfirmed`; "No, merge them" removes only the second start mark.
  Today uses the same rules (`findStarts`) and says when a day counts with an earlier start.
- **Cycles under 18 days** (`SHORT_CYCLE_DAYS`) get a small "Review" link to their start day in Today. Never changed automatically.
- **Manual override** from Today's Bleeding section: "Mark as period start" / "Not a new cycle" set `entry.cycleStart`
  (via `overrideFor`, so choosing what auto would say removes the override). Works on any day, even one with no
  bleeding recorded. Calendar recalculates from all entries every time it opens.
- A cycle runs from one start to the day before the next; length = days between starts. Lengths come only from
  the starts. There is no "uncertain" cycle and no "days not recorded" text about cycles, in the app or the Doctor summary.
- Calendar summary: days since the last start (hero number) and cycle day; the last 6 completed cycle lengths with
  **shortest, longest and median only**; a history bar chart of every completed cycle, oldest first, plum,
  with a text summary.
- **Never:** predict a next period, say "late" or "overdue", show a mean or average, or call any cycle abnormal,
  irregular or long. Gaps of 60+ days are shown plainly like any other cycle.

## Calendar screen

- Month view with ‹ / › (no months after this one) and "Today". Day cells ≥ 44px (the grid uses the gutters below
  480px). Unknown days stay plain; future days aren't buttons.
- Markers: bleeding circle (spotting: pale ring with a 3:1 hairline edge; light / medium / heavy fills, tokens
  `--bleed-*`), dot = any entry, note icon = has a note, coral flag = period start. A legend names each in words.
- Each day button's label reads like "December 2, medium bleeding, has a note, period start, today"; unknown days
  say "nothing recorded". `role="grid"` with a roving tab stop: arrows move by day/week, Home/End to the week's
  ends, PageUp/PageDown by month, Enter or tap opens `#today/YYYY-MM-DD`. Week starts on the locale's first day.
- **Log a period** (bulk bleeding entry): the button turns on selection mode (hint "Tap the first day, then the last
  day." + Cancel; Escape also cancels). Tap or Enter picks the first and last day (same day twice = 1 day); today or
  earlier, across months, at most 14 days (`MAX_LOG_DAYS`). The range is announced ("December 3 to December 7 selected,
  5 days") and cells get `aria-selected`. The "Log N days" panel has "Set all to" (spotting, light, medium, heavy) and
  one row per day (radio chips labelled "Tuesday, December 3, medium"). New days default to medium; days with bleeding
  already recorded are pre-filled and tagged "Already logged" (a changed one says "Was light"). Save writes only days
  whose value changed (only `bleeding`; other fields untouched), recalculates cycles at once and shows Undo for about
  8 seconds (it waits while focused). Undo restores each day exactly, deleting days that had no entry before.

## Trends screen (`js/trends-screen.js`)

Heading "Trends" (no eyebrow). A simple summary on top, collapsed details below.

- **Range:** This cycle (default: latest period start to today; reads "Last 30 days" and covers 30 days when no period
  started in the last 60), Last 3 cycles (start of the 3rd-last full cycle to today; with fewer, everything since the
  first start, with a note), 3 months (91 days), Custom (From/To, max today, ≤ 366 days). Every range ends on or before today.
  Each range has a "previous period of the same kind" for change labels: last cycle, the 3 full cycles before, or the
  same number of days just before.
- **At a glance** card (always visible): top 3 symptoms by typical level (median of rated days; ties as `defaultSelection`),
  each with "Typically <level name>", a plum sparkline (no axes, `aria-hidden`, gaps for unrated days) and "↓ Better" /
  "→ Same" / "↑ Worse" vs the previous period (same rules as the table; "—" if unrated there). Each row has a hidden
  sentence ("Fatigue, typically Moderate, better than last cycle."). Two tiles: "Day N / of this cycle" (or "N days /
  since your last period started" without a recent start) and "N days / last cycle length". One line with the clearest
  pattern ("Your clearest pattern: …"), or "Patterns will appear after you've logged at least two full cycles."
  Fewer than 5 logged days in the range: "Log a few more days and your summary will show up here." in place of the rows.
- **"Make a doctor summary"**: full-width plum button right under the card (`#summary`).
- **Details**: one card, a grouped list of sections, each header an `h3 > button[aria-expanded]` (≥ 44px) with a
  one-line description; panels are rendered when opened (and re-rendered on range change). Open ones are saved in
  `trendsSections`. Order: Cycle patterns, Symptom lines, Heatmap, Compared with last cycle, Cycle history, Notes and tags.
- **Cycle patterns** (`js/patterns.js`, last 6 full cycles): for each symptom and window (the 5 days before a period start,
  or the first 5 days after), compare the window's median with the rest of the same cycle (needs 2+ rated window days and
  3+ rated rest days). A whole level or more = seen in that cycle. Possible pattern: seen in 2+ cycles and ≥ 60% of
  those checked; Strong: 3+ cycles, ≥ 75%, never the opposite way. Statements ("Fatigue: higher in the 5 days before your
  period starts than in the rest of the cycle." + "Seen in 3 of 4 cycles.") come first, under the "Days before period" /
  "Days after period starts" toggle; then "By cycle day" (median per cycle day, 14 columns, plain table with the colour
  key); then "These are patterns in your own entries, not a diagnosis. They can be useful to bring to your doctor."
  Never predictions, never "abnormal".
- **Lines:** up to 4 symptoms (`MAX_SERIES`), chosen with toggle chips (only symptoms rated in the range are offered).
  Default: the 3 with the highest typical level (median). Each slot keeps its colour and dash style while others are
  toggled: plum solid, coral dashed, teal dotted, amber dash-dot (`--series-1..4`; dark mode uses lighter tints
  validated for colour-blind separation). Y axis 1–6 numbers with a text key of the six level names. Unrated days are
  gaps. Dots on every day only when days are ≥ 24px apart (otherwise they hide the dashes); isolated days always get one.
  Bleeding days (spotting or more) shaded `--trend-bleed`. Note days: coral dots along the top (real buttons, one tab
  stop, arrows between them) whose tip shows date, note and tags. Tap a point: tip with the date and each shown
  symptom's "N · Level". The plot is focusable; arrows read day by day into a live region. The legend under the chart
  is also the text summary ("Hot flashes · typically 4, Moderate, highest 6, Extreme on Nov 12. Rated on 9 of 30 days.").
- **Heatmap:** days across, all active symptoms (plus archived ones with data) down in Body/Feelings groups, a bleeding
  row on top (marker size by flow). Cells use `--bar-1..6` with the number inside (`--heat-ink` on 1–3, cream on 4–6);
  unrated cells are empty with a faint outline. Names are sticky; the table scrolls sideways and opens on the latest
  days. The key (six levels, Not rated, four bleeding markers) is always directly above. Cells are 32px wide (above the
  24px WCAG minimum; 44px-wide cells would make two weeks unreadable on a phone) and 44px tall; arrows move, Enter or
  tap shows the day with an "Open this day" link.
- **Compared with last cycle:** a real table. Typical = median of rated days, shown as number + level name (a .5 median reads
  "Mild to Moderate"). Change: "↑ Worse", "↓ Better", "→ Same" (higher is always more severe), "—" if one side is
  unrated. By cycle (default when available): last completed cycle vs the current one ("Last cycle (N days)",
  "This cycle (day N so far)"); needs 2+ cycle starts with the latest within 60 days, otherwise By time with
  "Not enough recent cycles to compare. Showing by time instead." By time: the range vs the same length before it,
  with the exact dates underneath.
- **Cycle history:** shortest / longest / median of the last 6 full cycles, then a table newest first: Started, Length
  ("Day N so far" for the current one; "Review" under 18 days), Period days (light or heavier). Below: "Cycle length counts from one period start to the next."
- **Notes and tags:** days in the range with a note or tags, newest first, each a link to that day; "Search all notes" (`#notes`).

## Doctor summary (`#summary`, from the "Make a doctor summary" button on Trends)

- **Setup:** optional "Your name", "Date of birth", "Prepared for" (visible labels; placeholder "Dr. Lee, Women's Health
  Clinic"). "Remember on this device" saves name + DOB (setting `summaryProfile`); unchecking deletes it. "Prepared for"
  is never saved. Range: Last cycle / Last 3 cycles (from the start of the last 1 or 3 *full* cycles through today, so the
  newest days are included; unavailable with a reason if too few starts), Last 4 weeks (28 days), 3 months (91),
  6 months (182), Custom (≤ 366 days). Include: overview, charts, bleeding and cycles, medications (on); by-cycle-day
  table, notes (off), with "Notes can be personal. Only include them if you want your doctor to see them."
- **One model, two outputs:** `buildSummary()` (summary-data.js) feeds the HTML preview (also what Print prints) and the
  PDF (summary-pdf.js). Charts are drawn once in summary-draw.js through a painter (SvgPainter / PdfDoc / NullPainter).
- **Report:** header ("Symptom summary"; Name / Date of birth / Prepared for only if filled; Prepared on, Covers, Days
  logged, the scale line); Symptom overview (median, highest, days present = rated 2+, highest typical first, never-rated
  left out); Charts (heatmap by day up to 49 days, by week beyond, numbers in every cell, key; line chart of the top 3,
  solid / dashed / dotted, with sentence legends); Bleeding and cycles (strip with bar height by flow and coral period-start
  marks, starts, cycle lengths, longest stretch without light-or-heavier bleeding, no predictions); By cycle day (one table
  per cycle overlapping the range, true cycle-day numbers, bleeding row on top, split evenly at 35 columns); Medications
  (name and dose, schedule, days logged, "AM 12 · PM 10" days, date runs; never "missed" or a percentage); Notes (date, text, tags). Footer on every page: name, "Prepared on …", "Page N of M",
  "Created with PlumAge, a personal tracking tool. Not a diagnosis."
- **PDF:** US Letter, written by js/pdf.js with the standard fonts (no embedding), so ~40–80 KB with text selectable.
  Standard fonts only cover Western European characters: anything else becomes "?", and the screen warns first
  (`canEncode`). Print sizes are in points (body 9.5pt, tables 8.5pt, smallest 7.5pt); screen rules (15px) apply to the
  preview, where charts are shown at 2x. File name: "PlumAge summary [name ]YYYY-MM-DD.pdf".
- **Output:** Share (where `navigator.canShare({ files })`) first shows "This creates a file you can send. Once sent,
  it's no longer only on your phone." (Continue / Cancel, a `<dialog>`), building the PDF meanwhile, then
  `navigator.share({ files })`. Download PDF and Print are always there (Download is primary when sharing isn't). Print
  uses the preview with print CSS; page footers there come from `@page` margin boxes (Chrome/Edge/Firefox; Safari prints
  without them; the PDF always has them).

## Notes (`#notes`, linked from Calendar and Trends' Notes and tags section)

- Every day with a note or tags, newest first: date, note (line breaks kept), tags; a tags-only day says "No note".
  Each row is a link to `#today/YYYY-MM-DD`. Back goes to whichever screen the link was on (Calendar or Trends).
- Search (visible label) matches note text and tag names, ignoring case and accents; every word must match; matches are
  `<mark>`ed. "Filter by tag" radio chips (All + tags in use). A live count ("1 of 3 days match.").

## Your data: backups, export, import (`js/backup.js`, `js/data-screen.js`)

- **Backup file (for restoring):** `PlumAge backup YYYY-MM-DD.json`: `{ app, kind: 'backup', format, schema, appVersion,
  exportedAt, scale, days: { count, from, to }, entries, settings }`. Everything: every entry (with cycle-start overrides),
  every setting and list (archived and library items too), `summaryProfile` if remembered. `appVersion` is the offline
  cache's name (sw.js `VERSION`). Bump `BACKUP_FORMAT` only for an incompatible change. Format 2 = medication schedules;
  a format 1 file is upgraded on import exactly like config update v6 (`upgradeFormat1`), and merges rewrite only the id
  part of a dose token.
- **Spreadsheet (for viewing):** `PlumAge data YYYY-MM-DD.csv`, one row per recorded day; Date, each symptom (Body then
  Feelings, archived ones only if rated), Bleeding, the bleeding detail questions that have answers, Impacts, Medications &
  supplements ("Magnesium (AM); Magnesium (PM); Ibuprofen"), Note, Tags. Names, never ids; unrated is blank; UTF-8 mark, CRLF; text starting with = + - @ gets a ' so
  spreadsheets don't run it.
- **Saving:** the share sheet where it accepts the file (`navigator.canShare({ files })`), otherwise a download. Both files
  are built when Settings opens (and after list changes) so a tap can share at once (Safari needs that). A shared or
  downloaded backup sets `lastBackupAt`; a cancelled share doesn't.
- **Import:** a file input labelled "Choose a backup file". `parseBackup` rejects anything that isn't a PlumAge backup
  (clear message), newer formats ("update first"), and damaged files (bad or duplicate dates): nothing is partly imported.
  A modal dialog shows the file, date made, range, day count and what else it holds, plus how many days are on the device,
  then **Merge** (a day only in the backup is added; a day in both keeps the more recently changed entry; device lists
  and settings win, missing list items are added and same-name items are matched, rewriting the backup's ids) or
  **Replace everything on this device** (asks again in a second dialog). After importing, the page reloads and shows
  what happened.
- **Reminder:** on Today, when there are 7+ recorded days and 30+ days since `lastBackupAt` (or since `onboardedAt`, if
  never): "It's been a while since your last backup. Your data lives only on this device." with "Back up now"
  (`#settings/backup`: scrolls to and focuses the Backup button) and "Not now" (hides it for 7 days). Calm feather card,
  no alert role.
- **Storage protection:** `saveEntry` asks for `navigator.storage.persist()` once per session after the first save (not at
  the splash). Settings shows "Protected from clean-up": Yes / Not yet (with a "Turn on protection" button) / Not
  available, with a short explanation of what it means.
- Dialogs are native `<dialog>` with `showModal()` (`.dialog`): focus starts on Cancel, Escape cancels, the backdrop uses
  `--backdrop`.

## Welcome, installing and Help

- **Welcome** (`js/welcome.js`, in `#splash`, a modal with the app `inert`): shown once (until `onboardedAt`), again from
  Help's "Show the welcome again" (last button "Done", focus returns). Four steps: what PlumAge is; your data stays on
  this device and why backups matter; logging a day (a still rating-bar picture at 3 · Mild); installing (steps for this
  device). "Step N of 4", Skip (not on the last), Back / Next, ← / →, Escape skips. Each step change focuses its heading.
  Slide-in only without reduced motion. The Today rating guide waits until it closes.
- **Install** (`js/install.js`): installed = `display-mode: standalone`/`fullscreen` or `navigator.standalone`. Platform
  from the user agent (iPadOS = Mac with touch). Only that platform's steps: iOS illustrated Safari › Share › Add to
  Home Screen ("has to be Safari"; a note if in another iOS browser); Android a real Install button from
  `beforeinstallprompt` (captured at start-up) with menu steps as the fallback; desktop "designed for phones" with the
  link, Copy link and a QR code (alt "QR code linking to PlumAge", caption "Point your phone's camera here to open
  PlumAge."), plus Install on this computer if the browser offers it. All three use **`APP_URL` in `js/config.js`** (the
  one place the public address lives), shown without "index.html"; never the current page's address, and nothing in
  the app hard-codes localhost. The QR is always dark modules on a light plate (`--brand-ink` on `--brand-white`). Illustrations are original line drawings,
  `role="img"` with an `aria-label`.
- **Install banner** above every screen (`#app-banners`, re-checked on each screen change) whenever PlumAge isn't running
  installed, on any device. "Show me how" opens `#install-dialog`; "Not now" hides it for 7 days
  (`installBannerDismissedAt`); never shown once installed. Today's backup reminder is separate (in Today).
- **Help** (`#help`, from Settings; `#help/install` and `#help/share` open those topics): "If you're struggling" first
  (`crisisResources()`), then `<details>` topics: Installing (+ Show the welcome again; when installed, the intro is
  hidden and the topic says only "PlumAge is installed on this device. Open it from your home screen any time, even
  offline."), Share PlumAge (every device, installed or not: `shareCard()` in install.js shows the public address from
  `APP_URL`, a Copy link button with a brief "Link copied" status, and the QR code captioned "Have someone point their
  phone's camera here to open PlumAge."; copy only, never a share sheet; Settings has a "Share PlumAge" row linking
  to `#help/share`), Logging a day and editing past days, Notes and tags (what tags are best for), The 1–6 scale (table
  from `SCALE`), Logging a period across several days, Unknown days, Cycle starts and overriding them, Trends and the
  heatmap, Doctor summary, Backups/export/new phone, Privacy; then a link to About and "Send feedback".
- **Send feedback** (`js/feedback.js`): a row on Help (with About), at the bottom of Settings (above the version line), and
  under Help in the rail from 1024px (any `[data-feedback]`). It first shows `#feedback-dialog`: "This opens a Google Form.
  Nothing from your entries is sent. Please don't include personal health details." with Cancel (focused) and Continue.
  Continue is a real `target="_blank"` link to `FEEDBACK_FORM` with `VERSION` replaced by `RELEASE.version`
  (URL-encoded, `feedbackUrl()`). Only the version is ever put in the link; never entries, settings or names. Plain, friendly words; keep them true to
  the rules above (no predictions, unknown is not none).

## Running locally

Service workers need `http://localhost` (not `file://`):

```sh
python3 -m http.server 8000
# app:         http://localhost:8000/
# style guide: http://localhost:8000/style.html
# db tests:    http://localhost:8000/tests/db.html
```

In DevTools > Application you can clear site data to see the first-run welcome again, and
toggle "Offline" to check offline behaviour.

## Design direction (applies to every screen)

**Calm, grown-up and warm. Never cutesy, never clinical. The feel is a well-made field notebook.**

- **Brand:** `logo.png` is the wordmark. It appears on the first welcome step and, from 1024px, at the top of the side rail.
  It has a white ground: in light mode it uses `mix-blend-mode: multiply`; in dark mode it sits on a warm-white "plate".
- **Type:** headings use a system serif to echo the wordmark:
  `"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`, regular weight.
  Body text uses the system sans stack. No web fonts (they would break offline use).
  Scale: 15 / 17 (body) / 19 / 20 / 24 / 30 / 38px. **Nothing smaller than 15px.**
- **Colour:** only use the CSS variables in `css/style.css`, never raw hex values in rules.
  - background warm white `#FFFBF8` (`--bg`), text deep ink `#2A1E24` (`--ink`)
  - primary plum `#5B1F4A` (`--plum`): buttons, headers, main chart lines
  - accent coral `#D96F6A` (`--coral`): marks, indicators, focus ring. It is only 3.2:1 on the
    background, so **never use it for text**; use `--coral-text` when coral words are needed.
  - feather pink `#F2C9C4` (`--feather`, `--feather-soft`): **backgrounds and highlights only, never text**.
  - Mostly white and ink; plum and coral are accents.
- **Dark mode** via `prefers-color-scheme`: deep plum-black backgrounds (`#1A1218` / `#241A21`), same accents.
  Plum text lightens to `--heading` (#EBC3DD); plum-filled buttons and chips get a lighter edge so they read as shapes.
  Dark tokens are declared both in the media query and under `:root[data-theme="dark"]`, so a forced theme wins either way.
- **Shape and space:** generous white space; corners 10–12px (`--radius-sm`, `--radius`);
  hairline borders by default, soft shadows only where something should lift (`.card-raised`).
- **Accessibility:** tap targets at least 44×44px (`--tap`); WCAG AA contrast (checked: ink 15.6:1,
  ink-muted 7.6:1, plum 11.7:1, coral-text 5.8:1 in light mode; all ≥ 8:1 in dark mode); visible coral focus ring;
  moving between screens focuses the screen heading; respects `prefers-reduced-motion`.
- **Every 1–6 rating is edited with the rating bar** (`js/rating-bar.js`, `ratingBar()`), never chips, native range
  inputs or anything else. Today and any future screen that edits ratings use the same component.
  - A 48px pill: pale track `--bar-track`; the fill grows from the left to the level and steps light to dark
    (`--bar-1` … `--bar-6`: #F2C9C4, #ECB3AA, #D96F6A, #B54A57, #86304F, #5B1F4A); faint notches mark the six steps.
  - Rated: "4 · Moderate" in the bar and a grip at the end of the fill; the label rolls like a ticker (slight spring) when
    the level changes. Unrated: a 32px grip with an arrow inside it at the left edge, and "Rate". Number and label are always
    shown, so colour is never the only cue.
  - Contrast: labels for levels 1–3 sit on the track just past the grip in `--bar-ink` (#3D1235, 12.6:1); levels 4–6
    sit inside the fill before the grip in `--bar-cream` (5.0 / 8.0 / 11.7:1). Plum or cream text directly on the
    level 3 coral would fail AA (3.7 / 3.2:1), so never put a label there. Dark mode swaps only the track.
  - Tap anywhere to set a level (always works on its own, for limited dexterity); horizontal drag changes it;
    vertical swipes scroll (`touch-action: pan-y`). `navigator.vibrate` per step where supported.
  - `role="slider"`, labelled by the item name, `aria-valuemin` 1 / `aria-valuemax` 6, `aria-valuenow` and
    `aria-valuetext` ("4, Moderate"; "not rated" with no valuenow when empty). Arrows step, Home/End = 1/6,
    Delete/Backspace clear. Coral focus ring. A "Clear" link (44px) beside the name once rated.
  - Reduced motion: no ticker roll, no fill animation, no first-use animation.
- **Navigation:** bottom tab bar (Today, Calendar, Trends, Settings) on phone and tablet; it becomes a left rail at 1024px+.
  **Help on every screen:** below 1024px a 44px ? button (`.help-btn`, labelled "Help") at the top right of every screen but
  Help, added by `addHelpButtons()` after each heading (reading order); from 1024px a "Help" item with a ? icon pinned to
  the foot of the rail (`.rail-foot`, hairline above). Settings keeps its Help link.
- **Long-form reading** (e.g. the About page, "Why PlumAge", `#about`, linked from Settings and Help) uses `.prose`:
  serif title, 18px sans body, line height 1.75, column width tuned to about 60–65 characters per line.
  The About copy is the owner's own text: keep it word for word, with its paragraph breaks.
- Section labels use `.eyebrow` (small caps-style running heads) for the notebook feel.
- New components go into `style.html` first so the look can be reviewed before it's used in screens.
