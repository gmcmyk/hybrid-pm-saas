/** Test support only: relies on drizzle-kit, which is a dev dependency. */
import { randomBytes } from "node:crypto";
import { generateDrizzleJson, generateMigration } from "drizzle-kit/api";
import pg from "pg";
import { pool } from "./index.js";
import * as schema from "./schema.js";

/**
 * Creates an empty, uniquely named database with the current schema, on the server that
 * DATABASE_URL points to. The database in DATABASE_URL itself is never read or changed.
 */
export async function createTestDatabase(): Promise<{ url: string; drop: () => Promise<void> }> {
  const name = `hybrid_pm_test_${Date.now()}_${randomBytes(4).toString("hex")}`;
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.pathname = `/${name}`;

  await pool.query(`CREATE DATABASE "${name}"`);
  const drop = async () => {
    await pool.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await pool.end();
  };

  const client = new pg.Client({ connectionString: url.href });
  try {
    await client.connect();
    const statements = await generateMigration(generateDrizzleJson({}), generateDrizzleJson(schema));
    for (const statement of statements) await client.query(statement);
  } catch (error) {
    await client.end();
    await drop();
    throw error;
  }
  await client.end();
  return { url: url.href, drop };
}
