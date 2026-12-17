import { describe, expect, it } from 'vitest';
import { candidateKey, dedupeCandidates, guessEnvironment } from '../../src/features/connectionSetup/discovery/candidate';
import { candidatesFromCompose } from '../../src/features/connectionSetup/discovery/compose';
import { interpolate, parseDotEnv } from '../../src/features/connectionSetup/discovery/dotenv';
import { candidatesFromEnv } from '../../src/features/connectionSetup/discovery/envCandidates';
import {
  candidatesFromRails,
  candidatesFromSpringProperties,
  candidatesFromSpringYaml,
} from '../../src/features/connectionSetup/discovery/frameworks';
import { discoverInText, discoveryFileKind } from '../../src/features/connectionSetup/discovery/index';
import { parseYamlDocuments } from '../../src/features/connectionSetup/discovery/miniYaml';

const env = (text: string) => candidatesFromEnv(parseDotEnv(text), { resolveRelative: (p) => `/proj/${p}` });

describe('parseDotEnv', () => {
  it('reads plain, quoted, exported and commented values', () => {
    const vars = parseDotEnv(
      ['# comment', 'A=1', 'export B = two ', "C='lit $A # not comment'", 'D="line\\nnext $A"', 'E=val # trailing', 'F=', 'bad line'].join('\n'),
    );
    expect(Object.fromEntries(vars)).toEqual({ A: '1', B: 'two', C: 'lit $A # not comment', D: 'line\nnext 1', E: 'val', F: '' });
  });

  it('interpolates earlier keys and defaults', () => {
    const vars = new Map([['X', 'x'], ['EMPTY', '']]);
    expect(interpolate('${X}-$X-${MISSING:-d}-${EMPTY:-e}-${EMPTY-f}-${NONE}', vars)).toBe('x-x-d-e--');
  });
});

describe('candidatesFromEnv', () => {
  it('finds DATABASE_URL and other URL keys', () => {
    const found = env('DATABASE_URL=postgres://app:pw@db:5432/shop\nREDIS_URL=redis://x\nMYSQL_URL=mysql://r@h/m');
    expect(found.map((c) => [c.origin, c.dialect, c.host, c.password])).toEqual([
      ['DATABASE_URL', 'postgres', 'db', 'pw'],
      ['MYSQL_URL', 'mysql', 'h', ''],
    ]);
  });

  it('finds Vercel-style POSTGRES_URL_NON_POOLING and PRISMA urls', () => {
    const found = env('POSTGRES_PRISMA_URL=postgres://u@a/d\nPOSTGRES_URL_NON_POOLING=postgres://u@b/d');
    expect(found.map((c) => c.host).sort()).toEqual(['a', 'b']);
  });

  it('builds candidates from DB_* groups and detects the dialect', () => {
    const [laravel] = env('DB_CONNECTION=mysql\nDB_HOST=127.0.0.1\nDB_PORT=3306\nDB_DATABASE=app\nDB_USERNAME=sail\nDB_PASSWORD=pw');
    expect(laravel).toMatchObject({ dialect: 'mysql', host: '127.0.0.1', port: 3306, user: 'sail', password: 'pw', database: 'app' });
    const [byPort] = env('DB_HOST=h\nDB_PORT=3306\nDB_USER=u');
    expect(byPort.dialect).toBe('mysql');
    const [fallback] = env('DB_HOST=h\nDB_USER=u\nDB_NAME=n');
    expect(fallback).toMatchObject({ dialect: 'postgres', port: 5432, database: 'n' });
  });

  it('builds a SQLite candidate from DB_CONNECTION=sqlite', () => {
    const [lite] = env('DB_CONNECTION=sqlite\nDB_HOST=x\nDB_DATABASE=database/app.sqlite');
    expect(lite).toMatchObject({ dialect: 'sqlite', filePath: '/proj/database/app.sqlite' });
  });

  it('reads libpq PG* variables', () => {
    const [pg] = env('PGHOST=pg.local\nPGPORT=6432\nPGUSER=me\nPGPASSWORD=pw\nPGDATABASE=d');
    expect(pg).toMatchObject({ dialect: 'postgres', host: 'pg.local', port: 6432, user: 'me', password: 'pw', database: 'd' });
  });

  it('reads container-style POSTGRES_* and MYSQL_* variables on localhost', () => {
    const [pg] = env('POSTGRES_PASSWORD=pw');
    expect(pg).toMatchObject({ host: 'localhost', user: 'postgres', database: 'postgres', password: 'pw' });
    const [root] = env('MYSQL_ROOT_PASSWORD=r\nMYSQL_DATABASE=m');
    expect(root).toMatchObject({ dialect: 'mysql', user: 'root', password: 'r', database: 'm' });
  });

  it('skips groups without a host and invalid ports', () => {
    expect(env('DB_USER=u\nDB_PASSWORD=p')).toEqual([]);
    expect(env('DB_HOST=h\nDB_PORT=abc\nDB_USER=u')).toEqual([]);
    expect(env('DATABASE_URL=not a url')).toEqual([]);
  });
});

