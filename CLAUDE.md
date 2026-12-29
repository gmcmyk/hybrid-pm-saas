# Hybrid PM SaaS: Core Rules

Turborepo + pnpm TypeScript monorepo.

- `apps/web`, `apps/api`: applications
- `packages/db`: database schema and access
- `packages/shared`: `src/engine` (deterministic scheduling), `src/ai` (LLM routing)
- `templates`: project templates

## 1. Neuro-symbolic separation

- ALL date math, Critical Path Method (CPM), sprint date derivation, and dependency cycle detection must live in pure, unit-tested TypeScript functions inside `packages/shared/src/engine/`.
- **Never let an LLM calculate dates.**

## 2. Three-tier governance

- **System Admin**: creates Organizations, creates Projects, assigns Project Admins, and manages the global `system_templates` and `system_model_registry`.
- **Project Admin**: customizes the project's cloned `project_roles`, Kanban workflows, `project_members`, and per-project `ai_config`.
- **Project Members**: work within the project as configured by its Project Admin.
- **Copy-on-Create**: provisioning a project clones the system templates into project-owned rows. Project customizations never modify the global templates.

## 3. Capability-based LLM routing

- All AI calls route through `packages/shared/src/ai/router.ts`. Never call a provider SDK directly from elsewhere.
- The router maps capabilities to abstract tiers; callers request a capability, never a model name.
- Capabilities: `ingestion_validation`, `project_architect`, `planning_auditor`, `daily_assistant`
- Tiers: `fast_tier`, `reasoning_tier`, `frontier_tier`

## 4. Multi-tenant isolation

- Enforce `organization_id` and `project_id` on all queries.

## 5. Workflow

- Verification: always run `pnpm typecheck` and `pnpm test` after making changes.
- Git discipline: Always create clean atomic git commits after verified milestones; never commit `.env` files.
