import { describe, expect, it } from 'vitest';
import { normalizeHost } from '../../src/shared/connectionRules';
import { parseConnectionForm } from '../../src/shared/connectionSchema';
import type { ConnectionFormValues } from '../../src/shared/protocol';

const base: ConnectionFormValues = {
  id: 'abc',
  name: 'Local',
  dialect: 'postgres',
  host: 'localhost',
  port: '5432',
  user: 'app',
  database: 'app',
  ssl: false,
  sslVerify: true,
  environment: 'none',
  readOnly: false,
  filePath: '',
  useSsh: false,
  sshHost: '',
  sshPort: '22',
  sshUser: '',
  sshAuth: 'password',
  sshKeyPath: '',
  password: '',
  sshSecret: '',
  clearPassword: false,
  clearSshSecret: false,
};

function errorsFor(values: Partial<ConnectionFormValues>) {
  const result = parseConnectionForm({ ...base, ...values });
  return result.ok ? {} : result.fieldErrors;
}

describe('parseConnectionForm', () => {
  it('accepts a valid Postgres connection', () => {
    expect(parseConnectionForm(base).ok).toBe(true);
  });

  it('requires a name and caps its length', () => {
    expect(errorsFor({ name: '  ' }).name).toBe('Name is required');
    expect(errorsFor({ name: 'x'.repeat(65) }).name).toMatch(/at most 64/);
  });

  it.each(['db.internal', '10.0.0.5', '::1', '[::1]', 'fe80::1%en0', '[fe80::1%en0]', 'my_db-1', 'localhost'])('accepts host %s', (host) => {
    expect(errorsFor({ host }).host).toBeUndefined();
  });

  it.each([
    ['postgres://db', /scheme/],
    ['me@db', /user in its own field/],
    ['db/app', /without a path/],
    ['db host', /not a valid/],
    ['dead:5432', /port in its own field/],
    ['db.internal:5432', /port in its own field/],
    ['[::1', /not a valid/],
    [':', /not a valid/],
    ['', /required/],
  ])('rejects host %s', (host, message) => {
    expect(errorsFor({ host }).host).toMatch(message);
  });

  it.each([['0', /between/], ['70000', /between/], ['54a', /whole number/], ['', /required/]])('rejects port %s', (port, message) => {
    expect(errorsFor({ port }).port).toMatch(message);
  });

  it('treats the database as optional, since every database on the server is listed', () => {
    expect(errorsFor({ database: '' }).database).toBeUndefined();
    expect(errorsFor({ dialect: 'mysql', database: '' }).database).toBeUndefined();
    expect(errorsFor({ database: 'x'.repeat(300) }).database).toMatch(/at most/);
  });

  it('checks SQLite paths and ignores network fields', () => {
    expect(errorsFor({ dialect: 'sqlite', host: '', user: '', filePath: 'app.db' }).filePath).toMatch(/full path/);
    expect(parseConnectionForm({ ...base, dialect: 'sqlite', host: '', user: '', filePath: '/data/app.db' }).ok).toBe(true);
    expect(parseConnectionForm({ ...base, dialect: 'sqlite', filePath: '~/app.db' }).ok).toBe(true);
    expect(parseConnectionForm({ ...base, dialect: 'sqlite', filePath: 'C:\\data\\app.db' }).ok).toBe(true);
  });

  it('validates SSH fields only when the tunnel is on', () => {
    expect(errorsFor({ sshHost: '' }).sshHost).toBeUndefined();
    const errors = errorsFor({ useSsh: true, sshHost: '', sshUser: '', sshPort: '99999', sshAuth: 'privateKey', sshKeyPath: 'id_rsa' });
    expect(errors.sshHost).toMatch(/required/);
    expect(errors.sshUser).toMatch(/required/);
    expect(errors.sshPort).toMatch(/between/);
    expect(errors.sshKeyPath).toMatch(/full path/);
  });

  it('reports malformed messages as form errors, not field errors', () => {
    const result = parseConnectionForm({ ...base, port: 5432, dialect: 'oracle' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.formErrors.length).toBeGreaterThan(0);
    }
    expect(parseConnectionForm(null).ok).toBe(false);
  });
});

describe('normalizeHost', () => {
  it('removes URL brackets from IPv6 addresses only', () => {
    expect(normalizeHost(' [::1] ')).toBe('::1');
    expect(normalizeHost('db.internal')).toBe('db.internal');
  });
});

describe('connection form folder', () => {
  it('accepts a missing or empty folder, for forms saved before folders existed', () => {
    expect(parseConnectionForm(base).ok).toBe(true);
    expect(parseConnectionForm({ ...base, folder: '' }).ok).toBe(true);
    expect(parseConnectionForm({ ...base, folder: 'Team' }).ok).toBe(true);
  });

  it('rejects long folders and wrong types', () => {
    expect(errorsFor({ folder: 'x'.repeat(61) }).folder).toMatch(/60/);
    expect(parseConnectionForm({ ...base, folder: 7 }).ok).toBe(false);
  });
});
