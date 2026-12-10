/**
 * PlumAge — user configuration stored in the `settings` store.
 *
 *   "list.<key>"      [{ id, name, archived, support? }]   ordered; order = display order
 *                     meds items also have { dose?, schedule, days?, times? } (see js/meds.js)
 *   "bleedingFields"  { clots, flooding, crampPain }   booleans
 *   "configVersion"   number — which one-time updates (MIGRATIONS below) have run
 *
 * `support: true` marks the feelings item that triggers the support card
 * ("Thoughts of self-harm"). It follows the id, so it survives a rename.
 *
 * Items are never deleted, only archived, and their `id` never changes, so daily
 * entries can reference an item by id and survive renames and archiving.
 */
import { getSetting, setSetting, getEntries, saveEntry, deleteEntry, importData } from './db.js';
import { isEmptyEntry } from './entry.js';
import { SCHEDULES, WEEK, TIMES, MAX_DOSE_LENGTH, DEFAULT_SCHEDULE, withSchedule, upgradeMedTokens } from './meds.js';

/**
 * The app's public address: shown on computers (link, Copy link, QR code) so the person can open PlumAge on
 * their phone. Change it here only. Shown without "index.html" (see displayUrl in install.js).
 */
export const APP_URL = 'https://indoubidably.github.io/plumage/';

/** Ko-fi tip link — opened in a new tab only when the person taps "Continue to Ko-fi". */
export const KOFI_URL = 'https://ko-fi.com/S0G82BYHZZ';

/** GoatCounter install-count pixel — the only programmatic outbound request the app makes.
 *  Sent once per device, in installed mode, after the user passes the welcome privacy screen. */
export const COUNTER_URL = 'https://plumagetracker.goatcounter.com/count';

/**
 * This release: shown at the bottom of Settings ("Version 1.0.0 · Released December 3, 2026").
 * Bump `version` and set `date` (YYYY-MM-DD) with every release, together with VERSION in sw.js.
 */
export const RELEASE = Object.freeze({ version: '1.4.0', date: '2026-12-10' });

export const LISTS = Object.freeze([
  {
    key: 'body',
    title: 'Body symptoms',
    noun: 'body symptom',
    hint: 'Physical symptoms you rate each day, from 1 (not at all) to 6 (extreme).',
    defaults: ['Hot flashes', 'Night sweats', 'Trouble falling or staying asleep', 'Fatigue', 'Brain fog', 'Headache',
      'Joint/muscle aches', 'Heart palpitations', 'Breast tenderness', 'Bloating',
      'Lightheaded or floaty', 'Moving slowly', 'Clumsy', 'Ear pressure or tinnitus', 'Ocular migraine (aura)',
      'Difficulty concentrating', 'Increased appetite', 'Food cravings', 'Sleeping more than usual'],
  },
  {
    key: 'feelings',
    title: 'Feelings',
    noun: 'feeling',
    hint: 'Emotions and moods you want to keep an eye on.',
    defaults: ['Anxious', 'Low mood', 'Irritable', 'Mood swings', 'Overwhelmed',
      'Depression', 'Thoughts of self-harm', 'Feeling hopeless', 'Lost joy or interest (anhedonia)',
      'Loss of sense of self', 'Depersonalization',
      'Worthless or guilty', 'Sensitive to rejection', 'Conflicts with people', 'Out of control'],
    supportItem: 'Thoughts of self-harm',
  },
  {
    key: 'impacts',
    title: 'Impacts',
    noun: 'impact',
    hint: 'Ways your symptoms affected your day.',
    defaults: ['Reduced productivity', 'Avoided hobbies', 'Avoided social plans', 'Strain on relationships'],
  },
  {
    key: 'meds',
    title: 'Medications & supplements',
    noun: 'medication or supplement',
    hint: 'Anything you take, so you can note it alongside how you feel.',
    empty: 'Nothing here yet. Add anything you take, such as HRT, magnesium or vitamin D.',
    defaults: [],
  },
  {
    key: 'tags',
    title: 'Tags',
    noun: 'tag',
    hint: 'Quick labels for things that might affect how you feel on a given day.',
    defaults: ['Alcohol', 'Caffeine', 'Stress', 'Exercise', 'Poor sleep', 'Travel', 'Sick', 'New med'],
  },
]);

export const BLEEDING_FIELDS = Object.freeze([
  { key: 'clots', label: 'Clots', hint: 'Whether you passed any clots.' },
  { key: 'flooding', label: 'Flooding', hint: 'Bleeding through protection, or changing it every hour or two.' },
  { key: 'crampPain', label: 'Cramp pain', hint: 'How bad cramps were, from 1 (not at all) to 6 (extreme).' },
]);

