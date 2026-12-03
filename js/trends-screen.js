/*
 * PlumAge — Trends: how symptoms change over a range of days.
 *
 * - Range: 2 weeks, 1 month, 3 months, 6 months or custom (always ends on or before today).
 * - Lines: up to 4 chosen symptoms on the 1–6 scale (hand-built SVG). Unrated days are gaps, never 1 or 0.
 *   Bleeding days are shaded; days with a note have a coral marker along the top.
 * - Heatmap: days across, symptoms down, cells in the rating-bar colours with the number inside;
 *   a bleeding row on top, marker size by flow.
 * - Comparison table: typical level (median of rated days) by cycle (this vs last) or by time
 *   (this range vs the one before). Never averages.
 * Read-only: nothing here writes data.
 */
import { getEntries, toDateKey } from './db.js';
import { ensureMigrated, getList } from './config.js';
import { SCALE, isRating, scaleLabel, IS_BLEEDING } from './entry.js';
import { summarizeCycles, addDays, daysBetween, median } from './cycles.js';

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
const SVG_NS = 'http://www.w3.org/2000/svg';
function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  el.append(...children.flat(Infinity).filter((c) => c != null));
  return el;
}
const $ = (sel) => document.querySelector(sel);
const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = (k, opts) => parseKey(k).toLocaleDateString(undefined, opts);
const shortDate = (k) => fmt(k, { month: 'short', day: 'numeric' });
const longDate = (k) => fmt(k, { weekday: 'long', month: 'long', day: 'numeric' });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "4, Moderate"; a median between two levels reads "3.5, between Mild and Moderate". */
function levelText(v) {
  if (Number.isInteger(v)) return `${v}, ${scaleLabel(v)}`;
  return `${v}, between ${scaleLabel(Math.floor(v))} and ${scaleLabel(Math.ceil(v))}`;
}
/** Two-part visible form for tables: number + words. */
function levelParts(v) {
  if (Number.isInteger(v)) return [String(v), scaleLabel(v)];
  return [String(v), `${scaleLabel(Math.floor(v))} to ${scaleLabel(Math.ceil(v))}`];
}

/* ---------- Constants ---------- */
export const RANGES = [
  { id: '2w', label: '2 weeks', days: 14, prev: 'Previous 2 weeks', cur: 'Last 2 weeks' },
  { id: '1m', label: '1 month', days: 30, prev: 'Last month', cur: 'This month' },
  { id: '3m', label: '3 months', days: 91, prev: 'Previous 3 months', cur: 'Last 3 months' },
  { id: '6m', label: '6 months', days: 182, prev: 'Previous 6 months', cur: 'Last 6 months' },
  { id: 'custom', label: 'Custom' },
];
export const MAX_SERIES = 4;
export const MAX_CUSTOM_DAYS = 366;
export const RECENT_START_DAYS = 60; // "By cycle" needs a cycle start within this many days
/** Line styles: one per slot, so lines differ without colour. Colours are tokens (--series-1..4). */
const SERIES = [
  { name: 'solid', dash: null },
  { name: 'dashed', dash: '9 6' },
  { name: 'dotted', dash: '0.1 6' },
  { name: 'dash-dot', dash: '12 5 0.1 5' },
];
const BLEED_KEY = [
  { value: 'spotting', label: 'Spotting' }, { value: 'light', label: 'Light' },
  { value: 'medium', label: 'Medium' }, { value: 'heavy', label: 'Heavy' },
];
const BLEED_WORDS = { none: 'no bleeding', spotting: 'spotting', light: 'light bleeding', medium: 'medium bleeding', heavy: 'heavy bleeding' };

/* ---------- Pure calculations (exported for tests) ---------- */

/** { from, to, days } for a preset id or a custom { from, to }, ending today at the latest. */
export function rangeFor(id, today, custom) {
  const preset = RANGES.find((r) => r.id === id && r.days);
  if (preset) return { from: addDays(today, -(preset.days - 1)), to: today, days: preset.days };
  let { from, to } = custom || {};
  if (!from || !to) { to = today; from = addDays(today, -29); }
  if (to > today) to = today;
  if (from > to) [from, to] = [to, from];
  return { from, to, days: daysBetween(from, to) + 1 };
}

/** The range of the same length just before `r`. */
export const previousRange = (r) => ({ from: addDays(r.from, -r.days), to: addDays(r.from, -1), days: r.days });

/** Ratings of one item between two dates (inclusive), oldest first: [{ date, value }]. Unrated days are absent. */
export function ratingsIn(byDate, id, from, to) {
  const out = [];
  for (let k = from; k <= to; k = addDays(k, 1)) {
    const v = byDate.get(k)?.ratings?.[id];
    if (isRating(v)) out.push({ date: k, value: v });
  }
  return out;
}

/** Typical (median) and highest level of one item over a range, or null when nothing is rated. */
export function itemStats(byDate, id, from, to) {
  const rated = ratingsIn(byDate, id, from, to);
  if (!rated.length) return null;
  const max = Math.max(...rated.map((r) => r.value));
  const maxDates = rated.filter((r) => r.value === max).map((r) => r.date);
  return { count: rated.length, median: median(rated.map((r) => r.value)), max, maxDates, rated };
}

