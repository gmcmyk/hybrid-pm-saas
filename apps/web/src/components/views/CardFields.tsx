"use client";
import { type CardField, type CardFieldValue, fieldsOf, type Workspace } from "@hybrid-pm/shared";
import { Field, SectionTitle } from "@/components/ui";
import { LinkedText } from "@/components/ui/EntityLink";
import { showFieldValue } from "@/lib/format";
import { useWorkspace } from "@/lib/workspace";

type Card = Workspace["workItems"][number];

const Value = ({ field, value }: { field: CardField; value: CardFieldValue }) =>
  field.type === "url" ? <a href={String(value)} target="_blank" rel="noreferrer" className="break-all underline underline-offset-4">{String(value)}</a>
  : typeof value === "string" && field.type !== "date" ? <span className="break-words whitespace-pre-wrap"><LinkedText text={value} /></span>
  : showFieldValue(field, value);

/** The extra fields of a card's type, on its own page. */
export function CardFields({ card }: { card: Card }) {
  const { workspace: { project } } = useWorkspace();
  const fields = fieldsOf(project.workflow, card.type);
  if (fields.length === 0) return null;
  return (
    <section>
      <SectionTitle>Details</SectionTitle>
      <dl className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-y-2">
        {fields.map((f) => {
          const value = card.fields[f.key];
          return (
            <div key={f.key} className="contents">
              <dt className="text-ink-soft">{f.label}</dt>
              <dd>{value === undefined ? <span className="text-ink-soft">{f.required ? "Required, not filled in yet" : "Not filled in"}</span> : <Value field={f} value={value} />}</dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

/** The filled-in fields that belong on the board, in one line. */
export function BoardFields({ card }: { card: Card }) {
  const { workspace: { project } } = useWorkspace();
  const shown = fieldsOf(project.workflow, card.type).filter((f) => f.showOnBoard && card.fields[f.key] !== undefined);
  if (shown.length === 0) return null;
  return <p className="mt-1 line-clamp-2 text-[13px] break-words">{shown.map((f) => `${f.label}: ${showFieldValue(f, card.fields[f.key]!)}`).join(", ")}</p>;
}

/** One field in the card editor. Every value is text here, and empty means none. */
export function CardFieldInput({ field, value, disabled, onChange }: { field: CardField; value: string; disabled: boolean; onChange: (value: string) => void }) {
  const bind = { value, disabled, className: "control", onChange: (e: { target: { value: string } }) => onChange(e.target.value) };
  const label = field.required ? `${field.label} (required)` : field.label;
  switch (field.type) {
    case "long_text": return <div className="sm:col-span-2"><Field label={label}><textarea maxLength={20000} {...bind} className="control field-sizing-content min-h-20" /></Field></div>;
    case "select": case "boolean": {
      const options = field.type === "boolean" ? [["true", "Yes"], ["false", "No"]] : field.options.map((o) => [o, o]);
      return (
        <Field label={label}>
          <select {...bind}>
            <option value="">Not set</option>
            {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            {value !== "" && !options.some(([key]) => key === value) && <option value={value} disabled>{value} (no longer offered)</option>}
          </select>
        </Field>
      );
    }
    case "number": return <Field label={label}><input type="number" step="any" {...bind} /></Field>;
    case "date": return <Field label={label} hint="For information only. It does not change the schedule."><input type="date" {...bind} /></Field>;
    case "url": return <Field label={label}><input type="url" placeholder="https://" maxLength={2000} {...bind} /></Field>;
    case "text": return <Field label={label}><input maxLength={500} {...bind} /></Field>;
  }
}
