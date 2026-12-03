/* PlumAge — app shell: first-run splash, hash router, service worker. */
import { getSetting, setSetting, countEntries, requestPersistence } from './db.js';
import { showSettings } from './settings-screen.js';
import { crisisResources } from './support.js';
import { showToday, leaveToday } from './today-screen.js';
import { showCalendar } from './calendar-screen.js';
import { showTrends } from './trends-screen.js';
import { showSummary } from './summary-screen.js';

const SCREENS = ['today', 'calendar', 'trends', 'summary', 'settings', 'help', 'about'];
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
  help() {
    const slot = $('#help-resources');
    if (!slot.firstChild) slot.append(crisisResources());
  },
  about(from) {
    // Back goes to wherever the person came from: Help or (by default) Settings.
    const back = from === 'help' ? 'help' : 'settings';
    $('#about-back').setAttribute('href', `#${back}`);
    $('#about-back-label').textContent = capitalize(back);
  },
  async settings() {
    showSettings().catch((err) => console.error('PlumAge: could not load settings', err));
    try {
      $('#stat-entries').textContent = String(await countEntries());
    } catch {
      $('#stat-entries').textContent = 'Unavailable';
    }
    const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : false;
    $('#stat-persist').textContent = persisted ? 'Yes' : 'Not yet';
    $('#stat-offline').textContent = navigator.serviceWorker?.controller ? 'Ready' : 'Preparing…';
  },
};

let previousRoute = null;

function show(route, { focus = true, param } = {}) {
  const from = previousRoute;
  previousRoute = route;
  if (from === 'today' && route !== 'today') leaveToday();
  for (const section of $$('[data-screen]')) {
    section.hidden = section.dataset.screen !== route;
  }
  // Sub-pages (e.g. Help) keep their parent tab marked, as aria-current="true" rather than "page".
  const parent = $(`[data-screen="${route}"]`)?.dataset.parent;
  for (const tab of $$('[data-tab]')) {
    if (tab.dataset.tab === route) tab.setAttribute('aria-current', 'page');
    else if (tab.dataset.tab === parent) tab.setAttribute('aria-current', 'true');
    else tab.removeAttribute('aria-current');
  }
  const pageTitle = $(`[data-screen="${route}"]`)?.dataset.title || capitalize(route);
  document.title = route === DEFAULT_SCREEN ? 'PlumAge' : `${pageTitle} · PlumAge`;
  onEnter[route]?.(from, param);
  window.scrollTo(0, 0);
  // Move focus to the new screen's heading so screen readers announce the change.
  if (focus) $(`#h-${route}`)?.focus({ preventScroll: true });
}

const capitalize = (s) => s[0].toUpperCase() + s.slice(1);

/* ---------- First run ---------- */

async function maybeShowSplash() {
  let onboarded = null;
  try {
    onboarded = await getSetting('onboardedAt', null);
  } catch (err) {
    console.error('PlumAge: could not open local storage', err);
  }
  if (onboarded) return;

  const splash = $('#splash');
  const app = $('#app');
  splash.hidden = false;
  app.inert = true;
  splash.focus();

  await new Promise((resolve) => $('#splash-begin').addEventListener('click', resolve, { once: true }));

  try {
    await setSetting('onboardedAt', new Date().toISOString());
  } catch (err) {
    console.error('PlumAge: could not save first-run flag', err);
  }
  requestPersistence().catch(() => {});
  splash.hidden = true;
  app.inert = false;
  location.hash = `#${DEFAULT_SCREEN}`;
  show(DEFAULT_SCREEN);
}

/* ---------- Service worker ---------- */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  // The page is first served from the old offline copy while the new version downloads.
  // When the new version takes over, reload once so it's used straight away; otherwise
  // updates only appear on a later visit. Skipped on first install (nothing to replace).
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').then((reg) => {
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

function start() {
  const go = (opts) => { const r = currentRoute(); show(r.name, { ...opts, param: r.param }); };
  window.addEventListener('hashchange', () => go());
  go({ focus: false });
  maybeShowSplash();
  registerServiceWorker();
}

start();
