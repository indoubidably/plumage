/*
 * PlumAge — Doctor summary screen (#summary, from a button on Trends).
 *
 * Setup (optional name, date of birth, "Prepared for"; range; what to include), a live preview of the
 * report as real HTML (headings, tables, text summaries for each chart), and output:
 *   Share  → builds the PDF and opens the system share sheet (Web Share API with files), after a warning
 *            that the file leaves the phone once sent;
 *   Download PDF and Print → where file sharing isn't supported (and always offered as alternatives).
 * Nothing is sent anywhere by the app; the person chooses where the file goes.
 * Name and date of birth are saved only with "Remember on this device" (setting `summaryProfile`);
 * "Prepared for" is never saved.
 */
import { getEntries, getSetting, setSetting, deleteSetting, toDateKey } from './db.js';
import { ensureMigrated, getList } from './config.js';
import { summarizeCycles, addDays } from './cycles.js';
import {
  SUMMARY_RANGES, INCLUDE, buildSummary, summaryRange, headerLines, SCALE_LINE, levelCell, topSentence, heatSentence,
  bleedSentences, cycleRows, medLine, medTitle, medTimesText, footerText, DISCLAIMER, fileName, fmtDate, fmtShort, fmtMD, PRESENT_MIN, balancedChunks,
} from './summary-data.js';
import {
  SvgPainter, NullPainter, drawGrid, heatColumns, drawLines, drawSample, drawBleedStrip,
} from './summary-draw.js';
import { makeSummaryPdf, LABEL_W } from './summary-pdf.js';
import { canEncode } from './pdf.js';
import { SCALE, IS_BLEEDING } from './entry.js';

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
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}
const $ = (sel) => document.querySelector(sel);
const PROFILE_KEY = 'summaryProfile';
const CHART_W = 516; // chart width in points, same as the PDF's content width

/* ---------- State ---------- */
const state = {
  range: null,
  custom: { from: null, to: null },
  include: Object.fromEntries(INCLUDE.map((i) => [i.id, i.on])),
};
let data = null;
let wired = false;
let renderTimer = null;
let saveTimer = null;
let pdfJob = null; // { key, promise } so Share can reuse a PDF built while the warning was open

/* ---------- Load ---------- */
async function load() {
  await ensureMigrated();
  const [body, feelings, meds, tags, entries] = await Promise.all([
    getList('body'), getList('feelings'), getList('meds'), getList('tags'), getEntries()]);
  const today = toDateKey(new Date());
  data = { today, entries, lists: { body, feelings, meds, tags }, cycles: summarizeCycles(entries, today) };
}

function profile() {
  return { name: $('#sum-name').value, dob: $('#sum-dob').value, preparedFor: $('#sum-for').value };
}
function currentRange() { return summaryRange(state.range, data.today, data.cycles, state.custom); }
function model() {
  const r = currentRange();
  if (!r.ok) return null;
  return buildSummary({ entries: data.entries, lists: data.lists, today: data.today, range: r, include: state.include, profile: profile() });
}

/* ---------- Setup form ---------- */
function renderRangeOptions() {
  const box = $('#sum-range-options');
  box.replaceChildren(...SUMMARY_RANGES.map((opt) => {
    const r = summaryRange(opt.id, data.today, data.cycles, opt.id === 'custom' ? { from: data.today, to: data.today } : null);
    const input = h('input', { type: 'radio', name: 'sum-range', value: opt.id, disabled: opt.cycles && !r.ok ? true : null });
    input.checked = opt.id === state.range;
    input.addEventListener('change', () => {
      if (!input.checked) return;
      state.range = opt.id;
      if (opt.id === 'custom' && !state.custom.from) state.custom = { from: addDays(data.today, -27), to: data.today };
      syncRange();
      scheduleRender();
    });
    return h('label', { class: 'chip' }, input, h('span', { text: opt.label }));
  }));
}

