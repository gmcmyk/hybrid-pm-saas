import {
  type Database, db, eq, ne, organizations, projectMembers, projectRoles, projects, sql, systemModelRegistry,
  systemTemplates, type Transaction, users,
} from "@hybrid-pm/db";
import { type ModelRegistryEntry, ModelTierSchema, type SysadminOverview } from "@hybrid-pm/shared";
import { ServiceError } from "../errors.js";
import { SUPPORTED_PROVIDERS } from "./aiClient.js";

export async function requireSystemAdmin(executor: Database | Transaction, userId: string): Promise<void> {
  const [user] = await executor
    .select({ isSystemAdmin: users.isSystemAdmin })
    .from(users)
    .where(eq(users.id, userId));
  if (!user?.isSystemAdmin) throw new ServiceError(403, "not_system_admin", "Only a System Admin can do this");
}

export async function createOrganization(input: { sysadminUserId: string; name: string; slug: string }) {
  await requireSystemAdmin(db, input.sysadminUserId);
  const [organization] = await db
    .insert(organizations)
    .values({ name: input.name, slug: input.slug })
    .onConflictDoNothing({ target: organizations.slug })
    .returning();
  if (!organization) throw new ServiceError(409, "slug_taken", `Organization slug "${input.slug}" is already in use`);
  return organization;
}

/** Adds a person who can then be made a Project Admin. */
export async function createUser(input: { sysadminUserId: string; name: string; email: string }) {
  await requireSystemAdmin(db, input.sysadminUserId);
  const [existing] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${input.email.toLowerCase()}`);
  const [user] = existing
    ? []
    : await db.insert(users).values({ name: input.name, email: input.email.toLowerCase() }).onConflictDoNothing().returning();
  if (!user) throw new ServiceError(409, "email_taken", `${input.email} already has an account`);
  return { id: user.id, name: user.name, email: user.email, isSystemAdmin: user.isSystemAdmin };
}

export async function getSysadminOverview(sysadminUserId: string): Promise<SysadminOverview> {
  await requireSystemAdmin(db, sysadminUserId);
  const organizationRows = await db.select().from(organizations).orderBy(organizations.name);
  const projectRows = await db.select().from(projects).orderBy(projects.code);
  const memberRows = await db
    .select({ projectId: projectMembers.projectId, name: users.name, isProjectAdmin: projectRoles.isProjectAdmin })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .innerJoin(projectRoles, eq(projectRoles.id, projectMembers.projectRoleId))
    .where(ne(projectMembers.status, "blocked"));
  const userRows = await db.select().from(users).orderBy(users.name);
  const modelRows = await db.select().from(systemModelRegistry).where(eq(systemModelRegistry.isDefault, true));
  const templateRows = await db.select().from(systemTemplates).orderBy(systemTemplates.type, systemTemplates.name);

  return {
    organizations: organizationRows.map(({ id, name, slug, status }) => ({
      id, name, slug, status,
      projects: projectRows
        .filter((p) => p.organizationId === id)
        .map((p) => {
          const members = memberRows.filter((m) => m.projectId === p.id);
          return {
            id: p.id, code: p.code, name: p.name, memberCount: members.length,
            admins: members.filter((m) => m.isProjectAdmin).map((m) => m.name),
          };
        }),
    })),
    users: userRows.map(({ id, name, email, isSystemAdmin }) => ({ id, name, email, isSystemAdmin })),
    models: ModelTierSchema.options.flatMap((tier) =>
      modelRows
        .filter((m) => m.tierKey === tier)
        .map(({ tierKey, provider, modelId, maxTokens }) => ({ tierKey, provider, modelId, maxTokens })),
    ),
    supportedProviders: [...SUPPORTED_PROVIDERS],
    templates: templateRows.map(({ id, type, key, name, isDefault, configJson }) => ({
      id, type, key, name, isDefault, config: configJson,
    })),
  };
}

/** Makes a model the default of its tier, for every project. The previous model stays registered. */
export async function setTierModel(sysadminUserId: string, entry: ModelRegistryEntry): Promise<ModelRegistryEntry> {
  const { tierKey, provider, modelId, maxTokens } = entry;
  if (!SUPPORTED_PROVIDERS.includes(provider)) {
    throw new ServiceError(400, "unsupported_provider", `Use one of: ${SUPPORTED_PROVIDERS.join(", ")}`);
  }
  await db.transaction(async (tx) => {
    await requireSystemAdmin(tx, sysadminUserId);
    // Only one row per tier may be the default, so the old one is cleared first.
    await tx.update(systemModelRegistry).set({ isDefault: false }).where(eq(systemModelRegistry.tierKey, tierKey));
    await tx
      .insert(systemModelRegistry)
      .values({ tierKey, provider, modelId, maxTokens, isDefault: true })
      .onConflictDoUpdate({
        target: [systemModelRegistry.tierKey, systemModelRegistry.provider, systemModelRegistry.modelId],
        set: { maxTokens, isDefault: true },
      });
  });
  return entry;
}
