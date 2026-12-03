/**
 * PlumAge — "Send feedback". Opens the Google Form in a new tab, after a short note.
 *
 * The only thing put in the link is the app version (RELEASE.version, URL-encoded), so a reply says which
 * release it's about. Nothing from the person's entries or settings is ever added. Like findahelpline.com,
 * this is a link the person chooses to follow, not a request the app makes.
 *
 * Continue is a real link (target="_blank"), so it opens straight from the tap: no pop-up blocker, and an
 * installed app hands it to the browser.
 */
import { RELEASE } from './config.js';

export const FEEDBACK_FORM = 'https://docs.google.com/forms/d/e/1FAIpQLSezN4wD5O_3s4hRRTUYBb0bQtT5VnmbDbUe3BLhzv7I9Fo9NA/viewform?usp=pp_url&entry.1691156521=VERSION';
export const FEEDBACK_NOTE = "This opens a Google Form. Nothing from your entries is sent. Please don't include personal health details.";

/** Pure: the form link with VERSION (the pre-filled answer) replaced by the version, URL-encoded. */
export function feedbackUrl(version = RELEASE.version, form = FEEDBACK_FORM) {
  return form.replace(/=VERSION$/, `=${encodeURIComponent(version)}`);
}

let opener = null;

/** Shows the note; Continue opens the form in a new tab, Cancel (or Escape) closes. Focus returns to `from`. */
export function openFeedback(from) {
  const dialog = document.getElementById('feedback-dialog');
  if (!dialog || dialog.open) return;
  opener = from || document.activeElement;
  document.getElementById('feedback-go').href = feedbackUrl();
  dialog.showModal();
}

/** Wires every [data-feedback] trigger (Settings, Help, side rail) and the dialog's buttons. Call once. */
export function wireFeedback() {
  const dialog = document.getElementById('feedback-dialog');
  if (!dialog) return;
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-feedback]');
    if (trigger) { e.preventDefault(); openFeedback(trigger); }
  });
  // Continue: let the link open the new tab, then close the note.
  document.getElementById('feedback-go').addEventListener('click', () => dialog.close('continue'));
  dialog.addEventListener('close', () => { opener?.focus?.(); opener = null; });
}
