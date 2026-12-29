import { findDates } from "@hybrid-pm/shared";
import { z } from "zod";
import { parseInput } from "../errors.js";
import { type ImportRowError, SHEETS } from "../services/excelIngestion.js";
import { dataBlock, generateStructured, loadAgentContext } from "./runtime.js";

const cell = z.union([z.string(), z.number(), z.boolean()]);
export const RawSheetsSchema = z.record(
  z.string(),
  z.array(z.object({ rowNumber: z.int(), cells: z.record(z.string(), cell) })).max(5000),
);
export const ImportErrorsSchema = z
  .array(z.object({
    sheet: z.string(), rowNumber: z.int().nullable(), field: z.string().nullable(), message: z.string(),
  }))
  .min(1)
  .max(500);

type RawSheetsInput = z.infer<typeof RawSheetsSchema>;

export interface RepairPatch {
  sheet: string;
  rowNumber: number;
  field: string;
  /** Read from the uploaded rows, never from the model. */
  currentValue: string | number | boolean | null;
  suggestedValue: string;
  reason: string;
}

export interface RepairSuggestions {
  /** For a person to approve. Nothing is applied automatically. */
  patches: RepairPatch[];
  /** Errors without a trustworthy suggestion, which need a person to fix. */
  unresolvedErrors: ImportRowError[];
}

const RepairModelSchema = z.object({
  patches: z.array(z.object({
    sheet: z.string(),
    row_number: z.number(),
    field: z.string(),
    suggested_value: z.string().describe("The complete new cell content"),
    reason: z.string().describe("One short sentence for the person who approves it"),
  })),
});
type ModelPatch = z.infer<typeof RepairModelSchema>["patches"][number];

/** Columns that hold other rows' codes, and the sheets those codes are defined on. */
const REFERENCES: Record<string, string[]> = {
  milestone_code: ["milestones"],
  waterfall_task_code: ["waterfall_tasks"],
  release_train_code: ["release_trains"],
  sprint_code: ["sprints"],
  blocked_by_codes: ["milestones", "waterfall_tasks", "work_items"],
};
const DATE_FIELD = /^(planned_(date|start|end)|(start|end)_date)$/;
const SAMPLE_ROWS = 30;

const INSTRUCTIONS = `You repair project plans that failed to import from Excel. For each error, suggest a new value for that one cell, if the data shows what was meant. A person approves every suggestion.

- Suggest only for cells listed in the errors, at most one suggestion per cell.
- References must be one of the known codes. Correct typos to the code that was most likely meant, using the names and nearby rows.
- Dates: rewrite the date already in the cell as YYYY-MM-DD. If day and month could be swapped, use the order the other rows use and say so in the reason. Never work out or make up a date.
- Status and type must be one of the allowed values.
- If the right value is unknown, such as a missing name or amount, suggest nothing.`;

/** Suggests fixes for a failed import. Callers must authorize the user first. */
export async function suggestExcelRepairs(input: {
  projectId: string;
  rawSheetsJson: RawSheetsInput;
  validationErrors: ImportRowError[];
}): Promise<RepairSuggestions> {
  const sheets = parseInput(RawSheetsSchema, input.rawSheetsJson);
  const errors = parseInput(ImportErrorsSchema, input.validationErrors);
  const context = await loadAgentContext(input.projectId, "ingestion_validation");
  const statuses = context.project.workflowConfigJson.columns.map((c) => c.key);

  const errorCells = new Set(errors.map((e) => cellKey(e.sheet, e.rowNumber, e.field)));
  const errorRows = new Set(errors.map((e) => `${e.sheet}|${e.rowNumber}`));
  const isErrorRow = (sheet: string, rowNumber: number) => errorRows.has(`${sheet}|${rowNumber}`);
  const codes = knownCodes(sheets);

  const { output } = await generateStructured(context, {
    schema: RepairModelSchema,
    schemaName: "excel_repairs",
    instructions: INSTRUCTIONS,
    messages: [{
      role: "user",
      content: [
        dataBlock("errors", errors),
        dataBlock("rows_with_errors", pickRows(sheets, isErrorRow)),
        dataBlock("valid_example_rows", pickRows(sheets, (s, n) => !isErrorRow(s, n), SAMPLE_ROWS)),
        dataBlock("known_codes", Object.fromEntries(codes)),
        dataBlock("allowed_status_values", statuses),
      ].join("\n\n"),
    }],
    check: ({ patches }) =>
      patches.flatMap((patch) => {
        const problem = findPatchProblem(patch, sheets, errorCells, codes, statuses);
        return problem ? [`${patch.sheet} row ${patch.row_number}, ${patch.field}: ${problem}`] : [];
      }),
  });

  const patches = new Map<string, RepairPatch>();
  for (const patch of output.patches) {
    if (findPatchProblem(patch, sheets, errorCells, codes, statuses)) continue;
    const { sheet, row_number: rowNumber, field, reason } = patch;
    const currentValue = findCells(sheets, sheet, rowNumber)?.[field] ?? null;
    patches.set(cellKey(sheet, rowNumber, field), {
      sheet, rowNumber, field, currentValue, suggestedValue: patch.suggested_value.trim(), reason,
    });
  }
  return {
    patches: [...patches.values()],
    unresolvedErrors: errors.filter((e) => !patches.has(cellKey(e.sheet, e.rowNumber, e.field))),
  };
}

