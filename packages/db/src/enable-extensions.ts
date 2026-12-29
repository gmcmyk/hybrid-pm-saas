import { pool } from "./index.js";

try {
  await pool.query("CREATE EXTENSION IF NOT EXISTS vector");
  console.log("Postgres extension enabled: vector");
} finally {
  await pool.end();
}
