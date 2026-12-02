/**
 * PlumAge — user configuration stored in the `settings` store.
 *
 *   "list.<key>"      [{ id, name, archived, support? }]   ordered; order = display order
 *   "bleedingFields"  { clots, flooding, crampPain }   booleans
 *   "configVersion"   number — which one-time updates (MIGRATIONS below) have run
 *
 * `support: true` marks the feelings item that triggers the support card
 * ("Thoughts of self-harm"). It follows the id, so it survives a rename.
 *
 * Items are never deleted, only archived, and their `id` never changes, so daily
 * entries can reference an item by id and survive renames and archiving.
 */
import { getSetting, setSetting } from './db.js';

export const LISTS = Object.freeze([
  {
    key: 'body',
    title: 'Body symptoms',
    noun: 'body symptom',
    hint: 'Physical symptoms you can rate from 0 to 10 each day.',
    defaults: ['Hot flashes', 'Night sweats', 'Poor sleep', 'Fatigue', 'Brain fog', 'Headache',
      'Joint/muscle aches', 'Heart palpitations', 'Breast tenderness', 'Bloating'],
  },
  {
    key: 'feelings',
    title: 'Feelings',
    noun: 'feeling',
    hint: 'Emotions and moods you want to keep an eye on.',
    defaults: ['Anxious', 'Low mood', 'Irritable', 'Mood swings', 'Overwhelmed',
      'Depression', 'Thoughts of self-harm', 'Feeling hopeless', 'Lost joy or interest (anhedonia)',
      "Don't know who I am", 'Depersonalization'],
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
  { key: 'crampPain', label: 'Cramp pain', hint: 'How bad cramps were, from 0 to 10.' },
]);

export const MAX_NAME_LENGTH = 60;

const listDef = (key) => {
  const def = LISTS.find((l) => l.key === key);
  if (!def) throw new Error(`Unknown list "${key}"`);
  return def;
};
const settingKey = (key) => `list.${key}`;

/** A user-facing error; `message` is safe to show as-is. */
export class ConfigError extends Error {}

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

export function mergeFeelingsV2(items) {
  const out = items.map((i) => ({ ...i }));
  for (const want of FEELINGS_V2) {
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

const MIGRATIONS = [
  { version: 2, list: 'feelings', run: mergeFeelingsV2 },
];
const CONFIG_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;

/** Unqueued: brings saved lists up to date. Lists not yet seeded are skipped (seeding uses current defaults). */
async function migrate() {
  const from = (await getSetting('configVersion')) || 1;
  if (from >= CONFIG_VERSION) return;
  for (const m of MIGRATIONS) {
    if (m.version <= from) continue;
    const items = await getSetting(settingKey(m.list));
    if (Array.isArray(items)) await setSetting(settingKey(m.list), m.run(items));
  }
  await setSetting('configVersion', CONFIG_VERSION);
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
export function addItem(key, rawName) {
  const name = cleanName(rawName);
  return update(key, (items) => {
    const match = items.find((i) => same(i.name, name));
    if (match && !match.archived) throw new ConfigError(`"${match.name}" is already on this list.`);
    if (match) {
      match.archived = false;
      return { item: match, restored: true };
    }
    const item = { id: newId(items), name, archived: false };
    items.push(item);
    return { item, restored: false };
  });
}

export function renameItem(key, id, rawName) {
  const name = cleanName(rawName);
  return update(key, (items) => {
    const item = find(items, id);
    const clash = items.find((i) => i.id !== id && same(i.name, name));
    if (clash) {
      throw new ConfigError(clash.archived
        ? `"${clash.name}" is in Archived. Restore it instead.`
        : `"${clash.name}" is already on this list.`);
    }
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
