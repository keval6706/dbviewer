import type pg from 'pg';
import type { ServerMessage } from '../shared/types';
import type { FlowControl } from './rowFeeder';

/** Column names of a pg result (or none). */
export function fieldNames(result: unknown): string[] {
  const fields = (result as { fields?: readonly { name: string }[] } | undefined)?.fields ?? [];
  return fields.map((f) => f.name);
}

/** Pausing the client's socket stops pg from reading (and emitting) further rows. */
export function socketFlow(client: pg.Client): FlowControl {
  const stream = (client as unknown as { connection?: { stream?: { pause(): void; resume(): void } } }).connection?.stream;
  return { pause: () => stream?.pause(), resume: () => stream?.resume() };
}

/** The fields of pg's NoticeMessage that the Messages tab uses (the class is not exported by pg). */
export interface PgNotice {
  readonly severity?: string;
  readonly code?: string;
  readonly message?: string;
  readonly detail?: string;
  readonly hint?: string;
}

/** A RAISE NOTICE / WARNING / INFO from the server, as shown in the Messages tab. */
export function noticeToMessage(notice: PgNotice): ServerMessage {
  return {
    severity: notice.severity ?? 'NOTICE',
    code: notice.code ?? null,
    message: notice.message ?? '',
    ...(notice.detail ? { detail: notice.detail } : {}),
    ...(notice.hint ? { hint: notice.hint } : {}),
    at: Date.now(),
  };
}
