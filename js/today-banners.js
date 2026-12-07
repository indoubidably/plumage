/**
 * PlumAge — gentle banners (Today's backup reminder; the install banner above every screen). Calm card, never an alert role, never blocks entry.
 *  - Backup reminder: 30+ days since the last backup (or first use) and 7+ recorded days (backup.js
 *    reminderDue). "Back up now" goes to Settings › Your data; "Not now" hides it for 7 days.
 *  - Update banner: above every screen when a new version has installed and is waiting. "Refresh" switches to it
 *    and reloads (after saving anything pending); "Not now" hides it for the rest of this visit.
 *  - Install banner: above every screen (#app-banners) whenever PlumAge isn't running installed. "Show me how"
 *    opens the steps for this device in a dialog; "Not now" hides it for 7 days; never shown once installed.
 */
import { countEntries, getSetting, getEntries, setSetting } from './db.js';
import { reminderDue, snoozeReminder } from './backup.js';
import { isInstalled, platform, installSteps, onInstallChange } from './install.js';

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    // CSSOM, not setAttribute: the CSP (style-src 'self') blocks style attributes but allows el.style.
    else if (k === 'style') el.style.cssText = v;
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
      h('a', { class: 'btn btn-primary', href: '#your-data/backup', text: 'Back up now' }),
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
export const INSTALL_SNOOZE_DAYS = 7;

/** Pure: show the install banner? Never once installed; otherwise unless "Not now" was tapped in the last 7 days. */
export function installBannerDue({ installed, dismissedAt, now = new Date() }) {
  if (installed) return false;
  if (!dismissedAt || Number.isNaN(Date.parse(dismissedAt))) return true;
  return now - new Date(dismissedAt) >= INSTALL_SNOOZE_DAYS * 86400000;
}

function openInstallDialog() {
  const dialog = document.getElementById('install-dialog');
  document.getElementById('install-dialog-steps').replaceChildren(installSteps());
  dialog.showModal();
}

function installBanner(onDismiss) {
  const banner = h('section', { class: 'banner', id: 'install-banner', 'aria-labelledby': 'install-banner-title' },
    h('h2', { class: 'banner-title', id: 'install-banner-title', text: INSTALL_TITLE }),
    h('p', { class: 'banner-text', text: 'Your entries never leave your phone. Unless you opt out, my install counter goes up by one when you add PlumAge to your home screen.' }),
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

/** Today's own slot: the backup reminder. Keeps one that's already showing (no flash on day changes). */
export async function syncTodayBanners() {
  const slot = document.getElementById('today-banners');
  if (!slot) return;
  const due = await backupReminderDue().catch(() => false);
  const have = slot.querySelector('#backup-banner');
  if (due && !have) slot.append(backupBanner(() => document.getElementById('h-today')?.focus()));
  if (!due && have) have.remove();
}

export const UPDATE_MESSAGE = 'A new version of PlumAge is ready.';
const UPDATE_DISMISSED = 'plumage-update-dismissed';

/** Shows the update banner (first in #app-banners) unless it's already there or was put off this visit. */
export function showUpdateBanner(onRefresh) {
  const slot = document.getElementById('app-banners');
  if (!slot || slot.querySelector('#update-banner')) return;
  try { if (sessionStorage.getItem(UPDATE_DISMISSED)) return; } catch { /* private mode */ }
  // The message sits in a status region (filled after insertion) so screen readers hear it once, politely.
  const text = h('p', { class: 'banner-text', id: 'update-banner-text', role: 'status' });
  const banner = h('section', { class: 'banner banner-compact', id: 'update-banner', 'aria-labelledby': 'update-banner-text' },
    text,
    h('div', { class: 'banner-actions' },
      h('button', {
        class: 'btn btn-primary', type: 'button',
        onclick: (e) => {
          const btn = e.currentTarget;
          btn.disabled = true;
          btn.textContent = 'Refreshing…';
          onRefresh();
        },
      }, 'Refresh'),
      h('button', {
        class: 'btn btn-quiet', type: 'button', 'aria-describedby': 'update-banner-text',
        onclick: () => {
          try { sessionStorage.setItem(UPDATE_DISMISSED, '1'); } catch { /* private mode */ }
          banner.remove();
          document.querySelector('[data-screen]:not([hidden]) h1')?.focus();
        },
      }, 'Not now')));
  slot.prepend(banner);
  requestAnimationFrame(() => { text.textContent = UPDATE_MESSAGE; });
}

let watching = false;

/**
 * The install banner, above every screen (#app-banners), whenever PlumAge isn't running installed.
 * Called on every screen change and when installing finishes. "Not now" hides it for 7 days.
 */
export async function syncInstallBanner() {
  const slot = document.getElementById('app-banners');
  if (!slot) return;
  if (!watching) { watching = true; onInstallChange(() => syncInstallBanner()); }
  const dismissedAt = await getSetting('installBannerDismissedAt', null).catch(() => null);
  const due = installBannerDue({ installed: isInstalled(), dismissedAt });
  const have = slot.querySelector('#install-banner');
  // After "Not now", focus goes to the heading of the screen that's showing.
  const focusHeading = () => document.querySelector('[data-screen]:not([hidden]) h1')?.focus();
  if (due && !have) slot.append(installBanner(focusHeading));
  if (!due && have) have.remove();
}
