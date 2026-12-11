import { describe, expect, it } from 'vitest';
import { splitStatements } from '../../src/sql/splitStatements';

const mysql = (sql: string) => splitStatements(sql, true).map((s) => s.text);
const other = (sql: string) => splitStatements(sql, false).map((s) => s.text);

describe('MySQL DELIMITER', () => {
  it('switches the delimiter and drops DELIMITER lines', () => {
    const sql = ['DELIMITER $$', 'CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END$$', 'DELIMITER ;', 'CALL p();', 'SELECT 3'].join('\n');
    expect(mysql(sql)).toEqual(['CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2; END', 'CALL p()', 'SELECT 3']);
  });

  it('accepts // and other delimiters, any case, with indentation', () => {
    const sql = '  delimiter //\nSELECT 1; SELECT 2 //\nSELECT 3//\nDelimiter ;\nSELECT 4;';
    expect(mysql(sql)).toEqual(['SELECT 1; SELECT 2', 'SELECT 3', 'SELECT 4']);
  });

  it('ends a pending statement at a DELIMITER line', () => {
    expect(mysql('SELECT 1\nDELIMITER $$\nSELECT 2$$')).toEqual(['SELECT 1', 'SELECT 2']);
  });

  it('ignores the delimiter inside strings and comments', () => {
    const sql = "DELIMITER $$\nSELECT '$$', `a$$b` -- $$\n, 1 /* $$ */$$";
    expect(mysql(sql)).toEqual(["SELECT '$$', `a$$b` -- $$\n, 1 /* $$ */"]);
  });

  it('keeps offsets that map back to the source', () => {
    const sql = 'DELIMITER $$\nCREATE PROCEDURE p() BEGIN SELECT 1; END $$\nDELIMITER ;\nSELECT 2;';
    for (const span of splitStatements(sql, true)) {
      expect(sql.slice(span.start, span.end)).toBe(span.text);
    }
  });

  it('is plain text outside MySQL', () => {
    expect(other('DELIMITER //\nSELECT 1;')).toEqual(['DELIMITER //\nSELECT 1']);
  });

  it('does not treat a word starting with delimiter as the command', () => {
    expect(mysql('SELECT delimiter_x FROM t; SELECT 2')).toEqual(['SELECT delimiter_x FROM t', 'SELECT 2']);
  });
});

describe('MySQL compound statements without DELIMITER', () => {
  it('keeps a procedure with BEGIN … END together', () => {
    const proc = 'CREATE PROCEDURE p() BEGIN DECLARE x INT DEFAULT 0; SET x = 1; SELECT x; END';
    expect(mysql(`${proc};\nCALL p();`)).toEqual([proc, 'CALL p()']);
  });

  it('handles DEFINER, nested blocks, IF, LOOP, WHILE, REPEAT, CASE and labels', () => {
    const proc = [
      'CREATE DEFINER=`root`@`%` PROCEDURE `db`.`p`(IN n INT)',
      'outer_block: BEGIN',
      '  DECLARE i INT DEFAULT 0;',
      '  DECLARE CONTINUE HANDLER FOR SQLEXCEPTION BEGIN SET i = -1; END;',
      '  IF n > 0 THEN SET i = 1; ELSEIF n < 0 THEN SET i = 2; ELSE SET i = 3; END IF;',
      '  IF (n > 10) THEN SELECT 1; END IF;',
      '  lp: LOOP SET i = i + 1; IF i > 5 THEN LEAVE lp; END IF; END LOOP lp;',
      '  WHILE i < 10 DO SET i = i + 1; END WHILE;',
      '  REPEAT SET i = i + 1; UNTIL i > 20 END REPEAT;',
      '  CASE n WHEN 1 THEN SELECT 1; ELSE SELECT 2; END CASE;',
      '  SELECT CASE WHEN i > 1 THEN IF(i > 2, 3, 4) ELSE REPEAT(\'x\', 2) END AS v;',
      '  inner_block: BEGIN SELECT 1; END inner_block;',
      '  DROP TEMPORARY TABLE IF EXISTS tmp;',
      'END outer_block',
    ].join('\n');
    expect(mysql(`${proc};\nSELECT 'after';`)).toEqual([proc, "SELECT 'after'"]);
  });

  it('handles functions, triggers and events', () => {
    const fn = 'CREATE FUNCTION f(a INT) RETURNS INT DETERMINISTIC BEGIN DECLARE b INT; SET b = a * 2; RETURN b; END';
    const trigger = 'CREATE TRIGGER trg BEFORE INSERT ON t FOR EACH ROW BEGIN SET NEW.a = 1; SET NEW.b = 2; END';
    const ifTrigger = 'CREATE TRIGGER trg2 BEFORE UPDATE ON t FOR EACH ROW IF NEW.a < 0 THEN SET NEW.a = 0; END IF';
    const event = 'CREATE EVENT IF NOT EXISTS e ON SCHEDULE EVERY 1 DAY DO BEGIN DELETE FROM t; INSERT INTO t VALUES (1); END';
    expect(mysql([fn, trigger, ifTrigger, event, 'SELECT 1'].join(';\n'))).toEqual([fn, trigger, ifTrigger, event, 'SELECT 1']);
  });

  it('still splits single-statement routines and ordinary statements', () => {
    expect(mysql('CREATE FUNCTION f() RETURNS INT RETURN 1; SELECT 2; CREATE PROCEDURE IF NOT EXISTS q() SELECT 3; SELECT 4')).toEqual([
      'CREATE FUNCTION f() RETURNS INT RETURN 1',
      'SELECT 2',
      'CREATE PROCEDURE IF NOT EXISTS q() SELECT 3',
      'SELECT 4',
    ]);
  });

  it('does not treat BEGIN outside a routine as a block', () => {
    expect(mysql('BEGIN; UPDATE t SET a = 1; COMMIT;')).toEqual(['BEGIN', 'UPDATE t SET a = 1', 'COMMIT']);
    expect(mysql('SELECT t.begin, t.end, @begin FROM t; SELECT 2')).toEqual(['SELECT t.begin, t.end, @begin FROM t', 'SELECT 2']);
  });

  it('ignores keywords in strings, comments and qualified names inside the body', () => {
    const proc = "CREATE PROCEDURE p() BEGIN SELECT 'end;', t.end FROM t; -- end;\n /* END; */ SELECT `end`; END";
    expect(mysql(`${proc}; SELECT 2`)).toEqual([proc, 'SELECT 2']);
  });

  it('treats $ as an ordinary character in MySQL', () => {
    expect(mysql('SELECT 1 AS $a; SELECT 2 AS a$')).toEqual(['SELECT 1 AS $a', 'SELECT 2 AS a$']);
  });

  it('keeps an unfinished block to the end of the text', () => {
    expect(mysql('CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2;')).toEqual(['CREATE PROCEDURE p() BEGIN SELECT 1; SELECT 2;']);
  });
});

