# Security policy

Data Studio stores passwords in VS Code's SecretStorage (the operating system keychain) and connects
directly from your machine to your databases. It sends no telemetry.

## Network access

Besides the databases and SSH servers you configure, Data Studio contacts one address, and only with your
consent: `registry.npmjs.org`, to download the DuckDB engine used for DuckDB databases, Parquet files and SQL on CSV and JSON files. It asks the first
time the engine is needed, and again if an update of Data Studio needs a newer one. The download goes over
HTTPS, redirects to other hosts are refused, and the archive is extracted and loaded only if its SHA-512
checksum matches the one built into the extension. This check cannot be turned off and also applies to
**Install from File…**. No information about you or your databases is sent with the request.

DuckDB can download extensions by itself; Data Studio turns that off on every connection. There is one
exception, which is always your own statement: if you run `INSTALL …` in a SQL editor, DuckDB downloads that
extension from its own servers (or the repository you name) and, after `LOAD …`, runs its code inside
VS Code. Data Studio does not check these files; DuckDB verifies their signature unless you turn that off.
They are stored in VS Code's storage folder for Data Studio. With an extension such as `httpfs`, your queries
can then read and write the addresses you give them. Read-only connections refuse `INSTALL` and `LOAD`.

## Read-only connections

PostgreSQL and MySQL sessions are set to read-only on the server, SQLite files are never written, and DuckDB
databases are opened in DuckDB's read-only mode. That mode protects the database file only: DuckDB would still
run `COPY … TO 'file'`, `ATTACH` or `EXPORT`. Data Studio refuses those itself, based on the statement type
DuckDB reports and on keywords, so treat it as protection against mistakes rather than a sandbox. DuckDB can
read any file your user account can read. One thing does write a file on a read-only connection: **Run Query to File…**,
to the file you choose, and only with the result of a single statement that reads.

## Reporting a vulnerability

Please report security issues privately through GitHub: **Security → Report a vulnerability** on this
repository (a private security advisory). Include steps to reproduce and the affected version.
Please do not open a public issue.

We aim to acknowledge reports within a few days and to release a fix as soon as it is ready.

## Supported versions

Security fixes go into the latest released version.
