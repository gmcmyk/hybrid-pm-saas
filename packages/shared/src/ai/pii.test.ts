import { expect, it } from "vitest";
import { createRedactor } from "./pii.js";

it("hides emails, phone numbers and given names, and restores them exactly", () => {
  const redactor = createRedactor(["Ann", "Ann Lee"]);
  const text = "ANN LEE (ann.lee@acme.co.uk, +44 20 7946 0958) and Ann own MS-1, due 2027-03-31. Annual 50000. ann.lee@acme.co.uk";
  const redacted = redactor.redact(text);
  expect(redacted).toBe(
    "[PERSON_1] ([EMAIL_1], [PHONE_1]) and [PERSON_2] own MS-1, due 2027-03-31. Annual 50000. [EMAIL_1]",
  );
  expect(redactor.restore(redacted)).toBe(text);
  expect(redactor.restore("[EMAIL_99]")).toBe("[EMAIL_99]");
});
