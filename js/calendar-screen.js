/* PlumAge — Calendar: cycle summary, cycle-length history and a month view. Read-only; tap a day to open it in Today. */
import { getEntries, getEntry, saveEntry, deleteEntry, toDateKey } from './db.js';
import { summarizeCycles, addDays, daysBetween } from './cycles.js';
import { isEmptyEntry } from './entry.js';

/* ---------- Helpers ---------- */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    // CSSOM, not setAttribute: the CSP (style-src 'self') blocks style attributes but allows el.style.
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null));
  return el;
}
function svg(path, cls) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.25',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: cls })) s.setAttribute(k, v);
  s.innerHTML = path;
  return s;
}
const FLAG = '<path d="M6 21V4"/><path d="M6 4h11l-2.5 4L17 12H6z" fill="currentColor"/>';
const NOTE = '<path d="M6 3h9l4 4v14H6z"/><path d="M9.5 12h6"/><path d="M9.5 16h6"/>';
const CHEV_L = '<path d="M15 6l-6 6 6 6"/>';
const CHEV_R = '<path d="M9 6l6 6-6 6"/>';
const $ = (sel) => document.querySelector(sel);

/** Bleeding levels as shown on the calendar: marker style + words (never colour alone). */
const BLEED_WORDS = { none: 'no bleeding', spotting: 'spotting', light: 'light bleeding', medium: 'medium bleeding', heavy: 'heavy bleeding' };
const LEGEND_BLEEDING = [
  { value: 'spotting', label: 'Spotting' }, { value: 'light', label: 'Light' },
  { value: 'medium', label: 'Medium' }, { value: 'heavy', label: 'Heavy' },
];

const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = (k, opts) => parseKey(k).toLocaleDateString(undefined, opts);
const monthKey = (k) => k.slice(0, 7);
const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
const fmtLen = (n) => (Number.isInteger(n) ? days(n) : `${n} days`); // a median can end in .5
function listJoin(items) {
  try { return new Intl.ListFormat(undefined, { type: 'conjunction' }).format(items); } catch { return items.join(', '); }
}

/** First day of the week from the locale (Monday = 1 … Sunday = 7); Sunday if unknown. */
function firstWeekday() {
  try {
    const loc = new Intl.Locale(navigator.language);
    const info = loc.getWeekInfo?.() ?? loc.weekInfo;
    return info?.firstDay ?? 7;
  } catch { return 7; }
}

/* ---------- State ---------- */
let month = null;       // "YYYY-MM" on screen
let focusKey = null;    // the day that holds the roving tabindex
let data = null;        // { byDate, startSource, summary, today }
let wired = false;

/* ---------- Summary ---------- */

function renderSummary() {
  const { summary } = data;
  const root = $('#cycle-summary');
  if (!summary.current) {
    root.replaceChildren(h('div', { class: 'card cycle-empty' },
      h('h2', { class: 'card-title', text: 'No period start yet' }),
      h('p', { class: 'muted' }, 'A period start is counted on the first day of light, medium or heavy bleeding after 2 or more days without. Record bleeding on ',
        h('a', { href: '#today', text: 'Today' }), ', or mark any day as a period start there.')));
    return;
  }
  const { current, recent, stats, cycles } = summary;
  const hero = h('div', { class: 'cycle-hero' },
    h('span', { class: 'eyebrow', id: 'cycle-hero-label', text: 'Since your last period started' }),
    h('p', { class: 'cycle-hero-figure', 'aria-describedby': 'cycle-hero-label' },
      h('span', { class: 'cycle-hero-number', text: String(current.daysSince) }),
      h('span', { class: 'cycle-hero-unit', text: current.daysSince === 1 ? ' day' : ' days' })),
    h('p', { class: 'muted cycle-hero-note' },
      current.daysSince === 0 ? 'Started today' : `Started ${fmt(current.start, { weekday: 'long', month: 'long', day: 'numeric' })}`,
      ` · cycle day ${current.cycleDay}`));

  const blocks = [hero];
  if (!recent.length) {
    blocks.push(h('p', { class: 'muted cycle-wait', text: 'Cycle lengths appear here once a second period start is recorded.' }));
  } else {
    const n = recent.length;
    const lengths = recent.map((c) => `${c.length}${c.uncertain ? ' (uncertain)' : ''}`);
    blocks.push(h('section', { class: 'cycle-recent', 'aria-labelledby': 'cycle-recent-title' },
      h('h2', { class: 'cycle-subtitle', id: 'cycle-recent-title', text: n === 1 ? 'Last cycle' : `Last ${n} cycles` }),
      h('dl', { class: 'cycle-stats' },
        stat('Shortest', fmtLen(stats.min)),
        stat('Longest', fmtLen(stats.max)),
        stat('Median', fmtLen(stats.median))),
      h('p', { class: 'small muted cycle-lengths', text: `Oldest first: ${listJoin(lengths)} days.` })));
    blocks.push(historyChart(cycles));
  }
  root.replaceChildren(...blocks);
}
const stat = (label, value) => h('div', { class: 'cycle-stat' }, h('dt', { text: label }), h('dd', { text: value }));

