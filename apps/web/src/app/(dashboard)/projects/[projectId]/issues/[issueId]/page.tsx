"use client";
import { useParams } from "next/navigation";
import type { ReactNode } from "react";
import { AskAbout } from "@/components/assistant/Assistant";
import { Empty, Notice, SectionTitle, TypeMark } from "@/components/ui";
import { EntityLink, LinkedText, PaidImpact } from "@/components/ui/EntityLink";
import { EditCardButton } from "@/components/views/CardEditor";
import { CardFields } from "@/components/views/CardFields";
import { Checklist } from "@/components/views/Checklist";
import { canMoveCard, StatusOptions } from "@/components/views/StatusSelect";
import { entitiesOf, parentChain, splitDescription } from "@/lib/entities";
import { longDate, points } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { decodeSegment } from "@/lib/paths";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

/** Everything known about one epic, function, story, spike, bug, task or subtask. */
export default function IssuePage() {
  const id = decodeSegment(useParams<{ issueId: string }>().issueId);
  const { api } = useSession();
  const { workspace, reload } = useWorkspace();
  const { busy, error, run } = useAction();
  const { workItems, members, links, project } = workspace;
  const item = workItems.find((w) => w.code === id || w.id === id);
  if (!item) return <Empty title={`There is no ${id} in ${project.name}`}>It may have been removed, or the link is for another project.</Empty>;

  const { about, criteria } = splitDescription(item.description);
  const chain = parentChain(workspace, item);
  const related = (from: "sourceCode" | "targetCode", to: "sourceCode" | "targetCode") =>
    [...new Set(links.filter((l) => l.relationType === "blocks" && l[from] === item.code).map((l) => l[to]))];
  const children = workItems.filter((w) => w.parentCode === item.code).map((w) => w.code);
  const facts: [string, ReactNode][] = [
    ["Status", canMoveCard(workspace, item.type) ? (
      <select aria-label="Status" value={item.status} disabled={busy} className="-ml-1 rounded-md bg-transparent hover:bg-hover" onChange={(e) => run(async () => {
        await api.moveWorkItem(project.id, item.id, e.target.value);
        await reload();
      })}>
        <StatusOptions type={item.type} current={item.status} />
      </select>
    ) : project.workflow.columns.find((c) => c.key === item.status)?.name ?? item.status],
    ["Assigned to", members.find((m) => m.id === item.assigneeMemberId)?.name ?? "Nobody"],
    ["Dates", item.derivedStartDate && item.derivedDueDate ? `${longDate(item.derivedStartDate)} to ${longDate(item.derivedDueDate)}` : item.derivedDueDate ? `Due ${longDate(item.derivedDueDate)}` : "Not scheduled"],
    ["Size", item.storyPoints === null ? "Not estimated" : points(item.storyPoints)],
    ...(item.businessValue === null ? [] : [["Business value", item.businessValue] as [string, ReactNode]]),
    ["Sprint", item.sprintCode ? <Reference code={item.sprintCode} /> : "None"],
    ["Release train", item.releaseTrainCode ? <Reference code={item.releaseTrainCode} /> : "None"],
  ];
  return (
    <>
      <p className="text-[13.5px] text-ink-soft"><TypeMark type={item.type} /> {item.code}</p>
      <h1 className="mt-1 text-[26px]">{item.title}</h1>
      <div className="mt-3 flex flex-wrap gap-2"><EditCardButton card={item} label="Edit card" /><AskAbout code={item.code} label="Ask AI" /></div>
      <p className={`mt-4 whitespace-pre-wrap ${about ? "" : "text-ink-soft"}`}>{about ? <LinkedText text={about} /> : "No description."}</p>
      {error && <div className="mt-4"><Notice tone="signal" title="The status was not changed">{error}</Notice></div>}
      <dl className="mt-6 grid grid-cols-[8.5rem_minmax(0,1fr)] gap-y-2 border-y border-line py-4">
        {facts.map(([label, value]) => <div key={label} className="contents"><dt className="text-ink-soft">{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <div className="mt-6 space-y-6">
        <section>
          <SectionTitle>Acceptance criteria</SectionTitle>
          {criteria.length > 0
            ? <ul className="list-disc space-y-1 pl-5">{criteria.map((c, i) => <li key={i}><LinkedText text={c} /></li>)}</ul>
            : <p>None written yet. Edit the card to add them, or ask AI to suggest some.</p>}
        </section>
        <CardFields card={item} />
        <Checklist key={item.id} card={item} />
        <PaidImpact code={item.code} />
        <References title="Part of" codes={chain} none="It is not part of anything larger." />
        <References title="Blocked by" codes={related("targetCode", "sourceCode")} none="Nothing blocks it." />
        <References title="Blocks" codes={related("sourceCode", "targetCode")} none="It blocks nothing directly." />
        {children.length > 0 && <References title="Contains" codes={children} none="" />}
      </div>
    </>
  );
}

function Reference({ code }: { code: string }) {
  const { workspace } = useWorkspace();
  return <><EntityLink id={code} className="text-ink-soft" /> {entitiesOf(workspace).get(code)?.name}</>;
}

function References({ title, codes, none }: { title: string; codes: string[]; none: string }) {
  const { workspace } = useWorkspace();
  const statusOf = (code: string) => {
    const status = workspace.workItems.find((w) => w.code === code)?.status;
    return workspace.project.workflow.columns.find((c) => c.key === status)?.name;
  };
  return (
    <section>
      <SectionTitle>{title}</SectionTitle>
      {codes.length === 0 ? <p>{none}</p> : (
        <ul>
          {codes.map((code) => (
            <li key={code} className="flex items-baseline justify-between gap-4 border-b border-line py-2">
              <span className="min-w-0"><Reference code={code} /></span><span className="shrink-0 text-[13.5px] text-ink-soft">{statusOf(code)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
