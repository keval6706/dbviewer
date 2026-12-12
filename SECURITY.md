# Security policy

Data Studio stores passwords in VS Code's SecretStorage (the operating system keychain) and connects
directly from your machine to your databases. It sends no telemetry.

## Network access

Besides the databases and SSH servers you configure, Data Studio contacts one address, and only with your
consent: `registry.npmjs.org`, to download the DuckDB engine that queries Parquet files. It asks the first
time the engine is needed, and again if an update of Data Studio needs a newer one. The download goes over
HTTPS, redirects to other hosts are refused, and the archive is extracted and loaded only if its SHA-512
checksum matches the one built into the extension. This check cannot be turned off and also applies to
**Install from File…**. No information about you or your databases is sent with the request.

## Reporting a vulnerability

Please report security issues privately through GitHub: **Security → Report a vulnerability** on this
repository (a private security advisory). Include steps to reproduce and the affected version.
Please do not open a public issue.

We aim to acknowledge reports within a few days and to release a fix as soon as it is ready.

## Supported versions

Security fixes go into the latest released version.
