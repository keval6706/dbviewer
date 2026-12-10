import * as vscode from 'vscode';
import type { ConnectionManager } from '../connections/manager';
import type { EditorConnections } from '../query/editorConnections';
import { splitStatements, statementAt } from '../sql/splitStatements';
import { completionContext, findTableReferences, type TableReference } from './context';
import type { SchemaCache } from './schemaCache';

function defaultSchema(dialect: string, database: string): string {
  if (dialect === 'postgres') return 'public';
  if (dialect === 'mysql') return database;
  return 'main';
}

interface CacheScope {
  readonly connectionId: string;
  readonly database: string | undefined;
}

function item(label: string, kind: vscode.CompletionItemKind, detail: string): vscode.CompletionItem {
  const completion = new vscode.CompletionItem(label, kind);
  completion.detail = detail;
  // Sort schema items ahead of the editor's word-based suggestions.
  completion.sortText = `0_${label}`;
  return completion;
}

/** Suggests schemas, tables and columns from the SQL file's connection. Only works once connected. */
export class SqlCompletionProvider implements vscode.CompletionItemProvider {
  constructor(
    private readonly manager: ConnectionManager,
    private readonly editors: EditorConnections,
    private readonly cache: SchemaCache,
  ) {}

  async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.CompletionItem[]> {
    const connectionId = this.editors.get(document);
    const database = this.editors.database(document);
    // Never open a connection just because someone typed; wait until the user has connected.
    if (!connectionId || !this.manager.isConnected(connectionId)) {
      return [];
    }
    const config = this.manager.config(connectionId);
    const fullText = document.getText();
    const offset = document.offsetAt(position);
    const statement = statementAt(splitStatements(fullText, config.dialect === 'mysql'), offset);
    const statementStart = statement && statement.start <= offset ? statement.start : offset;
    const before = fullText.slice(statementStart, offset);
    const statementText = statement?.text ?? before;
    const schema = defaultSchema(config.dialect, config.database);
    const context = completionContext(before);

    try {
      switch (context.kind) {
        case 'table':
          return this.tableItems({ connectionId, database }, context.schema ?? schema, context.schema === null);
        case 'schemaMember':
          return this.memberItems({ connectionId, database }, schema, context.qualifier, findTableReferences(statementText));
        case 'column':
          return this.columnItems({ connectionId, database }, schema, findTableReferences(statementText));
      }
    } catch {
      // Suggestions are best effort; a metadata error must not interrupt typing.
      return [];
    }
  }

  private async tableItems(scope: CacheScope, schema: string, includeSchemas: boolean): Promise<vscode.CompletionItem[]> {
    const tables = await this.cache.tables(scope.connectionId, scope.database, schema);
    const items = tables.map((t) =>
      item(t.name, t.kind === 'view' ? vscode.CompletionItemKind.Interface : vscode.CompletionItemKind.Class, `${t.kind} in ${schema}`),
    );
    if (includeSchemas && schema !== 'main') {
      const schemas = await this.cache.schemas(scope.connectionId, scope.database);
      items.push(...schemas.map((s) => item(s, vscode.CompletionItemKind.Module, 'schema')));
    }
    return items;
  }

  private async memberItems(
    scope: CacheScope,
    schema: string,
    qualifier: string,
    refs: readonly TableReference[],
  ): Promise<vscode.CompletionItem[]> {
    const lower = qualifier.toLowerCase();
    const ref = refs.find((r) => r.alias?.toLowerCase() === lower) ?? refs.find((r) => r.table.toLowerCase() === lower);
    if (ref) {
      return this.columnsFor(scope, ref.schema ?? schema, ref.table);
    }
    const schemas = await this.cache.schemas(scope.connectionId, scope.database);
    if (schemas.some((s) => s.toLowerCase() === lower)) {
      return this.tableItems(scope, qualifier, false);
    }
    return this.columnsFor(scope, schema, qualifier);
  }

  private async columnItems(scope: CacheScope, schema: string, refs: readonly TableReference[]): Promise<vscode.CompletionItem[]> {
    const lists = await Promise.all(refs.map((r) => this.columnsFor(scope, r.schema ?? schema, r.table)));
    const seen = new Set<string>();
    return lists.flat().filter((c) => {
      const key = String(typeof c.label === 'string' ? c.label : c.label.label);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private async columnsFor(scope: CacheScope, schema: string, table: string): Promise<vscode.CompletionItem[]> {
    const columns = await this.cache.columns(scope.connectionId, scope.database, schema, table).catch(() => []);
    return columns.map((c) =>
      item(c.name, vscode.CompletionItemKind.Field, `${table}.${c.name}: ${c.dataType}${c.isPrimaryKey ? ' (PK)' : ''}`),
    );
  }
}
