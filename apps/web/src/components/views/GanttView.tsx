"use client";
import { daysBetween, toIsoDate, type Workspace } from "@hybrid-pm/shared";
import { Network } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Button, Dialog, Empty, Field, Notice, PageHeader, PaidPlate } from "@/components/ui";
import { EntityLink, PaidImpact, useFocusedCode } from "@/components/ui/EntityLink";
import { entitiesOf } from "@/lib/entities";
import { amount, days, longDate, shortDate } from "@/lib/format";
import { createTimeline, type TimelineScale } from "@/lib/timeline";
import { useWorkspace } from "@/lib/workspace";

type Milestone = Workspace["milestones"][number];
type Task = Workspace["tasks"][number];
type Sprint = Workspace["sprints"][number];

/** `embedded` leaves out the page heading and narrows the labels, for the panel beside a conversation. */
export function GanttView({ embedded = false }: { embedded?: boolean }) {
  const { workspace, can } = useWorkspace();
  const { milestones, tasks, sprints, scheduleWarnings, project } = workspace;
  const [selected, setSelected] = useState<string | null>(null);
  const focused = useFocusedCode();
  useEffect(() => setSelected(null), [focused]);
  const today = toIsoDate(new Date());
  const scale = useMemo(
    () =>
      createTimeline([
        ...milestones.flatMap((m) => [m.plannedDate, m.derivedCompletionDate ?? m.plannedDate]),
        ...tasks.flatMap((t) => [t.plannedStart, t.plannedEnd]),
        ...sprints.flatMap((s) => [s.startDate, s.endDate]),
      ]),
    [milestones, tasks, sprints],
  );

  if (!scale) {
    return (
      <Empty title="This project has no plan yet">
        {can("plan:edit") ? (
          <><Link href={`/projects/new?project=${project.id}`} className="font-semibold underline">Import a workbook or plan with the coach</Link> to see the timeline.</>
        ) : "A Project Admin or Project Manager needs to add the plan first."}
      </Empty>
    );
  }
  const loose = sprints.filter((s) => !tasks.some((t) => t.code === s.waterfallTaskCode));
  const firstNode = tasks[0]?.code ?? milestones[0]?.code ?? null;
  return (
    <>
      {!embedded && <PageHeader
        title="Hybrid Gantt"
        intro="Each line runs to a milestone. Select anything on it to see what it depends on."
        actions={<Button icon={<Network aria-hidden className="size-4" />} onClick={() => setSelected(firstNode)}>Dependencies</Button>}
      />}
      {focused && !entitiesOf(workspace).has(focused) && (
        <div className="mb-5"><Notice tone="amber" title={`There is no ${focused} in this project`} /></div>
      )}
      <Collisions warnings={scheduleWarnings} onSelect={setSelected} />
      <Legend />
      <div className="overflow-x-auto bg-sheet" tabIndex={0} role="region" aria-label="Project timeline">
        <div className={`pb-4 [--labels:9.5rem] ${embedded ? "min-w-[46rem]" : "min-w-[60rem] sm:[--labels:17rem]"}`}>
          <Axis scale={scale} today={today} />
          {milestones.map((m) => (
            <MilestoneLine
              key={m.code} milestone={m} scale={scale} today={today} onSelect={setSelected}
              tasks={tasks.filter((t) => t.milestoneCode === m.code)} sprints={sprints}
            />
          ))}
          {loose.length > 0 && (
            <section>
              <Row label={<h2 className="text-base">Sprints without a task</h2>} scale={scale} today={today} />
              {loose.map((s) => <SprintRow key={s.code} sprint={s} scale={scale} today={today} />)}
            </section>
          )}
        </div>
      </div>
      {selected && <DependencyDrawer code={selected} onSelect={setSelected} onClose={() => setSelected(null)} />}
    </>
  );
}

