import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { writeAtomically, writeDirectoryAtomically } from '../../src/export/atomicFile';
import { removeFolder } from '../helpers/files';

const root = mkdtempSync(join(tmpdir(), 'ds-atomic-unit-'));
afterAll(() => removeFolder(root));
let count = 0;
function folder(): string {
  const dir = join(root, String((count += 1)));
  mkdirSync(dir);
  return dir;
}

describe('writeAtomically', () => {
  it('hands over a new, empty file beside the target with a name nobody can guess', async () => {
    const dir = folder();
    const seen: string[] = [];
    await writeAtomically(join(dir, 'out.csv'), async (temporary) => {
      seen.push(temporary, readFileSync(temporary, 'utf8'));
      writeFileSync(temporary, 'x');
    });
    await writeAtomically(join(dir, 'out.csv'), async (temporary) => void seen.push(temporary));
    expect(seen[0]).toMatch(/[\\/]\.out\.csv\.[0-9a-f]{12}\.tmp$/);
    expect(seen[1]).toBe('');
    expect(seen[2]).not.toBe(seen[0]);
  });

  it('keeps the existing file and removes the temporary one when the result is not committed', async () => {
    const dir = folder();
    const target = join(dir, 'backup.dump');
    writeFileSync(target, 'old backup');
    const result = await writeAtomically(
      target,
      async (temporary) => {
        writeFileSync(temporary, 'half');
        return { exitCode: 1 };
      },
      { commit: (r) => r.exitCode === 0 },
    );
    expect(result).toEqual({ exitCode: 1 });
    expect([readFileSync(target, 'utf8'), readdirSync(dir)]).toEqual(['old backup', ['backup.dump']]);
  });
});

describe('writeDirectoryAtomically', () => {
  it('moves the finished folder into place, creating it or replacing an empty one', async () => {
    const dir = folder();
    const target = join(dir, 'dump');
    for (const content of ['first', 'second']) {
      if (content === 'second') {
        removeFolder(target);
        mkdirSync(target);
      }
      await writeDirectoryAtomically(target, async (temporary) => {
        expect(readdirSync(temporary)).toEqual([]);
        writeFileSync(join(temporary, 'toc.dat'), content);
      });
      expect([readFileSync(join(target, 'toc.dat'), 'utf8'), readdirSync(dir)]).toEqual([content, ['dump']]);
    }
  });

  it('refuses a folder that is not empty and never deletes what is in it', async () => {
    const dir = folder();
    const target = join(dir, 'dump');
    mkdirSync(target);
    writeFileSync(join(target, 'toc.dat'), 'old');
    let ran = false;
    await expect(writeDirectoryAtomically(target, async () => void (ran = true))).rejects.toThrow(/not empty/);
    expect([ran, readFileSync(join(target, 'toc.dat'), 'utf8'), readdirSync(dir)]).toEqual([false, 'old', ['dump']]);
    writeFileSync(join(dir, 'file'), '');
    await expect(writeDirectoryAtomically(join(dir, 'file'), async () => 1)).rejects.toThrow(/not a folder/);
  });

  it('removes the temporary folder and leaves the target alone on failure or when not committed', async () => {
    const dir = folder();
    const target = join(dir, 'dump');
    mkdirSync(target);
    const failing = writeDirectoryAtomically(target, async (temporary) => {
      writeFileSync(join(temporary, 'toc.dat'), 'half');
      throw new Error('cancelled');
    });
    await expect(failing).rejects.toThrow('cancelled');
    const declined = await writeDirectoryAtomically(
      target,
      async (temporary) => {
        writeFileSync(join(temporary, 'toc.dat'), 'half');
        return false;
      },
      { commit: (ok) => ok },
    );
    expect([declined, readdirSync(dir), readdirSync(target)]).toEqual([false, ['dump'], []]);
  });
});
