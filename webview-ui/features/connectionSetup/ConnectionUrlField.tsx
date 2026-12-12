import { Button, TextInput } from '@mantine/core';
import { IconLink } from '@tabler/icons-react';
import { useState } from 'react';
import { parseConnectionUrl, type ParsedConnectionUrl } from '../../../src/shared/connectionUrl';

interface ConnectionUrlFieldProps {
  readonly disabled: boolean;
  readonly onApply: (parsed: ParsedConnectionUrl) => void;
}

/**
 * Paste a connection URL to fill the form. Parsing happens here in the webview, so the password in
 * the URL only ever reaches the password field. The input is cleared once applied.
 */
export function ConnectionUrlField({ disabled, onApply }: ConnectionUrlFieldProps) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);

  const apply = (text: string) => {
    const result = parseConnectionUrl(text);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onApply(result.value);
    setUrl('');
    setError(null);
    setApplied(true);
  };

  return (
    <TextInput
      label="Connection URL"
      placeholder="postgres://user:password@host:5432/db?sslmode=require"
      description={
        applied
          ? 'Fields filled from the URL. Check them, then test or save.'
          : 'Optional. Paste a postgres://, mysql://, mariadb://, sqlite:///path or duckdb:///path URL to fill the fields below.'
      }
      type="password"
      autoComplete="off"
      spellCheck={false}
      disabled={disabled}
      value={url}
      error={error}
      leftSection={<IconLink size={16} />}
      rightSectionWidth={64}
      rightSection={
        <Button size="compact-xs" variant="default" disabled={disabled || url.trim() === ''} onClick={() => apply(url)}>
          Fill
        </Button>
      }
      onChange={(event) => {
        setUrl(event.currentTarget.value);
        setError(null);
        setApplied(false);
      }}
      onPaste={(event) => {
        // Pasting a whole URL into an empty field fills the form right away.
        const pasted = event.clipboardData.getData('text');
        if (url === '' && parseConnectionUrl(pasted).ok) {
          event.preventDefault();
          apply(pasted);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          // Enter fills from the URL instead of submitting the whole form.
          event.preventDefault();
          if (url.trim()) apply(url);
        }
      }}
    />
  );
}
