import type { ServerMessage } from '../shared/types';

/** One row of SHOW WARNINGS (Level, Code, Message) as a Messages-tab entry. */
export function warningToMessage(row: Readonly<Record<string, unknown>>): ServerMessage {
  return {
    severity: String(row.Level ?? 'Warning'),
    code: row.Code === undefined || row.Code === null ? null : String(row.Code),
    message: String(row.Message ?? ''),
    at: Date.now(),
  };
}
