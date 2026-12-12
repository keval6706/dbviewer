/**
 * The user pressed Cancel when asked to download DuckDB (EngineDeclinedError). Nothing went wrong, so
 * callers stay quiet. Checked by name, so this module does not depend on the installer.
 */
export function isEngineDeclined(error: unknown): boolean {
  return error instanceof Error && error.name === 'EngineDeclinedError';
}

/** Readable message for anything thrown by drivers, without stack traces. */
export function errorMessage(error: unknown): string {
  if (error instanceof AggregateError && error.errors.length > 0) {
    return errorMessage(error.errors[0]);
  }
  if (error instanceof Error) {
    return error.message || error.name;
  }
  if (typeof error === 'string') {
    return error;
  }
  return 'Unexpected error';
}
