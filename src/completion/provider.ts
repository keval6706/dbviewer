import * as vscode from 'vscode';
import type { ConnectionManager } from '../connections/manager';
import type { EditorConnections } from '../query/editorConnections';
import { splitStatements, statementAt } from '../sql/splitStatements';
import { CompletionCatalog, defaultSchemaFor } from './catalog';
import { completionContext } from './context';
import type { SchemaCache } from './schemaCache';
import { smartCompletions, type StatementAtCaret } from './smartCompletions';
import { parseScope, refByQualifier, visibleRefs, type ScopedRef } from './sqlScope';
import type { SqlSyntax } from '../sql/sqlLexer';

function item(label: string, kind: vscode.CompletionItemKind, detail: string): vscode.CompletionItem {
  const completion = new vscode.CompletionItem(label, kind);
  completion.detail = detail;
  // Sort schema items ahead of the editor's word-based suggestions.
  completion.sortText = `0_${label}`;
  return completion;
}

/** The statement containing `offset` in the document. */
export function statementAtCaret(document: vscode.TextDocument, offset: number, syntax: SqlSyntax): StatementAtCaret {
  const fullText = document.getText();
  const statement = statementAt(splitStatements(fullText, syntax), offset);
  if (!statement || statement.start > offset) {
    return { text: '', start: offset, caret: 0 };
  }
  const end = Math.max(statement.start + statement.text.length, offset);
  return { text: fullText.slice(statement.start, end), start: statement.start, caret: offset - statement.start };
}

/** The catalog of the document's connection, or undefined until the user has connected (typing never connects). */
export function catalogFor(
  document: vscode.TextDocument,
  manager: ConnectionManager,
  editors: EditorConnections,
  cache: SchemaCache,
): CompletionCatalog | undefined {
  const connectionId = editors.get(document);
  if (!connectionId || !manager.isConnected(connectionId)) return undefined;
  const config = manager.config(connectionId);
  const database = editors.database(document);
  const defaultSchema = defaultSchemaFor(config.dialect, database ?? config.database);
  return new CompletionCatalog(cache, { connectionId, database, dialect: config.dialect, defaultSchema });
}

/** Suggests schemas, tables, columns, `*` expansion and foreign-key joins from the SQL file's connection. */
export class SqlCompletionProvider implements vscode.CompletionItemProvider {
  constructor(
    private readonly manager: ConnectionManager,
    private readonly editors: EditorConnections,
    private readonly cache: SchemaCache,
  ) {}

  async provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.CompletionItem[]> {
    const catalog = catalogFor(document, this.manager, this.editors, this.cache);
    if (!catalog) return [];
    const statement = statementAtCaret(document, document.offsetAt(position), catalog.scope.dialect);
    try {
      const smart = await smartCompletions(document, statement, catalog);
      if (smart.exclusive) return smart.items;
      return [...smart.items, ...(await this.schemaItems(statement, catalog))];
    } catch {
      // Suggestions are best effort; a metadata error must not interrupt typing.
      return [];
    }
  }

  private async schemaItems(statement: StatementAtCaret, catalog: CompletionCatalog): Promise<vscode.CompletionItem[]> {
    const context = completionContext(statement.text.slice(0, statement.caret));
    const refs = visibleRefs(parseScope(statement.text, catalog.scope.dialect), statement.caret);
    const schema = catalog.scope.defaultSchema;
    switch (context.kind) {
      case 'table':
        return this.tableItems(catalog, context.schema ?? schema, context.schema === null);
      case 'schemaMember':
        return this.memberItems(catalog, context.qualifier, refs);
      case 'column':
        return this.columnItems(catalog, refs);
    }
  }

  private async tableItems(catalog: CompletionCatalog, schema: string, includeSchemas: boolean): Promise<vscode.CompletionItem[]> {
    const { connectionId, database } = catalog.scope;
    const tables = await this.cache.tables(connectionId, database, schema);
    const items = tables.map((t) =>
      item(t.name, t.kind === 'view' ? vscode.CompletionItemKind.Interface : vscode.CompletionItemKind.Class, `${t.kind} in ${schema}`),
    );
    if (includeSchemas && schema !== 'main') {
      const schemas = await this.cache.schemas(connectionId, database);
      items.push(...schemas.map((s) => item(s, vscode.CompletionItemKind.Module, 'schema')));
    }
    return items;
  }

  /** After `x.`: columns of the table aliased (or named) x, else tables of schema x. */
  private async memberItems(catalog: CompletionCatalog, qualifier: string, refs: readonly ScopedRef[]): Promise<vscode.CompletionItem[]> {
    const ref = refByQualifier(refs, qualifier);
    if (ref) {
      return this.columnsFor(catalog, ref);
    }
    const schemas = await this.cache.schemas(catalog.scope.connectionId, catalog.scope.database);
    if (schemas.some((s) => s.toLowerCase() === qualifier.toLowerCase())) {
      return this.tableItems(catalog, qualifier, false);
    }
    return this.columnsFor(catalog, { ...syntheticRef, table: qualifier, tableRaw: qualifier });
  }

  private async columnItems(catalog: CompletionCatalog, refs: readonly ScopedRef[]): Promise<vscode.CompletionItem[]> {
    const lists = await Promise.all(refs.map((r) => this.columnsFor(catalog, r)));
    const seen = new Set<string>();
    return lists.flat().filter((c) => {
      const key = String(typeof c.label === 'string' ? c.label : c.label.label);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private async columnsFor(catalog: CompletionCatalog, ref: ScopedRef): Promise<vscode.CompletionItem[]> {
    const table = await catalog.resolve(ref);
    if (!table) return [];
    const columns = await this.cache.columns(catalog.scope.connectionId, catalog.scope.database, table.schema, table.name).catch(() => []);
    return columns.map((c) =>
      item(c.name, vscode.CompletionItemKind.Field, `${table.name}.${c.name}: ${c.dataType}${c.isPrimaryKey ? ' (PK)' : ''}`),
    );
  }
}

/** A table named only by a qualifier (`orders.` with no FROM yet). */
const syntheticRef: ScopedRef = {
  schema: null, table: '', alias: null, schemaRaw: null, tableRaw: '', aliasRaw: null,
  kind: 'table', via: 'from', group: 0, start: 0, end: 0,
};
