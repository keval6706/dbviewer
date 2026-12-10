import { useState, type ReactNode } from 'react';
import type { ConnectionFormValues, HostMessage } from '../src/shared/protocol';
import type { Dialect } from '../src/shared/types';
import { post, useHostMessages } from './vscode';

type Form = Extract<HostMessage, { type: 'connectionForm' }>;
type Status = Extract<HostMessage, { type: 'formStatus' }> | null;

const DEFAULT_PORT: Record<Dialect, string> = { postgres: '5432', mysql: '3306', sqlite: '' };

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}

export function ConnectionForm() {
  const [form, setForm] = useState<Form | null>(null);
  const [values, setValues] = useState<ConnectionFormValues | null>(null);
  const [status, setStatus] = useState<Status>(null);

  useHostMessages((message) => {
    if (message.type === 'connectionForm') {
      setForm(message);
      setValues(message.values);
    } else if (message.type === 'formStatus') {
      setStatus(message);
    } else if (message.type === 'pickedPath') {
      setValues((v) => (v ? { ...v, [message.field]: message.path } : v));
    }
  });

  if (!form || !values) {
    return <div className="empty">Loading…</div>;
  }

  const set = <K extends keyof ConnectionFormValues>(key: K, value: ConnectionFormValues[K]) =>
    setValues({ ...values, [key]: value });

  const changeDialect = (dialect: Dialect) => {
    const portWasDefault = values.port === DEFAULT_PORT[values.dialect] || values.port === '';
    setValues({ ...values, dialect, port: portWasDefault ? DEFAULT_PORT[dialect] : values.port });
  };

  const keepHint = (has: boolean) => (!form.isNew && has ? 'Leave empty to keep the saved value.' : undefined);
  const network = values.dialect !== 'sqlite';

  return (
    <form
      className="conn-form"
      onSubmit={(e) => {
        e.preventDefault();
        post({ type: 'saveConnection', values });
      }}
    >
      <h1>{form.isNew ? 'New Connection' : `Edit ${form.values.name}`}</h1>

      <Field label="Name">
        <input value={values.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Staging Postgres" required />
      </Field>

      <Field label="Database type">
        <select value={values.dialect} onChange={(e) => changeDialect(e.target.value as Dialect)}>
          <option value="postgres">PostgreSQL</option>
          <option value="mysql">MySQL / MariaDB</option>
          <option value="sqlite">SQLite</option>
        </select>
      </Field>

      {!network && (
        <Field label="Database file" hint="A new empty database is created if the file does not exist.">
          <div className="row">
            <input value={values.filePath} onChange={(e) => set('filePath', e.target.value)} placeholder="/path/to/app.db" />
            <button type="button" onClick={() => post({ type: 'pickPath', field: 'filePath', dialect: values.dialect })}>Browse…</button>
          </div>
        </Field>
      )}

      {network && (
        <>
          <div className="row">
            <Field label="Host">
              <input value={values.host} onChange={(e) => set('host', e.target.value)} />
            </Field>
            <Field label="Port">
              <input className="narrow" value={values.port} onChange={(e) => set('port', e.target.value)} inputMode="numeric" />
            </Field>
          </div>
          <div className="row">
            <Field label="User">
              <input value={values.user} onChange={(e) => set('user', e.target.value)} autoComplete="off" />
            </Field>
            <Field label="Password" hint={keepHint(form.hasPassword)}>
              <input
                type="password"
                value={values.password}
                disabled={values.clearPassword}
                onChange={(e) => set('password', e.target.value)}
                autoComplete="new-password"
              />
              {!form.isNew && form.hasPassword && (
                <label className="check">
                  <input type="checkbox" checked={values.clearPassword} onChange={(e) => set('clearPassword', e.target.checked)} />
                  Remove saved password
                </label>
              )}
            </Field>
          </div>
          <Field label="Database" hint={values.dialect === 'mysql' ? 'Optional. Leave empty to list every database.' : undefined}>
            <input value={values.database} onChange={(e) => set('database', e.target.value)} />
          </Field>
          <label className="check">
            <input type="checkbox" checked={values.ssl} onChange={(e) => set('ssl', e.target.checked)} />
            Use SSL/TLS
          </label>
          {values.ssl && (
            <label className="check indent">
              <input type="checkbox" checked={values.sslVerify} onChange={(e) => set('sslVerify', e.target.checked)} />
              Verify the server certificate (turn off only for self-signed certificates on networks you trust)
            </label>
          )}

          <fieldset>
            <legend>
              <label className="check">
                <input type="checkbox" checked={values.useSsh} onChange={(e) => set('useSsh', e.target.checked)} />
                Connect through an SSH tunnel
              </label>
            </legend>
            {values.useSsh && (
              <>
                <div className="row">
                  <Field label="SSH host">
                    <input value={values.sshHost} onChange={(e) => set('sshHost', e.target.value)} />
                  </Field>
                  <Field label="SSH port">
                    <input className="narrow" value={values.sshPort} onChange={(e) => set('sshPort', e.target.value)} inputMode="numeric" />
                  </Field>
                </div>
                <div className="row">
                  <Field label="SSH user">
                    <input value={values.sshUser} onChange={(e) => set('sshUser', e.target.value)} />
                  </Field>
                  <Field label="Authentication">
                    <select value={values.sshAuth} onChange={(e) => set('sshAuth', e.target.value as 'password' | 'privateKey')}>
                      <option value="password">Password</option>
                      <option value="privateKey">Private key</option>
                    </select>
                  </Field>
                </div>
                {values.sshAuth === 'privateKey' && (
                  <Field label="Private key file">
                    <div className="row">
                      <input value={values.sshKeyPath} onChange={(e) => set('sshKeyPath', e.target.value)} placeholder="~/.ssh/id_ed25519" />
                      <button type="button" onClick={() => post({ type: 'pickPath', field: 'sshKeyPath', dialect: values.dialect })}>Browse…</button>
                    </div>
                  </Field>
                )}
                <Field label={values.sshAuth === 'privateKey' ? 'Key passphrase' : 'SSH password'} hint={keepHint(form.hasSshSecret)}>
                  <input
                    type="password"
                    value={values.sshSecret}
                    disabled={values.clearSshSecret}
                    onChange={(e) => set('sshSecret', e.target.value)}
                    autoComplete="new-password"
                  />
                  {!form.isNew && form.hasSshSecret && (
                    <label className="check">
                      <input type="checkbox" checked={values.clearSshSecret} onChange={(e) => set('clearSshSecret', e.target.checked)} />
                      Remove saved {values.sshAuth === 'privateKey' ? 'passphrase' : 'password'}
                    </label>
                  )}
                </Field>
                <small className="muted">
                  Host and port above are resolved from the SSH server. The first time you connect you are asked to confirm the server's key.
                </small>
              </>
            )}
          </fieldset>
        </>
      )}

      {status && (
        <div className={`status ${status.kind}`} role="status">
          {status.messages.map((m) => (
            <div key={m}>{m}</div>
          ))}
        </div>
      )}

      <div className="modal-actions">
        <button type="button" onClick={() => post({ type: 'testConnection', values })}>Test Connection</button>
        <button type="submit" className="primary">Save</button>
      </div>
    </form>
  );
}
