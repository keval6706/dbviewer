// Finds the VS Code the e2e tests run in: VSCODE_PATH, the local macOS install, or a download on CI.
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } from '@vscode/test-electron';
import { existsSync } from 'node:fs';

const MAC_INSTALL = '/Applications/Visual Studio Code.app/Contents/MacOS/Code';

/** VSCODE_PATH wins; on CI (or without a local install) downloads VSCODE_VERSION (default "stable"). */
export async function vscodeExecutable() {
  if (process.env.VSCODE_PATH) {
    return process.env.VSCODE_PATH;
  }
  if (!process.env.CI && existsSync(MAC_INSTALL)) {
    return MAC_INSTALL;
  }
  return downloadAndUnzipVSCode(process.env.VSCODE_VERSION || 'stable');
}

/** The `code` command line of that VS Code, as [command, ...leading args]. */
export function codeCli(executable) {
  return resolveCliArgsFromVSCodeExecutablePath(executable);
}

/** Extra launch arguments: headless Linux CI has no keyring, so secrets use VS Code's basic store there. */
export function platformLaunchArgs() {
  return process.platform === 'linux' ? ['--password-store=basic'] : [];
}

/**
 * Runs the suite in VS Code, then ends this process with the suite's result.
 * Without the explicit exit, a helper process VS Code leaves behind can keep Node alive
 * after the tests have finished, and CI then waits until the job times out.
 */
export async function runTestsAndExit(options) {
  try {
    await runTests(options);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
  process.exit(0);
}
