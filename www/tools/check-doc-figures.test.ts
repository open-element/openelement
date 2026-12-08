/**
 * S5-10 guard: the dist-figure checker is a UNIT, not an import-time side
 * effect.
 *
 * The audited shape was a module-level mutable `failures` array plus the whole
 * measurement executing as top-level module code — importing the checker (for
 * a test, a report, or a second gate) ran the full dist scan and process.exit.
 * The checker now exports `checkDocFigures()` and only the CLI entry runs it.
 */
import { expect, test } from 'vitest';
import { readFile } from 'node:fs/promises';

test('S5-10: importing the doc-figure checker executes no measurement', async () => {
  const log = console.log;
  const error = console.error;
  const seen: string[] = [];
  console.log = (...args: unknown[]) => seen.push(args.join(' '));
  console.error = (...args: unknown[]) => seen.push(args.join(' '));
  const exit = process.exit;
  let exited = false;
  // A top-level scan/exit would be observably different from an import.
  process.exit = ((code?: number) => {
    exited = true;
    throw new Error(`unexpected process.exit(${code}) during import`);
  }) as typeof process.exit;
  try {
    const module = await import('./check-doc-figures.ts');
    expect(typeof module.checkDocFigures).toBe('function');
  } finally {
    console.log = log;
    console.error = error;
    process.exit = exit;
  }
  expect(exited).toBe(false);
  expect(seen).toEqual([]);
});

test('S5-10 structural guard: failures are local to the unit and the CLI is guarded', async () => {
  const source = await readFile(new URL('./check-doc-figures.ts', import.meta.url), 'utf8');
  expect(source).toContain('if (import.meta.main)');
  expect(source).toContain('export async function checkDocFigures(): Promise<string[]>');
  // No module-level mutable failure accumulator: the only `const failures` is
  // inside the unit (plus the CLI entry's local).
  const beforeUnit = source.slice(0, source.indexOf('export async function checkDocFigures'));
  expect(beforeUnit).not.toContain('const failures');
});
