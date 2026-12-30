"use client";
import { type AiCapability, type ImportResult, toIsoDate, type Workspace } from "@hybrid-pm/shared";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Notice } from "@/components/ui";
import { LinkedText } from "@/components/ui/EntityLink";
import { errorMessage } from "@/lib/apiClient";
import { detectIntent, type Intent, summarizeRisks, summarizeTrains } from "@/lib/assistant";
import { getBriefing } from "@/lib/briefing";
import { askCoach, codesInDraft, EMPTY_CONVERSATION, loadCoach, saveCoach } from "@/lib/coach";
import { entitiesOf, splitCodes } from "@/lib/entities";
import { readableDates } from "@/lib/format";
import { myTasks, openWork } from "@/lib/priorities";
import { useSession } from "@/lib/session";
import { type Artifact, type Turn, useThread } from "@/lib/thread";
import { useWorkspace } from "@/lib/workspace";
import { ArtifactPanel, ARTIFACTS } from "./ArtifactPanel";
import { Composer } from "./Composer";

const STARTERS: { intent: Intent; prompt: string; needs?: Workspace["me"]["permissions"] }[] = [
  { intent: "risks", prompt: "Show paid milestone risks" },
  { intent: "coach", prompt: "Build a new project with AI", needs: ["plan:edit"] },
  { intent: "plan_trains", prompt: "Plan Release Trains by WSJF", needs: ["backlog:edit", "plan:edit"] },
  { intent: "trains", prompt: "Show Release Trains by WSJF" },
  { intent: "triage", prompt: "Summarize my tasks today" },
];
const CAPABILITY: Partial<Record<Artifact["kind"], AiCapability>> = {
  coach: "project_architect", import: "ingestion_validation", triage: "daily_assistant",
};

/** Draft codes can only be found while the draft is on screen. */
const NO_CODES: readonly string[] = [];

