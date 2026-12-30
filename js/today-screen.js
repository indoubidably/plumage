/* PlumAge — Today: the daily entry form, for today or any past date. Autosaves every change. */
import { getEntry, getEntries, saveEntry, deleteEntry, toDateKey, fromDateKey, getSetting, setSetting } from './db.js';
import { findStarts, isAutoStart, isFlow, overrideFor, addDays, MIN_START_GAP } from './cycles.js';
import { getList, getBleedingFields, BLEEDING_FIELDS, ensureMigrated } from './config.js';
import { syncSupportCard } from './support.js';
import { BLEEDING_LEVELS, IS_BLEEDING, isEmptyEntry, isRating } from './entry.js';
import { ratingBar } from './rating-bar.js';
import { scheduledTimes, scheduleOf, medToken, orderTokens } from './meds.js';

/* ---------- DOM helpers ---------- */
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
function svg(path, size = 20) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
    'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  s.innerHTML = path;
  return s;
}
const ICON_CHECK = '<path d="M5 12.5l4.5 4.5L19 7.5"/>';
const ICON_PLUS = '<path d="M12 5v14"/><path d="M5 12h14"/>';
const $ = (sel) => document.querySelector(sel);
const safeId = (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, '_');

/* ---------- State ---------- */
let state = null;            // { date, entry, lists, bleedingFields, open, refs }
let queue = Promise.resolve();
let noteTimer = null;
let wired = false;

const SECTION_DEFAULT_OPEN = { body: true, feelings: true, bleeding: true, impacts: true, meds: true, note: true, tags: true };

/* ---------- Dates ---------- */
const todayKey = () => toDateKey(new Date());
/**
 * On today, "next" stays visible but unavailable. aria-disabled (not disabled) keeps it focusable, so a
 * screen reader user tabbing through still hears why: "Next day. Can't log future days."
 */
function setNextDisabled(off) {
  const btn = $('#day-next');
  btn.disabled = false;
  btn.setAttribute('aria-disabled', String(off));
  btn.setAttribute('aria-label', off ? "Next day. Can't log future days." : 'Next day');
  btn.title = off ? "Can't log future days" : '';
}
/** The short date shown in the field under 360px: "Thu, Dec 3". */
function updateShortDate(key) {
  const el = $('#day-short');
  if (el) el.textContent = fromDateKey(key).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function shiftDate(key, days) {
  const d = fromDateKey(key);
  d.setDate(d.getDate() + days);
  return toDateKey(d);
}
function titleFor(key) {
  const t = todayKey();
  if (key === t) return 'Today';
  if (key === shiftDate(t, -1)) return 'Yesterday';
  return fromDateKey(key).toLocaleDateString(undefined, { weekday: 'long' });
}
const longDate = (key) => fromDateKey(key).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const isValidKey = (k) => /^\d{4}-\d{2}-\d{2}$/.test(k || '') && !Number.isNaN(fromDateKey(k).getTime());

/* ---------- Saving ---------- */

/** Applies `patch` to the in-memory entry and queues the save (or delete, if nothing is left). */
function commit(patch, { afterSave } = {}) {
  const date = state.date;
  const entry = { ...(state.entry || { date }), ...patch };
  for (const k of Object.keys(entry)) if (entry[k] === undefined) delete entry[k];
  const empty = isEmptyEntry(entry);
  state.entry = empty ? null : entry;
  updateSummaries();
  queue = queue.then(async () => {
    if (empty) await deleteEntry(date);
    else await saveEntry(date, patch);
    showSaved();
    if (state && state.date === date) updateDayStatus();
    if (afterSave) await afterSave(date);
  }).catch((err) => {
    console.error('PlumAge: save failed', err);
    showSaveError();
  });
  return queue;
}

let toastTimer = null;
function showSaved() {
  const toast = $('#save-toast');
  toast.classList.remove('is-error');
  if (toast.textContent !== 'Saved') toast.textContent = 'Saved'; // unchanged text isn't re-announced
  toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 1600);
}
function showSaveError() {
  const toast = $('#save-toast');
  toast.textContent = "Couldn't save. Please try again.";
  toast.classList.add('is-visible', 'is-error');
  clearTimeout(toastTimer);
}

