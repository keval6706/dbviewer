import { describe, expect, it } from 'vitest';
import type { ConnectionConfig } from '../../src/connections/model';
import {
  buildExport,
  duplicateNames,
  EXPORT_FORMAT,
  ImportError,
  parseImport,
  planImport,
  uniqueName,
} from '../../src/features/connectionSetup/transfer';

const pg: ConnectionConfig = {
  id: 'old-1', name: 'Prod PG', dialect: 'postgres', host: 'db', port: 5432, user: 'app', database: 'shop', ssl: true, sslVerify: true,
  filePath: '', ssh: { host: 'bastion', port: 22, user: 'ops', auth: 'privateKey', privateKeyPath: '~/.ssh/id' },
  environment: 'production', readOnly: true, folder: 'Live',
};
const lite: ConnectionConfig = {
  id: 'old-2', name: 'Local', dialect: 'sqlite', host: '', port: 0, user: '', database: '', ssl: false, sslVerify: true,
  filePath: '/tmp/a.db', ssh: null, environment: 'none', readOnly: false,
};

let counter = 0;
const newId = () => `new-${++counter}`;

describe('buildExport', () => {
  it('writes a versioned file without ids or secrets', () => {
    const file = buildExport([pg, lite], new Date('2026-01-02T03:04:05Z'));
    expect(file.format).toBe(EXPORT_FORMAT);
    expect(file.version).toBe(1);
    expect(file.exportedAt).toBe('2026-01-02T03:04:05.000Z');
    const text = JSON.stringify(file);
    expect(text).not.toMatch(/"id"|password"|sshSecret/);
    expect(file.connections[0]).toMatchObject({ name: 'Prod PG', folder: 'Live', environment: 'production', ssh: { host: 'bastion' } });
    expect(file.connections[1]).not.toHaveProperty('folder');
  });

  it('drops unexpected fields, such as secrets added by mistake', () => {
    const leaky = { ...pg, password: 'x', ssh: { ...pg.ssh, passphrase: 'y' } } as unknown as ConnectionConfig;
    expect(JSON.stringify(buildExport([leaky]))).not.toMatch(/password"|passphrase/);
  });
});

describe('parseImport', () => {
  it('round-trips an export with new ids', () => {
    const parsed = parseImport(JSON.stringify(buildExport([pg, lite])), newId);
    expect(parsed.invalid).toEqual([]);
    expect(parsed.connections.map((c) => c.id)).toEqual([expect.stringMatching(/^new-/), expect.stringMatching(/^new-/)]);
    const { id: _a, ...restIn } = parsed.connections[0];
    const { id: _b, ...restOut } = pg;
    expect(restIn).toEqual(restOut);
  });

  it('ignores ids and secrets in the file', () => {
    const file = { format: EXPORT_FORMAT, version: 1, connections: [{ ...lite, id: 'evil', password: 'pw', sshSecret: 's' }] };
    const [config] = parseImport(JSON.stringify(file), () => 'fresh').connections;
    expect(config.id).toBe('fresh');
    expect(config).not.toHaveProperty('password');
    expect(config).not.toHaveProperty('sshSecret');
  });

  it('accepts a bare array and reports invalid entries', () => {
    const parsed = parseImport(JSON.stringify([lite, { name: 'Broken', dialect: 'mysql' }, 42]), newId);
    expect(parsed.connections).toHaveLength(1);
    expect(parsed.invalid.map((i) => i.name)).toEqual(['Broken', '#3']);
    expect(parsed.invalid[0].errors).toContain('Host is required');
  });

  it('rejects files that are not exports', () => {
    expect(() => parseImport('{nope', newId)).toThrow(ImportError);
    expect(() => parseImport('"text"', newId)).toThrow(/does not contain/);
    expect(() => parseImport(JSON.stringify({ format: 'other', connections: [] }), newId)).toThrow(/not a Data Studio/);
    expect(() => parseImport(JSON.stringify({ format: EXPORT_FORMAT, version: 9, connections: [] }), newId)).toThrow(/newer version/);
    expect(() => parseImport(JSON.stringify({ format: EXPORT_FORMAT, version: 1 }), newId)).toThrow(/no "connections"/);
  });
});

describe('planImport', () => {
  const incoming = [{ ...pg, id: 'n1' }, { ...lite, id: 'n2', name: 'local' }, { ...lite, id: 'n3', name: 'Fresh' }];

  it('finds duplicates by name, ignoring case', () => {
    expect(duplicateNames([lite], incoming)).toEqual(['local']);
  });

  it('skips duplicates', () => {
    const plan = planImport([lite], incoming, 'skip');
    expect(plan.toAdd.map((c) => c.name)).toEqual(['Prod PG', 'Fresh']);
    expect(plan.skipped).toEqual(['local']);
  });

  it('imports duplicates as numbered copies', () => {
    const plan = planImport([lite], incoming, 'copy');
    expect(plan.toAdd.map((c) => c.name)).toEqual(['Prod PG', 'local (2)', 'Fresh']);
    expect(plan.skipped).toEqual([]);
  });

  it('handles duplicates inside the file itself', () => {
    const twice = [{ ...lite, id: 'a' }, { ...lite, id: 'b' }];
    expect(planImport([], twice, 'copy').toAdd.map((c) => c.name)).toEqual(['Local', 'Local (2)']);
    expect(planImport([], twice, 'skip').skipped).toEqual(['Local']);
  });
});

describe('uniqueName', () => {
  it('numbers names and keeps them within the name limit', () => {
    expect(uniqueName('a', new Set())).toBe('a');
    expect(uniqueName('a', new Set(['a', 'a (2)']))).toBe('a (3)');
    const long = 'x'.repeat(64);
    expect(uniqueName(long, new Set([long])).length).toBeLessThanOrEqual(64);
  });
});