function syncRange() {
  const custom = state.range === 'custom';
  $('#sum-custom').hidden = !custom;
  if (custom) { $('#sum-from').value = state.custom.from; $('#sum-to').value = state.custom.to; }
  $('#sum-from').max = data.today; $('#sum-to').max = data.today;
  const r = currentRange();
  const unavailable = SUMMARY_RANGES.filter((o) => o.cycles && !summaryRange(o.id, data.today, data.cycles).ok);
  const parts = [];
  if (r.ok) parts.push(`Covers ${fmtDate(r.from)} to ${fmtDate(r.to)} · ${r.days} ${r.days === 1 ? 'day' : 'days'}.${r.note ? ` ${r.note}` : ''}`);
  else parts.push(r.reason);
  if (unavailable.length) parts.push(`${unavailable.map((o) => o.label).join(' and ')}: ${summaryRange(unavailable[0].id, data.today, data.cycles).reason}`);
  $('#sum-range-note').textContent = parts.join(' ');
}

function renderIncludes() {
  $('#sum-include').replaceChildren(...INCLUDE.map((opt) => {
    const id = `sum-inc-${opt.id}`;
    const input = h('input', { type: 'checkbox', id, 'aria-describedby': opt.id === 'notes' ? 'sum-notes-hint' : null });
    input.checked = state.include[opt.id];
    input.addEventListener('change', () => { state.include[opt.id] = input.checked; scheduleRender(); });
    const row = h('label', { class: 'check-row', for: id }, input, h('span', { text: opt.label }));
    return opt.id === 'notes'
      ? h('div', { class: 'sum-include-notes' }, row, h('p', { class: 'small muted sum-hint', id: 'sum-notes-hint', text: 'Notes can be personal. Only include them if you want your doctor to see them.' }))
      : row;
  }));
}

async function onProfileInput(e) {
  scheduleRender();
  if (e.target.id === 'sum-for') return; // never saved
  if (!$('#sum-remember').checked) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveProfile, 400);
}
async function saveProfile() {
  clearTimeout(saveTimer);
  if (!$('#sum-remember').checked) return;
  const { name, dob } = profile();
  await setSetting(PROFILE_KEY, { name: name.trim(), dob });
}

/* ---------- Preview (HTML; also what Print uses) ---------- */
function scheduleRender() {
  pdfJob = null;
  clearTimeout(renderTimer);
  renderTimer = setTimeout(renderPreview, 120);
}

function svgFigure(width, height, draw, label) {
  const p = new SvgPainter(width, height);
  draw(p);
  p.svg.setAttribute('role', 'img');
  p.svg.setAttribute('aria-label', label);
  p.svg.classList.add('report-svg');
  return h('div', { class: 'report-chart' }, p.svg);
}

function table(caption, head, rows, { rowHeader = true, cls = '' } = {}) {
  return h('div', { class: 'report-table-wrap' }, h('table', { class: `report-table ${cls}` },
    caption ? h('caption', { class: 'visually-hidden', text: caption }) : null,
    h('thead', {}, h('tr', {}, head.map((t) => h('th', { scope: 'col', text: t })))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => (i === 0 && rowHeader ? h('th', { scope: 'row', text: c }) : h('td', { text: c }))))))));
}

function levelTd(v) {
  if (v == null) return h('td', { class: 'report-level is-none' }, h('span', { class: 'visually-hidden', text: 'not rated' }));
  return h('td', { class: 'report-level' }, levelCell(v));
}