function flushNote() {
  if (noteTimer) {
    clearTimeout(noteTimer);
    noteTimer = null;
    const ta = state?.refs.note;
    if (ta) saveNote(ta.value);
  }
}
/** Saves a note still waiting on its pause, then resolves when every queued save has finished (before an update reload). */
export function flushSaves() {
  flushNote();
  return queue;
}

function saveNote(value) {
  const current = state.entry?.note ?? '';
  if (value === current) return;
  commit({ note: value.trim() === '' ? undefined : value });
}

/* ---------- Shared controls ---------- */

/**
 * A radio group of word chips (bleeding flow, yes/no) whose selected option can be tapped again,
 * or "Clear"ed, to go back to unset. 1–6 ratings use the rating bar instead (js/rating-bar.js).
 */
function choiceGroup({ id, legend, options, value, onChange }) {
  const fs = h('fieldset', { class: 'rating entry-choice is-words', 'data-value': value ?? '' });
  const name = `c-${id}`;
  const inputs = [];
  const clearBtn = h('button', {
    class: 'rating-clear', type: 'button', hidden: value == null,
    'aria-label': `Clear ${legend}`,
    onclick: () => {
      inputs.forEach((i) => { i.checked = false; });
      sync();
      inputs[0].focus();
    },
  }, 'Clear');

  function sync() {
    const checked = inputs.find((i) => i.checked);
    const v = checked ? checked.value : '';
    if (v === fs.dataset.value) return;
    fs.dataset.value = v;
    clearBtn.hidden = v === '';
    onChange(v === '' ? null : v);
  }

  const chips = options.map((opt) => {
    const input = h('input', { type: 'radio', name, value: String(opt.value) });
    if (value != null && String(value) === String(opt.value)) input.checked = true;
    // Tap a selected chip again to clear it (pointer only; keyboard uses Clear).
    input.addEventListener('pointerdown', () => { input.dataset.was = input.checked ? '1' : ''; });
    input.addEventListener('click', (e) => {
      if (input.dataset.was === '1' && e.detail !== 0) input.checked = false;
      input.dataset.was = '';
      setTimeout(sync, 0);
    });
    input.addEventListener('change', sync);
    inputs.push(input);
    return h('label', { class: 'chip' }, input, h('span', { text: opt.label }));
  });

  const nameId = `${name}-name`;
  fs.setAttribute('aria-labelledby', nameId);
  fs.append(
    h('legend', { class: 'rating-head' }, h('span', { class: 'rating-name', id: nameId, text: legend }), clearBtn),
    h('div', { class: 'choice-chips' }, chips),
  );
  return fs;
}

/** Items to show for a date: active ones, plus archived ones that hold data on this entry. */
function visibleItems(list, hasData) {
  return list.filter((i) => !i.archived || hasData(i.id));
}
const archivedNote = (item) => (item.archived ? h('span', { class: 'muted entry-archived', text: ' (archived)' }) : null);

/* ---------- Sections ---------- */

function section(key, title, body) {
  const meta = h('span', { class: 'entry-section-meta' });
  const det = h('details', { class: 'entry-section', 'data-section': key },
    h('summary', {}, h('h2', { class: 'entry-section-title', text: title }), meta),
    h('div', { class: 'entry-section-body' }, body));
  det.open = state.open[key] !== false;
  det.addEventListener('toggle', () => {
    state.open[key] = det.open;
    setSetting('todaySections', state.open).catch(() => {});
  });
  state.refs.meta[key] = meta;
  return det;
}

