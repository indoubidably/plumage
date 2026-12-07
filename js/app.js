/* PlumAge — app shell: first-run welcome, hash router, service worker. */
import { getSetting, setSetting } from './db.js';
import { showSettings } from './settings-screen.js';
import { crisisResources } from './support.js';
import { showToday, leaveToday, flushSaves } from './today-screen.js';
import { showCalendar } from './calendar-screen.js';
import { showTrends } from './trends-screen.js';
import { showSummary } from './summary-screen.js';
import { showNotes } from './notes-screen.js';
import { showDataCard } from './data-screen.js';
import { syncTodayBanners, syncInstallBanner, showUpdateBanner } from './today-banners.js';
import { RELEASE } from './config.js';
import { wireFeedback } from './feedback.js';
import { wireSupportLink } from './support-link.js';
import { maybeCountInstall } from './install-counter.js';
import { runWelcome } from './welcome.js';
import { captureInstallPrompt, installSteps, isInstalled, shareCard } from './install.js';
import { SCALE } from './entry.js';

// Before anything else: the browser may offer installing at any moment.
captureInstallPrompt();

const SCREENS = ['today', 'calendar', 'trends', 'summary', 'notes', 'settings', 'help', 'about',
  'symptoms', 'medications', 'tags', 'bleeding', 'your-data', 'settings-info'];
const DEFAULT_SCREEN = 'today';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* ---------- Router ---------- */

