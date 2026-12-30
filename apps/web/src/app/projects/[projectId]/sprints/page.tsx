"use client";
import { toIsoDate } from "@hybrid-pm/shared";
import { Empty, PageHeader } from "@/components/ui";
import { EntityLink } from "@/components/ui/EntityLink";
import { SprintLoad } from "@/components/views/SprintLoad";
import { sprintLoad } from "@/lib/assistant";
import { shortDate } from "@/lib/format";
import { useWorkspace } from "@/lib/workspace";

export default function SprintsPage() {
  const { workspace } = useWorkspace();
  const { sprints, scheduleWarnings } = workspace;
  const today = toIsoDate(new Date());
  if (sprints.length === 0) return <Empty title="There are no sprints yet">They come with an imported plan, or from planning release trains with AI.</Empty>;
  return (
    <>
      <PageHeader title="Sprints" intro="In date order. Open one to see its board and the milestone it works toward." />
      <div className="overflow-x-auto bg-sheet px-4">
        <table className="table-plain">
          <thead><tr><th>Sprint</th><th>Dates</th><th>Supports</th><th>Release train</th><th>Load</th><th>Schedule</th></tr></thead>
          <tbody>
            {sprints.map((s) => {
              const { committed, finished } = sprintLoad(workspace, s.code);
              const late = scheduleWarnings.find((w) => w.entityType === "sprint" && w.entityCode === s.code);
              return (
                <tr key={s.code}>
                  <td className="min-w-40"><EntityLink code={s.code} /> {s.name}{s.startDate <= today && today <= s.endDate && <span className="block text-sm font-bold text-rail">Running now</span>}</td>
                  <td className="whitespace-nowrap">{shortDate(s.startDate)} to {shortDate(s.endDate)}</td>
                  <td>{s.waterfallTaskCode ? <EntityLink code={s.waterfallTaskCode} /> : "Nothing"}</td>
                  <td>{s.releaseTrainCode ? <EntityLink code={s.releaseTrainCode} /> : "None"}</td>
                  <td className="min-w-48"><SprintLoad committed={committed} finished={finished} capacity={s.capacityPoints} /></td>
                  <td className="min-w-40">{late ? <span className="font-bold text-signal">Overruns <EntityLink code={late.limitCode} /></span> : "Fits"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
