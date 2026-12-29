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

export function addDays(date: string, days: number): string {
  return toIsoDate(new Date((toDayNumber(date) + days) * MS_PER_DAY));
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_NAME =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const SEPARATOR = "[\\s,./-]+";

/**
 * Every full date written out in a text, as YYYY-MM-DD. An ambiguous date such as 03/04/2027
 * gives both readings. Dates without a day or a four-digit year are not guessed.
 */
export function findDates(text: string): string[] {
  const found = new Set<string>();
  const add = (year = "", month: string | number = "", day = "") => {
    const iso = `${year}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
    if (isIsoDate(iso)) found.add(iso);
  };
  const monthNumber = (name = "") => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;

  for (const [, y, m, d] of text.matchAll(/(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g)) add(y, m, d);
  for (const [, a, b, y] of text.matchAll(/(?<!\d)(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?!\d)/g)) {
    add(y, b, a);
    add(y, a, b);
  }
  const dayFirst = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?(?: of)?${SEPARATOR}${MONTH_NAME}${SEPARATOR}(\\d{4})(?!\\d)`, "gi");
  for (const [, d, m, y] of text.matchAll(dayFirst)) add(y, monthNumber(m), d);
  const monthFirst = new RegExp(`\\b${MONTH_NAME}${SEPARATOR}(\\d{1,2})(?:st|nd|rd|th)?${SEPARATOR}(\\d{4})(?!\\d)`, "gi");
  for (const [, m, d, y] of text.matchAll(monthFirst)) add(y, monthNumber(m), d);
  return [...found];
}