/** "#today/2026-11-30" → { name: 'today', param: '2026-11-30' }. Unknown names fall back to Today. */
function currentRoute() {
  const [name, param] = location.hash.replace(/^#/, '').split('/');
  return SCREENS.includes(name) ? { name, param } : { name: DEFAULT_SCREEN, param: undefined };
}

const onEnter = {
  today(from, param) {
    showToday(param).catch((err) => console.error('PlumAge: could not load the day', err));
    syncTodayBanners().catch((err) => console.error('PlumAge: could not check reminders', err));
  },
  calendar(from, param) {
    showCalendar(param).catch((err) => console.error('PlumAge: could not load the calendar', err));
  },
  trends() {
    showTrends().catch((err) => console.error('PlumAge: could not load trends', err));
  },
  summary() {
    showSummary().catch((err) => console.error('PlumAge: could not load the doctor summary', err));
  },
  notes() {
    // Back goes to the screen the Notes link was on (kept while visiting a day from the list).
    const parent = $('[data-screen="notes"]').dataset.parent;
    $('#notes-back').setAttribute('href', `#${parent}`);
    $('#notes-back-label').textContent = capitalize(parent);
    showNotes().catch((err) => console.error('PlumAge: could not load notes', err));
  },
  help(from, param) {
    const slot = $('#help-resources');
    if (!slot.firstChild) slot.append(crisisResources());
    const steps = $('#help-install-steps');
    if (!steps.firstChild) steps.append(installSteps());
    // Installed: the steps box says so in one line; the "how to" intro goes.
    $('#help-install-intro').hidden = isInstalled();
    const share = $('#help-share-card');
    if (!share.firstChild) share.append(shareCard());
    const scale = $('#help-scale');
    if (!scale.firstChild) {
      for (const s of SCALE) {
        const tr = document.createElement('tr');
        const th = document.createElement('th'); th.scope = 'row'; th.textContent = String(s.value);
        const td = document.createElement('td'); td.textContent = s.label;
        tr.append(th, td);
        scale.append(tr);
      }
    }
    // #help/install and #help/share open straight to that topic.
    if (param === 'install' || param === 'share') {
      const topic = $(`#help-${param}`);
      topic.open = true;
      requestAnimationFrame(() => { topic.scrollIntoView({ block: 'start' }); topic.querySelector('summary').focus(); });
    }
  },
  about(from) {
    // Back goes to wherever the person came from: Help, Help-and-about, or (by default) Settings.
    const back = from === 'help' ? 'help' : from === 'settings-info' ? 'settings-info' : 'settings';
    const backLabels = { help: 'Help', 'settings-info': 'Help and about', settings: 'Settings' };
    $('#about-back').setAttribute('href', `#${back}`);
    $('#about-back-label').textContent = backLabels[back] || capitalize(back);
  },
  settings() {
    showSettings().catch((err) => console.error('PlumAge: could not load settings', err));
  },
  symptoms() {
    showSettings().catch((err) => console.error('PlumAge: could not load symptoms', err));
  },
  medications() {
    showSettings().catch((err) => console.error('PlumAge: could not load medications', err));
  },
  tags() {
    showSettings().catch((err) => console.error('PlumAge: could not load tags', err));
  },
  bleeding() {
    showSettings().catch((err) => console.error('PlumAge: could not load bleeding options', err));
  },
  'your-data'(from, param) {
    showSettings().catch((err) => console.error('PlumAge: could not load settings', err));
    showDataCard(param).catch((err) => console.error('PlumAge: could not load your data', err));
  },
  'settings-info'() {},
};

let previousRoute = null;

function show(route, { focus = true, param } = {}) {
  const from = previousRoute;
  previousRoute = route;
  if (from === 'today' && route !== 'today') leaveToday();
  if (route === 'notes' && (from === 'calendar' || from === 'trends')) $('[data-screen="notes"]').dataset.parent = from;
  for (const section of $$('[data-screen]')) {
    section.hidden = section.dataset.screen !== route;
  }
  // Sub-pages (e.g. Help) keep their parent tab marked, as aria-current="true" rather than "page".
  // (Not when the screen has its own tab, as Help does in the side rail.)
  const parent = $$('[data-tab]').some((t) => t.dataset.tab === route) ? null : $(`[data-screen="${route}"]`)?.dataset.parent;
  for (const tab of $$('[data-tab]')) {
    if (tab.dataset.tab === route) tab.setAttribute('aria-current', 'page');
    else if (tab.dataset.tab === parent) tab.setAttribute('aria-current', 'true');
    else tab.removeAttribute('aria-current');
  }
  const pageTitle = $(`[data-screen="${route}"]`)?.dataset.title || capitalize(route);
  // "PlumAge · Today", "PlumAge · About"… The page's own <title> (the full description) is what link previews
  // and search use; this only names the screen in the tab, history and the app switcher.
  document.title = `PlumAge · ${pageTitle}`;
  onEnter[route]?.(from, param);
  syncInstallBanner().catch((err) => console.error('PlumAge: could not check the install banner', err));
  window.scrollTo(0, 0);
  // Move focus to the new screen's heading so screen readers announce the change.
  if (focus) $(`#h-${route}`)?.focus({ preventScroll: true });
}

const capitalize = (s) => s[0].toUpperCase() + s.slice(1);

/* ---------- First run ---------- */

async function maybeShowWelcome() {
  let onboarded = null;
  try {
    onboarded = await getSetting('onboardedAt', null);
  } catch (err) {
    console.error('PlumAge: could not open local storage', err);
  }
  if (onboarded) return;

  await runWelcome();

  try {
    await setSetting('onboardedAt', new Date().toISOString());
  } catch (err) {
    console.error('PlumAge: could not save first-run flag', err);
  }
  location.hash = `#${DEFAULT_SCREEN}`;
  show(DEFAULT_SCREEN);
}

/* ---------- Service worker ---------- */

const UPDATE_CHECK_GAP = 60 * 1000;

/**
 * Settings › "Check for updates" (under the version line). Says "You're up to date.", "Downloading the new
 * version…" or "A new version is ready." with its own Refresh (shown even after "Not now" on the banner).
 */
function wireUpdateCheck({ check, apply, onReady }) {
  const btn = $('#check-updates');
  const status = $('#update-check-status');
  const refresh = $('#update-check-refresh');
  if (!btn) return;
  let asked = false;
  const ready = () => {
    if (!asked) return;
    status.textContent = 'A new version is ready.';
    refresh.hidden = false;
  };
  onReady.add(ready);
  refresh.addEventListener('click', () => { refresh.disabled = true; refresh.textContent = 'Refreshing…'; apply(); });
  btn.addEventListener('click', async () => {
    asked = true;
    btn.disabled = true;
    refresh.hidden = true;
    status.textContent = 'Checking…';
    const result = await check();
    btn.disabled = false;
    if (result === 'ready') ready();
    else status.textContent = {
      current: "You're up to date.",
      downloading: 'Downloading the new version…',
      offline: "Couldn't check. Are you online?",
      unavailable: "Updates can't be checked in this browser.",
    }[result];
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) { $('#update-check').hidden = true; return; }

  // A new version installs in the background and waits (sw.js). We offer it with the update banner;
  // "Refresh" saves anything pending, asks it to take over, and the page reloads once it has.
  // If another window takes the update, this one reloads too (after saving), so old and new code never mix.
  // The first install has nothing to replace: no banner, no reload.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let wanted = false;
  let reloading = false;
  const reload = async () => {
    if (reloading) return;
    reloading = true;
    await flushSaves().catch(() => {});
    location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController || wanted) reload();
  });
  const applyUpdate = async (worker) => {
    wanted = true;
    await flushSaves().catch(() => {});
    worker.postMessage({ type: 'SKIP_WAITING' });
    setTimeout(reload, 5000); // in case the takeover is never reported
  };
  // iPhones only look for a new version on their own about once a day, and may not tell the page when one
  // has arrived. So PlumAge asks itself: on every start, whenever it comes back into view or online, and every
  // half hour while open (at most once a minute), and offers whatever is already waiting each time.
  let reg = null;
  let lastCheck = 0;
  const watched = new WeakSet();
  const onReady = new Set(); // Settings' "Check for updates" listens here
  const offer = () => {
    const worker = reg?.waiting;
    if (!worker || !navigator.serviceWorker.controller) return;
    showUpdateBanner(() => applyUpdate(worker));
    onReady.forEach((fn) => fn());
  };
  const watchInstalling = () => {
    const worker = reg?.installing;
    if (!worker || watched.has(worker)) return;
    watched.add(worker);
    worker.addEventListener('statechange', () => { if (worker.state === 'installed') offer(); });
  };
  /** 'current' | 'downloading' | 'ready' | 'offline' | 'unavailable' */
  const checkForUpdate = async ({ force = false } = {}) => {
    if (!reg) return 'unavailable';
    if (force || Date.now() - lastCheck >= UPDATE_CHECK_GAP) {
      lastCheck = Date.now();
      try { await reg.update(); } catch { offer(); return 'offline'; }
    }
    watchInstalling();
    offer();
    return reg.waiting ? 'ready' : reg.installing ? 'downloading' : 'current';
  };
  wireUpdateCheck({ check: () => checkForUpdate({ force: true }), apply: () => reg?.waiting && applyUpdate(reg.waiting), onReady });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then((registration) => {
      reg = registration;
      reg.addEventListener('updatefound', watchInstalling);
      checkForUpdate({ force: true });
      const again = () => { if (document.visibilityState === 'visible') checkForUpdate(); };
      document.addEventListener('visibilitychange', again);
      window.addEventListener('pageshow', again);
      window.addEventListener('focus', again);
      window.addEventListener('online', again);
      setInterval(again, 30 * 60 * 1000);
    }).catch((err) => {
      console.warn('PlumAge: offline support unavailable', err);
    });
  });
}

