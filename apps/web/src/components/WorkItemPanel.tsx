"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { entitiesOf, splitDescription } from "@/lib/entities";
import { ITEM_TYPES, longDate, points } from "@/lib/format";
import { useWorkspace } from "@/lib/workspace";
import { Dialog } from "./ui";
import { EntityLink, LinkedText, PaidImpact } from "./ui/EntityLink";

/** A work item's title, which opens its details. */
export function WorkItemTitle({ code, children }: { code: string; children: ReactNode }) {
  const { openWorkItem } = useWorkspace();
  return (
    <button type="button" onClick={() => openWorkItem(code)} className="text-left underline decoration-line underline-offset-4 hover:decoration-ink">
      {children}
    </button>
  );
}

/** The Work Item Inspector: everything known about the open work item. `?item=` opens it from a link. */
export function WorkItemPanel() {
  const { workspace, openCode, openWorkItem } = useWorkspace();
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const linked = params.get("item");
  useEffect(() => {
    if (linked) openWorkItem(linked);
  }, [linked, openWorkItem]);
  const close = () => {
    openWorkItem(null);
    if (!linked) return;
    // Without this, the same link could not open the item again.
    const rest = new URLSearchParams(params);
    rest.delete("item");
    router.replace(rest.size > 0 ? `${pathname}?${rest}` : pathname, { scroll: false });
  };

  const { workItems, sprints, releaseTrains, tasks, members, links, project } = workspace;
  const byCode = new Map(workItems.map((w) => [w.code, w]));
  if (openCode === null) return null;
  const item = byCode.get(openCode);
  if (!item) {
    return <Dialog side title="Work item not found" onClose={close}><p>There is no {openCode} in {project.name}. It may have been removed, or the link is for another project.</p></Dialog>;
  }

  const statusName = (key: string) => project.workflow.columns.find((c) => c.key === key)?.name ?? key;
  const { about, criteria } = splitDescription(item.description);
  const sprint = sprints.find((s) => s.code === item.sprintCode);
  const train = releaseTrains.find((t) => t.code === item.releaseTrainCode);
  const chain = parentChain(item, byCode, tasks);
  const related = (from: "sourceCode" | "targetCode", to: "sourceCode" | "targetCode") =>
    [...new Set(links.filter((l) => l.relationType === "blocks" && l[from] === item.code).map((l) => l[to]))];
  const facts: [string, ReactNode][] = [
    ["Status", statusName(item.status)],
    ["Assigned to", members.find((m) => m.id === item.assigneeMemberId)?.name ?? "Nobody"],
    ["Starts", item.derivedStartDate ? longDate(item.derivedStartDate) : "Not scheduled"],
    ["Due", item.derivedDueDate ? longDate(item.derivedDueDate) : "Not scheduled"],
    ["Size", item.storyPoints === null ? "Not estimated" : points(item.storyPoints)],
    ["Business value", item.businessValue ?? "Not set"],
    ["Sprint", sprint ? <Reference code={sprint.code} /> : "None"],
    ["Release train", train ? <Reference code={train.code} /> : "None"],
  ];
  return (
    <Dialog side title={`${ITEM_TYPES[item.type]} ${item.code}`} onClose={close}>
      {/* Starts at the top again when a link inside opens another item. */}
      <div key={item.code}>
        <h3 className="text-2xl">{item.title}</h3>
        <p className={`mt-3 whitespace-pre-wrap ${about ? "" : "text-ink-soft"}`}>{about ? <LinkedText text={about} /> : "No description."}</p>

        <Section title="Acceptance criteria">
          {criteria.length > 0
            ? <ul className="list-disc space-y-1 pl-5">{criteria.map((c, i) => <li key={i}><LinkedText text={c} /></li>)}</ul>
            : <p className="text-ink-soft">None written yet. Put them in the description, under the heading &ldquo;Acceptance criteria:&rdquo;.</p>}
        </Section>

        <Section title="Blocked by"><References codes={related("targetCode", "sourceCode")} none="Nothing blocks it." /></Section>
        <div className="mt-6"><PaidImpact code={item.code} /></div>

        <Section title="Part of">
          {chain.length > 0 ? (
            <ol className="border-l-4 border-rail">
              {chain.map((code) => (
                <li key={code} className="relative py-1 pl-4 before:absolute before:top-2.5 before:-left-2 before:size-3 before:rounded-full before:border-3 before:border-rail before:bg-sheet">
                  <Reference code={code} />
                </li>
              ))}
            </ol>
          ) : <p className="text-ink-soft">It is not part of anything larger.</p>}
        </Section>

        <dl className="mt-6 grid grid-cols-[8.5rem_minmax(0,1fr)] gap-y-2 border-t border-line pt-4">
          {facts.map(([label, value]) => (
            <div key={label} className="contents"><dt className="text-ink-soft">{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
        <Section title="Blocks"><References codes={related("sourceCode", "targetCode")} none="It blocks nothing directly." /></Section>
        <Section title="Contains"><References codes={workItems.filter((w) => w.parentCode === item.code).map((w) => w.code)} none="Nothing is nested under it." /></Section>
      </div>
    </Dialog>
  );
}

/** Milestone first, closest parent last. */
function parentChain(
  item: { code: string; parentCode: string | null; waterfallTaskCode: string | null },
  byCode: ReadonlyMap<string, { code: string; parentCode: string | null }>,
  tasks: { code: string; milestoneCode: string }[],
): string[] {
  const parents: string[] = [];
  for (let code = item.parentCode; code !== null && !parents.includes(code) && byCode.has(code); code = byCode.get(code)!.parentCode) parents.push(code);
  const task = tasks.find((t) => t.code === item.waterfallTaskCode);
  return [...(task ? [task.milestoneCode, task.code] : []), ...parents.reverse()];
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="mt-6"><h4 className="mb-1.5 font-extrabold">{title}</h4>{children}</section>;
}

function Reference({ code }: { code: string }) {
  const { workspace } = useWorkspace();
  const status = workspace.workItems.find((w) => w.code === code)?.status;
  const column = workspace.project.workflow.columns.find((c) => c.key === status);
  return (
    <><EntityLink code={code} /> {entitiesOf(workspace).get(code)?.name}{column && <span className="text-ink-soft">, {column.name.toLowerCase()}</span>}</>
  );
}

function References({ codes, none }: { codes: string[]; none: string }) {
  if (codes.length === 0) return <p className="text-ink-soft">{none}</p>;
  return <ul className="space-y-1.5">{codes.map((code) => <li key={code}><Reference code={code} /></li>)}</ul>;
}
