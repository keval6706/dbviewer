import { describe, expect, it } from 'vitest';
import { warningToMessage } from '../../src/adapters/mysqlWarnings';
import { fieldNames, noticeToMessage } from '../../src/adapters/postgresMessages';

describe('server messages', () => {
  it('maps a PostgreSQL notice', () => {
    expect(noticeToMessage({ severity: 'WARNING', code: '01000', message: 'careful', hint: 'look' })).toMatchObject({
      severity: 'WARNING',
      code: '01000',
      message: 'careful',
      hint: 'look',
    });
    expect(noticeToMessage({})).toMatchObject({ severity: 'NOTICE', code: null, message: '' });
  });

  it('maps a SHOW WARNINGS row', () => {
    expect(warningToMessage({ Level: 'Note', Code: 1051, Message: "Unknown table 'x'" })).toMatchObject({ severity: 'Note', code: '1051', message: "Unknown table 'x'" });
  });

  it('reads pg field names', () => {
    expect(fieldNames({ fields: [{ name: 'a' }, { name: 'b' }] })).toEqual(['a', 'b']);
    expect(fieldNames(undefined)).toEqual([]);
  });
});
