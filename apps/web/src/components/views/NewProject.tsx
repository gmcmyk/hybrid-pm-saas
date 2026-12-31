"use client";
import type { SysadminOverview } from "@hybrid-pm/shared";
import type { FormEvent } from "react";
import { Button, Field, Notice } from "@/components/ui";
import { useAction } from "@/lib/hooks";
import { useSession } from "@/lib/session";

/** Runs a form's action, then clears it. */
export function useForm(action: (data: FormData) => Promise<void>) {
  const { busy, error, run } = useAction();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    void run(async () => {
      await action(new FormData(form));
      form.reset();
    });
  };
  return { busy, error, onSubmit };
}
export const textOf = (data: FormData, name: string) => String(data.get(name) ?? "").trim();

/** Creates the empty project. Only System Admins may. */
export function NewProjectForm({ overview, defaultAdminId, onCreated }: {
  overview: SysadminOverview; defaultAdminId: string; onCreated: (projectId: string) => Promise<void>;
}) {
  const { api } = useSession();
  const { busy, error, onSubmit } = useForm(async (data) => {
    const name = textOf(data, "name");
    const adminId = textOf(data, "adminId");
    const description = textOf(data, "description");
    const { project } = await api.provisionProject({
      organizationId: textOf(data, "organizationId"), name, code: textOf(data, "code"),
      initialProjectAdminUserId: adminId, sprintCadenceDays: Number(textOf(data, "cadence")),
      ...(description && { description }),
    });
    await onCreated(project.id);
  });
  const organizations = overview.organizations.filter((o) => o.status === "active");
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label="Project name"><input name="name" required maxLength={200} className="control" /></Field>
      <Field label="Organization">
        <select name="organizationId" required className="control">
          {organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </Field>
      <Field label="Project Admin" hint="The person who plans and runs the project.">
        <select name="adminId" required defaultValue={overview.users.some((u) => u.id === defaultAdminId) ? defaultAdminId : ""} className="control">
          <option value="" disabled>Choose a person</option>
          {overview.users.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.email})</option>)}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Code" hint="Such as PORTAL"><input name="code" required maxLength={50} className="control" /></Field>
        <Field label="Sprint length" hint="In days"><input name="cadence" type="number" min={1} max={365} defaultValue={14} required className="control" /></Field>
      </div>
      <Field label="Description (optional)"><textarea name="description" rows={2} className="control" /></Field>
      {error && <Notice tone="signal" title="The project was not created">{error}</Notice>}
      <Button type="submit" variant="primary" busy={busy} disabled={organizations.length === 0}>Create project</Button>
    </form>
  );
}
