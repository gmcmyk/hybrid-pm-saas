"use client";
import { toIsoDate } from "@hybrid-pm/shared";
import { AskAbout } from "@/components/assistant/Assistant";
import { Empty, PageHeader } from "@/components/ui";
import { EntityLink } from "@/components/ui/EntityLink";
import { SprintLoad } from "@/components/views/SprintLoad";
import { sprintLoad } from "@/lib/assistant";
import { shortDate } from "@/lib/format";
import { useWorkspace } from "@/lib/workspace";

export default function SprintsPage() {
  const { workspace } = useWorkspace();
  const { sprints, scheduleWarnings, tasks } = workspace;
  /** Without waterfall tasks there is nothing for a sprint to support. */
  const hasTasks = tasks.length > 0;
  const today = toIsoDate(new Date());
  if (sprints.length === 0) return <Empty title="There are no sprints yet">They come with an imported plan, or from planning release trains with AI.</Empty>;
  return (
    <>
      <PageHeader title="Sprints" intro="In date order. Open one to see its board, or ask AI to change it." />
      <div className="overflow-x-auto">
        <table className="table-plain">
          <thead><tr><th>Sprint</th><th>Dates</th>{hasTasks && <th title="The task in the waterfall plan that this sprint delivers. The sprint has to end before it does.">Waterfall task</th>}<th>Release train</th><th>Load</th><th>Schedule</th><th><span className="sr-only">Ask AI</span></th></tr></thead>
          <tbody>
            {sprints.map((s) => {
              const { committed, finished } = sprintLoad(workspace, s.code);
              const late = scheduleWarnings.find((w) => w.entityType === "sprint" && w.entityCode === s.code);
              return (
                <tr key={s.code}>
                  <td className="min-w-40"><EntityLink id={s.code} /> {s.name}{s.startDate <= today && today <= s.endDate && <span className="block text-sm font-semibold text-rail">Running now</span>}</td>
                  <td className="whitespace-nowrap">{shortDate(s.startDate)} to {shortDate(s.endDate)}</td>
                  {hasTasks && <td>{s.waterfallTaskCode ? <EntityLink id={s.waterfallTaskCode} /> : "None"}</td>}
                  <td>{s.releaseTrainCode ? <EntityLink id={s.releaseTrainCode} /> : "None"}</td>
                  <td className="min-w-48"><SprintLoad committed={committed} finished={finished} capacity={s.capacityPoints} /></td>
                  <td className="min-w-40">{late ? <span className="font-semibold text-signal">Overruns <EntityLink id={late.limitCode} /></span> : "Fits"}</td>
                  <td className="pr-0!"><AskAbout code={s.code} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
