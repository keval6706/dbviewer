import { readFile, stat } from 'node:fs/promises';
import { errorMessage } from '../../util/errors';
import { download as downloadArchive, DOWNLOAD_HOST, type DownloadOptions } from './download';
import { EngineDeclinedError, EngineIntegrityError } from './errors';
import { archiveName, megabytes, type EngineRelease } from './release';
import { diskUsage, findEngine, installEngine, removeEngines, tidyEngines } from './store';

export type InstallChoice = 'download' | 'file';

/** How the installer talks to the user. */
export interface InstallerUi {
  /** Asks how to install; undefined when the user cancels. `loadError` is set when the installed engine is broken. */
  readonly ask: (release: EngineRelease, loadError?: string) => Promise<InstallChoice | undefined>;
  readonly pickArchive: (release: EngineRelease) => Promise<string | undefined>;
  /** Shows progress while `task` runs. Cancelling aborts the signal with an EngineDeclinedError. */
  readonly withProgress: <T>(task: (report: (message: string) => void, signal: AbortSignal) => Promise<T>) => Promise<T>;
}

/** Remembers that files in use could not be deleted, so the next activation tries again. */
export interface CleanupFlag {
  readonly get: () => boolean;
  readonly set: (pending: boolean) => Promise<void>;
}

export interface InstallerOptions {
  /** The folder in VS Code's storage that holds the engines. */
  readonly root: string;
  /** Read when needed; throws on an unsupported system. */
  readonly release: () => EngineRelease;
  readonly ui: InstallerUi;
  readonly cleanup: CleanupFlag;
  readonly download?: (url: string, options: DownloadOptions) => Promise<Buffer>;
}

export interface EngineInstaller {
  /** Path of the engine, installing it first if the user agrees. Rejects with EngineDeclinedError otherwise. */
  readonly locate: () => Promise<string>;
  /** Offers to install the engine again after it failed to load with `loadError`. */
  readonly reinstall: (loadError: string) => Promise<string>;
  /** The installed engine's path, without asking anything. */
  readonly installed: () => Promise<string | undefined>;
  /** Bytes the engines take on disk. */
  readonly usage: () => Promise<number>;
  /** Deletes the engines; "later" when files in use are left for the next start. */
  readonly remove: () => Promise<'removed' | 'later'>;
  /** Finishes a removal that had to wait. Touches the disk only when there is one. */
  readonly finishCleanup: () => Promise<void>;
}

/** Error texts from the network stack have no full stop. */
const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);

async function readArchive(path: string, release: EngineRelease): Promise<Buffer> {
  // The size is known, so a wrong file is refused without reading it.
  if ((await stat(path)).size !== release.size) throw new EngineIntegrityError();
  return readFile(path);
}

function fileError(error: unknown, release: EngineRelease): Error {
  return error instanceof EngineIntegrityError
    ? new Error(`This file is not the DuckDB engine Data Studio needs, so it was not used. Choose ${archiveName(release)}, from ${release.url}`, { cause: error })
    : new Error(`The DuckDB engine could not be installed from this file: ${errorMessage(error)}`, { cause: error });
}

export function createInstaller(options: InstallerOptions): EngineInstaller {
  const { root, ui, cleanup, download = downloadArchive } = options;
  let running: Promise<string> | undefined;

  const unpack = async (archive: Uint8Array, release: EngineRelease, replace: boolean): Promise<string> => {
    const path = await installEngine(root, release, archive, { replace });
    await cleanup.set(!(await tidyEngines(root, release.version)));
    return path;
  };

  const fromRegistry = (release: EngineRelease, replace: boolean): Promise<string> =>
    ui.withProgress(async (report, signal) => {
      const total = megabytes(release.size);
      report(`0 of ${total}`);
      const archive = await download(release.url, {
        size: release.size,
        signal,
        onProgress: (received) => report(`${Math.floor(received / 1e6)} of ${total}`),
      }).catch((error: unknown) => {
        if (error instanceof EngineDeclinedError) throw error;
        throw new Error(
          `DuckDB could not be downloaded from ${DOWNLOAD_HOST}: ${sentence(errorMessage(error))} Check your connection or proxy settings and try again, or choose "Install from File…".`,
          { cause: error },
        );
      });
      report('Checking and installing…');
      return unpack(archive, release, replace);
    });

  const fromFile = async (release: EngineRelease, replace: boolean): Promise<string> => {
    const path = await ui.pickArchive(release);
    if (!path) throw new EngineDeclinedError();
    try {
      return await ui.withProgress(async (report) => {
        report('Checking and installing…');
        return unpack(await readArchive(path, release), release, replace);
      });
    } catch (error) {
      throw fileError(error, release);
    }
  };

  const ask = async (loadError?: string): Promise<string> => {
    const release = options.release();
    const replace = loadError !== undefined;
    const choice = await ui.ask(release, loadError);
    if (!choice) throw new EngineDeclinedError();
    // Another window may have installed it while the question was open.
    const existing = replace ? undefined : await findEngine(root, release);
    return existing ?? (choice === 'download' ? fromRegistry(release, replace) : fromFile(release, replace));
  };

  /** One question and one install at a time, however many callers need the engine. */
  const once = (start: () => Promise<string>): Promise<string> => {
    running ??= start().finally(() => {
      running = undefined;
    });
    return running;
  };

  const installed = (): Promise<string | undefined> => findEngine(root, options.release());

  return {
    installed,
    locate: () => once(async () => (await installed()) ?? ask()),
    reinstall: (loadError) => once(() => ask(loadError)),
    usage: () => diskUsage(root),
    remove: async () => {
      if (running) throw new Error('DuckDB is being installed. Wait until that has finished.');
      const done = await removeEngines(root, options.release().version);
      await cleanup.set(!done);
      return done ? 'removed' : 'later';
    },
    finishCleanup: async () => {
      if (cleanup.get()) await cleanup.set(!(await tidyEngines(root, options.release().version)));
    },
  };
}
