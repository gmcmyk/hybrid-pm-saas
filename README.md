# Hybrid PM SaaS

A multi-tenant project management platform that pairs LLM assistance with a deterministic scheduling engine. AI helps draft and review plans; plain, tested TypeScript calculates every date.

> **Status: early development.** The database schema, Excel import validation, and scheduling engine are in place. The apps and AI router are not implemented yet.

## Design principles

- **Neuro-symbolic separation:** date math, Critical Path Method (CPM), sprint dates, and dependency cycle detection belong in pure, unit-tested functions. An LLM never calculates dates.
- **Three-tier governance:** System Admins, Project Admins, and Project Members. New projects get their own copy of the system templates (Copy-on-Create).
- **Capability-based LLM routing:** callers request a capability, and a central router maps it to a model tier.
- **Multi-tenant isolation:** every query is scoped by `organization_id` and `project_id`.

The full rules are in [CLAUDE.md](CLAUDE.md).

## Repository layout

| Path | Purpose |
| --- | --- |
| `apps/web` | Web application (planned) |
| `apps/api` | API and background workers (planned) |
| `packages/db` | Drizzle schema, Postgres client, and seed script |
| `packages/shared/src/engine` | Deterministic scheduling engine |
| `packages/shared/src/ai` | LLM capability router (planned) |
| `templates` | Project templates (planned) |

## Getting started

You need Node.js, pnpm 9.15.0 (`npm install -g pnpm@9.15.0`), and Docker.

```sh
git clone https://github.com/gmcmyk/hybrid-pm-saas.git
cd hybrid-pm-saas
pnpm install
cp .env.example .env   # then fill in your own keys
pnpm db:up             # start Postgres (with pgvector) and Redis
pnpm db:push           # enable pgvector and apply the schema
pnpm db:seed           # add default models, templates, and a System Admin
```

The database credentials in `.env.example` and `docker-compose.yml` are for local development only. Do not use them in a deployed environment.

## Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Run packages in watch mode |
| `pnpm build` | Build all packages |
| `pnpm typecheck` | Type-check all packages |
| `pnpm test` | Run all tests |
| `pnpm db:up` / `pnpm db:down` | Start or stop Postgres and Redis |
| `pnpm db:push` | Enable pgvector and apply the schema directly (local development) |
| `pnpm db:seed` | Insert default data; safe to re-run |
| `pnpm db:generate` / `pnpm db:migrate` | Create and apply SQL migration files |