function renderPreview() {
  const m = model();
  const root = $('#sum-preview');
  if (!m) {
    root.replaceChildren(h('p', { class: 'sum-empty', text: currentRange().reason }));
    updateActions(null);
    return;
  }
  const sec = (title, ...children) => h('section', { class: 'report-section' }, h('h4', { class: 'report-h', text: title }), children);
  const note = (text) => h('p', { class: 'report-note', text });

  const head = h('header', { class: 'report-head' },
    h('img', { class: 'report-logo', src: 'img/logo-800.png', alt: 'PlumAge', width: '800', height: '400' }),
    h('h3', { class: 'report-title', text: 'Symptom summary' }),
    h('dl', { class: 'report-meta' }, headerLines(m).map(([k, v]) => h('div', {}, h('dt', { text: `${k}:` }), h('dd', { text: v })))),
    h('p', { class: 'report-scale', text: SCALE_LINE }));

  const parts = [head];
  if (m.include.overview) {
    parts.push(sec('Symptom overview', m.overview.length ? [
      note(`Typical level is the median of the days each symptom was rated. Days present counts days rated ${PRESENT_MIN} (Minimal) or higher. Symptoms never rated in this range are left out.`),
      h('div', { class: 'report-table-wrap' }, h('table', { class: 'report-table' },
        h('caption', { class: 'visually-hidden', text: 'Symptom overview, highest typical level first' }),
        h('thead', {}, h('tr', {}, ['Symptom', 'Typical level (median)', 'Highest', 'Days present (rated 2+)'].map((t) => h('th', { scope: 'col', text: t })))),
        h('tbody', {}, m.overview.map((s) => h('tr', {},
          h('th', { scope: 'row', text: s.name + (s.archived ? ' (no longer tracked)' : '') }),
          levelTd(s.median), levelTd(s.max), h('td', { class: 'report-num', text: `${s.present} of ${s.rated} rated` })))))),
    ] : note('No symptoms were rated in this range.')));
  }
  if (m.include.charts && m.heat.rows.length) {
    const cols = heatColumns(m.heat);
    const gridArgs = { columns: cols, rows: m.heat.rows, bleeding: m.heat.bleeding, x: 0, y: 0, width: CHART_W, labelW: LABEL_W };
    const gh = drawGrid(new NullPainter(), gridArgs);
    const key = h('ul', { class: 'report-key' },
      SCALE.map((s) => h('li', {}, h('span', { class: `heat-swatch l${s.value}`, 'aria-hidden': 'true', text: String(s.value) }), h('span', {}, h('span', { class: 'visually-hidden', text: `${s.value} ` }), s.label))),
      h('li', {}, h('span', { class: 'heat-swatch is-empty', 'aria-hidden': 'true' }), h('span', { text: 'Not rated' })),
      ['spotting', 'light', 'medium', 'heavy'].map((b) => h('li', {}, h('span', { class: 'heat-key-bleed', 'aria-hidden': 'true' }, h('span', { class: `heat-bleed b-${b}` })),
        h('span', { text: b[0].toUpperCase() + b.slice(1) }))));
    const chartParts = [
      h('h5', { class: 'report-h2', text: m.heat.weekly ? 'Heatmap by week' : 'Heatmap by day' }),
      note(heatSentence(m)),
      key,
      svgFigure(CHART_W, gh + 2, (p) => drawGrid(p, gridArgs), `Heatmap. ${heatSentence(m)}`),
    ];
    if (m.top.length) {
      const sentences = m.top.map((s) => topSentence(s, m));
      chartParts.push(
        h('h5', { class: 'report-h2', text: `Top ${m.top.length === 1 ? 'symptom' : `${m.top.length} symptoms`} over time` }),
        svgFigure(CHART_W, 152, (p) => drawLines(p, { dayKeys: m.days, series: m.top, bleeding: m.bleed.values, x: 0, y: 0, width: CHART_W, height: 150 }),
          `Line chart of the top ${m.top.length}. ${sentences.join(' ')}`),
        h('ul', { class: 'report-legend' }, m.top.map((s, si) => {
          const p = new SvgPainter(26, 8);
          drawSample(p, si, 2, 4, 22);
          p.svg.setAttribute('aria-hidden', 'true');
          return h('li', {}, p.svg, h('span', { text: sentences[si] }));
        })),
        note('Gaps are days not rated. Shaded columns are days with bleeding. Axis: 1 Not at all to 6 Extreme.'));
    }
    parts.push(sec('Charts', chartParts));
  }
  if (m.include.bleeding) {
    const sentences = bleedSentences(m);
    const rows = cycleRows(m);
    parts.push(sec('Bleeding and cycles',
      svgFigure(CHART_W, 42, (p) => drawBleedStrip(p, { dayKeys: m.days, values: m.bleed.values, startIdx: m.bleed.startIndex, x: 0, y: 0, width: CHART_W }),
        `Bleeding by day. ${sentences.join(' ')}`),
      h('ul', { class: 'report-key report-bleed-key' },
        ['spotting', 'light', 'medium', 'heavy'].map((b) => h('li', {}, h('span', { class: `report-bar b-${b}`, 'aria-hidden': 'true' }),
          h('span', { text: `${b[0].toUpperCase() + b.slice(1)}` }))),
        h('li', {}, h('span', { class: 'report-start-mark', 'aria-hidden': 'true' }), h('span', { text: 'Period start' })),
        h('li', { class: 'visually-hidden' }, 'Taller bars mean heavier flow.')),
      sentences.map((s) => h('p', { class: 'report-p', text: s })),
      rows.length ? table('Cycles in this range', ['Cycle start', 'Ends', 'Length', 'Note'], rows.map((r) => [r.start, r.end, r.length, r.note])) : null,
      note('Cycle length counts from one period start to the next. A cycle is marked uncertain when some of its days have nothing recorded.')));
  }
  if (m.include.cycleDay) {
    parts.push(sec('By cycle day', m.cycleTables.length ? [
      note('Rows are symptoms; columns are cycle days counted from each period start (day 1). Numbers are ratings on the 1–6 scale; blank means not rated.'),
      m.cycleTables.map((t) => [
        h('h5', { class: 'report-h2', text: `Cycle starting ${fmtDate(t.start)}${t.inProgress ? ` (in progress, day ${t.days.at(-1).cycleDay})` : ` (${t.length} days)`}${t.partial ? ', from the start of this range' : ''}` }),
        balancedChunks(t.days.length).map(([a, b]) => cycleDayTable(t, a, b)),
      ]),
    ] : note('No period start is recorded for this range, so cycle days can’t be counted.')));
  }
  if (m.include.meds) {
    parts.push(sec('Medications and supplements', m.meds.length
      ? table('Medications and supplements logged in this range', ['Medication or supplement', 'Schedule', 'Days logged', 'AM / PM (days)', 'Dates'],
        m.meds.map((md) => [medTitle(md), md.schedule, String(md.days), medTimesText(md) || '—', medLine(md).replace(/^\d+ days?: /, '')]))
      : note('No medications or supplements recorded in this range.')));
  }
  if (m.include.notes) {
    parts.push(sec('Notes', m.notes.length
      ? table('Notes in this range', ['Date', 'Note', 'Tags'], m.notes.map((n) => [fmtShort(n.date), n.note, n.tags.join(', ')]), { cls: 'report-notes' })
      : note('No notes in this range.')));
  }
  parts.push(h('footer', { class: 'report-foot' }, h('p', { text: footerText(m) }), h('p', { text: DISCLAIMER })));
  root.replaceChildren(h('article', { class: 'report', 'aria-labelledby': 'report-title-id' }, parts));
  root.querySelector('.report-title').id = 'report-title-id';
  updateActions(m);
}


