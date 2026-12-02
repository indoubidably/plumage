# PlumAge

A personal perimenopause symptom tracker, built as an installable Progressive Web App (PWA).
One person logs how they feel each day (symptoms rated 0–10, sleep, mood, notes) and looks back over a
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
  requests, no CDNs, no web fonts. The app must make zero network requests beyond its own files.
  (The one exception is a user-tapped link out, such as findahelpline.com on the support card and Help page.
  That's a navigation the person chooses, not a request the app makes.)
- **Fully offline.** The service worker precaches the app shell. Every new file the app needs must be
  added to `SHELL` in `sw.js`, and **`VERSION` in `sw.js` must be bumped on every change to a
  cached file**, or installed copies keep serving the old one.
  When a new version takes over, `js/app.js` reloads the page once automatically (`controllerchange`), so one
  open is enough to see an update. It also re-checks for updates when the app comes back into view. Once the
  Today check-in exists, make sure nothing typed is lost to that reload (save as you go, as Settings does).
- Use relative paths everywhere (`./`, `css/…`) so the app works from any sub-path (e.g. GitHub Pages).
- Mobile-first CSS. Base styles target 320px+; breakpoints at `min-width: 768px` and `1024px`
  (plus small chip-layout steps at 360px and 620px, see below).

## Layout

```
index.html              App shell: splash, four tab screens + Help and About sub-pages (<section data-screen>), tab bar
style.html              Living style guide: colours, type, buttons, chips, cards. Review looks here first.
css/style.css           The only stylesheet: tokens, components, app shell, breakpoints
js/app.js               Boot: first-run splash, hash router (#today #calendar #trends #settings #help #about), SW registration
js/db.js                IndexedDB data layer (the only code that touches storage)
js/config.js            Tracked lists (symptoms, feelings, impacts, meds, tags) and bleeding toggles
js/settings-screen.js   Settings screen UI
js/support.js           Support card (self-harm rating) + crisis resources shared with Help
js/entry.js             Daily entry shape, bleeding levels, isEmptyEntry (unknown vs recorded)
js/today-screen.js      Today: daily entry form for any date (#today or #today/YYYY-MM-DD), autosave
sw.js                   Service worker (cache-first app shell)
manifest.webmanifest    PWA manifest, name "PlumAge"
icons/                  App icons generated from icon.png (any + maskable), favicon, apple-touch-icon
img/logo-800.png        Web-sized wordmark generated from logo.png
logo.png, icon.png      Original brand artwork (sources; not loaded by the app)
tests/db.html           Data-layer tests; open in a browser (uses a throwaway "plumage-test" DB)
tests/config.html       Settings-list, migration, symptom library and support-card rule tests (same throwaway DB)
```

## Data model (`js/db.js`)

Database `plumage`, version 1:

- `entries`, keyPath `date`: **one record per calendar day**, key `"YYYY-MM-DD"` in *local* time.
  `{ date, createdAt, updatedAt, ...fields }`. Use `toDateKey()`, never `toISOString()` (that is UTC and shifts days).
  - Fields (see `js/entry.js`): `ratings` `{ [itemId]: 0–10 }` (body + feelings), `bleeding`
    (`none|spotting|light|medium|heavy`), `bleedingDetails` `{ clots?, flooding?, crampPain? }`, `impacts`, `meds`,
    `tags` (arrays of item ids, in list order), `note` (string).
  - **Unknown is not none.** A day with no entry, or a missing field/key, means "not recorded". Rating 0 and
    bleeding `'none'` are real answers. Viewing a day never creates an entry; an entry whose data is all cleared is
    deleted (`isEmptyEntry`). Calendar and Trends must show unknown days as gaps, never as zero.
  - `supportCard`: `'shown' | 'dismissed'`, the support-card state for that day (see below).
- `settings`, keyPath `key`: `{ key, value }`. Current keys:
  - `onboardedAt`: ISO time the first-run splash was dismissed.
  - `list.body`, `list.feelings`, `list.impacts`, `list.meds`, `list.tags`: ordered arrays of
    `{ id, name, archived, support?, library? }`. Defaults are seeded on first read (`js/config.js`). **Items are never deleted, only
    archived, and `id` never changes**, so daily entries must store item *ids*, not names.
    `support: true` marks the feelings item that triggers the support card ("Thoughts of self-harm"); it follows the id through renames.
    `library: <key>` marks an item that came from the Symptom library (see below).
  - `bleedingFields`: `{ clots, flooding, crampPain }`, which optional bleeding questions are on (all off by default).
  - `configVersion`: which one-time list updates have run (2: new feelings; 3: five new body symptoms). To change saved lists for existing users, add an entry to
    `MIGRATIONS` in `js/config.js`. **Rename in place (keep the id) rather than adding a new item**, so logged data stays attached.

**Symptom library** (`LIBRARY` in `js/config.js`): optional symptoms in groups, turned on and off with one tap in
Settings. A library item is an ordinary list item: turning it on adds it to its group's list (`body`, or `feelings`
for the Feelings group) with `library: <key>`, so it joins that category on Today like any other item. Turning it off
**archives** it (never deletes it), and turning it back on restores the same id. If the user already typed in an
item with the same name, it is linked, not duplicated. Archived library items are hidden from the lists' "Archived"
sections; the library is where they come back. Today should simply render the active items of each list in order.
In Settings each library group is a `<details>` section, collapsed by default, whose header shows how many of its items are on.

