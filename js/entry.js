/**
 * PlumAge — shape of a daily entry (one record per date in the `entries` store).
 *
 *   ratings          { [itemId]: 1–6 }    body symptoms + feelings, keyed by list item id (see SCALE)
 *   bleeding         'none' | 'spotting' | 'light' | 'medium' | 'heavy'
 *   bleedingDetails  { clots?: boolean, flooding?: boolean, crampPain?: 1–6 }
 *   impacts          [itemId]             checked impacts
 *   meds             [itemId]             checked medications / supplements
 *   tags             [itemId]             chosen tags
 *   note             string
 *   cycleStart       true | false         manual override of cycle-start detection (see js/cycles.js);
 *                                          absent = follow auto-detection
 *   cycleStartConfirmed  "YYYY-MM-DD"    the earlier start this hand-marked start was confirmed against
 *                                          ("Yes" in Cycle history; see js/cycle-review.js)
 *   supportCard      'shown' | 'dismissed'   (see js/support.js)
 *
 * UNKNOWN IS NOT NONE. A missing entry, or a missing field/key, means "not recorded".
 * Only an explicit value means something: rating 1 = "not at all", bleeding 'none' = no bleeding.
 * An entry with no data fields left is deleted, so the day goes back to unknown.
 */

/**
 * The one rating scale used everywhere (symptoms, feelings, cramp pain, summaries).
 * 1–6 clinical severity scale. There is no 0: "unrated" is the absence of a value.
 */
export const SCALE = Object.freeze([
  { value: 1, label: 'Not at all', short: 'None' },
  { value: 2, label: 'Minimal', short: 'Min' },
  { value: 3, label: 'Mild', short: 'Mild' },
  { value: 4, label: 'Moderate', short: 'Mod' },
  { value: 5, label: 'Severe', short: 'Sev' },
  { value: 6, label: 'Extreme', short: 'Ext' },
]);
export const SCALE_MIN = 1;
export const SCALE_MAX = 6;
export const isRating = (v) => Number.isInteger(v) && v >= SCALE_MIN && v <= SCALE_MAX;
export const scaleLabel = (v) => SCALE.find((s) => s.value === v)?.label ?? '';

export const BLEEDING_LEVELS = Object.freeze([
  { value: 'none', label: 'None' },
  { value: 'spotting', label: 'Spotting' },
  { value: 'light', label: 'Light' },
  { value: 'medium', label: 'Medium' },
  { value: 'heavy', label: 'Heavy' },
]);

/** Bleeding values that count as bleeding (and so show the optional detail questions). */
export const IS_BLEEDING = (value) => ['spotting', 'light', 'medium', 'heavy'].includes(value);

const nonEmptyObject = (o) => !!o && typeof o === 'object' && Object.keys(o).length > 0;
const nonEmptyArray = (a) => Array.isArray(a) && a.length > 0;

/** True when an entry records nothing (supportCard and timestamps don't count). */
export function isEmptyEntry(entry) {
  if (!entry) return true;
  return !(
    nonEmptyObject(entry.ratings)
    || (entry.bleeding != null)
    || nonEmptyObject(entry.bleedingDetails)
    || nonEmptyArray(entry.impacts)
    || nonEmptyArray(entry.meds)
    || nonEmptyArray(entry.tags)
    || (typeof entry.note === 'string' && entry.note.trim() !== '')
    || typeof entry.cycleStart === 'boolean'
  );
}
