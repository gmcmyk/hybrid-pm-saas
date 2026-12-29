import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import type { ResolvedModel } from "@hybrid-pm/shared";
import type { LanguageModel } from "ai";

const providers = new Map<string, (modelId: string) => LanguageModel>([
  ["anthropic", (modelId) => anthropic(modelId)],
  ["openai", (modelId) => openai(modelId)],
  ["google", (modelId) => google(modelId)],
]);

export const SUPPORTED_PROVIDERS: readonly string[] = [...providers.keys()];

/**
 * Turns the output of `resolveModelForCapability` into a Vercel AI SDK model. API keys are read
 * from the environment when a call is made, not here.
 */
export function createAiModelClient({ provider, modelId }: Pick<ResolvedModel, "provider" | "modelId">): LanguageModel {
  const create = providers.get(provider);
  if (!create) {
    throw new Error(`Unsupported AI provider "${provider}". Supported: ${SUPPORTED_PROVIDERS.join(", ")}`);
  }
  return create(modelId);
}
