import { describe, expect, it } from "vitest";
import { assertRoleCanMutateTicket, canMutateTicket, DEFAULT_TICKET_PERMISSIONS, fromLegacyPermissions, moveAction, TicketPermissionError } from "./permissions.js";
import { RoleTicketPermissionsSchema, TicketActionSchema, WorkItemTypeSchema } from "./schemas.js";

const role = (key: string) => ({ isProjectAdmin: false, ticketPermissions: DEFAULT_TICKET_PERMISSIONS[key]! });

describe("default ticket permissions", () => {
  it("are valid, and let a Project Manager do everything", () => {
    for (const grid of Object.values(DEFAULT_TICKET_PERMISSIONS)) expect(RoleTicketPermissionsSchema.parse(grid)).toEqual(grid);
    for (const type of WorkItemTypeSchema.options) {
      for (const action of TicketActionSchema.options) {
        expect(canMutateTicket(role("project_manager"), type, action)).toBe(true);
        expect(canMutateTicket(role("stakeholder"), type, action)).toBe(false);
      }
    }
  });
  it("let whoever can close a card tick its checklist", () => {
    for (const key of Object.keys(DEFAULT_TICKET_PERMISSIONS)) {
      for (const type of WorkItemTypeSchema.options) {
        if (canMutateTicket(role(key), type, "close")) expect(canMutateTicket(role(key), type, "verify_dod")).toBe(true);
      }
    }
  });
  it("leave closing bugs and stories to those who verify them", () => {
    expect(canMutateTicket(role("developer"), "bug", "create")).toBe(true);
    expect(canMutateTicket(role("developer"), "bug", "close")).toBe(false);
    expect(canMutateTicket(role("developer"), "task", "close")).toBe(true);
    expect(canMutateTicket(role("qa_engineer"), "bug", "close")).toBe(true);
    expect(canMutateTicket(role("qa_engineer"), "user_story", "edit")).toBe(false);
  });
});

describe("assertRoleCanMutateTicket", () => {
  it("lets Project Admins through, whatever the grid says", () => {
    expect(() => assertRoleCanMutateTicket({ isProjectAdmin: true, ticketPermissions: {} }, "epic", "create", "close")).not.toThrow();
  });
  it("needs every action, and says which one is missing", () => {
    expect(() => assertRoleCanMutateTicket(role("developer"), "bug", "edit", "close")).toThrow(TicketPermissionError);
    expect(() => assertRoleCanMutateTicket(role("developer"), "bug", "edit", "close")).toThrow("cannot close bugs");
  });
});

it("treats only the last column as closing", () => {
  const columns = [{ key: "todo" }, { key: "shipped" }];
  expect([moveAction("todo", columns), moveAction("shipped", columns), moveAction("todo", [{ key: "todo" }])]).toEqual(["change_status", "close", "change_status"]);
});

it("carries older rights over unchanged", () => {
  const mover = { isProjectAdmin: false, ticketPermissions: fromLegacyPermissions({ canMove: true, canEdit: false }) };
  expect(TicketActionSchema.options.filter((a) => canMutateTicket(mover, "epic", a))).toEqual(["change_status", "close"]);
  const manager = { isProjectAdmin: false, ticketPermissions: fromLegacyPermissions({ canMove: true, canEdit: true }) };
  expect(TicketActionSchema.options.every((a) => canMutateTicket(manager, "bug", a))).toBe(true);
});
