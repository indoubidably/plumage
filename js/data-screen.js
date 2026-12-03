/**
 * PlumAge — Settings › Your data: storage protection, last backup, export (backup file / spreadsheet), import.
 *
 * Files are built as soon as the card is shown (and again after any change), so a tap can open the share
 * sheet straight away: Safari only allows sharing directly in response to a tap.
 * Confirmations are native modal <dialog>s (focus stays inside; Escape cancels).
 */
import { countEntries, getEntries, storageProtection, requestPersistence } from './db.js';
import { getList, LISTS } from './config.js';
import {
  buildBackup, backupFile, buildCsv, csvFile, deliverFile, canShareFile, parseBackup, importBackup,
  recordBackup, lastBackup, MAX_IMPORT_BYTES, NOT_A_BACKUP,
} from './backup.js';

const $ = (sel) => document.querySelector(sel);
const FLASH_KEY = 'plumage-import-done';

const fmtDate = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
};
const fmtTime = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const PROTECTION = {
  yes: { value: 'Yes', help: 'Your browser has agreed to keep PlumAge\'s data even when this device runs low on space. It stays until you delete it.' },
  no: { value: 'Not yet', help: 'When a device runs low on space, the browser may clear website data, and PlumAge\'s data lives only here. Protection asks it not to. Adding PlumAge to your home screen helps too. Either way, keep a backup.' },
  unsupported: { value: 'Not available', help: 'This browser can\'t promise to keep website data when space runs low. Adding PlumAge to your home screen helps, and a recent backup keeps you safe either way.' },
};

let wired = false;
let prepared = { backup: null, csv: null };
let preparing = null;
let pending = null; // parsed backup waiting for a choice

function status(id, text, isError = false) {
  const el = $(id);
  el.textContent = text;
  el.classList.toggle('is-error', isError);
}

/** Builds both files now, so the next tap can share without waiting. */
function prepare() {
  preparing = (async () => {
    const [backup, entries, ...lists] = await Promise.all([buildBackup(), getEntries(), ...LISTS.map((l) => getList(l.key))]);
    const byKey = Object.fromEntries(LISTS.map((l, i) => [l.key, lists[i]]));
    prepared = { backup: { data: backup, file: backupFile(backup) }, csv: csvFile(buildCsv(entries, byKey)), days: entries.length };
  })().catch((err) => { console.error('PlumAge: could not prepare export', err); prepared = { backup: null, csv: null }; });
  return preparing;
}

async function exportBackup() {
  if (!prepared.backup) await prepare();
  if (!prepared.backup) { status('#export-status', 'Something went wrong making the backup. Please try again.', true); return; }
  const { data, file } = prepared.backup;
  const how = await deliverFile(file, 'PlumAge backup');
  if (how === 'cancelled') { status('#export-status', 'Cancelled. No backup was saved.'); return; }
  await recordBackup(data.exportedAt);
  status('#export-status', how === 'shared'
    ? `Backup ready: ${file.name}. Keep it somewhere other than this phone.`
    : `Saved ${file.name} to your downloads. Keep it somewhere other than this device.`);
  await refreshLastBackup();
  prepare(); // a fresh file (new export date) for next time
}

async function exportCsv() {
  if (!prepared.csv) await prepare();
  if (!prepared.csv) { status('#export-status', 'Something went wrong making the spreadsheet. Please try again.', true); return; }
  const how = await deliverFile(prepared.csv, 'PlumAge data');
  status('#export-status', how === 'cancelled' ? 'Cancelled. No spreadsheet was saved.'
    : how === 'shared' ? `Spreadsheet ready: ${prepared.csv.name}.` : `Saved ${prepared.csv.name} to your downloads.`);
}

async function refreshLastBackup() {
  const at = await lastBackup();
  $('#stat-backup').textContent = at ? fmtTime(at) : 'Never';
}

async function refreshProtection() {
  const state = await storageProtection();
  $('#stat-persist').textContent = PROTECTION[state].value;
  $('#persist-help').textContent = PROTECTION[state].help;
  $('#persist-ask').hidden = state !== 'no';
}

/* ---------- Import ---------- */

