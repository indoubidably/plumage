/**
 * PlumAge — shape of a daily entry (one record per date in the `entries` store).
 *
 *   ratings          { [itemId]: 0–10 }   body symptoms + feelings, keyed by list item id
 *   bleeding         'none' | 'spotting' | 'light' | 'medium' | 'heavy'
 *   bleedingDetails  { clots?: boolean, flooding?: boolean, crampPain?: 0–10 }
 *   impacts          [itemId]             checked impacts
 *   meds             [itemId]             checked medications / supplements
 *   tags             [itemId]             chosen tags
 *   note             string
 *   supportCard      'shown' | 'dismissed'   (see js/support.js)
 *
 * UNKNOWN IS NOT NONE. A missing entry, or a missing field/key, means "not recorded".
 * Only an explicit value means something: rating 0 = "not at all", bleeding 'none' = no bleeding.
 * An entry with no data fields left is deleted, so the day goes back to unknown.
 */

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
  );
}
