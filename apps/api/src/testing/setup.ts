import { createTestDatabase } from "@hybrid-pm/db/testing";
import { afterAll } from "vitest";

/**
 * Gives each test file its own throwaway database, so files can run at the same time. This runs
 * before the test file imports @hybrid-pm/db. Requires Postgres (`pnpm db:up`).
 */
const { url, drop } = await createTestDatabase();
process.env.DATABASE_URL = url;
afterAll(drop);
