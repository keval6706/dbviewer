import manifest from './manifest.json';
import { currentHost, platformKey, sharedLibraryName, type Host } from './platform';

export const ENGINE_FILE = 'duckdb.node';

/** The one engine archive that may be installed on a platform. */
export interface EngineRelease {
  readonly version: string;
  /** Manifest key, such as "darwin-arm64". */
  readonly platform: string;
  readonly url: string;
  /** "sha512-" and the base64 hash of the archive. */
  readonly integrity: string;
  /** Size of the archive in bytes. */
  readonly size: number;
  /** Size of its files in bytes. */
  readonly unpackedSize: number;
  /** Files the engine needs to run. */
  readonly requiredFiles: readonly string[];
  /** Files kept when the archive has them. */
  readonly optionalFiles: readonly string[];
}

type PlatformEntry = Pick<EngineRelease, 'url' | 'integrity' | 'size' | 'unpackedSize'>;

/** The engine for this machine; throws when DuckDB does not support it. */
export function engineRelease(host: Host = currentHost): EngineRelease {
  const platform = platformKey(host);
  const entry = new Map<string, PlatformEntry>(Object.entries(manifest.platforms)).get(platform);
  if (!entry) {
    throw new Error(
      `DuckDB is not available for this system (${platform}). It runs on macOS, Windows and Linux with an x64 or arm64 processor.`,
    );
  }
  return {
    ...entry,
    version: manifest.version,
    platform,
    requiredFiles: [ENGINE_FILE, sharedLibraryName(platform)],
    optionalFiles: ['LICENSE', 'package.json'],
  };
}

/** File name of the archive, for people who download it themselves. */
export function archiveName(release: EngineRelease): string {
  return release.url.slice(release.url.lastIndexOf('/') + 1);
}

/** "20 MB" */
export function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1e6)} MB`;
}
