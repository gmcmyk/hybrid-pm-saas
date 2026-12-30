"use client";
import type { Workspace } from "@hybrid-pm/shared";
import { useMemo, useState } from "react";
import { Notice } from "@/components/ui";
import { EntityLink, ImpactBadge } from "@/components/ui/EntityLink";
import { WorkItemTitle } from "@/components/WorkItemPanel";
import { epicOf } from "@/lib/backlogTree";
import { ITEM_TYPES, points, shortDate } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

type WorkItem = Workspace["workItems"][number];

/** The Kanban board. `sprintCode` limits it to one sprint. */
export function Board({ title, sprintCode, startWith = "everyone" }: { title: string; sprintCode?: string; startWith?: "mine" | "everyone" }) {
  const { api } = useSession();
  const { workspace, reload, can } = useWorkspace();
  const { project, me, workItems, members } = workspace;
  const [scope, setScope] = useState(startWith);
  /** Moves shown before the server has confirmed them. */
  const [pending, setPending] = useState<Record<string, string>>({});
  const [over, setOver] = useState<string | null>(null);
  const { error, run } = useAction();
  const canMove = can("work_items:edit");

  const byCode = useMemo(() => new Map(workItems.map((w) => [w.code, w])), [workItems]);
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members]);
  const cards = workItems
    .filter((w) => w.type !== "epic" && w.type !== "function" && (sprintCode === undefined || w.sprintCode === sprintCode) && (scope === "everyone" || w.assigneeMemberId === me.memberId))
    .map((w) => ({ ...w, status: pending[w.id] ?? w.status }));

  const move = (id: string, status: string) => {
    if (cards.find((c) => c.id === id)?.status === status) return;
    setPending((p) => ({ ...p, [id]: status }));
    void run(async () => {
      try {
        await api.moveWorkItem(project.id, id, status);
        await reload();
      } finally {
        setPending(({ [id]: _, ...rest }) => rest);
      }
    });
  };

  return (
    <section aria-labelledby="board">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="board" className="text-2xl">{title}</h2>
        <div role="group" aria-label="Whose work to show" className="flex gap-1">
          {(["mine", "everyone"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={scope === s} onClick={() => setScope(s)} className="min-h-10 rounded-[3px] border border-ink bg-sheet px-3 font-bold aria-pressed:bg-ink aria-pressed:text-white">
              {s === "mine" ? "Assigned to me" : "Everyone"}
            </button>
          ))}
        </div>
      </div>
      {error && <div className="mb-3"><Notice tone="signal" title="The card was not moved">{error}</Notice></div>}
      <div className="overflow-x-auto pb-3" tabIndex={0} role="region" aria-label="Board columns">
        <div className="grid auto-cols-[minmax(14.5rem,1fr)] grid-flow-col gap-3">
          {project.workflow.columns.map((column) => {
            const items = cards.filter((c) => c.status === column.key);
            return (
              <section
                key={column.key}
                aria-label={column.name}
                onDragOver={(e) => { if (canMove) { e.preventDefault(); setOver(column.key); } }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null); }}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  const id = e.dataTransfer.getData("text/plain");
                  if (canMove && cards.some((c) => c.id === id)) move(id, column.key);
                }}
                className={`min-h-40 border-t-4 p-2 ${over === column.key ? "border-rail bg-rail-pale" : "border-ink bg-[#dde5eb]"}`}
              >
                <h3 className="mb-2 flex justify-between px-1">{column.name} <span className="font-normal">{items.length}</span></h3>
                <div className="space-y-2">
                  {items.map((item) => (
                    <Card key={item.id} item={item} showSprint={sprintCode === undefined} epic={epicOf(item, byCode)} assignee={names.get(item.assigneeMemberId ?? "")} canMove={canMove} onMove={(status) => move(item.id, status)} />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function Card({ item, epic, assignee, showSprint, canMove, onMove }: {
  item: WorkItem; showSprint: boolean; epic: WorkItem | undefined; assignee: string | undefined; canMove: boolean; onMove: (status: string) => void;
}) {
  const { workspace } = useWorkspace();
  const task = workspace.tasks.find((t) => t.code === item.waterfallTaskCode);
  return (
    <article
      draggable={canMove}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", item.id); e.dataTransfer.effectAllowed = "move"; }}
      className={`bg-sheet p-3 ${canMove ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      <p className="text-sm text-ink-soft">{ITEM_TYPES[item.type]} <EntityLink code={item.code} />{item.storyPoints !== null && `, ${points(item.storyPoints)}`}</p>
      <h4 className="mt-0.5 leading-snug font-bold"><WorkItemTitle code={item.code}>{item.title}</WorkItemTitle></h4>
      {item.milestoneImpact.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{item.milestoneImpact.map((b) => <ImpactBadge key={b} badge={b} />)}</div>}
      <dl className="mt-2 text-sm">
        {epic && <div><dt className="inline text-ink-soft">Epic </dt><dd className="inline"><EntityLink code={epic.code} /> {epic.title}</dd></div>}
        {task && <div><dt className="inline text-ink-soft">Task </dt><dd className="inline"><EntityLink code={task.code} /> {task.name}</dd></div>}
        {showSprint && item.sprintCode && <div><dt className="inline text-ink-soft">Sprint </dt><dd className="inline"><EntityLink code={item.sprintCode} /></dd></div>}
        {item.derivedDueDate && <div><dt className="inline text-ink-soft">Due </dt><dd className="inline">{shortDate(item.derivedDueDate)}</dd></div>}
        <div><dt className="inline text-ink-soft">With </dt><dd className="inline">{assignee ?? "nobody"}</dd></div>
      </dl>
      {canMove && (
        <select aria-label={`Move ${item.code}`} value={item.status} onChange={(e) => onMove(e.target.value)} className="control mt-2 min-h-9! text-sm">
          {workspace.project.workflow.columns.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}
        </select>
      )}
    </article>
  );
}
