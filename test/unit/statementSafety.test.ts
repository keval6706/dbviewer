import { describe, expect, it } from 'vitest';
import { blankCommentsAndStrings, findMissingWhere, isReadOnlyStatement, isSchemaChange } from '../../src/sql/statementSafety';

describe('isReadOnlyStatement', () => {
  it.each([
    'SELECT * FROM t',
    '  -- comment\n select 1',
    "SELECT 'delete from x' AS s",
    'WITH a AS (SELECT 1) SELECT * FROM a',
    'EXPLAIN SELECT 1',
    'SHOW TABLES',
    'DESCRIBE t',
    'PRAGMA foreign_keys',
    'VALUES (1), (2)',
    '',
  ])('reads: %s', (sql) => {
    expect(isReadOnlyStatement(sql)).toBe(true);
  });

  it.each([
    "SELECT REPLACE(name, 'a', 'b') FROM t",
    'SELECT comment FROM posts',
    'SELECT set, do, call, load, import, reset FROM settings',
    'SELECT update_count, deleted FROM t',
    'SELECT * FROM t FOR UPDATE',
    'SELECT * FROM t FOR NO KEY UPDATE',
    'SELECT * FROM t FOR SHARE',
    "SELECT concat(insert(name, 1, 1, 'X')) FROM t",
    'WITH a AS (SELECT replace(x, 1, 2) AS y FROM t) SELECT * FROM a',
    'EXPLAIN DELETE FROM t',
    'EXPLAIN ANALYZE SELECT * FROM t',
    'EXPLAIN (ANALYZE, BUFFERS) SELECT 1',
  ])('reads, despite write-like words: %s', (sql) => {
    expect(isReadOnlyStatement(sql)).toBe(true);
  });

  it.each([
    'PRAGMA table_info(users)',
    'PRAGMA main.table_info(users)',
    'PRAGMA index_list(users)',
    'PRAGMA foreign_key_list("orders")',
    'PRAGMA integrity_check',
    'PRAGMA integrity_check(10)',
    'PRAGMA database_list',
    'PRAGMA schema_version',
  ])('reads, SQLite pragma: %s', (sql) => {
    expect(isReadOnlyStatement(sql)).toBe(true);
  });

  it.each([
    'PRAGMA schema_version = 3',
    'PRAGMA journal_mode(WAL)',
    'PRAGMA journal_mode = WAL',
    'PRAGMA optimize',
    'PRAGMA wal_checkpoint',
  ])('writes, SQLite pragma: %s', (sql) => {
    expect(isReadOnlyStatement(sql)).toBe(false);
  });

  it.each([
    'BEGIN',
    'START TRANSACTION',
    'COMMIT',
    'ROLLBACK',
    'END',
    'SAVEPOINT s1',
    'RELEASE SAVEPOINT s1',
    'ROLLBACK TO SAVEPOINT s1',
    'USE shop',
    'SET search_path TO app, public',
    "SET timezone = 'UTC'",
    'SET NAMES utf8mb4',
    'RESET search_path',
  ])('reads, session and transaction control: %s', (sql) => {
    expect(isReadOnlyStatement(sql, /^(SET NAMES|USE)/.test(sql))).toBe(true);
  });

  it.each([
    'SET SESSION CHARACTERISTICS AS TRANSACTION READ WRITE',
    'SET TRANSACTION READ WRITE',
    'SET SESSION transaction_read_only = 0',
    'SET GLOBAL read_only = OFF',
    'SET LOCAL default_transaction_read_only = off',
    'SET ROLE admin',
    'BEGIN READ WRITE',
    'START TRANSACTION READ WRITE',
    'COMMIT PREPARED \'tx1\'',
    'RESET ALL',
    'RESET default_transaction_read_only',
  ])('writes, changes read-only mode: %s', (sql) => {
    expect(isReadOnlyStatement(sql)).toBe(false);
  });

  it.each([
    "SELECT set_config('default_transaction_read_only', 'off', false)",
    "SELECT dblink_exec('conn', 'DELETE FROM t')",
    "SELECT lo_import('/etc/passwd')",
    "SELECT lo_export(1234, '/tmp/x')",
    'SELECT pg_terminate_backend(42)',
    "SELECT setval('seq', 1)",
    'WITH a AS (SELECT 1) INSERT INTO t SELECT * FROM a',
    'WITH a AS (UPDATE t SET x = 1 RETURNING *) SELECT * FROM a',
    'WITH a AS MATERIALIZED (DELETE FROM t RETURNING *) SELECT * FROM a',
    'EXPLAIN (ANALYZE, BUFFERS) UPDATE t SET a = 1',
    'EXPLAIN ANALYZE WITH a AS (DELETE FROM t RETURNING *) SELECT * FROM a',
    'SELECT 1; DROP TABLE t',
  ])('writes, hidden in a read: %s', (sql) => {
    expect(isReadOnlyStatement(sql)).toBe(false);
  });

  it('treats SELECT ... INTO as a write except INTO @variables (MySQL)', () => {
    expect(isReadOnlyStatement('SELECT count(*) INTO @n FROM t', true)).toBe(true);
    expect(isReadOnlyStatement('SELECT a, b INTO @x, @y FROM t', true)).toBe(true);
    expect(isReadOnlyStatement("SELECT * FROM t INTO OUTFILE '/tmp/x'", true)).toBe(false);
    expect(isReadOnlyStatement('SELECT * INTO backup FROM t')).toBe(false);
  });

  it('classifies MySQL executable comments by their contents', () => {
    expect(isReadOnlyStatement('/*!50000 DROP TABLE t */', true)).toBe(false);
    expect(isReadOnlyStatement('SELECT 1 /*! ; DELETE FROM t */', true)).toBe(false);
    expect(isReadOnlyStatement('/*!40101 SET NAMES utf8 */', true)).toBe(true);
    expect(isReadOnlyStatement('SELECT /*+ MAX_EXECUTION_TIME(1000) */ * FROM t', true)).toBe(true);
    // Outside MySQL, /*! is an ordinary comment.
    expect(isReadOnlyStatement('/*!50000 DROP TABLE t */ SELECT 1')).toBe(true);
  });

  it.each([
    'UPDATE t SET a = 1',
    'insert into t values (1)',
    'DELETE FROM t',
    'WITH gone AS (DELETE FROM t RETURNING *) SELECT * FROM gone',
    'EXPLAIN ANALYZE DELETE FROM t',
    'SELECT * INTO backup FROM t',
    'CREATE TABLE x (id int)',
    'DROP TABLE x',
    'SET default_transaction_read_only = off',
    'PRAGMA foreign_keys = OFF',
    'CALL do_things()',
    'VACUUM',
  ])('writes: %s', (sql) => {
    expect(isReadOnlyStatement(sql)).toBe(false);
  });
});