/** The 3 symptoms with the highest typical level (ties: more rated days, then higher peak, then list order). */
export function defaultSelection(items, statsById, n = 3) {
  return items
    .map((item, i) => ({ item, i, st: statsById.get(item.id) }))
    .filter((x) => x.st)
    .sort((a, b) => b.st.median - a.st.median || b.st.count - a.st.count || b.st.max - a.st.max || a.i - b.i)
    .slice(0, n)
    .map((x) => x.item.id);
}

/** "↑ Worse" / "↓ Better" / "→ Same" (higher = more severe on every list), or null if either side is unrated. */
export function changeWord(before, after) {
  if (before == null || after == null) return null;
  if (after > before) return { arrow: '↑', word: 'Worse' };
  if (after < before) return { arrow: '↓', word: 'Better' };
  return { arrow: '→', word: 'Same' };
}

/**
 * Which comparison is possible: by cycle needs a completed previous cycle and a current cycle that
 * started within RECENT_START_DAYS days.
 */
export function cycleComparison(summary) {
  const prev = summary.cycles.at(-1);
  const cur = summary.current;
  if (!prev || !cur || cur.daysSince >= RECENT_START_DAYS || prev.end !== addDays(cur.start, -1)) return null;
  return { prev, cur };
}

/** One sentence per symptom for screen readers (and the visible legend). */
export function summarySentence(name, st, days) {
  return st ? `${name} ${summaryDetail(st, days)}` : `${name}: not rated in this range.`;
}
/** "typically 4, Moderate, highest 6, Extreme on Nov 12. Rated on 9 of 30 days." */
export function summaryDetail(st, days) {
  const when = st.maxDates.length === 1
    ? `on ${shortDate(st.maxDates[0])}`
    : `on ${plural(st.maxDates.length, 'day')}, most recently ${shortDate(st.maxDates.at(-1))}`;
  return `typically ${levelText(st.median)}, highest ${levelText(st.max)} ${when}. Rated on ${st.count} of ${days} days.`;
}

/* ---------- State ---------- */
const state = {
  range: '1m',
  custom: null,           // { from, to } for Custom
  view: 'lines',
  slots: null,            // [id|null × 4]: chosen symptoms; null = use the default top 3
  picked: false,          // true once the person has toggled a chip (keep their choice across ranges)
  compare: null,          // 'cycle' | 'time' | null (automatic)
  focusDay: null,         // keyboard cursor in the line chart
  heatFocus: null,        // [row, col] keyboard cursor in the heatmap
};
let data = null;          // loaded per visit
let wired = false;
let lastWidth = 0;

/* ---------- Load ---------- */
async function load() {
  await ensureMigrated();
  const [body, feelings, tags, entries] = await Promise.all([getList('body'), getList('feelings'), getList('tags'), getEntries()]);
  const today = toDateKey(new Date());
  data = {
    today,
    lists: { body, feelings },
    tagNames: new Map(tags.map((t) => [t.id, t.name])),
    byDate: new Map(entries.map((e) => [e.date, e])),
    summary: summarizeCycles(entries, today),
  };
}

/** Body then Feelings, in list order: active items, plus archived ones with ratings between from and to. */
function itemsFor(from, to) {
  const out = [];
  for (const group of ['body', 'feelings']) {
    for (const item of data.lists[group]) {
      if (item.archived && !ratingsIn(data.byDate, item.id, from, to).length) continue;
      out.push({ ...item, group });
    }
  }
  return out;
}

/* ---------- Render: controls ---------- */
function announce(text) {
  const live = $('#trend-live');
  live.textContent = '';
  setTimeout(() => { live.textContent = text; }, 50);
}

function radioGroup(name, legend, options, current, onPick, cls = '') {
  return h('fieldset', { class: `trend-seg ${cls}` },
    h('legend', { class: 'trend-seg-legend', text: legend }),
    h('div', { class: 'trend-seg-options' }, options.map((o) => {
      const input = h('input', { type: 'radio', name, value: o.id });
      input.checked = o.id === current;
      input.addEventListener('change', () => { if (input.checked) onPick(o.id); });
      return h('label', { class: 'chip' }, input, h('span', { text: o.label }));
    })));
}

function renderControls() {
  const r = currentRange();
  const custom = h('div', { class: 'trend-custom', hidden: state.range !== 'custom' },
    h('label', { class: 'trend-date' }, h('span', { text: 'From' }),
      h('input', { type: 'date', class: 'input', id: 'trend-from', value: r.from, max: data.today })),
    h('label', { class: 'trend-date' }, h('span', { text: 'To' }),
      h('input', { type: 'date', class: 'input', id: 'trend-to', value: r.to, max: data.today })),
    h('p', { class: 'small muted trend-custom-msg', id: 'trend-custom-msg', role: 'status' }));
  custom.addEventListener('change', () => {
    const from = $('#trend-from').value, to = $('#trend-to').value;
    const msg = $('#trend-custom-msg');
    if (!from || !to) return;
    if (to > data.today || from > data.today) { msg.textContent = "Ranges can't go past today."; return; }
    if (from > to) { msg.textContent = 'The start needs to be on or before the end.'; return; }
    if (daysBetween(from, to) + 1 > MAX_CUSTOM_DAYS) { msg.textContent = `Choose ${MAX_CUSTOM_DAYS} days or fewer.`; return; }
    msg.textContent = '';
    state.custom = { from, to };
    renderBody();
  });

  $('#trend-controls').replaceChildren(
    radioGroup('trend-range', 'Range', RANGES, state.range, (id) => {
      state.range = id;
      if (id === 'custom' && !state.custom) state.custom = { from: addDays(data.today, -29), to: data.today };
      renderControls();
      renderBody();
      if (id === 'custom') $('#trend-from').focus();
      else $(`input[name="trend-range"][value="${id}"]`).focus();
    }, 'trend-range'),
    custom,
    radioGroup('trend-view', 'View', [{ id: 'lines', label: 'Lines' }, { id: 'heatmap', label: 'Heatmap' }], state.view, (id) => {
      state.view = id;
      renderChart();
    }, 'trend-view'));
}

