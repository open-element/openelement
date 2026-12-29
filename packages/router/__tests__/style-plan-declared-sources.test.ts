/**
 * @openelement/router — the plan's DECLARED-SOURCE resolution (ADR-0167).
 *
 * A package that declares style sources admits them into the application's
 * entry by itself, so the app never has to know the package's file layout. The
 * two facts this file pins are the ones a consumer meets:
 *
 *   1. a declared package that is NOT installed is a coded failure naming the
 *      declaration — never a silently missing compile;
 *   2. declared sources resolve inside the same installed package as its manifest.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { PresetErrorCode } from '../src/internal/error-codes.ts';
import { resolveStylePlan, type DeclaredStyleSource } from '../src/vite/internal/style-plan.ts';

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

const SCRATCH_ROOTS: string[] = [];

async function emptyRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oe-plan-sources-'));
  SCRATCH_ROOTS.push(root);
  await writeFile(join(root, 'package.json'), '{"name":"scratch-app","private":true}\n', 'utf8');
  return root;
}

function declaration(overrides: Partial<DeclaredStyleSource> = {}): DeclaredStyleSource {
  return {
    packageName: '@acme/widget',
    tagName: 'acme-widget',
    required: true,
    dialect: 'tailwind4',
    sources: ['./src/theme.css'],
    ...overrides,
  };
}

afterAll(async () => {
  await Promise.all(SCRATCH_ROOTS.map((root) => rm(root, { recursive: true, force: true })));
});

test('a declared package that is not installed is a coded failure naming it', async () => {
  const root = await emptyRoot();
  let code: string | undefined;
  let message = '';
  try {
    resolveStylePlan({
      root,
      tailwind: { theme: [] },
      declarations: [declaration()],
    });
  } catch (error) {
    code = (error as { code?: string }).code;
    message = String((error as Error).message);
  }
  expect(code).toBe(PresetErrorCode.TAILWIND_SOURCE_UNRESOLVED);
  expect(message).toContain('@acme/widget');
});

test('an installed package admits its declared source, resolved inside its own directory', async () => {
  // A component package declares `./src/theme.css`; the plan turns that into a
  // real path inside the INSTALLED package, so a packed consumer and a
  // workspace consumer agree.
  const root = await emptyRoot();
  const packageRoot = join(root, 'node_modules', '@acme', 'ui');
  await mkdir(join(packageRoot, 'src'), { recursive: true });
  await writeFile(
    join(packageRoot, 'package.json'),
    JSON.stringify({ name: '@acme/ui', version: '1.0.0', type: 'module' }),
  );
  await writeFile(join(packageRoot, 'src', 'theme.css'), '.probe { color: red; }\n');
  const plan = resolveStylePlan({
    root,
    tailwind: { theme: [] },
    declarations: [
      declaration({
        packageName: '@acme/ui',
        tagName: 'open-button',
        sources: ['./src/theme.css'],
      }),
    ],
  });
  expect(
    plan?.theme.some((source) =>
      /node_modules[\\/]@acme[\\/]ui[\\/]src[\\/]theme\.css$/.test(source),
    ),
  ).toBe(true);
});

test('a required declaration with no sources still enables the default entry', () => {
  // The component needs the compile, not necessarily a source of its own: the
  // requirement alone turns the default engine on, and the plan stays empty.
  const plan = resolveStylePlan({
    root: REPO_ROOT,
    tailwind: undefined,
    declarations: [declaration({ packageName: '@acme/ui', sources: [] })],
  });
  expect(plan?.provider).toBe('tailwind');
  expect(plan?.theme).toEqual([]);
});
