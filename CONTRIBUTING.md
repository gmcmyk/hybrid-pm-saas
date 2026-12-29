# Contributing

1. Follow the setup steps in the [README](README.md) and read the core rules in [CLAUDE.md](CLAUDE.md).
2. Create a branch from `main` and keep each commit small and focused.
3. Put scheduling and date logic in `packages/shared/src/engine/`, with unit tests.
4. Run `pnpm typecheck` and `pnpm test` before committing.
5. Use prefixed commit messages, such as `feat:`, `fix:`, `docs:`, or `chore:`.

Never commit `.env` files, API keys, or customer data. If a secret is committed, revoke it immediately; removing it in a later commit is not enough.
