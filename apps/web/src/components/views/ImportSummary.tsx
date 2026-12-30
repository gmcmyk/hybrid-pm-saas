"use client";
import type { ImportSuccess } from "@hybrid-pm/shared";
import Link from "next/link";
import { Notice } from "@/components/ui";
import { LinkedText } from "@/components/ui/EntityLink";
import { readableDates } from "@/lib/format";
import { useWorkspace } from "@/lib/workspace";

export function ImportSummary({ result }: { result: ImportSuccess }) {
  const { workspace } = useWorkspace();
  const c = result.imported;
  const notes = [...result.scheduleWarnings.map((w) => w.message), ...result.assigneeWarnings.map((w) => `Row ${w.rowNumber}: ${w.message}`)];
  return (
    <div className="space-y-3">
      <Notice tone="clear" title="The plan is in the project">
        Added {c.milestones} milestones, {c.waterfallTasks} tasks, {c.releaseTrains} release trains, {c.sprints} sprints, {c.workItems} work items and {c.dependencies} dependencies.{" "}
        <Link href={`/projects/${workspace.project.id}/gantt`} className="font-semibold underline">Open the timeline</Link>
      </Notice>
      {notes.length > 0 && (
        <Notice tone="amber" title="Worth checking">
          <ul className="mt-1 max-h-48 list-disc space-y-1 overflow-y-auto pl-5">{notes.map((n) => <li key={n}><LinkedText text={readableDates(n)} /></li>)}</ul>
        </Notice>
      )}
    </div>
  );
}
