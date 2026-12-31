/** The conversation on the canvas, one per person and project. It lives until the page is reloaded. */
import type { DailyBriefing, ImportResult, ProjectChange, ReleaseTrainProposal } from "@hybrid-pm/shared";
import { useCallback, useSyncExternalStore } from "react";
import type { CoachState } from "./coach";

export type Artifact =
  | { kind: "gantt" }
  | { kind: "trains"; proposal: ReleaseTrainProposal | null }
  | { kind: "triage"; briefing: DailyBriefing }
  /** Shows the thread's latest draft, so an old message cannot bring back an old one. */
  | { kind: "coach" }
  /** Without a result, it is the form that asks for a file. */
  | { kind: "import"; result: ImportResult | null };
export interface Turn {
  role: "user" | "assistant";
  text: string;
  failed?: boolean;
  artifact?: Artifact;
  /** Changes to the project that wait for someone to approve them. */
  changes?: ProjectChange[];
  decision?: "approved" | "discarded";
}
export interface Thread {
  turns: Turn[];
  /** What is being waited for, in words. */
  pending: string | null;
  artifact: Artifact | null;
  /** While true, whatever is typed goes to the planning coach. */
  coaching: boolean;
  draft: CoachState | null;
  committed: ImportResult | null;
}
const EMPTY: Thread = { turns: [], pending: null, artifact: null, coaching: false, draft: null, committed: null };

const threads = new Map<string, Thread>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Kept outside React, so an answer that arrives after you left the page is not lost. */
export function useThread(key: string) {
  const thread = useSyncExternalStore(subscribe, () => threads.get(key) ?? EMPTY, () => EMPTY);
  const change = useCallback((next: Partial<Thread> | ((old: Thread) => Partial<Thread>)) => {
    const old = threads.get(key) ?? EMPTY;
    threads.set(key, { ...old, ...(typeof next === "function" ? next(old) : next) });
    for (const listener of listeners) listener();
  }, [key]);
  const decide = useCallback((index: number, decision: Turn["decision"] & string) => change((old) => ({
    turns: old.turns.map((turn, i) => (i === index ? { ...turn, decision } : turn)),
  })), [change]);
  const reset = useCallback(() => change(EMPTY), [change]);
  return { thread, change, decide, reset };
}