const cellKey = (sheet: string, rowNumber: number | null, field: string | null) => `${sheet}|${rowNumber}|${field}`;

const findCells = (sheets: RawSheetsInput, sheet: string, rowNumber: number) =>
  sheets[sheet]?.find((r) => r.rowNumber === rowNumber)?.cells;

/** The defined codes of every sheet, by sheet key. The first column of a sheet defines its codes. */
function knownCodes(sheets: RawSheetsInput): Map<string, string[]> {
  return new Map(
    SHEETS.map(({ key, name, columns }) => [
      key,
      (sheets[name] ?? []).flatMap((row) => {
        const code = row.cells[columns[0] ?? ""];
        return code === undefined ? [] : [String(code)];
      }),
    ]),
  );
}

function pickRows(sheets: RawSheetsInput, include: (sheet: string, rowNumber: number) => boolean, limit = Infinity) {
  return Object.fromEntries(
    Object.entries(sheets).map(([sheet, rows]) => [sheet, rows.filter((r) => include(sheet, r.rowNumber)).slice(0, limit)]),
  );
}

/** Why a suggestion cannot be offered, or undefined if the new value would pass validation. */
function findPatchProblem(
  { sheet, row_number: rowNumber, field, suggested_value: value }: ModelPatch,
  sheets: RawSheetsInput,
  errorCells: ReadonlySet<string>,
  codes: ReadonlyMap<string, string[]>,
  statuses: string[],
): string | undefined {
  const definition = SHEETS.find((s) => s.name === sheet);
  const cells = findCells(sheets, sheet, rowNumber);
  if (!definition || !cells || !errorCells.has(cellKey(sheet, rowNumber, field))) return "This cell has no reported error";

  const row = definition.schema.safeParse({ ...cells, [field]: value });
  const issue = row.error?.issues.find((i) => i.path[0] === field);
  if (issue) return issue.message;

  if (DATE_FIELD.test(field) && !findDates(String(cells[field] ?? "")).includes(value.trim())) {
    return "The date must be one that is already written in the cell";
  }
  if (field === "status" && !statuses.includes(value.trim())) return `Use one of: ${statuses.join(", ")}`;

  const ownCodeColumn = definition.columns[0] ?? "";
  if (field === ownCodeColumn) {
    const sharesCodes = REFERENCES.blocked_by_codes?.includes(definition.key);
    const taken = sharesCodes ? REFERENCES.blocked_by_codes ?? [] : [definition.key];
    return taken.some((key) => codes.get(key)?.includes(value.trim())) ? "This code is already used" : undefined;
  }
  const targets = field === "parent_code" ? [definition.key] : REFERENCES[field];
  if (!targets) return undefined;
  const known = new Set(targets.flatMap((key) => codes.get(key) ?? []));
  const named = value.split(",").map((code) => code.trim()).filter(Boolean);
  const unknown = named.filter((code) => !known.has(code) || code === String(cells[ownCodeColumn]));
  return unknown.length > 0 ? `Not a usable code: ${unknown.join(", ")}` : undefined;
}
