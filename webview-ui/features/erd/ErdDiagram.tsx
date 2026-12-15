import '@xyflow/react/dist/style.css';
import './erd.css';
import { Background, Controls, MarkerType, MiniMap, ReactFlow, useNodesInitialized, useNodesState, useReactFlow, type Edge, type NodeTypes } from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ErdModel, ErdWebviewMessage } from '../../../src/shared/erdProtocol';
import { postMessage } from '../../vscode';
import { ErdToolbar } from './ErdToolbar';
import { runExport, type ErdExportKind } from './exportActions';
import { edgeSides, handleId, matchTables, relationColumns, relationLabel, tableLabel, visibleTableIds, type ViewFilter } from './graph';
import { TABLE_DRAG_HANDLE } from './bodyPan';
import { estimateTableSize, layoutDiagram, type Size } from './layout';
import type { SvgColors } from './svgExport';
import { TableNode, type TableFlowNode } from './TableNode';

const nodeTypes: NodeTypes = { table: TableNode };
const NO_FILTER: ViewFilter = { schemas: [], focus: null };
const NONE: readonly string[] = [];

function openTable(id: string): void {
  postMessage<ErdWebviewMessage>({ type: 'openTable', tableId: id });
}

function sizeOf(node: TableFlowNode): Size {
  const estimate = estimateTableSize(node.data.label, node.data.table.columns);
  return { width: node.measured?.width ?? estimate.width, height: node.measured?.height ?? estimate.height };
}

/** Lays out `nodes` that are in `ids`, keeping the rest where they are. */
function arrange(nodes: readonly TableFlowNode[], ids: ReadonlySet<string>, model: ErdModel): TableFlowNode[] {
  const shown = nodes.filter((n) => ids.has(n.id));
  const edges = model.relations.map((r) => ({ source: r.sourceTable, target: r.targetTable }));
  const positions = layoutDiagram(shown.map((n) => ({ id: n.id, ...sizeOf(n) })), edges);
  return nodes.map((n) => {
    const position = positions.get(n.id);
    return { ...n, hidden: !ids.has(n.id), ...(position ? { position } : {}) };
  });
}

function initialNodes(model: ErdModel): TableFlowNode[] {
  const nodes: TableFlowNode[] = model.tables.map((table) => ({
    id: table.id,
    type: 'table',
    position: { x: 0, y: 0 },
    // Move a table by its title bar; dragging the rest of it pans the diagram.
    dragHandle: TABLE_DRAG_HANDLE,
    data: { table, label: tableLabel(model, table), matched: false, highlighted: NONE, onOpen: openTable },
  }));
  return arrange(nodes, new Set(nodes.map((n) => n.id)), model);
}

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function themeColors(): SvgColors {
  return {
    background: cssVar('--vscode-editor-background', '#ffffff'),
    node: cssVar('--vscode-editorWidget-background', '#f3f3f3'),
    header: cssVar('--vscode-sideBarSectionHeader-background', '#e0e0e0'),
    border: cssVar('--vscode-editorWidget-border', '#999999'),
    text: cssVar('--vscode-foreground', '#222222'),
    muted: cssVar('--vscode-descriptionForeground', '#777777'),
    edge: cssVar('--vscode-editorLineNumber-foreground', '#888888'),
    key: cssVar('--vscode-editorWarning-foreground', '#b58900'),
  };
}

/** Edges follow node positions, so they always leave from the side facing the other table. */
function useEdges(model: ErdModel, nodes: readonly TableFlowNode[], visible: ReadonlySet<string>, hovered: string | null): Edge[] {
  return useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    // A selected table that the filter hides should not dim the edges that are shown.
    const selected = nodes.find((n) => n.selected && visible.has(n.id))?.id;
    return model.relations.flatMap((r) => {
      const source = byId.get(r.sourceTable);
      const target = byId.get(r.targetTable);
      if (!source || !target) return [];
      const centre = (n: TableFlowNode) => n.position.x + sizeOf(n).width / 2;
      const sides = edgeSides(centre(source), centre(target));
      const touches = r.id === hovered || (selected !== undefined && (r.sourceTable === selected || r.targetTable === selected));
      const label = relationLabel(r);
      return [
        {
          id: r.id,
          source: r.sourceTable,
          target: r.targetTable,
          sourceHandle: handleId('source', sides.source, r.sourceColumns[0] ?? ''),
          targetHandle: handleId('target', sides.target, r.targetColumns[0] ?? ''),
          markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
          hidden: !visible.has(r.sourceTable) || !visible.has(r.targetTable),
          className: touches ? 'erd-edge-active' : selected ? 'erd-edge-dim' : undefined,
          // Composite keys are one edge, labelled with every column pair.
          ...(label ? { label, labelShowBg: true, labelBgPadding: [4, 2] as [number, number], labelBgBorderRadius: 3 } : {}),
          ariaLabel: `${r.name}: ${r.sourceColumns.join(', ')} → ${r.targetColumns.join(', ')}`,
          focusable: false,
        },
      ];
    });
  }, [model, nodes, visible, hovered]);
}

