/** Sprint pace. Pure functions: no I/O and no LLM calls. */
import { addDays, inclusiveDurationDays } from "./dates.js";

export interface BurndownPoint {
  date: string;
  /** Points left at the end of that day if work finishes at an even pace. */
  remaining: number;
}

/** The even pace that finishes `points` on the last day of a sprint. Both dates count as working days. */
export function evenBurndown(start: string, end: string, points: number): BurndownPoint[] {
  const days = inclusiveDurationDays(start, end);
  return Array.from({ length: Math.max(days, 0) }, (_, i) => ({
    date: addDays(start, i),
    remaining: Math.round(points * (1 - (i + 1) / days) * 10) / 10,
  }));
}