function ratingSection(key, items) {
  const ratings = () => state.entry?.ratings || {};
  const shown = visibleItems(items, (id) => ratings()[id] != null);
  if (!shown.length) {
    return [h('p', { class: 'muted', text: 'Nothing to rate here. Add items in Settings.' })];
  }
  const rows = shown.map((item) => {
    const fs = ratingBar({
      id: `${key}-${safeId(item.id)}`,
      name: item.name,
      nameExtra: archivedNote(item),
      value: isRating(ratings()[item.id]) ? ratings()[item.id] : null,
      onChange: (v) => {
        const next = { ...ratings() };
        if (v == null) delete next[item.id]; else next[item.id] = v;
        commit({ ratings: Object.keys(next).length ? next : undefined }, {
          afterSave: key === 'feelings' ? refreshSupport : null,
        });
      },
    });
    state.refs.rows[item.id] = fs;
    return fs;
  });

  state.refs.rated[key] = shown;

  return [
    h('p', { class: 'small muted entry-scale', text: 'Slide or tap a bar to rate. Tap Clear to undo.' }),
    rows,
  ];
}

function bleedingSection() {
  const e = () => state.entry || {};
  const details = h('div', { class: 'bleeding-details' });
  const flow = choiceGroup({
    id: 'bleeding', legend: 'Flow', options: BLEEDING_LEVELS, value: e().bleeding,
    onChange: (v) => { commit({ bleeding: v ?? undefined }); details.hidden = !IS_BLEEDING(v); },
  });

  const enabled = BLEEDING_FIELDS.filter((f) => state.bleedingFields[f.key]);
  const det = () => e().bleedingDetails || {};
  const setDetail = (k, v) => {
    const next = { ...det() };
    if (v == null) delete next[k]; else next[k] = v;
    commit({ bleedingDetails: Object.keys(next).length ? next : undefined });
  };
  const yesNo = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];
  for (const f of enabled) {
    if (f.key === 'crampPain') {
      details.append(ratingBar({
        id: 'cramp', name: 'Cramp pain', value: isRating(det().crampPain) ? det().crampPain : null,
        onChange: (v) => setDetail('crampPain', v),
      }));
    } else {
      const cur = det()[f.key];
      details.append(choiceGroup({
        id: f.key, legend: f.label, options: yesNo,
        value: cur == null ? null : (cur ? 'yes' : 'no'),
        onChange: (v) => setDetail(f.key, v == null ? null : v === 'yes'),
      }));
    }
  }
  details.hidden = !IS_BLEEDING(e().bleeding);
  const hint = enabled.length ? null
    : h('p', { class: 'small muted' }, 'Questions about clots, flooding and cramp pain can be turned on in ', h('a', { href: '#settings', text: 'Settings' }), '.');
  return [flow, cycleControl(), details, hint];
}

/* ---------- Cycle start (manual override of auto-detection) ---------- */
const FLAG = '<path d="M6 21V4"/><path d="M6 4h11l-2.5 4L17 12H6"/>';

/**
 * { auto, manual, isStart, joined } for the open day, by the same rules as Calendar and Trends.
 * auto: a start without any override. joined: the earlier start this day counts with, when it would have
 * been a start of its own but is too close to that one (see MIN_START_GAP).
 */
function cycleState() {
  const { date, entry, before } = state;
  const bleeding = entry?.bleeding;
  const manual = typeof entry?.cycleStart === 'boolean' ? entry.cycleStart : null;
  const startsWith = (cycleStart) => findStarts([...before, { date, bleeding, cycleStart }]);
  const starts = startsWith(manual ?? undefined);
  const isStart = starts.at(-1)?.date === date;
  const auto = startsWith(undefined).at(-1)?.date === date;
  const bleedingOn = (k) => (k === date ? bleeding : before.find((e) => e.date === k)?.bleeding);
  const wouldStart = manual ?? isAutoStart(date, bleedingOn);
  return { auto, manual, isStart, joined: wouldStart && !isStart ? starts.at(-1).date : null };
}