function cycleDayTable(t, a, b) {
  const days = t.days.slice(a, b);
  return h('div', { class: 'report-table-wrap report-cd-wrap' }, h('table', { class: 'report-cd' },
    h('caption', { class: 'visually-hidden', text: `Cycle starting ${fmtDate(t.start)}, cycle days ${days[0].cycleDay} to ${days.at(-1).cycleDay}` }),
    h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: 'Cycle day' }),
      days.map((d) => h('th', { scope: 'col', abbr: `Day ${d.cycleDay}, ${fmtShort(d.date)}` },
        h('span', { class: 'report-cd-day', text: String(d.cycleDay) }),
        d.cycleDay % 7 === 1 || d === days[0] ? h('span', { class: 'report-cd-date', text: fmtMD(d.date) }) : null)))),
    h('tbody', {},
      h('tr', { class: 'report-cd-bleed' }, h('th', { scope: 'row', text: 'Bleeding' }),
        t.bleeding.slice(a, b).map((v) => h('td', {}, IS_BLEEDING(v) ? [h('span', { class: `heat-bleed b-${v}`, 'aria-hidden': 'true' }), h('span', { class: 'visually-hidden', text: v })] : null))),
      t.rows.map((r) => h('tr', {}, h('th', { scope: 'row', text: r.name }),
        r.cells.slice(a, b).map((v) => (v == null ? h('td', {}) : h('td', { class: `report-cd-cell l${v}`, text: String(v) }))))))));
}

