/** Adds the sample project for local development. Safe to re-run. */
import { pool } from "@hybrid-pm/db";
import { toIsoDate } from "@hybrid-pm/shared";
import { seedDemoProject } from "../services/demoProject.js";

try {
  if (process.env.NODE_ENV === "production") console.log("Demo project skipped: NODE_ENV is production");
  else console.log(`Demo project: ${await seedDemoProject(toIsoDate(new Date()))}`);
} finally {
  await pool.end();
}
