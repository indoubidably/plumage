/*
 * PlumAge — Cycle history helpers shared by Calendar and Trends:
 *  - closeStartPrompts(): "These starts are only N days apart…" for two starts the person marked themselves
 *    less than MIN_START_GAP days apart. "Yes" remembers the answer on the second day
 *    (entry.cycleStartConfirmed = the earlier start's date); "No, merge them" removes the second start only.
 *  - reviewLink(): opens a short cycle's start day in Today, where "Not a new cycle" can merge it.
 * Nothing here changes a cycle without a tap, and nothing but the period-start mark is ever changed.
 */
import { getEntries, saveEntry, deleteEntry } from './db.js';
import { isAutoStart, overrideFor, addDays, SHORT_CYCLE_DAYS } from './cycles.js';
import { isEmptyEntry } from './entry.js';

const fmtDay = (k) => {
  const [y, m, d] = k.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
};
function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

/** "Yes": both starts are real; don't ask about this pair again. */
export const confirmStart = (pair) => saveEntry(pair.second, { cycleStartConfirmed: pair.first });

/** "No, merge them": the second day stops being a start. Everything else logged that day stays. */
export async function mergeStart(pair) {
  const near = await getEntries(addDays(pair.second, -2), pair.second);
  const byDate = new Map(near.map((e) => [e.date, e]));
  const auto = isAutoStart(pair.second, (k) => byDate.get(k)?.bleeding);
  const cycleStart = overrideFor(false, auto);
  const next = { ...byDate.get(pair.second), cycleStart };
  if (isEmptyEntry(next)) await deleteEntry(pair.second); // the mark was all there was
  else await saveEntry(pair.second, { cycleStart, cycleStartConfirmed: undefined });
}

/**
 * One small prompt per unanswered pair (`summary.closeStarts`), newest first.
 * `onDone(message)` runs after the answer is saved: reload, move focus, announce the message.
 */
export function closeStartPrompts(pairs, onDone) {
  return [...pairs].reverse().map((pair) => {
    const box = el('div', 'cycle-prompt');
    box.setAttribute('role', 'group');
    const dates = `${fmtDay(pair.first)} and ${fmtDay(pair.second)}`;
    box.setAttribute('aria-label', `Period starts on ${dates}`);
    const status = el('p', 'small cycle-prompt-status');
    status.setAttribute('role', 'status');
    const actions = el('div', 'cycle-prompt-actions');
    const button = (label, action, message) => {
      const btn = el('button', 'btn btn-secondary', label);
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        const all = [...actions.children];
        all.forEach((b) => { b.disabled = true; });
        try {
          await action(pair);
        } catch (err) {
          console.error('PlumAge: could not save the answer', err);
          all.forEach((b) => { b.disabled = false; });
          status.textContent = "Couldn't save. Please try again.";
          return;
        }
        await onDone(message);
      });
      return btn;
    };
    actions.append(
      button('Yes', confirmStart, 'Saved. Both period starts are kept.'),
      button('No, merge them', mergeStart, `Merged into the cycle that started ${fmtDay(pair.first)}.`),
    );
    box.append(
      el('p', 'cycle-prompt-dates', dates),
      el('p', 'cycle-prompt-text', `These starts are only ${pair.days} ${pair.days === 1 ? 'day' : 'days'} apart. Was the second one a new period?`),
      actions, status,
    );
    return box;
  });
}

/** A small "Review" link for a completed cycle under SHORT_CYCLE_DAYS days, or null. */
export function reviewLink(cycle) {
  if (cycle.length == null || cycle.length >= SHORT_CYCLE_DAYS) return null;
  const a = el('a', 'cycle-review', 'Review');
  a.href = `#today/${cycle.start}`;
  a.setAttribute('aria-label', `Review the cycle that started ${fmtDay(cycle.start)}`);
  return a;
}
