# Changelog

All notable changes to Data Studio are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.4.2] - 2026-12-17

### Security
- Other installed extensions can no longer reach Data Studio's saved connections. The extension used to hand an internal test
  interface to any extension that asked for it, and that interface could read saved passwords. It is now only available
  while Data Studio's own tests run.
- Updated the zip library used to read `.xlsx` files (unzipper 0.12.5) and its ID library (uuid 11), which had published
  security advisories. Data Studio's own use was not affected, but the bundled versions are now the fixed ones. CI now
  checks every dependency for advisories, not only the ones marked for production (there are none, so it checked nothing).

### Fixed
- **Find Connections in Workspace**: connections that look like production or staging (a `.env.production` file, a Rails
  `production:` section, a Spring `prod` profile, a `prod-db` host) now start unticked in the list, and are saved with that
  environment, so production confirmations apply to them. Before, every connection found was ticked and saved without an
  environment.
- **Table edits (PostgreSQL, MySQL)**: saving grid edits, or running a multi-step object change, while a `BEGIN` typed in a SQL
  editor (in auto-commit mode) was still open used to commit that transaction, or on MySQL commit it before starting.
  Data Studio now refuses and asks you to run `COMMIT` or `ROLLBACK` first.
- **Running scripts**: SQL inside a comment or string is no longer run as a separate statement. On PostgreSQL and DuckDB,
  a comment inside another comment (`/* … /* … */ … */`) now hides everything up to its last `*/`, and backslash escapes
  in `E'…'` strings are honoured; on MySQL, backslash escapes in double-quoted strings are honoured too. MySQL and
  SQLite comments still end at the first `*/`, as those databases read them.
- **Read-only connections**: statements that call functions with side effects are now refused, including functions
  named in quotes (`"set_config"(…)`), PostgreSQL `dblink(…)` and its query and cursor forms, advisory locks
  (`pg_advisory_lock` and related), large-object writes (`lo_create`, `lowrite`, `lo_truncate`), and MySQL
  `GET_LOCK` / `RELEASE_LOCK`.
- **SQLite in WAL mode**: a database whose latest changes are still in its `-wal` file (because another program has it open,
  or did not finish cleanly) is no longer opened with out-of-date data. Data Studio now says so and explains how to fix it:
  close the other program, or run `PRAGMA wal_checkpoint(TRUNCATE)`. Saving a change is likewise refused if another program
  has written to the `-wal` file since the database was opened, so those changes are no longer lost.
- **Backup**: when you save a backup over an existing one, the old backup is now kept until the new one is complete. A
  failed or cancelled backup no longer deletes the file you chose to overwrite. Folder backups (PostgreSQL directory format)
  go to a new or empty folder; a folder that already holds files is refused instead of being written into.
- **Run Query to File**: writing over an existing file no longer empties or deletes it when the query fails or is cancelled,
  for example after a typo in the SQL. The file is replaced only once the export has finished.

## [1.4.1] - 2026-12-15

### Changed
- **ER diagram**: dragging a table no longer moves it unless you grab its title bar. Dragging anywhere else on a table moves
  the whole diagram, as dragging the empty canvas does, so large diagrams are easy to move around.

### Fixed
- **SSH tunnels**: when the SSH server refuses to open a tunnel to the database (port forwarding is off, or the address is
  not allowed), the error now says so and names the server setting to check, instead of "Connection terminated unexpectedly".

## [1.4.0] - 2026-12-14

### Added
- **CSV viewer**: clicking a `.csv`, `.tsv` or `.tab` file opens it as a table, without a connection and without DuckDB. Search
  all columns, sort, arrange columns, see a row vertically and copy in several formats. The separator and the encoding are
  detected, files of up to 500 MB open, and the table follows changes to the file. **Edit as text** switches to the text editor
  and a button in its title bar switches back; Git diffs stay text. To open CSV files as text by default, set
  `"workbench.editorAssociations": { "*.csv": "default" }`.

## [1.3.0] - 2026-12-13

### Added
- **Parquet files open from the Explorer**: click a `.parquet` file to see its rows, row groups, compression, schema and first
  rows, read from the file's metadata so that files of several gigabytes open at once, with **New query**, **Open data** and
  **Export…**. `.duckdb` and `.ddb` files open with their tables and views, and a `.db` file that is a DuckDB database offers
  **Open with DuckDB**. If the DuckDB engine is missing, the page has a button to download it; nothing is downloaded by a click on a file.
- **Query with DuckDB** in the Explorer's context menu for Parquet, CSV, TSV and JSON files.
- **Run Query to File…** writes Parquet (zstd) on DuckDB connections, read-only ones included. It never replaces a file that
  the query reads.
- **DuckDB connections**: open DuckDB databases (`.duckdb`, `.ddb`, `.db`), or query Parquet, CSV, TSV and JSON files with
  SQL. A data file appears as a view you can browse, filter, sort, search, compare and export; other files in the same
  folder can be joined by name. Browsing, row editing, manual transactions, execution plans, ER diagrams, Show CREATE and
  most object actions work as for the other databases; import, monitor and backup do not apply. Results are streamed and
  can be cancelled. DuckDB's automatic extension downloads are off; `INSTALL` works when you run it yourself.
- `duckdb:///path` connection URLs.
- The DuckDB engine, needed for these connections, is downloaded from the npm registry the first time it is used: only
  after you agree, and checked against a built-in SHA-512 checksum. **Install from File…** works without internet access, and
  **Install DuckDB Engine** and **Remove DuckDB Engine** manage it from the Command Palette.

### Changed
- In a narrow editor, the connection form lists database types and environments below each other instead of cutting off the last ones.

## [1.2.0] - 2026-12-11

### Changed
- The sort direction in grid headers is a small arrow icon at the right edge of the column, in the theme's accent colour, instead of a ▲/▼ text glyph; sortable columns show a faint sort hint on hover.

### Fixed
- **Edit Definition** no longer appears on tables and foreign tables, where it could only fail; it shows on views, materialized views, functions and procedures.

## [1.1.0] - 2026-12-11

### Added
- Open SQLite database files (`.sqlite`, `.sqlite3`, `.db`, `.db3`, `.s3db`, `.sl3`) from the Explorer in Data Studio:
  an overview with the file's details, tables and views with row counts, and Open, New query, ER diagram and
  Show in Connections. A connection is created once per file in an "Opened files" folder and reused afterwards.
- Setting `dataStudio.sqlite.saveOpenedFiles` (default on): turn off to keep connections for opened files only
  until the window closes.

## [1.0.0] - 2026-12-11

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

### More in this release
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
- Connections in the explorer show their database's logo (PostgreSQL, MySQL, SQLite), in full colour when connected and faded when not.

[Unreleased]: https://github.com/kevalgangani/dbviewer/compare/v1.4.2...HEAD
[1.4.2]: https://github.com/kevalgangani/dbviewer/compare/v1.4.1...v1.4.2
[1.4.1]: https://github.com/kevalgangani/dbviewer/compare/v1.4.0...v1.4.1
[1.4.0]: https://github.com/kevalgangani/dbviewer/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/kevalgangani/dbviewer/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/kevalgangani/dbviewer/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/kevalgangani/dbviewer/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/kevalgangani/dbviewer/releases/tag/v1.0.0
