"use client";
import type { DailyBriefing } from "@hybrid-pm/shared";
import { Check, Copy, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button, Empty, Notice } from "@/components/ui";
import { EntityLink, ImpactBadge, LinkedText } from "@/components/ui/EntityLink";
import { WorkItemTitle } from "@/components/WorkItemPanel";
import { getBriefing } from "@/lib/briefing";
import { readableDates, shortDate } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

export function TriageCard() {
  const { api } = useSession();
  const { workspace: { project, me } } = useWorkspace();
  const { busy, error, run } = useAction();
  const [briefing, setBriefing] = useState<DailyBriefing | null>(null);
  const load = useCallback((fresh: boolean) => run(async () => {
    setBriefing(await getBriefing(api, project.id, me.memberId, { fresh }));
  }), [api, me.memberId, project.id, run]);
  useEffect(() => void load(false), [load]);

  return (
    <section aria-labelledby="today" className="mb-10 bg-sheet">
      <header className="flex flex-wrap items-center justify-between gap-3 bg-ink px-5 py-3 text-white">
        <h2 id="today" className="text-xl">
          Today{briefing?.currentSprint && <span className="font-normal"> in <EntityLink code={briefing.currentSprint.code} className="underline focus-visible:outline-white">{briefing.currentSprint.name}</EntityLink>, which ends {shortDate(briefing.currentSprint.endDate)}</span>}
        </h2>
        <button type="button" disabled={busy} onClick={() => load(true)} className="flex min-h-9 items-center gap-2 rounded-[3px] px-2 font-bold hover:bg-rail focus-visible:outline-white disabled:opacity-60">
          <RefreshCw aria-hidden className={`size-4 ${busy ? "animate-spin" : ""}`} /> {busy ? "Preparing your briefing" : "Refresh"}
        </button>
      </header>
      <div className="p-5">
        {error && <Notice tone="signal" title="Your briefing did not load">{error}</Notice>}
        {!briefing && !error && <p role="status">Working out what matters most today.</p>}
        {briefing && <Briefing briefing={briefing} />}
      </div>
    </section>
  );
}

/** Priorities, blockers and the standup draft. They sit side by side where there is room. */
export function Briefing({ briefing }: { briefing: DailyBriefing }) {
  return (
    <div className="@container">
      {!briefing.aiGenerated && briefing.topPriorities.length > 0 && (
        <p className="mb-4 text-sm text-ink-soft">The AI model is not available, so the wording is basic. Priorities and warnings are exact.</p>
      )}
      <div className="grid gap-8 @4xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Priorities briefing={briefing} />
        <div className="space-y-6">
          <Blockers alerts={briefing.blockerAlerts} />
          <Standup summary={briefing.standupSummary} />
        </div>
      </div>
    </div>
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
              <p className="font-bold"><WorkItemTitle code={p.workItemCode}>{p.title}</WorkItemTitle> <EntityLink code={p.workItemCode} className="font-normal text-ink-soft" /></p>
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
      <ul className="mt-1 space-y-1">{alerts.map((a) => <li key={`${a.workItemCode}-${a.blockedByCode}`}><LinkedText text={readableDates(a.message)} />.</li>)}</ul>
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
      <ul className="list-disc space-y-1 pl-5">{lines.map(([label, text]) => <li key={label}><b>{label}:</b> <LinkedText text={text} /></li>)}</ul>
      {copied === "failed" && <p className="mt-2 text-sm text-signal">Your browser blocked copying. Select the text instead.</p>}
    </div>
  );
}
