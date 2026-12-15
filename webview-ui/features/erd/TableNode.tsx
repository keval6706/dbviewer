import { ActionIcon, Tooltip } from '@mantine/core';
import { IconExternalLink, IconKey, IconLink } from '@tabler/icons-react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { memo } from 'react';
import type { ErdTable } from '../../../src/shared/erdProtocol';
import { useBodyPan } from './bodyPan';
import { handleId, type Side } from './graph';

export interface TableNodeData extends Record<string, unknown> {
  readonly table: ErdTable;
  readonly label: string;
  readonly matched: boolean;
  /** Columns of the foreign key under the pointer, on either end. */
  readonly highlighted: readonly string[];
  readonly onOpen: (id: string) => void;
}

export type TableFlowNode = Node<TableNodeData, 'table'>;

const SIDES: readonly { readonly side: Side; readonly position: Position }[] = [
  { side: 'left', position: Position.Left },
  { side: 'right', position: Position.Right },
];

/** Invisible anchor points on both sides of a column row, so edges can attach to either side. */
function ColumnHandles({ column }: { readonly column: string }) {
  return (
    <>
      {SIDES.map(({ side, position }) => (
        <span key={side}>
          <Handle type="source" id={handleId('source', side, column)} position={position} isConnectable={false} className="erd-handle" />
          <Handle type="target" id={handleId('target', side, column)} position={position} isConnectable={false} className="erd-handle" />
        </span>
      ))}
    </>
  );
}

function TableNodeView({ data, selected }: NodeProps<TableFlowNode>) {
  const { table, label, matched, highlighted, onOpen } = data;
  const classes = ['erd-table', matched ? 'erd-match' : '', selected ? 'erd-selected' : ''].filter(Boolean).join(' ');
  const pan = useBodyPan();
  return (
    <div className={classes} title={`${table.schema}.${table.name}`} {...pan}>
      <div className="erd-table-header">
        <span className="erd-table-name">{label}</span>
        <Tooltip label="Open table" withArrow openDelay={400}>
          <ActionIcon
            variant="subtle"
            size="xs"
            className="nodrag"
            aria-label={`Open ${table.name}`}
            onClick={(event) => {
              event.stopPropagation();
              onOpen(table.id);
            }}
          >
            <IconExternalLink size={13} />
          </ActionIcon>
        </Tooltip>
      </div>
      {table.columns.map((column) => (
        <div className={highlighted.includes(column.name) ? 'erd-column erd-column-active' : 'erd-column'} key={column.name}>
          <ColumnHandles column={column.name} />
          <span className="erd-column-icon">
            {column.primaryKey ? <IconKey size={12} className="erd-pk" /> : column.foreignKey ? <IconLink size={12} className="erd-fk" /> : null}
          </span>
          <span className={column.nullable ? 'erd-column-name' : 'erd-column-name erd-not-null'}>{column.name}</span>
          <span className="erd-column-type">{column.dataType}</span>
        </div>
      ))}
      {table.columns.length === 0 ? <div className="erd-column erd-empty">no columns</div> : null}
    </div>
  );
}

export const TableNode = memo(TableNodeView);
