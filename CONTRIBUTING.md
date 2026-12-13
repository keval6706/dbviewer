# Contributing to Data Studio

Thanks for helping! Data Studio is a free, open-source (MIT) database client for VS Code.

## Getting started

Needs Node.js 22 and pnpm. `corepack enable` installs the pnpm version pinned in `package.json`.

```bash
pnpm install
pnpm run build      # dist/extension.js and dist/webview.js
pnpm run watch      # rebuild on change
```

Press `F5` in VS Code ("Run Data Studio") to start an Extension Development Host.

## Checks

```bash
pnpm run typecheck
pnpm test                     # unit tests
docker compose -f docker-compose.test.yml -p datastudio-test up -d --wait
pnpm run test:integration     # PostgreSQL, MySQL and SSH in Docker; SQLite and DuckDB directly
pnpm run test:duckdb          # only the DuckDB and Parquet tests, without Docker
pnpm run test:e2e             # inside a real VS Code (downloads one on CI)
```

CI runs all of these on every pull request, plus the e2e suite on the oldest supported VS Code.

## Where things live

- `src/` — the extension host: adapters per database, SQL generation, connections, tree, panels.
- `src/features/<name>/` — feature modules, each registered in `src/features/registry.ts`.
- `src/shared/` — types and message protocols shared with the webview.
- `webview-ui/` — the React + Mantine UI. Webviews run under a strict Content Security Policy: no `eval`,
  no remote resources, and `<style>` tags need the page nonce.
- `test/unit`, `test/integration`, `test/e2e`.

## Guidelines

- Keep SQL parameterized and identifiers quoted (`quoteIdent` / `qualifiedName`).
- Validate every message that comes from a webview on the host side.
- Respect read-only connections and production confirmations for anything that writes.
- Switch over dialects with `assertNever` in the default branch, so a new database cannot fall into another one's path.
- Never log passwords or row data; SQL text only at trace level.
- Add tests with every change: unit tests for pure logic, integration tests for database behaviour.
- Commit messages follow Conventional Commits: `feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`, `ci:`.
- After changing the `@duckdb/node-api` version, run `node scripts/update-duckdb-manifest.mjs` to update the checksums of the DuckDB engine that the extension downloads.
- Add a line to `CHANGELOG.md` under **Unreleased** for user-visible changes.

## Reporting bugs and ideas

Use the issue templates. For security problems, see [SECURITY.md](SECURITY.md) — please don't open a public issue.
