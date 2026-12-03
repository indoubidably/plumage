/**
 * PlumAge — support card for days when "Thoughts of self-harm" is rated 2 (Minimal) or higher.
 *
 * Rules (keep these when building the Today check-in):
 *  - Calm, inline card: never a modal, never an alert role, never blocks entry, no alarming colours.
 *  - Shown once per date: the first time the trigger is met, the entry gets `supportCard: 'shown'`
 *    and the card stays for that date until dismissed. After `supportCard: 'dismissed'` it never
 *    returns for that date, however often the entry is edited.
 *  - Call `syncSupportCard(container, date)` after loading or saving an entry. It does not
 *    re-render a card that is already showing, so edits don't make it flash or re-announce.
 *
 * Entry ratings live at entry.ratings[itemId] on the 1–6 scale (js/entry.js SCALE); 1 = Not at all.
 */
import { getEntry, saveEntry } from './db.js';
import { getSupportItemIds } from './config.js';

export const SUPPORT_THRESHOLD = 2; // 2 = Minimal: any rating above "Not at all"

/** Pure decision: 'show' | 'hide', plus whether the 'shown' marker needs saving. */
export function supportState(entry, supportIds) {
  if (!entry) return { show: false, markShown: false };
  if (entry.supportCard === 'dismissed') return { show: false, markShown: false };
  if (entry.supportCard === 'shown') return { show: true, markShown: false };
  const ratings = entry.ratings || {};
  const triggered = supportIds.some((id) => Number(ratings[id]) >= SUPPORT_THRESHOLD);
  return { show: triggered, markShown: triggered };
}

/* ---------- Markup ---------- */

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v; // static, trusted strings only
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c != null));
  return node;
}

const ICON_PHONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h3.5l1.5 4-2 1.5a11 11 0 0 0 6.5 6.5l1.5-2 4 1.5V19a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/></svg>';
const ICON_TEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg>';

/** The resource links, shared by the Today card and the Help page. */
export function crisisResources() {
  return el('div', { class: 'support-resources' },
    el('div', { class: 'support-actions' },
      el('a', { class: 'btn btn-secondary', href: 'tel:988', html: `${ICON_PHONE}<span>Call 988</span>` }),
      el('a', { class: 'btn btn-secondary', href: 'sms:988', html: `${ICON_TEXT}<span>Text 988</span>` })),
    el('p', { class: 'small muted', text: '988 Suicide & Crisis Lifeline (US). Free and confidential, any time of day.' }),
    el('p', {},
      'Outside the US, find a helpline at ',
      el('a', { href: 'https://findahelpline.com', target: '_blank', rel: 'noopener noreferrer' },
        'findahelpline.com', el('span', { class: 'visually-hidden', text: ' (opens in a new tab)' })),
      '.'),
    el('p', { class: 'support-doctor', text: 'Consider telling your doctor.' }));
}

export const SUPPORT_MESSAGE = "If you're having thoughts of hurting yourself, you don't have to handle it alone.";

function supportCard(onDismiss) {
  const id = `support-title-${Math.random().toString(36).slice(2, 7)}`;
  return el('section', { class: 'card support-card', 'aria-labelledby': id },
    el('h2', { class: 'card-title support-title', id, text: SUPPORT_MESSAGE }),
    crisisResources(),
    el('div', { class: 'support-foot' },
      el('a', { href: '#help', class: 'small', text: 'These are always in Help' }),
      el('button', { class: 'btn btn-quiet', type: 'button', onclick: onDismiss, 'aria-label': 'Dismiss support message' }, 'Dismiss')));
}

/* ---------- Mounting ---------- */

/**
 * Shows or hides the support card for `date` inside `container`.
 * Pass `entry` if you already have it; otherwise it is read.
 */
export async function syncSupportCard(container, date, entry) {
  const current = entry === undefined ? await getEntry(date) : entry;
  const { show, markShown } = supportState(current, await getSupportItemIds());

  if (!show) {
    container.replaceChildren();
    delete container.dataset.date;
    return false;
  }
  if (markShown) await saveEntry(date, { supportCard: 'shown' });
  if (container.dataset.date === date && container.firstElementChild) return true; // already up: don't re-render

  container.dataset.date = date;
  container.replaceChildren(supportCard(async () => {
    try {
      await saveEntry(date, { supportCard: 'dismissed' });
    } catch (err) {
      console.error('PlumAge: could not save dismissal', err);
    }
    container.replaceChildren();
    delete container.dataset.date;
    // Keep keyboard users in place: move focus to the screen heading.
    container.closest('[data-screen]')?.querySelector('h1')?.focus();
  }));
  return true;
}
