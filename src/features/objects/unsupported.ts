/** Thrown when a dialect has no such statement; the message is shown to the user as is. */
export class UnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedError';
  }
}
