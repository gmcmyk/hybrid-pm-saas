import { pool } from "@hybrid-pm/db"; // Also loads the root .env.
import { buildApp } from "./app.js";

const allowDevAuth = process.env.ALLOW_DEV_AUTH === "true";
if (allowDevAuth && process.env.NODE_ENV === "production") {
  throw new Error("ALLOW_DEV_AUTH lets callers act as any user and must not be set in production");
}

const app = await buildApp({
  allowDevAuth,
  webOrigin: process.env.WEB_ORIGIN ?? "http://localhost:3000",
  logger: true,
});
app.addHook("onClose", () => pool.end());
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void app.close());

await app.listen({ host: process.env.API_HOST ?? "127.0.0.1", port: Number(process.env.API_PORT ?? 3001) });
