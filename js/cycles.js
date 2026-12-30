/**
 * PlumAge — cycle logic. Pure functions, no storage; written for very irregular perimenopause cycles.
 *
 * - A cycle START is detected automatically on the first day of light-or-heavier bleeding (light, medium,
 *   heavy) when neither of the 2 days before had light-or-heavier bleeding. Spotting never starts a cycle,
 *   and spotting or unknown days don't break the 2-day gap (spotting often leads into a period).
 * - A manual override on the day wins: entry.cycleStart === true ("Mark as period start") or false
 *   ("Not a new cycle"). Store an override only when it differs from auto-detection (see overrideFor).
 * - Two starts less than MIN_START_GAP days apart are one cycle, keeping the earlier, unless BOTH were
 *   marked by hand. (Auto-detection only looks at bleeding, so a hand-marked start on a spotting day used
 *   to be followed by a second, automatic start when the flow began the next day.) A hand-marked pair is
 *   kept, and listed in `closeStarts` until the person answers (entry.cycleStartConfirmed).
 * - A cycle runs from one start to the day before the next; its length is the days between the starts.
 *   The current (open) cycle has no length yet.
 * - Lengths depend only on the starts. A day with no entry counts as no bleeding here, nothing more.
 * - Deliberately absent: predictions, "late"/"overdue", averages, and any judgement of a cycle as abnormal.
 */

export const START_GAP_DAYS = 2;
export const HISTORY_COUNT = 6;
export const MIN_START_GAP = 7;      // starts closer than this are one cycle, unless both were marked by hand
export const SHORT_CYCLE_DAYS = 18;  // completed cycles under this get a "Review" link; never changed automatically

/** Light-or-heavier bleeding: the only kind that can start a cycle. */
export const isFlow = (bleeding) => bleeding === 'light' || bleeding === 'medium' || bleeding === 'heavy';

/* Day arithmetic on "YYYY-MM-DD" keys, in whole days (UTC maths, so DST never shifts a day). */
export function dayNumber(key) {
  const [y, m, d] = key.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}
export function keyFromDayNumber(n) {
  const dt = new Date(n * 86400000);
  const pad = (x) => String(x).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}
export const addDays = (key, n) => keyFromDayNumber(dayNumber(key) + n);
export const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);

/**
 * Would `date` be detected as a start, given its own bleeding and the bleeding on the 2 days before?
 * `bleedingOn(key)` returns that day's bleeding value (or undefined if unknown).
 */
export function isAutoStart(date, bleedingOn) {
  if (!isFlow(bleedingOn(date))) return false;
  for (let k = 1; k <= START_GAP_DAYS; k++) if (isFlow(bleedingOn(addDays(date, -k)))) return false;
  return true;
}

/** The value to store in entry.cycleStart when the person wants `wanted` (true/false): undefined = follow auto. */
export function overrideFor(wanted, auto) {
  return wanted === auto ? undefined : wanted;
}

/**
 * All cycle starts, oldest first: [{ date, source: 'auto' | 'manual' }].
 * `entries`: any order, each { date, bleeding?, cycleStart? }.
 */
export function findStarts(entries) {
  const byDate = new Map(entries.map((e) => [e.date, e]));
  const bleedingOn = (k) => byDate.get(k)?.bleeding;
  const starts = [];
  const add = (date, source) => {
    const prev = starts.at(-1);
    const close = prev && daysBetween(prev.date, date) < MIN_START_GAP;
    if (close && !(prev.source === 'manual' && source === 'manual')) return; // same cycle: keep the earlier start
    starts.push({ date, source });
  };
  for (const e of [...entries].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    if (e.cycleStart === true) add(e.date, 'manual');
    else if (e.cycleStart !== false && isAutoStart(e.date, bleedingOn)) add(e.date, 'auto');
  }
  return starts;
}

/** Median of a list of numbers (middle value; for an even count, halfway between the two middle ones). */
export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Everything the Calendar summary needs.
 * Returns {
 *   starts,                       // [{ date, source }]
 *   cycles,                       // completed cycles, oldest first: [{ start, end, length }]
 *   current,                      // { start, daysSince, cycleDay } or null
 *   recent,                       // the last HISTORY_COUNT completed cycles
 *   stats,                        // { min, max, median } of `recent` lengths, or null
 *   closeStarts,                  // hand-marked starts under MIN_START_GAP apart, not yet confirmed: [{ first, second, days }]
 * }
 */
export function summarizeCycles(entries, today) {
  const starts = findStarts(entries).filter((s) => s.date <= today);
  const confirmed = new Map(entries.map((e) => [e.date, e.cycleStartConfirmed]));
  const cycles = [];
  const closeStarts = [];
  for (let i = 0; i + 1 < starts.length; i++) {
    const start = starts[i].date;
    const end = addDays(starts[i + 1].date, -1);
    const length = daysBetween(start, starts[i + 1].date);
    cycles.push({ start, end, length });
    const second = starts[i + 1].date;
    if (length < MIN_START_GAP && confirmed.get(second) !== start) closeStarts.push({ first: start, second, days: length });
  }
  const last = starts.at(-1);
  const current = last ? { start: last.date, daysSince: daysBetween(last.date, today), cycleDay: daysBetween(last.date, today) + 1 } : null;
  const recent = cycles.slice(-HISTORY_COUNT);
  const lengths = recent.map((c) => c.length);
  const stats = lengths.length ? { min: Math.min(...lengths), max: Math.max(...lengths), median: median(lengths) } : null;
  return { starts, cycles, current, recent, stats, closeStarts };
}
