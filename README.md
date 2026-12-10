# Data Studio

Browse, query and edit **PostgreSQL**, **MySQL/MariaDB** and **SQLite** databases without leaving VS Code.

## Features

- **Connections sidebar**: connection → schema/database → tables and views → columns (primary keys marked).
- **SQL editor**: a **Run** link above every statement, `Cmd/Ctrl+Enter` to run the selection or the statement under the cursor, and a Run button in the editor title bar for the whole file. Each SQL file remembers its connection, shown in the status bar (click it to switch).
- **Results grid**: virtualized, so large results stay fast. Multi-statement scripts get one tab per statement.
- **Table editor**: paging, sorting by column, inline cell edits, new rows and deletes. Every change is shown as SQL for review, then applied **in one transaction**: if one statement fails, nothing is saved. If a row you edited or deleted was deleted by someone else meanwhile, the save is rolled back and you are told to reload. Editing needs a primary key; views and keyless tables are read-only. Clearing a number, date or boolean cell sets it to NULL.
- **SSH tunnels**: password or private-key auth (with passphrase). The first connection asks you to confirm the server's key fingerprint; a changed key shows a warning before any credentials are sent. The tunnel listens on 127.0.0.1 only.
- **TLS**: server certificates are verified by default; you can turn that off per connection for self-signed certificates.
- **Dropped connections** (server restart, network blip) reconnect automatically on the next action.
- **Export**: CSV (spreadsheet-formula safe) or JSON, from query results or whole tables.
- **Autocomplete**: tables after `FROM`/`JOIN`/`UPDATE`/`INTO`, columns of the tables in the statement, and `alias.` / `schema.` members. It works once the connection is open.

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
| `dataStudio.maxQueryRows` | 10000 | Rows kept from one query result or table export |

## Known limits

- SQLite runs through sql.js (WebAssembly), so the whole file is loaded into memory; it suits files up to a few hundred MB. If another program changes the file while it is open, Data Studio refuses to overwrite it and reloads the file instead.
- Postgres and MySQL query results are fetched in full and then trimmed to `maxQueryRows`; add a `LIMIT` to very large ad-hoc queries. (Table browsing always pages with `LIMIT`.)
- Each connection runs one operation at a time, so a long query delays other tabs on the same connection.
- Concurrent edits to the same row are not merged: saving overwrites the other person's change unless they deleted the row.
- Binary columns are shown as hex previews and cannot be edited.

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
webview-ui/       React UI for the panels
```
