import { createTestDatabase } from "@hybrid-pm/db/testing";

/** Points the test workers at a throwaway database. Requires Postgres (`pnpm db:up`). */
export default async function setup() {
  const { url, drop } = await createTestDatabase();
  process.env.DATABASE_URL = url;
  return drop;
}