describe('findMissingWhere', () => {
  it('flags UPDATE and DELETE without WHERE', () => {
    expect(findMissingWhere('UPDATE users SET active = false')).toEqual({ kind: 'UPDATE', table: 'users' });
    expect(findMissingWhere('delete from "public"."orders"')).toEqual({ kind: 'DELETE', table: '"public"."orders"' });
    expect(findMissingWhere('WITH x AS (SELECT 1) DELETE FROM t')).toEqual({ kind: 'DELETE', table: 't' });
  });

  it('accepts statements with a WHERE, and ignores the word in strings or comments', () => {
    expect(findMissingWhere('UPDATE users SET a = 1 WHERE id = 2')).toBeNull();
    expect(findMissingWhere('DELETE FROM t\nWHERE id IN (1, 2)')).toBeNull();
    expect(findMissingWhere("UPDATE t SET note = 'where'")).not.toBeNull();
    expect(findMissingWhere('DELETE FROM t -- where id = 1')).not.toBeNull();
    expect(findMissingWhere('SELECT * FROM t')).toBeNull();
  });

  it('ignores a WHERE that only appears inside a subquery', () => {
    expect(findMissingWhere('UPDATE t SET a = (SELECT max(x) FROM u WHERE u.k = 1)')).toEqual({ kind: 'UPDATE', table: 't' });
    expect(findMissingWhere('DELETE FROM t USING (SELECT id FROM u WHERE u.k = 1) s')).toEqual({ kind: 'DELETE', table: 't' });
    expect(findMissingWhere('UPDATE t SET a = (SELECT 1) WHERE id = 2')).toBeNull();
    expect(findMissingWhere('DELETE FROM t USING (SELECT id FROM u WHERE k = 1) s WHERE t.id = s.id')).toBeNull();
    expect(findMissingWhere('WITH x AS (SELECT id FROM u WHERE k = 1) DELETE FROM t')).toEqual({ kind: 'DELETE', table: 't' });
  });
});

