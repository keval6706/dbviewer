import { describe, expect, it } from 'vitest';
import { describeConnection, validateConnection } from '../../src/connections/model';

const base = { id: 'c1', name: 'Local', dialect: 'postgres', host: 'localhost', user: 'me', database: 'app' };

describe('validateConnection', () => {
  it('accepts a minimal Postgres config and fills the default port', () => {
    const result = validateConnection(base);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.port).toBe(5432);
      expect(result.value.ssh).toBeNull();
    }
  });

  it('reports every missing field', () => {
    const result = validateConnection({ id: 'c1', dialect: 'mysql', port: 'abc' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toEqual(
        expect.arrayContaining(['Name is required', 'Host is required', 'User is required', 'Port must be between 1 and 65535']),
      );
    }
  });

  it('allows MySQL and Postgres without a default database', () => {
    expect(validateConnection({ ...base, dialect: 'mysql', database: '' }).ok).toBe(true);
    expect(validateConnection({ ...base, database: '' }).ok).toBe(true);
  });

  it('requires only a file for SQLite', () => {
    const result = validateConnection({ id: 'c2', name: 'File', dialect: 'sqlite', filePath: '/tmp/a.db' });
    expect(result.ok).toBe(true);
    expect(validateConnection({ id: 'c2', name: 'File', dialect: 'sqlite' }).ok).toBe(false);
  });

  it('validates SSH settings', () => {
    const bad = validateConnection({ ...base, ssh: { host: '', user: '', auth: 'privateKey', port: 70000 } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors).toEqual(
        expect.arrayContaining([
          'SSH host is required',
          'SSH user is required',
          'SSH port must be between 1 and 65535',
          'SSH private key file is required',
        ]),
      );
    }
    const good = validateConnection({ ...base, ssh: { host: 'bastion', user: 'jump', auth: 'password' } });
    expect(good.ok && good.value.ssh?.port).toBe(22);
  });

  it('rejects unknown dialects and non-objects', () => {
    expect(validateConnection({ ...base, dialect: 'oracle' }).ok).toBe(false);
    expect(validateConnection(null).ok).toBe(false);
  });
});

describe('describeConnection', () => {
  it('summarises network and file connections', () => {
    const result = validateConnection({ ...base, ssh: { host: 'bastion', user: 'jump' } });
    expect(result.ok && describeConnection(result.value)).toBe('me@localhost:5432/app via bastion');
  });
});

describe('connection folders', () => {
  it('keeps saved connections without a folder unchanged', () => {
    const result = validateConnection(base);
    expect(result.ok && 'folder' in result.value).toBe(false);
  });

  it('trims the folder and drops an empty one', () => {
    const named = validateConnection({ ...base, folder: '  Team   A ' });
    expect(named.ok && named.value.folder).toBe('Team A');
    const empty = validateConnection({ ...base, folder: '   ' });
    expect(empty.ok && 'folder' in empty.value).toBe(false);
    const wrongType = validateConnection({ ...base, folder: 42 });
    expect(wrongType.ok && 'folder' in wrongType.value).toBe(false);
  });

  it('keeps the folder for SQLite too', () => {
    const result = validateConnection({ id: 's', name: 'L', dialect: 'sqlite', filePath: '/tmp/a.db', folder: 'Local' });
    expect(result.ok && result.value.folder).toBe('Local');
  });

  it('rejects folder names that are too long', () => {
    const result = validateConnection({ ...base, folder: 'x'.repeat(61) });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toContain('Folder must be at most 60 characters');
  });
});
