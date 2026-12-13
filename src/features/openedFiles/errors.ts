export interface OpenFailure {
  readonly message: string;
  readonly detail: string;
}

const BY_CODE: Readonly<Record<string, string>> = {
  EACCES: "Data Studio doesn't have permission to read this file.",
  EPERM: "Data Studio doesn't have permission to read this file.",
  EBUSY: 'The file is locked by another program. Close it there and refresh.',
  ENOENT: 'The file no longer exists.',
  EISDIR: 'This is a folder, not a database file.',
};

/** Explains a file system error; undefined for any other error. */
export function fileSystemMessage(error: unknown): string | undefined {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? BY_CODE[code] : undefined;
}
