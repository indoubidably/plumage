/**
 * PlumAge — welcome screens (first run, and again from Help).
 * Four short steps: what PlumAge is; your data stays on this device (and why backups matter); how to log a day;
 * how to install. Skip on every step but the last; Back / Next; ← / → keys; Escape skips.
 * Each step change moves focus to the step's heading so screen readers read it. Motion only without
 * prefers-reduced-motion (CSS). Illustrations have text alternatives.
 */
import { art, installSteps } from './install.js';
import { getSetting, setSetting, deleteSetting } from './db.js';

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

/** A still picture of a rating bar at 3 (Mild), drawn with the bar's own colour tokens. */
function barPicture() {
  return h('span', { class: 'welcome-bar', role: 'img', 'aria-label': 'A rating bar filled to 3, Mild, with a round handle at the end of the fill',
    html: `<svg viewBox="0 0 300 56" aria-hidden="true">
      <rect class="wb-track" x="2" y="4" width="296" height="48" rx="24"/>
      <rect class="wb-fill" x="2" y="4" width="150" height="48" rx="24"/>
      <circle class="wb-grip" cx="130" cy="28" r="16"/>
      <path class="wb-grip-mark" d="M127 22v12M133 22v12"/>
      <text class="wb-label" x="160" y="34">3 · Mild</text>
    </svg>` });
}

const counterState = { alreadyCounted: false, optOut: false };

const STEPS = [
  {
    title: 'Welcome to PlumAge',
    picture: () => h('div', { class: 'logo-plate welcome-logo' }, h('img', { src: 'img/logo-800.png', alt: 'PlumAge', width: 800, height: 400 })),
    body: () => [
      h('p', { class: 'lede', text: 'A quiet place to notice how you\'re doing through perimenopause, day by day.' }),
      h('p', { text: 'Rate how you feel, note bleeding, and look back over a calendar and trends, for yourself or to bring to your doctor.' }),
    ],
  },
  {
    title: 'Your data stays on this device',
    picture: () => art('lock', 'welcome-art'),
    body: () => {
      const nodes = [
        h('p', { text: 'Your entries stay on this phone. There\'s no account, and I never see what you log.' }),
        h('p', { text: 'That also means if this phone is lost or reset, your notes go with it. Save a backup now and then from Settings › Your data. PlumAge will remind you.' }),
      ];
      if (!counterState.alreadyCounted) {
        const checkbox = h('input', { type: 'checkbox' });
        checkbox.checked = counterState.optOut;
        checkbox.addEventListener('change', () => {
          counterState.optOut = checkbox.checked;
          if (checkbox.checked) setSetting('installCountOptOut', true);
          else deleteSetting('installCountOptOut');
        });
        nodes.push(
          h('p', { text: 'When you install PlumAge, my install counter goes up by one, so I know how many people it\'s reaching. It doesn\'t tell me who you are or anything you log.' }),
          h('p', {}, h('label', { class: 'welcome-optout' }, checkbox, ' Please don\'t count my install.'))
        );
      }
      return nodes;
    },
  },
  {
    title: 'Logging a day',
    picture: barPicture,
    body: () => [
      h('p', { text: 'Slide or tap a bar to rate each symptom, from 1 (Not at all) to 6 (Extreme).' }),
      h('p', { text: 'Rate only what you want to. Anything you skip stays unrated, which isn\'t the same as 1. You can fill in or change past days any time.' }),
    ],
  },
  {
    title: 'Add PlumAge to your home screen',
    picture: null,
    body: () => [
      h('p', { text: 'It then opens like an app, works offline, and its data is better protected.' }),
      installSteps({ compact: true }),
    ],
  },
];

/**
 * Shows the welcome in #splash and resolves when it's finished or skipped.
 * `again` (opened from Help): the last button says "Done" instead of "Start using PlumAge".
 */
export async function runWelcome({ again = false } = {}) {
  const [storedOptOut, countedAt] = await Promise.all([
    getSetting('installCountOptOut', false),
    getSetting('installCountedAt', null),
  ]);
  counterState.alreadyCounted = !!countedAt;
  counterState.optOut = !!storedOptOut;

  const splash = document.getElementById('splash');
  const app = document.getElementById('app');
  const root = document.getElementById('welcome');
  const opener = document.activeElement;
  let index = 0;

  return new Promise((resolve) => {
    const finish = () => {
      splash.removeEventListener('keydown', onKey);
      splash.hidden = true;
      app.inert = false;
      root.replaceChildren();
      if (again && opener?.isConnected) opener.focus();
      resolve();
    };
    const go = (i, { focus = true } = {}) => {
      const prev = index;
      const dir = i > index ? 'next' : i < index ? 'back' : '';
      index = Math.max(0, Math.min(STEPS.length - 1, i));
      if (prev === 1 && index > 1) setSetting('installCountSeen', true);
      render(dir);
      if (focus) root.querySelector('.welcome-title').focus();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(); }
      else if (e.key === 'ArrowRight' && !e.target.closest('input, textarea')) { if (index < STEPS.length - 1) go(index + 1); }
      else if (e.key === 'ArrowLeft' && !e.target.closest('input, textarea')) { if (index > 0) go(index - 1); }
    };

    function render(dir) {
      const step = STEPS[index];
      const last = index === STEPS.length - 1;
      root.replaceChildren(
        h('div', { class: 'welcome-top' },
          h('span', { class: 'eyebrow welcome-count', text: `Step ${index + 1} of ${STEPS.length}` }),
          last ? null : h('button', { class: 'btn btn-quiet welcome-skip', type: 'button', onclick: finish, 'aria-label': 'Skip the welcome' }, 'Skip')),
        h('div', { class: `welcome-step${dir ? ` is-${dir}` : ''}` },
          step.picture ? h('div', { class: 'welcome-picture' }, step.picture()) : null,
          h('h2', { class: 'welcome-title', id: 'welcome-title', tabindex: '-1', text: step.title }),
          step.body()),
        h('div', { class: 'welcome-dots', 'aria-hidden': 'true' },
          STEPS.map((_, i) => h('span', { class: i === index ? 'is-current' : '' }))),
        h('div', { class: 'welcome-nav' },
          h('button', { class: 'btn btn-secondary', type: 'button', hidden: index === 0, onclick: () => go(index - 1) }, 'Back'),
          h('button', {
            class: 'btn btn-primary welcome-next', type: 'button',
            onclick: () => (last ? finish() : go(index + 1)),
          }, last ? (again ? 'Done' : 'Start using PlumAge') : 'Next')));
    }

    splash.hidden = false;
    app.inert = true;
    splash.addEventListener('keydown', onKey);
    go(0);
  });
}
