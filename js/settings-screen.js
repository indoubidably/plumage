/* PlumAge — Settings screen: editable lists, symptom library, tags and bleeding-field switches. */
import {
  LISTS, LIBRARY, BLEEDING_FIELDS, MAX_NAME_LENGTH, ConfigError,
  getList, addItem, renameItem, moveItemTo, archiveItem, restoreItem,
  getLibraryOn, setLibraryItem,
  getBleedingFields, setBleedingField, cleanName,
} from './config.js';
import { dataChanged } from './data-screen.js';

/* ---------- Tiny DOM helper ---------- */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null));
  return el;
}

function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = path;
  return svg;
}
const chevron = () => icon('<path d="M6 9l6 6 6-6"/>');
const gripLines = () => icon('<path d="M5 8h14"/><path d="M5 12h14"/><path d="M5 16h14"/>'); // ≡
const plus = () => icon('<path d="M12 5v14"/><path d="M5 12h14"/>');
const check = () => icon('<path d="M5 12.5l4.5 4.5L19 7.5"/>');

const withArticle = (noun) => `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`;

/* Drag auto-scroll: edge zone (px), pause before scrolling (ms), speed range (px per second). */
const EDGE = 64, EDGE_DELAY = 300, SCROLL_MIN = 60, SCROLL_MAX = 420;

/** Bottom of the usable screen: above the tab bar when it runs along the bottom (phone, tablet), the window's
 *  bottom when it is the side rail (1024px+), whose top is 0 and must not count. */
function visibleBottom() {
  const bar = document.querySelector('.tabbar')?.getBoundingClientRect();
  return bar && bar.top > window.innerHeight / 2 ? bar.top : window.innerHeight;
}

/* ---------- One editable list ---------- */
class ListCard {
  /** `onChange(listKey)` runs after any successful change, so other cards can refresh. */
  constructor(def, onChange) {
    this.def = def;
    this.onChange = onChange;
    this.items = [];
    this.openId = null;
    const base = `list-${def.key}`;

    this.ul = h('ul', { class: 'editlist-items' });
    this.empty = h('p', { class: 'editlist-empty muted', hidden: true, text: def.empty || 'Nothing here yet.' });
    this.addInput = h('input', {
      class: 'input', id: `${base}-add`, type: 'text', maxlength: MAX_NAME_LENGTH,
      autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'done',
    });
    const addForm = h('form', { class: 'editlist-add', onsubmit: (e) => { e.preventDefault(); this.add(); } },
      h('label', { class: 'field-label', for: this.addInput.id, text: `Add ${withArticle(def.noun)}` }),
      h('div', { class: 'inline-field' }, this.addInput, h('button', { class: 'btn btn-primary', type: 'submit', text: 'Add' })));
    this.status = h('p', { class: 'editlist-status small', role: 'status' });
    this.dragHint = h('p', { class: 'visually-hidden', id: `${base}-drag-hint`,
      text: 'To reorder with a keyboard: press Space to pick up, the arrow keys to move, Space to drop, or Escape to cancel. Move options are also in Edit.' });
    this.drag = null; // { id, mode: 'pointer' | 'key', from, to, … } while reordering
    this.archivedSummary = h('summary');
    this.archivedList = h('ul', { class: 'list' });
    this.archived = h('details', { class: 'editlist-archived', hidden: true }, this.archivedSummary, this.archivedList);

    this.el = h('section', { class: 'card editlist', 'aria-labelledby': `${base}-title` },
      h('h2', { class: 'card-title', id: `${base}-title`, text: def.title }),
      h('p', { class: 'muted', text: def.hint }),
      this.ul, this.dragHint, this.empty, addForm, this.status, this.archived);
  }

  async load() {
    this.items = await getList(this.def.key);
    this.render();
  }

  get active() { return this.items.filter((i) => !i.archived); }

