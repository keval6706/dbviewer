import { useRef, useState } from 'react';
import type { CsvFileInfo, CsvHostMessage, CsvOptions, CsvPage, CsvQuery, CsvWebviewMessage } from '../../../src/shared/csvViewerProtocol';
import { postMessage, useMessages } from '../../vscode';

export const send = (message: CsvWebviewMessage): void => postMessage(message);

export type CsvState =
  | { readonly phase: 'loading'; readonly fileName: string }
  | { readonly phase: 'failed'; readonly fileName: string; readonly message: string; readonly canQuery: boolean }
  | { readonly phase: 'ready'; readonly file: CsvFileInfo; readonly page: CsvPage };

export interface CsvFile {
  readonly state: CsvState;
  /** Searching, sorting or reading again; the rows shown before stay until it is done. */
  readonly busy: boolean;
  readonly error: string | null;
  readonly dismissError: () => void;
  /** Changes the last query asked for, so that quick changes after each other add up. */
  readonly ask: (change: Partial<CsvQuery>) => void;
  readonly setOptions: (options: CsvOptions) => void;
}

export function useCsvFile(): CsvFile {
  const [state, setState] = useState<CsvState>({ phase: 'loading', fileName: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef<CsvQuery>({ offset: 0, search: '', sort: null });
  const shown = useRef<CsvQuery>(asked.current);

  const show = (page: CsvPage) => {
    asked.current = page.query;
    shown.current = page.query;
    setBusy(false);
    setError(null);
  };

  useMessages<CsvHostMessage>((message) => {
    switch (message.type) {
      case 'loading':
        setState({ phase: 'loading', fileName: message.fileName });
        return;
      case 'failed':
        setBusy(false);
        setState({ phase: 'failed', fileName: message.fileName, message: message.message, canQuery: message.canQuery });
        return;
      case 'file':
        show(message.page);
        setState({ phase: 'ready', file: message.file, page: message.page });
        return;
      case 'page':
        show(message.page);
        setState((current) => (current.phase === 'ready' ? { ...current, page: message.page } : current));
        return;
      case 'queryFailed':
        asked.current = shown.current;
        setBusy(false);
        setError(message.message);
        return;
    }
  });

  return {
    state,
    busy,
    error,
    dismissError: () => setError(null),
    ask: (change) => {
      asked.current = { ...asked.current, ...change };
      setBusy(true);
      send({ type: 'query', query: asked.current });
    },
    setOptions: (options) => {
      setBusy(true);
      send({ type: 'options', options });
    },
  };
}