function cycleControl() {
  const status = h('p', { class: 'cycle-status small', id: 'cycle-status' });
  const btn = h('button', {
    class: 'btn btn-secondary', type: 'button', id: 'cycle-toggle', 'aria-describedby': 'cycle-status',
    onclick: () => {
      const { auto, manual, isStart } = cycleState();
      commit({ cycleStart: overrideFor(!(isStart || manual === true), auto), cycleStartConfirmed: undefined });
    },
  });
  state.refs.cycle = { status, btn };
  return h('div', { class: 'cycle-mark' }, status, btn);
}

function updateCycleControl() {
  const ref = state.refs.cycle;
  if (!ref) return;
  const { auto, manual, isStart, joined } = cycleState();
  let text = '';
  if (isStart && manual === true) text = 'You marked this day as a period start.';
  else if (isStart) text = 'Counted as a period start: bleeding after 2 or more days without.';
  else if (joined) {
    const day = fromDateKey(joined).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
    text = `${manual === true ? 'You marked this day as a period start, but it counts' : 'Counts'} as part of the cycle that started ${day}. Starts less than ${MIN_START_GAP} days apart are one cycle.`;
  } else if (manual === false && auto) text = "You marked this as not a new cycle.";
  ref.status.replaceChildren(...(text ? [svg(FLAG, 18), h('span', { text })] : []));
  ref.status.hidden = !text;
  ref.status.classList.toggle('is-start', isStart);
  ref.btn.textContent = isStart || manual === true ? 'Not a new cycle' : 'Mark as period start';
}

function checkSection(key, items, emptyText) {
  const checked = () => new Set(state.entry?.[key] || []);
  const shown = visibleItems(items, (id) => checked().has(id));
  if (!shown.length) {
    return [h('p', { class: 'muted' }, emptyText, ' ', h('a', { href: '#settings', text: 'Add them in Settings' }), '.')];
  }
  return [h('div', { class: 'check-list', role: 'group', 'aria-label': key === 'meds' ? 'Medications and supplements' : 'Impacts' },
    shown.map((item) => {
      const input = h('input', { type: 'checkbox', id: `${key}-${safeId(item.id)}` });
      input.checked = checked().has(item.id);
      input.addEventListener('change', () => {
        const set = checked();
        if (input.checked) set.add(item.id); else set.delete(item.id);
        // Keep list order, not tap order.
        const next = items.map((i) => i.id).filter((id) => set.has(id));
        commit({ [key]: next.length ? next : undefined });
      });
      return h('label', { class: 'check-row', for: input.id }, input, h('span', { text: item.name }), archivedNote(item));
    }))];
}

/**
 * Medications & supplements: only what's scheduled for this date, under AM and PM (an item taken both times
 * is in both, logged separately), then a collapsed "As needed" group. A dose already logged that day always
 * shows, even if the schedule changed since. Unchecked only means "not logged"; nothing says "missed".
 */
