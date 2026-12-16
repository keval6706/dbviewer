<p align="center"><img src="media/icon.png" width="128" height="128" alt="Data Studio icon"></p>

# Data Studio

Browse, query and edit **PostgreSQL**, **MySQL/MariaDB**, **SQLite** and **DuckDB** databases, and run SQL on **Parquet, CSV and JSON files**, without leaving VS Code.

Free and open source under the [MIT license](LICENSE). Website: <https://kevalgangani.github.io/dbviewer/>. No account, no telemetry: Data Studio connects straight from
your machine to your databases and keeps passwords in your operating system's keychain.
The only thing it downloads is the DuckDB engine, used for DuckDB databases, Parquet files and SQL on CSV and JSON files: from the npm registry, the first time you need it, and only after you agree. DuckDB extensions are downloaded only if you run `INSTALL` yourself.

## Features

- **Connections sidebar**: every database on a PostgreSQL server (each opens on demand), then schemas, then folders with counts: Tables, Views, Materialized Views, Foreign Tables, Functions, Sequences and Types (enums with their values, domains, composite and range types). Each table expands into Columns (type, PK, FK target, NOT NULL, default), Indexes, Foreign Keys, Constraints and Triggers; right-click an index, constraint or trigger and choose **Show Definition** to see its SQL. MySQL lists its databases, routines, indexes, foreign keys, CHECK constraints and triggers; SQLite its tables, views, indexes, foreign keys and triggers; DuckDB its schemas, tables, views, indexes, constraints, macros, sequences and types.
- **Query editor**: **New Query** (the file icon in the Connections title bar, the icon on any connection, database, schema or table, the **Query** button in a table tab, or `Cmd/Ctrl+Alt+N`) opens a SQL editor bound to that connection and database. On a table it starts with `SELECT * … LIMIT 100`; **Select Top 100 Rows** runs it straight away. The status bar shows, and switches, the connection and database of the current editor.
- **SQL editor**: a **Run** link above every statement, `Cmd/Ctrl+Enter` to run the selection or the statement under the cursor, and a Run button in the editor title bar for the whole file. Each SQL file remembers its connection, shown in the status bar (click it to switch).
- **JSON**: JSON values are syntax-colored in the grid. Double-click one (or its `{ }` button) to open Mantine's JSON viewer, which is collapsible, with types, sizes, line numbers and copy. Editable tables add an Edit tab that checks the JSON.
- **Results grid**: virtualized, so large results stay fast. Multi-statement scripts get one tab per statement. A running query shows its elapsed time and a **Cancel** button.
- **Large results and slow queries**: PostgreSQL, MySQL and DuckDB rows are streamed. Once `maxQueryRows` rows have arrived, the statement is stopped on the server, so a huge `SELECT` cannot exhaust memory. Statements running longer than `queryTimeoutSeconds` are cancelled on the server, and the connection stays usable.
- **Table editor**: paging, sorting by column, cell edits with an input that fits the column (a select for enums and MySQL SETs, date, date-time and time pickers, number inputs, a true/false toggle, a JSON editor that checks syntax, a UUID generator), and a side drawer to add a row or edit a whole row with every column typed, required fields marked and checked. Deletes too. Every change is shown as SQL for review, then applied **in one transaction**: if one statement fails, nothing is saved. If someone else changed a value you edited, or deleted a row you edited or deleted, after you loaded it, the save is rolled back and you can reload. Editing needs a primary key; views and keyless tables are read-only. Clearing a number, date or boolean cell sets it to NULL.
- **Grid columns**: right-click a column header (or whole selected columns) to **Hide**, **Pin** (freeze on the left while scrolling sideways), **Move left / right** (`Alt+Shift+Left/Right` on the selected column), **Autofit width** (or double-click the resize handle), **Show all columns** and **Reset view**. Drag a header to move the column; dropping it among pinned columns pins it. In the table editor the **Columns** button lists every column with its type, searchable, to show or hide them, says how many are hidden, and resets the view. Hidden columns are only hidden from view: edits, pending changes and saving are unaffected, and Copy / Copy As copy only the visible selected columns. The table editor remembers the layout (order, hidden, pinned, widths) per table; when the table changes, new columns appear at the end and dropped ones are forgotten. Query results keep their layout until the tab is closed.
- **Row actions** (right-click a selection in the table editor): **Duplicate row(s)** (`Ctrl/Cmd+D`) adds new rows with the same values, leaving keys, identity, auto-increment and generated columns to the database; **Set NULL** (`Shift+Delete` / `Shift+Backspace`) and **Set DEFAULT** for every selected cell (non-nullable, generated or default-less columns are skipped with a notice; SQLite cannot set existing rows to DEFAULT); **Fill down** copies the top cell of each selected column into the cells below; **Delete row(s)** (`Ctrl/Cmd+Delete` / `Ctrl/Cmd+Backspace`) marks the selected rows for deletion. They are ordinary unsaved changes: reviewed as SQL, saved together, or thrown away with **Discard**. Not offered on read-only tables and connections.
- **Filter by value**: right-click a cell for *Filter: column = value*, *≠ value*, *IS NULL* or *IS NOT NULL*; select several cells of one column for *IN (…)*. The condition is added to the table's filters, sent as parameters like any other filter.
- **Typed grid**: numbers are right-aligned, and numbers, booleans and dates are colored with the theme's colors; column headers show the data type when it is known (query results infer numbers and booleans from the values). SQL NULL is a dim italic badge, so it never looks like the text `'NULL'`; its text is the `dataStudio.grid.nullText` setting.
- **Connection form**: every field is checked as you save or test: required fields, host names (rejects `postgres://…` URLs and `user@host`), ports 1–65535, full file paths, and duplicate names. The extension host checks the same rules again, so a bad message from the webview never reaches the database driver. **Test connection** reports the server version and how long connecting took.
- **Logs**: *Data Studio: Show Logs* opens a log in the Output panel with connects, disconnects, reconnects, query timings and failures. SQL text is logged only at Trace level, because it can contain personal data. Secrets are never logged.
- **SSH tunnels**: password or private-key auth (with passphrase). The first connection asks you to confirm the server's key fingerprint; a changed key shows a warning before any credentials are sent. The tunnel listens on 127.0.0.1 only.
- **TLS**: server certificates are verified by default; you can turn that off per connection for self-signed certificates.
- **Dropped connections** (server restart, network blip) reconnect automatically on the next action.
- **Export**: CSV (spreadsheet-formula safe) or JSON, from query results or whole tables.
- **Autocomplete**: tables after `FROM`/`JOIN`/`UPDATE`/`INTO`, columns of the tables in the statement, and `alias.` / `schema.` members. It works once the connection is open.
- **Table filters**: a search box that matches all columns, column filters (`=`, `≠`, contains, does not contain, starts with, ends with, `>`, `≥`, `<`, `≤`, in list, is NULL, is not NULL; the text operators ignore case), and a free-form WHERE condition. Filters can be saved per table, and **Clear** removes them all. Exports and row counts follow the active filters.
- **Foreign key navigation**: foreign key cells are underlined. The **→** button opens the referenced table, filtered to that row.
- **Query history and saved queries**: the **Saved Queries** and **Query History** views sit under the Data Studio sidebar. Run again, open in an editor, save, rename or delete. *Data Studio: Search Saved Queries and History…* searches both. History stays on this machine and can contain values from your queries; see the settings below to turn it off or limit it.
- **Production safety**: each connection has an environment (None, Development, Staging or Production), shown in the Connections tree, the status bar (red for Production, yellow for Staging) and the table editor header. On Production, Data Studio asks before a SQL editor runs statements that change data, and before table edits are applied. An `UPDATE` or `DELETE` without a WHERE clause always asks first. A **Read-only** connection blocks writes in the SQL editor and the table editor. For PostgreSQL and MySQL it also sets the server session to read-only, and DuckDB databases are opened read-only.
- **Manual transactions**: the status bar shows **Auto-commit**, **Manual commit** or **Transaction open · N** for a SQL editor. Click it to switch mode, commit or roll back. While a transaction is open, **Commit** and **Roll Back** also appear in the editor title bar. Each manual-commit editor uses its own session. Closing the editor, or losing the connection, rolls the transaction back. PostgreSQL, MySQL and DuckDB only.