/* ---------- Output: share, download, print ---------- */
function canShareFiles() {
  try {
    return !!navigator.canShare && navigator.canShare({ files: [new File([new Uint8Array([37])], 'x.pdf', { type: 'application/pdf' })] });
  } catch { return false; }
}

function updateActions(m) {
  const ready = !!m;
  const share = canShareFiles();
  $('#sum-share').hidden = !share;
  $('#sum-download').classList.toggle('btn-primary', !share);
  $('#sum-download').classList.toggle('btn-secondary', share);
  for (const b of ['#sum-share', '#sum-download', '#sum-print']) $(b).disabled = !ready;
  const odd = ready ? unsupportedText(m) : [];
  $('#sum-charset').hidden = !odd.length;
  if (odd.length) $('#sum-charset').textContent = `Some characters (in ${odd.join(', ')}) can't go into the PDF and will show as "?". Print keeps them as typed.`;
  $('#sum-filename').textContent = ready ? fileName(m) : '';
}

function unsupportedText(m) {
  const where = [];
  if (!canEncode(m.profile.name) || !canEncode(m.profile.preparedFor)) where.push('your details');
  if (m.include.overview && m.overview.some((s) => !canEncode(s.name))) where.push('symptom names');
  if (m.include.meds && m.meds.some((x) => !canEncode(medTitle(x)))) where.push('medications');
  if (m.include.notes && m.notes.some((n) => !canEncode(n.note) || n.tags.some((t) => !canEncode(t)))) where.push('notes');
  return where;
}

let logoCache = null;
async function logoJpeg() {
  if (logoCache) return logoCache;
  try {
    const img = new Image();
    img.src = 'img/logo-800.png';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 480; c.height = 240;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
    logoCache = { bytes: new Uint8Array(await blob.arrayBuffer()), width: c.width, height: c.height };
  } catch (err) {
    console.warn('PlumAge: wordmark not added to the PDF', err);
    logoCache = null;
  }
  return logoCache;
}

/** Builds the PDF File for the current settings (reused while nothing changes). */
function pdfFile() {
  const m = model();
  const key = JSON.stringify([state, profile()]);
  if (pdfJob?.key === key) return pdfJob.promise;
  const promise = (async () => {
    const bytes = makeSummaryPdf(m, { logo: await logoJpeg() });
    return new File([bytes], fileName(m), { type: 'application/pdf' });
  })();
  pdfJob = { key, promise };
  return promise;
}

function status(text) {
  const el = $('#sum-status');
  el.textContent = '';
  setTimeout(() => { el.textContent = text; }, 50);
}

function openShareWarning() {
  pdfFile().catch(() => {}); // start building while the person reads
  const dlg = $('#sum-confirm');
  if (typeof dlg.showModal === 'function') dlg.showModal(); else dlg.setAttribute('open', '');
  $('#sum-confirm-cancel').focus();
}
function closeShareWarning() {
  const dlg = $('#sum-confirm');
  if (dlg.open) (typeof dlg.close === 'function' ? dlg.close() : dlg.removeAttribute('open'));
}

