/**
 * PlumAge data layer — IndexedDB, on-device only.
 *
 * Database "plumage"
 *   entries   keyPath "date"  — one record per calendar day, "YYYY-MM-DD" (local time)
 *             { date, createdAt, updatedAt, ...fields }
 *   settings  keyPath "key"   — { key, value }
 *
 * Every function returns a Promise. Nothing here touches the network.
 */

let DB_NAME = 'plumage';
export const DB_VERSION = 1;
export const STORES = Object.freeze({ entries: 'entries', settings: 'settings' });

let dbPromise = null;

/** Tests only: point the data layer at a throwaway database. Call before any other function. */
export function useDatabaseName(name) {
  if (dbPromise) throw new Error('Database already open');
  DB_NAME = name;
}

/** Opens (and upgrades) the database once; later calls reuse the connection. */
export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) {
      reject(new Error('IndexedDB is not available in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db = req.result;
      // Add a new `case` per version; never edit an old one.
      switch (event.oldVersion) {
        case 0:
          db.createObjectStore(STORES.entries, { keyPath: 'date' });
          db.createObjectStore(STORES.settings, { keyPath: 'key' });
        // falls through
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      // Another tab opened a newer version: let it upgrade.
      db.onversionchange = () => { db.close(); dbPromise = null; };
      resolve(db);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => console.warn('PlumAge: database upgrade blocked by another open tab.');
  });
  return dbPromise;
}

/** Runs `fn(storeOrStores)` in a transaction and resolves when it commits. */
async function tx(storeNames, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeNames, mode);
    const stores = Array.isArray(storeNames)
      ? Object.fromEntries(storeNames.map((n) => [n, t.objectStore(n)]))
      : t.objectStore(storeNames);
    let result;
    Promise.resolve(fn(stores)).then((r) => { result = r; }, (e) => { t.abort(); reject(e); });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  });
}

/** Wraps an IDBRequest in a Promise. */
function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/* ---------- Dates ---------- */

/** Local-time date key "YYYY-MM-DD". (Not toISOString — that is UTC and shifts days.) */
export function toDateKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** "YYYY-MM-DD" → local Date at midnight. */
export function fromDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
function assertDateKey(date) {
  if (typeof date !== 'string' || !DATE_KEY_RE.test(date)) {
    throw new TypeError(`Expected a "YYYY-MM-DD" date key, got ${JSON.stringify(date)}`);
  }
}

/* ---------- Entries (one per date) ---------- */

export async function getEntry(date) {
  assertDateKey(date);
  return (await tx(STORES.entries, 'readonly', (s) => req(s.get(date)))) ?? null;
}

/**
 * Merges `fields` into the entry for `date`, creating it if needed.
 * A field set to `undefined` is removed. Returns the saved record.
 */
export async function saveEntry(date, fields = {}) {
  assertDateKey(date);
  return tx(STORES.entries, 'readwrite', async (s) => {
    const now = new Date().toISOString();
    const existing = await req(s.get(date));
    const record = { ...(existing || { createdAt: now }), ...fields, date, updatedAt: now };
    for (const k of Object.keys(record)) if (record[k] === undefined) delete record[k];
    await req(s.put(record));
    return record;
  }).then((record) => { persistAfterFirstSave(); return record; });
}

export async function deleteEntry(date) {
  assertDateKey(date);
  await tx(STORES.entries, 'readwrite', (s) => req(s.delete(date)));
}

/** Entries with from <= date <= to, ascending by date. Either bound may be omitted. */
export async function getEntries(from, to) {
  let range = null;
  if (from && to) range = IDBKeyRange.bound(from, to);
  else if (from) range = IDBKeyRange.lowerBound(from);
  else if (to) range = IDBKeyRange.upperBound(to);
  return tx(STORES.entries, 'readonly', (s) => req(s.getAll(range)));
}

export async function countEntries() {
  return tx(STORES.entries, 'readonly', (s) => req(s.count()));
}

/* ---------- Settings ---------- */

export async function getSetting(key, fallback = undefined) {
  const row = await tx(STORES.settings, 'readonly', (s) => req(s.get(key)));
  return row ? row.value : fallback;
}

export async function setSetting(key, value) {
  await tx(STORES.settings, 'readwrite', (s) => req(s.put({ key, value })));
  return value;
}

export async function deleteSetting(key) {
  await tx(STORES.settings, 'readwrite', (s) => req(s.delete(key)));
}

/** All settings as a plain object. */
export async function getAllSettings() {
  const rows = await tx(STORES.settings, 'readonly', (s) => req(s.getAll()));
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/* ---------- Backup / reset ---------- */

/** Everything in one JSON-safe object, for a user-initiated file export. */
export async function exportData() {
  const { entries, settings } = await tx([STORES.entries, STORES.settings], 'readonly', async (s) => ({
    entries: await req(s.entries.getAll()),
    settings: await req(s.settings.getAll()),
  }));
  return { app: 'PlumAge', schema: DB_VERSION, exportedAt: new Date().toISOString(), entries, settings };
}

/**
 * Loads an exportData() object. With { replace: true } existing data is cleared
 * first; otherwise imported records overwrite matching dates/keys only.
 */
export async function importData(data, { replace = false } = {}) {
  if (!data || data.app !== 'PlumAge' || !Array.isArray(data.entries) || !Array.isArray(data.settings)) {
    throw new Error('This file is not a PlumAge backup.');
  }
  data.entries.forEach((e) => assertDateKey(e && e.date));
  await tx([STORES.entries, STORES.settings], 'readwrite', async (s) => {
    if (replace) {
      await req(s.entries.clear());
      await req(s.settings.clear());
    }
    for (const e of data.entries) s.entries.put(e);
    for (const row of data.settings) if (row && typeof row.key === 'string') s.settings.put(row);
  });
  return { entries: data.entries.length, settings: data.settings.length };
}

/** Removes all entries and settings from this device. */
export async function clearAllData() {
  await tx([STORES.entries, STORES.settings], 'readwrite', async (s) => {
    await req(s.entries.clear());
    await req(s.settings.clear());
  });
}

/** Asks the browser not to evict our storage under pressure. Resolves to true/false. */
export async function requestPersistence() {
  if (!navigator.storage || !navigator.storage.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

/** Once per session, after an entry is first saved: ask for persistent storage (only worth it once there's data). */
let persistAsked = false;
function persistAfterFirstSave() {
  if (persistAsked) return;
  persistAsked = true;
  requestPersistence().catch(() => {});
}

/** 'yes' | 'no' | 'unsupported': whether the browser has agreed not to clear PlumAge's data. */
export async function storageProtection() {
  if (!navigator.storage?.persisted) return 'unsupported';
  try { return (await navigator.storage.persisted()) ? 'yes' : 'no'; } catch { return 'unsupported'; }
}
