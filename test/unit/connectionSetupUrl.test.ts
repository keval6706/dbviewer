import { describe, expect, it } from 'vitest';
import { parseConnectionUrl, suggestConnectionName, type ParsedConnectionUrl } from '../../src/shared/connectionUrl';

function ok(url: string, options = {}): ParsedConnectionUrl {
  const result = parseConnectionUrl(url, options);
  if (!result.ok) throw new Error(`expected ${url} to parse: ${result.error}`);
  return result.value;
}

function error(url: string): string {
  const result = parseConnectionUrl(url);
  if (result.ok) throw new Error(`expected ${url} to fail`);
  return result.error;
}

describe('parseConnectionUrl: network URLs', () => {
  it('parses a full postgres URL', () => {
    expect(ok('postgres://app:s3cret@db.example.com:6543/shop')).toEqual({
      dialect: 'postgres', host: 'db.example.com', port: '6543', user: 'app', password: 's3cret', database: 'shop',
      ssl: false, sslVerify: true, filePath: '',
    });
  });

  it('accepts postgresql://, SQLAlchemy driver suffixes and jdbc: prefixes', () => {
    expect(ok('postgresql://u@h/d').dialect).toBe('postgres');
    expect(ok('postgresql+asyncpg://u@h/d').dialect).toBe('postgres');
    expect(ok('jdbc:postgresql://h:5432/d').host).toBe('h');
    expect(ok('jdbc:mysql://h/d').dialect).toBe('mysql');
  });

  it('maps mysql and mariadb to the MySQL dialect', () => {
    expect(ok('mysql://root:pw@localhost:3307/app')).toMatchObject({ dialect: 'mysql', port: '3307', user: 'root', database: 'app' });
    expect(ok('mariadb://u@h').dialect).toBe('mysql');
  });

  it('decodes percent-encoded user, password and database', () => {
    const parsed = ok('postgres://us%40er:p%40ss%3Aw%2Fo%23rd@host/my%20db');
    expect(parsed.user).toBe('us@er');
    expect(parsed.password).toBe('p@ss:w/o#rd');
    expect(parsed.database).toBe('my db');
  });

  it('treats the last @ as the separator so unencoded @ in passwords works', () => {
    expect(ok('postgres://u:p@ss@host/db')).toMatchObject({ user: 'u', password: 'p@ss', host: 'host' });
  });

  it('parses IPv6 hosts in brackets, with and without a port', () => {
    expect(ok('postgres://u@[::1]:5433/db')).toMatchObject({ host: '::1', port: '5433' });
    expect(ok('postgres://u@[2001:db8::1]/db')).toMatchObject({ host: '2001:db8::1', port: '' });
  });

  it('fills defaults for missing parts', () => {
    expect(ok('postgres://')).toMatchObject({ host: 'localhost', port: '', user: '', password: '', database: '' });
    expect(ok('postgres://host')).toMatchObject({ host: 'host', database: '' });
    expect(ok('postgres://u@host/')).toMatchObject({ database: '' });
  });

  it('reads user, password, host and dbname from query parameters when missing', () => {
    expect(ok('postgres:///?host=db&user=me&password=x&dbname=app&port=6000')).toMatchObject({
      host: 'db', user: 'me', password: 'x', database: 'app', port: '6000',
    });
  });

  it('maps sslmode values', () => {
    expect(ok('postgres://h/d?sslmode=require')).toMatchObject({ ssl: true, sslVerify: false });
    expect(ok('postgres://h/d?sslmode=verify-full')).toMatchObject({ ssl: true, sslVerify: true });
    expect(ok('postgres://h/d?sslmode=verify-ca')).toMatchObject({ ssl: true, sslVerify: true });
    expect(ok('postgres://h/d?sslmode=disable')).toMatchObject({ ssl: false });
    expect(ok('postgres://h/d?sslmode=prefer')).toMatchObject({ ssl: false });
    expect(ok('mysql://h/d?ssl-mode=REQUIRED')).toMatchObject({ ssl: true, sslVerify: false });
    expect(ok('mysql://h/d?ssl-mode=VERIFY_IDENTITY')).toMatchObject({ ssl: true, sslVerify: true });
  });

  it('maps ssl=true and useSSL flags', () => {
    expect(ok('postgres://h/d?ssl=true')).toMatchObject({ ssl: true, sslVerify: true });
    expect(ok('mysql://h/d?useSSL=false')).toMatchObject({ ssl: false });
    expect(ok('postgres://h/d?ssl=1&sslrejectunauthorized=false')).toMatchObject({ ssl: true, sslVerify: false });
  });

  it('ignores fragments and trims whitespace around the URL', () => {
    expect(ok('  postgres://u@h/d#notes  ')).toMatchObject({ database: 'd' });
  });
});

