import type { AgentMessage, CoachResponse } from "@hybrid-pm/shared";
import type { ApiClient } from "./apiClient";

export type CoachState = Omit<CoachResponse, "assistantMessage">;
export interface CoachConversation {
  messages: AgentMessage[];
  state: CoachState | null;
}
export const EMPTY_CONVERSATION: CoachConversation = { messages: [], state: null };

/** The codes a draft defines. */
export function codesInDraft(state: CoachState | null): string[] {
  const draft = state?.updatedDraftWorkbook;
  if (!draft) return [];
  const columns = {
    milestones: "milestone_code", waterfall_tasks: "waterfall_task_code", release_trains: "release_train_code",
    sprints: "sprint_code", work_items: "work_item_code",
  } as const;
  return (Object.keys(columns) as (keyof typeof columns)[]).flatMap((sheet) =>
    (draft[sheet] ?? []).flatMap((row) => { const code = row[columns[sheet]]; return typeof code === "string" && code ? [code] : []; }));
}

/**
 * Kept for the browser session, so a reload does not lose the draft. The home canvas and the
 * import page read the same conversation, so it continues when you move between them.
 */
const keyOf = (userId: string, projectId: string) => `hybrid-pm:coach:${userId}:${projectId}`;

export function loadCoach(userId: string, projectId: string): CoachConversation {
  const stored = sessionStorage.getItem(keyOf(userId, projectId));
  return stored ? (JSON.parse(stored) as CoachConversation) : EMPTY_CONVERSATION;
}

export function saveCoach(userId: string, projectId: string, next: CoachConversation): void {
  if (next.messages.length > 0) sessionStorage.setItem(keyOf(userId, projectId), JSON.stringify(next));
  else sessionStorage.removeItem(keyOf(userId, projectId));
}

/** Sends one message and stores the answer. A failed message leaves the conversation as it was. */
export async function askCoach(api: ApiClient, userId: string, projectId: string, content: string): Promise<CoachConversation> {
  const { messages, state } = loadCoach(userId, projectId);
  const history: AgentMessage[] = [...messages, { role: "user", content }];
  const { assistantMessage, ...next } = await api.coachStep(projectId, history, state?.updatedDraftWorkbook ?? {});
  const conversation: CoachConversation = { messages: [...history, { role: "assistant", content: assistantMessage }], state: next };
  saveCoach(userId, projectId, conversation);
  return conversation;
}
