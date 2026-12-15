import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { renderDiagnostics } from '@openelement/oros/reference';
import { errorCodes } from '../app/data/_generated-error-codes.ts';
import {
  compilerRecovery,
  recoveryFor,
  runtimeSpecific,
  runtimeStages,
} from '../app/site-ui/error-recovery.ts';
import { buildErrorCodes, renderErrorCodesModule } from '../tools/generate-error-codes.ts';

test('all generated codes have bilingual guidance and undocumented runtime codes have meanings', () => {
  expect(Object.keys(compilerRecovery).sort()).toEqual(
    errorCodes.diagnostics.map((entry) => entry.code).sort(),
  );
  expect(Object.keys(runtimeStages).sort()).toEqual(
    [...new Set(errorCodes.runtime.map((entry) => entry.family))].sort(),
  );
  const runtimeValues = new Set(errorCodes.runtime.map((entry) => entry.value));
  expect(Object.keys(runtimeSpecific).every((code) => runtimeValues.has(code))).toBe(true);

  const codes = [
    ...errorCodes.diagnostics.map(({ code }) => ({ code, family: 'compiler', summary: '' })),
    ...errorCodes.runtime.map(({ value: code, family, summary }) => ({ code, family, summary })),
  ];
  for (const { code, family, summary } of codes) {
    const en = recoveryFor(code, family, 'en');
    const zh = recoveryFor(code, family, 'zh');
    expect(en.meaning || summary, code).toBeTruthy();
    expect(zh.meaning || summary, code).toBeTruthy();
    expect(en.nextStep, code).not.toEqual(zh.nextStep);
    expect(zh.nextStep, code).toMatch(/\p{Script=Han}/u);
    expect(en.guide.href, code).toMatch(/^\/guide\/[^#]+#.+$/);
    expect(zh.guide.href, code).toMatch(/^\/guide\/[^#]+#.+$/);
  }
});

test('the published catalog has unique anchors and source messages for compiler diagnostics', () => {
  expect(errorCodes.diagnostics.length).toBeGreaterThan(0);
  expect(errorCodes.runtime.length).toBeGreaterThan(20);
  const values = [
    ...errorCodes.diagnostics.map(({ code }) => code),
    ...errorCodes.runtime.map(({ value }) => value),
  ];
  expect(new Set(values).size).toBe(values.length);
  for (const diagnostic of errorCodes.diagnostics) {
    expect(diagnostic.occurrences.length, diagnostic.code).toBeGreaterThan(0);
    expect(diagnostic.summary, diagnostic.code).not.toBe('');
  }
});

test('the artifact consumed by /errors is current and two generations agree', async () => {
  const [first, second, onDisk] = await Promise.all([
    buildErrorCodes(),
    buildErrorCodes(),
    readFile(new URL('../app/data/_generated-error-codes.ts', import.meta.url), 'utf8'),
  ]);
  expect(first.failures).toEqual([]);
  expect(second.failures).toEqual([]);
  expect(renderErrorCodesModule(first)).toBe(renderErrorCodesModule(second));
  expect(onDisk).toBe(renderErrorCodesModule(first));
}, 15_000);

test('diagnostics reject unsafe recovery URLs and conflicting advice on a shared anchor', () => {
  const record = {
    code: 'E1',
    message: 'failed',
    nextStep: 'retry',
    checkId: 'common',
    guide: { label: 'Help', href: '/guide/' },
  };
  expect(() =>
    renderDiagnostics([{ ...record, guide: { label: 'Help', href: 'java\nscript:alert(1)' } }]),
  ).toThrow(/URL/);
  expect(() => renderDiagnostics([record, { ...record, code: 'E2', nextStep: 'stop' }])).toThrow(
    /conflicting/,
  );
});
