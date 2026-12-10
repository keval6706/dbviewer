export interface PreviewDialogProps {
  readonly statements: readonly string[];
  readonly error: string | null;
  readonly busy: boolean;
  readonly onApply: () => void;
  readonly onCancel: () => void;
}

/** Shows the exact SQL that will run, in one transaction, before anything is saved. */
export function PreviewDialog({ statements, error, busy, onApply, onCancel }: PreviewDialogProps) {
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="preview-title">
      <div className="modal">
        <h2 id="preview-title">Review changes</h2>
        <p className="muted">
          {statements.length} statement(s) will run in one transaction. If any fails, none are saved.
        </p>
        {statements.length > 0 && <pre className="sql-preview">{statements.join(';\n') + ';'}</pre>}
        {error && <pre className="error-box">{error}</pre>}
        <div className="modal-actions">
          <button onClick={onCancel} disabled={busy}>Back to Editing</button>
          <button className="primary" onClick={onApply} disabled={busy || statements.length === 0}>
            {busy ? 'Saving…' : 'Apply Changes'}
          </button>
        </div>
      </div>
    </div>
  );
}