/** One horizontal bar per completed cycle, oldest first. Plain list + text summary for screen readers. */
function historyChart(cycles) {
  const max = Math.max(...cycles.map((c) => c.length));
  const uncertain = cycles.filter((c) => c.uncertain).length;
  const first = cycles[0].start;
  const lastEnd = cycles.at(-1).end;
  const summaryText = `${cycles.length === 1 ? '1 cycle' : `${cycles.length} cycles`}, ${fmt(first, { month: 'long', day: 'numeric', year: 'numeric' })} to ${fmt(lastEnd, { month: 'long', day: 'numeric', year: 'numeric' })}. `
    + `Shortest ${days(Math.min(...cycles.map((c) => c.length)))}, longest ${days(max)}.`
    + (uncertain ? ` ${uncertain === 1 ? '1 cycle has' : `${uncertain} cycles have`} days with nothing recorded, marked uncertain.` : '');
  const year = (k) => k.slice(0, 4);
  const multiYear = year(first) !== year(lastEnd);
  return h('figure', { class: 'cycle-chart' },
    h('h2', { class: 'cycle-subtitle', text: 'Cycle history' }),
    h('figcaption', { class: 'small muted', text: summaryText }),
    h('ol', { class: 'cycle-bars' }, cycles.map((c) => h('li', { class: `cycle-bar-row${c.uncertain ? ' is-uncertain' : ''}` },
      h('span', { class: 'cycle-bar-date' },
        h('span', { class: 'visually-hidden', text: 'Started ' }),
        fmt(c.start, multiYear ? { month: 'short', day: 'numeric', year: '2-digit' } : { month: 'short', day: 'numeric' })),
      h('span', { class: 'cycle-bar-track', 'aria-hidden': 'true' },
        h('span', { class: 'cycle-bar', style: `--w: ${(c.length / max) * 100}%` })),
      h('span', { class: 'cycle-bar-value' },
        h('span', { text: days(c.length) }),
        c.uncertain ? h('span', { class: 'cycle-bar-flag' },
          h('span', { class: 'visually-hidden', text: ', ' }), 'uncertain',
          h('span', { class: 'visually-hidden', text: ` (${days(c.unknownDays)} with nothing recorded)` })) : null)))));
}

/* ---------- Month grid ---------- */

function dayLabel(key) {
  const e = data.byDate.get(key);
  const parts = [fmt(key, { month: 'long', day: 'numeric' })];
  if (!e) parts.push('nothing recorded');
  else {
    if (e.bleeding) parts.push(BLEED_WORDS[e.bleeding]);
    if (typeof e.note === 'string' && e.note.trim()) parts.push('has a note');
    if (!e.bleeding && !(e.note && e.note.trim())) parts.push('recorded');
  }
  const src = data.startSource.get(key);
  if (src) parts.push(src === 'manual' ? 'period start, marked by you' : 'period start');
  if (key === data.today) parts.push('today');
  if (inSel(key)) parts.push('selected');
  return parts.join(', ');
}

