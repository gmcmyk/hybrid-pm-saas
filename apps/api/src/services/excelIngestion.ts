import { randomUUID } from "node:crypto";
import {
  and,
  db,
  dependencies,
  eq,
  milestones,
  projectMembers,
  projects,
  releaseTrains,
  sprints,
  type Transaction,
  users,
  waterfallTasks,
  workItems,
} from "@hybrid-pm/db";
import {
  type ApprovedPatch,
  calculateCriticalPath,
  DependencyCycleError,
  type DependencyEdge,
  type DependencyNodeType,
  detectDependencyCycles,
  ExcelMilestoneRowSchema,
  ExcelReleaseTrainRowSchema,
  ExcelSprintRowSchema,
  ExcelWaterfallTaskRowSchema,
  ExcelWorkItemRowSchema,
  type ImportFailure,
  type ImportResult,
  type ImportRowError,
  inclusiveDurationDays,
  type ProjectExcelWorkbook,
  ProjectExcelWorkbookSchema,
  type RawSheets,
  toIsoDate,
  UNREADABLE_CELL,
  WorkItemTypeSchema,
} from "@hybrid-pm/shared";
import ExcelJS from "exceljs";
import type { z } from "zod";
import { ServiceError } from "../errors.js";
import type { ProjectScope } from "./projectGovernance.js";
import { recalculateProjectSchedule } from "./projectSchedule.js";

export const TEMPLATE_FILE_NAME = "Project_Import_Template.xlsx";

type SheetKey = keyof ProjectExcelWorkbook;
type CellInput = string | number | boolean;

interface SheetDefinition {
  key: SheetKey;
  name: string;
  schema: z.ZodObject;
  /** Taken from the schema, so the template and the importer cannot drift apart. */
  columns: string[];
  example: Record<string, CellInput>;
}

export const SHEETS: readonly SheetDefinition[] = [
  {
    key: "milestones",
    name: "1_Milestones",
    schema: ExcelMilestoneRowSchema,
    columns: Object.keys(ExcelMilestoneRowSchema.shape),
    example: {
      milestone_code: "M-001",
      name: "Customer portal go-live",
      description: "Portal available to all customers",
      is_paid_deliverable: true,
      payment_amount: 50_000,
      planned_date: "2027-03-31",
    },
  },
  {
    key: "waterfall_tasks",
    name: "2_Waterfall_Tasks",
    schema: ExcelWaterfallTaskRowSchema,
    columns: Object.keys(ExcelWaterfallTaskRowSchema.shape),
    example: {
      waterfall_task_code: "T-001",
      name: "Build customer portal",
      milestone_code: "M-001",
      planned_start: "2027-02-01",
      planned_end: "2027-03-26",
      duration_days: 54,
    },
  },
  {
    key: "release_trains",
    name: "3_Release_Trains",
    schema: ExcelReleaseTrainRowSchema,
    columns: Object.keys(ExcelReleaseTrainRowSchema.shape),
    example: {
      release_train_code: "RT-001",
      name: "Portal release",
      customer_value_objective: "Customers can manage their own accounts",
      wsjf_score: 8.5,
      milestone_code: "M-001",
    },
  },
  {
    key: "sprints",
    name: "4_Sprints",
    schema: ExcelSprintRowSchema,
    columns: Object.keys(ExcelSprintRowSchema.shape),
    example: {
      sprint_code: "S-001",
      name: "Sprint 1",
      release_train_code: "RT-001",
      waterfall_task_code: "T-001",
      start_date: "2027-02-01",
      end_date: "2027-02-14",
      capacity_points: 40,
    },
  },
  {
    key: "work_items",
    name: "5_Agile_Work_Items",
    schema: ExcelWorkItemRowSchema,
    columns: Object.keys(ExcelWorkItemRowSchema.shape),
    example: {
      work_item_code: "US-001",
      type: "user_story",
      title: "Sign in to the portal",
      description: "As a customer, I can sign in with my email address",
      waterfall_task_code: "T-001",
      release_train_code: "RT-001",
      sprint_code: "S-001",
      assignee_email: "developer@example.com",
      business_value: 8,
      story_points: 5,
    },
  },
];