function Collisions({ warnings, onSelect }: { warnings: Workspace["scheduleWarnings"]; onSelect: (code: string) => void }) {
  const { workspace } = useWorkspace();
  const canTrace = new Set([...workspace.tasks, ...workspace.workItems].map((n) => n.code));
  if (warnings.length === 0) return <div className="mb-5"><Notice tone="clear" title="Everything fits: no sprint or work item overruns its deadline" /></div>;
  const kinds = { sprint: "Sprint", work_item: "Work item", waterfall_task: "Task" };
  return (
    <div className="mb-5">
      <Notice tone="signal" title={`${warnings.length} schedule ${warnings.length === 1 ? "overrun" : "overruns"}`}>
        <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto">
          {warnings.map((w) => (
            <li key={`${w.entityCode}-${w.limitCode}`}>
              {kinds[w.entityType]}{" "}
              <EntityLink id={w.entityCode} />{" "}
              ends {shortDate(w.entityDate)}, {days(w.overrunDays)} after {w.limitType === "milestone" ? "milestone" : "task"} <EntityLink id={w.limitCode} /> ({shortDate(w.limitDate)}).{" "}
              {canTrace.has(w.entityCode) && <button type="button" onClick={() => onSelect(w.entityCode)} className="underline underline-offset-2">See what depends on it</button>}
            </li>
          ))}
        </ul>
      </Notice>
    </div>
  );
}

function Legend() {
  return (
    <ul className="mb-4 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-ink-soft">
      <li className="flex items-center gap-2"><span className="h-3 w-8 rounded-sm bg-signal" /> Critical path</li>
      <li className="flex items-center gap-2"><span className="h-3 w-8 rounded-sm bg-rail" /> Task with slack</li>
      <li className="flex items-center gap-2"><span className="h-1.5 w-8 bg-ink-soft" /> Sprint</li>
      <li className="flex items-center gap-2"><span className="size-4 rounded-full border-2 border-ink bg-sheet" /> Planned milestone</li>
      <li className="flex items-center gap-2"><PaidPlate>$</PaidPlate> Paid deliverable</li>
      <li className="flex items-center gap-2"><span className="h-4 w-1 bg-signal" /> Expected after the plan</li>
    </ul>
  );
}

function Row({ code, label, scale, today, children, tall = false }: {
  /** What the row stands for. The row is marked when a link points at it. */
  code?: string; label: React.ReactNode; scale: TimelineScale; today: string; children?: React.ReactNode; tall?: boolean;
}) {
  const showToday = today >= scale.start && today <= scale.end;
  const focused = useSearchParams().get("focus") === code && code !== undefined;
  return (
    <div data-entity={code} aria-current={focused || undefined} className="group grid grid-cols-[var(--labels)_minmax(0,1fr)] aria-[current=true]:bg-rail-pale aria-[current=true]:outline-3 aria-[current=true]:-outline-offset-3 aria-[current=true]:outline-rail">
      <div className="sticky left-0 z-20 flex items-center border-r border-line bg-sheet px-2 py-1 group-aria-[current=true]:bg-rail-pale sm:px-4">{label}</div>
      <div className={`relative ${tall ? "min-h-14" : "h-9"}`}>
        {scale.months.map((m) => <span key={m.date} className="absolute inset-y-0 w-px bg-line" style={{ left: `${m.left}%` }} />)}
        {showToday && <span className="absolute inset-y-0 w-px bg-ink-soft" style={{ left: `${scale.at(today)}%` }} />}
        {children}
      </div>
    </div>
  );
}

