/**
 * PlumAge — installing to the home screen.
 *  - isInstalled(): running as an installed app (display-mode standalone / iOS navigator.standalone).
 *  - platform(): 'ios' | 'android' | 'desktop' (iPadOS reports itself as a Mac with touch).
 *  - installSteps(): only the steps for this platform. iOS: illustrated Safari › Share › Add to Home Screen.
 *    Android: a real Install button (beforeinstallprompt) with manual steps as the fallback. Desktop: a note
 *    that PlumAge is made for phones, with the link to open there.
 * Illustrations are original line drawings with text alternatives (role="img" + aria-label).
 */

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    // CSSOM, not setAttribute: the CSP (style-src 'self') blocks style attributes but allows el.style.
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null));
  return el;
}

import { APP_URL } from './config.js';
import { qrSvg } from './qr.js';

/* ---------- Detection ---------- */

export function isInstalled() {
  return window.matchMedia?.('(display-mode: standalone)').matches
    || window.matchMedia?.('(display-mode: fullscreen)').matches
    || navigator.standalone === true;
}

/** Pure: platform from a user-agent string and touch support. */
export function platformFrom(ua, maxTouchPoints = 0) {
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}
export const platform = () => platformFrom(navigator.userAgent, navigator.maxTouchPoints || 0);

/** Pure: on iOS, a browser other than Safari (they can't all add to the home screen the same way). */
export const isIosOtherBrowser = (ua) => /CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(ua);

/* ---------- The browser's own install prompt (Android Chrome, desktop Chrome/Edge) ---------- */

let deferred = null;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

/** Call once at start-up, before the browser fires beforeinstallprompt. */
export function captureInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // we show our own Install button instead of the browser's mini bar
    deferred = e;
    notify();
  });
  window.addEventListener('appinstalled', () => { deferred = null; notify(); });
}
export const canPromptInstall = () => Boolean(deferred);
export const onInstallChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

/** Shows the browser's install dialog. Resolves 'accepted' | 'dismissed' | 'unavailable'. */
export async function promptInstall() {
  if (!deferred) return 'unavailable';
  const e = deferred;
  deferred = null;
  e.prompt();
  const { outcome } = await e.userChoice.catch(() => ({ outcome: 'dismissed' }));
  notify();
  return outcome;
}

/* ---------- Illustrations ---------- */

const ART = {
  safari: { label: 'Safari icon: a compass', svg: '<circle cx="24" cy="24" r="17"/><path d="M24 9v3M24 36v3M9 24h3M36 24h3"/><path d="M29.5 18.5l-3.5 7.5-7.5 3.5 3.5-7.5z" fill="currentColor"/>' },
  share: { label: 'Share button: a square with an arrow pointing up', svg: '<path d="M18 19h-4v19h20V19h-4"/><path d="M24 29V8"/><path d="M18 14l6-6 6 6"/>' },
  add: { label: 'Add to Home Screen: a square with a plus sign', svg: '<rect x="11" y="11" width="26" height="26" rx="6"/><path d="M24 17v14M17 24h14"/>' },
  menu: { label: 'Browser menu: three dots in a column', svg: '<circle cx="24" cy="13" r="2.5" fill="currentColor"/><circle cx="24" cy="24" r="2.5" fill="currentColor"/><circle cx="24" cy="35" r="2.5" fill="currentColor"/>' },
  install: { label: 'Install: a phone with an arrow pointing down into it', svg: '<rect x="14" y="6" width="20" height="36" rx="4"/><path d="M24 15v13"/><path d="M19 23l5 5 5-5"/><path d="M21 37h6"/>' },
  phone: { label: 'A phone', svg: '<rect x="14" y="6" width="20" height="36" rx="4"/><path d="M21 37h6"/>' },
  lock: { label: 'A phone with a padlock on its screen: your data stays on it', svg: '<rect x="14" y="6" width="20" height="36" rx="4"/><path d="M21 37h6"/><rect x="19" y="20" width="10" height="8" rx="1.5"/><path d="M21 20v-2.5a3 3 0 0 1 6 0V20"/>' },
};

export function art(name, cls = 'install-art') {
  const a = ART[name];
  return h('span', { class: cls, role: 'img', 'aria-label': a.label,
    html: `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${a.svg}</svg>` });
}

function steps(items) {
  return h('ol', { class: 'install-steps' }, items.map(([icon, title, detail], i) => h('li', {},
    art(icon),
    h('span', { class: 'install-step-text' },
      h('span', { class: 'install-step-title' }, h('span', { class: 'install-step-num', text: `${i + 1}. ` }), title),
      detail ? h('span', { class: 'small muted', text: detail }) : null))));
}

/** Pure: an address as people should see and copy it: no "index.html", no query or #route. */
export const displayUrl = (url) => String(url).split('#')[0].split('?')[0].replace(/index\.html$/i, '');

/** The public address to open on a phone (APP_URL in config.js), never this page's own address. */
export const appUrl = () => displayUrl(APP_URL);

export const QR_ALT = 'QR code linking to PlumAge';
export const QR_CAPTION = "Point your phone's camera here to open PlumAge.";
export const SHARE_QR_CAPTION = "Have someone point their phone's camera here to open PlumAge.";

