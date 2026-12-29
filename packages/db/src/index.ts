import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

// Root .env, relative to src/ or dist/. Variables that are already set take precedence.
const envFile = fileURLToPath(new URL("../../../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL is not set. Copy .env.example to .env at the repo root.");
}

export const pool = new pg.Pool({ connectionString });
// Without a listener, an error on an idle connection would crash the process.
pool.on("error", (error) => console.error("Idle Postgres connection failed:", error.message));

export const db = drizzle(pool, { schema });
export type Database = typeof db;
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

// Re-exported so every package builds queries with the same drizzle-orm instance.
export { and, eq, inArray, ne, sql } from "drizzle-orm";

export * from "./schema.js";
