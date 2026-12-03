/**
 * PlumAge style guide (style.html) only: fills in the live samples. Kept in a file because the page has a
 * strict Content Security Policy (no inline scripts).
 */
import { ratingBar } from './rating-bar.js';
import { qrSvg } from './qr.js';
import { APP_URL } from './config.js';

// Rating bar samples
document.querySelectorAll('[data-bar]').forEach((slot, i) => {
  const v = slot.dataset.value ? Number(slot.dataset.value) : null;
  slot.replaceWith(ratingBar({ id: `demo-${i}`, name: slot.dataset.name, value: v }));
});

// QR code sample
const qrSlot = document.getElementById('sg-qr');
if (qrSlot) qrSlot.innerHTML = qrSvg(APP_URL, { label: 'QR code linking to PlumAge' });

// Bar widths for the cycle-history sample (set through CSSOM, which the CSP allows)
document.querySelectorAll('[data-w]').forEach((el) => el.style.setProperty('--w', el.dataset.w));

// Toggle chips
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>';
document.querySelectorAll('.toggle-chip').forEach((b) => b.addEventListener('click', () => {
  const on = b.getAttribute('aria-pressed') !== 'true';
  b.setAttribute('aria-pressed', on);
  b.querySelector('.toggle-chip-icon').innerHTML = on ? CHECK : PLUS;
}));

// Preview-only theme switch; the app itself follows prefers-color-scheme.
document.querySelectorAll('[data-theme-set]').forEach((b) => b.addEventListener('click', () => {
  const t = b.getAttribute('data-theme-set');
  if (t) document.documentElement.setAttribute('data-theme', t);
  else document.documentElement.removeAttribute('data-theme');
}));
