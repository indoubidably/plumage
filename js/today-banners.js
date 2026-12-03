/**
 * PlumAge — gentle banners at the top of Today. Calm card, never an alert role, never blocks entry.
 *  - Backup reminder: 30+ days since the last backup (or first use) and 7+ recorded days (backup.js
 *    reminderDue). "Back up now" goes to Settings › Your data; "Not now" hides it for 7 days.
 */
import { countEntries, getSetting, getEntries } from './db.js';
import { reminderDue, snoozeReminder } from './backup.js';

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

/** Fills Today's banner slot. Keeps a banner that's already showing (no flash on day changes). */
export async function syncTodayBanners() {
  const slot = document.getElementById('today-banners');
  if (!slot) return;
  const due = await backupReminderDue().catch(() => false);
  const have = slot.querySelector('#backup-banner');
  if (due && !have) slot.append(backupBanner(() => document.getElementById('h-today')?.focus()));
  if (!due && have) have.remove();
}
