import { type Database, db, eq, organizations, type Transaction, users } from "@hybrid-pm/db";
import { ServiceError } from "../errors.js";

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