function currentRange() { return rangeFor(state.range, data.today, state.custom); }

/* ---------- Render: everything below the controls ---------- */
function renderBody() {
  const r = currentRange();
  $('#trend-range-label').textContent = r.days === 1
    ? fmt(r.from, { month: 'long', day: 'numeric', year: 'numeric' })
    : `${fmt(r.from, { month: 'short', day: 'numeric', year: r.from.slice(0, 4) !== r.to.slice(0, 4) ? 'numeric' : undefined })} to ${fmt(r.to, { month: 'short', day: 'numeric', year: 'numeric' })} · ${r.days} days`;
  renderChart();
  renderCompare();
}

function renderChart() {
  hideTip();
  const r = currentRange();
  const items = itemsFor(r.from, r.to);
  const stats = new Map(items.map((i) => [i.id, itemStats(data.byDate, i.id, r.from, r.to)]));
  const root = $('#trend-chart');
  lastWidth = root.clientWidth;
  if (state.view === 'heatmap') root.replaceChildren(heatmap(r, items, stats));
  else root.replaceChildren(...lineView(r, items, stats));
}

/* ---------- Lines ---------- */
function chosenSlots(items, stats) {
  const available = new Set(items.filter((i) => stats.get(i.id)).map((i) => i.id));
  if (!state.picked || !state.slots) {
    const ids = defaultSelection(items, stats);
    state.slots = [...ids, ...Array(MAX_SERIES).fill(null)].slice(0, MAX_SERIES);
  }
  // Keep each symptom's slot (so its colour and line style stay put); drop ones not rated in this range.
  return state.slots.map((id) => (id && available.has(id) ? id : null));
}

function lineSample(slot, width = 34) {
  return s('svg', { class: 'trend-sample', width, height: 14, viewBox: `0 0 ${width} 14`, 'aria-hidden': 'true' },
    s('line', { x1: 3, y1: 7, x2: width - 3, y2: 7, class: `trend-line s${slot + 1}`, 'stroke-dasharray': SERIES[slot].dash }));
}

function lineView(r, items, stats) {
  const slots = chosenSlots(items, stats);
  const rated = items.filter((i) => stats.get(i.id));
  const chips = h('div', { class: 'trend-chips', role: 'group', 'aria-labelledby': 'trend-chips-label' },
    rated.map((item) => {
      const slot = slots.indexOf(item.id);
      const on = slot >= 0;
      return h('button', {
        type: 'button', class: `toggle-chip trend-chip${on ? ` is-on s${slot + 1}` : ''}`, 'aria-pressed': String(on),
        'data-id': item.id,
        onclick: () => toggleSeries(item.id, items, stats),
      }, on ? lineSample(slot, 26) : null, h('span', { text: item.name + (item.archived ? ' (archived)' : '') }));
    }));
  const picker = h('div', { class: 'trend-picker' },
    h('p', { class: 'trend-picker-label', id: 'trend-chips-label' },
      h('span', { class: 'trend-picker-title', text: 'Symptoms to show' }),
      h('span', { class: 'small muted', text: ` · up to ${MAX_SERIES} at once` })),
    rated.length ? chips : null,
    h('p', { class: 'small muted trend-picker-msg', id: 'trend-picker-msg' }));

  if (!rated.length) {
    return [picker, h('p', { class: 'trend-empty' }, 'Nothing rated in this range yet. Ratings you add on Today will show here.')];
  }
  const series = slots.map((id, slot) => (id ? { slot, item: items.find((i) => i.id === id), st: stats.get(id) } : null)).filter(Boolean);
  if (!series.length) {
    return [picker, h('p', { class: 'trend-empty' }, 'Choose a symptom above to draw its line.')];
  }
  return [picker, lineChart(r, series)];
}

function toggleSeries(id, items, stats) {
  const slots = chosenSlots(items, stats);
  const i = slots.indexOf(id);
  const name = items.find((x) => x.id === id)?.name;
  if (i >= 0) slots[i] = null;
  else {
    const free = slots.indexOf(null);
    if (free < 0) {
      const msg = `Up to ${MAX_SERIES} at once. Turn one off to add ${name}.`;
      $('#trend-picker-msg').textContent = msg;
      announce(msg);
      return;
    }
    slots[free] = id;
  }
  state.slots = slots;
  state.picked = true;
  renderChart();
  $(`.trend-chip[data-id="${id}"]`)?.focus();
  announce(`${name} ${i >= 0 ? 'hidden' : 'shown'}.`);
}

