"use client";
import { inclusiveDurationDays, toIsoDate } from "@hybrid-pm/shared";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { ReactNode } from "react";
import { Empty, Notice, PageHeader, PaidPlate } from "@/components/ui";
import { EntityLink } from "@/components/ui/EntityLink";
import { Board } from "@/components/views/Board";
import { SprintLoad } from "@/components/views/SprintLoad";
import { sprintLoad } from "@/lib/assistant";
import { amount, days, longDate, shortDate } from "@/lib/format";
import { useWorkspace } from "@/lib/workspace";

const decode = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
};

export default function SprintPage() {
  const code = decode(useParams<{ sprintCode: string }>().sprintCode);
  const { workspace } = useWorkspace();
  const { project, sprints, tasks, milestones, releaseTrains, scheduleWarnings } = workspace;
  const sprint = sprints.find((s) => s.code === code);
  if (!sprint) {
    return (
      <Empty title={`There is no sprint ${code} in this project`}>
        <Link href={`/projects/${project.id}/sprints`} className="font-bold underline">See all sprints</Link>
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
      <PageHeader title={sprint.name} intro={train?.customerValueObjective ?? undefined} />
      {warnings.length === 0 ? (
        <Notice tone="clear" title="No schedule collision">
          {task || milestone ? "The sprint and its work end in time for what they support." : "The sprint supports no task or milestone, so it has no deadline to miss."}
        </Notice>
      ) : (
        <Notice tone="signal" title={`${warnings.length} schedule ${warnings.length === 1 ? "collision" : "collisions"}`}>
          <ul className="max-h-40 space-y-1 overflow-y-auto">
            {warnings.map((w) => (
              <li key={`${w.entityCode}-${w.limitCode}`}>
                <EntityLink code={w.entityCode} /> ends {shortDate(w.entityDate)}, {days(w.overrunDays)} after <EntityLink code={w.limitCode} /> ({shortDate(w.limitDate)}).
              </li>
            ))}
          </ul>
        </Notice>
      )}
      <dl className="mt-4 mb-10 grid gap-x-8 gap-y-5 bg-sheet p-5 sm:grid-cols-2 xl:grid-cols-4">
        <Fact label="Dates">
          <b>{longDate(sprint.startDate)}</b> to <b>{longDate(sprint.endDate)}</b>
          <span className="block text-sm text-ink-soft">{days(inclusiveDurationDays(sprint.startDate, sprint.endDate))}. {phase}.</span>
        </Fact>
        <Fact label="Supports waterfall task">
          {task ? <><EntityLink code={task.code} /> {task.name}<span className="block text-sm text-ink-soft">Ends {shortDate(task.plannedEnd)}{task.isCriticalPath && ", on the critical path"}</span></> : "None linked"}
          {train && <span className="mt-1 block text-sm">On <EntityLink code={train.code} /> {train.name}</span>}
        </Fact>
        <Fact label="Target milestone">
          {milestone ? (
            <>
              <EntityLink code={milestone.code} /> {milestone.name}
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
      <Board key={code} title="Sprint board" sprintCode={code} />
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt className="mb-1 text-sm text-ink-soft">{label}</dt><dd>{children}</dd></div>;
}
