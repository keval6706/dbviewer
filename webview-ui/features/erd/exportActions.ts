/** Export actions of the ER diagram toolbar: each one sends the host what it needs to save or copy. */
import { notifications } from '@mantine/notifications';
import type { ErdModel, ErdWebviewMessage } from '../../../src/shared/erdProtocol';
import { postMessage } from '../../vscode';
import { renderPng } from './pngExport';
import { buildSvg, type PlacedTable, type SvgColors } from './svgExport';

export type ErdExportKind = 'svg' | 'png' | 'mermaid' | 'plantuml' | 'copyMermaid';

/** What is on screen: placed tables of the visible part of the diagram. */
export interface ExportView {
  readonly model: ErdModel;
  readonly tables: readonly PlacedTable[];
  readonly visible: ReadonlySet<string>;
  readonly colors: SvgColors;
}

function fileName(model: ErdModel): string {
  return model.title.replace(/^ER: /, '');
}

function visibleSvg(view: ExportView): string {
  const relations = view.model.relations.filter((r) => view.visible.has(r.sourceTable) && view.visible.has(r.targetTable));
  return buildSvg(view.tables, relations, view.colors);
}

async function exportPng(view: ExportView): Promise<void> {
  try {
    const dataUrl = await renderPng(visibleSvg(view));
    postMessage<ErdWebviewMessage>({ type: 'exportPng', dataUrl, fileName: fileName(view.model) });
  } catch (error) {
    notifications.show({ color: 'red', message: error instanceof Error ? error.message : 'The PNG could not be made.', autoClose: 8000 });
  }
}

function exportText(view: ExportView, format: 'mermaid' | 'plantuml', action: 'save' | 'copy'): void {
  postMessage<ErdWebviewMessage>({ type: 'exportText', format, action, tableIds: [...view.visible], fileName: fileName(view.model) });
}

/** Runs one export of the visible tables. */
export async function runExport(kind: ErdExportKind, view: ExportView): Promise<void> {
  switch (kind) {
    case 'svg':
      postMessage<ErdWebviewMessage>({ type: 'exportSvg', svg: visibleSvg(view), fileName: fileName(view.model) });
      return;
    case 'png':
      return exportPng(view);
    case 'mermaid':
      return exportText(view, 'mermaid', 'save');
    case 'plantuml':
      return exportText(view, 'plantuml', 'save');
    case 'copyMermaid':
      return exportText(view, 'mermaid', 'copy');
  }
}
