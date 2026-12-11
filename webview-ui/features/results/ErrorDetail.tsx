import { Alert, Badge, Group, Stack, Text } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import type { QueryErrorDetail } from '../../../src/shared/types';

/** Labelled lines for the parts of an error the server sent. */
export function errorLines(detail: QueryErrorDetail): readonly { readonly label: string; readonly value: string }[] {
  const position =
    detail.line !== undefined ? `line ${detail.line}, column ${detail.column ?? 1}` : detail.position !== undefined ? `character ${detail.position}` : undefined;
  const objects = [
    detail.schema && `schema ${detail.schema}`,
    detail.table && `table ${detail.table}`,
    detail.columnName && `column ${detail.columnName}`,
    detail.constraint && `constraint ${detail.constraint}`,
    detail.dataType && `type ${detail.dataType}`,
  ].filter((v): v is string => Boolean(v));
  const lines = [
    { label: 'Detail', value: detail.detail },
    { label: 'Hint', value: detail.hint },
    { label: 'Position', value: position },
    { label: 'Object', value: objects.length ? objects.join(', ') : undefined },
    { label: 'Context', value: detail.where },
  ];
  return lines.filter((l): l is { label: string; value: string } => typeof l.value === 'string' && l.value !== '');
}

/** Severity, SQLSTATE and errno as small badges. */
export function ErrorCodes({ detail }: { readonly detail: QueryErrorDetail }) {
  return (
    <Group gap={4} wrap="nowrap">
      {detail.severity && (
        <Badge size="xs" color="red" variant="filled">
          {detail.severity}
        </Badge>
      )}
      {detail.sqlState && (
        <Badge size="xs" color="red" variant="light" title="SQLSTATE">
          {detail.sqlState}
        </Badge>
      )}
      {detail.errno !== undefined && (
        <Badge size="xs" color="red" variant="light" title="MySQL error number">
          #{detail.errno}
        </Badge>
      )}
    </Group>
  );
}

export function ErrorDetailLines({ detail }: { readonly detail: QueryErrorDetail }) {
  return (
    <>
      {errorLines(detail).map((line) => (
        <Text key={line.label} size="sm" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          <Text span fw={600} size="sm">
            {line.label}:{' '}
          </Text>
          {line.value}
        </Text>
      ))}
    </>
  );
}

interface QueryErrorAlertProps {
  readonly error: string;
  readonly detail: QueryErrorDetail | null | undefined;
}

/** The failed run's error, with the server's detail, hint and position when it sent them. */
export function QueryErrorAlert({ error, detail }: QueryErrorAlertProps) {
  // The plain text ends with the failed statement, which the detail view leaves out.
  const statement = error.includes('\n\n') ? error.slice(error.indexOf('\n\n') + 2) : '';
  const hasDetail = detail && (detail.sqlState || detail.errno !== undefined || errorLines(detail).length > 0);
  return (
    <Alert
      color="red"
      variant="light"
      radius={0}
      icon={<IconAlertCircle size={18} />}
      title={
        <Group gap={8} wrap="nowrap">
          <span>Query failed</span>
          {hasDetail && <ErrorCodes detail={detail} />}
        </Group>
      }
    >
      {hasDetail ? (
        <Stack gap={2}>
          <Text size="sm" ff="monospace" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {error.split('\n\n')[0]}
          </Text>
          <ErrorDetailLines detail={detail} />
          {statement && (
            <Text size="xs" c="dimmed" ff="monospace" lineClamp={4} style={{ whiteSpace: 'pre-wrap' }}>
              {statement}
            </Text>
          )}
        </Stack>
      ) : (
        <Text size="sm" ff="monospace" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          {error}
        </Text>
      )}
    </Alert>
  );
}