describe('miniYaml', () => {
  it('parses maps, lists, list-of-maps, quotes, flow lists and comments', () => {
    const [doc] = parseYamlDocuments(`
a: 1 # comment
b: "two: quoted"
list:
  - x
  - 'y'
same:
- p
items:
  - name: n1
    value: v1
  - name: n2
flow: [1, "2"]
nested:
  deep:
    key: value
empty:
block: |
  line1
  line2
`);
    expect(doc).toEqual({
      a: '1', b: 'two: quoted', list: ['x', 'y'], same: ['p'], items: [{ name: 'n1', value: 'v1' }, { name: 'n2' }],
      flow: ['1', '2'], nested: { deep: { key: 'value' } }, empty: null, block: 'line1\nline2',
    });
  });

  it('supports anchors, aliases and merge keys, with explicit keys winning', () => {
    const [doc] = parseYamlDocuments('base: &base\n  a: 1\n  b: 2\nchild:\n  <<: *base\n  b: 3\nref: *base');
    expect(doc).toEqual({ base: { a: '1', b: '2' }, child: { a: '1', b: '3' }, ref: { a: '1', b: '2' } });
  });

  it('splits documents', () => {
    expect(parseYamlDocuments('a: 1\n---\nb: 2\n')).toEqual([{ a: '1' }, { b: '2' }]);
  });
});

const COMPOSE = `
services:
  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: app
      POSTGRES_PASSWORD: \${DB_PASS:-secret}
      POSTGRES_DB: shop
    ports:
      - "5433:5432"
  mysql:
    image: mariadb:11
    environment:
      - MARIADB_ROOT_PASSWORD=rootpw
      - MARIADB_DATABASE=m
    ports:
      - target: 3306
        published: 13306
        host_ip: 127.0.0.1
  hidden:
    image: postgres
  cache:
    image: redis
    ports: ["6379:6379"]
  local:
    image: mysql:8
    ports:
      - 127.0.0.1:3307:3306/tcp
    environment:
      MYSQL_USER: u
      MYSQL_PASSWORD: p
`;

describe('candidatesFromCompose', () => {
  it('finds database services with a published port', () => {
    const found = candidatesFromCompose(COMPOSE);
    expect(found.map((c) => [c.name, c.dialect, c.host, c.port, c.user, c.password, c.database])).toEqual([
      ['db (docker compose)', 'postgres', 'localhost', 5433, 'app', 'secret', 'shop'],
      ['mysql (docker compose)', 'mysql', '127.0.0.1', 13306, 'root', 'rootpw', 'm'],
      ['local (docker compose)', 'mysql', '127.0.0.1', 3307, 'u', 'p', ''],
    ]);
  });

  it('substitutes variables from the .env next to the compose file', () => {
    const [db] = candidatesFromCompose(COMPOSE, new Map([['DB_PASS', 'fromenv']]));
    expect(db.password).toBe('fromenv');
  });

  it('returns nothing for files without services', () => {
    expect(candidatesFromCompose('version: "3"')).toEqual([]);
    expect(candidatesFromCompose('')).toEqual([]);
  });
});

const RAILS = `
default: &default
  adapter: postgresql
  encoding: unicode
  pool: <%= ENV.fetch("RAILS_MAX_THREADS") { 5 } %>
  host: <%= ENV.fetch("DB_HOST") { "localhost" } %>

development:
  <<: *default
  database: app_development

test:
  <<: *default
  database: app_test
  username: <%= ENV['TEST_USER'] %>

production:
  url: <%= ENV["DATABASE_URL"] %>

lite:
  adapter: sqlite3
  database: db/dev.sqlite3
`;

describe('candidatesFromRails', () => {
  it('reads each environment, resolving ERB and merges', () => {
    const found = candidatesFromRails(RAILS, {
      env: new Map([['TEST_USER', 'tester'], ['DATABASE_URL', 'postgres://p:pw@prod/app']]),
      defaultUser: 'me',
      resolveRelative: (p) => `/rails/${p}`,
    });
    expect(found.map((c) => [c.origin, c.dialect, c.host, c.user, c.database, c.filePath])).toEqual([
      ['development environment', 'postgres', 'localhost', 'me', 'app_development', ''],
      ['test environment', 'postgres', 'localhost', 'tester', 'app_test', ''],
      ['production environment', 'postgres', 'prod', 'p', 'app', ''],
      ['lite environment', 'sqlite', '', '', '', '/rails/db/dev.sqlite3'],
    ]);
  });
});

