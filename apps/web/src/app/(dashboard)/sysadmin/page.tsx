"use client";
import type { ModelRegistryEntry, SysadminOverview } from "@hybrid-pm/shared";
import Link from "next/link";
import { useCallback, useState } from "react";
import { Button, Canvas, Field, Loading, Notice, PageHeader } from "@/components/ui";
import { textOf, useForm } from "@/components/views/NewProject";
import { TIERS } from "@/lib/format";
import { useAction, useResource } from "@/lib/hooks";
import { useSession } from "@/lib/session";

const TEMPLATE_TYPES: Record<string, string> = {
  roles: "Project roles", kanban: "Kanban boards", methodology: "Methodology", ai_preset: "AI presets",
};
const slugify = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export default function SysadminPage() {
  const { api, user, refreshUsers } = useSession();
  const { data, error, reload } = useResource(api.overview);
  const [saved, setSaved] = useState<string | null>(null);

  const finish = useCallback(async (message: string) => {
    await Promise.all([reload(), refreshUsers()]);
    setSaved(message);
  }, [reload, refreshUsers]);

  if (!user.isSystemAdmin) {
    return <Canvas><Notice tone="signal" title="Only a System Admin can open this page" /></Canvas>;
  }
  if (error && !data) return <Canvas><Notice tone="signal" title="The overview did not load">{error}</Notice></Canvas>;
  if (!data) return <Loading label="Loading the overview" />;

  return (
    <Canvas wide>
      <PageHeader title="System settings" intro="Set up organizations and projects, and choose the AI model behind each tier." />
      {saved && <div className="mb-6"><Notice tone="clear" title={saved} /></div>}
      <div className="grid gap-x-10 gap-y-12 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="space-y-12">
          <Organizations overview={data} />
          <Models overview={data} onSaved={finish} />
          <Templates templates={data.templates} />
        </div>
        <div className="space-y-8">
          <section className="space-y-2">
            <h2 className="text-lg">Create a project</h2>
            <p className="text-ink-soft">It gets its own copy of the default roles, board and AI preset.</p>
            <Link href="/projects/new" className="underline underline-offset-4">Open New Project</Link>
          </section>
          <NewOrganization onSaved={finish} />
          <NewPerson onSaved={finish} />
        </div>
      </div>
    </Canvas>
  );
}