function lineChart(r, series) {
  const root = $('#trend-chart');
  const W = Math.max(280, root.clientWidth || 320);
  const H = W >= 600 ? 300 : 250;
  const m = { top: 12, right: 12, bottom: 34, left: 30 };
  const pw = W - m.left - m.right, ph = H - m.top - m.bottom;
  const step = pw / r.days;
  const xi = (i) => m.left + (i + 0.5) * step;
  const yv = (v) => m.top + ((6 - v) / 5) * ph;
  const dayAt = (i) => addDays(r.from, i);

  // Bleeding shading, behind everything
  const shade = [];
  for (let i = 0; i < r.days; i++) {
    if (IS_BLEEDING(data.byDate.get(dayAt(i))?.bleeding)) {
      shade.push(s('rect', { class: 'trend-bleed', x: (m.left + i * step).toFixed(2), y: m.top, width: (step + 0.6).toFixed(2), height: ph }));
    }
  }
  // Grid + y axis (1-6, numbers; words in the key beside)
  const grid = SCALE.map(({ value }) => s('g', { class: 'trend-axis' },
    s('line', { x1: m.left, x2: W - m.right, y1: yv(value), y2: yv(value), class: value === 1 ? 'trend-baseline' : 'trend-grid' }),
    s('text', { x: m.left - 10, y: yv(value), 'text-anchor': 'end', 'dominant-baseline': 'central' }, String(value))));
  // X ticks: evenly spaced, always including the first and last day, never colliding
  const maxTicks = Math.max(2, Math.floor(pw / 72));
  const tickCount = Math.min(r.days, maxTicks);
  const ticks = [...new Set(Array.from({ length: tickCount }, (_, k) => (tickCount === 1 ? 0 : Math.round((k * (r.days - 1)) / (tickCount - 1)))))];
  const xLabels = ticks.map((i, k) => s('text', {
    class: 'trend-xlabel', x: xi(i), y: H - 8,
    'text-anchor': ticks.length > 1 && k === 0 ? 'start' : (k === ticks.length - 1 && ticks.length > 1 ? 'end' : 'middle'),
  }, shortDate(dayAt(i))));

  // Lines: one path per run of consecutive rated days; isolated days get a dot
  const showDots = step >= 24; // dots on every day only when they don't hide the dash patterns
  const lines = series.map(({ slot, st }) => {
    const idx = new Map(st.rated.map((p) => [daysBetween(r.from, p.date), p.value]));
    let d = '';
    const dots = [];
    for (let i = 0; i < r.days; i++) {
      if (!idx.has(i)) continue;
      const startRun = !idx.has(i - 1);
      d += `${startRun ? 'M' : 'L'}${xi(i).toFixed(2)} ${yv(idx.get(i)).toFixed(2)} `;
      if (showDots || (startRun && !idx.has(i + 1))) dots.push(s('circle', { class: `trend-dot s${slot + 1}`, cx: xi(i), cy: yv(idx.get(i)), r: 4 }));
    }
    return s('g', { class: `trend-series s${slot + 1}` },
      s('path', { class: `trend-line s${slot + 1}`, d, 'stroke-dasharray': SERIES[slot].dash }), dots);
  });

  const cursor = s('line', { class: 'trend-cursor', x1: 0, x2: 0, y1: m.top, y2: m.top + ph, visibility: 'hidden' });
  const focusRing = s('circle', { class: 'trend-focus', r: 7, visibility: 'hidden' });
  const svgEl = s('svg', { class: 'trend-svg', width: W, height: H, viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' },
    shade, grid, xLabels, lines, cursor, focusRing);

  // Note markers along the top (real buttons, one tab stop, arrows between them)
  const noteDays = [];
  for (let i = 0; i < r.days; i++) {
    const e = data.byDate.get(dayAt(i));
    if (typeof e?.note === 'string' && e.note.trim()) noteDays.push(i);
  }
  const notes = h('div', { class: 'trend-notes', role: noteDays.length ? 'toolbar' : null, 'aria-label': noteDays.length ? 'Days with a note' : null },
    noteDays.map((i, n) => h('button', {
      type: 'button', class: 'trend-note', style: `left:${(xi(i) - 22).toFixed(1)}px`, tabindex: n === noteDays.length - 1 ? '0' : '-1',
      'aria-label': `Note, ${longDate(dayAt(i))}`, 'data-i': String(i),
    }, h('span', { class: 'trend-note-dot', 'aria-hidden': 'true' }))));
  const openNote = (btn) => {
    const i = Number(btn.dataset.i), date = dayAt(i), e = data.byDate.get(date);
    const tags = (e.tags || []).map((t) => data.tagNames.get(t)).filter(Boolean);
    const body = [h('p', { class: 'trend-tip-date', text: longDate(date) }), h('p', { class: 'trend-tip-note', text: e.note.trim() })];
    if (tags.length) body.push(h('p', { class: 'small trend-tip-tags', text: `Tags: ${tags.join(', ')}` }));
    body.push(openDayLink(date));
    showTip(plot, body, xi(i), 0, { below: true });
    announce(`${longDate(date)}. Note: ${e.note.trim()}${tags.length ? `. Tags: ${tags.join(', ')}` : ''}`);
  };
  notes.addEventListener('click', (e) => { const b = e.target.closest('.trend-note'); if (b) openNote(b); });
  notes.addEventListener('keydown', (e) => {
    const b = e.target.closest('.trend-note');
    if (!b) return;
    const all = [...notes.querySelectorAll('.trend-note')];
    const at = all.indexOf(b);
    const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: all.length - 1 }[e.key];
    if (e.key === 'Escape') { hideTip(); return; }
    if (to == null || !all[to]) return;
    e.preventDefault();
    b.tabIndex = -1; all[to].tabIndex = 0; all[to].focus();
    openNote(all[to]);
  });

  // Tap/hover a point; arrows on the focused plot move day by day
  const valuesOn = (i) => series.map((sr) => ({ sr, v: sr.st.rated.find((p) => p.date === dayAt(i))?.value })).filter((x) => x.v != null);
  const showDay = (i, py) => {
    const vals = valuesOn(i);
    cursor.setAttribute('x1', xi(i)); cursor.setAttribute('x2', xi(i)); cursor.setAttribute('visibility', 'visible');
    if (!vals.length) {
      focusRing.setAttribute('visibility', 'hidden');
      showTip(plot, [h('p', { class: 'trend-tip-date', text: longDate(dayAt(i)) }), h('p', { class: 'small', text: 'Not rated' })], xi(i), m.top + ph / 2);
      return `${longDate(dayAt(i))}: none of these rated.`;
    }
    vals.sort((a, b) => (py == null ? a.sr.slot - b.sr.slot : Math.abs(yv(a.v) - py) - Math.abs(yv(b.v) - py)));
    const near = vals[0];
    focusRing.setAttribute('cx', xi(i)); focusRing.setAttribute('cy', yv(near.v)); focusRing.setAttribute('visibility', 'visible');
    focusRing.setAttribute('class', `trend-focus s${near.sr.slot + 1}`);
    showTip(plot, [
      h('p', { class: 'trend-tip-date', text: longDate(dayAt(i)) }),
      h('ul', { class: 'trend-tip-list' }, vals.map(({ sr, v }) => h('li', {}, lineSample(sr.slot, 22),
        h('span', {}, h('span', { class: 'trend-tip-name', text: `${sr.item.name}: ` }), `${v} · ${scaleLabel(v)}`)))),
    ], xi(i), yv(near.v));
    return `${longDate(dayAt(i))}: ${vals.map(({ sr, v }) => `${sr.item.name} ${v}, ${scaleLabel(v)}`).join('; ')}.`;
  };
  const hit = s('rect', { class: 'trend-hit', x: m.left, y: 0, width: pw, height: m.top + ph + 8 });
  svgEl.append(hit);
  svgEl.removeAttribute('aria-hidden');
  svgEl.setAttribute('role', 'presentation');
  const nearestRated = (i) => {
    const reach = Math.max(1, Math.round(22 / step));
    for (let d = 0; d <= reach; d++) for (const j of [i - d, i + d]) if (j >= 0 && j < r.days && valuesOn(j).length) return j;
    return i;
  };
  const fromPointer = (e) => {
    const box = svgEl.getBoundingClientRect();
    const px = e.clientX - box.left, py = e.clientY - box.top;
    const i = Math.min(r.days - 1, Math.max(0, Math.floor((px - m.left) / step)));
    const j = nearestRated(i);
    state.focusDay = j;
    showDay(j, py);
  };
  hit.addEventListener('pointerdown', (e) => { e.stopPropagation(); fromPointer(e); });
  hit.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') fromPointer(e); });
  hit.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { hideTip(); cursor.setAttribute('visibility', 'hidden'); focusRing.setAttribute('visibility', 'hidden'); } });

  const plot = h('div', {
    class: 'trend-plot', tabindex: '0', role: 'group',
    'aria-label': 'Line chart. Use the left and right arrow keys to read each day.',
  }, notes, svgEl);
  plot.addEventListener('keydown', (e) => {
    if (e.target !== plot) return;
    const last = (() => { for (let i = r.days - 1; i >= 0; i--) if (valuesOn(i).length) return i; return r.days - 1; })();
    let i = state.focusDay ?? last;
    if (e.key === 'ArrowLeft') i = state.focusDay == null ? last : i - 1;
    else if (e.key === 'ArrowRight') i = state.focusDay == null ? last : i + 1;
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = r.days - 1;
    else if (e.key === 'Escape') { hideTip(); cursor.setAttribute('visibility', 'hidden'); focusRing.setAttribute('visibility', 'hidden'); return; }
    else return;
    e.preventDefault();
    i = Math.max(0, Math.min(r.days - 1, i));
    state.focusDay = i;
    announce(showDay(i));
  });
  plot.addEventListener('blur', () => { if (!plot.contains(document.activeElement)) state.focusDay = null; });
  state.focusDay = null;

  // Legend = text summary: one line per series (sample + name + sentence), then the key.
  const legend = h('ul', { class: 'trend-legend', id: 'trend-summary' },
    series.map(({ slot, item, st }) => h('li', {}, lineSample(slot),
      h('span', {}, h('span', { class: 'trend-legend-name', text: item.name }),
        h('span', { class: 'muted', text: ` · ${summaryDetail(st, r.days)}` })))));
  const bleedDays = Array.from({ length: r.days }, (_, i) => data.byDate.get(dayAt(i))?.bleeding).filter(IS_BLEEDING).length;
  const key = h('div', { class: 'trend-key' },
    h('p', { class: 'trend-key-scale' }, h('span', { class: 'trend-key-title', text: 'Levels: ' }),
      SCALE.map((sc, k) => [h('span', { class: 'trend-key-level' }, h('b', { text: String(sc.value) }), ` ${sc.label}`), k < SCALE.length - 1 ? ' · ' : ''])),
    h('ul', { class: 'trend-key-marks' },
      h('li', {}, h('span', { class: 'trend-key-bleed', 'aria-hidden': 'true' }), h('span', { text: `Shaded: bleeding days${bleedDays ? ` (${bleedDays})` : ''}` })),
      h('li', {}, h('span', { class: 'trend-note-dot', 'aria-hidden': 'true' }), h('span', { text: `Coral dot: has a note${noteDays.length ? ` (${noteDays.length})` : ''}. Tap to read.` })),
      h('li', { class: 'muted' }, h('span', { text: 'Gaps: days not rated.' }))));
  return h('figure', { class: 'trend-figure', 'aria-labelledby': 'trend-fig-title', 'aria-describedby': 'trend-summary' },
    h('h2', { class: 'visually-hidden', id: 'trend-fig-title', text: `Symptom levels, ${shortDate(r.from)} to ${shortDate(r.to)}` }),
    plot, legend, key);
}

