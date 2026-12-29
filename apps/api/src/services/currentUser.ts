import { and, db, eq, organizations, projectMembers, projectRoles, projects, users } from "@hybrid-pm/db";
import type { CurrentUser } from "@hybrid-pm/shared";
import { ServiceError } from "../errors.js";

/** Users with their active memberships, for one user or, without an id, for everyone. */
async function loadUsers(userId?: string): Promise<CurrentUser[]> {
  const people = await db
    .select({ id: users.id, name: users.name, email: users.email, isSystemAdmin: users.isSystemAdmin })
    .from(users)
    .where(userId === undefined ? undefined : eq(users.id, userId))
    .orderBy(users.createdAt);
  const memberships = await db
    .select({
      userId: projectMembers.userId,
      projectId: projects.id,
      projectName: projects.name,
      projectCode: projects.code,
      organizationName: organizations.name,
      memberId: projectMembers.id,
      roleKey: projectRoles.key,
      roleName: projectRoles.name,
      isProjectAdmin: projectRoles.isProjectAdmin,
      permissions: projectRoles.permissions,
    })
    .from(projectMembers)
    .innerJoin(projects, eq(projects.id, projectMembers.projectId))
    .innerJoin(organizations, eq(organizations.id, projects.organizationId))
    .innerJoin(projectRoles, eq(projectRoles.id, projectMembers.projectRoleId))
    .where(
      and(eq(projectMembers.status, "active"), userId === undefined ? undefined : eq(projectMembers.userId, userId)),
    )
    .orderBy(projects.createdAt);
  return people.map((person) => ({
    ...person,
    memberships: memberships.filter((m) => m.userId === person.id).map(({ userId: _, ...m }) => m),
  }));
}

export async function getCurrentUser(userId: string): Promise<CurrentUser> {
  const [user] = await loadUsers(userId);
  if (!user) throw new ServiceError(401, "unauthenticated", "This user no longer exists");
  return user;
}

/** Local development only: everyone the role switcher can act as. */
export const listDevUsers = (): Promise<CurrentUser[]> => loadUsers();
