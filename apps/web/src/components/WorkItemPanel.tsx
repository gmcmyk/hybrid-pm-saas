"use client";
import type { ReactNode } from "react";
import { epicOf } from "@/lib/backlogTree";
import { ITEM_TYPES, longDate, points } from "@/lib/format";
import { useWorkspace } from "@/lib/workspace";
import { Dialog, ImpactBadge } from "./ui";

/** A work item's title, which opens its details. */
export function WorkItemTitle({ code, children }: { code: string; children: ReactNode }) {
  const { openWorkItem } = useWorkspace();
  return (
    <button type="button" onClick={() => openWorkItem(code)} className="text-left underline decoration-line underline-offset-4 hover:decoration-ink">
      {children}
    </button>
  );
}

/** Everything known about the open work item. */
export function WorkItemPanel() {
  const { workspace, openCode, openWorkItem } = useWorkspace();
  const { workItems, tasks, milestones, releaseTrains, sprints, members, links, project } = workspace;
  const byCode = new Map(workItems.map((w) => [w.code, w]));
  const item = openCode === null ? undefined : byCode.get(openCode);
  if (!item) return null;

  const statusName = (key: string) => project.workflow.columns.find((c) => c.key === key)?.name ?? key;
  const parent = byCode.get(item.parentCode ?? "");
  const epic = epicOf(item, byCode);
  const task = tasks.find((t) => t.code === item.waterfallTaskCode);
  const train = releaseTrains.find((t) => t.code === item.releaseTrainCode);
  const names = new Map([...milestones, ...tasks].map((n) => [n.code, n.name]));
  const related = [
    { title: "Blocked by", codes: links.filter((l) => l.relationType === "blocks" && l.targetCode === item.code).map((l) => l.sourceCode) },
    { title: "Blocks", codes: links.filter((l) => l.relationType === "blocks" && l.sourceCode === item.code).map((l) => l.targetCode) },
    { title: "Contains", codes: workItems.filter((w) => w.parentCode === item.code).map((w) => w.code) },
  ].filter((group) => group.codes.length > 0);

  const reference = (code: string) => {
    const other = byCode.get(code);
    return other
      ? <><WorkItemTitle code={code}>{other.title}</WorkItemTitle> <span className="text-ink-soft">{code}, {statusName(other.status).toLowerCase()}</span></>
      : <>{names.get(code)} <span className="text-ink-soft">{code}</span></>;
  };
  const facts: [string, ReactNode][] = [
    ["Status", statusName(item.status)],
    ["Assigned to", members.find((m) => m.id === item.assigneeMemberId)?.name ?? "Nobody"],
    ["Starts", item.derivedStartDate ? longDate(item.derivedStartDate) : "Not scheduled"],
    ["Due", item.derivedDueDate ? longDate(item.derivedDueDate) : "Not scheduled"],
    ["Size", item.storyPoints === null ? "Not estimated" : points(item.storyPoints)],
    ["Business value", item.businessValue ?? "Not set"],
    ["Sprint", sprints.find((s) => s.code === item.sprintCode)?.name ?? "None"],
    ["Release train", train ? train.name : "None"],
    ["Waterfall task", task ? reference(task.code) : "None"],
    ...(parent ? [["Part of", reference(parent.code)] as [string, ReactNode]] : []),
    ...(epic && epic !== parent ? [["Epic", reference(epic.code)] as [string, ReactNode]] : []),
  ];

  return (
    <Dialog side title={`${ITEM_TYPES[item.type]} ${item.code}`} onClose={() => openWorkItem(null)}>
      <h3 className="text-2xl">{item.title}</h3>
      {item.milestoneImpact.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">{item.milestoneImpact.map((b) => <ImpactBadge key={b} badge={b} />)}</div>
      )}
      <p className={`mt-4 whitespace-pre-wrap ${item.description ? "" : "text-ink-soft"}`}>{item.description || "No description."}</p>
      <dl className="mt-5 grid grid-cols-[8.5rem_minmax(0,1fr)] gap-y-2 border-t border-line pt-4">
        {facts.map(([label, value]) => (
          <div key={label} className="contents"><dt className="text-ink-soft">{label}</dt><dd>{value}</dd></div>
        ))}
      </dl>
      {related.map(({ title, codes }) => (
        <section key={title} className="mt-6">
          <h4 className="mb-1.5 font-extrabold">{title}</h4>
          <ul className="space-y-1.5">{[...new Set(codes)].map((code) => <li key={code}>{reference(code)}</li>)}</ul>
        </section>
      ))}
    </Dialog>
  );
}
