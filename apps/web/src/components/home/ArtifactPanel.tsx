"use client";
import type { ImportResult } from "@hybrid-pm/shared";
import { Maximize2, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button, Notice } from "@/components/ui";
import { DraftPlan } from "@/components/views/DraftPlan";
import { ExcelImport, ImportOutcome } from "@/components/views/ExcelImport";
import { GanttView } from "@/components/views/GanttView";
import { ProposalDialog, WsjfTable } from "@/components/views/ReleaseTrainsView";
import { Briefing } from "@/components/views/Triage";
import type { Artifact, Thread } from "@/lib/thread";
import { useWorkspace } from "@/lib/workspace";

export const ARTIFACTS: Record<Artifact["kind"], { title: string; path: (projectId: string) => string }> = {
  gantt: { title: "Hybrid Gantt", path: (id) => `/projects/${id}/gantt` },
  trains: { title: "Release trains by WSJF", path: (id) => `/projects/${id}/release-trains` },
  triage: { title: "Daily briefing", path: () => "/tasks/today" },
  coach: { title: "Draft plan", path: (id) => `/projects/new?project=${id}` },
  import: { title: "Excel import", path: (id) => `/projects/${id}/onboarding` },
};

/** The live view beside the conversation. It is the same component as the full page, on the same data. */
export function ArtifactPanel({ artifact, thread, onClose, onCommitted, onImported, onPlanSaved }: {
  artifact: Artifact; thread: Thread; onClose: () => void;
  onCommitted: (result: ImportResult) => void;
  onImported: (result: ImportResult) => Promise<void>;
  onPlanSaved: (message: string) => Promise<void>;
}) {
  const { workspace: { project } } = useWorkspace();
  const { title, path } = ARTIFACTS[artifact.kind];
  return (
    <section aria-label={title} className="flex h-full min-w-0 flex-col">
      <header className="flex items-center gap-1 border-b border-line bg-sheet py-2 pr-2 pl-5">
        <h2 className="mr-auto truncate text-base">{title}</h2>
        <Link href={path(project.id)} className="inline-flex min-h-9 items-center gap-2 rounded-lg px-3 text-[13.5px] hover:bg-hover">
          <Maximize2 aria-hidden className="size-4" /> Open the page
        </Link>
        <button type="button" onClick={onClose} aria-label={`Close ${title}`} title="Close" className="grid size-10 place-items-center rounded-md hover:bg-hover">
          <X aria-hidden className="size-5" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">
        {artifact.kind === "gantt" && <GanttView embedded />}
        {artifact.kind === "trains" && <Trains proposal={artifact.proposal} onSaved={onPlanSaved} />}
        {artifact.kind === "triage" && <div><Briefing briefing={artifact.briefing} /></div>}
        {artifact.kind === "coach" && (
          <div>
            <DraftPlan state={thread.draft} busy={thread.pending !== null} committed={thread.committed} onCommitted={onCommitted} />
          </div>
        )}
        {artifact.kind === "import" && (artifact.result
          ? <div><ImportOutcome result={artifact.result} onResult={onImported} /></div>
          : <ExcelImport />)}
      </div>
    </section>
  );
}

function Trains({ proposal, onSaved }: { proposal: Extract<Artifact, { kind: "trains" }>["proposal"]; onSaved: (message: string) => Promise<void> }) {
  const [reviewing, setReviewing] = useState(false);
  return (
    <div className="space-y-5">
      {proposal && (
        <Notice tone="info" title={`AI proposes ${proposal.releaseTrains.length} release trains and ${proposal.sprints.length} sprints`}>
          <p>The table below shows the plan as it is now. Nothing changes until you save the proposal.</p>
          <Button variant="primary" className="mt-3" onClick={() => setReviewing(true)}>Review the proposed plan</Button>
        </Notice>
      )}
      <WsjfTable />
      {proposal && reviewing && (
        <ProposalDialog proposal={proposal} onClose={() => setReviewing(false)} onApplied={async (message) => { setReviewing(false); await onSaved(message); }} />
      )}
    </div>
  );
}