function Axis({ scale, today }: { scale: TimelineScale; today: string }) {
  const showToday = today >= scale.start && today <= scale.end;
  return (
    <div className="grid grid-cols-[var(--labels)_minmax(0,1fr)] border-b border-line text-[13px] text-ink-soft">
      <div className="sticky left-0 z-20 border-r border-line bg-sheet" />
      <div className="relative h-12">
        {scale.months.map((m) => (
          <span key={m.date} className="absolute bottom-1 pl-1.5" style={{ left: `${m.left}%` }}>
            {new Date(`${m.date}T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" })}
          </span>
        ))}
        {showToday && (
          <span className="absolute top-1 -translate-x-1/2 rounded-lg bg-ink px-1.5 text-on-ink" style={{ left: `${scale.at(today)}%` }}>Today</span>
        )}
      </div>
    </div>
  );
}

/** The milestone as a station at the end of its line, with the tasks and sprints that lead to it. */
function MilestoneLine({ milestone: m, tasks, sprints, scale, today, onSelect }: {
  milestone: Milestone; tasks: Task[]; sprints: Sprint[]; scale: TimelineScale; today: string; onSelect: (code: string) => void;
}) {
  const derived = m.derivedCompletionDate;
  const slip = derived ? daysBetween(m.plannedDate, derived) : 0;
  const lineStart = tasks.map((t) => t.plannedStart).sort()[0] ?? m.plannedDate;
  const station = scale.at(m.plannedDate);
  return (
    <section className="border-b border-line pt-2 pb-3">
      <Row
        tall code={m.code} scale={scale} today={today}
        label={
          <div>
            <button type="button" onClick={() => onSelect(m.code)} className="text-left hover:underline"><h2 className="text-base">{m.name}</h2></button>
            <p className="text-sm text-ink-soft"><EntityLink id={m.code} />, planned {shortDate(m.plannedDate)}</p>
          </div>
        }
      >
        {lineStart < m.plannedDate && (
          <span className="absolute top-1/2 h-0.5 -translate-y-1/2 bg-ink" style={{ left: `${scale.at(lineStart)}%`, width: `${station - scale.at(lineStart)}%` }} />
        )}
        {derived && slip > 0 && (
          <>
            <span className="absolute top-1/2 h-0 border-t-2 border-dotted border-signal -translate-y-1/2" style={{ left: `${station}%`, width: `${scale.at(derived) - station}%` }} />
            <span title={`Expected ${longDate(derived)}`} className="absolute top-3 bottom-3 w-0.5 bg-signal" style={{ left: `${scale.at(derived)}%` }} />
          </>
        )}
        <span title={`Planned ${longDate(m.plannedDate)}`} className={`absolute top-1/2 z-10 grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 border-ink text-xs font-semibold ${m.isPaidDeliverable ? "bg-plate text-plate-ink" : "bg-sheet"}`} style={{ left: `${station}%` }}>
          {m.isPaidDeliverable && "$"}
        </span>
        <p
          className={`absolute top-1/2 z-10 -translate-y-1/2 bg-sheet px-1 text-sm whitespace-nowrap ${station > 60 ? "-translate-x-full" : ""}`}
          style={station > 60 ? { left: `calc(${station}% - 1.4rem)` } : { left: `calc(${Math.max(station, derived && slip > 0 ? scale.at(derived) : 0)}% + 1.4rem)` }}
        >
          {m.isPaidDeliverable && <PaidPlate>{m.paymentAmount === null ? "$ Paid" : `$ ${amount(m.paymentAmount)}`}</PaidPlate>}{" "}
          {!derived ? "No tasks yet" : slip > 0 ? (
            <b className="text-signal">Expected {shortDate(derived)}, {days(slip)} late</b>
          ) : slip < 0 ? `Expected ${shortDate(derived)}, ${days(-slip)} to spare` : `Expected on time`}
        </p>
      </Row>
      {tasks.map((t) => (
        <div key={t.code}>
          <TaskRow task={t} scale={scale} today={today} onSelect={onSelect} />
          {sprints.filter((s) => s.waterfallTaskCode === t.code).map((s) => <SprintRow key={s.code} sprint={s} scale={scale} today={today} />)}
        </div>
      ))}
    </section>
  );
}

function TaskRow({ task: t, scale, today, onSelect }: { task: Task; scale: TimelineScale; today: string; onSelect: (code: string) => void }) {
  const { workspace: { workItems, project } } = useWorkspace();
  const work = workItems.filter((w) => w.waterfallTaskCode === t.code && w.type !== "epic" && w.type !== "function");
  const done = work.filter((w) => w.status === project.workflow.columns.at(-1)?.key).length;
  const progress = work.length > 0 ? `, ${done} of ${work.length} done` : "";
  const detail = `${t.name}, ${longDate(t.plannedStart)} to ${longDate(t.plannedEnd)}, ${days(t.durationDays)}${t.isCriticalPath ? ", critical path" : ""}${progress}`;
  return (
    <Row
      code={t.code} scale={scale} today={today}
      label={<span className={`truncate text-sm ${t.parentCode ? "pl-4 sm:pl-7" : "sm:pl-3"}`} title={t.name}><EntityLink id={t.code} /> {t.name}</span>}
    >
      <button
        type="button" onClick={() => onSelect(t.code)} title={detail} aria-label={detail}
        className={`absolute top-1/2 h-6 -translate-y-1/2 overflow-hidden rounded-sm px-2 text-left text-sm leading-6 font-semibold whitespace-nowrap text-on-ink hover:brightness-110 ${t.isCriticalPath ? "bg-signal" : "bg-rail"}`}
        style={scale.span(t.plannedStart, t.plannedEnd)}
      >
        {days(t.durationDays)}{progress}
      </button>
    </Row>
  );
}

function SprintRow({ sprint: s, scale, today }: { sprint: Sprint; scale: TimelineScale; today: string }) {
  const { workspace } = useWorkspace();
  const late = workspace.scheduleWarnings.some((w) => w.entityType === "sprint" && w.entityCode === s.code);
  return (
    <Row code={s.code} scale={scale} today={today} label={<span title={s.name} className="truncate pl-3 text-sm sm:pl-7 text-ink-soft"><EntityLink id={s.code} /> {s.name}, {shortDate(s.startDate)} to {shortDate(s.endDate)}</span>}>
      <span
        title={`${s.code}, ${longDate(s.startDate)} to ${longDate(s.endDate)}${late ? ", overruns its deadline" : ""}`}
        className={`absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-ink-soft ${late ? "border-r-8 border-signal" : ""}`}
        style={scale.span(s.startDate, s.endDate)}
      />
    </Row>
  );
}

function DependencyDrawer({ code, onSelect, onClose }: { code: string; onSelect: (code: string) => void; onClose: () => void }) {
  const { workspace } = useWorkspace();
  const { links, milestones, tasks, workItems } = workspace;
  const names = useMemo(
    () => new Map([
      ...milestones.map((m) => [m.code, m.name] as const),
      ...tasks.map((t) => [t.code, t.name] as const),
      ...workItems.map((w) => [w.code, w.title] as const),
    ]),
    [milestones, tasks, workItems],
  );
  const groups = [
    { title: "Blocked by", codes: links.filter((l) => l.targetCode === code && l.relationType === "blocks").map((l) => l.sourceCode), none: "Nothing blocks it." },
    { title: "Blocks", codes: links.filter((l) => l.sourceCode === code && l.relationType === "blocks").map((l) => l.targetCode), none: "It blocks nothing directly." },
    { title: "Delivers for", codes: links.filter((l) => l.sourceCode === code && l.relationType === "delivers_for").map((l) => l.targetCode), none: "It is not linked to a larger piece of work." },
    { title: "Delivered by", codes: links.filter((l) => l.targetCode === code && l.relationType === "delivers_for").map((l) => l.sourceCode), none: "No work is linked to it." },
  ];
  const nodeList = (codes: string[]) => (
    <ul className="space-y-1">
      {codes.map((c) => (
        <li key={c}>
          <EntityLink id={c} onNavigate={onClose} />{" "}
          <button type="button" title={`Show links for ${c}`} onClick={() => onSelect(c)} className="text-left underline decoration-line underline-offset-4 hover:decoration-ink">{names.get(c)}</button>
        </li>
      ))}
    </ul>
  );
  return (
    <Dialog side title="Dependencies" onClose={onClose}>
      <Field label="Show links for">
        <select value={code} onChange={(e) => onSelect(e.target.value)} className="control">
          <optgroup label="Milestones">{milestones.map((m) => <option key={m.code} value={m.code}>{m.code} {m.name}</option>)}</optgroup>
          <optgroup label="Waterfall tasks">{tasks.map((t) => <option key={t.code} value={t.code}>{t.code} {t.name}</option>)}</optgroup>
          <optgroup label="Work items">{workItems.map((w) => <option key={w.code} value={w.code}>{w.code} {w.title}</option>)}</optgroup>
        </select>
      </Field>
      <div className="mt-6"><PaidImpact code={code} onNavigate={onClose} /></div>
      {groups.map(({ title, codes, none }) => (
        <section key={title} className="mt-6">
          <h3 className="mb-1.5">{title}</h3>
          {codes.length > 0 ? nodeList([...new Set(codes)]) : <p className="text-ink-soft">{none}</p>}
        </section>
      ))}
    </Dialog>
  );
}
