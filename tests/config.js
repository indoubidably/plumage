// Tests for tests/config.html (a file, not inline: the page has a strict CSP).
import * as db from '../js/db.js';
db.useDatabaseName('plumage-test');
const cfg = await import('../js/config.js');

const results = document.getElementById('results');
let passed = 0, failed = 0;
function ok(cond, name) {
  const li = document.createElement('li');
  li.className = cond ? 'pass' : 'fail';
  li.textContent = (cond ? 'PASS ' : 'FAIL ') + name;
  results.append(li);
  cond ? passed++ : failed++;
}
async function errorOf(fn) { try { await fn(); return null; } catch (e) { return e; } }
const names = (list) => list.filter((i) => !i.archived).map((i) => i.name);
const matchName = (a, b) => a.toLowerCase() === b.toLowerCase();

try {
  await db.clearAllData();

  // Seeding
  const body = await cfg.getList('body');
  ok(body.length === 19 && body[0].name === 'Hot flashes' && body[0].id === 'hot-flashes', 'body defaults seeded with stable ids');
  ok(names(body).includes('Trouble falling or staying asleep') && !names(body).includes('Poor sleep') && names(body).includes('Brain fog'), 'new users: renamed sleep item, Brain fog separate');
  ok(names(body).slice(15).join() === 'Difficulty concentrating,Increased appetite,Food cravings,Sleeping more than usual', 'new users: 4 new body defaults at the end');
  const NEW_FEELINGS = "Depression,Thoughts of self-harm,Feeling hopeless,Lost joy or interest (anhedonia),Loss of sense of self,Depersonalization";
  ok(names(await cfg.getList('feelings')).join() === 'Anxious,Low mood,Irritable,Mood swings,Overwhelmed,' + NEW_FEELINGS + ',Worthless or guilty,Sensitive to rejection,Conflicts with people,Out of control', 'feelings defaults (15, sentence case)');
  ok(JSON.stringify(await cfg.getSupportItemIds()) === '["thoughts-of-self-harm"]', 'new users: self-harm item flagged for support');
  ok((await cfg.getList('impacts')).length === 4, 'impacts defaults');
  ok((await cfg.getList('meds')).length === 0, 'medications start empty');
  ok(names(await cfg.getList('tags')).join() === 'Alcohol,Stress,Exercise,Poor sleep,Travel,Sick,New med', 'tag defaults (7, no Caffeine for new users)');
  ok((await cfg.getList('body'))[0].id === 'hot-flashes', 'seeding happens once');
  const concurrent = await Promise.all([cfg.getList('impacts'), cfg.addItem('impacts', 'Missed work')]);
  ok(concurrent[1].item.name === 'Missed work' && (await cfg.getList('impacts')).length === 5, 'reads and writes queue without deadlock');

  // Add
  const { item: mag } = await cfg.addItem('meds', '  Magnesium   glycinate ');
  ok(mag.name === 'Magnesium glycinate' && mag.id.startsWith('u-'), 'add trims and gets a new id');
  ok((await errorOf(() => cfg.addItem('meds', 'magnesium GLYCINATE'))) instanceof cfg.ConfigError, 'add rejects case-insensitive duplicate');
  ok((await errorOf(() => cfg.addItem('meds', '   '))) instanceof cfg.ConfigError, 'add rejects empty name');
  ok((await errorOf(() => cfg.addItem('meds', 'x'.repeat(61)))) instanceof cfg.ConfigError, 'add rejects over-long name');

  // Rename
  await cfg.renameItem('body', 'hot-flashes', 'Hot flushes');
  const renamed = (await cfg.getList('body')).find((i) => i.id === 'hot-flashes');
  ok(renamed.name === 'Hot flushes', 'rename keeps id');
  ok((await errorOf(() => cfg.renameItem('body', 'fatigue', 'headache'))) instanceof cfg.ConfigError, 'rename rejects duplicate');
  await cfg.renameItem('body', 'fatigue', 'FATIGUE');
  ok((await cfg.getList('body')).find((i) => i.id === 'fatigue').name === 'FATIGUE', 'rename to a different case of itself is allowed');

  // Move
  await cfg.moveItem('feelings', 'low-mood', -1);
  ok(names(await cfg.getList('feelings'))[0] === 'Low mood', 'move up');
  ok((await cfg.moveItem('feelings', 'low-mood', -1)) === false, 'move up at top is a no-op');
  await cfg.archiveItem('feelings', 'irritable');
  await cfg.moveItem('feelings', 'anxious', 1); // should skip archived "Irritable"
  ok(names(await cfg.getList('feelings')).slice(0, 4).join() === 'Low mood,Mood swings,Anxious,Overwhelmed', 'move skips archived items');
  // Move to a position (drag and drop, Move to top / bottom): archived items keep their slots
  const before = await cfg.getList('feelings');
  const act = before.filter((i) => !i.archived).map((i) => i.id);
  await cfg.moveItemTo('feelings', act[0], act.length - 1);
  const after = await cfg.getList('feelings');
  ok(after.filter((i) => !i.archived).map((i) => i.id).join() === [...act.slice(1), act[0]].join(), 'moveItemTo: first to last');
  ok(after.findIndex((i) => i.id === 'irritable') === before.findIndex((i) => i.id === 'irritable'), 'moveItemTo leaves archived items where they were');
  await cfg.moveItemTo('feelings', act[0], 0);
  ok(names(await cfg.getList('feelings')).slice(0, 4).join() === 'Low mood,Mood swings,Anxious,Overwhelmed', 'moveItemTo: back to the top');
  ok((await cfg.moveItemTo('feelings', act[0], -5)) === false, 'moveItemTo to the same place is a no-op');

  // Archive / restore
  const feelings = await cfg.getList('feelings');
  ok(feelings.length === 15 && feelings.find((i) => i.id === 'irritable').archived, 'archive keeps the item');
  const re = await cfg.addItem('feelings', 'irritable');
  ok(re.restored && re.item.id === 'irritable', 'adding an archived name restores it');
  await cfg.archiveItem('feelings', 'irritable');
  ok((await errorOf(() => cfg.renameItem('feelings', 'anxious', 'Irritable')))?.message.includes('Archived'), 'rename clash with archived explains it');
  await cfg.restoreItem('feelings', 'irritable');
  ok(!(await cfg.getList('feelings')).find((i) => i.id === 'irritable').archived, 'restore');

  // Bleeding fields
  ok(JSON.stringify(await cfg.getBleedingFields()) === '{"clots":false,"flooding":false,"crampPain":false}', 'bleeding fields default off');
  await cfg.setBleedingField('flooding', true);
  ok((await cfg.getBleedingFields()).flooding === true && (await cfg.getBleedingFields()).clots === false, 'bleeding toggle saves');
  ok((await errorOf(() => cfg.setBleedingField('nope', true))) !== null, 'unknown bleeding field rejected');

  // ---- Migration: an existing user's own wordings (the real scenario) ----
  await db.clearAllData();
  const userList = [
    ...['Anxious', 'Low mood', 'Irritable', 'Mood swings', 'Overwhelmed'].map((n) => ({ id: n.toLowerCase().replace(/ /g, '-'), name: n, archived: false })),
    { id: 'u-aaa1', name: 'Deep Depression', archived: false },
    { id: 'u-aaa2', name: 'Thoughts of Self-Harm', archived: false },
    { id: 'u-aaa3', name: 'Feeling Hopeless', archived: false },
    { id: 'u-aaa4', name: 'Anhedonia', archived: false },
    { id: 'u-aaa5', name: 'Don\u2019t Know Who I Am', archived: false }, // curly apostrophe, as macOS often types
    { id: 'u-aaa6', name: 'Depersonalization', archived: false },
  ];
  await db.setSetting('list.feelings', userList);
  await db.saveEntry('2026-11-20', { ratings: { 'u-aaa2': 3, 'u-aaa4': 6 }, note: 'kept' });
  const migrated = await cfg.getList('feelings');
  ok(migrated.length === 15, 'migration: no duplicates added (11 + 4 new in v4)');
  ok(names(migrated).slice(5).join() === NEW_FEELINGS + ',Worthless or guilty,Sensitive to rejection,Conflicts with people,Out of control', 'migration: renamed to new wording, same order, v4 appended');
  ok(migrated.slice(5, 11).map((i) => i.id).join() === 'u-aaa1,u-aaa2,u-aaa3,u-aaa4,u-aaa5,u-aaa6', 'migration: ids unchanged');
  ok(JSON.stringify(await cfg.getSupportItemIds()) === '["u-aaa2"]', 'migration: user\'s self-harm item flagged');
  const logged = await db.getEntry('2026-11-20');
  ok(logged.note === 'kept' && !('ratings' in logged), 'migration: old 0–10 ratings cleared (v4), other data kept');
  ok((await db.getSetting('configVersion')) === 6, 'migration: version recorded');
  await cfg.renameItem('feelings', 'u-aaa1', 'Deep Depression');
  ok(names(await cfg.getList('feelings')).includes('Deep Depression'), 'migration runs only once (later renames stick)');

  // Migration: partial list, archived item, nothing matching
  await db.clearAllData();
  await db.setSetting('list.feelings', [
    { id: 'anxious', name: 'Anxious', archived: false },
    { id: 'u-b1', name: 'anhedonia', archived: true },
  ]);
  const partial = await cfg.getList('feelings');
  ok(partial.length === 11, 'migration: missing items appended');
  const anh = partial.find((i) => i.id === 'u-b1');
  ok(anh.name === 'Lost joy or interest (anhedonia)' && anh.archived, 'migration: archived item renamed, stays archived');
  ok(partial.find((i) => i.name === 'Thoughts of self-harm').support === true, 'migration: appended self-harm item flagged');

  // ---- Body defaults v3 ----
  const NEW_BODY = 'Lightheaded or floaty,Moving slowly,Clumsy,Ear pressure or tinnitus,Ocular migraine (aura)';
  await db.clearAllData();
  ok(names(await cfg.getList('body')).slice(10, 15).join() === NEW_BODY, 'new users: 5 v3 body defaults, on');
  await db.clearAllData();
  await db.setSetting('configVersion', 2); // a user who already had the v2 feelings update
  await db.setSetting('list.body', [
    { id: 'hot-flashes', name: 'Hot flashes', archived: false },
    { id: 'u-c1', name: 'clumsy', archived: false },          // typed in themselves
    { id: 'u-c2', name: 'Tinnitus', archived: true },          // different wording: not merged
  ]);
  const b3 = await cfg.getList('body');
  ok(b3.find((i) => i.id === 'u-c1').name === 'Clumsy', 'v3: own "clumsy" adopted and sentence-cased, same id');
  ok(b3.filter((i) => i.name === 'Clumsy').length === 1, 'v3: no duplicate Clumsy');
  ok(names(b3).join() === 'Hot flashes,Clumsy,Lightheaded or floaty,Moving slowly,Ear pressure or tinnitus,Ocular migraine (aura),Trouble falling or staying asleep,Difficulty concentrating,Increased appetite,Food cravings,Sleeping more than usual', 'v3 then v4: missing defaults appended');
  ok((await db.getSetting('configVersion')) === 6, 'v3: version recorded');

  // ---- v4: sleep rename, new defaults, ratings cleared for the 1–6 scale ----
  await db.clearAllData();
  await db.setSetting('configVersion', 3);
  await db.setSetting('list.body', [
    { id: 'hot-flashes', name: 'Hot flashes', archived: false },
    { id: 'poor-sleep', name: 'Poor sleep', archived: false },
    { id: 'brain-fog', name: 'Brain fog', archived: false },
    { id: 'u-d1', name: 'food cravings', archived: true },     // own item, archived: adopted, stays archived
  ]);
  await db.setSetting('list.feelings', [{ id: 'anxious', name: 'Anxious', archived: false }]);
  await db.setSetting('list.tags', [{ id: 'poor-sleep', name: 'Poor sleep', archived: false }]);
  await db.saveEntry('2026-11-01', { ratings: { 'poor-sleep': 8 }, supportCard: 'shown' });       // ratings only
  await db.saveEntry('2026-11-02', { ratings: { 'poor-sleep': 0 }, bleeding: 'light',
    bleedingDetails: { clots: true, crampPain: 7 }, tags: ['poor-sleep'], supportCard: 'dismissed' });
  await db.saveEntry('2026-11-03', { bleeding: 'medium', bleedingDetails: { crampPain: 4 } });
  const b4 = await cfg.getList('body');
  const sleep = b4.find((i) => i.id === 'poor-sleep');
  ok(sleep.name === 'Trouble falling or staying asleep', 'v4: "Poor sleep" renamed in place (same id)');
  ok(b4.find((i) => i.id === 'brain-fog').name === 'Brain fog' && b4.length === 7, 'v4: Brain fog kept separate; 3 new appended');
  ok(b4.find((i) => i.id === 'u-d1').name === 'Food cravings' && b4.find((i) => i.id === 'u-d1').archived, 'v4: own archived item adopted, stays archived');
  ok(names(await cfg.getList('feelings')).join() === 'Anxious,Worthless or guilty,Sensitive to rejection,Conflicts with people,Out of control', 'v4: 4 new feelings appended');
  ok((await cfg.getList('tags'))[0].name === 'Poor sleep', 'v4: the "Poor sleep" tag is untouched');
  ok((await db.getEntry('2026-11-01')) === null, 'v4: a day with only ratings goes back to unknown');
  const d2 = await db.getEntry('2026-11-02');
  ok(!('ratings' in d2) && !('supportCard' in d2) && d2.bleeding === 'light' && d2.tags.join() === 'poor-sleep'
    && JSON.stringify(d2.bleedingDetails) === '{"clots":true}', 'v4: ratings, cramp pain and card state cleared; the rest kept');
  const d3 = await db.getEntry('2026-11-03');
  ok(d3.bleeding === 'medium' && !('bleedingDetails' in d3), 'v4: empty bleeding details removed');
  ok((await db.getSetting('configVersion')) === 6, 'v4: version recorded');
  await db.saveEntry('2026-11-04', { ratings: { 'poor-sleep': 3 } });
  await cfg.ensureMigrated();
  await cfg.getList('body');
  ok((await db.getEntry('2026-11-04'))?.ratings['poor-sleep'] === 3, 'v4: runs once; new ratings are never cleared'); 

  // ---- v5: "Don't know who I am" renamed "Loss of sense of self" (same id, data kept) ----
  await db.clearAllData();
  await db.setSetting('configVersion', 4);
  await db.setSetting('list.feelings', [
    { id: 'anxious', name: 'Anxious', archived: false },
    { id: 'don-t-know-who-i-am', name: "Don't know who I am", archived: false },
    { id: 'depersonalization', name: 'Depersonalization', archived: false },
  ]);
  await db.saveEntry('2026-11-10', { ratings: { 'don-t-know-who-i-am': 4, anxious: 2 }, note: 'kept' });
  const f5 = await cfg.getList('feelings');
  ok(f5[1].id === 'don-t-know-who-i-am' && f5[1].name === 'Loss of sense of self' && f5.length === 3, 'v5: renamed in place, same id and position, nothing added');
  const e5 = await db.getEntry('2026-11-10');
  ok(e5.ratings['don-t-know-who-i-am'] === 4 && e5.ratings.anxious === 2 && e5.note === 'kept', 'v5: logged ratings stay attached');
  ok((await db.getSetting('configVersion')) === 6, 'v5: version recorded');
  // archived, curly apostrophe: renamed, stays archived
  await db.clearAllData();
  await db.setSetting('configVersion', 4);
  await db.setSetting('list.feelings', [{ id: 'u-x', name: 'Don\u2019t Know Who I Am', archived: true }]);
  const f5b = (await cfg.getList('feelings'))[0];
  ok(f5b.name === 'Loss of sense of self' && f5b.archived && f5b.id === 'u-x', 'v5: archived item renamed, stays archived');
  // user's own wording, or the new name already taken: left alone
  await db.clearAllData();
  await db.setSetting('configVersion', 4);
  await db.setSetting('list.feelings', [{ id: 'u-y', name: 'Not myself', archived: false }]);
  ok(names(await cfg.getList('feelings')).join() === 'Not myself', 'v5: a reworded item is left alone, nothing added');
  await db.clearAllData();
  await db.setSetting('configVersion', 4);
  await db.setSetting('list.feelings', [{ id: 'a', name: "Don't know who I am", archived: false }, { id: 'b', name: 'loss of sense of self', archived: false }]);
  ok(names(await cfg.getList('feelings')).join() === "Don't know who I am,loss of sense of self", 'v5: no rename when the new name is already used');
  // new users get the new default
  await db.clearAllData();
  ok((await cfg.getList('feelings')).some((i) => i.name === 'Loss of sense of self' && i.id === 'loss-of-sense-of-self') && !names(await cfg.getList('feelings')).includes("Don't know who I am"), 'new users: "Loss of sense of self" default');

  // ---- Symptom library ----
  await db.clearAllData();
  ok(cfg.LIBRARY.length === 7 && cfg.LIBRARY.reduce((n, g) => n + g.items.length, 0) === 23, 'library: 7 groups, 23 items');
  ok((await cfg.getLibraryOn()).size === 0, 'library: all off by default');
  const on1 = await cfg.setLibraryItem('nausea', true);
  ok(on1.list === 'body' && on1.item.name === 'Nausea' && on1.item.library === 'nausea', 'library: on adds to body');
  ok(names(await cfg.getList('body')).at(-1) === 'Nausea', 'library: joins the end of Body symptoms');
  ok((await cfg.getLibraryOn()).has('nausea'), 'library: reported on');
  await cfg.setLibraryItem('nausea', false);
  const offItem = (await cfg.getList('body')).find((i) => i.library === 'nausea');
  ok(offItem.archived && offItem.id === on1.item.id, 'library: off archives, keeps id');
  ok(!(await cfg.getLibraryOn()).has('nausea'), 'library: reported off');
  const on2 = await cfg.setLibraryItem('nausea', true);
  ok(on2.item.id === on1.item.id && (await cfg.getList('body')).filter((i) => i.name === 'Nausea').length === 1, 'library: back on reuses the same item');
  const rage = await cfg.setLibraryItem('rage', true);
  ok(rage.list === 'feelings' && names(await cfg.getList('feelings')).includes('Rage'), 'library: Feelings group joins Feelings');
  await cfg.addItem('body', 'restless legs');
  const rl = await cfg.setLibraryItem('restless-legs', true);
  ok(rl.item.id.startsWith('u-') && (await cfg.getList('body')).filter((i) => matchName(i.name, 'restless legs')).length === 1, 'library: links an existing custom item, no duplicate');
  await cfg.setLibraryItem('nausea', false);
  const clashErr = await errorOf(() => cfg.renameItem('body', 'fatigue', 'nausea'));
  ok(clashErr?.message.includes('Symptom library'), 'library: rename clash points to the library');
  const { item: custom } = await cfg.addItem('body', 'Jaw clenching');
  ok(custom.id.startsWith('u-') && !custom.library, 'custom symptoms still added as before');
  ok(names(await cfg.getList('body')).includes('Jaw clenching'), 'custom symptom listed');

  // ---- Entry emptiness (unknown vs recorded) ----
  const { isEmptyEntry, IS_BLEEDING } = await import('../js/entry.js');
  ok(isEmptyEntry(null) && isEmptyEntry({ date: 'x', supportCard: 'dismissed', createdAt: 'y' }), 'entry: nothing recorded = empty (unknown)');
  ok(!isEmptyEntry({ ratings: { a: 1 } }), 'entry: a 1 (Not at all) rating is data, not empty');
  const { SCALE, isRating, scaleLabel } = await import('../js/entry.js');
  ok(SCALE.map((x) => `${x.value} ${x.label}`).join() === '1 Not at all,2 Minimal,3 Mild,4 Moderate,5 Severe,6 Extreme', 'scale: 1–6 with clinical labels');
  ok(SCALE.every((x) => x.short && x.short.length <= 4), 'scale: short labels for small screens');
  ok(isRating(1) && isRating(6) && !isRating(0) && !isRating(7) && !isRating('3') && !isRating(null), 'scale: only whole numbers 1–6 are ratings');
  ok(scaleLabel(4) === 'Moderate' && scaleLabel(0) === '', 'scale: labels');
  ok(isEmptyEntry({ ratings: {} , impacts: [], note: '   ' }), 'entry: empty objects, arrays, blank note = empty');
  ok(!isEmptyEntry({ bleeding: 'none' }), "entry: bleeding 'none' is data");
  ok(!IS_BLEEDING('none') && IS_BLEEDING('spotting') && !IS_BLEEDING(undefined), 'entry: which flows count as bleeding');

  // ---- v6: medication schedules. Every med becomes Daily, AM; bare-id logs become AM doses; nothing lost ----
  const M = await import('../js/meds.js');
  await db.clearAllData();
  await db.setSetting('configVersion', 5);
  await db.setSetting('list.meds', [
    { id: 'hrt', name: 'HRT patch', archived: false },
    { id: 'mag', name: 'Magnesium', archived: true },
  ]);
  await db.importData({ app: 'PlumAge', settings: [], entries: [
    { date: '2026-11-01', createdAt: '2026-11-01T08:00:00.000Z', updatedAt: '2026-11-01T09:00:00.000Z', meds: ['mag', 'hrt'], note: 'n' },
    { date: '2026-11-02', createdAt: '2026-11-02T08:00:00.000Z', updatedAt: '2026-11-02T09:00:00.000Z', bleeding: 'light' },
  ] });
  await cfg.ensureMigrated();
  const m6 = await cfg.getList('meds');
  ok(m6.length === 2 && m6.every((i) => i.schedule === 'daily' && i.times.join() === 'am' && !('days' in i)) && m6[1].archived && m6[0].name === 'HRT patch', 'v6: meds become Daily, AM (ids, names, order, archived kept)');
  const e6 = await db.getEntry('2026-11-01');
  ok(e6.meds.join() === 'hrt@am,mag@am' && e6.note === 'n', 'v6: logged meds become AM doses, in list order; other fields kept');
  ok(e6.updatedAt === '2026-11-01T09:00:00.000Z' && e6.createdAt === '2026-11-01T08:00:00.000Z', 'v6: entry times unchanged (backup merges still compare real edits)');
  ok((await db.getEntry('2026-11-02')).bleeding === 'light' && !('meds' in (await db.getEntry('2026-11-02'))), 'v6: days without meds untouched');
  ok((await db.getSetting('configVersion')) === 6, 'v6: version recorded');
  await cfg.ensureMigrated();
  ok((await db.getEntry('2026-11-01')).meds.join() === 'hrt@am,mag@am', 'v6: runs once');

  // ---- Medication schedules (pure) ----
  ok(M.scheduleText({ schedule: 'daily', times: ['pm'] }) === 'PM' && M.scheduleText({ schedule: 'days', days: ['fri', 'mon', 'wed'], times: ['pm', 'am'] }) === 'Mon, Wed, Fri · AM and PM'
    && M.scheduleText({ schedule: 'asNeeded' }) === 'As needed' && M.scheduleText({}) === 'AM', 'meds: short summaries ("PM", "Mon, Wed, Fri · AM and PM"); no schedule = Daily, AM');
  ok(M.itemSummary({ dose: ' 200 mg ', schedule: 'daily', times: ['am', 'pm'] }) === '200 mg · AM and PM', 'meds: dose comes first in the row summary');
  ok(M.scheduleLong({ schedule: 'days', days: ['mon', 'wed', 'fri'], times: ['am'] }) === 'Monday, Wednesday and Friday, AM', 'meds: long form for screen readers and the summary');
  ok(M.weekdayOf('2026-12-07') === 'mon' && M.weekdayOf('2026-12-06') === 'sun', 'meds: weekday of a local date (week starts Monday)');
  const mwf = { schedule: 'days', days: ['mon', 'wed', 'fri'], times: ['am', 'pm'] };
  ok(M.scheduledTimes(mwf, '2026-12-07').join() === 'am,pm' && M.scheduledTimes(mwf, '2026-12-08').length === 0
    && M.scheduledTimes({ schedule: 'asNeeded' }, '2026-12-07').length === 0 && M.scheduledTimes({ schedule: 'daily', times: ['pm'] }, '2026-12-08').join() === 'pm', 'meds: what is scheduled on a date');
  ok(M.orderTokens(['b@pm', 'a', 'b@am', 'a@pm', 'b@pm'], [{ id: 'a' }, { id: 'b' }]).join() === 'a@pm,a,b@am,b@pm', 'meds: logs kept in list order, AM before PM, no duplicates');
  ok(M.upgradeMedTokens(['x', 'y', 'x@pm'], [{ id: 'x', schedule: 'daily', times: ['pm'] }, { id: 'y', schedule: 'asNeeded' }]).join() === 'x@am,x@pm,y', 'meds: old bare logs → AM for scheduled items, stay bare for as-needed');

  // ---- Add / edit with dose and schedule ----
  await db.clearAllData();
  const added = await cfg.addItem('meds', 'Vitamin D', { dose: ' 1000  IU ', schedule: 'days', days: ['fri', 'mon'], times: ['pm'] });
  ok(added.item.dose === '1000 IU' && added.item.schedule === 'days' && added.item.days.join() === 'mon,fri' && added.item.times.join() === 'pm', 'add: dose tidied, days in week order');
  const plain = await cfg.addItem('meds', 'Fish oil');
  ok(plain.item.schedule === 'daily' && plain.item.times.join() === 'am' && !plain.item.dose, 'add: default is Daily, AM, no dose');
  let er = await errorOf(() => cfg.addItem('meds', 'Iron', { schedule: 'days', days: [], times: ['am'] }));
  ok(er instanceof cfg.ConfigError && er.message === 'Choose at least one day.' && er.field === 'days', 'add: Set days needs at least one day');
  er = await errorOf(() => cfg.addItem('meds', 'Iron', { schedule: 'daily', times: [] }));
  ok(er instanceof cfg.ConfigError && er.message === 'Choose AM, PM or both.' && er.field === 'times', 'add: Daily needs AM, PM or both');
  ok((await cfg.getList('meds')).length === 2, 'add: a refused add changes nothing');
  const pr = await cfg.addItem('meds', 'Ibuprofen', { schedule: 'asNeeded', times: ['am'], days: ['mon'] });
  ok(pr.item.schedule === 'asNeeded' && !('times' in pr.item) && !('days' in pr.item), 'add: As needed keeps no days or times');
  const up = await cfg.updateMed(added.item.id, { name: 'Vitamin D3', dose: '', schedule: 'daily', times: ['am', 'pm'], days: ['mon'] });
  ok(up.id === added.item.id && up.name === 'Vitamin D3' && up.schedule === 'daily' && up.times.join() === 'am,pm' && !('days' in up) && !('dose' in up), 'edit: name, dose and schedule saved together; same id');
  er = await errorOf(() => cfg.updateMed(added.item.id, { name: 'Fish oil', schedule: 'daily', times: ['am'] }));
  ok(er instanceof cfg.ConfigError && er.field === 'name', 'edit: name clash refused');
  er = await errorOf(() => cfg.updateMed(added.item.id, { name: 'Vitamin D3', dose: 'x'.repeat(41), schedule: 'daily', times: ['am'] }));
  ok(er instanceof cfg.ConfigError && er.field === 'dose' && (await cfg.getList('meds'))[0].times.join() === 'am,pm', 'edit: over-long dose refused; nothing changed');
  await db.clearAllData();

  // ---- Support card rules ----
  const { supportState } = await import('../js/support.js');
  const ids = ['sh'];
  ok(!supportState(null, ids).show, 'support: no entry, no card');
  ok(!supportState({ ratings: { sh: 1 } }, ids).show, 'support: rating 1 (Not at all), no card');
  const first = supportState({ ratings: { sh: 2 } }, ids);
  ok(first.show && first.markShown, 'support: rating 2 (Minimal) shows and marks shown');
  ok(supportState({ ratings: { sh: 6 } }, ids).show, 'support: rating 6 shows');
  ok(supportState({ ratings: { sh: 1 }, supportCard: 'shown' }, ids).show, 'support: stays for the day once shown');
  ok(!supportState({ ratings: { sh: 6 }, supportCard: 'dismissed' }, ids).show, 'support: dismissed never returns that day');
  ok(!supportState({ ratings: { other: 6 } }, ids).show, 'support: other ratings do not trigger');

  await db.clearAllData();
} catch (err) {
  ok(false, 'uncaught: ' + err);
}
document.getElementById('summary').textContent = `${passed} passed, ${failed} failed`;
document.body.dataset.done = failed ? 'fail' : 'pass';
fetch('../__report', { method: 'POST', body: results.innerText + '\n' + document.getElementById('summary').textContent }).catch(() => {});
