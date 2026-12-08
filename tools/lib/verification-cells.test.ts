/**
 * S4-10 guard: ONE verification-cell framework owns the cell semantics, and
 * each harness instance owns its outcome map (no module-level mutable state).
 *
 * The two audited copies were `tools/release/consumer-packaged-cells.ts`
 * (module-level `outcomes` Map + cell/record functions) and
 * `tools/repo/ts7-shadow-gate.ts` (module-level `outcomes` Map + cell/record
 * functions). Both now construct the framework from
 * `tools/lib/verification-cells.ts`; the structural assertions below keep a
 * private copy from reappearing.
 */
import { expect, test } from 'vitest';
import { readFile } from 'node:fs/promises';
import { attemptCell, createVerificationCells } from './verification-cells.ts';

function capture() {
  const lines: string[] = [];
  const errors: string[] = [];
  const cells = createVerificationCells({
    log: (line) => lines.push(line),
    errorLog: (line) => errors.push(line),
  });
  return { cells, lines, errors };
}

test('verification cells: a passing cell prints its PASS line with a one-line detail', async () => {
  const { cells, lines } = capture();
  await cells.run('pack', [], () => Promise.resolve('3 tarballs'));
  expect(lines).toEqual(['PASS pack — 3 tarballs']);
  expect(cells.outcomes.get('pack')).toEqual({ ok: true, detail: '3 tarballs' });
  expect(cells.failures()).toEqual([]);
});

test('verification cells: a failed prerequisite blocks dependents without running them', async () => {
  const { cells, lines } = capture();
  let dependentRan = false;
  await cells.run('install', [], () => Promise.reject(new Error('npm install failed')));
  await cells.run('types', ['install'], () => {
    dependentRan = true;
    return Promise.resolve('green');
  });
  expect(dependentRan).toBe(false);
  expect(cells.outcomes.get('types')).toEqual({ ok: false, detail: 'blocked: install failed' });
  expect(lines).toEqual([
    'FAIL install — npm install failed',
    'FAIL types — blocked: install failed',
  ]);
  expect(cells.failures().map(([name]) => name)).toEqual(['install', 'types']);
});

test('verification cells: a thrown cell is recorded, multi-line details go to errorLog', async () => {
  const { cells, lines, errors } = capture();
  await cells.run('build', [], () => Promise.reject(new Error('first line\nsecond line')));
  expect(lines[0]).toBe('FAIL build — first line');
  expect(errors).toEqual(['first line\nsecond line']);
  expect(cells.failures()).toHaveLength(1);
});

test('verification cells: instances are isolated — no module-level outcome map', async () => {
  const first = createVerificationCells({ log: () => {}, errorLog: () => {} });
  const second = createVerificationCells({ log: () => {}, errorLog: () => {} });
  await first.run('install', [], () => 'ok');
  expect(first.outcomes.has('install')).toBe(true);
  expect(second.outcomes.has('install')).toBe(false);
  await second.run('install', ['install'], () => 'unreachable');
  expect(second.outcomes.get('install')).toEqual({ ok: false, detail: 'blocked: install failed' });
  expect(first.outcomes.get('install')).toEqual({ ok: true, detail: 'ok' });
});

test('verification cells: attemptCell captures a failure without throwing', async () => {
  expect(await attemptCell(() => Promise.resolve('ok'))).toEqual({ ok: true, detail: 'ok' });
  expect(await attemptCell(() => Promise.reject(new Error('probe failed')))).toEqual({
    ok: false,
    detail: 'probe failed',
  });
});

test('S4-10 structural guard: both harnesses build on the shared framework', async () => {
  const shared = await readFile(new URL('./verification-cells.ts', import.meta.url), 'utf8');
  expect(shared).toContain('export function createVerificationCells');
  for (const [label, path, importSpecifier] of [
    [
      'packed-consumer cells',
      '../release/consumer-packaged-cells.ts',
      '../lib/verification-cells.ts',
    ],
    ['ts7 shadow gate', '../repo/ts7-shadow-gate.ts', '../lib/verification-cells.ts'],
  ] as const) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8');
    expect(source, `${label} must import the shared cell framework`).toContain(
      `from '${importSpecifier}'`,
    );
    // No private PASS/FAIL recorder may remain: the shared framework is the ONE
    // place that formats cell lines and records outcomes.
    expect(source, `${label} must not define a private record() helper`).not.toMatch(
      /function record\(/,
    );
  }
});