/* ---------- Boot ---------- */

/* ---------- Help on every screen (phones and tablets; the side rail has its own Help item) ---------- */

const HELP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8 1c0 1.7-2.4 2.2-2.4 3.7"/><circle cx="12" cy="17.2" r="0.6" fill="currentColor"/></svg>';

/** A ? button pinned to the top right of each screen, placed after the heading so focus order stays natural. */
function addHelpButtons() {
  for (const section of $$('[data-screen]')) {
    if (section.dataset.screen === 'help') continue;
    const header = section.querySelector('.screen-header, .prose');
    const link = document.createElement('a');
    link.className = 'help-btn';
    link.href = '#help';
    link.setAttribute('aria-label', 'Help');
    link.innerHTML = HELP_ICON;
    const h1 = header.querySelector('h1');
    h1.closest('.today-title-row') ? h1.closest('.today-title-row').after(link) : h1.after(link);
  }
}

/** "Version 1.0.0 · Released December 3, 2026" at the foot of Settings (RELEASE in config.js). */
function showVersion() {
  const el = $('#app-version');
  if (!el) return;
  const [y, m, d] = RELEASE.date.split('-').map(Number);
  const released = new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
  el.textContent = `Version ${RELEASE.version} · Released ${released}`;
}

function start() {
  addHelpButtons();
  wireSupportLink();
  wireFeedback();
  maybeCountInstall();
  showVersion();
  const go = (opts) => { const r = currentRoute(); show(r.name, { ...opts, param: r.param }); };
  window.addEventListener('hashchange', () => go());
  go({ focus: false });
  maybeShowWelcome();
  $('#help-welcome').addEventListener('click', () => runWelcome({ again: true }));
  registerServiceWorker();
}

start();