  render() {
    const active = this.active;
    // Turned-off library items are managed in the Symptom library, not in Archived.
    const archived = this.items.filter((i) => i.archived && !i.library);
    if (this.openId && !active.some((i) => i.id === this.openId)) this.openId = null;

    this.ul.replaceChildren(...active.map((item, idx) => this.renderItem(item, idx, active.length)));
    this.ul.hidden = active.length === 0;
    this.empty.hidden = active.length > 0;

    this.archived.hidden = archived.length === 0;
    this.archivedSummary.textContent = `Archived (${archived.length})`;
    this.archivedList.replaceChildren(...archived.map((item) => h('li', {},
      h('span', { text: item.name }),
      h('button', {
        class: 'btn btn-quiet', type: 'button', 'aria-label': `Restore ${item.name}`,
        onclick: () => this.restore(item),
      }, 'Restore'))));
  }

  renderItem(item, idx, count) {
    const open = item.id === this.openId;
    const panelId = `list-${this.def.key}-${item.id}-panel`;
    const nameInput = h('input', {
      class: 'input', id: `${panelId}-name`, type: 'text', value: item.name,
      maxlength: MAX_NAME_LENGTH, autocomplete: 'off', enterkeyhint: 'done',
    });

    const handle = h('button', {
      class: 'editlist-handle', type: 'button', 'data-handle': item.id,
      'aria-label': `Reorder ${item.name}, position ${idx + 1} of ${count}`,
      'aria-describedby': this.dragHint.id,
    }, gripLines());
    handle.addEventListener('pointerdown', (e) => this.pointerStart(e, item, handle));
    // iPhone Safari can ignore `touch-action: none` and scroll the page under the finger instead of dragging.
    // Cancelling the touch's default here stops that; the handle is the only place this applies.
    handle.addEventListener('touchmove', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    handle.addEventListener('keydown', (e) => this.keyDrag(e, item, handle));
    handle.addEventListener('blur', () => { if (this.drag?.mode === 'key' && !this.drag.moving) this.cancelDrag(); });

    const moveBtn = (act, label, disabled) => h('button', {
      class: 'btn btn-secondary', type: 'button', 'data-act': act, disabled,
      onclick: () => this.moveTo(item, { top: 0, up: idx - 1, down: idx + 1, bottom: count - 1 }[act], act),
    }, label);

    const row = h('button', {
      class: 'editlist-row', type: 'button', 'data-id': item.id,
      'aria-expanded': String(open), 'aria-controls': panelId,
      onclick: () => this.toggle(item.id),
    },
    h('span', { class: 'editlist-name', text: item.name }),
    h('span', { class: 'editlist-edit', 'aria-hidden': 'true' }, open ? 'Close' : 'Edit', chevron()));

    const panel = h('div', {
      class: 'editlist-panel', id: panelId, hidden: !open,
      onkeydown: (e) => { if (e.key === 'Escape') { e.preventDefault(); this.toggle(item.id); } },
    },
    h('form', { onsubmit: (e) => { e.preventDefault(); this.rename(item, nameInput.value); } },
      h('label', { class: 'field-label', for: nameInput.id, text: 'Name' }),
      h('div', { class: 'inline-field' }, nameInput, h('button', { class: 'btn btn-secondary', type: 'submit', text: 'Save' }))),
    h('div', { class: 'editlist-moves', role: 'group', 'aria-label': `Move ${item.name}` },
      moveBtn('up', 'Move up', idx === 0),
      moveBtn('down', 'Move down', idx === count - 1),
      moveBtn('top', 'Move to top', idx === 0),
      moveBtn('bottom', 'Move to bottom', idx === count - 1)),
    h('div', { class: 'editlist-actions' },
      h('button', {
        class: 'btn btn-quiet', type: 'button', 'data-act': 'archive',
        onclick: () => this.archive(item),
      }, 'Archive')));

    return h('li', { class: open ? 'editlist-item is-open' : 'editlist-item', 'data-item': item.id },
      h('div', { class: 'editlist-line' }, handle, row), panel);
  }

  /* ----- helpers ----- */
  rowFor(id) { return this.ul.querySelector(`[data-id="${CSS.escape(id)}"]`); }
  focusRow(id) { (this.rowFor(id) || this.addInput).focus(); }

  say(message, isError = false) {
    this.status.textContent = message;
    this.status.classList.toggle('is-error', isError);
  }

  /** Runs a change, reloads, re-renders, announces, then restores focus. */
  async run(change, focusAfter) {
    try {
      const message = await change();
      this.items = await getList(this.def.key);
      this.render();
      this.say(message);
      focusAfter?.();
      this.onChange?.(this.def.key);
    } catch (err) {
      if (err instanceof ConfigError) this.say(err.message, true);
      else {
        console.error(err);
        this.say('Something went wrong saving that. Please try again.', true);
      }
    }
  }

  /* ----- actions ----- */
  toggle(id) {
    this.openId = this.openId === id ? null : id;
    this.render();
    this.focusRow(id);
  }

  add() {
    return this.run(async () => {
      const { item, restored } = await addItem(this.def.key, this.addInput.value);
      this.addInput.value = '';
      return restored ? `"${item.name}" was archived, so it's been restored.` : `Added "${item.name}".`;
    }, () => this.addInput.focus());
  }

  rename(item, value) {
    let unchanged = false;
    try { unchanged = cleanName(value) === item.name; } catch { /* renameItem reports it */ }
    if (unchanged) { this.toggle(item.id); return undefined; }
    return this.run(async () => {
      const saved = await renameItem(this.def.key, item.id, value);
      this.openId = null;
      return `Renamed to "${saved.name}".`;
    }, () => this.focusRow(item.id));
  }

  moveMessage(item, index) { return `${item.name} moved to position ${index + 1} of ${this.active.length}.`; }

  /** Edit-menu moves (the non-drag alternative). Keeps focus on a Move button in the same panel. */
  moveTo(item, index, act) {
    return this.run(async () => {
      await moveItemTo(this.def.key, item.id, index);
      return this.moveMessage(item, Math.max(0, Math.min(this.active.length - 1, index)));
    }, () => {
      const li = this.liFor(item.id);
      if (!li) return;
      const prefer = { up: ['up', 'down'], top: ['down', 'bottom'], down: ['down', 'up'], bottom: ['up', 'top'] }[act];
      const btn = prefer.map((a) => li.querySelector(`[data-act="${a}"]`)).find((b) => b && !b.disabled);
      (btn || li.querySelector('[data-act="archive"]')).focus();
    });
  }

  /* ----- drag and drop (handle only) ----- */
  liFor(id) { return this.ul.querySelector(`li[data-item="${CSS.escape(id)}"]`); }
  handleFor(id) { return this.ul.querySelector(`[data-handle="${CSS.escape(id)}"]`); }
  lis() { return [...this.ul.children]; }

  /** Saves the drop (if the position changed) and announces it. */
  async finishDrag(item, focusHandle) {
    const { from, to } = this.drag;
    this.drag = null;
    this.ul.classList.remove('is-reordering');
    if (to === from) {
      this.render();
      this.say(`${item.name} stayed at position ${from + 1} of ${this.active.length}.`);
      if (focusHandle) this.handleFor(item.id)?.focus();
      return;
    }
    await this.run(async () => {
      await moveItemTo(this.def.key, item.id, to);
      return this.moveMessage(item, to);
    }, () => { if (focusHandle) this.handleFor(item.id)?.focus(); });
  }

  cancelDrag({ focus = false } = {}) {
    if (!this.drag) return;
    const { id, from, name } = this.drag;
    this.drag.cleanup?.();
    this.drag = null;
    this.ul.classList.remove('is-reordering');
    this.render();
    this.say(`Move cancelled. ${name} is back at position ${from + 1} of ${this.active.length}.`);
    if (focus) this.handleFor(id)?.focus();
  }

  /** Keyboard: Space picks up / drops, arrows move (Home/End to the ends), Escape cancels. */
  keyDrag(e, item, handle) {
    const n = this.active.length;
    if (!this.drag) {
      if (e.key === ' ') {
        e.preventDefault();
        const from = this.active.findIndex((i) => i.id === item.id);
        this.drag = { id: item.id, name: item.name, mode: 'key', from, to: from };
        this.ul.classList.add('is-reordering');
        this.liFor(item.id).classList.add('is-lifted');
        handle.setAttribute('aria-pressed', 'true');
        this.say(`${item.name} picked up, position ${from + 1} of ${n}. Use the arrow keys to move, Space to drop, Escape to cancel.`);
      }
      return;
    }
    if (this.drag.mode !== 'key' || this.drag.id !== item.id) return;
    if (e.key === ' ') { e.preventDefault(); handle.removeAttribute('aria-pressed'); this.finishDrag(item, true); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.cancelDrag({ focus: true }); return; }
    if (e.key === 'Tab') { this.cancelDrag(); return; }
    const target = { ArrowUp: this.drag.to - 1, ArrowDown: this.drag.to + 1, Home: 0, End: n - 1 }[e.key];
    if (target == null) return;
    e.preventDefault();
    const to = Math.max(0, Math.min(n - 1, target));
    if (to === this.drag.to) return;
    // Move the row in the page (saved on drop); keep focus on the handle.
    const li = this.liFor(item.id);
    const others = this.lis().filter((x) => x !== li);
    this.drag.moving = true;
    this.ul.insertBefore(li, others[to] || null);
    handle.focus();
    this.drag.moving = false;
    this.drag.to = to;
    handle.setAttribute('aria-label', `Reorder ${item.name}, position ${to + 1} of ${n}`);
    li.scrollIntoView({ block: 'nearest' });
    this.say(`${item.name}, position ${to + 1} of ${n}.`);
  }

  /** Pointer (touch, mouse, pen): only the handle starts a drag; the row lifts and a line shows where it lands. */
  pointerStart(e, item, handle) {
    if (e.button !== 0 || this.drag) return;
    e.preventDefault();
    const li = this.liFor(item.id);
    const from = this.active.findIndex((i) => i.id === item.id);
    const startY = e.clientY + window.scrollY;
    // The other rows, measured once (page coordinates, before anything shifts).
    let others = [], gap = 0, centre = 0;
    const measure = () => {
      const r = li.getBoundingClientRect();
      gap = r.height;
      centre = r.top + r.height / 2 + window.scrollY;
      others = this.lis().filter((x) => x !== li).map((el) => { const b = el.getBoundingClientRect(); return { el, mid: b.top + b.height / 2 + window.scrollY }; });
    };
    let pointerY = e.clientY, raf = 0, started = false;
    this.drag = { id: item.id, name: item.name, mode: 'pointer', from, to: from };
    try { handle.setPointerCapture(e.pointerId); } catch { /* not capturable (e.g. already released); events still reach the handle */ }

    const update = () => {
      const pageY = pointerY + window.scrollY;
      const dy = pageY - startY;
      if (!started && Math.abs(dy) < 4) return;
      if (!started) {
        started = true;
        li.classList.add('is-lifted', 'is-dragging');
        measure();
        this.ul.classList.add('is-reordering');
        navigator.vibrate?.(8);
      }
      li.style.transform = `translateY(${dy}px)`;
      // Where it lands: the first row whose middle is below the dragged row's middle.
      let to = others.findIndex((o) => centre + dy < o.mid);
      if (to < 0) to = others.length;
      // Rows between the old and new place slide over to open a gap there.
      others.forEach((o, k) => {
        const shift = to <= k && k < from ? gap : from <= k && k < to ? -gap : 0;
        o.el.style.transform = shift ? `translateY(${shift}px)` : '';
      });
      if (to !== this.drag.to) navigator.vibrate?.(5);
      this.drag.to = to;
    };
    // Scroll the page gently when the row is held near the top or bottom edge: only after a short pause there,
    // starting slow and speeding up the closer the finger is to the edge. Speed is per second, not per frame,
    // so 120 Hz screens don't scroll twice as fast.
    let edgeSince = 0, last = 0;
    const tick = (now) => {
      const dt = last ? Math.min(50, now - last) / 1000 : 0;
      last = now;
      const limit = visibleBottom();
      const depth = pointerY < EDGE ? (EDGE - pointerY) / EDGE : pointerY > limit - EDGE ? -(pointerY - (limit - EDGE)) / EDGE : 0;
      if (!started || !depth) edgeSince = 0;
      else if (!edgeSince) edgeSince = now;
      else if (now - edgeSince > EDGE_DELAY) {
        const t = Math.min(1, Math.abs(depth));
        const speed = SCROLL_MIN + (SCROLL_MAX - SCROLL_MIN) * t * t; // px per second
        carry += speed * dt * (depth > 0 ? -1 : 1);
        const px = Math.trunc(carry);
        if (px) { carry -= px; window.scrollBy(0, px); update(); }
      }
      raf = requestAnimationFrame(tick);
    };
    let carry = 0;
    raf = requestAnimationFrame(tick);
    const move = (ev) => { pointerY = ev.clientY; update(); };
    const cleanup = () => {
      cancelAnimationFrame(raf);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', cancel);
      for (const o of others) o.el.style.transform = '';
      li.style.transform = '';
      li.classList.remove('is-lifted', 'is-dragging');
    };
    const up = () => {
      cleanup();
      if (!started) { this.drag = null; this.ul.classList.remove('is-reordering'); return; } // a tap, not a drag
      this.finishDrag(item, false);
    };
    const cancel = () => { this.drag.cleanup = null; cleanup(); this.cancelDrag(); };
    this.drag.cleanup = cleanup;
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', cancel);
  }

  archive(item) {
    const active = this.active;
    const idx = active.findIndex((i) => i.id === item.id);
    const next = active[idx + 1] || active[idx - 1];
    return this.run(async () => {
      await archiveItem(this.def.key, item.id);
      return item.library
        ? `Turned off "${item.name}". You can turn it back on in the Symptom library.`
        : `Archived "${item.name}". You can restore it from Archived below.`;
    }, () => (next ? this.focusRow(next.id) : this.addInput.focus()));
  }

  restore(item) {
    return this.run(async () => {
      await restoreItem(this.def.key, item.id);
      return `Restored "${item.name}".`;
    }, () => this.focusRow(item.id));
  }
}

/* ---------- Symptom library ---------- */
class LibraryCard {
  constructor(onChange) {
    this.onChange = onChange;
    this.buttons = new Map();
    this.counts = new Map(); // group title -> count <span> in its summary
    this.status = h('p', { class: 'editlist-status small', role: 'status' });

    // Each group is a <details>, closed by default; the summary shows how many are on.
    const groups = LIBRARY.map((group) => {
      const chips = group.items.map((item) => {
        const btn = h('button', {
          class: 'toggle-chip', type: 'button', 'aria-pressed': 'false', 'data-key': item.key,
          onclick: () => this.toggle(group, item, btn),
        }, h('span', { class: 'toggle-chip-icon' }, plus()), h('span', { text: item.name }));
        this.buttons.set(item.key, btn);
        return btn;
      });
      const listTitle = LISTS.find((l) => l.key === group.list).title;
      const count = h('span', { class: 'library-group-count' });
      this.counts.set(group.title, count);
      return h('details', { class: 'library-group' },
        h('summary', {},
          h('span', { class: 'library-group-title', text: group.title }),
          count),
        h('div', { class: 'library-group-body' },
          group.list !== 'body' ? h('p', { class: 'small muted library-group-note', text: `These join your ${listTitle} list.` }) : null,
          h('div', { class: 'toggle-chips' }, chips)));
    });

    this.el = h('section', { class: 'card', 'aria-labelledby': 'library-title' },
      h('h2', { class: 'card-title', id: 'library-title', text: 'Symptom library' }),
      h('p', { class: 'muted', text: 'More symptoms you can track. Open a group, then tap a symptom to turn it on and it joins Body symptoms on your Today screen. Tap again to turn it off; anything you\'ve recorded is kept.' }),
      groups,
      this.status);
  }

