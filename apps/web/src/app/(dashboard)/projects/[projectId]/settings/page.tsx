"use client";
import {
  type AiCapability, type ModelTier, type ProjectAiConfig, type ProjectPermission, type ProjectSettings,
} from "@hybrid-pm/shared";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useCallback, useState } from "react";
import { Button, Field, Loading, Notice, PageHeader } from "@/components/ui";
import { DodSettings } from "@/components/views/DodSettings";
import { FieldSettings } from "@/components/views/FieldSettings";
import { TicketPermissions } from "@/components/views/TicketPermissions";
import { CAPABILITIES, PERMISSIONS, TIERS } from "@/lib/format";
import { useAction, useResource } from "@/lib/hooks";
import { useSession } from "@/lib/session";
import { useWorkspace } from "@/lib/workspace";

const TABS = [["team", "Team and roles"], ["cards", "Card permissions"], ["fields", "Card fields"], ["done", "Definition of Done"], ["workflow", "Workflow and board"], ["ai", "AI models"]] as const;

export default function SettingsPage() {
  const { api } = useSession();
  const { workspace: { project, me }, reload: reloadWorkspace } = useWorkspace();
  const { data, error, reload } = useResource(useCallback(() => api.settings(project.id), [api, project.id]));
  const linkedTab = useSearchParams().get("tab");
  const [tab, setTab] = useState<(typeof TABS)[number][0]>(TABS.find(([key]) => key === linkedTab)?.[0] ?? "team");
  const [saved, setSaved] = useState<string | null>(null);
  const onSaved = async (message: string) => {
    await Promise.all([reload(), reloadWorkspace()]);
    setSaved(message);
  };

  if (!me.isProjectAdmin) return <Notice tone="signal" title="Only a Project Admin can open the settings" />;
  if (error && !data) return <Notice tone="signal" title="The settings did not load">{error}</Notice>;
  if (!data) return <Loading label="Loading the settings" />;
  const props = { settings: data, onSaved };
  return (
    <>
      <PageHeader title="Settings" intro="These belong to this project only. Changing them never affects another project." />
      <div role="group" aria-label="Settings section" className="mb-6 flex flex-wrap gap-1">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={tab === key} onClick={() => { setTab(key); setSaved(null); }} className="h-[34px] rounded-lg px-3 text-[13.5px] text-ink-soft hover:bg-hover aria-pressed:bg-hover aria-pressed:font-medium aria-pressed:text-ink">
            {label}
          </button>
        ))}
      </div>
      {saved && <div className="mb-6"><Notice tone="clear" title={saved} /></div>}
      {tab === "team" && <Team {...props} />}
      {tab === "cards" && <TicketPermissions key={JSON.stringify(data.roles)} {...props} />}
      {tab === "fields" && <FieldSettings key={JSON.stringify(data.workflow.customFieldsByType)} {...props} />}
      {tab === "done" && <DodSettings key={JSON.stringify(data.workflow.dodPolicy)} {...props} />}
      {tab === "workflow" && <Workflow {...props} />}
      {tab === "ai" && <AiModels {...props} />}
    </>
  );
}

interface TabProps {
  settings: ProjectSettings;
  onSaved: (message: string) => Promise<void>;
}

