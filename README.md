# Data Studio

Browse, query and edit **PostgreSQL**, **MySQL/MariaDB** and **SQLite** databases without leaving VS Code.

## Features

- **Connections sidebar**: every database on a PostgreSQL server (each opens on demand), then schemas, then folders with counts: Tables, Views, Materialized Views, Foreign Tables, Functions, Sequences and Types (enums with their values, domains, composite and range types). Each table expands into Columns (type, PK, FK target, NOT NULL, default), Indexes, Foreign Keys, Constraints and Triggers; right-click an index, constraint or trigger and choose **Show Definition** to see its SQL. MySQL lists its databases, routines, indexes, foreign keys, CHECK constraints and triggers; SQLite its tables, views, indexes, foreign keys and triggers.
- **Query editor**: **New Query** (the file icon in the Connections title bar, the icon on any connection, database, schema or table, the **Query** button in a table tab, or `Cmd/Ctrl+Alt+N`) opens a SQL editor bound to that connection and database. On a table it starts with `SELECT * … LIMIT 100`; **Select Top 100 Rows** runs it straight away. The status bar shows, and switches, the connection and database of the current editor.
- **SQL editor**: a **Run** link above every statement, `Cmd/Ctrl+Enter` to run the selection or the statement under the cursor, and a Run button in the editor title bar for the whole file. Each SQL file remembers its connection, shown in the status bar (click it to switch).
- **JSON**: JSON values are syntax-colored in the grid. Double-click one (or its `{ }` button) to open Mantine's JSON viewer, which is collapsible, with types, sizes, line numbers and copy. Editable tables add an Edit tab that checks the JSON.
- **Results grid**: virtualized, so large results stay fast. Multi-statement scripts get one tab per statement. A running query shows its elapsed time and a **Cancel** button.
- **Large results and slow queries**: PostgreSQL and MySQL rows are streamed. Once `maxQueryRows` rows have arrived, the statement is stopped on the server, so a huge `SELECT` cannot exhaust memory. Statements running longer than `queryTimeoutSeconds` are cancelled on the server, and the connection stays usable.
- **Table editor**: paging, sorting by column, cell edits with an input that fits the column (a select for enums and MySQL SETs, date, date-time and time pickers, number inputs, a true/false toggle, a JSON editor that checks syntax, a UUID generator), and a side drawer to add a row or edit a whole row with every column typed, required fields marked and checked. Deletes too. Every change is shown as SQL for review, then applied **in one transaction**: if one statement fails, nothing is saved. If someone else changed a value you edited, or deleted a row you edited or deleted, after you loaded it, the save is rolled back and you can reload. Editing needs a primary key; views and keyless tables are read-only. Clearing a number, date or boolean cell sets it to NULL.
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
- **Production safety**: each connection has an environment (None, Development, Staging or Production), shown in the Connections tree, the status bar (red for Production, yellow for Staging) and the table editor header. On Production, Data Studio asks before a SQL editor runs statements that change data, and before table edits are applied. An `UPDATE` or `DELETE` without a WHERE clause always asks first. A **Read-only** connection blocks writes in the SQL editor and the table editor. For PostgreSQL and MySQL it also sets the server session to read-only.
- **Manual transactions**: the status bar shows **Auto-commit**, **Manual commit** or **Transaction open · N** for a SQL editor. Click it to switch mode, commit or roll back. While a transaction is open, **Commit** and **Roll Back** also appear in the editor title bar. Each manual-commit editor uses its own session. Closing the editor, or losing the connection, rolls the transaction back. PostgreSQL and MySQL only.

Passwords, SSH passwords and key passphrases are stored in VS Code's SecretStorage (the OS keychain), never in settings files.

## Install (team)

```bash
code --install-extension data-studio-0.1.0.vsix
```

Then open the **Data Studio** icon in the activity bar and choose **Add Connection**.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `dataStudio.pageSize` | 200 | Rows per page in the table editor |
| `dataStudio.maxQueryRows` | 10000 | Rows kept from one query result or table export; PostgreSQL and MySQL stop the query on the server after this many |
| `dataStudio.queryTimeoutSeconds` | 300 | Cancel PostgreSQL and MySQL statements that run longer than this; `0` turns it off |
| `dataStudio.history.enabled` | true | Keep a history of statements run from SQL editors, on this machine only |
| `dataStudio.history.maxEntries` | 1000 | How many statements the query history keeps (10–10000) |

## Known limits

- SQLite runs through sql.js (WebAssembly), so the whole file is loaded into memory; it suits files up to a few hundred MB. If another program changes the file while it is open, Data Studio refuses to overwrite it and reloads the file instead.
- SQLite statements run inside the extension and cannot be cancelled or timed out.
- Each connection runs one operation at a time, so a long query delays other tabs on the same connection. Cancel it from the results tab.
- The concurrent-change check compares the loaded values of the cells you changed. Only columns whose values compare exactly are checked: integers, exact decimals, text, UUIDs, booleans, enums and date/time types. Other columns are skipped, such as floating-point, JSON, arrays, interval, bit, geometry, binary and custom types. Edits to them are applied as long as the row still exists.
- Cancelling uses a short second connection (`pg_cancel_backend` / `KILL QUERY`) with the same user, so it needs the right to open one more connection.
- MySQL 8 logins with `caching_sha2_password` need TLS until the server has cached the password; Data Studio explains this when it happens instead of sending the password insecurely.
- Binary columns are shown as hex previews and cannot be edited.
- The read-only and missing-WHERE checks classify statements by their keywords, and comments and strings are ignored. Unusual SQL can be misclassified. For PostgreSQL and MySQL, the server-side read-only session is the real guarantee, not the keyword check.
- Manual transactions are not available for SQLite.

## Development

```bash
npm install
npm run build            # bundles dist/extension.js and dist/webview.js
npm test                 # unit tests
npm run typecheck
```

Integration tests run against throwaway databases in Docker:

```bash
docker compose -f docker-compose.test.yml -p datastudio-test up -d
npm run test:integration
```

End-to-end tests run inside a real VS Code window (set `VSCODE_PATH` if VS Code is not in `/Applications`):

```bash
npm run test:e2e
```

Press `F5` in VS Code to launch an Extension Development Host. Package with `npm run package`.

### Layout

```
src/adapters/     one adapter per database behind a common interface
src/sql/          SQL generation, statement splitting, edit validation
src/connections/  saved settings, secrets, live sessions
src/ssh/          SSH tunnel
src/webview/      host side of the table, results and connection panels
src/query/        running SQL, code lenses, per-file connection
src/completion/   autocomplete
src/shared/       types, webview protocol, connection-form rules (shared by host and webview)
webview-ui/       React + Mantine UI for the panels; colors follow the active VS Code theme
```

The webview runs under a strict Content Security Policy: scripts and Mantine's style tags need the page's nonce, and nothing may use `eval`. Check new UI libraries against it.
