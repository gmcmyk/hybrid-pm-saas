import { describe, expect, it } from "vitest";
import { applyMeetingUpdate, ceremoniesOf, MeetingUpdateSchema } from "./ceremonies.js";

const action = { id: "a", title: "Automate the build", ownerMemberId: null };
const retro = (revision: number, actionItems = [action]) =>
  ({ meeting: "retro" as const, revision, notes: { wentWell: "Pairing", needsImprovement: "", actionItems, checklist: [] } });

it("starts every meeting with a valid, empty checklist", () => {
  const { planning, review, retro: last } = ceremoniesOf({});
  for (const { revision, checklist } of [planning, review, last]) {
    expect(revision).toBe(0);
    expect(checklist.length).toBeGreaterThan(0);
    expect(checklist.some((c) => c.completed)).toBe(false);
  }
  const { revision, ...notes } = planning;
  expect(MeetingUpdateSchema.safeParse({ meeting: "planning", revision, notes }).success).toBe(true);
});

describe("applyMeetingUpdate", () => {
  it("changes one meeting and leaves the others", () => {
    const before = ceremoniesOf({});
    const after = applyMeetingUpdate(before, retro(0))!;
    expect(after.retro).toMatchObject({ revision: 1, wentWell: "Pairing", actionItems: [{ ...action, convertedWorkItemCode: null }] });
    expect([after.planning, after.review]).toEqual([before.planning, before.review]);
  });
  it("refuses to overwrite what someone else saved", () => {
    const after = applyMeetingUpdate(ceremoniesOf({}), retro(0))!;
    expect(applyMeetingUpdate(after, retro(0))).toBeNull();
  });
  it("keeps the task an action became, which nobody can set by hand", () => {
    const saved = applyMeetingUpdate(ceremoniesOf({}), retro(0))!;
    saved.retro.actionItems[0]!.convertedWorkItemCode = "TSK-9";
    expect(applyMeetingUpdate(saved, retro(1))!.retro.actionItems[0]!.convertedWorkItemCode).toBe("TSK-9");
    expect(MeetingUpdateSchema.safeParse(retro(1, [{ ...action, convertedWorkItemCode: "TSK-1" } as typeof action])).success).toBe(false);
  });
});
