"use client";
import type { Workspace } from "@hybrid-pm/shared";
import { useMemo, useState } from "react";
import { AskAbout } from "@/components/assistant/Assistant";
import { Notice, TypeMark } from "@/components/ui";
import { EntityLink, TopImpact } from "@/components/ui/EntityLink";
import { columnColor, shortDate } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import { EditCardButton } from "./CardEditor";
import { BoardFields } from "./CardFields";
import { canMoveCard, StatusOptions } from "./StatusSelect";

type WorkItem = Workspace["workItems"][number];

/** The Kanban board. `sprintCode` limits it to one sprint. */
export function Board({ title, sprintCode, startWith = "everyone" }: { title: string; sprintCode?: string; startWith?: "mine" | "everyone" }) {
  const { api } = useSession();
  const { workspace, reload } = useWorkspace();
  const { project, me, workItems, members } = workspace;
  const [scope, setScope] = useState(startWith);
  /** Moves shown before the server has confirmed them. */
  const [pending, setPending] = useState<Record<string, string>>({});
  const [over, setOver] = useState<string | null>(null);
  const { error, run } = useAction();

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
        <h2 id="board" className="text-lg">{title}</h2>
        <div role="group" aria-label="Whose work to show" className="flex gap-1">
          {(["mine", "everyone"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={scope === s} onClick={() => setScope(s)} className="h-[34px] rounded-lg px-3 text-[13.5px] text-ink-soft hover:bg-hover aria-pressed:bg-hover aria-pressed:font-medium aria-pressed:text-ink">
              {s === "mine" ? "Assigned to me" : "Everyone"}
            </button>
          ))}
        </div>
      </div>
      {error && <div className="mb-3"><Notice tone="signal" title="The card was not moved">{error}</Notice></div>}
      <div className="relative overflow-x-auto pb-3" tabIndex={0} role="region" aria-label="Board columns">
        <div className="grid auto-cols-[minmax(10rem,1fr)] grid-flow-col gap-2">
          {project.workflow.columns.map((column, index, { length }) => {
            const items = cards.filter((c) => c.status === column.key);
            return (
              <section
                key={column.key}
                aria-label={column.name}
                onDragOver={(e) => { e.preventDefault(); setOver(column.key); }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null); }}
                onDrop={(e) => {
                  e.preventDefault();
                  setOver(null);
                  const id = e.dataTransfer.getData("text/plain");
                  if (cards.some((c) => c.id === id)) move(id, column.key);
                }}
                className={`min-h-40 rounded-xl p-2 ${over === column.key ? "bg-hover" : "bg-paper"}`}
              >
                {/* The columns are stops on one line. */}
                <div aria-hidden className={`relative mt-1 mb-2.5 h-1 rounded-full ${columnColor(index, length)}`}>
                  <span className={`absolute -top-1 left-1.5 size-3 rounded-full ${columnColor(index, length)}`}><span className="absolute inset-[3px] rounded-full bg-sheet" /></span>
                </div>
                <h3 className="mb-2 flex justify-between px-1.5 text-[14px] font-semibold">{column.name} <span className="font-normal text-ink-soft">{items.length}</span></h3>
                <div className="space-y-2">
                  {items.map((item) => (
                    <Card key={item.id} item={item} assignee={names.get(item.assigneeMemberId ?? "")} canMove={canMoveCard(workspace, item.type)} onMove={(status) => move(item.id, status)} />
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

/** The title, one line of facts and at most one warning. Everything else is on the issue's own page. */
function Card({ item, assignee, canMove, onMove }: {
  item: WorkItem; assignee: string | undefined; canMove: boolean; onMove: (status: string) => void;
}) {
  const facts = [item.storyPoints !== null && `${item.storyPoints} pt`, item.derivedDueDate && `due ${shortDate(item.derivedDueDate)}`, assignee ?? "nobody assigned"];
  return (
    <article
      draggable={canMove}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", item.id); e.dataTransfer.effectAllowed = "move"; }}
      className={`rounded-lg border border-line bg-sheet p-2.5 hover:border-rail ${canMove ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      <h4 className="leading-snug font-medium"><EntityLink type="issue" id={item.code} className="">{item.title}</EntityLink></h4>
      <p className="mt-1 text-[13px] text-ink-soft"><TypeMark type={item.type} /> <EntityLink type="issue" id={item.code} className="" />, {facts.filter(Boolean).join(", ")}</p>
      <BoardFields card={item} />
      <div className="mt-1.5 flex flex-wrap items-center gap-x-1 gap-y-1.5">
          {canMove && (
            <select aria-label={`Move ${item.code}`} value={item.status} onChange={(e) => onMove(e.target.value)} className="-ml-1 h-7 min-w-0 rounded-md bg-transparent text-[13px] text-ink-soft hover:bg-hover">
              <StatusOptions type={item.type} current={item.status} />
            </select>
          )}
        <span className="ml-auto flex"><EditCardButton card={item} /><AskAbout code={item.code} /></span>
        <TopImpact badges={item.milestoneImpact} />
      </div>
    </article>
  );
}