/**
 * Symptom library: extra items a user can switch on with one tap. Switching one on adds it to
 * `list` (so it joins that category on Today) with `library: <key>`; switching off archives it.
 */
const libraryGroup = (title, list, names) => ({
  title, list, items: names.map((name) => ({ key: slug(name), name })),
});
export const LIBRARY = Object.freeze([
  libraryGroup('Skin, hair, mouth', 'body',
    ['Itchy or crawly skin', 'Dry skin or eyes', 'Burning mouth or tongue', 'Hair thinning', 'Body odor changes']),
  libraryGroup('Nerves and sensations', 'body',
    ['Electric shock sensations', 'Tingling or numbness', 'Dizziness or vertigo', 'Restless legs']),
  libraryGroup('Muscles and joints', 'body', ['Frozen or stiff shoulder', 'Heel or foot pain']),
  libraryGroup('Heart and temperature', 'body', ['Cold flashes or chills', 'Racing heart at night']),
  libraryGroup('Digestion and weight', 'body',
    ['Nausea', 'Reflux or indigestion', 'Food or histamine sensitivities', 'Weight gain']),
  libraryGroup('Urinary and intimate', 'body', ['Urinary urgency or UTIs', 'Vaginal dryness', 'Low libido']),
  libraryGroup('Feelings', 'feelings', ['Rage', 'Sense of dread', 'Loss of confidence']),
]);

export const MAX_NAME_LENGTH = 60;

const listDef = (key) => {
  const def = LISTS.find((l) => l.key === key);
  if (!def) throw new Error(`Unknown list "${key}"`);
  return def;
};
const settingKey = (key) => `list.${key}`;

/** A user-facing error; `message` is safe to show as-is. */
/** A user-facing error; `field` (optional) names the control to focus: 'name' | 'dose' | 'days' | 'times'. */
export class ConfigError extends Error {
  constructor(message, field) { super(message); this.field = field; }
}

/* Writes run one at a time so quick double-taps can't interleave read-modify-write cycles. */
let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function newId(items) {
  const rand = (self.crypto && crypto.randomUUID)
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  const id = `u-${rand}`;
  return items.some((i) => i.id === id) ? newId(items) : id;
}

/** Trims, collapses inner whitespace, enforces non-empty and max length. */
export function cleanName(raw) {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!name) throw new ConfigError('Please enter a name.');
  if (name.length > MAX_NAME_LENGTH) throw new ConfigError(`Please keep names under ${MAX_NAME_LENGTH} characters.`);
  return name;
}

const same = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;

/* ---------- Medication schedules (meds list only) ---------- */

export function cleanDose(raw) {
  const dose = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (dose.length > MAX_DOSE_LENGTH) throw new ConfigError(`Please keep the dose under ${MAX_DOSE_LENGTH} characters.`, 'dose');
  return dose;
}

/** { schedule, days?, times? } as saved: Set days needs a day; Daily and Set days need AM, PM or both. */
export function cleanSchedule({ schedule, days, times } = {}) {
  if (!SCHEDULES.some((s) => s.key === schedule)) throw new ConfigError('Choose Daily, Set days or As needed.', 'schedule');
  if (schedule === 'asNeeded') return { schedule };
  const pickedDays = WEEK.map((w) => w.key).filter((k) => Array.isArray(days) && days.includes(k));
  const pickedTimes = TIMES.map((t) => t.key).filter((k) => Array.isArray(times) && times.includes(k));
  if (schedule === 'days' && !pickedDays.length) throw new ConfigError('Choose at least one day.', 'days');
  if (!pickedTimes.length) throw new ConfigError('Choose AM, PM or both.', 'times');
  return schedule === 'days' ? { schedule, days: pickedDays, times: pickedTimes } : { schedule, times: pickedTimes };
}

/** Writes dose + schedule onto a meds item (validated first, so a bad value changes nothing). */
function applyMedFields(item, fields) {
  const dose = cleanDose(fields.dose);
  const schedule = cleanSchedule(fields);
  delete item.dose;
  delete item.days;
  delete item.times;
  Object.assign(item, schedule, dose ? { dose } : {});
}

/* ---------- Lists ---------- */

/* ---------- One-time updates to saved lists ---------- */