  async load() {
    const on = await getLibraryOn();
    for (const [key, btn] of this.buttons) this.paint(btn, on.has(key));
  }

  paint(btn, on) {
    btn.setAttribute('aria-pressed', String(on));
    btn.querySelector('.toggle-chip-icon').replaceChildren(on ? check() : plus());
    this.updateCounts();
  }

  /** "· 2 on" next to each group title; empty when none are on. */
  updateCounts() {
    for (const group of LIBRARY) {
      const n = group.items.filter((i) => this.buttons.get(i.key)?.getAttribute('aria-pressed') === 'true').length;
      this.counts.get(group.title).textContent = n ? `${n} on` : '';
    }
  }

  async toggle(group, item, btn) {
    const turnOn = btn.getAttribute('aria-pressed') !== 'true';
    this.paint(btn, turnOn); // instant feedback; reverted below if saving fails
    const listTitle = LISTS.find((l) => l.key === group.list).title;
    try {
      await setLibraryItem(item.key, turnOn);
      this.status.classList.remove('is-error');
      this.status.textContent = turnOn
        ? `Added "${item.name}" to ${listTitle}.`
        : `Turned off "${item.name}". Anything you've recorded is kept.`;
      this.onChange?.(group.list);
    } catch (err) {
      console.error(err);
      this.paint(btn, !turnOn);
      this.status.classList.add('is-error');
      this.status.textContent = `Couldn't save "${item.name}". Please try again.`;
    }
  }
}

/* ---------- Bleeding switches ---------- */
class BleedingCard {
  constructor() {
    this.inputs = {};
    this.status = h('p', { class: 'editlist-status small', role: 'status' });
    const rows = BLEEDING_FIELDS.map((f) => {
      const input = h('input', {
        type: 'checkbox', role: 'switch', id: `bleeding-${f.key}`,
        onchange: () => this.save(f, input),
      });
      this.inputs[f.key] = input;
      return h('label', { class: 'switch-row', for: input.id },
        input,
        h('span', { class: 'switch-text' }, h('span', { text: f.label }), h('span', { class: 'small muted', text: f.hint })),
        h('span', { class: 'switch-track', 'aria-hidden': 'true' }));
    });
    this.el = h('section', { class: 'card', 'aria-labelledby': 'bleeding-title' },
      h('h2', { class: 'card-title', id: 'bleeding-title', text: 'Bleeding details' }),
      h('p', { class: 'muted', text: 'Extra questions on days you record bleeding. Turn on only what is useful to you.' }),
      h('div', {}, rows),
      this.status);
  }

