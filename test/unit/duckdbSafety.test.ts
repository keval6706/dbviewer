import { describe, expect, it } from 'vitest';
import { decideExplain } from '../../src/features/plan/analyzeSafety';
import { findMissingWhere, isReadOnlyStatement, isSchemaChange } from '../../src/sql/statementSafety';

const reads = (sql: string) => isReadOnlyStatement(sql, 'duckdb');

describe('DuckDB statement classification', () => {
  it.each([
    'SELECT 1', '(SELECT 1) UNION (SELECT 2)', 'FROM t', "FROM 'x.parquet' SELECT a", 'TABLE t', 'VALUES (1)', 'WITH x AS (SELECT 1) SELECT * FROM x',
    'PIVOT t ON a USING sum(b)', 'UNPIVOT t ON a, b INTO NAME n VALUE v', 'SUMMARIZE t', 'DESCRIBE t', 'SHOW ALL TABLES',
    'EXPLAIN INSERT INTO t VALUES (1)', 'EXPLAIN (FORMAT JSON) DELETE FROM t', 'EXPLAIN ANALYZE SELECT 1', 'EXPLAIN (ANALYZE, FORMAT JSON) SELECT 1',
    "PRAGMA table_info('t')", 'PRAGMA show_tables', 'PRAGMA version;', 'SET search_path = main', "SET TimeZone = 'UTC'", 'SET VARIABLE x = 1', 'RESET TimeZone',
    'BEGIN', 'BEGIN TRANSACTION READ ONLY', 'COMMIT', 'ROLLBACK', 'USE main', '-- comment only', "SELECT 'COPY t TO x; DROP TABLE t'", 'SELECT "update" FROM t', 'SELECT replace(a, b, c) FROM t',
  ])('reads: %s', (sql) => expect(reads(sql)).toBe(true));

  it.each([
    'INSERT INTO t VALUES (1)', 'UPDATE t SET a = 1', 'DELETE FROM t', 'MERGE INTO t USING s ON true WHEN MATCHED THEN DELETE', 'TRUNCATE t', 'CREATE TABLE t (a INT)', 'CREATE TEMP TABLE t (a INT)', 'DROP TABLE t', 'ALTER TABLE t ADD COLUMN b INT', "COMMENT ON TABLE t IS 'x'",
    "COPY t TO 'x.csv'", "COPY (SELECT 1) TO 'x.parquet' (FORMAT parquet)", "COPY t FROM 'x.csv'", 'COPY FROM DATABASE a TO b', "EXPORT DATABASE 'd'", "IMPORT DATABASE 'd'",
    "ATTACH 'x.duckdb' AS x", 'DETACH x', 'INSTALL httpfs', 'LOAD httpfs', 'FORCE INSTALL httpfs', 'UPDATE EXTENSIONS', "CALL enable_logging(storage = 'file')", 'CHECKPOINT', 'FORCE CHECKPOINT', 'VACUUM', 'ANALYZE',
    "SET memory_limit = '1GB'", 'SET enable_external_access = true', 'SET GLOBAL threads = 1', 'RESET memory_limit', 'PRAGMA enable_profiling', "PRAGMA import_database('d')", "PRAGMA profiling_output = 'x.json'", 'PRAGMA memory_limit=1',
    "PREPARE p AS COPY t TO 'x'", 'EXECUTE p', 'DEALLOCATE p', 'CREATE SECRET (TYPE s3)', 'SOMETHING NEW',
    'WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x', 'WITH x AS (DELETE FROM t RETURNING a) SELECT * FROM x', 'WITH x AS (SELECT 1) UPDATE t SET a = 1',
    "EXPLAIN ANALYZE COPY t TO 'x.csv'", 'EXPLAIN (ANALYZE) DELETE FROM t', 'EXPLAIN (FORMAT JSON, ANALYZE TRUE) INSERT INTO t VALUES (1)',
    "SELECT nextval('s')", "SELECT * FROM enable_logging(storage = 'file')", 'SELECT * FROM checkpoint()', "SELECT write_log('x')", 'SET VARIABLE x = nextval(\'s\')',
    "SELECT 1; COPY t TO 'x.csv'", "/* harmless */ COPY t TO 'x.csv'",
  ])('writes: %s', (sql) => expect(reads(sql)).toBe(false));

  it('still warns about a missing WHERE and about schema changes', () => {
    expect(findMissingWhere('DELETE FROM main.t', 'duckdb')).toEqual({ kind: 'DELETE', table: 'main.t' });
    expect(findMissingWhere('UPDATE t SET a = 1 WHERE b', 'duckdb')).toBeNull();
    expect(isSchemaChange('TRUNCATE t', 'duckdb')).toBe(true);
  });
});

describe('EXPLAIN ANALYZE on DuckDB', () => {
  const target = { dialect: 'duckdb' as const, name: 'd', readOnly: false, environment: 'none' as const };

  it('undoes changes inside the database, and refuses ones a rollback cannot undo', () => {
    expect(decideExplain(target, 'SELECT 1', true)).toMatchObject({ kind: 'run', rollback: false });
    expect(decideExplain(target, 'DELETE FROM t', true)).toMatchObject({ kind: 'run', rollback: true });
    expect(decideExplain(target, "COPY t TO 'x.csv'", true)).toMatchObject({ kind: 'refuse' });
    expect(decideExplain({ ...target, readOnly: true }, 'DELETE FROM t', true)).toMatchObject({ kind: 'refuse' });
    expect(decideExplain(target, "COPY t TO 'x.csv'", false)).toMatchObject({ kind: 'run' });
  });
});
