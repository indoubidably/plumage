/**
 * PlumAge — cycle logic. Pure functions, no storage; written for very irregular perimenopause cycles.
 *
 * - A cycle START is detected automatically on the first day of light-or-heavier bleeding (light, medium,
 *   heavy) when neither of the 2 days before had light-or-heavier bleeding. Spotting never starts a cycle,
 *   and spotting or unknown days don't break the 2-day gap (spotting often leads into a period).
 * - A manual override on the day wins: entry.cycleStart === true ("Mark as period start") or false
 *   ("Not a new cycle"). Store an override only when it differs from auto-detection (see overrideFor).
 * - A cycle runs from one start to the day before the next; its length is the days between the starts.
 *   The current (open) cycle has no length yet.
 * - A cycle is UNCERTAIN when any day in it has no entry (unknown is not none).
 * - Deliberately absent: predictions, "late"/"overdue", averages, and any judgement of a cycle as abnormal.
 */

export const START_GAP_DAYS = 2;
export const HISTORY_COUNT = 6;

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
  for (const e of [...entries].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    if (e.cycleStart === true) starts.push({ date: e.date, source: 'manual' });
    else if (e.cycleStart !== false && isAutoStart(e.date, bleedingOn)) starts.push({ date: e.date, source: 'auto' });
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
 *   cycles,                       // completed cycles, oldest first: [{ start, end, length, unknownDays, uncertain }]
 *   current,                      // { start, daysSince, cycleDay } or null
 *   recent,                       // the last HISTORY_COUNT completed cycles
 *   stats,                        // { min, max, median } of `recent` lengths, or null
 * }
 */
export function summarizeCycles(entries, today) {
  const starts = findStarts(entries).filter((s) => s.date <= today);
  const known = new Set(entries.map((e) => e.date));
  const cycles = [];
  for (let i = 0; i + 1 < starts.length; i++) {
    const start = starts[i].date;
    const end = addDays(starts[i + 1].date, -1);
    const length = daysBetween(start, starts[i + 1].date);
    let unknownDays = 0;
    for (let d = 0; d < length; d++) if (!known.has(addDays(start, d))) unknownDays++;
    cycles.push({ start, end, length, unknownDays, uncertain: unknownDays > 0 });
  }
  const last = starts.at(-1);
  const current = last ? { start: last.date, daysSince: daysBetween(last.date, today), cycleDay: daysBetween(last.date, today) + 1 } : null;
  const recent = cycles.slice(-HISTORY_COUNT);
  const lengths = recent.map((c) => c.length);
  const stats = lengths.length ? { min: Math.min(...lengths), max: Math.max(...lengths), median: median(lengths) } : null;
  return { starts, cycles, current, recent, stats };
}
