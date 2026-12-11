# Changelog

All notable changes to Data Studio are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Object management from the Connections view: create, rename and drop databases (PostgreSQL; MySQL create and drop)
  and PostgreSQL schemas; New Table templates; rename, drop, empty (truncate) and duplicate tables; rename and drop
  views; refresh materialized views; add, rename and drop columns; create indexes; rename and drop indexes,
  constraints, foreign keys, triggers, sequences, functions and types where the database supports it. Every action
  shows its SQL first, DROP/TRUNCATE ask you to type the name, production connections are labelled, and read-only
  connections are refused.

## [0.1.0] - 2026-12-11

First public release: a free, open-source database client for VS Code.

### Connections
- PostgreSQL, MySQL/MariaDB and SQLite; passwords in the OS keychain; SSH tunnels with host-key checks; TLS
  with certificate verification on by default.
- Connection URLs, discovery from `.env`, docker-compose, Rails and Spring config, SSH config host suggestions,
  folders, import/export without secrets.
- Environment labels (development, staging, production), read-only connections enforced on the server.

### Browsing and SQL
- Tree of every Postgres database, schemas, tables, views, materialized views, functions, sequences, types,
  columns, indexes, foreign keys, constraints and triggers; Show CREATE and Edit Definition.
- SQL editor with Run code lenses, autocomplete, formatting, `:name` parameters, manual transactions,
  missing-WHERE and production guards, query history and saved queries, script and folder runs.
- Execution plans for all three databases; ER diagrams with SVG export.

### Data
- Results grid with cancel, timeouts, server-side row cap, charts, auto-refresh, JSON viewer, and CSV/JSON/Excel
  export.
- Table editor with filters, saved filters, typed editors, row drawer, review-before-save in one transaction,
  conflict detection, foreign-key navigation, referenced-by, row inspector and transpose.
- Import from CSV, TSV, JSON and Excel; data compare with a sync script.

### Administration
- Monitor sessions, locks and server info with cancel/terminate; backup and restore via `pg_dump`/`mysqldump`.

[Unreleased]: https://github.com/keval6706/dbviewer/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/keval6706/dbviewer/releases/tag/v0.1.0
