import type { AiCapability, CardField, CardFieldValue, ModelTier, ProjectPermission, TicketAction, WorkItemType } from "@hybrid-pm/shared";

const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const fullDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const money = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

/** Dates are plain YYYY-MM-DD calendar days, so they are always shown in UTC. */
export const shortDate = (date: string) => dayMonth.format(new Date(`${date}T00:00:00Z`));
export const longDate = (date: string) => fullDate.format(new Date(`${date}T00:00:00Z`));
/** Projects have no currency setting yet, so only the number is shown. */
export const amount = (value: number) => money.format(value);
export const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;

export const points = (count: number) => `${count} ${count === 1 ? "point" : "points"}`;
/** Engine messages carry ISO dates, which are rewritten the way the rest of the app shows them. */
export const readableDates = (message: string) => message.replace(/\b\d{4}-\d{2}-\d{2}\b/g, shortDate);

export const ITEM_TYPES: Record<WorkItemType, string> = {
  epic: "Epic", function: "Function", user_story: "Story", spike: "Spike", bug: "Bug", task: "Task", subtask: "Subtask",
};
/** Each kind of work has its own line colour, always next to its name. */
export const TYPE_COLORS: Record<WorkItemType, string> = {
  epic: "text-violet", function: "text-violet", user_story: "text-rail", spike: "text-teal", bug: "text-orange", task: "text-slate", subtask: "text-slate",
};
const COLUMN_LINES = ["bg-violet", "bg-rail", "bg-orange", "bg-teal"];
/** The first column waits and the last is done, whatever a project calls them. */
export const columnColor = (index: number, count: number) =>
  index === count - 1 ? "bg-clear" : index === 0 ? "bg-slate" : COLUMN_LINES[(index - 1) % COLUMN_LINES.length]!;
export const TIERS: Record<ModelTier, string> = {
  fast_tier: "Fast tier", reasoning_tier: "Reasoning tier", frontier_tier: "Frontier tier",
};
export const CAPABILITIES: Record<AiCapability, { name: string; use: string }> = {
  ingestion_validation: { name: "Ingestion & validation", use: "Suggests fixes for Excel imports" },
  project_architect: { name: "Project architect", use: "Runs the planning coach" },
  planning_auditor: { name: "Planning & risk auditor", use: "Proposes release trains and sprints" },
  daily_assistant: { name: "Daily assistant", use: "Answers questions, prepares changes and writes daily briefings" },
};
export const PERMISSIONS: Record<ProjectPermission, string> = {
  "project:view": "View the project",
  "backlog:edit": "Plan sprints and release trains",
  "plan:edit": "Import and edit the plan",
  "members:manage": "Manage members",
  "project:configure": "Configure the project",
};
export const TICKET_ACTIONS: Record<TicketAction, string> = { create: "Create", edit: "Edit", change_status: "Move", verify_dod: "Verify", close: "Close" };

export const FIELD_TYPES: Record<CardField["type"], string> = {
  text: "Short text", long_text: "Long text", number: "Number", select: "List", date: "Date", boolean: "Yes or no", url: "Web link",
};
export const showFieldValue = (field: CardField, value: CardFieldValue): string =>
  typeof value === "boolean" ? (value ? "Yes" : "No") : field.type === "date" ? longDate(String(value)) : String(value);
