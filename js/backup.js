/**
 * PlumAge — backups and exports.
 *
 *  - Backup file (for restoring): JSON with every entry and setting (lists with archived and library items,
 *    remembered name/DOB if saved), the rating scale, an app version and the export date.
 *  - Spreadsheet (for viewing): CSV, one row per recorded day, one column per symptom.
 *  - Import: validate, summarise, then Replace everything or Merge (newer entry wins for a day in both).
 *  - Backup reminder rule (Today banner).
 *
 * The pure functions (parseBackup, planMerge, buildCsv, reminderDue, file names) take plain data so they are
 * easy to test; the rest reads and writes through js/db.js.
 */
import { exportData, importData, DB_VERSION, toDateKey, getSetting, setSetting } from './db.js';
import { LISTS, matchKey } from './config.js';
import { SCALE, isRating } from './entry.js';
import { withSchedule, upgradeMedTokens, parseMedToken, medToken } from './meds.js';

/** 2: medication schedules (items have schedule/times; logs are "<id>@am" / "<id>@pm" / "<id>"). Format 1 is upgraded on import. */
export const BACKUP_FORMAT = 2;
export const REMIND_AFTER_DAYS = 30;   // since the last backup (or since first use, if never)
export const REMIND_MIN_DAYS = 7;      // only once there are this many recorded days
export const SNOOZE_DAYS = 7;          // "Not now" hides the reminder this long
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

/** Settings that describe this device, not the notebook: never carried in a backup or merged. */
export const DEVICE_ONLY = Object.freeze(['lastBackupAt', 'backupReminderSnoozedUntil', 'installBannerDismissedAt', 'trendsSections']);

export const NOT_A_BACKUP = "This isn't a PlumAge backup file, so nothing was changed. Choose a file named like “PlumAge backup 2026-12-02.json”.";
export const TOO_NEW = 'This backup was made by a newer version of PlumAge. Open PlumAge while you\'re online so it updates, then try again. Nothing was changed.';

const DAY_MS = 86400000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (key) => {
  if (typeof key !== 'string' || !DATE_RE.test(key)) return false;
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
};

/* ---------- File names ---------- */

export const backupFileName = (date = toDateKey()) => `PlumAge backup ${date}.json`;
export const csvFileName = (date = toDateKey()) => `PlumAge data ${date}.csv`;

/** "plumage-v22", from the offline cache's name (the service worker's VERSION); "unknown" without one. */
export async function appVersion() {
  try {
    const keys = (await caches.keys()).filter((k) => /^plumage-v\d+$/.test(k));
    if (!keys.length) return 'unknown';
    return keys.sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))[0];
  } catch { return 'unknown'; }
}

/* ---------- Backup ---------- */

/** Pure: wraps exportData() output as a backup file object. */
export function makeBackup(data, { exportedAt, version }) {
  const entries = [...data.entries].sort((a, b) => (a.date < b.date ? -1 : 1));
  return {
    app: 'PlumAge',
    kind: 'backup',
    format: BACKUP_FORMAT,
    schema: data.schema,
    appVersion: version,
    exportedAt,
    scale: {
      note: 'Every rating is on this 1–6 scale. A missing rating means not rated (unknown), never 1.',
      levels: SCALE.map((s) => ({ value: s.value, label: s.label })),
    },
    days: { count: entries.length, from: entries[0]?.date ?? null, to: entries.at(-1)?.date ?? null },
    entries,
    settings: data.settings.filter((r) => !DEVICE_ONLY.includes(r.key)),
  };
}

export async function buildBackup(now = new Date()) {
  return makeBackup(await exportData(), { exportedAt: now.toISOString(), version: await appVersion() });
}

export function backupFile(backup) {
  const date = toDateKey(new Date(backup.exportedAt));
  return new File([JSON.stringify(backup, null, 1)], backupFileName(date), { type: 'application/json' });
}

