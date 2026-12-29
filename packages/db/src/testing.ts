/** Test support only: relies on drizzle-kit, which is a dev dependency. */
import { randomBytes } from "node:crypto";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import pg from "pg";
import { requireDatabaseUrl } from "./env.js";
import * as schema from "./schema.js";

async function run(url: URL, statements: string[]): Promise<void> {
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
}

/**
 * Creates an empty, uniquely named database with the current schema, on the server that
 * DATABASE_URL points to. The database in DATABASE_URL itself is never opened.
 */
export async function createTestDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const name = `hybrid_pm_test_${Date.now()}_${randomBytes(4).toString("hex")}`;
  const url = new URL(requireDatabaseUrl());
  url.pathname = `/${name}`;
  const server = new URL(url);
  server.pathname = "/postgres";

  await run(server, [`CREATE DATABASE "${name}"`]);
  const drop = () => run(server, [`DROP DATABASE "${name}" WITH (FORCE)`]);
  try {
    await run(url, await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema)));
  } catch (error) {
    await drop();
    throw error;
  }
  return { url: url.href, drop };
}
