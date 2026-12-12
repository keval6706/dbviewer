import { DOWNLOAD_HOST } from './download';
import { archiveName, megabytes, type EngineRelease } from './release';

export const FROM_FILE = 'Install from File…';
/** dlopen can list every path it tried; the log has the full text. */
const MAX_REASON = 400;

export interface Question {
  readonly message: string;
  readonly detail: string;
  readonly downloadLabel: string;
}

/** The consent question: what is downloaded, why, how big it is, where it comes from and where it goes. */
export function installQuestion(release: EngineRelease, loadError?: string): Question {
  const facts = [
    `Download size: ${megabytes(release.size)} (${megabytes(release.unpackedSize)} on disk)`,
    `From: ${DOWNLOAD_HOST}`,
    "Stored in: VS Code's storage folder for this extension",
  ].join('\n');
  const offline = `The file is checked against a SHA-512 checksum before it is used. No internet access here? Get ${archiveName(release)} on another computer and choose "${FROM_FILE}".`;
  if (loadError !== undefined) {
    const reason = loadError.length > MAX_REASON ? `${loadError.slice(0, MAX_REASON)}…` : loadError;
    return {
      message: 'DuckDB is installed but could not be loaded. Install it again?',
      detail: `The system reported: ${reason}\n\n${facts}\n\n${offline}`,
      downloadLabel: 'Download Again',
    };
  }
  return {
    message: 'Data Studio needs DuckDB to query Parquet files. Download it?',
    detail: `DuckDB is the engine that runs SQL on Parquet files. It is too large to include in the extension, so it is downloaded the first time you need it.\n\n${facts}\n\n${offline}`,
    downloadLabel: 'Download',
  };
}
