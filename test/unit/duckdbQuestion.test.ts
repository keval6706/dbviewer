import { describe, expect, it } from 'vitest';
import { installQuestion } from '../../src/duckdb/install/question';
import { releaseOf } from './helpers/engineArchive';

const release = releaseOf(Buffer.alloc(0), { size: 19_779_503, unpackedSize: 66_000_883 });

describe('installQuestion', () => {
  it('says what is downloaded, how big it is, where it comes from and where it is stored', () => {
    const { message, detail, downloadLabel } = installQuestion(release);
    expect(message).toContain('Parquet');
    expect(detail).toContain('Download size: 20 MB (66 MB on disk)');
    expect(detail).toContain('From: registry.npmjs.org');
    expect(detail).toContain("VS Code's storage folder for this extension");
    expect(detail).toContain('engine-1.0.0.tgz');
    expect(downloadLabel).toBe('Download');
  });

  it('shows the system error, shortened, when the engine could not be loaded', () => {
    const { message, detail, downloadLabel } = installQuestion(release, `dlopen: ${'x'.repeat(1000)}`);
    expect(message).toContain('could not be loaded');
    expect(detail).toContain('The system reported: dlopen: xxx');
    expect(detail).not.toContain('x'.repeat(401));
    expect(downloadLabel).toBe('Download Again');
  });
});