function medsSection(items) {
  const date = state.date;
  const logged = () => new Set(state.entry?.meds || []);
  const has = logged();
  const timed = (time) => items.filter((i) => (!i.archived && scheduledTimes(i, date).includes(time)) || has.has(medToken(i.id, time)));
  const am = timed('am');
  const pm = timed('pm');
  const asNeeded = items.filter((i) => (!i.archived && scheduleOf(i).schedule === 'asNeeded') || has.has(i.id));
  if (!items.some((i) => !i.archived) && !am.length && !pm.length && !asNeeded.length) {
    return [h('p', { class: 'muted' }, 'No medications or supplements yet. ', h('a', { href: '#settings', text: 'Add them in Settings' }), '.')];
  }

  const row = (item, time) => {
    const token = medToken(item.id, time);
    const input = h('input', { type: 'checkbox', id: `meds-${safeId(item.id)}-${time || 'any'}` });
    input.checked = logged().has(token);
    input.addEventListener('change', () => {
      const set = logged();
      if (input.checked) set.add(token); else set.delete(token);
      const next = orderTokens([...set], items); // list order, then AM, PM
      commit({ meds: next.length ? next : undefined });
    });
    return h('label', { class: 'check-row', for: input.id }, input,
      h('span', { class: 'med-name' }, h('span', { text: item.name }),
        item.dose ? h('span', { class: 'muted med-dose', text: item.dose }) : null,
        time ? h('span', { class: 'visually-hidden', text: `, ${time.toUpperCase()}` }) : null),
      archivedNote(item));
  };
  const group = (key, title, list, time) => {
    const id = `meds-h-${key}`;
    return h('div', { class: 'med-group' },
      h('h3', { class: 'med-group-title', id, text: title }),
      h('div', { class: 'check-list', role: 'group', 'aria-labelledby': id }, list.map((item) => row(item, time))));
  };

  const parts = [];
  if (am.length) parts.push(group('am', 'AM', am, 'am'));
  if (pm.length) parts.push(group('pm', 'PM', pm, 'pm'));
  if (!am.length && !pm.length && items.some((i) => !i.archived && scheduleOf(i).schedule !== 'asNeeded')) {
    parts.push(h('p', { class: 'muted med-none' }, 'Nothing is scheduled for this day.'));
  }
  if (asNeeded.length) {
    const count = h('span', { class: 'entry-section-meta' });
    state.refs.asNeededCount = { el: count, ids: asNeeded.map((i) => i.id) };
    parts.push(h('details', { class: 'med-asneeded' },
      h('summary', {}, h('h3', { class: 'med-group-title', id: 'meds-h-asneeded', text: 'As needed' }), count),
      h('div', { class: 'check-list', role: 'group', 'aria-labelledby': 'meds-h-asneeded' }, asNeeded.map((item) => row(item, '')))));
  } else state.refs.asNeededCount = null;
  return parts;
}

function noteSection() {
  const ta = h('textarea', { class: 'input entry-note', id: 'entry-note', rows: '3', 'aria-label': 'Note' });
  ta.value = state.entry?.note || '';
  const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.max(ta.scrollHeight, 96)}px`; };
  ta.addEventListener('input', () => {
    grow();
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { noteTimer = null; saveNote(ta.value); }, 600);
  });
  ta.addEventListener('blur', flushNote);
  requestAnimationFrame(grow);
  state.refs.note = ta;
  return [ta];
}

function tagSection(items) {
  const chosen = () => new Set(state.entry?.tags || []);
  const shown = visibleItems(items, (id) => chosen().has(id));
  if (!shown.length) {
    return [h('p', { class: 'muted' }, 'No tags yet. ', h('a', { href: '#settings', text: 'Add them in Settings' }), '.')];
  }
  return [h('div', { class: 'toggle-chips' }, shown.map((item) => {
    const btn = h('button', { class: 'toggle-chip', type: 'button', 'aria-pressed': String(chosen().has(item.id)) },
      h('span', { class: 'toggle-chip-icon' }, svg(chosen().has(item.id) ? ICON_CHECK : ICON_PLUS, 18)),
      h('span', { text: item.name }), archivedNote(item));
    btn.addEventListener('click', () => {
      const set = chosen();
      const on = !set.has(item.id);
      if (on) set.add(item.id); else set.delete(item.id);
      btn.setAttribute('aria-pressed', String(on));
      btn.querySelector('.toggle-chip-icon').replaceChildren(svg(on ? ICON_CHECK : ICON_PLUS, 18));
      const next = items.map((i) => i.id).filter((id) => set.has(id));
      commit({ tags: next.length ? next : undefined });
    });
    return btn;
  }))];
}

/* ---------- Summaries & status ---------- */

function updateSummaries() {
  const e = state.entry || {};
  const m = state.refs.meta;
  for (const key of ['body', 'feelings']) {
    const items = state.refs.rated[key];
    if (!items) { if (m[key]) m[key].textContent = ''; continue; }
    const active = items.filter((i) => !i.archived);
    const rated = items.filter((i) => isRating(e.ratings?.[i.id])).length;
    m[key].textContent = rated ? `${rated} of ${active.length} rated` : 'Not rated';
  }
  const left = unratedItems().length;
  const fill = state.refs.fill;
  if (fill) {
    fill.btn.hidden = left === 0;
    fill.hint.textContent = left === 0 ? 'Every symptom has a rating for this day.'
      : `${left} unrated. Fills only those; ratings you've set stay as they are.`;
  }
  const level = BLEEDING_LEVELS.find((l) => l.value === e.bleeding);
  const start = state.refs.cycle ? cycleState().isStart : false;
  m.bleeding.textContent = [level ? level.label : (start ? '' : 'Not recorded'), start ? 'Period start' : ''].filter(Boolean).join(' · ');
  updateCycleControl();
  m.impacts.textContent = e.impacts?.length ? `${e.impacts.length} checked` : '';
  m.meds.textContent = e.meds?.length ? `${e.meds.length} logged` : '';
  const an = state.refs.asNeededCount;
  if (an) {
    const n = (e.meds || []).filter((t) => an.ids.includes(t)).length;
    an.el.textContent = n ? `${n} logged` : '';
  }
  m.note.textContent = e.note?.trim() ? 'Added' : '';
  m.tags.textContent = e.tags?.length ? `${e.tags.length} chosen` : '';
}