/**
 * Pure: a format-1 backup (before medication schedules) brought up to format 2 the same way config update v6
 * changes a device: medications become Daily, AM and each day's bare-id logs become AM doses. Nothing is dropped.
 */
export function upgradeFormat1(data) {
  const row = data.settings.find((r) => r.key === 'list.meds');
  const items = Array.isArray(row?.value) ? row.value.map(withSchedule) : [];
  const settings = data.settings.map((r) => {
    if (r.key === 'list.meds' && Array.isArray(r.value)) return { ...r, value: items };
    if (r.key === 'configVersion' && r.value === 5) return { ...r, value: 6 }; // its v6 step is done right here
    return r;
  });
  const entries = data.entries.map((e) => (Array.isArray(e?.meds) && e.meds.length ? { ...e, meds: upgradeMedTokens(e.meds, items) } : e));
  return { ...data, format: 2, settings, entries };
}

/**
 * Pure: checks a file's text. Returns { ok: true, data, summary } or { ok: false, message }.
 * Nothing is partly imported: any unreadable day rejects the whole file.
 */
export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { ok: false, message: NOT_A_BACKUP }; }
  if (!data || typeof data !== 'object' || data.app !== 'PlumAge' || !Array.isArray(data.entries) || !Array.isArray(data.settings)) {
    return { ok: false, message: NOT_A_BACKUP };
  }
  if ((Number(data.format) || 1) > BACKUP_FORMAT || (Number(data.schema) || 1) > DB_VERSION) return { ok: false, message: TOO_NEW };
  const seen = new Set();
  let bad = 0;
  for (const e of data.entries) {
    if (!e || typeof e !== 'object' || !isRealDate(e.date) || seen.has(e.date)) bad++;
    else seen.add(e.date);
  }
  if (data.settings.some((r) => !r || typeof r.key !== 'string')) bad++;
  if (bad) {
    return { ok: false, message: `This backup looks damaged (${bad} ${bad === 1 ? 'part' : 'parts'} couldn't be read), so nothing was imported. Try another copy of the file.` };
  }
  if ((Number(data.format) || 1) < 2) data = upgradeFormat1(data);
  const dates = [...seen].sort();
  const exported = typeof data.exportedAt === 'string' && !Number.isNaN(Date.parse(data.exportedAt)) ? data.exportedAt : null;
  return {
    ok: true,
    data,
    summary: {
      days: dates.length,
      from: dates[0] ?? null,
      to: dates.at(-1) ?? null,
      exportedAt: exported,
      hasLists: data.settings.some((r) => r.key.startsWith('list.')),
      hasProfile: data.settings.some((r) => r.key === 'summaryProfile'),
    },
  };
}

/* ---------- Merge ---------- */

const listKey = (key) => `list.${key}`;
const RATING_LISTS = ['body', 'feelings'];
const ARRAY_FIELDS = { impacts: 'impacts', meds: 'meds', tags: 'tags' };

/**
 * Pure. `device` and `incoming` are { entries: [...], settings: { key: value } }.
 * Returns { entries, settings: [{ key, value }], stats } — only what needs writing.
 *  - Lists: the device's items stay as they are; backup items it doesn't have are added (archived ones stay
 *    archived). An item with the same name but another id is treated as the same item, and the backup's
 *    entries are rewritten to the device's id, so nothing is duplicated.
 *  - Entries: a day only in the backup is added; a day in both keeps whichever was changed more recently.
 *  - Other settings: kept from the device; ones it doesn't have yet come from the backup.
 */
