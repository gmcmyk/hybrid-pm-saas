"use client";
import { daysBetween, toIsoDate } from "@hybrid-pm/shared";
import Link from "next/link";
import { useState } from "react";
import { Button, Notice, PaidPlate, SectionTitle } from "@/components/ui";
import { EntityLink, EntityList } from "@/components/ui/EntityLink";
import { describeSprintLoad, hasPlan, sprintLoad, summarizeReleases } from "@/lib/assistant";
import { days, points, shortDate } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

const ROW = "flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-line py-2.5";

export default function ProjectOverviewPage() {
  const { workspace, can } = useWorkspace();
  const { project, milestones, sprints, scheduleWarnings, workItems } = workspace;
  const today = toIsoDate(new Date());
  const running = sprints.filter((s) => s.startDate <= today && today <= s.endDate);
  const done = project.workflow.columns.at(-1)?.key;
  const work = workItems.filter((w) => w.type !== "epic" && w.type !== "function");
  const finished = work.filter((w) => w.status === done).length;
  const releases = summarizeReleases(workspace);
  const epics = workItems.filter((w) => w.type === "epic");
  const [first] = sprints;
  const lastEnd = sprints.map((s) => s.endDate).sort().at(-1);
  const root = `/projects/${project.id}`;
  return (
    <>
      <h1 className="text-[26px]">{project.name}</h1>
      <p className="mt-1 text-ink-soft">{project.organizationName}</p>
      <Vision />
      {!hasPlan(workspace) ? (
        <p className="mt-8">
          There is no plan yet.{" "}
          {can("plan:edit")
            ? <><Link href={`/projects/new?project=${project.id}`} className="underline underline-offset-4">Draft one with the coach</Link> or <Link href={`${root}/onboarding`} className="underline underline-offset-4">import a workbook</Link>.</>
            : "A Project Admin or Project Manager needs to add one."}
        </p>
      ) : (
        <>
          <section className="mt-8">
            <SectionTitle>Plan at a glance</SectionTitle>
            <p className="mt-1">
              {first && lastEnd && <>{sprints.length} {sprints.length === 1 ? "sprint" : "sprints"}, from {shortDate(first.startDate)} to {shortDate(lastEnd)}. </>}
              {finished} of {work.length} work items are done.{" "}
              {scheduleWarnings.length === 0 ? "Nothing overruns its deadline." : (
                <Link href={`${root}/gantt`} className="text-signal underline underline-offset-4">{scheduleWarnings.length} schedule {scheduleWarnings.length === 1 ? "overrun" : "overruns"}</Link>
              )}
            </p>
          </section>
          {releases.length > 0 && (
            <section className="mt-8">
              <SectionTitle>Releases</SectionTitle>
              <ul>
                {releases.map((r) => (
                  <li key={r.code} className="border-b border-line py-3">
                    <div className="flex flex-wrap items-baseline gap-x-3">
                      <EntityLink type="train" id={r.code} className="text-ink-soft" />
                      <span className="min-w-0 flex-1 font-medium">{r.name}</span>
                      <span className="text-[13.5px] text-ink-soft">{r.start && r.end ? `${shortDate(r.start)} to ${shortDate(r.end)}` : "Not scheduled"}</span>
                    </div>
                    {r.customerValueObjective && <p className="mt-1">{r.customerValueObjective}</p>}
                    <p className="mt-1 text-[13.5px] text-ink-soft">{r.finished} of {r.total} items done, {points(r.points)}{r.sprintCodes.length > 0 && <>, in <EntityList codes={r.sprintCodes} /></>}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {epics.length > 0 && (
            <section className="mt-8">
              <SectionTitle>What it covers</SectionTitle>
              <ul>
                {epics.map((e) => (
                  <li key={e.code} className="border-b border-line py-2.5">
                    <EntityLink type="epic" id={e.code} className="font-medium">{e.title}</EntityLink>
                    {e.description && <p className="mt-0.5 text-[13.5px] text-ink-soft">{e.description}</p>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {milestones.length > 0 && (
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
          )}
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

/** Why the project exists, in the words of its Project Admin. */
function Vision() {
  const { api } = useSession();
  const { workspace: { project, me }, reload } = useWorkspace();
  const [draft, setDraft] = useState<string | null>(null);
  const { busy, error, run } = useAction();
  if (draft === null) {
    return (
      <section className="mt-6">
        <SectionTitle>Vision</SectionTitle>
        <p className="mt-1 whitespace-pre-wrap">{project.description ?? <span className="text-ink-soft">Nobody has described this project yet.</span>}</p>
        {me.isProjectAdmin && <Button variant="quiet" className="mt-1 text-sm" onClick={() => setDraft(project.description ?? "")}>{project.description ? "Edit the vision" : "Write the vision"}</Button>}
      </section>
    );
  }
  return (
    <form
      className="mt-6 space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await api.saveDescription(project.id, draft);
          await reload();
          setDraft(null);
        });
      }}
    >
      <label className="block">
        <SectionTitle>Vision</SectionTitle>
        <textarea autoFocus value={draft} maxLength={5000} rows={8} onChange={(e) => setDraft(e.target.value)} placeholder="Who is it for, what will it change for them, and what is out of scope?" className="control field-sizing-content min-h-40" />
      </label>
      {error && <Notice tone="signal" title="The vision was not saved">{error}</Notice>}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" busy={busy}>Save</Button>
        <Button disabled={busy} onClick={() => setDraft(null)}>Cancel</Button>
      </div>
    </form>
  );
}