/** Active Body and Feelings items with no rating yet on this day. */
function unratedItems() {
  const r = state.entry?.ratings || {};
  return ['body', 'feelings'].flatMap((k) => state.refs.rated[k] || [])
    .filter((i) => !i.archived && !isRating(r[i.id]));
}

/** "Mark all unrated as 1 (Not at all)": quick logging on good days. Never overwrites a rating. */
function quickFill() {
  const fillBtn = h('button', {
    class: 'btn btn-secondary btn-block', type: 'button', id: 'fill-unrated', 'aria-describedby': 'fill-unrated-hint',
    onclick: () => {
      const todo = unratedItems();
      if (!todo.length) return;
      const next = { ...(state.entry?.ratings || {}) };
      for (const item of todo) {
        next[item.id] = 1;
        state.refs.rows[item.id]?.setValue(1);
      }
      commit({ ratings: next }, { afterSave: refreshSupport });
      hint.focus({ preventScroll: true }); // the button hides; keep focus right here
    },
  }, 'Mark all unrated as 1\u00a0(Not\u00a0at\u00a0all)');
  const hint = h('p', { class: 'small muted entry-fill-hint', id: 'fill-unrated-hint', tabindex: '-1' });
  state.refs.fill = { btn: fillBtn, hint };
  return h('div', { class: 'entry-fill' }, fillBtn, hint);
}

function updateDayStatus() {
  const el = $('#day-status');
  if (!state.entry) {
    el.textContent = 'Nothing recorded for this day yet.';
    return;
  }
  el.textContent = 'Changes save as you go.';
}

async function refreshSupport(date) {
  if (!state || state.date !== date) return;
  // Read from storage so a dismissal saved by the card itself is respected.
  await syncSupportCard(state.refs.support, date);
}

/* ---------- Rendering ---------- */

