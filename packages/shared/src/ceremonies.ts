/** Notes and checklists of a sprint's planning, review and retrospective. Pure. */
import { z } from "zod";

const text = z.string().trim().max(20_000);
const id = z.string().trim().min(1).max(64);
const hasUniqueIds = (items: { id: string }[]) => new Set(items.map((i) => i.id)).size === items.length;
const checklist = z
  .array(z.strictObject({ id, label: z.string().trim().min(1).max(300), completed: z.boolean() }))
  .max(50).refine(hasUniqueIds, "Item ids must be unique");
export type MeetingCheck = z.infer<typeof checklist>[number];

const PlanningNotesSchema = z.strictObject({ sprintGoal: z.string().trim().max(1000), checklist });
const ReviewNotesSchema = z.strictObject({ demoSummary: text, stakeholderFeedback: text, checklist });
const RetroNotesSchema = z.strictObject({
  wentWell: text,
  needsImprovement: text,
  actionItems: z
    .array(z.strictObject({ id, title: z.string().trim().min(1).max(500), ownerMemberId: z.uuid().nullable() }))
    .max(50).refine(hasUniqueIds, "Action ids must be unique"),
  checklist,
});
export type RetroNotes = z.infer<typeof RetroNotesSchema>;
export type ActionItem = RetroNotes["actionItems"][number] & {
  /** The task made from it. Set by the server, never by whoever saves the notes. */
  convertedWorkItemCode: string | null;
};

/** One meeting at a time. `revision` is the one that was edited, so nobody's notes are overwritten unseen. */
const revision = z.int().min(0);
export const MeetingUpdateSchema = z.discriminatedUnion("meeting", [
  z.strictObject({ meeting: z.literal("planning"), revision, notes: PlanningNotesSchema }),
  z.strictObject({ meeting: z.literal("review"), revision, notes: ReviewNotesSchema }),
  z.strictObject({ meeting: z.literal("retro"), revision, notes: RetroNotesSchema }),
]);
export type MeetingUpdate = z.infer<typeof MeetingUpdateSchema>;

interface Saved {
  /** Goes up with every save. Zero means nobody has saved it yet. */
  revision: number;
}
export interface SprintCeremonies {
  planning: z.infer<typeof PlanningNotesSchema> & Saved;
  review: z.infer<typeof ReviewNotesSchema> & Saved;
  retro: Omit<RetroNotes, "actionItems"> & { actionItems: ActionItem[] } & Saved;
}

const check = (key: string, label: string): MeetingCheck => ({ id: key, label, completed: false });

/** What a sprint holds, with empty notes and a standard checklist for meetings nobody has saved. */
export const ceremoniesOf = (stored: Partial<SprintCeremonies>): SprintCeremonies => ({
  planning: stored.planning ?? {
    revision: 0, sprintGoal: "", checklist: [
      check("planning-goal", "The team agrees on the sprint goal"),
      check("planning-capacity", "The planned work fits the capacity"),
      check("planning-clear", "Everyone understands what each card asks for"),
      check("planning-risks", "Dependencies and risks have been discussed"),
    ],
  },
  review: stored.review ?? {
    revision: 0, demoSummary: "", stakeholderFeedback: "", checklist: [
      check("review-demo", "The finished work was shown to stakeholders"),
      check("review-feedback", "Their feedback is written down"),
      check("review-unfinished", "There is a decision about unfinished work"),
    ],
  },
  retro: stored.retro ?? {
    revision: 0, wentWell: "", needsImprovement: "", actionItems: [], checklist: [
      check("retro-voices", "Everyone had a chance to speak"),
      check("retro-previous", "Actions from the last retrospective were checked"),
      check("retro-owners", "Every action has an owner"),
    ],
  },
});

/** The notes after a save, or null if someone else saved that meeting in the meantime. */
export function applyMeetingUpdate(current: SprintCeremonies, update: MeetingUpdate): SprintCeremonies | null {
  if (current[update.meeting].revision !== update.revision) return null;
  const saved = { revision: update.revision + 1 };
  switch (update.meeting) {
    case "planning": return { ...current, planning: { ...update.notes, ...saved } };
    case "review": return { ...current, review: { ...update.notes, ...saved } };
    case "retro": {
      const converted = new Map(current.retro.actionItems.map((a) => [a.id, a.convertedWorkItemCode]));
      const actionItems = update.notes.actionItems.map((a) => ({ ...a, convertedWorkItemCode: converted.get(a.id) ?? null }));
      return { ...current, retro: { ...update.notes, actionItems, ...saved } };
    }
  }
}

/** Suggested by AI for a person to edit. Nothing is saved until they do. */
export interface RetroDraft {
  wentWell: string;
  needsImprovement: string;
  actionItems: string[];
}