export function planMerge(device, incoming) {
  const settings = [];
  const idMaps = {};
  for (const { key } of LISTS) {
    const mine = device.settings[listKey(key)];
    const theirs = incoming.settings[listKey(key)];
    idMaps[key] = new Map();
    if (!Array.isArray(theirs)) continue;
    if (!Array.isArray(mine)) { settings.push({ key: listKey(key), value: theirs }); continue; }
    const out = mine.map((i) => ({ ...i }));
    let added = false;
    for (const item of theirs) {
      if (out.some((i) => i.id === item.id)) continue;
      const twin = out.find((i) => matchKey(i.name) === matchKey(item.name));
      if (twin) { idMaps[key].set(item.id, twin.id); continue; }
      out.push({ ...item });
      added = true;
    }
    if (added) settings.push({ key: listKey(key), value: out });
  }

  const remapId = (key, id) => idMaps[key].get(id) ?? id;
  const remap = (entry) => {
    const e = { ...entry };
    if (e.ratings && typeof e.ratings === 'object') {
      const r = {};
      for (const [id, v] of Object.entries(e.ratings)) {
        const to = RATING_LISTS.map((k) => idMaps[k].get(id)).find(Boolean) ?? id;
        if (!(to in r)) r[to] = v;
      }
      e.ratings = r;
    }
    for (const [key, field] of Object.entries(ARRAY_FIELDS)) {
      if (!Array.isArray(e[field])) continue;
      // Medication logs carry a time ("<id>@am"): rewrite only the id part.
      const one = key === 'meds'
        ? (t) => { const { id, time } = parseMedToken(t); return medToken(remapId(key, id), time); }
        : (id) => remapId(key, id);
      e[field] = [...new Set(e[field].map(one))];
    }
    return e;
  };

  const mine = new Map(device.entries.map((e) => [e.date, e]));
  const entries = [];
  const stats = { added: 0, updated: 0, kept: 0 };
  for (const raw of incoming.entries) {
    const theirs = remap(raw);
    const have = mine.get(theirs.date);
    if (!have) { entries.push(theirs); stats.added++; continue; }
    if (String(theirs.updatedAt || '') > String(have.updatedAt || '')) { entries.push(theirs); stats.updated++; } else stats.kept++;
  }

  for (const [key, value] of Object.entries(incoming.settings)) {
    if (key.startsWith('list.') || DEVICE_ONLY.includes(key) || key === 'configVersion') continue;
    if (!(key in device.settings)) settings.push({ key, value });
  }
  return { entries, settings, stats };
}

const settingsObject = (rows) => Object.fromEntries(rows.map((r) => [r.key, r.value]));

/** Writes a parsed backup. mode: 'replace' | 'merge'. Returns { days } or merge stats. */
export async function importBackup(data, mode) {
  if (mode === 'replace') {
    const settings = data.settings.filter((r) => !DEVICE_ONLY.includes(r.key));
    // The file just restored is itself a backup, so count it as the last one.
    if (data.exportedAt) settings.push({ key: 'lastBackupAt', value: data.exportedAt });
    await importData({ app: 'PlumAge', entries: data.entries, settings }, { replace: true });
    return { days: data.entries.length };
  }
  const current = await exportData();
  const plan = planMerge(
    { entries: current.entries, settings: settingsObject(current.settings) },
    { entries: data.entries, settings: settingsObject(data.settings) },
  );
  await importData({ app: 'PlumAge', entries: plan.entries, settings: plan.settings });
  return plan.stats;
}

/* ---------- Spreadsheet ---------- */

