import { describeSprintLoad } from "@/lib/assistant";

/** Committed points against capacity. Anything over capacity is signal red. */
export function SprintLoad({ committed, finished, capacity }: { committed: number; finished: number; capacity: number | null }) {
  const scale = Math.max(committed, capacity ?? 0, 1);
  const over = capacity !== null && committed > capacity;
  const width = (value: number) => ({ width: `${(value / scale) * 100}%` });
  return (
    <div>
      <p><b className="text-lg">{committed}</b>{capacity !== null && ` of ${capacity}`} points committed</p>
      <div aria-hidden className="relative my-1.5 h-1.5 overflow-hidden rounded-full bg-line">
        <span className="absolute inset-y-0 left-0 bg-rail" style={width(committed)} />
        <span className="absolute inset-y-0 left-0 bg-clear" style={width(finished)} />
        {over && <span className="absolute inset-y-0 right-0 bg-signal" style={width(committed - capacity)} />}
      </div>
      <p className="text-sm"><span className={over ? "font-semibold text-signal" : ""}>{describeSprintLoad(committed, capacity)}</span>, {finished} done</p>
    </div>
  );
}
