# AI model limits

Each AI model has a limit on how long one answer can be, counted in tokens. If an answer reaches the limit it is cut off, and the app reports "The answer was too long, so it was cut off."

**These limits are settings in each database, so Git does not carry them.** Changing them on one computer does not change them for anyone else.

## Defaults for a fresh copy

`pnpm db:seed` adds these when a database has no entry for the model yet. They are defined in [`packages/db/src/seed.ts`](../packages/db/src/seed.ts).

| Tier | Model | Longest answer | With the default "Balanced" preset, used for |
| --- | --- | --- | --- |
| Frontier | Opus (`claude-opus-5-6`) | 32,768 tokens | Planning coach |
| Reasoning | Sonnet (`claude-sonnet-5-6`) | 16,384 tokens | Release train and sprint planner |
| Fast | Haiku (`claude-haiku-5-5`) | 8,192 tokens | Excel fixes, daily briefing |

## Existing databases keep their own limits

Running `pnpm db:seed` again does not update a model that is already there. A database can therefore differ from the defaults, in two ways:

- It was seeded before the defaults were raised, and still has the older limit of 8,192 tokens.
- Someone changed the limit by hand.

For example, on 31 December 2026 the original development database was raised from 8,192 to 16,384 tokens for both Opus and Sonnet, after a planning coach answer failed. Its Opus limit is still lower than the default for a fresh copy.

## See or change a limit

1. Act as **System Admin**.
2. Select your name at the bottom of the sidebar, then **System Settings**.
3. Under **AI models**, change **Longest answer, in tokens** and choose **Save model**.

The change applies to every project straight away. The API does not need a restart.

## Before raising a limit

- **Cost:** a higher limit allows longer answers, and longer answers cost more. Short answers cost the same as before.
- **Time:** the app stops waiting for an AI call after 4 minutes (`TIMEOUT_MS` in [`apps/api/src/agents/runtime.ts`](../apps/api/src/agents/runtime.ts)). Very long answers may need more time than that.