function Organizations({ overview }: { overview: SysadminOverview }) {
  const { user } = useSession();
  return (
    <section>
      <h2 className="mb-4 text-lg">Organizations and projects</h2>
      {overview.organizations.length === 0 && <p>No organizations yet. Create the first one here.</p>}
      <div className="space-y-8">
        {overview.organizations.map((org) => (
          <article key={org.id}>
            <h3 className="text-lg">
              {org.name} {org.status === "suspended" && <span className="font-normal text-signal">(suspended)</span>}
            </h3>
            {org.projects.length === 0 ? (
              <p className="mt-1 text-ink-soft">No projects yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="table-plain mt-2">
                  <thead><tr><th>Code</th><th>Project</th><th>Project Admin</th><th>Members</th></tr></thead>
                  <tbody>
                    {org.projects.map((p) => (
                      <tr key={p.id}><td className="font-semibold">{user.memberships.some((m) => m.projectId === p.id) ? <Link href={`/projects/${p.id}`} className="hover:underline">{p.code}</Link> : p.code}</td><td>{p.name}</td><td>{p.admins.join(", ")}</td><td>{p.memberCount}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

type OnSaved = (message: string) => Promise<void>;

function NewOrganization({ onSaved }: { onSaved: OnSaved }) {
  const { api } = useSession();
  const { busy, error, onSubmit } = useForm(async (data) => {
    const name = textOf(data, "name");
    await api.createOrganization({ name, slug: textOf(data, "slug") || slugify(name) });
    await onSaved(`Created organization ${name}`);
  });
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h2 className="border-t border-line pt-5 text-lg">Create an organization</h2>
      <Field label="Organization name"><input name="name" required maxLength={200} autoFocus={window.location.hash === "#new-organization"} className="control" /></Field>
      <Field label="Short name (optional)" hint="Lower-case letters, digits and hyphens. Made from the name if left blank.">
        <input name="slug" pattern="[a-z0-9]+(-[a-z0-9]+)*" className="control" />
      </Field>
      {error && <Notice tone="signal" title="The organization was not created">{error}</Notice>}
      <Button type="submit" busy={busy}>Create organization</Button>
    </form>
  );
}

function NewPerson({ onSaved }: { onSaved: OnSaved }) {
  const { api } = useSession();
  const { busy, error, onSubmit } = useForm(async (data) => {
    const name = textOf(data, "name");
    await api.createUser({ name, email: textOf(data, "email") });
    await onSaved(`Added ${name}`);
  });
  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <h2 className="border-t border-line pt-5 text-lg">Add a person</h2>
      <p className="text-ink-soft">Add someone here first if they will be a Project Admin.</p>
      <Field label="Name"><input name="name" required maxLength={200} className="control" /></Field>
      <Field label="Email"><input name="email" type="email" required className="control" /></Field>
      {error && <Notice tone="signal" title="The person was not added">{error}</Notice>}
      <Button type="submit" busy={busy}>Add person</Button>
    </form>
  );
}

function Models({ overview, onSaved }: { overview: SysadminOverview; onSaved: OnSaved }) {
  return (
    <section>
      <h2 className="text-lg">AI models</h2>
      <p className="mt-1 mb-4 max-w-[70ch] text-ink-soft">Projects choose a tier, never a model. A change here applies to every project straight away.</p>
      <div className="grid gap-4 md:grid-cols-3">
        {(Object.keys(TIERS) as ModelRegistryEntry["tierKey"][]).map((tierKey) => {
          const model = overview.models.find((m) => m.tierKey === tierKey);
          return <TierForm key={`${tierKey}:${JSON.stringify(model)}`} tierKey={tierKey} model={model} providers={overview.supportedProviders} onSaved={onSaved} />;
        })}
      </div>
    </section>
  );
}

function TierForm({ tierKey, model, providers, onSaved }: {
  tierKey: ModelRegistryEntry["tierKey"]; model: ModelRegistryEntry | undefined; providers: string[]; onSaved: OnSaved;
}) {
  const { api } = useSession();
  const { busy, error, run } = useAction();
  const [draft, setDraft] = useState(model ?? { tierKey, provider: providers[0] ?? "", modelId: "", maxTokens: 8192 });
  const changed = JSON.stringify(draft) !== JSON.stringify(model);
  return (
    <form
      className="space-y-3 border-t border-line pt-5"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await api.setTierModel(draft);
          await onSaved(`${TIERS[tierKey]} now uses ${draft.modelId}`);
        });
      }}
    >
      <h3 className="text-lg">{TIERS[tierKey]}</h3>
      {!model && <p className="text-signal">No model is set, so agents on this tier do not work.</p>}
      <Field label="Provider">
        <select value={draft.provider} onChange={(e) => setDraft({ ...draft, provider: e.target.value })} className="control">
          {providers.map((p) => <option key={p}>{p}</option>)}
        </select>
      </Field>
      <Field label="Model ID"><input value={draft.modelId} required onChange={(e) => setDraft({ ...draft, modelId: e.target.value })} className="control" /></Field>
      <Field label="Longest answer, in tokens">
        <input type="number" min={256} max={1000000} required value={draft.maxTokens} onChange={(e) => setDraft({ ...draft, maxTokens: e.target.valueAsNumber || 0 })} className="control" />
      </Field>
      {error && <Notice tone="signal" title="The model was not saved">{error}</Notice>}
      <Button type="submit" busy={busy} disabled={!changed}>Save model</Button>
    </form>
  );
}

function Templates({ templates }: { templates: SysadminOverview["templates"] }) {
  return (
    <section>
      <h2 className="text-lg">Global templates</h2>
      <p className="mt-1 mb-4 max-w-[70ch] text-ink-soft">New projects copy the default of each type. Existing projects keep their own copy.</p>
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        {Object.entries(TEMPLATE_TYPES).map(([type, label]) => (
          <div key={type}>
            <h3 className="mb-2 border-b border-line pb-1.5">{label}</h3>
            {templates.filter((t) => t.type === type).map((t) => (
              <details key={t.id} className="border-b border-line py-2">
                <summary>{t.name}{t.isDefault && <span className="text-ink-soft"> (default)</span>}</summary>
                <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-paper p-3 text-xs">{JSON.stringify(t.config, null, 2)}</pre>
              </details>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
