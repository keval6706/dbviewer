# Data Studio feature backlog

Compiled 2026-12-11.

This is a list of features that other database tools have and Data Studio does not have yet, or has only in part. Use it to choose what to build next. Nothing here is scheduled or promised.

**How it was compiled.** Four research reports covered about 25 products:

- **Desktop clients:** TablePlus, Beekeeper Studio, HeidiSQL, Sequel Ace, Postico 2, DbGate and Navicat.
- **IDE-class tools:** DBeaver and JetBrains DataGrip.
- **Admin tools:** pgAdmin 4, MySQL Workbench, phpMyAdmin, Adminer and DB Browser for SQLite (DB4S).
- **Command-line clients:** psql, the mysql CLI and the sqlite3 CLI.
- **VS Code extensions:** DBCode, Database Client (cweijan), SQLTools, Microsoft PostgreSQL ("MS PG ext"), Microsoft MSSQL ("MSSQL ext") and MySQL Shell for VS Code, plus Prisma Studio and Drizzle Studio.

Every feature was checked against the Data Studio README, which is the ground truth for what already ships. When a report's "has it / doesn't have it" verdict disagreed with the README, the README won. Features that appear in several tools are merged into one line that names all of them. Wording is paraphrased.

**How to use it.**

- Tick `[x]` next to each feature you want built. Tick items in the full backlog (section 3). The Top picks list only points into it.
- Each line has this shape: **Name**, then a description, then `Status`, `Effort` and `Seen in`.
- **Status** is either **Missing** or **Partial**. For Partial, the brackets say what is still missing.
- **Effort:** **S** = under a day · **M** = 1–3 days · **L** = about a week · **XL** = more than that.
- **(not applicable?)** marks an item that may not fit a VS Code extension or our three databases. These are kept so you can decide; they were not dropped.
- **AI** and **Cloud** features have their own sections at the end, because you said no AI and no cloud for now.
- Features Data Studio already has in full appear only in the "Already done" appendix.
- "Seen in" names the products. "README (known limit)" means the item fixes a limit listed in our own README.

---

## 1. Top picks

These are ranked by value for the effort, across all areas.

1. **Copy As formats** (TSV, CSV, Markdown, JSON, SQL INSERT/UPDATE, IN list, with or without headers): all 7 desktop clients, DBeaver, DataGrip and DBCode have it. It is the most universal gap. S.
2. **Selection aggregates in the status bar** (count, sum, avg, min, max of the selected cells): tiny to build and used constantly (DB4S, DataGrip, DBeaver, Database Client). S.
3. **Quick filter from a cell** (right-click: equals / not equals / IN / NULL): turns browsing into exploring in one click (HeidiSQL, Postico, TablePlus, DataGrip, DB4S). S.
4. **Duplicate / clone rows**: almost every editor has it, and it is cheap on top of the existing add-row drawer. S.
5. **Set NULL / Set DEFAULT shortcuts and fill-down**: small gaps that make editing feel unfinished (DBeaver, DataGrip, DB4S, Beekeeper). S.
6. **NULL styling, row numbers and data-type colours in the grid**: visible polish that users notice on day one (MS PG ext, DB4S, Beekeeper, HeidiSQL). S.
7. **Hide, pin and reorder columns, remembered per table**: essential for wide tables (DataGrip, DbGate, DB4S, phpMyAdmin, MSSQL ext). M.
8. **Quick Open for database objects plus Workspace Symbols**: "Cmd+P for tables" is a signature feature of TablePlus, Postico, DBCode and DataGrip, and VS Code gives us most of the UI. M.
9. **Favorite and recent tables**: cheap, and very useful on big schemas. S.
10. **Drag a tree node into the editor, and Copy Qualified Name**: easy VS Code wins (pgAdmin, MS PG ext, DBeaver, DB4S). S.
11. **SQL snippets** (`sel`, `ins`, `upd`, `joi`, CTE, EXPLAIN ANALYZE): a static snippets file, which costs almost nothing (Database Client, MS PG ext, DataGrip). S.
12. **Expand `*` into a column list, and JOIN … ON completion from foreign keys**: the two most-praised completion features (DBeaver, DBCode, DataGrip, MS PG ext). M.
13. **MySQL `BEGIN … END` routines and custom delimiters**: fixes a README known limit that blocks real MySQL work. M.
14. **`$1` and `?` parameter styles, with a parameter panel (type, NULL)**: pasted ORM SQL just works (MS PG ext, Beekeeper, DBeaver, DBCode). M.
15. **Startup SQL per connection, `.pgpass`, and `${env:VAR}` in connection fields**: small connection features that devs expect. S each.
16. **Duplicate connection**: a one-hour feature that everyone asks for. S.
17. **Server messages and warnings** (RAISE NOTICE, MySQL SHOW WARNINGS, full error detail with SQLSTATE and hint): needed to debug real SQL. M.
18. **Execute to file** (stream a query straight to CSV/JSON beyond `maxQueryRows`): removes the row-cap pain (DBeaver, DataGrip, Beekeeper, DBCode). M.
19. **Pin and rename result tabs** (including a `-- title:` comment): small, and makes multi-query work bearable. S.
20. **Edit query results** for single-table SELECTs with a key: the biggest editing gap against TablePlus, Beekeeper and DataGrip. L.
21. **Paste rows from a spreadsheet into the grid**: a constant request in every tool. M.
22. **Undo/redo of grid edits before saving**: users expect Cmd+Z. M.
23. **Export as SQL INSERT, Markdown and HTML, plus export of many tables at once**. M.
24. **Search data and names across the whole database**: a classic HeidiSQL and DBeaver feature. M.
25. **Schema compare with a migration script**: the natural partner to the existing Compare Data. L.
26. **Visual table designer** (create and alter with a DDL preview): the biggest structural gap. Every desktop tool has one. XL.
27. **ER diagram: PNG export, Mermaid/PlantUML export, composite foreign keys**: fixes README known limits, and Mermaid pastes into docs. S.
28. **Table maintenance** (VACUUM/ANALYZE/REINDEX, OPTIMIZE/CHECK, SQLite VACUUM/integrity check) **and a size overview**. M.
29. **Top queries** (pg_stat_statements / performance_schema digests) **and long-running query highlighting in the Monitor**. M.
30. **SQLite parity**: manual transactions, cancelling queries, ATTACH, a pragma editor. These fix README known limits. M each.
31. **SQL notebooks** (SQL and Markdown cells, one connection per notebook, saved outputs): the largest VS Code-native gap (DBCode, MSSQL ext, MySQL Shell). L.
32. **LISTEN/NOTIFY panel for PostgreSQL**: unique, cheap and a good fit for developers (pgAdmin, DBCode). M.
33. **Embedded psql/mysql/sqlite3 terminal with credentials already set**: a VS Code terminal does the heavy lifting (pgAdmin, MS PG ext, Database Client). S.
34. **Mock data generator** that respects foreign keys: popular for dev and test databases (Navicat, DBeaver, Database Client). L.

---

## 2. Full backlog

### Connections & security

- [ ] **Duplicate connection** — Clone a saved connection into a pre-filled form named "… copy" · Status: Missing · Effort: S · Seen in: DataGrip, DBCode, Sequel Ace, Database Client
- [ ] **Search and sort the connection list** — Filter box above the tree, plus sorting by name, environment or driver · Status: Partial (tree only, no filter or sort) · Effort: S · Seen in: TablePlus, Postico, MS PG ext
- [ ] **Nested folders with drag-and-drop** — Sub-folders, dragging connections between folders, manual ordering, "Move out of folder" · Status: Partial (flat folders via Move to Folder…) · Effort: M · Seen in: TablePlus, DBCode, HeidiSQL, Database Client, DataGrip
- [ ] **Folder colours** — A colour per folder that its connections inherit · Status: Missing · Effort: S · Seen in: DBCode, MS PG ext, Database Client
- [ ] **Connection notes field** — Free-text description or comment on each connection, shown as a tooltip · Status: Missing · Effort: S · Seen in: DBeaver, HeidiSQL, MS PG ext
- [ ] **Custom tags and colours beyond the four environments** — User-defined labels such as "Analytics" or "Customer X", each with its own colour · Status: Partial (fixed None/Dev/Staging/Prod) · Effort: S · Seen in: TablePlus, pgAdmin, DBeaver
- [ ] **Connection colour on more surfaces** — Tint editor tabs, the SQL editor background or border, and result panels with the connection's colour, and contribute theme colours · Status: Partial (tree, status bar, table header) · Effort: M · Seen in: DBCode, DataGrip, DBeaver
- [ ] **Recent connections** — A "recent" list or section, with a configurable length · Status: Missing · Effort: S · Seen in: Beekeeper, MS PG ext, MSSQL ext
- [ ] **Open a SQLite file from VS Code** — "Open with Data Studio" in the Explorer, a custom editor for `.db`/`.sqlite`/`.sqlite3`, and drag-and-drop onto the sidebar · Status: Missing · Effort: M · Seen in: TablePlus, Beekeeper, Database Client, DB4S
- [ ] **Watched folders for database files** — Watch a folder for SQLite files and mirror them in the tree as files appear · Status: Missing · Effort: M · Seen in: DBCode
- [ ] **Workspace default connection** — One connection per workspace, used automatically for new untitled SQL files · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Folder and glob connection bindings** — Every `.sql` file under a folder, or matching a glob, gets a connection, database and schema; the nearest folder wins · Status: Missing · Effort: M · Seen in: DBCode, SQLTools
- [ ] **In-file connection directive** — A `-- @conn Name` (and database) comment that binds a file or block, so SQL files are portable · Status: Missing · Effort: S · Seen in: SQLTools
- [ ] **Connections stored in the workspace** — Option to save a connection (without its password) in `.vscode/settings.json` or a project file, so a team shares it through git · Status: Partial (JSON export/import only) · Effort: M · Seen in: DBCode, MS PG ext, SQLTools, DataGrip
- [ ] **Variables in connection fields** — `${workspaceFolder}`, `${userHome}`, `${env:VAR}` and relative paths in host, file, key and certificate fields · Status: Missing · Effort: S · Seen in: DBCode, DBeaver
- [ ] **Startup SQL per connection** — SQL that runs on every connect, such as `SET search_path`, `SET timezone` or `PRAGMA foreign_keys=ON` · Status: Missing · Effort: S · Seen in: DBCode, DBeaver, DataGrip, pgAdmin, Postico, HeidiSQL, TablePlus, DB4S, mysql `--init-command`, `.psqlrc`
- [ ] **Pre-connect and post-disconnect shell commands** — Run a command first, such as starting a Docker container or fetching a token, with a Test button · Status: Missing · Effort: M · Seen in: Postico, DBeaver, DataGrip
- [ ] **Password from a shell command** — Get the password from 1Password `op`, Vault, Bitwarden or Doppler, parse text or JSON output, and cache it for a TTL · Status: Missing · Effort: M · Seen in: DBCode, DBeaver
- [ ] **`.pgpass` support** — Read PostgreSQL passwords from `~/.pgpass` or a custom passfile · Status: Missing · Effort: S · Seen in: Postico, DBeaver, DBCode, pgAdmin, DataGrip
- [ ] **`pg_service.conf` services** — Connect by service name · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **Password save modes** — Choose "ask every time", "this session only" or "save" per connection · Status: Missing · Effort: S · Seen in: DataGrip, HeidiSQL, Beekeeper, DBCode, Workbench, SQLTools
- [ ] **Show-password toggle** — An eye icon on password fields in the connection form · Status: Missing · Effort: S · Seen in: Database Client
- [ ] **Encrypted connection export** — Optionally include passwords in Export Connections, protected by a passphrase · Status: Partial (export without passwords) · Effort: M · Seen in: TablePlus, DBeaver
- [ ] **Import connections from other tools** — Read DBeaver, DataGrip, pgAdmin JSON, Azure Data Studio, TablePlus, Sequel Pro/Ace and CSV connection lists · Status: Missing · Effort: M · Seen in: DBeaver, DBCode, DataGrip, Sequel Ace
- [ ] **Copy connection URL** — Copy a connection as a `postgres://…` / `mysql://…` URL (password masked or omitted) or as host:port · Status: Missing · Effort: S · Seen in: DataGrip, Database Client
- [ ] **Better connection form** — Search across settings, mark sections that differ from defaults, reset per field · Status: Missing · Effort: M · Seen in: DBCode
- [ ] **Driver options grid** — Set any extra driver parameter, such as `application_name`, `connect_timeout`, `target_session_attrs`, `options` or MySQL connector flags · Status: Missing · Effort: M · Seen in: pgAdmin, Workbench, DataGrip, Postico
- [ ] **Connect and read timeouts per connection** · Status: Missing · Effort: S · Seen in: Workbench, DBCode, SQLTools, MS PG ext
- [ ] **Keep-alive** — Ping the server, or run a keep-alive query, every N seconds so idle connections are not dropped · Status: Missing · Effort: S · Seen in: TablePlus, DataGrip, Workbench, DBeaver
- [ ] **Idle disconnect** — Close idle connections after N minutes, useful for serverless databases, with a warning if there is uncommitted work · Status: Missing · Effort: S · Seen in: DataGrip, DBeaver, DBCode, Database Client, Beekeeper
- [ ] **Reconnect and Disconnect All commands** — Force a reconnect (repair a stale session) and disconnect everything at once · Status: Partial (automatic reconnect on next action) · Effort: S · Seen in: TablePlus, DBeaver, Postico
- [ ] **Reconnect after sleep or focus** — Re-check connections when VS Code regains focus or the machine wakes · Status: Missing · Effort: S · Seen in: TablePlus
- [ ] **Profile-changed warning** — Warn when a saved connection was edited while connected, and offer a reconnect · Status: Missing · Effort: S · Seen in: MS PG ext
- [ ] **Several sessions per connection** — A separate session for metadata and for each tab, so a long query doesn't block the tree or other tabs · Status: Missing (README known limit: one operation at a time) · Effort: L · Seen in: DBeaver, DataGrip, MS PG ext
- [ ] **Unix socket connections** — Connect over a socket path, and detect the local MySQL socket automatically · Status: Missing · Effort: S · Seen in: TablePlus, Beekeeper, Sequel Ace, Workbench, SQLTools
- [ ] **SSH agent authentication** — Use ssh-agent or Pageant and the default identity files automatically · Status: Missing · Effort: M · Seen in: Beekeeper, DBCode
- [ ] **SSH jump host (bastion)** — Multi-hop SSH, ProxyJump · Status: Missing · Effort: M · Seen in: Beekeeper, DBeaver
- [ ] **SSH keyboard-interactive / 2FA prompts** · Status: Missing · Effort: M · Seen in: TablePlus
- [ ] **Full `~/.ssh/config` support** — Honour IdentityFile, ProxyJump, Match, Include and Port from the config, not just host names · Status: Partial (hosts suggested in the form) · Effort: M · Seen in: Beekeeper, TablePlus
- [ ] **SSH keep-alive and tunnel auto-reconnect** — Keep-alive interval, and retry the tunnel a few times with a cancellable notification · Status: Missing · Effort: S · Seen in: Beekeeper, DBCode
- [ ] **Reusable SSH profiles** — Define a tunnel once and use it in many connections; a tunnels list showing active port mappings · Status: Missing · Effort: M · Seen in: DBeaver, DBCode, DataGrip, Database Client
- [ ] **Copy SSH/SSL settings from another connection** · Status: Missing · Effort: S · Seen in: DataGrip
- [ ] **Command tunnels** — Start `cloud-sql-proxy`, `kubectl port-forward` or AWS SSM as the tunnel, with `{localPort}` variables and a "ready" pattern · Status: Missing · Effort: M · Seen in: DBCode, DBeaver
- [ ] **SOCKS / HTTP proxy** · Status: Missing · Effort: M · Seen in: DBeaver, Database Client
- [ ] **HTTP tunnel through a PHP script (not applicable?)** — For hosts that only expose a web server · Status: Missing · Effort: L · Seen in: Navicat
- [ ] **Forward a Unix socket over SSH** · Status: Missing · Effort: M · Seen in: TablePlus
- [ ] **TLS certificate files** — Pick a CA file, client certificate and key; choose an sslmode (disable … verify-full); SNI · Status: Partial (verify on/off per connection) · Effort: M · Seen in: Beekeeper, MS PG ext, pgAdmin, DataGrip, Workbench, TablePlus
- [ ] **Built-in CA bundles for cloud hosts** — Trust RDS, Azure, Neon, Supabase and similar CAs automatically · Status: Missing · Effort: M · Seen in: DBCode
- [ ] **MySQL SSL certificate wizard (not applicable?)** — Generate certificates · Status: Missing · Effort: L · Seen in: Workbench
- [ ] **Kerberos / GSSAPI authentication** · Status: Missing · Effort: L · Seen in: pgAdmin, DBCode, DataGrip, DBeaver, HeidiSQL
- [ ] **Connect as a role** — Run `SET ROLE` after connecting · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **Session time zone per connection** · Status: Missing · Effort: S · Seen in: DataGrip, phpMyAdmin, DBCode
- [ ] **Default schema or `search_path` per connection** — Also a schema-switch mode for USE / search_path · Status: Missing · Effort: S · Seen in: DataGrip, DBeaver, Workbench
- [ ] **Default isolation level and auto-commit per environment** — For example, Production editors start in manual commit · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip, DBCode
- [ ] **Show or hide databases and schemas** — Hide by regex or allow-list ("DB restriction"); limit and sort the database list · Status: Missing · Effort: S · Seen in: pgAdmin, phpMyAdmin, HeidiSQL, Database Client, DataGrip
- [ ] **Check the database name at connect** — Warn about a mistyped database name and suggest the closest match · Status: Missing · Effort: S · Seen in: HeidiSQL
- [ ] **MySQL compressed protocol** · Status: Missing · Effort: S · Seen in: HeidiSQL, Workbench
- [ ] **Allow / Ask / Deny rules per statement type** — Per environment: SELECT, DML, DDL, TRUNCATE, GRANT, EXECUTE, missing WHERE · Status: Partial (production confirm, read-only, missing-WHERE check) · Effort: M · Seen in: DBCode, DBeaver
- [ ] **"Confirm every statement" safety level** — A stricter mode that asks before any statement, optionally skipping SELECT/EXPLAIN · Status: Partial (asks only for data-changing statements on Production) · Effort: S · Seen in: TablePlus, DBeaver
- [ ] **One-click read-only toggle** — Switch read-only from the status bar or tree without opening the form · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **Type to confirm destructive Production statements** — Require typing the database name for DROP/TRUNCATE on Production, as restore already does · Status: Partial (restore only) · Effort: S · Seen in: TablePlus
- [ ] **Auto-rollback idle transactions** — Roll back after N minutes idle, with a warning first · Status: Missing · Effort: S · Seen in: DBeaver, Beekeeper, DBCode
- [ ] **Smart commit** — Switch to manual commit automatically when a data-changing statement runs, then go back after commit · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **PIN lock (not applicable?)** — Lock the extension behind a PIN · Status: Missing · Effort: S · Seen in: Beekeeper
- [ ] **Disconnect on lock or suspend** — Close connections when the OS locks or sleeps · Status: Missing · Effort: S · Seen in: Beekeeper
- [ ] **Privacy mode** — Hide host, port, user and database names in the UI for screen sharing · Status: Missing · Effort: S · Seen in: Beekeeper
- [ ] **Master password (not applicable?)** — Encrypt saved credentials behind one password (VS Code SecretStorage already uses the OS keychain) · Status: Missing · Effort: M · Seen in: DBeaver, pgAdmin
- [ ] **Admin-enforced settings (not applicable?)** — Lock options through a system file or policy · Status: Missing · Effort: M · Seen in: Beekeeper, DBeaver
- [ ] **Warn when connecting without TLS to a remote host** · Status: Missing · Effort: S · Seen in: phpMyAdmin
- [ ] **Change my password** — Dialog that runs ALTER ROLE / ALTER USER for the current user; for PostgreSQL the password is hashed client-side · Status: Missing · Effort: S · Seen in: DBeaver, pgAdmin, phpMyAdmin, psql `\password`
- [ ] **Temporary connection** — Connect without saving, from a URL or the form · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **Connect on startup** — Choose connections to open automatically when the workspace opens · Status: Missing · Effort: S · Seen in: SQLTools, Database Client
- [ ] **More discovery sources** — Laravel/Sail, Django settings, `web.config`, DDEV, Prisma `schema.prisma`, Drizzle config, generic and prefixed `DB_*` variables; guess the driver from port or host · Status: Partial (.env, docker-compose, Rails, Spring) · Effort: S · Seen in: DBCode
- [ ] **"Connect" CodeLens in `.env` files** — A lens above database variables that connects or opens the connection · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Sample database** — One click opens a bundled demo SQLite database for first-time users · Status: Missing · Effort: S · Seen in: Beekeeper, DBCode
- [ ] **Local database in Docker** — Start a throwaway PostgreSQL or MySQL container and add it as a connection · Status: Missing · Effort: M · Seen in: DataGrip, MS PG ext, MSSQL ext