describe('parseConnectionUrl: SQLite URLs', () => {
  it('parses sqlite:/// and file: URLs with absolute paths', () => {
    expect(ok('sqlite:///Users/me/app.db')).toMatchObject({ dialect: 'sqlite', filePath: '/Users/me/app.db' });
    expect(ok('sqlite:////var/data/app.db').filePath).toBe('/var/data/app.db');
    expect(ok('file:///tmp/x.sqlite').filePath).toBe('/tmp/x.sqlite');
    expect(ok('file:/tmp/x.sqlite').filePath).toBe('/tmp/x.sqlite');
    expect(ok('sqlite://localhost/tmp/x.db').filePath).toBe('/tmp/x.db');
  });

  it('handles Windows drive letters and encoded characters', () => {
    expect(ok('sqlite:///C:/data/app.db').filePath).toBe('C:/data/app.db');
    expect(ok('sqlite:///tmp/my%20app.db?mode=ro').filePath).toBe('/tmp/my app.db');
  });

  it('rejects relative paths unless a resolver is given', () => {
    expect(error('file:./dev.db')).toMatch(/full file path/);
    expect(ok('file:./dev.db', { resolveRelative: (p: string) => `/project/${p}` }).filePath).toBe('/project/./dev.db');
  });

  it('rejects in-memory and empty SQLite URLs', () => {
    expect(error('sqlite::memory:')).toMatch(/in-memory/i);
    expect(error('sqlite://')).toMatch(/no database file/);
  });
});

describe('parseConnectionUrl: invalid URLs', () => {
  it('explains what is wrong', () => {
    expect(error('')).toMatch(/Paste/);
    expect(error('localhost:5432')).toMatch(/not supported/);
    expect(error('just text')).toMatch(/spaces/);
    expect(error('hello')).toMatch(/does not look like/);
    expect(error('redis://localhost')).toMatch(/"redis" URLs are not supported/);
    expect(error('postgres:host/db')).toMatch(/scheme:\/\//);
    expect(error('postgres://u@h:99999/d')).toMatch(/not a valid port/);
    expect(error('postgres://u@h:abc/d')).toMatch(/not a valid port/);
    expect(error('postgres://u@::1/d')).toMatch(/brackets/);
    expect(error('postgres://u@[::1/d')).toMatch(/closing/);
    expect(error('postgres://u@h1,h2/d')).toMatch(/several hosts/);
    expect(error('postgres://u:%E0%A4%A@h/d')).toMatch(/invalid %-escape/);
    expect(error('postgres://h/a/b')).toMatch(/cannot contain/);
    expect(error('postgres://h/d?sslmode=bogus')).toMatch(/Unknown sslmode/);
    expect(error(`postgres://h/${'x'.repeat(5000)}`)).toMatch(/too long/);
  });

  it('never echoes the password in error messages', () => {
    expect(error('postgres://u:topsecret@h:abc/d')).not.toContain('topsecret');
  });
});

describe('suggestConnectionName', () => {
  it('uses the database and host, or the file name', () => {
    expect(suggestConnectionName(ok('postgres://u@db.local/shop'))).toBe('shop on db.local');
    expect(suggestConnectionName(ok('postgres://u@db.local'))).toBe('db.local');
    expect(suggestConnectionName(ok('sqlite:///a/b/app.db'))).toBe('app.db');
  });
});