/** A prompt box that becomes a conversation with a live view beside it. */
export function HomeCanvas({ inProject = false }: { inProject?: boolean }) {
  const { api, user } = useSession();
  const { workspace, reload, can } = useWorkspace();
  const { project, me } = workspace;
  const { thread, change, reset } = useThread(`${user.id}:${project.id}`);
  const [text, setText] = useState("");
  const { turns, pending, artifact, coaching } = thread;
  const draftCodes = useMemo(() => codesInDraft(thread.draft), [thread.draft]);

  const say = (turn: Omit<Turn, "role">) => change((old) => ({
    pending: null,
    turns: [...old.turns, { role: "assistant", ...turn }],
    ...(turn.artifact && { artifact: turn.artifact }),
  }));

  /** Each intent goes to the agent or view that covers it. There is no general-purpose chat behind this box. */
  const answer = async (prompt: string, intent: Intent | null, isStarter: boolean): Promise<void> => {
    const mayPlanTrains = can("backlog:edit", "plan:edit");
    if (intent !== "coach") change({ coaching: false });
    switch (intent) {
      case "risks":
        return say({ text: summarizeRisks(workspace), artifact: { kind: "gantt" } });
      case "plan_trains":
        if (mayPlanTrains && workspace.workItems.length > 0) {
          change({ pending: "Planning trains and sprints. This can take a minute.", artifact: { kind: "trains", proposal: null } });
          const proposal = await api.proposeTrains(project.id);
          return say({ text: `${readableDates(proposal.summary)}\n\nReview the proposal before saving it. Nothing has changed yet.`, artifact: { kind: "trains", proposal } });
        }
        return say({
          text: `${summarizeTrains(workspace)}\n\n${mayPlanTrains ? "There is no backlog to plan yet." : "Your role can view the trains but not plan them."}`,
          artifact: { kind: "trains", proposal: null },
        });
      case "trains":
        return say({ text: summarizeTrains(workspace), artifact: { kind: "trains", proposal: null } });
      case "triage": {
        change({ pending: "Working out what matters most today." });
        const briefing = await getBriefing(api, project.id, me.memberId);
        const [first] = briefing.topPriorities;
        const waiting = new Set(briefing.blockerAlerts.map((a) => a.blockedByCode)).size;
        return say({
          text: first
            ? `Start with ${first.workItemCode}. ${first.nextAction}\n\n${waiting === 0 ? "Nothing is blocking you." : `${waiting} ${waiting === 1 ? "thing you depend on is" : "things you depend on are"} not finished.`}`
            : "Nothing is assigned to you. Pick something from the board, or ask your Product Owner what is next.",
          artifact: { kind: "triage", briefing },
        });
      }
      case "import":
        if (!can("plan:edit")) return say({ text: "Your role cannot import a plan. Ask a Project Admin for the permission to edit it." });
        return say({ text: "Choose the workbook here, or with the plus button in the prompt box. If a row has a problem, AI can suggest a fix and nothing is imported until you approve it.", artifact: { kind: "import", result: null } });
      case "coach": {
        if (!can("plan:edit")) return say({ text: "Your role cannot edit the plan, so the planning coach is not available. Ask a Project Admin for the permission." });
        const earlier = loadCoach(user.id, project.id);
        if (isStarter) {
          change({ coaching: true, draft: earlier.state, committed: null });
          return say({
            text: `${earlier.messages.length > 0 ? "Your earlier draft is still here, so carry on where you left off." : "Tell me the goal, the date you begin, and any payments tied to a delivery. Write dates in full, such as 1 March 2027."}\n\nThe plan goes into ${project.name} when you commit it. A separate project has to be created by a System Admin first.`,
            artifact: { kind: "coach" },
          });
        }
        change({ coaching: true, committed: null, draft: earlier.state, artifact: { kind: "coach" }, pending: "The coach is updating the draft. This can take a minute." });
        const { messages, state } = await askCoach(api, user.id, project.id, prompt);
        change({ draft: state });
        return say({ text: messages.at(-1)!.content, artifact: { kind: "coach" } });
      }
      case null: {
        const entities = entitiesOf(workspace);
        const code = splitCodes(prompt, entities.keys()).find((p) => p.isCode)?.text;
        const entity = code ? entities.get(code) : undefined;
        if (!entity) {
          return say({ text: "I cannot answer that yet. I can show what threatens your milestones, rank or plan release trains, brief you on your day, import a workbook, or draft a plan with you. You can also ask about a code, such as one from your board." });
        }
        return say({ text: `${entity.code} is “${entity.name}”. Select the code to open it.`, ...((entity.type === "milestone" || entity.type === "task") && { artifact: { kind: "gantt" } }) });
      }
    }
  };

  const submit = (prompt: string, starter?: Intent) => {
    if (!prompt || pending) return;
    change((old) => ({ pending: "Working on it.", turns: [...old.turns, { role: "user", text: prompt }] }));
    answer(prompt, starter ?? (coaching ? "coach" : detectIntent(prompt)), starter !== undefined).catch((cause: unknown) => {
      say({ text: errorMessage(cause), failed: true });
      if (!starter) setText((current) => current || prompt); // So a failed message can be sent again.
    });
  };

  const showImport = async (result: ImportResult) => {
    if (result.ok) await reload();
    const problems = !result.ok && result.reason === "validation" ? result.errors.length : 0;
    say({
      text: result.ok ? `Imported ${result.imported.milestones} milestones, ${result.imported.sprints} sprints and ${result.imported.workItems} work items into ${project.name}.`
        : problems > 0 ? `${problems} ${problems === 1 ? "problem" : "problems"} to fix, so nothing was imported. Correct the values here, or let AI suggest them.`
        : "Some rows wait for each other in a circle, so nothing was imported.",
      artifact: { kind: "import", result },
    });
  };
  const importFile = (file: File) => {
    if (pending) return;
    change((old) => ({ coaching: false, pending: `Checking ${file.name}`, turns: [...old.turns, { role: "user", text: `Import ${file.name}` }] }));
    if (!file.name.toLowerCase().endsWith(".xlsx")) return say({ text: "That is not an .xlsx file. Save the workbook as .xlsx, then try again.", failed: true });
    api.importExcel(project.id, file).then(showImport).catch((cause: unknown) => say({ text: errorMessage(cause), failed: true }));
  };

  // A link can start a conversation with ?ask=.
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const asked = params.get("ask");
  const handled = useRef<string | null>(null);
  useEffect(() => {
    if (handled.current === asked) return;
    handled.current = asked;
    const starter = STARTERS.find((s) => s.intent === asked);
    if (asked) router.replace(pathname, { scroll: false });
    if (starter) submit(starter.prompt, starter.intent);
  });

  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Braces matter: Chrome returns a promise here, which React would take for a cleanup function.
    end.current?.scrollIntoView({ block: "nearest" });
  }, [turns.length, pending]);

  const started = turns.length > 0;
  const plansTrains = can("backlog:edit", "plan:edit");
  const starters = STARTERS.filter((s) => (s.intent === "trains" ? !plansTrains : !s.needs || can(...s.needs)));
  const composer = (
    <Composer
      text={text} onText={setText} onSend={() => { const prompt = text.trim(); if (prompt && !pending) { setText(""); submit(prompt); } }}
      onFile={importFile} busy={pending !== null} coaching={coaching}
      capability={(coaching ? "project_architect" : artifact && CAPABILITY[artifact.kind]) || "planning_auditor"}
    />
  );
  const chips = (
    <ul aria-label="Starters" className="flex flex-wrap justify-center gap-2">
      {starters.map((s) => (
        <li key={s.intent}>
          <button type="button" disabled={pending !== null} onClick={() => submit(s.prompt, s.intent)} className="min-h-[34px] rounded-full border border-line px-3.5 text-[13.5px] hover:bg-hover disabled:opacity-50">{s.prompt}</button>
        </li>
      ))}
    </ul>
  );

  return (
    <main className={`grid transition-[grid-template-columns] duration-300 ease-out ${inProject ? "lg:h-[calc(100dvh-5.5rem-var(--tour,0rem))]" : "lg:h-[calc(100dvh-3rem-var(--tour,0rem))]"} ${artifact ? "lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" : "lg:grid-cols-[minmax(0,2fr)_minmax(0,0fr)]"}`}>
      <div className="flex min-h-0 min-w-0 flex-col">
        {started ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-3 sm:px-6">
              <p className="text-sm text-ink-soft">{coaching && "You are talking to the planning coach."}</p>
              <div className="flex gap-1">
                {coaching && <Button variant="quiet" className="text-sm" disabled={pending !== null} onClick={() => change({ coaching: false })}>Leave the coach</Button>}
                <Button variant="quiet" className="text-sm" disabled={pending !== null} onClick={reset}>New conversation</Button>
              </div>
            </div>
            <div role="log" aria-label="Conversation" className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
              <div className="mx-auto max-w-[712px] space-y-5">
                {turns.map((turn, i) => <TurnView key={i} turn={turn} draftCodes={artifact?.kind === "coach" ? draftCodes : NO_CODES} onShow={(a) => change({ artifact: a })} />)}
                {pending && <p role="status" className="animate-pulse text-ink-soft">{pending}</p>}
                <div ref={end} />
              </div>
            </div>
            <div className="mx-auto w-full max-w-[760px] space-y-3 px-4 pb-4 sm:px-6">
              {!pending && !coaching && !artifact && chips}
              {composer}
            </div>
          </>
        ) : (
          <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col justify-center gap-6 px-6 py-12 md:py-16 lg:pb-[16vh]">
            <Greeting />
            {composer}
            {chips}
          </div>
        )}
      </div>
      <div className={`min-h-0 min-w-0 overflow-hidden border-line ${artifact ? "border-t lg:border-t-0 lg:border-l" : ""}`}>
        {artifact && (
          <ArtifactPanel
            artifact={artifact} thread={thread} onClose={() => change({ artifact: null })} onImported={showImport}
            onCommitted={(committed) => {
              if (committed.ok) saveCoach(user.id, project.id, EMPTY_CONVERSATION);
              change(committed.ok ? { committed, coaching: false, draft: null } : { committed });
            }}
            onPlanSaved={async (message) => {
              await reload();
              say({ text: `${message}.`, artifact: { kind: "trains", proposal: null } });
            }}
          />
        )}
      </div>
    </main>
  );
}

