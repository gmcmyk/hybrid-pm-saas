"use client";
import { traceUpstreamImpact, type Workspace } from "@hybrid-pm/shared";
import { TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { type MouseEvent, type ReactNode, useEffect, useId, useMemo, useState } from "react";
import { entitiesOf, type Entity, entityHref, type EntityType, splitCodes } from "@/lib/entities";
import { amount, ITEM_TYPES, longDate, points, shortDate } from "@/lib/format";
import { useSession } from "@/lib/session";
import { useOptionalWorkspace, useWorkspace, useWorkspaces } from "@/lib/workspace";
import { PaidPlate } from "../ui";

const TYPES: Record<Exclude<EntityType, "epic" | "issue">, string> = {
  project: "Project", milestone: "Milestone", task: "Waterfall task", train: "Release train", sprint: "Sprint",
};

/** What the preview says under the name. */
function describe(workspace: Workspace, { type, code }: Entity): { kind: string; facts: string } {
  const kind = type === "epic" || type === "issue" ? "" : TYPES[type];
  switch (type) {
    case "milestone": {
      const m = workspace.milestones.find((x) => x.code === code);
      return { kind, facts: m ? `Planned ${longDate(m.plannedDate)}${m.isPaidDeliverable ? ", paid deliverable" : ""}` : "" };
    }
    case "task": {
      const t = workspace.tasks.find((x) => x.code === code);
      return { kind, facts: t ? `${shortDate(t.plannedStart)} to ${shortDate(t.plannedEnd)}${t.isCriticalPath ? ", critical path" : ""}` : "" };
    }
    case "train": {
      const t = workspace.releaseTrains.find((x) => x.code === code);
      return { kind, facts: t?.wsjfScore == null ? "No WSJF score" : `WSJF score ${t.wsjfScore}` };
    }
    case "sprint": {
      const s = workspace.sprints.find((x) => x.code === code);
      return { kind, facts: s ? `${shortDate(s.startDate)} to ${shortDate(s.endDate)}` : "" };
    }
    case "epic":
    case "issue": {
      const w = workspace.workItems.find((x) => x.code === code);
      if (!w) return { kind, facts: "" };
      const status = workspace.project.workflow.columns.find((c) => c.key === w.status)?.name ?? w.status;
      return {
        kind: ITEM_TYPES[w.type],
        facts: [status, w.storyPoints !== null && points(w.storyPoints), w.derivedDueDate && `due ${shortDate(w.derivedDueDate)}`].filter(Boolean).join(", "),
      };
    }
    case "project": return { kind, facts: "" };
  }
}

const LINK = "rounded-sm underline-offset-2 hover:underline focus-visible:underline";
/** For links that stand on their own in a row. */
export const PILL = "inline-block max-w-40 truncate rounded-md bg-paper px-2 py-0.5 text-[13px] text-ink-soft hover:bg-hover hover:text-ink";

/**
 * A mention that leads to its canonical page. `id` is the project's own code, or the project id
 * for a project. Without a `type`, the code is looked up. A code that is not saved yet, such as a
 * row in a draft, shows its row on the page instead.
 */
export function EntityLink({ type, id, projectId, children, className = "font-semibold", newTab = false, onNavigate }: {
  type?: EntityType;
  id: string;
  /** Only needed outside a project's own pages. */
  projectId?: string;
  /** Shown instead of the bare code. */
  children?: ReactNode;
  className?: string;
  /** For places that would lose unsaved work if you left them. */
  newTab?: boolean;
  /** Runs before going to another page, for example to close a panel. */
  onNavigate?: () => void;
}) {
  const { user } = useSession();
  const { entries } = useWorkspaces();
  const here = useOptionalWorkspace()?.workspace.project.id;
  const tip = useTip();
  const owner = type === "project" ? id : projectId ?? here;
  const workspace = owner ? entries[owner]?.data : null;
  const projectName = user.memberships.find((m) => m.projectId === id)?.projectName;
  const entity: Entity | undefined =
    type === "project" ? { type, code: id, name: projectName ?? "Project", href: entityHref(id, type, id) }
    : (workspace && entitiesOf(workspace).get(id))
      ?? (type && owner ? { type, code: id, name: id, href: entityHref(owner, type, id) } : undefined);

  if (!entity) {
    return (
      <>
        <button type="button" {...tip.trigger} onClick={(e) => showRow(id, e.currentTarget)} className={`text-left ${LINK} ${className}`}>
          {children ?? id}
        </button>
        {tip.show(<>{id} is not saved in the project yet. Select it to find its row here.</>)}
      </>
    );
  }
  const onClick = (event: MouseEvent) => {
    tip.hide();
    if (newTab || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; // This page stays open.
    onNavigate?.();
  };
  const about = workspace ? describe(workspace, entity) : null;
  return (
    <>
      <Link href={entity.href} {...tip.trigger} onClick={onClick} className={`${LINK} ${className}`} {...(newTab && { target: "_blank" })}>
        {children ?? (type === "project" ? entity.name : id)}
      </Link>
      {tip.show(
        type === "project"
          ? <><b className="block">{entity.name}</b>Open the project</>
          : <><b className="block">{entity.name}</b>{about?.kind} {id}<span className="block">{about?.facts}</span></>,
      )}
    </>
  );
}

/** Scrolls to the row that defines an unsaved code, or to the first other mention of it. */
function showRow(code: string, from: HTMLElement) {
  const rows = [...document.querySelectorAll<HTMLElement>(`[data-entity="${CSS.escape(code)}"]`)];
  const row = rows.find((r) => r.checkVisibility() && !r.contains(from)) ?? rows[0];
  row?.scrollIntoView({ block: "center" });
  row?.animate([{ backgroundColor: "var(--color-rail-pale)" }, { backgroundColor: "transparent" }], { duration: 1600 });
}

/** A preview that sits in the browser's top layer, so tables and dialogs cannot cut it off. */
function useTip() {
  const id = useId();
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const open = (target: HTMLElement) => {
    const box = target.getClientRects()[0] ?? target.getBoundingClientRect();
    const left = Math.max(8, Math.min(box.left, window.innerWidth - 296));
    setAt(box.bottom + 110 > window.innerHeight ? { left, bottom: window.innerHeight - box.top + 6 } : { left, top: box.bottom + 6 });
  };
  const hide = () => setAt(null);
  useEffect(() => {
    if (!at) return;
    window.addEventListener("scroll", hide, true);
    return () => window.removeEventListener("scroll", hide, true);
  }, [at]);
  return {
    hide,
    trigger: {
      "aria-describedby": at ? id : undefined,
      onMouseEnter: (e: MouseEvent<HTMLElement>) => open(e.currentTarget),
      onMouseLeave: hide,
      onFocus: (e: React.FocusEvent<HTMLElement>) => { if (e.currentTarget.matches(":focus-visible")) open(e.currentTarget); },
      onBlur: hide,
    },
    show: (content: ReactNode) => at && (
      <span
        id={id} role="tooltip" popover="manual" ref={(el) => { if (el && !el.matches(":popover-open")) el.showPopover(); }}
        style={{ ...at, right: "auto", ...(at.top === undefined ? { top: "auto" } : { bottom: "auto" }) }}
        className="pointer-events-none fixed m-0 w-max max-w-72 rounded-md bg-ink px-3 py-2 text-left text-sm leading-snug font-normal whitespace-normal text-on-ink"
      >
        {content}
      </span>
    ),
  };
}

/** A message from the engine or an agent, with every code in it linked. */
export function LinkedText({ text, newTab = false, draftCodes = [] }: {
  text: string; newTab?: boolean;
  /** Codes that are not saved yet, but are shown somewhere on the page. */
  draftCodes?: readonly string[];
}) {
  const { workspace } = useWorkspace();
  const parts = useMemo(() => splitCodes(text, new Set([...entitiesOf(workspace).keys(), ...draftCodes])), [text, workspace, draftCodes]);
  return <>{parts.map((p, i) => (p.isCode ? <EntityLink key={i} id={p.text} newTab={newTab} /> : p.text))}</>;
}

/** Several codes, separated by commas. */
export function EntityList({ codes, newTab = false }: { codes: readonly string[]; newTab?: boolean }) {
  return <>{codes.map((code, i) => <span key={`${code}-${i}`}>{i > 0 && ", "}<EntityLink id={code} newTab={newTab} /></span>)}</>;
}

/** Badges come from the engine as "Blocks Paid Deliverable MS-2" or "Blocks Critical Path WF-2". */
export function ImpactBadge({ badge }: { badge: string }) {
  const { workspace } = useWorkspace();
  const code = [...entitiesOf(workspace).keys()].filter((c) => badge.endsWith(` ${c}`)).sort((a, b) => b.length - a.length)[0];
  const isPaid = badge.startsWith("Blocks Paid");
  const plate = (
    <span className={`inline-flex items-center gap-1 rounded-md px-1.5 text-[13px] font-medium whitespace-nowrap ${isPaid ? "bg-plate text-plate-ink" : "bg-signal-pale text-signal"}`}>
      {isPaid ? <span aria-hidden>$</span> : <TriangleAlert aria-hidden className="size-3 shrink-0" />}
      <span className="sr-only">{code ? badge.slice(0, -code.length) : ""}</span>{code ?? badge}
    </span>
  );
  return code ? <EntityLink id={code} className="inline-flex">{plate}</EntityLink> : plate;
}

/** The one badge that matters most: a payment, or else the critical path. */
export function TopImpact({ badges }: { badges: readonly string[] }) {
  const top = badges.find((b) => b.startsWith("Blocks Paid")) ?? badges[0];
  return top ? <ImpactBadge badge={top} /> : null;
}

/** The paid milestones that slip if this one does, and how they are connected. */
export function PaidImpact({ code, onNavigate }: { code: string; onNavigate?: () => void }) {
  const { workspace: { links, milestones } } = useWorkspace();
  const impact = useMemo(
    () => traceUpstreamImpact(
      code,
      links.map((l) => ({ sourceId: l.sourceCode, targetId: l.targetCode, relationType: l.relationType })),
      milestones.map((m) => ({ id: m.code, isPaidDeliverable: m.isPaidDeliverable, paymentAmount: m.paymentAmount })),
    ),
    [code, links, milestones],
  );
  const isPaidMilestone = milestones.some((m) => m.code === code && m.isPaidDeliverable);
  const go = onNavigate && { onNavigate };
  return (
    <section className="rounded-xl bg-paper p-4">
      <h3 className="mb-2">If {code} slips</h3>
      {impact.threatenedPaidMilestones.length === 0 ? (
        <p>{isPaidMilestone ? "It is a paid milestone itself. No later one depends on it." : "No paid milestone depends on it."}</p>
      ) : (
        <ul className="space-y-3">
          {impact.threatenedPaidMilestones.map((m) => (
            <li key={m.milestoneId}>
              <PaidPlate>{m.paymentAmount === null ? "$ Paid" : `$ ${amount(m.paymentAmount)}`}</PaidPlate>{" "}
              <EntityLink id={m.milestoneId} {...go} /> {milestones.find((x) => x.code === m.milestoneId)?.name}
              <span className="block text-sm text-ink-soft">
                Through {m.path.map((step, i) => <span key={step}>{i > 0 && ", "}<EntityLink id={step} className="" {...go} /></span>)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {impact.totalPaymentAtRisk > 0 && <p className="mt-3 font-semibold">{amount(impact.totalPaymentAtRisk)} in payments at risk</p>}
    </section>
  );
}

/** The code a link asked to show, scrolled into view. Rows mark themselves with `data-entity`. */
export function useFocusedCode(): string | null {
  const code = useSearchParams().get("focus");
  useEffect(() => {
    if (code) document.querySelector(`[data-entity="${CSS.escape(code)}"]`)?.scrollIntoView({ block: "center" });
  }, [code]);
  return code;
}
