import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Reads DATABASE_URL, loading the root .env first. Variables that are already set win. */
export function requireDatabaseUrl(): string {
  const envFile = fileURLToPath(new URL("../../../.env", import.meta.url)); // Same from src/ and dist/.
  if (existsSync(envFile)) process.loadEnvFile(envFile);
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env at the repo root.");
  return url;
}
