/* PlumAge — Today: the daily entry form, for today or any past date. Autosaves every change. */
import { getEntry, saveEntry, deleteEntry, toDateKey, fromDateKey, getSetting, setSetting } from './db.js';
import { getList, getBleedingFields, BLEEDING_FIELDS, ensureMigrated } from './config.js';
import { syncSupportCard } from './support.js';
import { BLEEDING_LEVELS, IS_BLEEDING, isEmptyEntry, SCALE, isRating } from './entry.js';

/* ---------- DOM helpers ---------- */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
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
function saveNote(value) {
  const current = state.entry?.note ?? '';
  if (value === current) return;
  commit({ note: value.trim() === '' ? undefined : value });
}

/* ---------- Shared controls ---------- */

/**
 * A radio group whose selected option can be tapped again (or "Clear"ed) to go back to unset.
 * `layout`: 'scale' (the 1–6 rating scale: one row of six number + label chips) or 'words' (wrapping chips).
 */
function choiceGroup({ id, legend, legendExtra, options = SCALE, value, onChange, layout = 'scale', describedBy }) {
  const fs = h('fieldset', { class: `rating entry-choice${layout === 'words' ? ' is-words' : ''}`, 'data-value': value ?? '' });
  const name = `c-${id}`;
  const inputs = [];
  const clearBtn = h('button', {
    class: 'btn btn-quiet choice-clear', type: 'button', hidden: value == null,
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
    if (layout !== 'scale') return h('label', { class: 'chip' }, input, h('span', { text: opt.label }));
    // Number + label; the label shortens on narrow screens, but screen readers always hear the full one.
    input.setAttribute('aria-label', `${opt.value}, ${opt.label}`);
    return h('label', { class: 'chip scale-chip' }, input,
      h('span', { class: 'scale-face', 'aria-hidden': 'true' },
        h('span', { class: 'scale-num', text: String(opt.value) }),
        h('span', { class: 'scale-word scale-long', text: opt.label }),
        h('span', { class: 'scale-word scale-short', text: opt.short })));
  });

  // Clear sits in the legend row; the group's accessible name is just the item name.
  const nameId = `${name}-name`;
  fs.setAttribute('aria-labelledby', nameId);
  fs.append(
    h('legend', {}, h('span', { class: 'choice-name' }, h('span', { id: nameId, text: legend }), legendExtra || null), clearBtn),
    h('div', { class: layout === 'scale' ? 'chips scale-chips' : 'choice-chips', ...(describedBy ? { 'aria-describedby': describedBy } : {}) }, chips),
  );
  fs.setValue = (v) => {
    inputs.forEach((i) => { i.checked = v != null && i.value === String(v); });
    fs.dataset.value = v == null ? '' : String(v);
    clearBtn.hidden = v == null;
  };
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
    const fs = choiceGroup({
      id: `${key}-${safeId(item.id)}`,
      legend: item.name,
      legendExtra: archivedNote(item),
      value: isRating(ratings()[item.id]) ? ratings()[item.id] : null,
      describedBy: `${key}-scale`,
      onChange: (v) => {
        const next = { ...ratings() };
        if (v == null) delete next[item.id]; else next[item.id] = Number(v);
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
    h('p', { class: 'small muted entry-scale', id: `${key}-scale`,
      text: `${SCALE.map((s) => `${s.value}\u00a0${s.label}`).join(' · ')}. Tap a selected rating again to clear it.` }),
    rows,
  ];
}

function bleedingSection() {
  const e = () => state.entry || {};
  const details = h('div', { class: 'bleeding-details' });
  const flow = choiceGroup({
    id: 'bleeding', legend: 'Flow', layout: 'words', options: BLEEDING_LEVELS, value: e().bleeding,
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
      details.append(choiceGroup({
        id: 'cramp', legend: 'Cramp pain', value: isRating(det().crampPain) ? det().crampPain : null,
        onChange: (v) => setDetail('crampPain', v == null ? null : Number(v)),
      }));
    } else {
      const cur = det()[f.key];
      details.append(choiceGroup({
        id: f.key, legend: f.label, layout: 'words', options: yesNo,
        value: cur == null ? null : (cur ? 'yes' : 'no'),
        onChange: (v) => setDetail(f.key, v == null ? null : v === 'yes'),
      }));
    }
  }
  details.hidden = !IS_BLEEDING(e().bleeding);
  const hint = enabled.length ? null
    : h('p', { class: 'small muted' }, 'Questions about clots, flooding and cramp pain can be turned on in ', h('a', { href: '#settings', text: 'Settings' }), '.');
  return [flow, details, hint];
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
  m.bleeding.textContent = level ? level.label : 'Not recorded';
  m.impacts.textContent = e.impacts?.length ? `${e.impacts.length} checked` : '';
  m.meds.textContent = e.meds?.length ? `${e.meds.length} checked` : '';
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
  const [entry, body, feelings, impacts, meds, tags, bleedingFields, open] = await Promise.all([
    getEntry(date), getList('body'), getList('feelings'), getList('impacts'), getList('meds'), getList('tags'),
    getBleedingFields(), getSetting('todaySections', null),
  ]);
  state = {
    date, entry, bleedingFields,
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
  $('#day-next').disabled = date >= t;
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
    section('meds', 'Medications & supplements', checkSection('meds', meds, 'No medications or supplements yet.')),
    section('note', 'Note', noteSection()),
    section('tags', 'Tags', tagSection(tags)),
    quickFill(),
  );
  updateSummaries();
  await syncSupportCard(support, date, entry);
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
  $('#day-next').addEventListener('click', () => goTo(shiftDate(state.date, 1)));
  $('#day-input').addEventListener('change', (e) => { if (e.target.value) goTo(e.target.value); });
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
