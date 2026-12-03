/**
 * PlumAge — the rating bar: the one control for editing any 1–6 rating (js/entry.js SCALE).
 *
 *   const row = ratingBar({ id, name, value, onChange });   // value: 1–6 or null (unrated)
 *   row.setValue(v)        set from code (no onChange)
 *   row.preview()          first-use guide: fills to 3 and back, visual only (no save, no aria change)
 *
 * - Tap anywhere on the bar to set that level; drag horizontally to change it. Vertical swipes scroll
 *   the page (touch-action: pan-y), so a bar never traps scrolling. Tapping always works on its own.
 * - role="slider" with aria-valuetext ("4, Moderate" / "not rated"); arrows, Home/End, Delete/Backspace.
 * - The number and label are always shown in the bar, so colour is never the only cue.
 * - Label colour/placement: levels 1–3 sit on the track just past the grip (deep plum); 4–6 sit inside
 *   the fill before the grip (cream). Every label has one solid background that meets WCAG AA.
 */
import { SCALE } from './entry.js';

const STEPS = SCALE.length; // 6
const SPRING = 'cubic-bezier(.34, 1.56, .64, 1)';
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const labelFor = (v) => SCALE.find((s) => s.value === v)?.label ?? '';

function el(tag, cls, attrs = {}) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}
function icon(path) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor',
    'stroke-width': '2.25', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, v);
  s.innerHTML = path;
  return s;
}
const ARROW = '<path d="M5 12h13"/><path d="M13 7l5 5-5 5"/>';
const GRIP = '<path d="M10 8v8"/><path d="M14 8v8"/>';

function buzz() {
  try { navigator.vibrate?.(8); } catch { /* unsupported: skip silently */ }
}