const DATE_COLUMNS = new Set(["planned_date", "planned_start", "planned_end", "start_date", "end_date"]);
const HEADER_NOTES: Record<string, string> = {
  is_paid_deliverable: "TRUE or FALSE. Blank means FALSE.",
  duration_days: "Whole days. Blank means every calendar day from planned_start to planned_end.",
  parent_code: "Code of another row on this sheet.",
  blocked_by_codes: "Comma-separated codes of milestones, waterfall tasks or work items that must finish first.",
  assignee_email: "Email of a project member. Anyone else is left unassigned, with a warning.",
  status: "Key of a Kanban column in the project. Blank means the first column.",
};

// ---------------------------------------------------------------------------
// Template
// ---------------------------------------------------------------------------

export async function generateExcelTemplateBuffer(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  // A fixed timestamp keeps regenerated templates from differing for no reason.
  workbook.created = workbook.modified = new Date("2026-01-01T00:00:00Z");

  for (const { name, columns, example } of SHEETS) {
    const sheet = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.columns = columns.map((column) => ({
      header: column,
      key: column,
      width: Math.max(16, column.length + 4),
      style: {
        numFmt: DATE_COLUMNS.has(column) ? "yyyy-mm-dd" : /_codes?$/.test(column) ? "@" : "General",
      },
    }));
    sheet.getRow(1).font = { bold: true };
    columns.forEach((column, index) => {
      const note = HEADER_NOTES[column];
      if (note) sheet.getCell(1, index + 1).note = note;
    });
    const row = sheet.addRow(
      Object.fromEntries(
        Object.entries(example).map(([column, value]) => [
          column,
          DATE_COLUMNS.has(column) ? new Date(`${value}T00:00:00Z`) : value,
        ]),
      ),
    );
    if (columns.includes("type")) {
      row.getCell("type").dataValidation = {
        type: "list",
        allowBlank: false,
        formulae: [`"${WorkItemTypeSchema.options.join(",")}"`],
      };
    }
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// ---------------------------------------------------------------------------
// Parsing and validation. Nothing here touches the database.
// ---------------------------------------------------------------------------

export type RawWorkbook = Record<SheetKey, Record<string, unknown>[]>;

interface ParsedWorkbook {
  book: ProjectExcelWorkbook;
  /** Row numbers to report errors with, by sheet and row index. */
  rowNumbers: Record<SheetKey, number[]>;
}

const invalid = (errors: ImportRowError[], rawSheets?: RawSheets): ImportFailure => ({
  ok: false,
  reason: "validation",
  errors,
  ...(rawSheets && { rawSheets }),
});

class CellError extends Error {}

function normalizeCell(value: ExcelJS.CellValue): CellInput | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === "string") return value.trim() || undefined;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new CellError("Cell contains an invalid date");
    return toIsoDate(value);
  }
  if ("error" in value) throw new CellError(`Cell contains the Excel error ${value.error}`);
  if ("richText" in value) return normalizeCell(value.richText.map((part) => part.text).join(""));
  // Excel turns typed email addresses into links. The text can itself be rich text.
  if ("hyperlink" in value) return normalizeCell(value.text as ExcelJS.CellValue);
  if ("formula" in value || "sharedFormula" in value) {
    if (value.result === undefined) {
      throw new CellError("Formula has no saved result. Open the file in Excel and save it, or enter the value");
    }
    return normalizeCell(value.result);
  }
  throw new CellError("Unsupported cell content");
}

