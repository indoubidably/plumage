// Tests for tests/cycles.html (a file, not inline: the page has a strict CSP).
import * as C from '../js/cycles.js';
import { isEmptyEntry } from '../js/entry.js';
import * as db from '../js/db.js';
import { closeStartPrompts, confirmStart, mergeStart, reviewLink } from '../js/cycle-review.js';
db.useDatabaseName('plumage-test'); // throwaway: never the real entries
const results = document.getElementById('results');
let passed = 0, failed = 0;
function ok(cond, name) {
  const li = document.createElement('li');
  li.textContent = (cond ? 'PASS ' : 'FAIL ') + name;
  results.append(li);
  cond ? passed++ : failed++;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Build entries from a compact map { 'YYYY-MM-DD': 'light' | {bleeding, cycleStart, note} }
const E = (map) => Object.entries(map).map(([date, v]) => ({ date, ...(typeof v === 'string' ? { bleeding: v } : v) }));
const startDates = (entries) => C.findStarts(entries).map((s) => s.date);

try {
  // Day maths across DST and month/year ends
  ok(C.addDays('2026-03-07', 2) === '2026-03-09' && C.addDays('2026-11-01', -1) === '2026-10-31' && C.addDays('2026-12-31', 1) === '2027-01-01', 'addDays across DST and year end');
  ok(C.daysBetween('2026-01-01', '2026-03-01') === 59 && C.daysBetween('2028-02-01', '2028-03-01') === 29, 'daysBetween incl. leap year');
  ok(!C.isFlow('spotting') && !C.isFlow('none') && !C.isFlow(undefined) && C.isFlow('light') && C.isFlow('heavy'), 'light-or-heavier counts as flow; spotting does not');

  // Detection
  ok(eq(startDates(E({ '2026-01-10': 'light', '2026-01-11': 'heavy', '2026-01-12': 'medium' })), ['2026-01-10']), 'first flow day starts a cycle; following flow days do not');
  ok(eq(startDates(E({ '2026-01-10': 'spotting', '2026-01-11': 'spotting' })), []), 'spotting alone never starts a cycle');
  ok(eq(startDates(E({ '2026-01-08': 'spotting', '2026-01-09': 'spotting', '2026-01-10': 'medium' })), ['2026-01-10']), 'spotting leading into flow: start is the first flow day');
  ok(eq(startDates(E({ '2026-01-10': 'light', '2026-01-12': 'light' })), ['2026-01-10']), '1 day without bleeding is not enough for a new start');
  ok(eq(startDates(E({ '2026-01-10': 'light', '2026-01-13': 'light' })), ['2026-01-10']), 'bleeding again 3 days after a start: same cycle');
  ok(eq(startDates(E({ '2026-01-10': 'light', '2026-01-16': 'light' })), ['2026-01-10']) && eq(startDates(E({ '2026-01-10': 'light', '2026-01-17': 'light' })), ['2026-01-10', '2026-01-17']), '6 days apart: one cycle; 7 days apart: two');
  ok(eq(startDates(E({ '2026-01-10': 'light', '2026-01-11': 'none', '2026-01-12': 'spotting', '2026-01-20': 'medium' })), ['2026-01-10', '2026-01-20']), 'none and spotting days both count as "without bleeding"');
  ok(eq(startDates(E({ '2026-01-10': 'heavy', '2026-04-20': 'light' })), ['2026-01-10', '2026-04-20']), 'unknown days in between count as without bleeding');

  // Manual overrides
  ok(eq(startDates(E({ '2026-01-10': { bleeding: 'spotting', cycleStart: true } })), ['2026-01-10']), 'manual start on a spotting day');
  ok(eq(startDates(E({ '2026-01-10': { cycleStart: true } })), ['2026-01-10']), 'manual start on a day with no bleeding recorded');
  ok(eq(startDates(E({ '2026-01-10': 'light', '2026-01-23': { bleeding: 'light', cycleStart: false } })), ['2026-01-10']), '"Not a new cycle" removes an auto start');
  ok(eq(startDates(E({ '2026-01-10': 'light', '2026-01-11': { bleeding: 'heavy', cycleStart: true } })), ['2026-01-10']), 'marked the day after an automatic start: one cycle, earlier start kept');
  // The Dec 24 / Dec 25 case: one start marked by hand, the other found automatically, whichever came first
  ok(eq(startDates(E({ '2025-12-24': { bleeding: 'spotting', cycleStart: true }, '2025-12-25': 'medium', '2025-12-26': 'heavy' })), ['2025-12-24']), 'Dec 24 marked on a spotting day, flow from Dec 25: one start, Dec 24');
  ok(eq(startDates(E({ '2025-12-24': 'light', '2025-12-25': { bleeding: 'medium', cycleStart: true } })), ['2025-12-24']), 'Dec 25 marked, then flow logged on Dec 24: one start, Dec 24');
  const both = E({ '2025-12-24': { bleeding: 'spotting', cycleStart: true }, '2025-12-25': { bleeding: 'medium', cycleStart: true } });
  let bs = C.summarizeCycles(both, '2025-12-30');
  ok(bs.starts.length === 2 && eq(bs.closeStarts, [{ first: '2025-12-24', second: '2025-12-25', days: 1 }]), 'both marked by hand: both kept, and asked about');
  both[1].cycleStartConfirmed = '2025-12-24';
  bs = C.summarizeCycles(both, '2025-12-30');
  ok(bs.starts.length === 2 && !bs.closeStarts.length, 'answered "Yes": both kept, not asked again');
  const src = C.findStarts(E({ '2026-01-10': 'light', '2026-02-10': { cycleStart: true } }));
  ok(src[0].source === 'auto' && src[1].source === 'manual', 'source says auto or manual');
  ok(C.overrideFor(true, true) === undefined && C.overrideFor(false, false) === undefined && C.overrideFor(true, false) === true && C.overrideFor(false, true) === false, 'override stored only when it differs from auto');
  const days = { '2026-01-08': 'none', '2026-01-09': 'spotting', '2026-01-10': 'light' };
  ok(C.isAutoStart('2026-01-10', (k) => days[k]) && !C.isAutoStart('2026-01-09', (k) => days[k]), 'isAutoStart for one day');
  ok(!isEmptyEntry({ cycleStart: false }) && !isEmptyEntry({ cycleStart: true }), 'a cycle-start override alone is recorded data');

  // Summary: lengths, stats
  const fullDays = (from, to, extra = {}) => { const out = {}; for (let k = from; k <= to; k = C.addDays(k, 1)) out[k] = { bleeding: 'none' }; return { ...out, ...extra }; };
  let entries = E(fullDays('2026-01-01', '2026-02-27', { '2026-01-01': 'medium', '2026-01-29': 'light' }));
  let s = C.summarizeCycles(entries, '2026-02-27');
  ok(s.cycles.length === 1 && s.cycles[0].length === 28 && s.cycles[0].end === '2026-01-28', 'cycle length = days between starts');
  ok(s.current.start === '2026-01-29' && s.current.daysSince === 29 && s.current.cycleDay === 30, 'days since last start and cycle day');
  entries = entries.filter((e) => e.date !== '2026-01-15' && e.date !== '2026-01-16');
  s = C.summarizeCycles(entries, '2026-02-27');
  ok(eq(s.cycles, [{ start: '2026-01-01', end: '2026-01-28', length: 28 }]), 'days with no entry change nothing: same length, no uncertain label');
  entries = E({ '2026-01-01': 'medium', '2026-01-02': { rating: 1 } });
  s = C.summarizeCycles(entries, '2026-01-01');
  ok(s.current.daysSince === 0 && s.current.cycleDay === 1 && s.cycles.length === 0 && s.stats === null, 'period started today: 0 days, cycle day 1, no lengths yet');
  ok(C.summarizeCycles([], '2026-01-01').current === null, 'no data: no current cycle');

  // Last 6, min / max / median, long gaps shown plainly
  const starts = ['2025-01-01', '2025-02-05', '2025-03-20', '2025-04-15', '2025-07-01', '2025-08-04', '2025-09-30', '2025-10-31'];
  const map = {}; starts.forEach((d) => { map[d] = 'heavy'; });
  s = C.summarizeCycles(E(map), '2025-11-15');
  ok(s.cycles.length === 7 && s.recent.length === 6, 'all cycles kept; last 6 for the stats');
  ok(eq(s.recent.map((c) => c.length), [43, 26, 77, 34, 57, 31]), 'last 6 lengths oldest first, incl. a 77-day gap as a plain cycle');
  ok(s.stats.min === 26 && s.stats.max === 77 && s.stats.median === 38.5, 'min 26, max 77, median 38.5 (no mean)');
  ok(!('mean' in s.stats) && !('average' in s.stats) && !('predicted' in s) && !('next' in s), 'no averages or predictions in the summary');
  ok(C.median([5, 1, 3]) === 3 && C.median([]) === null, 'median of odd count; empty');
  ok(C.summarizeCycles(E({ '2025-01-01': 'heavy', '2030-01-01': 'heavy' }), '2025-06-01').starts.length === 1, 'future starts ignored');

  // Cycle history prompt and Review link
  const text = (n) => closeStartPrompts([{ first: '2025-12-20', second: C.addDays('2025-12-20', n), days: n }], () => {})[0].querySelector('.cycle-prompt-text').textContent;
  ok(text(1) === 'These starts are only 1 day apart. Was the second one a new period?' && text(4) === 'These starts are only 4 days apart. Was the second one a new period?', 'prompt wording: 1 day / 4 days');
  ok(reviewLink({ start: '2026-01-01', length: 17 })?.getAttribute('href') === '#today/2026-01-01' && reviewLink({ start: '2026-01-01', length: 18 }) === null, 'Review link under 18 days only');

  // Answers, saved to a throwaway database
  await db.clearAllData();
  const pair = { first: '2025-12-24', second: '2025-12-25', days: 1 };
  await db.saveEntry('2025-12-24', { bleeding: 'spotting', cycleStart: true });
  await db.saveEntry('2025-12-25', { bleeding: 'medium', cycleStart: true, note: 'keep me', ratings: { a: 4 } });
  await confirmStart(pair);
  bs = C.summarizeCycles(await db.getEntries(), '2025-12-30');
  ok(bs.starts.length === 2 && !bs.closeStarts.length, '"Yes" is remembered');
  await mergeStart(pair);
  const kept = await db.getEntry('2025-12-25');
  bs = C.summarizeCycles(await db.getEntries(), '2025-12-30');
  ok(eq(bs.starts.map((x) => x.date), ['2025-12-24']) && kept.note === 'keep me' && kept.bleeding === 'medium' && kept.ratings.a === 4 && !('cycleStartConfirmed' in kept), '"No, merge them": one start, and everything logged that day stays');
  await db.clearAllData();
} catch (err) {
  ok(false, 'uncaught: ' + err);
}
document.getElementById('summary').textContent = `${passed} passed, ${failed} failed`;
fetch('../__report', { method: 'POST', body: results.innerText + '\n' + document.getElementById('summary').textContent }).catch(() => {});
