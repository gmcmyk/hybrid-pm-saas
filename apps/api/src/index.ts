import { pool } from "@hybrid-pm/db"; // Also loads the root .env.
import { buildApp } from "./app.js";

// `pnpm dev` passes --dev-auth, so the role switcher works before Clerk is configured.
const allowDevAuth = process.env.ALLOW_DEV_AUTH === "true" || process.argv.includes("--dev-auth");
if (allowDevAuth && process.env.NODE_ENV === "production") {
  throw new Error("Dev auth lets callers act as any user and must not be set in production");
}

const app = await buildApp({
  allowDevAuth,
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:3000",
  logger: true,
});
app.addHook("onClose", () => pool.end());
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void app.close());

await app.listen({ host: process.env.API_HOST ?? "127.0.0.1", port: Number(process.env.API_PORT ?? 3001) });