function Team({ settings, onSaved }: TabProps) {
  const { api, refreshUsers } = useSession();
  const { workspace: { project, me } } = useWorkspace();
  const { busy, error, run } = useAction();
  const defaultRole = settings.roles.find((r) => !r.isProjectAdmin) ?? settings.roles[0];
  const change = (message: string, action: () => Promise<unknown>) => run(async () => {
    await action();
    await Promise.all([onSaved(message), refreshUsers()]);
  });
  const invite = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email"));
    const name = String(data.get("name")).trim();
    void change(`Invited ${email}`, async () => {
      await api.saveMember(project.id, { email, projectRoleId: String(data.get("role")), ...(name && { name }) });
      form.reset();
    });
  };
  const statusText = { invited: "Invited", active: "Active", blocked: "Blocked" };
  return (
    <div className="space-y-10">
      {error && <Notice tone="signal" title="The change was not saved">{error}</Notice>}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section>
          <h2 className="mb-3 text-lg">Members</h2>
          <div className="overflow-x-auto">
            <table className="table-plain">
              <thead><tr><th>Name</th><th>Role</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {settings.members.map((m) => (
                  <tr key={m.id}>
                    <td><b>{m.name}</b>{m.id === me.memberId && " (you)"}<br /><span className="text-ink-soft">{m.email}</span></td>
                    <td className="min-w-44">
                      <select
                        aria-label={`Role of ${m.name}`} value={m.roleId} disabled={busy} className="control"
                        onChange={(e) => change(`Changed the role of ${m.name}`, () => api.saveMember(project.id, { email: m.email, projectRoleId: e.target.value }))}
                      >
                        {settings.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                      </select>
                    </td>
                    <td className={m.status === "blocked" ? "font-semibold text-signal" : ""}>{statusText[m.status]}</td>
                    <td className="text-right whitespace-nowrap">
                      {m.status !== "active" && (
                        <Button variant="quiet" disabled={busy} onClick={() => change(`${m.name} is now active`, () => api.saveMember(project.id, { email: m.email, projectRoleId: m.roleId, status: "active" }))}>Activate</Button>
                      )}
                      {m.status !== "blocked" && (
                        <Button variant="quiet" disabled={busy} onClick={() => change(`Blocked ${m.name}`, () => api.blockMember(project.id, m.id))}>Block</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <form onSubmit={invite} className="space-y-4 self-start border-t border-line pt-5">
          <h2 className="text-xl">Invite someone</h2>
          <Field label="Email"><input name="email" type="email" required className="control" /></Field>
          <Field label="Name (optional)"><input name="name" maxLength={200} className="control" /></Field>
          <Field label="Role">
            <select name="role" defaultValue={defaultRole?.id} className="control">{settings.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
          </Field>
          <p className="text-sm text-ink-soft">Emails are not sent yet. Tell them yourself, then activate them here.</p>
          <Button type="submit" variant="primary" busy={busy}>Invite</Button>
        </form>
      </div>
      <section>
        <h2 className="text-lg">What each role can do</h2>
        <p className="mt-1 mb-3 text-ink-soft">Project Admins can always do everything. Rights to cards are under Card permissions. AI prepares changes to sprints and release trains, and someone who may plan them approves each one.</p>
        <Permissions key={JSON.stringify(settings.roles)} roles={settings.roles} busy={busy} onSave={change} />
      </section>
    </div>
  );
}

function Permissions({ roles, busy, onSave }: {
  roles: ProjectSettings["roles"]; busy: boolean; onSave: (message: string, action: () => Promise<unknown>) => Promise<void>;
}) {
  const { api } = useSession();
  const { workspace: { project } } = useWorkspace();
  const [draft, setDraft] = useState(() => new Map(roles.map((r) => [r.id, new Set(r.permissions)])));
  const toggle = (roleId: string, permission: ProjectPermission) => {
    const next = new Set(draft.get(roleId));
    if (!next.delete(permission)) next.add(permission);
    setDraft(new Map(draft).set(roleId, next));
  };
  const changed = roles.filter((r) => {
    const now = draft.get(r.id);
    return now && (now.size !== r.permissions.length || r.permissions.some((p) => !now.has(p)));
  });
  return (
    <>
      <div className="overflow-x-auto">
        <table className="table-plain">
          <thead><tr><th>Permission</th>{roles.map((r) => <th key={r.id} scope="col">{r.name}</th>)}</tr></thead>
          <tbody>
            {(Object.keys(PERMISSIONS) as ProjectPermission[]).map((permission) => (
              <tr key={permission}>
                <th scope="row" className="border-b! border-line! font-normal!">{PERMISSIONS[permission]}</th>
                {roles.map((r) => (
                  <td key={r.id}>
                    <input
                      type="checkbox" className="size-5 accent-rail" aria-label={`${r.name}: ${PERMISSIONS[permission]}`}
                      disabled={r.isProjectAdmin || busy} checked={r.isProjectAdmin || (draft.get(r.id)?.has(permission) ?? false)}
                      onChange={() => toggle(r.id, permission)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button
        className="mt-4" variant="primary" busy={busy} disabled={changed.length === 0}
        onClick={() => onSave("Saved the role permissions", async () => {
          for (const r of changed) await api.saveRolePermissions(project.id, r.id, [...(draft.get(r.id) ?? [])]);
        })}
      >
        Save permissions
      </Button>
    </>
  );
}

function Workflow({ settings, onSaved }: TabProps) {
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <Columns key={JSON.stringify(settings.workflow.columns)} settings={settings} onSaved={onSaved} />
      <Cadence key={settings.sprintCadenceDays} settings={settings} onSaved={onSaved} />
    </div>
  );
}

function Columns({ settings, onSaved }: TabProps) {
  const { api } = useSession();
  const { workspace: { project, workItems } } = useWorkspace();
  const { busy, error, run } = useAction();
  const [columns, setColumns] = useState(settings.workflow.columns);
  const changed = JSON.stringify(columns) !== JSON.stringify(settings.workflow.columns);
  const move = (from: number, to: number) => {
    const next = [...columns];
    next.splice(to, 0, ...next.splice(from, 1));
    setColumns(next);
  };
  const add = () => {
    let n = columns.length + 1;
    while (columns.some((c) => c.key === `column_${n}`)) n++;
    setColumns([...columns.slice(0, -1), { key: `column_${n}`, name: "New column" }, ...columns.slice(-1)]);
  };
  return (
    <section>
      <h2 className="text-lg">Board columns</h2>
      <p className="mt-1 mb-4 max-w-[65ch] text-ink-soft">Work moves from top to bottom. The last column means done, so work in it no longer counts as blocking or at risk.</p>
      <ol className="space-y-2">
        {columns.map((column, i) => {
          const count = workItems.filter((w) => w.status === column.key).length;
          return (
            <li key={column.key} className="flex flex-wrap items-center gap-2">
              <input
                aria-label={`Name of column ${i + 1}`} value={column.name} className="control min-w-40 flex-1"
                onChange={(e) => setColumns(columns.map((c) => (c.key === column.key ? { ...c, name: e.target.value } : c)))}
              />
              <span className="w-24 text-sm text-ink-soft">{count} {count === 1 ? "item" : "items"}{i === columns.length - 1 && ", done"}</span>
              <Button aria-label={`Move ${column.name} up`} disabled={i === 0} onClick={() => move(i, i - 1)} className="px-2.5!"><ArrowUp aria-hidden className="size-4" /></Button>
              <Button aria-label={`Move ${column.name} down`} disabled={i === columns.length - 1} onClick={() => move(i, i + 1)} className="px-2.5!"><ArrowDown aria-hidden className="size-4" /></Button>
              <Button
                aria-label={`Remove ${column.name}`} title={count > 0 ? "Move its work items first" : undefined} className="px-2.5!"
                disabled={count > 0 || columns.length === 1} onClick={() => setColumns(columns.filter((c) => c.key !== column.key))}
              >
                <Trash2 aria-hidden className="size-4" />
              </Button>
            </li>
          );
        })}
      </ol>
      {error && <div className="mt-4"><Notice tone="signal" title="The columns were not saved">{error}</Notice></div>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button variant="primary" busy={busy} disabled={!changed || columns.some((c) => !c.name.trim())} onClick={() => run(async () => {
          await api.saveKanban(project.id, { columns });
          await onSaved("Saved the board columns");
        })}>
          Save columns
        </Button>
        <Button onClick={add}>Add a column</Button>
      </div>
    </section>
  );
}

function Cadence({ settings, onSaved }: TabProps) {
  const { api } = useSession();
  const { workspace: { project } } = useWorkspace();
  const { busy, error, run } = useAction();
  const [length, setLength] = useState(settings.sprintCadenceDays);
  return (
    <form
      className="space-y-4 self-start border-t border-line pt-5"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await api.saveSprintCadence(project.id, length);
          await onSaved(`New sprints will last ${length} days`);
        });
      }}
    >
      <h2 className="text-xl">Sprint length</h2>
      <Field label="Days per sprint" hint="Applies to sprints planned from now on. Existing sprints keep their dates.">
        <input type="number" min={1} max={365} required value={length || ""} onChange={(e) => setLength(e.target.valueAsNumber || 0)} className="control" />
      </Field>
      {error && <Notice tone="signal" title="The sprint length was not saved">{error}</Notice>}
      <Button type="submit" variant="primary" busy={busy} disabled={length === settings.sprintCadenceDays}>Save sprint length</Button>
    </form>
  );
}

const PRESET_NOTES: Record<string, string> = {
  balanced: "Strong models for planning, fast ones for daily work.",
  high_precision: "The strongest models wherever accuracy matters most.",
  cost_optimized: "Cheaper models, for simple or low-risk projects.",
};

function AiModels({ settings, onSaved }: TabProps) {
  const { api } = useSession();
  const { workspace: { project } } = useWorkspace();
  const { busy, error, run } = useAction();
  const [config, setConfig] = useState<ProjectAiConfig>(settings.aiConfig);
  const sameRouting = (a: ProjectAiConfig["routing"], b: ProjectAiConfig["routing"]) =>
    (Object.keys(CAPABILITIES) as AiCapability[]).every((c) => a[c] === b[c]);
  const setTier = (capability: AiCapability, tier: ModelTier) => {
    const routing = { ...config.routing, [capability]: tier };
    const match = settings.aiPresets.find((p) => sameRouting(p.config.routing, routing));
    setConfig({ ...config, routing, preset: match?.config.preset ?? "custom" });
  };
  const changed = config.preset !== settings.aiConfig.preset || !sameRouting(config.routing, settings.aiConfig.routing)
    || config.guardrails.redactPiiBeforeLlm !== settings.aiConfig.guardrails.redactPiiBeforeLlm;
  return (
    <div className="max-w-5xl space-y-10">
      <fieldset>
        <legend className="mb-3 text-lg font-semibold">Preset</legend>
        <div className="grid gap-3 md:grid-cols-3">
          {[...settings.aiPresets].sort((a, b) => a.name.localeCompare(b.name)).map((p) => (
            <label key={p.key} className="flex gap-3 rounded-xl border border-line p-4 has-checked:border-rail has-checked:bg-rail-pale">
              <input
                type="radio" name="preset" className="mt-1 size-5 accent-rail" checked={config.preset === p.config.preset}
                onChange={() => setConfig({ ...config, preset: p.config.preset, routing: p.config.routing })}
              />
              <span><b className="block text-lg">{p.name}</b>{PRESET_NOTES[p.key]}</span>
            </label>
          ))}
        </div>
        {config.preset === "custom" && <p className="mt-3">This project uses its own mix. Pick a preset to replace it.</p>}
      </fieldset>
      <section>
        <h2 className="text-lg">Tier for each kind of AI work</h2>
        <p className="mt-1 mb-3 text-ink-soft">A System Admin decides which model each tier uses.</p>
        <div className="overflow-x-auto">
          <table className="table-plain">
            <thead><tr><th>AI work</th>{Object.values(TIERS).map((t) => <th key={t}>{t}</th>)}</tr></thead>
            <tbody>
              {(Object.entries(CAPABILITIES) as [AiCapability, { name: string; use: string }][]).map(([capability, { name, use }]) => (
                <tr key={capability}>
                  <td><b>{name}</b><br /><span className="text-ink-soft">{use}</span></td>
                  {(Object.entries(TIERS) as [ModelTier, string][]).map(([tier, label]) => (
                    <td key={tier}>
                      <input type="radio" name={capability} className="size-5 accent-rail" aria-label={`${name}: ${label}`} checked={config.routing[capability] === tier} onChange={() => setTier(capability, tier)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <label className="flex max-w-[70ch] gap-3">
        <input
          type="checkbox" className="mt-0.5 size-5 shrink-0 accent-rail" checked={config.guardrails.redactPiiBeforeLlm}
          onChange={(e) => setConfig({ ...config, guardrails: { ...config.guardrails, redactPiiBeforeLlm: e.target.checked } })}
        />
        <span><b>Hide personal details from AI models</b><br />Replaces emails, phone numbers and members&apos; names before anything is sent.</span>
      </label>
      {error && <Notice tone="signal" title="The AI settings were not saved">{error}</Notice>}
      <Button variant="primary" busy={busy} disabled={!changed} onClick={() => run(async () => {
        await api.saveAiConfig(project.id, config);
        await onSaved("Saved the AI settings");
      })}>
        Save AI settings
      </Button>
    </div>
  );
}
