/**
 * PlumAge — gentle banners at the top of Today. Calm card, never an alert role, never blocks entry.
 *  - Backup reminder: 30+ days since the last backup (or first use) and 7+ recorded days (backup.js
 *    reminderDue). "Back up now" goes to Settings › Your data; "Not now" hides it for 7 days.
 *  - Install banner: on a phone (iOS / Android) not running PlumAge installed, from the day after the welcome
 *    (which covers installing). "Show me how" opens the steps for this device in a dialog; "Not now" hides it
 *    for good (the steps stay in Help). Only one banner at a time; the backup reminder comes first.
 */
import { countEntries, getSetting, getEntries, setSetting, toDateKey } from './db.js';
import { reminderDue, snoozeReminder } from './backup.js';
import { isInstalled, platform, installSteps, onInstallChange } from './install.js';

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null));
  return el;
}

export const BACKUP_MESSAGE = "It's been a while since your last backup. Your data lives only on this device.";

async function backupReminderDue(now = new Date()) {
  const [dayCount, lastBackupAt, onboardedAt, snoozedUntil] = await Promise.all([
    countEntries(), getSetting('lastBackupAt', null), getSetting('onboardedAt', null), getSetting('backupReminderSnoozedUntil', null),
  ]);
  if (dayCount < 7) return false;
  let firstUsedAt = onboardedAt;
  if (!firstUsedAt) {
    const first = (await getEntries())[0];
    firstUsedAt = first?.createdAt ?? null;
  }
  return reminderDue({ now, dayCount, lastBackupAt, firstUsedAt, snoozedUntil });
}

function backupBanner(onDismiss) {
  const banner = h('section', { class: 'banner', id: 'backup-banner', 'aria-labelledby': 'backup-banner-text' },
    h('p', { class: 'banner-text', id: 'backup-banner-text', text: BACKUP_MESSAGE }),
    h('div', { class: 'banner-actions' },
      h('a', { class: 'btn btn-primary', href: '#settings/backup', text: 'Back up now' }),
      h('button', {
        class: 'btn btn-quiet', type: 'button', 'aria-describedby': 'backup-banner-text',
        onclick: async () => {
          await snoozeReminder();
          banner.remove();
          onDismiss();
        },
      }, 'Not now')));
  return banner;
}

export const INSTALL_TITLE = 'Add PlumAge to your home screen';

/** Pure: show the install banner? */
export function installBannerDue({ installed, which, dismissedAt, onboardedAt, today }) {
  if (installed || which === 'desktop' || dismissedAt) return false;
  if (!onboardedAt) return false;
  return toDateKey(new Date(onboardedAt)) !== today;
}

function openInstallDialog() {
  const dialog = document.getElementById('install-dialog');
  document.getElementById('install-dialog-steps').replaceChildren(installSteps());
  dialog.showModal();
}

function installBanner(onDismiss) {
  const banner = h('section', { class: 'banner', id: 'install-banner', 'aria-labelledby': 'install-banner-title' },
    h('h2', { class: 'banner-title', id: 'install-banner-title', text: INSTALL_TITLE }),
    h('p', { class: 'banner-text', text: 'It opens like an app, works offline, and keeps your data better protected.' }),
    h('div', { class: 'banner-actions' },
      h('button', { class: 'btn btn-primary', type: 'button', onclick: openInstallDialog }, 'Show me how'),
      h('button', {
        class: 'btn btn-quiet', type: 'button', 'aria-describedby': 'install-banner-title',
        onclick: async () => {
          await setSetting('installBannerDismissedAt', new Date().toISOString());
          banner.remove();
          onDismiss();
        },
      }, 'Not now')));
  return banner;
}

async function wantedBanner() {
  if (await backupReminderDue().catch(() => false)) return 'backup';
  const [dismissedAt, onboardedAt] = await Promise.all([getSetting('installBannerDismissedAt', null), getSetting('onboardedAt', null)]);
  if (installBannerDue({ installed: isInstalled(), which: platform(), dismissedAt, onboardedAt, today: toDateKey() })) return 'install';
  return null;
}

let watching = false;

/** Fills Today's banner slot. Keeps a banner that's already showing (no flash on day changes). */
export async function syncTodayBanners() {
  const slot = document.getElementById('today-banners');
  if (!slot) return;
  if (!watching) { watching = true; onInstallChange(() => syncTodayBanners()); }
  const want = await wantedBanner().catch(() => null);
  const focusHeading = () => document.getElementById('h-today')?.focus();
  for (const el of [...slot.children]) if (el.id !== `${want}-banner`) el.remove();
  if (want === 'backup' && !slot.querySelector('#backup-banner')) slot.append(backupBanner(focusHeading));
  if (want === 'install' && !slot.querySelector('#install-banner')) slot.append(installBanner(focusHeading));
}
