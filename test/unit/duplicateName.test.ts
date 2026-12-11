import { describe, expect, it } from 'vitest';
import { uniqueCopyName } from '../../src/features/connectionSetup/duplicateName';
import { NAME_MAX } from '../../src/shared/connectionRules';

describe('uniqueCopyName', () => {
  it('appends (copy)', () => {
    expect(uniqueCopyName('Local', ['Local'])).toBe('Local (copy)');
  });

  it('numbers further copies and ignores case', () => {
    expect(uniqueCopyName('Local', ['Local', 'local (COPY)'])).toBe('Local (copy 2)');
    expect(uniqueCopyName('Local', ['Local', 'Local (copy)', 'Local (copy 2)'])).toBe('Local (copy 3)');
  });

  it('stays within the name length limit', () => {
    const long = 'x'.repeat(NAME_MAX);
    const copy = uniqueCopyName(long, [long]);
    expect(copy.length).toBeLessThanOrEqual(NAME_MAX);
    expect(copy.endsWith(' (copy)')).toBe(true);
  });
});
