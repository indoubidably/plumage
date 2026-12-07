/* PlumAge — Support PlumAge button: a Ko-fi tip link in every screen header and the side rail. */
import { KOFI_URL } from './config.js';

const FEATHER_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><line x1="16" y1="8" x2="2" y2="22"/><line x1="17.5" y1="15" x2="9" y2="15"/></svg>';

let dialog = null;
let lastFocus = null;

function openDialog(trigger) {
  lastFocus = trigger;
  dialog.returnValue = '';
  dialog.showModal();
}

export function wireSupportLink() {
  dialog = document.getElementById('support-dialog');
  document.getElementById('support-continue').href = KOFI_URL;
  document.getElementById('support-continue').addEventListener('click', () => dialog.close('continue'));
  dialog.addEventListener('close', () => { lastFocus?.focus(); lastFocus = null; });

  const $$ = (sel) => [...document.querySelectorAll(sel)];

  // Add a small round button to every screen header (phone/tablet; hidden at 1024px+).
  for (const section of $$('[data-screen]')) {
    const header = section.querySelector('.screen-header, .prose');
    if (!header) continue;
    const h1 = header.querySelector('h1');
    if (!h1) continue;
    const btn = document.createElement('button');
    btn.className = 'support-link-btn';
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Support PlumAge');
    btn.title = 'Support PlumAge';
    btn.innerHTML = FEATHER_ICON;
    btn.addEventListener('click', () => openDialog(btn));
    h1.closest('.today-title-row') ? h1.closest('.today-title-row').after(btn) : h1.after(btn);
  }

  // Rail-foot button (wide screens; shown at 1024px+).
  const railBtn = document.querySelector('.tab-support');
  if (railBtn) railBtn.addEventListener('click', () => openDialog(railBtn));
}
