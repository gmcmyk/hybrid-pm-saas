"use client";
import { type DailyBriefing, toIsoDate, type Workspace } from "@hybrid-pm/shared";
import { Check, Copy, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Empty, ImpactBadge, Notice, PageHeader } from "@/components/ui";
import { WorkItemTitle } from "@/components/WorkItemPanel";
import { epicOf } from "@/lib/backlogTree";
import { ITEM_TYPES, points, readableDates, shortDate } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

type WorkItem = Workspace["workItems"][number];

export default function MyWorkPage() {
  return (
    <>
      <PageHeader title="My work" />
      <TriageCard />
      <Board />
    </>
  );
}

/** One briefing per person and day is kept for the browser session, because each one is an AI call. */
function TriageCard() {
  const { api } = useSession();
  const { workspace: { project, me } } = useWorkspace();
  const { busy, error, run } = useAction();
  const [briefing, setBriefing] = useState<DailyBriefing | null>(null);
  const cacheKey = `hybrid-pm:briefing:${me.memberId}:${toIsoDate(new Date())}`;

  const load = useCallback(() => run(async () => {
    const fresh = await api.dailyTriage(project.id, me.memberId);
    setBriefing(fresh);
    if (fresh.aiGenerated) sessionStorage.setItem(cacheKey, JSON.stringify(fresh));
  }), [api, cacheKey, me.memberId, project.id, run]);
  useEffect(() => {
    const cached = sessionStorage.getItem(cacheKey);
    if (cached) setBriefing(JSON.parse(cached) as DailyBriefing);
    else void load();
  }, [cacheKey, load]);

  return (
    <section aria-labelledby="today" className="mb-10 bg-sheet">
      <header className="flex flex-wrap items-center justify-between gap-3 bg-ink px-5 py-3 text-white">
        <h2 id="today" className="text-xl">
          Today{briefing?.currentSprint && <span className="font-normal"> in {briefing.currentSprint.name}, which ends {shortDate(briefing.currentSprint.endDate)}</span>}
        </h2>
        <button type="button" disabled={busy} onClick={load} className="flex min-h-9 items-center gap-2 rounded-[3px] px-2 font-bold hover:bg-rail focus-visible:outline-white disabled:opacity-60">
          <RefreshCw aria-hidden className={`size-4 ${busy ? "animate-spin" : ""}`} /> {busy ? "Preparing your briefing" : "Refresh"}
        </button>
      </header>
      <div className="p-5">
        {error && <Notice tone="signal" title="Your briefing did not load">{error}</Notice>}
        {!briefing && !error && <p role="status">Working out what matters most today.</p>}
        {briefing && (
          <>
            {!briefing.aiGenerated && briefing.topPriorities.length > 0 && (
              <p className="mb-4 text-sm text-ink-soft">The AI model is not available, so the wording is basic. Priorities and warnings are exact.</p>
            )}
            <div className="grid gap-8 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <Priorities briefing={briefing} />
              <div className="space-y-6">
                <Blockers alerts={briefing.blockerAlerts} />
                <Standup summary={briefing.standupSummary} />
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function Priorities({ briefing }: { briefing: DailyBriefing }) {
  if (briefing.topPriorities.length === 0) return <Empty title="Nothing is assigned to you">Pick something from the board, or ask your Product Owner what is next.</Empty>;
  return (
    <div>
      <h3 className="mb-2 text-lg">Focus, in this order</h3>
      <ol className="divide-y divide-line">
        {briefing.topPriorities.map((p, i) => (
          <li key={p.workItemCode} className="grid grid-cols-[2rem_minmax(0,1fr)] py-3 first:pt-0">
            <span className="text-2xl leading-none font-extrabold">{i + 1}</span>
            <div>
              <p className="font-bold"><WorkItemTitle code={p.workItemCode}>{p.title}</WorkItemTitle> <span className="font-normal text-ink-soft">{p.workItemCode}</span></p>
              <p>{p.nextAction}</p>
              <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm">
                {p.dueDate && <span className={p.isOverdue ? "font-bold text-signal" : ""}>{p.isOverdue ? "Overdue since" : "Due"} {shortDate(p.dueDate)}</span>}
                {p.milestoneImpact.map((badge) => <ImpactBadge key={badge} badge={badge} />)}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Blockers({ alerts }: { alerts: DailyBriefing["blockerAlerts"] }) {
  if (alerts.length === 0) return <Notice tone="clear" title="Nothing is blocking you" />;
  const stalled = alerts.some((a) => a.severity === "stalled");
  return (
    <Notice tone={stalled ? "signal" : "amber"} title={stalled ? "Something you depend on is late" : "You are waiting for other work"}>
      <ul className="mt-1 space-y-1">{alerts.map((a) => <li key={`${a.workItemCode}-${a.blockedByCode}`}>{readableDates(a.message)}.</li>)}</ul>
    </Notice>
  );
}

function Standup({ summary }: { summary: DailyBriefing["standupSummary"] }) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const lines = [["Yesterday", summary.yesterday], ["Today", summary.today], ["Blockers", summary.blockers]] as const;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.map(([label, text]) => `• ${label}: ${text}`).join("\n"));
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h3 className="text-lg">Standup draft</h3>
        <Button onClick={copy} icon={copied === "yes" ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}>
          <span aria-live="polite">{copied === "yes" ? "Copied" : "Copy"}</span>
        </Button>
      </div>
      <ul className="list-disc space-y-1 pl-5">{lines.map(([label, text]) => <li key={label}><b>{label}:</b> {text}</li>)}</ul>
      {copied === "failed" && <p className="mt-2 text-sm text-signal">Your browser blocked copying. Select the text instead.</p>}
    </div>
  );
}

function Board() {
  const { api } = useSession();
  const { workspace, reload, can } = useWorkspace();
  const { project, me, workItems, members } = workspace;
  const [scope, setScope] = useState<"mine" | "everyone">("mine");
  /** Moves shown before the server has confirmed them. */
  const [pending, setPending] = useState<Record<string, string>>({});
  const [over, setOver] = useState<string | null>(null);
  const { error, run } = useAction();
  const canMove = can("work_items:edit");

  const byCode = useMemo(() => new Map(workItems.map((w) => [w.code, w])), [workItems]);
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members]);
  const cards = workItems
    .filter((w) => w.type !== "epic" && w.type !== "function" && (scope === "everyone" || w.assigneeMemberId === me.memberId))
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
        <h2 id="board" className="text-2xl">Board</h2>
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
                    <Card key={item.id} item={item} epic={epicOf(item, byCode)} assignee={names.get(item.assigneeMemberId ?? "")} canMove={canMove} onMove={(status) => move(item.id, status)} />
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

function Card({ item, epic, assignee, canMove, onMove }: {
  item: WorkItem; epic: WorkItem | undefined; assignee: string | undefined; canMove: boolean; onMove: (status: string) => void;
}) {
  const { workspace } = useWorkspace();
  const task = workspace.tasks.find((t) => t.code === item.waterfallTaskCode);
  return (
    <article
      draggable={canMove}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", item.id); e.dataTransfer.effectAllowed = "move"; }}
      className={`bg-sheet p-3 ${canMove ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      <p className="text-sm text-ink-soft">{ITEM_TYPES[item.type]} {item.code}{item.storyPoints !== null && `, ${points(item.storyPoints)}`}</p>
      <h4 className="mt-0.5 leading-snug font-bold"><WorkItemTitle code={item.code}>{item.title}</WorkItemTitle></h4>
      {item.milestoneImpact.length > 0 && <div className="mt-2 flex flex-wrap gap-1">{item.milestoneImpact.map((b) => <ImpactBadge key={b} badge={b} />)}</div>}
      <dl className="mt-2 text-sm">
        {epic && <div><dt className="inline text-ink-soft">Epic </dt><dd className="inline">{epic.title}</dd></div>}
        {task && <div><dt className="inline text-ink-soft">Task </dt><dd className="inline">{task.code} {task.name}</dd></div>}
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
