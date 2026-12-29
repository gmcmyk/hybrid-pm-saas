import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { requireDatabaseUrl } from "./env.js";
import * as schema from "./schema.js";

export const pool = new pg.Pool({ connectionString: requireDatabaseUrl() });
// Without a listener, an error on an idle connection would crash the process.
pool.on("error", (error) => console.error("Idle Postgres connection failed:", error.message));

export const db = drizzle(pool, { schema });
export type Database = typeof db;
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

// Re-exported so every package builds queries with the same drizzle-orm instance.
export { and, eq, inArray, ne, sql } from "drizzle-orm";

export * from "./schema.js";
