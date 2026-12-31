"use client";
import { inclusiveDurationDays, toIsoDate } from "@hybrid-pm/shared";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useState } from "react";
import { AskAbout } from "@/components/assistant/Assistant";
import { Empty, Loading, Notice, PageHeader, PaidPlate } from "@/components/ui";
import { EntityLink } from "@/components/ui/EntityLink";
import { Board } from "@/components/views/Board";
import { Burndown } from "@/components/views/Burndown";
import { SprintMeetings } from "@/components/views/SprintMeetings";
import { SprintLoad } from "@/components/views/SprintLoad";
import { sprintLoad } from "@/lib/assistant";
import { amount, days, ITEM_TYPES, longDate, points, shortDate } from "@/lib/format";
import { useResource } from "@/lib/hooks";
import { decodeSegment } from "@/lib/paths";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

export default function SprintPage() {
  const code = decodeSegment(useParams<{ sprintId: string }>().sprintId);
  const { workspace } = useWorkspace();
  const { project, sprints, tasks, milestones, releaseTrains, scheduleWarnings } = workspace;
  const { api } = useSession();
  const [tab, setTab] = useState(useSearchParams().get("tab") === "meetings" ? "meetings" : "work");
  const notes = useResource(useCallback(() => api.ceremonies(project.id, code), [api, project.id, code]));
  const sprint = sprints.find((s) => s.code === code);
  if (!sprint) {
    return (
      <Empty title={`There is no sprint ${code} in this project`}>
        <Link href={`/projects/${project.id}/sprints`} className="font-semibold underline">See all sprints</Link>
      </Empty>
    );
  }
  const task = tasks.find((t) => t.code === sprint.waterfallTaskCode);
  const train = releaseTrains.find((t) => t.code === sprint.releaseTrainCode);
  const milestone = milestones.find((m) => m.code === (task?.milestoneCode ?? train?.milestoneCode));
  const { items, committed, finished, unestimated } = sprintLoad(workspace, code);
  const itemCodes = new Set(items.map((i) => i.code));
  const warnings = scheduleWarnings.filter((w) => (w.entityType === "sprint" ? w.entityCode === code : itemCodes.has(w.entityCode)));
  const today = toIsoDate(new Date());
  const phase = today < sprint.startDate ? "Not started" : today > sprint.endDate ? "Ended" : "Running now";
  return (
    <>
      <PageHeader title={sprint.name} intro={train?.customerValueObjective ?? undefined} actions={<AskAbout code={code} label="Ask AI" />} />
      {notes.data?.planning.sprintGoal && <p className="mb-5 max-w-[75ch] break-words"><b>Sprint goal:</b> {notes.data.planning.sprintGoal}</p>}
      <div role="group" aria-label="Part of the sprint" className="mb-6 flex flex-wrap gap-1">
        {([["work", "Work"], ["meetings", "Meetings"]] as const).map(([key, label]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)} className="h-[34px] rounded-lg px-3 text-[13.5px] text-ink-soft hover:bg-hover aria-pressed:bg-hover aria-pressed:font-medium aria-pressed:text-ink">{label}</button>
        ))}
      </div>
      {/* Hidden rather than removed, so notes that are not saved yet survive a look at the board. */}
      <div hidden={tab !== "meetings"}>
        {notes.error && <div className="mb-5"><Notice tone="signal" title="The meeting notes did not load">{notes.error}</Notice></div>}
        {notes.data ? <SprintMeetings key={code} sprintCode={code} ceremonies={notes.data} reload={notes.reload} /> : !notes.error && <Loading label="Loading the meeting notes" />}
      </div>
      <div hidden={tab !== "work"}>
      {warnings.length === 0 ? (
        <Notice tone="clear" title="No schedule collision">
          {task || milestone ? "The sprint and its work end in time for what they support." : "The sprint supports no task or milestone, so it has no deadline to miss."}
        </Notice>
      ) : (
        <Notice tone="signal" title={`${warnings.length} schedule ${warnings.length === 1 ? "collision" : "collisions"}`}>
          <ul className="max-h-40 space-y-1 overflow-y-auto">
            {warnings.map((w) => (
              <li key={`${w.entityCode}-${w.limitCode}`}>
                <EntityLink id={w.entityCode} /> ends {shortDate(w.entityDate)}, {days(w.overrunDays)} after <EntityLink id={w.limitCode} /> ({shortDate(w.limitDate)}).
              </li>
            ))}
          </ul>
        </Notice>
      )}
      <dl className="mt-4 mb-8 grid gap-x-8 gap-y-5 border-t border-line pt-5 sm:grid-cols-2 xl:grid-cols-4">
        <Fact label="Dates">
          <b>{longDate(sprint.startDate)}</b> to <b>{longDate(sprint.endDate)}</b>
          <span className="block text-sm text-ink-soft">{days(inclusiveDurationDays(sprint.startDate, sprint.endDate))}. {phase}.</span>
        </Fact>
        <Fact label="Supports waterfall task">
          {task ? <><EntityLink id={task.code} /> {task.name}<span className="block text-sm text-ink-soft">Ends {shortDate(task.plannedEnd)}{task.isCriticalPath && ", on the critical path"}</span></> : "None linked"}
          {train && <span className="mt-1 block text-sm">On <EntityLink id={train.code} /> {train.name}</span>}
        </Fact>
        <Fact label="Target milestone">
          {milestone ? (
            <>
              <EntityLink id={milestone.code} /> {milestone.name}
              <span className="mt-0.5 block text-sm text-ink-soft">
                {milestone.isPaidDeliverable && <PaidPlate>{milestone.paymentAmount === null ? "$ Paid" : `$ ${amount(milestone.paymentAmount)}`}</PaidPlate>} Planned {shortDate(milestone.plannedDate)}
              </span>
            </>
          ) : "None linked"}
        </Fact>
        <Fact label="Capacity">
          <SprintLoad committed={committed} finished={finished} capacity={sprint.capacityPoints} />
          {unestimated > 0 && <p className="text-sm text-ink-soft">{unestimated} without an estimate, not counted</p>}
        </Fact>
      </dl>
      <section className="mb-10 border-t border-line pt-5">
        <h2 className="mb-1 text-lg">Burndown</h2>
        <Burndown sprint={sprint} committed={committed} finished={finished} />
      </section>
      <Board key={code} title="Sprint board" sprintCode={code} />
      <section className="mt-10 border-t border-line pt-5">
        <h2 className="mb-1 text-lg">Sprint backlog</h2>
        {items.length === 0 ? <p>No work is planned into this sprint yet.</p> : (
          <ul>
            {items.map((w) => (
              <li key={w.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 border-b border-line py-2.5 text-[13.5px] text-ink-soft">
                <EntityLink type="issue" id={w.code} className="w-16 shrink-0" />
                <EntityLink type="issue" id={w.code} className="min-w-0 flex-1 basis-52 truncate text-[15px] text-ink">{w.title}</EntityLink>
                <span className="w-24">{ITEM_TYPES[w.type]}</span>
                <span className="w-24">{project.workflow.columns.find((c) => c.key === w.status)?.name ?? w.status}</span>
                <span className="w-20 text-right">{w.storyPoints === null ? "No estimate" : points(w.storyPoints)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      </div>
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt className="mb-1 text-sm text-ink-soft">{label}</dt><dd>{children}</dd></div>;
}
