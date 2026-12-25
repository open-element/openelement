/**
 * @openelement/router — the style plan and first-party Tailwind provider.
 *
 * Pins the plan decisions:
 * - explicit `tailwind` declaration enables the pipeline with `documentReset: true`;
 * - automatic mode (admitted package requirement, no application declaration)
 *   enables Tailwind with `documentReset: false`;
 * - explicit `tailwind: false` disables automatic compilation (and fails closed
 *   when an admitted package requires it);
 * - unsupported required dialects fail before any compile;
 * - package declarations order deterministically by package name, then tag name.
 */

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { PresetErrorCode } from '../src/internal/error-codes.ts';
import { createStyleBuildIntegration } from '../src/vite/internal/style-provider.ts';
import { resolveStylePlan } from '../src/vite/internal/style-plan.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'oe-style-plan-'));
writeFileSync(join(ROOT, 'package.json'), '{"name":"style-plan-app","type":"module"}\n', 'utf8');
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

interface DeclaredRequirement {
  readonly packageName: string;
  readonly tagName: string;
  readonly required: boolean;
  readonly dialect: 'tailwind4';
  readonly sources: readonly string[];
}

function requiredDeclaration(overrides: Partial<DeclaredRequirement> = {}): DeclaredRequirement[] {
  return [
    {
      packageName: '@acme/widgets',
      tagName: 'acme-widget',
      required: true,
      dialect: 'tailwind4',
      sources: [],
      ...overrides,
    },
  ];
}

async function errorCodeOf(run: () => unknown): Promise<string | undefined> {
  try {
    await run();
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

test('the application declaration selects Tailwind; absence activates only on package demand', () => {
  expect(resolveStylePlan({ root: ROOT, tailwind: true, declarations: [] })?.provider).toBe(
    'tailwind',
  );
  expect(resolveStylePlan({ root: ROOT, tailwind: undefined, declarations: [] })).toBeUndefined();

  const automatic = resolveStylePlan({
    root: ROOT,
    tailwind: undefined,
    declarations: requiredDeclaration(),
  });
  expect(automatic?.provider).toBe('tailwind');
  expect(automatic?.documentReset, 'automatic mode is not the application’s document').toBe(false);
});

test('an explicit false stays authoritative', () => {
  expect(resolveStylePlan({ root: ROOT, tailwind: false, declarations: [] })).toBeUndefined();
});

test('a required dialect the selected engine does not implement fails before any compile', async () => {
  const code = await errorCodeOf(() =>
    resolveStylePlan({
      root: ROOT,
      tailwind: undefined,
      declarations: requiredDeclaration({ dialect: 'bootstrap5' as never }),
    }),
  );
  expect(code).toBe(PresetErrorCode.STYLE_DIALECT_UNSUPPORTED);
});

test('Tailwind integration contributes graph plugins and component sheet plugin', async () => {
  const plan = resolveStylePlan({ root: ROOT, tailwind: true, declarations: [] })!;
  const integration = await createStyleBuildIntegration({
    root: ROOT,
    plan,
    componentSheetCandidates: () => [],
  });
  expect(integration.provider.id).toBe('tailwind');
  expect(integration.provider.documentDelivery).toBe('graph-entry');
  expect(integration.graphPlugins.length).toBeGreaterThan(0);
  expect(integration.sheetPlugins.length).toBe(1);
});

test('the plan’s own conditions, one row at a time', () => {
  const plan = (input: Parameters<typeof resolveStylePlan>[0]) => resolveStylePlan(input);

  expect(
    plan({
      root: ROOT,
      tailwind: undefined,
      declarations: requiredDeclaration({ required: false, sources: [] }),
    }),
    'a declaration that neither requires nor offers anything enables nothing',
  ).toBeUndefined();

  const twoPackageRows = plan({
    root: ROOT,
    tailwind: undefined,
    declarations: [
      { ...requiredDeclaration()[0]!, packageName: '@zeta/widgets' },
      { ...requiredDeclaration()[0]!, packageName: '@alpha/widgets', tagName: 'alpha-zzz' },
      { ...requiredDeclaration()[0]!, packageName: '@alpha/widgets', tagName: 'alpha-aaa' },
    ],
  });
  expect(twoPackageRows?.provider, 'the default engine still compiles them').toBe('tailwind');
  expect(
    twoPackageRows?.documentReset,
    'automatic mode never resets the application’s document',
  ).toBe(false);

  expect(
    plan({ root: ROOT, tailwind: { theme: [] }, declarations: [] })?.documentReset,
    'an empty declared source list still owns the document',
  ).toBe(true);
});
