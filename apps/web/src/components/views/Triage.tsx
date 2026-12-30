"use client";
import type { DailyBriefing } from "@hybrid-pm/shared";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Button, Empty, Notice } from "@/components/ui";
import { EntityLink, LinkedText, TopImpact } from "@/components/ui/EntityLink";
import { readableDates, shortDate } from "@/lib/format";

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
      <h3 className="mb-2 text-base">Focus, in this order</h3>
      <ol className="divide-y divide-line">
        {briefing.topPriorities.map((p, i) => (
          <li key={p.workItemCode} className="grid grid-cols-[2rem_minmax(0,1fr)] py-3 first:pt-0">
            <span className="leading-normal text-ink-soft">{i + 1}</span>
            <div>
              <p className="font-semibold"><EntityLink id={p.workItemCode} className="hover:underline">{p.title}</EntityLink> <EntityLink id={p.workItemCode} className="font-normal text-ink-soft" /></p>
              <p>{p.nextAction}</p>
              <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-sm">
                {p.dueDate && <span className={p.isOverdue ? "font-semibold text-signal" : ""}>{p.isOverdue ? "Overdue since" : "Due"} {shortDate(p.dueDate)}</span>}
                <TopImpact badges={p.milestoneImpact} />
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
        <h3 className="text-base">Standup draft</h3>
        <Button onClick={copy} icon={copied === "yes" ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}>
          <span aria-live="polite">{copied === "yes" ? "Copied" : "Copy"}</span>
        </Button>
      </div>
      <ul className="list-disc space-y-1 pl-5">{lines.map(([label, text]) => <li key={label}><b>{label}:</b> <LinkedText text={text} /></li>)}</ul>
      {copied === "failed" && <p className="mt-2 text-sm text-signal">Your browser blocked copying. Select the text instead.</p>}
    </div>
  );
}