`js/config.js` owns the lists, library and bleeding toggles (add, rename, move, archive, restore, with
user-facing `ConfigError` messages); `js/settings-screen.js` renders the Settings screen from it.

API: `getEntry`, `saveEntry(date, fields)` (merge; `undefined` deletes a field), `deleteEntry`,
`getEntries(from, to)`, `countEntries`, `getSetting(key, fallback)`, `setSetting`, `deleteSetting`,
`getAllSettings`, `exportData`, `importData(data, {replace})`, `clearAllData`, `requestPersistence`.
Schema changes: bump `DB_VERSION` and add a new `case` to the `onupgradeneeded` switch; never edit an old case.

## Support card (safety-critical; keep these rules)

When a feelings item with `support: true` is rated **1 or higher** for a day, Today shows the support card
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

- Order: Body, Feelings (each active list item, including Symptom-library items, rated 0–10 with number chips),
  support card slot, Bleeding (flow + the optional detail questions enabled in Settings, shown only when bleeding
  is recorded), Impacts and Medications & supplements (checkboxes), Note (free text), Tags (toggle chips).
- Archived items are hidden unless that day already has data for them (shown with "(archived)").
- A selected chip can be tapped again, or "Clear"ed, to go back to unrated. "Set unrated to 0" fills the rest of a
  rating section in one tap.
- Every change autosaves (patches via `saveEntry`, queued in order); the note saves after a short pause, on blur,
  on day change and when the app is hidden. A small "Saved" pill confirms.
- Sections are collapsible `<details>`; open/closed state persists in setting `todaySections`.
- Dates: ‹ / › buttons and a native date picker (max = today); past days live at `#today/YYYY-MM-DD`.

## Running locally

Service workers need `http://localhost` (not `file://`):

```sh
python3 -m http.server 8000
# app:         http://localhost:8000/
# style guide: http://localhost:8000/style.html
# db tests:    http://localhost:8000/tests/db.html
```

In DevTools > Application you can clear site data to see the first-run splash again, and
toggle "Offline" to check offline behaviour.

## Design direction (applies to every screen)

**Calm, grown-up and warm. Never cutesy, never clinical. The feel is a well-made field notebook.**

- **Brand:** `logo.png` is the wordmark. It appears on the first-run splash and, from 1024px, at the top of the side rail.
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
- **Rating inputs (0–10) are a row of tappable number chips, never sliders.** Use the `.rating` /
  `.chips` / `.chip` markup in `style.html` (native radio inputs underneath, which gives keyboard and screen-reader support for free).
  The grid has 4 columns below 360px, 6 (0–5 / 6–10) up to 620px, then 11, so each chip stays at least 44px wide.
- **Navigation:** bottom tab bar (Today, Calendar, Trends, Settings) on phone and tablet; it becomes a left rail at 1024px+.
- **Long-form reading** (e.g. the About page, "Why PlumAge", `#about`, linked from Settings and Help) uses `.prose`:
  serif title, 18px sans body, line height 1.75, column width tuned to about 60–65 characters per line.
  The About copy is the owner's own text: keep it word for word, with its paragraph breaks.
- Section labels use `.eyebrow` (small caps-style running heads) for the notebook feel.
- New components go into `style.html` first so the look can be reviewed before it's used in screens.
