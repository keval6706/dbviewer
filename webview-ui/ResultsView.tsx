import { useState } from 'react';
import type { HostMessage } from '../src/shared/protocol';
import { Grid } from './Grid';
import { post, useHostMessages } from './vscode';

type ResultsMessage = Extract<HostMessage, { type: 'queryResults' }>;

function summary(result: ResultsMessage['results'][number]): string {
  const time = `${result.durationMs.toFixed(0)} ms`;
  if (result.columns.length === 0) {
    return result.affectedRows === null ? `Done in ${time}` : `${result.affectedRows} row(s) affected in ${time}`;
  }
  const more = result.truncated ? ' (truncated; raise dataStudio.maxQueryRows to keep more)' : '';
  return `${result.rows.length} row(s) in ${time}${more}`;
}

export function ResultsView() {
  const [state, setState] = useState<ResultsMessage | null>(null);
  const [active, setActive] = useState(0);

  useHostMessages((message) => {
    if (message.type === 'queryResults') {
      setState(message);
      if (!message.running) {
        // Show the last result that returned rows, which is usually the one people want.
        const withRows = message.results.map((r, i) => (r.columns.length ? i : -1)).filter((i) => i >= 0);
        setActive(withRows.length ? withRows[withRows.length - 1] : Math.max(0, message.results.length - 1));
      }
    }
  });

  if (!state) {
    return <div className="empty">Run a query to see results here.</div>;
  }
  const result = state.results[active];
  return (
    <div className="layout">
      <div className="toolbar">
        {state.running && <span className="badge info">Running…</span>}
        {state.results.length > 1 && (
          <div className="tabs" role="tablist">
            {state.results.map((r, i) => (
              <button key={i} role="tab" aria-selected={i === active} className={i === active ? 'tab active' : 'tab'} onClick={() => setActive(i)}>
                {r.columns.length ? `Result ${i + 1}` : `Statement ${i + 1}`}
              </button>
            ))}
          </div>
        )}
        <span className="spacer" />
        {result && result.columns.length > 0 && (
          <>
            <button onClick={() => post({ type: 'export', format: 'csv', resultIndex: active })}>Export CSV</button>
            <button onClick={() => post({ type: 'export', format: 'json', resultIndex: active })}>Export JSON</button>
          </>
        )}
      </div>
      {state.error && <pre className="error-box">{state.error}</pre>}
      {result && <div className="status">{summary(result)}</div>}
      {result && result.columns.length > 0 && (
        <Grid columns={result.columns} rows={result.rows.map((cells, i) => ({ key: String(i), cells }))} />
      )}
    </div>
  );
}
