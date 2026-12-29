/** Pure calendar-day math on YYYY-MM-DD strings. UTC only, so time zones and DST never shift a date. */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  // The round trip rejects rollovers such as 2026-02-30.
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

/** Whole days since 1970-01-01. Throws on anything that is not a real YYYY-MM-DD date. */
export function toDayNumber(value: string): number {
  if (!isIsoDate(value)) throw new Error(`Invalid date "${value}": expected YYYY-MM-DD`);
  return Date.parse(`${value}T00:00:00Z`) / MS_PER_DAY;
}

/** Signed number of days from `from` to `to`. */
export function daysBetween(from: string, to: string): number {
  return toDayNumber(to) - toDayNumber(from);
}

/** Calendar days covered by a task that includes both its start and end date: same day is 1. */
export function inclusiveDurationDays(start: string, end: string): number {
  return daysBetween(start, end) + 1;
}

/** The UTC calendar date of a Date, which is how spreadsheet date cells are read. */
export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