/** Copies text: the Clipboard API where allowed, else a hidden field and execCommand. Resolves true/false. */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* try the older way */ }
  try {
    const field = h('textarea', { class: 'visually-hidden', readonly: true, 'aria-hidden': 'true' });
    field.value = text;
    document.body.append(field);
    field.select();
    const ok = document.execCommand('copy');
    field.remove();
    return ok;
  } catch { return false; }
}

/**
 * Help › Share PlumAge, on every device (installed or not): the public address (APP_URL), Copy link with a
 * short "Link copied" confirmation, and a QR code for someone else's phone. No share sheet, by design.
 */
export function shareCard() {
  const url = appUrl();
  const status = h('p', { class: 'small share-status', role: 'status' });
  let timer = 0;
  return h('div', { class: 'share-box' },
    // Break opportunities after each "/", so a narrow screen wraps "…github.io/" + "plumage/", not a lone "/".
    h('p', { class: 'install-url' }, h('a', { href: url }, url.split('/').map((part, i, all) => (i < all.length - 1 ? `${part}/` : part)).filter(Boolean).flatMap((part, i) => (i ? [document.createElement('wbr'), part] : [part])))),
    h('div', { class: 'share-copy' },
      h('button', {
        class: 'btn btn-secondary', type: 'button',
        onclick: async () => {
          clearTimeout(timer);
          const copied = await copyText(url);
          status.textContent = copied ? 'Link copied' : "Couldn't copy. Press and hold the link above to copy it.";
          if (copied) timer = setTimeout(() => { status.textContent = ''; }, 4000);
        },
      }, 'Copy link'),
      status),
    h('figure', { class: 'install-qr' },
      h('div', { class: 'install-qr-code', html: qrSvg(url, { label: QR_ALT }) }),
      h('figcaption', { class: 'small muted', text: SHARE_QR_CAPTION })));
}

/** The steps for this device. `compact` (welcome screen) drops the longer notes. */
export function installSteps({ compact = false } = {}) {
  const box = h('div', { class: 'install-box' });
  const fill = (...nodes) => box.replaceChildren(...nodes.filter(Boolean));
  const render = () => {
    const which = platform();
    if (isInstalled()) {
      fill(h('p', { class: 'install-done', text: 'PlumAge is installed on this device. Open it from your home screen any time, even offline.' }));
      return;
    }
    if (which === 'ios') {
      const other = isIosOtherBrowser(navigator.userAgent);
      fill(
        other ? h('p', { class: 'install-note', text: 'You\'re in a browser other than Safari. Copy this page\'s address, open it in Safari, then follow these steps.' }) : null,
        steps([
          ['safari', 'Open PlumAge in Safari', compact ? null : 'This has to be Safari: other iPhone browsers may not offer Add to Home Screen.'],
          ['share', 'Tap the Share button', compact ? null : 'At the bottom of the screen on iPhone, at the top on iPad.'],
          ['add', 'Scroll down and tap “Add to Home Screen”, then Add', compact ? null : 'PlumAge appears on your home screen like any other app.'],
        ]));
      return;
    }
    if (which === 'android') {
      const ready = canPromptInstall();
      fill(
        ready ? h('button', {
          class: 'btn btn-primary install-now', type: 'button',
          onclick: async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            const outcome = await promptInstall();
            const msg = box.querySelector('.install-status');
            msg.textContent = outcome === 'accepted' ? 'Installing. PlumAge will appear on your home screen.' : 'Not installed. You can do it any time from here or from Help.';
          },
        }, art('install', 'install-btn-art'), 'Install PlumAge') : null,
        h('p', { class: 'small install-status', role: 'status' }),
        ready && !compact ? h('p', { class: 'small muted', text: 'If the button doesn\'t work, use these steps in Chrome:' }) : null,
        !ready || !compact ? steps([
          ['menu', 'Open the browser menu', compact ? null : 'The three dots (⋮) at the top right in Chrome.'],
          ['install', 'Tap “Install app” or “Add to Home screen”', null],
          ['add', 'Tap Install', compact ? null : 'PlumAge appears on your home screen and in your apps.'],
        ]) : null);
      return;
    }
    const url = appUrl();
    fill(
      h('div', { class: 'install-desktop' }, art('phone'),
        h('p', { text: 'PlumAge is designed for phones. Open this link on your phone, then add it to your home screen from there:' })),
      h('p', { class: 'install-url' }, h('a', { href: url, text: url })),
      h('figure', { class: 'install-qr' },
        h('div', { class: 'install-qr-code', html: qrSvg(url, { label: QR_ALT }) }),
        h('figcaption', { class: 'small muted', text: QR_CAPTION })),
      navigator.clipboard ? h('button', {
        class: 'btn btn-secondary', type: 'button',
        onclick: async () => {
          const msg = box.querySelector('.install-status');
          try { await navigator.clipboard.writeText(url); msg.textContent = 'Link copied. Send it to yourself, then open it on your phone.'; } catch { msg.textContent = 'Couldn\'t copy. Select the link above instead.'; }
        },
      }, 'Copy link') : null,
      h('p', { class: 'small install-status', role: 'status' }),
      canPromptInstall() ? h('p', { class: 'small muted' }, 'You can also install it on this computer: ',
        h('button', { class: 'btn btn-quiet', type: 'button', onclick: () => promptInstall() }, 'Install on this computer')) : null);
  };
  render();
  onInstallChange(render);
  return box;
}
