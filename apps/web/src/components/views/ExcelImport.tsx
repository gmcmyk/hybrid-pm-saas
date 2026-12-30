"use client";
import type { ImportResult, ImportRowError, RepairPatch } from "@hybrid-pm/shared";
import { Download, FileSpreadsheet, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { Button, Notice } from "@/components/ui";
import { EntityLink, LinkedText } from "@/components/ui/EntityLink";
import { EXCEL_TEMPLATE_URL } from "@/lib/apiClient";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";
import { ImportSummary } from "./ImportSummary";

const cellKey = (c: { sheet: string; rowNumber: number | null; field: string | null }) => `${c.sheet}|${c.rowNumber}|${c.field}`;

export function ExcelImport() {
  const { api } = useSession();
  const { workspace: { project }, reload } = useWorkspace();
  const upload = useAction();
  const [result, setResult] = useState<ImportResult | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [wrongType, setWrongType] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const finish = async (next: ImportResult) => {
    setResult(next);
    if (next.ok) await reload();
  };
  const send = (file: File | undefined) => {
    if (!file || upload.busy) return;
    setWrongType(!file.name.toLowerCase().endsWith(".xlsx"));
    if (!file.name.toLowerCase().endsWith(".xlsx")) return;
    setFileName(file.name);
    setResult(null);
    void upload.run(async () => finish(await api.importExcel(project.id, file)));
  };

  return (
    <section className="bg-sheet p-5">
      <h2 className="text-2xl">Import from Excel</h2>
      <p className="mt-1 max-w-[60ch]">Fill in the template, then drop it here. If any row has a problem, nothing is imported until it is fixed.</p>
      <a href={EXCEL_TEMPLATE_URL} download className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-[3px] border border-ink px-4 font-bold hover:bg-rail-pale">
        <Download aria-hidden className="size-4" /> Download the template
      </a>
      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); send(e.dataTransfer.files[0]); }}
        className={`mt-4 flex flex-col items-center gap-3 border-2 border-dashed px-4 py-9 text-center ${dragging ? "border-rail bg-rail-pale" : "border-ink-soft"}`}
      >
        <FileSpreadsheet aria-hidden className="size-9 text-rail" />
        <p>{upload.busy ? `Checking ${fileName}` : "Drop an .xlsx file here"}</p>
        <input
          ref={input} type="file" accept=".xlsx" className="sr-only" aria-label="Excel workbook" tabIndex={-1}
          onChange={(e) => { send(e.target.files?.[0]); e.target.value = ""; }}
        />
        <Button variant="primary" busy={upload.busy} onClick={() => input.current?.click()}>Choose a file</Button>
      </div>
      <div className="mt-5 space-y-4 empty:hidden">
        {wrongType && <Notice tone="signal" title="That is not an .xlsx file">Save the workbook as .xlsx, then try again.</Notice>}
        {upload.error && <Notice tone="signal" title="The file was not imported">{upload.error}</Notice>}
        {result && <ImportOutcome result={result} onResult={finish} />}
      </div>
    </section>
  );
}

/** What came of an import: a summary, or the problems with AI help to repair them. */
export function ImportOutcome({ result, onResult }: { result: ImportResult; onResult: (result: ImportResult) => Promise<void> }) {
  if (result.ok) return <ImportSummary result={result} />;
  if (result.reason === "dependency_cycle") {
    return (
      <Notice tone="signal" title="Some rows wait for each other in a circle">
        {result.cyclePath.map((code, i) => <span key={i}>{i > 0 && " blocks "}<EntityLink newTab code={code} /></span>)}. Remove one of these links in Excel, then import the file again.
      </Notice>
    );
  }
  return <RepairTable key={JSON.stringify(result.errors)} failure={result} onResult={onResult} />;
}

type ValidationFailure = Extract<ImportResult, { reason: "validation" }>;