### Explorer / navigation

- [ ] **Quick Open for database objects** — Fuzzy search across connections for tables, views, functions, columns and saved queries; reveal in the tree · Status: Missing · Effort: M · Seen in: TablePlus, Beekeeper, Postico, DBCode, DataGrip, DBeaver, pgAdmin, MS PG ext
- [ ] **Tables as Workspace Symbols** — Register tables and views so VS Code's Go to Symbol (Cmd+T) finds them · Status: Missing · Effort: S · Seen in: Database Client
- [ ] **Schema search** — Search names, columns, comments and the bodies of views and routines, with match-case and whole-word options · Status: Missing · Effort: M · Seen in: DBCode, pgAdmin, DBeaver, MS PG ext, DataGrip
- [ ] **Favorites** — Star tables and other objects into a Favorites folder per connection, with a "show favorites only" filter · Status: Missing · Effort: S · Seen in: TablePlus, Beekeeper, HeidiSQL, DBCode, Database Client, Navicat, phpMyAdmin, Adminer, DBeaver, DataGrip
- [ ] **Recent tables** — A short list of recently opened tables · Status: Missing · Effort: S · Seen in: phpMyAdmin, Adminer
- [ ] **Hide individual objects** — Hide a table or schema from the tree; "Show hidden" toggle · Status: Missing · Effort: S · Seen in: Beekeeper, DBeaver, phpMyAdmin
- [ ] **Tree filters that persist** — Filter per folder with include/exclude patterns (like/regex), saved with the connection; filtered nodes are labelled · Status: Missing · Effort: M · Seen in: DBeaver, DataGrip, DBCode, MSSQL ext, Database Client, pgAdmin
- [ ] **Filter tables by row count** — Hide empty tables, or show only tables with at least N rows · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Show only connected connections** · Status: Missing · Effort: S · Seen in: DBeaver, MS PG ext
- [ ] **Explorer layouts** — Flat (no folders), by object type, and skip a lone schema level; per connection or global · Status: Missing · Effort: M · Seen in: DBCode, DBeaver, DataGrip
- [ ] **Group tables by prefix** — Nest `wp_*` or `auth_*` tables under a prefix node · Status: Missing · Effort: M · Seen in: TablePlus, phpMyAdmin, Adminer, DataGrip
- [ ] **Choose which object types appear** — Hide functions, sequences or types; show or hide empty folders · Status: Missing · Effort: S · Seen in: pgAdmin, DataGrip, TablePlus
- [ ] **Show system schemas and template databases** — Toggle for `pg_catalog`, `information_schema`, `mysql`, `sys` and template DBs · Status: Missing · Effort: S · Seen in: pgAdmin, DBeaver, DataGrip, Workbench, DBCode
- [ ] **Comments in the tree** — Object comments shown next to names, and in a hover tooltip with the object's path · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip, Database Client, pgAdmin
- [ ] **Sizes and row counts in the tree** — Table size or estimated rows next to each table; database sizes · Status: Missing · Effort: S · Seen in: DBeaver, Database Client, HeidiSQL, Adminer
- [ ] **Host name next to each connection** · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **Tree sort options** — Alphabetical, natural sort (t2 before t10), columns by name or by position · Status: Missing · Effort: S · Seen in: DBeaver, phpMyAdmin, SQLTools
- [ ] **Copy name / Copy qualified name** — Copy the name, or the quoted `schema.table`, from the tree; works with multi-select · Status: Missing · Effort: S · Seen in: TablePlus, Postico, DBCode, DBeaver, DataGrip, MS PG ext
- [ ] **Drag a tree node into the editor** — Inserts the quoted, qualified name; functions come with parameter names; columns too · Status: Missing · Effort: S · Seen in: DBeaver, pgAdmin, MS PG ext, DB4S
- [ ] **Insert column list at cursor** — Right-click a table, then "Insert column names" into the active editor · Status: Missing · Effort: S · Seen in: SQLTools, Workbench
- [ ] **Generate script menu** — SELECT, INSERT, UPDATE, DELETE and MERGE templates for a table, opened in an editor or copied · Status: Partial (Select Top 100 and Show CREATE) · Effort: S · Seen in: pgAdmin, Workbench, Database Client, MS PG ext, DBeaver, HeidiSQL
- [ ] **Script as DROP / ALTER** — Generate the DROP or an ALTER skeleton for any object · Status: Missing · Effort: S · Seen in: MS PG ext, DBeaver
- [ ] **Run a routine with a parameter form** — "Execute…" on a function or procedure asks for each argument and shows OUT values · Status: Missing · Effort: M · Seen in: DBCode, HeidiSQL, DataGrip, phpMyAdmin, Adminer
- [ ] **Open with a row limit / last N rows** — "Open with limit…", "First 100", "Last 100" (by key) · Status: Missing · Effort: S · Seen in: DBCode, pgAdmin
- [ ] **Count rows** — Exact count on demand; show an estimate for big tables and count exactly only below a threshold · Status: Missing · Effort: S · Seen in: pgAdmin, phpMyAdmin, TablePlus, DBeaver
- [ ] **Quick documentation popup** — Hover or press a key on a table to see its DDL, comment and a few sample rows · Status: Missing · Effort: M · Seen in: DataGrip
- [ ] **Object info panel (`\d+` style)** — Owner, size, row estimate, comment, privileges, engine, collation, AUTO_INCREMENT, access method · Status: Missing · Effort: M · Seen in: pgAdmin, Sequel Ace, Workbench, TablePlus, DBeaver, psql `\d+`
- [ ] **Statistics tab for tables** — Sequential vs index scans, live/dead rows, last (auto)vacuum/analyze, toast size, index usage · Status: Missing · Effort: M · Seen in: pgAdmin, Workbench
- [ ] **Dependencies and dependents** — What an object depends on and what uses it (views, functions, FKs) · Status: Partial (Referenced by for rows only) · Effort: M · Seen in: pgAdmin, DBeaver
- [ ] **Reveal in tree / link with editor** — Select the open table's node in the tree · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip, DBCode
- [ ] **Remember the tree's expanded state** across restarts · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip, pgAdmin, Workbench, Database Client
- [ ] **Choose what double-clicking a table does** — Open data, structure or DDL, or the last-used tab · Status: Missing · Effort: S · Seen in: DBeaver, TablePlus
- [ ] **Preview tabs** — A single click opens a reusable preview tab, as VS Code does for files; it pins on edit · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Back/forward history in table views** — Go back after following a foreign key or changing a filter · Status: Missing · Effort: M · Seen in: TablePlus, Sequel Ace, Postico, DBeaver
- [ ] **Object list grid** — Open a folder (Tables, Views…) as a sortable grid with size, rows, comment and engine, with bulk actions · Status: Missing · Effort: M · Seen in: DataGrip, phpMyAdmin, Adminer, HeidiSQL
- [ ] **Bulk actions on multi-selected objects** — Drop, truncate, export or maintain several tables at once · Status: Missing · Effort: M · Seen in: phpMyAdmin, Adminer, HeidiSQL
- [ ] **Refresh the tree after DDL** — Ask, always or never refresh after CREATE/ALTER/DROP in the editor · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip
- [ ] **Auto-expand single children** — Open the only schema or database automatically · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **"Load more" for huge lists** — Page very long child lists, with a fetch size · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip
- [ ] **Saved schema cache** — Keep metadata on disk for fast startup, completion before connecting, and a TTL · Status: Missing · Effort: M · Seen in: DBCode, DataGrip
- [ ] **Migrations node** — Read Flyway, Liquibase, Prisma, Rails or Django history tables; show pending, failed and changed migrations, and open the files · Status: Missing · Effort: M · Seen in: DBCode
- [ ] **Query files under each connection** — Show the SQL files bound to a connection inside its tree node · Status: Missing · Effort: S · Seen in: DataGrip
- [ ] **Icon legend for columns** — Distinct icons for PK, FK, indexed, unique and NOT NULL columns · Status: Partial (PK/FK shown) · Effort: S · Seen in: DataGrip
- [ ] **Show schema SQL in a tooltip** — Hover a table to see its CREATE statement on one line · Status: Missing · Effort: S · Seen in: DB4S

### SQL editor & coding assistance

- [ ] **Hover information** — Hover a table or column in SQL to see its type, comment, keys and FK target · Status: Missing · Effort: M · Seen in: DBCode, DataGrip, Navicat
- [ ] **Go to Definition / Peek DDL** — F12 on a table or column opens its definition or the table tab · Status: Missing · Effort: M · Seen in: DBCode, DataGrip, DBeaver, Navicat
- [ ] **Find usages of a table in workspace SQL files** · Status: Missing · Effort: M · Seen in: DataGrip, Navicat
- [ ] **Semantic diagnostics** — Underline unknown tables or columns, ambiguous columns and unresolved aliases in the Problems panel · Status: Missing · Effort: L · Seen in: DBeaver, DataGrip, DBCode, Navicat, Database Client
- [ ] **Live syntax checking** — A parser per dialect flags syntax errors as you type · Status: Missing · Effort: L · Seen in: Workbench, phpMyAdmin, Navicat, Database Client
- [ ] **Error marker after a failed run** — Underline the failing position the server reported, until the text changes · Status: Missing · Effort: S · Seen in: TablePlus, DBeaver, pgAdmin, DB4S
- [ ] **Expand `*`** — Replace `SELECT *` with the column list (quick fix or Ctrl+Space after `*`) · Status: Missing · Effort: S · Seen in: DBeaver, DBCode, DataGrip
- [ ] **JOIN completion from foreign keys** — After `JOIN`, suggest related tables with the full `ON` clause · Status: Missing · Effort: M · Seen in: MS PG ext, DataGrip, DbGate
- [ ] **Enum value completion** — Suggest quoted enum values after `=`, inside `IN (…)` and in `SET` · Status: Missing · Effort: S · Seen in: DBCode, Database Client
- [ ] **Function completion with signature help** — Built-in and user functions, with parameter info while typing arguments · Status: Missing · Effort: M · Seen in: DataGrip, HeidiSQL, Workbench
- [ ] **Completion settings** — Keyword case, identifier quoting (auto/always), schema prefix, no suggestions inside strings and comments, activation on typing · Status: Missing · Effort: S · Seen in: Beekeeper, TablePlus, Database Client, DBCode, DB4S
- [ ] **Automatic table aliases in completion** — Insert `users u`, using a custom alias table · Status: Missing · Effort: S · Seen in: DataGrip
- [ ] **Inlay hints for INSERT** — Show the column name next to each value in `INSERT … VALUES`, and highlight the matching column/value pair · Status: Missing · Effort: M · Seen in: DataGrip, DBCode
- [ ] **Built-in snippets** — `sel`, `ins`, `upd`, `del`, `joi`, CTE, EXPLAIN ANALYZE, CREATE TABLE/INDEX/USER, GRANT · Status: Missing · Effort: S · Seen in: Database Client, MS PG ext, DataGrip, DBeaver, Workbench, Navicat
- [ ] **User snippets with table/column placeholders** — Templates with `${table}` / `${column}` variables and tab stops, tab triggers · Status: Missing · Effort: M · Seen in: Sequel Ace, DBeaver, DataGrip, Navicat, Workbench
- [ ] **Macros / Quick Queries** — Bind a key to SQL with a `$SELECTION$` placeholder, run it or insert it · Status: Missing · Effort: S · Seen in: pgAdmin, MSSQL ext
- [ ] **Docs for the word at the cursor** — Open the PostgreSQL, MySQL or SQLite manual page for the keyword or function under the cursor · Status: Missing · Effort: S · Seen in: Workbench, Sequel Ace, Postico, HeidiSQL
- [ ] **Highlight the current statement** — Shade the statement that Cmd+Enter will run, with a themeable colour · Status: Missing · Effort: S · Seen in: DBCode, SQLTools, TablePlus, pgAdmin, Postico
- [ ] **Statement chooser** — When the cursor is between statements, pop up a list of statements to choose from · Status: Missing · Effort: S · Seen in: DataGrip
- [ ] **Jump to previous/next statement** — Shortcuts that move between statements · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **Outline of statements** — Statements in VS Code's Outline view and breadcrumbs · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip
- [ ] **Complete current statement** — Balance parentheses and add the semicolon · Status: Missing · Effort: S · Seen in: DataGrip
- [ ] **SQL refactorings** — Rename a table or column across SQL files; subquery to CTE; qualify identifiers; extract alias · Status: Missing · Effort: L · Seen in: DataGrip, Navicat
- [ ] **Quick fixes** — Lightbulb actions: expand `*`, qualify a column, add an alias, add a missing WHERE · Status: Missing · Effort: M · Seen in: DataGrip
- [ ] **Change keyword case** — Upper-case or lower-case the keywords in a selection without reformatting · Status: Missing · Effort: S · Seen in: DBeaver, Workbench, MSSQL ext
- [ ] **More formatter options** — Function, identifier and data-type case; comma position; tabular indent; logical-operator line breaks; lines between queries · Status: Partial (keyword case and indent) · Effort: M · Seen in: DBCode, pgAdmin, MSSQL ext, DataGrip
- [ ] **Formatter config file and format selection** — Read `.sql-formatter.json`; Format Selection; format on save · Status: Partial (Format Document) · Effort: S · Seen in: DBCode, MSSQL ext
- [ ] **Minify / one-line SQL** — Collapse a statement to one line · Status: Missing · Effort: S · Seen in: TablePlus
- [ ] **Extract SQL from code strings** — Paste `"SELECT " + "…\n"` from source code and strip the quotes and `+`; copy SQL as a code string · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **SQL inside other languages** — Highlight, complete and run SQL in TS/JS/Python/Go strings or Markdown fences; write edits back · Status: Missing · Effort: L · Seen in: Database Client, MySQL Shell, SQLTools, DataGrip
- [ ] **`$1` and `?` parameters** — Positional and anonymous placeholders, plus a configurable pattern, so pasted ORM or log SQL runs · Status: Partial (`:name` only) · Effort: S · Seen in: Beekeeper, MS PG ext, DBeaver, DataGrip, DBCode, TablePlus
- [ ] **Parameter panel** — Name, type (string/number/date/identifier), NULL checkbox, default values, "ignore this token", and a warning when the placeholder set changes · Status: Partial (prompt per name, remembers last value) · Effort: M · Seen in: MS PG ext, DBCode, Database Client
- [ ] **Literal vs identifier parameters** — `:'name'` inserts a quoted literal; `:"name"` inserts a quoted identifier · Status: Missing · Effort: S · Seen in: psql, DBCode
- [ ] **Script variables** — `@set var = …` / `-- @var` comments, `${var}` use, and a Variables side panel · Status: Missing · Effort: M · Seen in: DBeaver, SQLTools
- [ ] **Client-side script commands** — `@include file.sql`, `@echo`, `@export`, `\if … \endif` · Status: Missing · Effort: L · Seen in: DBeaver, psql
- [ ] **Custom statement delimiter** — `DELIMITER //` support and a delimiter setting, so MySQL `BEGIN … END` bodies run · Status: Missing (README known limit) · Effort: M · Seen in: HeidiSQL, DBeaver, DataGrip, phpMyAdmin, mysql CLI
- [ ] **Blank line as a statement separator** — An option for SQL files that omit semicolons · Status: Missing · Effort: S · Seen in: DBeaver, Database Client
- [ ] **Run selection as one statement** — Send the selection without splitting it · Status: Missing · Effort: S · Seen in: DataGrip, Database Client
- [ ] **Scratch files** — One-click SQL files per connection that rotate by day or week and are cleaned up automatically · Status: Missing · Effort: M · Seen in: DBCode, DataGrip
- [ ] **Query consoles** — Editors attached to a connection that don't nag to save on close · Status: Partial (New Query opens an editor) · Effort: S · Seen in: DataGrip, DBeaver, Workbench
- [ ] **Scratch pad (not applicable?)** — A side panel for notes next to the editor · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **Folders for saved queries and a project library** — Organise saved queries in folders; optionally store them in the repo (`.datastudio/queries`) so the team shares them · Status: Partial (flat saved queries on this machine) · Effort: M · Seen in: Beekeeper, DBCode, DBeaver, HeidiSQL
- [ ] **Saved queries as a table's default view** — Open a table using a saved query, with `/*[VAR]*/` placeholders · Status: Missing · Effort: S · Seen in: phpMyAdmin
- [ ] **Step through history in the editor** — Ctrl+Up/Down replaces the editor text with the previous or next history entry · Status: Missing · Effort: S · Seen in: Sequel Ace, Postico
- [ ] **Better history search** — Regex, match case and whole word; retention by age; copy several entries; duration, row count and messages per entry; hide internal queries · Status: Partial (text search, max entries) · Effort: S · Seen in: TablePlus, pgAdmin, DBCode, Workbench
- [ ] **Spell check in comments (not applicable?)** — VS Code spell-check extensions cover most of this · Status: Missing · Effort: S · Seen in: Sequel Ace, DBeaver
- [ ] **Editor tab title template** — Name untitled query editors with `$CONNECTION$ · $DATABASE$` · Status: Missing · Effort: S · Seen in: DataGrip, pgAdmin
- [ ] **Evaluate expression** — Wrap the selection in `SELECT …` and run it · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **Query helpers panel** — A side list of the current table's columns, SQL functions with help text, and reserved words, which insert at the cursor · Status: Missing · Effort: M · Seen in: HeidiSQL
- [ ] **Connection status CodeLens** — A lens at the top of a SQL file that shows and switches the connection and database · Status: Partial (status bar) · Effort: S · Seen in: MS PG ext, SQLTools
- [ ] **Run SQL from an input box** — Type a one-off statement in a quick input and run it · Status: Missing · Effort: S · Seen in: SQLTools

