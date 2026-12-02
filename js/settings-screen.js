/* PlumAge — Settings screen: editable lists, tags and bleeding-field switches. */
import {
  LISTS, BLEEDING_FIELDS, MAX_NAME_LENGTH, ConfigError,
  getList, addItem, renameItem, moveItem, archiveItem, restoreItem,
  getBleedingFields, setBleedingField, cleanName,
} from './config.js';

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
const arrowUp = () => icon('<path d="M12 19V5"/><path d="M6 11l6-6 6 6"/>');
const arrowDown = () => icon('<path d="M12 5v14"/><path d="M6 13l6 6 6-6"/>');

const withArticle = (noun) => `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`;

/* ---------- One editable list ---------- */
class ListCard {
  constructor(def) {
    this.def = def;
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
    this.archivedSummary = h('summary');
    this.archivedList = h('ul', { class: 'list' });
    this.archived = h('details', { class: 'editlist-archived', hidden: true }, this.archivedSummary, this.archivedList);

    this.el = h('section', { class: 'card editlist', 'aria-labelledby': `${base}-title` },
      h('h2', { class: 'card-title', id: `${base}-title`, text: def.title }),
      h('p', { class: 'muted', text: def.hint }),
      this.ul, this.empty, addForm, this.status, this.archived);
  }

  async load() {
    this.items = await getList(this.def.key);
    this.render();
  }

  get active() { return this.items.filter((i) => !i.archived); }

  render() {
    const active = this.active;
    const archived = this.items.filter((i) => i.archived);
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
    h('div', { class: 'editlist-actions' },
      h('button', {
        class: 'btn btn-secondary', type: 'button', 'data-act': 'up', disabled: idx === 0,
        onclick: () => this.move(item, -1),
      }, arrowUp(), 'Move up'),
      h('button', {
        class: 'btn btn-secondary', type: 'button', 'data-act': 'down', disabled: idx === count - 1,
        onclick: () => this.move(item, 1),
      }, arrowDown(), 'Move down'),
      h('button', {
        class: 'btn btn-quiet', type: 'button', 'data-act': 'archive',
        onclick: () => this.archive(item),
      }, 'Archive')));

    return h('li', { class: open ? 'editlist-item is-open' : 'editlist-item' }, row, panel);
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

  move(item, direction) {
    const act = direction < 0 ? 'up' : 'down';
    return this.run(async () => {
      await moveItem(this.def.key, item.id, direction);
      const pos = this.active.findIndex((i) => i.id === item.id) + direction + 1;
      return `Moved "${item.name}" ${act}: now ${pos} of ${this.active.length}.`;
    }, () => {
      const li = this.rowFor(item.id)?.parentElement;
      if (!li) return;
      const btn = li.querySelector(`[data-act="${act}"]`);
      (btn.disabled ? li.querySelector(`[data-act="${act === 'up' ? 'down' : 'up'}"]`) : btn).focus();
    });
  }

  archive(item) {
    const active = this.active;
    const idx = active.findIndex((i) => i.id === item.id);
    const next = active[idx + 1] || active[idx - 1];
    return this.run(async () => {
      await archiveItem(this.def.key, item.id);
      return `Archived "${item.name}". You can restore it from Archived below.`;
    }, () => (next ? this.focusRow(next.id) : this.addInput.focus()));
  }

  restore(item) {
    return this.run(async () => {
      await restoreItem(this.def.key, item.id);
      return `Restored "${item.name}".`;
    }, () => this.focusRow(item.id));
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
    const listCards = LISTS.map((def) => new ListCard(def));
    const bleeding = new BleedingCard();
    document.getElementById('settings-lists')
      .append(...listCards.filter((c) => c.def.key !== 'tags').map((c) => c.el));
    document.getElementById('settings-tags')
      .append(listCards.find((c) => c.def.key === 'tags').el);
    document.getElementById('settings-bleeding').append(bleeding.el);
    cards = [...listCards, bleeding];
  }
  await Promise.all(cards.map((c) => c.load()));
}