async function parseWorkbook(fileBuffer: Buffer): Promise<(ParsedWorkbook & { rawSheets: RawSheets }) | ImportFailure> {
  const workbook = new ExcelJS.Workbook();
  try {
    // exceljs declares its own Buffer type, which predates the current Node one.
    await workbook.xlsx.load(fileBuffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new ServiceError(400, "invalid_file", "The file is not a readable .xlsx workbook");
  }

  const errors: ImportRowError[] = [];
  const raw: Record<SheetKey, Record<string, CellInput | undefined>[]> = {
    milestones: [], waterfall_tasks: [], release_trains: [], sprints: [], work_items: [],
  };
  const rowNumbers: Record<SheetKey, number[]> = {
    milestones: [], waterfall_tasks: [], release_trains: [], sprints: [], work_items: [],
  };

  for (const { key, name, columns } of SHEETS) {
    const sheet = workbook.getWorksheet(name);
    if (!sheet) {
      errors.push({ sheet: name, rowNumber: null, field: null, message: `Sheet "${name}" is missing` });
      continue;
    }
    const columnNumbers = new Map<string, number>();
    sheet.getRow(1).eachCell((cell, columnNumber) => {
      const header = cell.text.trim();
      if (!columns.includes(header)) return;
      if (columnNumbers.has(header)) {
        errors.push({ sheet: name, rowNumber: 1, field: header, message: `Column "${header}" appears more than once` });
      }
      columnNumbers.set(header, columnNumber);
    });
    for (const column of columns) {
      if (!columnNumbers.has(column)) {
        errors.push({ sheet: name, rowNumber: 1, field: column, message: `Column "${column}" is missing` });
      }
    }
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const cellErrors: ImportRowError[] = [];
      const cells: Record<string, CellInput | undefined> = {};
      for (const [column, columnNumber] of columnNumbers) {
        try {
          cells[column] = normalizeCell(row.getCell(columnNumber).value);
        } catch (error) {
          if (!(error instanceof CellError)) throw error;
          cells[column] = UNREADABLE_CELL;
          cellErrors.push({ sheet: name, rowNumber, field: column, message: error.message });
        }
      }
      if (Object.values(cells).every((v) => v === undefined)) return;
      errors.push(...cellErrors);
      raw[key].push(cells);
      rowNumbers[key].push(rowNumber);
    });
  }
  if (errors.some((e) => e.rowNumber === null || e.rowNumber === 1)) return invalid(errors);
  if (Object.values(raw).every((rows) => rows.length === 0)) {
    return invalid([{ sheet: "1_Milestones", rowNumber: null, field: null, message: "The workbook has no data rows" }]);
  }

  const rawSheets: RawSheets = Object.fromEntries(
    SHEETS.map(({ key, name }) => [
      name,
      raw[key].map((cells, i) => ({
        rowNumber: rowNumbers[key][i] ?? 0,
        cells: Object.fromEntries(
          Object.entries(cells).filter((entry): entry is [string, CellInput] => entry[1] !== undefined),
        ),
      })),
    ]),
  );
  const result = validateWorkbook(raw, rowNumbers, errors);
  return { ...result, rawSheets };
}

/** Checks rows from any source against the workbook schema, adding to errors already found. */
export function validateWorkbook(
  raw: RawWorkbook,
  rowNumbers: Record<SheetKey, number[]>,
  knownErrors: readonly ImportRowError[] = [],
): ParsedWorkbook | Extract<ImportFailure, { reason: "validation" }> {
  const errors = [...knownErrors];
  const result = ProjectExcelWorkbookSchema.safeParse(raw);
  if (!result.success) {
    const reported = new Set(errors.map((e) => `${e.sheet}|${e.rowNumber}|${e.field}`));
    for (const issue of result.error.issues) {
      const [key, index, column] = issue.path as [SheetKey, number, string | undefined];
      const sheet = sheetName(key);
      const rowNumber = rowNumbers[key][index] ?? null;
      const field = column ?? null;
      if (reported.has(`${sheet}|${rowNumber}|${field}`)) continue;
      const isBlank = column !== undefined && raw[key][index]?.[column] == null;
      const message = isBlank && issue.code !== "custom" ? "A value is required" : issue.message;
      errors.push({ sheet, rowNumber, field, message });
    }
  }
  if (errors.length > 0 || !result.success) return { ok: false, reason: "validation", errors };
  return { book: result.data, rowNumbers };
}

