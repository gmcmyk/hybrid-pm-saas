"use client";
import { addDays, daysBetween, evenBurndown, toIsoDate, type Workspace } from "@hybrid-pm/shared";
import { type PointerEvent, useState } from "react";
import { points, shortDate } from "@/lib/format";

const W = 480;
const H = 180;
const PAD = { left: 30, right: 12, top: 12, bottom: 24 };

/**
 * The even pace against the points left now. Finished work has no finish date in the data, so
 * there is one real point, not a line of past days.
 */
export function Burndown({ sprint, committed, finished }: { sprint: Workspace["sprints"][number]; committed: number; finished: number }) {
  const [hovered, setHovered] = useState<number | null>(null);
  if (committed === 0) return <p className="text-ink-soft">Nothing in this sprint has an estimate, so there is nothing to burn down.</p>;

  // Entry 0 is the start of the first day. Entry n is the end of day n.
  const pace = [{ date: sprint.startDate, remaining: committed }, ...evenBurndown(sprint.startDate, sprint.endDate, committed)];
  const last = pace.length - 1;
  const x = (day: number) => PAD.left + (day / last) * (W - PAD.left - PAD.right);
  const y = (value: number) => PAD.top + (1 - value / committed) * (H - PAD.top - PAD.bottom);
  const today = toIsoDate(new Date());
  const dayNumber = daysBetween(sprint.startDate, today) + 1;
  const left = committed - finished;
  const running = dayNumber >= 1 && dayNumber <= last;
  // Today is not over yet, so the work is late only if it misses last night's mark.
  const isBehind = running && left > pace[dayNumber - 1]!.remaining;
  const summary =
    dayNumber < 1 ? `Starts ${shortDate(sprint.startDate)} with ${points(committed)}.`
    : dayNumber > last ? (left === 0 ? "Ended with everything done." : `Ended with ${points(left)} left.`)
    : `${points(left)} left today, ${isBehind ? "behind" : "on or ahead of"} an even pace.`;
  const labelOnLeft = dayNumber / last > 0.7;
  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = ((e.clientX - box.left) / box.width) * W;
    setHovered(Math.min(last, Math.max(0, Math.round(((at - PAD.left) / (W - PAD.left - PAD.right)) * last))));
  };
  const tip = hovered === null ? null : pace[hovered]!;
  return (
    <figure>
      <figcaption className="mb-2">{summary}</figcaption>
      <div className="relative max-w-[560px]">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Burndown. ${summary}`} className="block w-full touch-pan-y" onPointerMove={onPointerMove} onPointerLeave={() => setHovered(null)}>
          {[0, committed / 2, committed].map((value) => (
            <g key={value}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(value)} y2={y(value)} className="stroke-line" />
              <text x={PAD.left - 6} y={y(value) + 4} textAnchor="end" className="fill-ink-soft text-[11px]">{Math.round(value * 10) / 10}</text>
            </g>
          ))}
          <text x={PAD.left} y={H - 6} className="fill-ink-soft text-[11px]">{shortDate(sprint.startDate)}</text>
          <text x={W - PAD.right} y={H - 6} textAnchor="end" className="fill-ink-soft text-[11px]">{shortDate(sprint.endDate)}</text>
          <line x1={x(0)} y1={y(committed)} x2={x(last)} y2={y(0)} strokeWidth={2} strokeDasharray="5 4" className="stroke-ink-soft" />
          <text x={x(last * 0.12) + 14} y={y(committed * 0.88) - 4} className="fill-ink-soft text-[11px]">Even pace</text>
          {hovered !== null && <line x1={x(hovered)} x2={x(hovered)} y1={PAD.top} y2={H - PAD.bottom} className="stroke-ink-soft" />}
          {running && (
            <>
              <circle cx={x(dayNumber - 0.5)} cy={y(left)} r={5} strokeWidth={2} className="fill-rail stroke-sheet" />
              {hovered === null && <text x={x(dayNumber - 0.5) + (labelOnLeft ? -10 : 10)} y={y(left) + (left > committed * 0.9 ? 15 : 4)} textAnchor={labelOnLeft ? "end" : "start"} className="fill-ink text-[12px] font-medium">{left} left today</text>}
            </>
          )}
        </svg>
        {tip && hovered !== null && (
          <p
            className={`pointer-events-none absolute top-0 rounded-lg bg-ink px-2 py-1 text-[13px] whitespace-nowrap text-on-ink ${hovered > last / 2 ? "-translate-x-full" : ""}`}
            style={{ left: `${(x(hovered) / W) * 100}%` }}
          >
            {hovered === 0 ? "Start of" : "End of"} {shortDate(tip.date)}: {tip.remaining} left at an even pace
          </p>
        )}
      </div>
      <details className="mt-2 text-[13.5px]">
        <summary className="text-ink-soft">Show as a table</summary>
        <table className="table-plain mt-1 max-w-xs">
          <thead><tr><th>End of</th><th>Even pace</th></tr></thead>
          <tbody>{pace.slice(1).map((p, i) => <tr key={p.date}><td>{shortDate(addDays(sprint.startDate, i))}</td><td>{p.remaining}</td></tr>)}</tbody>
        </table>
      </details>
      <p className="mt-2 text-[13.5px] text-ink-soft">The app does not keep a daily history yet, so past days are not drawn.</p>
    </figure>
  );
}