export interface ErdDiagramProps {
  readonly model: ErdModel;
  readonly onReload: () => void;
}

export function ErdDiagram({ model, onReload }: ErdDiagramProps) {
  const flow = useReactFlow<TableFlowNode, Edge>();
  const [nodes, setNodes, onNodesChange] = useNodesState<TableFlowNode>(useMemo(() => initialNodes(model), [model]));
  const [filter, setFilter] = useState<ViewFilter>(NO_FILTER);
  const [search, setSearch] = useState('');
  const visible = useMemo(() => visibleTableIds(model, filter), [model, filter]);
  const matches = useMemo(() => matchTables(model, search), [model, search]);
  const [hovered, setHovered] = useState<string | null>(null);
  const edges = useEdges(model, nodes, visible, hovered);

  const fit = useCallback(
    (ids?: ReadonlySet<string>) => {
      // Wait a frame so React Flow has applied the new positions before fitting.
      requestAnimationFrame(() => {
        void flow.fitView({ nodes: ids ? [...ids].map((id) => ({ id })) : undefined, padding: 0.15, duration: 300, maxZoom: 1.2 });
      });
    },
    [flow],
  );

  // The first layout uses estimated sizes; once the browser has measured every table, lay out again.
  const measured = useNodesInitialized();
  const remeasured = useRef(false);
  useEffect(() => {
    if (measured && !remeasured.current) {
      remeasured.current = true;
      setNodes((current) => arrange(current, visible, model));
      fit(visible);
    }
  }, [measured, visible, model, setNodes, fit]);

  useEffect(() => {
    setNodes((current) => current.map((n) => (n.data.matched === matches.has(n.id) ? n : { ...n, data: { ...n.data, matched: matches.has(n.id) } })));
  }, [matches, setNodes]);

  // Hovering a foreign key highlights all its columns on both tables.
  useEffect(() => {
    const columns = relationColumns(model, new Set(hovered ? [hovered] : []));
    setNodes((current) =>
      current.map((n) => {
        const next = columns.get(n.id);
        const highlighted = next ? [...next] : NONE;
        return n.data.highlighted.length === 0 && highlighted.length === 0 ? n : { ...n, data: { ...n.data, highlighted } };
      }),
    );
  }, [hovered, model, setNodes]);

  const applyFilter = (next: ViewFilter) => {
    const ids = visibleTableIds(model, next);
    setFilter(next);
    setNodes((current) => arrange(current, ids, model));
    fit(ids);
  };

  const exportDiagram = (kind: ErdExportKind) => {
    const tables = nodes
      .filter((n) => visible.has(n.id))
      .map((n) => ({ id: n.id, label: n.data.label, columns: n.data.table.columns, x: n.position.x, y: n.position.y, ...sizeOf(n) }));
    void runExport(kind, { model, tables, visible, colors: themeColors() });
  };

  return (
    <div className="erd-root">
      <ErdToolbar
        model={model}
        filter={filter}
        search={search}
        matchCount={matches.size}
        visibleCount={visible.size}
        onFilter={applyFilter}
        onSearch={setSearch}
        onShowMatches={() => (matches.size ? fit(matches) : undefined)}
        onArrange={() => {
          setNodes((current) => arrange(current, visible, model));
          fit(visible);
        }}
        onFit={() => fit(visible)}
        onExport={exportDiagram}
        onReload={onReload}
      />
      <ReactFlow<TableFlowNode, Edge>
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeDoubleClick={(_, node) => openTable(node.id)}
        onEdgeMouseEnter={(_, edge) => setHovered(edge.id)}
        onEdgeMouseLeave={() => setHovered(null)}
        nodesConnectable={false}
        edgesFocusable={false}
        zoomOnDoubleClick={false}
        minZoom={0.05}
        maxZoom={2}
        fitView
        onlyRenderVisibleElements={model.tables.length > 80}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} size={1} />
        <Controls showInteractive={false} />
        <MiniMap pannable zoomable nodeStrokeWidth={2} />
      </ReactFlow>
    </div>
  );
}