function sheetName(key: SheetKey): string {
  return SHEETS.find((s) => s.key === key)?.name ?? key;
}

/** "source blocks target" for every blocked_by code, using codes as ids. */
export function blockingEdges(book: ProjectExcelWorkbook) {
  const typeByCode = new Map<string, DependencyNodeType>([
    ...book.milestones.map((r) => [r.milestone_code, "milestone"] as const),
    ...book.waterfall_tasks.map((r) => [r.waterfall_task_code, "waterfall_task"] as const),
    ...book.work_items.map((r) => [r.work_item_code, "work_item"] as const),
  ]);
  const blocked = [
    ...book.waterfall_tasks.map((r) => ({ code: r.waterfall_task_code, by: r.blocked_by_codes })),
    ...book.work_items.map((r) => ({ code: r.work_item_code, by: r.blocked_by_codes })),
  ];
  return blocked.flatMap(({ code, by }) =>
    [...new Set(by)].map((source) => ({
      sourceId: source,
      sourceType: lookUp(typeByCode, source),
      targetId: code,
      targetType: lookUp(typeByCode, code),
      relationType: "blocks" as const,
    })),
  );
}

/** Reads a code the schema has already proven to exist. */
function lookUp<T>(map: ReadonlyMap<string, T>, code: string): T {
  const found = map.get(code);
  if (found === undefined) throw new Error(`Unresolved code "${code}"`);
  return found;
}

const durationOf = (task: ProjectExcelWorkbook["waterfall_tasks"][number]) =>
  task.duration_days ?? inclusiveDurationDays(task.planned_start, task.planned_end);

