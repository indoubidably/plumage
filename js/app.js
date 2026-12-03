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
import { runWelcome } from './welcome.js';
import { captureInstallPrompt, installSteps, isInstalled, shareCard } from './install.js';
import { SCALE } from './entry.js';

// Before anything else: the browser may offer installing at any moment.
captureInstallPrompt();

const SCREENS = ['today', 'calendar', 'trends', 'summary', 'notes', 'settings', 'help', 'about'];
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
    // Back goes to wherever the person came from: Help or (by default) Settings.
    const back = from === 'help' ? 'help' : 'settings';
    $('#about-back').setAttribute('href', `#${back}`);
    $('#about-back-label').textContent = capitalize(back);
  },
  settings(from, param) {
    showSettings().catch((err) => console.error('PlumAge: could not load settings', err));
    showDataCard(param).catch((err) => console.error('PlumAge: could not load your data', err));
  },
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

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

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
  const offer = (worker) => {
    if (worker && navigator.serviceWorker.controller) showUpdateBanner(() => applyUpdate(worker));
  };

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then((reg) => {
      offer(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker?.addEventListener('statechange', () => { if (worker.state === 'installed') offer(worker); });
      });
      // An installed app can stay open for days: check again whenever it comes back into view.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') reg.update().catch(() => {});
      });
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
  wireFeedback();
  showVersion();
  const go = (opts) => { const r = currentRoute(); show(r.name, { ...opts, param: r.param }); };
  window.addEventListener('hashchange', () => go());
  go({ focus: false });
  maybeShowWelcome();
  $('#help-welcome').addEventListener('click', () => runWelcome({ again: true }));
  registerServiceWorker();
}

start();