Passwords, SSH passwords and key passphrases are stored in VS Code's SecretStorage (the OS keychain), never in settings files.

### Explorer
- **Go to Table/Object…** (`Cmd+Alt+P` on macOS, `Ctrl+Alt+P` elsewhere, or the Command Palette) searches the tables, views, materialized views, functions and sequences of every open connection with VS Code's fuzzy matching; each item shows *connection · database · schema*. Saved connections that are not open are listed at the end: pick one to connect and add its objects. A table opens as if clicked in the tree (and joins Recent); a function or sequence opens its CREATE statement. Object lists are read once per connection (PostgreSQL: its default database) and kept until you refresh the tree, change an object from the tree, or disconnect.
- **Workspace Symbols**: `Cmd/Ctrl+T` also finds the tables, views, functions and sequences of open connections; choosing one shows its definition read-only.
- **Menus match the object**: views, materialized views and foreign tables keep the common actions (open, Show CREATE, rename, drop, favorites, copy name) but not table-only ones such as Duplicate Table, Empty Table, Add Column or Create Index; **Refresh Materialized View** appears only on materialized views.
- **Favorites**: right-click a table or view and choose **Add to Favorites**. A **Favorites** folder appears first under its connection (for PostgreSQL it covers every database of the server and shows each table's database and schema). Click a favorite to open it, or expand it like the table itself; **Remove from Favorites** takes it out again.
- **Recent tables**: the last 10 tables you opened on a connection are listed, newest first, in a collapsed **Recent** folder under it. Clear them with the button on the folder, or *Data Studio: Clear Recent Tables* for every connection. Turn the folder (and the recording) off with `dataStudio.explorer.showRecentTables`.
- **Duplicate Connection** (connection context menu): a copy named "*name* (copy)" in the same folder, with the same settings and saved password and SSH secret.
- **Drag into the editor**: drag a table, view, column, schema, function, sequence or type from the tree into a SQL editor to insert its name. Tables, views, functions, sequences and types are written as `schema.name` (SQLite and DuckDB leave out `main`); columns, indexes and the like by name. Names are quoted only when needed: double quotes for PostgreSQL, SQLite and DuckDB (including any upper-case name in PostgreSQL), backticks for MySQL, and always for reserved words. Drag several items to insert a comma-separated list.
- **Copy Name** (context menu) copies the same name to the clipboard; on a database it copies the database name, on a connection its display name.

### Open SQLite files
- **Click a database file in the Explorer** (`.sqlite`, `.sqlite3`, `.db`, `.db3`, `.s3db`, `.sl3`) and it opens in Data Studio instead of VS Code's binary-file notice: file name, path, size and SQLite version, then its tables and views with row counts (counted in the background; very slow counts are skipped). Each row has **Open** and **New query**; the page has **New query**, **ER diagram**, **Show in Connections** and **Refresh** (which re-reads the file if it changed on disk).
- The first time a file is opened, Data Studio adds a connection for it, named after the file, in an **Opened files** folder; opening it again (even through a symbolic link) reuses that connection, or any SQLite connection you already had for the same file. Turn off `dataStudio.sqlite.saveOpenedFiles` to keep these connections only until the window closes.
- A `.db` file can also be a DuckDB database; the page then offers **Open with DuckDB**.
- Files that aren't SQLite databases (or are empty), and files that can't be opened (damaged, locked, no permission), show a short message with **Open with the text editor**. *Reopen Editor With…* also switches between Data Studio and other editors.

### CSV files
- **Click a `.csv`, `.tsv` or `.tab` file in the Explorer** and it opens as a table. It is read straight from the file: no connection is created, and nothing is downloaded.
- **Search** every column (Cmd/Ctrl+F), **sort** by clicking a header (numbers by value), hide, pin, move and resize columns, double-click a row to see it vertically, and copy cells as CSV, JSON, Markdown or SQL. Row numbers are always the row's place in the file.
- The separator (comma, semicolon, tab or pipe) and the encoding (UTF-8, UTF-16, or the Windows encoding of older Excel files) are detected. You can choose the separator, and say whether the first row is a header.
- Files of up to 500 MB open, with up to 5,000 rows per page. Sorting works for up to a million rows. For more, **Query with DuckDB** opens a SQL editor on the file.
- The viewer never changes the file. **Edit as text** switches to the text editor, whose title bar has a button to come back. The table follows changes saved to the file, and diffs in Git stay text.
- To keep opening CSV files as text, add this to your settings: `"workbench.editorAssociations": { "*.csv": "default" }`.

### DuckDB and data files
- **Click a Parquet file in the Explorer** (`.parquet`) and it opens in Data Studio: path and size, number of rows and row groups, compression, the program that wrote it, the first rows, and the schema with each column's type, nulls and compressed size. All but the first rows comes from the file's metadata, so a file of several gigabytes opens as fast as a small one. **New query** opens a SQL editor with a query on the file, **Open data** the table grid with sorting, filters and paging, and **Export…** writes it in another format. `.duckdb` and `.ddb` files open with their tables and views.
- **Query with DuckDB** (Explorer context menu) on a `.parquet`, `.csv`, `.tsv`, `.json`, `.jsonl` or `.ndjson` file opens a SQL editor with a query on it. This is separate from clicking a CSV file, which needs no connection, and JSON files keep opening in the text editor.
- Opened files get a connection in the **Opened files** folder, as SQLite files do, and `dataStudio.sqlite.saveOpenedFiles` applies to them too. If the DuckDB engine is not installed, the page says so and has a **Download DuckDB** button; clicking a file never downloads anything by itself.
- **Query a file with SQL**: or add a connection of type **DuckDB** yourself and choose a `.parquet`, `.csv`, `.tsv`, `.json`, `.jsonl` or `.ndjson` file. It appears as one view named after the file (`city sales.parquet` becomes `city_sales`), which you can browse, filter, sort, search, query, compare and export like a table. Results arrive a page at a time, and from Parquet only the columns a query uses are read, so files of many millions of rows open quickly.
- **Join files**: other files in the same folder can be used by name, as in `SELECT * FROM sales JOIN 'customers.csv' c ON c.id = sales.customer_id`. Any other file works with its full path. With `orders.parquet` open, and `customers.parquet` and `regions.csv` beside it:

  ```sql
  -- two Parquet files
  SELECT c.name, sum(o.amount) AS total
  FROM orders o
  JOIN 'customers.parquet' c ON c.id = o.customer_id
  GROUP BY c.name
  ORDER BY total DESC;

  -- Parquet and CSV together
  SELECT r.region, count(*) AS orders
  FROM orders o
  JOIN 'customers.parquet' c ON c.id = o.customer_id
  JOIN 'regions.csv' r ON r.country = c.country
  GROUP BY r.region;

  -- every Parquet file in a folder
  SELECT count(*) FROM '2026/*.parquet';
  ```

- **Export to Parquet**: **Run Query to File…** on a DuckDB connection can write Parquet (zstd), also when the connection is read-only.
- **DuckDB databases** (`.duckdb`, `.ddb`, `.db`): edit rows of tables with a primary key, use manual transactions, plans, ER diagrams, Show CREATE and the object actions below. A missing database can be created from the connection form.
- **Types**: big integers and decimals keep every digit, timestamps keep their precision and time zone, and lists, structs, maps and unions are shown as JSON, in the JSON viewer too.
- **Your files stay as they are**: opening a data file never writes to it. Tables you create on such a connection are kept in memory and are gone when you disconnect; `COPY … TO 'result.parquet'` saves them.
- **No surprise downloads**: DuckDB's own automatic downloading of extensions is off. Reading `https://` or `s3://` addresses, for example, needs the `httpfs` extension: run `INSTALL httpfs; LOAD httpfs;` if you want DuckDB to fetch it from its servers. Extensions are kept in VS Code's storage folder for Data Studio, not in your home folder.

### SQL snippets
Type a prefix in a SQL editor and press Tab to move between the placeholders. The snippets use plain SQL that works in every database (except `exp`: `EXPLAIN ANALYZE` needs PostgreSQL, DuckDB or MySQL 8.0.18+, and it runs the statement).

| Prefix | Inserts |
|---|---|
| `sel` | `SELECT * FROM … WHERE … LIMIT 100;` |
| `selc` | `SELECT COUNT(*) FROM … WHERE …;` |
| `ins` | `INSERT INTO … (…) VALUES (…);` |
| `upd` | `UPDATE … SET … = … WHERE …;` |
| `del` | `DELETE FROM … WHERE …;` |
| `joi` / `lj` | `JOIN … ON …` / `LEFT JOIN … ON …` |
| `cte` | `WITH … AS (SELECT …) SELECT …` |
| `ct` | `CREATE TABLE` with an id primary key, a column and `created_at` |
| `ix` | `CREATE INDEX … ON … (…);` |
| `exp` | `EXPLAIN ANALYZE …` |
| `grp` | `SELECT …, COUNT(*) … GROUP BY … ORDER BY … DESC;` |
| `case` | `CASE WHEN … THEN … ELSE … END` |
| `txn` | `BEGIN; … COMMIT;` |

### Query editor
- **Autocomplete** from the editor's connection (once connected): schemas, tables, and columns, including the columns of an alias (`o.` lists the columns of the table aliased `o`).
- **Expand `*`**: with the caret right after `*` (or `t.*`) in a SELECT list, *Expand \* into columns* in the suggestions (Ctrl+Space) or the lightbulb replaces it with the column list, qualified by alias when the query has several tables or an alias, and quoted only where needed.
- **Joins from foreign keys**: after `JOIN ` the suggestions start with tables related by a foreign key to the tables already in the query, inserted as `table alias ON …`; after `JOIN table alias ON ` they start with the join conditions, in either direction, with multi-column keys joined by `AND`.
- **Format SQL** (Format Document, or *Data Studio: Format SQL*) in the dialect of the editor's connection; keyword case and indent are settings.
- **Query parameters**: write `:name` in a statement and Data Studio asks for the value when you run it (and remembers the last value per name). Type `NULL` for SQL NULL. SQL pasted from ORMs and logs works too: `$1`, `$2` … on PostgreSQL and DuckDB (which also takes `$name`), and `?` on MySQL, SQLite and DuckDB (asked for in order, remembered by position). A type written next to a parameter (`$1::int`, `CAST(? AS DATE)`) is shown in the prompt. Parameters inside strings, comments and quoted names are left alone, and on PostgreSQL `?`, `?|` and `?&` stay jsonb operators.
- **Routines and triggers**: `CREATE PROCEDURE/FUNCTION/TRIGGER/EVENT … BEGIN … END` bodies (MySQL, including `IF`, `LOOP`, `WHILE`, `REPEAT`, `CASE` and labels), PostgreSQL `BEGIN ATOMIC … END` and dollar-quoted bodies, and SQLite `CREATE TRIGGER … BEGIN … END` run as one statement. MySQL scripts can also use `DELIMITER $$` / `DELIMITER //` lines as in the mysql client.
- **Run SQL scripts**: *Run SQL Script…* on a `.sql` file (editor title, tab or Explorer menu) or *Run SQL Scripts in Folder…* runs every statement with a live progress list, Stop, an option to continue after errors and an option to run everything in one transaction (PostgreSQL, MySQL and DuckDB).
- **Run Query to File…** (editor context menu or Command Palette): runs the statement at the cursor (or the selected one) and streams every row, ignoring `dataStudio.maxQueryRows`, to CSV, TSV, JSON, JSON Lines or an Excel workbook, and on DuckDB connections to Parquet. Memory stays flat however big the result is; a progress notification counts the rows and can cancel (the partial file is then removed). A Parquet file replaces an older one only when it is complete, and on DuckDB connections a file that the query reads is never replaced. The read-only and production checks apply as for a normal run.
- **Error detail**: a failed statement shows the server's full error: PostgreSQL severity, SQLSTATE, DETAIL, HINT, the line and column of the error (also underlined in the editor until you edit or run again) and the schema, table, column or constraint involved; MySQL error number and SQLSTATE; DuckDB the line and column.
- **Execution plans**: *Explain Statement* and *Explain Analyze Statement* (editor title or context menu) show the plan as a tree with estimated and actual rows, cost and time, the most expensive step highlighted and big misestimates flagged, plus the raw plan. Analyze on a statement that changes data runs inside a transaction that is rolled back (PostgreSQL, and DuckDB except for statements that write files) or is refused (MySQL).

### Results and tables
- **Cell selection** like a spreadsheet: click a cell, Shift+click or drag for a range, click a row number for the row,
  Ctrl/Cmd+click a column header for the column (a plain click sorts), the corner or Ctrl/Cmd+A for everything.
  Arrow keys, Home/End and Page Up/Down move; add Shift to extend; Escape goes back to the active cell.
- **Copy As**: Ctrl/Cmd+C copies the selection as TSV, ready to paste into Excel or Google Sheets. Right-click for
  TSV or CSV with headers, a Markdown table, JSON, SQL `INSERT` statements, a SQL `IN (…)` list, and column names.
- **Selection totals**: select several cells to see Count, Sum, Avg, Min and Max (or Distinct and NULLs for text)
  under the toolbar; sums are exact, even for big `numeric` values. Click a figure to copy it.
- **Result tabs**: each statement gets a tab. **Pin** a tab (its ⋯ menu or right-click) to keep it when you run again; unpinned tabs are replaced by the next run. Double-click a tab to rename it, or name it in the SQL with a `-- title: Monthly revenue` (or `-- name: …`) comment on the line above the statement. *Close*, *Close Others* and *Close All* are in the same menu; up to 20 tabs are kept (the oldest go first).
- **Messages tab**: PostgreSQL notices (`RAISE NOTICE` / `WARNING` / `INFO`) and MySQL warnings and notes (from `SHOW WARNINGS`), with timestamps and grouped by statement, plus each failed statement's error. A badge counts them.
- **Charts**: switch a result from Grid to Chart (bar, line, area, pie, scatter) and pick the X and Y columns.
- **Auto-refresh** for query results (read-only queries only) and for table tabs, every 5–60 seconds; it pauses while you edit.
- **Row inspector**: *Inspect* (or Space/Enter) shows the selected row as a form with JSON values expanded, copy as JSON or INSERT, and **Referenced by**: tables whose foreign keys point at this row, with counts and a link that opens them filtered. **Transpose** shows the page with rows as columns.
- **Import Data…** (table context menu, not on DuckDB): CSV, TSV, JSON and Excel files with a preview, column mapping and type warnings; runs in a transaction with stop or skip on errors, and Cancel. **Export to Excel** from tables and results.
- **Compare Data…** (table context menu): compares two tables (on any connections) by key and lists added, changed and removed rows; **Generate Sync Script** opens the statements that make the target match the source in an editor for review. Nothing runs automatically.

### Schema
- **Show ER Diagram** on a connection, database or schema: tables, columns and foreign keys with automatic layout, search, focus on a table and its neighbours, minimap and double-click to open a table. A composite foreign key is one edge labelled with all its column pairs; hover an edge to highlight its columns on both tables. **Export** saves the visible tables as SVG, PNG (2×), Mermaid `erDiagram` or PlantUML (IE notation), or copies them as Mermaid. The text exports mark PK/FK columns and derive cardinality from the foreign key: `||` when its columns are NOT NULL (`|o` otherwise) and `o|` when they are unique (`o{` otherwise).
- **Show CREATE Statement** for tables, views, indexes, constraints, triggers, sequences, types and functions; **Edit Definition** opens a view or function as `CREATE OR REPLACE` to change and run.

### Managing objects
Right-click items in the Connections view to create, rename and drop them. Native input boxes and pickers collect the details.

| Action | PostgreSQL | MySQL/MariaDB | SQLite | DuckDB |
|---|---|---|---|---|
| Create / drop database | yes (drop offers `WITH (FORCE)` on 13+ when other sessions are connected) | yes (charset/collation optional) | no: a database is a file | no: a database is a file |
| Rename database | yes | no (MySQL cannot rename databases) | no | no |
| Create / rename / drop schema | yes (drop: only if empty, or CASCADE) | a schema is a database | no | create and drop |
| New Table | opens a `CREATE TABLE` template (identity id, `created_at`, `updated_at`) in an editor bound to the connection | same, with `AUTO_INCREMENT` | same, with `INTEGER PRIMARY KEY` | same, with a `UUID` key |
| Rename / drop table, view, materialized view | yes (drop with optional CASCADE) | yes | tables; views can only be dropped | yes |
| Empty Table (Truncate) | `TRUNCATE` with optional `RESTART IDENTITY` and `CASCADE` | `TRUNCATE` | `DELETE FROM`, optionally resetting the `AUTOINCREMENT` counter | `TRUNCATE` |
| Duplicate Table (structure, or structure and data) | `LIKE … INCLUDING ALL` + `INSERT … SELECT` | `CREATE TABLE … LIKE` + `INSERT … SELECT` | original `CREATE TABLE` with the new name + `INSERT … SELECT` | as SQLite |
| Refresh Materialized View | yes, optionally `CONCURRENTLY` | – | – | – |
| Add / rename / drop column | yes | yes (rename needs MySQL 8.0 / MariaDB 10.5.2) | yes | yes |
| Create index (pick columns, unique or not) | yes | yes | yes | yes |
| Rename indexes, constraints, foreign keys, triggers, sequences, functions, types | yes | indexes only | no | no |
| Drop indexes, constraints, foreign keys, triggers, sequences, functions, types | yes | all but types | indexes and triggers | indexes, sequences, macros and types |

Safety:
- The exact SQL is shown in a confirmation dialog before anything runs, along with the connection's name. On a production connection the dialog says **PRODUCTION**.
- DROP and TRUNCATE also ask you to type the object's name.
- Read-only connections refuse every action before asking anything.
- Names are checked as you type them (PostgreSQL: 63 bytes, MySQL: 64 characters) and are always quoted. Column types and defaults are inserted as you type them, but they cannot contain `;` or comments.
- Statements run on a separate session, never inside an editor's open transaction. PostgreSQL `CREATE`/`DROP DATABASE` run outside a transaction on the connection's own database. You cannot rename or drop the database the connection opens.
- After a change, the tree refreshes, open tabs of dropped or renamed tables close, and the statements are added to Query History.

Limits: duplicating a table copies neither foreign keys nor triggers on PostgreSQL and MySQL. On SQLite and DuckDB it does not copy separate indexes or triggers. PostgreSQL `serial` columns in the copy keep using the original sequence, while identity columns get their own sequence, moved past the copied values. MySQL commits DDL immediately, so a failed copy can leave behind an empty new table. Views and materialized views use the same menu as tables, so actions that only apply to tables tell you when they don't apply.

### Administration
- **Open Monitor** on a connection: sessions and running queries, locks and blocking chains, and server details; cancel a query or end a session (asks first, refused on read-only connections). Not for DuckDB, which has no server.
- **Backup Database…** and **Restore Database…** run `pg_dump`/`pg_restore`/`psql` or `mysqldump`/`mysql` with their common options, or copy a SQLite file. Not for DuckDB: copy its file while it is not open, or run `EXPORT DATABASE`. Passwords go through environment variables or a temporary option file, never the command line. Tool paths are machine settings. Restore is refused on read-only connections and asks you to type the name on production.

### Connections
- **Connection URL**: paste `postgres://…`, `mysql://…`, a `sqlite:` or a `duckdb:` path (`duckdb:///data/sales.parquet`) into the form, or use *Add Connection from URL…*.
- **Find Connections in Workspace** reads `.env` files, docker-compose, Rails `database.yml` and Spring `application.properties`/`yml` and offers what it finds (passwords are never shown).
- **SSH hosts** from `~/.ssh/config` are suggested in the form.
- **Folders** group connections in the tree (*Move to Folder…*, *Rename Folder…*).
- **Export Connections…** / **Import Connections…** share connection settings as JSON without passwords.

## Install

- **VS Code Marketplace**: search for "Data Studio" in the Extensions view.
- **GitHub Releases**: download the `.vsix` from the latest release and run

  ```bash
  code --install-extension data-studio-<version>.vsix
  ```

Then open the **Data Studio** icon in the activity bar and choose **Add Connection**. Requires VS Code 1.146 or newer.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `dataStudio.pageSize` | 200 | Rows per page in the table editor |
| `dataStudio.grid.nullText` | NULL | Text of the badge shown for SQL NULL in grids (tabs opened after a change) |
| `dataStudio.maxQueryRows` | 10000 | Rows kept from one query result or table export; PostgreSQL, MySQL and DuckDB stop the query after this many |
| `dataStudio.queryTimeoutSeconds` | 300 | Cancel PostgreSQL, MySQL and DuckDB statements that run longer than this; `0` turns it off |
| `dataStudio.history.enabled` | true | Keep a history of statements run from SQL editors, on this machine only |
| `dataStudio.history.maxEntries` | 1000 | How many statements the query history keeps (10–10000) |
| `dataStudio.format.keywordCase` | upper | Keyword case when formatting SQL (upper, lower, preserve) |
| `dataStudio.format.indent` | 2 | Spaces per indent when formatting SQL |
| `dataStudio.compare.maxRows` | 200000 | Rows read per table by Compare Data |
| `dataStudio.erd.maxTables` | 300 | Tables drawn in an ER diagram |
| `dataStudio.explorer.showRecentTables` | true | Show (and record) the last 10 tables opened per connection in a Recent folder |
| `dataStudio.sqlite.saveOpenedFiles` | true | Save the connection created when a SQLite, DuckDB or Parquet file is opened from the Explorer; when off, it is kept only until the window closes |
| `dataStudio.monitor.refreshSeconds` | 5 | Monitor refresh interval |
| `dataStudio.backup.*Path` | tool name | Paths to `pg_dump`, `pg_restore`, `psql`, `mysqldump`, `mysql` (machine setting) |

## The DuckDB engine

DuckDB databases and Parquet, CSV and JSON files need [DuckDB](https://duckdb.org), which is too large to ship in the extension. The first time you need it, Data Studio asks whether to download it (19 to 28 MB, 58 to 101 MB on disk) from `registry.npmjs.org`. If you only clicked a file in the Explorer, it asks when you press **Download DuckDB** on the page. Nothing is downloaded unless you agree, and the file is used only if its SHA-512 checksum matches the one built into Data Studio. It is stored in VS Code's storage folder for this extension. A Data Studio update that comes with a newer DuckDB asks again.

- **Without internet access**: choose **Install from File…** in that question. It names the `.tgz` file to get on another computer, for example with `npm pack @duckdb/node-bindings-win32-x64@2.0.1-r.1` (use your platform and the version in the file name), and the same checksum is required.
- **Data Studio: Install DuckDB Engine** installs it ahead of time, and **Data Studio: Remove DuckDB Engine** frees the disk space (extensions you installed with `INSTALL` stay).
- It is available for macOS, Windows and Linux (glibc and musl) on x64 and arm64.

## Known limits

- SQLite runs through sql.js (WebAssembly), so the whole file is loaded into memory; it suits files up to a few hundred MB. If another program changes the file while it is open, Data Studio refuses to overwrite it and reloads the file instead.
- SQLite statements run inside the extension and cannot be cancelled or timed out.
- Each connection runs one operation at a time, so a long query delays other tabs on the same connection. Cancel it from the results tab.
- The concurrent-change check compares the loaded values of the cells you changed. Only columns whose values compare exactly are checked: integers, exact decimals, text, UUIDs, booleans, enums and date/time types. Other columns are skipped, such as floating-point, JSON, arrays, interval, bit, geometry, binary and custom types. Edits to them are applied as long as the row still exists.
- Cancelling uses a short second connection (`pg_cancel_backend` / `KILL QUERY`) with the same user, so it needs the right to open one more connection.
- MySQL 8 logins with `caching_sha2_password` need TLS until the server has cached the password; Data Studio explains this when it happens instead of sending the password insecurely.
- Binary columns are shown as hex previews and cannot be edited.
- Run Query to File writes one statement's first result set; a MySQL `CALL` that returns several result sets writes only the first. It has no timeout (cancel it from the notification). Excel files are written with a streaming writer but still hold the first 200 rows to size the columns.
- MySQL reports the warning count of a `SELECT` only through `SHOW WARNINGS`, so after each row-returning statement in the results tab Data Studio asks for them (one extra round trip). The error line and column are shown for PostgreSQL only, and not when `:name` parameters were rewritten in the statement.
- The read-only and missing-WHERE checks classify statements by their keywords, and comments and strings are ignored. Unusual SQL can be misclassified. For PostgreSQL and MySQL, the server-side read-only session is the real guarantee, not the keyword check.
- Manual transactions are not available for SQLite.
- DuckDB lets one program write to a database file, or several only read it, so a file that is open in another program or VS Code window cannot be opened. Within one window all tabs share it; two connections to the same file must have the same Read-only setting, and a file open in one connection cannot be attached (`ATTACH`) in another.
- A **Read-only** DuckDB connection opens the database file read-only, which DuckDB enforces. DuckDB has no such mode for what lies outside that file, so Data Studio itself refuses statements such as `COPY … TO`, `EXPORT`, `ATTACH`, `INSTALL`, `LOAD` and `CALL`, judging by the kind of statement DuckDB reports and by its keywords. Reading is not limited: a query can read any file your user account can read. On connections to data files only that check protects your files.
- The Parquet page shows null counts only for columns that are not nested, and only when the file records them; its preview shows the first 100 columns. Encrypted Parquet files and encrypted DuckDB databases cannot be opened. Only files on this computer open this way, not files of a virtual workspace.
- Run Query to File recognises a file the query reads by the names in the query, its parameters and your views; a name put together inside the query (`'a' || '.csv'`) is not recognised.
- On DuckDB, Import Data is not available (`INSERT INTO t SELECT * FROM 'file.csv'` does it), schemas, indexes, sequences and types cannot be renamed, and neither can tables that have indexes or foreign keys, or that foreign keys point at. Show CREATE cannot tell default values of macro parameters or the fields of struct types.
- DuckDB: a schema with the same name as its file (`sales` in `sales.duckdb`) cannot be addressed as `sales.table`; write `sales.sales.table`, or rename the file. Files next to the opened one cannot be found by name when the folder's name contains a comma; use the full path.
- In DuckDB SQL a `:name` right after a list's opening bracket (`list[:n]`) is a slice, not a parameter; use `$n` there. Parameters in arithmetic may need a type (`id + $1::INT`).
- Go to Table/Object and Workspace Symbols list PostgreSQL objects of each connection's default database only.
- Routine bodies are recognised by their keywords. A MySQL routine whose body starts with `IF`, `LOOP`, `WHILE` or `REPEAT` without a `BEGIN` (other than a trigger's) is split on its semicolons; wrap the body in `BEGIN … END` or use `DELIMITER`.
- Compare Data can't compare binary columns, and sync INSERTs into `GENERATED ALWAYS` identity columns fail.
- Backup with certificate verification on needs the CA configured for the command-line tools outside Data Studio.
- Restore stops at the first error. A dump made by `pg_dump` 17 or newer can't be restored into PostgreSQL 16 or older, because it sets `transaction_timeout`; back up with tools that match the target server's version.

## Development

Needs Node.js 22 and pnpm. `corepack enable` installs the pnpm version pinned in `package.json`.

```bash
pnpm install
pnpm run build            # bundles dist/extension.js and dist/webview.js
pnpm test                 # unit tests
pnpm run typecheck
```

Integration tests run against throwaway databases in Docker:

```bash
docker compose -f docker-compose.test.yml -p datastudio-test up -d
pnpm run test:integration
```

The DuckDB tests (`pnpm run test:duckdb`) need no Docker: they use the engine installed as a development dependency and never download one. CI runs them on macOS, Windows and Linux, and there also checks the real download; to do that yourself, set `DATASTUDIO_TEST_DUCKDB_DOWNLOAD=1` and run `vitest run --dir test/integration duckdbDownload`.

End-to-end tests run inside a real VS Code window: your local VS Code on macOS, otherwise a downloaded one (`VSCODE_VERSION` picks the version, `VSCODE_PATH` a specific binary):

```bash
pnpm run test:e2e
```

Press `F5` in VS Code to launch an Extension Development Host. Package with `pnpm run package`.

### Layout

```
src/adapters/     one adapter per database behind a common interface
src/sql/          SQL generation, statement splitting, edit validation
src/connections/  saved settings, secrets, live sessions
src/ssh/          SSH tunnel
src/webview/      host side of the table, results and connection panels
src/query/        running SQL, code lenses, per-file connection
src/completion/   autocomplete
src/features/     feature modules (plans, scripts, ERD, DDL, import, compare, monitor, backup…), see registry.ts
src/shared/       types, webview protocols, connection-form rules (shared by host and webview)
webview-ui/       React + Mantine UI for the panels; colors follow the active VS Code theme
```

The webview runs under a strict Content Security Policy: scripts and Mantine's style tags need the page's nonce, and nothing may use `eval`. Check new UI libraries against it.

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md); for security issues see
[SECURITY.md](SECURITY.md). Releases are described in [docs/RELEASING.md](docs/RELEASING.md).

## License

[MIT](LICENSE)

The PostgreSQL, MySQL, SQLite and DuckDB logos in `media/db/` come from [Simple Icons](https://simpleicons.org) (CC0). They are trademarks of their owners and are used only to show which database a connection uses.
