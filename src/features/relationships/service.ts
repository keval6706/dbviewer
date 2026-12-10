import type { DatabaseAdapter } from '../../adapters/types';
import type { HostMessage, ReferencingKey, TableQuery } from '../../shared/protocol';
import type { TableRef } from '../../shared/types';
import { validateTableQuery } from '../../sql/filters';
import { errorMessage } from '../../util/errors';
import { log } from '../../util/log';
import { REFERENCE_COUNT_TIMEOUT_MS, buildReferenceCount, childTable, referencingRowsQuery, validateKeyValues } from './referenceQueries';
import { findReferencingKeys } from './referencingKeys';

export interface RelationshipDeps {
  readonly table: TableRef;
  readonly adapter: () => Promise<DatabaseAdapter>;
  readonly post: (message: HostMessage) => void;
  /** Opens a table tab with a query (TablePanel.show). */
  readonly open: (table: TableRef, query: TableQuery) => void;
  readonly showError: (message: string) => void;
}

/** Host side of "Referenced by" for one table tab. Every id and value from the webview is validated. */
export class RelationshipService {
  private keys: ReferencingKey[] | undefined;

  constructor(private readonly deps: RelationshipDeps) {}

  async loadKeys(): Promise<void> {
    try {
      this.keys ??= await findReferencingKeys(await this.deps.adapter(), this.deps.table);
      this.deps.post({ type: 'referencedBy', keys: this.keys, error: null });
    } catch (error) {
      log.warn(`Listing references to ${this.deps.table.name} failed: ${errorMessage(error)}`);
      this.deps.post({ type: 'referencedBy', keys: [], error: errorMessage(error) });
    }
  }

  private key(rawId: unknown): ReferencingKey {
    const key = typeof rawId === 'string' ? this.keys?.find((k) => k.id === rawId) : undefined;
    if (!key) throw new Error('That relationship is no longer known; reopen the inspector.');
    return key;
  }

  async count(rawRequestId: unknown, rawKeyId: unknown, rawValues: unknown): Promise<void> {
    const requestId = Number.isSafeInteger(rawRequestId) ? (rawRequestId as number) : -1;
    const keyId = typeof rawKeyId === 'string' ? rawKeyId : '';
    try {
      const key = this.key(rawKeyId);
      const adapter = await this.deps.adapter();
      const statement = buildReferenceCount(adapter.dialect, key, validateKeyValues(key, rawValues));
      if (!statement) {
        this.deps.post({ type: 'referenceCount', requestId, keyId, count: 0, error: null });
        return;
      }
      const result = await adapter.query(statement.sql, statement.params, { maxRows: 1, timeoutMs: REFERENCE_COUNT_TIMEOUT_MS });
      const count = Number(result.rows[0]?.[0] ?? 0);
      this.deps.post({ type: 'referenceCount', requestId, keyId, count, error: null });
    } catch (error) {
      this.deps.post({ type: 'referenceCount', requestId, keyId, count: null, error: errorMessage(error) });
    }
  }

  async openReferencing(rawKeyId: unknown, rawValues: unknown): Promise<void> {
    try {
      const key = this.key(rawKeyId);
      const values = validateKeyValues(key, rawValues);
      if (values.some((v) => v === null)) {
        throw new Error('This row has a NULL key, so no rows can reference it.');
      }
      const table = childTable(key);
      // The child columns must exist, or the filter would silently match nothing.
      const columns = await (await this.deps.adapter()).listColumns(table);
      const query = validateTableQuery(referencingRowsQuery(key, values), columns);
      this.deps.open(table, query);
    } catch (error) {
      const message = `Cannot open the referencing rows: ${errorMessage(error)}`;
      log.warn(message);
      this.deps.showError(message);
    }
  }
}
