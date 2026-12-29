import { ModelTierSchema } from "@hybrid-pm/shared";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { parseInput } from "../errors.js";
import { createUser, getSysadminOverview, setTierModel } from "../services/systemAdmin.js";

const userBody = z.strictObject({ name: z.string().trim().min(1).max(200), email: z.string().trim().pipe(z.email()) });
const modelBody = z.strictObject({
  provider: z.string().trim().min(1),
  modelId: z.string().trim().min(1).max(200),
  maxTokens: z.int().min(256).max(1_000_000),
});

export async function sysadminRouter(
  app: FastifyInstance,
  { authenticate }: { authenticate: (request: FastifyRequest) => string },
): Promise<void> {
  app.get("/api/sysadmin/overview", (request) => getSysadminOverview(authenticate(request)));

  app.post("/api/sysadmin/users", async (request, reply) => {
    const sysadminUserId = authenticate(request);
    return reply.status(201).send(await createUser({ sysadminUserId, ...parseInput(userBody, request.body) }));
  });

  app.put("/api/sysadmin/models/:tierKey", async (request) => {
    const sysadminUserId = authenticate(request);
    const { tierKey } = parseInput(z.object({ tierKey: ModelTierSchema }), request.params);
    return setTierModel(sysadminUserId, { tierKey, ...parseInput(modelBody, request.body) });
  });
}
