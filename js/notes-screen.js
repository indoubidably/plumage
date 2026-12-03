/**
 * PlumAge — Notes (#notes, linked from Calendar and Trends).
 * Every day with a note or tags, newest first: date, note, tags. Tap one to open that day in Today.
 * Search matches note text and tag names (case and accents ignored; every word must match). Filter by one tag.
 */
import { getEntries } from './db.js';
import { getList, ensureMigrated } from './config.js';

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
  el.append(...children.flat().filter((c) => c != null));
  return el;
}
const $ = (sel) => document.querySelector(sel);

/** Lower case, accents removed, curly quotes straightened: what search compares. */
export const fold = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[‘’]/g, "'").toLowerCase();

/** Pure: entries → rows { date, note, tags: [{ id, name }] } for days with a note or tags, newest first. */
export function noteRows(entries, tagList) {
  const names = new Map(tagList.map((t) => [t.id, t.name]));
  return entries
    .filter((e) => (typeof e.note === 'string' && e.note.trim()) || (Array.isArray(e.tags) && e.tags.length))
    .map((e) => ({
      date: e.date,
      note: typeof e.note === 'string' ? e.note.trim() : '',
      tags: (e.tags || []).filter((id) => names.has(id)).map((id) => ({ id, name: names.get(id) })),
    }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

/** Pure: rows matching every word of `query` (in the note or a tag name) and, if given, having tag `tagId`. */
export function filterRows(rows, query, tagId) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (tagId && !r.tags.some((t) => t.id === tagId)) return false;
    if (!words.length) return true;
    const hay = fold([r.note, ...r.tags.map((t) => t.name)].join('\n'));
    return words.every((w) => hay.includes(w));
  });
}

const longDate = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
};

/** The note text with each search word wrapped in <mark> (matching ignores case and accents). */
function highlighted(text, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [text];
  const folded = fold(text);
  // fold() keeps one character per character for ordinary text; if it didn't, skip highlighting.
  if (folded.length !== text.length) return [text];
  const marks = new Array(text.length).fill(false);
  for (const w of words) {
    for (let i = folded.indexOf(w); i >= 0; i = folded.indexOf(w, i + 1)) marks.fill(true, i, i + w.length);
  }
  const out = [];
  let i = 0;
  while (i < text.length) {
    let j = i;
    while (j < text.length && marks[j] === marks[i]) j++;
    out.push(marks[i] ? h('mark', { text: text.slice(i, j) }) : text.slice(i, j));
    i = j;
  }
  return out;
}

let state = { rows: [], query: '', tag: '' };
let wired = false;
let searchTimer = 0;

function renderTags() {
  const used = new Map();
  for (const r of state.rows) for (const t of r.tags) used.set(t.id, t.name);
  if (state.tag && !used.has(state.tag)) state.tag = '';
  const box = $('#notes-tag-filter');
  box.hidden = used.size === 0;
  const options = [{ id: '', name: 'All' }, ...[...used].map(([id, name]) => ({ id, name }))];
  $('#notes-tag-options').replaceChildren(...options.map((o) => {
    const input = h('input', { type: 'radio', name: 'notes-tag', value: o.id });
    input.checked = o.id === state.tag;
    input.addEventListener('change', () => { if (input.checked) { state.tag = o.id; renderList(); } });
    return h('label', { class: 'chip' }, input, h('span', { text: o.name }));
  }));
}

function renderList() {
  const list = $('#notes-list');
  const shown = filterRows(state.rows, state.query, state.tag);
  const total = state.rows.length;
  const filtered = Boolean(state.query.trim() || state.tag);
  const plural = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
  $('#notes-count').textContent = !total ? '' : filtered ? `${shown.length} of ${plural(total)} match.` : `${plural(total)} with notes or tags.`;

  if (!total) {
    list.replaceChildren();
    $('#notes-empty').hidden = false;
    $('#notes-empty').textContent = 'No notes yet. Write a note or add tags on Today and they will show up here.';
    return;
  }
  if (!shown.length) {
    $('#notes-empty').hidden = false;
    $('#notes-empty').replaceChildren(
      h('span', { text: 'Nothing matches. ' }),
      h('button', { class: 'btn btn-quiet', type: 'button', text: 'Clear search and filter', onclick: clearFilters }));
    list.replaceChildren();
    return;
  }
  $('#notes-empty').hidden = true;
  list.replaceChildren(...shown.map((r) => h('li', {},
    h('a', { class: 'note-item', href: `#today/${r.date}` },
      h('span', { class: 'note-date', text: longDate(r.date) }),
      r.note
        ? h('span', { class: 'note-text' }, highlighted(r.note, state.query))
        : h('span', { class: 'note-text note-none', text: 'No note' }),
      r.tags.length
        ? h('span', { class: 'note-tags' }, h('span', { class: 'visually-hidden', text: 'Tags: ' }),
          r.tags.map((t) => h('span', { class: 'note-tag', text: t.name })))
        : null))));
}

function clearFilters() {
  state.query = '';
  state.tag = '';
  $('#notes-search').value = '';
  renderTags();
  renderList();
  $('#notes-search').focus();
}

function wire() {
  if (wired) return;
  wired = true;
  $('#notes-search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.query = e.target.value; renderList(); }, 150);
  });
}

/** Called by the router. Keeps the search and filter while coming back from a day. */
export async function showNotes() {
  wire();
  await ensureMigrated();
  const [entries, tags] = await Promise.all([getEntries(), getList('tags')]);
  state.rows = noteRows(entries, tags);
  state.query = $('#notes-search').value;
  renderTags();
  renderList();
}