async function share() {
  closeShareWarning();
  try {
    const file = await pdfFile();
    await navigator.share({ files: [file], title: 'PlumAge summary' });
    status('Shared.');
  } catch (err) {
    if (err?.name === 'AbortError') { status('Sharing cancelled. Nothing was sent.'); return; }
    console.error('PlumAge: could not share the summary', err);
    status("Couldn't open sharing on this device. Try Download PDF instead.");
  } finally {
    $('#sum-share').focus();
  }
}

async function download() {
  try {
    const file = await pdfFile();
    const url = URL.createObjectURL(file);
    const a = h('a', { href: url, download: file.name, hidden: true });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    status(`Saved as "${file.name}".`);
  } catch (err) {
    console.error('PlumAge: could not make the PDF', err);
    status("Couldn't make the PDF. Please try again.");
  }
}

let printSheet = null;

function print() {
  const m = model();
  if (!m) return;
  // Footer on every printed page where the browser supports page margin boxes (Chrome, Edge, Firefox).
  const css = (s) => `"${s.replace(/["\\]/g, '\\$&')}"`;
  // A constructed stylesheet, not a <style> element: the page's CSP (style-src 'self') blocks inline <style>,
  // but stylesheets built through the CSSOM are allowed.
  if (!printSheet) {
    printSheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, printSheet];
  }
  printSheet.replaceSync(`@page { size: letter; margin: 16mm 16mm 20mm;
    @bottom-left { content: ${css(`${footerText(m)}  ·  ${DISCLAIMER}`)}; font: 7.5pt Helvetica, Arial, sans-serif; color: #5E4D56; }
    @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 7.5pt Helvetica, Arial, sans-serif; color: #5E4D56; } }`);
  document.documentElement.classList.add('printing-summary');
  window.print();
  setTimeout(() => document.documentElement.classList.remove('printing-summary'), 500);
}

/* ---------- Entry point ---------- */
function wire() {
  if (wired) return;
  wired = true;
  for (const id of ['#sum-name', '#sum-dob', '#sum-for']) $(id).addEventListener('input', onProfileInput);
  $('#sum-name').addEventListener('change', saveProfile);
  $('#sum-dob').addEventListener('change', saveProfile);
  $('#sum-remember').addEventListener('change', async (e) => {
    if (e.target.checked) { await saveProfile(); $('#sum-remember-status').textContent = 'Your name and date of birth will be filled in next time.'; }
    else { await deleteSetting(PROFILE_KEY); $('#sum-remember-status').textContent = 'Removed from this device.'; }
  });
  const onCustom = () => {
    state.custom = { from: $('#sum-from').value, to: $('#sum-to').value };
    syncRange();
    scheduleRender();
  };
  $('#sum-from').addEventListener('change', onCustom);
  $('#sum-to').addEventListener('change', onCustom);
  $('#sum-share').addEventListener('click', openShareWarning);
  $('#sum-confirm-continue').addEventListener('click', share);
  $('#sum-confirm-cancel').addEventListener('click', () => { closeShareWarning(); status('Nothing was shared.'); $('#sum-share').focus(); });
  $('#sum-confirm').addEventListener('cancel', () => status('Nothing was shared.'));
  $('#sum-download').addEventListener('click', download);
  $('#sum-print').addEventListener('click', print);
  window.addEventListener('afterprint', () => document.documentElement.classList.remove('printing-summary'));
}

/** Called by the router each time the screen opens. */
export async function showSummary() {
  wire();
  await load();
  const saved = await getSetting(PROFILE_KEY, null);
  if (saved) {
    $('#sum-name').value = saved.name || '';
    $('#sum-dob').value = saved.dob || '';
  }
  $('#sum-remember').checked = !!saved;
  $('#sum-remember-status').textContent = '';
  $('#sum-dob').max = data.today;
  if (!state.range || (SUMMARY_RANGES.find((o) => o.id === state.range)?.cycles && !currentRange().ok)) {
    state.range = summaryRange('cycle1', data.today, data.cycles).ok ? 'cycle1' : '4w';
  }
  renderRangeOptions();
  syncRange();
  renderIncludes();
  renderPreview();
}