describe('Spring', () => {
  it('reads application.properties with placeholders', () => {
    const [c] = candidatesFromSpringProperties(
      'spring.datasource.url=${JDBC_URL:jdbc:postgresql://localhost:5432/orders}\nspring.datasource.username=svc\nspring.datasource.password=${DB_PW}\n',
      { env: new Map([['DB_PW', 'pw']]) },
    );
    expect(c).toMatchObject({ dialect: 'postgres', host: 'localhost', database: 'orders', user: 'svc', password: 'pw' });
  });

  it('reads application.yml documents', () => {
    const found = candidatesFromSpringYaml(`
spring:
  datasource:
    url: jdbc:mysql://db:3306/shop
    username: root
---
spring:
  config:
    activate:
      on-profile: local
  datasource:
    url: jdbc:postgresql://localhost/dev
    username: dev
`);
    expect(found.map((c) => [c.origin, c.dialect, c.host, c.user])).toEqual([
      ['spring.datasource', 'mysql', 'db', 'root'],
      ['profile local', 'postgres', 'localhost', 'dev'],
    ]);
  });

  it('ignores unsupported JDBC URLs', () => {
    expect(candidatesFromSpringProperties('spring.datasource.url=jdbc:h2:mem:test')).toEqual([]);
  });
});

describe('discovery dispatch and dedupe', () => {
  it('classifies file names', () => {
    expect(discoveryFileKind('/a/.env')).toBe('env');
    expect(discoveryFileKind('a\\.env.local')).toBe('env');
    expect(discoveryFileKind('/a/.env.production')).toBeUndefined();
    expect(discoveryFileKind('/a/docker-compose.yaml')).toBe('compose');
    expect(discoveryFileKind('/a/compose.yml')).toBe('compose');
    expect(discoveryFileKind('/a/config/database.yml')).toBe('rails');
    expect(discoveryFileKind('/a/database.yml')).toBeUndefined();
    expect(discoveryFileKind('/a/src/main/resources/application.properties')).toBe('springProperties');
    expect(discoveryFileKind('/a/application.yaml')).toBe('springYaml');
  });

  it('dispatches to the right parser', () => {
    const found = discoverInText('env', 'DATABASE_URL=postgres://u@h/d', { env: new Map(), resolveRelative: (p) => p });
    expect(found).toHaveLength(1);
  });

  it('drops duplicates and unusable candidates, preferring one with a password', () => {
    const [a] = env('DATABASE_URL=postgres://u@h/d');
    const [b] = env('DATABASE_URL=postgres://u:pw@h/d');
    const noUser = { ...a, user: '' };
    const result = dedupeCandidates([{ ...a, source: 'first' }, { ...b, source: 'second' }, noUser]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ password: 'pw', source: 'first' });
    expect(candidateKey(a)).toBe(candidateKey(b));
  });
});

describe('guessEnvironment', () => {
  const base = { name: 'db', source: '.env', origin: 'DATABASE_URL', dialect: 'postgres' as const, host: 'localhost', port: 5432,
    user: 'app', password: '', database: 'app', ssl: false, sslVerify: false, filePath: '' };

  it('treats production files, sections, profiles and hosts as production', () => {
    expect(guessEnvironment({ ...base, source: '.env.production' })).toBe('production');
    expect(guessEnvironment({ ...base, source: 'config/database.yml', origin: 'production environment' })).toBe('production');
    expect(guessEnvironment({ ...base, source: 'src/main/resources/application-prod.yml' })).toBe('production');
    expect(guessEnvironment({ ...base, host: 'prod-db.example.com' })).toBe('production');
  });

  it('recognises staging and leaves everything else unset', () => {
    expect(guessEnvironment({ ...base, source: '.env.staging' })).toBe('staging');
    expect(guessEnvironment(base)).toBe('none');
    // Only whole words count.
    expect(guessEnvironment({ ...base, database: 'product_catalog', host: 'livestock.local' })).toBe('none');
  });

  it('finds Rails production sections as production', () => {
    const yaml = 'production:\n  adapter: postgresql\n  host: db.internal\n  database: app\n';
    const [candidate] = candidatesFromRails(yaml);
    expect(candidate && guessEnvironment({ ...candidate, source: 'config/database.yml' })).toBe('production');
  });
});