/** The first circular dependency or hierarchy in a valid workbook, as a path of codes. */
export function findWorkbookCycle(
  book: ProjectExcelWorkbook,
  edges: readonly DependencyEdge[] = blockingEdges(book),
): string[] | undefined {
  const blocked = detectDependencyCycles(edges);
  if (blocked.hasCycle) return blocked.cyclePath;

  const parents = detectDependencyCycles(
    book.work_items.flatMap((r) =>
      r.parent_code ? [{ sourceId: r.parent_code, targetId: r.work_item_code, relationType: "blocks" as const }] : [],
    ),
  );
  if (parents.hasCycle) return parents.cyclePath;

  // Also catches circular task parents, and tasks that block their own parent or child.
  try {
    calculateCriticalPath(
      book.waterfall_tasks.map((r) => ({
        id: r.waterfall_task_code,
        durationDays: durationOf(r),
        parentTaskId: r.parent_code ?? null,
      })),
      edges,
    );
  } catch (error) {
    if (error instanceof DependencyCycleError) return error.cyclePath;
    throw error;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/**
 * Validates a workbook and adds its rows to the project, all or nothing. Existing rows are never
 * changed: a code that is already in the project is a validation error.
 *
 * Does not check who is importing. Callers must authorize the user first.
 */
export async function parseAndImportExcelWorkbook(input: {
  projectId: string;
  fileBuffer: Buffer;
}): Promise<ImportResult> {
  const parsed = await parseWorkbook(input.fileBuffer);
  if ("ok" in parsed) return parsed;
  const { rawSheets, ...workbook } = parsed;
  const result = await importWorkbook(input.projectId, workbook);
  return !result.ok && result.reason === "validation" ? { ...result, rawSheets } : result;
}

/** Applies approved changes to the rows of a failed import, then imports them with the same checks. */
export async function importRepairedSheets(input: {
  projectId: string;
  rawSheets: RawSheets;
  patches: ApprovedPatch[];
}): Promise<ImportResult> {
  const rawSheets = structuredClone(input.rawSheets);
  for (const { sheet, rowNumber, field, suggestedValue } of input.patches) {
    const row = rawSheets[sheet]?.find((r) => r.rowNumber === rowNumber);
    const isColumn = SHEETS.some((s) => s.name === sheet && s.columns.includes(field));
    if (!row || !isColumn) throw new ServiceError(400, "unknown_cell", `No cell ${sheet} row ${rowNumber}, ${field}`);
    row.cells[field] = suggestedValue;
  }

  const errors: ImportRowError[] = [];
  const rowsOf = (key: SheetKey) => rawSheets[sheetName(key)] ?? [];
  for (const { key, name, columns } of SHEETS) {
    if (!rawSheets[name]) errors.push({ sheet: name, rowNumber: null, field: null, message: `Sheet "${name}" is missing` });
    for (const { rowNumber, cells } of rowsOf(key)) {
      for (const column of columns) {
        if (cells[column] !== UNREADABLE_CELL) continue;
        errors.push({ sheet: name, rowNumber, field: column, message: "The cell could not be read. Enter a value" });
      }
    }
  }
  const bySheet = <T>(pick: (key: SheetKey) => T): Record<SheetKey, T> => ({
    milestones: pick("milestones"),
    waterfall_tasks: pick("waterfall_tasks"),
    release_trains: pick("release_trains"),
    sprints: pick("sprints"),
    work_items: pick("work_items"),
  });
  const parsed = validateWorkbook(
    bySheet((key) => rowsOf(key).map((r) => r.cells)),
    bySheet((key) => rowsOf(key).map((r) => r.rowNumber)),
    errors,
  );
  if ("ok" in parsed) return { ...parsed, rawSheets };
  const result = await importWorkbook(input.projectId, parsed);
  return !result.ok && result.reason === "validation" ? { ...result, rawSheets } : result;
}

/** Checks a validated workbook for cycles and writes it to the project in one transaction. */
export async function importWorkbook(projectId: string, parsed: ParsedWorkbook): Promise<ImportResult> {
  const { book, rowNumbers } = parsed;
  const edges = blockingEdges(book);
  const cyclePath = findWorkbookCycle(book, edges);
  if (cyclePath) {
    return {
      ok: false,
      reason: "dependency_cycle",
      cyclePath,
      message: `Circular dependency: ${cyclePath.join(" -> ")}`,
    };
  }

  return db.transaction(async (tx): Promise<ImportResult> => {
    // The lock makes concurrent imports into one project wait for each other.
    const [project] = await tx.select().from(projects).where(eq(projects.id, projectId)).for("update");
    if (!project) throw new ServiceError(404, "project_not_found", "Project not found");
    const scope: ProjectScope = { organizationId: project.organizationId, projectId: project.id };

    const statusKeys = project.workflowConfigJson.columns.map((c) => c.key);
    const errors = await findExistingCodes(tx, scope, parsed);
    book.work_items.forEach((row, i) => {
      if (row.status === undefined || statusKeys.includes(row.status)) return;
      errors.push({
        sheet: sheetName("work_items"),
        rowNumber: rowNumbers.work_items[i] ?? null,
        field: "status",
        message: `Unknown status "${row.status}". Expected one of: ${statusKeys.join(", ")}`,
      });
    });
    if (errors.length > 0) return invalid(errors);

    const memberIdByEmail = await loadAssignableMembers(tx, scope);
    const assigneeWarnings: ImportRowError[] = [];
    const resolveAssignee = (email: string | undefined, index: number): string | null => {
      if (email === undefined) return null;
      const userId = memberIdByEmail.get(email.toLowerCase());
      if (userId) return userId;
      assigneeWarnings.push({
        sheet: sheetName("work_items"),
        rowNumber: rowNumbers.work_items[index] ?? null,
        field: "assignee_email",
        message: `"${email}" is not a member of this project, so the work item was left unassigned`,
      });
      return null;
    };

    const newIds = (codes: string[]) => new Map(codes.map((code) => [code, randomUUID() as string]));
    const milestoneIds = newIds(book.milestones.map((r) => r.milestone_code));
    const taskIds = newIds(book.waterfall_tasks.map((r) => r.waterfall_task_code));
    const trainIds = newIds(book.release_trains.map((r) => r.release_train_code));
    const sprintIds = newIds(book.sprints.map((r) => r.sprint_code));
    const itemIds = newIds(book.work_items.map((r) => r.work_item_code));
    const optionalId = (ids: Map<string, string>, code: string | undefined) =>
      code === undefined ? null : lookUp(ids, code);

    const milestoneRows = book.milestones.map((r) => ({
      ...scope,
      id: lookUp(milestoneIds, r.milestone_code),
      externalCode: r.milestone_code,
      name: r.name,
      description: r.description,
      isPaidDeliverable: r.is_paid_deliverable,
      paymentAmount: r.payment_amount?.toFixed(2),
      plannedDate: r.planned_date,
    }));
    const taskRows = book.waterfall_tasks.map((r) => ({
      ...scope,
      id: lookUp(taskIds, r.waterfall_task_code),
      milestoneId: lookUp(milestoneIds, r.milestone_code),
      parentTaskId: optionalId(taskIds, r.parent_code),
      externalCode: r.waterfall_task_code,
      name: r.name,
      plannedStart: r.planned_start,
      plannedEnd: r.planned_end,
      durationDays: durationOf(r),
    }));
    const trainRows = book.release_trains.map((r) => ({
      ...scope,
      id: lookUp(trainIds, r.release_train_code),
      externalCode: r.release_train_code,
      name: r.name,
      customerValueObjective: r.customer_value_objective,
      wsjfScore: r.wsjf_score?.toFixed(2),
      targetMilestoneId: optionalId(milestoneIds, r.milestone_code),
    }));
    const sprintRows = book.sprints.map((r) => ({
      ...scope,
      id: lookUp(sprintIds, r.sprint_code),
      releaseTrainId: optionalId(trainIds, r.release_train_code),
      waterfallTaskId: optionalId(taskIds, r.waterfall_task_code),
      externalCode: r.sprint_code,
      name: r.name,
      startDate: r.start_date,
      endDate: r.end_date,
      capacityPoints: r.capacity_points,
    }));
    const itemRows = book.work_items.map((r, i) => ({
      ...scope,
      id: lookUp(itemIds, r.work_item_code),
      externalCode: r.work_item_code,
      type: r.type,
      title: r.title,
      description: r.description,
      parentId: optionalId(itemIds, r.parent_code),
      waterfallTaskId: optionalId(taskIds, r.waterfall_task_code),
      releaseTrainId: optionalId(trainIds, r.release_train_code),
      sprintId: optionalId(sprintIds, r.sprint_code),
      assigneeId: resolveAssignee(r.assignee_email, i),
      businessValue: r.business_value,
      storyPoints: r.story_points,
      status: r.status ?? statusKeys[0],
    }));
    const nodeIds = new Map([...milestoneIds, ...taskIds, ...itemIds]);
    const dependencyRows = edges.map((e) => ({
      ...scope,
      sourceType: e.sourceType,
      sourceId: lookUp(nodeIds, e.sourceId),
      targetType: e.targetType,
      targetId: lookUp(nodeIds, e.targetId),
      relationType: e.relationType,
    }));

    for (const rows of chunks(milestoneRows)) await tx.insert(milestones).values(rows);
    for (const rows of chunks(parentsFirst(taskRows, (r) => r.parentTaskId))) await tx.insert(waterfallTasks).values(rows);
    for (const rows of chunks(trainRows)) await tx.insert(releaseTrains).values(rows);
    for (const rows of chunks(sprintRows)) await tx.insert(sprints).values(rows);
    for (const rows of chunks(parentsFirst(itemRows, (r) => r.parentId))) await tx.insert(workItems).values(rows);
    for (const rows of chunks(dependencyRows)) await tx.insert(dependencies).values(rows);

    const schedule = await recalculateProjectSchedule(tx, scope);
    return {
      ok: true,
      imported: {
        milestones: milestoneRows.length,
        waterfallTasks: taskRows.length,
        releaseTrains: trainRows.length,
        sprints: sprintRows.length,
        workItems: itemRows.length,
        dependencies: dependencyRows.length,
      },
      criticalPath: schedule.criticalPath,
      projectDurationDays: schedule.projectDurationDays,
      scheduleWarnings: schedule.warnings,
      assigneeWarnings,
    };
  });
}

/**
 * Reports workbook codes the project already uses. Milestones, waterfall tasks and work items
 * share one set of codes, as they do inside a workbook.
 */
async function findExistingCodes(
  tx: Transaction,
  { organizationId, projectId }: ProjectScope,
  { book, rowNumbers }: ParsedWorkbook,
): Promise<ImportRowError[]> {
  const codesIn = async (
    table: typeof milestones | typeof waterfallTasks | typeof workItems | typeof releaseTrains | typeof sprints,
  ) => {
    const rows = await tx
      .select({ code: table.externalCode })
      .from(table)
      .where(and(eq(table.organizationId, organizationId), eq(table.projectId, projectId)));
    return rows.map((r) => r.code);
  };
  const nodeCodes = new Set([
    ...(await codesIn(milestones)),
    ...(await codesIn(waterfallTasks)),
    ...(await codesIn(workItems)),
  ]);
  const trainCodes = new Set(await codesIn(releaseTrains));
  const sprintCodes = new Set(await codesIn(sprints));

  const check = (key: SheetKey, field: string, codes: string[], existing: Set<string>): ImportRowError[] =>
    codes.flatMap((code, i) =>
      existing.has(code)
        ? [{
            sheet: sheetName(key),
            rowNumber: rowNumbers[key][i] ?? null,
            field,
            message: `Code "${code}" already exists in this project`,
          }]
        : [],
    );
  return [
    ...check("milestones", "milestone_code", book.milestones.map((r) => r.milestone_code), nodeCodes),
    ...check("waterfall_tasks", "waterfall_task_code", book.waterfall_tasks.map((r) => r.waterfall_task_code), nodeCodes),
    ...check("release_trains", "release_train_code", book.release_trains.map((r) => r.release_train_code), trainCodes),
    ...check("sprints", "sprint_code", book.sprints.map((r) => r.sprint_code), sprintCodes),
    ...check("work_items", "work_item_code", book.work_items.map((r) => r.work_item_code), nodeCodes),
  ];
}

/** User ids of invited and active members, by lower-case email. */
export async function loadAssignableMembers(tx: Transaction, { organizationId, projectId }: ProjectScope) {
  const members = await tx
    .select({ userId: users.id, email: users.email, status: projectMembers.status })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(and(eq(projectMembers.organizationId, organizationId), eq(projectMembers.projectId, projectId)));
  return new Map(members.filter((m) => m.status !== "blocked").map((m) => [m.email.toLowerCase(), m.userId]));
}

/** Postgres allows 65,535 parameters per statement, so large sheets are inserted in parts. */
function* chunks<T>(rows: readonly T[], size = 1000): Generator<T[]> {
  for (let i = 0; i < rows.length; i += size) yield rows.slice(i, i + size);
}

/** Orders rows so a parent is never inserted after its child. The hierarchy must be acyclic. */
function parentsFirst<T extends { id: string }>(rows: readonly T[], parentOf: (row: T) => string | null): T[] {
  const children = new Map<string | null, T[]>();
  for (const row of rows) {
    const siblings = children.get(parentOf(row));
    if (siblings) siblings.push(row);
    else children.set(parentOf(row), [row]);
  }
  const ordered = [...(children.get(null) ?? [])];
  for (const row of ordered) ordered.push(...(children.get(row.id) ?? []));
  return ordered;
}
