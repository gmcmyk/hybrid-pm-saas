/**
 * Capability-based model routing. Callers name a capability; the project's config maps it to a
 * tier, and the system model registry maps the tier to a model. No model IDs belong in code.
 */
import {
  type AiCapability,
  AiCapabilitySchema,
  type ModelTier,
  type ProjectAiConfig,
  ProjectAiConfigSchema,
} from "../schemas.js";

/** The columns of `system_model_registry` that routing needs. */
export interface ModelRegistryRow {
  tierKey: ModelTier;
  provider: string;
  modelId: string;
  maxTokens: number;
  isDefault: boolean;
}

export interface ResolvedModel {
  tierKey: ModelTier;
  provider: string;
  modelId: string;
  /** Output token cap for a single call. */
  maxTokens: number;
}

export class ModelRoutingError extends Error {
  constructor(
    readonly capability: AiCapability,
    readonly tierKey: ModelTier,
  ) {
    super(
      `No default model is registered for tier "${tierKey}", required by capability "${capability}". ` +
        "A System Admin must add one to system_model_registry.",
    );
    this.name = "ModelRoutingError";
  }
}

/** Throws ZodError on an invalid config or capability, and ModelRoutingError on a missing tier. */
export function resolveModelForCapability(params: {
  projectAiConfig: ProjectAiConfig;
  capability: AiCapability;
  registryRows: readonly ModelRegistryRow[];
}): ResolvedModel {
  const capability = AiCapabilitySchema.parse(params.capability);
  const tierKey = ProjectAiConfigSchema.parse(params.projectAiConfig).routing[capability];
  const row = params.registryRows.find((r) => r.tierKey === tierKey && r.isDefault);
  if (!row) throw new ModelRoutingError(capability, tierKey);
  return { tierKey, provider: row.provider, modelId: row.modelId, maxTokens: row.maxTokens };
}
