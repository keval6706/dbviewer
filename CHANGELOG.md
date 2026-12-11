# Changelog

All notable changes to Data Studio are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- **Run Query to File…**: runs the statement at the cursor and streams every row (no row limit) to CSV, TSV, JSON,
  JSON Lines or Excel, with a cancellable progress notification; memory use stays flat for any result size.
- **Messages tab** in the results view: PostgreSQL notices and MySQL warnings per statement, with timestamps and a
  count badge.
- **Full error detail**: severity, SQLSTATE, DETAIL, HINT, position (mapped to a line/column and underlined in the
  editor until the next edit or run) and schema/table/column/constraint for PostgreSQL; errno and SQLSTATE for MySQL.
- **Pinned and named result tabs**: pin a tab to keep it across runs, rename by double-click or with a
  `-- title: …` / `-- name: …` comment above the statement, and Close / Close Others / Close All; at most 20 tabs.
- **Grid columns**: hide, pin (freeze), reorder (drag a header, *Move left/right*, `Alt+Shift+Left/Right`), autofit and
  resize columns from the header's right-click menu; a **Columns** picker in the table editor (searchable, with types,
  *Show all* and *Reset*) and an "N hidden" indicator. Remembered per table (connection, database, schema, table); new
  columns appear at the end and dropped ones are forgotten. Query results keep the layout for the session. Copy As,
  filters and row actions use the visible columns as selected.
- **Expand `*` into columns** from the completion list or the lightbulb on a select-list `*` / `t.*`, qualified by
  alias when needed and quoted only where needed.
- **Foreign-key joins in autocomplete**: after `JOIN`, related tables are suggested as `table alias ON …`; after
  `JOIN table alias ON`, join conditions from foreign keys in both directions (multi-column keys joined with `AND`).
- Autocomplete understands the statement better: aliases with or without `AS`, quoted and schema-qualified names,
  CTE names, subqueries scoped to their own tables, and nothing suggested inside strings or comments.
- Extension icon for the Marketplace and Extensions view, and a matching Data Studio icon in the activity bar.
- **Favorite tables**: *Add to Favorites* / *Remove from Favorites* on tables and views; favorites show in a Favorites
  folder first under their connection and open like the table.
- **Recent tables**: the last 10 tables opened per connection in a collapsed Recent folder, with *Clear Recent Tables*
  and the `dataStudio.explorer.showRecentTables` setting.
- **Duplicate Connection**: copies a connection's settings, folder and saved secrets under a free "(copy)" name.
- **Drag into the editor**: drag tables, views, columns, schemas and routines from the Connections view into a SQL
  editor to insert their names, quoted only where needed.
- **SQL snippets** for common statements (`sel`, `selc`, `ins`, `upd`, `del`, `joi`, `lj`, `cte`, `ct`, `ix`, `exp`,
  `grp`, `case`, `txn`).
- Spreadsheet-like cell selection in the results and table grids: click, Shift+click, drag, row numbers,
  Ctrl/Cmd+click on column headers, Ctrl/Cmd+A, and keyboard navigation with Shift to extend.
- Copy and **Copy As** from the grid's right-click menu: TSV (Ctrl/Cmd+C), TSV/CSV with headers, Markdown, JSON,
  SQL INSERT statements, SQL IN list and column names.
- Count, Sum, Avg, Min and Max of the selected cells, with exact decimal sums; click a figure to copy it.
- Object management from the Connections view: create, rename and drop databases (PostgreSQL; MySQL create and drop)
  and PostgreSQL schemas; New Table templates; rename, drop, empty (truncate) and duplicate tables; rename and drop
  views; refresh materialized views; add, rename and drop columns; create indexes; rename and drop indexes,
  constraints, foreign keys, triggers, sequences, functions and types where the database supports it. Every action
  shows its SQL first, DROP/TRUNCATE ask you to type the name, production connections are labelled, and read-only
  connections are refused.
- **Filter by value** in the table editor's right-click menu: *column = value*, *≠ value*, *IS NULL*, *IS NOT NULL*,
  and *IN (…)* for several selected cells of one column; added to the table's filters.
- **Row actions** in the table editor: *Duplicate row(s)* (Ctrl/Cmd+D; keys, identity and generated columns become
  DEFAULT), *Set NULL* (Shift+Delete/Backspace), *Set DEFAULT* (also for existing rows on PostgreSQL and MySQL, as
  `SET col = DEFAULT`), *Fill down*, and *Delete row(s)* (Ctrl/Cmd+Delete/Backspace) for the selection, all as
  unsaved changes reviewed before saving.
- Typed grid display: numbers right-aligned, numbers, booleans and dates in theme colors, data types in the column
  headers, and SQL NULL as a dim badge distinct from the text `'NULL'` (`dataStudio.grid.nullText` setting).
- **Go to Table/Object…** (`Cmd/Ctrl+Alt+P`): one fuzzy picker over the tables, views, materialized views, functions and
  sequences of every open connection; saved connections that are not open can be connected from the list. Catalogs are
  read once per connection and cached until the tree is refreshed or an object changes. Tables open like a tree click
  (and join Recent); functions and sequences open their CREATE statement.
- **Workspace Symbols** (`Cmd/Ctrl+T`) find tables, views, functions and sequences of open connections and show their
  definition.
- **ER diagram exports**: PNG (2×), Mermaid `erDiagram` and PlantUML (IE notation) files, and **Copy as Mermaid**. The
  text exports mark primary and foreign keys and derive cardinality from nullability and unique keys.

- **Run MySQL routines**: `CREATE PROCEDURE/FUNCTION/TRIGGER/EVENT` with `BEGIN … END` bodies (nested blocks, `IF`,
  `LOOP`, `WHILE`, `REPEAT`, `CASE`, labels) run as one statement, and `DELIMITER $$` / `DELIMITER //` lines switch the
  delimiter as in the mysql client. PostgreSQL `BEGIN ATOMIC … END` and SQLite `CREATE TRIGGER … BEGIN … END` also stay
  whole. Run, the Run code lenses, Run Script, Explain and the read-only/production checks all split the same way.
- **`$1` and `?` parameters**: `$1, $2 …` on PostgreSQL and `?` on MySQL/SQLite (plus SQLite `?NNN`), asked for with the
  parameter prompt, which now also shows a type written next to a parameter (`$1::int`, `CAST(? AS DATE)`).

### Changed

- Connections in the explorer show their database's logo (PostgreSQL, MySQL, SQLite), in full colour when connected and faded when not.
- Development uses pnpm instead of npm.
- **Copy Name** copies the qualified SQL name (for example `public."Order Items"`), quoted for the connection's
  database, instead of the plain `schema.table` text.
- ER diagrams draw a composite foreign key as one edge labelled with all its column pairs; hovering an edge highlights
  every column involved on both tables.

### Fixed

- Table-only actions (Duplicate Table, Empty Table, Add Column, Create Index…, Import Data) no longer appear on views,
  materialized views and foreign tables, and **Refresh Materialized View** appears only on materialized views.
- MySQL: a `?` inside a string literal or comment of a statement with parameters is no longer taken as a placeholder.
- MySQL: `CALL` of a procedure that returns rows showed no rows.
- MySQL "Edit Definition" scripts for procedures with a `BEGIN … END` body now run in Data Studio.
- Saved queries, history, favorites and other stored lists could briefly look unchanged right after a change on Linux (VS Code can return an older stored value just after a write).
- A MySQL query sent just as the server closed the connection (for example after `KILL`) could wait forever instead of failing.
- A connection saved or removed a moment earlier could look missing or still present on Linux.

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
