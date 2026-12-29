"use client";
import type { ReleaseTrainProposal, Workspace } from "@hybrid-pm/shared";
import { Sparkles } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Button, Dialog, Empty, Notice, PageHeader, PaidPlate } from "@/components/ui";
import { WorkItemTitle } from "@/components/WorkItemPanel";
import { type BacklogNode, buildBacklogTree } from "@/lib/backlogTree";
import { days, ITEM_TYPES, points, readableDates, shortDate } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

export default function ReleaseTrainsPage() {
  const { workspace, reload, can } = useWorkspace();
  const { api } = useSession();
  const { busy, error, run } = useAction();
  const [proposal, setProposal] = useState<ReleaseTrainProposal | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const { project, releaseTrains, workItems } = workspace;
  const ungrouped = workItems.filter((w) => w.releaseTrainCode === null);

  const propose = () => run(async () => {
    setSaved(null);
    setProposal(await api.proposeTrains(project.id));
  });
  return (
    <>
      <PageHeader
        title="Release trains"
        intro="Ranked by WSJF: the value of delivering sooner, divided by the size of the job. Highest first."
        actions={can("backlog:edit", "plan:edit") && (
          <Button variant="primary" busy={busy} onClick={propose} icon={<Sparkles aria-hidden className="size-4" />}>
            {busy ? "Planning, this can take a minute" : "Plan trains and sprints with AI"}
          </Button>
        )}
      />
      <div className="mb-6 space-y-3 empty:hidden">
        {error && <Notice tone="signal" title="No plan was made">{error}</Notice>}
        {saved && <Notice tone="clear" title={saved} />}
      </div>
      {workItems.length === 0 && releaseTrains.length === 0 ? (
        <Empty title="There is no backlog yet">
          {can("plan:edit")
            ? <Link href={`/projects/${project.id}/onboarding`} className="font-bold underline">Import a workbook or plan with the coach</Link>
            : "A Project Admin or Project Manager needs to add the plan first."}
        </Empty>
      ) : (
        <div className="space-y-5">
          {releaseTrains.map((t) => <Train key={t.code} train={t} items={workItems.filter((w) => w.releaseTrainCode === t.code)} />)}
          {ungrouped.length > 0 && (
            <section className="border-2 border-dashed border-line p-5">
              <h2 className="mb-3 text-xl">Not on a train</h2>
              <Tree nodes={buildBacklogTree(ungrouped)} />
            </section>
          )}
        </div>
      )}
      {proposal && (
        <ProposalDialog
          proposal={proposal}
          onClose={() => setProposal(null)}
          onApplied={async (message) => {
            setProposal(null);
            await reload();
            setSaved(message);
          }}
        />
      )}
    </>
  );
}

function Train({ train, items }: { train: Workspace["releaseTrains"][number]; items: Workspace["workItems"] }) {
  const { workspace } = useWorkspace();
  const milestone = workspace.milestones.find((m) => m.code === train.milestoneCode);
  const sprints = workspace.sprints.filter((s) => s.releaseTrainCode === train.code);
  const totalPoints = items.reduce((sum, i) => sum + (i.storyPoints ?? 0), 0);
  const tree = useMemo(() => buildBacklogTree(items), [items]);
  return (
    <section className="grid bg-sheet md:grid-cols-[8.5rem_minmax(0,1fr)]">
      <div className="flex items-baseline gap-2 bg-ink px-5 py-4 text-white md:block">
        <p className="text-4xl font-extrabold">{train.wsjfScore ?? "?"}</p>
        <p className="text-sm">{train.wsjfScore === null ? "No WSJF score" : "WSJF score"}</p>
      </div>
      <div className="p-5">
        <h2 className="text-2xl">{train.name} <span className="font-normal text-ink-soft">{train.code}</span></h2>
        {train.customerValueObjective && <p className="mt-1 max-w-[70ch] text-lg">{train.customerValueObjective}</p>}
        <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
          <div>
            <dt className="text-sm text-ink-soft">Arrives at</dt>
            <dd>{milestone ? <>{milestone.isPaidDeliverable && <PaidPlate>$</PaidPlate>} <b>{milestone.name}</b>, {shortDate(milestone.plannedDate)}</> : "No milestone set"}</dd>
          </div>
          <div>
            <dt className="text-sm text-ink-soft">Sprints</dt>
            <dd>{sprints.length > 0 ? sprints.map((s) => s.name).join(", ") : "None planned"}</dd>
          </div>
          <div><dt className="text-sm text-ink-soft">Story points</dt><dd>{totalPoints}</dd></div>
        </dl>
        <div className="mt-4 border-t border-line pt-3">{tree.length > 0 ? <Tree nodes={tree} /> : <p className="text-ink-soft">No work on this train yet.</p>}</div>
      </div>
    </section>
  );
}

