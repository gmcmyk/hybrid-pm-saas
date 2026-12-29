/** Places calendar days on a horizontal axis. Pure, built on the scheduling engine's date math. */
import { addDays, daysBetween } from "@hybrid-pm/shared";

export interface TimelineScale {
  start: string;
  end: string;
  totalDays: number;
  /** Left edge of a day, as a percentage of the axis. */
  at: (date: string) => number;
  /** Position and width of a range that includes both of its days. */
  span: (start: string, end: string) => { left: string; width: string };
  /** First days of the months in view. */
  months: { date: string; left: number }[];
}

export function createTimeline(dates: readonly string[], paddingDays = 5): TimelineScale | null {
  const sorted = [...dates].sort();
  const [first, last] = [sorted[0], sorted.at(-1)];
  if (!first || !last) return null;
  const start = addDays(first, -paddingDays);
  const end = addDays(last, paddingDays);
  const totalDays = daysBetween(start, end) + 1;
  const at = (date: string) => (daysBetween(start, date) / totalDays) * 100;

  const months: TimelineScale["months"] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) {
    if (day.endsWith("-01")) months.push({ date: day, left: at(day) });
  }
  return {
    start, end, totalDays, at, months,
    span: (from, to) => ({ left: `${at(from)}%`, width: `${((daysBetween(from, to) + 1) / totalDays) * 100}%` }),
  };
}
