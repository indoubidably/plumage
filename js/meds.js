/**
 * PlumAge — medication and supplement schedules (pure; no storage, no DOM).
 *
 * A meds list item: { id, name, archived, dose?, schedule, days?, times? }
 *   schedule  'daily' | 'days' | 'asNeeded'
 *   days      for 'days': weekday keys in week order, e.g. ['mon', 'wed', 'fri'] (at least one)
 *   times     for 'daily' and 'days': ['am'], ['pm'] or ['am', 'pm'] (at least one)
 *   dose      optional free text, e.g. "200 mg"
 * Items saved before schedules existed (no `schedule`) count as Daily, AM (config update v6 writes that in).
 *
 * A day's entry stores what was logged in `meds`, one token per dose, in list order:
 *   "<id>@am", "<id>@pm" for scheduled doses, and "<id>" for an as-needed one (no time).
 * Unchecked only means "not logged": nothing here, or anywhere, calls a dose missed.
 */

export const WEEK = Object.freeze([
  { key: 'mon', short: 'Mon', long: 'Monday' },
  { key: 'tue', short: 'Tue', long: 'Tuesday' },
  { key: 'wed', short: 'Wed', long: 'Wednesday' },
  { key: 'thu', short: 'Thu', long: 'Thursday' },
  { key: 'fri', short: 'Fri', long: 'Friday' },
  { key: 'sat', short: 'Sat', long: 'Saturday' },
  { key: 'sun', short: 'Sun', long: 'Sunday' },
]);
const DAY_KEYS = WEEK.map((d) => d.key);

export const SCHEDULES = Object.freeze([
  { key: 'daily', label: 'Daily' },
  { key: 'days', label: 'Set days' },
  { key: 'asNeeded', label: 'As needed' },
]);

export const TIMES = Object.freeze([
  { key: 'am', label: 'AM', long: 'morning' },
  { key: 'pm', label: 'PM', long: 'evening' },
]);
const TIME_KEYS = TIMES.map((t) => t.key);

export const MAX_DOSE_LENGTH = 40;
export const DEFAULT_SCHEDULE = Object.freeze({ schedule: 'daily', times: ['am'] });

const inOrder = (values, order) => order.filter((k) => Array.isArray(values) && values.includes(k));

/** The schedule as stored, with anything missing or invalid filled from the default (Daily, AM). */
export function scheduleOf(item) {
  const schedule = SCHEDULES.some((s) => s.key === item?.schedule) ? item.schedule : DEFAULT_SCHEDULE.schedule;
  if (schedule === 'asNeeded') return { schedule, days: [], times: [] };
  const times = inOrder(item?.times, TIME_KEYS);
  const days = schedule === 'days' ? inOrder(item?.days, DAY_KEYS) : [];
  return {
    schedule: schedule === 'days' && !days.length ? 'daily' : schedule,
    days,
    times: times.length ? times : [...DEFAULT_SCHEDULE.times],
  };
}

/** Pure: the item with its schedule fields written out (used by the v6 update and old backups). */
export function withSchedule(item) {
  const { schedule, days, times } = scheduleOf(item);
  const out = { ...item, schedule };
  delete out.days;
  delete out.times;
  if (schedule === 'days') out.days = days;
  if (schedule !== 'asNeeded') out.times = times;
  return out;
}

const timesText = (times) => times.map((t) => TIMES.find((x) => x.key === t).label).join(' and ');

/** "PM", "AM and PM", "Mon, Wed, Fri · AM and PM", "As needed". */
export function scheduleText(item) {
  const { schedule, days, times } = scheduleOf(item);
  if (schedule === 'asNeeded') return 'As needed';
  if (schedule === 'daily') return timesText(times);
  return `${days.map((d) => WEEK.find((w) => w.key === d).short).join(', ')} · ${timesText(times)}`;
}

/** The same, for screen readers and the summary: "Monday, Wednesday and Friday, AM and PM". */
export function scheduleLong(item) {
  const { schedule, days, times } = scheduleOf(item);
  if (schedule === 'asNeeded') return 'As needed';
  if (schedule === 'daily') return `Daily, ${timesText(times)}`;
  const names = days.map((d) => WEEK.find((w) => w.key === d).long);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return `${list}, ${timesText(times)}`;
}

/**
 * The line under an item's name in Settings: "200 mg · Mon, Wed · PM" (dose first, when there is one).
 * As-needed items sit under an "As needed" heading already, so they show only their dose (or nothing).
 */
export function itemSummary(item) {
  const when = scheduleOf(item).schedule === 'asNeeded' ? '' : scheduleText(item);
  return [item.dose?.trim(), when].filter(Boolean).join(' · ');
}

/** 'mon' … 'sun' for a "YYYY-MM-DD" key (local calendar day). */
export function weekdayOf(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return DAY_KEYS[(new Date(y, m - 1, d).getDay() + 6) % 7];
}

/** Times this item is scheduled on that date: [], ['am'], ['pm'] or ['am', 'pm']. As needed: []. */
export function scheduledTimes(item, dateKey) {
  const { schedule, days, times } = scheduleOf(item);
  if (schedule === 'asNeeded') return [];
  if (schedule === 'days' && !days.includes(weekdayOf(dateKey))) return [];
  return times;
}

export const medToken = (id, time) => (time ? `${id}@${time}` : id);
export function parseMedToken(token) {
  const s = String(token);
  const at = s.lastIndexOf('@');
  const time = at > 0 ? s.slice(at + 1) : '';
  return TIME_KEYS.includes(time) ? { id: s.slice(0, at), time } : { id: s, time: '' };
}

/** Sorts tokens into list order, then AM, PM, untimed; drops duplicates. */
export function orderTokens(tokens, items) {
  const order = new Map(items.map((i, k) => [i.id, k]));
  const rank = { am: 0, pm: 1, '': 2 };
  return [...new Set(tokens)].map(parseMedToken)
    .sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9) || rank[a.time] - rank[b.time])
    .map((t) => medToken(t.id, t.time));
}

/**
 * Pure: logs from before AM/PM existed (a bare id meant "taken that day") become AM doses for items that are
 * scheduled; as-needed items keep the bare id. Used by config update v6 and when importing older backups.
 */
export function upgradeMedTokens(tokens, items) {
  if (!Array.isArray(tokens)) return tokens;
  const byId = new Map(items.map((i) => [i.id, i]));
  return orderTokens(tokens.map((t) => {
    const { id, time } = parseMedToken(t);
    if (time) return t;
    const item = byId.get(id);
    return item && scheduleOf(item).schedule === 'asNeeded' ? id : medToken(id, 'am');
  }), items);
}
