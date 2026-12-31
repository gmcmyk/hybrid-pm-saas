import { describe, expect, it } from "vitest";
import { BUILT_IN_FIELDS, changeFieldValues, fieldsOf, missingRequiredFields, newFieldKey, visibleFieldValues } from "./cardFields.js";
import { type CardField, CustomFieldsByTypeSchema } from "./schemas.js";

const custom = (key: string, type: CardField["type"], more: Partial<CardField> = {}): CardField =>
  ({ key, label: key, type, options: [], required: false, showOnBoard: false, ...more });
const bug = fieldsOf({ customFieldsByType: { bug: [custom("link", "url"), custom("found_on", "date"), custom("customer", "text", { required: true }), custom("urgent", "boolean")] } }, "bug");

it("has valid built-in fields, followed by the project's own", () => {
  expect(CustomFieldsByTypeSchema.safeParse({ epic: Object.values(BUILT_IN_FIELDS).flat() }).success).toBe(true);
  expect(bug.map((f) => f.key)).toEqual(["severity", "environment", "steps_to_reproduce", "root_cause", "link", "found_on", "customer", "urgent"]);
  expect(fieldsOf({}, "epic")).toEqual([]);
});

describe("changeFieldValues", () => {
  it("changes only what is given, and clears with null or blank text", () => {
    expect(changeFieldValues(bug, { severity: "Low", environment: "iPhone", other: 1 }, { severity: "high", environment: " ", urgent: false }))
      .toEqual({ severity: "High", other: 1, urgent: false });
  });
  it.each([
    [{ severity: "Huge" }, "one of: Critical, High, Medium, Low"], [{ nope: 1 }, 'no field "nope"'], [{ found_on: "2027-02-30" }, "real date"],
    [{ link: "javascript:alert(1)" }, "web address"], [{ urgent: "yes" }, "true or false"], [{ constructor: "x" }, "no field"],
  ])("refuses %j", (changes, message) => {
    expect(() => changeFieldValues(bug, {}, changes as Record<string, string>)).toThrow(message);
  });
  it("keeps hours at zero or more", () => {
    expect(() => changeFieldValues(fieldsOf({}, "task"), {}, { remaining_hours: -1 })).toThrow("cannot be negative");
    expect(changeFieldValues(fieldsOf({}, "task"), {}, { remaining_hours: 0 })).toEqual({ remaining_hours: 0 });
  });
  it("lets a required field start empty, but not be cleared", () => {
    expect(changeFieldValues(bug, {}, { customer: null })).toEqual({});
    expect(() => changeFieldValues(bug, { customer: "Acme" }, { customer: null })).toThrow("required");
    expect(missingRequiredFields(bug, {})).toEqual(["customer"]);
    expect(missingRequiredFields(bug, { customer: "Acme" })).toEqual([]);
  });
});

it("hides values that no longer fit, but shows an option that was removed", () => {
  expect(visibleFieldValues(bug, { severity: "Blocker", link: "javascript:alert(1)", urgent: "yes", estimated_hours: 3 })).toEqual({ severity: "Blocker" });
});

it("makes a stable key from a name", () => {
  expect(newFieldKey("Customer name!", [])).toBe("customer_name");
  expect(newFieldKey("2nd Café visit", ["nd_cafe_visit"])).toBe("nd_cafe_visit_2");
  expect(newFieldKey("Title", [])).toBe("title_2");
  expect(newFieldKey("客户", [])).toBe("field");
});

it("refuses fields that would clash or could not be filled in", () => {
  const ok = (...fields: CardField[]) => CustomFieldsByTypeSchema.safeParse({ bug: fields }).success;
  expect(ok(custom("a", "text"), custom("a", "text"))).toBe(false);
  expect(ok(custom("a", "select"))).toBe(false);
  expect(ok(custom("a", "select", { options: ["One", "one"] }))).toBe(false);
  expect(ok(custom("a", "select", { options: ["One", "Two"] }))).toBe(true);
  expect(ok(custom("Not A Key", "text"))).toBe(false);
});