function TurnView({ turn, draftCodes, onShow }: { turn: Turn; draftCodes: readonly string[]; onShow: (artifact: Artifact) => void }) {
  if (turn.role === "user") {
    return <div className="flex justify-end"><p className="max-w-[85%] rounded-2xl bg-hover px-4 py-2.5 whitespace-pre-wrap"><span className="sr-only">You: </span>{turn.text}</p></div>;
  }
  if (turn.failed) return <Notice tone="signal" title="That did not work"><LinkedText text={turn.text} /></Notice>;
  const { artifact } = turn;
  return (
    <div>
      <p className="whitespace-pre-wrap"><span className="sr-only">Hybrid PM: </span><LinkedText text={turn.text} draftCodes={draftCodes} /></p>
      {artifact && (
        <button type="button" onClick={() => onShow(artifact)} className="mt-2 min-h-[34px] rounded-full border border-line px-3 text-[13.5px] hover:bg-hover">Show {ARTIFACTS[artifact.kind].title}</button>
      )}
    </div>
  );
}

function Greeting() {
  const { user } = useSession();
  const { workspace } = useWorkspace();
  const hour = new Date().getHours();
  const today = toIsoDate(new Date());
  const { today: active, later, watching } = myTasks([workspace], today);
  const mine = [...active, ...later];
  const priorities = watching.length > 0 ? openWork(workspace, today) : mine;
  const overdue = priorities.filter((p) => p.isOverdue).length;
  const overruns = workspace.scheduleWarnings.length;
  const status =
    workspace.milestones.length === 0 ? `${workspace.project.name} has no plan yet.`
    : watching.length === 0 ? `You have ${priorities.length} open ${priorities.length === 1 ? "item" : "items"} in ${workspace.project.name}${overdue > 0 ? `, ${overdue} overdue` : ""}.`
    : `${workspace.project.name} has ${overruns === 0 ? "no schedule overruns" : `${overruns} schedule ${overruns === 1 ? "overrun" : "overruns"}`} and ${overdue} overdue work ${overdue === 1 ? "item" : "items"}.`;
  return (
    <header className="text-center">
      <h1 className="text-[32px]">Good {hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}, {user.name.split(" ")[0]}</h1>
      <p className="mt-2 text-ink-soft">{status}</p>
    </header>
  );
}