describe('PostgreSQL routines', () => {
  it('keeps dollar-quoted bodies together', () => {
    const fn = 'CREATE OR REPLACE FUNCTION f() RETURNS int LANGUAGE plpgsql AS $fn$ BEGIN IF true THEN RETURN 1; END IF; END $fn$';
    expect(other(`${fn}; SELECT f();`)).toEqual([fn, 'SELECT f()']);
  });

  it('keeps BEGIN ATOMIC … END bodies together', () => {
    const fn = [
      'CREATE FUNCTION add_one(a int) RETURNS int LANGUAGE sql',
      'BEGIN ATOMIC',
      '  SELECT CASE WHEN a IS NULL THEN 0 ELSE a + 1 END;',
      'END',
    ].join('\n');
    const proc = 'CREATE PROCEDURE ins(v int) LANGUAGE sql BEGIN ATOMIC INSERT INTO t VALUES (v); INSERT INTO t VALUES (v + 1); END';
    expect(other(`${fn};\n${proc};\nSELECT add_one(1);`)).toEqual([fn, proc, 'SELECT add_one(1)']);
  });

  it('still splits transaction BEGIN/END', () => {
    expect(other('BEGIN; SELECT 1; END;')).toEqual(['BEGIN', 'SELECT 1', 'END']);
  });
});

describe('SQLite triggers', () => {
  it('keeps CREATE TRIGGER … BEGIN … END together', () => {
    const trigger = [
      'CREATE TEMP TRIGGER IF NOT EXISTS trg AFTER INSERT ON t FOR EACH ROW WHEN NEW.a > 0',
      'BEGIN',
      "  UPDATE t SET b = CASE WHEN NEW.a > 1 THEN 'big' ELSE 'small' END WHERE rowid = NEW.rowid;",
      '  INSERT INTO log VALUES (NEW.a);',
      'END',
    ].join('\n');
    expect(other(`${trigger};\nINSERT INTO t (a) VALUES (1);`)).toEqual([trigger, 'INSERT INTO t (a) VALUES (1)']);
  });
});

describe('splitter edge cases', () => {
  it('accepts CRLF line ends and a trailing comment on DELIMITER lines', () => {
    expect(mysql('DELIMITER $$ -- switch\r\nSELECT 1; SELECT 2$$\r\nDELIMITER ;\r\nSELECT 3;')).toEqual(['SELECT 1; SELECT 2', 'SELECT 3']);
  });

  it('does not take a column called delimiter for the command', () => {
    expect(mysql('SELECT a,\ndelimiter AS d FROM t; SELECT 2')).toEqual(['SELECT a,\ndelimiter AS d FROM t', 'SELECT 2']);
  });

  it('keeps MySQL executable comments as statements', () => {
    expect(mysql('/*!40101 SET NAMES utf8 */; SELECT 1')).toEqual(['/*!40101 SET NAMES utf8 */', 'SELECT 1']);
    expect(other('/* only */; SELECT 1')).toEqual(['SELECT 1']);
  });

  it('ignores := and :: when looking for labels', () => {
    const proc = 'CREATE PROCEDURE p() BEGIN SET @x := 1; SELECT @x := 2; END';
    expect(mysql(`${proc}; SELECT 2`)).toEqual([proc, 'SELECT 2']);
  });
});
