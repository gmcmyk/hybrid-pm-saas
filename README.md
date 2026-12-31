# Hybrid PM SaaS

A multi-tenant project management platform that pairs LLM assistance with a deterministic scheduling engine. AI helps draft and review plans; plain, tested TypeScript calculates every date.

> **Status: early development.** The scheduling engine, project provisioning, Excel import, four AI agents and a REST API are in place. The web app covers all of it. Sign-in is not implemented yet, so the app runs in local development only.

## Design principles

- **Neuro-symbolic separation:** date math, Critical Path Method (CPM), sprint dates, and dependency cycle detection belong in pure, unit-tested functions. An LLM never calculates dates.
- **Three-tier governance:** System Admins, Project Admins, and Project Members. New projects get their own copy of the system templates (Copy-on-Create).
- **Capability-based LLM routing:** callers request a capability, and a central router maps it to a model tier.
- **Multi-tenant isolation:** every query is scoped by `organization_id` and `project_id`.

The full rules are in [CLAUDE.md](CLAUDE.md).

## Repository layout

| Path | Purpose |
| --- | --- |
| `apps/web` | Next.js web app with a workspace for each role |
| `apps/api` | Fastify REST API: provisioning, governance and Excel import (background workers planned) |
| `packages/db` | Drizzle schema, Postgres client, and seed script |
| `packages/shared/src/engine` | Deterministic scheduling engine |
| `apps/api/src/agents` | AI agents: planning coach, Excel repair, release train planner, daily briefing |
| `packages/shared/src/ai` | LLM capability router and PII redaction |
| `templates` | Excel import template |

## Getting started

You need Node.js, pnpm 9.15.0 (`npm install -g pnpm@9.15.0`), and Docker.

```sh
git clone https://github.com/gmcmyk/hybrid-pm-saas.git
cd hybrid-pm-saas
pnpm install
cp .env.example .env   # then fill in your own keys
pnpm db:up             # start Postgres (with pgvector) and Redis
pnpm db:push           # enable pgvector and apply the schema
pnpm db:seed           # add default models, templates, a System Admin and a demo project
pnpm dev               # start the API and the web app
```

Open http://127.0.0.1:3000. The home screen is a prompt box: ask about risks, release trains or your day, import a workbook, or draft a plan, and the matching live view opens beside the conversation. **Today's Top Tasks** ranks your work across every project, and **Developer Access** lets you try the API. **Act as** at the bottom of the sidebar changes between the demo users, one for each role. Select your name there for the light and dark theme, and for the **Interactive Guide**, which explains the app in six steps.

The database credentials in `.env.example` and `docker-compose.yml` are for local development only. Do not use them in a deployed environment.

## API

`pnpm dev` serves the API on http://127.0.0.1:3001 (set `API_PORT` to change it).

| Endpoint | Who can call it |
| --- | --- |
| `GET /health` | Anyone |
| `GET /api/templates/excel` | Anyone |
| `GET /api/me` | Anyone signed in |
| `GET /api/dev/users` | Anyone, in local development only |
| `POST /api/mcp` | Anyone signed in; each tool checks their role in the project |
| `GET /api/sysadmin/overview` | System Admin |
| `POST /api/sysadmin/organizations` | System Admin |
| `POST /api/sysadmin/users` | System Admin |
| `PUT /api/sysadmin/models/:tierKey` | System Admin |
| `POST /api/sysadmin/projects` | System Admin |
| `POST /api/projects/:projectId/import-excel` | Project Admin, or a role with `plan:edit` |
| `GET /api/projects/:projectId/workspace` | Any role with `project:view` |
| `PATCH /api/projects/:projectId/work-items/:workItemId` | A role that may move, or close, that type of card |
| `PATCH /api/projects/:projectId/work-items/:workItemId/checklist` | A role that may verify that type of card to tick items, or edit it to add its own |
| `POST /api/projects/:projectId/changes` | The ticket grid for cards, `backlog:edit` or `plan:edit` for sprints and release trains |
| `GET /api/projects/:projectId/sprints/:sprintCode/ceremonies` | Any role with `project:view` |
| `PATCH /api/projects/:projectId/sprints/:sprintCode/ceremonies`, `POST .../ceremonies/ai-draft` | Project Admin, or a role with `backlog:edit` or `plan:edit` |
| `POST /api/projects/:projectId/sprints/:sprintCode/ceremonies/actions/:actionId/convert` | The same, if the role may create tasks |
| `GET /api/projects/:projectId/settings` | Project Admin |
| `PUT /api/projects/:projectId/members`, `POST .../members/:memberId/block` | Project Admin |
| `PATCH /api/projects/:projectId/roles/:roleId`, `.../description`, `.../governance/ticket-permissions`, `.../governance/dod-policy`, `.../governance/custom-fields`, `.../kanban`, `.../sprint-cadence`, `.../ai-config` | Project Admin |
| `POST /api/projects/:projectId/agents/assistant/ask` | Any role with `project:view` |
| `POST /api/projects/:projectId/agents/coach/step` | Project Admin, or a role with `plan:edit` |
| `POST /api/projects/:projectId/agents/coach/commit` | Project Admin, or a role with `plan:edit` |
| `POST /api/projects/:projectId/agents/excel/suggest-repairs` | Project Admin, or a role with `plan:edit` |
| `POST /api/projects/:projectId/agents/excel/apply-repairs` | Project Admin, or a role with `plan:edit` |
| `POST /api/projects/:projectId/agents/planning/propose-trains`, `.../apply-trains` | Project Admin, or a role with `plan:edit` or `backlog:edit` |
| `GET /api/projects/:projectId/members/:memberId/daily-triage` | That member, or a Project Admin |

The agents need an API key in `.env` for each provider in `system_model_registry`. Answer length limits are stored there too, so each database has its own: see [AI model limits](docs/ai-model-limits.md). Models never calculate dates: they propose names, links, durations and scores, and the scheduling engine does the rest.

`POST /api/mcp` is a Model Context Protocol server. **Developer Access** in the app shows the command that connects Claude Code to it. Claude Code can then read boards, add, edit and move work items, and add and reschedule sprints as that user. It cannot delete anything, pass a strict Definition of Done or give sign-offs, even for a Project Admin, and the scheduling engine calculates the dates.

Sign-in is not implemented yet. `pnpm dev` starts the API with `--dev-auth`, which trusts the user id in the `x-user-id` header; the web app's role switcher sends it. Setting `ALLOW_DEV_AUTH="true"` in `.env` does the same for `pnpm --filter @hybrid-pm/api start`. This lets any caller act as any user, so both servers listen on 127.0.0.1 by default and the API refuses it when `NODE_ENV=production`. Without it, protected endpoints answer 401.

After changing the Excel sheet schemas, run `pnpm --filter @hybrid-pm/api template:generate`.

## Scripts

| Command | Description |
| --- | --- |
| `pnpm dev` | Run the API and the web app in watch mode |
| `pnpm build` | Build all packages |
| `pnpm typecheck` | Type-check all packages |
| `pnpm test` | Run all tests; needs `pnpm db:up`, and uses a temporary database |
| `pnpm db:up` / `pnpm db:down` | Start or stop Postgres and Redis |
| `pnpm db:push` | Enable pgvector and apply the schema directly (local development) |
| `pnpm db:seed` | Insert default data and the demo project; safe to re-run |
| `pnpm db:generate` / `pnpm db:migrate` | Create and apply SQL migration files |
