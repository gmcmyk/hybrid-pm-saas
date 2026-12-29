import type { FastifyInstance } from "fastify";
import { listDevUsers } from "../services/currentUser.js";

/** Registered only when dev auth is on: it lists every user without asking who is calling. */
export async function devRouter(app: FastifyInstance): Promise<void> {
  app.get("/api/dev/users", () => listDevUsers());
}