/** Loose match key: case, curly quotes, hyphens and extra spaces don't matter. */
export function matchKey(name) {
  return String(name).toLowerCase().replace(/[\u2018\u2019`]/g, "'").replace(/[^a-z0-9']+/g, ' ').trim();
}

function uniqueId(name, items) {
  const base = slug(name) || 'item';
  let id = base;
  for (let n = 2; items.some((i) => i.id === id); n++) id = `${base}-${n}`;
  return id;
}

/** v2: new feelings. Earlier wordings are renamed in place (same id, so logged data stays attached). */
const FEELINGS_V2 = [
  { name: 'Depression', was: ['Deep depression'] },
  { name: 'Thoughts of self-harm', was: [], support: true },
  { name: 'Feeling hopeless', was: [] },
  { name: 'Lost joy or interest (anhedonia)', was: ['Anhedonia'] },
  { name: "Don't know who I am", was: [] },
  { name: 'Depersonalization', was: ['Depersonalisation'] },
];

/** v3: new body symptom defaults, on for existing users too. */
const BODY_V3 = ['Lightheaded or floaty', 'Moving slowly', 'Clumsy', 'Ear pressure or tinnitus', 'Ocular migraine (aura)']
  .map((name) => ({ name, was: [] }));

/** v4: "Poor sleep" renamed in place (same id, data stays attached), plus new body and feelings defaults. */
const BODY_V4 = [
  { name: 'Trouble falling or staying asleep', was: ['Poor sleep'] },
  ...['Difficulty concentrating', 'Increased appetite', 'Food cravings', 'Sleeping more than usual'].map((name) => ({ name, was: [] })),
];
const FEELINGS_V4 = ['Worthless or guilty', 'Sensitive to rejection', 'Conflicts with people', 'Out of control']
  .map((name) => ({ name, was: [] }));

/**
 * v5: plain renames of saved items (same id, so logged data stays attached). Only an item still using the old
 * wording is renamed: one the user has reworded is left alone, nothing is added, and if the new name is
 * already taken by another item, both stay as they are. Archived items are renamed too and stay archived.
 */
const FEELINGS_V5 = [{ from: "Don't know who I am", to: 'Loss of sense of self' }];
function renameOnly(items, renames) {
  const out = items.map((i) => ({ ...i }));
  for (const { from, to } of renames) {
    const clash = out.some((i) => same(i.name, to));
    if (clash) continue;
    for (const i of out) if (matchKey(i.name) === matchKey(from)) i.name = to;
  }
  return out;
}
export const renameFeelingsV5 = (items) => renameOnly(items, FEELINGS_V5);

export const mergeFeelingsV2 = (items) => mergeDefaults(items, FEELINGS_V2);
export const mergeBodyV3 = (items) => mergeDefaults(items, BODY_V3);
export const mergeBodyV4 = (items) => mergeDefaults(items, BODY_V4);
export const mergeFeelingsV4 = (items) => mergeDefaults(items, FEELINGS_V4);

/**
 * v4: ratings moved from 0–10 to the 1–6 scale. Old values can't be converted meaningfully (and were test
 * data only), so every stored rating and cramp-pain value is removed. The support-card state goes too, since
 * it was decided on the old scale. Entries left with nothing recorded are deleted (back to unknown).
 */
export async function clearOldRatings() {
  for (const entry of await getEntries('0000-01-01', '9999-12-31')) {
    const details = { ...(entry.bleedingDetails || {}) };
    delete details.crampPain;
    const next = { ...entry, ratings: undefined, supportCard: undefined,
      bleedingDetails: Object.keys(details).length ? details : undefined };
    if (isEmptyEntry(next)) await deleteEntry(entry.date);
    else await saveEntry(entry.date, { ratings: undefined, supportCard: undefined, bleedingDetails: next.bleedingDetails });
  }
}

/**
 * Brings new default wordings into a saved list. An existing item matching the new or an
 * earlier wording is renamed in place (same id); otherwise the item is appended.
 * Archived matches stay archived: that was the user's choice.
 */
function mergeDefaults(items, wanted) {
  const out = items.map((i) => ({ ...i }));
  for (const want of wanted) {
    const target = matchKey(want.name);
    const old = want.was.map(matchKey);
    // Prefer an item already using the new wording, then one using an earlier wording.
    const match = out.find((i) => matchKey(i.name) === target) || out.find((i) => old.includes(matchKey(i.name)));
    if (match) {
      const clash = out.some((i) => i !== match && same(i.name, want.name));
      if (!clash) match.name = want.name;
      if (want.support) match.support = true;
    } else {
      out.push({ id: uniqueId(want.name, out), name: want.name, archived: false, ...(want.support ? { support: true } : {}) });
    }
  }
  return out;
}

/**
 * Config update v6: medication schedules. Every saved medication becomes Daily, AM (its name, id, dose-less
 * state and archived flag unchanged), and each day's logs move from a bare id ("taken") to that item's AM dose.
 * Entries are rewritten as they were otherwise (same createdAt / updatedAt), so a later backup merge still
 * compares real edit times. Nothing is dropped.
 */
export async function upgradeMedsV6() {
  const stored = await getSetting(settingKey('meds'));
  const items = Array.isArray(stored) ? stored.map(withSchedule) : [];
  if (Array.isArray(stored)) await setSetting(settingKey('meds'), items);
  const changed = [];
  for (const entry of await getEntries('0000-01-01', '9999-12-31')) {
    if (!Array.isArray(entry.meds) || !entry.meds.length) continue;
    const meds = upgradeMedTokens(entry.meds, items);
    if (meds.join('|') !== entry.meds.join('|')) changed.push({ ...entry, meds });
  }
  if (changed.length) await importData({ app: 'PlumAge', entries: changed, settings: [] });
}

/** Each runs once, in order; `configVersion` is saved after each so an interrupted run never repeats a finished step. */
const listStep = (key, run) => async () => {
  const items = await getSetting(settingKey(key));
  if (Array.isArray(items)) await setSetting(settingKey(key), run(items)); // not yet seeded: defaults are current
};
const MIGRATIONS = [
  { version: 2, run: listStep('feelings', mergeFeelingsV2) },
  { version: 3, run: listStep('body', mergeBodyV3) },
  { version: 4, run: async () => {
    await listStep('body', mergeBodyV4)();
    await listStep('feelings', mergeFeelingsV4)();
    await clearOldRatings();
  } },
  { version: 5, run: listStep('feelings', renameFeelingsV5) },
  { version: 6, run: () => upgradeMedsV6() },
];
const CONFIG_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/** Unqueued: brings saved lists up to date. Lists not yet seeded are skipped (seeding uses current defaults). */
async function migrate() {
  const from = (await getSetting('configVersion')) || 1;
  if (from >= CONFIG_VERSION) return;
  for (const m of MIGRATIONS) {
    if (m.version <= from) continue;
    await m.run();
    await setSetting('configVersion', m.version);
  }
}

/** Resolves once saved lists and entries are up to date. Read entries only after this (Today does). */
export function ensureMigrated() {
  return serial(() => migrate());
}

/** Unqueued: only call from inside serial(). */
async function loadOrSeed(key) {
  const def = listDef(key);
  await migrate();
  const stored = await getSetting(settingKey(key));
  if (Array.isArray(stored)) return stored;
  const seeded = def.defaults.map((name) => ({
    id: slug(name), name, archived: false, ...(name === def.supportItem ? { support: true } : {}),
  }));
  await setSetting(settingKey(key), seeded);
  return seeded;
}

/** Ids of the feelings item(s) that trigger the support card, archived ones included. */
export async function getSupportItemIds() {
  return (await getList('feelings')).filter((i) => i.support).map((i) => i.id);
}

/** The full list (active and archived), seeding defaults on first use. */
export function getList(key) {
  return serial(() => loadOrSeed(key));
}

/** Loads, lets `fn` change a copy, saves it. Returns whatever `fn` returns. */
function update(key, fn) {
  return serial(async () => {
    const items = (await loadOrSeed(key)).map((i) => ({ ...i }));
    const result = fn(items);
    await setSetting(settingKey(key), items);
    return result;
  });
}

function find(items, id) {
  const item = items.find((i) => i.id === id);
  if (!item) throw new ConfigError('That item no longer exists.');
  return item;
}

/**
 * Adds a new active item at the end. If an archived item already has this
 * name it is restored instead. Returns { item, restored }.
 */
export function addItem(key, rawName, medFields = DEFAULT_SCHEDULE) {
  const name = cleanName(rawName);
  if (key === 'meds') applyMedFields({}, medFields); // validate before anything changes
  return update(key, (items) => {
    const match = items.find((i) => same(i.name, name));
    if (match && !match.archived) throw new ConfigError(`"${match.name}" is already on this list.`, 'name');
    if (match) {
      match.archived = false;
      if (key === 'meds') applyMedFields(match, medFields);
      return { item: match, restored: true };
    }
    const item = { id: newId(items), name, archived: false };
    if (key === 'meds') applyMedFields(item, medFields);
    items.push(item);
    return { item, restored: false };
  });
}

function checkClash(items, id, name) {
  const clash = items.find((i) => i.id !== id && same(i.name, name));
  if (!clash) return;
  let where = `"${clash.name}" is already on this list.`;
  if (clash.archived) {
    where = clash.library
      ? `"${clash.name}" is in the Symptom library. Turn it on there instead.`
      : `"${clash.name}" is in Archived. Restore it instead.`;
  }
  throw new ConfigError(where, 'name');
}

export function renameItem(key, id, rawName) {
  const name = cleanName(rawName);
  return update(key, (items) => {
    const item = find(items, id);
    checkClash(items, id, name);
    item.name = name;
    return item;
  });
}

/** Saves a medication's name, dose and schedule together (same id, so its logs stay attached). */
export function updateMed(id, { name: rawName, ...fields }) {
  const name = cleanName(rawName);
  return update('meds', (items) => {
    const item = find(items, id);
    checkClash(items, id, name);
    applyMedFields(item, fields);
    item.name = name;
    return item;
  });
}

/** Moves an active item one place up (-1) or down (+1) among the active items. */
export function moveItem(key, id, direction) {
  return update(key, (items) => {
    const from = items.findIndex((i) => i.id === id);
    if (from < 0) throw new ConfigError('That item no longer exists.');
    let to = from + direction;
    while (to >= 0 && to < items.length && items[to].archived) to += direction;
    if (to < 0 || to >= items.length) return false;
    [items[from], items[to]] = [items[to], items[from]];
    return true;
  });
}

/**
 * Moves an active item to position `index` (0-based) among the active items (drag and drop, Move to
 * top/bottom). Archived items keep their slots. Returns true if the order changed.
 */
export function moveItemTo(key, id, index) {
  return update(key, (items) => {
    const active = items.filter((i) => !i.archived);
    const from = active.findIndex((i) => i.id === id);
    if (from < 0) throw new ConfigError('That item no longer exists.');
    const to = Math.max(0, Math.min(active.length - 1, index));
    if (to === from) return false;
    const [moved] = active.splice(from, 1);
    active.splice(to, 0, moved);
    let k = 0;
    for (let i = 0; i < items.length; i++) if (!items[i].archived) items[i] = active[k++];
    return true;
  });
}

export function archiveItem(key, id) {
  return update(key, (items) => {
    const item = find(items, id);
    item.archived = true;
    return item;
  });
}

export function restoreItem(key, id) {
  return update(key, (items) => {
    const item = find(items, id);
    item.archived = false;
    return item;
  });
}

/* ---------- Symptom library ---------- */

function libraryEntry(key) {
  for (const group of LIBRARY) {
    const item = group.items.find((i) => i.key === key);
    if (item) return { group, item };
  }
  throw new Error(`Unknown library item "${key}"`);
}

/** Set of library keys that are currently switched on (an active list item carries the key). */
export async function getLibraryOn() {
  const on = new Set();
  for (const listKey of new Set(LIBRARY.map((g) => g.list))) {
    for (const i of await getList(listKey)) if (i.library && !i.archived) on.add(i.library);
  }
  return on;
}

/**
 * Switches a library item on or off. On: restores its earlier item if there is one, else
 * links an existing item with the same name (e.g. one the user typed in), else appends a new one.
 * Off: archives it, so past ratings stay attached. Returns { item, list }.
 */
export function setLibraryItem(key, on) {
  const { group, item: lib } = libraryEntry(key);
  return update(group.list, (items) => {
    let item = items.find((i) => i.library === key)
      || items.find((i) => !i.library && matchKey(i.name) === matchKey(lib.name));
    if (on) {
      if (item) {
        item.library = key;
        item.archived = false;
      } else {
        item = { id: uniqueId(lib.name, items), name: lib.name, archived: false, library: key };
        items.push(item);
      }
    } else if (item && item.library === key) {
      item.archived = true;
    }
    return { item: item || null, list: group.list };
  });
}

/* ---------- Bleeding fields ---------- */

/** { clots, flooding, crampPain } — all off until the user turns them on. */
export async function getBleedingFields() {
  const stored = (await getSetting('bleedingFields')) || {};
  return Object.fromEntries(BLEEDING_FIELDS.map((f) => [f.key, stored[f.key] === true]));
}

export function setBleedingField(field, on) {
  if (!BLEEDING_FIELDS.some((f) => f.key === field)) throw new Error(`Unknown bleeding field "${field}"`);
  return serial(async () => {
    const current = await getBleedingFields();
    current[field] = Boolean(on);
    await setSetting('bleedingFields', current);
    return current;
  });
}