function dayCell(key) {
  const e = data.byDate.get(key);
  const isFuture = key > data.today;
  const num = h('span', { class: 'cal-num', text: String(Number(key.slice(8))) });
  const mark = h('span', { class: 'cal-mark', 'data-bleeding': e?.bleeding || '' }, num);
  if (isFuture) {
    return h('div', { role: 'gridcell', class: 'cal-cell' }, h('span', { class: 'cal-day is-future' }, mark));
  }
  const hasNote = typeof e?.note === 'string' && e.note.trim() !== '';
  const r = range();
  const selCls = inSel(key) ? ` is-selected${key === r[0] ? ' is-sel-start' : ''}${key === r[1] ? ' is-sel-end' : ''}` : '';
  const btn = h('button', {
    type: 'button', class: `cal-day${key === data.today ? ' is-today' : ''}${e ? ' has-entry' : ''}${selCls}`,
    'data-date': key, 'aria-label': dayLabel(key), tabindex: key === focusKey ? '0' : '-1',
    'aria-current': key === data.today ? 'date' : null,
  },
  mark,
  e ? h('span', { class: 'cal-dot', 'aria-hidden': 'true' }) : null,
  hasNote ? svg(NOTE, 'cal-note') : null,
  data.startSource.has(key) ? svg(FLAG, 'cal-start') : null);
  return h('div', { role: 'gridcell', class: 'cal-cell', 'aria-selected': sel ? String(inSel(key)) : null }, btn);
}

function renderMonth({ focus = false } = {}) {
  const [y, m] = month.split('-').map(Number);
  const firstKey = `${month}-01`;
  const daysInMonth = new Date(y, m, 0).getDate();
  if (!focusKey || monthKey(focusKey) !== month) focusKey = monthKey(data.today) === month ? data.today : firstKey;

  $('#cal-title').textContent = parseKey(firstKey).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  $('#cal-next').disabled = month >= monthKey(data.today);

  // Week rows, starting on the locale's first weekday.
  const first = firstWeekday() % 7; // 0 = Sunday
  const lead = (parseKey(firstKey).getDay() - first + 7) % 7;
  const weekdays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(2024, 0, 7 + first + i); // 7 Jan 2024 was a Sunday
    return h('div', { role: 'columnheader', class: 'cal-weekday' },
      h('abbr', { title: d.toLocaleDateString(undefined, { weekday: 'long' }), text: d.toLocaleDateString(undefined, { weekday: 'short' }) }));
  });
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(h('div', { role: 'gridcell', class: 'cal-cell is-outside' }));
  for (let d = 0; d < daysInMonth; d++) cells.push(dayCell(addDays(firstKey, d)));
  while (cells.length % 7) cells.push(h('div', { role: 'gridcell', class: 'cal-cell is-outside' }));
  const rows = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(h('div', { role: 'row', class: 'cal-row' }, cells.slice(i, i + 7)));

  $('#cal-grid').classList.toggle('is-selecting', !!sel);
  $('#cal-grid').replaceChildren(h('div', { role: 'row', class: 'cal-row cal-head-row' }, weekdays), ...rows);
  if (focus) $(`#cal-grid [data-date="${focusKey}"]`)?.focus();

  const hash = month === monthKey(data.today) ? '#calendar' : `#calendar/${month}`;
  if (location.hash !== hash) history.replaceState(null, '', hash);
}

function moveTo(key, { focus = true } = {}) {
  if (key > data.today) key = data.today;
  focusKey = key;
  if (monthKey(key) !== month) month = monthKey(key);
  renderMonth({ focus });
}

function shiftMonth(delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  const next = toDateKey(d).slice(0, 7);
  if (next > monthKey(data.today)) return;
  month = next;
  focusKey = null;
  renderMonth();
}

