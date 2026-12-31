"use client";
import { type DraftWorkbook, type ImportResult, isDraftReady } from "@hybrid-pm/shared";
import { Circle, CircleCheck } from "lucide-react";
import { useMemo } from "react";
import { Button, Notice } from "@/components/ui";
import { EntityList, LinkedText } from "@/components/ui/EntityLink";
import { codesInDraft, type CoachState } from "@/lib/coach";
import { readableDates } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import { ImportSummary } from "./ImportSummary";

const CHECKLIST: [keyof CoachState["completenessChecklist"], string][] = [
  ["hasMilestones", "Milestones"], ["hasWaterfallTasks", "Waterfall tasks"], ["hasEpicsAndStories", "Epics and stories"],
  ["hasDependencies", "Dependencies"], ["readyToCommit", "Ready to commit"],
];
/** The columns worth previewing, in reading order. */
const PREVIEW: { key: keyof DraftWorkbook; title: string; columns: [string, string][] }[] = [
  { key: "milestones", title: "Milestones", columns: [["milestone_code", "Code"], ["name", "Name"], ["planned_date", "Date"], ["payment_amount", "Payment"]] },
  { key: "waterfall_tasks", title: "Waterfall tasks", columns: [["waterfall_task_code", "Code"], ["name", "Name"], ["planned_start", "Start"], ["planned_end", "End"], ["blocked_by_codes", "Blocked by"]] },
  { key: "release_trains", title: "Release trains", columns: [["release_train_code", "Code"], ["name", "Name"], ["milestone_code", "Milestone"]] },
  { key: "sprints", title: "Sprints", columns: [["sprint_code", "Code"], ["name", "Name"], ["start_date", "Start"], ["end_date", "End"]] },
  { key: "work_items", title: "Work items", columns: [["work_item_code", "Code"], ["type", "Type"], ["title", "Title"], ["sprint_code", "Sprint"], ["blocked_by_codes", "Blocked by"]] },
];
const display = (value: unknown) =>
  value === null || value === undefined || value === "" ? "" : Array.isArray(value) ? value.join(", ") : String(value).replaceAll("_", " ");

/** The coach's draft: what is complete, what is still open, and the button that saves it to the project. */
export function DraftPlan({ state, busy, committed, onCommitted }: {
  state: CoachState | null;
  /** While the coach is answering. */
  busy: boolean;
  committed: ImportResult | null;
  /** Called with the outcome, after the project has been reloaded. */
  onCommitted: (result: ImportResult) => void;
}) {
  const { api } = useSession();
  const { workspace: { project }, reload } = useWorkspace();
  const commit = useAction();
  const draftCodes = useMemo(() => codesInDraft(state), [state]);
  // Worked out here too, so a draft kept from an earlier session follows the current rule.
  const ready = state !== null && isDraftReady(state.updatedDraftWorkbook, state.draftIssues);
  const save = () => commit.run(async () => {
    if (!state) return;
    const result = await api.coachCommit(project.id, state.updatedDraftWorkbook);
    if (result.ok) await reload();
    onCommitted(result);
  });
  return (
    <>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5">
        {CHECKLIST.map(([key, label]) => {
          const done = key === "readyToCommit" ? ready : state?.completenessChecklist[key] ?? false;
          return (
            <li key={key} className={`flex items-center gap-1.5 ${done ? "font-semibold text-clear" : "text-ink-soft"}`}>
              {done ? <CircleCheck aria-hidden className="size-5" /> : <Circle aria-hidden className="size-5" />}
              {label}<span className="sr-only">{done ? ", done" : ", not yet"}</span>
            </li>
          );
        })}
      </ul>
      {state ? <Preview draft={state.updatedDraftWorkbook} /> : <p className="mt-3 text-ink-soft">The draft appears here as you talk.</p>}
      <div className="mt-4 space-y-3">
        {state && state.draftIssues.length > 0 && (
          <Notice tone="amber" title="Still open">
            <ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5">
              {state.draftIssues.map((e, i) => <li key={i}>{e.rowNumber !== null && `${e.sheet} row ${e.rowNumber}, ${e.field}: `}<LinkedText text={e.message} draftCodes={draftCodes} /></li>)}
            </ul>
          </Notice>
        )}
        {state && state.scheduleWarnings.length > 0 && (
          <Notice tone="amber" title="The dates do not fit yet"><ul className="mt-1 max-h-40 list-disc overflow-y-auto pl-5">{state.scheduleWarnings.map((w) => <li key={w.message}><LinkedText text={readableDates(w.message)} draftCodes={draftCodes} /></li>)}</ul></Notice>
        )}
        {commit.error && <Notice tone="signal" title="The plan was not committed">{commit.error}</Notice>}
        {committed?.ok && <ImportSummary result={committed} />}
        {committed && !committed.ok && (
          <Notice tone="signal" title="The plan was not committed">
            {committed.reason === "dependency_cycle" ? <LinkedText text={committed.message} draftCodes={draftCodes} /> : (
              <ul className="list-disc pl-5">{committed.errors.map((e, i) => <li key={i}>{e.sheet}{e.rowNumber !== null && ` row ${e.rowNumber}`}: <LinkedText text={e.message} draftCodes={draftCodes} /></li>)}</ul>
            )}
          </Notice>
        )}
        <Button variant="primary" busy={commit.busy} disabled={!ready || busy} onClick={save}>Commit project to workspace</Button>
        {ready && <p className="text-sm text-ink-soft">This puts the plan on your board. Any part above that is not ticked is optional.</p>}
      </div>
    </>
  );
}

function Cell({ column, value }: { column: string; value: unknown }) {
  const isCode = column.endsWith("_code") || column === "blocked_by_codes";
  const codes = Array.isArray(value) ? value.map(String) : typeof value === "string" && value ? value.split(/\s*[,;]\s*/) : [];
  return isCode && codes.length > 0 ? <EntityList codes={codes} /> : <>{display(value)}</>;
}

function Preview({ draft }: { draft: DraftWorkbook }) {
  return (
    <div className="mt-3 max-h-[28rem] space-y-5 overflow-auto">
      {PREVIEW.map(({ key, title, columns }) => {
        const rows = draft[key] ?? [];
        if (rows.length === 0) return null;
        return (
          <table key={key} className="table-plain">
            <caption className="pb-1 text-left font-semibold">{title}</caption>
            <thead><tr>{columns.map(([column, label]) => <th key={column}>{label}</th>)}</tr></thead>
            <tbody>{rows.map((row, i) => <tr key={i} data-entity={String(row[columns[0]![0]] ?? "")}>{columns.map(([column]) => <td key={column}><Cell column={column} value={row[column]} /></td>)}</tr>)}</tbody>
          </table>
        );
      })}
    </div>
  );
}
