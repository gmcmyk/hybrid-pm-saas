import { describe, expect, it } from "vitest";
import type { ProjectAiConfig } from "../schemas.js";
import { type ModelRegistryRow, ModelRoutingError, resolveModelForCapability } from "./router.js";

const config: ProjectAiConfig = {
  preset: "custom",
  routing: {
    ingestion_validation: "fast_tier",
    project_architect: "frontier_tier",
    planning_auditor: "reasoning_tier",
    daily_assistant: "fast_tier",
  },
  guardrails: { allowByok: false, redactPiiBeforeLlm: true },
};
const row = (tierKey: ModelRegistryRow["tierKey"], modelId: string, isDefault = true): ModelRegistryRow => ({
  tierKey, provider: "test", modelId, maxTokens: 100, isDefault,
});

describe("resolveModelForCapability", () => {
  it("resolves the tier's default model, ignoring alternatives", () => {
    const registryRows = [row("fast_tier", "alternative", false), row("fast_tier", "chosen")];
    expect(resolveModelForCapability({ projectAiConfig: config, capability: "daily_assistant", registryRows }))
      .toEqual({ tierKey: "fast_tier", provider: "test", modelId: "chosen", maxTokens: 100 });
  });

  it("names the capability and tier when no default is registered", () => {
    const resolve = () =>
      resolveModelForCapability({
        projectAiConfig: config,
        capability: "project_architect",
        registryRows: [row("fast_tier", "a"), row("frontier_tier", "b", false)],
      });
    expect(resolve).toThrow(ModelRoutingError);
    expect(resolve).toThrow(/"frontier_tier".*"project_architect"/);
  });

  it("rejects an unknown capability and an invalid config", () => {
    const registryRows = [row("fast_tier", "a")];
    expect(() => resolveModelForCapability({ projectAiConfig: config, capability: "nope" as never, registryRows })).toThrow();
    expect(() =>
      resolveModelForCapability({ projectAiConfig: {} as never, capability: "daily_assistant", registryRows }),
    ).toThrow();
  });
});
