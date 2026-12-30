// Tests for tests/summary.html (a file, not inline: the page has a strict CSP).
import * as S from '../js/summary-data.js';
import { makeSummaryPdf } from '../js/summary-pdf.js';
import { encode, canEncode, textWidth, wrap } from '../js/pdf.js';
import { summarizeCycles, addDays } from '../js/cycles.js';
const results = document.getElementById('results');
let passed = 0, failed = 0;
function ok(cond, name) {
  const li = document.createElement('li');
  li.textContent = (cond ? 'PASS ' : 'FAIL ') + name;
  results.append(li);
  cond ? passed++ : failed++;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const latin1 = (bytes) => Array.from(bytes, (b) => String.fromCharCode(b)).join('');

// Fixture: today 2026-12-02; starts Sep 1, Oct 1, Nov 5; a few ratings, meds, notes.
const today = '2026-12-02';
const lists = {
  body: [{ id: 'hf', name: 'Hot flashes' }, { id: 'ns', name: 'Night sweats' }, { id: 'hd', name: 'Headache' }, { id: 'old', name: 'Old thing', archived: true }],
  feelings: [{ id: 'ax', name: 'Anxious' }],
  meds: [{ id: 'm1', name: 'Magnesium', dose: '200 mg', schedule: 'daily', times: ['am', 'pm'] }, { id: 'm2', name: 'Unused', schedule: 'asNeeded' }, { id: 'm3', name: 'Ibuprofen', schedule: 'asNeeded' }],
  tags: [{ id: 't1', name: 'Stress' }],
};
const entries = [];
const put = (date, f) => entries.push({ date, ...f });
put('2026-09-01', { bleeding: 'heavy' });
put('2026-10-01', { bleeding: 'medium' });
put('2026-11-05', { bleeding: 'heavy', ratings: { hf: 4, ns: 1 }, meds: ['m1@am'] });
put('2026-11-06', { bleeding: 'light', ratings: { hf: 6, ns: 2, ax: 3 }, meds: ['m1@am', 'm1@pm', 'm3'], note: 'Bad night', tags: ['t1'] });
put('2026-11-07', { ratings: { hf: 2, ns: 2, ax: 3, old: 5 }, meds: ['m1@pm'] });
put('2026-11-20', { bleeding: 'spotting', ratings: { hf: 1, ax: 0 } });
put('2026-12-01', { ratings: { ax: 5 }, meds: ['m1@am'], note: 'Café ☕ visit' });
const cyc = summarizeCycles(entries, today);

try {
  // Ranges
  const r1 = S.summaryRange('cycle1', today, cyc);
  ok(r1.ok && r1.from === '2026-10-01' && r1.to === today, 'Last cycle: start of the last full cycle to today');
  const r3 = S.summaryRange('cycle3', today, cyc);
  ok(!r3.ok && /Needs 4 recorded period starts/.test(r3.reason), `Last 3 cycles unavailable with 2 full cycles ("${r3.reason}")`);
  ok(S.summaryRange('4w', today, cyc).from === '2026-11-05' && S.summaryRange('6m', today, cyc).days === 182, '4 weeks = 28 days; 6 months = 182');
  ok(!S.summaryRange('custom', today, cyc, { from: '2026-12-01', to: '2026-12-09' }).ok, 'custom range cannot pass today');

  const m = S.buildSummary({ entries, lists, today, range: S.summaryRange('4w', today, cyc), include: { overview: true, charts: true, bleeding: true, cycleDay: true, meds: true, notes: true }, profile: { name: ' Alex Sample ', dob: '1970-01-15', preparedFor: '' } });
  ok(m.range.days === 28 && m.daysLogged === 5, 'days logged counts days with an entry');
  ok(eq(m.overview.map((s) => s.name), ['Old thing', 'Hot flashes', 'Anxious', 'Night sweats']), `overview sorted by typical level, never-rated left out (${m.overview.map((s) => s.name).join(', ')})`);
  const hf = m.overview.find((s) => s.id === 'hf');
  ok(hf.median === 3 && hf.max === 6 && hf.present === 3 && hf.rated === 4, 'Hot flashes: median 3, highest 6, present 3 of 4 (rated 2+)');
  ok(m.overview.find((s) => s.id === 'ax').rated === 3, 'invalid rating (0) is not counted');
  ok(!m.heat.weekly && m.heat.columns.length === 28, 'heatmap daily for 4 weeks');
  const m6 = S.buildSummary({ entries, lists, today, range: S.summaryRange('6m', today, cyc), include: {}, profile: {} });
  ok(m6.heat.weekly && m6.heat.columns.length === 26, 'heatmap by week for 6 months (26 columns)');
  ok(m.heat.rows.find((r) => r.id === 'hf').cells[0] === 4 && m.heat.rows.find((r) => r.id === 'hf').cells[3] === null, 'heat cells: rating or null (never 0 or 1)');
  ok(m.top.length === 3 && m.top[1].name === 'Hot flashes', 'top 3 for the line chart');
  ok(m.bleed.days === 3 && eq(m.bleed.starts.map((s) => s.date), ['2026-11-05']), 'bleeding days and starts in range');
  ok(m.bleed.gap.days === 26 && m.bleed.gap.from === '2026-11-07' && m.bleed.gap.ongoing, 'longest stretch without period bleeding: 26 days, ongoing (spotting does not end it)');
  ok(m.bleed.current?.start === '2026-11-05' && m.bleed.current.cycleDay === 28, 'current cycle in range');
  ok(m.cycleTables.length === 1 && m.cycleTables[0].days[0].cycleDay === 1 && m.cycleTables[0].days.at(-1).cycleDay === 28 && m.cycleTables[0].inProgress, 'by-cycle-day: cycle from Nov 5, days 1–28, in progress');
  const mc = S.buildSummary({ entries, lists, today, range: { from: '2026-10-10', to: today }, include: {}, profile: {} });
  ok(mc.cycleTables[0].start === '2026-10-01' && mc.cycleTables[0].days[0].cycleDay === 10 && mc.cycleTables[0].partial, 'a cycle that began before the range keeps its true cycle-day numbers');
  ok(eq(m.meds.map((x) => [x.name, x.days]), [['Magnesium', 4], ['Ibuprofen', 1]]) && S.runsText(m.meds[0].runs) === 'Nov 5–7, Dec 1', 'medications: days logged and date runs (unused left out)');
  const mg = m.meds[0];
  ok(mg.am === 3 && mg.pm === 2 && S.medTimesText(mg) === 'AM 3 · PM 2' && S.medTitle(mg) === 'Magnesium, 200 mg' && mg.schedule === 'Daily, AM and PM', 'medications: AM and PM counted separately, with dose and schedule');
  ok(m.meds[1].schedule === 'As needed' && S.medTimesText(m.meds[1]) === '', 'medications: as-needed has no AM/PM split');
  ok(m.notes.length === 2 && eq(m.notes[0].tags, ['Stress']), 'notes with tags');

  // Text
  const hl = S.headerLines(m);
  ok(eq(hl.map((l) => l[0]), ['Name', 'Date of birth', 'Prepared on', 'Covers', 'Days logged']) && hl[0][1] === 'Alex Sample' && hl[1][1] === 'January 15, 1970' && hl[2][1] === 'December 2, 2026', 'header: only filled lines; "Prepared on December 2, 2026"');
  ok(S.SCALE_LINE === 'Ratings use a 1–6 scale: 1 Not at all, 2 Minimal, 3 Mild, 4 Moderate, 5 Severe, 6 Extreme.', 'scale line');
  ok(S.fileName(m) === 'PlumAge summary Alex Sample 2026-12-02.pdf', 'file name with name');
  ok(S.fileName({ ...m, profile: { name: '' }, prepared: today }) === 'PlumAge summary 2026-12-02.pdf', 'file name without name');
  ok(S.fileName({ ...m, profile: { name: 'A/B: "C"' } }) === 'PlumAge summary AB C 2026-12-02.pdf', 'file name drops characters files cannot hold');
  ok(S.levelCell(3.5) === '3.5 Mild to Moderate' && S.levelCell(null) === '', 'level text, including halves');
  ok(!/uncertain|not recorded|nothing recorded/i.test(JSON.stringify([S.bleedSentences(m6), S.cycleRows(m6)])) && S.cycleRows(m6)[0].length === '30 days', 'cycles: plain lengths, no uncertainty text');
  ok(!S.bleedSentences(m).join(' ').match(/predict|late|overdue|next period|average|abnormal/i), 'no predictions or judgements');

  // PDF basics
  ok(eq(encode('é–€'), [233, 150, 128]) && canEncode('Café – €5') && !canEncode('☕') && encode('☕')[0] === 63, 'WinAnsi encoding; unsupported characters become "?"');
  ok(Math.abs(textWidth('Hello', 'regular', 10) - 22.78) < 0.01, 'Helvetica widths (Hello = 22.78pt at 10pt)');
  ok(wrap('one two three four', 'regular', 10, 40).length > 1 && wrap('a\nb', 'regular', 10, 100).length === 2, 'wrapping');

  const bytes = makeSummaryPdf(m, {});
  const text = latin1(bytes);
  ok(text.startsWith('%PDF-1.4') && text.trimEnd().endsWith('%%EOF'), 'PDF header and end');
  const pages = (text.match(/\/Type \/Page /g) || []).length;
  ok(pages >= 1 && pages <= 4, `PDF pages: ${pages}`);
  ok(text.includes(`(Page 1 of ${pages})`) && text.includes(`(Page ${pages} of ${pages})`), 'footer page numbers on every page');
  ok((text.match(/\(Created with PlumAge, a personal tracking tool. Not a diagnosis.\)/g) || []).length === pages, 'disclaimer on every page');
  ok((text.match(/\(Alex Sample \\267 Prepared on December 2, 2026\)/g) || []).length === pages, 'footer name and date on every page');
  ok(text.includes('(Symptom summary)') && text.includes('(Prepared on:)') && !text.includes('(Prepared for:)'), 'header text; blank "Prepared for" left out');
  // xref offsets point at objects
  const startxref = Number(text.match(/startxref\n(\d+)/)[1]);
  const xref = text.slice(startxref).split('\n');
  const count = Number(xref[1].split(' ')[1]);
  let good = true;
  for (let i = 1; i < count; i++) { const off = Number(xref[i + 2].slice(0, 10)); if (!text.startsWith(`${i} 0 obj`, off)) good = false; }
  ok(xref[0] === 'xref' && good, `cross-reference table points at all ${count - 1} objects`);
  const defaultM = S.buildSummary({ entries, lists, today, range: S.summaryRange('cycle1', today, cyc), include: Object.fromEntries(S.INCLUDE.map((i) => [i.id, i.on])), profile: {} });
  const dp = (latin1(makeSummaryPdf(defaultM, {})).match(/\/Type \/Page /g) || []).length;
  ok(dp <= 2, `default report fits on 1–2 pages (${dp})`);
  ok(JSON.stringify(S.balancedChunks(36)) === '[[0,18],[18,36]]' && JSON.stringify(S.balancedChunks(35)) === '[[0,35]]' && S.balancedChunks(70).length === 2, 'cycle-day tables split evenly (36 → 18 + 18)');
  ok(S.INCLUDE.map((i) => `${i.id}:${i.on}`).join() === 'overview:true,charts:true,bleeding:true,cycleDay:false,meds:true,notes:false', 'include defaults');
} catch (err) {
  ok(false, 'uncaught: ' + err + ' ' + (err.stack || '').split('\n')[1]);
}
document.getElementById('summary').textContent = `${passed} passed, ${failed} failed`;
fetch('../__report', { method: 'POST', body: results.innerText + '\n' + document.getElementById('summary').textContent }).catch(() => {});