describe('helpers', () => {
  it('blanks comments, strings and dollar quotes without moving text', () => {
    const sql = "SELECT 'a;b' /* x */, $$ drop $$ -- y\nFROM t";
    const blanked = blankCommentsAndStrings(sql);
    expect(blanked).toHaveLength(sql.length);
    expect(blanked).not.toMatch(/drop|a;b|x|y/);
    expect(blanked).toMatch(/FROM t$/);
  });

  it('spots schema changes', () => {
    expect(isSchemaChange('DROP TABLE x')).toBe(true);
    expect(isSchemaChange('truncate t')).toBe(true);
    expect(isSchemaChange('SELECT 1')).toBe(false);
  });
});

describe('isReadOnlyStatement with the shared splitter', () => {
  it('drops DELIMITER lines before classifying', () => {
    expect(isReadOnlyStatement('DELIMITER $$\nSELECT 1$$\nDELIMITER ;', true)).toBe(true);
    expect(isReadOnlyStatement('DELIMITER $$\nSELECT 1$$\nDELETE FROM t$$', true)).toBe(false);
  });

  it('treats routine definitions as writes, whatever their body holds', () => {
    expect(isReadOnlyStatement('CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END', true)).toBe(false);
    expect(isReadOnlyStatement('CREATE FUNCTION f() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1; END')).toBe(false);
  });

  it('still sees writes hidden in executable comments', () => {
    expect(isReadOnlyStatement('SELECT 1 /*!; DROP TABLE t */', true)).toBe(false);
    expect(isReadOnlyStatement('/*!50000 DROP TABLE t */', true)).toBe(false);
  });
});

describe('isReadOnlyStatement and side-effect functions', () => {
  it.each([
    ['postgres', `SELECT "set_config"('default_transaction_read_only','off',false)`],
    ['postgres', `SELECT pg_catalog."set_config"('default_transaction_read_only', 'off', false)`],
    ['postgres', `SELECT "pg_advisory_lock"(1)`],
    ['mysql', 'SELECT `get_lock`(\'x\', 10)'],
    ['postgres', "SELECT dblink('x','delete from t')"],
    ['postgres', "SELECT dblink_send_query('x', 'delete from t')"],
    ['postgres', "SELECT dblink_open('x', 'c', 'select 1')"],
    ['postgres', 'SELECT pg_advisory_lock(1)'],
    ['postgres', 'SELECT pg_advisory_lock_shared(1)'],
    ['postgres', 'SELECT pg_try_advisory_lock(1, 2)'],
    ['postgres', 'SELECT pg_advisory_xact_lock(1)'],
    ['postgres', 'SELECT pg_try_advisory_xact_lock_shared(1)'],
    ['postgres', 'SELECT pg_advisory_unlock_all()'],
    ['postgres', 'SELECT lo_create(0)'],
    ['postgres', 'SELECT lo_creat(-1)'],
    ['postgres', "SELECT lowrite(0, 'abc')"],
    ['postgres', 'SELECT lo_truncate(0, 10)'],
    ['mysql', "SELECT GET_LOCK('x', 10)"],
    ['mysql', "SELECT RELEASE_LOCK('x')"],
    ['mysql', 'SELECT RELEASE_ALL_LOCKS()'],
  ] as const)('%s writes: %s', (dialect, sql) => {
    expect(isReadOnlyStatement(sql, dialect)).toBe(false);
    expect(isReadOnlyStatement(sql)).toBe(false);
  });

  it.each([
    ['postgres', "SELECT dblink_connect('x', 'dbname=y')"],
    ['postgres', 'SELECT dblink_name, lowriter FROM t'],
    ['postgres', 'SELECT pg_advisory_locks FROM t'],
    ['postgres', `SELECT "lock_id" FROM "advisory_locks"`],
    ['mysql', "SELECT LOAD_FILE('/tmp/x')"],
    ['mysql', "SELECT IS_FREE_LOCK('x')"],
  ] as const)('%s reads: %s', (dialect, sql) => {
    expect(isReadOnlyStatement(sql, dialect)).toBe(true);
  });
});