function RepairTable({ failure, onResult }: { failure: ValidationFailure; onResult: (result: ImportResult) => Promise<void> }) {
  const { api } = useSession();
  const { workspace: { project } } = useWorkspace();
  const suggest = useAction();
  const apply = useAction();
  const { errors, rawSheets } = failure;
  /** New values by cell. Only non-empty ones are applied. */
  const [fixes, setFixes] = useState<Record<string, string>>({});
  const [suggestions, setSuggestions] = useState<Map<string, RepairPatch> | null>(null);

  const askAi = () => suggest.run(async () => {
    if (!rawSheets) return;
    // The API reads at most 500 errors in one go.
    const { patches } = await api.suggestRepairs(project.id, rawSheets, errors.slice(0, 500));
    setSuggestions(new Map(patches.map((p) => [cellKey(p), p])));
    setFixes((current) => ({ ...Object.fromEntries(patches.map((p) => [cellKey(p), p.suggestedValue])), ...current }));
  });
  const cells = [...new Map(errors.map((e) => [cellKey(e), e])).values()];
  const patches = cells.flatMap((e) => {
    const suggestedValue = fixes[cellKey(e)]?.trim();
    return suggestedValue && e.rowNumber !== null && e.field ? [{ sheet: e.sheet, rowNumber: e.rowNumber, field: e.field, suggestedValue }] : [];
  });
  const currentValue = (e: ImportRowError) => {
    const value = rawSheets?.[e.sheet]?.find((r) => r.rowNumber === e.rowNumber)?.cells[e.field ?? ""];
    return value === undefined ? "Blank" : String(value);
  };

  return (
    <div>
      <Notice tone="signal" title={`${errors.length} ${errors.length === 1 ? "problem" : "problems"} to fix. Nothing was imported.`}>
        {rawSheets ? "Fix the cells here, or correct the file in Excel and import it again." : "Correct the file in Excel, then import it again."}
      </Notice>
      {rawSheets && (
        <div className="mt-4 border-l-4 border-rail bg-rail-pale px-4 py-3">
          <h3>AI auto-fix suggestions</h3>
          {suggestions === null ? (
            <p className="mt-1">AI can suggest values for typos, broken references and unclear dates. You review each one.</p>
          ) : suggestions.size === 0 ? (
            <p className="mt-1">AI found no safe suggestion. Enter the values yourself.</p>
          ) : (
            <p className="mt-1">{suggestions.size} of {cells.length} filled in below. Change or clear any you disagree with.</p>
          )}
          {suggest.error && <p role="alert" className="mt-1 font-bold text-signal">{suggest.error}</p>}
          <Button className="mt-3" busy={suggest.busy} onClick={askAi} icon={<Sparkles aria-hidden className="size-4" />}>
            {suggestions === null ? "Suggest fixes" : "Suggest again"}
          </Button>
        </div>
      )}
      <div className="mt-4 max-h-[32rem] overflow-auto">
        <table className="table-plain">
          <thead className="sticky top-0 z-10 bg-sheet"><tr><th>Where</th><th>Problem</th>{rawSheets && <><th>Now</th><th>New value</th></>}</tr></thead>
          <tbody>
            {errors.map((e, i) => {
              const key = cellKey(e);
              const suggestion = suggestions?.get(key);
              return (
                <tr key={`${key}-${i}`}>
                  <td><b>{e.sheet}</b><br />{e.rowNumber !== null && `Row ${e.rowNumber}`}{e.field && `, ${e.field}`}</td>
                  <td><LinkedText newTab text={e.message} /></td>
                  {rawSheets && (
                    <>
                      <td className="break-words">{e.field && currentValue(e)}</td>
                      <td className="min-w-44">
                        {e.field && e.rowNumber !== null && (
                          <input
                            aria-label={`New value for ${e.sheet} row ${e.rowNumber}, ${e.field}`} value={fixes[key] ?? ""}
                            onChange={(event) => setFixes({ ...fixes, [key]: event.target.value })}
                            className={`control ${suggestion && fixes[key] === suggestion.suggestedValue ? "border-rail! bg-rail-pale" : ""}`}
                          />
                        )}
                        {suggestion && <span className="mt-1 block text-sm text-ink-soft">AI: {suggestion.reason}</span>}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rawSheets && (
        <div className="mt-4 space-y-3">
          {apply.error && <Notice tone="signal" title="The fixes were not applied">{apply.error}</Notice>}
          <Button variant="primary" busy={apply.busy} disabled={patches.length === 0} onClick={() => apply.run(async () => onResult(await api.applyRepairs(project.id, rawSheets, patches)))}>
            {patches.length === 0 ? "Apply fixes and import" : `Apply ${patches.length} ${patches.length === 1 ? "fix" : "fixes"} and import`}
          </Button>
        </div>
      )}
    </div>
  );
}
