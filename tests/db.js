// Tests for tests/db.html (a file, not inline: the page has a strict CSP).
import * as db from '../js/db.js';
db.useDatabaseName('plumage-test');

const results = document.getElementById('results');
let passed = 0, failed = 0;
function ok(cond, name) {
  const li = document.createElement('li');
  li.className = cond ? 'pass' : 'fail';
  li.textContent = (cond ? 'PASS ' : 'FAIL ') + name;
  results.append(li);
  cond ? passed++ : failed++;
}
async function throws(fn) { try { await fn(); return false; } catch { return true; } }

try {
  await db.clearAllData();

  ok(db.toDateKey(new Date(2026, 0, 5)) === '2026-01-05', 'toDateKey uses local date');
  ok(db.fromDateKey('2026-03-09').getDate() === 9, 'fromDateKey round-trips');

  ok((await db.getEntry('2026-12-01')) === null, 'missing entry is null');
  const a = await db.saveEntry('2026-12-01', { hotFlashes: 4 });
  ok(a.date === '2026-12-01' && a.hotFlashes === 4 && a.createdAt && a.updatedAt, 'saveEntry creates record');
  const b = await db.saveEntry('2026-12-01', { sleep: 7 });
  ok(b.hotFlashes === 4 && b.sleep === 7 && b.createdAt === a.createdAt, 'saveEntry merges, keeps createdAt');
  const c = await db.saveEntry('2026-12-01', { sleep: undefined });
  ok(!('sleep' in c), 'undefined removes a field');

  await db.saveEntry('2026-11-28', { hotFlashes: 2 });
  await db.saveEntry('2026-12-03', { hotFlashes: 6 });
  const range = await db.getEntries('2026-11-30', '2026-12-31');
  ok(range.length === 2 && range[0].date === '2026-12-01', 'getEntries range, ascending');
  ok((await db.getEntries()).length === 3, 'getEntries with no bounds');
  ok((await db.countEntries()) === 3, 'countEntries');

  ok(await throws(() => db.saveEntry('12/01/2026', {})), 'rejects bad date key');

  await db.deleteEntry('2026-11-28');
  ok((await db.countEntries()) === 2, 'deleteEntry');

  ok((await db.getSetting('missing', 'fallback')) === 'fallback', 'getSetting fallback');
  await db.setSetting('reminderTime', '21:00');
  await db.setSetting('symptoms', ['hotFlashes', 'sleep']);
  ok((await db.getSetting('reminderTime')) === '21:00', 'setSetting/getSetting');
  const all = await db.getAllSettings();
  ok(Array.isArray(all.symptoms) && all.symptoms.length === 2, 'getAllSettings');

  const backup = await db.exportData();
  ok(backup.app === 'PlumAge' && backup.entries.length === 2 && backup.settings.length === 2, 'exportData');
  await db.clearAllData();
  ok((await db.countEntries()) === 0, 'clearAllData');
  await db.importData(backup, { replace: true });
  ok((await db.countEntries()) === 2 && (await db.getSetting('reminderTime')) === '21:00', 'importData restores');
  ok(await throws(() => db.importData({ foo: 1 })), 'importData rejects non-backup');

  await db.clearAllData();
} catch (err) {
  ok(false, 'uncaught: ' + err);
}
document.getElementById('summary').textContent = `${passed} passed, ${failed} failed`;
document.body.dataset.done = failed ? 'fail' : 'pass';
// For headless runs: a dev server may accept this report; a plain static server just 404s.
fetch('../__report', { method: 'POST', body: results.innerText + '\n' + document.getElementById('summary').textContent }).catch(() => {});
