// Tests for tests/backup.html (a file, not inline: the page has a strict CSP).
import * as db from '../js/db.js';
db.useDatabaseName('plumage-test');
const B = await import('../js/backup.js');
const N = await import('../js/notes-screen.js');
const cfg = await import('../js/config.js');
const results = document.getElementById('results');
let passed = 0, failed = 0;
function ok(cond, name) {
  const li = document.createElement('li');
  li.textContent = (cond ? 'PASS ' : 'FAIL ') + name;
  results.append(li);
  cond ? passed++ : failed++;
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

try {
  // ---- File names ----
  ok(B.backupFileName('2026-12-02') === 'PlumAge backup 2026-12-02.json' && B.csvFileName('2026-12-02') === 'PlumAge data 2026-12-02.csv', 'file names');

  // ---- Backup contents ----
  const raw = {
    schema: 1,
    entries: [{ date: '2026-12-01', ratings: { 'hot-flashes': 4 } }, { date: '2026-11-03', note: 'x' }],
    settings: [{ key: 'list.tags', value: [] }, { key: 'summaryProfile', value: { name: 'Alex', dob: '1970-01-15' } },
      { key: 'lastBackupAt', value: 'old' }, { key: 'backupReminderSnoozedUntil', value: 'x' }],
  };
  const bk = B.makeBackup(raw, { exportedAt: '2026-12-02T15:00:00.000Z', version: 'plumage-v22' });
  ok(bk.app === 'PlumAge' && bk.kind === 'backup' && bk.format === 2 && bk.appVersion === 'plumage-v22' && bk.exportedAt === '2026-12-02T15:00:00.000Z', 'backup: app, kind, format, version and export date');
  ok(bk.scale.levels.length === 6 && bk.scale.levels[0].label === 'Not at all' && bk.scale.levels[5].label === 'Extreme', 'backup: rating scale included');
  ok(eq(bk.days, { count: 2, from: '2026-11-03', to: '2026-12-01' }) && bk.entries[0].date === '2026-11-03', 'backup: day count and range; entries in date order');
  ok(bk.settings.some((r) => r.key === 'summaryProfile') && !bk.settings.some((r) => r.key === 'lastBackupAt' || r.key === 'backupReminderSnoozedUntil'), 'backup: remembered name/DOB kept; device-only settings left out');

  // ---- Validation ----
  ok(!B.parseBackup('hello').ok && B.parseBackup('hello').message === B.NOT_A_BACKUP, 'not JSON: clear message');
  ok(B.parseBackup('{"foo":1}').message === B.NOT_A_BACKUP && B.parseBackup('[]').message === B.NOT_A_BACKUP, 'other JSON: not a PlumAge backup');
  ok(B.parseBackup(JSON.stringify({ ...bk, format: 9 })).message === B.TOO_NEW, 'newer format: asks to update first');
  const damaged = B.parseBackup(JSON.stringify({ ...bk, entries: [...bk.entries, { date: '2026-02-30' }, { date: '2026-11-03' }] }));
  ok(!damaged.ok && /damaged \(2 parts/.test(damaged.message), `impossible date and duplicate day rejected (${damaged.message})`);
  const good = B.parseBackup(JSON.stringify(bk));
  ok(good.ok && eq([good.summary.days, good.summary.from, good.summary.to], [2, '2026-11-03', '2026-12-01']) && good.summary.hasLists && good.summary.hasProfile, 'valid backup: summary of range and days');
  ok(B.parseBackup(JSON.stringify({ app: 'PlumAge', schema: 1, exportedAt: 'x', entries: [], settings: [] })).ok, 'older plain export shape is accepted');

  // ---- Merge plan ----
  const device = {
    entries: [
      { date: '2026-11-01', note: 'device older', updatedAt: '2026-11-01T10:00:00Z' },
      { date: '2026-11-02', note: 'device newer', updatedAt: '2026-11-20T10:00:00Z' },
    ],
    settings: {
      'list.body': [{ id: 'hot-flashes', name: 'Hot flashes', archived: false }, { id: 'u-dev', name: 'Nausea', archived: false }],
      'list.tags': [{ id: 'stress', name: 'Stress', archived: false }],
      bleedingFields: { clots: true }, configVersion: 5,
    },
  };
  const incoming = {
    entries: [
      { date: '2026-11-01', note: 'backup newer', ratings: { 'u-bk': 3 }, updatedAt: '2026-11-05T10:00:00Z' },
      { date: '2026-11-02', note: 'backup older', updatedAt: '2026-11-03T10:00:00Z' },
      { date: '2026-11-04', note: 'only in backup', tags: ['u-tag'], updatedAt: '2026-11-04T10:00:00Z' },
    ],
    settings: {
      'list.body': [{ id: 'hot-flashes', name: 'Hot flushes', archived: false }, { id: 'u-bk', name: 'nausea', archived: false }, { id: 'u-old', name: 'Old', archived: true }],
      'list.tags': [{ id: 'u-tag', name: 'Travel', archived: false }],
      bleedingFields: { clots: false }, summaryProfile: { name: 'Alex' }, configVersion: 4, lastBackupAt: 'x',
    },
  };
  const plan = B.planMerge(device, incoming);
  ok(eq(plan.stats, { added: 1, updated: 1, kept: 1 }), `merge: newer entry wins per day (${JSON.stringify(plan.stats)})`);
  ok(eq(plan.entries.map((e) => e.date), ['2026-11-01', '2026-11-04']), 'merge: writes only added and newer days');
  ok(eq(plan.entries[0].ratings, { 'u-dev': 3 }), 'merge: same-name item mapped to the device id (no duplicate)');
  const body = plan.settings.find((r) => r.key === 'list.body').value;
  ok(eq(body.map((i) => i.name), ['Hot flashes', 'Nausea', 'Old']) && body[2].archived, 'merge: device names kept; missing items added, archived stays archived');
  ok(plan.settings.find((r) => r.key === 'list.tags').value.at(-1).id === 'u-tag', 'merge: tags list gains the backup tag');
  ok(!plan.settings.some((r) => r.key === 'bleedingFields' || r.key === 'configVersion' || r.key === 'lastBackupAt') && plan.settings.some((r) => r.key === 'summaryProfile'), 'merge: device settings kept; missing ones added; device-only ignored');

  // ---- Medication logs: merge rewrites the id part; format-1 backups are upgraded on import ----
  const pm = B.planMerge(
    { entries: [], settings: { 'list.meds': [{ id: 'u-dev', name: 'Magnesium', archived: false, schedule: 'daily', times: ['am'] }] } },
    { entries: [{ date: '2026-11-09', meds: ['u-bk@am', 'u-bk@pm', 'u-ibu'], updatedAt: 'x' }],
      settings: { 'list.meds': [{ id: 'u-bk', name: 'magnesium', archived: false, schedule: 'daily', times: ['am', 'pm'] }, { id: 'u-ibu', name: 'Ibuprofen', schedule: 'asNeeded' }] } });
  ok(eq(pm.entries[0].meds, ['u-dev@am', 'u-dev@pm', 'u-ibu']), 'merge: medication logs keep AM/PM; same-name item mapped to the device id');
  const old = B.parseBackup(JSON.stringify({ app: 'PlumAge', kind: 'backup', format: 1, schema: 1,
    entries: [{ date: '2026-11-01', meds: ['hrt'], note: 'x', updatedAt: 'u' }, { date: '2026-11-02', bleeding: 'light' }],
    settings: [{ key: 'list.meds', value: [{ id: 'hrt', name: 'HRT', archived: false }] }, { key: 'configVersion', value: 5 }] }));
  ok(old.ok && old.data.format === 2 && old.summary.days === 2, 'format 1 backup still imports (upgraded to format 2)');
  ok(eq(old.data.settings.find((r) => r.key === 'list.meds').value[0], { id: 'hrt', name: 'HRT', archived: false, schedule: 'daily', times: ['am'] })
    && eq(old.data.entries[0].meds, ['hrt@am']) && old.data.entries[0].updatedAt === 'u' && old.data.entries[1].bleeding === 'light'
    && old.data.settings.find((r) => r.key === 'configVersion').value === 6, 'format 1: meds become Daily, AM and logs AM doses (like config update v6); nothing dropped');
  ok(!B.parseBackup(JSON.stringify({ app: 'PlumAge', format: 3, entries: [], settings: [] })).ok, 'format 3 (newer) is refused');

  // ---- CSV ----
  ok(B.csvCell('a,b') === '"a,b"' && B.csvCell('say "hi"') === '"say ""hi"""' && B.csvCell('line\nbreak') === '"line\nbreak"', 'CSV quoting');
  ok(B.csvCell('=SUM(A1)') === "'=SUM(A1)" && B.csvCell(4) === '4' && B.csvCell(null) === '', 'CSV: formulas neutralised, numbers plain, blanks empty');
  const lists = {
    body: [{ id: 'hf', name: 'Hot flashes' }, { id: 'gone', name: 'Gone', archived: true }, { id: 'old', name: 'Old', archived: true }],
    feelings: [{ id: 'fa', name: 'Fatigue' }, { id: 'hf2', name: 'Hot flashes' }],
    impacts: [{ id: 'w', name: 'Missed work' }], meds: [{ id: 'm', name: 'Magnesium' }, { id: 'i', name: 'Ibuprofen', schedule: 'asNeeded' }], tags: [{ id: 't', name: 'Stress' }, { id: 't2', name: 'Travel' }],
  };
  const csv = B.buildCsv([
    { date: '2026-12-01', ratings: { hf: 5, fa: 0, old: 2 }, bleeding: 'medium', bleedingDetails: { clots: true, crampPain: 3 }, impacts: ['w'], meds: ['m@am', 'm@pm', 'i'], note: 'Bad, "really"', tags: ['t', 't2'] },
    { date: '2026-11-30', ratings: { fa: 2 } },
  ], lists);
  const lines = csv.slice(1).trimEnd().split('\r\n');
  ok(csv.startsWith('﻿') && csv.includes('\r\n'), 'CSV: UTF-8 mark and CRLF line ends');
  ok(lines[0] === 'Date,Hot flashes,Old,Fatigue,Hot flashes (Feelings),Bleeding,Clots,Cramp pain (1–6),Impacts,Medications & supplements,Note,Tags', `CSV header (${lines[0]})`);
  ok(lines[1] === '2026-11-30,,,2,,,,,,,,', 'CSV: one row per day, oldest first; unrated is blank');
  ok(lines[2] === '2026-12-01,5,2,,,medium,yes,3,Missed work,Magnesium (AM); Magnesium (PM); Ibuprofen,"Bad, ""really""",Stress; Travel', `CSV row: ratings, invalid rating blank, bleeding, names not ids (${lines[2]})`);

  // ---- Reminder rule ----
  const now = new Date('2026-12-02T12:00:00');
  const base = { now, dayCount: 10, lastBackupAt: '2026-10-01T12:00:00', firstUsedAt: '2026-09-01T00:00:00', snoozedUntil: null };
  ok(B.reminderDue(base), 'reminder: 30+ days since backup with 7+ days');
  ok(!B.reminderDue({ ...base, dayCount: 6 }), 'reminder: not before 7 recorded days');
  ok(!B.reminderDue({ ...base, lastBackupAt: '2026-11-10T12:00:00' }), 'reminder: not within 30 days of a backup');
  ok(B.reminderDue({ ...base, lastBackupAt: null }) && !B.reminderDue({ ...base, lastBackupAt: null, firstUsedAt: '2026-11-20T00:00:00' }), 'reminder: never backed up counts from first use');
  ok(!B.reminderDue({ ...base, snoozedUntil: '2026-12-05T00:00:00' }) && B.reminderDue({ ...base, snoozedUntil: '2026-12-01T00:00:00' }), 'reminder: "Not now" hides it until the snooze ends');

  // ---- Notes ----
  const rows = N.noteRows([
    { date: '2026-11-01', note: '  Café with Sam  ', tags: ['t'] },
    { date: '2026-11-03', tags: ['t2'] },
    { date: '2026-11-02', ratings: { hf: 3 } },
    { date: '2026-11-04', note: 'Slept badly\nhot night' },
  ], lists.tags);
  ok(eq(rows.map((r) => r.date), ['2026-11-04', '2026-11-03', '2026-11-01']) && rows[2].note === 'Café with Sam', 'notes: days with a note or tags, newest first');
  ok(eq(N.filterRows(rows, 'cafe', '').map((r) => r.date), ['2026-11-01']), 'search ignores accents and case');
  ok(eq(N.filterRows(rows, 'travel', '').map((r) => r.date), ['2026-11-03']), 'search matches tag names');
  ok(eq(N.filterRows(rows, 'hot slept', '').map((r) => r.date), ['2026-11-04']) && !N.filterRows(rows, 'hot sam', '').length, 'search: every word must match');
  ok(eq(N.filterRows(rows, '', 't').map((r) => r.date), ['2026-11-01']) && !N.filterRows(rows, 'slept', 't').length, 'filter by tag (with search)');

  // ---- Round trip through the database ----
  await db.clearAllData();
  await cfg.getList('body');
  await db.saveEntry('2026-11-10', { ratings: { 'hot-flashes': 4 }, note: 'one', cycleStart: true });
  await db.saveEntry('2026-11-11', { bleeding: 'light' });
  await db.setSetting('summaryProfile', { name: 'Alex', dob: '1970-01-15' });
  await cfg.archiveItem('body', 'fatigue');
  const real = await B.buildBackup(new Date('2026-12-02T10:00:00Z'));
  ok(real.entries.length === 2 && real.entries[0].cycleStart === true && real.settings.some((r) => r.key === 'list.body' && r.value.find((i) => i.id === 'fatigue').archived), 'real backup: entries, cycle-start overrides, archived list items');
  const parsed = B.parseBackup(JSON.stringify(real));
  await db.clearAllData();
  await db.saveEntry('2026-01-01', { note: 'will be replaced' });
  await B.importBackup(parsed.data, 'replace');
  ok((await db.countEntries()) === 2 && !(await db.getEntry('2026-01-01')) && (await db.getEntry('2026-11-10')).note === 'one', 'replace: device data replaced by the backup');
  ok((await db.getSetting('summaryProfile')).name === 'Alex' && (await db.getSetting('lastBackupAt')) === '2026-12-02T10:00:00.000Z', 'replace: profile restored; the backup counts as the last backup');
  await db.saveEntry('2026-11-10', { note: 'edited later on device' });
  await db.saveEntry('2026-11-20', { note: 'device only' });
  const stats = await B.importBackup(parsed.data, 'merge');
  ok((await db.getEntry('2026-11-10')).note === 'edited later on device' && (await db.getEntry('2026-11-20')) && stats.kept === 2, 'merge: newer device entry kept; device-only day kept');
} catch (err) {
  ok(false, 'uncaught: ' + err + ' ' + (err.stack || '').split('\n')[1]);
}
await db.clearAllData().catch(() => {});
document.getElementById('summary').textContent = `${passed} passed, ${failed} failed`;
fetch('../__report', { method: 'POST', body: results.innerText + '\n' + document.getElementById('summary').textContent }).catch(() => {});
