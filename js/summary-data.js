/*
 * PlumAge — Doctor summary: everything the report shows, worked out once from the stored data.
 * Pure functions (no storage, no DOM): the on-screen preview and the PDF both draw from this model.
 *
 * Rules: unknown is not none (unrated days are blank, never 1); typical = median of rated days; no
 * averages, predictions or judgements of cycles.
 */
import { isRating, scaleLabel, IS_BLEEDING, SCALE } from './entry.js';
import { summarizeCycles, addDays, daysBetween, median, isFlow } from './cycles.js';
import { parseMedToken, scheduleLong } from './meds.js';

export const SUMMARY_RANGES = Object.freeze([
  { id: 'cycle1', label: 'Last cycle', cycles: 1 },
  { id: 'cycle3', label: 'Last 3 cycles', cycles: 3 },
  { id: '4w', label: 'Last 4 weeks', days: 28 },
  { id: '3m', label: '3 months', days: 91 },
  { id: '6m', label: '6 months', days: 182 },
  { id: 'custom', label: 'Custom' },
]);
export const INCLUDE = Object.freeze([
  { id: 'overview', label: 'Symptom overview', on: true },
  { id: 'charts', label: 'Charts', on: true },
  { id: 'bleeding', label: 'Bleeding and cycles', on: true },
  { id: 'cycleDay', label: 'By-cycle-day table', on: false },
  { id: 'meds', label: 'Medications', on: true },
  { id: 'notes', label: 'Notes', on: false },
]);
export const PRESENT_MIN = 2;          // "present" = rated 2 (Minimal) or higher
export const DAILY_MAX_DAYS = 49;      // up to 7 weeks by day; longer ranges show the heatmap by week, so numbers still fit
export const CYCLE_DAY_COLUMNS = 35;   // by-cycle-day tables wrap after this many days
export const MAX_CUSTOM_DAYS = 366;
/** Splits n columns into balanced parts of at most `max` (36 → 18 + 18, never 35 + 1): [[start, end), …]. */
export function balancedChunks(n, max = CYCLE_DAY_COLUMNS) {
  const parts = Math.max(1, Math.ceil(n / max));
  const size = Math.ceil(n / parts);
  return Array.from({ length: parts }, (_, i) => [i * size, Math.min(n, (i + 1) * size)]).filter(([a, b]) => a < b);
}
export const SCALE_LINE = `Ratings use a 1–6 scale: ${SCALE.map((s) => `${s.value} ${s.label}`).join(', ')}.`;

const parseKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
export const fmtDate = (k, opts = { month: 'long', day: 'numeric', year: 'numeric' }) => parseKey(k).toLocaleDateString('en-US', opts);
export const fmtShort = (k) => fmtDate(k, { month: 'short', day: 'numeric' });
export const fmtMD = (k) => `${Number(k.slice(5, 7))}/${Number(k.slice(8))}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "4 Moderate"; a half (median between two levels) reads "3.5 Mild to Moderate". */
export function levelWords(v) {
  if (v == null) return '';
  return Number.isInteger(v) ? scaleLabel(v) : `${scaleLabel(Math.floor(v))} to ${scaleLabel(Math.ceil(v))}`;
}

/**
 * The date range for a choice. Cycle choices run from the start of the Nth most recent full cycle to
 * today, so the newest days are always included. Returns { ok, from, to, days, note } or { ok: false, reason }.
 */
export function summaryRange(id, today, cycleSummary, custom) {
  const opt = SUMMARY_RANGES.find((r) => r.id === id) || SUMMARY_RANGES[2];
  if (opt.days) {
    const from = addDays(today, -(opt.days - 1));
    return { ok: true, from, to: today, days: opt.days };
  }
  if (opt.cycles) {
    const full = cycleSummary.cycles;
    if (full.length < opt.cycles) {
      const need = opt.cycles + 1;
      return { ok: false, reason: `Needs ${need} recorded period starts; ${full.length + (cycleSummary.current ? 1 : 0) === 0 ? 'none are recorded yet' : `you have ${plural(cycleSummary.starts.length, 'start')}`}.` };
    }
    const from = full.at(-opt.cycles).start;
    return {
      ok: true, from, to: today, days: daysBetween(from, today) + 1,
      note: `${opt.cycles === 1 ? 'Your last full cycle' : `Your last ${opt.cycles} full cycles`} and the current one so far.`,
    };
  }
  let { from, to } = custom || {};
  if (!from || !to) return { ok: false, reason: 'Choose a start and end date.' };
  if (from > to) return { ok: false, reason: 'The start needs to be on or before the end.' };
  if (to > today) return { ok: false, reason: "The range can't go past today." };
  const days = daysBetween(from, to) + 1;
  if (days > MAX_CUSTOM_DAYS) return { ok: false, reason: `Choose ${MAX_CUSTOM_DAYS} days or fewer.` };
  return { ok: true, from, to, days };
}

/** Groups sorted date keys into runs: [{ from, to, days }]. */
export function dateRuns(dates) {
  const runs = [];
  for (const d of dates) {
    const last = runs.at(-1);
    if (last && addDays(last.to, 1) === d) { last.to = d; last.days++; } else runs.push({ from: d, to: d, days: 1 });
  }
  return runs;
}
/** "Nov 3–8, Nov 12, Nov 20–Dec 2" */
export function runsText(runs) {
  return runs.map((r) => {
    if (r.from === r.to) return fmtShort(r.from);
    const sameMonth = r.from.slice(0, 7) === r.to.slice(0, 7);
    return `${fmtShort(r.from)}–${sameMonth ? Number(r.to.slice(8)) : fmtShort(r.to)}`;
  }).join(', ');
}

const FLOW_RANK = { spotting: 1, light: 2, medium: 3, heavy: 4 };

/**
 * Builds the report model.
 * input: { entries, lists: { body, feelings, meds, tags }, today, range: { from, to }, include: { id: bool }, profile }
 */
export function buildSummary({ entries, lists, today, range, include, profile = {} }) {
  const byDate = new Map(entries.map((e) => [e.date, e]));
  const days = [];
  for (let k = range.from; k <= range.to; k = addDays(k, 1)) days.push(k);
  const daysLogged = days.filter((d) => byDate.has(d)).length;
  const ratingOn = (d, id) => { const v = byDate.get(d)?.ratings?.[id]; return isRating(v) ? v : null; };

  // Symptoms rated at least once in the range, in list order (Body, then Feelings).
  const listed = [];
  for (const group of ['body', 'feelings']) {
    for (const item of lists[group] || []) {
      const values = days.map((d) => ratingOn(d, item.id)).filter((v) => v != null);
      if (!values.length) continue;
      listed.push({
        id: item.id, name: item.name, group, archived: !!item.archived,
        median: median(values), max: Math.max(...values), rated: values.length,
        present: values.filter((v) => v >= PRESENT_MIN).length,
      });
    }
  }
  const order = new Map(listed.map((s, i) => [s.id, i]));
  const overview = [...listed].sort((a, b) => b.median - a.median || b.max - a.max || b.present - a.present || order.get(a.id) - order.get(b.id));

  // Heatmap: daily up to DAILY_MAX_DAYS, otherwise by week (median of the week's rated days).
  const weekly = days.length > DAILY_MAX_DAYS;
  const columns = [];
  if (!weekly) days.forEach((d) => columns.push({ from: d, to: d, days: [d] }));
  else for (let i = 0; i < days.length; i += 7) columns.push({ from: days[i], to: days[Math.min(i + 6, days.length - 1)], days: days.slice(i, i + 7) });
  const heat = {
    weekly,
    columns,
    rows: listed.map((s) => ({
      id: s.id, name: s.name, archived: s.archived,
      cells: columns.map((c) => { const v = c.days.map((d) => ratingOn(d, s.id)).filter((x) => x != null); return v.length ? median(v) : null; }),
    })),
    bleeding: columns.map((c) => c.days.map((d) => byDate.get(d)?.bleeding).filter(IS_BLEEDING)
      .sort((a, b) => FLOW_RANK[b] - FLOW_RANK[a])[0] || null),
  };

  // Line chart: the top 3 by typical level.
  const top = overview.slice(0, 3).map((s) => ({
    id: s.id, name: s.name, median: s.median, max: s.max, rated: s.rated,
    maxDates: days.filter((d) => ratingOn(d, s.id) === s.max),
    points: days.map((d, i) => ({ i, v: ratingOn(d, s.id) })).filter((p) => p.v != null),
  }));

  // Bleeding and cycles
  const cyc = summarizeCycles(entries, today);
  const bleeding = days.map((d) => byDate.get(d)?.bleeding ?? null);
  const bleedingDays = bleeding.filter(IS_BLEEDING).length;
  const startsInRange = cyc.starts.filter((s) => s.date >= range.from && s.date <= range.to);
  const cycles = cyc.cycles.filter((c) => c.start >= range.from && c.start <= range.to);
  const current = cyc.current && cyc.current.start >= range.from && range.to === today ? cyc.current : null;
  // Longest stretch without period bleeding (light or heavier) inside the range.
  let gap = null, run = null;
  days.forEach((d, i) => {
    if (isFlow(bleeding[i])) { run = null; return; }
    if (!run) run = { from: d, to: d, days: 0, unknown: 0 };
    run.to = d; run.days++; if (!byDate.has(d)) run.unknown++;
    if (!gap || run.days > gap.days) gap = { ...run };
  });
  if (gap) gap.ongoing = gap.to === range.to && range.to === today;

  // By cycle day: one table per cycle that overlaps the range, columns = cycle days, wrapped every 35.
  const allStarts = cyc.starts.map((s) => s.date);
  const cycleTables = [];
  // Every cycle that overlaps the range (one that began earlier keeps its true cycle-day numbers).
  allStarts.forEach((start, i) => {
    const next = allStarts[i + 1];
    if (start > range.to || (next && next <= range.from)) return;
    const end = next ? addDays(next, -1) : today;
    const from = start < range.from ? range.from : start;
    const to = end > range.to ? range.to : end;
    if (from > to) return;
    const cdays = [];
    for (let k = from; k <= to; k = addDays(k, 1)) cdays.push({ date: k, cycleDay: daysBetween(start, k) + 1 });
    cycleTables.push({
      start, end, length: next ? daysBetween(start, next) : null, inProgress: !next, partial: start < range.from,
      days: cdays,
      bleeding: cdays.map((c) => byDate.get(c.date)?.bleeding ?? null),
      rows: listed.map((s) => ({ id: s.id, name: s.name, cells: cdays.map((c) => ratingOn(c.date, s.id)) })),
    });
  });

  // Medications: days logged in range, with AM / PM / as-needed counts. Only what was logged; nothing is "missed".
  const meds = (lists.meds || []).map((m) => {
    const timesOn = (d) => (byDate.get(d)?.meds || []).map(parseMedToken).filter((t) => t.id === m.id).map((t) => t.time);
    const logged = days.filter((d) => timesOn(d).length);
    const count = (time) => logged.filter((d) => timesOn(d).includes(time)).length;
    return {
      id: m.id, name: m.name, dose: (m.dose || '').trim(), schedule: scheduleLong(m), archived: !!m.archived,
      days: logged.length, am: count('am'), pm: count('pm'), other: count(''), runs: dateRuns(logged),
    };
  }).filter((m) => m.days);

  // Notes
  const tagName = new Map((lists.tags || []).map((t) => [t.id, t.name]));
  const notes = days.filter((d) => typeof byDate.get(d)?.note === 'string' && byDate.get(d).note.trim())
    .map((d) => ({ date: d, note: byDate.get(d).note.trim(), tags: (byDate.get(d).tags || []).map((t) => tagName.get(t)).filter(Boolean) }));

  const name = (profile.name || '').trim();
  return {
    profile: { name, dob: profile.dob || '', preparedFor: (profile.preparedFor || '').trim() },
    prepared: today,
    range: { from: range.from, to: range.to, days: days.length },
    days, daysLogged,
    include: { ...include },
    overview, heat, top,
    bleed: { values: bleeding, days: bleedingDays, starts: startsInRange, cycles, current, gap, startIndex: startsInRange.map((s) => days.indexOf(s.date)) },
    cycleTables,
    meds, notes,
  };
}

/* ---------- Sentences shared by the preview and the PDF ---------- */
export function headerLines(m) {
  const lines = [];
  if (m.profile.name) lines.push(['Name', m.profile.name]);
  if (m.profile.dob) lines.push(['Date of birth', fmtDate(m.profile.dob)]);
  if (m.profile.preparedFor) lines.push(['Prepared for', m.profile.preparedFor]);
  lines.push(['Prepared on', fmtDate(m.prepared)]);
  lines.push(['Covers', `${fmtDate(m.range.from)} to ${fmtDate(m.range.to)} (${plural(m.range.days, 'day')})`]);
  lines.push(['Days logged', `${m.daysLogged} of ${m.range.days}`]);
  return lines;
}
export const levelCell = (v) => (v == null ? '' : `${v} ${levelWords(v)}`);

export function topSentence(s, m) {
  const when = s.maxDates.length === 1 ? `on ${fmtShort(s.maxDates[0])}` : `on ${plural(s.maxDates.length, 'day')}, most recently ${fmtShort(s.maxDates.at(-1))}`;
  return `${s.name}: typically ${s.median} ${levelWords(s.median)}, highest ${s.max} ${levelWords(s.max)} ${when}; rated on ${s.rated} of ${m.range.days} days.`;
}
export function heatSentence(m) {
  if (!m.heat.rows.length) return 'Nothing was rated in this range.';
  const busiest = [...m.overview].sort((a, b) => b.present - a.present)[0];
  return `${plural(m.heat.rows.length, 'symptom')} rated over ${plural(m.range.days, 'day')}`
    + `${m.heat.weekly ? ', shown by week (each square is the typical level for that week)' : ''}. `
    + `Present most often: ${busiest.name} (${plural(busiest.present, 'day')} at 2 or higher). `
    + `Highest typical level: ${m.overview[0].name}, ${m.overview[0].median} ${levelWords(m.overview[0].median)}.`;
}
export function bleedSentences(m) {
  const b = m.bleed, out = [];
  out.push(b.days ? `Bleeding (including spotting) recorded on ${plural(b.days, 'day')}.` : 'No bleeding recorded in this range.');
  out.push(b.starts.length ? `Period starts: ${b.starts.map((s) => fmtShort(s.date) + (s.source === 'manual' ? ' (marked manually)' : '')).join(', ')}.` : 'No period start in this range.');
  if (b.gap && b.gap.days >= 2) {
    out.push(`Longest stretch without period bleeding: ${plural(b.gap.days, 'day')} (${fmtShort(b.gap.from)} to ${fmtShort(b.gap.to)}${b.gap.ongoing ? ', still going' : ''})`
      + `${b.gap.unknown ? `, including ${plural(b.gap.unknown, 'day')} with nothing recorded` : ''}.`);
  }
  return out;
}
export function cycleRows(m) {
  const rows = m.bleed.cycles.map((c) => ({
    start: fmtShort(c.start), end: fmtShort(c.end), length: `${c.length} days`,
    note: c.uncertain ? `uncertain: ${plural(c.unknownDays, 'day')} not recorded` : '',
  }));
  if (m.bleed.current) rows.push({ start: fmtShort(m.bleed.current.start), end: 'ongoing', length: `day ${m.bleed.current.cycleDay} so far`, note: '' });
  return rows;
}
export function medLine(med) { return `${plural(med.days, 'day')}: ${runsText(med.runs)}`; }
/** "AM 12 · PM 10", "AM 12", or "" when only as-needed (untimed) logs exist. */
export function medTimesText(med) {
  return [med.am ? `AM ${med.am}` : '', med.pm ? `PM ${med.pm}` : '', med.other && (med.am || med.pm) ? `untimed ${med.other}` : '']
    .filter(Boolean).join(' · ');
}
/** "Magnesium, 200 mg" for the name cell; the schedule goes on the line under it. */
export const medTitle = (med) => (med.dose ? `${med.name}, ${med.dose}` : med.name);
export function footerText(m) { return `${m.profile.name ? `${m.profile.name} · ` : ''}Prepared on ${fmtDate(m.prepared)}`; }
export const DISCLAIMER = 'Created with PlumAge, a personal tracking tool. Not a diagnosis.';

/** "PlumAge summary Alex Sample 2026-12-02.pdf" (characters files can't hold are dropped). */
export function fileName(m) {
  const name = m.profile.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();
  return `PlumAge summary ${name ? `${name} ` : ''}${m.prepared}.pdf`;
}
