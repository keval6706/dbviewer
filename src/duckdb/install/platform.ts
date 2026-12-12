/** The parts of Node's diagnostic report that tell glibc and musl apart. */
export interface LibcReport {
  readonly header?: { readonly glibcVersionRuntime?: string };
  readonly sharedObjects?: readonly string[];
}

export interface Host {
  readonly platform: string;
  readonly arch: string;
  /** Read only on Linux. */
  readonly report: () => LibcReport | undefined;
}

/**
 * True when Node runs on musl (Alpine). Node reports a glibc version only on glibc; on musl the loaded
 * libraries include its loader. When neither is known, glibc is assumed, as DuckDB's own loader does.
 */
export function isMusl(report: LibcReport | undefined): boolean {
  if (report?.header?.glibcVersionRuntime) return false;
  return report?.sharedObjects?.some((path) => /(?:^|\/)(?:ld-musl-|libc\.musl-)/.test(path)) ?? false;
}

function currentReport(): LibcReport | undefined {
  // `excludeNetwork` is missing from Node's type definitions.
  const report = process.report as (NodeJS.ProcessReport & { excludeNetwork?: boolean }) | undefined;
  if (!report) return undefined;
  // Otherwise Node may look up the host name of every open connection, which can take seconds.
  const network = report.excludeNetwork;
  report.excludeNetwork = true;
  try {
    return report.getReport() as LibcReport;
  } finally {
    report.excludeNetwork = network;
  }
}

export const currentHost: Host = { platform: process.platform, arch: process.arch, report: currentReport };

/** The manifest key for this machine, such as "darwin-arm64" or "linux-x64-musl". */
export function platformKey(host: Host = currentHost): string {
  const key = `${host.platform}-${host.arch}`;
  return host.platform === 'linux' && isMusl(host.report()) ? `${key}-musl` : key;
}

/** Name of DuckDB's shared library, which `duckdb.node` loads from its own folder. */
export function sharedLibraryName(key: string): string {
  if (key.startsWith('win32-')) return 'duckdb.dll';
  return key.startsWith('darwin-') ? 'libduckdb.dylib' : 'libduckdb.so';
}