/* ---------- Heatmap ---------- */
function heatKey() {
  return h('div', { class: 'heat-key' },
    h('h3', { class: 'visually-hidden', text: 'Colour key' }),
    h('ul', { class: 'heat-key-row' },
      SCALE.map((sc) => h('li', {}, h('span', { class: `heat-swatch l${sc.value}`, 'aria-hidden': 'true', text: String(sc.value) }),
        h('span', {}, h('span', { class: 'visually-hidden', text: `${sc.value} ` }), sc.label))),
      h('li', {}, h('span', { class: 'heat-swatch is-empty', 'aria-hidden': 'true' }), h('span', { text: 'Not rated' }))),
    h('ul', { class: 'heat-key-row' },
      BLEED_KEY.map((b) => h('li', {}, h('span', { class: 'heat-key-bleed', 'aria-hidden': 'true' }, h('span', { class: `heat-bleed b-${b.value}` })),
        h('span', { text: b.label })))));
}

function heatmap(r, items, stats) {
  const days = Array.from({ length: r.days }, (_, i) => addDays(r.from, i));
  const head = h('tr', {},
    h('th', { scope: 'col', class: 'heat-corner' }, h('span', { class: 'visually-hidden', text: 'Symptom' })),
    days.map((d, i) => {
      const showMonth = i === 0 || d.endsWith('-01');
      return h('th', { scope: 'col', class: `heat-day${showMonth ? ' has-month' : ''}`, abbr: longDate(d) },
        showMonth ? h('span', { class: 'heat-month', 'aria-hidden': 'true', text: fmt(d, { month: 'short' }) }) : null,
        h('span', { 'aria-hidden': 'true', text: String(Number(d.slice(8))) }),
        h('span', { class: 'visually-hidden', text: shortDate(d) }));
    }));
  const cell = (label, content, cls, data_) => h('td', { role: 'gridcell', class: cls, tabindex: '-1', 'aria-label': label, ...data_ }, content);
  const bleedRow = h('tr', { class: 'heat-bleed-row' },
    h('th', { scope: 'row', class: 'heat-name' }, 'Bleeding'),
    days.map((d) => {
      const b = data.byDate.get(d)?.bleeding;
      return cell(`${shortDate(d)}, ${b ? BLEED_WORDS[b] : 'bleeding not recorded'}`,
        IS_BLEEDING(b) ? h('span', { class: `heat-bleed b-${b}`, 'aria-hidden': 'true' }) : null,
        'heat-cell heat-bleed-cell', { 'data-date': d, 'data-row': 'bleeding' });
    }));
  const rows = [];
  let group = null;
  for (const item of items) {
    if (item.group !== group) {
      group = item.group;
      rows.push(h('tr', { class: 'heat-group' }, h('th', { scope: 'colgroup', colspan: String(days.length + 1) },
        h('span', { class: 'heat-group-label', text: group === 'body' ? 'Body' : 'Feelings' }))));
    }
    const name = item.name + (item.archived ? ' (archived)' : '');
    rows.push(h('tr', {},
      h('th', { scope: 'row', class: 'heat-name' }, name),
      days.map((d) => {
        const v = data.byDate.get(d)?.ratings?.[item.id];
        const ok = isRating(v);
        return cell(`${shortDate(d)}, ${name}, ${ok ? `${v}, ${scaleLabel(v)}` : 'not rated'}`,
          h('span', { class: `heat-swatch ${ok ? `l${v}` : 'is-empty'}`, 'aria-hidden': 'true', text: ok ? String(v) : '' }),
          'heat-cell', { 'data-date': d, 'data-row': item.id });
      })));
  }
  const table = h('table', { class: 'heat', role: 'grid', 'aria-labelledby': 'heat-title', 'aria-describedby': 'heat-summary' },
    h('thead', {}, head), h('tbody', {}, bleedRow, rows));

  // Roving focus: one tab stop; arrows move, Home/End jump to the row's ends, Enter/Space shows the day.
  const cellsGrid = () => [...table.querySelectorAll('tbody tr:not(.heat-group)')].map((tr) => [...tr.querySelectorAll('td')]);
  const g = cellsGrid();
  const [fr, fc] = state.heatFocus && g[state.heatFocus[0]]?.[state.heatFocus[1]] ? state.heatFocus : [0, days.length - 1];
  g[fr][fc].tabIndex = 0;
  const scroller = h('div', { class: 'heat-scroll' }, table);
  const tipHost = h('div', { class: 'heat-wrap' }, scroller);
  const showCell = (td) => {
    const d = td.dataset.date, rowId = td.dataset.row;
    const e = data.byDate.get(d);
    const body = [h('p', { class: 'trend-tip-date', text: longDate(d) })];
    if (rowId !== 'bleeding') {
      const item = items.find((i) => i.id === rowId);
      const v = e?.ratings?.[rowId];
      body.push(h('p', {}, h('span', { class: 'trend-tip-name', text: `${item.name}: ` }), isRating(v) ? `${v} · ${scaleLabel(v)}` : 'not rated'));
    }
    body.push(h('p', { class: 'small' }, `Bleeding: ${e?.bleeding ? BLEED_WORDS[e.bleeding] : 'not recorded'}`));
    if (typeof e?.note === 'string' && e.note.trim()) body.push(h('p', { class: 'small trend-tip-note', text: `Note: ${e.note.trim()}` }));
    body.push(openDayLink(d));
    const hb = tipHost.getBoundingClientRect(), cb = td.getBoundingClientRect();
    showTip(tipHost, body, cb.left - hb.left + cb.width / 2, cb.top - hb.top + cb.height, { below: true });
  };
  table.addEventListener('click', (e) => {
    const td = e.target.closest('td.heat-cell');
    if (!td) return;
    e.stopPropagation();
    focusCell(td, false);
    showCell(td);
  });
  table.addEventListener('pointerdown', (e) => { if (e.target.closest('td.heat-cell')) e.stopPropagation(); });
  function focusCell(td, focus = true) {
    table.querySelector('td[tabindex="0"]')?.setAttribute('tabindex', '-1');
    td.tabIndex = 0;
    const grid = cellsGrid();
    const ri = grid.findIndex((row) => row.includes(td));
    state.heatFocus = [ri, grid[ri].indexOf(td)];
    if (focus) td.focus();
  }
  table.addEventListener('keydown', (e) => {
    const td = e.target.closest('td.heat-cell');
    if (!td) return;
    const grid = cellsGrid();
    const ri = grid.findIndex((row) => row.includes(td)), ci = grid[ri].indexOf(td);
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showCell(td); announce(td.getAttribute('aria-label')); return; }
    if (e.key === 'Escape') { hideTip(); return; }
    const to = { ArrowLeft: [ri, ci - 1], ArrowRight: [ri, ci + 1], ArrowUp: [ri - 1, ci], ArrowDown: [ri + 1, ci], Home: [ri, 0], End: [ri, days.length - 1] }[e.key];
    if (!to) return;
    e.preventDefault();
    const next = grid[to[0]]?.[to[1]];
    if (next) { hideTip(); focusCell(next); }
  });

  // Screen-reader summary: every symptom with ratings, plus bleeding days.
  const ratedItems = items.filter((i) => stats.get(i.id));
  const bleedDays = days.filter((d) => IS_BLEEDING(data.byDate.get(d)?.bleeding)).length;
  const summary = h('div', { class: 'visually-hidden', id: 'heat-summary' },
    h('p', { text: `${plural(items.length, 'symptom')} over ${plural(r.days, 'day')}. Bleeding on ${plural(bleedDays, 'day')}. ${ratedItems.length ? `${plural(ratedItems.length, 'symptom')} rated:` : 'Nothing rated in this range.'}` }),
    ratedItems.length ? h('ul', {}, ratedItems.map((i) => h('li', { text: summarySentence(i.name, stats.get(i.id), r.days) }))) : null);

  requestAnimationFrame(() => { scroller.scrollLeft = scroller.scrollWidth; }); // most recent days in view
  return h('figure', { class: 'heat-figure' },
    h('h2', { class: 'visually-hidden', id: 'heat-title', text: `Heatmap, ${shortDate(r.from)} to ${shortDate(r.to)}` }),
    heatKey(),
    ratedItems.length ? null : h('p', { class: 'trend-empty', text: 'Nothing rated in this range yet.' }),
    summary,
    tipHost,
    h('p', { class: 'small muted heat-hint', text: r.days > 10 ? 'Scroll sideways for earlier days. Tap a square to see that day.' : 'Tap a square to see that day.' }));
}

