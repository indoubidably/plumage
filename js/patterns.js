/*
 * PlumAge — Cycle patterns (pure; no storage, no DOM).
 *
 * Looks across the last few FULL cycles for symptoms that are reliably higher (or lower) in one part of
 * the cycle than in the rest of it:
 *   - 'before': the WINDOW days just before a period starts (the last days of a cycle);
 *   - 'after':  the first WINDOW days after a period starts (cycle days 1..WINDOW).
 * For each cycle with enough ratings, the window's typical level (median) is compared with the rest of
 * that cycle's. A difference of a whole level or more counts as "seen" in that cycle.
 *   Possible pattern: seen in 2+ cycles and in at least 60% of the cycles that could be checked.
 *   Strong pattern:   seen in 3+ cycles, in at least 75%, and never the other way round.
 * Unknown is not none: unrated days are left out, never counted as 1. Medians only, never averages.
 * These describe the person's own entries; they are not predictions and never a diagnosis.
 */
import { isRating } from './entry.js';
import { addDays, median } from './cycles.js';

export const WINDOW = 5;            // days before / after a period start
export const PATTERN_CYCLES = 6;    // look at the last N full cycles
export const MIN_CYCLES = 2;        // "at least two full cycles"
export const HEAT_DAYS = 14;        // columns in the by-cycle-day heatmap
const MIN_WINDOW_RATED = 2;
const MIN_REST_RATED = 3;

export const MODES = Object.freeze([
  { id: 'before', label: 'Days before period' },
  { id: 'after', label: 'Days after period starts' },
]);

const windowPhrase = (mode) => (mode === 'before'
  ? `in the ${WINDOW} days before your period starts`
  : `in the first ${WINDOW} days after your period starts`);

/** Dates of one cycle split into the window and the rest. Cycles too short to have a "rest" are skipped. */
function split(cycle, mode) {
  if (cycle.length < WINDOW * 2) return null;
  const all = Array.from({ length: cycle.length }, (_, i) => addDays(cycle.start, i));
  return mode === 'after'
    ? { win: all.slice(0, WINDOW), rest: all.slice(WINDOW) }
    : { win: all.slice(-WINDOW), rest: all.slice(0, -WINDOW) };
}

const ratingsOn = (byDate, id, dates) => dates.map((d) => byDate.get(d)?.ratings?.[id]).filter(isRating);

/**
 * One item, one mode: { checked, higher, lower, diffs } across `cycles`, or null when fewer than
 * MIN_CYCLES cycles had enough ratings to compare.
 */
export function itemPattern(byDate, id, cycles, mode) {
  let checked = 0, higher = 0, lower = 0;
  const diffs = [];
  for (const c of cycles) {
    const parts = split(c, mode);
    if (!parts) continue;
    const w = ratingsOn(byDate, id, parts.win), r = ratingsOn(byDate, id, parts.rest);
    if (w.length < MIN_WINDOW_RATED || r.length < MIN_REST_RATED) continue;
    checked++;
    const diff = median(w) - median(r);
    diffs.push(diff);
    if (diff >= 1) higher++;
    else if (diff <= -1) lower++;
  }
  return checked >= MIN_CYCLES ? { checked, higher, lower, diffs } : null;
}

/** Turns counts into a pattern ({ direction, seen, checked, strength }) or null when nothing is clear. */
export function judge(counts) {
  if (!counts) return null;
  const { checked, higher, lower } = counts;
  const direction = higher >= lower ? 'higher' : 'lower';
  const seen = Math.max(higher, lower), other = Math.min(higher, lower);
  if (seen < 2 || seen / checked < 0.6) return null;
  const strength = seen >= 3 && seen / checked >= 0.75 && other === 0 ? 'strong' : 'possible';
  return { direction, seen, checked, strength };
}

/** The full cycles patterns are drawn from: the last PATTERN_CYCLES completed ones. */
export const patternCycles = (summary) => summary.cycles.slice(-PATTERN_CYCLES);

/**
 * All patterns, clearest first: [{ mode, item, direction, seen, checked, strength, text, seenText }].
 * `items`: [{ id, name }] in list order.
 */
export function findPatterns(byDate, items, cycles) {
  const out = [];
  items.forEach((item, order) => {
    for (const { id: mode } of MODES) {
      const counts = itemPattern(byDate, item.id, cycles, mode);
      const p = judge(counts);
      if (!p) continue;
      const size = median(counts.diffs.map(Math.abs));
      out.push({
        mode, item, ...p, order, size,
        text: `${item.name}: ${p.direction} ${windowPhrase(mode)} than in the rest of the cycle.`,
        short: `${item.name}, ${p.direction} ${windowPhrase(mode)}`,
        seenText: `Seen in ${p.seen} of ${p.checked} cycles.`,
      });
    }
  });
  const rank = (p) => (p.strength === 'strong' ? 1 : 0);
  return out.sort((a, b) => rank(b) - rank(a) || b.seen / b.checked - a.seen / a.checked || b.seen - a.seen
    || b.size - a.size || (a.direction === 'higher' ? -1 : 0) - (b.direction === 'higher' ? -1 : 0) || a.order - b.order);
}

/** "Your clearest pattern: …" or the waiting message, for the At a glance card. */
export function clearestSentence(patterns, cycles) {
  if (cycles.length < MIN_CYCLES) return "Patterns will appear after you've logged at least two full cycles.";
  const p = patterns[0];
  if (!p) return `No clear pattern yet in your last ${cycles.length} full cycles.`;
  return `Your clearest pattern: ${p.short} (seen in ${p.seen} of ${p.checked} cycles).`;
}

/**
 * The by-cycle-day heatmap: typical level per symptom per cycle day across `cycles`.
 * Columns: 'after' = cycle days 1..HEAT_DAYS; 'before' = HEAT_DAYS..1 days before the next start.
 * Returns { columns: [{ n, label, long }], rows: [{ item, cells: [{ value, count } | null] }] }
 * (rows only for symptoms with at least one rated cell).
 */
export function cycleDayGrid(byDate, items, cycles, mode) {
  const columns = mode === 'after'
    ? Array.from({ length: HEAT_DAYS }, (_, i) => ({ n: i + 1, label: String(i + 1), long: `cycle day ${i + 1}` }))
    : Array.from({ length: HEAT_DAYS }, (_, i) => {
      const n = HEAT_DAYS - i;
      return { n, label: `−${n}`, long: `${n} ${n === 1 ? 'day' : 'days'} before the period started` };
    });
  const dateFor = (c, n) => {
    if (n > c.length) return null;
    return mode === 'after' ? addDays(c.start, n - 1) : addDays(c.end, -(n - 1));
  };
  const rows = [];
  for (const item of items) {
    const cells = columns.map(({ n }) => {
      const vals = cycles.map((c) => dateFor(c, n)).filter(Boolean).map((d) => byDate.get(d)?.ratings?.[item.id]).filter(isRating);
      return vals.length ? { value: median(vals), count: vals.length } : null;
    });
    if (cells.some(Boolean)) rows.push({ item, cells });
  }
  return { columns, rows };
}