function Tree({ nodes, depth = 0 }: { nodes: BacklogNode[]; depth?: number }) {
  const { workspace } = useWorkspace();
  const statusName = (key: string) => workspace.project.workflow.columns.find((c) => c.key === key)?.name ?? key;
  return (
    <ul className={depth > 0 ? "ml-2 border-l-2 border-line pl-4" : ""}>
      {nodes.map(({ item, children }) => (
        <li key={item.code} className="py-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className={item.type === "epic" ? "text-lg font-extrabold" : item.type === "function" ? "font-bold" : ""}><WorkItemTitle code={item.code}>{item.title}</WorkItemTitle></span>
            <span className="text-sm text-ink-soft">
              {ITEM_TYPES[item.type]} {item.code}, {statusName(item.status).toLowerCase()}
              {item.storyPoints !== null && `, ${points(item.storyPoints)}`}
              {item.derivedDueDate && `, due ${shortDate(item.derivedDueDate)}`}
            </span>
          </div>
          {children.length > 0 && <Tree nodes={children} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  );
}

function ProposalDialog({ proposal: p, onClose, onApplied }: {
  proposal: ReleaseTrainProposal; onClose: () => void; onApplied: (message: string) => Promise<void>;
}) {
  const { api } = useSession();
  const { workspace } = useWorkspace();
  const { busy, error, run } = useAction();
  const titles = new Map(workspace.workItems.map((w) => [w.code, w.title]));
  const cycles = [p.dependencyCycle, p.releaseTrainCycle].filter((c) => c !== null);
  const warnings = p.scheduleWarnings.length + p.sequenceWarnings.length + cycles.length;
  const itemsIn = (train: string, sprint: string | null) =>
    p.assignments.filter((a) => a.releaseTrainCode === train && a.sprintCode === sprint);
  const itemList = (items: ReleaseTrainProposal["assignments"]) => (
    <ul className="mt-1 space-y-0.5">
      {items.map((a) => <li key={a.workItemCode}><b>{a.workItemCode}</b> {titles.get(a.workItemCode)}{a.derivedDueDate && <span className="text-ink-soft">, due {shortDate(a.derivedDueDate)}</span>}</li>)}
    </ul>
  );
  return (
    <Dialog
      title="Review the proposed plan"
      onClose={onClose}
      footer={
        <>
          <Button variant="primary" busy={busy} onClick={() => run(async () => {
            const result = await api.applyTrains(workspace.project.id, p);
            await onApplied(`Saved ${result.releaseTrains} release trains, ${result.sprints} sprints and ${result.workItems} work item assignments`);
          })}>
            Save this plan
          </Button>
          <Button onClick={onClose} disabled={busy}>Discard</Button>
          <p className="text-sm text-ink-soft">Nothing is saved until you choose Save this plan.</p>
          {error && <div className="w-full"><Notice tone="signal" title="The plan was not saved">{error}</Notice></div>}
        </>
      }
    >
      <p className="max-w-[75ch] text-lg">{p.summary}</p>
      <p className="mt-2 text-sm text-ink-soft">AI chose the groups and scores. The scheduling engine calculated the ranking and every date.</p>
      {warnings > 0 && (
        <div className="mt-4">
          <Notice tone="amber" title={`${warnings} ${warnings === 1 ? "thing" : "things"} to check before saving`}>
            <ul className="mt-1 list-disc space-y-1 pl-5">
              {p.scheduleWarnings.map((w) => <li key={`${w.entityId}-${w.limitId}`}>{w.entityId} ends {shortDate(w.entityDate)}, {days(w.overrunDays)} after {w.limitId}.</li>)}
              {p.sequenceWarnings.map((w) => <li key={w}>{readableDates(w)}.</li>)}
              {cycles.map((c) => <li key={c.join()}>These depend on each other in a circle: {c.join(", ")}.</li>)}
            </ul>
          </Notice>
        </div>
      )}
      <div className="mt-6 space-y-8">
        {p.releaseTrains.map((t) => (
          <section key={t.code}>
            <h3 className="flex flex-wrap items-baseline gap-x-3 border-b-2 border-ink pb-2 text-xl">
              <span className="rounded-[3px] bg-ink px-2 text-white" title="WSJF score">{t.wsjfScore}</span>
              {t.name} <span className="text-base font-normal text-ink-soft">{t.code}, {t.isNew ? "new" : "existing"}, for {t.milestoneCode}</span>
            </h3>
            <p className="mt-2">{t.customerValueObjective}</p>
            <p className="text-sm text-ink-soft">
              Value {t.wsjfInputs.businessValue}, urgency {t.wsjfInputs.timeCriticality}, risk reduction {t.wsjfInputs.riskReduction}, job size {t.wsjfInputs.jobSize}
            </p>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              {p.sprints.filter((s) => s.releaseTrainCode === t.code).map((s) => (
                <div key={s.code} className="bg-paper p-3">
                  <p className="font-bold">{s.name} <span className="font-normal text-ink-soft">{s.code}{s.isNew && ", new"}</span></p>
                  <p className="text-sm">{shortDate(s.startDate)} to {shortDate(s.endDate)}, supports {s.waterfallTaskCode}</p>
                  {itemList(itemsIn(t.code, s.code))}
                </div>
              ))}
              {itemsIn(t.code, null).length > 0 && <div className="bg-paper p-3"><p className="font-bold">Across sprints</p>{itemList(itemsIn(t.code, null))}</div>}
            </div>
          </section>
        ))}
        {p.unassignedWorkItemCodes.length > 0 && (
          <section><h3 className="mb-1">Left as they are</h3><p>{p.unassignedWorkItemCodes.join(", ")}</p></section>
        )}
      </div>
    </Dialog>
  );
}
