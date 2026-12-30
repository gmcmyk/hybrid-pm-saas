"use client";
import { daysBetween, toIsoDate } from "@hybrid-pm/shared";
import Link from "next/link";
import { PaidPlate, SectionTitle } from "@/components/ui";
import { EntityLink } from "@/components/ui/EntityLink";
import { describeSprintLoad, sprintLoad } from "@/lib/assistant";
import { days, shortDate } from "@/lib/format";
import { useWorkspace } from "@/lib/workspace";

const ROW = "flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line py-2.5";

export default function ProjectOverviewPage() {
  const { workspace, can } = useWorkspace();
  const { project, milestones, sprints, scheduleWarnings, workItems } = workspace;
  const today = toIsoDate(new Date());
  const running = sprints.filter((s) => s.startDate <= today && today <= s.endDate);
  const done = project.workflow.columns.at(-1)?.key;
  const work = workItems.filter((w) => w.type !== "epic" && w.type !== "function");
  const root = `/projects/${project.id}`;
  return (
    <>
      <h1 className="text-[26px]">{project.name}</h1>
      <p className="mt-1 text-ink-soft">{project.description ?? `A project for ${project.organizationName}.`}</p>
      {milestones.length === 0 ? (
        <p className="mt-8">
          There is no plan yet.{" "}
          {can("plan:edit")
            ? <><Link href={`/projects/new?project=${project.id}`} className="underline underline-offset-4">Draft one with the coach</Link> or <Link href={`${root}/onboarding`} className="underline underline-offset-4">import a workbook</Link>.</>
            : "A Project Admin or Project Manager needs to add one."}
        </p>
      ) : (
        <>
          <p className="mt-6">
            {work.filter((w) => w.status === done).length} of {work.length} work items are done.{" "}
            {scheduleWarnings.length === 0 ? "Everything fits its deadline." : (
              <Link href={`${root}/gantt`} className="text-signal underline underline-offset-4">{scheduleWarnings.length} schedule {scheduleWarnings.length === 1 ? "overrun" : "overruns"}</Link>
            )}
          </p>
          <section className="mt-8">
            <SectionTitle>Milestones</SectionTitle>
            <ul>
              {milestones.map((m) => {
                const slip = m.derivedCompletionDate ? daysBetween(m.plannedDate, m.derivedCompletionDate) : 0;
                return (
                  <li key={m.code} className={ROW}>
                    <EntityLink type="milestone" id={m.code} className="text-ink-soft" />
                    <span className="min-w-0 flex-1 truncate">{m.name}</span>
                    {m.isPaidDeliverable && <PaidPlate>$ Paid</PaidPlate>}
                    <span className="text-[13.5px] text-ink-soft">{shortDate(m.plannedDate)}{slip > 0 && <span className="text-signal">, {days(slip)} late</span>}</span>
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="mt-8">
            <SectionTitle>Running now</SectionTitle>
            {running.length === 0 ? <p className="py-2">No sprint is running today.</p> : (
              <ul>
                {running.map((s) => (
                  <li key={s.code} className={ROW}>
                    <EntityLink type="sprint" id={s.code} className="text-ink-soft" />
                    <span className="min-w-0 flex-1 truncate">{s.name}</span>
                    <span className="text-[13.5px] text-ink-soft">{describeSprintLoad(sprintLoad(workspace, s.code).committed, s.capacityPoints)}, ends {shortDate(s.endDate)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}