/* ---------- Tooltip (one at a time) ---------- */
function openDayLink(date) {
  return h('a', { class: 'trend-tip-link', href: date === data.today ? '#today' : `#today/${date}` }, 'Open this day');
}
function showTip(host, content, x, y, { below = false } = {}) {
  hideTip();
  const tip = h('div', { class: 'trend-tip', id: 'trend-tip' }, content);
  host.append(tip);
  const W = host.clientWidth;
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  const left = Math.max(0, Math.min(W - tw, x - tw / 2));
  let top = below ? y + 8 : y - th - 14;
  if (!below && top < 0) top = y + 14;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}
function hideTip() { document.getElementById('trend-tip')?.remove(); }

/* ---------- Comparison table ---------- */
function renderCompare() {
  const avail = cycleComparison(data.summary);
  const mode = state.compare ?? (avail ? 'cycle' : 'time');
  const effective = mode === 'cycle' && !avail ? 'time' : mode;
  const r = currentRange();
  let periods;
  if (effective === 'cycle') {
    const { prev, cur } = avail;
    periods = [
      { from: prev.start, to: prev.end, head: `Last cycle (${prev.length} days)`, span: `Last cycle: ${shortDate(prev.start)} to ${shortDate(prev.end)}` },
      { from: cur.start, to: data.today, head: `This cycle (day ${cur.cycleDay} so far)`, span: `This cycle: started ${shortDate(cur.start)}` },
    ];
  } else {
    const p = previousRange(r);
    const preset = RANGES.find((x) => x.id === state.range && x.days);
    const prevHead = preset ? preset.prev : `Previous ${plural(r.days, 'day')}`;
    const curHead = preset ? preset.cur : `Selected ${plural(r.days, 'day')}`;
    periods = [
      { from: p.from, to: p.to, head: prevHead, span: `${prevHead}: ${shortDate(p.from)} to ${shortDate(p.to)}` },
      { from: r.from, to: r.to, head: curHead, span: `${curHead}: ${shortDate(r.from)} to ${shortDate(r.to)}` },
    ];
  }
  const items = itemsFor(periods[0].from, periods[1].to);
  const rows = items.map((item) => {
    const [a, b] = periods.map((p) => itemStats(data.byDate, item.id, p.from, p.to)?.median ?? null);
    return { item, a, b, change: changeWord(a, b) };
  }).filter((x) => x.a != null || x.b != null);

  const levelCell = (v) => (v == null
    ? h('td', { class: 'cmp-level is-none' }, h('span', { 'aria-hidden': 'true', text: '—' }), h('span', { class: 'visually-hidden', text: 'not rated' }))
    : h('td', { class: 'cmp-level' }, h('span', { class: 'cmp-num', text: levelParts(v)[0] }), ' ', h('span', { class: 'cmp-word', text: levelParts(v)[1] })));
  const table = rows.length ? h('table', { class: 'cmp-table', id: 'cmp-table' },
    h('caption', { class: 'visually-hidden', text: `Typical level on days you rated each symptom: ${periods[0].head} compared with ${periods[1].head}.` }),
    h('thead', {}, h('tr', {},
      h('th', { scope: 'col', text: 'Symptom' }),
      h('th', { scope: 'col', text: periods[0].head }),
      h('th', { scope: 'col', text: periods[1].head }),
      h('th', { scope: 'col', text: 'Change' }))),
    h('tbody', {}, rows.map(({ item, a, b, change }) => h('tr', {},
      h('th', { scope: 'row', text: item.name + (item.archived ? ' (archived)' : '') }),
      levelCell(a), levelCell(b),
      change
        ? h('td', { class: `cmp-change is-${change.word.toLowerCase()}` }, h('span', { 'aria-hidden': 'true', class: 'cmp-arrow', text: change.arrow }), ` ${change.word}`)
        : h('td', { class: 'cmp-change is-none' }, h('span', { 'aria-hidden': 'true', text: '—' }), h('span', { class: 'visually-hidden', text: "can't compare: rated in one period only" })))))) : null;

  const toggle = radioGroup('trend-compare', 'Compare', [{ id: 'cycle', label: 'By cycle' }, { id: 'time', label: 'By time' }], effective, (id) => {
    state.compare = id;
    renderCompare();
    $(`input[name="trend-compare"][value="${$('input[name="trend-compare"]:checked')?.value || id}"]`)?.focus();
    if (id === 'cycle' && !avail) announce('Not enough recent cycles to compare. Showing by time instead.');
  }, 'cmp-toggle');
  const notice = !avail && state.compare !== 'time'
    ? h('p', { class: 'cmp-notice', id: 'cmp-notice', text: 'Not enough recent cycles to compare. Showing by time instead.' }) : null;

  $('#trend-compare').replaceChildren(...[
    h('h2', { class: 'trend-h2', id: 'cmp-title', text: 'Compare' }),
    h('p', { class: 'muted cmp-sub', text: 'Typical level on days you rated each symptom.' }),
    toggle,
    notice,
    table ? h('div', { class: 'cmp-scroll' }, table) : h('p', { class: 'trend-empty', text: 'Nothing rated in either period yet.' }),
    h('p', { class: 'small muted cmp-spans', text: `${periods[0].span}. ${periods[1].span}. Typical = the middle value (median) of the days rated; unrated days are left out.` }),
  ].filter(Boolean));
}

/* ---------- Entry point ---------- */
function wire() {
  if (wired) return;
  wired = true;
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#trend-tip, .trend-note')) hideTip();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });
  let t;
  new ResizeObserver(() => {
    clearTimeout(t);
    t = setTimeout(() => {
      const root = $('#trend-chart');
      if (!data || !root || root.closest('[hidden]') || root.clientWidth === lastWidth) return;
      if (state.view === 'lines') renderChart();
    }, 120);
  }).observe($('#trend-chart'));
}

/** Called by the router each time Trends opens; reloads data so it reflects the latest entries. */
export async function showTrends() {
  wire();
  await load();
  renderControls();
  renderBody();
}