### Running queries & results

- [ ] **Execute to file** — Stream a query straight to CSV, JSON, XLSX or SQL without loading the grid and ignoring `maxQueryRows` · Status: Missing · Effort: M · Seen in: DBeaver, DataGrip, Beekeeper, DBCode
- [ ] **Count rows of a query** — Run the query wrapped in `COUNT(*)` without fetching · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **Pin result tabs** — A pinned result is never replaced; run into a new tab vs replace; close others · Status: Missing · Effort: S · Seen in: DBeaver, TablePlus, Workbench, DBCode, DataGrip
- [ ] **Rename result tabs** — Rename by hand, or name them with a `-- title:` / `-- @label` comment · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip, SQLTools, Workbench
- [ ] **Results side by side** — Move a result tab into its own editor group to compare it live · Status: Missing · Effort: M · Seen in: DBeaver, DbGate
- [ ] **Stacked results** — All result sets in one tab as collapsible sections with SQL preview and counts · Status: Missing · Effort: M · Seen in: DBCode, DBeaver
- [ ] **Jump from a result to its statement** — "Go to statement", highlight the source query, show it on hover · Status: Missing · Effort: S · Seen in: DBCode, DataGrip
- [ ] **Batch summary tab** — For multi-statement runs in the editor: n of N, rows and time per statement, errors with line numbers, click to jump · Status: Partial (Run SQL Script progress list) · Effort: M · Seen in: DBCode, DBeaver
- [ ] **Commit and error modes for editor runs** — Commit at end, after each statement or every N; on error stop and roll back, stop and commit, or continue · Status: Partial (Run SQL Script has continue-on-error and one-transaction) · Effort: S · Seen in: DBeaver, Workbench, psql `ON_ERROR_STOP`
- [ ] **Roll back only the failed statement** — Automatic savepoint per statement in a manual transaction (psql `ON_ERROR_ROLLBACK`), so one error doesn't abort the transaction · Status: Missing · Effort: M · Seen in: psql, pgAdmin, DBCode
- [ ] **Several selected statements in one implicit transaction** — Roll them all back if one fails · Status: Missing · Effort: S · Seen in: Postico
- [ ] **Run statements in parallel** — Each statement in its own tab and session at the same time · Status: Missing · Effort: L · Seen in: DBeaver
- [ ] **Messages tab** — Server notices (RAISE NOTICE/INFO/WARNING), MySQL warnings, rows affected and timestamps per statement · Status: Missing · Effort: M · Seen in: DBCode, pgAdmin, DbGate, MS PG ext, DataGrip, mysql CLI
- [ ] **Full error details** — SQLSTATE, detail, hint, context, position and schema/table/constraint in an expandable error panel · Status: Missing · Effort: S · Seen in: psql `\errverbose`
- [ ] **Notify when a long query finishes** — Notification, or a sound, when a query that ran more than N seconds finishes while you're elsewhere · Status: Missing · Effort: S · Seen in: DataGrip, DBeaver
- [ ] **Running-query timer in the status bar** — Show the elapsed time of running queries outside the results tab, with Cancel · Status: Partial (results tab shows time and Cancel) · Effort: S · Seen in: DBCode
- [ ] **Row limit per run** — A toolbar dropdown (100 … 50,000 / no limit) and a "Show all rows" button when the cap was hit · Status: Partial (`maxQueryRows` setting) · Effort: S · Seen in: Workbench, DBCode, DBeaver
- [ ] **Fetch more rows** — "Fetch next N" / "Fetch all" for query results that stopped at the cap · Status: Missing · Effort: M · Seen in: DBeaver, HeidiSQL
- [ ] **Total row count for a result on demand** · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **Text output** — Show results as a plain-text table like the mysql CLI (Execute to Text) · Status: Missing · Effort: S · Seen in: Workbench, DBeaver, DataGrip, MSSQL ext, sqlite3 `.mode`
- [ ] **Vertical output per statement** — A `\G` suffix or command shows that result transposed; automatic for very wide rows (`\x auto`) · Status: Partial (manual Transpose) · Effort: S · Seen in: Database Client, Workbench, mysql CLI, psql
- [ ] **Result column metadata** — Name, type, source table, nullability and precision of each result column · Status: Missing · Effort: S · Seen in: Workbench, DBeaver, mysql `--column-type-info`
- [ ] **Describe a query without running it** — Show result column types (psql `\gdesc`) · Status: Missing · Effort: S · Seen in: psql
- [ ] **Run the SQL a query generated** — Execute each result cell as a statement (psql `\gexec`), with review first · Status: Missing · Effort: S · Seen in: psql
- [ ] **Store result values as parameters** — `\gset` style: put the first row's columns into named parameters · Status: Missing · Effort: S · Seen in: psql
- [ ] **Auto-refresh stop rules** — Stop after N runs, when rows reach M, or on error · Status: Partial (fixed interval, pauses while editing) · Effort: S · Seen in: psql `\watch`, DBeaver
- [ ] **EXPLAIN options picker** — ANALYZE, BUFFERS, VERBOSE, SETTINGS, WAL, GENERIC_PLAN, MEMORY, SERIALIZE, format · Status: Missing · Effort: S · Seen in: MS PG ext, pgAdmin, DBeaver
- [ ] **More plan views** — Table view with exclusive/inclusive time per node, flame graph or icicle, cost/time bars, per-node-type and per-table totals · Status: Partial (tree with hot-step highlight) · Effort: M · Seen in: DataGrip, MS PG ext, DBCode, pgAdmin, DBeaver
- [ ] **Open a plan from text** — Paste JSON or text plan output to view it without a connection · Status: Missing · Effort: S · Seen in: MS PG ext
- [ ] **Save, copy and export plans** — Copy the raw plan, save as file, export the diagram as SVG/PNG · Status: Partial (raw plan shown) · Effort: S · Seen in: pgAdmin, DBeaver, MSSQL ext
- [ ] **Compare two plans** · Status: Missing · Effort: M · Seen in: PG tooling (research)
- [ ] **EXPLAIN with parameters** — Explain statements that use `:name`/`$1` · Status: Missing · Effort: S · Seen in: MS PG ext
- [ ] **MySQL visual explain** — Boxes coloured by access type (red = full scan), arrow width by rows · Status: Partial (plan tree) · Effort: M · Seen in: Workbench, Navicat
- [ ] **Cancel twice to terminate** — A second Cancel offers to end the server session · Status: Missing · Effort: S · Seen in: DataGrip
- [ ] **Recover an aborted transaction** — After an error inside a transaction, offer "Run ROLLBACK" · Status: Missing · Effort: S · Seen in: MS PG ext
- [ ] **Richer transaction status** — Status bar shows pending statements and rows; hover lists the statements · Status: Partial (shows "Transaction open · N") · Effort: S · Seen in: DBCode
- [ ] **Long-transaction warning** — Warn when a manual transaction has been open longer than N minutes · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Warn about implicit commits on MySQL** — Before DDL in a manual transaction · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Commit or discard prompt on close** — Ask instead of silently rolling back; report what was rolled back · Status: Partial (rolls back on close) · Effort: S · Seen in: DBCode, pgAdmin
- [ ] **Isolation level per editor** — A picker next to the transaction mode · Status: Missing · Effort: S · Seen in: DataGrip, DBeaver
- [ ] **Pending transactions overview** — One list of every editor with an open transaction · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **Too many result sets warning** — Ask before opening more than N result tabs from one run · Status: Missing · Effort: S · Seen in: Workbench
- [ ] **Automatic EXPLAIN QUERY PLAN** — Option to show the plan with every run (SQLite `.eqp`) · Status: Missing · Effort: S · Seen in: sqlite3 CLI
- [ ] **Session transcript** — Log every statement and its outcome to a file (`tee`) · Status: Missing · Effort: S · Seen in: mysql CLI, HeidiSQL
- [ ] **Show the SQL Data Studio runs itself** — A console of the metadata and edit queries the extension sends, at Debug level, without turning on full Trace · Status: Partial (Trace-level logs) · Effort: S · Seen in: TablePlus, Sequel Ace, phpMyAdmin, pgAdmin
- [ ] **Open the new table after CREATE** — Buttons "Open table" / "Show in tree" after a successful CREATE TABLE or VIEW · Status: Missing · Effort: S · Seen in: DBCode

### Results grid display

- [ ] **NULL display** — Distinct NULL style, configurable text (`NULL`, `∅`, empty) and colour, kept apart from the text `'NULL'` and empty strings · Status: Missing · Effort: S · Seen in: MS PG ext, DB4S, Sequel Ace, HeidiSQL, psql `\pset null`
- [ ] **Data-type colours and column type icons** — Colour numbers, dates and text differently; type icon in headers · Status: Missing · Effort: S · Seen in: Beekeeper, HeidiSQL, DBeaver, Adminer
- [ ] **Row numbers column** — Toggle · Status: Missing · Effort: S · Seen in: TablePlus, Database Client, Adminer, DBeaver, MS PG ext
- [ ] **Striped rows** — Alternate row colours; optional stripe change when a grouping column's value changes · Status: Missing · Effort: S · Seen in: TablePlus, pgAdmin, Sequel Ace, DBeaver, DataGrip
- [ ] **Grid density, font and zoom** — Row padding, font family and size, zoom in/out · Status: Missing · Effort: S · Seen in: TablePlus, SQLTools, MS PG ext, pgAdmin, DBeaver, DataGrip
- [ ] **Show invisible characters** — Display leading/trailing spaces, tabs and newlines in cells · Status: Missing · Effort: S · Seen in: TablePlus, DBeaver
- [ ] **Wrap long text and limit display length** — Wrap toggle (rows grow), maximum characters shown, full vs truncated text · Status: Missing · Effort: S · Seen in: Workbench, phpMyAdmin, pgAdmin, DB4S
- [ ] **Remember column widths** — Per table; auto-size by content or by name; fit to window; reset · Status: Missing · Effort: S · Seen in: TablePlus, Postico, DBeaver, DataGrip, pgAdmin
- [ ] **Column manager** — Search, show/hide and drag to reorder columns, remembered per table, with a "hidden columns" indicator and Reset View · Status: Missing · Effort: M · Seen in: DbGate, DataGrip, Beekeeper, phpMyAdmin, DB4S, DBeaver, MSSQL ext, Database Client
- [ ] **Freeze columns** — Pin columns to the left while scrolling · Status: Missing · Effort: M · Seen in: DataGrip, MSSQL ext, DB4S, Adminer
- [ ] **Richer column headers** — Comment tooltip, type and length, PK/FK markers, the source table for view columns, read-only lock icon · Status: Missing · Effort: S · Seen in: DBeaver, Database Client, pgAdmin, Postico, phpMyAdmin, Adminer
- [ ] **Binary display options** — Show binary columns as hex, Base64, UUID, text or ULID · Status: Partial (hex preview only) · Effort: S · Seen in: Beekeeper, Postico, DataGrip, DBCode, Workbench, HeidiSQL, pgAdmin
- [ ] **Per-column display formats** — Unix epoch to date, Julian day, hex, rounding, upper/lower case, or any SQL expression; display only · Status: Missing · Effort: M · Seen in: HeidiSQL, DB4S, Adminer, DBeaver
- [ ] **Number formatting** — Thousands separators, fixed decimals, locale; currency and percent; formatted row counts · Status: Missing · Effort: S · Seen in: Postico, psql, DataGrip, DBeaver, DBCode
- [ ] **Date/time format and time zone** — Display pattern per type; show in local, UTC or the session time zone · Status: Missing · Effort: S · Seen in: DataGrip, DBeaver, DBCode
- [ ] **Boolean display** — Checkbox, ✓/✗, Yes/No or true/false · Status: Missing · Effort: S · Seen in: DataGrip, DBeaver, DBCode
- [ ] **Raw vs formatted values** — Toggle between the database's native text and the formatted display · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **Right-align numbers** · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **Conditional formatting** — Colour rows or cells by rules (operators, LIKE, regex, ranges), saved per table · Status: Missing · Effort: M · Seen in: DB4S, DBeaver
- [ ] **Heatmap colouring** — Colour scale per column or across the table · Status: Missing · Effort: M · Seen in: DataGrip
- [ ] **Highlight equal values** — Mark every cell equal to the selected one · Status: Missing · Effort: S · Seen in: DBeaver, Adminer
- [ ] **Smart cell renderers** — Clickable URLs and emails, image thumbnails for image BLOBs or URLs, colour swatches for hex colours · Status: Missing · Effort: M · Seen in: Beekeeper, TablePlus, DBCode, Adminer, DB4S, HeidiSQL, DataGrip
- [ ] **Column-alias render hints ("Query Magics")** — `AS price__money`, `AS done__check`, `AS url__link`, `AS ts__unixtime`, `AS pct__progress` change how the column is drawn · Status: Missing · Effort: M · Seen in: Beekeeper, TablePlus
- [ ] **Custom JavaScript formatters** — A per-column formatter function with a live preview, scoped to a column, all same-named columns, or a type · Status: Missing · Effort: M · Seen in: DBCode
- [ ] **Show FK labels** — Show the referenced row's name (`users.name`) next to or instead of the id, using a display column you choose · Status: Missing · Effort: M · Seen in: DBCode, DBeaver, DbGate, phpMyAdmin, Adminer
- [ ] **FK hover preview** — Hover a foreign key value to see the referenced row · Status: Missing · Effort: S · Seen in: Adminer, DataGrip, TablePlus
- [ ] **Cell hints** — Small hints for array length, binary size and time zone · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **Expand composite values into columns** — Show arrays, composites or JSON objects as sub-columns · Status: Missing · Effort: M · Seen in: DBeaver
- [ ] **Column profiles** — Mini histogram or top values, distinct count and null share under each header; follows filters · Status: Missing · Effort: M · Seen in: DBCode
- [ ] **Selection aggregates** — Count, sum, avg, min, max (and distinct) of the selected cells in the status bar; click to copy · Status: Missing · Effort: S · Seen in: DB4S, Database Client, DataGrip, DBeaver
- [ ] **Grouping panel** — Group loaded rows by columns with COUNT/SUM/AVG, percent of total, "show duplicates only" · Status: Missing · Effort: M · Seen in: DBeaver, DbGate
- [ ] **Distinct values of a column** — Header button showing top values with counts; click to filter · Status: Missing · Effort: S · Seen in: HeidiSQL, Adminer
- [ ] **Pivot / crosstab** — Pivot a result on the client (rows × columns × value) · Status: Missing · Effort: M · Seen in: psql `\crosstabview`, DBCode
- [ ] **Auto-transpose single-row results** — Show one-row results as a record automatically (never / single row / always) · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip
- [ ] **Go to row / go to column** — Jump to a row number, or pick a column from a popup to scroll to it · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip, DB4S, DBCode, TablePlus
- [ ] **Geometry as text** — Show PostGIS/MySQL spatial values as WKT or GeoJSON instead of hex, with SRID · Status: Missing · Effort: S · Seen in: DataGrip, phpMyAdmin, Database Client, DBeaver
- [ ] **More cell viewer modes** — Hex editor, image preview, XML and HTML pretty view, RTL text, syntax highlighting for a chosen language, size and type shown · Status: Partial (JSON viewer) · Effort: M · Seen in: DB4S, Workbench, Navicat, DBeaver, DataGrip, TablePlus
- [ ] **Search inside the cell viewer** — Find/replace in the JSON or text viewer; detach the viewer as a panel · Status: Missing · Effort: S · Seen in: TablePlus, DB4S, Postico
- [ ] **Explain why a result is read-only** — Status line such as "No primary key", "Joined result" or "View" · Status: Missing · Effort: S · Seen in: DBeaver, Workbench
- [ ] **Sorting extras** — Default sort by PK, NULLS FIRST/LAST, sort order numbers on headers, smart order (newest first for dates) · Status: Missing · Effort: S · Seen in: DataGrip, pgAdmin, Postico, DB4S, phpMyAdmin
- [ ] **Multi-column sort, remembered** — Shift-click to add sort columns; remember the sort per table · Status: Partial (sort by one column) · Effort: S · Seen in: TablePlus, Postico, DataGrip, phpMyAdmin
- [ ] **Client-side vs server-side sort and filter** — Sort only the loaded page vs re-query · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip
- [ ] **Jump to last page cheaply** — "Last page" without a full count, an estimated total, and automatic unfiltered count · Status: Partial (paging) · Effort: S · Seen in: Beekeeper, TablePlus, pgAdmin
- [ ] **Switch database from the result view** · Status: Missing · Effort: S · Seen in: Database Client
- [ ] **Repeat headers every N rows (not applicable?)** · Status: Missing · Effort: S · Seen in: phpMyAdmin

