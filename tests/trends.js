// Tests for tests/trends.html (a file, not inline: the page has a strict CSP).
import * as T from '../js/trends-screen.js';
import * as P from '../js/patterns.js';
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
const byDate = (map) => new Map(Object.entries(map).map(([date, ratings]) => [date, { date, ratings }]));

try {
  // Ranges
  const ent = (dates) => dates.map((date) => ({ date, bleeding: 'medium' }));
  const noCycles = summarizeCycles([], '2026-12-02');
  const fb = T.rangeFor('cycle', '2026-12-02', noCycles);
  ok(fb.label === 'Last 30 days' && fb.days === 30 && fb.to === '2026-12-02', 'This cycle without a recent start: Last 30 days');
  ok(fb.prev.from === '2026-10-04' && fb.prev.to === '2026-11-02' && fb.prev.label === 'the previous 30 days', '…compared with the previous 30 days');
  const recent = summarizeCycles(ent(['2026-10-20', '2026-11-20']), '2026-12-02');
  const tc = T.rangeFor('cycle', '2026-12-02', recent);
  ok(tc.label === 'This cycle' && tc.from === '2026-11-20' && tc.days === 13, 'This cycle: from the latest start to today');
  ok(tc.prev.from === '2026-10-20' && tc.prev.to === '2026-11-19' && tc.prev.label === 'last cycle', '…compared with last cycle');
  ok(T.rangeFor('cycle', '2026-12-02', summarizeCycles(ent(['2026-08-01', '2026-09-20']), '2026-12-02')).label === 'Last 30 days', 'start 60+ days ago: Last 30 days');
  const six = summarizeCycles(ent(['2026-05-01', '2026-06-01', '2026-07-01', '2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01']), '2026-12-02');
  const c3 = T.rangeFor('cycle3', '2026-12-02', six);
  ok(c3.from === '2026-08-01' && c3.to === '2026-12-02' && c3.prev.from === '2026-05-01' && c3.prev.to === '2026-07-31', 'Last 3 cycles: 3 full cycles + current; previous = the 3 before');
  ok(T.rangeFor('cycle3', '2026-12-02', recent).from === '2026-10-20', 'Last 3 cycles with fewer: everything since the first start');
  ok(T.rangeFor('3m', '2026-12-02', noCycles).days === 91, '3 months = 91 days');
  ok(T.rangeFor('custom', '2026-12-02', noCycles, { from: '2026-11-01', to: '2026-11-10' }).days === 10, 'custom range');
  ok(T.rangeFor('custom', '2026-12-02', noCycles, { from: '2026-11-25', to: '2027-01-10' }).to === '2026-12-02', 'custom range never goes past today');
  ok(eq(T.previousRange({ from: '2026-11-19', to: '2026-12-02', days: 14 }), { from: '2026-11-05', to: '2026-11-18', days: 14 }), 'previous range: same length, just before');

  // Stats: unrated days are absent, never 1 or 0
  const d = byDate({ '2026-11-01': { a: 2 }, '2026-11-02': {}, '2026-11-03': { a: 6 }, '2026-11-04': { a: 0 }, '2026-11-05': { a: 4, b: 1 } });
  const st = T.itemStats(d, 'a', '2026-11-01', '2026-11-05');
  ok(st.count === 3 && st.median === 4 && st.max === 6 && eq(st.maxDates, ['2026-11-03']), 'median of rated days only; 0 / missing ignored');
  ok(T.itemStats(d, 'zz', '2026-11-01', '2026-11-05') === null, 'nothing rated: null (not zero)');
  ok(T.itemStats(d, 'b', '2026-11-01', '2026-11-05').median === 1, 'a real 1 (Not at all) counts');
  const even = T.itemStats(byDate({ '2026-11-01': { a: 3 }, '2026-11-02': { a: 4 } }), 'a', '2026-11-01', '2026-11-02');
  ok(even.median === 3.5, 'even count: median halfway (3.5)');

  // Default selection: top 3 by typical level
  const items = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: id }));
  const stats = new Map([['a', { median: 2, count: 5, max: 3 }], ['b', { median: 5, count: 2, max: 6 }], ['c', null],
    ['d', { median: 4, count: 9, max: 4 }], ['e', { median: 4, count: 3, max: 6 }]]);
  ok(eq(T.defaultSelection(items, stats), ['b', 'd', 'e']), 'defaults: 3 highest typical levels (ties: more rated days)');
  ok(eq(T.defaultSelection(items.slice(2, 3), stats), []), 'defaults: nothing rated, nothing chosen');

  // Change words
  ok(eq(T.changeWord(3, 4), { arrow: '↑', word: 'Worse' }) && eq(T.changeWord(4, 3), { arrow: '↓', word: 'Better' }) && eq(T.changeWord(3, 3), { arrow: '→', word: 'Same' }), 'Worse / Better / Same');
  ok(T.changeWord(null, 3) === null && T.changeWord(3, null) === null, 'no change word when one side is unrated');

  // Cycle comparison availability
  ok(T.cycleComparison(summarizeCycles(ent(['2026-11-20']), '2026-12-02')) === null, 'one cycle start: not enough cycles');
  const two = T.cycleComparison(summarizeCycles(ent(['2026-10-20', '2026-11-20']), '2026-12-02'));
  ok(two && two.prev.length === 31 && two.cur.cycleDay === 13, 'two starts: last cycle 31 days, this cycle day 13');
  ok(T.cycleComparison(summarizeCycles(ent(['2026-08-01', '2026-09-20']), '2026-12-02')) === null, 'no start in 60+ days: fall back to time');

  // Summary sentence
  ok(T.summarySentence('Hot flashes', st, 5) === `Hot flashes typically 4, Moderate, highest 6, Extreme on ${new Date(2026, 10, 3).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}. Rated on 3 of 5 days.`, 'summary sentence: "Hot flashes typically 4, Moderate, highest … on Nov 3"');
  ok(T.summarySentence('X', even, 2).includes('3.5, between Mild and Moderate'), 'half levels read "between Mild and Moderate"');
  ok(T.summarySentence('X', null, 5) === 'X: not rated in this range.', 'unrated symptom sentence');
  ok(T.MAX_SERIES === 4, 'up to 4 lines');

  // At a glance
  const g = byDate({ '2026-11-01': { a: 2, b: 5 }, '2026-11-02': { a: 3, b: 4 }, '2026-11-03': { b: 4, c: 1 },
    '2026-11-04': { a: 5, b: 4 }, '2026-11-05': { a: 5, d: 2 }, '2026-11-06': { a: 4 } });
  const gr = { from: '2026-11-04', to: '2026-11-06', days: 3, prev: { from: '2026-11-01', to: '2026-11-03', label: 'last cycle' } };
  const rows = T.glanceRows(g, ['a', 'b', 'c', 'd'].map((id) => ({ id, name: id.toUpperCase() })), gr);
  ok(eq(rows.map((r) => r.item.id), ['a', 'b', 'd']), 'glance: top 3 by typical level in the range');
  ok(rows[0].change.word === 'Worse' && rows[1].change.word === 'Same' && rows[2].change === null, 'glance: change vs previous; none when unrated before');
  ok(T.glanceSentence({ item: { name: 'Fatigue' }, st: { median: 4 }, change: { word: 'Better' } }, 'last cycle') === 'Fatigue, typically Moderate, better than last cycle.', 'glance sentence: "Fatigue, typically Moderate, better than last cycle."');
  ok(T.glanceSentence(rows[1], 'last cycle').includes('about the same as last cycle') && T.glanceSentence(rows[2], 'last cycle').includes('no comparison'), 'glance sentence: same / no comparison');
  ok(T.levelName(3.5) === 'Mild to Moderate', 'half levels: "Mild to Moderate"');
  ok(T.daysLogged(g, '2026-11-02', '2026-11-05') === 4, 'days logged counts entries in the range');

  // Cycle patterns
  // 4 cycles of 20 days; fatigue (f) is 5 in the 5 days before each start and 2 otherwise; h is flat.
  const pd = new Map();
  const cyc = [];
  for (let c = 0; c < 4; c++) {
    const start = addDays('2026-01-01', c * 20);
    cyc.push({ start, end: addDays(start, 19), length: 20 });
    for (let i = 0; i < 20; i++) {
      const d = addDays(start, i);
      pd.set(d, { date: d, ratings: { f: i >= 15 ? 5 : 2, h: 3 } });
    }
  }
  const items2 = [{ id: 'f', name: 'Fatigue' }, { id: 'h', name: 'Headaches' }];
  const pats = P.findPatterns(pd, items2, cyc);
  ok(pats.length === 1 && pats[0].mode === 'before' && pats[0].direction === 'higher' && pats[0].strength === 'strong' && pats[0].seen === 4 && pats[0].checked === 4, 'pattern: fatigue higher before the period in 4 of 4 cycles (strong)');
  ok(!pats.some((p) => p.mode === 'after'), 'first days after: same as the rest (median), so no pattern');
  ok(pats[0].text === 'Fatigue: higher in the 5 days before your period starts than in the rest of the cycle.' && pats[0].seenText === 'Seen in 4 of 4 cycles.', 'pattern sentence + how often');
  ok(!pats.some((p) => p.item.id === 'h'), 'flat symptom: no pattern');
  ok(P.findPatterns(pd, items2, cyc.slice(0, 2))[0].strength === 'possible', '2 of 2 cycles: possible, not strong');
  ok(P.findPatterns(pd, items2, cyc.slice(0, 1)).length === 0, 'one cycle: no patterns');
  ok(P.judge({ checked: 4, higher: 2, lower: 1 }) === null, '2 of 4 cycles (50%): not a pattern');
  ok(P.judge({ checked: 4, higher: 3, lower: 1 }).strength === 'possible', '3 of 4 with one opposite: possible');
  ok(P.clearestSentence([], cyc.slice(0, 1)) === "Patterns will appear after you've logged at least two full cycles.", 'clearest: waiting message under 2 cycles');
  ok(P.clearestSentence(pats, cyc) === 'Your clearest pattern: Fatigue, higher in the 5 days before your period starts (seen in 4 of 4 cycles).', 'clearest pattern sentence');
  const sparse = new Map([...pd].filter(([d]) => d.endsWith('5') || d.endsWith('0')));
  ok(P.findPatterns(sparse, items2, cyc).every((p) => p.checked <= 4), 'sparse ratings: unrated days never count');
  const gridB = P.cycleDayGrid(pd, items2, cyc, 'before');
  ok(gridB.columns.length === 14 && gridB.columns[0].label === '−14' && gridB.columns[13].label === '−1', 'by cycle day (before): −14 … −1');
  ok(gridB.rows[0].cells[13].value === 5 && gridB.rows[0].cells[0].value === 2 && gridB.rows[0].cells[13].count === 4, 'by cycle day: median across cycles, with count');
  const gridA = P.cycleDayGrid(new Map(), items2, cyc, 'after');
  ok(gridA.rows.length === 0 && gridA.columns[0].label === '1', 'by cycle day: unrated symptoms left out');
} catch (err) {
  ok(false, 'uncaught: ' + err);
}
document.getElementById('summary').textContent = `${passed} passed, ${failed} failed`;
fetch('../__report', { method: 'POST', body: results.innerText + '\n' + document.getElementById('summary').textContent }).catch(() => {});
