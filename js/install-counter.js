/* PlumAge — anonymous install count. Fires once per device, in installed mode, after the user
 * has passed the welcome privacy screen (installCountSeen), unless they opted out.
 * Uses a GoatCounter pixel (1×1 GIF, no cookie, no IP stored). referrerPolicy blocks the
 * page address from being included with the request. */
import { COUNTER_URL } from './config.js';
import { getSetting, setSetting } from './db.js';
import { isInstalled } from './install.js';

/** Fire the install-count pixel once if all conditions are met, then mark the device as counted. */
export async function maybeCountInstall() {
  try {
    if (!isInstalled()) return;
    const [seen, optOut, counted] = await Promise.all([
      getSetting('installCountSeen', false),
      getSetting('installCountOptOut', false),
      getSetting('installCountedAt', null),
    ]);
    if (!seen || optOut || counted) return;
    await setSetting('installCountedAt', new Date().toISOString());
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.src = `${COUNTER_URL}?p=install&e=1`;
  } catch {
    // best-effort; never blocks the app
  }
}
