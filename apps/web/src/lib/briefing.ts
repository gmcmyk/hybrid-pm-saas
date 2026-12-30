import { type DailyBriefing, toIsoDate } from "@hybrid-pm/shared";
import type { ApiClient } from "./apiClient";

/** One briefing per person and day is kept for the browser session, because each one is an AI call. */
export async function getBriefing(api: ApiClient, projectId: string, memberId: string, { fresh = false } = {}): Promise<DailyBriefing> {
  const key = `hybrid-pm:briefing:${memberId}:${toIsoDate(new Date())}`;
  const cached = fresh ? null : sessionStorage.getItem(key);
  if (cached) return JSON.parse(cached) as DailyBriefing;
  const briefing = await api.dailyTriage(projectId, memberId);
  if (briefing.aiGenerated) sessionStorage.setItem(key, JSON.stringify(briefing));
  return briefing;
}
