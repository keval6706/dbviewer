import { EngineLoadError } from '../../duckdb/engine';
import { DOWNLOAD_HOST } from '../../duckdb/install/download';
import { engineRelease, megabytes, type EngineRelease } from '../../duckdb/install/release';
import type { EngineOffer } from '../../shared/fileOverviewProtocol';
import { errorMessage, isEngineDeclined } from '../../util/errors';

/** What the page says about the download. Throws on a system DuckDB does not support. */
export function engineOffer(loadError?: EngineLoadError, release: EngineRelease = engineRelease()): EngineOffer {
  return {
    version: release.version.replace(/-r\.\d+$/, ''),
    downloadSize: megabytes(release.size),
    diskSize: megabytes(release.unpackedSize),
    source: DOWNLOAD_HOST,
    ...(loadError ? { loadError: loadError.reason } : {}),
  };
}

/** What the page says after an attempt to install that did not work out. */
export function installNotice(error: unknown): string {
  return isEngineDeclined(error) ? 'DuckDB was not installed. You can try again at any time.' : errorMessage(error);
}
