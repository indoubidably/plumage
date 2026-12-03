// Tests for tests/trends.html (a file, not inline: the page has a strict CSP).
import * as T from '../js/trends-screen.js';
import { summarizeCycles } from '../js/cycles.js';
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
  ok(eq(T.rangeFor('2w', '2026-12-02'), { from: '2026-11-19', to: '2026-12-02', days: 14 }), '2 weeks = 14 days ending today');
  ok(T.rangeFor('1m', '2026-12-02').days === 30 && T.rangeFor('3m', '2026-12-02').days === 91 && T.rangeFor('6m', '2026-12-02').days === 182, '1, 3, 6 months = 30, 91, 182 days');
  ok(eq(T.rangeFor('custom', '2026-12-02', { from: '2026-11-01', to: '2026-11-10' }), { from: '2026-11-01', to: '2026-11-10', days: 10 }), 'custom range');
  ok(T.rangeFor('custom', '2026-12-02', { from: '2026-11-25', to: '2027-01-10' }).to === '2026-12-02', 'custom range never goes past today');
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
  const ent = (dates) => dates.map((date) => ({ date, bleeding: 'medium' }));
  ok(T.cycleComparison(summarizeCycles(ent(['2026-11-20']), '2026-12-02')) === null, 'one cycle start: not enough cycles');
  const two = T.cycleComparison(summarizeCycles(ent(['2026-10-20', '2026-11-20']), '2026-12-02'));
  ok(two && two.prev.length === 31 && two.cur.cycleDay === 13, 'two starts: last cycle 31 days, this cycle day 13');
  ok(T.cycleComparison(summarizeCycles(ent(['2026-08-01', '2026-09-20']), '2026-12-02')) === null, 'no start in 60+ days: fall back to time');

  // Summary sentence
  ok(T.summarySentence('Hot flashes', st, 5) === `Hot flashes typically 4, Moderate, highest 6, Extreme on ${new Date(2026, 10, 3).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}. Rated on 3 of 5 days.`, 'summary sentence: "Hot flashes typically 4, Moderate, highest … on Nov 3"');
  ok(T.summarySentence('X', even, 2).includes('3.5, between Mild and Moderate'), 'half levels read "between Mild and Moderate"');
  ok(T.summarySentence('X', null, 5) === 'X: not rated in this range.', 'unrated symptom sentence');
  ok(T.MAX_SERIES === 4, 'up to 4 lines');
} catch (err) {
  ok(false, 'uncaught: ' + err);
}
document.getElementById('summary').textContent = `${passed} passed, ${failed} failed`;
fetch('../__report', { method: 'POST', body: results.innerText + '\n' + document.getElementById('summary').textContent }).catch(() => {});