/** One CSV cell: quoted when needed; text that a spreadsheet would run as a formula gets a leading '. */
export function csvCell(value) {
  if (value == null) return '';
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Pure. `lists` = { body, feelings, impacts, meds, tags } (full arrays, archived included).
 * Columns: Date, each symptom (Body then Feelings, list order; archived ones only if rated), Bleeding, the
 * bleeding detail questions that have answers, Impacts, Medications & supplements, Note, Tags.
 * Unrated and unrecorded are blank, never 0 or 1. Starts with a byte-order mark so Excel reads it as UTF-8.
 */
export function buildCsv(entries, lists) {
  const days = [...entries].sort((a, b) => (a.date < b.date ? -1 : 1));
  const rated = new Set(days.flatMap((e) => Object.keys(e.ratings || {}).filter((id) => isRating(e.ratings[id]))));
  const symptoms = [];
  for (const key of RATING_LISTS) {
    for (const item of lists[key] || []) {
      if (item.archived && !rated.has(item.id)) continue;
      if (symptoms.some((s) => s.id === item.id)) continue;
      symptoms.push({ id: item.id, name: item.name });
    }
  }
  const names = symptoms.map((s) => s.name);
  symptoms.forEach((s, i) => { if (names.indexOf(s.name) !== i) s.name = `${s.name} (Feelings)`; });

  const has = (k) => days.some((e) => e.bleedingDetails && e.bleedingDetails[k] != null);
  const details = [['clots', 'Clots'], ['flooding', 'Flooding'], ['crampPain', 'Cramp pain (1–6)']].filter(([k]) => has(k));
  const nameOf = (key) => { const m = new Map((lists[key] || []).map((i) => [i.id, i.name])); return (id) => m.get(id) ?? id; };
  const join = (key, ids) => (Array.isArray(ids) ? ids.map(nameOf(key)).join('; ') : '');
  // "Magnesium (AM); Magnesium (PM); Ibuprofen" — scheduled doses say when, as-needed ones don't.
  const medName = nameOf('meds');
  const joinMeds = (tokens) => (Array.isArray(tokens) ? tokens.map((t) => {
    const { id, time } = parseMedToken(t);
    return time ? `${medName(id)} (${time.toUpperCase()})` : medName(id);
  }).join('; ') : '');
  const yesNo = (v) => (v === true ? 'yes' : v === false ? 'no' : '');

  const header = ['Date', ...symptoms.map((s) => s.name), 'Bleeding', ...details.map(([, label]) => label),
    'Impacts', 'Medications & supplements', 'Note', 'Tags'];
  const rows = days.map((e) => {
    const d = e.bleedingDetails || {};
    return [
      e.date,
      ...symptoms.map((s) => (isRating(e.ratings?.[s.id]) ? e.ratings[s.id] : '')),
      e.bleeding || '',
      ...details.map(([k]) => (k === 'crampPain' ? (isRating(d[k]) ? d[k] : '') : yesNo(d[k]))),
      join('impacts', e.impacts), joinMeds(e.meds), e.note || '', join('tags', e.tags),
    ];
  });
  return '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function csvFile(text, date = toDateKey()) {
  return new File([text], csvFileName(date), { type: 'text/csv' });
}

/* ---------- Reminder ---------- */

/**
 * Pure: show the Today backup reminder? Needs REMIND_MIN_DAYS recorded days and REMIND_AFTER_DAYS since the
 * last backup (or, if there has never been one, since PlumAge was first used), and not snoozed.
 */
export function reminderDue({ now, dayCount, lastBackupAt, firstUsedAt, snoozedUntil }) {
  if (dayCount < REMIND_MIN_DAYS) return false;
  if (snoozedUntil && now < new Date(snoozedUntil)) return false;
  const since = lastBackupAt || firstUsedAt;
  if (!since || Number.isNaN(Date.parse(since))) return false;
  return now - new Date(since) >= REMIND_AFTER_DAYS * DAY_MS;
}

export function snoozeReminder(now = new Date()) {
  return setSetting('backupReminderSnoozedUntil', new Date(now.getTime() + SNOOZE_DAYS * DAY_MS).toISOString());
}

export const recordBackup = (at = new Date().toISOString()) => setSetting('lastBackupAt', at);
export const lastBackup = () => getSetting('lastBackupAt', null);

/* ---------- Saving a file: share sheet where it can take files, otherwise a download ---------- */

export function canShareFile(file) {
  try { return Boolean(navigator.canShare && navigator.share && navigator.canShare({ files: [file] })); } catch { return false; }
}

export function downloadFile(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** 'shared' | 'cancelled' | 'downloaded'. */
export async function deliverFile(file, title) {
  if (canShareFile(file)) {
    try {
      await navigator.share({ files: [file], title });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
      // NotAllowedError etc.: fall back to a download.
    }
  }
  downloadFile(file);
  return 'downloaded';
}