function wire() {
  if (wired) return;
  wired = true;
  $('#cal-prev').addEventListener('click', () => shiftMonth(-1));
  $('#cal-next').addEventListener('click', () => shiftMonth(1));
  $('#cal-today').addEventListener('click', () => { month = monthKey(data.today); focusKey = data.today; renderMonth(); });
  const grid = $('#cal-grid');
  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('.cal-day[data-date]');
    if (!btn) return;
    if (sel) { pickDay(btn.dataset.date); return; }
    location.hash = btn.dataset.date === data.today ? '#today' : `#today/${btn.dataset.date}`;
  });
  grid.addEventListener('keydown', (e) => {
    const btn = e.target.closest('.cal-day[data-date]');
    if (!btn) return;
    const k = btn.dataset.date;
    if (e.key === 'Escape' && sel) { e.preventDefault(); stopSelecting(); return; }
    const dow = (parseKey(k).getDay() - firstWeekday() % 7 + 7) % 7;
    const moves = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -dow, End: 6 - dow,
    };
    let target;
    if (e.key in moves) target = addDays(k, moves[e.key]);
    else if (e.key === 'PageUp' || e.key === 'PageDown') {
      const d = parseKey(k);
      const t = new Date(d.getFullYear(), d.getMonth() + (e.key === 'PageUp' ? -1 : 1), 1);
      const dim = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();
      t.setDate(Math.min(d.getDate(), dim));
      target = toDateKey(t);
    } else return;
    e.preventDefault();
    moveTo(target);
  });
  $('#log-start').addEventListener('click', startSelecting);
  $('#log-cancel').addEventListener('click', () => stopSelecting());
  $('#cal-undo').addEventListener('click', doUndo);
  // Keep the roving tabindex on whichever day was focused last.
  grid.addEventListener('focusin', (e) => {
    const btn = e.target.closest('.cal-day[data-date]');
    if (!btn || btn.dataset.date === focusKey) return;
    grid.querySelector('.cal-day[tabindex="0"]')?.setAttribute('tabindex', '-1');
    btn.setAttribute('tabindex', '0');
    focusKey = btn.dataset.date;
  });
}

function renderLegend() {
  const root = $('#cal-legend');
  if (root.firstChild) return;
  const swatch = (bleeding) => h('span', { class: 'cal-mark cal-swatch', 'data-bleeding': bleeding, 'aria-hidden': 'true' });
  root.append(
    h('h2', { class: 'visually-hidden', text: 'Key' }),
    h('ul', { class: 'cal-legend-list' },
      LEGEND_BLEEDING.map((l) => h('li', {}, swatch(l.value), h('span', { text: l.label }))),
      h('li', {}, h('span', { class: 'cal-legend-icon' }, svg(FLAG, 'cal-start')), h('span', { text: 'Period start' })),
      h('li', {}, h('span', { class: 'cal-legend-icon' }, h('span', { class: 'cal-dot' })), h('span', { text: 'Something recorded' })),
      h('li', {}, h('span', { class: 'cal-legend-icon' }, svg(NOTE, 'cal-note')), h('span', { text: 'Note' })),
      h('li', {}, h('span', { class: 'cal-legend-icon cal-legend-plain', 'aria-hidden': 'true' }), h('span', { text: 'Plain: nothing recorded' }))));
}

/** Called by the router; `param` is an optional "YYYY-MM" from #calendar/<month>. */
export async function showCalendar(param) {
  wire();
  const today = toDateKey(new Date());
  if (/^\d{4}-\d{2}$/.test(param || '') && param <= monthKey(today)) month = param;
  else if (!month || month > monthKey(today)) month = monthKey(today);
  sel = null; // a half-finished selection doesn't survive leaving the screen
  closePanel();
  $('#log-start').hidden = false;
  $('#cal-select').hidden = true;
  await loadData();
  renderLegend();
}

/** Reads every entry and recalculates cycles, then redraws the summary and the month. */
async function loadData() {
  const today = toDateKey(new Date());
  const entries = await getEntries();
  const summary = summarizeCycles(entries, today);
  data = {
    today, summary,
    byDate: new Map(entries.map((e) => [e.date, e])),
    startSource: new Map(summary.starts.map((s) => [s.date, s.source])),
  };
  renderSummary();
  renderMonth();
}

/* ---------- Log a period: pick a range, set flow per day, save, undo ---------- */

const MAX_LOG_DAYS = 14;
const DEFAULT_FLOW = 'medium';
const FLOWS = [
  { value: 'spotting', label: 'Spotting' }, { value: 'light', label: 'Light' },
  { value: 'medium', label: 'Medium' }, { value: 'heavy', label: 'Heavy' },
];
const FLOW_WORDS = { none: 'no bleeding', spotting: 'spotting', light: 'light', medium: 'medium', heavy: 'heavy' };
let sel = null;    // { start, end } while choosing days (keys or null)
let undo = null;   // { changes: [{ date, before }], timer }

const longDay = (k) => fmt(k, { month: 'long', day: 'numeric' });
function range() {
  if (!sel?.start) return null;
  const end = sel.end || sel.start;
  return sel.start <= end ? [sel.start, end] : [end, sel.start];
}
function inSel(k) { const r = range(); return !!r && k >= r[0] && k <= r[1]; }
function announce(text) {
  const live = $('#cal-live');
  live.textContent = '';
  setTimeout(() => { live.textContent = text; }, 50); // re-announce even if the text repeats
}
const setHint = (text) => { $('#cal-select-hint').textContent = text; };

