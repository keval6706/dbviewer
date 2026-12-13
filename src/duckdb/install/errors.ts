/** The user chose not to install DuckDB, or cancelled it. Callers can stay quiet: nothing went wrong. */
export class EngineDeclinedError extends Error {
  override readonly name = 'EngineDeclinedError';

  constructor(message = 'DuckDB is not installed, so this cannot run.') {
    super(message);
  }
}

/** The archive is not byte for byte the one Data Studio expects. It is never extracted or loaded. */
export class EngineIntegrityError extends Error {
  override readonly name = 'EngineIntegrityError';

  constructor() {
    super(
      'The downloaded DuckDB engine does not match the SHA-512 checksum Data Studio expects, so it was deleted and not used. ' +
        'Try again; if this keeps happening, a proxy or security tool may be changing downloads.',
    );
  }
}