async function chooseFile(input) {
  const file = input.files?.[0];
  input.value = ''; // choosing the same file again still fires change
  if (!file) return;
  status('#import-status', '');
  if (file.size > MAX_IMPORT_BYTES) { status('#import-status', NOT_A_BACKUP, true); return; }
  const parsed = parseBackup(await file.text());
  if (!parsed.ok) { status('#import-status', parsed.message, true); return; }
  pending = parsed;
  const s = parsed.summary;
  const here = await countEntries();
  const rows = [
    ['File', file.name],
    ['Made on', s.exportedAt ? fmtTime(s.exportedAt) : 'Unknown'],
    ['Covers', s.days ? (s.from === s.to ? fmtDate(s.from) : `${fmtDate(s.from)} to ${fmtDate(s.to)}`) : 'No days recorded'],
    ['Days recorded', String(s.days)],
    ['Also includes', [s.hasLists ? 'your lists and settings' : 'your settings', s.hasProfile ? 'your remembered name and date of birth' : null].filter(Boolean).join(', ')],
    ['On this device now', plural(here, 'day')],
  ];
  $('#import-summary').replaceChildren(...rows.map(([k, v]) => {
    const div = document.createElement('div');
    const dt = document.createElement('dt'); dt.textContent = k;
    const dd = document.createElement('dd'); dd.textContent = v;
    div.append(dt, dd);
    return div;
  }));
  $('#replace-count').textContent = plural(here, 'day');
  $('#import-dialog').showModal();
}

async function runImport(mode) {
  const data = pending?.data;
  if (!data) return;
  pending = null;
  try {
    const result = await importBackup(data, mode);
    const message = mode === 'replace'
      ? `Restored ${plural(result.days, 'day')} from the backup. Everything else on this device was replaced.`
      : `Merged the backup: ${plural(result.added, 'new day')} added, ${plural(result.updated, 'day')} updated with newer entries, ${plural(result.kept, 'day')} kept as they were on this device.`;
    sessionStorage.setItem(FLASH_KEY, message);
    requestPersistence().catch(() => {});
    location.reload(); // every screen re-reads from storage
  } catch (err) {
    console.error('PlumAge: import failed', err);
    status('#import-status', 'Something went wrong importing that backup, so nothing was changed. Please try again.', true);
  }
}

function wire() {
  if (wired) return;
  wired = true;
  $('#export-backup').addEventListener('click', exportBackup);
  $('#export-csv').addEventListener('click', exportCsv);
  $('#persist-ask').addEventListener('click', async () => {
    await requestPersistence().catch(() => false);
    await refreshProtection();
    $('#persist-help').focus(); // the button hides once asked; the result is read out from here
  });
  $('#import-file').addEventListener('change', (e) => chooseFile(e.target));

  const dialog = $('#import-dialog');
  const confirm = $('#replace-dialog');
  dialog.addEventListener('close', () => {
    const choice = dialog.returnValue;
    dialog.returnValue = '';
    if (choice === 'merge') runImport('merge');
    else if (choice === 'replace') confirm.showModal();
    else { pending = null; status('#import-status', 'Import cancelled. Nothing was changed.'); }
  });
  confirm.addEventListener('close', () => {
    const choice = confirm.returnValue;
    confirm.returnValue = '';
    if (choice === 'replace') runImport('replace');
    else { pending = null; status('#import-status', 'Import cancelled. Nothing was changed.'); }
  });
}

/** Called whenever Settings opens. `param` 'backup' (from Today's reminder) brings the backup button into view. */
export async function showDataCard(param) {
  wire();
  const flash = sessionStorage.getItem(FLASH_KEY);
  if (flash) { sessionStorage.removeItem(FLASH_KEY); status('#import-status', flash); }
  $('#export-share-note').hidden = !canShareFile(new File(['x'], 'x.csv', { type: 'text/csv' }));
  try { $('#stat-entries').textContent = String(await countEntries()); } catch { $('#stat-entries').textContent = 'Unavailable'; }
  $('#stat-offline').textContent = navigator.serviceWorker?.controller ? 'Ready' : 'Preparing…';
  await Promise.all([refreshProtection(), refreshLastBackup()]);
  prepare();
  if (param === 'backup') {
    const btn = $('#export-backup');
    btn.scrollIntoView({ block: 'center' });
    btn.focus({ preventScroll: true });
    status('#export-status', 'Tap “Backup file” to save a copy somewhere safe.');
  }
}

/** Settings lists changed: the prepared files are out of date. */
export const dataChanged = () => { if (wired) prepare(); };