function startSelecting() {
  hideUndo();
  closePanel();
  sel = { start: null, end: null };
  $('#log-start').hidden = true;
  $('#cal-select').hidden = false;
  setHint('Tap the first day, then the last day.');
  announce('Choose days to log. Tap the first day, then the last day. With a keyboard, arrow keys move and Enter selects.');
  renderMonth({ focus: true });
}

function stopSelecting({ focus = true } = {}) {
  sel = null;
  closePanel();
  $('#log-start').hidden = false;
  $('#cal-select').hidden = true;
  renderMonth();
  if (focus) $('#log-start').focus();
}

function pickDay(key) {
  if (!sel.start || sel.end) { // first day (or starting again after a range)
    closePanel();
    sel = { start: key, end: null };
    setHint(`First day: ${longDay(key)}. Now tap the last day.`);
    announce(`First day ${longDay(key)}. Now choose the last day.`);
    renderMonth({ focus: true });
    return;
  }
  const [a, b] = sel.start <= key ? [sel.start, key] : [key, sel.start];
  const n = daysBetween(a, b) + 1;
  if (n > MAX_LOG_DAYS) {
    const msg = `That's ${n} days. You can log up to ${MAX_LOG_DAYS} at a time: choose a last day closer to ${longDay(sel.start)}.`;
    setHint(msg);
    announce(msg);
    return;
  }
  sel = { start: a, end: b };
  const msg = n === 1 ? `${longDay(a)} selected, 1 day.` : `${longDay(a)} to ${longDay(b)} selected, ${n} days.`;
  setHint(msg);
  announce(msg);
  renderMonth();
  openPanel(a, b);
}

function closePanel() { $('#log-panel').replaceChildren(); }

function openPanel(a, b) {
  const n = daysBetween(a, b) + 1;
  const rows = Array.from({ length: n }, (_, i) => {
    const date = addDays(a, i);
    const before = data.byDate.get(date)?.bleeding ?? null;
    return { date, before, logged: before != null, value: before ?? DEFAULT_FLOW };
  });
  const loggedCount = rows.filter((r) => r.logged).length;

  const setRow = (row, v) => {
    row.value = v;
    row.inputs.forEach((i) => { i.checked = i.value === v; });
    updateTag(row);
  };
  function updateTag(row) {
    row.li.classList.toggle('is-changed', row.logged && row.value !== row.before);
    if (!row.logged) { row.tag.textContent = ''; return; }
    row.tag.textContent = row.value === row.before
      ? `Already logged${row.before === 'none' ? ': no bleeding' : ''}`
      : `Was ${FLOW_WORDS[row.before]}`;
  }

  const list = h('ol', { class: 'log-days' }, rows.map((row) => {
    row.tag = h('span', { class: 'log-day-tag' });
    const long = fmt(row.date, { weekday: 'long', month: 'long', day: 'numeric' });
    row.inputs = FLOWS.map((f) => {
      const input = h('input', { type: 'radio', name: `log-${row.date}`, value: f.value, 'aria-label': `${long}, ${f.label.toLowerCase()}` });
      input.checked = row.value === f.value;
      input.addEventListener('change', () => { if (input.checked) { row.value = f.value; updateTag(row); } });
      return input;
    });
    row.li = h('li', { class: 'log-day-item' },
      h('fieldset', { class: 'log-day' },
        h('legend', { class: 'log-day-head' },
          h('span', { class: 'log-day-date', text: fmt(row.date, { weekday: 'short', month: 'short', day: 'numeric' }) }), row.tag),
        h('div', { class: 'log-flow' }, row.inputs.map((input, i) => h('label', { class: 'chip' }, input, h('span', { text: FLOWS[i].label }))))));
    updateTag(row);
    return row.li;
  }));

  const setAll = h('div', { class: 'log-all', role: 'group', 'aria-labelledby': 'log-all-label' },
    h('span', { class: 'log-all-label', id: 'log-all-label', text: 'Set all to' }),
    h('div', { class: 'log-flow' }, FLOWS.map((f) => h('button', {
      type: 'button', class: 'btn btn-secondary log-all-btn', 'aria-label': `Set all ${n === 1 ? '' : `${n} `}days to ${f.label.toLowerCase()}`,
      onclick: () => {
        rows.forEach((r) => setRow(r, f.value));
        const changing = rows.filter((r) => r.logged && r.before !== f.value).length;
        announce(`All ${n === 1 ? '' : `${n} `}days set to ${f.label.toLowerCase()}.${changing ? ` ${changing === 1 ? '1 day' : `${changing} days`} already logged will change when you save.` : ''}`);
      },
    }, f.label))));

  const title = h('h2', { class: 'log-title', id: 'log-title', tabindex: '-1', text: `Log ${n === 1 ? '1 day' : `${n} days`}` });
  const save = h('button', { type: 'button', class: 'btn btn-primary', id: 'log-save', onclick: () => saveRows(rows, save) }, 'Save');
  const panel = h('section', { class: 'card log-panel', 'aria-labelledby': 'log-title' },
    title,
    h('p', { class: 'small muted log-range' },
      n === 1 ? fmt(a, { weekday: 'long', month: 'long', day: 'numeric' }) : `${fmt(a, { month: 'long', day: 'numeric' })} to ${fmt(b, { month: 'long', day: 'numeric' })}`,
      loggedCount ? `. ${loggedCount === 1 ? '1 day is' : `${loggedCount} days are`} already logged and won't change unless you change ${loggedCount === 1 ? 'it' : 'them'}.` : '.'),
    setAll,
    list,
    h('div', { class: 'log-actions' }, save,
      h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => stopSelecting() }, 'Cancel')));
  panel.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); stopSelecting(); } });
  $('#log-panel').replaceChildren(panel);
  title.focus({ preventScroll: true });
  panel.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