### Data editing

- [ ] **Edit query results** — Edit rows of a single-table SELECT that includes the key; save with the same review and transaction · Status: Missing · Effort: L · Seen in: TablePlus, Beekeeper, DbGate, Navicat, Workbench, DataGrip, pgAdmin
- [ ] **Edit JOIN results** — Edit columns from several tables in a joined result · Status: Missing · Effort: XL · Seen in: TablePlus, DataGrip
- [ ] **Edit simple views** — Update and delete through updatable single-table views · Status: Missing · Effort: M · Seen in: TablePlus, DbGate, pgAdmin
- [ ] **Edit tables without a primary key** — Choose a unique key, use all columns, or define a virtual key · Status: Missing · Effort: M · Seen in: DBeaver, DBCode, DataGrip
- [ ] **Duplicate rows** — Clone the selected rows as new rows (Cmd+D) · Status: Missing · Effort: S · Seen in: TablePlus, Beekeeper, Sequel Ace, Postico, DB4S, DataGrip, DBCode, Adminer, phpMyAdmin, DBeaver
- [ ] **Undo/redo of edits** — Cmd+Z / Cmd+Shift+Z for pending grid changes · Status: Missing · Effort: M · Seen in: Beekeeper, DBeaver, DBCode
- [ ] **Revert a row or cell** — Esc restores a cell; "Revert row" / "Revert selected"; undelete a row marked for deletion · Status: Missing · Effort: S · Seen in: DataGrip, MS PG ext, DBeaver, Postico
- [ ] **Set NULL / DEFAULT / empty string shortcuts** — Context menu and keys (for example Backspace = NULL); show the column's default value in the menu · Status: Partial (clearing number, date and boolean cells sets NULL) · Effort: S · Seen in: Beekeeper, Sequel Ace, DBeaver, DataGrip, DB4S, DBCode
- [ ] **Fill down** — Copy the value from the row above or below (Ctrl+D) · Status: Missing · Effort: S · Seen in: DBeaver, DB4S
- [ ] **Edit many cells at once** — Type once and apply the value to every selected cell · Status: Missing · Effort: M · Seen in: DataGrip, DBCode, Database Client
- [ ] **Paste rows from a spreadsheet** — Paste TSV/CSV from Excel, Numbers or web tables as new rows or over the selected cells; pending rows highlighted · Status: Missing · Effort: M · Seen in: Beekeeper, Postico, DbGate, DataGrip, DBeaver, DB4S, Drizzle Studio, pgAdmin
- [ ] **SQL expressions in cells** — Enter `NOW()`, `nextval(…)` or `gen_random_uuid()` as an expression, from a function dropdown per type · Status: Missing · Effort: M · Seen in: DataGrip, Workbench, phpMyAdmin, Adminer, HeidiSQL
- [ ] **UUID v7 generator** — Add v7 to the UUID generator · Status: Partial (UUID generator in the editor) · Effort: S · Seen in: Postico
- [ ] **Insert several rows from the form** — "Save and add another", "Insert as new row" (save a copy of an edited row) · Status: Missing · Effort: S · Seen in: phpMyAdmin, Adminer
- [ ] **Show defaults in new rows** — Pre-fill new rows with the server default and label empty as DEFAULT · Status: Missing · Effort: S · Seen in: MS PG ext, pgAdmin
- [ ] **Confirm primary key changes** — Ask before saving an edit to a PK column · Status: Missing · Effort: S · Seen in: MS PG ext
- [ ] **Foreign key picker** — Edit an FK cell by searching the referenced table (dropdown for small tables, search popup for big ones) · Status: Missing · Effort: M · Seen in: Postico, DbGate, phpMyAdmin, Adminer, DataGrip
- [ ] **Value completion while editing a cell** — Suggest existing values of that column · Status: Missing · Effort: S · Seen in: DataGrip
- [ ] **Binary columns: load, save and edit** — Load a file into a BLOB/bytea cell, save a cell to a file, edit as hex · Status: Missing (README: binary columns can't be edited) · Effort: M · Seen in: TablePlus, Workbench, DBeaver, DataGrip, DB4S, phpMyAdmin, Adminer, HeidiSQL
- [ ] **Array editor** — Edit PostgreSQL arrays as text or as a small grid · Status: Missing · Effort: M · Seen in: DataGrip
- [ ] **Resolve conflicting edits** — When someone else changed a row, show theirs vs yours per cell and let you keep or drop each change · Status: Partial (detects the conflict and rolls back) · Effort: M · Seen in: DataGrip
- [ ] **Delete ignoring or cascading foreign keys** — Delete with FK checks off (MySQL/SQLite) or preview the cascaded rows · Status: Missing · Effort: S · Seen in: TablePlus, Adminer, phpMyAdmin
- [ ] **Text actions on cells** — Upper/lower/title case, trim, remove diacritics, slugify the selected cells · Status: Missing · Effort: S · Seen in: DbGate, Workbench, Adminer
- [ ] **Find and replace in a column** — Preview, then apply; regex support · Status: Missing · Effort: M · Seen in: phpMyAdmin, TablePlus, DBeaver
- [ ] **Editing preferences** — Click vs double-click to edit, boolean toggles on click, move to the next cell after editing, Tab past the last cell adds a row · Status: Missing · Effort: S · Seen in: DBeaver, Beekeeper, DB4S, DBCode, MS PG ext
- [ ] **Inline validation in the grid** — Mark invalid cells (type, NOT NULL, length) red before Save · Status: Partial (checked in the row drawer) · Effort: S · Seen in: MSSQL ext
- [ ] **Warn before sort or filter discards edits** — Ask before a sort, filter or refresh throws away pending changes · Status: Missing · Effort: S · Seen in: Beekeeper
- [ ] **Scatter-plot editing ("zoom search")** — Plot two columns and click a point to edit that row · Status: Missing · Effort: M · Seen in: phpMyAdmin
- [ ] **Simple data-entry mode (not applicable?)** — A locked-down mode for non-technical users: edit data, no structure changes · Status: Missing · Effort: M · Seen in: Adminer Editor

### Copy/paste & clipboard

- [ ] **Copy with headers / headers only** — Copy the selection with or without column names, or only the names · Status: Missing · Effort: S · Seen in: Postico, pgAdmin, Workbench, MS PG ext, DBCode, DB4S, DataGrip, MySQL Shell
- [ ] **Copy as TSV (spreadsheet default)** — Tab-separated so pasting into Excel or Sheets fills cells · Status: Missing · Effort: S · Seen in: Postico, Beekeeper, TablePlus
- [ ] **Copy as CSV** · Status: Missing · Effort: S · Seen in: Postico, DbGate, DBCode, Beekeeper, MSSQL ext
- [ ] **Copy as JSON / pretty JSON** — For many rows (single rows are already possible from the inspector) · Status: Partial (row inspector, one row) · Effort: S · Seen in: Beekeeper, DBCode, DBeaver, MSSQL ext
- [ ] **Copy as Markdown table** · Status: Missing · Effort: S · Seen in: TablePlus, Beekeeper, Postico, DBeaver, DBCode, Adminer
- [ ] **Copy as SQL INSERT** — For the selected rows · Status: Partial (row inspector, one row) · Effort: S · Seen in: Sequel Ace, Beekeeper, Postico, DbGate, DBeaver, DBCode, DB4S, MSSQL ext
- [ ] **Copy as SQL UPDATE / DELETE / MERGE** — Keyed on the PK · Status: Missing · Effort: S · Seen in: DBCode, DBeaver
- [ ] **Copy as IN list** — `('a','b','c')` from the selected cells · Status: Missing · Effort: S · Seen in: TablePlus, Beekeeper, DBCode, MSSQL ext
- [ ] **Copy as HTML, XML, YAML, LaTeX or code literals** — Plus styled HTML for email and DbUnit/fixture XML · Status: Missing · Effort: S · Seen in: DBeaver, DBCode, DbGate, HeidiSQL
- [ ] **Copy a whole column's values** — All values of a column, as lines or a comma list · Status: Missing · Effort: S · Seen in: Postico, TablePlus
- [ ] **Copy options** — Quoted vs unquoted, separator, quote character, remove newlines · Status: Missing · Effort: S · Seen in: Workbench, MySQL Shell, pgAdmin, MS PG ext
- [ ] **Copy as a text table** — Box-drawn or ASCII table, as psql prints · Status: Missing · Effort: S · Seen in: phpMyAdmin, sqlite3 `.mode box`
- [ ] **Leave hidden columns out of copies** · Status: Missing · Effort: S · Seen in: Postico
- [ ] **Default and remembered copy format** — Cmd+C uses your chosen format; toolbar buttons remember the last-used format · Status: Missing · Effort: S · Seen in: DBeaver, DBCode
- [ ] **Copy the whole table or result** — Copy everything, ignoring the page size · Status: Missing · Effort: S · Seen in: DataGrip, HeidiSQL
- [ ] **Copy column names (and types)** — From a header menu or a table node · Status: Missing · Effort: S · Seen in: DataGrip, Workbench, DB4S
- [ ] **Cut cells** — Copy and set to NULL/empty · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Copy rows between tables** — Paste rows copied from another table (even another connection), mapping columns by name with type conversion · Status: Missing · Effort: M · Seen in: DataGrip, DbGate
- [ ] **Paste options** — NULL marker, ignore quotes, map by position or by header · Status: Missing · Effort: S · Seen in: DBeaver, Beekeeper

### Filtering & search

- [ ] **Quick filter from a cell** — Right-click a value: equals, not equals, greater/less, IN selected values, IS NULL; "hide matching rows" too · Status: Missing · Effort: S · Seen in: HeidiSQL, Postico, TablePlus, DataGrip, DB4S, Adminer
- [ ] **Filter row under the headers** — Type into a cell under each header with a mini-syntax (`>5`, `1~5`, `^start`, `/regex/`, `!text`) · Status: Missing · Effort: M · Seen in: DbGate, DB4S
- [ ] **AND/OR groups and BETWEEN in the filter builder** · Status: Partial (column filters are ANDed; free-form WHERE for the rest) · Effort: M · Seen in: TablePlus, phpMyAdmin, DbGate
- [ ] **Relative date filters** — Today, last 7 days, this month, a given year or year-month · Status: Missing · Effort: S · Seen in: DbGate, DBCode
- [ ] **Regex operator** — `~` (PG), `REGEXP` (MySQL), regex for SQLite · Status: Missing · Effort: S · Seen in: DB4S, phpMyAdmin, DBeaver
- [ ] **Case-sensitive option for text filters** · Status: Missing · Effort: S · Seen in: TablePlus
- [ ] **Value picker in filters** — Choose from distinct values while building a filter · Status: Missing · Effort: S · Seen in: DbGate, HeidiSQL, Adminer
- [ ] **WHERE box autocomplete and history** · Status: Missing · Effort: S · Seen in: DataGrip, DBCode
- [ ] **Active filters shown as SQL** — Show the generated WHERE; colour filters that are valid, invalid or off · Status: Missing · Effort: S · Seen in: TablePlus, DbGate, DBCode
- [ ] **Filter from the clipboard** — Paste a list of values as an IN filter · Status: Missing · Effort: S · Seen in: HeidiSQL
- [ ] **Instant filter of loaded rows** — Hide non-matching rows locally without re-querying · Status: Missing · Effort: S · Seen in: Workbench, HeidiSQL, DBeaver
- [ ] **Find in results** — Find with regex, whole word and match case; highlight matches; next/previous · Status: Missing · Effort: S · Seen in: TablePlus, DBeaver, HeidiSQL, DB4S
- [ ] **Search the whole database for a value** — Search every table, or chosen schemas, tables and column types, for a value (contains, exact, regex); counts per table and "open matching rows" · Status: Missing · Effort: M · Seen in: TablePlus, HeidiSQL, DBeaver, DataGrip, DBCode, Database Client, Workbench, phpMyAdmin, Adminer
- [ ] **Save a filter as a view** — Turn the current filter and sort into `CREATE VIEW` · Status: Missing · Effort: S · Seen in: DB4S, phpMyAdmin
- [ ] **Default filter column and operator; predefined filters** · Status: Missing · Effort: S · Seen in: DbGate, TablePlus
- [ ] **Filter shortcuts** — Cmd+F focuses the filter bar; remember whether it is open · Status: Missing · Effort: S · Seen in: TablePlus
- [ ] **Search in the row inspector** — Fuzzy or regex search over fields of a wide row · Status: Missing · Effort: S · Seen in: Beekeeper

### Schema design & DDL

- [ ] **Visual table designer** — Create and alter tables: columns (type, length, NULL, default, identity/auto-increment, generated, collation, comment), PK, unique, checks, FKs, indexes, partitions and options, with a DDL preview before applying · Status: Partial (Edit Definition for views and functions only) · Effort: XL · Seen in: TablePlus, Beekeeper, HeidiSQL, Postico, DbGate, Navicat, DBeaver, DataGrip, pgAdmin, Workbench, phpMyAdmin, Adminer, DB4S, DBCode, MSSQL ext, Database Client
- [ ] **Change plan with destructive/lossy badges** — Show which ALTERs lose data or rewrite the table · Status: Missing · Effort: M · Seen in: DBCode
- [ ] **Quick column actions** — Add, rename, drop and reorder columns from the tree or a structure tab · Status: Missing · Effort: M · Seen in: Database Client, Sequel Ace, phpMyAdmin
- [ ] **Index editor** — Unique, method, columns with order and NULLS order, INCLUDE, partial WHERE, expressions, CONCURRENTLY, fulltext/spatial and prefix lengths (MySQL) · Status: Missing · Effort: M · Seen in: pgAdmin, Workbench, phpMyAdmin, Adminer, DB4S
- [ ] **Foreign key editor** — Columns, ON DELETE/UPDATE, deferrable, match type · Status: Missing · Effort: M · Seen in: pgAdmin, Workbench, Adminer, Sequel Ace
- [ ] **Check and unique constraint editor** — Including NOT VALID then VALIDATE · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **Create a view from a query** — "Save as view" on a SQL statement or result · Status: Missing · Effort: S · Seen in: phpMyAdmin, DB4S
- [ ] **New-object templates** — "New function / procedure / trigger / view / index / sequence / enum / domain" open a DDL skeleton · Status: Missing · Effort: S · Seen in: DataGrip, Database Client, MS PG ext
- [ ] **Rename objects** — Rename tables, views and columns inline in the tree, with a DDL preview · Status: Missing · Effort: S · Seen in: DBCode, DBeaver, phpMyAdmin, DB4S
- [ ] **Drop objects safely** — Drop with a DDL preview, CASCADE option and "yes to all" for several · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip, Workbench, DBCode
- [ ] **Truncate tables** — Including RESTART IDENTITY and CASCADE, with a confirmation · Status: Missing · Effort: S · Seen in: pgAdmin, DBCode, Adminer, phpMyAdmin
- [ ] **Copy a table** — Structure only, or with data, into the same or another schema or database · Status: Missing · Effort: M · Seen in: HeidiSQL, phpMyAdmin, Database Client, DataGrip
- [ ] **Move a table to another schema or database** · Status: Missing · Effort: S · Seen in: phpMyAdmin, HeidiSQL
- [ ] **Edit comments** — COMMENT ON for tables, columns and other objects · Status: Missing · Effort: S · Seen in: pgAdmin, DataGrip
- [ ] **Enable/disable triggers and constraints** · Status: Missing · Effort: S · Seen in: pgAdmin, DataGrip
- [ ] **Generate DDL for many objects** — Select several objects or a whole schema and generate DDL to an editor or file, with options (qualified names, IF NOT EXISTS, FKs separate, grants, comments) · Status: Partial (one object at a time) · Effort: M · Seen in: DBeaver, DataGrip, phpMyAdmin, DbGate
- [ ] **Dump schema to a folder** — One `.sql` file per object, for version control · Status: Missing · Effort: M · Seen in: DataGrip, Workbench
- [ ] **Schema compare** — Diff two schemas or databases (across connections), filter identical/different/only-in-one, generate an ALTER script for review · Status: Missing · Effort: L · Seen in: DBeaver, DataGrip, pgAdmin, Workbench, DbGate, Navicat, Database Client, MSSQL ext, Adminer
- [ ] **Compare a database with DDL files** — Diff against a folder of SQL files or a model file · Status: Missing · Effort: L · Seen in: DbGate, DataGrip
- [ ] **Diff as migration file** — Write a schema diff as a Liquibase, Flyway or plain migration file · Status: Missing · Effort: M · Seen in: DBeaver
- [ ] **Conflict check for Edit Definition** — Warn if the object changed on the server since you opened it, and show a diff · Status: Missing · Effort: M · Seen in: DataGrip, DBCode
- [ ] **Virtual foreign keys** — Declare relations the database lacks (or infer them from `*_id` names) for navigation, ERD and joins · Status: Missing · Effort: M · Seen in: DBeaver, DataGrip, DBCode, Adminer
- [ ] **Virtual (computed) columns** — Client-side expression columns in a table view · Status: Missing · Effort: M · Seen in: DBeaver, DataGrip
- [ ] **Schema linter** — Flag tables without PKs, FKs without indexes, duplicate indexes and naming issues · Status: Missing · Effort: M · Seen in: Workbench, Navicat, phpMyAdmin, sqlite3 `.lint`
- [ ] **Naming templates** — Default names for new PKs, FKs, indexes and triggers · Status: Missing · Effort: S · Seen in: Adminer, Workbench, Navicat
- [ ] **Shared column definitions (not applicable?)** — A library of column definitions to reuse ("central columns") · Status: Missing · Effort: M · Seen in: phpMyAdmin
- [ ] **Normalization wizard (not applicable?)** — Step through 1NF/2NF/3NF · Status: Missing · Effort: L · Seen in: phpMyAdmin
- [ ] **Suggest column types** — Suggest tighter types from the actual data · Status: Missing · Effort: M · Seen in: phpMyAdmin
- [ ] **Data dictionary** — Export documentation of all tables, columns, types, comments and relations as HTML, Markdown or PDF (also a compact Markdown schema for pasting) · Status: Missing · Effort: M · Seen in: Navicat, Workbench, phpMyAdmin, Database Client, Adminer
- [ ] **Change tracking** — Record DDL/DML changes per table version and export them as SQL · Status: Missing · Effort: L · Seen in: phpMyAdmin
- [ ] **Generate code from tables** — TypeScript types, Prisma/Drizzle models, POJOs or Python dataclasses · Status: Missing · Effort: M · Seen in: DataGrip, Workbench, MSSQL ext
- [ ] **Link ORM schema files** — Detect `schema.prisma` or Drizzle schemas and jump between a model and its table · Status: Missing · Effort: M · Seen in: Prisma, Drizzle, DBCode
- [ ] **Data modeling (not applicable?)** — Conceptual, logical and physical models; model files; forward and reverse engineering · Status: Missing · Effort: XL · Seen in: Navicat, Workbench, pgAdmin
- [ ] **Pretty-print view definitions** — Format the view SQL in Show CREATE · Status: Missing · Effort: S · Seen in: TablePlus

### ER diagrams

- [ ] **PNG and PDF export** — Choose the resolution; print · Status: Missing (README known limit: SVG only) · Effort: S · Seen in: pgAdmin, Workbench, DBeaver, DataGrip, DBCode, phpMyAdmin
- [ ] **Export as Mermaid, PlantUML, DOT, DBML, draw.io or GraphML** · Status: Missing · Effort: S · Seen in: DataGrip, Sequel Ace
- [ ] **Interactive HTML export** — A self-contained web page you can pan and search · Status: Missing · Effort: S · Seen in: DBCode, DbGate
- [ ] **Draw every column of composite FKs** · Status: Missing (README known limit) · Effort: S · Seen in: README (known limit)
- [ ] **Editable ERD** — Add and edit tables and columns, drag column to column to create an FK, then generate and review the SQL · Status: Missing · Effort: XL · Seen in: TablePlus, DBeaver, pgAdmin, Workbench, phpMyAdmin, MSSQL ext, Navicat
- [ ] **Notation choice** — Crow's foot, IDEF1X, Chen or UML · Status: Missing · Effort: M · Seen in: pgAdmin, Workbench, DBeaver
- [ ] **Notes, table colours and layers** · Status: Missing · Effort: M · Seen in: DBeaver, Workbench, DataGrip
- [ ] **Save layouts** — Keep table positions and named diagrams per connection or in a file · Status: Missing · Effort: M · Seen in: pgAdmin, Workbench, Adminer, phpMyAdmin
- [ ] **Compact display** — Show only keys, only names, or collapse columns · Status: Missing · Effort: S · Seen in: phpMyAdmin, DBeaver
- [ ] **Diagram filters** — Pick schemas, hide tables without relations, colour by schema with a legend, mark hidden cross-schema links · Status: Missing · Effort: S · Seen in: DBCode, MS PG ext
- [ ] **SELECT with JOINs from a diagram selection** · Status: Missing · Effort: S · Seen in: DBeaver, phpMyAdmin
- [ ] **Custom diagrams** — Hand-pick tables from several schemas or connections, with manual relations · Status: Missing · Effort: M · Seen in: DBeaver
- [ ] **Graph analysis** — Find paths between two tables, cycles, clusters and the most connected tables · Status: Missing · Effort: M · Seen in: DataGrip
- [ ] **Edge routing** — Orthogonal vs straight lines · Status: Missing · Effort: S · Seen in: DBeaver, DataGrip, phpMyAdmin
- [ ] **Neighbour depth** — Focus on a table with neighbours 1, 2 or N levels away · Status: Partial (focus on direct neighbours) · Effort: S · Seen in: pgAdmin

### Import/export & data transfer

- [ ] **Export as SQL INSERT** — Tables and results as INSERT statements: rows per INSERT, optional CREATE TABLE, upsert (ON CONFLICT / ON DUPLICATE KEY / REPLACE) · Status: Missing · Effort: M · Seen in: TablePlus, Beekeeper, HeidiSQL, DBeaver, Workbench, phpMyAdmin, Adminer, DB4S, DBCode
- [ ] **More export formats** — Markdown, HTML, XML, YAML, TSV, JSON Lines/NDJSON, LaTeX, ODS · Status: Missing · Effort: M · Seen in: HeidiSQL, DBeaver, phpMyAdmin, DbGate, Beekeeper, Workbench, DBCode
- [ ] **Parquet export** · Status: Missing · Effort: M · Seen in: DBeaver, DBCode, Database Client
- [ ] **Export many tables at once** — Pick tables (or a schema) and write one file per table, optionally zipped · Status: Missing · Effort: M · Seen in: TablePlus, Beekeeper, Postico, DbGate, phpMyAdmin, DBeaver
- [ ] **CSV export options** — Delimiter, quote, line endings, encoding, BOM, NULL text, decimal separator, header on/off, presets ("International", "Excel") · Status: Partial (fixed CSV) · Effort: S · Seen in: pgAdmin, Postico, SQLTools, MS PG ext, TablePlus
- [ ] **Export file names and remembered options** — Name templates with table and date, remember the last folder and options, "Reveal file" when done · Status: Missing · Effort: S · Seen in: phpMyAdmin, Postico, DBeaver, Adminer, TablePlus, Database Client
- [ ] **Export presets** — Save sets of export options by name · Status: Missing · Effort: S · Seen in: phpMyAdmin
- [ ] **Compress and split exports** — gzip/zip output; split into files of N MB or N rows · Status: Missing · Effort: S · Seen in: DBeaver, phpMyAdmin, Adminer, TablePlus
- [ ] **Export only the selected rows or columns** · Status: Missing · Effort: S · Seen in: DBeaver, phpMyAdmin
- [ ] **Excel export with the query** — Add a sheet that holds the SQL used · Status: Missing · Effort: S · Seen in: DataGrip, DBCode
- [ ] **Open the result in Excel or another app** — Export to a temporary file and open it · Status: Missing · Effort: S · Seen in: DBeaver, sqlite3 `.excel`
- [ ] **Import into a new table** — Create the table from the file with inferred types and cleaned column names · Status: Missing · Effort: M · Seen in: TablePlus, DataGrip, phpMyAdmin, DB4S, Adminer, DBCode
- [ ] **Import upsert modes** — On conflict: error, skip or replace/update matching rows; option to empty the table first · Status: Missing · Effort: M · Seen in: TablePlus, DBeaver, DBCode, phpMyAdmin, Database Client
- [ ] **More import formats** — Parquet, Avro, Arrow, XML, ODS, NDJSON, YAML, DBF · Status: Missing · Effort: M · Seen in: DBCode, DbGate, Navicat, phpMyAdmin
- [ ] **Import many files at once** — Several files or a folder, one table each · Status: Missing · Effort: S · Seen in: DB4S, DbGate
- [ ] **Faster import options** — Disable indexes, triggers or FK checks while loading; batch size; lock the table · Status: Missing · Effort: S · Seen in: DataGrip, phpMyAdmin, DBCode
- [ ] **Write rejected rows to a file** — With the error for each row · Status: Missing · Effort: S · Seen in: DataGrip, DBCode
- [ ] **Drop a file onto a table to import** — Drag a CSV/Excel file from the VS Code Explorer onto a table in the tree · Status: Missing · Effort: S · Seen in: DataGrip, phpMyAdmin
- [ ] **File encoding for Run SQL Script** · Status: Missing · Effort: S · Seen in: HeidiSQL
- [ ] **Compressed SQL files** — Run `.sql.gz`/`.zip` scripts directly · Status: Missing · Effort: S · Seen in: TablePlus, phpMyAdmin, Adminer
- [ ] **Copy data between connections** — Copy tables (or a query) from one connection to another, even across engines, with table and column mapping, type mapping and target creation · Status: Missing · Effort: L · Seen in: DBeaver, Navicat, DataGrip, TablePlus, HeidiSQL, Workbench, DBCode
- [ ] **Built-in SQL dump** — Dump structure and/or data to SQL without pg_dump/mysqldump; needed for SQLite `.sql` dumps · Status: Missing · Effort: M · Seen in: HeidiSQL, Adminer, DB4S, Database Client, phpMyAdmin
- [ ] **Backup globals and whole servers** — `pg_dumpall --globals-only` and full server dumps · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **Backup scope options** — Schema-only, data-only, chosen schemas or tables, dated file names · Status: Missing · Effort: S · Seen in: DBCode, Workbench, pgAdmin
- [ ] **Run dump tools inside Docker** — Use the database container's own pg_dump/mysqldump · Status: Missing · Effort: M · Seen in: DataGrip
- [ ] **Validate tool paths** — Check pg_dump/psql versions against the server and warn on mismatch; optionally download matching binaries · Status: Missing · Effort: S · Seen in: pgAdmin, MS PG ext
- [ ] **Background exports with progress** — Long exports run in the background with a progress notification and Cancel · Status: Missing · Effort: S · Seen in: TablePlus, Beekeeper, DBeaver
- [ ] **Data archives (not applicable?)** — Keep local NDJSON snapshots of tables you can browse and re-import · Status: Missing · Effort: M · Seen in: DbGate
- [ ] **Query files as tables** — Open CSV, Parquet or Excel files from the workspace in the grid and query them with SQL · Status: Missing · Effort: L · Seen in: DataGrip, DBeaver, DBCode
- [ ] **Import shapefiles (not applicable?)** — ESRI shapefiles into spatial tables · Status: Missing · Effort: M · Seen in: phpMyAdmin

### Data tools (compare, generate, mask, sync)

- [ ] **Mock data generator** — Fill tables with realistic fake data (names, emails, dates, numbers, regex, templates) that respects FKs, uniqueness and NOT NULL · Status: Missing · Effort: L · Seen in: Navicat, DBeaver, Database Client
- [ ] **Data masking** — Mask columns (substitute, shuffle, hash, null, vary) when exporting or copying to another database · Status: Missing · Effort: L · Seen in: Navicat
- [ ] **Compare Data improvements** — Custom key and column mapping, comparing query results, binary columns, identity columns in sync scripts, numeric tolerance · Status: Partial (by key on whole tables; README limits) · Effort: M · Seen in: DBeaver, DataGrip, DBCode
- [ ] **Join or union results across connections** — Join or union two result tabs or tables on the client, even from different engines · Status: Missing · Effort: L · Seen in: DBCode
- [ ] **Cross-database SQL** — Query tables from several connections in one statement through an embedded engine such as DuckDB · Status: Missing · Effort: XL · Seen in: DataGrip
- [ ] **Data profiling** — Per-column distribution, distinct values, null share and quality checks, with charts · Status: Missing · Effort: M · Seen in: Navicat, DBCode
- [ ] **Copy related rows** — Copy a subset of rows and everything they reference (and are referenced by) into another database · Status: Missing · Effort: L · Seen in: DbGate
- [ ] **Saved tasks** — Save an export, import, compare or backup setup and re-run it in one click · Status: Missing · Effort: M · Seen in: DBeaver

### Admin & monitoring

- [ ] **Users and privileges manager** — List, create, alter and drop users and roles; edit grants per database, table, column and routine; preview the SQL · Status: Missing · Effort: XL · Seen in: TablePlus, HeidiSQL, Sequel Ace, Navicat, pgAdmin, Workbench, phpMyAdmin, Adminer, DBCode, Database Client, Drizzle Studio
- [ ] **Grant wizard** — Pick many objects, then roles and privileges (with grant option); preview the GRANTs · Status: Missing · Effort: M · Seen in: pgAdmin
- [ ] **Effective privileges check** — "What can role X do on table Y?" · Status: Missing · Effort: S · Seen in: research on PostgreSQL depth (`has_table_privilege`)
- [ ] **Server settings browser** — Search variables or settings with descriptions, units and source; edit them (SET GLOBAL / SET PERSIST / ALTER SYSTEM), show pending restarts, non-default values only · Status: Missing · Effort: M · Seen in: HeidiSQL, Workbench, phpMyAdmin, Adminer, pgAdmin, DBeaver, psql `\dconfig`
- [ ] **Metric charts in the Monitor** — Connections, transactions/s, rows in/out, I/O and cache hit over time; time zone, crosshair, zoom · Status: Missing · Effort: M · Seen in: pgAdmin, Workbench, phpMyAdmin, DBCode, MS PG ext, DBeaver, MySQL Shell
- [ ] **Top queries** — pg_stat_statements / performance_schema digests: calls, total/avg/max time, rows; sort, filter, reset, open in editor, explain · Status: Missing · Effort: M · Seen in: MS PG ext, Workbench, DBCode, pgAdmin
- [ ] **Interactive blocking tree** — Blockers as an expandable tree with a "kill blocker" action and lock-wait charts · Status: Partial (blocking chains listed) · Effort: S · Seen in: DBCode, MS PG ext, DBeaver
- [ ] **Long-running query highlighting** — Thresholds that colour slow queries and optionally notify · Status: Missing · Effort: S · Seen in: pgAdmin, DBCode
- [ ] **Session filters** — Hide idle, sleeping or background sessions; search; show full query text · Status: Missing · Effort: S · Seen in: pgAdmin, Workbench, DBeaver, phpMyAdmin
- [ ] **Session details and EXPLAIN for a running query** — Detail panel per session, and a plan for the query it is running · Status: Missing · Effort: S · Seen in: Workbench, pgAdmin
- [ ] **Pause Monitor refresh** — Pause and resume without closing · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Replication status** — Replica lag, slots, IO/SQL thread state, last error · Status: Missing · Effort: M · Seen in: DBCode, pgAdmin, Workbench, phpMyAdmin, MS PG ext
- [ ] **Server log viewer** — Read error, slow and general logs (from files or tables) as a filterable table · Status: Missing · Effort: M · Seen in: pgAdmin, Workbench
- [ ] **Copy a Monitor snapshot** — Copy a panel as Markdown, and show the SQL behind each panel · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Table maintenance** — VACUUM/ANALYZE/REINDEX/CLUSTER (PG), OPTIMIZE/ANALYZE/CHECK/REPAIR/CHECKSUM (MySQL), VACUUM/ANALYZE/integrity check (SQLite); many tables at once; result messages shown · Status: Missing · Effort: M · Seen in: HeidiSQL, pgAdmin, Workbench, phpMyAdmin, Adminer, DBeaver, DB4S
- [ ] **Size overview** — Database, schema, table, index and toast sizes, with a treemap and totals · Status: Missing · Effort: M · Seen in: Database Client, HeidiSQL, phpMyAdmin, research on PG/MySQL depth
- [ ] **Index health** — Unused, duplicate, redundant and invalid indexes; FKs without indexes; tables with heavy sequential scans · Status: Missing · Effort: M · Seen in: Workbench (sys reports), research on PG depth, sqlite3 `.lint fkey-indexes`
- [ ] **Advisor** — Rule-based tuning tips from status counters, each with the reason and a suggested action · Status: Missing · Effort: L · Seen in: phpMyAdmin
- [ ] **Background jobs view** — One list of running exports, imports, backups, compares and scripts, with progress, logs and Cancel · Status: Missing · Effort: M · Seen in: pgAdmin, DBeaver, TablePlus
- [ ] **Server info details** — Charsets, collations, engines, plugins and enabled features · Status: Partial (server details in Monitor) · Effort: S · Seen in: phpMyAdmin, Workbench
- [ ] **Create and drop databases** · Status: Missing · Effort: S · Seen in: Adminer, phpMyAdmin, MSSQL ext, pgAdmin
- [ ] **Rename and copy databases** · Status: Missing · Effort: M · Seen in: phpMyAdmin, Adminer
- [ ] **Server service control (not applicable?)** — Start or stop the server and edit `my.cnf` · Status: Missing · Effort: L · Seen in: Workbench

### PostgreSQL-specific

- [ ] **Roles and memberships** — Role attributes (LOGIN, SUPERUSER, BYPASSRLS…), member-of with ADMIN/INHERIT/SET options, per-role/per-database settings · Status: Missing · Effort: M · Seen in: pgAdmin, DBCode, psql `\du`
- [ ] **Default privileges** — View and edit ALTER DEFAULT PRIVILEGES · Status: Missing · Effort: S · Seen in: pgAdmin, psql `\ddp`
- [ ] **REASSIGN OWNED / DROP OWNED dialog** · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **Extensions manager** — Installed and available extensions with versions; CREATE (schema, CASCADE), UPDATE, DROP; list members · Status: Missing · Effort: M · Seen in: pgAdmin, MS PG ext, psql `\dx`
- [ ] **Row-level security** — Enable/force RLS; list and create policies; "preview as role" (SET ROLE then query) · Status: Missing · Effort: M · Seen in: pgAdmin, Drizzle Studio
- [ ] **Partitioning** — Group partitions under their parent in the tree, show bounds, sizes and row counts; create RANGE/LIST/HASH partitions; attach/detach · Status: Missing · Effort: L · Seen in: TablePlus, Postico, pgAdmin
- [ ] **Publications and subscriptions** — Create, edit, enable/disable, refresh; subscription status and lag · Status: Missing · Effort: M · Seen in: pgAdmin, psql
- [ ] **Replication slots** — List with retained WAL and status; create and drop; peek at logical changes · Status: Missing · Effort: M · Seen in: research on PG depth
- [ ] **VACUUM with options and progress** — FULL, FREEZE, ANALYZE, SKIP_LOCKED, PARALLEL, INDEX_CLEANUP…, with live progress from `pg_stat_progress_*` · Status: Missing · Effort: M · Seen in: pgAdmin
- [ ] **Autovacuum health** — Dead tuples, last (auto)vacuum/analyze, tables needing vacuum, per-table autovacuum settings, transaction ID wraparound risk · Status: Missing · Effort: M · Seen in: MS PG ext, research on PG depth
- [ ] **Bloat estimates** — Table and index bloat, with VACUUM FULL / pg_repack suggestions · Status: Missing · Effort: M · Seen in: research on PG depth
- [ ] **Cache and I/O statistics** — Cache hit ratio per table and index, pg_stat_io, checkpointer/bgwriter, WAL stats · Status: Missing · Effort: M · Seen in: research on PG depth
- [ ] **pg_settings editor** — Covered by the server settings browser above; PostgreSQL extras: `pg_reload_conf()`, pg_hba rules, `pg_file_settings` errors · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **LISTEN/NOTIFY panel** — Subscribe to channels, stream notifications live (time, PID, payload), send NOTIFY · Status: Missing · Effort: M · Seen in: pgAdmin, DBCode
- [ ] **COPY dialog** — COPY TO/FROM with every option (format, header, delimiter, quote, NULL, FORCE_QUOTE, ON_ERROR ignore, WHERE), from a query, with progress · Status: Missing · Effort: M · Seen in: pgAdmin, psql `\copy`
- [ ] **Foreign data wrappers** — Browse wrappers, servers, user mappings and foreign tables; IMPORT FOREIGN SCHEMA; quick postgres_fdw setup · Status: Missing · Effort: M · Seen in: pgAdmin
- [ ] **Event triggers** — List, create, enable and disable · Status: Missing · Effort: S · Seen in: pgAdmin, MS PG ext
- [ ] **Tablespaces** — List with size and location; move tables and indexes between them · Status: Missing · Effort: S · Seen in: pgAdmin, MS PG ext
- [ ] **Large objects** — List, import, export and delete large objects; view as hex or image · Status: Missing · Effort: M · Seen in: research on PG depth, psql
- [ ] **Sequence tools** — Show current value and settings; setval/restart; "reset sequence to MAX(id)" · Status: Missing · Effort: S · Seen in: research on PG depth
- [ ] **Type editors** — Add or rename enum values; edit domain constraints; composite and range types · Status: Missing · Effort: M · Seen in: pgAdmin
- [ ] **Column statistics** — pg_stats per column (null fraction, distinct, most common values, histogram) and extended statistics (CREATE STATISTICS) · Status: Missing · Effort: M · Seen in: research on PG depth
- [ ] **Prepared transactions** — List two-phase transactions; COMMIT/ROLLBACK PREPARED · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **Wait events** — Wait event breakdown, ranked and over time · Status: Missing · Effort: M · Seen in: MS PG ext
- [ ] **PL/pgSQL debugger** — Breakpoints, step in/over/out, variables, call stack, in VS Code's debugger (needs pldbgapi) · Status: Missing · Effort: XL · Seen in: pgAdmin, DBCode, DBeaver, Navicat, DataGrip
- [ ] **Function profiler** — Per-line timing with plprofiler · Status: Missing · Effort: L · Seen in: research on PG depth
- [ ] **pg_cron jobs** — Node listing cron jobs with schedule and last run; enable, disable, edit, drop · Status: Missing · Effort: M · Seen in: DBCode
- [ ] **pgAgent / pg_timetable jobs (not applicable?)** · Status: Missing · Effort: L · Seen in: pgAdmin
- [ ] **Refresh materialized views** — Including CONCURRENTLY and WITH NO DATA · Status: Missing · Effort: S · Seen in: pgAdmin, DBeaver
- [ ] **Reset statistics** — pg_stat_reset for a database or table · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **Standby controls** — Named restore point, pause/resume WAL replay · Status: Missing · Effort: S · Seen in: pgAdmin
- [ ] **CREATE INDEX CONCURRENTLY with progress** · Status: Missing · Effort: S · Seen in: research on PG depth
- [ ] **psql meta-commands in the editor** — Run `\d table`, `\dt`, `\df`, `\dn`, `\x` and `\conninfo` in the SQL editor by translating them to catalog queries · Status: Missing · Effort: M · Seen in: psql
- [ ] **Index advisor** — Hypothetical indexes with HypoPG; suggestions from pg_qualstats · Status: Missing · Effort: M · Seen in: research on PG depth
- [ ] **auto_explain / pg_stat_monitor support** — View plans logged by auto_explain; read pg_stat_monitor as an alternative to pg_stat_statements · Status: Missing · Effort: M · Seen in: research on PG depth
- [ ] **Security checks** — SECURITY DEFINER functions without `search_path`; CREATE privilege on `public` · Status: Missing · Effort: S · Seen in: research on PG depth
- [ ] **More catalog objects in the tree** — Casts, collations, operators, languages, full-text search configs, rules, statistics objects, policies, publications · Status: Missing · Effort: M · Seen in: pgAdmin, psql
- [ ] **Database-level settings** — ALTER DATABASE … SET · Status: Missing · Effort: S · Seen in: research on PG depth
- [ ] **System statistics (not applicable?)** — CPU, memory and disk through the system_stats extension · Status: Missing · Effort: M · Seen in: pgAdmin
- [ ] **Citus table badges (not applicable?)** — Distributed, reference and local markers · Status: Missing · Effort: S · Seen in: MS PG ext
- [ ] **Apache AGE graph view (not applicable?)** — Nodes and edges for Cypher results · Status: Missing · Effort: L · Seen in: MS PG ext

### MySQL/MariaDB-specific

- [ ] **Show warnings automatically** — Run SHOW WARNINGS after statements that produced warnings (truncation, conversions) · Status: Missing · Effort: S · Seen in: mysql CLI, Workbench
- [ ] **Fix `?` inside strings with `:name` parameters** — A `?` in a string literal is currently treated as a placeholder · Status: Partial (README known limit) · Effort: S · Seen in: README (known limit)
- [ ] **`caching_sha2_password` without TLS** — Use RSA public-key retrieval so first logins work without TLS · Status: Partial (explains the problem; README known limit) · Effort: S · Seen in: README (known limit)
- [ ] **MySQL account details** — Auth plugin, password expiry/history/lock, account lock, resource limits, REQUIRE SSL, roles and default roles, SHOW GRANTS, copy user · Status: Missing · Effort: M · Seen in: Workbench, phpMyAdmin, HeidiSQL
- [ ] **Events** — List, create and edit events (AT/EVERY, STARTS/ENDS, ON COMPLETION); event scheduler on/off; Show CREATE for events · Status: Missing · Effort: M · Seen in: HeidiSQL, phpMyAdmin, Adminer, Navicat, DBCode
- [ ] **Partition management** — RANGE/LIST/HASH/KEY, per-partition rows and sizes, ADD/DROP/REORGANIZE/TRUNCATE/EXCHANGE/REBUILD · Status: Missing · Effort: L · Seen in: Workbench, phpMyAdmin
- [ ] **Storage engines and InnoDB status** — SHOW ENGINES, change a table's engine, a parsed SHOW ENGINE INNODB STATUS (last deadlock, buffer pool, transactions) · Status: Missing · Effort: M · Seen in: phpMyAdmin, research on MySQL depth
- [ ] **Histograms** — ANALYZE TABLE … UPDATE/DROP HISTOGRAM · Status: Missing · Effort: S · Seen in: research on MySQL depth
- [ ] **Slow and general log** — Toggle slow_query_log and long_query_time; view the slow log (file or `mysql.slow_log`) and the general log · Status: Missing · Effort: M · Seen in: Workbench, phpMyAdmin
- [ ] **Binary log viewer** — List binlogs, show events, purge; GTID status · Status: Missing · Effort: M · Seen in: phpMyAdmin
- [ ] **Replication controls** — SHOW REPLICA STATUS dashboard, START/STOP REPLICA, skip errors; Galera and group replication status · Status: Missing · Effort: M · Seen in: phpMyAdmin, Workbench
- [ ] **MySQL variable extras** — SET PERSIST / RESET PERSIST, session vs global diff, status counters per second · Status: Missing · Effort: S · Seen in: Workbench, research on MySQL depth
- [ ] **Charsets and collations** — Browser; convert a table or database (CONVERT TO CHARACTER SET); find mixed collations; utf8mb3 → utf8mb4 helper · Status: Missing · Effort: M · Seen in: phpMyAdmin, research on MySQL depth
- [ ] **sys schema reports** — Statement analysis, full table scans, unused and redundant indexes, lock waits, I/O and memory by host or user · Status: Missing · Effort: M · Seen in: Workbench
- [ ] **Performance Schema setup** — Toggle instruments and consumers · Status: Missing · Effort: M · Seen in: Workbench
- [ ] **Better MySQL EXPLAIN** — FORMAT=TREE/JSON, EXPLAIN ANALYZE, optimizer trace, and the rewritten query from SHOW WARNINGS · Status: Partial (plan tree) · Effort: M · Seen in: Workbench, research on MySQL depth
- [ ] **Query profiling** — SHOW PROFILE state durations, plus temp tables, sorts and lock time per query · Status: Missing · Effort: M · Seen in: phpMyAdmin, HeidiSQL, Workbench
- [ ] **Online DDL options** — ALGORITHM (INSTANT/INPLACE/COPY) and LOCK for ALTERs; generate gh-ost or pt-online-schema-change commands · Status: Missing · Effort: M · Seen in: Workbench
- [ ] **Invisible indexes and columns** — Toggle visibility (MySQL 8) · Status: Missing · Effort: S · Seen in: research on MySQL depth
- [ ] **InnoDB lock details in Monitor** — data_locks, lock waits, metadata locks, innodb_trx · Status: Missing · Effort: S · Seen in: research on MySQL depth
- [ ] **Fragmentation** — data_free per table and reclaimable space per schema · Status: Missing · Effort: S · Seen in: phpMyAdmin, research on MySQL depth
- [ ] **FLUSH, SHUTDOWN and RESTART commands** · Status: Missing · Effort: S · Seen in: HeidiSQL, Sequel Ace, research on MySQL depth
- [ ] **MariaDB system-versioned tables** — Browse history with a FOR SYSTEM_TIME helper · Status: Missing · Effort: M · Seen in: research on MySQL depth
- [ ] **MariaDB sequences and SHOW EXPLAIN FOR a thread** · Status: Missing · Effort: S · Seen in: research on MySQL depth
- [ ] **LOAD DATA LOCAL INFILE and SELECT INTO OUTFILE** — Fast import and export, with a security toggle · Status: Missing · Effort: M · Seen in: HeidiSQL, phpMyAdmin, mysql CLI
- [ ] **sql_mode editor** — Checkboxes with explanations, for session and global · Status: Missing · Effort: S · Seen in: research on MySQL depth
- [ ] **Time zone tables check** — Warn when named time zones aren't loaded · Status: Missing · Effort: S · Seen in: research on MySQL depth
- [ ] **Zero-date handling** — Options for `0000-00-00` values · Status: Missing · Effort: S · Seen in: research on MySQL depth
- [ ] **AUTO_INCREMENT** — Show and set the next value · Status: Missing · Effort: S · Seen in: phpMyAdmin, Workbench
- [ ] **Table operations** — Change engine, collation, row format and comment; apply to many tables at once · Status: Missing · Effort: M · Seen in: HeidiSQL, phpMyAdmin
- [ ] **JSON path editor** — Build JSON path expressions for JSON columns · Status: Missing · Effort: M · Seen in: research on MySQL depth
- [ ] **MySQL two-factor login** · Status: Missing · Effort: M · Seen in: DBeaver
- [ ] **MySQL Shell utilities (not applicable?)** — Parallel dump/load, upgrade checker · Status: Missing · Effort: M · Seen in: MySQL Shell
- [ ] **Enterprise features (not applicable?)** — Enterprise Backup, audit log, firewall · Status: Missing · Effort: L · Seen in: Workbench

### SQLite-specific

- [ ] **Manual transactions for SQLite** — Hold edits until Write or Revert · Status: Missing (README known limit) · Effort: M · Seen in: DB4S
- [ ] **Cancel and time out SQLite queries** — Run SQLite in a worker so long statements can be stopped · Status: Missing (README known limit) · Effort: M · Seen in: README (known limit)
- [ ] **Native SQLite driver for large files** — Use a native driver (for example `node:sqlite` or better-sqlite3) instead of loading the whole file into memory with sql.js · Status: Missing (README known limit) · Effort: L · Seen in: DB4S, Beekeeper, TablePlus
- [ ] **ATTACH databases** — Attach another file under an alias, show it in the tree, query across both; DETACH · Status: Missing · Effort: M · Seen in: DB4S
- [ ] **Pragma editor** — Form for journal_mode, synchronous, foreign_keys, page_size, cache_size, auto_vacuum, user_version, busy_timeout and more; read-only info (encoding, page_count, freelist) · Status: Missing · Effort: M · Seen in: DB4S
- [ ] **VACUUM tools** — VACUUM, VACUUM INTO a new file, incremental vacuum; show reclaimable space · Status: Missing · Effort: S · Seen in: DB4S
- [ ] **Integrity checks** — integrity_check, quick_check and foreign_key_check, with jump to the bad rows · Status: Missing · Effort: S · Seen in: DB4S
- [ ] **Recover a corrupt database** — The `.recover` salvage · Status: Missing · Effort: M · Seen in: sqlite3 CLI
- [ ] **Full-text search tables** — Hide FTS shadow tables, a wizard to create FTS5 tables (tokenizer, external content, triggers), MATCH search with highlight and ranking · Status: Missing · Effort: M · Seen in: research on SQLite depth
- [ ] **JSONB cells** — Show SQLite JSONB (binary) values as JSON · Status: Missing · Effort: S · Seen in: research on SQLite depth
- [ ] **WAL management** — Show the journal mode and WAL size; switch modes; checkpoint; warn about `-wal`/`-shm` files when copying · Status: Missing · Effort: S · Seen in: research on SQLite depth
- [ ] **Automatic table rebuild** — Do the 12-step rebuild for ALTERs that SQLite can't do in place (change type, drop constraint, reorder) · Status: Missing · Effort: L · Seen in: DB4S, DBCode
- [ ] **STRICT, WITHOUT ROWID and rowid** — Show these table options, a rowid column toggle, and a sqlite_sequence editor · Status: Missing · Effort: S · Seen in: DB4S
- [ ] **Storage class per cell** — Show `typeof()` per value and warn about columns that mix types · Status: Missing · Effort: S · Seen in: research on SQLite depth
- [ ] **Load extensions** — Load `.so`/`.dylib`/`.dll` extensions with a trust prompt; bundled math, regexp and UUID functions · Status: Missing · Effort: M · Seen in: DB4S, Beekeeper
- [ ] **SpatiaLite** · Status: Missing · Effort: L · Seen in: research on SQLite depth
- [ ] **SQLCipher encrypted databases** — Open with a key, change the key, cipher settings · Status: Missing · Effort: L · Seen in: DB4S, HeidiSQL
- [ ] **SQLite analysis** — ANALYZE, PRAGMA optimize, sqlite_stat1 view, space used per table and index (dbstat), index suggestions (`.expert`) · Status: Missing · Effort: M · Seen in: sqlite3 CLI, DB4S
- [ ] **EXPLAIN QUERY PLAN tree for SQLite** — Same plan tree as PG/MySQL, built from EXPLAIN QUERY PLAN · Status: Missing · Effort: S · Seen in: DB4S, sqlite3 CLI
- [ ] **Online backup** — Back up a file that is in use through the backup API or VACUUM INTO · Status: Partial (copies the file) · Effort: S · Seen in: sqlite3 CLI, DB4S
- [ ] **New database file** — Create an empty SQLite file from the UI · Status: Missing · Effort: S · Seen in: DB4S
- [ ] **In-memory database** — A scratch `:memory:` database · Status: Missing · Effort: S · Seen in: DB4S
- [ ] **Open read-only or immutable** — Per open, not only as a connection setting · Status: Missing · Effort: S · Seen in: DB4S
- [ ] **Busy timeout** — A setting, and a clear message when the file is locked · Status: Missing · Effort: S · Seen in: research on SQLite depth
- [ ] **Temp schema** — Show temp tables and triggers · Status: Missing · Effort: S · Seen in: research on SQLite depth
- [ ] **Collation choice in designers** — NOCASE, RTRIM, BINARY · Status: Missing · Effort: S · Seen in: research on SQLite depth
- [ ] **Text encoding per column** — Show text stored in another encoding · Status: Missing · Effort: S · Seen in: DB4S
- [ ] **libSQL / Turso and Cloudflare D1** — See "More databases" · Status: Missing · Effort: M · Seen in: TablePlus, Beekeeper, DbGate

### Visualization & charts

- [ ] **More chart types** — Stacked bar/area, histogram, bubble, donut, step, timeline, KPI/scoreboard tile · Status: Partial (bar, line, area, pie, scatter) · Effort: M · Seen in: TablePlus, DataGrip, pgAdmin, phpMyAdmin, DBCode, Navicat, DB4S
- [ ] **Several series** — Several Y columns, or a series column; sort and group modifiers · Status: Missing · Effort: S · Seen in: DataGrip, DB4S
- [ ] **Export charts** — Save as PNG or SVG; copy to the clipboard · Status: Missing · Effort: S · Seen in: TablePlus, DataGrip, pgAdmin, phpMyAdmin, DB4S, DbGate
- [ ] **Zoom, pan and legend toggles** · Status: Missing · Effort: S · Seen in: pgAdmin, DB4S, DataGrip
- [ ] **Date/time axis** — Detect dates and scale the axis by time · Status: Missing · Effort: S · Seen in: DB4S
- [ ] **Chart titles and axis labels** · Status: Missing · Effort: S · Seen in: phpMyAdmin, DBCode
- [ ] **Link chart and grid** — Select points and see the rows highlighted, and the other way round · Status: Missing · Effort: S · Seen in: DB4S
- [ ] **Keep chart settings** — Remember the chart for a saved query and across refreshes · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Chart spec in SQL comments** — A comment such as `-- chart: line x=day y=total` sets the chart · Status: Missing · Effort: S · Seen in: TablePlus
- [ ] **Dashboards** — Several saved charts and tiles in one panel, with shared parameters, auto-refresh and cross-filtering · Status: Missing · Effort: L · Seen in: TablePlus, Navicat, DBeaver
- [ ] **Map view** — Plot PostGIS/MySQL spatial/SpatiaLite geometries or lat/long columns on a map (offline vector or optional online tiles) · Status: Missing · Effort: L · Seen in: pgAdmin, Workbench, phpMyAdmin, DBeaver, DataGrip, DbGate, TablePlus, DBCode
- [ ] **Explore mode** — Automatic dimensions and measures with stats cards, top-N, pivot charts and FK drill-down · Status: Missing · Effort: L · Seen in: DBCode

### Notebooks & scripting/automation

- [ ] **SQL notebooks** — VS Code notebooks with SQL and Markdown cells, a connection per notebook or per cell, results saved in the file, run all / run above / run below · Status: Missing · Effort: L · Seen in: DBCode, MSSQL ext, MySQL Shell, Database Client
- [ ] **Python and JavaScript cells** — Pass SQL results to Python (pandas) or JS cells · Status: Missing · Effort: L · Seen in: DBCode, MySQL Shell
- [ ] **Export notebooks** — As Markdown, HTML or PDF · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Generate code that runs a query** — Turn a query into TS/JS, Python, PHP or Go code · Status: Missing · Effort: M · Seen in: Workbench, phpMyAdmin, DBeaver
- [ ] **Repeatable run configurations** — Save "run this script against these connections" and re-run it · Status: Missing · Effort: S · Seen in: DataGrip
- [ ] **Chained tasks** — Run several saved tasks in order (backup, then export, then compare) · Status: Missing · Effort: M · Seen in: DBeaver
- [ ] **Scheduled tasks (not applicable?)** — Run backups, exports or scripts on a schedule through the OS scheduler · Status: Missing · Effort: L · Seen in: DBeaver, Navicat, TablePlus
- [ ] **Command-line tool** — `datastudio query|export|introspect` using saved connections, with table, JSON, CSV or Markdown output · Status: Missing · Effort: L · Seen in: DBCode, DBeaver, DataGrip, DB4S
- [ ] **Extension API** — Let other extensions add connections, reveal objects and run queries · Status: Missing · Effort: M · Seen in: DBCode
- [ ] **Plugins (not applicable?)** — User scripts that add exporters, aggregators or cell renderers · Status: Missing · Effort: L · Seen in: TablePlus, Beekeeper, Sequel Ace, DbGate, DataGrip
- [ ] **Schema as code (not applicable?)** — Keep the database model in YAML/SQL files and deploy them from CI · Status: Missing · Effort: L · Seen in: DbGate
- [ ] **Database unit tests (not applicable?)** — Run pgTAP tests and show results in VS Code's test explorer · Status: Missing · Effort: L · Seen in: DataGrip (utPLSQL/tSQLt analog)

### Settings/customization & accessibility

- [ ] **Configurable confirmations** — Turn each prompt on or off (production writes, missing WHERE, discard edits, close with transaction…) · Status: Missing · Effort: S · Seen in: DBeaver, pgAdmin
- [ ] **Per-connection setting overrides** — Page size, row limit, timeout and history per connection · Status: Missing · Effort: S · Seen in: SQLTools, DBeaver
- [ ] **Theme colours** — Contribute themeable colours for statement highlight, environment colours, NULL and changed cells · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Translations** — Localise the UI with vscode-l10n · Status: Missing · Effort: M · Seen in: HeidiSQL, DbGate, pgAdmin, phpMyAdmin, Database Client, Sequel Ace
- [ ] **Accessibility** — Screen-reader labels and keyboard-only use of the grid and forms; check high-contrast themes · Status: Missing · Effort: M · Seen in: DBeaver, pgAdmin, Database Client
- [ ] **Reset layout and state** — A command that resets remembered column widths, filters and panel layouts · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **Default table tab** — Open tables on Data or Structure by default · Status: Missing · Effort: S · Seen in: DBeaver, TablePlus
- [ ] **History limits** — Maximum stored query length; exclude statements that match a pattern (for example passwords) · Status: Missing · Effort: S · Seen in: Workbench
- [ ] **Hide unused features** — Settings to hide commands or menus (ERD, Monitor, Backup) · Status: Missing · Effort: S · Seen in: Beekeeper
- [ ] **First day of the week in date pickers** · Status: Missing · Effort: S · Seen in: phpMyAdmin
- [ ] **Settings page (not applicable?)** — A searchable settings webview; VS Code's Settings UI mostly covers this · Status: Missing · Effort: S · Seen in: pgAdmin

### VS Code integration

- [ ] **Edit a cell in a VS Code editor** — Open a long text or JSON value in a normal editor tab and write it back on save · Status: Missing · Effort: M · Seen in: Database Client
- [ ] **Open results as a document** — Open a result as a CSV or JSON file in an editor tab · Status: Missing · Effort: S · Seen in: SQLTools
- [ ] **Database terminal** — Open psql, mysql or sqlite3 in the integrated terminal with credentials passed safely (environment or option file) · Status: Missing · Effort: S · Seen in: pgAdmin, MS PG ext, Database Client, HeidiSQL
- [ ] **Run a file with psql/mysql** — Run a `.sql` file through the native client in a terminal · Status: Missing · Effort: S · Seen in: MS PG ext, DBeaver
- [ ] **Remote and container support** — Test and document Remote-SSH, WSL, Dev Containers and Codespaces (where the extension runs, how it reaches the database, `host.docker.internal`) · Status: Missing · Effort: M · Seen in: DBCode, Database Client
- [ ] **Deep links** — A `vscode://…/connect?url=` URI handler to open a connection or table from a browser, README or terminal · Status: Missing · Effort: S · Seen in: Navicat, Postico, TablePlus
- [ ] **Restore panels after reload** — Re-open table and result tabs after a window reload or restart · Status: Missing · Effort: M · Seen in: Database Client, HeidiSQL, TablePlus
- [ ] **Connection badge on SQL files** — Show the bound connection's name or colour on files in the Explorer · Status: Missing · Effort: S · Seen in: DataGrip
- [ ] **Diagnostics in the Problems panel** — Report query errors and lint results through VS Code diagnostics · Status: Missing · Effort: S · Seen in: DBCode, Database Client
- [ ] **Result placement** — Open results beside, below or in a chosen editor group; reuse one results tab per connection · Status: Missing · Effort: S · Seen in: SQLTools, Database Client, MySQL Shell, DBeaver
- [ ] **Workspace session restore** — Remember a project's open tables, filters, column widths and SQL tabs, like a DB4S project file · Status: Missing · Effort: M · Seen in: DB4S, TablePlus, HeidiSQL

### Keyboard shortcuts & small UX niceties

- [ ] **Shortcut reference** — A "Keyboard Shortcuts" help page listing every Data Studio key · Status: Missing · Effort: S · Seen in: Beekeeper, DBCode, MSSQL ext
- [ ] **Rebindable grid commands** — Register grid actions as VS Code commands with `when` clauses so users can rebind them · Status: Missing · Effort: M · Seen in: DBCode, MSSQL ext, pgAdmin
- [ ] **Select row / select column keys** — Shift+Space and Ctrl+Space · Status: Missing · Effort: S · Seen in: DBCode, MSSQL ext, DataGrip, DB4S
- [ ] **Save changes with Cmd/Ctrl+S in table tabs** · Status: Missing · Effort: S · Seen in: DBCode, Postico, DB4S
- [ ] **Refresh with Cmd/Ctrl+R** — Reload the view; a separate key reloads everything · Status: Missing · Effort: S · Seen in: DBCode, Sequel Ace, Postico, TablePlus
- [ ] **Row action keys** — Add row (Ctrl+N), duplicate (Cmd+D), delete (Ctrl+Backspace) · Status: Missing · Effort: S · Seen in: DBCode, Sequel Ace, Postico, DataGrip
- [ ] **Focus the filter or WHERE box** — Ctrl+Shift+F / Cmd+F · Status: Missing · Effort: S · Seen in: DBCode, TablePlus
- [ ] **Transpose shortcut** — Ctrl+T · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Vim-style grid movement** — H/J/K/L · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Grid editing keys** — Tab/Shift+Tab and arrows move edit focus; Ctrl+Left/Right to row start/end; Shift+arrows extend the selection · Status: Missing · Effort: S · Seen in: Postico, MSSQL ext
- [ ] **Switch focus between editor and results** · Status: Missing · Effort: S · Seen in: Beekeeper, DBeaver
- [ ] **Maximize or toggle the results panel** · Status: Missing · Effort: S · Seen in: DBeaver, MSSQL ext, Workbench, MS PG ext
- [ ] **Cancel query key** — Cmd+. or Esc in the results tab · Status: Missing · Effort: S · Seen in: Postico, pgAdmin
- [ ] **Focus the Data Studio tree** — A key to jump to the Connections view · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **Chord shortcuts (not applicable?)** — Ctrl+E then a letter for execute, format, describe, history · Status: Missing · Effort: S · Seen in: SQLTools
- [ ] **Run all statements key** — Shift+Cmd+Enter runs the whole file; Cmd+Enter the current statement · Status: Missing · Effort: S · Seen in: Sequel Ace, Postico, Workbench, DataGrip, MS PG ext
- [ ] **Previous/next table keys** — Ctrl+PgUp/PgDn between table tabs of a connection · Status: Missing · Effort: S · Seen in: DB4S
- [ ] **Safer delete confirmation** — Delete prompts don't accept a bare Return; require Cmd+Backspace or a click · Status: Missing · Effort: S · Seen in: Postico
- [ ] **Commit and rollback keys** · Status: Missing · Effort: S · Seen in: Beekeeper, pgAdmin
- [ ] **Explain keys** — F7 / Shift+F7 style keys for Explain and Explain Analyze · Status: Missing · Effort: S · Seen in: pgAdmin, MSSQL ext
- [ ] **Warn about unsaved table edits on close** — Ask before closing a table tab with pending edits · Status: Missing · Effort: S · Seen in: phpMyAdmin, pgAdmin
- [ ] **"Show all rows" warning** — Warn before loading every row of a big table · Status: Missing · Effort: S · Seen in: phpMyAdmin
- [ ] **Close all tabs of a connection; reopen the last closed table** · Status: Missing · Effort: S · Seen in: TablePlus, Beekeeper
- [ ] **Print (not applicable?)** — Print a result or structure view · Status: Missing · Effort: S · Seen in: Sequel Ace, phpMyAdmin

### Packaging/onboarding/docs

- [ ] **Getting Started walkthrough** — VS Code walkthrough: add a connection, run a query, edit a row, try the sample database · Status: Missing · Effort: S · Seen in: MS PG ext
- [ ] **Documentation site** — A page per feature with GIFs and a settings reference · Status: Missing · Effort: M · Seen in: DBCode, Beekeeper, DBeaver
- [ ] **Open VSX publishing** — Publish to Open VSX and test in Cursor, Windsurf, VSCodium and Positron · Status: Missing · Effort: S · Seen in: DBCode, Database Client
- [ ] **What's new notice** — Show release highlights after an update (can be turned off) · Status: Missing · Effort: S · Seen in: TablePlus
- [ ] **Report an issue with diagnostics** — Command that pre-fills a GitHub issue with versions and a redacted log · Status: Missing · Effort: S · Seen in: Postico
- [ ] **Pre-release channel** — Publish pre-release versions through the Marketplace · Status: Missing · Effort: S · Seen in: TablePlus, Postico
- [ ] **Security documentation** — Document network egress, an SBOM, and what is stored where · Status: Partial (SECURITY.md) · Effort: S · Seen in: DBCode
- [ ] **Run in the browser (not applicable?)** — A web build for vscode.dev, SQLite only (sql.js already runs in browsers) · Status: Missing · Effort: L · Seen in: DbGate Lite

### More databases

Each engine needs a new adapter unless marked "compatible". "Compatible" engines mostly work through the existing PostgreSQL or MySQL adapter and need testing plus small dialect fixes. Engines marked Cloud need a vendor service.

- [ ] **CockroachDB (compatible)** — Postgres protocol; catalog differences · Status: Missing · Effort: M · Seen in: Beekeeper, DbGate, Postico, Adminer
- [ ] **Amazon Redshift (compatible, Cloud)** — Postgres protocol, older dialect · Status: Missing · Effort: M · Seen in: Beekeeper, HeidiSQL, Postico, DbGate
- [ ] **YugabyteDB, Greenplum, Neon, Supabase, Timescale, Citus (compatible)** — Postgres-compatible; test and add host presets · Status: Missing · Effort: M · Seen in: Postico, Beekeeper, DBCode
- [ ] **TiDB, PolarDB, OceanBase, ProxySQL Admin (compatible)** — MySQL protocol · Status: Missing · Effort: M · Seen in: Beekeeper, Navicat, HeidiSQL
- [ ] **libSQL / Turso** — SQLite dialect over HTTP/WebSocket · Status: Missing · Effort: M · Seen in: TablePlus, Beekeeper, DbGate
- [ ] **Cloudflare D1 (Cloud)** — SQLite dialect through Cloudflare's API · Status: Missing · Effort: M · Seen in: TablePlus
- [ ] **DuckDB** — Native bindings; also useful for files and cross-database queries · Status: Missing · Effort: L · Seen in: TablePlus, Beekeeper, DbGate, DBCode
- [ ] **Microsoft SQL Server** — New dialect, tedious driver, T-SQL batches (`GO`) · Status: Missing · Effort: XL · Seen in: Beekeeper, HeidiSQL, DbGate, Navicat, DBeaver, DataGrip, MSSQL ext
- [ ] **Oracle** — oracledb driver, PL/SQL, packages, synonyms, DBMS_OUTPUT, PL/SQL debugger · Status: Missing · Effort: XL · Seen in: Beekeeper, DbGate, Navicat, DBeaver, DataGrip, HeidiSQL
- [ ] **ClickHouse** · Status: Missing · Effort: L · Seen in: TablePlus, Beekeeper, HeidiSQL, DbGate
- [ ] **Firebird / InterBase** · Status: Missing · Effort: L · Seen in: Beekeeper, HeidiSQL, DbGate
- [ ] **Snowflake (Cloud)** · Status: Missing · Effort: L · Seen in: TablePlus, Beekeeper, HeidiSQL, Navicat
- [ ] **Google BigQuery (Cloud)** · Status: Missing · Effort: L · Seen in: TablePlus, Beekeeper
- [ ] **Trino / Presto, Vertica, SQL Anywhere** · Status: Missing · Effort: L · Seen in: Beekeeper, Postico
- [ ] **MongoDB** — Document model; JSON shell; aggregation builder · Status: Missing · Effort: XL · Seen in: TablePlus, Beekeeper, DbGate, Navicat, DBeaver, DataGrip
- [ ] **Redis / Garnet** — Key tree, value editors, pub/sub · Status: Missing · Effort: L · Seen in: TablePlus, Beekeeper, DbGate, Navicat
- [ ] **Cassandra / ScyllaDB** · Status: Missing · Effort: L · Seen in: Beekeeper, DbGate, DBeaver
- [ ] **DynamoDB, Firestore, Cosmos DB (Cloud)** · Status: Missing · Effort: XL · Seen in: Beekeeper, DbGate, DBeaver
- [ ] **SurrealDB, Neo4j, Elasticsearch, Couchbase** · Status: Missing · Effort: XL · Seen in: Beekeeper, Database Client, DataGrip
- [ ] **ODBC / generic JDBC-style drivers (not applicable?)** · Status: Missing · Effort: XL · Seen in: DBeaver, HeidiSQL, Navicat
- [ ] **Files as databases** — CSV, Parquet, Excel, Access · Status: Missing · Effort: L · Seen in: DBeaver, DBCode, Navicat
- [ ] **REST / GraphQL / OData APIs and SaaS sources (not applicable?)** — Stripe, Salesforce, PostHog · Status: Missing · Effort: XL · Seen in: DbGate, DBCode
- [ ] **Queues and other services (not applicable?)** — Kafka, RabbitMQ, S3, FTP, SSH terminals · Status: Missing · Effort: XL · Seen in: Database Client
- [ ] **SQL Server-only tools (not applicable?)** — Query Store, Extended Events profiler, DACPAC, SQLCMD · Status: Missing · Effort: XL · Seen in: MSSQL ext

### AI (flagged: you said no AI for now)

- [ ] **[AI] Natural language to SQL** — Generate SQL from a prompt using the schema as context; insert, replace or run with confirmation · Status: Missing · Effort: L · Seen in: Beekeeper, TablePlus, DbGate, Navicat, DBeaver, DataGrip, pgAdmin, Adminer plugins, DBCode
- [ ] **[AI] Chat panel with database context** — Several conversations, `@table` mentions, run SQL from the chat · Status: Missing · Effort: L · Seen in: DBeaver, DataGrip, Navicat, TablePlus, DbGate
- [ ] **[AI] Inline SQL completion (ghost text)** — Including `-- comment` to SQL · Status: Missing · Effort: M · Seen in: DBeaver, DBCode, DataGrip
- [ ] **[AI] Explain a query** · Status: Missing · Effort: S · Seen in: DBeaver, Navicat, MSSQL ext
- [ ] **[AI] Fix an error** — Quick fix on the error marker that explains and corrects the SQL · Status: Missing · Effort: M · Seen in: DBeaver, DbGate, DataGrip, Navicat
- [ ] **[AI] Optimise a query or plan** — Plan bottlenecks and index suggestions · Status: Missing · Effort: M · Seen in: Navicat, DBeaver, pgAdmin, MS PG ext, DBCode
- [ ] **[AI] Design tables from a prompt** — With a diff before applying · Status: Missing · Effort: L · Seen in: Navicat, MSSQL ext
- [ ] **[AI] Fill or describe data** — Generate, categorise or clean column values; write table and column comments · Status: Missing · Effort: L · Seen in: Navicat, DBeaver
- [ ] **[AI] Generate test data** · Status: Missing · Effort: M · Seen in: MSSQL ext
- [ ] **[AI] MCP server** — Expose saved connections to agents (Claude Code, Cursor, Copilot): list schemas, run read-only queries; read-only by default with per-connection permissions · Status: Missing · Effort: L · Seen in: TablePlus, Sequel Ace, DBeaver, DataGrip, DBCode, DbGate
- [ ] **[AI] Copilot tools and chat participant** — `@datastudio` in Copilot Chat plus language-model tools for schema and queries · Status: Missing · Effort: M · Seen in: MS PG ext, MSSQL ext, DBCode
- [ ] **[AI] Separate permissions for AI** — Agents get blocked/read-only/read-write per connection, with consent prompts · Status: Missing · Effort: M · Seen in: DBCode, DataGrip
- [ ] **[AI] Mask data before sending** — Detect emails, card numbers and secrets; column rules · Status: Missing · Effort: M · Seen in: DBCode
- [ ] **[AI] Bring your own model** — Ollama or any OpenAI-compatible endpoint, plus hosted providers · Status: Missing · Effort: M · Seen in: TablePlus, DBeaver, DBCode, Beekeeper
- [ ] **[AI] Ask the grid** — Filter, group, pivot or chart a result by prompt · Status: Missing · Effort: L · Seen in: DBCode
- [ ] **[AI] Health and performance reports** · Status: Missing · Effort: M · Seen in: pgAdmin
- [ ] **[AI] Create a connection from a description** · Status: Missing · Effort: S · Seen in: DBeaver
- [ ] **[AI] Write notebooks** · Status: Missing · Effort: M · Seen in: MSSQL ext
- [ ] **[AI] Compare answers from several models** · Status: Missing · Effort: M · Seen in: Navicat
- [ ] **[AI] ORM scaffolding and migration** · Status: Missing · Effort: L · Seen in: MSSQL ext
- [ ] **[AI] Mark agent queries in history** — Record whether a person or an agent ran each query · Status: Missing · Effort: S · Seen in: DBCode
- [ ] **[AI] Theme assistant** · Status: Missing · Effort: S · Seen in: DbGate

### Cloud/collaboration (flagged: you said no cloud for now)

- [ ] **[Cloud] Sync connections and queries across machines** — Through a vendor cloud, or a Dropbox/iCloud folder · Status: Missing · Effort: L · Seen in: TablePlus, Beekeeper, Postico, Navicat, DbGate, Database Client
- [ ] **[Cloud] Settings Sync for connections** — Sync the connection list through VS Code Settings Sync, without passwords or with a passphrase · Status: Missing · Effort: M · Seen in: DBCode
- [ ] **[Cloud] Team workspaces** — Shared connections, queries and folders with permissions · Status: Missing · Effort: XL · Seen in: Beekeeper, Navicat, DBeaver, DbGate
- [ ] **[Cloud] Encrypted history sync** · Status: Missing · Effort: L · Seen in: DBCode
- [ ] **[Cloud] Share results by link** — Encrypted, with a passphrase and expiry · Status: Missing · Effort: L · Seen in: DBCode
- [ ] **[Cloud] Cloud provider discovery** — Browse AWS, Azure, GCP, Neon, Supabase, Aiven or Turso accounts and add databases in one click · Status: Missing · Effort: L · Seen in: DBCode, DBeaver, DataGrip, MS PG ext
- [ ] **[Cloud] IAM and SSO login** — AWS RDS IAM tokens (SSO profiles, auto-refresh), Azure Entra ID, Google Cloud IAM, Okta/SAML, Snowflake key pair · Status: Missing · Effort: L · Seen in: TablePlus, Beekeeper, DbGate, DBCode, MS PG ext, DataGrip, DBeaver
- [ ] **[Cloud] Cloud secret managers** — AWS Secrets Manager, Azure Key Vault, GCP Secret Manager · Status: Missing · Effort: M · Seen in: DBeaver, DBCode
- [ ] **[Cloud] Cloud storage** — Import from and export to S3, GCS or Azure Blob · Status: Missing · Effort: M · Seen in: DBeaver, DataGrip
- [ ] **[Cloud] Send exports by email or Slack** · Status: Missing · Effort: M · Seen in: DBeaver
- [ ] **[Cloud] Share plans to explain.depesz.com / explain.dalibo.com / mariadb.org** · Status: Missing · Effort: S · Seen in: research on PG depth, phpMyAdmin
- [ ] **[Cloud] Online map tiles** — For the map view · Status: Missing · Effort: S · Seen in: pgAdmin, Workbench, DBCode
- [ ] **[Cloud] Managed database controls** — Start, stop and restart instances; firewall, backups and metrics through Azure or AWS · Status: Missing · Effort: XL · Seen in: MS PG ext, pgAdmin
- [ ] **[Cloud] Deploy wizards** — Create cloud instances, migrate local to cloud (HeatWave and similar) · Status: Missing · Effort: XL · Seen in: pgAdmin, Workbench, MSSQL ext
- [ ] **[Cloud] Web/server mode** — Multi-user hosted version · Status: Missing · Effort: XL · Seen in: pgAdmin, DbGate
- [ ] **[Cloud] Shared script library** — A public knowledge base of scripts and charts · Status: Missing · Effort: L · Seen in: DbGate
- [ ] **[Cloud] Publish to BI tools** — Tableau data sources · Status: Missing · Effort: L · Seen in: DBeaver
- [ ] **[Cloud] Real-time collaboration** — Shared editing, all-users history · Status: Missing · Effort: XL · Seen in: DBeaver
- [ ] **[Cloud] Templates synced to an account** · Status: Missing · Effort: M · Seen in: DataGrip
- [ ] **[Cloud] Hosted database sharing (DBHub-style)** · Status: Missing · Effort: XL · Seen in: DB4S

---

## Appendix: Already done

These ship today (from the README) and are listed so you can see the coverage:

- **Engines and connection form:** PostgreSQL, MySQL/MariaDB and SQLite, with every field checked as you type and checked again on the host.
- **Test connection:** shows the server version and connect time.
- **Passwords:** stored in the OS keychain (SecretStorage); no account, no telemetry.
- **SSH tunnel:** password or key with passphrase, host-key fingerprint confirmation, listens on 127.0.0.1 only.
- **TLS:** verified by default, per-connection opt-out.
- **Automatic reconnect** after a dropped connection.
- **Connection URLs:** paste one into the form, or Add Connection from URL.
- **Find Connections in Workspace:** `.env`, docker-compose, Rails and Spring.
- **SSH hosts** from `~/.ssh/config` suggested in the form.
- **Connection folders:** Move to Folder, Rename Folder.
- **Export/Import Connections** as JSON, without passwords.
- **Environment labels** (Dev/Staging/Prod) coloured in the tree, status bar and table header.
- **Production safeguards:** confirm writes on Production, and always ask before UPDATE/DELETE without WHERE.
- **Read-only connections**, enforced in the editor and the grid, and server-side for PG/MySQL.
- **Connections tree:** databases, schemas and folders with counts; tables, views, materialized and foreign tables, functions, sequences and types.
- **Table detail in the tree:** columns with type, PK, FK, NOT NULL and default; indexes, FKs, constraints and triggers; Show Definition.
- **New Query** from any node or with `Cmd/Ctrl+Alt+N`; Select Top 100 Rows.
- **Per-file connection and database**, shown and switched in the status bar.
- **Running statements:** Run CodeLens per statement, `Cmd/Ctrl+Enter` for the selection or current statement, Run File button.
- **Autocomplete:** tables after FROM/JOIN/UPDATE/INTO, columns, `alias.` and `schema.` members.
- **Format SQL** in the connection's dialect, with keyword case and indent settings.
- **`:name` query parameters**, with the last value remembered and `NULL` support.
- **Run SQL Script / Run SQL Scripts in Folder:** progress, Stop, continue on error, one transaction.
- **Explain / Explain Analyze:** plan tree, hot step, misestimates, raw plan; DML is rolled back.
- **Results grid:** virtualized, one tab per statement, elapsed time and Cancel.
- **Streaming with a row cap** (`maxQueryRows`), server-side stop and query timeout.
- **JSON cells:** coloured values, collapsible viewer and a checked JSON editor.
- **Charts:** bar, line, area, pie and scatter from a result.
- **Auto-refresh** of results and tables every 5–60 s, paused while you edit.
- **Row inspector:** form view, copy as JSON or INSERT, Referenced by, Transpose.
- **Table editor:** paging, sort, typed cell editors (enum/SET select, date pickers, boolean, JSON, UUID generator).
- **Add/edit row drawer** with required fields checked; delete rows.
- **Reviewed SQL** applied in one transaction, with concurrent-change detection and rollback.
- **Table filters:** search all columns, 15 column operators, free-form WHERE, saved filters per table, Clear.
- **Foreign keys:** underlined cells, and → opens the referenced row.
- **Export:** CSV (formula-safe), JSON and Excel from results or tables, following the filters.
- **Import:** CSV, TSV, JSON and Excel with preview, mapping, type warnings, transaction, skip/stop and Cancel.
- **Compare Data** across connections, with Generate Sync Script for review.
- **ER diagram:** auto layout, search, focus on neighbours, minimap, open on double-click, SVG export.
- **Show CREATE** for tables, views, indexes, constraints, triggers, sequences, types and functions; Edit Definition (CREATE OR REPLACE).
- **Monitor:** sessions, running queries, locks and blocking chains, server details, cancel/kill (refused on read-only).
- **Backup/Restore:** pg_dump/pg_restore/psql, mysqldump/mysql, SQLite file copy; passwords never on the command line.
- **Query history** (per machine, can be turned off or limited) and **saved queries**: run, open, save, rename, delete, search.
- **Manual transactions:** Auto-commit / Manual / Transaction open · N in the status bar, Commit/Roll Back, separate session per editor (PG/MySQL).
- **Logs:** Output channel with connects and timings; SQL text only at Trace level; secrets never logged.
- **SQLite:** reloads when the file changes outside Data Studio instead of overwriting it.

---

## Count summary

| Section | Items | S | M | L | XL |
|---|---:|---:|---:|---:|---:|
| Connections & security | 76 | 46 | 26 | 4 | 0 |
| Explorer / navigation | 44 | 29 | 15 | 0 | 0 |
| SQL editor & coding assistance | 51 | 31 | 15 | 5 | 0 |
| Running queries & results | 46 | 35 | 10 | 1 | 0 |
| Results grid display | 45 | 31 | 14 | 0 | 0 |
| Data editing | 29 | 14 | 13 | 1 | 1 |
| Copy/paste & clipboard | 19 | 18 | 1 | 0 | 0 |
| Filtering & search | 17 | 14 | 3 | 0 | 0 |
| Schema design & DDL | 34 | 11 | 17 | 4 | 2 |
| ER diagrams | 15 | 9 | 5 | 0 | 1 |
| Import/export & data transfer | 30 | 17 | 11 | 2 | 0 |
| Data tools (compare, generate, mask, sync) | 8 | 0 | 3 | 4 | 1 |
| Admin & monitoring | 23 | 9 | 11 | 2 | 1 |
| PostgreSQL-specific | 41 | 14 | 22 | 4 | 1 |
| MySQL/MariaDB-specific | 34 | 14 | 18 | 2 | 0 |
| SQLite-specific | 28 | 15 | 9 | 4 | 0 |
| Visualization & charts | 12 | 8 | 1 | 3 | 0 |
| Notebooks & scripting/automation | 12 | 2 | 3 | 7 | 0 |
| Settings/customization & accessibility | 11 | 9 | 2 | 0 | 0 |
| VS Code integration | 11 | 7 | 4 | 0 | 0 |
| Keyboard shortcuts & small UX niceties | 24 | 23 | 1 | 0 | 0 |
| Packaging/onboarding/docs | 8 | 6 | 1 | 1 | 0 |
| More databases | 24 | 0 | 6 | 9 | 9 |
| AI (flagged: you said no AI for now) | 22 | 4 | 11 | 7 | 0 |
| Cloud/collaboration (flagged: you said no cloud for now) | 20 | 2 | 5 | 7 | 6 |
| **Total** | **684** | **368** | **227** | **67** | **22** |

**Totals:**

- **684 backlog items:** 624 Missing and 60 Partial.
- **Excluding the AI (22) and Cloud (20) sections:** 642 items, of which 362 are S, 211 are M, 53 are L and 16 are XL.
- **(not applicable?):** 33 items carry this flag.
- **Already done appendix:** 46 lines.
- **Effort guide:** S = under a day, M = 1–3 days, L = about a week, XL = more than that.