  async load() {
    const values = await getBleedingFields();
    for (const [key, on] of Object.entries(values)) this.inputs[key].checked = on;
  }

  async save(field, input) {
    try {
      await setBleedingField(field.key, input.checked);
      this.status.textContent = '';
      this.status.classList.remove('is-error');
    } catch (err) {
      console.error(err);
      input.checked = !input.checked;
      this.status.textContent = `Couldn't save "${field.label}". Please try again.`;
      this.status.classList.add('is-error');
    }
  }
}

/* ---------- Screen ---------- */
let cards = null;

/** Builds the Settings cards on first visit, then refreshes their data on every visit. */
export async function showSettings() {
  if (!cards) {
    let library = null;
    let listCards = [];
    const libraryLists = new Set(LIBRARY.map((g) => g.list));
    // Keep the library and its target lists in step when either changes.
    const onListChange = (key) => { if (libraryLists.has(key)) library.load(); dataChanged(); };
    const onLibraryChange = (key) => { listCards.find((c) => c.def.key === key)?.load(); dataChanged(); };

    listCards = LISTS.map((def) => new ListCard(def, onListChange));
    library = new LibraryCard(onLibraryChange);
    const bleeding = new BleedingCard();
    document.getElementById('settings-lists')
      .append(...listCards.filter((c) => c.def.key !== 'tags').map((c) => c.el));
    document.getElementById('settings-library').append(library.el);
    document.getElementById('settings-tags')
      .append(listCards.find((c) => c.def.key === 'tags').el);
    document.getElementById('settings-bleeding').append(bleeding.el);
    cards = [...listCards, library, bleeding];
  }
  await Promise.all(cards.map((c) => c.load()));
}