async function saveRows(rows, btn) {
  btn.disabled = true;
  const changed = rows.filter((r) => r.value !== r.before && FLOW_WORDS[r.value]);
  const changes = [];
  try {
    for (const r of changed) {
      changes.push({ date: r.date, before: await getEntry(r.date) });
      await saveEntry(r.date, { bleeding: r.value });
    }
  } catch (err) {
    console.error('PlumAge: could not log the period', err);
    btn.disabled = false;
    announce("Couldn't save. Please try again.");
    return;
  }
  sel = null;
  closePanel();
  $('#log-start').hidden = false;
  $('#cal-select').hidden = true;
  await loadData(); // cycles recalculate at once
  if (!changes.length) {
    announce('Nothing changed: those days were already logged.');
    $('#log-start').focus();
    return;
  }
  showUndo(changes);
}

function showUndo(changes) {
  hideUndo();
  const n = changes.length;
  const text = `Logged ${n === 1 ? '1 day' : `${n} days`}.`;
  $('#cal-toast-text').textContent = text;
  const toast = $('#cal-toast');
  toast.hidden = false;
  announce(`${text} Undo is available for a few seconds.`);
  $('#cal-undo').focus();
  undo = { changes, timer: setTimeout(expireUndo, 8000) };
}
function expireUndo() {
  const toast = $('#cal-toast');
  // Don't pull the button away from someone who is on it; go once focus leaves.
  if (toast.contains(document.activeElement)) {
    toast.addEventListener('focusout', () => setTimeout(expireUndo, 0), { once: true });
    return;
  }
  hideUndo();
}
function hideUndo() {
  if (!undo) return;
  clearTimeout(undo.timer);
  const toast = $('#cal-toast');
  const hadFocus = toast.contains(document.activeElement);
  toast.hidden = true;
  undo = null;
  if (hadFocus) $('#log-start').focus();
}
async function doUndo() {
  if (!undo) return;
  const { changes } = undo;
  clearTimeout(undo.timer);
  for (const c of changes) {
    if (!c.before) await deleteEntry(c.date);
    else {
      await saveEntry(c.date, { bleeding: c.before.bleeding ?? undefined });
      if (isEmptyEntry(await getEntry(c.date))) await deleteEntry(c.date);
    }
  }
  hideUndo();
  $('#log-start').focus();
  await loadData();
  announce(`Undone. ${changes.length === 1 ? 'That day is' : 'Those days are'} back as before.`);
}
