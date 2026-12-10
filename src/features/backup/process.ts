/**
 * Runs a client tool without a shell and streams its output line by line. Free of VS Code APIs.
 */
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';

/** Thrown when the tool cannot be started at all, usually because it is not installed. */
export class ToolMissingError extends Error {
  constructor(readonly command: string) {
    super(`"${command}" was not found. Install the database client tools, or set the tool's path in Settings (Data Studio › Backup).`);
  }
}

export interface ToolRun {
  readonly command: string;
  readonly args: readonly string[];
  /** Added to the inherited environment. */
  readonly env?: Readonly<Record<string, string>>;
  /** Fed to the tool's stdin (mysql restore). */
  readonly stdinFile?: string;
  readonly onLines: (lines: readonly string[]) => void;
  readonly signal?: AbortSignal;
}

export interface ToolExit {
  readonly exitCode: number | null;
  readonly cancelled: boolean;
}

const KILL_GRACE_MS = 3_000;

/** Splits a byte stream into lines, keeping a partial last line until more arrives. */
export function lineSplitter(emit: (lines: readonly string[]) => void): { push(chunk: Buffer | string): void; flush(): void } {
  let rest = '';
  return {
    push(chunk) {
      const parts = (rest + chunk.toString()).split(/\r?\n/);
      rest = parts.pop() ?? '';
      const lines = parts.filter((line) => line.length > 0);
      if (lines.length) emit(lines);
    },
    flush() {
      if (rest) emit([rest]);
      rest = '';
    },
  };
}

export function runTool(run: ToolRun): Promise<ToolExit> {
  return new Promise((resolve, reject) => {
    if (run.signal?.aborted) {
      resolve({ exitCode: null, cancelled: true });
      return;
    }
    const child = spawn(run.command, [...run.args], {
      shell: false,
      windowsHide: true,
      env: { ...process.env, ...run.env },
      stdio: [run.stdinFile ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    });
    let cancelled = false;
    let killTimer: NodeJS.Timeout | undefined;
    const onAbort = () => {
      cancelled = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => child.kill('SIGKILL'), KILL_GRACE_MS);
    };
    run.signal?.addEventListener('abort', onAbort, { once: true });

    const out = lineSplitter(run.onLines);
    const err = lineSplitter(run.onLines);
    child.stdout?.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr?.on('data', (chunk: Buffer) => err.push(chunk));

    if (run.stdinFile && child.stdin) {
      const input = createReadStream(run.stdinFile);
      input.on('error', (error) => {
        run.onLines([`Cannot read ${run.stdinFile}: ${error.message}`]);
        child.kill('SIGTERM');
      });
      // The tool exiting early (e.g. on the first SQL error) closes stdin; that is reported by the exit code.
      child.stdin.on('error', () => undefined);
      input.pipe(child.stdin);
    }

    const finish = () => {
      run.signal?.removeEventListener('abort', onAbort);
      if (killTimer) clearTimeout(killTimer);
      out.flush();
      err.flush();
    };
    child.on('error', (error: NodeJS.ErrnoException) => {
      finish();
      reject(error.code === 'ENOENT' ? new ToolMissingError(run.command) : error);
    });
    child.on('close', (code) => {
      finish();
      resolve({ exitCode: code, cancelled });
    });
  });
}

/** First line of `<tool> --version`, or a ToolMissingError. Times out so a hung binary cannot block the panel. */
export async function toolVersion(command: string, timeoutMs = 5_000): Promise<string> {
  const lines: string[] = [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const exit = await runTool({ command, args: ['--version'], onLines: (l) => lines.push(...l), signal: controller.signal });
    if (exit.cancelled) throw new Error(`"${command} --version" did not finish in time.`);
    if (exit.exitCode !== 0) throw new Error(lines[0] ?? `"${command} --version" exited with code ${exit.exitCode}.`);
    return lines[0] ?? '';
  } finally {
    clearTimeout(timer);
  }
}