export function ratingBar({ id, name, nameExtra = null, value = null, onChange = () => {} }) {
  const nameId = `rb-${id}-name`;
  const row = el('div', 'rating-row');

  // Head: symptom name, then a small Clear link once rated.
  const head = el('div', 'rating-head');
  const nameEl = el('span', 'rating-name', { id: nameId });
  nameEl.textContent = name;
  const clear = el('button', 'rating-clear', { type: 'button', 'aria-label': `Clear ${name}` });
  clear.textContent = 'Clear';
  head.append(nameEl);
  if (nameExtra) head.append(nameExtra);
  head.append(clear);

  // Bar
  const bar = el('div', 'rating-bar', {
    role: 'slider', tabindex: '0', 'aria-labelledby': nameId,
    'aria-valuemin': String(SCALE[0].value), 'aria-valuemax': String(SCALE[STEPS - 1].value),
  });
  const fill = el('span', 'rating-fill', { 'aria-hidden': 'true' });
  const notches = el('span', 'rating-notches', { 'aria-hidden': 'true' });
  for (let k = 1; k < STEPS; k++) notches.append(Object.assign(el('i'), { style: `left: ${(k * 100) / STEPS}%` }));
  const grip = el('span', 'rating-grip', { 'aria-hidden': 'true' });
  const prompt = el('span', 'rating-prompt', { 'aria-hidden': 'true' });
  prompt.textContent = 'Rate'; // the arrow lives in the grip
  const label = el('span', 'rating-label', { 'aria-hidden': 'true' });
  bar.append(fill, notches, prompt, label, grip);
  row.append(head, bar);

  let committed = value;   // the saved value
  let shown = null;        // what the bar currently draws (differs while dragging or previewing)
  let guide = null;        // running preview, if any

  /** Visual only: fill, grip, label (with the ticker roll). */
  function paint(v, { roll = true } = {}) {
    const prev = shown;
    shown = v;
    bar.style.setProperty('--level', String(v ?? 0));
    bar.dataset.level = v == null ? '' : String(v);
    bar.dataset.tone = v == null ? '' : (v >= 4 ? 'dark' : 'light');
    grip.replaceChildren(icon(v == null ? ARROW : GRIP));
    if (v == null) { label.replaceChildren(); return; }
    const text = `${v} · ${labelFor(v)}`;
    const current = label.querySelector('.rating-tick:not(.is-leaving)');
    if (current && current.textContent === text) return;
    label.querySelectorAll('.is-leaving').forEach((n) => n.remove());
    const next = el('span', 'rating-tick');
    next.textContent = text;
    label.append(next);
    if (!current) return;
    if (!roll || prev == null || reducedMotion() || !next.animate) { current.remove(); return; }
    const dir = v > prev ? 1 : -1; // higher rolls up, lower rolls down, like a counter
    current.classList.add('is-leaving');
    current.animate([{ transform: 'translateY(0)', opacity: 1 }, { transform: `translateY(${-dir * 100}%)`, opacity: 0 }],
      { duration: 220, easing: 'ease-in' }).onfinish = () => current.remove();
    next.animate([{ transform: `translateY(${dir * 100}%)`, opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }],
      { duration: 420, easing: SPRING });
  }

  /** Screen-reader state + Clear link. */
  function announce(v) {
    if (v == null) {
      bar.removeAttribute('aria-valuenow');
      bar.setAttribute('aria-valuetext', 'not rated');
    } else {
      bar.setAttribute('aria-valuenow', String(v));
      bar.setAttribute('aria-valuetext', `${v}, ${labelFor(v)}`);
    }
    clear.hidden = v == null;
    row.dataset.value = v == null ? '' : String(v);
  }

  function commit(v) {
    stopGuide();
    paint(v);
    announce(v);
    if (v === committed) return;
    committed = v;
    onChange(v);
  }

  /* ---- Pointer: tap or horizontal drag ---- */
  const levelAt = (x) => {
    const r = bar.getBoundingClientRect();
    return Math.min(STEPS, Math.max(1, Math.ceil(((x - r.left) / r.width) * STEPS)));
  };
  let ptr = null;
  bar.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    stopGuide();
    ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, dragging: false };
  });
  bar.addEventListener('pointermove', (e) => {
    if (!ptr || e.pointerId !== ptr.id) return;
    const dx = e.clientX - ptr.x;
    const dy = e.clientY - ptr.y;
    if (!ptr.dragging) {
      if (Math.abs(dx) < 6 || Math.abs(dx) <= Math.abs(dy)) return; // not (yet) a horizontal drag
      ptr.dragging = true;
      bar.classList.add('is-dragging');
      try { bar.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    }
    const v = levelAt(e.clientX);
    if (v !== shown) { paint(v); announce(v); buzz(); }
  });
  bar.addEventListener('pointerup', (e) => {
    if (!ptr || e.pointerId !== ptr.id) return;
    const { dragging } = ptr;
    const moved = Math.abs(e.clientY - ptr.y) > 12;
    ptr = null;
    bar.classList.remove('is-dragging');
    if (dragging) { commit(shown); return; }
    if (moved) return; // a vertical swipe that the browser didn't take
    const v = levelAt(e.clientX);
    if (v !== committed) buzz();
    commit(v);
  });
  bar.addEventListener('pointercancel', () => {
    // The browser took the gesture (e.g. a vertical scroll): put back the saved value.
    if (!ptr) return;
    ptr = null;
    bar.classList.remove('is-dragging');
    paint(committed);
    announce(committed);
  });

  /* ---- Keyboard ---- */
  bar.addEventListener('keydown', (e) => {
    const max = SCALE[STEPS - 1].value;
    const min = SCALE[0].value;
    let v;
    switch (e.key) {
      case 'ArrowRight': case 'ArrowUp': v = committed == null ? min : Math.min(max, committed + 1); break;
      case 'ArrowLeft': case 'ArrowDown': v = committed == null ? min : Math.max(min, committed - 1); break;
      case 'Home': v = min; break;
      case 'End': v = max; break;
      case 'Delete': case 'Backspace': v = null; break;
      default: return;
    }
    e.preventDefault();
    commit(v);
  });

  clear.addEventListener('click', () => {
    commit(null);
    bar.focus();
  });

  /* ---- First-use guide ---- */
  function stopGuide() {
    if (!guide) return;
    guide.forEach(clearTimeout);
    guide = null;
    bar.classList.remove('is-guiding');
    paint(committed, { roll: false });
  }
  row.preview = () => {
    if (committed != null || guide || reducedMotion()) return;
    bar.classList.add('is-guiding');
    guide = [
      setTimeout(() => paint(3, { roll: false }), 50),
      setTimeout(() => paint(null), 1150),
      setTimeout(() => { guide = null; bar.classList.remove('is-guiding'); }, 2100),
    ];
  };

  row.setValue = (v) => {
    stopGuide();
    committed = v;
    paint(v);
    announce(v);
  };
  row.bar = bar;

  paint(value, { roll: false });
  announce(value);
  return row;
}
