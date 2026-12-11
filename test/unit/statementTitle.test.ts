import { describe, expect, it } from 'vitest';
import { MAX_TITLE_LENGTH, statementTitle } from '../../src/query/statementTitle';

describe('statementTitle', () => {
  it('reads -- title: and -- name: from the statement’s leading comments', () => {
    expect(statementTitle('-- title: Monthly revenue\nselect 1')).toBe('Monthly revenue');
    expect(statementTitle('-- NAME:   Top users  \nselect 1')).toBe('Top users');
  });

  it('uses the comment nearest the statement', () => {
    expect(statementTitle('-- title: first\n-- title: second\nselect 1')).toBe('second');
  });

  it('ignores title comments after the first line of SQL', () => {
    expect(statementTitle('select 1\n-- title: inside')).toBeUndefined();
  });

  it('falls back to comment lines directly above the statement', () => {
    expect(statementTitle('select 2', 'select 1;\n-- title: Second\n')).toBe('Second');
    expect(statementTitle('select 2', '-- title: Above\n-- another note\n')).toBe('Above');
  });

  it('does not reach across a blank line or other SQL', () => {
    expect(statementTitle('select 2', '-- title: Far\n\n')).toBeUndefined();
    expect(statementTitle('select 2', '-- title: Old\nselect 1;\n')).toBeUndefined();
  });

  it('ignores empty titles and other comments, and caps the length', () => {
    expect(statementTitle('-- title:\nselect 1')).toBeUndefined();
    expect(statementTitle('-- just a note\nselect 1')).toBeUndefined();
    expect(statementTitle(`-- title: ${'x'.repeat(200)}\nselect 1`)).toHaveLength(MAX_TITLE_LENGTH);
  });
});