async function render(date) {
  flushNote();
  await queue; // finish saves for the previous date first
  await ensureMigrated(); // never show or save ratings from before the 1–6 scale
  const [entry, body, feelings, impacts, meds, tags, bleedingFields, open, before] = await Promise.all([
    getEntry(date), getList('body'), getList('feelings'), getList('impacts'), getList('meds'), getList('tags'),
    getBleedingFields(), getSetting('todaySections', null),
    getEntries(undefined, addDays(date, -1)), // for cycle-start detection
  ]);
  if (guideShown === null) guideShown = !!(await getSetting('todayGuideShown', null));
  state = {
    date, entry, bleedingFields,
    before: before.filter((e) => isFlow(e.bleeding) || typeof e.cycleStart === 'boolean'), // all that cycle starts depend on
    open: { ...SECTION_DEFAULT_OPEN, ...(open || {}) },
    refs: { meta: {}, rows: {}, rated: {}, fill: null, note: null, support: null },
  };

  // Header + date bar
  const t = todayKey();
  $('#today-date').textContent = longDate(date);
  $('#h-today').textContent = titleFor(date);
  $('#today-jump').hidden = date === t;
  const input = $('#day-input');
  input.max = t;
  input.value = date;
  setNextDisabled(date >= t);
  updateShortDate(date);
  updateDayStatus();

  // Form
  const support = h('div', { class: 'entry-support' });
  state.refs.support = support;
  const form = $('#entry-form');
  form.replaceChildren(
    section('body', 'Body', ratingSection('body', body)),
    section('feelings', 'Feelings', ratingSection('feelings', feelings)),
    support,
    section('bleeding', 'Bleeding', bleedingSection()),
    section('impacts', 'Impacts', checkSection('impacts', impacts, 'No impacts listed.')),
    section('meds', 'Medications & supplements', medsSection(meds)),
    section('note', 'Note', noteSection()),
    section('tags', 'Tags', tagSection(tags)),
    quickFill(),
  );
  updateSummaries();
  await syncSupportCard(support, date, entry);
  maybeShowGuide();
}

/**
 * First-use guide, shown once ever: the first unrated bar in an open section fills to 3 and back
 * (skipped with reduced motion), with a caption underneath. Waits for the welcome splash to close.
 */
let guideShown = null;
function maybeShowGuide() {
  if (guideShown) return;
  const row = [...document.querySelectorAll('#entry-form .entry-section[open] .rating-row')]
    .find((r) => r.dataset.value === '');
  if (!row) return; // try again on a later visit
  guideShown = true;
  setSetting('todayGuideShown', new Date().toISOString()).catch(() => {});
  row.after(h('p', { class: 'rating-guide', id: 'rating-guide', text: 'Slide or tap to rate how you felt.' }));
  const splash = $('#splash');
  const play = () => setTimeout(() => row.preview(), 500);
  if (!splash || splash.hidden) { play(); return; }
  const mo = new MutationObserver(() => { if (splash.hidden) { mo.disconnect(); play(); } });
  mo.observe(splash, { attributes: true, attributeFilter: ['hidden'] });
}

function goTo(date) {
  const t = todayKey();
  if (!isValidKey(date)) date = t;
  if (date > t) date = t;
  const hash = date === t ? '#today' : `#today/${date}`;
  if (location.hash !== hash) history.replaceState(null, '', hash);
  return render(date);
}

function wire() {
  if (wired) return;
  wired = true;
  $('#day-prev').addEventListener('click', () => goTo(shiftDate(state.date, -1)));
  $('#day-next').addEventListener('click', (e) => {
    if (e.currentTarget.getAttribute('aria-disabled') === 'true') return; // today: no future days
    goTo(shiftDate(state.date, 1));
  });
  $('#day-input').addEventListener('change', (e) => { if (e.target.value) goTo(e.target.value); });
  $('#day-input').addEventListener('input', (e) => { if (e.target.value) updateShortDate(e.target.value); });
  $('#entry-form').addEventListener('submit', (e) => e.preventDefault());
  // Save a half-typed note if the app is hidden or closed.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushNote(); });
  window.addEventListener('pagehide', flushNote);
}

/** Called by the router: `param` is an optional "YYYY-MM-DD" from #today/<date>. */
export function showToday(param) {
  wire();
  return goTo(param || todayKey());
}

/** Called by the router when leaving Today. */
export function leaveToday() {
  flushNote();
}
